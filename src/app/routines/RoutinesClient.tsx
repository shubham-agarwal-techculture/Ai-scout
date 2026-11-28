"use client";

import { useState, type FormEvent } from "react";
import { fmtTime, runSentence, type RoutineView, type RunView } from "@/components/types";

const PRESETS = [
  { id: "every_6h", label: "Every 6 hours", why: "Keeps a fast-moving topic current without daily noise." },
  { id: "daily", label: "Daily", why: "One calm batch a day, at a time you choose." },
  { id: "weekdays", label: "Weekdays", why: "Skips weekends, when preprints are fewer and reading time is too." },
  { id: "weekly", label: "Weekly", why: "A broader sweep for the overlooked work that takes a week to surface." },
] as const;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TIERS = [
  { id: "any", label: "Any tier (balanced)" },
  { id: "reputed", label: "Reputed" },
  { id: "niche", label: "Niche" },
  { id: "ignored", label: "Overlooked" },
] as const;

type Form = {
  name: string;
  scheduleKind: "preset" | "cron";
  preset: (typeof PRESETS)[number]["id"];
  timeOfDay: string;
  weekday: number;
  cron: string;
  timezone: string;
  focus: string;
  tierBias: (typeof TIERS)[number]["id"];
  batchSize: number;
};

function defaultForm(): Form {
  return {
    name: "",
    scheduleKind: "preset",
    preset: "daily",
    timeOfDay: "08:00",
    weekday: 1,
    cron: "0 8 * * 1-5",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    focus: "",
    tierBias: "any",
    batchSize: 15,
  };
}

