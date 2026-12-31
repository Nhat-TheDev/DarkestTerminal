import { afterAll, beforeAll } from "bun:test";
import { ABILITIES, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { BALANCE, type AccuracyConfig } from "../src/data/balanceConfig";
import { CLASSES, getSkill } from "../src/data/classes";
import { createFloor } from "../src/data/floor";
import { createCharacter } from "../src/engine/party";
import { Rng } from "../src/engine/rng";
import { getActorByRef, startCombat, autoResolveTargets, livingMonsterRefs, livingCharacterRefs, queueAction, resolveRound, isCombatOver, type EngineContext } from "../src/engine/combat";
import { spawnMonster, MONSTER_ARCHETYPES, MONSTER_SKILLS } from "../src/data/monsters";
import type { AbilityEffect, AbilityLevelEntry, ArtifactInstance, Character, CombatantRef, Id } from "../src/types";

let artifactFixtureSequence = 0;

export function artifactFixtures(...artifactIds: Id[]): ArtifactInstance[] {
  return artifactIds.map((artifactId) => ({ instanceId: `fixture-artifact:${++artifactFixtureSequence}`, artifactId, grade: 0 }));
}

export function artifactFixtureId(party: Character[], artifactId: Id): string {
  return party.flatMap((character) => character.equippedArtifacts)
    .find((artifact) => artifact.artifactId === artifactId)?.instanceId ?? `missing-fixture:${artifactId}`;
}

export function makeCtx(seed = 1) {
  const rng = new Rng(seed);
  const { floor, monsters } = createFloor(rng);
  const party = CLASSES.map((cls, i) => createCharacter(`p${i + 1}`, cls.name, cls));
  const ctx: EngineContext = { party, monsters, summons: [], rng, inventory: {}, faith: BALANCE.faith.initial };
  return { ctx, floor, monsters, party };
}

export function spawnInto(ctx: EngineContext, archetypeId: string, depth = 1) {
  const m = spawnMonster(archetypeId, depth);
  ctx.monsters.push(m);
  return m;
}

export function pickAnyAction(
  ctx: EngineContext,
  combat: ReturnType<typeof startCombat>,
  ref: CombatantRef
): { skillId: string; targets: CombatantRef[] } {
  const actor = getActorByRef(ref, ctx) as Character;
  const attackSkill = actor.unlockedSkillIds.map(getSkill).find((s) => s.target === "singleEnemy");
  if (attackSkill) {
    const enemy = livingMonsterRefs(combat, ctx)[0]!;
    return { skillId: attackSkill.id, targets: [enemy] };
  }
  const skill = actor.unlockedSkillIds.map(getSkill)[0]!;
  const targets = autoResolveTargets(skill.target, ref, combat, ctx) ?? [ref];
  return { skillId: skill.id, targets };
}

/** A data record and the values it takes for a while, nested the way the record is. */
export type Mock = [record: object, values: object];

function mockData(record: object, values: object, undo: (() => void)[]): void {
  const target = record as Record<string, unknown>;
  for (const [key, value] of Object.entries(values)) {
    const old = target[key];
    if (old === undefined) throw new Error(`No "${key}" to mock`);
    if (typeof value === "object" && value !== null) {
      mockData(old as object, value, undo);
      continue;
    }
    undo.push(() => (target[key] = old));
    target[key] = value;
  }
}

/** Puts every mock in place and returns what takes them back. */
export function mockAll(mocks: Mock[]): () => void {
  const undo: (() => void)[] = [];
  const restore = () => undo.splice(0).reverse().forEach((step) => step());
  try {
    for (const [record, values] of mocks) mockData(record, values, undo);
  } catch (error) {
    restore();
    throw error;
  }
  return restore;
}

/** The numbers a test file is written for, held from this call until the file ends, so a rebalance leaves its expected values alone. */
export function pinData(...mocks: Mock[]): void {
  afterAll(mockAll(mocks));
}

/** A made ability that strikes a random enemy each round, for tests of `autoDamage`; pin it on any record. */
export const AUTO_STRIKE: AbilityEffect[] = [{ kind: "autoDamage", animation: "impact", amount: 20, offenseMultiplierPercent: 50 }, { kind: "statBoost", stat: "aggro", amount: 15 }];

/** Gives a real ability made-up effects for a whole file. */
export function pinAbility(id: Id, effects: AbilityEffect[]): void {
  const ability = ABILITIES.find((a) => a.id === id)!;
  const real = ability.effects;
  beforeAll(() => {
    ability.effects = effects;
  });
  afterAll(() => {
    ability.effects = real;
  });
}

export function pinCombatBalance(values: Partial<typeof BALANCE.combat>): void {
  const saved: Partial<typeof BALANCE.combat> = {};
  beforeAll(() => {
    Object.assign(saved, Object.fromEntries(Object.keys(values).map((key) => [key, BALANCE.combat[key as keyof typeof BALANCE.combat]])));
    Object.assign(BALANCE.combat, values);
  });
  afterAll(() => {
    Object.assign(BALANCE.combat, saved);
  });
}

export function pinAccuracy(over: Partial<AccuracyConfig> = {}): void {
  pinCombatBalance({
    accuracy: { baseHitPercent: 99, floorHitPercent: 90, neutralBand: 3, floorGap: 20, certainHitGap: 8, debuffThreshold: 10, debuffPercentPerPoint: 0.8, ...over },
  });
}

/** A describe that asserts an exact damage, heal or rng-draw count is about the formula, not the dice: no variance and no base crit. */
export function withoutDamageRolls(): void {
  pinCombatBalance({ damageVariancePercent: 0, baseCritChancePercent: 0 });
}

/** A normal-tier Skeleton Guard against the default party: `rounds` rounds, or until the fight ends. `lowHp` starts it under the defensive low-HP threshold. */
export function runNormalSkeletonGuardFight(seed: number, rounds: number, lowHp = false) {
  const { ctx } = makeCtx(seed);
  const guard = spawnMonster("skeleton-guard", 1);
  guard.maxHp = 5000;
  guard.hp = lowHp ? 400 : 5000;
  ctx.monsters.push(guard);
  const combat = startCombat("r1", [guard.id], ctx, false);
  for (let r = 0; r < rounds && !isCombatOver(combat, ctx); r++) {
    for (const ref of livingCharacterRefs(combat, ctx)) {
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      queueAction(combat, ref, skillId, targets, ctx);
    }
    resolveRound(combat, ctx);
  }
  return { guard, log: combat.log.map((l) => l.text) };
}

/** A monster skill for fixture kits: a 1-damage single-target hit unless `over` says otherwise. */
export const sk = (id: string, over: object = {}) => ({ id, name: id, description: "x", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 1 }], slot: 0, unlockLevel: 1, ...over });

