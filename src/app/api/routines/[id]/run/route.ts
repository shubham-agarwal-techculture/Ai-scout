import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { requestScout } from "@/lib/scout/orchestrator";

export const dynamic = "force-dynamic";

// Run now. This does not move next_run_at; the schedule keeps its own timing.
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const db = getDb();
  const routine = repo.getRoutine(db, id);
  if (!routine) return Response.json({ error: "not found" }, { status: 404 });
  const { runId, reused } = requestScout({ trigger: "scheduled", routineId: id, invokedBy: "user" }, db);
  return Response.json({ runId, reused }, { status: reused ? 200 : 202 });
}
