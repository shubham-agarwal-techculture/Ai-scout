import { describe, expect, it } from "vitest";
import { aliasesOf, arxivVersionOf, identityKey, normalizeUrl, stripArxivVersion } from "@/lib/identity";
import { titleSimilarity } from "@/lib/text";

describe("identity keys", () => {
  it("strips arXiv versions so every version shares one identity", () => {
    expect(stripArxivVersion("2401.00001v3")).toBe("2401.00001");
    expect(arxivVersionOf("2401.00001v3")).toBe(3);
  });

  it("normalizes arXiv abs and pdf URLs to the same key", () => {
    expect(normalizeUrl("https://arxiv.org/abs/2401.00001v2")).toBe("arxiv:2401.00001");
    expect(normalizeUrl("https://www.arxiv.org/pdf/2401.00001v5.pdf")).toBe("arxiv:2401.00001");
  });

  it("prefers arXiv id over DOI", () => {
    const key = identityKey({ title: "X", authors: [], url: "https://example.org", arxivId: "2401.00001v2", doi: "10.1/abc" });
    expect(key).toBe("arxiv:2401.00001");
  });

  it("falls back to normalized title plus author surnames", () => {
    const a = identityKey({ title: "Attention Is All You Need!", authors: ["Ashish Vaswani", "Noam Shazeer"], url: "https://a.org/x" });
    const b = identityKey({ title: "attention is all you need", authors: ["A. Vaswani", "N. Shazeer"], url: "https://b.org/y" });
    expect(a).toBe(b);
  });

  it("records URL, arXiv, and DOI aliases for lookup", () => {
    const aliases = aliasesOf({ title: "T", authors: [], url: "https://arxiv.org/abs/2401.00001v1", arxivId: "2401.00001", doi: "10.1/ABC" });
    expect(aliases).toEqual(
      expect.arrayContaining([
        { type: "url", value: "arxiv:2401.00001" },
        { type: "arxiv", value: "2401.00001" },
        { type: "doi", value: "10.1/abc" },
      ]),
    );
  });
});

describe("near-duplicate titles", () => {
  it("treats a retitled-by-casing paper as the same title", () => {
    expect(titleSimilarity("Attention Is All You Need", "attention is all you need.")).toBeGreaterThanOrEqual(0.92);
  });

  it("keeps unrelated titles apart", () => {
    expect(titleSimilarity("Sparse attention for long context", "Causal discovery from interventional data")).toBeLessThan(0.5);
  });
});
