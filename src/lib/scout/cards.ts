// Card writers. The heuristic writer builds text only from fetched facts (no model needed).
// The LLM writer asks the model for the claim and rewrites once if the claim gate rejects it.

import { z } from "zod";
import { BANNED_PHRASES } from "../config";
import { completeJson, llmEnabled } from "../llm";
import type { Lead } from "../sources/types";
import { buildHighlight } from "./highlight";
import { checkClaim, metadataCard } from "./quality";
import type { CardInfo, CardOutput } from "./process";

export function heuristicCardWriter(_lead: Lead, info: CardInfo): Promise<CardOutput | { reject: string }> {
  const card = metadataCard({
    abstract: info.abstract,
    venue: info.venue,
    citations: info.citations,
    ageDays: info.ageDays,
    primaryOrg: info.primaryOrg,
    tier: info.tier,
    tierReason: info.tierReason,
    family: info.familyName,
  });
  if (!card) return Promise.resolve({ reject: "no clean claim sentence in the abstract" });
  const topicFamily = info.familyId ?? "general";
  return Promise.resolve({
    claim: card.claim,
    claimSource: "abstract",
    highlight: buildHighlight({
      title: _lead.title,
      claim: card.claim,
      abstract: info.abstract,
      familyId: topicFamily,
      citations: info.citations,
      ageDays: info.ageDays,
    }),
    whyItMatters: card.whyItMatters,
    noveltyNote: card.noveltyNote,
    topicFamily,
    topics: topicsFromTitle(_lead.title),
  });
}

const CardReply = z.object({
  claim: z.string().min(20).max(400),
  highlight: z.string().min(60).max(520),
  why_it_matters: z.string().min(20).max(500),
  novelty_note: z.string().min(10).max(300),
  topics: z.array(z.string()).max(6),
  topic_family: z.string(),
});

const EXTRACTOR_SYSTEM = `You write one research card from a paper's metadata and abstract.

Return JSON: { "claim": string, "highlight": string, "why_it_matters": string, "novelty_note": string, "topics": string[], "topic_family": string }

Rules:
- claim: one or two sentences stating what the work asserts or finds. Paraphrase; copy at most a short phrase. Keep this precise and technical enough for a researcher.
- highlight: 3 to 5 short sentences a non-expert can enjoy in one glance. Use plain words, light slang, a familiar everyday scene, and one funny playful gag that is actually about the research (interns with credit cards, raccoon energy, fridge raids, scoreboard drama). Cover what the paper looked at, wink once, then land a quiet "wait, what?" beat. Do not invent numbers, metrics, authors, or results. Never hype ("amazing", "mind-blowing", "game-changer", "fascinating").
- why_it_matters: one short paragraph naming a concrete reason a researcher should look, using the metadata facts given.
- novelty_note: why this was selected now, using the tier reason given.
- topics: 2 to 6 short tags taken from the text.
- topic_family: the family id closest to the work.
- Do not invent authors, dates, venues, metrics, or URLs.
- Never use these words: ${BANNED_PHRASES.join(", ")}.
- Output JSON only.`;

export async function llmCardWriter(lead: Lead, info: CardInfo): Promise<CardOutput | { reject: string }> {
  if (!llmEnabled()) return { reject: "LLM not configured" };
  const facts = {
    title: lead.title,
    authors: lead.authors.slice(0, 6),
    venue: info.venue,
    citations: info.citations,
    age_days: info.ageDays,
    institution: info.primaryOrg,
    tier: info.tier,
    tier_reason: info.tierReason,
    family_hint: info.familyName,
    abstract: info.abstract.slice(0, 3000),
  };
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await completeJson(CardReply, EXTRACTOR_SYSTEM, JSON.stringify(facts) + feedback);
      const gate = checkClaim(reply.claim);
      if (!gate.ok) {
        feedback = `\nThe claim was rejected: ${gate.reason}. Rewrite the claim without it.`;
        continue;
      }
      return {
        claim: reply.claim,
        claimSource: "model",
        highlight: reply.highlight,
        whyItMatters: reply.why_it_matters,
        noveltyNote: reply.novelty_note,
        topicFamily: info.familyId ?? reply.topic_family ?? "general",
        topics: reply.topics,
      };
    } catch (err) {
      return { reject: `LLM error: ${err instanceof Error ? err.message : "unknown"}` };
    }
  }
  return { reject: "claim gate failed after rewrite" };
}

const STOP = new Set(["with", "from", "that", "this", "using", "based", "towards", "toward", "into", "over", "under", "their", "about", "learning", "models", "model", "neural", "deep", "networks", "network", "approach", "method"]);

export function topicsFromTitle(title: string): string[] {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP.has(w));
  return [...new Set(words)].slice(0, 4);
}
