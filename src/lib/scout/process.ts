// Per-lead processing shared by the heuristic pipeline, the LLM pipeline, and the Cursor agent's
// submit tool. The order is deliberate: cheap judging first, enrichment second, judging again
// with the enriched identity (DOI, arXiv id) before a card is written.

import { NEGATIVE_RESULT_PATTERN, type Tier } from "../config";
import { familyById } from "../catalog";
import type { Db } from "../db";
import { fetchArxivWorkRaw, mapWork, type OAWork } from "../sources/openalex";
import { RateLimitError } from "../http";
import { blockAdapter, isBlocked } from "../sources/breaker";
import { fetchPrimary } from "../sources/fetcher";
import type { Lead } from "../sources/types";
import { ageDaysOf } from "../sources/types";
import * as repo from "../repo";
import { judgeLead, TitleIndex } from "./judge";
import { ensureHighlight } from "./highlight";
import { checkClaim, dominantRegion, metadataCard, primaryOrg, signalScore } from "./quality";
import { assignTier } from "./tiering";
import type { Candidate, Decision, Origin, RunCounters } from "./types";

export interface CardOutput {
  claim: string;
  claimSource: "abstract" | "model" | "agent";
  // Optional from writers; processLead fills a deterministic one when missing or rejected.
  highlight?: string;
  whyItMatters: string;
  noveltyNote: string;
  topicFamily: string;
  topics: string[];
}

export interface CardInfo {
  tier: Tier;
  tierReason: string;
  abstract: string;
  venue: string | null;
  citations: number | null;
  ageDays: number | null;
  primaryOrg: string | null;
  familyId: string | null;
  familyName: string;
}

export type CardWriter = (lead: Lead, info: CardInfo) => Promise<CardOutput | { reject: string }>;

export interface ProcessContext {
  db: Db;
  index: TitleIndex;
  runId: string;
  tierBias: "any" | Tier;
  origin: Origin;
  routineId: string | null;
  writeCard: CardWriter;
  counters: RunCounters;
  // Identities already pooled in this run, so repeats across tasks cost nothing.
  pooledKeys: Set<string>;
  // Optional: a stored family to inherit (progress checks keep the original family).
  familyFor?: (lead: Lead) => string | null;
}

export interface ProcessOutcome {
  decision: Decision;
  reason: string;
  candidate?: Candidate;
}

// Adds venue, citations, and institutions from OpenAlex. Reads the cache first; a rate-limited
// service is skipped for this run and the breaker remembers it.
export async function enrichLead(lead: Lead, db: Db): Promise<Lead> {
  if (!lead.arxivId || lead.citations != null || lead.venue) return lead;
  if (isBlocked("openalex")) return lead;

  let payload: OAWork | null;
  const cached = repo.getEnrichment(db, lead.arxivId);
  if (cached) {
    payload = cached.payload as OAWork | null;
  } else {
    try {
      payload = await fetchArxivWorkRaw(lead.arxivId);
      repo.putEnrichment(db, lead.arxivId, payload);
    } catch (err) {
      if (err instanceof RateLimitError) blockAdapter("openalex", err.retryAfterSec);
      return lead;
    }
  }
  if (!payload) return lead;
  const w = mapWork(payload, "enrichment");
  if (!w) return lead;
  return {
    ...lead,
    venue: w.venue ?? lead.venue,
    citations: w.citations ?? lead.citations,
    affiliations: w.affiliations.length > 0 ? w.affiliations : lead.affiliations,
    doi: lead.doi ?? w.doi ?? null,
    publishedAt: lead.publishedAt ?? w.publishedAt ?? null,
  };
}

function record(ctx: ProcessContext, lead: Lead, outcome: ProcessOutcome, identityKey: string | null) {
  const c = ctx.counters;
  if (outcome.decision === "duplicate") c.duplicate++;
  else if (outcome.decision === "no_progress") c.no_progress++;
  else if (["low_quality", "not_research", "fetch_failed", "title_mismatch"].includes(outcome.decision)) c.rejected++;
  repo.recordDecision(ctx.db, ctx.runId, { url: lead.url, title: lead.title }, outcome.decision, outcome.reason, identityKey);
}

