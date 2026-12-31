// Real guard fights run straight on the engine: the party starts at full HP with its starting items and
// plays each round through a team's policy, so heals, items, fear and telegraphs all count. Seeds are fixed,
// so two runs on the same data give the same numbers and a run after a data change differs only by that change.
import { drawLoadout, progression, type CurveParty, type Progression } from "./loadouts";
import { Game } from "../../src/engine/game";
import { enterRoom } from "../../src/engine/dungeon";
import { createArtifactInstance } from "../../src/engine/artifactInstances";
import { recomputeAllPartyStats } from "../../src/engine/party";
import { channelStatus } from "../../src/engine/combat";
import { FINAL_BOSS_ARCHETYPE, GUARD_ROOM_ARCHETYPES, spawnMonster } from "../../src/data/monsters";
import { BALANCE } from "../../src/data/balanceConfig";
import { BOSS_FLOOR_INTERVAL } from "../../src/data/levelGrowth";
import { ENDING_CHECKPOINT_FLOOR_DEPTH, FOUNDER_FLOOR_DEPTH } from "../../src/data/endings";
import type { Character, CombatantRef, Id, MonsterTier } from "../../src/types";
import { applyDump } from "../dev-save-dump/applyDump";
import { newFightMemory, planTurn, shouldHoldChannel, type Team } from "../random-play/team";
import { GUARD_FLOORS, upgradeOptions } from "../random-play/bot";
import { firstDepth, levelByDepth } from "../random-play/curve";

export type LevelPick = "min" | "avg" | "max";
export type GuardTier = Extract<MonsterTier, "elite" | "boss">;

export interface GuardCase {
  id: Id;
  tier: GuardTier;
  depth: number;
  /** A second guard of the same tier in the same room. */
  withId?: Id;
}

/** A fight still going after this many rounds counts as lost and is reported apart. */
export const MAX_ROUNDS = 300;
/** Fights per team added in each batch. */
export const BATCH_PER_TEAM = 20;
/** Two runs of one case differ noticeably once their win rates are further apart than this. */
export const NOTABLE_WIN_RATE_CHANGE = 0.05;
const Z_95 = 1.96;

export const pct = (x: number) => `${Math.round(x * 100)}%`;

const tierAt = (depth: number): GuardTier => (depth % BOSS_FLOOR_INTERVAL === 0 ? "boss" : "elite");

/** Every guard on every start floor it can stand on, its first floor at each tier, and the final boss. */
export function guardCases(): GuardCase[] {
  const cases = new Map<string, GuardCase>();
  const add = (id: Id, tier: GuardTier, depth: number) => cases.set(`${id}/${tier}/${depth}`, { id, tier, depth });
  for (const archetype of GUARD_ROOM_ARCHETYPES) {
    for (const tier of ["elite", "boss"] as const) add(archetype.id, tier, firstDepth(archetype.id, tier));
    for (const depth of [...GUARD_FLOORS, ENDING_CHECKPOINT_FLOOR_DEPTH]) if ((archetype.minFloor ?? 0) <= depth) add(archetype.id, tierAt(depth), depth);
  }
  add(FINAL_BOSS_ARCHETYPE.id, "boss", FOUNDER_FLOOR_DEPTH);
  return [...cases.values()].sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id) || a.tier.localeCompare(b.tier));
}

export const PAIR_DEPTHS = [5, 12, 20];

/** Every two guards as elites on each pair floor, whatever their `minFloor`. */
export function pairCases(): GuardCase[] {
  return PAIR_DEPTHS.flatMap((depth) =>
    GUARD_ROOM_ARCHETYPES.flatMap(({ id }, i) =>
      GUARD_ROOM_ARCHETYPES.slice(i + 1).map((other): GuardCase => ({ id, withId: other.id, tier: "elite", depth }))
    )
  );
}

export function levelFor(depth: number, pick: LevelPick): number {
  const row = levelByDepth[depth - 1]!;
  return Math.round(pick === "min" ? row.minLevel : pick === "max" ? row.maxLevel : row.avgLevel);
}

