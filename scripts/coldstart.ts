// Live cold start against arXiv and OpenAlex (heuristic engine). Uses its own database.
// Run: npx tsx scripts/coldstart.ts
import path from "node:path";

process.env.SCOUT_DB_PATH = process.env.SCOUT_DB_PATH ?? path.join(process.cwd(), "data", "coldtest.db");

(async () => {
  const { getDb } = await import("../src/lib/db");
  const repo = await import("../src/lib/repo");
  const { requestScout } = await import("../src/lib/scout/orchestrator");
  const db = getDb();

  const { runId } = requestScout({ trigger: "cold_start", invokedBy: "user" }, db);
  console.log("started", runId, "db", process.env.SCOUT_DB_PATH);
  const t0 = Date.now();
  let last = "";
  for (;;) {
    await new Promise((r) => setTimeout(r, 10_000));
    const run = repo.getRun(db, runId)!;
    const line = `[${Math.round((Date.now() - t0) / 1000)}s] ${run.status} | ${run.status_text} | leads ${run.leads} dup ${run.duplicate} rej ${run.rejected}`;
    if (line !== last) console.log(line);
    last = line;
    if (["completed", "partial", "failed"].includes(run.status)) {
      console.log("\nFINAL", run.status, "admitted", run.admitted, "target", run.target);
      console.log("reasons:", run.partial_reason);
      console.log("error:", run.error);
      break;
    }
  }
  const tiers = db.prepare("SELECT source_tier t, COUNT(*) n FROM research_items GROUP BY source_tier").all();
  const fams = db.prepare("SELECT topic_family f, COUNT(*) n FROM research_items GROUP BY topic_family ORDER BY n DESC").all();
  const decisions = db.prepare("SELECT decision, reason, COUNT(*) n FROM scout_decisions WHERE run_id = ? GROUP BY decision, reason ORDER BY n DESC LIMIT 12").all(runId);
  console.log("tiers", tiers);
  console.log("families", fams);
  console.log("decisions", decisions);
  process.exit(0);
})();
