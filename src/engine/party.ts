import type { ActiveBoon, ActiveStatusEffect, BoonStat, Character, CharacterClass, CharacterForm, CombatStat, GameState, Id } from "../types";
import { classGrowthBonus, levelForTotalExp } from "../data/levelGrowth";
import { getClass, passiveRankDef } from "../data/classes";
import { getReligion, religionOf } from "../data/religions";
import { getArtifact, getArtifactAtGrade } from "../data/artifacts";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { artifactStatBoostSum, curseAggroBoostSum } from "./artifacts";
import { abilityWidenedStatBoost } from "./abilityEffects";
import { createArtifactInstance, findEquippedArtifact } from "./artifactInstances";
import { applyExhaustedMultiplier } from "./survival";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { GROWTH_WEIGHTS } from "../data/growthWeights";

export const MAX_EQUIPPED_ARTIFACTS = BALANCE.party.maxEquippedArtifacts;

/** What the worn form and every status add to the stat. Sums the stored `appliedAmounts` (what `expireStatusEffect` will undo); the JSON `amount` is only a fallback for entries saved without them. */
export function activeStatusCombatStatSum(actor: { activeStatusEffects: ActiveStatusEffect[]; form?: CharacterForm }, stat: CombatStat): number {
  let sum = (actor.form?.shape.statAmounts[stat] ?? 0) + (actor.form?.overlay?.statAmounts[stat] ?? 0);
  for (const active of actor.activeStatusEffects) {
    const applied = active.appliedAmounts?.[stat];
    if (applied !== undefined) {
      sum += applied;
      continue;
    }
    for (const e of getStatusEffect(active.statusEffectId).perTurnEffects) {
      if (e.kind === "modifyCombatStat" && e.combatStat === stat) sum += e.amount ?? 0;
    }
  }
  return sum;
}

export interface PartyActionError {
  reason: string;
}

export const INITIAL_SURVIVAL_STATS = {
  fear: BALANCE.survival.initialFear,
};

interface LevelStats {
  maxHp: number;
  maxMp: number;
  attack: number;
  defense: number;
  magicPower: number;
  unlockedSkillIds: string[];
}

/** Before any Artifact/Ability/status/Exhausted modifier: what an Ability's percentage scaling is measured against. */
export function characterBaseStats(character: Character): LevelStats {
  return statsForLevel(getClass(character.classId), character.level);
}

export function statsForLevel(cls: CharacterClass, level: number): LevelStats {
  const gw = GROWTH_WEIGHTS.classGrowthWeights[cls.id]!;
  return {
    maxHp: cls.baseMaxHp + classGrowthBonus("maxHp", level, gw),
    maxMp: cls.baseMaxMp + classGrowthBonus("maxMp", level, gw),
    attack: cls.baseAttack + classGrowthBonus("attack", level, gw),
    defense: cls.baseDefense + classGrowthBonus("defense", level, gw),
    magicPower: cls.baseMagicPower + classGrowthBonus("magicPower", level, gw),
    unlockedSkillIds: cls.skills.filter((s) => s.unlockLevel <= level).map((s) => s.id),
  };
}

export function createCharacter(id: string, name: string, cls: CharacterClass, level = 1): Character {
  const stats = statsForLevel(cls, level);
  return {
    id,
    name,
    classId: cls.id,
    level,
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    mp: stats.maxMp,
    maxMp: stats.maxMp,
    attack: stats.attack,
    defense: stats.defense,
    magicPower: stats.magicPower,
    aggro: cls.baseAggro,
    speed: cls.baseSpeed,
    accuracy: cls.baseAccuracy,
    survival: { ...INITIAL_SURVIVAL_STATS },
    unlockedSkillIds: stats.unlockedSkillIds,
    activeStatusEffects: [],
    isAlive: true,
    usesRemainingThisCombat: {},
    cooldownsRemaining: {},
    equippedArtifacts: [],
    equippedAbilityId: null,
  };
}

export type CharacterStat = "maxHp" | "maxMp" | "attack" | "defense" | "magicPower" | "speed" | "accuracy" | "aggro";

/** `total` is the sum of the parts; `base` is already scaled down while Exhausted. */
export interface StatBreakdown {
  base: number;
  isExhausted: boolean;
  artifact: number;
  ability: number;
  passive: number;
  boon: number;
  status: number;
  total: number;
}

const BOON_STAT_GROUP: Partial<Record<CharacterStat, BoonStat>> = { attack: "offense", magicPower: "offense", defense: "defense", speed: "speed" };

export function boonMatches(character: Character, boon: ActiveBoon): boolean {
  return religionOf(character).id === boon.religionId;
}

function boonStatPercent(character: Character, stat: CharacterStat, boon: ActiveBoon | null): number {
  const group = BOON_STAT_GROUP[stat];
  if (!group || !boon) return 0;
  const config = BALANCE.temple.boon;
  const matching = boonMatches(character, boon);
  if (getReligion(boon.religionId).boon.emphasis === group) {
    return matching ? config.matchingEmphasisPercent : config.emphasisPercent;
  }
  return matching ? config.matchingStatPercent : config.statPercent;
}

