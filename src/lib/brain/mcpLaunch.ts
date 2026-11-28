// How the scout MCP server is started: node runs the TypeScript source through tsx. The loader is
// resolved to an absolute path, so the server starts from any working directory (the agent runs
// from data/agent-workspace, and the test runs from a temp folder).

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function scoutServerLaunch(root: string = process.cwd()): { command: string; args: string[] } {
  const req = createRequire(path.join(root, "package.json"));
  const tsxDir = path.dirname(req.resolve("tsx/package.json"));
  const loader = pathToFileURL(path.join(tsxDir, "dist", "loader.mjs")).href;
  return {
    command: process.execPath,
    args: ["--import", loader, path.join(root, "src", "mcp", "scoutServer.ts")],
  };
}
