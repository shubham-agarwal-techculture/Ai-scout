import { beforeEach, describe, expect, it } from "vitest";
import { openMemoryDb, type Db } from "@/lib/db";
import * as repo from "@/lib/repo";
import { judgeLead, TitleIndex } from "@/lib/scout/judge";
import type { Lead } from "@/lib/sources/types";
import { candidate } from "./fixtures";

const ABSTRACT_V1 =
  "We study sparse attention for long context models. Our method keeps retrieval accuracy above ninety percent up to one hundred thousand tokens on three benchmarks.";
const ABSTRACT_COSMETIC = ABSTRACT_V1.replace("We study", "We investigate");
const ABSTRACT_REVISED =
  "We revisit sparse attention and find that the retrieval gains vanish under distribution shift. A reweighted training objective restores robustness, but only on synthetic probes.";

function arxivLead(over: Partial<Lead> = {}): Lead {
  return {
    adapter: "arxiv",
    query: "sparse attention",
    title: "Sparse attention study number 1 for long context models",
    url: "https://arxiv.org/abs/2401.10001",
    authors: ["Ada Lovelace", "Alan Turing"],
    affiliations: [],
    arxivId: "2401.10001",
    arxivVersion: 1,
    abstract: ABSTRACT_V1,
    workType: "preprint",
    ...over,
  };
}

let db: Db;
let index: TitleIndex;
let itemId: string;

function seedV1(): void {
  const c = candidate({ n: 1, arxivId: "2401.10001", abstract: ABSTRACT_V1, arxivVersion: 1 });
  const runId = repo.createRun(db, { trigger: "cold_start", invokedBy: "system", routineId: null, focus: null, tierBias: "any", url: null, target: 100 });
  itemId = repo.insertItem(db, c, runId, null, "cold_start");
  repo.insertAliases(db, c.identityKey, c.aliases);
  repo.appendToFeed(db, itemId);
}

beforeEach(() => {
  db = openMemoryDb();
  seedV1();
  index = TitleIndex.load(db);
});

describe("no-repeat judge", () => {
  it("blocks the same arXiv version from returning", () => {
    const r = judgeLead(db, index, arxivLead());
    expect(r.decision).toBe("duplicate");
  });

  it("does not count a cosmetic revision as progress", () => {
    const r = judgeLead(db, index, arxivLead({ arxivVersion: 2, url: "https://arxiv.org/abs/2401.10001v2", abstract: ABSTRACT_COSMETIC }));
    expect(r.decision).toBe("no_progress");
  });

  it("admits a material revision and explains what changed", () => {
    const r = judgeLead(db, index, arxivLead({ arxivVersion: 2, url: "https://arxiv.org/abs/2401.10001v2", abstract: ABSTRACT_REVISED }));
    expect(r.decision).toBe("admitted");
    expect(r.progressOf?.id).toBe(itemId);
    expect(r.progressNote).toMatch(/Revised to v2 since it was shown as v1/);
    expect(r.identityKey).toBe("arxiv:2401.10001:progress:v2");
  });

  it("keeps a dismissed paper dismissed across every later version", () => {
    repo.setItemStatus(db, itemId, "dismissed");
    const r = judgeLead(db, index, arxivLead({ arxivVersion: 2, url: "https://arxiv.org/abs/2401.10001v2", abstract: ABSTRACT_REVISED }));
    expect(r.decision).toBe("duplicate");
    expect(r.reason).toMatch(/dismissed/);
  });

  it("catches the same paper reached through another URL by title", () => {
    const r = judgeLead(
      db,
      index,
      arxivLead({ arxivId: null, url: "https://example.org/mirror", title: "Sparse attention study number 1 for long context models." }),
    );
    expect(r.decision).toBe("duplicate");
  });

  it("admits genuinely new work", () => {
    const r = judgeLead(db, index, arxivLead({ arxivId: "2401.99999", url: "https://arxiv.org/abs/2401.99999", title: "Causal discovery under interventions", abstract: "A new approach to causal discovery." }));
    expect(r.decision).toBe("admitted");
  });

  it("rejects non-research artifacts", () => {
    const r = judgeLead(db, index, arxivLead({ arxivId: "2401.55555", url: "https://arxiv.org/abs/2401.55555", workType: "retraction notice" }));
    expect(r.decision).toBe("not_research");
  });
});
