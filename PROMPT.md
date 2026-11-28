# Build prompt: AI Research Scout

You are building **AI Research Scout**, a local agentic web app that continuously finds AI research and presents it as a personal feed. The feed starts with **100** distinct research items. After that it never stops looking. Every new item must be research the user has not already been shown, unless that same work has **materially progressed**.

Read this document fully before writing code. Implement the product described here. Do not shrink the behavior to a static list of papers, a one-shot search, or a news aggregator.

---

## 1. What you are building

A single-user web application with three ways research enters the feed:

1. **Cold start.** On first run, scout until the feed holds 100 qualified, unique research items.
2. **Infinite scroll.** When the user nears the end of the feed, automatically scout and append a fresh batch. Do not wait for the user to click anything.
3. **Manual scout.** The user can start a scout immediately, with an optional focus (topic, question, source bias, URL).
4. **Scheduled scout.** The user can create routines (presets or a cron expression). Each routine runs on its own schedule, scouts, and appends only new items.

The system searches the open web and structured scholarly sources. It must cover both:

- **Reputed, cutting-edge work:** major venues, top labs, high-signal preprints, state of the art.
- **Niche and ignored work:** workshops, tech reports, low-citation papers, negative results, replications, labs and regions outside the usual circuit, ideas that are not yet famous.

A feed that is only this week's arXiv cs.LG highlights is a failure. A feed that is only obscure unread PDFs with no claim is also a failure. Every batch mixes both, under the quotas in section 6.

---

## 2. Non-negotiable rules

These override convenience, ranking, and filler.

1. **Never repeat.** Once a research identity has been shown, it must not appear again.
2. **Progress is the only exception.** The same work may re-enter only when a progress event fires (section 5). The card must say what changed. A new blog recap, a reshare, or a different URL for the same PDF is not progress.
3. **Always hunt for new ideas.** Each scout prefers work the memory has not seen: new papers, new versions that count as progress, adjacent problems, and under-covered subfields. Do not re-query the same three keywords until the topic space is exhausted.
4. **Primary artifact only.** A card points at the research itself (paper, preprint, technical report, or a substantial methods write-up with claims). News articles, launch posts, and social threads are leads. If a lead has no primary artifact, discard it.
5. **Quality bar.** Every kept item has a real claim, a method or argument, an identifiable source, and a stable URL. Discard marketing, listicles, undated screenshots, and pages you cannot summarize from fetched text.
6. **Diversity quota.** Batches that ignore the source-mix targets in section 6 are incomplete. Keep scouting until the quota is met or the attempt budget in section 8 is spent.
7. **Memory survives restarts.** Seen identities, the feed, routines, and scout runs live in a local database. Restarting the app must not reshuffle the user back to the same 100 papers.
8. **No silent duplicates across entry paths.** Cold start, scroll, manual, and scheduled scouts all consult the same memory. A paper found by a routine must not be appended again when the user scrolls.
9. **Show the work of scouting.** The UI always tells the user whether a scout is running, what it last found, and why the bottom of the feed is waiting.
10. **Do not invent citations.** Titles, authors, dates, venues, and URLs come from fetched pages or scholarly APIs. If a field is unknown, leave it unknown. Never fabricate abstracts, metrics, or affiliations.

---

## 3. Definition of a research item

A **research item** is one primary artifact:

- A paper or preprint (arXiv, conference, journal, workshop, tech report).
- A substantial technical report or position paper with a clear claim and method.
- A replication, negative result, benchmark, or critique that itself presents evidence.

It is **not**:

- A news write-up of a paper (store the paper).
- A product changelog with no research claim.
- A tweet, thread, or newsletter that only links outward (follow the link, then judge the target).
- A duplicate PDF host (author site vs arXiv vs Semantic Scholar). Collapse these to one identity.
- A dataset or code repo with no research claim. Code may be attached to a paper; the paper is the item.

### Card fields (all required in storage; UI may hide empty optionals)