export interface FightResult {
  won: boolean;
  timedOut: boolean;
  rounds: number;
  /** Share of the party's max HP gone at the end, dead members counted as empty. */
  hpLost: number;
  deaths: number;
  /** Share of the party's MP spent. */
  mpUsed: number;
  itemsUsed: number;
  /** The party's average fear at the end. */
  fear: number;
}

const sum = (party: Character[], value: (c: Character) => number) => party.reduce((total, c) => total + value(c), 0);
const itemCount = (inventory: Record<Id, number>) => Object.values(inventory).reduce((a, b) => a + b, 0);

export interface ArtifactFightSetup {
  loadout: readonly { member: number; artifactId: Id; grade: 0 | 1 }[];
  abilities?: (Id | null)[];
  /** By party seat, like `abilities`; 0 where omitted. */
  abilityLevels?: number[];
  startingHpShare: number;
  startingMpShare: number;
}

export function teamEquipment(team: Team, depth: number, party?: CurveParty) {
  const plan = progression(team, depth, party);
  return {
    ...plan,
    members: plan.members.map(member => ({
      ...member,
      counts: Object.fromEntries([...(member.core ? [member.core] : []), ...member.pool]
        .map(id => [id, { base: 0, tempered: 0 }])),
    })),
  };
}

function progressionSetup(team: Team, depth: number, seed: number, plan: Progression = progression(team, depth)): ArtifactFightSetup {
  return {
    loadout: drawLoadout(plan, team.name, depth, seed),
    abilities: plan.members.map(m => m.ability),
    abilityLevels: plan.members.map(m => m.abilityLevel),
    startingHpShare: 1,
    startingMpShare: 1,
  };
}

