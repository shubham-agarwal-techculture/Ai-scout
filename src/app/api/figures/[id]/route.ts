import { readFigure } from "@/lib/sources/imagegen";

export const dynamic = "force-dynamic";

// Serves an AI illustration saved by the scout. The lookup validates the item id, so no path comes from the request.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const figure = readFigure(id);
  if (!figure) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(figure.bytes), {
    headers: { "content-type": figure.type, "cache-control": "public, max-age=86400" },
  });
}
