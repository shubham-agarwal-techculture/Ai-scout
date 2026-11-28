// Scheduler (PROMPT.md section 11). Ticks every minute inside the Node server process.
// Catch-up: a routine whose next run is in the past runs once, then moves to the next future slot.
// Missed intervals are not replayed one by one.

import { getDb, type Db } from "./db";
import * as repo from "./repo";
import { nextRunAt, type ScheduleSpec } from "./schedule";
import { requestScout } from "./scout/orchestrator";
import { SCHEDULE } from "./config";

export function specOf(r: repo.RoutineRow): ScheduleSpec {
  return {
    kind: r.schedule_kind,
    preset: (r.preset as ScheduleSpec["preset"]) ?? null,
    cron: r.cron,
    timeOfDay: r.time_of_day,
    weekday: r.weekday,
    timezone: r.timezone,
  };
}

export function tickScheduler(now: Date = new Date(), db: Db = getDb()): string[] {
  const started: string[] = [];
  for (const r of repo.dueRoutines(db, now.toISOString())) {
    const next = nextRunAt(specOf(r), now).toISOString();
    if (!repo.activeRunByTrigger(db, "scheduled", r.id)) {
      requestScout({ trigger: "scheduled", routineId: r.id, invokedBy: "system" }, db);
      started.push(r.id);
    }
    // Advance even when coalesced, so a busy routine does not build a backlog.
    repo.updateRoutine(db, r.id, { next_run_at: next });
  }
  return started;
}

export function ensureSuggestedRoutine(db: Db = getDb()): void {
  const exists = db.prepare("SELECT 1 FROM routines WHERE suggested = 1").get();
  if (exists) return;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const spec: ScheduleSpec = { kind: "preset", preset: "daily", timeOfDay: "08:00", timezone, weekday: null };
  repo.insertRoutine(db, {
    name: SCHEDULE.suggestedRoutineName,
    enabled: 0,
    schedule_kind: "preset",
    preset: "daily",
    cron: null,
    time_of_day: "08:00",
    weekday: null,
    timezone,
    focus: null,
    tier_bias: "any",
    batch_size: 15,
    next_run_at: nextRunAt(spec, new Date()).toISOString(),
    suggested: 1,
  } as Omit<repo.RoutineRow, "id" | "created_at" | "last_run_at" | "last_status" | "consecutive_failures"> & { id?: string });
}

export function startScheduler(): void {
  if (globalThis.__scoutScheduler) return;
  globalThis.__scoutScheduler = setInterval(() => {
    try {
      tickScheduler();
    } catch (err) {
      console.error("[scout] scheduler tick failed", err);
    }
  }, 60_000);
  // Catch-up on start: runs anything that came due while the server was down, once.
  tickScheduler();
}

declare global {
  // eslint-disable-next-line no-var
  var __scoutScheduler: ReturnType<typeof setInterval> | undefined;
}