export function guardFight(guard: GuardCase, team: Team, seed: number, level: number, faith = BALANCE.faith.typicalLevel, setup: ArtifactFightSetup = progressionSetup(team, guard.depth, seed), trace?: BenchOptions["trace"]): FightResult {
  const abilities = setup.abilities ?? team.members.map(() => null);
  const game = new Game(seed, team.members.map((m) => m.classId), undefined, abilities, false);
  // Memory must hold them too: a drop during the fight would otherwise store a carried ability at level 0.
  for (const [i, id] of abilities.entries()) if (id) game.memory.held[id] = { level: setup.abilityLevels?.[i] ?? 0, spares: 0 };
  game.syncCarriedAbilities();
  applyDump(game, { level, floorDepth: guard.depth, roomArg: "entry", faith });
  game.state.combat = null;
  for (const { member, artifactId, grade } of setup.loadout) {
    const instance = createArtifactInstance(game.state, artifactId);
    instance.grade = grade;
    game.state.party[member]!.equippedArtifacts.push(instance);
  }
  recomputeAllPartyStats(game.state);
  for (const member of game.state.party) {
    member.hp = Math.max(1, Math.round(member.maxHp * setup.startingHpShare));
    member.mp = Math.round(member.maxMp * setup.startingMpShare);
  }
  const room = game.state.floor.rooms.find((r) => r.type === "boss")!;
  const ids = guard.withId ? [guard.id, guard.withId] : [guard.id];
  const monsters = ids.map((id) => spawnMonster(id, guard.depth, { tier: guard.tier }));
  // Two elites' EXP often levels the party, and the full heal would hide the HP the pair took.
  if (guard.withId) for (const monster of monsters) monster.expReward = 0;
  game.ctx.monsters.push(...monsters);
  room.monsterIds = monsters.map((m) => m.id);
  game.state.currentRoomId = room.id;
  game.state.roomPath = [game.state.floor.entryRoomId, room.id];
  enterRoom(game.state, room, game.ctx);
  // Read through a function: assigning null above would otherwise narrow `combat` for the rest of this body.
  const combat = () => game.state.combat;

  const party = game.state.party;
  const rolesOf = new Map(team.members.map((m) => [m.classId, m.roles]));
  const maxHp = sum(party, (c) => c.maxHp);
  const maxMp = sum(party, (c) => c.maxMp);
  const itemsBefore = itemCount(game.state.inventory);
  const memory = newFightMemory();
  const slot = (ref: CombatantRef) => {
    const actors = ref.kind === "monster" ? game.ctx.monsters : ref.kind === "summon" ? game.ctx.summons : party;
    return [ref.kind, actors.findIndex(a => a.id === ref.id)];
  };
  const counts = trace && { decisions: 0, forecasts: 0, repeats: 0 };
  let rounds = 0;
  while (combat() && !combat()!.outcome && rounds < MAX_ROUNDS) {
    for (const ref of game.livingCharactersNeedingAction()) {
      const actor = party.find((c) => c.id === ref.id)!;
      const roles = rolesOf.get(actor.classId) ?? ["striker"];
      if (channelStatus(actor)) {
        if (shouldHoldChannel(game, actor, roles)) {
          trace?.action([slot(ref), "hold"]);
          game.holdChannel(ref);
          continue;
        }
        game.breakChannel(ref);
      }
      if (counts) counts.decisions++;
      const turn = planTurn(game, actor, roles, memory, counts);
      const source = turn.kind === "skill" ? turn.skill : turn.item;
      const targets = turn.target ? [turn.target] : (game.autoTargets(source.target, ref) ?? []);
      const err = turn.kind === "skill" ? game.queue(ref, turn.skill.id, targets, { ...(targets.length === 0 ? { upgraded: false } : upgradeOptions(actor, turn.skill, game.ctx)), ...(turn.form !== undefined ? { formId: turn.form } : {}) }) : game.queueItem(ref, turn.item.id, targets);
      trace?.action([rounds, slot(ref), turn.kind, source.id, targets.map(slot), turn.kind === "skill" && turn.form, err?.reason]);
      if (err && game.queue(ref, actor.unlockedSkillIds[0]!, game.livingEnemyRefs().slice(0, 1))) {
        throw new Error(`${rowKey(guard)} ${team.name} seed ${seed}: ${actor.classId} could queue neither its planned turn (${err.reason}) nor a basic attack`);
      }
    }
    if (!game.readyToResolve()) break;
    game.resolve();
    rounds++;
  }
  if (counts) trace!.fight(team.name, rounds, counts);
  const won = combat()?.outcome === "victory";
  // A wipe ends the fight by clearing `combat` (Game.triggerDefeat), so defeat is read from `gameOver`.
  const lost = game.state.gameOver === "defeat";
  return {
    won,
    timedOut: !won && !lost,
    rounds,
    hpLost: 1 - sum(party, (c) => Math.max(0, c.hp)) / maxHp,
    deaths: party.filter((c) => !c.isAlive).length,
    mpUsed: maxMp === 0 ? 0 : 1 - sum(party, (c) => c.mp) / maxMp,
    itemsUsed: itemsBefore - itemCount(game.state.inventory),
    fear: sum(party, (c) => c.survival.fear) / party.length,
  };
}

/** The 95% Wilson interval for `wins` out of `n`. */
export function wilson(wins: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const p = wins / n;
  const z2 = Z_95 * Z_95;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (Z_95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Nearest-rank quantile of `values`, which it sorts in place. */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.max(0, Math.ceil(q * values.length) - 1))]!;
}

export const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

export interface TeamStats {
  equipment?: ReturnType<typeof teamEquipment>;
  team: string;
  fights: number;
  winRate: number;
  hpLost: number;
  deaths: number;
  /** Median rounds of this team's fights won. */
  roundsMedian: number;
}

export interface BenchRow extends GuardCase {
  level: number;
  fights: number;
  winRate: number;
  winLow: number;
  winHigh: number;
  timedOut: number;
  /** Rounds of the fights won. */
  roundsP10: number;
  roundsMedian: number;
  roundsP90: number;
  hpLost: number;
  deaths: number;
  mpUsed: number;
  itemsUsed: number;
  teams: TeamStats[];
}

