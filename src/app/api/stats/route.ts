import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { runView } from "@/lib/present";
import { blockedUntil, blockedAdapters } from "@/lib/sources/breaker";
import { adapterStatus } from "@/lib/sources/index";
import type { AdapterName } from "@/lib/sources/types";
import { cursorEnabled } from "@/lib/brain/cursor";
import { llmEnabled, llmModel } from "@/lib/llm";
import { queueInfo } from "@/lib/scout/queue";

export const dynamic = "force-dynamic";

// Health and coverage at a glance. "caughtUp" means the last two scroll runs admitted nothing,
// so the UI can say so plainly instead of spinning.
export async function GET() {
  const db = getDb();
  const lastScroll = repo.lastScrollRuns(db, 2);
  const caughtUp = lastScroll.length === 2 && lastScroll.every((r) => r.status !== "running" && r.admitted === 0);
  const active = repo.activeRun(db);
  const adapters = adapterStatus();
  const blocked = blockedAdapters();

  return Response.json({
    total: repo.feedCount(db),
    saved: repo.savedItems(db).length,
    tiers: repo.tierCounts(db),
    activeRun: active ? runView(active) : null,
    queue: queueInfo(),
    caughtUp,
    engine: {
      brain: cursorEnabled() ? "cursor_agent" : null,
      llm: llmEnabled() ? llmModel() : null,
      mode: cursorEnabled() ? "cursor_agent" : llmEnabled() ? "llm" : "metadata_only",
    },
    adapters: (Object.keys(adapters) as AdapterName[]).map((name) => ({
      name,
      ...adapters[name],
      blockedUntil: blocked.includes(name) ? blockedUntil(name) : null,
    })),
  });
}
