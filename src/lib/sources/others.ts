// OpenReview, Semantic Scholar, and web search adapters. Each one is optional and reports
// itself unavailable instead of throwing when its key or service is missing.

import { LIMITS } from "../config";
import { politeFetch, politeJson } from "../http";
import type { Lead, SearchOptions } from "./types";

// OpenReview public API: notes search across venues. Returns forum notes with titles and abstracts.
export async function searchOpenReview(query: string, opts: SearchOptions = {}): Promise<Lead[]> {
  const limit = opts.maxResults ?? LIMITS.maxResultsPerQuery;
  const url = `https://api2.openreview.net/notes/search?term=${encodeURIComponent(query)}&limit=${limit}&source=forum`;
  const data = await politeJson<{ notes?: any[] }>(url, { timeoutMs: 25_000 });
  const val = (x: any) => (x && typeof x === "object" && "value" in x ? x.value : x);
  const leads: Lead[] = [];
  for (const n of data.notes ?? []) {
    const c = n.content ?? {};
    const title = String(val(c.title) ?? "").replace(/\s+/g, " ").trim();
    if (!title) continue;
    const authors: string[] = Array.isArray(val(c.authors)) ? val(c.authors) : [];
    const forum = String(n.forum ?? n.id);
    const ms = typeof n.pdate === "number" ? n.pdate : typeof n.cdate === "number" ? n.cdate : null;
    const publishedAt = ms ? new Date(ms).toISOString() : null;
    leads.push({
      adapter: "openreview",
      query,
      title,
      url: `https://openreview.net/forum?id=${forum}`,
      pdfUrl: `https://openreview.net/pdf?id=${forum}`,
      authors,
      publishedAt,
      year: publishedAt ? Number(publishedAt.slice(0, 4)) : null,
      venue: String(val(c.venue) ?? "") || null,
      abstract: String(val(c.abstract) ?? "").replace(/\s+/g, " ").trim() || null,
      openreviewId: forum,
      affiliations: [],
      workType: "preprint",
    });
  }
  return leads;
}

export function semanticScholarEnabled(): boolean {
  return Boolean(process.env.SEMANTIC_SCHOLAR_API_KEY);
}

export async function searchSemanticScholar(query: string, opts: SearchOptions = {}): Promise<Lead[]> {
  const key = process.env.SEMANTIC_SCHOLAR_API_KEY;
  if (!key) throw new Error("SEMANTIC_SCHOLAR_API_KEY not set");
  const limit = Math.min(opts.maxResults ?? LIMITS.maxResultsPerQuery, 100);
  const fields = "title,authors,year,venue,abstract,externalIds,citationCount,publicationDate,url,openAccessPdf";
  const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${limit}&fields=${fields}`;
  const res = await politeFetch(url, { headers: { "x-api-key": key }, timeoutMs: 25_000 });
  if (res.status >= 400) throw new Error(`Semantic Scholar HTTP ${res.status}`);
  const data = JSON.parse(res.text) as { data?: any[] };
  return (data.data ?? []).map((p): Lead => {
    const ext = p.externalIds ?? {};
    return {
      adapter: "semantic_scholar",
      query,
      title: String(p.title ?? "").trim(),
      url: ext.ArXiv ? `https://arxiv.org/abs/${ext.ArXiv}` : p.url,
      pdfUrl: p.openAccessPdf?.url ?? null,
      authors: (p.authors ?? []).map((a: any) => a.name),
      publishedAt: p.publicationDate ?? (p.year ? `${p.year}-01-01` : null),
      year: p.year ?? null,
      venue: p.venue || null,
      abstract: p.abstract ?? null,
      arxivId: ext.ArXiv ?? null,
      doi: ext.DOI ?? null,
      s2Id: p.paperId ?? null,
      citations: p.citationCount ?? null,
      affiliations: [],
      workType: null,
    };
  }).filter((l) => l.title && l.url);
}

export function webSearchEnabled(): boolean {
  return Boolean(process.env.WEB_SEARCH_API_KEY) && (process.env.WEB_SEARCH_PROVIDER ?? "brave") === "brave";
}

// Brave Search API. Results are snippets, so each lead is marked for fetching.
export async function searchWeb(query: string, opts: SearchOptions = {}): Promise<Lead[]> {
  const key = process.env.WEB_SEARCH_API_KEY;
  if (!key) throw new Error("WEB_SEARCH_API_KEY not set");
  const count = Math.min(opts.maxResults ?? 10, 20);
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`;
  const data = await politeJson<{ web?: { results?: any[] } }>(url, { headers: { "X-Subscription-Token": key, accept: "application/json" }, timeoutMs: 20_000 });
  return (data.web?.results ?? []).map((r): Lead => ({
    adapter: "web",
    query,
    title: String(r.title ?? "").replace(/<[^>]+>/g, "").trim(),
    url: String(r.url),
    authors: [],
    publishedAt: r.page_age ?? null,
    year: null,
    venue: null,
    abstract: r.description ? String(r.description).replace(/<[^>]+>/g, "") : null,
    affiliations: [],
    needsFetch: true,
  })).filter((l) => l.title && l.url.startsWith("http"));
}
