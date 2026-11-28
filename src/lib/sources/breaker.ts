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

// A 429 with a long Retry-After is a daily quota: block until it resets. A 429 with no header is
// usually a burst limit, which clears in minutes, so the block is short. Blocking an hour for a
// burst would switch a source off for the whole session.
const BURST_COOLDOWN_SEC = 300;

export function blockAdapter(name: AdapterName | "openalex", retryAfterSec: number | null): void {
  const until = Date.now() + (retryAfterSec ?? BURST_COOLDOWN_SEC) * 1000;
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
