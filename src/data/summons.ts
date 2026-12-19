import type { SummonArchetype, SkillDefinition, SummonCast } from "../types";
import summonsJson from "../../data/summons.json";
import { assertRankWeights, getStatusEffect } from "./statusEffects";
import { ATTACK_RANGES, BALANCE } from "./balanceConfig";

const DATA = summonsJson as unknown as { archetypes: SummonArchetype[]; skills: SkillDefinition[]; casts: SummonCast[] };

export const SUMMON_ARCHETYPES = DATA.archetypes;
export const SUMMON_SKILLS = DATA.skills;
export const SUMMON_CASTS = DATA.casts;

export function getSummonArchetype(id: string): SummonArchetype {
  const found = SUMMON_ARCHETYPES.find((s) => s.id === id);
  if (!found) throw new Error(`Unknown summon archetype: ${id}`);
  return found;
}

export function getSummonSkill(id: string): SkillDefinition {
  const found = SUMMON_SKILLS.find((s) => s.id === id);
  if (!found) throw new Error(`Unknown summon skill: ${id}`);
  return found;
}

export function getSummonCast(id: string): SummonCast {
  const found = SUMMON_CASTS.find((c) => c.id === id);
  if (!found) throw new Error(`Unknown summon cast: ${id}`);
  return found;
}

export function validateSummonCast(cast: SummonCast): void {
  if (cast.durationGroup !== undefined && (typeof cast.durationGroup !== "string" || !cast.durationGroup.trim())) throw new Error(`${cast.id} needs a non-empty durationGroup`);
  const where = `data/summons.json: cast "${cast.id}"`;
  for (const [field, value] of Object.entries({ coreCost: cast.coreCost, maxActivePerType: cast.maxActivePerType })) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1)) throw new Error(`${where} needs a positive integer "${field}"`);
  }
  if (cast.lifeTurns !== undefined && !(Number.isInteger(cast.lifeTurns) && cast.lifeTurns > 0)) {
    throw new Error(`${where} needs a positive integer "lifeTurns" (has ${cast.lifeTurns})`);
  }
  const triage = cast.healTriage;
  if (triage !== undefined) {
    const archetype = getSummonArchetype(cast.archetypeId);
    const isHeal = (id: string, target: SkillDefinition["target"]) => {
      if (!archetype.signatureSkillIds?.includes(id)) return false;
      const skill = getSummonSkill(id);
      return skill.target === target && skill.effects?.some((effect) => effect.kind === "heal");
    };
    if (!triage || ![1, 2, 3].includes(triage.fromRank) ||
      ![triage.criticalHpPercent, triage.groupMissingHpPercent].every((n) => Number.isFinite(n) && n > 0 && n < 100) ||
      triage.criticalHpPercent + triage.groupMissingHpPercent >= 100 ||
      !Number.isInteger(triage.groupMinAllies) || triage.groupMinAllies < 2 || triage.groupMinAllies > BALANCE.party.size ||
      !isHeal(triage.singleSkillId, "singleAlly") || !isHeal(triage.partySkillId, "allAllies")) {
      throw new Error(`${where} needs valid healTriage thresholds and single/party healing signature skills`);
    }
  }
  const target = cast.onDeath?.target;
  if (target !== undefined && target !== "all" && target !== "random") {
    throw new Error(`${where} has an onDeath "target" that is not "all" or "random" (has ${target})`);
  }
}

/** An action-weight key nothing resolves would silently leave the summon on basic attacks, so it must name a signature skill. */
export function assertSummonDataConsistent(archetypes: SummonArchetype[], casts: SummonCast[]): void {
  for (const archetype of archetypes) {
    if (typeof archetype.speed !== "number") {
      throw new Error(`data/summons.json: archetype "${archetype.id}" is missing a numeric "speed"`);
    }
    if (!/^[A-Z]{3}$/.test(archetype.abbr ?? "")) {
      throw new Error(`data/summons.json: archetype "${archetype.id}" needs a 3-letter uppercase "abbr"`);
    }
    if (!ATTACK_RANGES.includes(archetype.attackRange)) {
      throw new Error(`data/summons.json: archetype "${archetype.id}" needs an "attackRange" of ${ATTACK_RANGES.join(" or ")}`);
    }
    const declared = new Set(archetype.signatureSkillIds ?? []);
    for (const id of archetype.signatureSkillIds ?? []) getSummonSkill(id);
    if (archetype.targetLowestHp !== undefined && typeof archetype.targetLowestHp !== "boolean") throw new Error(`data/summons.json: "${archetype.id}" targetLowestHp must be boolean`);
    if (archetype.targetPull !== undefined && !(archetype.targetPull >= 0 && archetype.targetPull <= 1)) throw new Error(`data/summons.json: "${archetype.id}" targetPull must be between 0 and 1`);
    if (archetype.basicAttackOnHit) getStatusEffect(archetype.basicAttackOnHit.statusEffectId);
    for (const key of Object.keys(archetype.actionWeights ?? {})) {
      if (key !== "basicAttack" && !declared.has(key)) {
        throw new Error(`data/summons.json: "${archetype.id}" actionWeights key "${key}" is not in its signatureSkillIds`);
      }
    }
  }
  for (const cast of casts) {
    getSummonArchetype(cast.archetypeId);
    validateSummonCast(cast);
  }
  for (const skill of SUMMON_SKILLS) {
    const field = skill.fieldAfterCast;
    if (field && (!Number.isInteger(field.count) || field.count < 1 || !Number.isInteger(field.durationTurns) || field.durationTurns < 1 || !getStatusEffect(field.statusEffectId).stepTrigger)) throw new Error(`data/summons.json: skill "${skill.id}" needs a valid fieldAfterCast`);
    for (const effect of [...(skill.effects ?? []), ...(skill.ranks ?? []).flatMap((r) => r.effects ?? [])]) {
      assertRankWeights(`data/summons.json: skill "${skill.id}"`, effect);
    }
  }
}

assertSummonDataConsistent(SUMMON_ARCHETYPES, SUMMON_CASTS);
