import { describe, expect, it } from "vitest";
import { FAMILIES } from "@/lib/catalog";
import { orderFamilies, planHeuristic, type PlanInput } from "@/lib/scout/planner";

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    wave: 1,
    target: 100,
    deficit: { reputed: 40, niche: 35, ignored: 25 },
    familyCounts: {},
    recentKeys: new Set(),
    focus: null,
    tierBias: "any",
    ...over,
  };
}

describe("heuristic planner", () => {
  it("searches the least-covered families first", () => {
    const counts = Object.fromEntries(FAMILIES.map((f) => [f.id, 5]));
    counts["theory"] = 0;
    expect(orderFamilies(counts, 1)[0]).toBe("theory");
  });

  it("moves niche and overlooked searches to arXiv when OpenAlex is rate-limited", () => {
    const tasks = planHeuristic(input({ blocked: ["openalex"] }));
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.some((t) => t.adapter === "openalex")).toBe(false);
    expect(tasks.some((t) => t.intent === "ignored" && t.adapter === "arxiv")).toBe(true);
  });

  it("uses OpenAlex with the verified work-type filter when it is available", () => {
    const tasks = planHeuristic(input());
    const ignored = tasks.find((t) => t.intent === "ignored" && t.adapter === "openalex");
    expect(ignored?.filter).toMatch(/type:article\|preprint\|report\|dissertation/);
  });

  it("never repeats a query that ran in the last seven days", () => {
    const first = planHeuristic(input());
    const recentKeys = new Set(first.map((t) => `${t.adapter}::${t.query}`));
    const second = planHeuristic(input({ recentKeys }));
    for (const t of second) expect(recentKeys.has(`${t.adapter}::${t.query}`)).toBe(false);
  });

  it("still finds new searches when every catalog query was used recently", () => {
    const recentKeys = new Set<string>();
    for (const f of FAMILIES) for (const intent of ["frontier", "niche", "ignored"] as const) {
      for (const q of f.queries[intent]) {
        recentKeys.add(`arxiv::${q}`);
        recentKeys.add(`openalex::${q}`);
      }
    }
    const tasks = planHeuristic(input({ recentKeys }));
    expect(tasks.length).toBeGreaterThan(0);
    // Variants reframe a catalog topic toward a different kind of work.
    expect(tasks.some((t) => /benchmark|limitations|replication|open problems|efficiency|theory|failure analysis|survey/.test(t.query))).toBe(true);
  });

  it("follows a user focus first", () => {
    const tasks = planHeuristic(input({ focus: "speculative decoding" }));
    expect(tasks[0]?.query).toBe("speculative decoding");
    expect(tasks[0]?.why).toBe("user focus");
  });
});