/** Exhausted scales the base of every stat but maxHp/maxMp. Knight's passive multiplies maxHp/defense after
 *  equipment, then the floor's boon; status deltas come last and flat, the way the resolver applies and undoes them. */
export function characterStatBreakdown(character: Character, satiety: number, boon: ActiveBoon | null): Record<CharacterStat, StatBreakdown> {
  const cls = getClass(character.classId);
  const base = statsForLevel(cls, character.level);
  const reference: Record<CharacterStat, number> = { ...base, speed: cls.baseSpeed, accuracy: cls.baseAccuracy, aggro: cls.baseAggro };
  const boost = artifactStatBoostSum(character, { ...base, speed: cls.baseSpeed });
  for (const { artifactId, grade } of character.equippedArtifacts) {
    for (const rule of getArtifactAtGrade(artifactId, grade).rules ?? []) {
      const op = rule.operations[0];
      if (op?.kind !== "statsAtSatiety" || satiety >= op.threshold) continue;
      boost.attack += Math.round(base.attack * op.attackPercent / 100);
      boost.magicPower += Math.round(base.magicPower * op.magicPowerPercent / 100);
      boost.defense -= Math.round(base.defense * op.defensePenaltyPercent / 100);
    }
  }
  const passiveRank = passiveRankDef(cls.passiveSkill, character.level);
  const passivePercent: Partial<Record<CharacterStat, number>> = {
    maxHp: passiveRank?.maxHpPercent ?? 0,
    defense: passiveRank?.defensePercent ?? 0,
  };
  const isExhausted = applyExhaustedMultiplier(100, satiety) !== 100;

  const build = (stat: CharacterStat): StatBreakdown => {
    const scalesWithExhausted = stat !== "maxHp" && stat !== "maxMp";
    const statBase = scalesWithExhausted ? applyExhaustedMultiplier(reference[stat], satiety) : reference[stat];
    const ability = stat === "accuracy" ? 0 : abilityWidenedStatBoost(character, stat, reference[stat]);
    const artifact = stat === "aggro" ? curseAggroBoostSum(character) : boost[stat];
    const beforePassive = statBase + artifact + ability;
    const percent = passivePercent[stat] ?? 0;
    const passive = percent ? Math.round(beforePassive * (1 + percent / 100)) - beforePassive : 0;
    const beforeBoon = beforePassive + passive;
    const boonPercent = boonStatPercent(character, stat, boon);
    const boonDelta = boonPercent ? Math.round(beforeBoon * (1 + boonPercent / 100)) - beforeBoon : 0;
    const status = stat === "maxMp" ? 0 : activeStatusCombatStatSum(character, stat);
    return { base: statBase, isExhausted: scalesWithExhausted && isExhausted, artifact, ability, passive, boon: boonDelta, status, total: beforeBoon + boonDelta + status };
  };
  return {
    maxHp: build("maxHp"),
    maxMp: build("maxMp"),
    attack: build("attack"),
    defense: build("defense"),
    magicPower: build("magicPower"),
    speed: build("speed"),
    accuracy: build("accuracy"),
    aggro: build("aggro"),
  };
}

export function recomputeCharacterStats(character: Character, satiety: number, boon: ActiveBoon | null): void {
  character.activeStatusEffects = character.activeStatusEffects.filter((status) => !status.requiresArtifactId
    || character.equippedArtifacts.some((instance) => instance.artifactId === status.requiresArtifactId));
  const stats = characterStatBreakdown(character, satiety, boon);
  character.maxHp = stats.maxHp.total;
  character.maxMp = stats.maxMp.total;
  character.attack = stats.attack.total;
  character.defense = stats.defense.total;
  character.magicPower = stats.magicPower.total;
  character.speed = stats.speed.total;
  character.accuracy = stats.accuracy.total;
  character.aggro = stats.aggro.total;
  character.hp = Math.min(character.hp, character.maxHp);
  character.mp = Math.min(character.mp, character.maxMp);
}

/** Call whenever `GameState.satiety` or `GameState.boon` changes: both are party-wide. */
export function recomputeAllPartyStats(state: GameState): void {
  for (const c of state.party) recomputeCharacterStats(c, state.satiety, state.boon);
}

/** Permanent: there is no pool to return it to. */
export function removeArtifactFromCharacter(state: GameState, characterId: Id, instanceId: string): PartyActionError | null {
  const character = state.party.find((c) => c.id === characterId);
  if (!character) return { reason: t("errors.characterNotFound") };
  const idx = character.equippedArtifacts.findIndex((artifact) => artifact.instanceId === instanceId);
  if (idx === -1) return { reason: t("errors.artifactNotEquippedOnCharacter") };

  character.equippedArtifacts.splice(idx, 1);
  recomputeCharacterStats(character, state.satiety, state.boon);
  return null;
}

