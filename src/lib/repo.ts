// Data access. Every SQL statement the app runs lives here so the pipeline and routes stay readable.

import crypto from "node:crypto";
import { getDb, type Db } from "./db";
import type { Alias } from "./identity";
import type { Tier } from "./config";
import type { Candidate, Origin } from "./scout/types";
import { FAMILIES } from "./catalog";

export function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

export const nowIso = () => new Date().toISOString();

export interface ItemRow {
  id: string;
  identity_key: string;
  title: string;
  title_norm: string;
  authors_json: string;
  published_at: string | null;
  year: number | null;
  venue: string | null;
  primary_url: string;
  pdf_url: string | null;
  source_tier: Tier;
  topics_json: string;
  topic_family: string;
  claim: string;
  claim_source: string;
  highlight: string | null;
  why_it_matters: string;
  novelty_note: string;
  progress_note: string | null;
  prior_item_id: string | null;
  origin: Origin;
  routine_id: string | null;
  scout_run_id: string | null;
  fetched_at: string | null;
  status: "unseen" | "seen" | "saved" | "dismissed";
  abstract: string | null;
  arxiv_id: string | null;
  arxiv_version: number | null;
  primary_org: string | null;
  region: string | null;
  citations: number | null;
  source_adapter: string;
  signal_score: number;
  image_url: string | null;
  image_source: string | null;
  // Set once a lookup has finished (found or not), so a finished item is never retried.
  image_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RunRow {
  id: string;
  status: string;
  trigger: string;
  invoked_by: string;
  routine_id: string | null;
  focus: string | null;
  tier_bias: string;
  url: string | null;
  brain: string | null;
  agent_id: string | null;
  sdk_run_id: string | null;
  target: number;
  plan_json: string;
  leads: number;
  fetched: number;
  admitted: number;
  duplicate: number;
  no_progress: number;
  rejected: number;
  status_text: string | null;
  partial_reason: string | null;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface RoutineRow {
  id: string;
  name: string;
  enabled: number;
  schedule_kind: "preset" | "cron";
  preset: string | null;
  cron: string | null;
  time_of_day: string | null;
  weekday: number | null;
  timezone: string;
  focus: string | null;
  tier_bias: string;
  batch_size: number;
  last_run_at: string | null;
  next_run_at: string | null;
  last_status: string | null;
  consecutive_failures: number;
  suggested: number;
  created_at: string;
}

// ---------- enrichment cache ----------

const ENRICH_TTL_MS = 30 * 86_400_000;

export function getEnrichment(db: Db, arxivId: string): { payload: unknown | null } | null {
  const r = db.prepare("SELECT payload_json, fetched_at FROM enrichment_cache WHERE arxiv_id = ?").get(arxivId) as { payload_json: string | null; fetched_at: string } | undefined;
  if (!r) return null;
  if (Date.now() - Date.parse(r.fetched_at) > ENRICH_TTL_MS) return null;
  return { payload: r.payload_json ? JSON.parse(r.payload_json) : null };
}

export function putEnrichment(db: Db, arxivId: string, payload: unknown | null): void {
  db.prepare("INSERT OR REPLACE INTO enrichment_cache (arxiv_id, payload_json, fetched_at) VALUES (?,?,?)")
    .run(arxivId, payload === null ? null : JSON.stringify(payload), nowIso());
}

// ---------- items ----------

export function listAllIdentityRows(db: Db = getDb()) {
  return db.prepare("SELECT id, identity_key, title_norm, authors_json, status FROM research_items").all() as Pick<ItemRow, "id" | "identity_key" | "title_norm" | "authors_json" | "status">[];
}

export function findRowsByArxivId(db: Db, arxivId: string): ItemRow[] {
  return db.prepare("SELECT * FROM research_items WHERE arxiv_id = ? ORDER BY COALESCE(arxiv_version, 1) DESC, created_at DESC").all(arxivId) as ItemRow[];
}

export function findIdentityKeyByAlias(db: Db, type: string, value: string): string | null {
  const r = db.prepare("SELECT identity_key FROM identity_aliases WHERE alias_type = ? AND alias_value = ?").get(type, value) as { identity_key: string } | undefined;
  return r?.identity_key ?? null;
}

export function findRowByIdentityKey(db: Db, key: string): ItemRow | null {
  return (db.prepare("SELECT * FROM research_items WHERE identity_key = ?").get(key) as ItemRow | undefined) ?? null;
}

export function findItem(db: Db, id: string): ItemRow | null {
  return (db.prepare("SELECT * FROM research_items WHERE id = ?").get(id) as ItemRow | undefined) ?? null;
}

export function insertAliases(db: Db, key: string, aliases: Alias[]): void {
  const stmt = db.prepare("INSERT OR IGNORE INTO identity_aliases (alias_type, alias_value, identity_key) VALUES (?, ?, ?)");
  for (const a of aliases) if (a.value) stmt.run(a.type, a.value, key);
}

export function insertItem(db: Db, c: Candidate, runId: string, routineId: string | null, origin: Origin): string {
  const id = uid("itm");
  const now = nowIso();
  const columns = [
    "id", "identity_key", "title", "title_norm", "authors_json", "published_at", "year", "venue", "primary_url", "pdf_url",
    "source_tier", "topics_json", "topic_family", "claim", "claim_source", "highlight", "why_it_matters", "novelty_note", "progress_note",
    "prior_item_id", "origin", "routine_id", "scout_run_id", "fetched_at", "status", "abstract", "arxiv_id", "arxiv_version",
    "primary_org", "region", "citations", "source_adapter", "signal_score", "created_at", "updated_at",
  ];
  db.prepare(`INSERT INTO research_items (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(",")})`).run(
    id, c.identityKey, c.title, normalizeForStore(c.title), JSON.stringify(c.authors), c.publishedAt, c.year, c.venue,
    c.primaryUrl, c.pdfUrl, c.tier, JSON.stringify(c.topics), c.topicFamily, c.claim, c.claimSource, c.highlight, c.whyItMatters,
    c.noveltyNote, c.progress?.note ?? null, c.progress?.priorItemId ?? null, origin, routineId, runId, now, "unseen",
    c.abstract, c.arxivId, c.arxivVersion, c.primaryOrg, c.region, c.citations, c.sourceAdapter, c.signalScore, now, now,
  );
  return id;
}

// Newest first, so a fresh admission gets its image before the older backlog.
export function itemsNeedingImages(db: Db, limit: number): ItemRow[] {
  return db
    .prepare("SELECT * FROM research_items WHERE image_checked_at IS NULL AND status != 'dismissed' ORDER BY created_at DESC LIMIT ?")
    .all(limit) as ItemRow[];
}

// How many items already show this image. A site banner used by several posts is not a picture of any one of them.
export function imageUseCount(db: Db, url: string): number {
  const r = db.prepare("SELECT COUNT(*) AS n FROM research_items WHERE image_url = ?").get(url) as { n: number };
  return r.n;
}

export function setItemImage(db: Db, id: string, url: string | null, source: string | null): void {
  db.prepare("UPDATE research_items SET image_url = ?, image_source = ?, image_checked_at = ? WHERE id = ?").run(url, source, nowIso(), id);
}

export function itemsNeedingHighlights(db: Db, limit: number): ItemRow[] {
  return db
    .prepare(
      "SELECT * FROM research_items WHERE (highlight IS NULL OR TRIM(highlight) = '') AND status != 'dismissed' ORDER BY created_at DESC LIMIT ?",
    )
    .all(limit) as ItemRow[];
}

export function setItemHighlight(db: Db, id: string, highlight: string): void {
  db.prepare("UPDATE research_items SET highlight = ?, updated_at = ? WHERE id = ?").run(highlight, nowIso(), id);
}

function normalizeForStore(t: string): string {
  return t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function appendToFeed(db: Db, itemId: string): void {
  db.prepare("INSERT OR IGNORE INTO feed_items (item_id, appended_at) VALUES (?, ?)").run(itemId, nowIso());
}

export function setItemStatus(db: Db, id: string, status: ItemRow["status"]): boolean {
  return db.prepare("UPDATE research_items SET status = ?, updated_at = ? WHERE id = ?").run(status, nowIso(), id).changes > 0;
}

export function markSeen(db: Db, ids: string[]): number {
  const stmt = db.prepare("UPDATE research_items SET status = 'seen', updated_at = ? WHERE id = ? AND status = 'unseen'");
  let n = 0;
  const now = nowIso();
  for (const id of ids) n += stmt.run(now, id).changes;
  return n;
}

// Feed read: items appended after `after` (feed position), skipping dismissed items.
// The cursor advances past dismissed rows so a page never returns empty while a backlog exists.
export function feedAfter(db: Db, after: number, limit: number, tier?: string | null) {
  const rows = db.prepare(`
    SELECT f.position AS position, i.*
    FROM feed_items f JOIN research_items i ON i.id = f.item_id
    WHERE f.position > ?
    ORDER BY f.position ASC
    LIMIT ?
  `).all(after, limit * 3) as (ItemRow & { position: number })[];
  const items: (ItemRow & { position: number })[] = [];
  let cursor = after;
  for (const r of rows) {
    cursor = r.position;
    if (r.status === "dismissed") continue;
    if (tier && r.source_tier !== tier) continue;
    items.push(r);
    if (items.length >= limit) break;
  }
  const more = db.prepare("SELECT 1 FROM feed_items WHERE position > ? LIMIT 1").get(cursor) !== undefined;
  return { items, cursor, more };
}

export function feedCount(db: Db): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM feed_items f JOIN research_items i ON i.id = f.item_id WHERE i.status != 'dismissed'").get() as { n: number }).n;
}

export function savedItems(db: Db): ItemRow[] {
  return db.prepare("SELECT * FROM research_items WHERE status = 'saved' ORDER BY updated_at DESC").all() as ItemRow[];
}

export function tierCounts(db: Db): Record<Tier, number> {
  const rows = db.prepare("SELECT source_tier AS t, COUNT(*) AS n FROM research_items i JOIN feed_items f ON f.item_id = i.id WHERE i.status != 'dismissed' GROUP BY source_tier").all() as { t: Tier; n: number }[];
  const out: Record<Tier, number> = { reputed: 0, niche: 0, ignored: 0 };
  for (const r of rows) out[r.t] = r.n;
  return out;
}

export function familyCounts(db: Db, days = 30): Record<string, number> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = db.prepare("SELECT topic_family AS f, COUNT(*) AS n FROM research_items WHERE created_at >= ? AND status != 'dismissed' GROUP BY topic_family").all(since) as { f: string; n: number }[];
  const out: Record<string, number> = {};
  for (const f of FAMILIES) out[f.id] = 0;
  for (const r of rows) out[r.f] = r.n;
  return out;
}

export function regionCounts(db: Db): Record<string, number> {
  const rows = db.prepare("SELECT region AS r, COUNT(*) AS n FROM research_items i JOIN feed_items f ON f.item_id = i.id GROUP BY region").all() as { r: string | null; n: number }[];
  const out: Record<string, number> = {};
  for (const r of rows) out[r.r ?? "unknown"] = r.n;
  return out;
}

export function sourceCounts(db: Db): Record<string, number> {
  const rows = db.prepare("SELECT source_adapter AS s, COUNT(*) AS n FROM research_items i JOIN feed_items f ON f.item_id = i.id GROUP BY source_adapter").all() as { s: string; n: number }[];
  const out: Record<string, number> = {};
  for (const r of rows) out[r.s] = r.n;
  return out;
}

export function yearCounts(db: Db): Record<string, number> {
  const rows = db.prepare("SELECT COALESCE(CAST(year AS TEXT), 'unknown') AS y, COUNT(*) AS n FROM research_items i JOIN feed_items f ON f.item_id = i.id GROUP BY y ORDER BY y DESC").all() as { y: string; n: number }[];
  const out: Record<string, number> = {};
  for (const r of rows) out[r.y] = r.n;
  return out;
}

export function progressCandidates(db: Db, minAgeDays: number, limit: number): ItemRow[] {
  const cutoff = new Date(Date.now() - minAgeDays * 86_400_000).toISOString();
  return db.prepare(`
    SELECT i.* FROM research_items i
    WHERE i.arxiv_id IS NOT NULL AND i.status != 'dismissed' AND i.created_at <= ?
      AND i.id = (SELECT id FROM research_items j WHERE j.arxiv_id = i.arxiv_id ORDER BY COALESCE(j.arxiv_version,1) DESC, j.created_at DESC LIMIT 1)
    ORDER BY i.created_at ASC LIMIT ?
  `).all(cutoff, limit) as ItemRow[];
}

// ---------- runs ----------

export function createRun(db: Db, r: {
  trigger: string; invokedBy: string; routineId: string | null; focus: string | null; tierBias: string;
  url: string | null; target: number;
}): string {
  const id = uid("run");
  db.prepare(`
    INSERT INTO scout_runs (id, status, trigger, invoked_by, routine_id, focus, tier_bias, url, target, created_at)
    VALUES (?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, r.trigger, r.invokedBy, r.routineId, r.focus, r.tierBias, r.url, r.target, nowIso());
  return id;
}

export function updateRun(db: Db, id: string, patch: Partial<Record<string, string | number | null>>): void {
  const keys = Object.keys(patch);
  if (keys.length === 0) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  db.prepare(`UPDATE scout_runs SET ${sets} WHERE id = ?`).run(...keys.map((k) => patch[k] ?? null), id);
}

export function getRun(db: Db, id: string): RunRow | null {
  return (db.prepare("SELECT * FROM scout_runs WHERE id = ?").get(id) as RunRow | undefined) ?? null;
}

export function listRuns(db: Db, limit: number, routineId?: string): RunRow[] {
  if (routineId) return db.prepare("SELECT * FROM scout_runs WHERE routine_id = ? ORDER BY created_at DESC LIMIT ?").all(routineId, limit) as RunRow[];
  return db.prepare("SELECT * FROM scout_runs ORDER BY created_at DESC LIMIT ?").all(limit) as RunRow[];
}

export function activeRun(db: Db): RunRow | null {
  return (db.prepare("SELECT * FROM scout_runs WHERE status IN ('queued','running') ORDER BY created_at ASC LIMIT 1").get() as RunRow | undefined) ?? null;
}

export function lastScrollRuns(db: Db, n: number): RunRow[] {
  return db.prepare("SELECT * FROM scout_runs WHERE trigger = 'scroll' AND status IN ('completed','partial') ORDER BY created_at DESC LIMIT ?").all(n) as RunRow[];
}

export function activeRunByTrigger(db: Db, trigger: string, routineId?: string): RunRow | null {
  if (routineId) {
    return (db.prepare("SELECT * FROM scout_runs WHERE routine_id = ? AND status IN ('queued','running') ORDER BY created_at ASC LIMIT 1").get(routineId) as RunRow | undefined) ?? null;
  }
  return (db.prepare("SELECT * FROM scout_runs WHERE trigger = ? AND status IN ('queued','running') ORDER BY created_at ASC LIMIT 1").get(trigger) as RunRow | undefined) ?? null;
}

export function decisionCounts(db: Db, runId: string): Record<string, number> {
  const rows = db.prepare("SELECT decision, COUNT(*) AS n FROM scout_decisions WHERE run_id = ? GROUP BY decision").all(runId) as { decision: string; n: number }[];
  const out: Record<string, number> = {};
  for (const r of rows) out[r.decision] = r.n;
  return out;
}

export function markInterruptedRuns(db: Db): number {
  return db.prepare("UPDATE scout_runs SET status = 'failed', error = 'interrupted by server restart', finished_at = ? WHERE status IN ('queued','running')").run(nowIso()).changes;
}

export function recordDecision(db: Db, runId: string, lead: { url: string; title?: string }, decision: string, reason: string | null, identityKey: string | null): void {
  db.prepare("INSERT INTO scout_decisions (run_id, lead_url, title, decision, reason, identity_key, created_at) VALUES (?,?,?,?,?,?,?)")
    .run(runId, lead.url, lead.title ?? null, decision, reason, identityKey, nowIso());
}

export function decisionReasons(db: Db, days = 7): { decision: string; reason: string | null; n: number }[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  return db.prepare(`
    SELECT decision, reason, COUNT(*) AS n FROM scout_decisions
    WHERE created_at >= ? AND decision NOT IN ('admitted','pooled','not_selected')
    GROUP BY decision, reason ORDER BY n DESC LIMIT 12
  `).all(since) as { decision: string; reason: string | null; n: number }[];
}

export function recordQuery(db: Db, query: string, adapter: string, family: string | null, intent: string | null, runId: string): void {
  db.prepare("INSERT INTO planner_queries (query, adapter, family, intent, run_id, ran_at) VALUES (?,?,?,?,?,?)")
    .run(query, adapter, family, intent, runId, nowIso());
}

export function recentQueries(db: Db, days = 7): Set<string> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = db.prepare("SELECT DISTINCT adapter || '::' || query AS k FROM planner_queries WHERE ran_at >= ?").all(since) as { k: string }[];
  return new Set(rows.map((r) => r.k));
}

export function stageCandidate(db: Db, runId: string, card: unknown): void {
  db.prepare("INSERT INTO staged_candidates (run_id, card_json, created_at) VALUES (?,?,?)").run(runId, JSON.stringify(card), nowIso());
}

export function listStaged(db: Db, runId: string): { id: number; card_json: string }[] {
  return db.prepare("SELECT id, card_json FROM staged_candidates WHERE run_id = ? ORDER BY id ASC").all(runId) as { id: number; card_json: string }[];
}

// ---------- routines ----------

export function listRoutines(db: Db): RoutineRow[] {
  return db.prepare("SELECT * FROM routines ORDER BY created_at ASC").all() as RoutineRow[];
}

export function getRoutine(db: Db, id: string): RoutineRow | null {
  return (db.prepare("SELECT * FROM routines WHERE id = ?").get(id) as RoutineRow | undefined) ?? null;
}

export function insertRoutine(db: Db, r: Omit<RoutineRow, "id" | "created_at" | "last_run_at" | "last_status" | "consecutive_failures"> & { id?: string }): string {
  const id = r.id ?? uid("rtn");
  db.prepare(`
    INSERT INTO routines (id, name, enabled, schedule_kind, preset, cron, time_of_day, weekday, timezone, focus, tier_bias,
      batch_size, next_run_at, suggested, created_at, consecutive_failures)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)
  `).run(id, r.name, r.enabled, r.schedule_kind, r.preset, r.cron, r.time_of_day, r.weekday, r.timezone, r.focus, r.tier_bias,
    r.batch_size, r.next_run_at, r.suggested, nowIso());
  return id;
}

export function updateRoutine(db: Db, id: string, patch: Partial<RoutineRow>): void {
  const keys = Object.keys(patch) as (keyof RoutineRow)[];
  if (keys.length === 0) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  db.prepare(`UPDATE routines SET ${sets} WHERE id = ?`).run(...keys.map((k) => (patch[k] ?? null) as string | number | null), id);
}

export function deleteRoutine(db: Db, id: string): boolean {
  return db.prepare("DELETE FROM routines WHERE id = ?").run(id).changes > 0;
}

export function dueRoutines(db: Db, nowIsoStr: string): RoutineRow[] {
  return db.prepare("SELECT * FROM routines WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?").all(nowIsoStr) as RoutineRow[];
}

// ---------- stats ----------

export function countsByStatus(db: Db): Record<string, number> {
  const rows = db.prepare("SELECT status, COUNT(*) AS n FROM research_items GROUP BY status").all() as { status: string; n: number }[];
  const out: Record<string, number> = { unseen: 0, seen: 0, saved: 0, dismissed: 0 };
  for (const r of rows) out[r.status] = r.n;
  return out;
}
