---
name: AI Research Scout build
overview: "Build the local Next.js + SQLite app specified in PROMPT.md: a staged scout pipeline (planner, adapters, fetcher, extractor, novelty judge, curator) feeding a non-repeating 100-item AI research feed with infinite scroll, manual scouting, and scheduled routines."
todos:
  - id: scaffold
    content: Scaffold Next.js + TS + Tailwind, install better-sqlite3, zod, cron-parser, fast-xml-parser, vitest; add .env.example and gitignore data/
    status: pending
  - id: db-identity
    content: SQLite schema/migrator and repositories; identity keys, aliases, near-duplicate merge; unit tests
    status: pending
  - id: adapters
    content: arXiv and OpenAlex adapters, fetcher, heuristic tiering, metadata-only extraction; OpenReview, Semantic Scholar, web adapters behind keys
    status: pending
  - id: pipeline
    content: Planner (heuristic + LLM), extractor, novelty judge, progress gate, curator quotas/signal score, orchestrator with budgets, partial and backoff, single-run queue; tests for progress and quotas
    status: pending
  - id: api
    content: Feed, seen, save, dismiss, scout, run status, routines, stats API routes
    status: pending
  - id: ui
    content: Feed page with cards, tier/topic filters, infinite scroll sentinel and status, Scout panel, Saved view, empty/partial/caught-up states, responsive layout
    status: pending
  - id: design-system
    content: "Design tokens and type: Source Serif 4 + Inter, paper/ink palette, one accent, muted tier rules, dark mode, reduced-motion; no AI-slop visual patterns"
    status: pending
  - id: coverage-quality
    content: Coverage rules (family/source/venue/region/time spread), claim quality gate with banned phrases, evidence-weighted signal score, idea-discovery task, /coverage page, fixture test
    status: pending
  - id: routines
    content: Scheduler via instrumentation.ts with catch-up, presets and cron in IANA tz, routine CRUD/run-now/history UI, disabled suggested routine; cron tests
    status: pending
  - id: llm
    content: completeJson helper with zod validation and retry; wire planner, extractor, progress prompts with heuristic fallback
    status: pending
  - id: cursor-brain
    content: "Cursor SDK scout brain: @cursor/sdk agent in sandbox cwd, local stdio scout MCP server (coverage, search adapters, fetch, check_seen, submit_candidates), stream-to-status, budgets/cancel, fallback chain Cursor -> LLM key -> metadata-only, tests"
    status: pending
  - id: readme-verify
    content: README; run tests and browser verification per PROMPT.md section 17, fix failures
    status: pending
isProject: false
---

# AI Research Scout: implementation plan

The spec is [PROMPT.md](PROMPT.md); this plan is how it gets built. The workspace is empty. Node is v22.18.0 and npm is 10.9.3 (Windows).

## Stack decisions

- Next.js App Router with TypeScript and Tailwind, created with `create-next-app` in the project root (keeping `PROMPT.md`).
- SQLite through `better-sqlite3` with WAL mode. On Node 22, `node:sqlite` is still experimental, so it's not used. The database file is `data/scout.db` and is gitignored.
- `zod` for validating LLM JSON, `cron-parser` for cron and preset next-run times, and `fast-xml-parser` for the arXiv Atom feed. Tests use `vitest`.
- The scout engine is the Cursor SDK (`@cursor/sdk`) with `CURSOR_API_KEY`, plus `@modelcontextprotocol/sdk` for the local scout tool server. When there's no Cursor key, it falls back to an OpenAI-compatible LLM client written with plain `fetch` (`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`). With neither key, it runs in metadata-only mode.
- The scheduler starts from `instrumentation.ts`, using a Node runtime guard and one global singleton.

## Architecture

```mermaid
flowchart LR
  Triggers["Triggers: cold start, scroll, manual, routine"] --> Queue[RunQueue]
  Queue --> Orchestrator
  Orchestrator --> Planner
  Planner --> Adapters["Adapters: arxiv, openalex, openreview, s2, web"]
  Adapters --> Fetcher
  Fetcher --> Extractor
  Extractor --> Judge[NoveltyJudge]
  Judge --> Curator
  Curator -->|"tier or topic gaps"| Planner
  Curator --> FeedAppend[feed_items append]
  Judge --> Decisions[scout_decisions]
  FeedAppend --> FeedAPI["/api/feed"]
  FeedAPI --> UI["Feed UI with sentinel"]
```

