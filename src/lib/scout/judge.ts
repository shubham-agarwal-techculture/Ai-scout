// Novelty judge (PROMPT.md section 4.5 and 5). Deterministic first:
//   1. arXiv id (any version) or any alias match -> existing identity
//   2. near-duplicate title (with shared author) -> existing identity
//   3. existing identity: progress only if the version increased AND the abstract changed materially
//   4. otherwise new

import { DEDUP } from "../config";
import { identityKey, aliasesOf, arxivVersionOf, stripArxivVersion, type Alias } from "../identity";
import * as repo from "../repo";
import type { Db } from "../db";
import { abstractDistance, normalizeTitle, sharesAuthor, titleSimilarity } from "../text";
import type { Lead } from "../sources/types";
import type { Decision } from "./types";

export interface Existing {
  id: string;
  identityKey: string;
  status: string;
  arxivVersion: number | null;
  abstract: string | null;
  title: string;
}

export interface JudgeResult {
  decision: Decision;
  reason: string;
  identityKey: string;
  aliases: Alias[];
  progressOf?: Existing;
  progressNote?: string;
}

export class TitleIndex {
  private rows: { key: string; norm: string; authors: string[]; id: string; status: string }[] = [];

  static load(db: Db): TitleIndex {
    const idx = new TitleIndex();
    for (const r of repo.listAllIdentityRows(db)) {
      idx.rows.push({ key: r.identity_key, norm: r.title_norm, authors: JSON.parse(r.authors_json), id: r.id, status: r.status });
    }
    return idx;
  }

  add(key: string, title: string, authors: string[], id: string, status: string): void {
    this.rows.push({ key, norm: normalizeTitle(title), authors, id, status });
  }

  nearDuplicate(title: string, authors: string[]): { key: string; id: string; status: string; sim: number } | null {
    let best: { key: string; id: string; status: string; sim: number } | null = null;
    for (const r of this.rows) {
      const sim = titleSimilarity(title, r.norm);
      const ok = (authors.length > 0 && r.authors.length > 0 && sharesAuthor(authors, r.authors) && sim >= DEDUP.titleSimWithAuthor) ||
        ((authors.length === 0 || r.authors.length === 0) && sim >= DEDUP.titleSimNoAuthor);
      if (ok && (!best || sim > best.sim)) best = { key: r.key, id: r.id, status: r.status, sim };
    }
    return best;
  }
}

export function judgeLead(db: Db, index: TitleIndex, lead: Lead): JudgeResult {
  const key = identityKey({
    title: lead.title,
    authors: lead.authors,
    url: lead.url,
    arxivId: lead.arxivId,
    doi: lead.doi,
    openreviewId: lead.openreviewId,
    s2Id: lead.s2Id,
  });
  const aliases = aliasesOf({
    title: lead.title,
    authors: lead.authors,
    url: lead.url,
    arxivId: lead.arxivId,
    doi: lead.doi,
    openreviewId: lead.openreviewId,
    s2Id: lead.s2Id,
  });

  if (!lead.title || !lead.url) {
    return { decision: "not_research", reason: "missing title or URL", identityKey: key, aliases };
  }
  if (lead.workType && /paratext|retraction|erratum|peer-review|dataset|standard/i.test(lead.workType)) {
    return { decision: "not_research", reason: `work type "${lead.workType}" is not a research artifact`, identityKey: key, aliases };
  }

  // Step 1: arXiv id, any version. Dismissed on any version blocks everything.
  if (lead.arxivId) {
    const rows = repo.findRowsByArxivId(db, stripArxivVersion(lead.arxivId));
    if (rows.length > 0) {
      if (rows.some((r) => r.status === "dismissed")) {
        return { decision: "duplicate", reason: "dismissed earlier; blocked", identityKey: rows[0].identity_key, aliases };
      }
      const latest = rows[0];
      const existing = toExisting(latest);
      const newVersion = lead.arxivVersion ?? arxivVersionOf(lead.url) ?? null;
      const oldVersion = latest.arxiv_version ?? 1;
      if (newVersion !== null && newVersion > oldVersion) {
        if (lead.abstract && latest.abstract) {
          const dist = abstractDistance(latest.abstract, lead.abstract);
          if (dist >= DEDUP.progressAbstractDistance) {
            const pct = Math.round(dist * 100);
            return {
              decision: "admitted",
              reason: `progress: v${oldVersion} to v${newVersion}`,
              identityKey: `${existing.identityKey.split(":progress:")[0]}:progress:v${newVersion}`,
              aliases,
              progressOf: existing,
              progressNote: `Revised to v${newVersion} since it was shown as v${oldVersion}; about ${pct}% of the abstract's vocabulary changed.`,
            };
          }
          return { decision: "no_progress", reason: `v${newVersion} changed only cosmetically (distance ${dist.toFixed(2)})`, identityKey: existing.identityKey, aliases };
        }
        return { decision: "no_progress", reason: `v${newVersion} exists but abstract unavailable to compare`, identityKey: existing.identityKey, aliases };
      }
      return { decision: "duplicate", reason: "already in the feed", identityKey: existing.identityKey, aliases };
    }
  }

  // Step 2: any alias match (URL, DOI, OpenReview, S2, normalized title).
  for (const a of aliases) {
    const k = repo.findIdentityKeyByAlias(db, a.type, a.value);
    if (k) {
      const row = repo.findRowByIdentityKey(db, k);
      if (row?.status === "dismissed") return { decision: "duplicate", reason: "dismissed earlier; blocked", identityKey: k, aliases };
      return { decision: "duplicate", reason: `same work already known (matched ${a.type})`, identityKey: k, aliases };
    }
  }

  // Step 3: near-duplicate title with a shared author.
  const near = index.nearDuplicate(lead.title, lead.authors);
  if (near) {
    if (near.status === "dismissed") return { decision: "duplicate", reason: "near-duplicate of a dismissed item", identityKey: near.key, aliases };
    return { decision: "duplicate", reason: `near-duplicate title (similarity ${near.sim.toFixed(2)})`, identityKey: near.key, aliases };
  }

  return { decision: "admitted", reason: "new work", identityKey: key, aliases };
}

function toExisting(r: repo.ItemRow): Existing {
  return { id: r.id, identityKey: r.identity_key, status: r.status, arxivVersion: r.arxiv_version, abstract: r.abstract, title: r.title };
}