| Field | Rule |
| --- | --- |
| `id` | Stable internal id. |
| `identity_key` | Canonical key from section 5. Unique among non-progress rows. |
| `title` | As published. |
| `authors` | List. Empty only if the source has none. |
| `year` / `published_at` | Best available date. |
| `venue` | Journal, conference, workshop, or `preprint`. |
| `primary_url` | Preferred landing page (arXiv abs, DOI, OpenReview, publisher). |
| `pdf_url` | When one exists. |
| `source_tier` | `reputed` \| `niche` \| `ignored`. |
| `topics` | 2–6 short tags drawn from the text, not a fixed enum only. |
| `claim` | One or two sentences: what the work asserts. Paraphrase the source. Do not copy long passages. |
| `why_it_matters` | One short paragraph: why a researcher should look, including what is new relative to the obvious baseline. |
| `novelty_note` | Why this was selected now (new idea, under-cited, outside usual labs, SOTA on X, negative result, etc.). |
| `progress_note` | Null unless this row is a progress re-entry. Then: what changed since the previous item. |
| `prior_item_id` | Set when this is a progress re-entry. |
| `origin` | `cold_start` \| `infinite_scroll` \| `manual` \| `scheduled`. |
| `routine_id` | Set when origin is `scheduled`. |
| `scout_run_id` | The run that admitted it. |
| `fetched_at` | When we fetched the primary page. |
| `status` | `unseen` \| `seen` \| `saved` \| `dismissed`. Dismissed items stay in memory and never return. |

Summaries are short and specific. Banned filler: "this paper explores", "in the rapidly evolving field of AI", "delve". Name the concrete claim.

---

## 4. Agent architecture

Implement a **scout pipeline** with explicit stages. A single LLM call that "finds 100 papers" is not acceptable. Stages may be code, model calls, or both. Each stage has a defined input and output. Persist stage errors on the scout run.

```
Planner → Searchers → Fetcher → Extractor → Novelty judge → Curator → Feed append
                ↑                                        |
                └──────── coverage gaps / rejects ──────┘
```

### 4.1 Planner

Input: memory stats (topic counts, tier counts, last queries, last venues), the trigger (`cold_start`, `scroll`, `manual`, `schedule`), and any user focus.

Output: a **scout plan** of 8–20 search tasks. Each task has:

- `query` (concrete search string)
- `source_adapter` (which connector)
- `intent` (`frontier` \| `niche` \| `ignored` \| `progress_check`)
- `topic_family` (from section 7)
- `why` (one line: which coverage gap this closes)

Planning rules:

- Read coverage before searching. Under-served topic families and under-filled tiers come first.
- Do not repeat a query string that ran in the last 7 days unless `intent` is `progress_check` or the user typed that focus.
- Every plan includes at least one frontier task, one niche task, and one ignored task, unless the user manually pins a single tier.
- `progress_check` tasks re-visit identities already in memory that are preprints or workshop papers older than 30 days, looking only for new versions, camera-ready publications, or explicit follow-ups. Cap progress checks at 20% of tasks in a plan.
- Manual focus narrows queries but does not delete the tier mix unless the user set a tier.
- Rotate topic families. Keep a cursor so successive scroll scouts walk the catalog instead of collapsing to "LLM agents".

### 4.2 Searchers (source adapters)

Each adapter returns candidate leads: title, url, snippet, optional ids (doi, arxiv_id, openreview_forum_id, semantic_scholar_id). Adapters must be isolated behind one interface so a missing API key disables that adapter only.

Implement these adapters:

| Adapter | Role | Key required |
| --- | --- | --- |
| `arxiv` | API. Categories in section 6. Sort by submitted date, and also run keyword queries. | No |
| `openalex` | Works search. Use for venue, citation count, institutions, concepts. Polite pool with a mailto in the user agent. | No |
| `semantic_scholar` | Paper search + citations when a key exists. Skip cleanly when it does not. | Optional |
| `openreview` | Recent submissions and accepted papers for the venues in section 6. | No, public API |
| `web` | General web search through one pluggable provider. | Optional |

If `web` has no key, the scholarly adapters must still fill the feed. Document the env vars in `.env.example`. Never crash the scout because one adapter is unconfigured.

Search rules:

- Deduplicate leads inside the run by normalized URL and by any scholarly id before fetching.
- Follow outbound links from lab blogs, newsletters, and company research pages **one hop** to the primary paper. Do not card the blog if the paper was found.
- Record the query and adapter on each lead for debugging.

### 4.3 Fetcher

- HTTP GET the primary URL and the PDF when cheap (first pages only if full PDF is huge).
- Timeout, size cap, and content-type checks. Skip paywalled shells where no abstract is visible; try OpenAlex or arXiv for the same DOI before giving up.
- Store raw text excerpts used for extraction (truncated). Do not store entire PDFs in the database.
- Respect a per-run page budget (section 8).

### 4.4 Extractor

From fetched text plus API metadata, produce the card fields. Prefer API metadata for title, authors, date, venue, and ids. Use the model only to write `claim`, `why_it_matters`, `novelty_note`, topics, and the tier judgment.

Extractor must return `reject` with a reason when the page is not research.

### 4.5 Novelty judge

This stage is mandatory and deterministic first, model second.

Order of checks:

