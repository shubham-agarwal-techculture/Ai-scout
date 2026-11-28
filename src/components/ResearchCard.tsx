"use client";

import { useState } from "react";
import { TIER_LABEL, type ItemView } from "./types";

interface Props {
  item: ItemView;
  onSave: (item: ItemView) => void;
  onDismiss: (item: ItemView) => void;
  busy?: boolean;
}

const ORIGIN_LABEL: Record<string, string> = {
  cold_start: "First scout",
  infinite_scroll: "Scrolled to end",
  manual: "Manual scout",
  scheduled: "Routine",
};

// Layout order is deliberate: what it is, what it claims, why it matters to a reader, then metadata.
// The "why selected" reasoning is collapsed so the page reads as an article, not a report.
export function ResearchCard({ item, onSave, onDismiss, busy }: Props) {
  const [copied, setCopied] = useState(false);
  const saved = item.status === "saved";

  const authors = item.authors.length > 3 ? `${item.authors.slice(0, 3).join(", ")} et al.` : item.authors.join(", ");
  const year = item.year ?? (item.publishedAt ? new Date(item.publishedAt).getFullYear() : null);
  const metaParts = [authors, year ? String(year) : null, item.venue].filter(Boolean);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.primaryUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <article className="card" data-tier={item.tier} data-item-id={item.id} aria-labelledby={`t-${item.id}`}>
      <div className="card-top">
        <span className="tier-label" title={item.tierReason} tabIndex={0}>
          {TIER_LABEL[item.tier]}
        </span>
        <span className="muted">·</span>
        <span>{ORIGIN_LABEL[item.origin] ?? item.origin}</span>
        {item.progressNote ? <span className="tag">Updated</span> : null}
        {saved ? <span className="tag">Saved</span> : null}
      </div>

      <h3 id={`t-${item.id}`} className="card-title">
        <a href={item.primaryUrl} target="_blank" rel="noopener noreferrer" className="card-title" style={{ textDecoration: "none" }}>
          {item.title}
        </a>
      </h3>

      {metaParts.length > 0 ? <p className="card-meta">{metaParts.join(" · ")}</p> : null}

      {item.progressNote ? <p className="progress-note">{item.progressNote}</p> : null}

      <p className="card-claim">{item.claim}</p>
      {item.whyItMatters ? (
        <p className="card-why">
          <strong>Why it matters</strong>
          {item.whyItMatters}
        </p>
      ) : null}

      <details className="why-selected">
        <summary>Why this was selected</summary>
        <dl>
          <dt>Tier</dt>
          <dd>{item.tierReason}</dd>
          <dt>Filed under</dt>
          <dd>{item.topicFamily.replace(/_/g, " ")}</dd>
          <dt>Found via</dt>
          <dd>{item.source}</dd>
          {item.citations != null ? (
            <>
              <dt>Citations</dt>
              <dd>{item.citations.toLocaleString()}</dd>
            </>
          ) : null}
          {item.primaryOrg ? (
            <>
              <dt>Institution</dt>
              <dd>{item.primaryOrg}</dd>
            </>
          ) : null}
          <dt>Claim taken from</dt>
          <dd>{item.claimSource === "agent" ? "the scout agent, checked against the source" : "the source abstract or page"}</dd>
        </dl>
      </details>

      <div className="card-actions">
        <button type="button" className="btn btn-quiet" aria-pressed={saved} onClick={() => onSave(item)} disabled={busy}>
          {saved ? "Unsave" : "Save"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => onDismiss(item)} disabled={busy}>
          Dismiss
        </button>
        <button type="button" className="btn btn-quiet" onClick={copy} aria-live="polite">
          {copied ? "Copied" : "Copy link"}
        </button>
        <span className="spacer" />
        {item.pdfUrl ? (
          <a className="btn btn-quiet" href={item.pdfUrl} target="_blank" rel="noopener noreferrer">
            PDF
          </a>
        ) : null}
      </div>
    </article>
  );
}
