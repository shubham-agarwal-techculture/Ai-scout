// Claim gate, signal score, and deterministic card text used when no LLM is available.

import { BANNED_PHRASES, regionOf } from "../config";
import { familyById } from "../catalog";
import type { Affiliation } from "../sources/types";
import { excerptClaim } from "../text";
import type { Tier } from "../config";

export interface ClaimCheck {
  ok: boolean;
  reason?: string;
}

export function checkClaim(claim: string | null | undefined): ClaimCheck {
  if (!claim || claim.trim().length < 40) return { ok: false, reason: "claim too short or missing" };
  const lower = claim.toLowerCase();
  const banned = BANNED_PHRASES.find((p) => lower.includes(p));
  if (banned) return { ok: false, reason: `filler phrase: "${banned}"` };
  return { ok: true };
}

const METHOD_PATTERN = /\bwe (propose|introduce|present|evaluate|show|study|conduct|find|train|construct)\b|experiment|benchmark|ablation|dataset|empirical|results? (show|indicate|demonstrate)/i;
const SUPERLATIVE_PATTERN = /state[- ]of[- ]the[- ]art|novel|unprecedented|revolutionary|groundbreaking|transformative/gi;

export function signalScore(input: {
  claimOk: boolean;
  abstract: string | null;
  primaryFromApi: boolean;
  tier: Tier;
  ageDays: number | null;
  negativeResult: boolean;
}): number {
  let score = 0;
  if (input.claimOk) score += 25;
  if (input.abstract && METHOD_PATTERN.test(input.abstract)) score += 25;
  if (input.primaryFromApi) score += 15;
  if (input.tier === "ignored") score += 20;
  else if (input.ageDays !== null && input.ageDays <= 365) score += 15;
  if (input.negativeResult) score += 10;
  const superlatives = (input.abstract ?? "").match(SUPERLATIVE_PATTERN)?.length ?? 0;
  if (superlatives >= 3) score -= 10;
  return Math.max(0, Math.min(100, score));
}

export function primaryOrg(affiliations: Affiliation[]): string | null {
  return affiliations[0]?.name ?? null;
}

export function dominantRegion(affiliations: Affiliation[]): string {
  const counts = new Map<string, number>();
  for (const a of affiliations) {
    const r = regionOf(a.country);
    if (r !== "unknown") counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let best = "unknown";
  let n = 0;
  for (const [r, c] of counts) if (c > n) [best, n] = [r, c];
  return best;
}

export interface MetadataCard {
  claim: string;
  claimSource: "abstract";
  whyItMatters: string;
  noveltyNote: string;
}

// Used without an LLM. Every sentence is built from fetched facts, never from filler.
export function metadataCard(input: {
  abstract: string;
  venue: string | null;
  citations: number | null;
  ageDays: number | null;
  primaryOrg: string | null;
  tier: Tier;
  tierReason: string;
  family: string;
}): MetadataCard | null {
  const claim = excerptClaim(input.abstract);
  if (!claim) return null;
  if (!checkClaim(claim).ok) return null;

  const facts: string[] = [];
  const realVenue = input.venue && !/^(arxiv|biorxiv|medrxiv|openreview)$/i.test(input.venue.trim()) ? input.venue : null;
  // The tier may have read the venue from the author's note ("Accepted at ICLR"). Say so, so the facts agree with the tier.
  const noteVenue = /^Formal venue: (.+)$/.exec(input.tierReason)?.[1];
  if (realVenue) facts.push(`Venue: ${realVenue}`);
  else if (noteVenue) facts.push(`Venue: ${noteVenue} (per the author's note)`);
  else facts.push("Preprint without a confirmed venue");
  if (input.citations !== null) facts.push(`${input.citations} citation${input.citations === 1 ? "" : "s"} so far`);
  if (input.ageDays !== null) facts.push(`${Math.round(input.ageDays / 30)} months old`);
  if (input.primaryOrg) facts.push(`institution: ${input.primaryOrg}`);

  const familyName = familyById(input.family)?.name ?? input.family;
  const why = `${facts.join("; ")}. Filed under ${familyName}.`;
  const novelty = `${input.tier === "reputed" ? "Reputed" : input.tier === "niche" ? "Niche" : "Overlooked"}: ${input.tierReason}.`;
  return { claim, claimSource: "abstract", whyItMatters: why, noveltyNote: novelty };
}
