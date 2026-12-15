import { aliasesOf, identityKey } from "@/lib/identity";
import type { Candidate } from "@/lib/scout/types";
import type { Tier } from "@/lib/config";

// A judged candidate with sensible defaults. Tests override only what they measure.
export function candidate(over: Partial<Candidate> & { n?: number } = {}): Candidate {
  const n = over.n ?? 1;
  const arxivId = over.arxivId === undefined ? `2401.${String(10000 + n).padStart(5, "0")}` : over.arxivId;
  const title = over.title ?? `Sparse attention study number ${n} for long context models`;
  const authors = over.authors ?? ["Ada Lovelace", "Alan Turing"];
  const url = over.primaryUrl ?? (arxivId ? `https://arxiv.org/abs/${arxivId}` : `https://example.org/paper-${n}`);
  const identity = { title, authors, url, arxivId };
  const tier: Tier = over.tier ?? "niche";
  return {
    identityKey: over.identityKey ?? identityKey(identity),
    aliases: over.aliases ?? aliasesOf(identity),
    title,
    authors,
    publishedAt: over.publishedAt ?? "2024-01-02T00:00:00.000Z",
    year: over.year ?? 2024,
    venue: over.venue ?? null,
    primaryUrl: url,
    pdfUrl: over.pdfUrl ?? null,
    tier,
    tierReason: over.tierReason ?? `${tier}: test reason.`,
    topicFamily: over.topicFamily ?? "architectures",
    topics: over.topics ?? ["attention"],
    claim: over.claim ?? "We measure how sparse attention patterns degrade on retrieval tasks beyond 64k tokens.",
    claimSource: over.claimSource ?? "abstract",
    highlight:
      over.highlight ??
      "Most models forget the start of a long doc the way you forget page 3 of the terms of service. The angle: can it still find the needle when the haystack is a novel? They dig into how sparse attention patterns degrade on retrieval tasks beyond 64k tokens. Worth a glance if you like knowing how the sausage is made.",
    whyItMatters: over.whyItMatters ?? "Shows where sparse attention stops working for long-context use.",
    noveltyNote: over.noveltyNote ?? "Selected for this batch.",
    abstract: over.abstract ?? "We study sparse attention. Results show degradation on retrieval.",
    arxivId,
    arxivVersion: over.arxivVersion ?? (arxivId ? 1 : null),
    citations: over.citations ?? null,
    primaryOrg: over.primaryOrg ?? null,
    region: over.region ?? "unknown",
    sourceAdapter: over.sourceAdapter ?? "arxiv",
    signalScore: over.signalScore ?? 50,
    query: over.query ?? "sparse attention",
    progress: over.progress ?? null,
  };
}
