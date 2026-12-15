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

// The image is the paper's own figure (or the page's preview image) when one exists. Otherwise the
// card shows a plain plate that says so. Nothing is generated, so the picture always means something.
function ItemFigure({ item }: { item: ItemView }) {
  const [failed, setFailed] = useState(false);

  if (item.image && !failed) {
    const caption =
      item.image.source === "paper_figure"
        ? "Figure from the paper"
        : item.image.source === "page_image"
          ? "Preview image from the page"
          : "AI illustration, not from the paper";
    const alt =
      item.image.source === "ai_illustration" ? `AI illustration for "${item.title}"` : `Figure from "${item.title}"`;
    return (
      <figure className="card-figure" data-source={item.image.source}>
        {/* Remote figures are loaded directly by the browser. No referrer is sent to the source. */}
        <img
          src={item.image.url}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setFailed(true)}
        />
        <figcaption>{caption}</figcaption>
      </figure>
    );
  }

  return (
    <div className="card-plate" data-tier={item.tier} role="img" aria-label="No figure available for this paper">
      <span className="card-plate-family">{item.topicFamilyName}</span>
      <span className="card-plate-note">No figure was found for this paper.</span>
    </div>
  );
}

// Layout order: picture, what it is, the vernacular gist (for a glancer), then the precise claim
// for someone who wants the technical bite. "Why selected" stays collapsed.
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
      <ItemFigure item={item} />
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

      {item.highlight ? (
        <section className="card-highlight" aria-label="The gist">
          <p className="card-highlight-label">The gist</p>
          <p className="card-highlight-body">{item.highlight}</p>
        </section>
      ) : null}

      <p className="card-claim">
        <span className="card-claim-label">The claim</span>
        {item.claim}
      </p>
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
          <dd>{item.topicFamilyName}</dd>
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