## File layout (key modules)

- `src/lib/db/`: `schema.sql` (all section 13 tables), `index.ts` (connection, WAL, migrations), and repositories (`items.ts`, `feed.ts`, `runs.ts`, `routines.ts`, `queries.ts`).
- `src/lib/identity.ts`: canonical `identity_key` (arxiv, then doi, openreview, s2, and finally the title-plus-authors fallback), title normalization, trigram similarity, and near-duplicate merging onto aliases.
- `src/lib/config.ts`: budget constants from section 8, tier quotas, the reputed venue and lab lists, and the 26-family topic catalog with example queries for each intent.
- `src/lib/adapters/`: a shared `Adapter` interface plus `arxiv.ts`, `openalex.ts`, `openreview.ts`, `semanticScholar.ts`, and `web.ts`. Optional adapters disable themselves when their key is missing.
- `src/lib/scout/`: `planner.ts` (LLM plan, with a heuristic rotation fallback over families sorted by least coverage), `fetcher.ts` (timeouts and size caps), `extractor.ts`, `tiering.ts` (the heuristic tier rules from section 6), `judge.ts` (hard match, then near-duplicate, then progress gate), `progress.ts` (version bump plus abstract token-Jaccard distance of at least 0.15, plus the LLM check), `curator.ts` (quotas, the 40% topic cap, the 15% organization cap, and `signal_score`), `orchestrator.ts` (waves, budgets, `partial` status, zero-admit backoff), and `queue.ts` (single-run lock that coalesces queued runs per routine).
- `src/lib/llm.ts`: `completeJson(schema, system, user)`, which retries once on invalid JSON. The three system prompts are copied from section 15.
- `src/lib/scheduler.ts`: ticks every minute, catches up once on start, and computes `next_run_at` for presets and cron in the routine's stored IANA timezone.
- `src/app/api/`: `feed`, `feed/seen`, `items/[id]/save`, `items/[id]/dismiss`, `scout`, `scout/[id]`, `routines`, `routines/[id]`, `routines/[id]/run`, and `stats`.
- `src/app/page.tsx` (feed), `src/app/saved/page.tsx`, and `src/app/routines/page.tsx`.
- `src/components/`: `FeedList` (IntersectionObserver sentinel, prefetch when 8 or fewer items remain, append-only), `ResearchCard`, `ScoutPanel`, `ScoutStatus`, `TierFilter`, `RoutineForm`, and `RoutineList`.
- `README.md`, `.env.example`, and `tests/` (identity, near-duplicates, progress gating, quota math, cron next-run, catch-up running once).

## Key behaviors to get right

- Every entry path goes through `queue.ts` and reads the same memory. When a run is already active, a scroll request polls `/api/scout/:id` and never starts a second run.
- `/api/feed` returns the already-admitted backlog first and only triggers a scout when the backlog is smaller than one batch. Items are only appended, ordered by a monotonic `position`.
- The dedup boundary is "appended", not "seen". Dismissed items are blocked even when progress is detected.
- Without an LLM key, `claim` is the abstract excerpt and tiering is heuristic, using OpenAlex citations, venue, and affiliations.
- When the ignored tier comes up short, the run is marked `partial` and the next plan fills that tier first. No padding is allowed.

## Cursor agent as the scout engine

Each scout run is driven by a Cursor agent through the Cursor SDK (`@cursor/sdk`, TypeScript). The agent handles the judgment work: planning searches, following leads, reading papers, and writing cards. The deterministic code keeps the final say on memory, deduplication, quotas, and the database, so the agent can never break the no-repeat rule.

```mermaid
flowchart LR
  Orchestrator --> Brain{"CURSOR_API_KEY set?"}
  Brain -->|yes| CursorAgent["Cursor agent run"]
  Brain -->|no, LLM_API_KEY set| LlmPipeline["OpenAI-compatible staged pipeline"]
  Brain -->|neither| MetaOnly["Metadata-only heuristics"]
  CursorAgent -->|"calls"| ScoutMcp["Local scout MCP server"]
  ScoutMcp --> Adapters
  ScoutMcp --> Memory["SQLite memory"]
  CursorAgent -->|"submit_candidates"| Judge[NoveltyJudge]
  LlmPipeline --> Judge
  MetaOnly --> Judge
  Judge --> Curator --> FeedAppend[feed_items]
```