export async function processLead(ctx: ProcessContext, raw: Lead): Promise<ProcessOutcome> {
  let lead = raw;

  // 1. Cheap judge on what the search returned.
  const pre = judgeLead(ctx.db, ctx.index, lead);
  if (pre.decision === "duplicate" || pre.decision === "no_progress" || pre.decision === "not_research") {
    const out = { decision: pre.decision, reason: pre.reason };
    record(ctx, lead, out, pre.identityKey);
    return out;
  }
  if (ctx.pooledKeys.has(pre.identityKey)) {
    const out: ProcessOutcome = { decision: "duplicate", reason: "already selected earlier in this run" };
    record(ctx, lead, out, pre.identityKey);
    return out;
  }

  // 2. Fetch snippets that need a primary page.
  if (lead.needsFetch) {
    ctx.counters.fetched++;
    const page = await fetchPrimary(lead.url);
    if (!page) {
      const out: ProcessOutcome = { decision: "fetch_failed", reason: "primary page could not be fetched" };
      record(ctx, lead, out, pre.identityKey);
      return out;
    }
    lead = { ...lead, title: lead.title || page.title || "", abstract: lead.abstract || page.description || page.excerpt.slice(0, 1200) };
  }

  // 3. Enrich with venue, citations, and institutions.
  lead = await enrichLead(lead, ctx.db);

  // 4. Judge again with the enriched identity (a DOI may now match an existing item).
  const judged = judgeLead(ctx.db, ctx.index, lead);
  if (judged.decision === "duplicate" || judged.decision === "no_progress" || judged.decision === "not_research") {
    const out = { decision: judged.decision, reason: judged.reason };
    record(ctx, lead, out, judged.identityKey);
    return out;
  }

  if (!lead.abstract) {
    const out: ProcessOutcome = { decision: "low_quality", reason: "no abstract available to read" };
    record(ctx, lead, out, judged.identityKey);
    return out;
  }

  // 5. Tier.
  const ageDays = ageDaysOf(lead.publishedAt);
  const tier = assignTier({
    title: lead.title,
    abstract: lead.abstract,
    venue: lead.venue ?? null,
    comment: lead.comment ?? null,
    affiliations: lead.affiliations,
    citations: lead.citations ?? null,
    ageDays,
  });
  if (ctx.tierBias !== "any" && tier.tier !== ctx.tierBias) {
    const out: ProcessOutcome = { decision: "not_selected", reason: `outside requested tier (${tier.tier})` };
    record(ctx, lead, out, judged.identityKey);
    return out;
  }

  // 6. Card and claim gate.
  const familyId = ctx.familyFor?.(lead) ?? null;
  const familyName = familyId ? familyById(familyId)?.name ?? "General AI research" : "General AI research";
  const card = await ctx.writeCard(lead, {
    tier: tier.tier,
    tierReason: tier.reason,
    abstract: lead.abstract,
    venue: lead.venue ?? null,
    citations: lead.citations ?? null,
    ageDays,
    primaryOrg: primaryOrg(lead.affiliations),
    familyId,
    familyName,
  });
  if ("reject" in card) {
    const out: ProcessOutcome = { decision: "low_quality", reason: card.reject };
    record(ctx, lead, out, judged.identityKey);
    return out;
  }
  const gate = checkClaim(card.claim);
  if (!gate.ok) {
    const out: ProcessOutcome = { decision: "low_quality", reason: `claim gate: ${gate.reason}` };
    record(ctx, lead, out, judged.identityKey);
    return out;
  }

  // 7. Build the candidate.
  const progress = judged.progressOf
    ? { priorItemId: judged.progressOf.id, priorIdentityKey: judged.progressOf.identityKey, note: judged.progressNote ?? "" }
    : null;
  const topicFamily = card.topicFamily || familyId || "general";
  const highlight = ensureHighlight(
    {
      title: lead.title,
      claim: card.claim,
      abstract: lead.abstract,
      familyId: topicFamily,
      citations: lead.citations ?? null,
      ageDays,
    },
    card.highlight,
  );
  const candidate: Candidate = {
    identityKey: judged.identityKey,
    aliases: judged.aliases,
    title: lead.title,
    authors: lead.authors,
    publishedAt: lead.publishedAt ?? null,
    year: lead.year ?? null,
    venue: lead.venue ?? null,
    primaryUrl: lead.url,
    pdfUrl: lead.pdfUrl ?? null,
    tier: tier.tier,
    tierReason: tier.reason,
    topicFamily,
    topics: card.topics,
    claim: card.claim,
    claimSource: card.claimSource,
    highlight,
    whyItMatters: card.whyItMatters,
    noveltyNote: progress ? `${progress.note} ${card.noveltyNote}` : card.noveltyNote,
    abstract: lead.abstract,
    arxivId: lead.arxivId ?? null,
    arxivVersion: lead.arxivVersion ?? null,
    citations: lead.citations ?? null,
    primaryOrg: primaryOrg(lead.affiliations),
    region: dominantRegion(lead.affiliations),
    sourceAdapter: lead.adapter,
    signalScore: signalScore({
      claimOk: gate.ok,
      abstract: lead.abstract,
      primaryFromApi: lead.adapter !== "web",
      tier: tier.tier,
      ageDays,
      negativeResult: NEGATIVE_RESULT_PATTERN.test(`${lead.title} ${lead.abstract}`),
    }),
    query: lead.query,
    progress,
  };

  ctx.pooledKeys.add(candidate.identityKey);
  const out: ProcessOutcome = { decision: "pooled", reason: progress ? "progress re-entry" : tier.reason, candidate };
  record(ctx, lead, out, candidate.identityKey);
  return out;
}
