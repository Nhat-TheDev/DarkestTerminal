import { CLASSES, getClass, getSkill, getEffectiveSkill } from "../../src/data/classes";
import { GROWTH_WEIGHTS } from "../../src/data/growthWeights";
import { MONSTER_ARCHETYPES, GUARD_ROOM_ARCHETYPES, getArchetype, spawnMonster, getMonsterSkill, MONSTER_SKILLS, MONSTER_TYPE_MULTIPLIER, archetypeGrowthWeights } from "../../src/data/monsters";
import { resolveRaceProfile } from "../../src/data/monsterRaces";
import {
  growthBonus,
  growthBonusForDepth,
  GROWTH_TIERS,
  classGrowthBonus,
  expCostForLevel,
  levelForTotalExp,
  monsterDepthBuffPercent,
  monsterGrowthBonus,
  MAX_LEVEL,
  ELITE_MULTIPLIER,
  BOSS_MULTIPLIER,
  EXP_REWARD_DEPTH_RATE,
  BOSS_FLOOR_INTERVAL,
  MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS,
  type GrowthStat,
} from "../../src/data/levelGrowth";
import { statsForLevel } from "../../src/engine/party";
import { gapHitChance } from "../../src/engine/damageMath";
import { mitigatedOffense, getFearTier, getFearAccuracyPenalty, getFearDamagePenalty, type FearTier } from "../../src/engine/resolver";
import { createFloor } from "../../src/data/floor";
import { Rng } from "../../src/engine/rng";
import { STATUS_EFFECTS, getStatusEffect } from "../../src/data/statusEffects";
import { BALANCE, TARGETING_FACTORS } from "../../src/data/balanceConfig";
import { t } from "../../src/data/strings";
import type { CharacterClass, MonsterArchetype, MonsterPhase, MonsterTier, SkillDefinition, SkillEffect } from "../../src/types";
import { SKILL_RULES } from "./skillRules";

const GROWTH_STATS: GrowthStat[] = ["attack", "defense", "maxHp", "maxMp", "magicPower"];

export function badInput(message: string): { error: string } {
  return { error: message };
}

function balancePointsRate(stat: GrowthStat): number {
  return growthBonus(stat, 2);
}

export function characterBalancePoints(base: { attack: number; defense: number; maxHp: number; maxMp: number; magicPower: number; speed: number; accuracy: number }): number {
  return (
    base.attack / balancePointsRate("attack") +
    base.defense / balancePointsRate("defense") +
    base.maxHp / balancePointsRate("maxHp") +
    base.maxMp / balancePointsRate("maxMp") +
    base.magicPower / balancePointsRate("magicPower") +
    base.speed / GROWTH_WEIGHTS.fixedStatRates.speed +
    base.accuracy / GROWTH_WEIGHTS.fixedStatRates.accuracy
  );
}

export function monsterBalancePoints(base: { attack: number; defense: number; hp: number; speed: number; accuracy: number }): number {
  return base.attack / balancePointsRate("attack") + base.defense / balancePointsRate("defense") + base.hp / balancePointsRate("maxHp") + base.speed / GROWTH_WEIGHTS.fixedStatRates.speed + base.accuracy / GROWTH_WEIGHTS.fixedStatRates.accuracy;
}

