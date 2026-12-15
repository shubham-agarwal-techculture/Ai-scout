// Scout MCP server: the only tools the Cursor agent can call. It is started as a stdio child
// process by the Cursor brain. stdout is the protocol channel, so logs go to stderr only.
//
// Tools: get_coverage, search, check_seen, fetch_page, submit_candidates.
// submit_candidates runs the same judge, enrichment, tiering, and claim gate as the other engines,
// and stages accepted cards for the curator. The agent never writes to research_items directly.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { FAMILIES, familyById } from "../lib/catalog";
import { getDb } from "../lib/db";
import { FILTERS, runAdapter } from "../lib/sources/index";
import { lookupArxivIds } from "../lib/sources/arxiv";
import { fetchPrimary } from "../lib/sources/fetcher";
import type { Lead } from "../lib/sources/types";
import * as repo from "../lib/repo";
import { judgeLead, TitleIndex } from "../lib/scout/judge";
import { processLead, type ProcessContext } from "../lib/scout/process";
import { titleSimilarity } from "../lib/text";
import { emptyCounters } from "../lib/scout/types";
import { blockedUntil, isBlocked } from "../lib/sources/breaker";
import { checkClaim } from "../lib/scout/quality";

const runId = process.env.SCOUT_RUN_ID ?? "";
const target = Number(process.env.SCOUT_TARGET ?? 15);
const tierBias = (process.env.SCOUT_TIER_BIAS ?? "any") as "any" | "reputed" | "niche" | "ignored";
const db = getDb();
const pooledKeys = new Set<string>();
const log = (...args: unknown[]) => console.error("[scout-mcp]", ...args);

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

const BLOCKED_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?)/i;

function safeUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (BLOCKED_HOST.test(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

const CardInput = z.object({
  url: z.string().max(500),
  title: z.string().min(5).max(300),
  claim: z.string().min(20).max(400),
  // Everyday take for non-experts. Optional: the server fills a deterministic one when missing.
  highlight: z.string().min(60).max(520).optional(),
  why_it_matters: z.string().min(20).max(500),
  novelty_note: z.string().min(10).max(300),
  topic_family: z.string(),
  topics: z.array(z.string().max(40)).max(6),
});

const server = new McpServer({ name: "scout", version: "0.1.0" });

server.registerTool(
  "get_coverage",
  {
    description: "Current feed coverage, remaining target, recent queries, and the topic family ids. Call first and after every few submissions.",
    inputSchema: {},
  },
  async () => {
    const staged = repo.listStaged(db, runId).length;
    const counts = repo.familyCounts(db, 30);
    const recent = [...repo.recentQueries(db, 7)].map((k) => k.split("::").slice(1).join("::")).slice(0, 80);
    return text({
      target,
      submitted_this_run: staged,
      remaining: Math.max(0, target - staged),
      tier_bias: tierBias,
      family_counts_30d: Object.fromEntries(FAMILIES.map((f) => [f.id, counts[f.id] ?? 0])),
      recent_queries: recent,
      families: FAMILIES.map((f) => ({ id: f.id, name: f.name, example_queries: f.queries })),
    });
  },
);

server.registerTool(
  "search",
  {
    description: "Run one search. scope: frontier | niche | ignored | idea. Returns up to 20 leads with an already_known flag.",
    inputSchema: {
      adapter: z.enum(["arxiv", "openalex", "openreview", "semantic_scholar", "web"]),
      query: z.string().min(3).max(200),
      scope: z.enum(["frontier", "niche", "ignored", "idea"]).default("frontier"),
    },
  },
  async ({ adapter, query, scope }) => {
    if (repo.recentQueries(db, 7).has(`${adapter}::${query}`)) {
      return fail(`"${query}" already ran on ${adapter} this week. Choose a different query.`);
    }
    if (isBlocked(adapter)) {
      const until = blockedUntil(adapter);
      return fail(`${adapter} is rate-limited${until ? ` until ${until}` : ""}. Use arxiv for this search, or skip it.`);
    }
    const filter = adapter === "openalex" && (scope === "niche" || scope === "ignored") ? FILTERS[scope] : undefined;
    let leads: Lead[];
    try {
      leads = (await runAdapter(adapter, query, { filter })).slice(0, 20);
    } catch (err) {
      repo.recordQuery(db, query, adapter, null, scope, runId);
      return fail(`Search failed on ${adapter}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
    repo.recordQuery(db, query, adapter, null, scope, runId);
    const index = TitleIndex.load(db);
    return text(
      leads.map((l) => {
        const j = judgeLead(db, index, l);
        return {
          title: l.title,
          url: l.url,
          arxiv_id: l.arxivId ?? null,
          authors: l.authors.slice(0, 4),
          published: l.publishedAt ?? null,
          venue: l.venue ?? null,
          citations: l.citations ?? null,
          abstract: l.abstract ? l.abstract.slice(0, 500) : null,
          already_known: j.decision === "duplicate" || j.decision === "no_progress",
        };
      }),
    );
  },
);

server.registerTool(
  "check_seen",
  {
    description: "Check URLs, arXiv ids, or titles against the feed memory before reading them.",
    inputSchema: {
      items: z.array(z.object({ url: z.string().optional(), arxiv_id: z.string().optional(), title: z.string().optional() })).min(1).max(50),
    },
  },
  async ({ items }) => {
    const index = TitleIndex.load(db);
    return text(
      items.map((it) => {
        const lead: Lead = {
          adapter: "web",
          query: "check_seen",
          title: it.title ?? "",
          url: it.url ?? (it.arxiv_id ? `https://arxiv.org/abs/${it.arxiv_id}` : ""),
          authors: [],
          arxivId: it.arxiv_id ?? null,
          affiliations: [],
        };
        if (!lead.url) return { ...it, known: false, reason: "no url or id given" };
        const j = judgeLead(db, index, lead);
        return { ...it, known: j.decision === "duplicate" || j.decision === "no_progress", reason: j.reason };
      }),
    );
  },
);