1. **Hard identity match** against memory (section 5). Match → not new, unless progress rules pass.
2. **Near-duplicate match** (normalized title similarity + overlapping authors, or same DOI/arXiv id under another URL). Match → not new, unless progress rules pass.
3. **Progress check** only if a prior identity exists. Compare version numbers, submission dates, and the abstract/body delta. Progress must be material (section 5). Cosmetic PDF recompiles do not pass.
4. If no match, accept as new and assign `source_tier`.

The judge writes a row to `scout_decisions` for every candidate: `admitted`, `duplicate`, `no_progress`, `low_quality`, `not_research`, `fetch_failed`.

### 4.6 Curator

After the judge admits candidates:

- Enforce tier quotas on the batch.
- Enforce topic spread: no topic family may exceed 40% of a batch unless the user locked a topic.
- Prefer higher `signal_score` (section 6) inside a tier. Do not let score collapse the feed onto one lab.
- If a tier is short, send the planner a gap and run another search wave, until the batch is full or the budget ends.
- Append admitted items in curator order. Newest scout does not reorder items the user has already scrolled past.

### 4.7 Orchestrator

One `ScoutRun` owns the loop:

- status: `queued` \| `running` \| `completed` \| `failed` \| `partial`
- trigger, routine id, user focus, plan JSON
- counters: leads, fetched, admitted, duplicate, no_progress, rejected
- started_at, finished_at, error

Only one scout run executes at a time. Additional triggers queue. Infinite scroll must not start a second run while one is active; the client waits and then loads whatever was appended.

---

## 5. Identity, deduplication, and progress

### Canonical identity key

Compute `identity_key` with the first rule that applies:

1. `arxiv:<id>` without version (`1706.03762`, not `v3`).
2. `doi:<doi>` lowercased.
3. `openreview:<forum_id>`.
4. `s2:<paperId>`.
5. Fallback: `title:<normalized_title>|authors:<first_three_surnames>` where the title is lowercased, punctuation-stripped, and whitespace-collapsed.

Also store every alias URL and every alternate id on the identity. A later lead that hits any alias is the same work.

### Near-duplicate

Treat as the same identity when **either**:

- Title similarity ≥ 0.92 (character trigram or token Jaccard on normalized titles) **and** at least one shared author surname, or
- Title similarity ≥ 0.97 with no authors available.

When two different keys collide under this rule, merge aliases onto the older identity. Do not show both.

### What counts as progress

Re-entry is allowed only if at least one is true, and the card explains it:

- arXiv version increased **and** the abstract or the contribution claims changed in substance (not just typos or author-order edits).
- A preprint later appears as a peer-reviewed paper (new venue, camera-ready) with a meaningful revision.
- A new paper is an explicit follow-up (states it extends a specific prior paper that we already showed) **and** reports a new result. The follow-up gets its **own** identity. The old paper is not re-shown; the new paper is new. Link it with `prior_item_id` only when it is a revision of the same artifact. A sequel is a new identity with a "builds on" note, not a progress re-entry.
- Authors publish a correction that changes a result.
- A replication or failed replication of a shown paper is **new research**, not a re-show of the original.

What is **not** progress:

- The same PDF on another domain.
- A citation count change.
- A new blog summary.
- A newer paper that is merely topically similar.
- Translation of the title.
- Seeing the same item from a different adapter.

### Dismissed and seen

- `dismissed`: never admit again, including on progress, unless the user undismisses.
- `seen`: never admit again except on progress.
- `saved`: same as seen for dedup purposes; it stays visible in Saved.

"Shown" means appended to the feed. Scrolling it into view marks `seen`. Dedup uses "appended", not "scrolled into view", so items waiting below the fold cannot be added twice.

---

## 6. Source tiers, quotas, and signal

Assign exactly one tier per item.

### `reputed`

Use when **any** of these hold:

- Venue is in the reputed venue list below, including a findings/workshop track of those venues only if the parent venue is reputed **and** the work is clearly competitive. Standalone tiny workshops are not reputed.
- arXiv preprint whose comments or OpenAlex venue signal a submission to a reputed venue, or that is already cited by multiple reputed-lab papers. A bare arXiv upload is **not** automatically reputed.
- Primary author affiliation is a widely recognized industrial or academic lab **and** the work is a formal paper rather than a blog. Affiliation alone does not outrank a weak page.

Reputed venues (maintain as data, not scattered string checks):

NeurIPS, ICML, ICLR, ACL, EMNLP, NAACL, CVPR, ICCV, ECCV, SIGGRAPH, RSS, CoRL, ICASSP, KDD, WWW, SIGIR, AAAI, IJCAI, AISTATS, UAI, COLT, SODA (when the paper is ML/theory of ML), JMLR, TPAMI, Nature, Science, Nature Machine Intelligence, TACL, Computational Linguistics.

