import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { routineView } from "@/lib/present";
import { draftFromRow, nextFor, resolveDraft, rowFieldsFor, RoutinePatch } from "@/lib/routines";
export const dynamic = "force-dynamic";

// Partial update: the body is merged over the stored routine. Pausing is enabled: false.
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const db = getDb();
  const existing = repo.getRoutine(db, id);
  if (!existing) return Response.json({ error: "not found" }, { status: 404 });

  const parsed = RoutinePatch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "invalid routine" }, { status: 400 });

  const draft = { ...draftFromRow(existing), ...parsed.data };
  const resolved = resolveDraft(draft);
  if ("error" in resolved) return Response.json({ error: resolved.error }, { status: 400 });

  // Recompute the next run only when the schedule changed or the routine was just re-enabled.
  const scheduleChanged = ["scheduleKind", "preset", "cron", "timeOfDay", "weekday", "timezone"].some((k) => k in parsed.data);
  const reEnabled = draft.enabled && existing.enabled !== 1;
  const nextRun = !draft.enabled
    ? null
    : scheduleChanged || reEnabled || !existing.next_run_at
      ? nextFor(resolved.spec, new Date())
      : new Date(existing.next_run_at);

  repo.updateRoutine(db, id, rowFieldsFor(draft, resolved.spec, nextRun));
  const row = repo.getRoutine(db, id);
  return Response.json({ routine: row ? routineView(row, repo.listRuns(db, 10, id)) : null });
}

// Deleting a routine keeps every item it already added to the feed.
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const removed = repo.deleteRoutine(getDb(), id);
  return removed ? Response.json({ ok: true }) : Response.json({ error: "not found" }, { status: 404 });
}
