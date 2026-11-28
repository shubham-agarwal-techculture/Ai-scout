// Manual scouting by URL: turns an address the user pasted into one lead. arXiv links use the
// arXiv record (so the metadata is exact); any other page is read once with the fetcher.

import { normalizeUrl } from "../identity";
import { lookupArxivIds } from "./arxiv";
import { fetchPrimary } from "./fetcher";
import type { Lead } from "./types";

export async function leadFromUrl(url: string): Promise<Lead | null> {
  const key = normalizeUrl(url);
  if (key.startsWith("arxiv:")) {
    const [lead] = await lookupArxivIds([key.slice("arxiv:".length)]);
    return lead ?? null;
  }
  const page = await fetchPrimary(url);
  if (!page?.title) return null;
  return {
    adapter: "web",
    query: url,
    title: page.title,
    url,
    authors: [],
    abstract: page.description ?? page.excerpt.slice(0, 1500),
    affiliations: [],
    needsFetch: false,
  };
}