Reputed lab / org signals (examples, extend with aliases): DeepMind, Google Research, Google DeepMind, OpenAI, Anthropic, Meta FAIR, FAIR, Microsoft Research, MSR, Nvidia Research, Apple ML research, Stanford, MIT, CMU, Berkeley, Oxford, Cambridge, ETH Zürich, MILA, Tsinghua, Peking University, KAIST, University of Toronto, Princeton, Harvard, Caltech.

Do not treat this list as "only these places matter". It is only how the `reputed` tier is detected.

### `niche`

Middle band:

- Real peer-reviewed or archival research outside the reputed list: smaller conferences, application venues (medical imaging, climate, robotics workshops with proceedings), national academies, serious survey/tutorial papers.
- arXiv papers with a clear technical contribution that are not from the reputed-affiliation shortcut and are not in the ignored band.
- Domain venues where AI is the method (bioinformatics, geoscience, HCI, programming languages) and the paper has an ML/AI claim.

### `ignored`

Deliberately look for work the mainstream feed skips. Assign `ignored` when the artifact is real **and** at least one holds:

- Low attention: OpenAlex citation count is 0 or 1 and the work is older than 18 months, **or** citation count is far below the median for its year and concept (use a simple threshold you document, e.g. under 5 citations after 3 years).
- Venue is a small workshop, student session, tech report, thesis chapter, or non-English venue that still has an English abstract or title you can verify.
- The paper reports negative, null, or failed-replication results.
- Authors' institutions are absent from the reputed list and the venue is absent from the reputed list, and the work is older than 90 days with almost no citations. Fresh unknown preprints under 90 days with a solid claim are `niche`, not `ignored`, unless another ignored signal applies.
- Obscure but checkable sources: institutional PDFs, Zenodo, OSF, HAL, university technical report series.

Ignored does **not** mean low quality. Reject ignored candidates that have no claim, no method, or unreadable text. The tier means "overlooked", not "anything from a random blog".

### Batch quotas

For every committed batch (the initial 100 and each later append):

| Tier | Target share |
| --- | --- |
| `reputed` | 40% |
| `niche` | 35% |
| `ignored` | 25% |

Tolerance: ±5 percentage points once the batch size is ≥ 20. For the initial 100, hit the targets within that tolerance. If the ignored search comes up short after the budget, ship a `partial` run, record the shortfall, and let the next scout fill ignored first. Do not pad ignored with reputed papers relabeled.

Topic cap: no single topic family above 40% of a batch unless the user locked a focus. Author-org cap: no single organization on more than 15% of a batch.

### Signal score (sort within tier only)

Score 0–100, documented in code, using only available evidence:

- Has a clear, specific claim (extractor confidence).
- Method and evaluation are present, not just an opinion.
- Newer than the median of what we already stored in that family, **or** old and under-cited (ignored bonus, not a penalty).
- Primary source fetched, not a snippet-only lead.
- Small penalty if we already have many items from the same venue this week.

Do not use citation count as a universal rank. High citations support `reputed`. Low citations support `ignored`. They are not a single ladder.

---

## 7. Topic catalog and search policy

The planner rotates through families. Store the catalog in data. Minimum families:

1. Learning algorithms and optimization
2. Architectures (including non-transformer)
3. Training at scale, data quality, synthetic data
4. Evaluation, benchmarks, measurement flaws
5. Language models: capabilities and limits
6. Multimodal and vision
7. Speech, audio, music
8. Reinforcement learning and planning
9. Robotics and embodied AI
10. Agents and tool use
11. Alignment, safety, misuse, security of models
12. Interpretability and model internals
13. Theory of ML
14. Efficiency, small models, on-device
15. Hardware, systems, compilers for ML
16. Graph, structured, tabular, time series
17. Scientific ML (bio, chemistry, physics, climate, materials)
18. Healthcare and computational biology applications
19. Human–AI interaction, HCI, education
20. Social impact, fairness, labor, policy **when the artifact is research**
21. Causal inference and ML
22. Neurosymbolic methods, program synthesis, reasoning
23. Privacy, federated learning, security
24. Negative results, replications, dataset audits
25. Non-English and non-US research communities
26. Historical or overlooked ideas being revived (older papers with a new reason to care)

For each family keep example queries for three intents: frontier, niche, ignored. The planner may invent new queries, but it must log them and must not abandon the family list.

Ignored-intent query patterns to include in the catalog:

- "negative result", "failed to replicate", "we could not reproduce", "limitations of"
- workshop names and "technical report"
- non-English venue names plus "machine learning" or "deep learning"
- long-tail application areas (agriculture, law, manufacturing, ecology, education measurement)
- author-year searches are not required; concept searches are

Frontier-intent patterns:

- latest submissions at the reputed venues and arXiv categories `cs.AI`, `cs.LG`, `cs.CL`, `cs.CV`, `cs.RO`, `cs.NE`, `stat.ML`, `eess.AS`
- "state of the art", specific benchmark names, "outperforms"
- lab research blogs **as leads only**

Also run **idea-oriented** queries, not only paper-title queries:

- open problems stated in recent papers ("we leave to future work" is a lead to search, not an item)
- adjacent fields solving a similar problem under another name
- contradictions between two admitted papers (search the disagreement; card any new paper you find, do not card the disagreement itself)

Track `topic_family` coverage as counts of admitted items over the last 30 days. The planner sorts families by ascending count.

---

## 8. Budgets and stop conditions

Make these constants, not magic numbers buried in prompts.

| Constant | Value |
| --- | --- |
| Cold-start target | 100 admitted items |
| Scroll batch target | 20 admitted items |
| Manual batch target | 15 admitted items, or fewer if the user asked for a tight focus and the judge exhausts it |
| Schedule batch target | per routine, default 15 |
| Max search waves per run | 6 |
| Max leads fetched per run | 80 (cold start: 250) |
| Per-page timeout | 20s |
| Max run wall clock | 4 min scroll/manual/schedule, 12 min cold start |
| Near-duplicate title threshold | 0.92 with shared author, 0.97 otherwise |
| Progress abstract change | require a non-trivial text delta you implement and document (e.g. token Jaccard distance ≥ 0.15 on the abstract, or a changed results claim found by the extractor) |
| Scroll prefetch threshold | when ≤ 8 not-yet-rendered feed items remain below the viewport |

Stop a run when the batch target is met, or the wave/fetch/time budget is hit. Ending early with a shortfall is `partial`, not success-with-padding. Never invent items to reach 100.

If a run admits 0 items, the UI says so and shows the dominant reject reason (`duplicate`, `no_progress`, `fetch_failed`, `not_research`). The next scroll trigger may try again, but backoff: after two consecutive zero-admit runs, wait for a manual scout or a routine rather than tight-looping.

---

## 9. Feed behavior

### Initial load

- If the feed has 0 items, start a cold-start scout automatically and show progress (found / target 100, tier counts).
- If the feed already has items, show them immediately. Do not re-scout on every page load.
- Order is append order (scout time, then curator rank within that run). Do not reshuffle on refresh.
- Items stay in the feed after they are seen. The feed is a history of discoveries, not an ephemeral queue. Dismiss removes the card and blocks re-entry.

### Infinite scroll

- Render a sentinel at the bottom.
- When the sentinel approaches the viewport and the number of loaded-but-not-yet-in-DOM items is ≤ 8, request the next page.
- The API returns the next page from items already admitted but not yet sent to this client session **first**.
- If the unread backlog is below one batch, start a scout run (if none is running) and hold the request with polling or chunked status until at least one new item is admitted or the run finishes.
- Append new cards under the sentinel. Do not jump the scroll position. Do not move new items above the user's reading position.
- Show a bottom status line: "Scouting for new research…", then "Added 12" or "No new research this pass — duplicates skipped".
- Keep the user's place. Prepend is forbidden for scroll-driven finds. Scheduled finds also append, and a small unobtrusive count ("3 new from routines") may mark them; do not reorder history.

### Empty and end states

- First visit, scout running: skeleton cards plus live counters.
- Partial 100: show the items and a banner that the scout is still short on a tier; the next scroll continues that deficit.
- Caught up (backoff): "You are caught up for now. Scout manually or wait for a routine." The sentinel must not spin forever.

---

## 10. Manual scouting

Provide a **Scout** control that is always available.

Fields:

- **Focus** (optional text): a topic, question, author, lab, venue, or "ignored work on X".
- **Tier bias** (optional): `any` (default quotas), `reputed`, `niche`, `ignored`.
- **URL** (optional): fetch this page as a lead, extract the primary paper if the URL is a write-up, then also search for  related new work. The pasted URL itself still passes the novelty judge.
- **Run now**.

Behavior:

- Creates a scout run with trigger `manual`.
- Does not clear the feed.
- Appends admitted items and scrolls the user to the first new card of that run only if they clicked Scout and have not moved away. If they are reading mid-feed, append quietly and show "N new at the end".
- Manual runs skip the zero-admit backoff.
- If focus is empty and tier is `any`, the planner treats it as a diversity scout: pick the least-covered families.

