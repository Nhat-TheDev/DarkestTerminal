import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

export async function sampleIndices(cases: readonly import("./bench").GuardCase[]): Promise<number[]> {
  const { FINAL_BOSS_ARCHETYPE } = await import("../../src/data/monsters");
  const { FOUNDER_FLOOR_DEPTH } = await import("../../src/data/endings");
  const boss = cases.findIndex(c => c.id === FINAL_BOSS_ARCHETYPE.id && c.tier === "boss" && c.depth === FOUNDER_FLOOR_DEPTH);
  return [...new Set([0, 25, 50, 75, boss].filter(i => i >= 0 && i < cases.length))];
}

if (import.meta.main) {
  const { values: { out, full, rows, teams, workers } } = parseArgs({ options: {
    workers: { type: "string" }, out: { type: "string" }, full: { type: "boolean" }, rows: { type: "string" }, teams: { type: "string" },
  } });
  if (!out) throw new Error("Usage: bun tools/curve/benchmark.ts --out DIR [--workers N|auto] [--full] [--rows 0,25] [--teams Bulwark,Oath]");
  mkdirSync(out, { recursive: true });
  process.env.DARKEST_TERMINAL_SAVE_DIR = mkdtempSync(join(tmpdir(), "curve-benchmark-"));
  const { runRows, workerCount } = await import("./pool");
  const { guardCases, rowKey, BATCH_PER_TEAM, findCurveIssues, findCurveWarnings } = await import("./bench");
  const { TEAMS } = await import("../random-play/team");
  const selected = teams ? teams.split(",").map(name => {
    const team = TEAMS.find(t => t.name === name);
    if (!team) throw new Error("Unknown team " + name);
    return team;
  }) : TEAMS;
  const cases = guardCases();
  const indices = rows ? rows.split(",").map(Number) : full ? cases.map((_, i) => i) : await sampleIndices(cases);
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const guards = indices.map(index => {
    const guard = cases[index];
    if (!guard) throw new Error("Unknown guard index " + index);
    return guard;
  });
  const count = workerCount(workers, guards.length);
  const metadata = { sha, workers: count, bun: Bun.version, cpus: availableParallelism(), teams: selected.map(t => t.name), indices };
  let reference: string | undefined;
  for (let run = 0; run < (full ? 1 : 4); run++) {
    const start = performance.now();
    const metrics: object[] = [];
    const results: import("./bench").BenchRow[] = [];
    const actions = createHash("sha256");
    await runRows(guards, { teams: selected, level: "avg", precision: 0.05, maxFights: full ? 1000 : selected.length * BATCH_PER_TEAM },
      count, true, ({ row, actions: events, ms, byTeam }, position) => {
        const index = indices[position]!;
        actions.update(events);
        results.push(row);
        metrics.push({ index, key: rowKey(row), ms, byTeam });
        console.log(run, index, rowKey(row), row.fights, Math.round(ms));
      });
    const ms = performance.now() - start;
    const snapshot = JSON.stringify({ rows: results, actions: actions.digest("hex"),
      ...(full && !rows && !teams ? { issues: findCurveIssues(results), warnings: findCurveWarnings(results) } : {}) });
    const label = full ? "full" : run === 0 ? "warmup" : "run-" + run;
    writeFileSync(join(out, label + ".json"), JSON.stringify({ ...metadata, ms, maxRSS: process.resourceUsage().maxRSS, metrics }, null, 2));
    if (reference === undefined) writeFileSync(join(out, "reference.json"), snapshot);
    else if (reference !== snapshot) throw new Error("Non-repeatable results in " + label);
    reference = snapshot;
    console.log(label, ms);
  }
}
