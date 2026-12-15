// Cursor agent brain (PROMPT.md section 15 and the plan's "Cursor agent as the scout engine").
// The agent runs in a sandbox folder with only the scout MCP tools enabled (tools: ["mcp"]).
// It cannot read the project or run shell commands. Its only effect on the app is through
// the scout server's submit_candidates tool, which stages cards for the same judge and curator.

import fs from "node:fs";
import path from "node:path";
import { Agent, Cursor } from "@cursor/sdk";
import type { Tier } from "../config";
import { FAMILIES } from "../catalog";
import { dbPath } from "../db";
import { scoutServerLaunch } from "./mcpLaunch";

export function cursorEnabled(): boolean {
  return Boolean(process.env.CURSOR_API_KEY);
}

export interface CursorBrainInput {
  runId: string;
  target: number;
  tierBias: "any" | Tier;
  focus: string | null;
  url?: string | null;
  deadlineMs: number;
  onStatus: (text: string) => void;
  onAgentStarted: (agentId: string, sdkRunId: string | null) => void;
}

export interface CursorBrainResult {
  status: "finished" | "error" | "cancelled" | "timed_out";
  agentId: string;
  sdkRunId: string | null;
  error: string | null;
}

export function agentWorkspace(): string {
  const dir = path.join(process.cwd(), "data", "agent-workspace");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function scoutPrompt(input: { target: number; tierBias: "any" | Tier; focus: string | null; url?: string | null }): string {
  const families = FAMILIES.map((f) => `- ${f.id}: ${f.name}`).join("\n");
  return `You are the scout for an AI research feed. Find real, citable research papers and add them with the tools you have.

Goal: submit about ${input.target} new research items. Tier bias: ${input.tierBias}. ${input.focus ? `User focus: "${input.focus}".` : "No user focus; work the least-covered families."}${input.url ? `\nThe user asked for this page first: ${input.url}. Read it with fetch_page, and if it is research, submit it before anything else.` : ""}

Tools (all from the "scout" MCP server):
- get_coverage: current counts, remaining target, recent queries, and the topic family ids. Call this first and again after every few submissions.
- search: run one query on one adapter. scope is "frontier" (recent preprints and venues), "niche" (mid-attention work), "ignored" (low-attention, older, or negative-result work), or "idea" (open problems). Use a query that is not in recent_queries.
- check_seen: check whether URLs or arXiv ids are already in the feed. Skip known items.
- fetch_page: read a primary page when a snippet is not enough.
- submit_candidates: submit up to 10 cards per call. Each card needs the primary url, the exact title, a specific claim (one or two sentences: what the work asserts or finds, no filler such as "explores", "delves", "novel framework", "leverages"), highlight (optional but preferred: 3–5 short sentences a non-expert enjoys, with a familiar everyday scene, light slang, and one funny research-tied gag, covering what the paper looked at plus a quiet surprise; no invented metrics, no hype words like "amazing" or "game-changer"), why_it_matters (concrete reason, from the facts), novelty_note (why it was selected now), topic_family (one id from the list below), and 2 to 6 topics.

Topic family ids:
${families}

Rules:
- Only submit research: papers, preprints, technical reports, or replications. Never submit news, blogs, or product pages. If you find a blog about a paper, submit the paper.
- Never invent titles, authors, dates, or URLs. Copy the title exactly from the search result or the page.
- Cover the gaps reported by get_coverage. Mix frontier, niche, and ignored work.
- Stop when get_coverage reports remaining 0, or after about 40 tool calls. Then reply with one short sentence saying how many you submitted.`;
}

export async function runCursorBrain(input: CursorBrainInput): Promise<CursorBrainResult> {
  const apiKey = process.env.CURSOR_API_KEY!;
  const model = process.env.CURSOR_MODEL ?? "composer-2.5";
  const launch = scoutServerLaunch();

  const agent = await Agent.create({
    apiKey,
    model: { id: model },
    // No ambient IDE rules, skills, or hooks: the agent only sees the scout tools.
    local: { cwd: agentWorkspace(), settingSources: [] },
    tools: ["mcp"],
    mcpServers: {
      scout: {
        type: "stdio",
        command: launch.command,
        args: launch.args,
        env: {
          SCOUT_DB_PATH: dbPath(),
          SCOUT_RUN_ID: input.runId,
          SCOUT_TARGET: String(input.target),
          SCOUT_TIER_BIAS: input.tierBias,
          CONTACT_EMAIL: process.env.CONTACT_EMAIL ?? "",
          SEMANTIC_SCHOLAR_API_KEY: process.env.SEMANTIC_SCHOLAR_API_KEY ?? "",
          WEB_SEARCH_API_KEY: process.env.WEB_SEARCH_API_KEY ?? "",
          WEB_SEARCH_PROVIDER: process.env.WEB_SEARCH_PROVIDER ?? "brave",
        },
      },
    },
  });

  let sdkRunId: string | null = null;
  try {
    const run = await agent.send(scoutPrompt({ target: input.target, tierBias: input.tierBias, focus: input.focus, url: input.url ?? null }));
    sdkRunId = run.id;
    input.onAgentStarted(agent.agentId, run.id);
    input.onStatus("Cursor agent started");

    const deadline = Date.now() + input.deadlineMs;
    let timedOut = false;
    for await (const ev of run.stream()) {
      if (ev.type === "tool_call" && ev.status === "running") {
        input.onStatus(`Cursor agent: ${ev.name}`);
      }
      if (Date.now() > deadline && !timedOut) {
        timedOut = true;
        if (run.supports("cancel")) await run.cancel();
        input.onStatus("Time budget reached; stopping the agent");
        break;
      }
    }
    const result = await run.wait();
    const status = timedOut ? "timed_out" : result.status === "finished" ? "finished" : result.status === "cancelled" ? "cancelled" : "error";
    return { status, agentId: agent.agentId, sdkRunId, error: result.status === "error" ? "agent reported an error" : null };
  } catch (err) {
    // The run started (we have an id) but failed mid-flight: keep what was staged.
    if (sdkRunId) {
      return { status: "error", agentId: agent.agentId, sdkRunId, error: err instanceof Error ? err.message : "unknown error" };
    }
    throw err;
  } finally {
    const disposer = (agent as unknown as Record<PropertyKey, unknown>)[Symbol.asyncDispose];
    if (typeof disposer === "function") await (disposer as () => Promise<void>).call(agent);
  }
}