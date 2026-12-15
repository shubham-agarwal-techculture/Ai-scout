import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { itemView } from "@/lib/present";
import { fillHighlights } from "@/lib/scout/highlight";

export const dynamic = "force-dynamic";

// Saved items, newest save first. Only "saved" status is listed here.
export async function GET() {
  const db = getDb();
  fillHighlights(db, 80);
  const items = repo.savedItems(db).map((r) => itemView(r));
  return Response.json({ items });
}