export function getCatalog() {
  return {
    classes: CLASSES.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      base: { attack: c.baseAttack, defense: c.baseDefense, maxHp: c.baseMaxHp, maxMp: c.baseMaxMp, magicPower: c.baseMagicPower, aggro: c.baseAggro, speed: c.baseSpeed, accuracy: c.baseAccuracy },
      growthWeights: GROWTH_WEIGHTS.classGrowthWeights[c.id]!,
      growthWeightTotal: Object.values(GROWTH_WEIGHTS.classGrowthWeights[c.id]!).reduce((a, b) => a + b, 0),
      skills: c.skills,
    })),
    monsters: MONSTER_ARCHETYPES.map((m) => ({
      id: m.id,
      name: m.name,
      roles: m.roles,
      finalBoss: m.finalBoss ?? false,
      powerTier: m.powerTier ?? null,
      aiPattern: m.aiPattern,
      monsterType: m.monsterType,
      base: { hp: m.baseHp, attack: m.baseAttack, defense: m.baseDefense, speed: m.baseSpeed, accuracy: m.baseAccuracy },
      expReward: m.expReward,
      isGuardCapable: GUARD_ROOM_ARCHETYPES.includes(m),
      actionWeights: m.actionWeights ?? null,
    })),
    monsterSkills: MONSTER_SKILLS,
    statusEffects: STATUS_EFFECTS,
    levelGrowth: {
      tiers: GROWTH_TIERS,
      maxLevel: MAX_LEVEL,
      balancePointRates: Object.fromEntries(GROWTH_STATS.map((stat) => [stat, balancePointsRate(stat)])),
      balancePointSpeedRate: GROWTH_WEIGHTS.fixedStatRates.speed,
      balancePointAccuracyRate: GROWTH_WEIGHTS.fixedStatRates.accuracy,
      eliteMultiplier: ELITE_MULTIPLIER,
      bossMultiplier: BOSS_MULTIPLIER,
      expRewardDepthRate: EXP_REWARD_DEPTH_RATE,
      bossFloorInterval: BOSS_FLOOR_INTERVAL,
      monsterTypeMultiplier: MONSTER_TYPE_MULTIPLIER,
    },
    balance: BALANCE,
    skillRules: SKILL_RULES,
    targetingFactors: TARGETING_FACTORS,
    fearTiers: ([1, 2, 3, 4] as FearTier[]).map((tier) => ({
      tier,
      name: t(`ui.fearTier${tier}`),
      accuracyPenaltyPercent: getFearAccuracyPenalty(tier) * 100,
      damagePenaltyPercent: getFearDamagePenalty(tier) * 100,
      loseControlChancePercent: tier === 4 ? BALANCE.combat.fearLoseControlChance * 100 : 0,
    })),
    expCurve: Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).map((level) => ({
      level,
      cumulativeExp: expCostForLevel(level),
    })),
  };
}

export interface CharacterComputation {
  classId: string;
  level: number;
  base: Record<GrowthStat, number>;
  growthBonusUnweighted: Record<GrowthStat, number>;
  growthBonusWeighted: Record<GrowthStat, number>;
  final: { maxHp: number; maxMp: number; attack: number; defense: number; magicPower: number; aggro: number; speed: number; accuracy: number };
  balancePoints: number;
  unlockedSkillIds: string[];
  skills: (SkillDefinition & { unlocked: boolean; rankInfo: { current: number; total: number; nextUnlockLevel: number | null } | null })[];
}

function rankInfoAt(skill: SkillDefinition, level: number): { current: number; total: number; nextUnlockLevel: number | null } | null {
  if (!skill.ranks || skill.ranks.length === 0) return null;
  const sorted = [...skill.ranks].sort((a, b) => a.rank - b.rank);
  let current = 0;
  let nextUnlockLevel: number | null = null;
  for (const r of sorted) {
    if (r.unlockLevel <= level) current = r.rank;
    else if (nextUnlockLevel === null) nextUnlockLevel = r.unlockLevel;
  }
  return { current, total: sorted.length, nextUnlockLevel };
}

export function computeCharacter(classId: string, level: number): CharacterComputation | { error: string } {
  let cls: CharacterClass;
  try {
    cls = getClass(classId);
  } catch {
    return badInput(`Unknown class id "${classId}".`);
  }
  if (!Number.isFinite(level) || level < 1 || level > MAX_LEVEL) return badInput(`level must be an integer in [1, ${MAX_LEVEL}].`);
  level = Math.round(level);

  const base: Record<GrowthStat, number> = {
    attack: cls.baseAttack,
    defense: cls.baseDefense,
    maxHp: cls.baseMaxHp,
    maxMp: cls.baseMaxMp,
    magicPower: cls.baseMagicPower,
  };
  const growthBonusUnweighted = Object.fromEntries(GROWTH_STATS.map((s) => [s, growthBonus(s, level)])) as Record<GrowthStat, number>;
  const gw = GROWTH_WEIGHTS.classGrowthWeights[cls.id]!;
  const growthBonusWeighted = Object.fromEntries(GROWTH_STATS.map((s) => [s, classGrowthBonus(s, level, gw)])) as Record<GrowthStat, number>;

  const stats = statsForLevel(cls, level);
  return {
    classId,
    level,
    base,
    growthBonusUnweighted,
    growthBonusWeighted,
    final: { maxHp: stats.maxHp, maxMp: stats.maxMp, attack: stats.attack, defense: stats.defense, magicPower: stats.magicPower, aggro: cls.baseAggro, speed: cls.baseSpeed, accuracy: cls.baseAccuracy },
    balancePoints: characterBalancePoints({ ...base, speed: cls.baseSpeed, accuracy: cls.baseAccuracy }),
    unlockedSkillIds: stats.unlockedSkillIds,
    skills: cls.skills.map((s) => {
      const unlocked = stats.unlockedSkillIds.includes(s.id);
      const effective = unlocked ? getEffectiveSkill(s, level) : s;
      return { ...effective, id: s.id, name: s.name, unlocked, rankInfo: unlocked ? rankInfoAt(s, level) : null };
    }),
  };
}

