// Shared HTTP helper: timeout, size cap, per-host spacing, retries on transient errors, and a
// typed RateLimitError so callers can stop using an adapter whose quota is exhausted.

import { LIMITS } from "./config";

const lastCall = new Map<string, number>();

// Minimum gap between calls to one host. arXiv asks for about one request every three seconds.
const MIN_GAP_MS: Record<string, number> = {
  "export.arxiv.org": 3100,
  // Paper pages (used for figures) share arXiv's rate limits, so they get the same spacing.
  "arxiv.org": 3100,
  "api.openalex.org": 120,
  "api.semanticscholar.org": 1100,
  "api2.openreview.net": 500,
};

// Retry-After longer than this means a daily quota, not a burst: fail fast and block the adapter.
const MAX_RETRY_WAIT_SEC = 60;

export class RateLimitError extends Error {
  readonly host: string;
  readonly retryAfterSec: number | null;
  constructor(host: string, retryAfterSec: number | null) {
    super(`rate limited by ${host}${retryAfterSec ? ` (retry after ${retryAfterSec}s)` : ""}`);
    this.name = "RateLimitError";
    this.host = host;
    this.retryAfterSec = retryAfterSec;
  }
}

function userAgent(): string {
  const contact = process.env.CONTACT_EMAIL;
  return `AIResearchScout/0.1${contact ? ` (mailto:${contact})` : ""}`;
}

interface FetchResult {
  status: number;
  text: string;
  contentType: string;
  retryAfterSec: number | null;
  // The URL after redirects. Relative links in the body resolve against this.
  url: string;
}

export async function politeFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number; maxBytes?: number } = {},
): Promise<FetchResult> {
  const transientDelays = [8_000, 20_000];
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchOnce(url, init);
      if (res.status === 429 && res.retryAfterSec !== null && res.retryAfterSec <= MAX_RETRY_WAIT_SEC && attempt < 2) {
        await sleep(res.retryAfterSec * 1000);
        continue;
      }
      if (res.status >= 500 && attempt < transientDelays.length) {
        await sleep(transientDelays[attempt]);
        continue;
      }
      return res;
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "AbortError" || /aborted|timeout/i.test(err.message));
      if (timedOut && attempt < transientDelays.length) {
        await sleep(transientDelays[attempt]);
        continue;
      }
      throw err;
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchOnce(url: string, init: RequestInit & { timeoutMs?: number; maxBytes?: number }): Promise<FetchResult> {
  const host = new URL(url).host;
  const gap = MIN_GAP_MS[host] ?? 250;
  const wait = (lastCall.get(host) ?? 0) + gap - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall.set(host, Date.now());

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? LIMITS.pageTimeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: { "user-agent": userAgent(), accept: "*/*", ...(init.headers as Record<string, string>) },
    });
    const ra = res.headers.get("retry-after");
    const retryAfterSec = ra && /^\d+$/.test(ra.trim()) ? Number(ra) : null;
    const contentType = res.headers.get("content-type") ?? "";
    const max = init.maxBytes ?? 2_000_000;
    const buf = await res.arrayBuffer();
    const text = new TextDecoder().decode(buf.byteLength > max ? buf.slice(0, max) : buf);
    return { status: res.status, text, contentType, retryAfterSec, url: res.url || url };
  } finally {
    clearTimeout(timer);
  }
}

// Throws RateLimitError on 429, a plain Error on other failures, and returns the body otherwise.
export function assertOk(res: FetchResult, url: string): void {
  const host = new URL(url).host;
  if (res.status === 429) throw new RateLimitError(host, res.retryAfterSec);
  if (res.status >= 400) throw new Error(`HTTP ${res.status} from ${host}`);
}

export async function politeJson<T>(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const res = await politeFetch(url, init);
  assertOk(res, url);
  return JSON.parse(res.text) as T;
}