export interface BenchOptions {
  trace?: {
    action(event: readonly unknown[]): void;
    fight(team: string, rounds: number, counts: { decisions: number; forecasts: number; repeats: number }): void;
  };
  teams: Team[];
  level: LevelPick;
  /** Stop once the win rate's 95% interval is this narrow on each side. */
  precision: number;
  maxFights: number;
  batchPerTeam?: number;
  /** The Faith every fight starts at; the configured typical level when omitted. */
  faith?: number;
  /** A first-run party when omitted. */
  party?: CurveParty;
}

export function benchRow(guard: GuardCase, options: BenchOptions): BenchRow {
  const batchPerTeam = options.batchPerTeam ?? BATCH_PER_TEAM;
  if (!Number.isSafeInteger(batchPerTeam) || batchPerTeam < 1) throw new Error("batchPerTeam must be a positive integer");
  const level = levelFor(guard.depth, options.level);
  const equipment = new Map(options.teams.map(team => [team.name, teamEquipment(team, guard.depth, options.party)]));
  const results = new Map<string, FightResult[]>(options.teams.map((t) => [t.name, []]));
  let fights = 0;
  let wins = 0;
  for (let batch = 0; ; batch++) {
    for (const team of options.teams) {
      for (let i = 0; i < batchPerTeam; i++) {
        const seed = batch * batchPerTeam + i + 1;
        const plan = equipment.get(team.name)!;
        const setup = progressionSetup(team, guard.depth, seed, plan);
        for (const { member, artifactId, grade } of setup.loadout) {
          const count = plan.members[member]!.counts[artifactId]!;
          if (grade) count.tempered++;
          else count.base++;
        }
        const result = guardFight(guard, team, seed, level, options.faith, setup, options.trace);
        results.get(team.name)!.push(result);
        fights++;
        if (result.won) wins++;
      }
    }
    const [low, high] = wilson(wins, fights);
    if ((high - low) / 2 <= options.precision || fights + options.teams.length * batchPerTeam > options.maxFights) break;
  }

  const all = [...results.values()].flat();
  const wonRounds = all.filter((r) => r.won).map((r) => r.rounds);
  const [winLow, winHigh] = wilson(wins, fights);
  return {
    ...guard,
    level,
    fights,
    winRate: wins / fights,
    winLow,
    winHigh,
    timedOut: all.filter((r) => r.timedOut).length,
    roundsP10: quantile([...wonRounds], 0.1),
    roundsMedian: quantile([...wonRounds], 0.5),
    roundsP90: quantile([...wonRounds], 0.9),
    hpLost: mean(all.map((r) => r.hpLost)),
    deaths: mean(all.map((r) => r.deaths)),
    mpUsed: mean(all.map((r) => r.mpUsed)),
    itemsUsed: mean(all.map((r) => r.itemsUsed)),
    teams: [...results].map(([team, rs]) => ({
      team,
      equipment: equipment.get(team),
      fights: rs.length,
      winRate: rs.filter((r) => r.won).length / rs.length,
      hpLost: mean(rs.map((r) => r.hpLost)),
      deaths: mean(rs.map((r) => r.deaths)),
      roundsMedian: quantile(rs.filter((r) => r.won).map((r) => r.rounds), 0.5),
    })),
  };
}

export interface RowChange {
  key: string;
  now: BenchRow | null;
  before: BenchRow | null;
  winRate: number;
  hpLost: number;
  roundsMedian: number;
  notable: boolean;
}

export const rowKey = (row: GuardCase) => `${row.withId ? `${row.id}+${row.withId}` : row.id} ${row.tier} ${row.depth}`;