server.registerTool(
  "fetch_page",
  {
    description: "Read the text of one primary page (abstract, title, first paragraphs). Public http(s) URLs only.",
    inputSchema: { url: z.string().max(500) },
  },
  async ({ url }) => {
    const u = safeUrl(url);
    if (!u) return fail("Only public http(s) URLs can be fetched.");
    const page = await fetchPrimary(u.toString());
    if (!page) return fail("The page could not be fetched.");
    return text({ title: page.title, description: page.description, excerpt: page.excerpt.slice(0, 1500) });
  },
);

const SubmitInput = z.object({ candidates: z.array(CardInput).min(1).max(10) });

server.registerTool(
  "submit_candidates",
  {
    description: "Submit up to 10 research cards. Each is checked against its primary source, judged for novelty, and staged if accepted.",
    inputSchema: SubmitInput.shape,
  },
  async ({ candidates }) => {
    const results: { title: string; decision: string; reason: string }[] = [];
    for (const card of candidates) {
      const title = card.title.trim();
      const pre = checkClaim(card.claim);
      if (!pre.ok) {
        results.push({ title, decision: "low_quality", reason: `claim gate: ${pre.reason}` });
        continue;
      }
      if (!familyById(card.topic_family)) {
        results.push({ title, decision: "low_quality", reason: `unknown topic_family "${card.topic_family}"` });
        continue;
      }
      const u = safeUrl(card.url);
      if (!u) {
        results.push({ title, decision: "not_research", reason: "URL is not a public http(s) address" });
        continue;
      }

      // Resolve the primary source so the title and abstract come from the source, not the agent.
      let lead: Lead | null = null;
      const arx = u.pathname.match(/\/(?:abs|pdf)\/([^?#]+?)(?:\.pdf)?$/);
      if (u.hostname.endsWith("arxiv.org") && arx) {
        const found = await lookupArxivIds([arx[1].replace(/v\d+$/, "")]).catch(() => []);
        lead = found[0] ?? null;
      } else {
        const page = await fetchPrimary(u.toString());
        if (page) {
          lead = {
            adapter: "web",
            query: "submit",
            title: page.title ?? title,
            url: u.toString(),
            authors: [],
            abstract: page.description ?? page.excerpt.slice(0, 1200),
            affiliations: [],
          };
        }
      }
      if (!lead) {
        results.push({ title, decision: "fetch_failed", reason: "primary source could not be read" });
        continue;
      }
      if (titleSimilarity(title, lead.title) < 0.8) {
        results.push({ title, decision: "title_mismatch", reason: `source title is "${lead.title.slice(0, 120)}"` });
        continue;
      }
      if (lead.arxivId) lead.url = `https://arxiv.org/abs/${lead.arxivId}`;

      const familyId = card.topic_family;
      const counters = emptyCounters();
      const ctx: ProcessContext = {
        db,
        index: TitleIndex.load(db),
        runId,
        tierBias,
        origin: "manual",
        routineId: null,
        counters,
        pooledKeys,
        familyFor: () => familyId,
        writeCard: async () => ({
          claim: card.claim.trim(),
          claimSource: "agent",
          highlight: card.highlight?.trim(),
          whyItMatters: card.why_it_matters.trim(),
          noveltyNote: card.novelty_note.trim(),
          topicFamily: familyId,
          topics: card.topics,
        }),
      };
      const outcome = await processLead(ctx, lead);
      if (outcome.candidate) {
        repo.stageCandidate(db, runId, outcome.candidate);
      }
      results.push({ title, decision: outcome.decision, reason: outcome.reason });
    }
    const staged = repo.listStaged(db, runId).length;
    log(`submitted ${candidates.length}, staged total ${staged}`);
    return text({ results, submitted_this_run: staged, remaining: Math.max(0, target - staged) });
  },
);

async function main() {
  if (!runId) log("SCOUT_RUN_ID not set; submissions will be unattributed");
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  log("fatal", err);
  process.exit(1);
});
