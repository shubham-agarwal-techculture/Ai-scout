import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextRunAt, validateCron, validateTimezone } from "@/lib/schedule";
import { openMemoryDb, type Db } from "@/lib/db";
import * as repo from "@/lib/repo";
import { resolveDraft, defaultDraft, rowFieldsFor } from "@/lib/routines";

// Stub the orchestrator so the scheduler test asserts scheduling without starting a real scout.
const requestScout = vi.fn(() => ({ runId: "run_stub", reused: false }));
vi.mock("@/lib/scout/orchestrator", () => ({ requestScout: (...args: unknown[]) => requestScout(...(args as [])) }));

const { tickScheduler } = await import("@/lib/scheduler");

describe("schedules", () => {
  it("computes the next weekday 08:00 in the routine's timezone", () => {
    // Saturday 28 Nov 2026, 05:30 in Asia/Kolkata (IST, UTC+5:30).
    const from = new Date("2026-11-28T00:00:00.000Z");
    const next = nextRunAt({ kind: "cron", cron: "0 8 * * 1-5", timezone: "Asia/Kolkata" }, from);
    expect(next.toISOString()).toBe("2026-11-30T02:30:00.000Z"); // Monday 08:00 IST
  });

  it("runs every 6 hours from now for the interval preset", () => {
    const from = new Date("2026-11-28T00:00:00.000Z");
    const next = nextRunAt({ kind: "preset", preset: "every_6h", timezone: "UTC" }, from);
    expect(next.toISOString()).toBe("2026-11-28T06:00:00.000Z");
  });

  it("rejects bad cron and unknown timezones", () => {
    expect(validateCron("not a cron")).not.toBeNull();
    expect(validateCron("0 8 * * 1-5")).toBeNull();
    expect(validateTimezone("Mars/Olympus")).toBe(false);
    expect(validateTimezone("Europe/Berlin")).toBe(true);
  });

  it("requires a weekday for a weekly preset", () => {
    const draft = { ...defaultDraft(), name: "Weekly sweep", preset: "weekly" as const, weekday: null };
    const r = resolveDraft(draft);
    expect("error" in r && r.error).toMatch(/weekday/);
  });

  it("keeps the batch size inside the allowed range", () => {
    const r = resolveDraft({ ...defaultDraft(), name: "Too big", batchSize: 500 });
    expect("error" in r).toBe(true);
  });
});

describe("scheduler catch-up", () => {
  let db: Db;

  beforeEach(() => {
    db = openMemoryDb();
    requestScout.mockClear();
  });

  it("runs an overdue routine once and moves it to a future slot", () => {
    const draft = { ...defaultDraft(), name: "Daily", preset: "daily" as const, timeOfDay: "08:00", timezone: "UTC" };
    const resolved = resolveDraft(draft);
    if ("error" in resolved) throw new Error(resolved.error);
    const id = repo.insertRoutine(db, { ...rowFieldsFor(draft, resolved.spec, new Date("2026-11-20T08:00:00Z")), suggested: 0 });

    const now = new Date("2026-11-28T09:00:00Z");
    const started = tickScheduler(now, db);
    expect(started).toEqual([id]);
    expect(requestScout).toHaveBeenCalledTimes(1);
    const row = repo.getRoutine(db, id);
    expect(new Date(row!.next_run_at!).getTime()).toBeGreaterThan(now.getTime());
  });

  it("does not run a disabled routine", () => {
    const draft = { ...defaultDraft(), name: "Paused", enabled: false, preset: "daily" as const, timezone: "UTC" };
    const resolved = resolveDraft(draft);
    if ("error" in resolved) throw new Error(resolved.error);
    repo.insertRoutine(db, { ...rowFieldsFor(draft, resolved.spec, null), suggested: 0 });
    expect(tickScheduler(new Date("2026-11-28T09:00:00Z"), db)).toEqual([]);
  });
});
