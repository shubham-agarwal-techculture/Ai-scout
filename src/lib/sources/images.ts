// Finds one picture per item, in this order:
//   1. arXiv: Figure 1 from the paper's HTML version (about 2023 on), else the first usable figure.
//      Other sources: the page's social preview image (og:image, then twitter:image).
//      An image URL already used by another item is rejected: it is almost always a site banner.
//   2. Optional AI illustration, only when an image provider is configured (see imagegen.ts).
//      It is labelled as generated everywhere it appears.
//   3. Otherwise the card shows a plain placeholder.
// A lookup that finds nothing is recorded so it is not repeated. A lookup blocked by rate limits is
// deferred and tried again on a later run, as is an illustration that could not be made.

import { LIMITS } from "../config";
import type { Db } from "../db";
import { politeFetch } from "../http";
import * as repo from "../repo";
import { blockAdapter, isBlocked } from "./breaker";

export type ImageSource = "paper_figure" | "page_image" | "ai_illustration";

export type ImageLookup =
  | { status: "found"; url: string; source: "paper_figure" | "page_image" }
  | { status: "none" }
  | { status: "deferred" };

export function absoluteHttpUrl(src: string, base: string): string | null {
  try {
    const u = new URL(src.trim(), base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

const decodeAttr = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

// Figures smaller than this are usually icons or inline glyphs, not the paper's own figure.
const MIN_FIGURE_WIDTH = 200;

export interface FigureCandidate {
  src: string;
  width: number | null;
  number: number | null;
}

// Every figure in a LaTeXML page that has a usable image. <img> is used for raster figures and
// <object data="…svg"> for vector figures; both are read.
export function figureCandidates(html: string): FigureCandidate[] {
  const figures = html.match(/<figure[^>]*class="[^"]*ltx_figure[^"]*"[\s\S]*?<\/figure>/gi) ?? [];
  const out: FigureCandidate[] = [];
  for (const fig of figures) {
    const tag = fig.match(/<(img|object)\b[^>]*>/i)?.[0];
    if (!tag) continue;
    const src = tag.match(/\s(?:src|data)="([^"]+)"/i)?.[1];
    if (!src || /logo|icon|badge/i.test(src)) continue;
    const width = Number(tag.match(/\swidth="(\d+)"/i)?.[1] ?? NaN);
    const caption = fig.match(/<figcaption[\s\S]*?<\/figcaption>/i)?.[0].replace(/<[^>]+>/g, " ") ?? "";
    const number = Number(caption.match(/Figure\s+(\d+)/i)?.[1] ?? NaN);
    out.push({
      src: decodeAttr(src),
      width: Number.isNaN(width) ? null : width,
      number: Number.isNaN(number) ? null : number,
    });
  }
  return out;
}

// arXiv writes two kinds of figure paths. "2507.11357v1/fig.png" is relative to /html/ (the paper's
// ID is the first segment). "x1.png" is relative to the paper's own directory. Both are handled.
// The paper ID without its version, so "2507.11357" and "2507.11357v1" compare equal.
const baseId = (s: string) => s.replace(/v\d+$/, "");

export function resolveFigureSrc(src: string, pageUrl: string): string | null {
  const page = new URL(pageUrl);
  const pageNoSlash = page.href.replace(/\/+$/, "");
  const last = pageNoSlash.split("/").pop() ?? "";
  const first = src.includes("/") ? src.split("/")[0] : "";
  const idPrefixed = first !== "" && /^\d{4}\.\d{4,5}/.test(first) && baseId(first) === baseId(last);
  if (idPrefixed) return absoluteHttpUrl(src, new URL("./", pageNoSlash).href);
  return absoluteHttpUrl(src, `${pageNoSlash}/`);
}

// Figure 1 first (the paper's overview). Figures without a number keep document order after the numbered ones.
export function figureFromArxivHtml(html: string, pageUrl: string): string | null {
  const usable = figureCandidates(html).filter((c) => c.width === null || c.width >= MIN_FIGURE_WIDTH);
  const rank = (c: FigureCandidate) => c.number ?? Number.MAX_SAFE_INTEGER;
  const ordered = [...usable].sort((a, b) => rank(a) - rank(b));
  for (const c of ordered) {
    const url = resolveFigureSrc(c.src, pageUrl);
    if (url) return url;
  }
  return null;
}

// Social preview image from the head of a page. Attribute order varies between sites, so both are tried.
export function pageImage(html: string, pageUrl: string): string | null {
  const head = html.slice(0, 200_000);
  for (const name of ["og:image", "og:image:url", "twitter:image", "twitter:image:src"]) {
    const direct = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)["']`, "i");
    const reversed = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${name}["']`, "i");
    const raw = (head.match(direct) ?? head.match(reversed))?.[1];
    if (!raw) continue;
    const url = absoluteHttpUrl(decodeAttr(raw), pageUrl);
    if (url) return url;
  }
  return null;
}

export async function lookupImage(item: { arxivId: string | null; arxivVersion: number | null; primaryUrl: string }): Promise<ImageLookup> {
  if (item.arxivId) {
    if (isBlocked("arxiv")) return { status: "deferred" };
    const version = item.arxivVersion ? `v${item.arxivVersion}` : "";
    const res = await politeFetch(`https://arxiv.org/html/${item.arxivId}${version}`, {
      timeoutMs: LIMITS.pageTimeoutMs,
      maxBytes: 3_000_000,
    });
    if (res.status === 429) {
      blockAdapter("arxiv", res.retryAfterSec);
      return { status: "deferred" };
    }
    // 404 means there is no HTML version (older papers). That is final, not a failure to retry.
    if (res.status >= 400) return { status: "none" };
    const url = figureFromArxivHtml(res.text, res.url);
    return url ? { status: "found", url, source: "paper_figure" } : { status: "none" };
  }

  const res = await politeFetch(item.primaryUrl, { timeoutMs: LIMITS.pageTimeoutMs, maxBytes: 600_000 });
  if (res.status >= 400 || !/html/i.test(res.contentType)) return { status: "none" };
  const url = pageImage(res.text, res.url);
  return url ? { status: "found", url, source: "page_image" } : { status: "none" };
}

// Makes an AI illustration for an item and returns the URL the card should load, or null for "no image".
export type Illustrate = (row: repo.ItemRow) => Promise<string | null>;

export interface FillOptions {
  // Only set when an image provider is configured. Undefined means "no illustrations".
  illustrate?: Illustrate;
  // How many illustrations one run may make. Keeps the cost of a run bounded.
  illustrationBudget?: number;
  limit?: number;
}

export interface FillResult {
  checked: number;
  illustrated: number;
  // Set when illustrations stopped early, for example because the provider rejected the key.
  illustrationError: string | null;
}

// Fills pictures for unchecked items, newest first, within a time budget.
// Errors on one item never stop the batch.
export async function fillImages(db: Db, budgetMs: number, opts: FillOptions = {}): Promise<FillResult> {
  const deadline = Date.now() + budgetMs;
  const limit = opts.limit ?? 200;
  let budget = opts.illustrationBudget ?? 0;
  const result: FillResult = { checked: 0, illustrated: 0, illustrationError: null };

  for (const row of repo.itemsNeedingImages(db, limit)) {
    if (Date.now() > deadline) break;

    let lookup: ImageLookup;
    try {
      lookup = await lookupImage({ arxivId: row.arxiv_id, arxivVersion: row.arxiv_version, primaryUrl: row.primary_url });
    } catch {
      // Network errors and timeouts are treated as "none" so the item is not retried forever.
      lookup = { status: "none" };
    }
    if (lookup.status === "deferred") continue;

    if (lookup.status === "found" && repo.imageUseCount(db, lookup.url) === 0) {
      repo.setItemImage(db, row.id, lookup.url, lookup.source);
      result.checked++;
      continue;
    }

    // No usable real picture. Illustrate it if the provider is set up and this run still has budget.
    if (opts.illustrate && result.illustrationError === null) {
      if (budget <= 0) continue; // left unchecked so a later run can illustrate it
      try {
        const url = await opts.illustrate(row);
        budget--;
        if (url) {
          repo.setItemImage(db, row.id, url, "ai_illustration");
          result.illustrated++;
        } else {
          repo.setItemImage(db, row.id, null, null);
        }
        result.checked++;
      } catch (err) {
        // Stop illustrating for this run; the item stays unchecked and is tried again later.
        result.illustrationError = err instanceof Error ? err.message : "illustration failed";
      }
      continue;
    }

    if (opts.illustrate && result.illustrationError !== null) continue;
    repo.setItemImage(db, row.id, null, null);
    result.checked++;
  }
  return result;
}
