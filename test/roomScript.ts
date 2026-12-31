import { CLASSES, getClass, getEffectiveSkill, getSkill, passiveRankDef } from "../src/data/classes";
import { expCostForLevel } from "../src/data/levelGrowth";
import { getMonsterSkill, spawnMonster } from "../src/data/monsters";
import { getSummonSkill } from "../src/data/summons";
import { autoResolveTargets, startCombat } from "../src/engine/combat";
import { getRoom } from "../src/engine/dungeon";
import { Game } from "../src/engine/game";
import { applyPartyExp, recomputeCharacterStats } from "../src/engine/party";
import { applyStatusEffectToActor, missText } from "../src/engine/resolver";
import type { Character, CombatantRef, DiceCommand, Id, LogEntry, LogSession, Monster, MonsterTier, PassiveRankDefinition, SkillDefinition, SkillEffect, Summon } from "../src/types";
import { artifactFixtures, mockAll, type Mock } from "./helpers";

/**
 * One actor's turn. Heroes are named by class id, monsters by their key in `RoomScript.monsters`, summons
 * by the name on screen. A second summon of the same name is "Name #2", counted afresh each round from
 * the oldest one standing. One just called up takes a turn right after its caster's. A summon that
 * echoed this round, or a totem, has no turn to write.
 */
export interface TurnStep {
  who: string;
  /** A skill id, or "attack" for a monster's or summon's basic attack. Left out when the actor loses its turn. */
  uses?: Id;
  /** Whom the action is aimed at. Left out for self and area skills. */
  on?: string;
  /** Who takes it instead, when a protector steps in. */
  landsOn?: string;
  /** The variant a summoning skill calls up when it draws one from a pool. */
  calls?: Id;
  /** The order a Command gives: this summon spends its own turn on this skill. */
  orders?: { summon: string; skill: Id };
  /** Text shown ahead of the action itself: a price paid, an Overwatch shot. */
  before?: string[];
  /** Text found in this turn's log lines, in this order: a summon that bursts because of the turn included. Other lines may stand between them. */
  log?: string[];
  /** Rolls this turn must make, as [chance from 0 to 1, forced result]. Any other chance roll fails. */
  rolls?: [chance: number, result: boolean][];
  /** Whole numbers this turn rolls, in order: a die's face, a number of hits, a status level. */
  draws?: number[];
  dice?: DiceCommand;
  /** Pays the skill's tokens for its next rank up. */
  upgraded?: true;
  /** The hit rolls of this turn come up as low as they can. They only miss while something hampers the actor's aim, and the turn must then show the miss. */
  misses?: true;
  /** The hero has an order, but the fight ends or the hero falls before this turn comes. */
  cutShort?: true;
}

export interface BetweenTurns {
  /** Lines that belong to nobody's turn: damage-over-time ticks, countdowns, the end of the fight. */
  log?: string[];
  /** What an actor holds once the round is over: "toxicity", "dice", or a status id with its stacks (0 for none). */
  state?: Record<string, Record<string, number>>;
  /** Turns left on an actor's statuses once the round is over. */
  turnsLeft?: Record<string, Record<Id, number>>;
}

export type Stats = Partial<Pick<Character, "maxHp" | "attack" | "defense" | "magicPower" | "speed">>;

export type { Mock } from "./helpers";

export interface RoomScript {
  /** One to four class ids; fallen heroes fill the other places. */
  party: Id[];
  level: number;
  /** Artifacts a hero wears in this room, by class id. */
  artifacts?: Record<Id, Id[]>;
  /** The ability a hero carries in this room, by class id. */
  abilities?: Record<Id, Id>;
  /** Stats a hero or monster has in this room instead of its own. Turn order and anything decided by an amount of damage belong here. */
  stats?: Record<string, Stats>;
  /** Data this room is written for: durations, cooldowns, gains and costs its rounds count on. Put back when the room ends. */
  mocks?: Mock[];
  /** Starting HP as a percent of the maximum. Heroes left out start full. */
  hpPercent?: Record<Id, number>;
  /** Statuses an actor walks in with, by id, and the turns they last. */
  statuses?: Record<string, Record<Id, number>>;
  monsters: Record<string, { kind: Id; tier?: MonsterTier; hp?: number }>;
  /** Rounds in order; each lists its turns in the order they must happen. */
  rounds: (TurnStep | BetweenTurns)[][];
  ends?: "victory" | "defeat";
}

interface Segment {
  actorId: Id | null;
  lines: string[];
}

const isTurn = (step: TurnStep | BetweenTurns): step is TurnStep => "who" in step;
const sameChance = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** The rank a hero of this class has reached in its passive. */
export const passiveRank = (classId: Id, level: number): PassiveRankDefinition => passiveRankDef(getClass(classId).passiveSkill, level)!;

