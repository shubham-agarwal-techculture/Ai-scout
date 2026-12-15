import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { itemView, runView } from "@/lib/present";
import { requestScout } from "@/lib/scout/orchestrator";
import { fillHighlights } from "@/lib/scout/highlight";
import { BATCH } from "@/lib/config";

export const dynamic = "force-dynamic";

// Items after a cursor (feed position). When the backlog is empty the UI asks for a scout;
// on a brand-new feed this route starts the cold start itself.
export async function GET(req: Request) {
  const db = getDb();
  const url = new URL(req.url);
  const after = Number(url.searchParams.get("after") ?? 0) || 0;
  const limit = Math.min(Number(url.searchParams.get("limit") ?? BATCH.scroll) || BATCH.scroll, 50);
  const tier = url.searchParams.get("tier");

  if (repo.feedCount(db) === 0 && !repo.activeRunByTrigger(db, "cold_start") && repo.listRuns(db, 50).every((r) => r.trigger !== "cold_start")) {
    requestScout({ trigger: "cold_start", invokedBy: "system" }, db);
  }

  // Older items may predate the highlight column; fill them before serving so every card has a gist.
  fillHighlights(db, 80);

  const page = repo.feedAfter(db, after, limit, tier);
  const active = repo.activeRun(db);
  return Response.json({
    items: page.items.map(itemView),
    cursor: page.cursor,
    more: page.more,
    activeRun: active ? runView(active) : null,
  });
}