export interface MonsterComputation {
  archetypeId: string;
  depth: number;
  tier: MonsterTier;
  base: { hp: number; attack: number; defense: number; speed: number; accuracy: number };
  balancePoints: number;
  growthBonus: { maxHp: number; attack: number; defense: number };
  /** Added to `base` before tier, depth buff and race scale the total. */
  growthBonusWeighted: { maxHp: number; attack: number; defense: number };
  monsterType: MonsterArchetype["monsterType"];
  growthWeights: { maxHp: number; attack: number; defense: number };
  multiplier: { maxHp: number; attack: number; defense: number; exp: number } | null;
  /** Applied after growth/type/tier, per stat via depthBuffStatCoefficients; 0 before the first bracket floor. */
  depthBuffPercent: number;
  depthBuffStatCoefficients: { maxHp: number; attack: number; defense: number };
  /** The last multiplier spawnMonster applies, after type/tier/depth buff. */
  raceStatBuffPercent: { maxHp: number; attack: number; defense: number };
  final: { hp: number; maxHp: number; attack: number; defense: number; speed: number; accuracy: number; expReward: number };
  isBossFloor: boolean;
  skillKit: {
    basicAttack: { amount: number };
    /** Skills at any tier; one is reachable at this tier only if `actionWeights` lists it. */
    skills: SkillDefinition[];
  };
  actionWeights: MonsterArchetype["actionWeights"] extends infer T ? (T extends object ? T[keyof T] : never) : never | null;
  /** The phases of this tier, in the order they are entered. */
  phases: MonsterPhase[];
  /** Boss tier only: the telegraph its meter releases. */
  bossTelegraph: MonsterArchetype["bossTelegraph"] | null;
}

export function computeMonster(archetypeId: string, depth: number, tier: MonsterTier): MonsterComputation | { error: string } {
  let archetype: MonsterArchetype;
  try {
    archetype = getArchetype(archetypeId);
  } catch {
    return badInput(`Unknown monster archetype id "${archetypeId}".`);
  }
  if (!Number.isFinite(depth) || depth < 1) return badInput("depth must be an integer >= 1.");
  depth = Math.round(depth);
  if (tier !== "normal" && tier !== "elite" && tier !== "boss") return badInput('tier must be "normal", "elite", or "boss".');
  if (!archetype.actionWeights?.[tier]) {
    return badInput(`"${archetypeId}" has no actionWeights for tier "${tier}" — it never acts at that tier.`);
  }

  const monster = spawnMonster(archetypeId, depth, tier === "normal" ? undefined : { tier });
  const multiplier = tier === "elite" ? ELITE_MULTIPLIER : tier === "boss" ? BOSS_MULTIPLIER : null;
  const race = resolveRaceProfile(archetype.race, archetype.subRace, archetype.traitIds ?? []);
  const growthWeights = archetypeGrowthWeights(archetype);

  return {
    archetypeId,
    depth,
    tier,
    base: { hp: archetype.baseHp, attack: archetype.baseAttack, defense: archetype.baseDefense, speed: archetype.baseSpeed, accuracy: archetype.baseAccuracy },
    balancePoints: monsterBalancePoints({ attack: archetype.baseAttack, defense: archetype.baseDefense, hp: archetype.baseHp, speed: archetype.baseSpeed, accuracy: archetype.baseAccuracy }),
    growthBonus: { maxHp: growthBonusForDepth("maxHp", depth), attack: growthBonusForDepth("attack", depth), defense: growthBonusForDepth("defense", depth) },
    growthBonusWeighted: {
      maxHp: monsterGrowthBonus("maxHp", depth, growthWeights.maxHp),
      attack: monsterGrowthBonus("attack", depth, growthWeights.attack),
      defense: monsterGrowthBonus("defense", depth, growthWeights.defense),
    },
    monsterType: archetype.monsterType,
    growthWeights,
    multiplier,
    depthBuffPercent: monsterDepthBuffPercent(depth),
    depthBuffStatCoefficients: MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS,
    raceStatBuffPercent: { maxHp: race.statBuff.maxHpPercent, attack: race.statBuff.attackPercent, defense: race.statBuff.defensePercent },
    final: { hp: monster.hp, maxHp: monster.maxHp, attack: monster.attack, defense: monster.defense, speed: monster.speed, accuracy: archetype.baseAccuracy, expReward: monster.expReward },
    isBossFloor: depth % BOSS_FLOOR_INTERVAL === 0,
    skillKit: {
      basicAttack: { amount: 0 },
      skills: archetype.skillIds.map(getMonsterSkill),
    },
    actionWeights: (archetype.actionWeights?.[tier] as never) ?? null,
    /** The phases this tier enters, in order: each one's weights replace the tier's table once HP falls below its threshold. */
    phases: (archetype.phases ?? []).filter((p) => p.tier === tier),
    bossTelegraph: tier === "boss" ? (archetype.bossTelegraph ?? null) : null,
  };
}

