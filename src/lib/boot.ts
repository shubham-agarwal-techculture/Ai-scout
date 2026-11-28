// Server boot: open the database, mark runs that were cut off by a restart, seed the suggested
// routine, and start the scheduler. Called once from src/instrumentation.ts.

import { getDb } from "./db";
import * as repo from "./repo";
import { ensureSuggestedRoutine, startScheduler } from "./scheduler";

export function bootScout(): void {
  const db = getDb();
  const interrupted = repo.markInterruptedRuns(db);
  if (interrupted > 0) console.warn(`[scout] marked ${interrupted} interrupted run(s) as failed`);
  ensureSuggestedRoutine(db);
  startScheduler();
}
