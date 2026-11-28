import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { runView } from "@/lib/present";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const db = getDb();
  const run = repo.getRun(db, id);
  if (!run) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json({ run: runView(run), decisions: repo.decisionCounts(db, id) });
}
