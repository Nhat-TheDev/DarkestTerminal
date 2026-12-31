import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { benchRow, rowKey, type BenchOptions, type GuardCase } from "./bench";

export function workerCount(value: string | undefined, size: number): number {
  // Small samples spend more time starting four workers than they save on fights.
  const automatic = size < 8 ? 2 : 4;
  const count = value === undefined || value === "auto" ? automatic : Number(value);
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("--workers must be auto or a positive integer");
  return Math.min(count, availableParallelism(), size);
}

export interface Task {
  guard: GuardCase;
  options: Omit<BenchOptions, "trace">;
  measure: boolean;
}

export function evaluate({ guard, options, measure }: Task) {
  const begin = performance.now();
  const byTeam = Object.fromEntries(options.teams.map(t => [t.name, { fights: 0, rounds: 0, decisions: 0, forecasts: 0, repeats: 0, ms: 0 }]));
  let previous = begin;
  const actions: string[] = [];
  const row = benchRow(guard, { ...options, trace: measure ? {
    action(event) { actions.push(JSON.stringify(event)); },
    fight(team, rounds, counts) {
      const stats = byTeam[team]!;
      stats.fights++;
      stats.rounds += rounds;
      stats.decisions += counts.decisions;
      stats.forecasts += counts.forecasts;
      stats.repeats += counts.repeats;
      const now = performance.now();
      stats.ms += now - previous;
      previous = now;
    },
  } : undefined });
  return { row, byTeam, ms: performance.now() - begin, actions: actions.join("") };
}

type Result = ReturnType<typeof evaluate>;

export async function runRows(cases: GuardCase[], options: Task["options"], workers: number, measure: boolean,
  onRow: (result: Result, index: number) => void) {
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > cases.length) throw new Error("Invalid curve pool size");
  if (new Set(cases.map(rowKey)).size !== cases.length) throw new Error("Duplicate guard case");
  if (workers === 1) {
    cases.forEach((guard, i) => onRow(evaluate({ guard, options, measure }), i));
    return;
  }

  const root = mkdtempSync(join(tmpdir(), "curve-workers-"));
  const pool: Worker[] = [];
  const pending = new Map<number, Result>();
  let next = 0;
  let ordered = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      for (let i = 0; i < workers; i++) {
        const dir = mkdtempSync(join(root, "save-"));
        const worker = new Worker(new URL("./worker.ts", import.meta.url), {
          env: { ...process.env, DARKEST_TERMINAL_SAVE_DIR: dir },
        });
        pool.push(worker);
        let index = next++;
        const send = () => worker.postMessage({ guard: cases[index]!, options, measure } satisfies Task);
        const fail = (error: Error) => reject(new Error(`Guard ${rowKey(cases[index]!)}: ${error.message}`, { cause: error }));
        worker.on("error", fail);
        worker.on("exit", code => fail(new Error(`worker exited with code ${code}`)));
        worker.on("message", (result: Result) => {
          try {
            if (index < ordered || pending.has(index) || rowKey(result.row) !== rowKey(cases[index]!)) {
              throw new Error("Unexpected or duplicate worker result");
            }
            pending.set(index, result);
            if (next < cases.length) {
              index = next++;
              send();
            }
            while (pending.has(ordered)) {
              onRow(pending.get(ordered)!, ordered);
              pending.delete(ordered++);
            }
            if (ordered === cases.length) resolve();
          } catch (error) {
            reject(error);
          }
        });
        send();
      }
    });
  } finally {
    await Promise.all(pool.map(worker => worker.terminate()));
    rmSync(root, { recursive: true, force: true });
  }
}