/** Each case of either run against the other; a case only one run holds is notable. */
export function compareToBaseline(now: BenchRow[], before: BenchRow[]): RowChange[] {
  const keys = [...new Set([...now, ...before].map(rowKey))];
  return keys.map((key) => {
    const a = now.find((r) => rowKey(r) === key) ?? null;
    const b = before.find((r) => rowKey(r) === key) ?? null;
    const delta = (field: "winRate" | "hpLost" | "roundsMedian") => (a && b ? a[field] - b[field] : 0);
    return {
      key,
      now: a,
      before: b,
      winRate: delta("winRate"),
      hpLost: delta("hpLost"),
      roundsMedian: delta("roundsMedian"),
      notable: !a || !b || Math.abs(delta("winRate")) > NOTABLE_WIN_RATE_CHANGE,
    };
  });
}

/** A guard fails once its whole 95% interval sits below this win rate. */
export const MIN_GUARD_WIN_RATE = 0.25;
/** The win rate bosses are tuned to across regular floors and at the Founder. */
export const BOSS_WIN_RATE = { first: 0.85, checkpoint: 0.1, checkpointTolerance: 0.03, final: 0.04, ceiling: 0.05, tolerance: 0.1 };
export function bossWinRateAt(depth: number): number {
  if (depth >= FOUNDER_FLOOR_DEPTH) return BOSS_WIN_RATE.final;
  const progress = Math.min(1, Math.max(0, depth - BOSS_FLOOR_INTERVAL) / (ENDING_CHECKPOINT_FLOOR_DEPTH - BOSS_FLOOR_INTERVAL));
  return BOSS_WIN_RATE.first + (BOSS_WIN_RATE.checkpoint - BOSS_WIN_RATE.first) * progress;
}
/** Warn when the final boss win rate exceeds the hardest guard’s by more than this margin. */
export const FOUNDER_WIN_RATE_SLACK = 0.2;
/** A boss may take this much less of the party's HP than its elite on the floors just before it. */
export const BOSS_HP_LOST_TOLERANCE = 0.02;

/** What `bun run curve --check` fails on: the design rules on `rows`. A move from the base is reported, not failed. */
export function findCurveIssues(rows: BenchRow[]): string[] {
  const found: string[] = [];
  for (const row of rows) {
    if (row.id === FINAL_BOSS_ARCHETYPE.id) {
      if (row.winRate >= BOSS_WIN_RATE.ceiling) found.push(`Party wins ${pct(row.winRate)} against the Founder, expected under ${pct(BOSS_WIN_RATE.ceiling)}`);
      continue;
    }
    const minimum = row.tier === "elite" ? MIN_GUARD_WIN_RATE
      : Math.min(MIN_GUARD_WIN_RATE, Math.max(0.02, bossWinRateAt(row.depth) - 1.5 * BOSS_WIN_RATE.tolerance));
    if (row.winHigh < minimum) found.push(`${rowKey(row)} wins ${pct(row.winRate)}, its interval below ${pct(minimum)}`);
  }
  const checkpoint = rows.filter(r => r.tier === "boss" && r.depth === ENDING_CHECKPOINT_FLOOR_DEPTH);
  if (GUARD_ROOM_ARCHETYPES.every(a => checkpoint.some(r => r.id === a.id))) {
    const rate = mean(checkpoint.map(r => r.winRate));
    if (Math.abs(rate - BOSS_WIN_RATE.checkpoint) > BOSS_WIN_RATE.checkpointTolerance + Number.EPSILON) {
      found.push(`Party wins ${pct(rate)} at the checkpoint, expected 7–13%`);
    }
  }

  for (const boss of rows.filter((r) => r.tier === "boss")) {
    const elite = rows
      .filter((r) => r.id === boss.id && r.tier === "elite" && r.depth < boss.depth && boss.depth - r.depth < BOSS_FLOOR_INTERVAL)
      .sort((a, b) => b.depth - a.depth)[0];
    if (elite && boss.hpLost < elite.hpLost - BOSS_HP_LOST_TOLERANCE) {
      found.push(`${rowKey(boss)} takes ${pct(boss.hpLost)} of the party's HP, less than its elite on floor ${elite.depth} (${pct(elite.hpLost)})`);
    }
  }

  return found;
}

