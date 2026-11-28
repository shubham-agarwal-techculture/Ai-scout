// Adapter registry. Optional adapters report themselves disabled instead of failing the scout.

import type { AdapterName, Lead, SearchOptions } from "./types";
import { normalizeTitle } from "../text";
import { RateLimitError } from "../http";
import { blockAdapter } from "./breaker";
import { searchArxiv } from "./arxiv";
import { searchOpenAlex } from "./openalex";
import { searchOpenReview, searchSemanticScholar, searchWeb, semanticScholarEnabled, webSearchEnabled } from "./others";

// OpenAlex filter strings. Work types were verified against the live API: article, preprint,
// report, and dissertation are valid; "proceedings-article" is not.
export const FILTERS = {
  // Ignored: low attention, older, with an abstract to judge.
  ignored: "cited_by_count:<5,publication_year:2014-2024,has_abstract:true,type:article|preprint|report|dissertation",
  // Niche: mid attention.
  niche: "cited_by_count:5-300,publication_year:2016-2026,has_abstract:true,type:article|preprint",
};

export function adapterStatus(): Record<AdapterName, { enabled: boolean; reason?: string }> {
  return {
    arxiv: { enabled: true },
    openalex: { enabled: true },
    openreview: { enabled: true },
    semantic_scholar: semanticScholarEnabled() ? { enabled: true } : { enabled: false, reason: "SEMANTIC_SCHOLAR_API_KEY not set" },
    web: webSearchEnabled() ? { enabled: true } : { enabled: false, reason: "WEB_SEARCH_API_KEY not set" },
  };
}

const STOP = new Set(["the", "and", "for", "with", "from", "into", "study", "studies", "using", "based", "over", "under", "about", "their"]);

// OpenAlex and web search match loosely (a word in a footnote is enough). A lead must share most
// of the query's content words with its title or abstract, or it is dropped before judging.
export function relevantTo(query: string, lead: Pick<Lead, "title" | "abstract">): boolean {
  const terms = [...new Set(normalizeTitle(query).split(" "))].filter((t) => t.length > 2 && !STOP.has(t));
  if (terms.length === 0) return true;
  const words = new Set(normalizeTitle(`${lead.title} ${lead.abstract ?? ""}`).split(" "));
  const hits = terms.filter((t) => words.has(t)).length;
  const need = terms.length <= 2 ? terms.length : Math.ceil(terms.length * 0.6);
  return hits >= need;
}

export async function runAdapter(name: AdapterName, query: string, opts: SearchOptions = {}): Promise<Lead[]> {
  try {
    return await runAdapterUnsafe(name, query, opts);
  } catch (err) {
    if (err instanceof RateLimitError) blockAdapter(name, err.retryAfterSec);
    throw err;
  }
}

async function runAdapterUnsafe(name: AdapterName, query: string, opts: SearchOptions): Promise<Lead[]> {
  switch (name) {
    case "arxiv":
      return searchArxiv(query, opts);
    case "openalex":
      return (await searchOpenAlex(query, opts)).filter((l) => relevantTo(query, l));
    case "openreview":
      return (await searchOpenReview(query, opts)).filter((l) => relevantTo(query, l));
    case "semantic_scholar":
      return (await searchSemanticScholar(query, opts)).filter((l) => relevantTo(query, l));
    case "web":
      return (await searchWeb(query, opts)).filter((l) => relevantTo(query, l));
  }
}
