import type { AttackRange, CombatStat, DamageType, Id, SkillEffect, StatusEffectDefinition } from "../types";
import statusEffectsJson from "../../data/status-effects.json";
import { t } from "./strings";
import { ALL_DAMAGE_TYPES } from "./monsterRaces";

export const STATUS_EFFECTS = statusEffectsJson as unknown as StatusEffectDefinition[];

const positionOf = new Map<string, number>();

export function getStatusEffect(id: string): StatusEffectDefinition {
  const cached = STATUS_EFFECTS[positionOf.get(id) ?? -1];
  if (cached?.id === id) return cached;
  const position = STATUS_EFFECTS.findIndex((s) => s.id === id);
  if (position < 0) throw new Error(`Unknown status effect: ${id}`);
  positionOf.set(id, position);
  return STATUS_EFFECTS[position]!;
}

export function latestActiveStatus(actor: { activeStatusEffects: { statusEffectId: Id }[] }, carries: (def: StatusEffectDefinition) => boolean): StatusEffectDefinition | undefined {
  for (let i = actor.activeStatusEffects.length - 1; i >= 0; i--) {
    const def = getStatusEffect(actor.activeStatusEffects[i]!.statusEffectId);
    if (carries(def)) return def;
  }
  return undefined;
}

export function isInert(actor: { activeStatusEffects: { statusEffectId: Id }[] }): boolean {
  return latestActiveStatus(actor, (def) => def.inert === true) !== undefined;
}

const COMBAT_STATS: CombatStat[] = ["attack", "defense", "aggro", "speed", "accuracy", "magicPower", "maxHp"];

