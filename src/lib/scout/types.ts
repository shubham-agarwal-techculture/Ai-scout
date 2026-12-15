import type { Tier } from "../config";
import type { Alias } from "../identity";
import type { AdapterName } from "../sources/types";

export type Decision =
  | "admitted"
  | "pooled"
  | "not_selected"
  | "duplicate"
  | "no_progress"
  | "low_quality"
  | "not_research"
  | "fetch_failed"
  | "title_mismatch";

export type Origin = "cold_start" | "infinite_scroll" | "manual" | "scheduled";

// A card that passed judging and is waiting for the curator.
export interface Candidate {
  identityKey: string;
  aliases: Alias[];
  title: string;
  authors: string[];
  publishedAt: string | null;
  year: number | null;
  venue: string | null;
  primaryUrl: string;
  pdfUrl: string | null;
  tier: Tier;
  tierReason: string;
  topicFamily: string;
  topics: string[];
  claim: string;
  claimSource: "abstract" | "model" | "agent";
  // Everyday take for glancers. Stored with the card so the feed never invents it on the fly.
  highlight: string;
  whyItMatters: string;
  noveltyNote: string;
  abstract: string | null;
  arxivId: string | null;
  arxivVersion: number | null;
  citations: number | null;
  primaryOrg: string | null;
  region: string;
  sourceAdapter: AdapterName;
  signalScore: number;
  query: string;
  progress: null | { priorItemId: string; priorIdentityKey: string; note: string };
}

export interface RunCounters {
  leads: number;
  fetched: number;
  admitted: number;
  duplicate: number;
  no_progress: number;
  rejected: number;
}

export const emptyCounters = (): RunCounters => ({
  leads: 0,
  fetched: 0,
  admitted: 0,
  duplicate: 0,
  no_progress: 0,
  rejected: 0,
});
