export type AdapterName = "arxiv" | "openalex" | "openreview" | "semantic_scholar" | "web";

export interface Affiliation {
  name: string;
  country?: string | null;
}

// A lead is a raw candidate from a search adapter. It becomes a card only after judging.
export interface Lead {
  adapter: AdapterName;
  query: string;
  title: string;
  url: string;
  pdfUrl?: string | null;
  authors: string[];
  publishedAt?: string | null;
  year?: number | null;
  venue?: string | null;
  abstract?: string | null;
  arxivId?: string | null;
  arxivVersion?: number | null;
  doi?: string | null;
  openreviewId?: string | null;
  s2Id?: string | null;
  citations?: number | null;
  affiliations: Affiliation[];
  workType?: string | null;
  comment?: string | null;
  // Set when the adapter returned only a snippet, so the fetcher must read the page.
  needsFetch?: boolean;
}

export interface SearchOptions {
  maxResults?: number;
  // OpenAlex filter string, e.g. "cited_by_count:<5,publication_year:2015-2024".
  filter?: string;
}

export function ageDaysOf(publishedAt?: string | null, now = new Date()): number | null {
  if (!publishedAt) return null;
  const t = Date.parse(publishedAt);
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / 86_400_000);
}