/** The effect of a skill, at the rank a level gives, that applies `statusEffectId`; its damage effect when that is left out. */
export function skillEffect(skillId: Id, level: number, statusEffectId?: Id): SkillEffect {
  const found = getEffectiveSkill(getSkill(skillId), level).effects!.find((e) => (statusEffectId ? e.statusEffectId === statusEffectId : e.kind === "damage"));
  if (!found) throw new Error(`"${skillId}" has no ${statusEffectId ?? "damage"} effect at level ${level}`);
  return found;
}

/** Plays one room exactly as scripted and throws on the first difference. */
export function playRoom(script: RoomScript): Game {
  const restore = mockAll(script.mocks ?? []);
  try {
    return play(script);
  } finally {
    restore();
  }
}

/** Enough MP for any script: what a skill costs is not what a room checks. */
const PLENTY_OF_MP = 100_000;

function play(script: RoomScript): Game {
  const fillers = CLASSES.map((cls) => cls.id).filter((id) => !script.party.includes(id)).slice(0, 4 - script.party.length);
  const game = new Game(1, [...script.party, ...fillers]);
  if (script.level > 1) applyPartyExp(game.state, expCostForLevel(script.level) - game.state.partyExp);
  for (const hero of game.state.party) {
    hero.isAlive = script.party.includes(hero.classId);
    hero.equippedAbilityId = script.abilities?.[hero.classId];
    const worn = script.artifacts?.[hero.classId];
    if (worn) hero.equippedArtifacts = artifactFixtures(...worn);
    if (worn || hero.equippedAbilityId) recomputeCharacterStats(hero, game.state.satiety, null);
  }

  const actors = new Map<string, Character | Monster>(game.state.party.map((hero) => [hero.classId, hero]));
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  room.monsterIds = Object.entries(script.monsters).map(([key, { kind, tier, hp }]) => {
    const monster = spawnMonster(kind, 1, { tier });
    monster.name = key;
    if (hp !== undefined) monster.maxHp = Math.max(monster.maxHp, (monster.hp = hp));
    game.ctx.monsters.push(monster);
    actors.set(key, monster);
    return monster.id;
  });
  room.cleared = false;
  const combat = (game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false));
  for (const [who, stats] of Object.entries(script.stats ?? {})) {
    const found = actors.get(who);
    if (!found) throw new Error(`"${who}" has stats but is not in this room`);
    Object.assign(found, stats);
  }
  for (const hero of game.state.party) {
    hero.hp = hero.isAlive ? Math.round((hero.maxHp * (script.hpPercent?.[hero.classId] ?? 100)) / 100) : 0;
    hero.mp = hero.maxMp = PLENTY_OF_MP;
  }

  for (const [who, held] of Object.entries(script.statuses ?? {})) {
    for (const [statusId, turns] of Object.entries(held)) applyStatusEffectToActor(actors.get(who)!, statusId, turns, { log: [] });
  }

  let session: LogSession | undefined;
  const opened = new WeakMap<LogSession, { outer?: LogSession; bySummon: boolean; summonIds: Set<Id> }>();
  Object.defineProperty(combat, "activeSession", {
    configurable: true,
    enumerable: true,
    get: () => session,
    set: (next: LogSession | undefined) => {
      if (next && !opened.has(next)) opened.set(next, { outer: session, bySummon: next.summonIds.length > 0, summonIds: new Set(game.ctx.summons.map((summon) => summon.id)) });
      session = next;
    },
  });
  /** A Command also names its minion on the session, but the turn stays the caster's. */
  const actorOf = (turn: LogSession): Id | null => (opened.get(turn)!.bySummon ? turn.summonActorId! : turn.actorId);
  /** The turn a session belongs to: its own, or the one it interrupts (a burst, an Overwatch shot). A summon's first action is a turn even though it runs inside its caster's. */
  const turnOf = (inner: LogSession): LogSession => {
    const { outer, bySummon } = opened.get(inner)!;
    if (!outer) return inner;
    const justCalled = bySummon && inner.actorId === outer.actorId && !opened.get(outer)!.summonIds.has(inner.summonActorId!);
    return justCalled ? inner : turnOf(outer);
  };

  const segmentsOf = (entries: LogEntry[]): Segment[] => {
    const segments: (Segment & { turn?: LogSession })[] = [];
    for (const entry of entries) {
      if (entry.hidden) continue;
      const turn = entry.session && turnOf(entry.session);
      const actorId = turn ? actorOf(turn) : null;
      const last = segments.at(-1);
      const open = actorId !== null ? segments.find((segment) => segment.turn === turn) : last?.actorId === null ? last : undefined;
      if (open) open.lines.push(entry.text);
      else segments.push({ actorId, turn, lines: [entry.text] });
    }
    return segments;
  };

  let summons = new Map<string, Summon>();
  let gone = new Set<Summon>();
  const nameSummons = () => {
    for (const summon of game.ctx.summons) {
      if (gone.has(summon) || [...summons.values()].includes(summon)) continue;
      let key = summon.name;
      for (let n = 2; summons.has(key); n++) key = `${summon.name} #${n}`;
      summons.set(key, summon);
    }
  };

  const actor = (key: string): Character | Monster | Summon => {
    nameSummons();
    const found = actors.get(key) ?? summons.get(key);
    if (!found) throw new Error(`"${key}" is not in this room`);
    return found;
  };
  const isHero = (key: string) => game.state.party.some((hero) => hero.classId === key);
  const isSummon = (key: string) => !actors.has(key);
  const refOf = (key: string): CombatantRef => ({ kind: isHero(key) ? "character" : isSummon(key) ? "summon" : "monster", id: actor(key).id });
  const skillOf = (who: string, id: Id): SkillDefinition => (isHero(who) ? getSkill(id) : isSummon(who) ? getSummonSkill(id) : getMonsterSkill(id));

  let pending = new Map<string, { step: TurnStep; rolls: [number, boolean][]; others: number[]; draws: number[]; aimed: boolean }>();
  const keyOf = (id: Id | null) => [...actors, ...summons].find(([, a]) => a.id === id)?.[0];
  const current = () => {
    if (!session) return undefined;
    nameSummons();
    return pending.get(keyOf(actorOf(turnOf(session))) ?? "");
  };

  const { rng } = game.ctx;
  const weightedPick = rng.weightedPick.bind(rng);
  /** The scripted choice of the acting monster or summon: first its action, then its target. Later picks stay free. */
  const scripted = <T>(items: T[]): T | undefined => {
    const turn = current();
    if (!turn || isHero(turn.step.who) || turn.aimed || turnOf(session!) !== session) return undefined;
    const { who, uses, on } = turn.step;
    if (Array.isArray(items[0])) {
      const choice = items.find((item) => (item as [Id | null, number])[0] === (uses === "attack" ? null : uses));
      if (!choice) throw new Error(`${who} cannot use "${uses}" in round ${combat.roundNumber}: it can choose ${items.map((item) => (item as [Id | null, number])[0] ?? "attack").join(", ")}`);
      return choice;
    }
    if (on === undefined) return undefined;
    turn.aimed = true;
    const target = items.find((item) => (item as { id?: Id }).id === actor(on).id);
    if (!target) throw new Error(`${who} cannot target "${on}" in round ${combat.roundNumber}`);
    return target;
  };
  rng.next = () => (current()?.step.misses ? 0 : 0.5);
  const draw = (allowed: (value: number) => boolean): number | undefined => {
    const turn = current();
    if (!turn?.draws.length) return undefined;
    const value = turn.draws.shift()!;
    if (!allowed(value)) throw new Error(`${turn.step.who} cannot draw ${value} in round ${combat.roundNumber}`);
    return value;
  };
  rng.int = (min, max) => draw((value) => value >= min && value <= max) ?? min + Math.floor((max - min + 1) / 2);
  rng.pick = (items) => scripted(items) ?? items[Math.floor(items.length / 2)]!;
  rng.weightedPick = <T>(items: T[], weight: (item: T) => number) =>
    (typeof items[0] === "number" ? (draw((value) => (items as number[]).includes(value)) as T | undefined) : scripted(items)) ?? weightedPick(items, weight);
  rng.chance = (p) => {
    const turn = current();
    const at = turn?.rolls.findIndex(([chance]) => sameChance(chance, p)) ?? -1;
    if (at > 0) throw new Error(`${turn!.step.who} rolls ${p} before ${turn!.rolls[0]![0]} in round ${combat.roundNumber}`);
    if (at === 0) return turn!.rolls.shift()![1];
    if (p > 0 && p < 1) turn?.others.push(p);
    return p >= 1;
  };

  const holds = (who: string, what: string): number => {
    const holder = actor(who);
    if (what === "dice") return (holder as Character).dice ?? 0;
    if (what === "toxicity") return (holder as Monster).toxicity?.value ?? 0;
    const status = holder.activeStatusEffects.find((active) => active.statusEffectId === what);
    return status ? status.stacks ?? 1 : 0;
  };

  const headlines = ({ who, uses, on, landsOn, orders, before = [], misses }: TurnStep): string[] => {
    if (!uses) return [];
    const name = actor(who).name;
    const guard = landsOn ? [...before, `${actor(landsOn).name} steps in front of ${actor(on!).name}.`] : before;
    const target = landsOn ?? on;
    const missed = misses ? [missText(actor(who), actor(target!))] : [];
    if (uses === "attack") return misses ? [...guard, ...missed] : [...guard, `${name} attacks ${actor(target!).name}.`];
    const skill = orders ? `${actor(orders.summon).name}'s ${getSummonSkill(orders.skill).name}` : skillOf(who, uses).name;
    return [...guard, `${name} uses ${skill}${target && target !== who ? ` on ${actor(target).name}.` : ""}`, ...missed];
  };

  for (const [i, steps] of script.rounds.entries()) {
    const fail = (why: string, lines: string[]) => new Error(`Round ${i + 1}: ${why}\nLog:\n${lines.map((line) => `  ${line}`).join("\n")}`);
    if (combat.phase === "over") throw new Error(`Round ${i + 1}: the fight already ended in ${combat.outcome}`);

    summons = new Map();
    gone = new Set(game.ctx.summons.filter((summon) => summon.hp <= 0));
    const turns = steps.filter(isTurn);
    pending = new Map(turns.map((step) => [step.who, { step, rolls: [...(step.rolls ?? [])], others: [], draws: [...(step.draws ?? [])], aimed: false }]));
    for (const { who, uses, on, calls, orders, dice, upgraded } of turns) {
      if (!uses) continue;
      const { target } = uses === "attack" ? { target: "singleEnemy" } as const : orders ? getSummonSkill(orders.skill) : skillOf(who, uses);
      if (!on && target.startsWith("single")) throw new Error(`Round ${i + 1}: ${who}'s "${uses}" needs a target`);
      if (!isHero(who)) continue;
      if (calls) {
        const pool = (getSkill(uses).ranks?.[0]?.effects ?? []).flatMap((effect) => effect.summonCastIds ?? []);
        if (!pool.includes(calls)) throw new Error(`Round ${i + 1}: "${uses}" cannot call "${calls}"`);
        (combat.rolledSummonCasts ??= {})[actor(who).id] = calls;
      }
      const targets = on ? [refOf(on)] : autoResolveTargets(target, refOf(who), combat, game.ctx)!;
      const refused = orders
        ? game.queueCommand(refOf(who), uses, { summonId: actor(orders.summon).id, skillId: orders.skill }, targets)
        : game.queue(refOf(who), uses, targets, { diceCommand: dice, upgraded });
      if (refused) throw new Error(`Round ${i + 1}: ${who} cannot use "${uses}": ${refused.reason}`);
    }
    if (!game.readyToResolve()) throw new Error(`Round ${i + 1}: a living hero has no action in the script`);

    const from = combat.log.length;
    game.resolve();
    nameSummons();
    const segments = segmentsOf(combat.log.slice(from));
    const all = segments.flatMap((segment) => segment.lines);

    const played = segments.filter((s) => s.actorId !== null).map((s) => keyOf(s.actorId));
    const expected = turns.filter((step) => !step.cutShort).map((step) => step.who);
    if (played.join() !== expected.join()) throw fail(`turns went ${played.join(" > ")}, the script says ${expected.join(" > ")}`, all);

    let at = 0;
    for (const step of steps) {
      if (isTurn(step) && step.cutShort) continue;
      let lines: string[] = [];
      if (isTurn(step)) {
        while (segments[at]!.actorId === null) at++;
        lines = segments[at++]!.lines;
      } else if (segments[at]?.actorId === null) {
        lines = segments[at]!.lines;
      }
      const label = isTurn(step) ? `${step.who}'s turn` : "between turns";
      if (isTurn(step)) {
        const { rolls, others, draws } = pending.get(step.who)!;
        if (rolls.length > 0) throw fail(`${label} never rolled ${rolls.map(([chance]) => chance).join(", ")}; it also rolled ${others.join(", ") || "nothing"}`, lines);
        if (draws.length > 0) throw fail(`${label} never drew ${draws.join(", ")}`, lines);
      }
      let line = 0;
      for (const text of [...(isTurn(step) ? headlines(step) : []), ...(step.log ?? [])]) {
        const found = lines.findIndex((l, n) => n >= line && l.includes(text));
        if (found === -1) throw fail(`${label} does not show "${text}" in this order`, lines);
        line = found + 1;
      }
      if (isTurn(step)) continue;
      for (const [who, held] of Object.entries(step.state ?? {})) {
        for (const [what, value] of Object.entries(held)) {
          const now = holds(who, what);
          if (now !== value) throw fail(`${who} ends with ${what} ${now}, the script says ${value}`, all);
        }
      }
      for (const [who, held] of Object.entries(step.turnsLeft ?? {})) {
        for (const [statusId, turns] of Object.entries(held)) {
          const left = actor(who).activeStatusEffects.find((active) => active.statusEffectId === statusId)?.turnsRemaining;
          if (left !== turns) throw fail(`${who}'s ${statusId} has ${left ?? "no"} turns left, the script says ${turns}`, all);
        }
      }
    }
  }

  if (script.ends && combat.outcome !== script.ends) throw new Error(`The fight ended in ${combat.outcome ?? "nothing yet"}, the script says ${script.ends}`);
  return game;
}
