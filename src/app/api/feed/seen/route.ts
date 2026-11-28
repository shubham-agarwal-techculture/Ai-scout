import { z } from "zod";
import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";

export const dynamic = "force-dynamic";

const Body = z.object({ ids: z.array(z.string().max(64)).max(200) });

// Marks cards that scrolled into view. Dedup uses "appended", not "seen", so this never re-admits anything.
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "ids must be an array of strings" }, { status: 400 });
  const updated = repo.markSeen(getDb(), parsed.data.ids);
  return Response.json({ updated });
}