Disable the button while a run is active and show what is running. Queued manual runs start when the current run ends. Do not drop them.

---

## 11. Scheduled scouting (routines)

The user can keep multiple routines.

### Routine fields

| Field | Rule |
| --- | --- |
| `name` | User-facing. |
| `enabled` | Pause without deleting. |
| `schedule_kind` | `preset` or `cron`. |
| `preset` | `every_6h`, `daily`, `weekdays`, `weekly`. |
| `cron` | Standard 5-field cron in the user's local timezone. Validate before save. |
| `time_of_day` / `weekday` | Used by presets that need them. Store timezone explicitly (IANA). Default to the browser zone at creation. |
| `focus` | Optional, same meaning as manual focus. |
| `tier_bias` | Same as manual. |
| `batch_size` | Default 15, min 5, max 40. |
| `last_run_at`, `next_run_at` | Maintained by the scheduler. |
| `last_status` | Copied from the last scout run. |

Presets:

- `every_6h`: around the clock, from creation time.
- `daily`: once a day at the chosen local time (default 08:00).
- `weekdays`: Monday–Friday at the chosen local time.
- `weekly`: chosen weekday and local time (default Monday 08:00).

### Scheduler process

- A worker in the same app process checks due routines at least once a minute. Document that this only runs while the server process is up. Also run a catch-up on server start: if `next_run_at` is in the past and the routine is enabled, run once (not once per missed interval).
- Each due routine enqueues one scout run with trigger `scheduled` and that `routine_id`.
- Overlap: if a scout is already running, keep the routine queued and do not skip the occurrence. Coalesce to a single queued run per routine (no backlog of 10).
- Failures are stored on the run and shown in the routine's history. They do not disable the routine automatically. Three failures in a row surface a warning on the routine.
- Routine items use the same novelty memory. They are badged with the routine name.

### Routine UI

- List routines with next run, last result ("8 new, 21 duplicates"), enabled toggle.
- Create, edit, pause, delete, and **Run now** (manual trigger that still attributes `routine_id` but origin `manual` is wrong — use origin `scheduled` and note `invoked_by: user` so history is honest).
- Show a short run history (last 10) per routine: time, admitted, duplicates, status.
- Deleting a routine does not delete feed items already admitted.

Ship one **suggested** routine the user can enable, not a hidden always-on job: "Daily frontier + ignored mix", daily 08:00, tier `any`, batch 15. It starts **disabled** until the user turns it on. Cold start must not depend on it.

---

## 12. User interface

Build a single primary surface, **the feed**, plus a routines view. Visual design: calm, readable, dense enough to scan, not a marketing landing page.

### Feed

Each card shows:

- Title (link to `primary_url`, new tab)
- Authors, year, venue
- Tier badge: Reputed, Niche, or Ignored
- Origin badge when not cold start: Scroll, Manual, or the routine name
- Progress badge when `progress_note` is set, with the note visible
- `claim`
- `why_it_matters`
- `novelty_note`
- Topics
- Actions: Save, Dismiss, Copy link

Header:

- Product name: **AI Research Scout**
- One-line description: scouts new AI research across major venues and overlooked sources, without repeating what you have already seen.
- Counts: total in feed, unseen, saved.
- Tier filter chips: All, Reputed, Niche, Ignored. Filters are view-only. They do not delete items or change future quotas.
- Topic filter: optional text that filters loaded cards client-side.
- Buttons: Scout, Routines.

Scout panel (inline, not a maze of modals): focus, tier bias, optional URL, Run.

Bottom: sentinel + scout status.

Saved view: same cards, only `saved`. Reachable from the header. Dismiss is available there too.

Empty saved: short sentence telling the user to save from the feed.

### Routines view

Form and list as in section 11. Link back to the feed.

### States to design, not ignore

- Cold start in progress with a live fraction (e.g. 37/100) and tier breakdown.
- Scout error with the adapter that failed.
- Partial quota warning.
- Caught-up backoff.
- Invalid cron message.
- Card with missing authors or unknown venue (render "Venue unknown", do not drop the card).

### Interaction details

- Infinite scroll must work with the mouse, trackpad, keyboard (Page Down, End), and on a narrow viewport.
- Filters must not break the sentinel: when a filter hides the tail, prefetch still uses the unfiltered backlog so new scouting continues. If the active filter matches nothing new, say "No cards in this filter yet — scouting continues in the full feed."
- Dismiss and Save update locally without reloading the whole feed or resetting scroll.
- Refresh restores the feed from the database in the same order.

Use a straightforward, accessible layout: real buttons, visible focus, sufficient contrast, text that wraps on narrow screens. No canvas. No infinite animation beyond a quiet progress indicator while a scout runs.

