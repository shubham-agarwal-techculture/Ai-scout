// Wave pipeline (PROMPT.md section 4.7): plan, search, judge, curate, repeat until the batch is
// complete, or a wave, lead, or time budget is spent. Used by the heuristic and LLM engines.

import { LIMITS, type Tier } from "../config";
import type { Db } from "../db";
import { lookupArxivIds } from "../sources/arxiv";
import { runAdapter } from "../sources/index";
import { leadFromUrl } from "../sources/url";
import { blockAdapter, blockedAdapters, isBlocked } from "../sources/breaker";
import { RateLimitError } from "../http";
import type { Lead } from "../sources/types";
import * as repo from "../repo";
import { TitleIndex } from "./judge";
import { llmCardWriter, heuristicCardWriter } from "./cards";
import { processLead, type CardWriter } from "./process";
import { planHeuristic, planWithLlm, type PlanTask } from "./planner";
import { selectBatch, tierDeficit, type Selection } from "./curator";
import { emptyCounters, type Candidate, type Origin, type RunCounters } from "./types";

export interface PipelineInput {
  db: Db;
  runId: string;
  mode: "heuristic" | "llm";
  target: number;
  tierBias: "any" | Tier;
  focus: string | null;
  origin: Origin;
  routineId: string | null;
  url: string | null; // manual scout: a page the user asked for, judged first and pinned into the batch
  deadlineMs: number;
  maxLeads: number;
  onStatus: (text: string) => void;
  onCounters: (c: RunCounters) => void;
}

export interface PipelineOutput {
  pool: Candidate[];
  selection: Selection;
  counters: RunCounters;
  errors: string[];
  waves: number;
  stopReason: string;
}

