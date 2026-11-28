// Routine validation and row mapping, shared by the routines API routes.
// Create fills defaults; update merges the patch over the stored routine so a partial PATCH
// never resets fields it did not mention.

import { z } from "zod";
import { BATCH } from "./config";
import type { RoutineRow } from "./repo";
import { cronFor, nextRunAt, validateCron, validateTimeOfDay, validateTimezone, type ScheduleSpec } from "./schedule";

export const RoutineFields = z.object({
  name: z.string().trim().min(1, "name is required").max(80),
  enabled: z.boolean(),
  scheduleKind: z.enum(["preset", "cron"]),
  preset: z.enum(["every_6h", "daily", "weekdays", "weekly"]).nullable(),
  cron: z.string().max(100).nullable(),
  timeOfDay: z.string().nullable(),
  weekday: z.number().int().min(0).max(6).nullable(),
  timezone: z.string().min(1),
  focus: z.string().max(200).nullable(),
  tierBias: z.enum(["any", "reputed", "niche", "ignored"]),
  batchSize: z.number().int().min(BATCH.routineMin).max(BATCH.routineMax),
});

export type RoutineDraft = z.infer<typeof RoutineFields>;

// The request body is a partial draft; every field is optional.
export const RoutinePatch = RoutineFields.partial();

export function defaultDraft(): RoutineDraft {
  return {
    name: "",
    enabled: true,
    scheduleKind: "preset",
    preset: "daily",
    cron: null,
    timeOfDay: "08:00",
    weekday: null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    focus: null,
    tierBias: "any",
    batchSize: BATCH.routine,
  };
}

export function draftFromRow(r: RoutineRow): RoutineDraft {
  return {
    name: r.name,
    enabled: r.enabled === 1,
    scheduleKind: r.schedule_kind,
    preset: (r.preset as RoutineDraft["preset"]) ?? null,
    cron: r.cron,
    timeOfDay: r.time_of_day,
    weekday: r.weekday,
    timezone: r.timezone,
    focus: r.focus,
    tierBias: r.tier_bias as RoutineDraft["tierBias"],
    batchSize: r.batch_size,
  };
}

// Checks the merged draft and returns the schedule it resolves to.
export function resolveDraft(draft: RoutineDraft): { spec: ScheduleSpec } | { error: string } {
  const parsed = RoutineFields.safeParse(draft);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "invalid routine" };
  if (!validateTimezone(draft.timezone)) return { error: `unknown timezone "${draft.timezone}"` };

  if (draft.scheduleKind === "cron") {
    if (!draft.cron) return { error: "cron expression is required" };
    const err = validateCron(draft.cron);
    if (err) return { error: `invalid cron: ${err}` };
    return { spec: { kind: "cron", cron: draft.cron, timezone: draft.timezone } };
  }

  if (!draft.preset) return { error: "preset is required" };
  const timeOfDay = draft.timeOfDay ?? "08:00";
  if (draft.preset !== "every_6h" && !validateTimeOfDay(timeOfDay)) return { error: "time must be HH:MM" };
  if (draft.preset === "weekly" && draft.weekday === null) return { error: "weekday is required for weekly" };
  return {
    spec: {
      kind: "preset",
      preset: draft.preset,
      timeOfDay,
      weekday: draft.weekday ?? 1,
      timezone: draft.timezone,
    },
  };
}

export function nextFor(spec: ScheduleSpec, from: Date): Date {
  return nextRunAt(spec, from);
}

// Columns for insert or update. The cron column keeps the expression the schedule actually uses.
export function rowFieldsFor(draft: RoutineDraft, spec: ScheduleSpec, nextRun: Date | null) {
  return {
    name: draft.name,
    enabled: draft.enabled ? 1 : 0,
    schedule_kind: draft.scheduleKind,
    preset: spec.kind === "preset" ? (spec.preset ?? null) : null,
    cron: spec.kind === "cron" ? (spec.cron ?? null) : cronFor(spec),
    time_of_day: spec.kind === "preset" ? (spec.timeOfDay ?? null) : null,
    weekday: spec.kind === "preset" && spec.preset === "weekly" ? (spec.weekday ?? null) : null,
    timezone: draft.timezone,
    focus: draft.focus?.trim() || null,
    tier_bias: draft.tierBias,
    batch_size: draft.batchSize,
    next_run_at: nextRun ? nextRun.toISOString() : null,
  };
}