/**
 * Runs `body` with a guard-room archetype "fixture-boss" (Giant Spider's stats and roles, none of its
 * phases) and the given skills in the catalog, removing both afterwards even if `body` throws.
 */
export function withFixture(skills: any[], archetypeOver: any, body: () => void) {
  const base = structuredClone(MONSTER_ARCHETYPES.find((a) => a.id === "giant-spider")!);
  const archetype = { ...base, id: "fixture-boss", skillIds: skills.map((x) => x.id), phases: undefined, ...archetypeOver };
  MONSTER_SKILLS.push(...skills);
  MONSTER_ARCHETYPES.push(archetype);
  try {
    body();
  } finally {
    for (const x of skills) MONSTER_SKILLS.splice(MONSTER_SKILLS.findIndex((y) => y.id === x.id), 1);
    MONSTER_ARCHETYPES.splice(MONSTER_ARCHETYPES.findIndex((a) => a.id === "fixture-boss"), 1);
  }
}

let abilityFixtureSequence = 0;

/** Puts a made-up common with these effects in the catalog while `body` runs. */
export function withAbility(effects: AbilityEffect[], body: (id: Id) => void, levels: AbilityLevelEntry[] = Array.from({ length: MAX_ABILITY_LEVEL }, () => ({}))): void {
  const id = `fixture-ability-${++abilityFixtureSequence}`;
  ABILITIES.push({ id, name: "Fixture Ability", description: "", rarity: "common", effects, levels });
  try {
    body(id);
  } finally {
    ABILITIES.splice(ABILITIES.findIndex((a) => a.id === id), 1);
  }
}

/** The Faith at which `faithFearMultiplier` is 1, so fear numbers read as the base config. */
export const NEUTRAL_FAITH = (100 * (BALANCE.faith.fearGainMultiplierAtZero - 1)) / (BALANCE.faith.fearGainMultiplierAtZero - BALANCE.faith.fearGainMultiplierAtFull);

/** A record without its numbers, at any depth: what is left says what it does, not how much. */
export function withoutNumbers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNumbers);
  if (typeof value !== "object" || value === null) return value;
  const kept = Object.entries(value).filter(([, v]) => typeof v !== "number").map(([k, v]) => [k, withoutNumbers(v)] as const);
  return Object.fromEntries(kept.filter(([, v]) => typeof v !== "object" || v === null || Object.keys(v).length > 0));
}