// Routines are the scheduled form of a scout. Each run is the same search as a manual scout, with a
// fixed batch size, and it never repeats an item the feed already has.
export function RoutinesClient({ initial }: { initial: RoutineView[] }) {
  const [routines, setRoutines] = useState<RoutineView[]>(initial);
  const [form, setForm] = useState<Form>(defaultForm);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    const data = (await (await fetch("/api/routines", { cache: "no-store" })).json()) as { routines: RoutineView[] };
    setRoutines(data.routines);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const body = {
        name: form.name,
        enabled: true,
        scheduleKind: form.scheduleKind,
        preset: form.scheduleKind === "preset" ? form.preset : null,
        cron: form.scheduleKind === "cron" ? form.cron : null,
        timeOfDay: form.scheduleKind === "preset" ? form.timeOfDay : null,
        weekday: form.scheduleKind === "preset" && form.preset === "weekly" ? form.weekday : null,
        timezone: form.timezone,
        focus: form.focus.trim() || null,
        tierBias: form.tierBias,
        batchSize: form.batchSize,
      };
      const res = await fetch("/api/routines", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "The routine was not saved.");
      setForm((f) => ({ ...defaultForm(), timezone: f.timezone }));
      setMessage("Routine saved.");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The routine was not saved.");
    } finally {
      setBusy(false);
    }
  };

  const patch = async (r: RoutineView, body: Record<string, unknown>) => {
    setError(null);
    const res = await fetch(`/api/routines/${r.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) setError(data.error ?? "The change was not saved.");
    await reload();
  };

  const runNow = async (r: RoutineView) => {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/routines/${r.id}/run`, { method: "POST" });
    const data = (await res.json()) as { reused?: boolean; error?: string };
    if (!res.ok) setError(data.error ?? "The routine did not start.");
    else setMessage(data.reused ? `${r.name} is already running.` : `${r.name} started. Its results appear in the feed.`);
    await reload();
  };

  const remove = async (r: RoutineView) => {
    if (!window.confirm(`Delete "${r.name}"? Items it already added stay in the feed.`)) return;
    const res = await fetch(`/api/routines/${r.id}`, { method: "DELETE" });
    if (!res.ok) setError("The routine could not be deleted.");
    await reload();
  };

  return (
    <main className="page-wide">
      <h1 className="page-title">Routines</h1>
      <p className="lede">
        A routine runs a scout on a schedule, with the same no-repeat rule as the feed. Pause a routine instead of deleting it
        if you may want it back. Times are in the timezone shown on each routine.
      </p>

      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {message ? <p className="status" role="status" style={{ margin: "0 0 16px" }}>{message}</p> : null}

      <section className="panel" aria-labelledby="new-routine">
        <h2 id="new-routine">New routine</h2>
        <p className="hint" style={{ margin: "0 0 14px" }}>Pick a rhythm that matches how often you will read. More frequent runs add smaller batches of new work.</p>
        <form onSubmit={create} className="form-grid">
          <label className="field span-2">
            Name
            <input className="text-input" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Weekday reasoning sweep" />
          </label>

          <label className="field">
            Schedule
            <select className="select-input" value={form.scheduleKind} onChange={(e) => setForm({ ...form, scheduleKind: e.target.value as Form["scheduleKind"] })}>
              <option value="preset">Preset</option>
              <option value="cron">Cron expression</option>
            </select>
          </label>

          {form.scheduleKind === "preset" ? (
            <label className="field">
              Rhythm
              <select className="select-input" value={form.preset} onChange={(e) => setForm({ ...form, preset: e.target.value as Form["preset"] })}>
                {PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
              <span className="hint">{PRESETS.find((p) => p.id === form.preset)?.why}</span>
            </label>
          ) : (
            <label className="field">
              Cron (five fields)
              <input className="text-input" value={form.cron} onChange={(e) => setForm({ ...form, cron: e.target.value })} placeholder="0 8 * * 1-5" />
              <span className="hint">Minute hour day month weekday, in the timezone below.</span>
            </label>
          )}

          {form.scheduleKind === "preset" && form.preset !== "every_6h" ? (
            <label className="field">
              Time
              <input className="text-input" type="time" value={form.timeOfDay} onChange={(e) => setForm({ ...form, timeOfDay: e.target.value })} />
            </label>
          ) : null}

          {form.scheduleKind === "preset" && form.preset === "weekly" ? (
            <label className="field">
              Day
              <select className="select-input" value={form.weekday} onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}>
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={i}>{d}</option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="field">
            Timezone
            <input className="text-input" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
            <span className="hint">An IANA name, such as Asia/Kolkata or Europe/Berlin.</span>
          </label>

          <label className="field">
            Tier
            <select className="select-input" value={form.tierBias} onChange={(e) => setForm({ ...form, tierBias: e.target.value as Form["tierBias"] })}>
              {TIERS.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </label>

          <label className="field">
            Items per run (5 to 40)
            <input className="text-input" type="number" min={5} max={40} value={form.batchSize} onChange={(e) => setForm({ ...form, batchSize: Number(e.target.value) })} />
            <span className="hint">Smaller batches are easier to read. The default of 15 suits daily use.</span>
          </label>

          <label className="field span-2">
            Topic focus (optional)
            <input className="text-input" maxLength={200} value={form.focus} onChange={(e) => setForm({ ...form, focus: e.target.value })} placeholder="e.g. long-context evaluation" />
          </label>

          <div className="span-2" style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save routine"}
            </button>
          </div>
        </form>
      </section>

      <section aria-labelledby="your-routines">
        <h2 id="your-routines" style={{ fontFamily: "var(--serif)", fontSize: 19, margin: "0 0 6px" }}>Your routines</h2>
        {routines.length === 0 ? (
          <p className="muted">No routines yet. A suggested daily routine appears here once the scheduler has started, switched off until you enable it.</p>
        ) : null}
        {routines.map((r) => (
          <RoutineRowView key={r.id} r={r} onToggle={() => patch(r, { enabled: !r.enabled })} onRun={() => runNow(r)} onDelete={() => remove(r)} />
        ))}
      </section>
    </main>
  );
}

function RoutineRowView({ r, onToggle, onRun, onDelete }: { r: RoutineView; onToggle: () => void; onRun: () => void; onDelete: () => void }) {
  return (
    <article className="routine-row" aria-labelledby={`r-${r.id}`}>
      <div className="routine-head">
        <strong id={`r-${r.id}`}>{r.name}</strong>
        {r.suggested ? <span className="tag">Suggested</span> : null}
        <span className="pill" data-tone={r.enabled ? "ok" : undefined}>{r.enabled ? "on" : "paused"}</span>
      </div>
      <p className="small muted" style={{ margin: "4px 0 0" }}>
        {r.description}
        {r.focus ? ` · focus: ${r.focus}` : ""}
        {` · ${r.batchSize} per run · ${r.tierBias === "any" ? "any tier" : r.tierBias}`}
      </p>
      <p className="small muted" style={{ margin: "2px 0 0" }}>
        {r.enabled && r.nextRunAt ? `Next: ${fmtTime(r.nextRunAt)}` : "Not scheduled"}
        {r.lastRunAt ? ` · Last: ${fmtTime(r.lastRunAt)}` : ""}
      </p>
      {r.warning ? (
        <p className="status" data-tone="warn" role="status" style={{ margin: "8px 0 0" }}>
          {r.warning}
        </p>
      ) : null}
      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={onToggle} aria-pressed={r.enabled}>
          {r.enabled ? "Pause" : "Enable"}
        </button>
        <button type="button" className="btn" onClick={onRun}>
          Run now
        </button>
        <button type="button" className="btn btn-quiet btn-danger" onClick={onDelete}>
          Delete
        </button>
      </div>
      {r.history.length > 0 ? (
        <ul className="history" aria-label={`Recent runs for ${r.name}`}>
          {r.history.map((run) => (
            <HistoryItem key={run.id} run={run} />
          ))}
        </ul>
      ) : null}
    </article>
  );
}

function HistoryItem({ run }: { run: RunView }) {
  const tone = run.status === "completed" ? "ok" : run.status === "partial" ? "partial" : run.status === "running" || run.status === "queued" ? undefined : "bad";
  return (
    <li>
      <span className="pill" data-tone={tone}>{run.status}</span>
      <span>{fmtTime(run.createdAt)}</span>
      <span>{runSentence(run)}</span>
      {run.error ? <span className="error-text">{run.error}</span> : null}
    </li>
  );
}
