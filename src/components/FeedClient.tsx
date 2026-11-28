"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResearchCard } from "./ResearchCard";
import { ScoutPanel } from "./ScoutPanel";
import { fmtTime, runSentence, TIER_LABEL, type ItemStatus, type ItemView, type RunView, type StatsView, type Tier } from "./types";

type TierFilter = "all" | Tier;
const TIER_FILTERS: TierFilter[] = ["all", "reputed", "niche", "ignored"];
const PAGE = 20;

// The feed is one reading column. Pages load as the reader scrolls. At the end, the feed asks the
// scout for more (never repeating items), and says plainly when it has nothing new to offer.
export function FeedClient() {
  const [items, setItems] = useState<ItemView[]>([]);
  const [tier, setTier] = useState<TierFilter>("all");
  const [topic, setTopic] = useState("");
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [finished, setFinished] = useState<RunView | null>(null);
  const [notice, setNotice] = useState("");
  const [stats, setStats] = useState<StatsView | null>(null);

  const cursorRef = useRef(0);
  const moreRef = useRef(true);
  const busyRef = useRef(false);
  const tierRef = useRef<TierFilter>("all");
  const runRef = useRef<RunView | null>(null);
  const visibleRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pendingSeen = useRef<Set<string>>(new Set());

  const refreshStats = useCallback(async () => {
    try {
      const res = await fetch("/api/stats", { cache: "no-store" });
      if (res.ok) setStats((await res.json()) as StatsView);
    } catch {
      // Stats are advisory; the feed still works without them.
    }
  }, []);

  const loadPage = useCallback(async (reset: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    try {
      const after = reset ? 0 : cursorRef.current;
      const params = new URLSearchParams({ after: String(after), limit: String(PAGE) });
      if (tierRef.current !== "all") params.set("tier", tierRef.current);
      const res = await fetch(`/api/feed?${params}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`The feed could not load (${res.status}).`);
      const data = (await res.json()) as { items: ItemView[]; cursor: number; more: boolean };
      cursorRef.current = data.cursor;
      moreRef.current = data.more;
      setMore(data.more);
      setItems((prev) => {
        const base = reset ? [] : prev;
        const ids = new Set(base.map((i) => i.id));
        return [...base, ...data.items.filter((i) => !ids.has(i.id))];
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The feed could not load.");
    } finally {
      busyRef.current = false;
      setLoading(false);
    }
  }, []);

  const startScout = useCallback(async (body: { trigger: "cold_start" | "scroll" | "manual"; tierBias?: "any" | Tier }) => {
    setError(null);
    setNotice("Starting a scout…");
    try {
      const res = await fetch("/api/scout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) throw new Error(data.error ?? "The scout did not start.");
      const r = (await (await fetch(`/api/scout/${data.runId}`, { cache: "no-store" })).json()) as { run: RunView };
      runRef.current = r.run;
      setRun(r.run);
    } catch (err) {
      setNotice("");
      setError(err instanceof Error ? err.message : "The scout did not start.");
    }
  }, []);

  // First page on mount. A brand-new feed starts its cold start on the server during this request.
  useEffect(() => {
    loadPage(true);
    refreshStats();
  }, [loadPage, refreshStats]);

  // Poll the scout. When a run ends, append whatever it added after the reader's cursor.
  useEffect(() => {
    const tick = async () => {
      try {
        const data = (await (await fetch("/api/scout", { cache: "no-store" })).json()) as { activeRun: RunView | null };
        const active = data.activeRun;
        const prev = runRef.current;
        runRef.current = active;
        setRun(active);
        if (active) return;
        if (prev) {
          const fin = (await (await fetch(`/api/scout/${prev.id}`, { cache: "no-store" })).json()) as { run: RunView };
          setFinished(fin.run);
          setNotice(runSentence(fin.run));
          await loadPage(false);
          refreshStats();
        }
      } catch {
        // A transient failure is not shown; the next tick retries.
      }
    };
    const id = setInterval(tick, 2500);
    return () => clearInterval(id);
  }, [loadPage, refreshStats]);

  // Infinite scroll: a sentinel below the list. Visible with more to load -> load. At the end -> scout.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        const hit = entries[0]?.isIntersecting ?? false;
        const wasVisible = visibleRef.current;
        visibleRef.current = hit;
        if (!hit || wasVisible) return;
        if (moreRef.current) {
          loadPage(false);
        } else if (!runRef.current) {
          startScout({ trigger: "scroll", tierBias: tierRef.current === "all" ? "any" : tierRef.current });
        }
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loadPage, startScout]);

  // A reader who stays at the bottom while more pages exist keeps loading them.
  useEffect(() => {
    if (visibleRef.current && more && !loading) loadPage(false);
  }, [items.length, more, loading, loadPage]);

  // Seen tracking: cards at least half on screen for the first time are reported in batches.
  // "Seen" never affects dedup; it only records what was shown.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) pendingSeen.current.add((e.target as HTMLElement).dataset.itemId ?? "");
        }
      },
      { threshold: [0.5] },
    );
    list.querySelectorAll("[data-item-id]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [items]);

  useEffect(() => {
    const id = setInterval(async () => {
      if (pendingSeen.current.size === 0) return;
      const ids = [...pendingSeen.current].filter(Boolean);
      pendingSeen.current.clear();
      if (ids.length === 0) return;
      try {
        await fetch("/api/feed/seen", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ids }),
        });
      } catch {
        // Losing a seen-report is harmless; the card is still in the feed.
      }
    }, 3000);
    return () => clearInterval(id);
  }, []);

  const changeTier = (t: TierFilter) => {
    if (t === tierRef.current) return;
    tierRef.current = t;
    setTier(t);
    cursorRef.current = 0;
    moreRef.current = true;
    setMore(true);
    loadPage(true);
  };

  const updateStatus = async (item: ItemView, status: ItemStatus) => {
    setError(null);
    try {
      const res = await fetch(`/api/items/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("That change did not save.");
      if (status === "dismissed") {
        setItems((prev) => prev.filter((i) => i.id !== item.id));
        setNotice("Dismissed. It will not come back.");
      } else {
        setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status } : i)));
        setNotice(status === "saved" ? "Saved to your list." : "Removed from Saved.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "That change did not save.");
    }
  };

  const visible = useMemo(() => {
    const q = topic.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => [i.title, i.claim, i.topicFamily, ...i.topics].join(" ").toLowerCase().includes(q));
  }, [items, topic]);

  const blocked = (stats?.adapters ?? []).filter((a) => a.blockedUntil);
  const scouting = run !== null;

  let statusText: string | null = null;
  let statusTone: "normal" | "warn" | "error" = "normal";
  if (scouting && run) {
    statusText = `Scouting now: ${run.statusText ?? "starting"}`;
  } else if (error) {
    statusText = error;
    statusTone = "error";
  } else if (notice) {
    statusText = notice;
  } else if (finished) {
    statusText = `Last scout (${TIER_LABEL[(finished.tierBias as Tier)] ?? "any tier"} · ${fmtTime(finished.finishedAt)}): ${runSentence(finished)}`;
    if (finished.status === "partial") statusTone = "warn";
  }

  const emptyFeed = items.length === 0 && !loading && !scouting;
  const endOfFeed = items.length > 0 && !more && !scouting;
  const tierEmpty = tier !== "all" && items.length === 0 && !loading && !more && !scouting;

  return (
    <main className="page">
      <h1 className="page-title">Research feed</h1>
      <p className="lede">
        Each card is research the feed has not shown before. A paper comes back only when its work has materially changed,
        and the card says what changed. Every card explains why it was chosen.
      </p>

      <div className="filters" role="group" aria-label="Filter by tier">
        {TIER_FILTERS.map((t) => (
          <button key={t} type="button" className="chip" aria-pressed={tier === t} onClick={() => changeTier(t)}>
            {t === "all" ? "All" : TIER_LABEL[t]}
          </button>
        ))}
        <input
          className="text-input"
          type="search"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Filter loaded cards"
          aria-label="Filter loaded cards by text"
          style={{ maxWidth: 240 }}
        />
      </div>

      <ScoutPanel busy={scouting} onStarted={async (id) => {
        const r = (await (await fetch(`/api/scout/${id}`, { cache: "no-store" })).json()) as { run: RunView };
        runRef.current = r.run;
        setRun(r.run);
        setNotice("");
      }} />

      {blocked.length > 0 ? (
        <p className="status" data-tone="warn" role="status">
          <span className="status-main">
            {blocked.map((a) => a.name.replace("_", " ")).join(", ")} rate-limited until {fmtTime(blocked[0]?.blockedUntil)}.
            Searches that need it run on arXiv in the meantime, so overlooked work is thinner until it clears.
          </span>
        </p>
      ) : null}

      <div className="status" data-tone={statusTone} role="status" aria-live="polite">
        <span className="status-main">{statusText ?? (loading ? "Loading…" : "Up to date.")}</span>
        {scouting ? (
          <span className="muted small">Items appear when the scout finishes, so the feed never shows a half-checked batch.</span>
        ) : null}
      </div>

      <div ref={listRef}>
        {visible.map((item) => (
          <ResearchCard
            key={item.id}
            item={item}
            onSave={(i) => updateStatus(i, i.status === "saved" ? "seen" : "saved")}
            onDismiss={(i) => updateStatus(i, "dismissed")}
          />
        ))}
      </div>

      {emptyFeed ? (
        <section className="notice" aria-labelledby="empty-title">
          <h2 id="empty-title">The feed is empty</h2>
          <p>
            A first scout looks across arXiv and, when it is available, OpenAlex, OpenReview and the other sources for
            about 100 items. It usually takes a few minutes. Items appear together when it finishes.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => startScout({ trigger: "cold_start" })}>
            Start the first scout
          </button>
        </section>
      ) : null}

      {tierEmpty ? (
        <section className="notice" aria-labelledby="tier-title">
          <h2 id="tier-title">Nothing in {TIER_LABEL[tier as Tier]} yet</h2>
          <p>This tier has no items in the feed. A scout can search for work in it specifically.</p>
          <button type="button" className="btn" onClick={() => startScout({ trigger: "manual", tierBias: tier as Tier })}>
            Scout {TIER_LABEL[tier as Tier].toLowerCase()} work
          </button>
        </section>
      ) : null}

      {endOfFeed ? (
        <section className="notice" aria-labelledby="end-title">
          {stats?.caughtUp ? (
            <>
              <h2 id="end-title">Caught up</h2>
              <p>
                The last two scouts added nothing that met the bar. Repeats are never shown, so this only means the
                sources have nothing new right now. Try a topic focus, or scout later.
              </p>
            </>
          ) : (
            <>
              <h2 id="end-title">You reached the end</h2>
              <p>Scrolling further looks for new research, skipping anything already shown.</p>
            </>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => startScout({ trigger: "scroll", tierBias: tier === "all" ? "any" : tier })}
          >
            Look for more
          </button>
        </section>
      ) : null}

      <div ref={sentinelRef} className="sentinel" aria-hidden="true" />

      {loading && items.length > 0 ? <p className="muted small">Loading more…</p> : null}

      <footer className="small muted" style={{ marginTop: 40 }}>
        {stats ? (
          <>
            <p style={{ margin: "0 0 4px" }}>
              {stats.total} items in the feed · {stats.saved} saved · Reputed {stats.tiers.reputed} · Niche {stats.tiers.niche} · Overlooked{" "}
              {stats.tiers.ignored}
            </p>
            <p style={{ margin: 0 }}>
              {stats.engine.mode === "cursor_agent"
                ? "Scout engine: Cursor agent, with a metadata fallback."
                : stats.engine.mode === "llm"
                  ? `Scout engine: metadata search with LLM card writing (${stats.engine.llm}).`
                  : "Scout engine: metadata only. Claims come from each paper's abstract. No Cursor or LLM key is set."}
            </p>
          </>
        ) : null}
      </footer>
    </main>
  );
}
