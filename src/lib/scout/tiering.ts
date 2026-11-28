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

export function assignTier(i: TierInput): TierResult {
  const venueText = `${i.venue ?? ""} ${i.comment ?? ""}`.toLowerCase();
  // A workshop or technical-report venue is not the main conference, even when it names one.
  const isWorkshop = WORKSHOP_PATTERN.test(venueText);
  const matchedVenue = isWorkshop ? undefined : REPUTED_VENUES.find((v) => venueText.includes(v));
  if (matchedVenue) {
    // Name the venue that matched. The arXiv venue field is only a preprint server, so it is never the reason.
    return { tier: "reputed", reason: `Formal venue: ${matchedVenue}` };
  }

  const labHit = i.affiliations
    .map((a) => a.name.toLowerCase())
    .find((n) => REPUTED_LABS.some((lab) => n.includes(lab)));
  if (labHit && (i.venue || (i.citations ?? 0) >= 5)) {
    return { tier: "reputed", reason: `Established lab with formal record: ${labHit}` };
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

  const venueMarker = WORKSHOP_PATTERN.exec(venueText);
  if (venueMarker && i.venue) {
    return { tier: "ignored", reason: `Workshop or technical venue: ${i.venue}` };
  }

  const negative = NEGATIVE_RESULT_PATTERN.exec(`${i.title} ${i.abstract}`);
  if (negative && age >= 90) {
    return { tier: "ignored", reason: `Reports a negative or replication result ("${negative[0]}")` };
  }

  return { tier: "niche", reason: i.citations === null ? "Preprint or venue without citation data" : `Mid-attention work (${i.citations} citations)` };
}
