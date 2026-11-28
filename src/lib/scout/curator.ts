// Curator (PROMPT.md section 4.6 and 6). Pure functions: given a pool of judged candidates,
// pick a batch that respects tier quotas, topic/source/venue/org/region caps, and family breadth.
// Shortfalls are reported, never padded with relabeled items.

import { CAPS, TIER_SHARE, TIER_TOLERANCE, TIERS, requiredFamilies, type Tier } from "../config";
import type { Candidate } from "./types";

export interface SelectOptions {
  target: number;
  tierBias: "any" | Tier;
  // Identity keys taken first, ahead of quotas. Used for a URL the user asked for directly.
  pinned?: string[];
}

export interface Selection {
  selected: Candidate[];
  tierCounts: Record<Tier, number>;
  tierTargets: Record<Tier, number>;
  shortfalls: string[];
  reasons: string[];
  partial: boolean;
}

export function tierShares(bias: "any" | Tier): Record<Tier, number> {
  if (bias === "any") return { ...TIER_SHARE };
  return { reputed: bias === "reputed" ? 1 : 0, niche: bias === "niche" ? 1 : 0, ignored: bias === "ignored" ? 1 : 0 };
}

export function selectBatch(pool: Candidate[], opts: SelectOptions): Selection {
  const { target, tierBias } = opts;
  const shares = tierShares(tierBias);
  const tierTarget = { reputed: 0, niche: 0, ignored: 0 } as Record<Tier, number>;
  const tierCap = { reputed: 0, niche: 0, ignored: 0 } as Record<Tier, number>;
  for (const t of TIERS) {
    tierTarget[t] = Math.round(target * shares[t]);
    tierCap[t] = shares[t] === 0 ? 0 : Math.min(target, Math.ceil(target * (shares[t] + TIER_TOLERANCE)));
  }
  if (tierBias !== "any") tierCap[tierBias] = target;

  // The source cap assumes several adapters can supply the batch. With fewer than three
  // adapters producing candidates it would make the target unreachable, so it relaxes and says so.
  const sourceCounts = new Map<string, number>();
  for (const c of pool) sourceCounts.set(c.sourceAdapter, (sourceCounts.get(c.sourceAdapter) ?? 0) + 1);
  const activeSources = [...sourceCounts.values()].filter((n) => n >= 3).length;
  const sourceShare = activeSources >= 3 ? CAPS.source : 0.7;

  const cap = {
    topic: Math.ceil(CAPS.topicFamily * target),
    org: Math.ceil(CAPS.organization * target),
    source: Math.ceil(sourceShare * target),
    venue: Math.max(1, Math.ceil(CAPS.venue * target)),
    region: Math.ceil(CAPS.region * target),
  };
  const need = requiredFamilies(target);

  const counts = { tier: { reputed: 0, niche: 0, ignored: 0 } as Record<Tier, number>, topic: new Map<string, number>(), org: new Map<string, number>(), source: new Map<string, number>(), venue: new Map<string, number>(), region: new Map<string, number>() };
  const families = new Set<string>();
  const selected: Candidate[] = [];
  const bump = (m: Map<string, number>, k: string | null) => (k ? m.set(k, (m.get(k) ?? 0) + 1) : undefined);
  const count = (m: Map<string, number>, k: string | null) => (k ? m.get(k) ?? 0 : 0);

  const eligible = (c: Candidate): boolean =>
    count(counts.topic, c.topicFamily) < cap.topic &&
    count(counts.org, c.primaryOrg) < cap.org &&
    count(counts.source, c.sourceAdapter) < cap.source &&
    count(counts.venue, c.venue) < cap.venue &&
    (c.region === "unknown" || count(counts.region, c.region) < cap.region);

  const take = (c: Candidate) => {
    selected.push(c);
    counts.tier[c.tier]++;
    bump(counts.topic, c.topicFamily);
    bump(counts.org, c.primaryOrg);
    bump(counts.source, c.sourceAdapter);
    bump(counts.venue, c.venue);
    if (c.region !== "unknown") bump(counts.region, c.region);
    families.add(c.topicFamily);
  };

  const ranked = [...pool].sort((a, b) => b.signalScore - a.signalScore || a.identityKey.localeCompare(b.identityKey));
  const taken = new Set<string>();

  // Greedy pick. Family breadth is a strong preference until the required family count is reached.
  const pick = (ok: (c: Candidate) => boolean) => {
    while (selected.length < target) {
      let best: Candidate | null = null;
      let bestScore = -Infinity;
      for (const c of ranked) {
        if (taken.has(c.identityKey) || !ok(c) || !eligible(c)) continue;
        const breadth = families.size < need && !families.has(c.topicFamily) ? 1000 : 0;
        const score = breadth + c.signalScore;
        if (score > bestScore) {
          best = c;
          bestScore = score;
        }
      }
      if (!best) return;
      taken.add(best.identityKey);
      take(best);
    }
  };

  // Pinned items go first and count toward their tier, so the quotas adjust around them.
  for (const key of opts.pinned ?? []) {
    const c = ranked.find((x) => x.identityKey === key);
    if (c && !taken.has(c.identityKey) && selected.length < target) {
      taken.add(c.identityKey);
      take(c);
    }
  }

  // Pass 1: fill each tier to its share.
  for (const t of TIERS) pick((c) => c.tier === t && counts.tier[t] < tierTarget[t]);
  // Pass 2: fill the remaining slots from any tier still under its tolerance cap.
  pick((c) => counts.tier[c.tier] < tierCap[c.tier]);

  const shortfalls: string[] = [];
  const reasons: string[] = [];
  for (const t of TIERS) {
    const floorNeeded = Math.floor(target * Math.max(0, shares[t] - TIER_TOLERANCE));
    if (counts.tier[t] < floorNeeded) {
      shortfalls.push(t);
      reasons.push(`${t} tier short: ${counts.tier[t]} of ${tierTarget[t]} wanted`);
    }
  }
  if (selected.length < target) reasons.push(`batch short by ${target - selected.length} of ${target}`);
  if (families.size < need) reasons.push(`only ${families.size} topic families (wanted ${need})`);
  if (activeSources < 3) reasons.push(`source cap relaxed to ${Math.round(sourceShare * 100)}%: only ${activeSources} adapter(s) supplied candidates`);

  return {
    selected,
    tierCounts: counts.tier,
    tierTargets: tierTarget,
    shortfalls,
    reasons,
    partial: selected.length < target || shortfalls.length > 0,
  };
}

// How far the current selection still is from the quotas. The planner uses this to target gaps.
export function tierDeficit(sel: Pick<Selection, "tierCounts">, target: number, bias: "any" | Tier): Record<Tier, number> {
  const shares = tierShares(bias);
  const out = { reputed: 0, niche: 0, ignored: 0 } as Record<Tier, number>;
  for (const t of TIERS) out[t] = Math.max(0, Math.round(target * shares[t]) - sel.tierCounts[t]);
  return out;
}
