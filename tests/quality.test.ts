import { describe, expect, it } from "vitest";
import { checkClaim } from "@/lib/scout/quality";
import { parseArxivAtom } from "@/lib/sources/arxiv";
import { relevantTo } from "@/lib/sources/index";
import { BANNED_PHRASES } from "@/lib/config";
import { excerptClaim } from "@/lib/text";

describe("claim gate", () => {
  it("rejects filler the reader cannot learn from", () => {
    const r = checkClaim("This paper explores the design space of sparse attention in long contexts.");
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/filler/);
  });

  it("rejects a claim that is too short to say anything", () => {
    expect(checkClaim("Short claim.").ok).toBe(false);
  });

  it("accepts a specific claim", () => {
    expect(checkClaim("We show that sparse attention loses retrieval accuracy beyond 64k tokens on three benchmarks.").ok).toBe(true);
  });

  it("bans the phrases listed in the spec", () => {
    for (const p of ["explores", "delves", "novel framework", "rapidly evolving", "paves the way", "leverages"]) {
      expect(BANNED_PHRASES).toContain(p);
    }
  });
});

describe("arXiv Atom parsing", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2401.00001v2</id>
    <updated>2024-01-03T00:00:00Z</updated>
    <published>2024-01-02T00:00:00Z</published>
    <title>  Sparse   Attention Revisited  </title>
    <summary>  We study sparse attention on retrieval. </summary>
    <author><name>Ada Lovelace</name><arxiv:affiliation>Google DeepMind</arxiv:affiliation></author>
    <author><name>Alan Turing</name></author>
    <arxiv:comment>Accepted at ICLR 2026</arxiv:comment>
    <link href="http://arxiv.org/pdf/2401.00001v2" rel="related" type="application/pdf" title="pdf"/>
  </entry>
</feed>`;

  it("reads ids, versions, authors, institutions, and the author's comment", () => {
    const [lead] = parseArxivAtom(xml, "sparse attention");
    expect(lead.arxivId).toBe("2401.00001");
    expect(lead.arxivVersion).toBe(2);
    expect(lead.title).toBe("Sparse Attention Revisited");
    expect(lead.authors).toEqual(["Ada Lovelace", "Alan Turing"]);
    expect(lead.affiliations).toEqual([{ name: "Google DeepMind", country: null }]);
    expect(lead.comment).toBe("Accepted at ICLR 2026");
    expect(lead.workType).toBe("preprint");
  });
});

describe("claim extraction", () => {
  it("states what the paper contributes, not the background sentence before it", () => {
    const abstract =
      "Reinforcement learning from human feedback has become the dominant paradigm for aligning language models. We propose a rubric-guided reward that reduces reward hacking on held-out preference sets.";
    expect(excerptClaim(abstract)).toMatch(/^We propose/);
  });

  it("falls back to the first usable sentence when no sentence states a contribution", () => {
    const abstract = "Large language models are now used across many domains and many workloads in practice today.";
    expect(excerptClaim(abstract)).toBe(abstract);
  });
});

describe("query relevance", () => {
  it("keeps a lead whose title and abstract carry the query terms", () => {
    expect(relevantTo("sparse attention retrieval", { title: "Sparse attention for retrieval", abstract: "..." })).toBe(true);
  });

  it("drops an off-topic lead that matched a single common word", () => {
    expect(relevantTo("sparse attention retrieval", { title: "Dental imaging of retrieval artifacts", abstract: "Radiology." })).toBe(false);
  });
});