- **Brain selection.** `src/lib/brain/index.ts` checks for `CURSOR_API_KEY` first. If it's missing, it uses the `LLM_API_KEY` staged pipeline, and if that's missing too, metadata-only mode. All three return the same `Candidate[]` shape, so the novelty judge and curator are shared by every path.
- **Agent setup.** `src/lib/brain/cursorAgent.ts` uses `Agent.create` with an explicit `local: { cwd: <project>/data/agent-workspace }` (a sandbox directory, never the source tree), a model chosen from `Cursor.models.list()` (default `composer-2.5`, overridable through `CURSOR_MODEL`), and `settingSources: []` so the user's IDE settings don't leak into it. It uses `await using` for disposal and logs `agent.agentId` and `run.id` on the `scout_runs` row.
- **Scout tools through a local MCP server.** `src/mcp/scoutServer.ts` is a stdio MCP server, passed inline on `Agent.create`, that exposes:
  - `get_coverage` and `get_recent_queries`, which return the planner inputs from SQLite.
  - `search_arxiv`, `search_openalex`, `search_openreview`, `search_semantic_scholar`, and `search_web`, which wrap the existing adapters with the same rate limits.
  - `fetch_page`, which uses the fetcher's timeout and size caps.
  - `check_seen(identifiers)`, which checks the agent's lead against identity memory before it spends time reading.
  - `submit_candidates(cards)`, which validates cards with zod and stages them for the judge. This is the only way the agent can produce output.

  The agent gets no file-write or shell tools that touch the project, so the only way it can affect the app is through `submit_candidates`.
- **Agent prompt.** The system prompt combines the planner, extractor, and progress rules from `PROMPT.md` section 15 with the coverage-quality bar and the batch target. It tells the agent to call `get_coverage` first, cover the gaps, call `check_seen` before reading anything, and keep going until `submit_candidates` reports that the target is met or the budget is spent.
- **Streaming progress.** `run.stream()` events (tool calls and text) are mapped to short, factual status messages, such as "Searching OpenReview for interpretability workshops", and written to the run row. The feed's bottom status line shows them.
- **Budgets and failure handling.** A wall-clock timeout cancels the run with `run.cancel()` when that's supported. A thrown `CursorAgentError` (startup, auth, or network) falls back to the next brain for that run and records the reason. When the run starts but returns `result.status === "error"`, the staged candidates are still judged and the run is marked `partial`. `isRetryable` is respected, and failed runs are never retried blindly.
- **Re-checking the agent's output.** `submit_candidates` re-fetches each `primary_url` and checks that the title matches, so the agent can't invent citations. Cards that fail the claim gate are rejected, with the reason sent back to the agent so it can replace them.
- **Configuration.** `.env.example` adds `CURSOR_API_KEY` and `CURSOR_MODEL`. The README explains the three brain modes and where to get the key (Cursor Dashboard, Integrations).
- **Tests.** Brain selection order, `submit_candidates` validation and title re-checking, the stream-to-status mapping, and fallback on a mocked `CursorAgentError`.

## UI design: every choice has a reason

The product is a reading tool for researchers, so the interface is built around reading and judging research, and nothing decorative competes with that. Each decision below is paired with the reason for it.

