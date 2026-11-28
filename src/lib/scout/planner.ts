// Planner (PROMPT.md section 4.1). The heuristic planner is always available. The LLM planner
// follows the same rules and falls back to the heuristic planner on any error.

import { z } from "zod";
import { LIMITS, TIERS, type Tier } from "../config";
import { FAMILIES, familyById, type Intent } from "../catalog";
import { completeJson, llmEnabled } from "../llm";
import { FILTERS } from "../sources/index";
import type { AdapterName } from "../sources/types";

export type TaskIntent = Intent | "idea";

export interface PlanTask {
  query: string;
  adapter: AdapterName;
  intent: TaskIntent;
  familyId: string | null;
  why: string;
  filter?: string;
}

export interface PlanInput {
  wave: number;
  target: number;
  deficit: Record<Tier, number>;
  familyCounts: Record<string, number>;
  recentKeys: Set<string>; // "adapter::query" run in the last 7 days
  focus: string | null;
  tierBias: "any" | Tier;
  blocked?: AdapterName[]; // adapters on a quota block; their work moves to arXiv
}

const INTENT_FOR_TIER: Record<Tier, Intent> = { reputed: "frontier", niche: "niche", ignored: "ignored" };
const TIER_FOR_INTENT: Record<Intent, Tier> = { frontier: "reputed", niche: "niche", ignored: "ignored" };
const DEFAULT_ADAPTER: Record<Intent, AdapterName> = { frontier: "arxiv", niche: "openalex", ignored: "openalex" };

// Niche and ignored searches use OpenAlex for citation data. If it is blocked, they run on arXiv
// and tiering works from what arXiv provides.
export function adapterFor(intent: TaskIntent, blocked: AdapterName[] = []): AdapterName {
  const a = intent === "idea" ? "arxiv" : DEFAULT_ADAPTER[intent];
  return blocked.includes(a) ? "arxiv" : a;
}

export function filterFor(adapter: AdapterName, intent: TaskIntent): string | undefined {
  if (adapter !== "openalex" || intent === "frontier" || intent === "idea") return undefined;
  return FILTERS[intent === "ignored" ? "ignored" : "niche"];
}

function intentsFor(input: PlanInput): Intent[] {
  const tiers = input.tierBias === "any" ? TIERS : [input.tierBias];
  const needed = tiers.filter((t) => input.deficit[t] > 0);
  const chosen = needed.length > 0 ? needed : tiers;
  return chosen.map((t) => INTENT_FOR_TIER[t]);
}

// Least-covered families first. The wave number rotates ties so successive scouts walk the catalog.
export function orderFamilies(familyCounts: Record<string, number>, wave: number): string[] {
  const n = FAMILIES.length;
  return FAMILIES.map((f, i) => ({ id: f.id, c: familyCounts[f.id] ?? 0, t: (i + wave * 7) % n }))
    .sort((a, b) => a.c - b.c || a.t - b.t)
    .map((x) => x.id);
}

// Each family has two catalog queries per tier. When both were searched in the last 7 days, these
// modifiers reframe the same topic toward a different kind of work, so a scout still finds new items.
const MODIFIERS = ["benchmark", "limitations", "replication", "open problems", "efficiency", "theory", "failure analysis", "survey"];

function candidatesFor(base: string[]): string[] {
  return [...base, ...MODIFIERS.flatMap((m) => base.map((b) => `${b} ${m}`))];
}

