import { afterEach, describe, expect, it, vi } from "vitest";
import { blockAdapter, blockedAdapters, blockedUntil, isBlocked } from "@/lib/sources/breaker";

afterEach(() => {
  globalThis.__scoutBreaker?.clear();
  vi.useRealTimers();
});

describe("adapter breaker", () => {
  it("blocks for the full daily quota when the service says so", () => {
    blockAdapter("openalex", 62_000);
    expect(isBlocked("openalex")).toBe(true);
    expect(blockedAdapters()).toContain("openalex");
    expect(blockedUntil("openalex")).not.toBeNull();
  });

  it("uses a short burst cooldown when there is no Retry-After, not an hour", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-28T00:00:00Z"));
    blockAdapter("arxiv", null);
    expect(isBlocked("arxiv")).toBe(true);
    vi.setSystemTime(new Date("2026-11-28T00:06:00Z"));
    expect(isBlocked("arxiv")).toBe(false);
  });
});
