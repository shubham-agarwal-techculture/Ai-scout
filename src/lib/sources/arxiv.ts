// arXiv API adapter (Atom feed). Rate limited to one request per ~3 seconds by http.ts.

import { XMLParser } from "fast-xml-parser";
import { LIMITS } from "../config";
import { assertOk, politeFetch } from "../http";
import type { Lead, SearchOptions } from "./types";

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", removeNSPrefix: true, isArray: (name) => name === "entry" || name === "author" || name === "link" || name === "category" });

function asArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

const clean = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");

interface AtomEntry {
  id: string;
  title: string;
  summary?: string;
  published?: string;
  author?: { name: string; affiliation?: string | string[] } | { name: string; affiliation?: string | string[] }[];
  link?: { "@_href": string; "@_title"?: string; "@_type"?: string }[];
  comment?: string;
  journal_ref?: string;
  doi?: string;
}

export function parseArxivAtom(xml: string, query: string): Lead[] {
  const doc = parser.parse(xml);
  const entries = asArray<AtomEntry>(doc?.feed?.entry);
  const leads: Lead[] = [];
  for (const e of entries) {
    const idUrl = clean(e.id);
    const m = idUrl.match(/arxiv\.org\/abs\/([^v\s]+(?:\/\d+)?)(v(\d+))?$/i);
    if (!m) continue;
    const arxivId = m[1];
    const version = m[3] ? Number(m[3]) : 1;
    const links = asArray(e.link);
    const pdf = links.find((l) => l["@_title"] === "pdf")?.["@_href"] ?? `https://arxiv.org/pdf/${arxivId}v${version}`;
    const authorEntries = asArray(e.author);
    const authors = authorEntries.map((a) => clean(a.name)).filter(Boolean);
    // Institutions come from arxiv:affiliation on each author. They drive the lab rule and region.
    const affiliations = [...new Set(authorEntries.flatMap((a) => asArray(a.affiliation).map(clean)).filter(Boolean))].map((name) => ({ name, country: null }));
    leads.push({
      adapter: "arxiv",
      query,
      title: clean(e.title),
      url: `https://arxiv.org/abs/${arxivId}`,
      pdfUrl: pdf,
      authors,
      publishedAt: e.published ? clean(e.published) : null,
      year: e.published ? Number(clean(e.published).slice(0, 4)) : null,
      venue: null,
      abstract: clean(e.summary) || null,
      arxivId,
      arxivVersion: version,
      doi: e.doi ? clean(e.doi) : null,
      affiliations,
      workType: "preprint",
      comment: [clean(e.comment), clean(e.journal_ref)].filter(Boolean).join(" | ") || null,
    });
  }
  return leads;
}

export async function searchArxiv(query: string, opts: SearchOptions & { sortByDate?: boolean } = {}): Promise<Lead[]> {
  const max = opts.maxResults ?? LIMITS.maxResultsPerQuery;
  const search = `all:"${query.replace(/"/g, "")}"`;
  const params = new URLSearchParams({
    search_query: search,
    start: "0",
    max_results: String(max),
    sortBy: "submittedDate",
    sortOrder: "descending",
  });
  const url = `https://export.arxiv.org/api/query?${params.toString()}`;
  const res = await politeFetch(url, { timeoutMs: 30_000 });
  assertOk(res, url);
  return parseArxivAtom(res.text, query);
}

// Batch lookup used by the progress checker (up to 50 ids per request).
export async function lookupArxivIds(ids: string[]): Promise<Lead[]> {
  const out: Lead[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const params = new URLSearchParams({ id_list: chunk.join(","), max_results: String(chunk.length) });
    const url = `https://export.arxiv.org/api/query?${params.toString()}`;
    const res = await politeFetch(url, { timeoutMs: 30_000 });
    assertOk(res, url);
    out.push(...parseArxivAtom(res.text, "progress_check"));
  }
  return out;
}
