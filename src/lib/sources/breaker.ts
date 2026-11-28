// Adapter circuit breaker. When an adapter reports a daily quota (long Retry-After), it is
// blocked until that time. The planner then routes its work to another adapter, and the run
// records why, so a blocked service never stalls or silently empties the feed.

import type { AdapterName } from "./types";

declare global {
  // eslint-disable-next-line no-var
  var __scoutBreaker: Map<string, number> | undefined;
}

function table(): Map<string, number> {
  if (!globalThis.__scoutBreaker) globalThis.__scoutBreaker = new Map();
  return globalThis.__scoutBreaker;
}

export function blockAdapter(name: AdapterName | "openalex", retryAfterSec: number | null): void {
  const until = Date.now() + (retryAfterSec ?? 3600) * 1000;
  table().set(name, until);
}

export function isBlocked(name: AdapterName): boolean {
  const until = table().get(name);
  if (until === undefined) return false;
  if (Date.now() >= until) {
    table().delete(name);
    return false;
  }
  return true;
}

export function blockedAdapters(): AdapterName[] {
  const names: AdapterName[] = ["arxiv", "openalex", "openreview", "semantic_scholar", "web"];
  return names.filter(isBlocked);
}

export function blockedUntil(name: AdapterName): string | null {
  const until = table().get(name);
  return until && until > Date.now() ? new Date(until).toISOString() : null;
}
