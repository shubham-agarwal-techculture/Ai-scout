// SQLite connection (WAL) and schema (PROMPT.md section 13, plus staging and routine columns).
// One connection per process, cached on globalThis so Next dev hot reloads do not open many handles.

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type Db = Database.Database;

// Bump when the schema changes. Every statement below is idempotent (IF NOT EXISTS).
// Version 3: image columns. Version 4: layman highlight on every card.
const SCHEMA_VERSION = 4;

const ADDED_COLUMNS: { table: string; column: string; ddl: string }[] = [
  { table: "research_items", column: "image_url", ddl: "ALTER TABLE research_items ADD COLUMN image_url TEXT" },
  { table: "research_items", column: "image_source", ddl: "ALTER TABLE research_items ADD COLUMN image_source TEXT" },
  { table: "research_items", column: "image_checked_at", ddl: "ALTER TABLE research_items ADD COLUMN image_checked_at TEXT" },
  { table: "research_items", column: "highlight", ddl: "ALTER TABLE research_items ADD COLUMN highlight TEXT" },
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS research_items (
  id TEXT PRIMARY KEY,
  identity_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  authors_json TEXT NOT NULL DEFAULT '[]',
  published_at TEXT,
  year INTEGER,
  venue TEXT,
  primary_url TEXT NOT NULL,
  pdf_url TEXT,
  source_tier TEXT NOT NULL,
  topics_json TEXT NOT NULL DEFAULT '[]',
  topic_family TEXT NOT NULL,
  claim TEXT NOT NULL,
  claim_source TEXT NOT NULL,
  highlight TEXT,
  why_it_matters TEXT NOT NULL,
  novelty_note TEXT NOT NULL,
  progress_note TEXT,
  prior_item_id TEXT,
  origin TEXT NOT NULL,
  routine_id TEXT,
  scout_run_id TEXT,
  fetched_at TEXT,
  status TEXT NOT NULL DEFAULT 'unseen',
  abstract TEXT,
  arxiv_id TEXT,
  arxiv_version INTEGER,
  primary_org TEXT,
  region TEXT,
  citations INTEGER,
  source_adapter TEXT NOT NULL,
  signal_score REAL NOT NULL DEFAULT 0,
  image_url TEXT,
  image_source TEXT,
  image_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_status ON research_items(status);
CREATE INDEX IF NOT EXISTS idx_items_arxiv ON research_items(arxiv_id);

CREATE TABLE IF NOT EXISTS identity_aliases (
  alias_type TEXT NOT NULL,
  alias_value TEXT NOT NULL,
  identity_key TEXT NOT NULL,
  PRIMARY KEY (alias_type, alias_value)
);
CREATE INDEX IF NOT EXISTS idx_alias_key ON identity_aliases(identity_key);

CREATE TABLE IF NOT EXISTS feed_items (
  position INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL UNIQUE,
  appended_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scout_runs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  trigger TEXT NOT NULL,
  invoked_by TEXT NOT NULL DEFAULT 'system',
  routine_id TEXT,
  focus TEXT,
  tier_bias TEXT NOT NULL DEFAULT 'any',
  url TEXT,
  brain TEXT,
  agent_id TEXT,
  sdk_run_id TEXT,
  target INTEGER NOT NULL,
  plan_json TEXT NOT NULL DEFAULT '[]',
  leads INTEGER NOT NULL DEFAULT 0,
  fetched INTEGER NOT NULL DEFAULT 0,
  admitted INTEGER NOT NULL DEFAULT 0,
  duplicate INTEGER NOT NULL DEFAULT 0,
  no_progress INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  status_text TEXT,
  partial_reason TEXT,
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_created ON scout_runs(created_at);

CREATE TABLE IF NOT EXISTS scout_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  lead_url TEXT NOT NULL,
  title TEXT,
  decision TEXT NOT NULL,
  reason TEXT,
  identity_key TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_decisions_run ON scout_decisions(run_id);

CREATE TABLE IF NOT EXISTS staged_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  card_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staged_run ON staged_candidates(run_id);

CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  schedule_kind TEXT NOT NULL,
  preset TEXT,
  cron TEXT,
  time_of_day TEXT,
  weekday INTEGER,
  timezone TEXT NOT NULL,
  focus TEXT,
  tier_bias TEXT NOT NULL DEFAULT 'any',
  batch_size INTEGER NOT NULL DEFAULT 15,
  last_run_at TEXT,
  next_run_at TEXT,
  last_status TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  suggested INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS planner_queries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query TEXT NOT NULL,
  adapter TEXT NOT NULL,
  family TEXT,
  intent TEXT,
  run_id TEXT,
  ran_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_queries_ran ON planner_queries(ran_at);

-- Enrichment cache: OpenAlex work per arXiv id (payload NULL means "not found"). Saves quota.
CREATE TABLE IF NOT EXISTS enrichment_cache (
  arxiv_id TEXT PRIMARY KEY,
  payload_json TEXT,
  fetched_at TEXT NOT NULL
);
`;

declare global {
  // eslint-disable-next-line no-var
  var __scoutDb: Db | undefined;
}

export function dbPath(): string {
  // An empty value (a copied .env.example) means "not set". Always absolute: the agent's MCP child
  // runs from another working directory and must open the same file.
  return path.resolve(/*turbopackIgnore: true*/ process.env.SCOUT_DB_PATH || path.join(process.cwd(), "data", "scout.db"));
}

export function getDb(): Db {
  if (globalThis.__scoutDb) return globalThis.__scoutDb;
  const file = dbPath();
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  globalThis.__scoutDb = db;
  return db;
}

export function migrate(db: Db): void {
  const current = db.pragma("user_version", { simple: true }) as number;
  if (current >= SCHEMA_VERSION) return;
  db.exec("BEGIN");
  try {
    db.exec(SCHEMA);
    for (const { table, column, ddl } of ADDED_COLUMNS) {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some((c) => c.name === column)) db.exec(ddl);
    }
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// Test helper: a fresh in-memory database.
export function openMemoryDb(): Db {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}
