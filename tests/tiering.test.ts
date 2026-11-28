import { describe, expect, it } from "vitest";
import { assignTier, type TierInput } from "@/lib/scout/tiering";

const base: TierInput = {
  title: "A method for sparse routing",
  abstract: "We propose a routing method and evaluate it on three benchmarks.",
  venue: null,
  comment: null,
  affiliations: [],
  citations: null,
  ageDays: 100,
};

describe("tiering rules", () => {
  it("marks a formal venue as reputed and names it", () => {
    const r = assignTier({ ...base, venue: "NeurIPS 2025" });
    expect(r.tier).toBe("reputed");
    expect(r.reason).toBe("Formal venue: neurips");
  });

  it("uses the author's comment for a venue, never the arXiv field as the reason", () => {
    const r = assignTier({ ...base, venue: "arXiv", comment: "Accepted at ICLR 2026" });
    expect(r.tier).toBe("reputed");
    expect(r.reason).toBe("Formal venue: iclr");
  });

  it("does not treat a workshop paper as reputed just because it names a conference", () => {
    const r = assignTier({ ...base, venue: "ICML Workshop on Efficient Models" });
    expect(r.tier).not.toBe("reputed");
  });

  it("needs a formal record for a lab to count", () => {
    const withoutRecord = assignTier({ ...base, affiliations: [{ name: "Google DeepMind" }], citations: 0 });
    expect(withoutRecord.tier).not.toBe("reputed");
    const withRecord = assignTier({ ...base, affiliations: [{ name: "Google DeepMind" }], citations: 12 });
    expect(withRecord.tier).toBe("reputed");
  });

  it("marks old, barely cited work as overlooked", () => {
    const r = assignTier({ ...base, citations: 1, ageDays: 700 });
    expect(r.tier).toBe("ignored");
    expect(r.reason).toMatch(/citations after/);
  });

  it("marks negative or replication results as overlooked once they are older than 90 days", () => {
    const r = assignTier({ ...base, title: "Scaling claims: a negative result", ageDays: 200 });
    expect(r.tier).toBe("ignored");
  });

  it("keeps a recent negative result in the niche tier until it has had time", () => {
    const r = assignTier({ ...base, title: "Scaling claims: a negative result", ageDays: 10 });
    expect(r.tier).toBe("niche");
  });

  it("says plainly when there is no abstract to judge", () => {
    const r = assignTier({ ...base, abstract: null });
    expect(r.tier).toBe("niche");
    expect(r.reason).toMatch(/No abstract/);
  });
});
