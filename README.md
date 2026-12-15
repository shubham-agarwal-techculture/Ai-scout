# AI Research Scout

A local app that scouts AI research and keeps a feed that never repeats itself. It searches state-of-the-art work, niche
work, and overlooked work, and it shows only what is new: a paper returns only when its work has materially changed, and
its card says what changed.

Read [`PROMPT.md`](PROMPT.md) for the full specification. This README covers how to run it, what each part does, and what
is not verified yet.

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000
```

Open the feed. The first request starts a **cold start** that builds up to 100 items. It usually takes 3 to 12 minutes.
Items appear together when the scout finishes, so the feed never shows a half-checked batch.

No keys are required. With no keys the scout runs in **metadata-only** mode, using arXiv and OpenReview. Add keys in
`.env.local` (copy from `.env.example`) to unlock more.

## Three scout engines

The scout picks the first engine that is available and records which one it used on each run.

| Engine | Needs | What does the work |
| --- | --- | --- |
| **Cursor agent** (preferred) | `CURSOR_API_KEY` | A Cursor SDK agent runs in `data/agent-workspace` with only the scout MCP tools (`get_coverage`, `search`, `check_seen`, `fetch_page`, `submit_candidates`). Every card it submits is re-checked by the server: the title must match the primary source, the claim must pass the gate, and the paper must be research. |
| **LLM** | `LLM_API_KEY` (any OpenAI-compatible endpoint) | Plans queries and writes cards, with the same claim gate. Output is validated with zod and retried once. |
| **Metadata only** | nothing | Claims come from each paper's abstract. The card's "why it matters" is built from facts: venue, citations, age, institution. |

If the Cursor agent fails to start (bad key, network), the run falls back to the next engine and says so in the run's
history. The fallback is recorded, not hidden.

## How the no-repeat rule works

- **Identity.** Each work has one key, in this order: arXiv id without version, DOI, OpenReview forum, Semantic Scholar id,
  then normalized title plus author surnames. Every URL, DOI, and title it was seen under is kept as an alias.
- **Near duplicates.** A title with trigram similarity of at least 0.92 that shares an author surname is a duplicate. Without
  author data it needs 0.97.
- **Progress.** A later arXiv version counts as progress only when both hold:
  1. the version number went up, and
  2. the abstract changed materially (at least 15% of its vocabulary, by token distance).
  The card then shows "Updated" with a note such as *"Revised to v2 since it was shown as v1; about 34% of the abstract's
  vocabulary changed."* A cosmetic revision is recorded as `no_progress` and never shown.
- **Dismissed is final.** A dismissed paper stays blocked across every later version.
- **Search repeats.** A query that ran on the same adapter in the last 7 days is not run again.

Every decision is stored with its reason and shown on the Coverage page.

## Feed, infinite scroll, and manual scouting

- **Feed.** One reading column. Each card has a picture, a title, **The gist** (plain-speak highlight with an everyday scene),
  a precise claim, a "why it matters" line, and quiet metadata. The tier label has a tooltip with the rule that set it.
  "Why this was selected" is collapsed under each card. The gist is written for a glancer first; the claim is for a deep read.
  Highlights never invent metrics, and they reject hype filler. Without an LLM they are built from the claim, a topic-family
  scene, and a small research-tied gag (playful, not marketing).
- **Figures.** For arXiv papers it is Figure 1 from the paper's HTML version (papers from about 2023 on; older papers have no
  HTML version), read from `<img>` or SVG `<object>` tags. Tiny images are skipped. For other sources it is the page's preview
  image (`og:image`). An image URL that another item already uses is rejected, since it is usually a site banner. The caption
  says which source it came from.
- **AI illustrations (optional).** Only when `IMAGE_API_KEY` is set, and only for items with no real figure. The picture is
  generated from the title and topic, has no text, and is labelled "AI illustration, not from the paper". Each run makes at
  most `IMAGE_ILLUSTRATIONS_PER_RUN` (default 10). If the provider rejects the key, illustrations stop for that run and the
  items wait for a later one. Files are saved in `data/figures/` next to the database.
- **Plate.** With no figure and no illustration, the card shows a plain plate that says no figure was found.
- Figures are looked up after each scout, within a time budget (3 minutes for a cold start, 1 minute otherwise). Items left
  over are picked up by later scouts. A lookup that finds nothing is not repeated.
- **Infinite scroll.** Pages load as you approach the end. At the end, the feed asks the scout for more (20 items), skipping
  anything already shown. If the last two scouts added nothing, the feed says **Caught up** and does not spin.
- **Manual scout.** Inline panel: an optional topic focus, a tier (any, reputed, niche, overlooked), and an optional page URL.
  A URL is read first and pinned into the batch, so tier quotas never drop it. arXiv links use the arXiv record directly.
  A manual scout adds up to 15 items.
- **Save, dismiss, copy link.** Save keeps an item on the Saved page. Dismiss removes it for good.

## Routines

Routines run a scout on a schedule. Each run uses the same no-repeat rule.

- **Presets:** every 6 hours, daily, weekdays, or weekly at a time you choose.
- **Cron:** any five-field cron expression.
- **Timezone:** each routine has an IANA timezone (for example `Asia/Kolkata`). Cron and presets are evaluated there.
- **Catch-up:** if the server was down, an overdue routine runs once when it starts, then moves to its next slot.
  Missed slots are not replayed one by one.
- **Coalescing:** a routine that is still running is not started a second time.
- **Batch size:** 5 to 40 items per run, default 15.
- A suggested daily routine is created **disabled**, so nothing runs until you enable it.
- Three failed runs in a row show a warning on the routine.

The Routines page can create, pause or enable, run now, and delete routines, and shows each routine's last 10 runs.

## Coverage quality

- **Tier shares.** Each batch aims for 40% reputed, 35% niche, and 25% overlooked, within ±5 points.
- **Caps.** No more than 40% of a batch in one topic family, 15% from one organization, 12% from one venue, and 35% from one
  region. The source cap is 45%, relaxed to 70% (and reported) when fewer than three adapters supply candidates.
- **Breadth.** A batch must cover at least 18 topic families for 100 items (8 for 20 items).
- **Honest shortfalls.** When a batch cannot reach its target, the run is marked **partial** and the reasons are listed.
  Quotas are never filled with relabelled items.
- **Claim gate.** Claims are rejected when they are under 40 characters or use filler the reader cannot learn from
  (such as "explores", "delves", "novel framework", "leverages").

Tiering rules (heuristic, no model needed):

- **Reputed:** a formal venue (NeurIPS, ICML, ICLR, ACL, CVPR, and others), or a known lab with a venue record or at least
  5 citations. A workshop or technical-report venue does not count as a formal venue, so it cannot be reputed on
  that basis.
- **Overlooked:** older than 18 months with fewer than 2 citations, older than 3 years with fewer than 5, a workshop,
  student or thesis venue, or a negative or replication result more than 90 days old.
- **Niche:** everything else.

## Design

The UI is built to be read, not scanned. Decisions behind it:

- **One column, about 680px.** Research is read in order; a dashboard layout would invite skimming.
- **Serif for titles and claims, sans for metadata.** Serif carries the reading; sans keeps dates and counts easy to scan.
  Font stacks are local, so the app works offline and never waits on a font download.
- **Warm paper and ink, one accent colour.** No gradients, no sparkles, no "AI-powered" labels.
- **Tier as a quiet label with a coloured rule**, not a badge. Its reason is one hover away, and the full reason is one
  click away on the card.
- **Plain status lines.** "Scouting now: Wave 2: Searching arXiv for …", or "Last scout: 70 of 100 added. OpenAlex is
  rate-limited…". A spinner alone would not say what is happening.
- **Inline scout, not a modal**, so the feed stays where the reader is.
- **Reduced motion respected.** Cards fade in for 150ms; the animation is removed when the OS asks for less motion.
- **Live regions** announce scout progress and completion to screen readers.

## Data and reset

- Data lives in `data/scout.db` (SQLite). Override with `SCOUT_DB_PATH`.
- The database holds the feed, identity aliases, decisions, runs, routines, and an enrichment cache.
- Deleting `data/scout.db` resets the feed **and** its no-repeat memory. The next scout treats everything as new.
- Deleting a routine keeps the items it already added.

## Rate limits and quotas

- **arXiv:** requests are paced at one every 3.1 seconds, as arXiv asks. Searches can be slow at times (about 1 to 9 seconds).
- **OpenAlex:** the free tier has a daily quota per IP. When it is exhausted OpenAlex returns HTTP 429 with a long
  `Retry-After`. The scout then blocks OpenAlex for that process, and niche and overlooked searches run on arXiv. Results
  show the block and its end time. Set `OPENALEX_API_KEY` (or `CONTACT_EMAIL`) for a better quota.
- A `Retry-After` of 60 seconds or less is retried in place. Longer waits are not retried.
- A 429 with a long `Retry-After` blocks that source until the quota resets. A 429 with no header is treated as a burst and
  blocks the source for 5 minutes only, so one busy moment does not switch arXiv off for the session.
- A manual scout that starts while arXiv is in a burst block reports it in the run and skips arXiv searches until the block
  ends. It does not wait in a loop.

Known limit: the block is kept in memory, so a server restart tries OpenAlex once more.

## Scripts

- `npm run dev`: development server.
- `npm run build` then `npm start`: production build and server.
- `npm test`: unit and integration tests (Vitest).
- `npx tsx scripts/smoke-adapters.ts`: live check that each source responds and parses (network required).
- `npx tsx scripts/coldstart.ts`: a live cold start against `SCOUT_DB_PATH`, printing tiers, families, and decisions.

## Tests

`npm test` covers identity keys and near-duplicate matching, the tiering rules, curator quotas, caps and pinning, the no-repeat
judge (dismissal, cosmetic versus material progress, title matches), schedules (cron in an IANA timezone, presets, catch-up
runs once, disabled routines never run), planner fallbacks (OpenAlex blocked, catalog exhausted), the claim gate, arXiv Atom
parsing, the LLM client (schema validation and one retry), and the scout MCP server over stdio (tool list, validation,
blocked addresses).

**Not verified live yet:**

- The Cursor agent path needs a `CURSOR_API_KEY`. The MCP tools it uses are tested over stdio, but a full agent run was
  not exercised in this environment.
- The LLM path needs an `LLM_API_KEY`. Its client is tested with a mocked endpoint.
- OpenAlex's `api_key` parameter has not been confirmed against the live API.

## Layout

```
src/app/            pages (feed, saved, routines, coverage) and API routes
src/components/     feed, card, scout panel, nav
src/lib/sources/    arXiv, OpenAlex, OpenReview, web and Semantic Scholar adapters, fetcher, breaker
src/lib/scout/      planner, curator, judge, tiering, quality, pipeline, orchestrator, queue
src/lib/brain/      Cursor agent engine and its prompt
src/lib/            identity, db, repo, schedule, scheduler, routines, config, catalog, llm
src/mcp/            scout MCP server used by the Cursor agent
tests/              Vitest suites
scripts/            live smoke and cold-start tools
```
