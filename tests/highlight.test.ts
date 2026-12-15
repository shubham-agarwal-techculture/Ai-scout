import { describe, expect, it } from "vitest";
import { openMemoryDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import {
  buildHighlight,
  checkHighlight,
  ensureHighlight,
  fillHighlights,
  inventedMetric,
} from "@/lib/scout/highlight";
import { candidate } from "./fixtures";

describe("checkHighlight", () => {
  it("rejects filler and all-caps shouting", () => {
    expect(checkHighlight("short").ok).toBe(false);
    expect(checkHighlight("This amazing paper explores a novel framework that paves the way for everything.").ok).toBe(false);
    expect(checkHighlight("THIS IS AN ENTIRELY SHOUTED HIGHLIGHT THAT GOES ON AND ON WITHOUT STOPPING.").ok).toBe(false);
  });

  it("accepts a plain everyday take", () => {
    const text =
      "Big models are like SUVs that drink gas. This paper is about getting the same ride on a scooter battery. They dig into 4-bit KV caches on a single consumer GPU. Worth a glance if you like knowing how the sausage is made.";
    expect(checkHighlight(text).ok).toBe(true);
  });
});

describe("inventedMetric", () => {
  it("flags a percentage that never appeared in the source", () => {
    expect(inventedMetric("Accuracy jumped 47% overnight.", "We study sparse attention.")).toBe("47%");
    expect(inventedMetric("They report about 3.6x memory cuts.", "A 3.6x cut in memory.")).toBeNull();
  });
});

describe("buildHighlight", () => {
  it("uses the family scene and keeps the claim's substance", () => {
    const h = buildHighlight({
      title: "Sparse retrieval heads for long context",
      claim: "We show that a small set of retrieval heads carries nearly all long-context accuracy.",
      abstract: "Long context models forget early tokens on retrieval tasks beyond 64k.",
      familyId: "language-models",
      citations: 2,
      ageDays: 20,
    });
    expect(h).toMatch(/Chatbots talk like|pretty sure|group chat/i);
    expect(h).toMatch(/They found/);
    expect(h).toMatch(/Still warm from the printer|curiosity/);
    expect(h).toMatch(/needle|haystack|War and Peace/);
    expect(h).not.toMatch(/scooter battery|shrink it/);
    expect(checkHighlight(h).ok).toBe(true);
  });

  it("adds a playful gag and a null-result beat for negative findings", () => {
    const h = buildHighlight({
      title: "Curriculum ordering for small language models",
      claim: "We find that random ordering matched every curriculum we tried across three model sizes.",
      abstract: "A negative result on curriculum ordering. We failed to improve over random.",
      familyId: "replication",
      ageDays: 200,
    });
    expect(h.toLowerCase()).toMatch(/recipe|kitchen|headline|lost a life|spoiler|flop/);
    expect(h).toMatch(/tense|sticky|grin|receipts|dog|intern|fridge|Lego|SUV|clipboard|gossip|roommate|tourist|oven|scoreboard|headphones|whiteboard|factory|spreadsheet|protein|page|hangover|rent|checklist|wedding|phrasebook|drip|scroll/i);
  });
});

describe("ensureHighlight", () => {
  it("keeps a good candidate and replaces a bad one", () => {
    const input = {
      title: "Quantized KV caches",
      claim: "We show a 4-bit KV cache cuts memory with little accuracy loss.",
      familyId: "efficiency",
    };
    const good =
      "Big models are like SUVs that drink gas. The angle: shrink it, speed it up, or both. They found a 4-bit KV cache cuts memory with little accuracy loss. Worth a glance if you like knowing how the sausage is made.";
    expect(ensureHighlight(input, good)).toBe(good);
    expect(ensureHighlight(input, "This explores a novel framework.")).toMatch(/SUV|scooter|battery|They/);
  });
});

describe("fillHighlights", () => {
  it("backfills empty highlights on existing rows", () => {
    const db = openMemoryDb();
    const id = repo.insertItem(db, candidate({ n: 77, highlight: "x".repeat(80) }), "run_t", null, "cold_start");
    // Force an empty highlight as if the row predated the column.
    db.prepare("UPDATE research_items SET highlight = NULL WHERE id = ?").run(id);
    expect(fillHighlights(db)).toBe(1);
    const row = repo.findItem(db, id)!;
    expect(row.highlight).toBeTruthy();
    expect(checkHighlight(row.highlight).ok).toBe(true);
  });
});
