"use client";

import { useState, type FormEvent } from "react";

interface Props {
  busy: boolean;
  onStarted: (runId: string) => void;
}

// A manual scout is inline, not a modal, so the feed stays where the reader is.
// The three fields map to what a reader would ask: what topic, what tier, and a specific page.
export function ScoutPanel({ busy, onStarted }: Props) {
  const [focus, setFocus] = useState("");
  const [tierBias, setTierBias] = useState<"any" | "reputed" | "niche" | "ignored">("any");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (url && !/^https?:\/\//i.test(url.trim())) {
      setError("The address must start with http:// or https://");
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/scout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          trigger: "manual",
          focus: focus.trim() || null,
          tierBias,
          url: url.trim() || null,
        }),
      });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) throw new Error(data.error ?? "Could not start the scout");
      onStarted(data.runId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the scout");
    } finally {
      setSending(false);
    }
  };

  return (
    <details className="scout">
      <summary>Scout a topic, tier, or page now</summary>
      <form onSubmit={submit} aria-label="Manual scout">
        <label className="field">
          Topic focus (optional)
          <input
            className="text-input"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="e.g. speculative decoding"
            maxLength={200}
          />
        </label>
        <label className="field">
          Tier
          <select className="select-input" value={tierBias} onChange={(e) => setTierBias(e.target.value as typeof tierBias)}>
            <option value="any">Any tier (balanced)</option>
            <option value="reputed">Reputed venues and labs</option>
            <option value="niche">Niche, mid-attention work</option>
            <option value="ignored">Overlooked, low-attention work</option>
          </select>
        </label>
        <label className="field span-2">
          Page to include first (optional)
          <input
            className="text-input"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://arxiv.org/abs/… or a paper page"
            type="url"
          />
          <span className="hint">The page is read once and added if it is research. It is never dropped by the tier quotas.</span>
        </label>
        <div className="span-2" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <button type="submit" className="btn btn-primary" disabled={busy || sending}>
            {busy ? "A scout is already running" : sending ? "Starting…" : "Start scout"}
          </button>
          <span className="hint">Adds up to 15 new items. Repeats are skipped.</span>
        </div>
        {error ? (
          <p className="error-text span-2" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        ) : null}
      </form>
    </details>
  );
}