---

## 13. Data model

Use **SQLite** in the project (file under `data/`, gitignored) via a small typed access layer. Tables:

- `research_items` — card fields, identity_key unique where `prior_item_id` is null; progress rows are additional rows pointing at the prior item, and they carry a new `identity_key` suffix `:progress:<version_or_date>` so the original key remains for matching.
- `identity_aliases` — identity_key, alias_type (`url`, `doi`, `arxiv`, `openreview`, `s2`, `title`), alias_value.
- `feed_items` — item id, position (monotonic integer), appended_at. The feed reads this order.
- `scout_runs` — as in section 4.7.
- `scout_decisions` — run id, lead url, decision, reason, identity_key nullable.
- `routines` — section 11.
- `planner_queries` — query, adapter, family, intent, ran_at, run id. Used to avoid repeating queries.
- `coverage` — can be derived from items; a table is optional. Do not hand-maintain counts that can drift. Compute coverage from `research_items`.

WAL mode on. Migrations are a single SQL file or a tiny ordered migrator. No hosted database.

---

## 14. Application shape

Default stack, already chosen:

- **Next.js (App Router) + TypeScript** for UI and API.
- **SQLite** with `better-sqlite3` (or `node:sqlite` if the Node version in the project supports it and you verify it). Pick one and use it consistently.
- Server-side scout orchestrator called from route handlers and from the scheduler. Do not run the scout in the browser.
- Scheduler started from the Node server (instrumentation hook or a small custom server entry). Document the command that keeps it alive (`next dev` / `next start`).
- LLM calls behind one `completeJson` helper used by planner, extractor, and the soft part of the novelty judge. Structured JSON out. Validate with a schema; on invalid JSON, retry once, then fail that candidate only.
- Env:
  - `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (OpenAI-compatible chat completions).
  - `WEB_SEARCH_API_KEY` and `WEB_SEARCH_PROVIDER` optional.
  - `SEMANTIC_SCHOLAR_API_KEY` optional.
  - `CONTACT_EMAIL` for OpenAlex user agent.
- If `LLM_API_KEY` is missing, still run a **metadata-only mode**: fill `claim` with the source abstract excerpt (truncated, attributed as abstract), skip model tier judgments that need reading, and use heuristic tier rules. The app must boot and show real papers. Document this degradation in the README.

API (JSON):

- `GET /api/feed?cursor=&tier=&limit=` → items in append order, next cursor, scout status, backoff flag.
- `POST /api/feed/seen` body: ids now in view.
- `POST /api/items/:id/save` and `POST /api/items/:id/dismiss`.
- `POST /api/scout` body: focus, tier_bias, url. Returns run id.
- `GET /api/scout/:id` → run status and counters.
- `GET/POST /api/routines`, `PATCH/DELETE /api/routines/:id`, `POST /api/routines/:id/run`.
- `GET /api/stats` → totals, tier counts, last run, caught-up flag.

Do not add auth. Single user, local.

---

## 15. Agent instructions (runtime prompts)

Put these texts in code as the system prompts. You may tighten wording, not the rules.

### Planner system prompt

```
You plan search tasks for an AI research scout. You receive coverage stats, recent queries, the trigger, and an optional user focus.

Return JSON: { "tasks": [ { "query": string, "source_adapter": "arxiv"|"openalex"|"semantic_scholar"|"openreview"|"web", "intent": "frontier"|"niche"|"ignored"|"progress_check", "topic_family": string, "why": string } ] }

Rules:
- Propose 8 to 20 tasks.
- Prefer topic families with the lowest recent counts.
- Do not repeat a query listed in recent_queries unless intent is progress_check or it is the user's exact focus.
- Include frontier, niche, and ignored intents in every plan when tier_bias is any.
- Queries must be specific enough to run in a search box. Name venues, problems, or methods.
- Progress-check queries only target identities in progress_candidates.
- Never ask for items you know are already in seen_titles.
- Output JSON only.
```

### Extractor system prompt

```
You extract one research card from source metadata and page text.

Return JSON:
{
  "is_research": boolean,
  "reject_reason": string | null,
  "title": string,
  "authors": string[],
  "published_at": string | null,
  "venue": string | null,
  "claim": string,
  "why_it_matters": string,
  "novelty_note": string,
  "topics": string[],
  "topic_family": string,
  "source_tier": "reputed" | "niche" | "ignored",
  "tier_reason": string,
  "primary_url": string
}