/** Checks the fields that name other data or carry a probability. */
export function validateStatusEffect(def: StatusEffectDefinition): void {
  if (def.durationGroup !== undefined && (typeof def.durationGroup !== "string" || !def.durationGroup.trim())) throw new Error(`${def.id} needs a non-empty durationGroup`);
  const where = `data/status-effects.json: status "${def.id}"`;
  if (def.inert !== undefined && typeof def.inert !== "boolean") throw new Error(`${where} inert must be a boolean`);
  if (def.forcesLoosely !== undefined && (def.forcesLoosely !== true || !def.forcesTargetOnSource)) throw new Error(`${where} forcesLoosely must be true, beside forcesTargetOnSource`);
  if (def.actsLast !== undefined && def.actsLast !== true) throw new Error(`${where} actsLast must be true or left out`);
  if (def.standsForOne !== undefined && def.standsForOne !== true) throw new Error(`${where} standsForOne is true or left out`);
  const knownStat = (stat: string) => COMBAT_STATS.includes(stat as CombatStat);
  if (def.shield) {
    const { amount, percent, stat } = def.shield;
    if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(percent) || percent < 0) throw new Error(`${where} shield amount and percent must be numbers from 0 up (has ${amount}, ${percent})`);
    if (!knownStat(stat)) throw new Error(`${where} shield names an unknown stat "${stat}"`);
    if (def.stackable) throw new Error(`${where} cannot be both a shield and stackable`);
    const blast = def.shield.onAbsorb;
    if (blast && ![blast.amount, blast.offenseMultiplierPercent].every((n) => Number.isFinite(n) && n >= 0)) throw new Error(`${where} shield blast needs non-negative damage and scaling`);
  }
  if (def.countsAs !== undefined) {
    if (def.countsAs === def.id) throw new Error(`${where} cannot count as itself`);
    getStatusEffect(def.countsAs);
  }
  if (def.blocksStatusId) getStatusEffect(def.blocksStatusId);
  for (const key of ["onTimeout", "onEnd"] as const) {
    const next = def[key];
    if (!next) continue;
    getStatusEffect(next.statusEffectId);
    if (next.statusEffectId === def.id || !Number.isInteger(next.durationTurns) || next.durationTurns < 1) {
      throw new Error(`${where} needs a different ${key} status and positive duration`);
    }
  }
  if (def.critChancePercent !== undefined && !Number.isFinite(def.critChancePercent)) throw new Error(`${where} critChancePercent must be a finite number (has ${def.critChancePercent})`);
  if (def.directDamagePercent !== undefined && !(def.directDamagePercent >= 0)) throw new Error(`${where} directDamagePercent must be a number from 0 up (has ${def.directDamagePercent})`);
  if (def.stepTrigger && !(def.stepTrigger.chance >= 0 && def.stepTrigger.chance <= 1)) {
    throw new Error(`${where} needs a stepTrigger "chance" between 0 and 1 (has ${def.stepTrigger.chance})`);
  }
  if (def.stepTrigger?.singleOnAnyAction !== undefined && typeof def.stepTrigger.singleOnAnyAction !== "boolean") throw new Error(`${where} singleOnAnyAction must be boolean`);
  if (def.stepTrigger?.statusEffectId) {
    getStatusEffect(def.stepTrigger.statusEffectId);
    if (!Number.isInteger(def.stepTrigger.statusDurationTurns) || def.stepTrigger.statusDurationTurns! < 1) throw new Error(`${where} stepTrigger needs a positive statusDurationTurns`);
  }
  const percent = (field: string, value: number | undefined) => {
    if (value !== undefined && !(value >= 0 && value <= 100)) throw new Error(`${where} needs a "${field}" between 0 and 100 (has ${value})`);
  };
  if (def.detonation && def.detonation.splashPercent === undefined) throw new Error(`${where} needs a detonation "splashPercent"`);
  if (def.stepTrigger && def.stepTrigger.splashPercent === undefined) throw new Error(`${where} needs a stepTrigger "splashPercent"`);
  percent("detonation.splashPercent", def.detonation?.splashPercent);
  percent("stepTrigger.splashPercent", def.stepTrigger?.splashPercent);
  percent("volleyFalloffPercent", def.volleyFalloffPercent);
  percent("healingReceivedReductionPercent", def.healingReceivedReductionPercent);
  if (def.resistsOutsiders) {
    percent("resistsOutsiders.percent", def.resistsOutsiders.percent);
    getStatusEffect(def.resistsOutsiders.statusEffectId);
  }
  for (const field of ["resistReductionPercent", "damageTakenByTypePercent"] as const) {
    for (const [type, value] of Object.entries(def[field] ?? {})) {
      if (!ALL_DAMAGE_TYPES.includes(type as DamageType) || !(Number.isFinite(value) && value >= 0)) {
        throw new Error(`${where} ${field} needs damage types with numbers from 0 up (has ${type}: ${value})`);
      }
    }
  }
}

for (const def of STATUS_EFFECTS) validateStatusEffect(def);

const RANK_NUMERAL: Record<Exclude<NonNullable<StatusEffectDefinition["rankLevel"]>, 0>, string> = { 2: "II", 3: "III", 4: "IV", 5: "V", 6: "VI" };

export function statusDisplayName(def: StatusEffectDefinition): string {
  return def.rankLevel ? `${def.name} ${RANK_NUMERAL[def.rankLevel]}` : def.name;
}

export function rankNumeral(level: number): string {
  return level === 1 ? "I" : RANK_NUMERAL[level as Exclude<NonNullable<StatusEffectDefinition["rankLevel"]>, 0>] ?? String(level);
}

/** A status's level within its `rankOf` family; the family's base status is level 1. */
export function rankLevelOf(def: StatusEffectDefinition): number {
  return def.rankLevel ?? 1;
}

export function statusFamilyOf(def: StatusEffectDefinition): string {
  return def.rankOf ?? def.id;
}

/** The member of `baseId`'s family at `level`, or undefined when the family has none. */
export function statusAtRankLevel(baseId: string, level: number, statuses: readonly StatusEffectDefinition[] = STATUS_EFFECTS): StatusEffectDefinition | undefined {
  return statuses.find((s) => statusFamilyOf(s) === baseId && rankLevelOf(s) === level);
}

