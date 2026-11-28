import { z } from "zod";
import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { runView } from "@/lib/present";
import { requestScout } from "@/lib/scout/orchestrator";

export const dynamic = "force-dynamic";

const Body = z.object({
  trigger: z.enum(["cold_start", "scroll", "manual"]),
  focus: z.string().max(200).optional().nullable(),
  tierBias: z.enum(["any", "reputed", "niche", "ignored"]).optional(),
  url: z.string().url().max(500).optional().nullable(),
});

export async function GET() {
  const active = repo.activeRun(getDb());
  return Response.json({ activeRun: active ? runView(active) : null });
}

// Starts (or joins) a scout. Scroll requests coalesce, so a second scroll never starts a second run.
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "invalid request" }, { status: 400 });
  const { runId, reused } = requestScout({
    trigger: parsed.data.trigger,
    invokedBy: "user",
    focus: parsed.data.focus ?? null,
    tierBias: parsed.data.tierBias ?? "any",
    url: parsed.data.url ?? null,
  });
  return Response.json({ runId, reused }, { status: reused ? 200 : 202 });
}
