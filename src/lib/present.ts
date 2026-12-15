// Maps database rows to the JSON shapes the UI and API return.

import type { ItemRow, RoutineRow, RunRow } from "./repo";
import { specOf } from "./scheduler";
import { familyById } from "./catalog";
import { describeSchedule } from "./schedule";

export function itemView(r: ItemRow & { position?: number }) {
  return {
    id: r.id,
    position: r.position ?? null,
    title: r.title,
    authors: JSON.parse(r.authors_json) as string[],
    publishedAt: r.published_at,
    year: r.year,
    venue: r.venue,
    primaryUrl: r.primary_url,
    pdfUrl: r.pdf_url,
    tier: r.source_tier,
    tierReason: r.novelty_note,
    topics: JSON.parse(r.topics_json) as string[],
    topicFamily: r.topic_family,
    topicFamilyName: familyById(r.topic_family)?.name ?? r.topic_family,
    claim: r.claim,
    claimSource: r.claim_source,
    highlight: r.highlight,
    whyItMatters: r.why_it_matters,
    noveltyNote: r.novelty_note,
    progressNote: r.progress_note,
    origin: r.origin,
    routineId: r.routine_id,
    status: r.status,
    citations: r.citations,
    primaryOrg: r.primary_org,
    region: r.region,
    source: r.source_adapter,
    image: r.image_url && r.image_source ? { url: r.image_url, source: r.image_source as "paper_figure" | "page_image" | "ai_illustration" } : null,
    createdAt: r.created_at,
  };
}

export function runView(r: RunRow) {
  return {
    id: r.id,
    status: r.status,
    trigger: r.trigger,
    invokedBy: r.invoked_by,
    routineId: r.routine_id,
    focus: r.focus,
    tierBias: r.tier_bias,
    brain: r.brain,
    target: r.target,
    leads: r.leads,
    fetched: r.fetched,
    admitted: r.admitted,
    duplicate: r.duplicate,
    noProgress: r.no_progress,
    rejected: r.rejected,
    statusText: r.status_text,
    partialReason: r.partial_reason,
    error: r.error,
    createdAt: r.created_at,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

export function routineView(r: RoutineRow, history: RunRow[] = []) {
  let next: string | null = r.next_run_at;
  let description = "";
  try {
    description = describeSchedule(specOf(r));
  } catch {
    description = "invalid schedule";
  }
  return {
    id: r.id,
    name: r.name,
    enabled: r.enabled === 1,
    scheduleKind: r.schedule_kind,
    preset: r.preset,
    cron: r.cron,
    timeOfDay: r.time_of_day,
    weekday: r.weekday,
    timezone: r.timezone,
    focus: r.focus,
    tierBias: r.tier_bias,
    batchSize: r.batch_size,
    lastRunAt: r.last_run_at,
    nextRunAt: next,
    lastStatus: r.last_status,
    consecutiveFailures: r.consecutive_failures,
    warning: r.consecutive_failures >= 3 ? "Last three runs failed. Check the run history." : null,
    suggested: r.suggested === 1,
    description,
    history: history.map(runView),
  };
}
