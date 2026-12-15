// Orchestrator: owns a scout run from request to commit. Every entry path (cold start, scroll,
// manual, routine) goes through requestScout, so memory, dedup, and quotas are shared.

import { BATCH, LIMITS, type Tier } from "../config";
import { getDb, type Db } from "../db";
import * as repo from "../repo";
import { nowIso } from "../repo";
import { cursorEnabled, runCursorBrain } from "../brain/cursor";
import { llmEnabled } from "../llm";
import { TitleIndex } from "./judge";
import { runPipeline, type PipelineOutput } from "./pipeline";
import { selectBatch, type Selection } from "./curator";
import { enqueue } from "./queue";
import { fillImages } from "../sources/images";
import { illustrationConfig, makeIllustrator } from "../sources/imagegen";
import { fillHighlights } from "./highlight";
import type { Candidate, Origin } from "./types";
import { emptyCounters } from "./types";

export type Trigger = "cold_start" | "scroll" | "manual" | "scheduled";

export interface ScoutRequest {
  trigger: Trigger;
  invokedBy?: "system" | "user";
  routineId?: string | null;
  focus?: string | null;
  tierBias?: "any" | Tier;
  url?: string | null;
  target?: number;
}

const ORIGIN: Record<Trigger, Origin> = {
  cold_start: "cold_start",
  scroll: "infinite_scroll",
  manual: "manual",
  scheduled: "scheduled",
};

export function batchFor(trigger: Trigger, routineBatch?: number): number {
  if (trigger === "cold_start") return BATCH.cold;
  if (trigger === "scroll") return BATCH.scroll;
  if (trigger === "manual") return BATCH.manual;
  return routineBatch ?? BATCH.routine;
}

// Returns an existing run instead of starting a second one when the same work is already queued.
// Scroll and cold start coalesce globally; a routine coalesces per routine (no backlog of 10).
export function requestScout(req: ScoutRequest, db: Db = getDb()): { runId: string; reused: boolean } {
  if (req.trigger === "scroll" || req.trigger === "cold_start") {
    const existing = repo.activeRunByTrigger(db, req.trigger);
    if (existing) return { runId: existing.id, reused: true };
  }
  if (req.trigger === "scheduled" && req.routineId) {
    const existing = repo.activeRunByTrigger(db, "scheduled", req.routineId);
    if (existing) return { runId: existing.id, reused: true };
  }
  const routine = req.routineId ? repo.getRoutine(db, req.routineId) : null;
  const target = req.target ?? batchFor(req.trigger, routine?.batch_size);
  const runId = repo.createRun(db, {
    trigger: req.trigger,
    invokedBy: req.invokedBy ?? "system",
    routineId: req.routineId ?? null,
    focus: req.focus?.trim() || null,
    tierBias: req.tierBias ?? routine?.tier_bias ?? "any",
    url: req.url ?? null,
    target,
  });
  enqueue(runId, () => executeRun(runId));
  return { runId, reused: false };
}

