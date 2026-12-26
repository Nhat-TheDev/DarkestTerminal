import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "../dev-save-dump/args";

// SAVE_DIR is read when the engine is first imported, so it must be set before anything from src/ loads.
process.env.DARKEST_TERMINAL_SAVE_DIR = mkdtempSync(join(tmpdir(), "darkest-terminal-curve-saves-"));
const { BALANCE } = await import("../../src/data/balanceConfig");
const { runRows, workerCount } = await import("./pool");
const { compareToBaseline, findCurveIssues, findCurveWarnings, guardCases, pct } = await import("./bench");
const { LOADOUT_VERSION } = await import("./loadouts");
const { TEAMS } = await import("../random-play/team");
const { table, escapeHtml, htmlPage } = await import("../random-play/report");
type BenchRow = import("./bench").BenchRow;
type RowChange = import("./bench").RowChange;
type LevelPick = import("./bench").LevelPick;

const args = parseArgs(process.argv.slice(2).filter((a) => a !== "--check"));
const check = process.argv.includes("--check");
// The base's artifact is measured with the default options only, so a check compares like with like.
if (check && ["only", "tier", "teams", "level", "precision", "max-fights", "faith"].some((k) => k in args)) {
  throw new Error("--check runs every guard with the default options; drop the other flags");
}

const level = (args.level ?? "avg") as LevelPick;
if (!["min", "avg", "max"].includes(level)) throw new Error(`--level must be min, avg or max, not "${args.level}"`);
const tier = args.tier;
if (tier !== undefined && tier !== "elite" && tier !== "boss") throw new Error(`--tier must be elite or boss, not "${tier}"`);
const only = args.only?.split(",").map((s) => s.trim().toLowerCase());
const teams = args.teams === undefined ? TEAMS : args.teams.split(",").map((name) => {
  const team = TEAMS.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
  if (!team) throw new Error(`--teams must name teams among ${TEAMS.map((t) => t.name).join(", ")}, not "${name}"`);
  return team;
});
const precision = Number(args.precision ?? 0.05);
const maxFights = Number(args["max-fights"] ?? 1000);
const faith = Number(args.faith ?? BALANCE.faith.typicalLevel);
if (!Number.isFinite(faith) || faith < 0 || faith > 100) throw new Error(`--faith must be a number from 0 to 100, not "${args.faith}"`);
const baselinePath = args.baseline ? resolve(args.baseline) : null;
const previous = baselinePath ? JSON.parse(readFileSync(baselinePath, "utf8")) : null;
const baseline: BenchRow[] | null = previous?.rows ?? null;
const warning = baseline && previous.options?.loadout !== LOADOUT_VERSION
  ? "Different loadouts: the baseline used another equipment policy. Win-rate changes include the equipment change."
  : "";
if (warning) console.warn(warning);

const cases = guardCases().filter((c) => (!only || only.includes(c.id)) && (!tier || c.tier === tier));
if (cases.length === 0) throw new Error("no guard matches --only/--tier");

const startedAt = performance.now();
const rows: BenchRow[] = [];
const workers = workerCount(args.workers, cases.length);
console.log(`Curve workers: ${workers}`);
await runRows(cases, { teams, level, precision, maxFights, faith }, workers, false, ({ row }) => {
  rows.push(row);
  const byTeam = row.teams.map((t) => `${t.team.slice(0, 3)} ${pct(t.winRate)}`).join("  ");
  console.log(
    `${row.id.padEnd(18)} ${row.tier.padEnd(5)} floor ${String(row.depth).padStart(3)} L${String(row.level).padStart(3)}  ` +
      `win ${pct(row.winRate).padStart(4)} [${pct(row.winLow)}-${pct(row.winHigh)}] n=${row.fights}  ` +
      `rounds ${row.roundsMedian} (${row.roundsP10}-${row.roundsP90})  hp lost ${pct(row.hpLost)}  deaths ${row.deaths.toFixed(2)}  | ${byTeam}`
  );
});
const durationSec = (performance.now() - startedAt) / 1000;
const fights = rows.reduce((total, r) => total + r.fights, 0);
console.log(`\n${rows.length} guards, ${fights} fights in ${durationSec.toFixed(0)} s`);

