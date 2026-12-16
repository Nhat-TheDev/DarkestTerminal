import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: { out, full, rows, teams } } = parseArgs({ options: {
  out: { type: "string" }, full: { type: "boolean" }, rows: { type: "string" }, teams: { type: "string" },
} });
if (!out) throw new Error("Usage: bun tools/curve/benchmark.ts --out DIR [--full] [--rows 0,25] [--teams Bulwark,Oath]");
mkdirSync(out, { recursive: true });
process.env.DARKEST_TERMINAL_SAVE_DIR = mkdtempSync(join(tmpdir(), "curve-benchmark-"));
const { guardCases, benchRow, rowKey, BATCH_PER_TEAM, findCurveIssues, findCurveWarnings } = await import("./bench");
const { TEAMS } = await import("../random-play/team");
const selected = teams ? teams.split(",").map(name => {
  const team = TEAMS.find(t => t.name === name);
  if (!team) throw new Error("Unknown team " + name);
  return team;
}) : TEAMS;
const cases = guardCases();
const indices = rows ? rows.split(",").map(Number) : full ? cases.map((_, i) => i) : [0, 25, 50, 75, 102];
const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const metadata = { sha, bun: Bun.version, cpus: availableParallelism(), teams: selected.map(t => t.name), indices };
let reference: string | undefined;
for (let run = 0; run < (full ? 1 : 4); run++) {
  const start = performance.now();
  const metrics = [];
  const results = [];
  const actions = createHash("sha256");
  for (const index of indices) {
    const guard = cases[index];
    if (!guard) throw new Error("Unknown guard index " + index);
    const begin = performance.now();
    const byTeam = Object.fromEntries(selected.map(t => [t.name, { fights: 0, rounds: 0, decisions: 0, forecasts: 0, repeats: 0, ms: 0 }]));
    let previous = begin;
    const row = benchRow(guard, { teams: selected, level: "avg", precision: 0.05, maxFights: full ? 1000 : selected.length * BATCH_PER_TEAM,
      trace: {
        action(event) { actions.update(JSON.stringify(event)); },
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
      },
    });
    results.push(row);
    const ms = performance.now() - begin;
    metrics.push({ index, key: rowKey(guard), ms, byTeam });
    console.log(run, index, rowKey(guard), row.fights, Math.round(ms));
  }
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
