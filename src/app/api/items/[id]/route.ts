import { z } from "zod";
import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { itemView } from "@/lib/present";

export const dynamic = "force-dynamic";

const Body = z.object({ status: z.enum(["unseen", "seen", "saved", "dismissed"]) });

// Save, dismiss, or restore an item. Dismissed items never return; saved items stay in Saved.
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "status must be unseen, seen, saved, or dismissed" }, { status: 400 });
  const db = getDb();
  if (!repo.setItemStatus(db, id, parsed.data.status)) return Response.json({ error: "not found" }, { status: 404 });
  const row = repo.findItem(db, id);
  return Response.json({ item: row ? itemView(row) : null });
}