/** A level a skill effect's `rankWeights` would roll must exist, and at least one must be possible, or the cast would fail mid-fight. */
export function assertRankWeights(where: string, effect: SkillEffect, statuses: readonly StatusEffectDefinition[] = STATUS_EFFECTS): void {
  const weights = effect.rankWeights;
  if (!weights) return;
  if (!weights.some((weight) => weight > 0)) throw new Error(`${where}: every level of "${effect.statusEffectId}" has a weight of 0`);
  weights.forEach((weight, index) => {
    if (weight > 0 && !statusAtRankLevel(effect.statusEffectId ?? "", index + 1, statuses)) {
      throw new Error(`${where}: weights level ${index + 1} of "${effect.statusEffectId}", which has no such level`);
    }
  });
}

export function statusSatisfiesRequirement(activeId: string, requiredId: string): boolean {
  if (activeId === requiredId) return true;
  const active = getStatusEffect(activeId);
  return active.rankOf === requiredId || active.countsAs === requiredId;
}

/** The stacks of a status on `actor` (none when it carries no stack count), plus one for each status there that `countsAs` it. */
export function heldStacks(actor: { activeStatusEffects: { statusEffectId: Id; stacks?: number }[] }, statusEffectId: Id): number {
  const own = actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)?.stacks ?? 0;
  return own + actor.activeStatusEffects.filter((s) => getStatusEffect(s.statusEffectId).countsAs === statusEffectId).length;
}

export const COMBAT_STAT_LABEL: Record<CombatStat, string> = {
  attack: t("resolver.statLabelAttack"),
  defense: t("resolver.statLabelDefense"),
  aggro: t("resolver.statLabelAggro"),
  speed: t("resolver.statLabelSpeed"),
  accuracy: t("resolver.statLabelAccuracy"),
  magicPower: t("resolver.statLabelMagicPower"),
  maxHp: t("resolver.statLabelMaxHp"),
};


// Not imported from items.ts: that would close an items -> statusEffects -> items cycle.
const signed = (amount: number): string => `${amount >= 0 ? "+" : ""}${amount}`;

/** `amount`/`minPercent` come from the casting skill effect; `applied` is what an active status already resolved per stat. */
export interface StatusMagnitude {
  amount?: number;
  minPercent?: number;
  applied?: Partial<Record<CombatStat, number>>;
  artifactDirectExposurePercent?: number;
}

function volleySuffix(def: StatusEffectDefinition, key: "item.effectBombVolley" | "item.effectMineVolley"): string {
  return def.volleyFalloffPercent ? t(key, { percent: def.volleyFalloffPercent }) : "";
}