export interface DamageBreakdown {
  offense: number;
  defense: number;
  effectiveDefense: number;
  amount: number;
  mitigatedOffense: number;
  unmitigatedTotal: number;
  defenseReductionPercent: number;
  rawTotal: number;
  fearDamageMultiplier: number;
  finalDamage: number;
  /** Range of a single hit under damage variance, not an average. */
  finalDamageMin: number;
  finalDamageMax: number;
  percentOfTargetMaxHp: number | null;
  hitsToKill: number | null;
  hitChancePercent: number | null;
  expectedDamage: number | null;
}

export function computeDamage(opts: {
  floorDepth?: number;
  offense: number;
  defense: number;
  amount: number;
  ignoreDefensePercent?: number;
  fearTier?: FearTier;
  sourceIsCharacter?: boolean;
  targetMaxHp?: number;
  /** With `targetSpeed`, the speed gap the hit rolls against; without both, the gap is 0. */
  accuracy?: number;
  targetSpeed?: number;
  alwaysHits?: boolean;
}): DamageBreakdown | { error: string } {
  if (opts.floorDepth !== undefined && (!Number.isSafeInteger(opts.floorDepth) || opts.floorDepth < 1)) return badInput("Floor must be a positive integer.");
  const { offense, defense, amount } = opts;
  if (![offense, defense, amount].every(Number.isFinite)) return badInput("offense, defense, and amount must be numbers.");
  const ignoreDefensePercent = opts.ignoreDefensePercent ?? 0;
  const effectiveDefense = defense * (1 - ignoreDefensePercent / 100);
  const mo = mitigatedOffense(offense, effectiveDefense, opts.floorDepth);
  const fearTier = opts.fearTier ?? 1;
  const sourceIsCharacter = opts.sourceIsCharacter ?? true;
  const fearDamageMultiplier = sourceIsCharacter ? 1 - getFearDamagePenalty(fearTier) : 1;
  const rawTotal = (amount + mo) * fearDamageMultiplier;
  const finalDamage = Math.max(1, Math.round(rawTotal));
  const variance = BALANCE.combat.damageVariancePercent / 100;
  const finalDamageMin = Math.max(1, Math.floor(rawTotal * (1 - variance)));
  const finalDamageMax = Math.max(1, Math.ceil(rawTotal * (1 + variance)));
  const unmitigatedTotal = (amount + offense) * fearDamageMultiplier;
  const defenseReductionPercent = unmitigatedTotal > 0 ? Math.max(0, (1 - rawTotal / unmitigatedTotal) * 100) : 0;
  const gap = opts.accuracy !== undefined && opts.targetSpeed !== undefined ? opts.targetSpeed - opts.accuracy : 0;
  const fearHitMultiplier = sourceIsCharacter ? 1 - getFearAccuracyPenalty(fearTier) : 1;
  const hitChancePercent = opts.alwaysHits ? 100 : gapHitChance(gap) * fearHitMultiplier * 100;
  const targetMaxHp = opts.targetMaxHp;

  return {
    offense,
    defense,
    effectiveDefense,
    amount,
    mitigatedOffense: mo,
    unmitigatedTotal: Number(unmitigatedTotal.toFixed(2)),
    defenseReductionPercent: Number(defenseReductionPercent.toFixed(1)),
    rawTotal,
    fearDamageMultiplier,
    finalDamage,
    finalDamageMin,
    finalDamageMax,
    percentOfTargetMaxHp: targetMaxHp ? Number(((finalDamage / targetMaxHp) * 100).toFixed(1)) : null,
    hitsToKill: targetMaxHp ? Math.ceil(targetMaxHp / finalDamage) : null,
    hitChancePercent,
    expectedDamage: Number((finalDamage * (hitChancePercent / 100)).toFixed(1)),
  };
}

