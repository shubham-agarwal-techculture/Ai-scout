import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scoutServerLaunch } from "@/lib/brain/mcpLaunch";
import Database from "better-sqlite3";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { migrate } from "@/lib/db";
import * as repo from "@/lib/repo";

// Starts the real scout MCP server as the Cursor agent would, over stdio, and calls its tools.
// This is the only test that exercises the agent-facing path end to end without a Cursor API key.

const root = process.cwd();
let client: Client;
let dir: string;
let runId: string;

function textOf(result: unknown): string {
  const r = result as { content?: { type: string; text?: string }[] };
  return (r.content ?? []).map((c) => c.text ?? "").join("\n");
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "scout-mcp-"));
  const dbFile = path.join(dir, "scout.db");
  const db = new Database(dbFile);
  migrate(db);
  runId = repo.createRun(db, { trigger: "manual", invokedBy: "user", routineId: null, focus: null, tierBias: "any", url: null, target: 15 });
  db.close();

  // Same launch the Cursor agent uses, started from a different working directory
  // (the agent runs from data/agent-workspace), to prove the server does not depend on cwd.
  const launch = scoutServerLaunch(root);
  const transport = new StdioClientTransport({
    command: launch.command,
    args: launch.args,
    cwd: dir,
    env: {
      ...(process.env as Record<string, string>),
      SCOUT_DB_PATH: dbFile,
      SCOUT_RUN_ID: runId,
      SCOUT_TARGET: "15",
      SCOUT_TIER_BIAS: "any",
    },
    stderr: "pipe",
  });
  client = new Client({ name: "scout-test", version: "0.0.0" });
  await client.connect(transport);
}, 60_000);

afterAll(async () => {
  await client?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

describe("scout MCP server (stdio)", () => {
  it("exposes the five scout tools", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(["check_seen", "fetch_page", "get_coverage", "search", "submit_candidates"]);
  }, 30_000);

  it("reports the batch target and the topic families the agent may use", async () => {
    const res = await client.callTool({ name: "get_coverage", arguments: {} });
    const data = JSON.parse(textOf(res)) as { target: number; remaining: number; families: { id: string }[] };
    expect(data.target).toBe(15);
    expect(data.remaining).toBe(15);
    expect(data.families.length).toBeGreaterThanOrEqual(20);
  }, 30_000);

  it("rejects a card whose claim is too short, before anything is judged", async () => {
    const res = await client.callTool({
      name: "submit_candidates",
      arguments: {
        candidates: [
          {
            url: "https://arxiv.org/abs/2401.00001",
            title: "A short card that should not pass",
            claim: "Too short.",
            why_it_matters: "A reason that is long enough to pass its own length check.",
            novelty_note: "Selected for this batch.",
            topic_family: "architectures",
            topics: ["attention"],
          },
        ],
      },
    });
    expect((res as { isError?: boolean }).isError).toBe(true);
  }, 30_000);

  it("refuses to fetch private or local addresses", async () => {
    const res = await client.callTool({ name: "fetch_page", arguments: { url: "http://localhost:9/admin" } });
    expect((res as { isError?: boolean }).isError).toBe(true);
    expect(textOf(res)).toMatch(/not allowed|blocked|invalid|only/i);
  }, 30_000);

  it("reports an unknown arXiv id as not yet in the feed", async () => {
    const res = await client.callTool({ name: "check_seen", arguments: { items: [{ url: "https://arxiv.org/abs/2499.00001" }] } });
    expect(textOf(res)).toMatch(/2499\.00001/);
  }, 30_000);
});
