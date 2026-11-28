import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { familyById } from "@/lib/catalog";
import { TIER_LABEL, type Tier } from "@/components/types";
import { TIERS } from "@/lib/config";

export const dynamic = "force-dynamic";

// Coverage shows what the feed is made of and what the scout refused, so quality can be judged
// without trusting the scout's own summary.
export default function CoveragePage() {
  const db = getDb();
  const tiers = repo.tierCounts(db);
  const families = repo.familyCounts(db, 30);
  const regions = repo.regionCounts(db);
  const sources = repo.sourceCounts(db);
  const years = repo.yearCounts(db);
  const reasons = repo.decisionReasons(db, 7);

  const total = Object.values(tiers).reduce((a, b) => a + b, 0);
  const familyRows = Object.entries(families).sort((a, b) => b[1] - a[1]);
  const max = (rows: [string, number][]) => Math.max(1, ...rows.map((r) => r[1]));

  return (
    <main className="page-wide">
      <h1 className="page-title">Coverage</h1>
      <p className="lede">
        What the feed is made of. Tier shares aim for 40% reputed, 35% niche and 25% overlooked. Quotas are reported when a
        scout falls short, never filled with relabelled items.
      </p>

      <section className="section">
        <h2>Tiers</h2>
        <p>Reputed means a formal venue or a lab with a venue record. Overlooked means old or unreferenced work, workshop or thesis venues, or negative results.</p>
        <div className="bars">
          {TIERS.map((t: Tier) => (
            <BarRow key={t} label={TIER_LABEL[t]} value={tiers[t]} max={Math.max(1, total)} share={total ? Math.round((tiers[t] / total) * 100) : 0} />
          ))}
        </div>
      </section>

      <section className="section">
        <h2>Topic families, last 30 days</h2>
        <p>The planner searches the least-covered families first. A family with zero entries is a gap.</p>
        <div className="bars">
          {familyRows.length === 0 ? <p className="muted">No items yet.</p> : null}
          {familyRows.map(([id, n]) => (
            <BarRow key={id} label={familyById(id)?.name ?? id} value={n} max={max(familyRows)} />
          ))}
        </div>
      </section>

      <section className="section">
        <h2>Regions and sources</h2>
        <p>Region comes from listed affiliations. A single adapter supplying most items is a warning sign, so the source cap is enforced.</p>
        <div style={{ display: "grid", gap: 24, gridTemplateColumns: "1fr 1fr" }}>
          <div className="bars">
            <h3 style={{ fontSize: 14, margin: "0 0 4px" }}>Region</h3>
            {Object.entries(regions).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
              <BarRow key={k} label={k} value={n} max={max(Object.entries(regions))} />
            ))}
          </div>
          <div className="bars">
            <h3 style={{ fontSize: 14, margin: "0 0 4px" }}>Source</h3>
            {Object.entries(sources).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
              <BarRow key={k} label={k} value={n} max={max(Object.entries(sources))} />
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <h2>Publication year</h2>
        <div className="bars">
          {Object.entries(years).sort((a, b) => b[0].localeCompare(a[0])).map(([y, n]) => (
            <BarRow key={y} label={y} value={n} max={max(Object.entries(years))} />
          ))}
        </div>
      </section>

      <section className="section">
        <h2>What the scout turned away, last 7 days</h2>
        <p>Each row is a decision the scout made about a candidate. Duplicates and no-progress rows are the no-repeat rule working.</p>
        {reasons.length === 0 ? (
          <p className="muted">No decisions yet.</p>
        ) : (
          <table className="plain">
            <thead>
              <tr>
                <th>Decision</th>
                <th>Reason</th>
                <th style={{ textAlign: "right" }}>Count</th>
              </tr>
            </thead>
            <tbody>
              {reasons.map((r, i) => (
                <tr key={`${r.decision}-${i}`}>
                  <td>{r.decision.replace(/_/g, " ")}</td>
                  <td className="muted">{r.reason ?? "-"}</td>
                  <td style={{ textAlign: "right" }}>{r.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

function BarRow({ label, value, max, share }: { label: string; value: number; max: number; share?: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="bar-row">
      <span>{label}</span>
      <span className="bar-track" aria-hidden="true">
        <span className="bar-fill" style={{ display: "block", width: `${pct}%` }} />
      </span>
      <span className="bar-num">
        {value}
        {share !== undefined ? <span className="muted"> · {share}%</span> : null}
      </span>
    </div>
  );
}
