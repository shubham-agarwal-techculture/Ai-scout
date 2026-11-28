// Heuristic tier rules (PROMPT.md section 6). Works with no LLM: uses venue, affiliation,
// citations, age, workshop markers, and negative-result language.

import { NEGATIVE_RESULT_PATTERN, REPUTED_LABS, REPUTED_VENUES, WORKSHOP_PATTERN, type Tier } from "../config";

export interface TierInput {
  title: string;
  abstract: string | null;
  venue: string | null;
  comment: string | null;
  affiliations: { name: string }[];
  citations: number | null;
  ageDays: number | null;
}

export interface TierResult {
  tier: Tier;
  reason: string;
}

// arXiv records its own server name in the venue field. That is a preprint server, not a venue.
const PREPRINT_SERVER = /^(arxiv|biorxiv|medrxiv|openreview)$/i;
// An author's comment counts as a venue only when it says the paper was accepted, not merely submitted.
const ACCEPT_CUE = /\baccepted\b|\bto appear\b|\bappears? (in|at)\b|\bpublished (in|at)\b|camera[- ]ready|proceedings of/i;
const SUBMIT_CUE = /submitted|under review|rejected|anonymous|desk reject/i;

function venueLabel(matched: string): string {
  // "iclr" -> "ICLR"; "acl 20" -> "ACL"; long names stay lowercase as matched.
  const short = matched.replace(/\s*20$/, "").trim();
  return short.length <= 6 ? short.toUpperCase() : short;
}

export function assignTier(i: TierInput): TierResult {
  const formalVenue = i.venue && !PREPRINT_SERVER.test(i.venue.trim()) ? i.venue : null;
  const acceptedComment = i.comment && ACCEPT_CUE.test(i.comment) && !SUBMIT_CUE.test(i.comment) ? i.comment : "";
  const venueText = `${formalVenue ?? ""} ${acceptedComment}`.toLowerCase();

  // A workshop or technical-report venue is not the main conference, even when it names one.
  const isWorkshop = WORKSHOP_PATTERN.test(venueText);
  const matchedVenue = isWorkshop ? undefined : REPUTED_VENUES.find((v) => venueText.includes(v));
  if (matchedVenue) {
    return { tier: "reputed", reason: `Formal venue: ${venueLabel(matchedVenue)}` };
  }

  // Labs count only with a formal record: a real venue, or real citations.
  const labHit = i.affiliations.find((a) => REPUTED_LABS.some((lab) => a.name.toLowerCase().includes(lab)));
  if (labHit && (formalVenue || (i.citations ?? 0) >= 5)) {
    return { tier: "reputed", reason: `Established lab with formal record: ${labHit.name}` };
  }

  if (!i.abstract) {
    return { tier: "niche", reason: "No abstract available to judge overlooked status" };
  }

  const age = i.ageDays ?? 0;
  const lowCitations =
    i.citations !== null &&
    ((age >= 548 && i.citations < 2) || (age >= 1095 && i.citations < 5));
  if (lowCitations) {
    return {
      tier: "ignored",
      reason: `${i.citations} citations after ${(age / 365).toFixed(1)} years`,
    };
  }

  // Workshop and technical-report venues are overlooked by design, whether the venue field or the author's note names them.
  if (isWorkshop) {
    const where = formalVenue ?? "author's note";
    return { tier: "ignored", reason: `Workshop or technical venue: ${where}` };
  }

  const negative = NEGATIVE_RESULT_PATTERN.exec(`${i.title} ${i.abstract}`);
  if (negative && age >= 90) {
    return { tier: "ignored", reason: `Reports a negative or replication result ("${negative[0]}")` };
  }

  return {
    tier: "niche",
    reason: i.citations === null ? "Preprint without a confirmed venue" : `Mid-attention work (${i.citations} citations)`,
  };
}