Rules:
- is_research is false for news, product pages, undocumented opinion, and pages without a claim.
- claim and why_it_matters must be specific and short. Do not copy more than a short phrase from the source.
- Do not invent authors, dates, venues, metrics, or URLs. Use null or an empty list when absent.
- source_tier must follow the tier rules in the user message (they will be included). Overlooked does not mean sloppy.
- If the text is a blog about a paper, set is_research false and put the paper URL in primary_url when you can see it, with reject_reason "secondary_source".
- Output JSON only.
```

### Progress system prompt

```
You compare a previously shown research item with a newly fetched version of the same work.

Return JSON: { "material_progress": boolean, "progress_note": string | null }

material_progress is true only if results, claims, method, or publication status changed in a way a researcher would care about. Author order, typos, formatting, and mirror URLs are false.

progress_note is one or two sentences naming the change, or null when false.
Output JSON only.
```

---

## 16. README

Write a README that covers:

- What the app does, in the same terms as section 1.
- Requirements (Node version you verified).
- Setup: install, `.env.example`, `npm run dev`.
- How cold start, scroll, manual scout, and routines behave.
- The no-repeat rule and what "progress" means, in plain language.
- Which sources work with zero keys, and which keys add web search or Semantic Scholar.
- Where the SQLite file lives and that deleting it resets memory (and thus allows old papers to return).
- How to run a production build.

Do not write a second design doc. This file is the spec. The README is how to run the app.

---

## 17. Verification you must perform

Before you call the work done, verify behavior, not only types.

1. **Boot.** App starts with no web-search key. Cold start pulls real items from arXiv and/or OpenAlex. Cards show real titles and URLs that resolve.
2. **Count.** After a successful cold start the feed length is 100, or less only when you can point at a `partial` run and a recorded shortfall. No duplicate `identity_key` in the non-progress rows.
3. **Tiers.** The 100 include all three tiers, within tolerance, or the partial banner names the missing tier.
4. **No repeat.** Trigger another scout. Decision log shows duplicates skipped. Those titles are not appended again.
5. **Progress.** Fixture or a known arXiv version bump: the same id is not double-listed; a material change creates one new card with a progress note. If you cannot find a live example, add a unit test with two stored texts that passes the judge and one pair that does not.
6. **Infinite scroll.** In the browser, scroll to the bottom. A scout starts without a click, status text appears, and new cards append below. Scroll position does not jump. A second scroll does not duplicate the first scroll's cards.
7. **Manual.** Run a focused scout (a narrow topic). New cards match the focus, append at the end, and were not already in the feed.
8. **Routine.** Create a routine with a near-term time or use Run now. Items append, the history row shows admitted vs duplicate counts, pause stops the next fire, delete removes the routine and keeps the cards.
9. **Dismiss / save.** Dismissed identity does not return on the next scout. Saved view shows only saved items. Refresh keeps order, saves, and dismissals.
10. **Narrow viewport.** Feed is usable at about 390px width: cards wrap, actions are reachable, scroll still prefetches.
11. **LLM off.** With no model key, metadata-only mode still lists real papers and does not throw on scout.

Add automated tests for identity keys, near-duplicate merge, progress gating, quota math, cron next-run calculation, and "routine catch-up runs once".

Fix failures before finishing. In the final summary, state what you verified in the browser and anything you could not run (missing key, adapter down).

---

## 18. Out of scope

Do not build these unless a later request asks:

- Accounts, teams, billing, email digests.
- A mobile native app.
- Writing a full literature review or downloading every PDF.
- Training or fine-tuning a model.
- Automated posting to social networks.
- Scraping sources against their access rules, or bypassing paywalls. Skip and try an open copy.
- Re-ranking the entire history every time a new paper arrives.

---

## 19. Implementation order

1. Database, identity rules, tests for dedup and progress.
2. arXiv and OpenAlex adapters, fetcher, heuristic tiering, metadata-only cards.
3. Orchestrator, quotas, cold start to 100, feed API.
4. Feed UI and infinite scroll wired to real runs.
5. Manual scout.
6. Routines, scheduler, catch-up, routine UI.
7. LLM planner, extractor, and progress judge behind the JSON helper, falling back to heuristics when there is no key.
8. Web search and Semantic Scholar adapters if keys exist.
9. Browser verification of section 17.

When a step fails, fix it before widening scope. Leave the feed honest: fewer real papers is better than repeated or invented ones.

---

## 20. Done looks like this

A local site opens on a feed of AI research. The first visit fills it toward 100 items drawn from major venues and from work that is easy to miss. Scrolling to the end goes and finds more. A Scout box searches on demand. Routines run on a schedule the user set. Across all of those paths, a paper appears once. It comes back only when the work itself has moved forward, and the card says how. Restarting the app does not forget what was already shown.