export async function runPipeline(input: PipelineInput): Promise<PipelineOutput> {
  const { db, target, tierBias } = input;
  const started = Date.now();
  const deadline = started + input.deadlineMs;
  const counters = emptyCounters();
  const errors: string[] = [];
  const index = TitleIndex.load(db);
  const pool: Candidate[] = [];
  const pooledKeys = new Set<string>();
  const writeCard: CardWriter = input.mode === "llm" ? llmCardWriter : heuristicCardWriter;
  const seenLeadUrls = new Set<string>();
  const progressFamily = new Map<string, string>();
  const pinned: string[] = [];
  let selection = selectBatch(pool, { target, tierBias, pinned });
  let waves = 0;
  let stopReason = "batch complete";
  let zeroYield = 0;

  const ctx = (familyFor?: (l: Lead) => string | null) => ({
    db,
    index,
    runId: input.runId,
    tierBias,
    origin: input.origin,
    routineId: input.routineId,
    writeCard,
    counters,
    pooledKeys,
    familyFor,
  });

  const emit = () => {
    input.onCounters({ ...counters });
  };

  // A URL the user asked for is read first and pinned, so it is never dropped by quotas.
  if (input.url) {
    input.onStatus("Reading the page you gave");
    try {
      const lead = await leadFromUrl(input.url);
      if (!lead) {
        errors.push("url: no readable research page at that address");
      } else {
        counters.leads++;
        const outcome = await processLead(ctx(() => null), lead);
        if (outcome.candidate) {
          pool.push(outcome.candidate);
          pinned.push(outcome.candidate.identityKey);
        } else if (outcome.decision !== "admitted") {
          errors.push(`url: ${outcome.decision}${outcome.reason ? ` (${outcome.reason})` : ""}`);
        }
      }
    } catch (err) {
      if (err instanceof RateLimitError) blockAdapter("arxiv", err.retryAfterSec);
      errors.push(`url: ${msg(err)}`);
    }
    emit();
  }

  // Progress checks on older preprints run once, at the start of the run.
  const stale = repo.progressCandidates(db, 30, LIMITS.progressChecksPerRun);
  if (stale.length > 0) {
    input.onStatus(`Checking ${stale.length} earlier preprints for new versions`);
    try {
      for (const r of stale) if (r.arxiv_id) progressFamily.set(r.arxiv_id, r.topic_family);
      const leads = await lookupArxivIds(stale.map((r) => r.arxiv_id!).filter(Boolean));
      for (const lead of leads) {
        if (Date.now() > deadline) break;
        counters.leads++;
        const outcome = await processLead(ctx((l) => progressFamily.get(l.arxivId ?? "") ?? null), lead);
        if (outcome.candidate) pool.push(outcome.candidate);
      }
    } catch (err) {
      errors.push(`progress check: ${msg(err)}`);
    }
    emit();
  }

  for (let wave = 1; wave <= LIMITS.maxWaves; wave++) {
    if (Date.now() > deadline) {
      stopReason = "time budget reached";
      break;
    }
    if (counters.leads >= input.maxLeads) {
      stopReason = "lead budget reached";
      break;
    }
    waves = wave;
    selection = selectBatch(pool, { target, tierBias, pinned });
    const deficit = tierDeficit(selection, target, tierBias);
    const plan = await makePlan({ db, wave, target, deficit, focus: input.focus, tierBias, pool });
    repo.updateRun(db, input.runId, { plan_json: JSON.stringify(plan.map(planSummary)) });
    const poolBefore = pool.length;

    for (const task of plan) {
      if (Date.now() > deadline || counters.leads >= input.maxLeads) break;
      if (isBlocked(task.adapter)) {
        errors.push(`${task.adapter} rate-limited; skipped "${truncate(task.query, 40)}"`);
        continue;
      }
      input.onStatus(`Wave ${wave}: ${labelFor(task)} "${truncate(task.query, 70)}"`);
      let leads: Lead[] = [];
      try {
        leads = await runAdapter(task.adapter, task.query, { filter: task.filter });
        repo.recordQuery(db, task.query, task.adapter, task.familyId, task.intent, input.runId);
      } catch (err) {
        errors.push(`${task.adapter}: ${msg(err)}`);
        repo.recordQuery(db, task.query, task.adapter, task.familyId, task.intent, input.runId);
        continue;
      }
      for (const lead of leads) {
        if (Date.now() > deadline || counters.leads >= input.maxLeads) break;
        const key = lead.arxivId ? `arxiv:${lead.arxivId}` : lead.url;
        if (seenLeadUrls.has(key)) continue;
        seenLeadUrls.add(key);
        counters.leads++;
        const outcome = await processLead(ctx(() => task.familyId), lead);
        if (outcome.candidate) pool.push(outcome.candidate);
        if (counters.leads % 5 === 0) emit();
      }
      emit();
    }

    selection = selectBatch(pool, { target, tierBias, pinned });
    input.onStatus(`Wave ${wave} done: ${selection.selected.length} of ${target} selected`);
    if (!selection.partial) {
      stopReason = "batch complete";
      break;
    }
    zeroYield = pool.length === poolBefore ? zeroYield + 1 : 0;
    if (zeroYield >= 2) {
      stopReason = "no new candidates in two waves";
      break;
    }
  }

  // Only when the loop ran out of waves. An earlier stop (zero yield, time, leads) keeps its own reason.
  if (waves === LIMITS.maxWaves && selection.partial && stopReason === "batch complete") stopReason = "wave budget reached";
  selection = selectBatch(pool, { target, tierBias, pinned });
  const adapterErrors = errors.length;
  if (adapterErrors > 0 && counters.leads === 0) stopReason = "search adapters failed";
  emit();
  return { pool, selection, counters, errors, waves, stopReason };
}

async function makePlan(args: { db: Db; wave: number; target: number; deficit: Record<Tier, number>; focus: string | null; tierBias: "any" | Tier; pool: Candidate[] }): Promise<PlanTask[]> {
  // Committed coverage plus what this run has already pooled, so the planner moves on to new families.
  const familyCounts = { ...repo.familyCounts(args.db, 30) };
  for (const c of args.pool) familyCounts[c.topicFamily] = (familyCounts[c.topicFamily] ?? 0) + 1;
  const recentKeys = repo.recentQueries(args.db, 7);
  const input = { wave: args.wave, target: args.target, deficit: args.deficit, familyCounts, recentKeys, focus: args.focus, tierBias: args.tierBias, blocked: blockedAdapters() };
  const llm = await planWithLlm(input);
  return llm ?? planHeuristic(input);
}

function planSummary(t: PlanTask) {
  return { query: t.query, adapter: t.adapter, intent: t.intent, family: t.familyId, why: t.why };
}

function labelFor(t: PlanTask): string {
  if (t.intent === "idea") return "Idea search";
  if (t.intent === "frontier") return "Searching arXiv for";
  if (t.intent === "niche") return "Searching OpenAlex for niche work on";
  return "Searching OpenAlex for overlooked work on";
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function msg(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}
