// Budgets, quotas, and reputation lists from PROMPT.md sections 6 and 8.
// Tunable values live here so no magic numbers are buried in the pipeline.

export type Tier = "reputed" | "niche" | "ignored";
export const TIERS: Tier[] = ["reputed", "niche", "ignored"];

export const TIER_SHARE: Record<Tier, number> = { reputed: 0.4, niche: 0.35, ignored: 0.25 };
export const TIER_TOLERANCE = 0.05;

// Batch-level caps.
export const CAPS = {
  topicFamily: 0.4,
  organization: 0.15,
  source: 0.45,
  venue: 0.12,
  region: 0.35,
};

export const BATCH = {
  cold: 100,
  scroll: 20,
  manual: 15,
  routine: 15,
  routineMin: 5,
  routineMax: 40,
};

export const LIMITS = {
  maxWaves: 6,
  maxLeadsCold: 400,
  maxLeadsOther: 120,
  maxResultsPerQuery: 25,
  pageTimeoutMs: 20_000,
  runMsInteractive: 4 * 60_000,
  runMsCold: 12 * 60_000,
  // Time spent looking for figures after a run commits. Unfinished items are picked up by a later run.
  imageMsCold: 3 * 60_000,
  imageMsOther: 60_000,
  tasksPerWave: 12,
  progressChecksPerRun: 20,
  progressShareMax: 0.2,
  zeroAdmitBackoffAfter: 2,
  feedPrefetchThreshold: 8,
};

export const DEDUP = {
  titleSimWithAuthor: 0.92,
  titleSimNoAuthor: 0.97,
  progressAbstractDistance: 0.15,
};

export const SCHEDULE = {
  everyHours: 6,
  suggestedRoutineName: "Daily frontier + ignored mix",
};

// Phrases the claim gate rejects (PROMPT.md section 4.4 and the plan's coverage bar).
export const BANNED_PHRASES = [
  "explores",
  "delves",
  "delve",
  "novel framework",
  "rapidly evolving",
  "paves the way",
  "leverages",
  "in the realm of",
  "groundbreaking",
  "revolutionary",
  "unprecedented",
];

export const NEGATIVE_RESULT_PATTERN =
  /negative result|failed to (replicate|reproduce)|could not (replicate|reproduce)|no significant (improvement|gain)|does not (improve|generalize)|fails to (improve|generalize)/i;

export const WORKSHOP_PATTERN = /workshop|technical report|tech report|student|thesis|dissertation/i;

// Venue names that mark the reputed tier. Matched case-insensitively as substrings.
export const REPUTED_VENUES = [
  "neural information processing systems",
  "neurips",
  "international conference on machine learning",
  "icml",
  "international conference on learning representations",
  "iclr",
  "association for computational linguistics",
  "acl 20",
  "empirical methods in natural language processing",
  "emnlp",
  "naacl",
  "computer vision and pattern recognition",
  "cvpr",
  "international conference on computer vision",
  "iccv",
  "european conference on computer vision",
  "eccv",
  "siggraph",
  "robotics: science and systems",
  "conference on robot learning",
  "corl",
  "icassp",
  "knowledge discovery and data mining",
  "kdd",
  "the web conference",
  "sigir",
  "aaai",
  "international joint conference on artificial intelligence",
  "ijcai",
  "artificial intelligence and statistics",
  "aistats",
  "uncertainty in artificial intelligence",
  "journal of machine learning research",
  "jmlr",
  "transactions on pattern analysis and machine intelligence",
  "nature machine intelligence",
  "transactions of the association for computational linguistics",
  "tacl",
];

// Lab and institution signals. They count only with a formal venue or real citations.
export const REPUTED_LABS = [
  "deepmind",
  "google research",
  "openai",
  "anthropic",
  "meta ai",
  "fair",
  "microsoft research",
  "nvidia",
  "apple",
  "stanford university",
  "massachusetts institute of technology",
  "carnegie mellon university",
  "university of california, berkeley",
  "university of oxford",
  "university of cambridge",
  "eth zurich",
  "mila",
  "tsinghua university",
  "peking university",
  "kaist",
  "university of toronto",
  "princeton university",
  "harvard university",
  "california institute of technology",
];

const EU = new Set([
  "AT", "BE", "BG", "CH", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GB", "GR", "HR", "HU",
  "IE", "IT", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK",
]);

export function regionOf(country?: string | null): string {
  if (!country) return "unknown";
  const c = country.toUpperCase();
  if (c === "US" || c === "CN" || c === "IN" || c === "JP" || c === "KR") return c;
  if (EU.has(c)) return "EU";
  if (["BR", "MX", "AR", "CL", "CO", "PE"].includes(c)) return "LATAM";
  if (["NG", "ZA", "KE", "EG", "GH", "ET", "MA", "TZ"].includes(c)) return "AFRICA";
  return "OTHER";
}

// Distinct topic families a batch must touch (coverage quality bar).
export function requiredFamilies(target: number): number {
  if (target >= 100) return 18;
  if (target >= 20) return 8;
  return Math.min(6, target);
}