function effectsOf(skill: SkillDefinition): SkillEffect[] {
  return (skill.effects ?? []).filter((e) => e.appliesToRelation !== "ally");
}

export interface SkillDamagePreview {
  skillId: string;
  skillName: string;
  target: string;
  perEffect: (DamageBreakdown & { effectAmount: number; effectChancePercent: number | null; hitCount: number; hitCountRange?: { min: number; max: number }; extraHitChance?: number; target: string; appliesStatusEffectId?: string })[];
  /** Self-targeting damage, resolved against the caster; kept out of `perEffect` and the totals. */
  selfEffects: { effectAmount: number; finalDamage: number; percentOfCasterMaxHp: number | null; killsSelf: boolean | null }[];
  totalUnmitigatedDamage: number;
  totalFinalDamage: number;
  totalExpectedDamage: number;
}

export function previewSkillDamage(
  skill: SkillDefinition,
  source: { attack: number; magicPower?: number; maxHp?: number; accuracy?: number },
  target: { defense: number; maxHp?: number; speed?: number },
  fearTier: FearTier,
  sourceIsCharacter: boolean,
  floorDepth = 1
): SkillDamagePreview {
  const offenseOf = (e: SkillEffect) => (e.scalesWithAttackAndMagic ? source.attack + (source.magicPower ?? 0) : skill.isMagic ? (source.magicPower ?? 0) : source.attack);
  const allDamageEffects = effectsOf(skill).filter((e) => e.kind === "damage");
  // Mirrors hasOwnPopulation (src/engine/combatCast.ts): a "self" effect on a non-self skill hits only the caster.
  const selfDamageEffects = allDamageEffects.filter((e) => e.target === "self" && e.target !== skill.target);
  const damageEffects = allDamageEffects.filter((e) => !(e.target === "self" && e.target !== skill.target));
  const perEffect = damageEffects.map((e) => {
    const offense = offenseOf(e) * ((e.offenseMultiplierPercent ?? 100) / 100);
    const breakdown = computeDamage({
      floorDepth,
      offense,
      defense: target.defense,
      amount: e.amount ?? 0,
      ignoreDefensePercent: e.ignoreDefensePercent,
      fearTier,
      sourceIsCharacter,
      targetMaxHp: target.maxHp,
      accuracy: source.accuracy,
      targetSpeed: target.speed,
      alwaysHits: skill.isUltimate || skill.alwaysHits,
    });
    if ("error" in breakdown) throw new Error(breakdown.error);
    return { ...breakdown, effectAmount: e.amount ?? 0, effectChancePercent: e.chance !== undefined ? e.chance * 100 : null, hitCount: e.hitCount ?? (e.hitCountRange ? (e.hitCountRange.min + e.hitCountRange.max) / 2 : 1), ...(e.hitCountRange ? { hitCountRange: e.hitCountRange } : {}), ...(e.extraHitChance ? { extraHitChance: e.extraHitChance } : {}), target: e.target ?? "primary" };
  });
  const selfEffects = selfDamageEffects.map((e) => {
    // Like resolveSkillEffect's isSelfTick: flat `amount`, no mitigation. Race resist/weak is not modeled.
    const finalDamage = Math.max(1, Math.round(e.amount ?? 0));
    return {
      effectAmount: e.amount ?? 0,
      finalDamage,
      percentOfCasterMaxHp: source.maxHp ? Number(((finalDamage / source.maxHp) * 100).toFixed(1)) : null,
      killsSelf: source.maxHp !== undefined ? finalDamage >= source.maxHp : null,
    };
  });
  return {
    skillId: skill.id,
    skillName: skill.name,
    target: skill.target,
    perEffect,
    selfEffects,
    totalUnmitigatedDamage: perEffect.reduce((sum, e) => sum + e.unmitigatedTotal * e.hitCount * (1 + (e.extraHitChance ?? 0)) * (e.effectChancePercent !== null ? e.effectChancePercent / 100 : 1), 0),
    totalFinalDamage: perEffect.reduce((sum, e) => sum + e.finalDamage * e.hitCount * (1 + (e.extraHitChance ?? 0)) * (e.effectChancePercent !== null ? e.effectChancePercent / 100 : 1), 0),
    totalExpectedDamage: perEffect.reduce((sum, e) => sum + (e.expectedDamage ?? 0) * e.hitCount * (1 + (e.extraHitChance ?? 0)) * (e.effectChancePercent !== null ? e.effectChancePercent / 100 : 1), 0),
  };
}

