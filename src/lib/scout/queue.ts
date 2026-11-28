// Single-run queue (PROMPT.md section 4.7): one scout executes at a time. Other triggers wait.
// State lives on globalThis so Next's hot reload does not start a second worker.

interface Job {
  runId: string;
  run: () => Promise<void>;
}

interface QueueState {
  jobs: Job[];
  running: boolean;
  currentRunId: string | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __scoutQueue: QueueState | undefined;
}

function state(): QueueState {
  if (!globalThis.__scoutQueue) globalThis.__scoutQueue = { jobs: [], running: false, currentRunId: null };
  return globalThis.__scoutQueue;
}

export function enqueue(runId: string, run: () => Promise<void>): void {
  state().jobs.push({ runId, run });
  void drain();
}

async function drain(): Promise<void> {
  const s = state();
  if (s.running) return;
  s.running = true;
  try {
    while (s.jobs.length > 0) {
      const job = s.jobs.shift()!;
      s.currentRunId = job.runId;
      try {
        await job.run();
      } catch (err) {
        console.error("[scout] run crashed", job.runId, err);
      }
    }
  } finally {
    s.currentRunId = null;
    s.running = false;
  }
}

export function queueInfo(): { running: string | null; waiting: string[] } {
  const s = state();
  return { running: s.currentRunId, waiting: s.jobs.map((j) => j.runId) };
}