export function planHeuristic(input: PlanInput): PlanTask[] {
  const tasks: PlanTask[] = [];
  const seen = new Set<string>();
  const blocked = input.blocked ?? [];
  const add = (t: PlanTask) => {
    const key = `${t.adapter}::${t.query}`;
    if (input.recentKeys.has(key) || seen.has(key)) return false;
    seen.add(key);
    tasks.push(t);
    return true;
  };

  const intents = intentsFor(input);

  if (input.focus) {
    for (const intent of intents) {
      const adapter = adapterFor(intent, blocked);
      add({ query: input.focus, adapter, intent, familyId: null, why: "user focus", filter: filterFor(adapter, intent) });
    }
  }

  const budget = LIMITS.tasksPerWave - tasks.length;
  // Tasks follow the quota gap: the tier furthest below its share gets the most searches.
  const weights = new Map<Intent, number>(intents.map((i) => [i, Math.max(1, input.deficit[TIER_FOR_INTENT[i]])]));
  const totalWeight = [...weights.values()].reduce((a, b) => a + b, 0);
  const allocation = new Map<Intent, number>(intents.map((i) => [i, Math.max(1, Math.round((budget * (weights.get(i) ?? 1)) / totalWeight))]));
  const order = orderFamilies(input.familyCounts, input.wave);
  const offset = ((input.wave - 1) * 3) % order.length;

  for (const intent of intents) {
    const perIntent = allocation.get(intent) ?? 1;
    const adapter = adapterFor(intent, blocked);
    let added = 0;
    for (let k = 0; k < order.length && added < perIntent; k++) {
      const family = familyById(order[(k + offset) % order.length]);
      if (!family) continue;
      const q = candidatesFor(family.queries[intent]).find((candidate) => !input.recentKeys.has(`${adapter}::${candidate}`) && !seen.has(`${adapter}::${candidate}`));
      if (!q) continue;
      const ok = add({
        query: q,
        adapter,
        intent,
        familyId: family.id,
        why: `${family.name}: ${input.familyCounts[family.id] ?? 0} in 30 days, ${intent} gap`,
        filter: filterFor(adapter, intent),
      });
      if (ok) added++;
    }
  }

  // Idea discovery: search for work attacking open problems in a family, not only titles.
  const ideaFamily = familyById(order[offset % order.length]);
  if (ideaFamily && !blocked.includes("arxiv")) {
    add({
      query: `open problem ${ideaFamily.queries.frontier[0]}`,
      adapter: "arxiv",
      intent: "idea",
      familyId: ideaFamily.id,
      why: `idea discovery: open problems in ${ideaFamily.name}`,
    });
  }

  return tasks.slice(0, LIMITS.tasksPerWave + 2);
}

const PlannerReply = z.object({
  tasks: z.array(
    z.object({
      query: z.string().min(3).max(200),
      source_adapter: z.enum(["arxiv", "openalex", "semantic_scholar", "openreview", "web"]),
      intent: z.enum(["frontier", "niche", "ignored", "progress_check"]),
      topic_family: z.string(),
      why: z.string(),
    }),
  ).min(1).max(20),
});

const PLANNER_SYSTEM = `You plan search tasks for an AI research scout. You receive coverage stats, recent queries, the trigger, and an optional user focus.

Return JSON: { "tasks": [ { "query": string, "source_adapter": "arxiv"|"openalex"|"semantic_scholar"|"openreview"|"web", "intent": "frontier"|"niche"|"ignored"|"progress_check", "topic_family": string, "why": string } ] }

Rules:
- Propose 8 to 12 tasks.
- Prefer topic families with the lowest recent counts.
- Do not repeat a query listed in recent_queries.
- Include frontier, niche, and ignored intents when tier_bias is any.
- Queries must be specific enough to run in a search box. Name venues, problems, or methods.
- Output JSON only.`;

export async function planWithLlm(input: PlanInput): Promise<PlanTask[] | null> {
  if (!llmEnabled()) return null;
  try {
    const user = JSON.stringify({
      trigger_wave: input.wave,
      tier_bias: input.tierBias,
      deficit: input.deficit,
      family_counts_30d: Object.fromEntries(FAMILIES.map((f) => [f.id, input.familyCounts[f.id] ?? 0])),
      recent_queries: [...input.recentKeys].map((k) => k.split("::")[1]).slice(0, 200),
      user_focus: input.focus,
      families: FAMILIES.map((f) => ({ id: f.id, name: f.name, examples: f.queries })),
    });
    const reply = await completeJson(PlannerReply, PLANNER_SYSTEM, user);
    const out: PlanTask[] = [];
    const seen = new Set<string>();
    const blocked = input.blocked ?? [];
    for (const t of reply.tasks) {
      const intent: TaskIntent = t.intent === "progress_check" ? "frontier" : t.intent;
      const requested = t.source_adapter as AdapterName;
      const adapter = blocked.includes(requested) ? "arxiv" : requested;
      const key = `${adapter}::${t.query}`;
      if (input.recentKeys.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({
        query: t.query,
        adapter,
        intent,
        familyId: familyById(t.topic_family)?.id ?? null,
        why: t.why.slice(0, 200),
        filter: filterFor(adapter, intent),
      });
    }
    return out.length > 0 ? out.slice(0, LIMITS.tasksPerWave + 2) : null;
  } catch {
    return null;
  }
}