/** A stat modifier is applied once and held until expiry, so its lines carry no "/turn". */
export function statusMechanicsParts(def: StatusEffectDefinition, magnitude?: StatusMagnitude): string[] {
  const parts: string[] = [];
  if (def.inert) parts.push(t("item.effectInert"));
  for (const e of def.perTurnEffects) {
    const flat = e.amount ?? 0;
    if (e.kind === "damage") {
      // The engine adds maxHpPercent of the bearer's max HP on top of the flat tick.
      parts.push(e.maxHpPercent ? t("item.effectPerTurnDamagePercent", { amount: flat, percent: e.maxHpPercent }) : t("item.effectPerTurnDamage", { amount: flat }));
    } else if (e.kind === "heal") {
      // A heal's maxHpPercent is a floor under the flat amount.
      if (e.offenseMultiplierPercent !== undefined) parts.push(t("item.effectPerTurnHealScaling", { amount: flat, percent: e.offenseMultiplierPercent }));
      else if (!e.maxHpPercent) parts.push(t("item.effectPerTurnHeal", { amount: flat }));
      else if (flat === 0) parts.push(t("item.effectPerTurnHealPercent", { percent: e.maxHpPercent }));
      else parts.push(t("item.effectPerTurnHealFloor", { amount: flat, percent: e.maxHpPercent }));
    } else if (e.kind === "modifyCombatStat" && e.combatStat) {
      const stat = COMBAT_STAT_LABEL[e.combatStat];
      const applied = magnitude?.applied?.[e.combatStat];
      const amount = applied ?? magnitude?.amount ?? flat;
      const floor = applied !== undefined ? 0 : magnitude?.minPercent ?? e.minPercent ?? 0;
      if (floor === 0) parts.push(t("item.effectStat", { amount: signed(amount), stat }));
      else if (amount === 0) parts.push(t("item.effectStatPercent", { percent: signed(floor), stat }));
      else parts.push(t("item.effectStatFloor", { amount: signed(amount), stat, percent: Math.abs(floor) }));
    }
  }
  if (def.onHitStatusEffectId) parts.push(t("item.effectOnHitRider", { status: statusDisplayName(getStatusEffect(def.onHitStatusEffectId)) }));
  if (def.onHitAoeDamage) {
    const aoe = def.onHitAoeDamage;
    const splash = t(aoe.isMagic ? "item.effectOnHitAoeMagic" : "item.effectOnHitAoeAttack", { amount: aoe.amount, percent: aoe.offenseMultiplierPercent ?? 100 });
    parts.push(aoe.ignoreDefensePercent ? `${splash}, ${t("item.effectOnHitAoeIgnoreDefense", { percent: aoe.ignoreDefensePercent })}` : splash);
  }
  if (def.accuracyPenaltyPercent) parts.push(t("item.effectAccuracyPenalty", { percent: def.accuracyPenaltyPercent }));
  if (def.vulnerableTo) {
    parts.push(t("item.effectVulnerable", { percent: Math.round((def.vulnerableTo.multiplier - 1) * 100), status: getStatusEffect(def.vulnerableTo.statusEffectId).name }));
  }
  if (def.stuns) parts.push(t("item.effectStuns"));
  if (def.removeOnDirectHit) parts.push(t("item.effectRemoveOnDirectHit"));
  if (def.outlastsChannelBreak) parts.push(t("item.effectOutlastsChannelBreak"));
  if (def.selfHarmOnAct) parts.push(t("item.effectSelfHarmOnAct", { chance: Math.round(def.selfHarmOnAct.chance * 100), amount: def.selfHarmOnAct.amount, percent: def.selfHarmOnAct.maxHpPercent }));
  // Only a status with a `breakBonus` ends when its bearer attacks (Stealthed); any other lasts its duration (Airborne).
  if (def.untargetable) parts.push(t(def.breakBonus ? "item.effectUntargetable" : "item.effectUntargetableTimed"));
  if (def.reflectDamagePercent) parts.push(t("item.effectReflect", { percent: def.reflectDamagePercent }));
  if (def.dodgePercent) parts.push(t("artifact.effectDodgeChance", { chance: def.dodgePercent }));
  if (def.critChancePercent) parts.push(t("item.effectCritChance", { percent: def.critChancePercent }));
  if (def.breakBonus?.basicAttackGuaranteedCrit) parts.push(t("item.effectBreakBonusCrit"));
  if (def.breakBonus?.skillDamageBonusPercent) parts.push(t("item.effectBreakBonusSkillPercent", { percent: def.breakBonus.skillDamageBonusPercent }));
  if (def.triggersOverwatch) {
    const chance = def.interruptChance;
    parts.push(chance === undefined ? t("item.effectOverwatch") : t("item.effectOverwatchChance", { percent: Math.round(chance * 100) }));
  }
  if (def.overwatchShot) parts.push(t("item.effectOverwatchShot", { amount: def.overwatchShot.amount, percent: def.overwatchShot.offenseMultiplierPercent }));
  if (def.counterAttack) {
    parts.push(t(def.counterAttack.target === "attacker" ? "item.effectCounterAttackAttacker" : "item.effectCounterAttack", { amount: def.counterAttack.amount, percent: def.counterAttack.offenseMultiplierPercent, max: def.counterAttack.maxCounters }));
  }
  if (def.blocksStatusId) parts.push(t("item.effectBlocksStatus", { status: statusDisplayName(getStatusEffect(def.blocksStatusId)) }));
  if (def.onEnd) parts.push(t("item.effectOnEnd", { status: statusDisplayName(getStatusEffect(def.onEnd.statusEffectId)), turns: def.onEnd.durationTurns }));
  if (def.onTimeout) parts.push(t("item.effectOnTimeout", { status: statusDisplayName(getStatusEffect(def.onTimeout.statusEffectId)), turns: def.onTimeout.durationTurns }));
  if (def.onMaxStacks) parts.push(t("item.effectOnMaxStacks", { max: def.maxStacks ?? 1, status: getStatusEffect(def.onMaxStacks.statusEffectId).name, turns: def.onMaxStacks.durationTurns }));
  if (def.basicAttackOverride) {
    const o = def.basicAttackOverride;
    parts.push(t("item.effectBasicAttackOverride", { name: o.name, amount: o.amount, percent: o.offenseMultiplierPercent, stat: o.isMagic ? "magic power" : "attack" }));
  }
  if (def.fearResistPercent) parts.push(t("item.effectFearResist", { percent: def.fearResistPercent }));
  if (def.debuffResistPercent) parts.push(t("item.effectDebuffResist", { percent: def.debuffResistPercent }));
  for (const [type, percent] of Object.entries(def.weakPercent ?? {})) if (percent) parts.push(t("item.effectWeakTo", { percent, type }));
  for (const [type, percent] of Object.entries(def.resistReductionPercent ?? {})) if (percent) parts.push(t("item.effectResistDown", { percent, type }));
  for (const [type, percent] of Object.entries(def.damageTakenByTypePercent ?? {})) if (percent) parts.push(t("item.effectWeakTo", { percent, type }));
  if (def.healingReceivedReductionPercent) parts.push(t("item.effectHealingReduced", { percent: def.healingReceivedReductionPercent }));
  if (def.endsWithChannel) parts.push(t("item.effectEndsWithChannel"));
  if (def.onActStatus) {
    parts.push(t("item.effectOnActStatus", { percent: Math.round(def.onActStatus.chance * 100), status: getStatusEffect(def.onActStatus.statusEffectId).name, turns: def.onActStatus.durationTurns }));
  }
  if (def.silences) parts.push(t("item.effectSilences"));
  if (def.eliteBossMaxTurns !== undefined) parts.push(t("item.effectEliteBossMaxTurns", { turns: def.eliteBossMaxTurns }));
  if (def.forcesTargetOnSource) parts.push(t("item.effectForcesTarget"));
  if (def.actsLast) parts.push(t("item.effectActsLast"));
  if (def.interceptsForSource) parts.push(t("item.effectIntercepts"));
  if (def.onLandedHitSourceStatus) parts.push(t(def.onLandedHitSourceStatus.durationTurns === 1 ? "item.effectLandedHitSourceStatusOne" : "item.effectLandedHitSourceStatus", { status: getStatusEffect(def.onLandedHitSourceStatus.statusEffectId).name, turns: def.onLandedHitSourceStatus.durationTurns }));
  if (def.redirectToAlliesChance) parts.push(t("item.effectRedirectToAllies", { percent: Math.round(def.redirectToAlliesChance * 100) }));
  if (def.targetPull) parts.push(t("item.effectTargetPull", { percent: Math.round(def.targetPull * 100) }));
  if (def.coinFlipAlwaysWins) parts.push(t("item.effectCoinFlipWin"));
  const exposure = magnitude?.artifactDirectExposurePercent ?? def.artifactDirectExposurePercent;
  if (exposure) parts.push(t("item.artifactDirectExposure", { percent: exposure }));
  if (def.directDamagePercent) parts.push(t("ability.effectDirectDamage", { percent: def.directDamagePercent }));
  if (def.damageTakenPercent) parts.push(t("item.effectDamageTaken", { percent: def.damageTakenPercent }));
  if (def.resistsOutsiders) parts.push(t("item.effectResistsOutsiders", { percent: def.resistsOutsiders.percent, status: getStatusEffect(def.resistsOutsiders.statusEffectId).name }));
  if (def.woundOnHit) {
    const w = def.woundOnHit;
    parts.push(t("item.effectWoundOnHit", { amount: w.amount, min: w.minMaxHpPercent, max: w.maxMaxHpPercent, type: w.damageType, hp: w.fullAtHpPercent }));
  }
  if (def.buffsAttackerOnHit) {
    const b = def.buffsAttackerOnHit;
    parts.push(t("item.effectBuffsAttackerOnHit", { percent: Math.round(b.chance * 100), status: getStatusEffect(b.statusEffectId).name, turns: b.durationTurns }));
  }
  if (def.debuffsAttackerOnHit) {
    parts.push(t("item.effectDebuffsAttacker", { status: def.debuffsAttackerOnHit.statusEffectIds.map((id) => getStatusEffect(id).name).join(", "), turns: def.debuffsAttackerOnHit.durationTurns }));
  }
  if (def.reviveHpPercent) parts.push(t("item.effectRevive", { percent: def.reviveHpPercent }));
  if (def.healOnHitPercent) parts.push(t("item.effectHealOnHit", { percent: def.healOnHitPercent }));
  if (def.channelSkillId) parts.push(t("item.effectChannel"));
  if (def.endsWithCombat) parts.push(t("item.effectEndsWithCombat"));
  if (def.uncleansable) parts.push(t("item.effectUncleansable"));
  if (def.detonation) {
    const d = def.detonation;
    parts.push(t("item.effectDetonation", { amount: d.amount, percent: d.offenseMultiplierPercent, splash: d.splashPercent, volley: volleySuffix(def, "item.effectBombVolley"), stat: d.isMagic ? "magic power" : "attack" }));
    if (d.statusEffectId) parts.push(t("item.effectDetonationStatus", { percent: Math.round((d.statusChance ?? 1) * 100), status: getStatusEffect(d.statusEffectId).name, turns: d.statusDurationTurns ?? 1 }));
  }
  if (def.stepTrigger) {
    const m = def.stepTrigger;
    parts.push(t("item.effectStepTrigger", { percent: Math.round(m.chance * 100), amount: m.primary.amount, primaryPercent: m.primary.offenseMultiplierPercent, splash: m.splashPercent, volley: volleySuffix(def, "item.effectMineVolley"), stat: m.isMagic ? "magic power" : "attack" }));
  }
  if (def.shield) {
    const { amount, percent, stat } = def.shield;
    const key = amount === 0 ? "item.effectShieldPercent" : percent === 0 ? "item.effectShieldFlat" : "item.effectShield";
    parts.push(t(key, { amount, percent, stat: COMBAT_STAT_LABEL[stat] }));
    const blast = def.shield.onAbsorb;
    if (blast) parts.push(t("item.effectDamage", { amount: `${blast.amount} + ${blast.offenseMultiplierPercent}% ${COMBAT_STAT_LABEL.attack}`, type: blast.damageType }));
  }
  if (def.restoresAfterAttack) parts.push(t("item.effectRestoresAfterAttack"));
  if (def.burstsOnSourceHit) parts.push(t("item.effectBurstsOnSourceHit"));
  if (def.stackable && (def.maxStacks ?? 1) > 1) parts.push(t("item.effectStacks", { max: def.maxStacks! }));
  if (def.stackable && def.perStackBonusPercent) parts.push(t("item.effectStackBonus", { percent: def.perStackBonusPercent }));
  return parts;
}

/** `test/items.test.ts` fails when a status has a field `statusMechanicsParts` neither shows nor knowingly ignores. */
export function formatStatusEffectMechanics(def: StatusEffectDefinition, magnitude?: StatusMagnitude): string {
  const parts = statusMechanicsParts(def, magnitude);
  return parts.length > 0 ? parts.join(", ") : t("item.effectNoPerTurn");
}
