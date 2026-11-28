import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { itemView } from "@/lib/present";

export const dynamic = "force-dynamic";

// Saved items, newest save first. Only "saved" status is listed here.
export async function GET() {
  const items = repo.savedItems(getDb()).map((r) => itemView(r));
  return Response.json({ items });
}