const BASIC_ATTACK_SKILL: SkillDefinition = { id: "basic-attack", name: "Basic Attack", description: "The free, unassigned slot-0 attack every character/monster has.", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 0 }], slot: 0, unlockLevel: 1 };

export function findSkillById(skillId: string): SkillDefinition | undefined {
  if (skillId === "basic-attack") return BASIC_ATTACK_SKILL;
  try {
    return getSkill(skillId);
  } catch {
    // not a class skill — fall through
  }
  try {
    return getMonsterSkill(skillId);
  } catch {
    return undefined;
  }
}

export function computeSkillPreview(opts: {
  skillId: string;
  sourceAttack: number;
  sourceMagicPower?: number;
  /** Only used by self-targeting effects; omitted, their caster-hp fields are null. */
  sourceMaxHp?: number;
  sourceAccuracy?: number;
  targetDefense: number;
  targetMaxHp?: number;
  targetSpeed?: number;
  fearTier?: FearTier;
  sourceIsCharacter?: boolean;
  characterLevel?: number;
  floorDepth?: number;
}): SkillDamagePreview | { error: string } {
  if (opts.floorDepth !== undefined && (!Number.isSafeInteger(opts.floorDepth) || opts.floorDepth < 1)) return badInput("Floor must be a positive integer.");
  let skill = findSkillById(opts.skillId);
  if (!skill) return badInput(`Unknown skill id "${opts.skillId}".`);
  if (!Number.isFinite(opts.sourceAttack) || !Number.isFinite(opts.targetDefense)) return badInput("sourceAttack and targetDefense must be numbers.");
  if ((opts.sourceIsCharacter ?? true) && opts.characterLevel !== undefined && Number.isFinite(opts.characterLevel)) {
    skill = getEffectiveSkill(skill, opts.characterLevel);
  }
  return previewSkillDamage(
    skill,
    { attack: opts.sourceAttack, magicPower: opts.sourceMagicPower, maxHp: opts.sourceMaxHp, accuracy: opts.sourceAccuracy },
    { defense: opts.targetDefense, maxHp: opts.targetMaxHp, speed: opts.targetSpeed },
    opts.fearTier ?? 1,
    opts.sourceIsCharacter ?? true,
    opts.floorDepth
  );
}