const changes: RowChange[] | null = baseline ? compareToBaseline(rows, baseline).filter((c) => c.now || !only) : null;
if (changes) {
  const notable = changes.filter((c) => c.notable);
  console.log(`\nAgainst ${baselinePath}: ${notable.length} of ${changes.length} guards changed their win rate by more than 5 points`);
  for (const c of notable) {
    if (!c.now || !c.before) console.log(`  ${c.key}: ${c.now ? "new" : "gone"}`);
    else console.log(`  ${c.key}: win ${pct(c.before.winRate)} -> ${pct(c.now.winRate)}, hp lost ${c.hpLost >= 0 ? "+" : ""}${pct(c.hpLost)}, rounds ${c.roundsMedian >= 0 ? "+" : ""}${c.roundsMedian}`);
  }
}

const options = { loadout: LOADOUT_VERSION, level, faith, precision, maxFights, teams: teams.map((t) => t.name), only: only ?? null, tier: tier ?? null };

function equipmentTable(row: BenchRow) {
  const members = row.teams.flatMap(({ team, equipment }) => {
    if (!equipment) return [];
    return equipment.members.map(({ classId, ability, core, pool, counts }) => {
      const label = (id: string) => {
        const { base, tempered } = counts[id]!;
        return `${id} (${base} / ${tempered})`;
      };
      return [team, classId, ability ?? "—", core ? label(core) : "—", equipment.randomSlots, pool.map(label).join(", ")];
    });
  });
  return `<details><summary>${row.depth} · ${escapeHtml(row.id)} · ${row.tier}</summary><div class="wrap">${table(
    ["Team", "Class", "Ability", "Core", "Draws", "Random pool"], members
  )}</div></details>`;
}

const outDir = args.out ? resolve(args.out) : mkdtempSync(join(tmpdir(), "darkest-terminal-curve-"));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "curve.json"), JSON.stringify({ generatedAt: new Date().toISOString(), options, rows }, null, 2));
writeFileSync(
  join(outDir, "report.html"),
  htmlPage(
    "Guard curve",
    "  .wrap { overflow-x:auto; } th, td { white-space:nowrap; } details td:last-child { white-space:normal; min-width:22rem; } summary { cursor:pointer; padding:0.4rem; }",
    `<h1>Guard curve</h1>
<p class="meta">${escapeHtml(new Date().toISOString())} · ${rows.length} guards · ${fights} fights · ${durationSec.toFixed(0)} s · level ${level} · faith ${faith} · teams ${escapeHtml(options.teams.join(", "))}</p>
<p class="meta">Real engine fights from full HP with the starting items and ${LOADOUT_VERSION} equipment, played by the random-play team policy. Rounds count won fights only.</p>
${warning ? `<p><strong>${warning}</strong></p>` : ""}
${changes ? `<h2>Against baseline</h2><div class="wrap">${table(
    ["Guard", "Win before", "Win now", "Hp lost change", "Rounds change"],
    changes.filter((c) => c.notable).map((c) => [c.key, c.before ? pct(c.before.winRate) : "-", c.now ? pct(c.now.winRate) : "-", pct(c.hpLost), c.roundsMedian])
  )}</div>` : ""}
<h2>Guards</h2>
<div class="wrap">${table(
    ["Guard", "Tier", "Floor", "Level", "Fights", "Win", "95% interval", "Timed out", "Rounds p10", "Rounds median", "Rounds p90", "Hp lost", "Deaths", "Mp used", "Items used", ...teams.map((t) => t.name)],
    rows.map((r) => [r.id, r.tier, r.depth, r.level, r.fights, pct(r.winRate), `${pct(r.winLow)}-${pct(r.winHigh)}`, r.timedOut, r.roundsP10, r.roundsMedian, r.roundsP90, pct(r.hpLost), r.deaths.toFixed(2), pct(r.mpUsed), r.itemsUsed.toFixed(1), ...r.teams.map((t) => pct(t.winRate))])
  )}</div>
<h2>Equipment by encounter</h2>
<p>Counts show appearances at grade 0 / +1. Draws are per character per fight, without replacement.</p>
${rows.map(equipmentTable).join("\n")}`
  )
);
console.log(`report: ${join(outDir, "report.html")}\ndata:   ${join(outDir, "curve.json")}`);

if (check) {
  const findings = findCurveIssues(rows);
  const warnings = findCurveWarnings(rows);
  for (const w of warnings) console.log(`WARN curve: ${w}`);
  console.log(`${warnings.length} curve warnings`);
  for (const f of findings) console.log(`FAIL curve: ${f}`);
  console.log(`${findings.length} curve failures`);
  process.exit(findings.length > 0 ? 1 : 0);
}
process.exit(0);