- **One column for reading, about 680px wide, using a serif face (Source Serif 4) for titles and claims and a sans face (Inter) for metadata.** People scan research the way they scan a journal table of contents. A single column keeps the eye on one line, and the serif marks the content apart from the controls.
- **No gradients, glassmorphism, glowing borders, sparkle or robot icons, or "AI-powered" labels.** Those patterns signal generic AI output and say nothing about the papers. The visual weight belongs to titles and claims.
- **A warm off-white paper background, near-black ink, and a single restrained accent color for links and focus.** It's calm enough for long sessions, and with only one accent, anything highlighted actually draws attention. A dark mode follows the system setting and uses the same tokens.
- **Tiers are shown as small text labels with a thin left rule in a muted hue per tier, not loud pills.** Tier is context for judging a paper, not a reason to click it, so it should be readable without shouting. The "Ignored" label carries a short tooltip explaining why the work was flagged as overlooked (for example, "3 citations in 4 years, workshop venue").
- **Card hierarchy is title, then the claim (one line, in the serif), then "Why it matters", then quiet metadata (authors, venue, year, source).** The claim is what lets a reader decide in about five seconds whether to open the paper. Authors and venue confirm that decision but shouldn't lead it.
- **"Why selected" is collapsed behind a small disclosure on each card.** It makes the scout's reasoning auditable without adding visual noise to every card, and it's how the user can trust that the selection wasn't random.
- **Progress re-entries show a quiet "Updated" label and a one-line diff note above the claim.** The only reason a paper may return is that the work changed, so the change itself is the headline.
- **The scout status line sits at the bottom of the feed and speaks in plain facts, such as "Searching OpenReview and arXiv — 7 new, 14 already seen".** Honest counts build trust. Spinners with vague messages like "thinking..." don't.
- **Actions are text buttons (Save, Dismiss, Copy link) that appear on hover and are always visible on touch and keyboard focus.** That keeps cards uncluttered without hiding actions from touch or keyboard users.
- **The Scout panel is a single inline row (focus, tier bias, Run) under the header, not a modal.** Starting a scout is a frequent, lightweight action, and a modal would block reading.
- **Motion is limited to a 150ms fade when new cards arrive, and it respects `prefers-reduced-motion`.** That's enough to notice new arrivals without pulling attention away from reading.
- **Empty and error states use one sentence each, naming the cause and the next step.** For example: "OpenAlex is unreachable. Other sources are still running."
- **Accessibility:** semantic article and heading markup, visible focus rings, WCAG AA contrast, a scroll sentinel that keyboard users can reach, and polite live-region announcements for "N new items".

## Coverage quality bar

Coverage is judged by breadth, depth, and honesty, not by volume. These rules are added on top of the spec.

- **Breadth by construction.** Each batch of 100 must touch at least 18 of the 26 topic families, and each batch of 20 at least 8. The curator rejects a batch that is over-concentrated even when tier quotas are met.
- **Source diversity.** No single adapter may supply more than 45% of a batch, and no single venue more than 12%. arXiv alone must not be able to dominate the feed.
- **Geographic and institutional spread.** OpenAlex institution country codes are tracked. The planner adds non-US and non-Western community queries (Chinese, Indian, Japanese, Korean, European, African, and Latin American venues and institutions) whenever any region falls below its rolling share.
- **Time spread.** Most items come from the last 12 months, but the ignored tier deliberately includes older overlooked work (2 to 15 years old) when there's a current reason to care, and the card states that reason.
- **Claim quality gate.** The extractor must produce a specific claim that names a method, a result, or a falsifiable statement. A banned-phrase list ("explores", "delves", "novel framework", "rapidly evolving", "paves the way", "leverages") triggers a rewrite, and a second failure rejects the card.
- **Evidence over hype.** The signal score rewards papers that report evaluation, ablations, released code or data, or negative results, and it penalizes abstracts made mostly of superlatives.
- **Ignored means overlooked, not junk.** Ignored candidates must pass the same claim gate and show a method. Their "why selected" note must cite the concrete signal (citation count, venue, region, or negative result).
- **Idea discovery.** One planner task per run pulls "future work" and "open problem" sentences from recently admitted papers and searches for anyone attacking them, which surfaces new directions rather than just new papers.
- **Coverage page (`/coverage`).** A plain table and bar view of the distribution by family, tier, region, year, and source, plus the most common reject reasons. Gaps should be visible and easy to fix, not hidden.
- **Fixture-based quality check.** A test runs the curator on a recorded candidate set and asserts the breadth, source, and claim-gate rules, so coverage regressions show up in CI rather than in the feed.

## Verification

Run `vitest`, then `npm run dev`, then check section 17 in the browser: cold start reaches 100 with all three tiers, infinite scroll appends without jumping, manual focus works, routine Run-now, pause, and delete work, dismissed items stay gone, and the layout works at 390px. Also confirm that metadata-only mode works with no keys set.