export function computeMatchup(opts: { classId: string; level: number; archetypeId: string; depth: number; tier: MonsterTier; fearTier?: FearTier }) {
  const character = computeCharacter(opts.classId, opts.level);
  if ("error" in character) return character;
  const monster = computeMonster(opts.archetypeId, opts.depth, opts.tier);
  if ("error" in monster) return monster;
  const fearTier = opts.fearTier ?? 1;

  const characterOffense = { attack: character.final.attack, magicPower: character.final.magicPower, maxHp: character.final.maxHp, accuracy: character.final.accuracy };
  const monsterTarget = { defense: monster.final.defense, maxHp: monster.final.maxHp, speed: monster.final.speed };
  const outgoing = character.skills
    .filter((s) => s.unlocked && effectsOf(s).some((e) => e.kind === "damage") && (s.target === "singleEnemy" || s.target === "allEnemies" || s.target === "singleAllyOrEnemy" || s.target === "allAlliesAndEnemies"))
    .map((s) => previewSkillDamage(s, characterOffense, monsterTarget, fearTier, true, opts.depth));

  const monsterOffense = { attack: monster.final.attack, maxHp: monster.final.maxHp, accuracy: monster.final.accuracy };
  const characterTarget = { defense: character.final.defense, maxHp: character.final.maxHp, speed: character.final.speed };
  const incoming: (SkillDamagePreview & { actionWeightPercent: number | null })[] = [];

  const weights = monster.actionWeights as Partial<Record<string, number>> | null;
  const weightTotal = weights ? Object.values(weights).reduce((a: number, b) => a + (b ?? 0), 0) : 0;
  const weightPercent = (key: string) => (weights && weightTotal > 0 ? ((weights[key] ?? 0) / weightTotal) * 100 : null);

  incoming.push({ ...previewSkillDamage(BASIC_ATTACK_SKILL, monsterOffense, characterTarget, fearTier, false, opts.depth), actionWeightPercent: weightPercent("basicAttack") });
  for (const skill of monster.skillKit.skills) {
    if (!weights || weights[skill.id] === undefined) continue;
    incoming.push({ ...previewSkillDamage(skill, monsterOffense, characterTarget, fearTier, false, opts.depth), actionWeightPercent: weightPercent(skill.id) });
  }

  const rollingActions = incoming.filter((a) => a.actionWeightPercent !== null && a.actionWeightPercent > 0);
  const expectedDamagePerRoundFromRolling = rollingActions.reduce((sum, a) => sum + a.totalExpectedDamage * ((a.actionWeightPercent ?? 0) / 100), 0);

  return {
    character,
    monster,
    outgoing,
    incoming,
    expectedDamagePerRoundFromRolling: Number(expectedDamagePerRoundFromRolling.toFixed(1)),
  };
}

export interface LevelByDepthRow {
  depth: number;
  isBossFloor: boolean;
  avgPartyExp: number;
  avgLevel: number;
  minLevel: number;
  maxLevel: number;
}

const LEVEL_BY_DEPTH_SEED_STRIDE = 104729;

export function levelByDepthFloorSeed(seed: number): number {
  return seed * LEVEL_BY_DEPTH_SEED_STRIDE + 7;
}

/** Walks one random entry-to-end path per floor from floor 1 and averages the cumulative exp over `seeds` seeds. */
export function simulateLevelByDepth(seeds: number, maxDepth: number): LevelByDepthRow[] {
  if (!Number.isFinite(seeds) || seeds < 1 || seeds > 500) throw new Error("seeds must be an integer in [1, 500].");
  if (!Number.isFinite(maxDepth) || maxDepth < 1 || maxDepth > 500) throw new Error("maxDepth must be an integer in [1, 500].");
  seeds = Math.round(seeds);
  maxDepth = Math.round(maxDepth);

  const expBySeed: number[][] = [];
  for (let seed = 0; seed < seeds; seed++) {
    const rng = new Rng(levelByDepthFloorSeed(seed));
    const pathRng = new Rng(seed * LEVEL_BY_DEPTH_SEED_STRIDE + 13);
    let exp = 0;
    const perDepth: number[] = [];
    for (let depth = 1; depth <= maxDepth; depth++) {
      const { floor, monsters } = createFloor(rng, depth);
      const roomsById = new Map(floor.rooms.map((r) => [r.id, r]));
      const expById = new Map(monsters.map((m) => [m.id, m.expReward]));
      let room = roomsById.get(floor.entryRoomId);
      while (room) {
        for (const id of room.monsterIds) exp += expById.get(id) ?? 0;
        room = room.connectedRoomIds.length > 0 ? roomsById.get(pathRng.pick(room.connectedRoomIds)) : undefined;
      }
      perDepth.push(exp);
    }
    expBySeed.push(perDepth);
  }

  const rows: LevelByDepthRow[] = [];
  for (let i = 0; i < maxDepth; i++) {
    const expAtDepth = expBySeed.map((row) => row[i]!);
    const levelsAtDepth = expAtDepth.map((exp) => levelForTotalExp(exp));
    const avgExp = expAtDepth.reduce((a, b) => a + b, 0) / seeds;
    rows.push({
      depth: i + 1,
      isBossFloor: (i + 1) % BOSS_FLOOR_INTERVAL === 0,
      avgPartyExp: Math.round(avgExp),
      avgLevel: levelForTotalExp(avgExp),
      minLevel: Math.min(...levelsAtDepth),
      maxLevel: Math.max(...levelsAtDepth),
    });
  }
  return rows;
}
