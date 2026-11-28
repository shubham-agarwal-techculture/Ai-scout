import { describe, expect, it } from "vitest";
import { selectBatch, tierDeficit } from "@/lib/scout/curator";
import type { Tier } from "@/lib/config";
import { candidate } from "./fixtures";

const FAMILIES = ["optimization", "architectures", "training-data", "evaluation", "safety", "theory", "agents", "healthcare", "causal", "robotics"];

// A realistic pool: mixed tiers, many families, several sources.
function pool(size: number) {
  const tiers: Tier[] = ["reputed", "niche", "ignored"];
  return Array.from({ length: size }, (_, n) =>
    candidate({
      n,
      tier: tiers[n % 3],
      topicFamily: FAMILIES[n % FAMILIES.length],
      sourceAdapter: n % 4 === 0 ? "openalex" : "arxiv",
      venue: n % 5 === 0 ? `venue-${n % 7}` : null,
      primaryOrg: `org-${n % 11}`,
      region: ["north-america", "europe", "asia", "unknown"][n % 4],
      signalScore: (n * 37) % 100,
    }),
  );
}

describe("curator", () => {
  it("fills the batch to target with tier shares within tolerance", () => {
    const sel = selectBatch(pool(200), { target: 100, tierBias: "any" });
    expect(sel.selected).toHaveLength(100);
    expect(sel.partial).toBe(false);
    const share = (t: Tier) => sel.tierCounts[t] / 100;
    expect(Math.abs(share("reputed") - 0.4)).toBeLessThanOrEqual(0.06);
    expect(Math.abs(share("niche") - 0.35)).toBeLessThanOrEqual(0.06);
    expect(Math.abs(share("ignored") - 0.25)).toBeLessThanOrEqual(0.06);
  });

  it("never pads a short pool and reports the shortfall", () => {
    const sel = selectBatch(pool(30), { target: 100, tierBias: "any" });
    expect(sel.selected.length).toBeLessThan(100);
    expect(sel.partial).toBe(true);
    expect(sel.reasons.join(" ")).toMatch(/batch short by/);
  });

  it("keeps any one topic family under its cap", () => {
    const sel = selectBatch(pool(200), { target: 100, tierBias: "any" });
    const perFamily = new Map<string, number>();
    for (const c of sel.selected) perFamily.set(c.topicFamily, (perFamily.get(c.topicFamily) ?? 0) + 1);
    for (const n of perFamily.values()) expect(n).toBeLessThanOrEqual(40);
  });

  it("takes a pinned item even when its signal is the lowest", () => {
    const low = candidate({ n: 999, tier: "ignored", signalScore: 0, topicFamily: "theory" });
    const sel = selectBatch([...pool(120), low], { target: 50, tierBias: "any", pinned: [low.identityKey] });
    expect(sel.selected.map((c) => c.identityKey)).toContain(low.identityKey);
  });

  it("filters to one tier when a tier bias is set", () => {
    const sel = selectBatch(pool(200), { target: 20, tierBias: "ignored" });
    expect(sel.selected.every((c) => c.tier === "ignored")).toBe(true);
  });

  it("reports how far each tier is from its quota, so the planner can aim at gaps", () => {
    const deficit = tierDeficit({ tierCounts: { reputed: 40, niche: 0, ignored: 0 } }, 100, "any");
    expect(deficit.reputed).toBe(0);
    expect(deficit.niche).toBe(35);
    expect(deficit.ignored).toBe(25);
  });
});
