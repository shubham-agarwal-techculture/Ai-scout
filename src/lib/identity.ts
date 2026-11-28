// Canonical identity for a research work (PROMPT.md section 5).
// Key precedence: arXiv id (no version), DOI, OpenReview forum, Semantic Scholar id, then title + authors.

import { normalizeTitle, surname } from "./text";

export interface IdentityInput {
  title: string;
  authors: string[];
  url: string;
  arxivId?: string | null;
  doi?: string | null;
  openreviewId?: string | null;
  s2Id?: string | null;
}

export interface Alias {
  type: "url" | "arxiv" | "doi" | "openreview" | "s2" | "title";
  value: string;
}

export function stripArxivVersion(id: string): string {
  return id.trim().replace(/v\d+$/i, "");
}

export function arxivVersionOf(id: string): number | null {
  const m = id.trim().match(/v(\d+)$/i);
  return m ? Number(m[1]) : null;
}

export function normalizeDoi(doi: string): string {
  return doi.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
}

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const arx = u.pathname.match(/^\/(abs|pdf)\/([^?#]+?)(\.pdf)?$/);
    if (host.endsWith("arxiv.org") && arx) return `arxiv:${stripArxivVersion(arx[2])}`;
    const path = u.pathname.replace(/\/+$/, "");
    return `${host}${path}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

export function identityKey(input: IdentityInput): string {
  if (input.arxivId) return `arxiv:${stripArxivVersion(input.arxivId)}`;
  if (input.doi) return `doi:${normalizeDoi(input.doi)}`;
  if (input.openreviewId) return `openreview:${input.openreviewId}`;
  if (input.s2Id) return `s2:${input.s2Id}`;
  const surnames = input.authors.slice(0, 3).map(surname).filter(Boolean).join(",");
  return `title:${normalizeTitle(input.title)}|authors:${surnames}`;
}

export function aliasesOf(input: IdentityInput): Alias[] {
  const out: Alias[] = [{ type: "url", value: normalizeUrl(input.url) }];
  if (input.arxivId) out.push({ type: "arxiv", value: stripArxivVersion(input.arxivId) });
  if (input.doi) out.push({ type: "doi", value: normalizeDoi(input.doi) });
  if (input.openreviewId) out.push({ type: "openreview", value: input.openreviewId });
  if (input.s2Id) out.push({ type: "s2", value: input.s2Id });
  out.push({ type: "title", value: normalizeTitle(input.title) });
  return out;
}