export async function executeRun(runId: string): Promise<void> {
  const db = getDb();
  const run = repo.getRun(db, runId);
  if (!run) return;
  const trigger = run.trigger as Trigger;
  const tierBias = run.tier_bias as "any" | Tier;
  const target = run.target;
  const deadlineMs = trigger === "cold_start" ? LIMITS.runMsCold : LIMITS.runMsInteractive;
  const maxLeads = trigger === "cold_start" ? LIMITS.maxLeadsCold : LIMITS.maxLeadsOther;
  const origin = ORIGIN[trigger];

  repo.updateRun(db, runId, { status: "running", started_at: nowIso(), status_text: "Starting" });
  const onStatus = (text: string) => repo.updateRun(db, runId, { status_text: text });
  const onCounters = (c: ReturnType<typeof emptyCounters>) =>
    repo.updateRun(db, runId, { leads: c.leads, fetched: c.fetched, duplicate: c.duplicate, no_progress: c.no_progress, rejected: c.rejected });

  const errors: string[] = [];
  let pool: Candidate[] = [];
  let selection: Selection;
  let brain = "heuristic";
  let stopReason = "";

  try {
    let usedCursor = false;
    if (cursorEnabled()) {
      try {
        const res = await runCursorBrain({
          runId,
          target,
          tierBias,
          focus: run.focus,
          url: run.url,
          deadlineMs,
          onStatus,
          onAgentStarted: (agentId, sdkRunId) => repo.updateRun(db, runId, { brain: "cursor", agent_id: agentId, sdk_run_id: sdkRunId }),
        });
        usedCursor = true;
        brain = "cursor";
        if (res.error) errors.push(`agent: ${res.error}`);
        stopReason = res.status === "finished" ? "agent finished" : `agent ${res.status}`;
      } catch (err) {
        // Startup failure (auth, network, config). Fall back to the next engine and record why.
        const why = err instanceof Error ? err.message : "unknown error";
        errors.push(`cursor unavailable: ${why}`);
        onStatus(`Cursor agent unavailable (${truncate(why, 90)}); using ${llmEnabled() ? "LLM" : "metadata"} engine`);
      }
    }

    if (usedCursor) {
      pool = stagedCandidates(db, runId);
      selection = selectBatch(pool, { target, tierBias });
      const decisions = repo.decisionCounts(db, runId);
      onCounters({
        ...emptyCounters(),
        leads: Object.values(decisions).reduce((a, b) => a + b, 0),
        duplicate: decisions.duplicate ?? 0,
        no_progress: decisions.no_progress ?? 0,
        rejected: (decisions.low_quality ?? 0) + (decisions.not_research ?? 0) + (decisions.fetch_failed ?? 0) + (decisions.title_mismatch ?? 0),
      });
    } else {
      brain = llmEnabled() ? "llm" : "heuristic";
      const out: PipelineOutput = await runPipeline({
        db,
        runId,
        mode: brain === "llm" ? "llm" : "heuristic",
        target,
        tierBias,
        focus: run.focus,
        origin,
        routineId: run.routine_id,
        url: run.url,
        deadlineMs,
        maxLeads,
        onStatus,
        onCounters,
      });
      pool = out.pool;
      selection = out.selection;
      errors.push(...out.errors);
      stopReason = out.stopReason;
    }

    commit(db, runId, run.routine_id, origin, selection, pool);

    // Figures are a bonus, never a reason to fail a run. Errors are logged on the run, not thrown.
    try {
      fillHighlights(db);
    } catch (err) {
      errors.push(`highlights: ${err instanceof Error ? err.message : "unknown error"}`);
    }

    onStatus("Finding figures");
    const illustration = illustrationConfig();
    try {
      const figures = await fillImages(db, trigger === "cold_start" ? LIMITS.imageMsCold : LIMITS.imageMsOther, {
        illustrate: illustration ? makeIllustrator(illustration) : undefined,
        illustrationBudget: illustration?.perRun ?? 0,
      });
      if (figures.illustrationError) errors.push(`illustrations: ${figures.illustrationError}`);
    } catch (err) {
      errors.push(`figures: ${err instanceof Error ? err.message : "unknown error"}`);
    }

    const decisions = repo.decisionCounts(db, runId);
    const partial = selection.partial || selection.selected.length === 0;
    const reasons = [...selection.reasons];
    if (selection.selected.length === 0) reasons.unshift("no new research passed the gates");
    if (stopReason && stopReason !== "batch complete" && stopReason !== "agent finished") reasons.push(stopReason);
    repo.updateRun(db, runId, {
      status: partial ? "partial" : "completed",
      brain,
      admitted: selection.selected.length,
      duplicate: decisions.duplicate ?? 0,
      no_progress: decisions.no_progress ?? 0,
      status_text: partial ? `Finished: ${selection.selected.length} of ${target} added` : `Finished: ${selection.selected.length} new`,
      partial_reason: reasons.length ? reasons.join("; ") : null,
      error: errors.length ? errors.slice(0, 5).join(" | ") : null,
      finished_at: nowIso(),
    });
  } catch (err) {
    repo.updateRun(db, runId, {
      status: "failed",
      error: err instanceof Error ? err.message : "unknown error",
      status_text: "Failed",
      finished_at: nowIso(),
    });
  } finally {
    if (run.routine_id) updateRoutineAfterRun(db, run.routine_id, runId);
  }
}

function stagedCandidates(db: Db, runId: string): Candidate[] {
  const out: Candidate[] = [];
  for (const r of repo.listStaged(db, runId)) {
    try {
      out.push(JSON.parse(r.card_json) as Candidate);
    } catch {
      // A malformed staged row is skipped; it cannot be admitted.
    }
  }
  return out;
}

export function commit(db: Db, runId: string, routineId: string | null, origin: Origin, sel: Selection, pool: Candidate[]): number {
  const index = TitleIndex.load(db);
  const chosen = new Set(sel.selected.map((c) => c.identityKey));
  db.transaction(() => {
    for (const c of sel.selected) {
      const itemId = repo.insertItem(db, c, runId, routineId, origin);
      repo.insertAliases(db, c.identityKey, c.aliases);
      repo.appendToFeed(db, itemId);
      repo.recordDecision(db, runId, { url: c.primaryUrl, title: c.title }, "admitted", c.tierReason, c.identityKey);
      index.add(c.identityKey, c.title, c.authors, itemId, "unseen");
    }
    for (const c of pool) {
      if (!chosen.has(c.identityKey)) {
        repo.recordDecision(db, runId, { url: c.primaryUrl, title: c.title }, "not_selected", "lower-ranked for this batch; may return in a later scout", c.identityKey);
      }
    }
  })();
  return sel.selected.length;
}

function updateRoutineAfterRun(db: Db, routineId: string, runId: string): void {
  const run = repo.getRun(db, runId);
  if (!run) return;
  const failed = run.status === "failed";
  const routine = repo.getRoutine(db, routineId);
  if (!routine) return;
  repo.updateRoutine(db, routineId, {
    last_run_at: nowIso(),
    last_status: `${run.status}: ${run.admitted} new, ${run.duplicate} duplicates`,
    consecutive_failures: failed ? routine.consecutive_failures + 1 : 0,
  });
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
