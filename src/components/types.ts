// Shapes shared by client components. Mirrors src/lib/present.ts (which uses server-only modules).

export type Tier = "reputed" | "niche" | "ignored";
export type ItemStatus = "unseen" | "seen" | "saved" | "dismissed";

export interface ItemView {
  id: string;
  position: number | null;
  title: string;
  authors: string[];
  publishedAt: string | null;
  year: number | null;
  venue: string | null;
  primaryUrl: string;
  pdfUrl: string | null;
  tier: Tier;
  tierReason: string;
  topics: string[];
  topicFamily: string;
  topicFamilyName: string;
  claim: string;
  claimSource: string;
  highlight: string | null;
  whyItMatters: string;
  noveltyNote: string;
  progressNote: string | null;
  origin: string;
  routineId: string | null;
  status: ItemStatus;
  citations: number | null;
  primaryOrg: string | null;
  region: string | null;
  source: string;
  image: { url: string; source: "paper_figure" | "page_image" | "ai_illustration" } | null;
  createdAt: string;
}

export interface RunView {
  id: string;
  status: "queued" | "running" | "completed" | "partial" | "failed" | "interrupted" | string;
  trigger: "cold_start" | "scroll" | "manual" | "scheduled" | string;
  invokedBy: string;
  routineId: string | null;
  focus: string | null;
  tierBias: string;
  brain: string | null;
  target: number;
  leads: number;
  fetched: number;
  admitted: number;
  duplicate: number;
  noProgress: number;
  rejected: number;
  statusText: string | null;
  partialReason: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RoutineView {
  id: string;
  name: string;
  enabled: boolean;
  scheduleKind: "preset" | "cron";
  preset: string | null;
  cron: string | null;
  timeOfDay: string | null;
  weekday: number | null;
  timezone: string;
  focus: string | null;
  tierBias: string;
  batchSize: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: string | null;
  consecutiveFailures: number;
  warning: string | null;
  suggested: boolean;
  description: string;
  history: RunView[];
}

export interface StatsView {
  total: number;
  saved: number;
  tiers: Record<Tier, number>;
  activeRun: RunView | null;
  caughtUp: boolean;
  engine: { brain: string | null; llm: string | null; mode: "cursor_agent" | "llm" | "metadata_only" };
  adapters: { name: string; enabled: boolean; reason?: string; blockedUntil: string | null }[];
}

export const TIER_LABEL: Record<Tier, string> = {
  reputed: "Reputed",
  niche: "Niche",
  ignored: "Overlooked",
};

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function runSentence(run: RunView): string {
  const done = run.status === "completed" || run.status === "partial";
  if (!done) return run.statusText ?? "Scouting";
  const added = `${run.admitted} of ${run.target} added`;
  return run.partialReason ? `${added}. ${run.partialReason}` : `${added}.`;
}
