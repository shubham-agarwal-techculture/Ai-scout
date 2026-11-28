import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { routineView } from "@/lib/present";
import { defaultDraft, nextFor, resolveDraft, rowFieldsFor, RoutinePatch } from "@/lib/routines";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = getDb();
  const routines = repo.listRoutines(db).map((r) => routineView(r, repo.listRuns(db, 10, r.id)));
  return Response.json({ routines });
}

export async function POST(req: Request) {
  const parsed = RoutinePatch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "invalid routine" }, { status: 400 });

  const draft = { ...defaultDraft(), ...parsed.data };
  if (!parsed.data.name) return Response.json({ error: "name is required" }, { status: 400 });
  const resolved = resolveDraft(draft);
  if ("error" in resolved) return Response.json({ error: resolved.error }, { status: 400 });

  const now = new Date();
  const db = getDb();
  const id = repo.insertRoutine(db, {
    ...rowFieldsFor(draft, resolved.spec, draft.enabled ? nextFor(resolved.spec, now) : null),
    suggested: 0,
  });
  const row = repo.getRoutine(db, id);
  return Response.json({ routine: row ? routineView(row) : null }, { status: 201 });
}
