// OpenAlex adapter: works search, DOI/arXiv lookup, and enrichment (venue, citations, institutions).
// Rate limits surface as RateLimitError so the breaker can route work elsewhere.

import { LIMITS } from "../config";
import { politeFetch, politeJson, assertOk, RateLimitError } from "../http";
import type { Affiliation, Lead, SearchOptions } from "./types";

export interface OAWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_year?: number | null;
  publication_date?: string | null;
  type?: string | null;
  cited_by_count?: number | null;
  abstract_inverted_index?: Record<string, number[]> | null;
  primary_location?: { landing_page_url?: string | null; source?: { display_name?: string | null } | null } | null;
  open_access?: { oa_url?: string | null } | null;
  ids?: { arxiv?: string | null; doi?: string | null } | null;
  authorships?: { author?: { display_name?: string | null } | null; institutions?: { display_name?: string | null; country_code?: string | null }[] }[];
}

// Optional account params. OPENALEX_API_KEY gives a separate quota; CONTACT_EMAIL joins the polite pool.
function accountParams(): string {
  const parts: string[] = [];
  if (process.env.CONTACT_EMAIL) parts.push(`mailto=${encodeURIComponent(process.env.CONTACT_EMAIL)}`);
  if (process.env.OPENALEX_API_KEY) parts.push(`api_key=${encodeURIComponent(process.env.OPENALEX_API_KEY)}`);
  return parts.join("&");
}

export function reconstructAbstract(inv?: Record<string, number[]> | null): string | null {
  if (!inv) return null;
  const words: [number, string][] = [];
  for (const [word, positions] of Object.entries(inv)) for (const p of positions) words.push([p, word]);
  if (words.length === 0) return null;
  words.sort((a, b) => a[0] - b[0]);
  return words.map((w) => w[1]).join(" ");
}

export function mapWork(w: OAWork, query: string): Lead | null {
  const title = (w.display_name ?? w.title ?? "").replace(/\s+/g, " ").trim();
  if (!title) return null;
  const arxivRaw = w.ids?.arxiv ?? (w.doi && /10\.48550\/arxiv\./i.test(w.doi) ? w.doi.split(/arxiv\./i)[1] : null);
  const arxivId = arxivRaw ? arxivRaw.replace(/^https?:\/\/arxiv\.org\/abs\//i, "").replace(/v\d+$/i, "") : null;
  const affiliations: Affiliation[] = [];
  const authors: string[] = [];
  for (const a of w.authorships ?? []) {
    if (a.author?.display_name) authors.push(a.author.display_name);
    for (const inst of a.institutions ?? []) {
      if (inst.display_name) affiliations.push({ name: inst.display_name, country: inst.country_code ?? null });
    }
  }
  const doi = w.doi ? w.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "") : null;
  const url = w.primary_location?.landing_page_url ?? (doi ? `https://doi.org/${doi}` : w.id);
  return {
    adapter: "openalex",
    query,
    title,
    url: arxivId ? `https://arxiv.org/abs/${arxivId}` : url,
    pdfUrl: w.open_access?.oa_url ?? null,
    authors,
    publishedAt: w.publication_date ?? (w.publication_year ? `${w.publication_year}-01-01` : null),
    year: w.publication_year ?? null,
    venue: w.primary_location?.source?.display_name ?? null,
    abstract: reconstructAbstract(w.abstract_inverted_index),
    arxivId,
    arxivVersion: null,
    doi,
    citations: w.cited_by_count ?? null,
    affiliations,
    workType: w.type ?? null,
  };
}

export async function searchOpenAlex(query: string, opts: SearchOptions = {}): Promise<Lead[]> {
  const perPage = opts.maxResults ?? LIMITS.maxResultsPerQuery;
  const filter = opts.filter ? `&filter=${encodeURIComponent(opts.filter)}` : "";
  const account = accountParams() ? `&${accountParams()}` : "";
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}${filter}&per-page=${perPage}&sort=publication_date:desc${account}`;
  const data = await politeJson<{ results: OAWork[] }>(url, { timeoutMs: 30_000 });
  return (data.results ?? []).map((w) => mapWork(w, query)).filter((l): l is Lead => l !== null);
}

// Raw work for one arXiv id. Returns null when OpenAlex does not know the paper.
// Throws RateLimitError when the quota is exhausted.
export async function fetchArxivWorkRaw(arxivId: string): Promise<OAWork | null> {
  const account = accountParams() ? `?${accountParams()}` : "";
  const url = `https://api.openalex.org/works/doi:10.48550/arXiv.${arxivId}${account}`;
  const res = await politeFetch(url, { timeoutMs: 15_000 });
  if (res.status === 404) return null;
  assertOk(res, url);
  return JSON.parse(res.text) as OAWork;
}

export { RateLimitError };