/** How much higher a veteran's win rate, or lower its HP loss, may be than a first run's on the same guard. */
export const VETERAN_EDGE = 0.3;
/** The veteran party is measured on guards up to this floor. */
export const VETERAN_MAX_DEPTH = 20;

/** Guards a veteran party finds too much easier than a first run does. A warning, never a failure. */
export function findVeteranWarnings(firstRun: BenchRow[], veteran: BenchRow[]): string[] {
  const found: string[] = [];
  for (const row of veteran) {
    const first = firstRun.find((r) => rowKey(r) === rowKey(row));
    if (!first) continue;
    if (row.winRate > first.winRate + VETERAN_EDGE) {
      found.push(`${rowKey(row)} wins ${pct(row.winRate)} with a veteran party, more than ${pct(VETERAN_EDGE)} above a first run (${pct(first.winRate)})`);
    }
    if (row.hpLost < first.hpLost - VETERAN_EDGE) {
      found.push(`${rowKey(row)} takes ${pct(row.hpLost)} of a veteran party's HP, more than ${pct(VETERAN_EDGE)} below a first run (${pct(first.hpLost)})`);
    }
  }
  return found;
}

/** Report boss win rate deviations without failing the curve check. */
export function findCurveWarnings(rows: BenchRow[]): string[] {
  const found: string[] = [];
  const founder = rows.find((r) => r.id === FINAL_BOSS_ARCHETYPE.id);
  const hardest = rows.filter((r) => r !== founder).sort((a, b) => a.winRate - b.winRate)[0];
  if (founder && hardest && founder.winRate > hardest.winRate + FOUNDER_WIN_RATE_SLACK) {
    found.push(`the final boss wins ${pct(founder.winRate)}, more than ${pct(FOUNDER_WIN_RATE_SLACK)} above the hardest guard (${rowKey(hardest)}, ${pct(hardest.winRate)})`);
  }

  for (const row of rows) {
    if (row.tier !== "boss") continue;
    const target = bossWinRateAt(row.depth);
    const expected = `the ${pct(target)} bosses are tuned to on this floor, give or take ${pct(BOSS_WIN_RATE.tolerance)}`;
    if (row.winHigh < target - BOSS_WIN_RATE.tolerance) found.push(`${rowKey(row)} wins ${pct(row.winRate)}, its interval below ${expected}`);
    else if (row.winLow > target + BOSS_WIN_RATE.tolerance) found.push(`${rowKey(row)} wins ${pct(row.winRate)}, its interval above ${expected}`);
  }
  return found;
}

export interface PairGuard {
  id: Id;
  /** Over the guard's pairs on each floor. */
  floors: { depth: number; hpLost: number; winRate: number }[];
  /** The mean of the floors. */
  hpLost: number;
  /** From 1 for the least HP lost to 10 for the most. */
  strength: number;
}

/** What `pairCases` rows say about each guard, and the win rate on each floor over all pairs. */
export function pairSummary(rows: BenchRow[]): { guards: PairGuard[]; winRates: { depth: number; winRate: number }[] } {
  const depths = [...new Set(rows.map((r) => r.depth))];
  const ids = [...new Set(rows.flatMap((r) => [r.id, r.withId!]))];
  const measured = ids.map((id) => {
    const floors = depths.map((depth) => {
      const pairs = rows.filter((r) => r.depth === depth && (r.id === id || r.withId === id));
      return { depth, hpLost: mean(pairs.map((r) => r.hpLost)), winRate: mean(pairs.map((r) => r.winRate)) };
    });
    return { id, floors, hpLost: mean(floors.map((f) => f.hpLost)) };
  });
  const least = Math.min(...measured.map((g) => g.hpLost));
  const spread = Math.max(...measured.map((g) => g.hpLost)) - least;
  return {
    guards: measured.map((g) => ({ ...g, strength: spread > 0 ? Math.round(1 + (9 * (g.hpLost - least)) / spread) : 1 })),
    winRates: depths.map((depth) => ({ depth, winRate: mean(rows.filter((r) => r.depth === depth).map((r) => r.winRate)) })),
  };
}
