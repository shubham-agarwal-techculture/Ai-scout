// Routine schedules (PROMPT.md section 11): presets and cron, evaluated in the routine's IANA zone.

import { CronExpressionParser } from "cron-parser";
import { SCHEDULE } from "./config";

export type Preset = "every_6h" | "daily" | "weekdays" | "weekly";

export interface ScheduleSpec {
  kind: "preset" | "cron";
  preset?: Preset | null;
  cron?: string | null;
  timeOfDay?: string | null; // "HH:MM" local to timezone
  weekday?: number | null; // 0 = Sunday .. 6 = Saturday
  timezone: string;
}

export function validateTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function validateCron(expr: string): string | null {
  try {
    CronExpressionParser.parse(expr, { currentDate: new Date() });
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "invalid cron expression";
  }
}

export function validateTimeOfDay(t: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}

// Returns the cron expression a preset maps to, or null for the interval preset.
export function cronFor(spec: ScheduleSpec): string | null {
  if (spec.kind === "cron") return spec.cron ?? null;
  if (spec.preset === "every_6h") return null;
  const [h, m] = (spec.timeOfDay ?? "08:00").split(":").map((x) => Number(x));
  if (spec.preset === "weekdays") return `${m} ${h} * * 1-5`;
  if (spec.preset === "weekly") return `${m} ${h} * * ${spec.weekday ?? 1}`;
  return `${m} ${h} * * *`;
}

export function nextRunAt(spec: ScheduleSpec, from: Date): Date {
  if (spec.kind === "preset" && spec.preset === "every_6h") {
    return new Date(from.getTime() + SCHEDULE.everyHours * 3_600_000);
  }
  const expr = cronFor(spec);
  if (!expr) throw new Error("schedule has no expression");
  const it = CronExpressionParser.parse(expr, { currentDate: from, tz: spec.timezone });
  return it.next().toDate();
}

export function describeSchedule(spec: ScheduleSpec): string {
  const at = spec.timeOfDay ?? "08:00";
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  if (spec.kind === "cron") return `cron ${spec.cron} (${spec.timezone})`;
  switch (spec.preset) {
    case "every_6h":
      return "every 6 hours";
    case "daily":
      return `daily at ${at} (${spec.timezone})`;
    case "weekdays":
      return `weekdays at ${at} (${spec.timezone})`;
    case "weekly":
      return `${days[spec.weekday ?? 1]}s at ${at} (${spec.timezone})`;
    default:
      return "unscheduled";
  }
}