/** With `returnInstanceId` the two Artifacts trade places; without it the taker needs an empty slot. */
export function exchangeArtifact(state: GameState, instanceId: string, toCharacterId: Id, returnInstanceId?: string): PartyActionError | null {
  const equipped = findEquippedArtifact(state, instanceId);
  if (!equipped) return { reason: t("errors.artifactNotOwned") };
  const { owner: giver, instance: given } = equipped;
  const taker = state.party.find((c) => c.id === toCharacterId);
  if (!taker) return { reason: t("errors.characterNotFound") };
  if (taker === giver) return { reason: t("errors.sameWearer") };
  if (!giver.isAlive || !taker.isAlive) return { reason: t("errors.needLivingCharacter") };
  if (getArtifact(given.artifactId).isCursed) return { reason: t("errors.cursedStays") };
  const givenIndex = giver.equippedArtifacts.indexOf(given);

  if (returnInstanceId) {
    const returnIndex = taker.equippedArtifacts.findIndex((artifact) => artifact.instanceId === returnInstanceId);
    const returned = taker.equippedArtifacts[returnIndex];
    if (!returned) return { reason: t("errors.artifactNotEquippedOnCharacter") };
    if (getArtifact(returned.artifactId).isCursed) return { reason: t("errors.cursedStays") };
    giver.equippedArtifacts[givenIndex] = returned;
    taker.equippedArtifacts[returnIndex] = given;
  } else if (taker.equippedArtifacts.length >= MAX_EQUIPPED_ARTIFACTS) {
    return taker.equippedArtifacts.every((artifact) => getArtifact(artifact.artifactId).isCursed)
      ? { reason: t("errors.nothingToGiveBack", { hero: taker.name }) }
      : { reason: t("errors.needUnequipFirst") };
  } else {
    giver.equippedArtifacts.splice(givenIndex, 1);
    taker.equippedArtifacts.push(given);
  }

  recomputeCharacterStats(giver, state.satiety, state.boon);
  recomputeCharacterStats(taker, state.satiety, state.boon);
  return null;
}

export function grantArtifact(state: GameState, artifactId: Id, forceEquip = false): void {
  state.pendingArtifactDecision = { artifact: createArtifactInstance(state, artifactId), forceEquip: forceEquip || getArtifact(artifactId).isCursed === true };
}

/** Decisions resolve one at a time, so Gambling Den's second jackpot artifact waits until this one is done. */
function chainNextGrantIfAny(state: GameState): void {
  const artifact = state.secondJackpotArtifact;
  if (!artifact) return;
  state.secondJackpotArtifact = null;
  state.pendingArtifactDecision = { artifact, forceEquip: getArtifact(artifact.artifactId).isCursed === true };
}

export function discardPendingArtifact(state: GameState): PartyActionError | null {
  const pending = state.pendingArtifactDecision;
  if (!pending) return { reason: t("errors.noPendingArtifactDecision") };
  if (pending.forceEquip) return { reason: t("errors.cannotDiscardForced") };
  state.message = t("game.artifactDiscarded", { artifact: getArtifact(pending.artifact.artifactId).name });
  state.pendingArtifactDecision = null;
  chainNextGrantIfAny(state);
  return null;
}

export function resolveArtifactEquip(state: GameState, characterId: Id, replaceInstanceId?: string): PartyActionError | null {
  const pending = state.pendingArtifactDecision;
  if (!pending) return { reason: t("errors.noPendingArtifactDecision") };
  const character = state.party.find((c) => c.id === characterId);
  if (!character) return { reason: t("errors.characterNotFound") };
  if (!character.isAlive) return { reason: t("errors.needLivingCharacter") };

  let replacedName: string | null = null;
  if (character.equippedArtifacts.length >= MAX_EQUIPPED_ARTIFACTS) {
    if (!replaceInstanceId) return { reason: t("errors.needUnequipFirst") };
    const index = character.equippedArtifacts.findIndex((artifact) => artifact.instanceId === replaceInstanceId);
    const replaced = character.equippedArtifacts[index];
    if (!replaced) return { reason: t("errors.artifactNotEquippedOnCharacter") };
    const definition = getArtifact(replaced.artifactId);
    if (definition.isCursed) return { reason: t("errors.artifactIsCursed") };
    replacedName = definition.name;
    character.equippedArtifacts.splice(index, 1);
  }

  character.equippedArtifacts.push(pending.artifact);
  recomputeCharacterStats(character, state.satiety, state.boon);
  const artifactName = getArtifact(pending.artifact.artifactId).name;
  state.message = replacedName
    ? t("game.artifactReplaced", { character: character.name, old: replacedName, artifact: artifactName })
    : t("game.artifactEquippedOn", { character: character.name, artifact: artifactName });
  state.pendingArtifactDecision = null;
  chainNextGrantIfAny(state);
  return null;
}

export function applyPartyExp(state: GameState, gained: number): void {
  state.partyExp += gained;
  const newLevel = levelForTotalExp(state.partyExp);
  for (const character of state.party) {
    if (character.level === newLevel) continue;
    const cls = getClass(character.classId);
    const stats = statsForLevel(cls, newLevel);
    character.level = newLevel;
    character.unlockedSkillIds = stats.unlockedSkillIds;
    recomputeCharacterStats(character, state.satiety, state.boon);
    if (character.isAlive) {
      if (!isInert(character)) character.hp = character.maxHp;
      character.mp = character.maxMp;
    }
  }
}
