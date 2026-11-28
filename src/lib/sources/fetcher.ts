// Fetcher (PROMPT.md section 4.3). Reads a primary page for leads that only came as snippets.
// Respects timeouts and size caps. Never stores whole pages; only a short excerpt is kept.

import { LIMITS } from "../config";
import { politeFetch } from "../http";

export interface FetchedPage {
  title: string | null;
  description: string | null;
  excerpt: string;
}

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

export function parsePage(html: string): FetchedPage {
  const meta = (name: string) => {
    const re = new RegExp(`<meta[^>]+(?:name|property)=["'](?:${name})["'][^>]*content=["']([^"']+)["']`, "i");
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:name|property)=["'](?:${name})["']`, "i");
    return (html.match(re) ?? html.match(re2))?.[1] ? decode((html.match(re) ?? html.match(re2))![1]) : null;
  };
  const title = meta("og:title") ?? (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ? decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)![1]) : null);
  const description = meta("description") ?? meta("og:description");
  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return { title, description, excerpt: decode(body).slice(0, 2000) };
}

export async function fetchPrimary(url: string): Promise<FetchedPage | null> {
  try {
    const res = await politeFetch(url, { timeoutMs: LIMITS.pageTimeoutMs, maxBytes: 1_000_000 });
    if (res.status >= 400) return null;
    if (!/html|text/i.test(res.contentType)) return null;
    return parsePage(res.text);
  } catch {
    return null;
  }
}
