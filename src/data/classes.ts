import type { Character, CharacterClass, CharacterForm, CombatRole, FormDefinition, Id, SkillDefinition, SkillEffect, SkillRankDefinition, PassiveSkillDefinition, PassiveRankDefinition, StatusEffectDefinition } from "../types";
import classesJson from "../../data/classes.json";
import abilitiesJson from "../../data/abilities.json";
import { STATUS_EFFECTS, assertRankWeights } from "./statusEffects";
import { FORMS, formStrikeOf, formTrait, wornForms } from "./forms";
import { SUMMON_CASTS } from "./summons";
import { ATTACK_RANGES } from "./balanceConfig";

/** The JSON keeps a ranked skill's base numbers only in rank 1; copying them up lets every reader treat it as a plain `SkillDefinition`. */
function normalizeRankedSkill(skill: SkillDefinition): SkillDefinition {
  const rank1 = skill.ranks?.find((r) => r.rank === 1);
  if (!rank1) return skill;
  return { ...skill, mpCost: rank1.mpCost, unlockLevel: rank1.unlockLevel, effects: rank1.effects };
}

export const CLASSES = classesJson as unknown as CharacterClass[];

/** The basic attack (slot 0), 5 class skills (slots 1-5) and the ultimate (slot 6). */
export const SKILLS_PER_CLASS = 7;

/** The character's active form (an overlay before the shape beneath), else the class's `defaultFormId`; undefined for a class without forms. */
export function activeFormId(actor: { form?: CharacterForm; classId?: Id }): Id | undefined {
  return wornForms(actor)[0]?.id ?? (actor.classId === undefined ? undefined : getClass(actor.classId).defaultFormId);
}

/** The current-rank `formBonuses` entry of the owner's own passive for its active form, or the shape beneath when an overlay has none. */
export function passiveFormBonus(actor: { form?: CharacterForm; classId?: Id; level?: number }): NonNullable<PassiveRankDefinition["formBonuses"]>[number] | undefined {
  if (actor.classId === undefined || actor.level === undefined) return undefined;
  const bonuses = ownPassiveRank({ classId: actor.classId, level: actor.level })?.formBonuses;
  if (!bonuses) return undefined;
  for (const id of actor.form ? wornForms(actor).map((form) => form.id) : [getClass(actor.classId).defaultFormId]) {
    const bonus = bonuses.find((b) => b.formId === id);
    if (bonus) return bonus;
  }
  return undefined;
}

export function effectiveCombatRole(actor: { form?: CharacterForm; classId: Id }): CombatRole {
  return formTrait(actor, "combatRole") ?? getClass(actor.classId).combatRole;
}

/** Whether `skill` shows and can be queued in `formId`: a skill with no `forms` is in every form. */
export function skillInForm(skill: { forms?: Id[] }, formId: Id | undefined): boolean {
  return !skill.forms || (formId !== undefined && skill.forms.includes(formId));
}

function validateFormEffect(skillId: Id, effect: SkillEffect, statuses: readonly StatusEffectDefinition[]): void {
  const where = `data/classes.json: skill "${skillId}" ${effect.kind}`;
  const checkForm = (id: Id | undefined, kind: FormDefinition["kind"]) => {
    const form = FORMS.find((f) => f.id === id);
    if (!form) throw new Error(`${where} names an unknown formId "${id}"`);
    if (form.kind !== kind) throw new Error(`${where} formId "${id}" must be a form of kind ${kind} (is ${form.kind})`);
  };
  if (effect.kind === "overlayForm") {
    checkForm(effect.formId, "overlay");
    if (!Number.isInteger(effect.durationTurns) || effect.durationTurns! <= 0) throw new Error(`${where} needs a positive integer durationTurns (has ${effect.durationTurns})`);
    return;
  }
  if (!effect.formChoices?.length) throw new Error(`${where} needs a non-empty "formChoices"`);
  for (const choice of effect.formChoices) {
    checkForm(choice.formId, "shape");
    if (!statuses.some((s) => s.id === choice.buffStatusId)) throw new Error(`${where} names an unknown buffStatusId "${choice.buffStatusId}"`);
    if (!Number.isInteger(choice.buffDurationTurns) || choice.buffDurationTurns <= 0) throw new Error(`${where} needs a positive integer buffDurationTurns (has ${choice.buffDurationTurns})`);
  }
}

function validateFormSkills(cls: CharacterClass): void {
  const where = `data/classes.json: class "${cls.id}"`;
  if (FORMS.find((form) => form.id === cls.defaultFormId)?.kind !== "shape") throw new Error(`${where} needs a "defaultFormId" that is a shape in data/forms.json (has ${cls.defaultFormId})`);
  const known = new Set(FORMS.map((form) => form.id));
  const classForms = new Set(cls.defaultFormId ? [cls.defaultFormId] : []);
  for (const skill of cls.skills) {
    if (!Number.isInteger(skill.slot) || skill.slot < 0 || skill.slot > SKILLS_PER_CLASS - 1) {
      throw new Error(`${where} skill "${skill.id}" needs a slot from 0 to ${SKILLS_PER_CLASS - 1} (has ${skill.slot})`);
    }
    for (const form of skill.forms ?? []) {
      if (!known.has(form)) throw new Error(`${where} skill "${skill.id}" names an unknown form "${form}"`);
      classForms.add(form);
    }
  }
  const slotZero = cls.skills.filter((s) => s.slot === 0);
  if (slotZero.length !== 1 || slotZero[0]!.forms) throw new Error(`${where} must have exactly one slot 0 skill, and it must not declare forms`);
  for (const form of classForms) {
    const taken = new Set<number>();
    for (const skill of cls.skills.filter((s) => skillInForm(s, form))) {
      if (taken.has(skill.slot)) throw new Error(`${where} has two skills in slot ${skill.slot} in form "${form}"`);
      taken.add(skill.slot);
    }
  }
  const schedule = (skill: SkillDefinition) => JSON.stringify([skill.unlockLevel, (skill.ranks ?? []).map((r) => r.unlockLevel)]);
  for (const skill of cls.skills) {
    const first = cls.skills.find((s) => s.slot === skill.slot)!;
    if (schedule(skill) !== schedule(first)) throw new Error(`${where} skills "${first.id}" and "${skill.id}" share slot ${skill.slot} and must share their unlockLevel and rank unlockLevels`);
  }
}

export function validatePassiveStatusIds(classId: string, passive: PassiveSkillDefinition, statuses: readonly StatusEffectDefinition[] = STATUS_EFFECTS): void {
  const check = (where: string, field: string, ids: Id[]) => {
    for (const id of ids) {
      if (!statuses.some((s) => s.id === id)) throw new Error(`data/classes.json: class "${classId}"'s passive ${where} names an unknown ${field} "${id}"`);
    }
  };
  for (const rank of passive.ranks) {
    check(`rank ${rank.rank}`, "thresholdStatusEffectId", rank.thresholdStatusEffectId ? [rank.thresholdStatusEffectId] : []);
    check(`rank ${rank.rank}`, "onHitStatusEffectId", rank.onHitStatusEffectId ? [rank.onHitStatusEffectId] : []);
  }
  check("skill", "requiresTargetStatusId", passive.requiresTargetStatusId ? [passive.requiresTargetStatusId] : []);
  check("skill", "debuffPool", passive.debuffPool ?? []);
  check("skill", "stackBurst.statusEffectId", passive.stackBurst ? [passive.stackBurst.statusEffectId] : []);
  check("skill", "growthSwapStatusIds", Object.values(passive.growthSwapStatusIds ?? {}).flatMap((ids) => [ids.up, ids.down]));
  if (passive.cloneSummonCastId !== undefined && !SUMMON_CASTS.some((c) => c.id === passive.cloneSummonCastId)) {
    throw new Error(`data/classes.json: class "${classId}"'s passive names an unknown cloneSummonCastId "${passive.cloneSummonCastId}"`);
  }
}

function validatePassiveFormBonuses(cls: CharacterClass): void {
  const known = new Set(FORMS.map((form) => form.id));
  for (const rank of cls.passiveSkill.ranks) {
    const where = `data/classes.json: class "${cls.id}"'s passive rank ${rank.rank} formBonuses`;
    for (const bonus of rank.formBonuses ?? []) {
      if (!known.has(bonus.formId)) throw new Error(`${where} names an unknown form "${bonus.formId}"`);
      if (typeof bonus.name !== "string" || bonus.name === "") throw new Error(`${where} entry "${bonus.formId}" needs a non-empty name`);
      const percents = [bonus.maxHpPercent, bonus.healBoostPercent, bonus.critChancePercent];
      for (const percent of percents) {
        if (percent !== undefined && !(Number.isFinite(percent) && percent >= 0)) throw new Error(`${where} entry "${bonus.formId}" needs percents of 0 or more (has ${percent})`);
      }
      if (percents.every((p) => p === undefined)) throw new Error(`${where} entry "${bonus.formId}" needs at least one bonus`);
    }
  }
}

const COMBAT_ROLES: CombatRole[] = ["attack", "magic", "guard"];

export function validateClass(cls: CharacterClass, statuses: readonly StatusEffectDefinition[] = STATUS_EFFECTS): void {
  if (!COMBAT_ROLES.includes(cls.combatRole)) {
    throw new Error(`data/classes.json: class "${cls.id}" needs a "combatRole" of ${COMBAT_ROLES.join(", ")}`);
  }
  const hasForms = cls.skills.some((s) => s.forms);
  if (!hasForms && cls.skills.length !== SKILLS_PER_CLASS) {
    throw new Error(`data/classes.json: class "${cls.id}" must have exactly ${SKILLS_PER_CLASS} skills (has ${cls.skills.length})`);
  }
  for (const id of cls.recommendedAbilityIds ?? []) {
    if (!abilitiesJson.some((a) => a.id === id)) throw new Error(`data/classes.json: class "${cls.id}" recommends an unknown ability "${id}"`);
  }
  cls.recommendedAbilityIds ??= [];
  if (!ATTACK_RANGES.includes(cls.attackRange)) {
    throw new Error(`data/classes.json: class "${cls.id}" needs an "attackRange" of ${ATTACK_RANGES.join(" or ")}`);
  }
  if (!/^[A-Z]{2}$/.test(cls.style?.abbr ?? "") || !/^#[0-9a-f]{6}$/i.test(cls.style?.color ?? "")) {
    throw new Error(`data/classes.json: class "${cls.id}" needs a "style" with a 2-letter uppercase "abbr" and a "#rrggbb" "color"`);
  }
  cls.skills = cls.skills.map(normalizeRankedSkill);
  if (hasForms || cls.defaultFormId !== undefined) validateFormSkills(cls);
  for (const skill of cls.skills) {
    for (const effect of [...(skill.effects ?? []), ...(skill.ranks ?? []).flatMap((r) => r.effects ?? []), ...(skill.upgradeEffects ?? [])]) {
      const where = `data/classes.json: skill "${skill.id}"`;
      assertRankWeights(where, effect, statuses);
      if (effect.hitCount !== undefined || effect.onHitStatus !== undefined) {
        const status = effect.onHitStatus;
        if (effect.kind !== "damage" || (effect.hitCount !== undefined && (!Number.isInteger(effect.hitCount) || effect.hitCount < 1 || effect.hitCountRange !== undefined)) ||
          (status !== undefined && (!statuses.some((s) => s.id === status.statusEffectId) || !Number.isFinite(status.chance) || status.chance < 0 || status.chance > 1 || !Number.isInteger(status.durationTurns) || status.durationTurns < 1))) {
          throw new Error(`${where}: hitCount must be a positive integer without hitCountRange, and onHitStatus must be valid on damage`);
        }
      }
      if (effect.healOnApply !== undefined) {
        const status = statuses.find((s) => s.id === effect.statusEffectId);
        if (typeof effect.healOnApply !== "boolean" || effect.kind !== "applyStatusEffect" || !status || effect.statusByTargetRole || effect.rankWeights
          || status.harmful || (status.tickCategory && status.tickCategory !== "dot")
          || !status.perTurnEffects.length || status.perTurnEffects.some((e) => e.kind !== "heal")) {
          throw new Error(`${where}: healOnApply must be a boolean on applyStatusEffect with an explicit heal-over-time status`);
        }
      }
      for (const id of effect.summonCastIds ?? []) {
        if (!SUMMON_CASTS.some((c) => c.id === id)) throw new Error(`data/classes.json: skill "${skill.id}" names an unknown summonCastIds cast "${id}"`);
      }
      if (effect.kind === "shiftForm" || effect.kind === "overlayForm") validateFormEffect(skill.id, effect, statuses);
      if (effect.kind === "placeFieldStatus") {
        const status = statuses.find((s) => s.id === effect.statusEffectId);
        if (!status?.stepTrigger) throw new Error(`data/classes.json: skill "${skill.id}" lays "${effect.statusEffectId}" on the field, which needs a status with a stepTrigger`);
      }
      for (const id of Object.values(effect.statusByTargetRole ?? {})) {
        if (!statuses.some((s) => s.id === id)) throw new Error(`data/classes.json: skill "${skill.id}" names an unknown statusByTargetRole status "${id}"`);
      }
    }
  }

  const passiveRanks = cls.passiveSkill.ranks.map((r) => r.rank);
  if (passiveRanks.length !== 3 || ![1, 2, 3].every((rank) => passiveRanks.includes(rank as 1 | 2 | 3))) {
    throw new Error(`data/classes.json: class "${cls.id}"'s passiveSkill must have exactly ranks 1, 2, and 3 (has ${JSON.stringify(passiveRanks)})`);
  }
  validatePassiveStatusIds(cls.id, cls.passiveSkill, statuses);
  validatePassiveFormBonuses(cls);
  const tokens = cls.passiveSkill.rankTokens;
  if (tokens) {
    const def = statuses.find((s) => s.id === tokens.statusEffectId);
    if (!def) throw new Error(`data/classes.json: class "${cls.id}"'s passive rankTokens names an unknown status "${tokens.statusEffectId}"`);
    if (!def.stackable) throw new Error(`data/classes.json: class "${cls.id}"'s passive rankTokens status "${tokens.statusEffectId}" must be stackable`);
    for (const [field, value] of Object.entries({ gainOnBasicAttackHit: tokens.gainOnBasicAttackHit, gainPerRound: tokens.gainPerRound, gainOnKill: tokens.gainOnKill ?? 0 })) {
      if (!Number.isInteger(value) || value < 0) throw new Error(`data/classes.json: class "${cls.id}"'s rankTokens.${field} must be a non-negative integer`);
    }
    if (tokens.persistsBetweenCombats !== undefined && typeof tokens.persistsBetweenCombats !== "boolean") throw new Error(`data/classes.json: class "${cls.id}"'s rankTokens.persistsBetweenCombats must be a boolean`);
    if (tokens.persistsBetweenCombats && def.endsWithCombat) throw new Error(`data/classes.json: class "${cls.id}"'s persistent rankTokens status must not end with combat`);
    if (tokens.upgradeCostsBySlot !== undefined && (!Array.isArray(tokens.upgradeCostsBySlot) || tokens.upgradeCostsBySlot.length !== SKILLS_PER_CLASS || !tokens.upgradeCostsBySlot.every((n) => Number.isInteger(n) && n > 0))) throw new Error(`data/classes.json: class "${cls.id}" needs a positive upgrade cost for every slot`);
  }
  for (const rank of cls.passiveSkill.ranks) {
    const chance = rank.bonusRankTokenChancePercent;
    if (chance !== undefined && (!tokens || !Number.isFinite(chance) || chance < 0 || chance > 100)) throw new Error(`data/classes.json: class "${cls.id}"'s bonusRankTokenChancePercent needs rankTokens and a percent from 0 to 100`);
    if (rank.rankTokenCostReduction !== undefined && (!tokens || !Number.isInteger(rank.rankTokenCostReduction) || rank.rankTokenCostReduction < 0)) throw new Error(`data/classes.json: class "${cls.id}" needs a non-negative rankTokenCostReduction and rankTokens`);
    if (rank.maxSummonCores !== undefined && (!Number.isInteger(rank.maxSummonCores) || rank.maxSummonCores < 0)) throw new Error(`data/classes.json: class "${cls.id}" needs non-negative maxSummonCores`);
    const save = rank.deathSave;
    if (save !== undefined && (!save || !Number.isFinite(save.hpPercent) || save.hpPercent <= 0 || save.hpPercent > 100 || !Number.isInteger(save.stunTurns) || save.stunTurns < 1 || !statuses.some((s) => s.id === save.stunStatusId && s.stuns))) throw new Error(`data/classes.json: class "${cls.id}" needs a valid deathSave heal and stun`);
  }
  const { procRolls } = cls.passiveSkill;
  if (procRolls !== undefined && (!Number.isInteger(procRolls) || procRolls < 1)) {
    throw new Error(`data/classes.json: class "${cls.id}"'s passive "procRolls" must be a positive integer (has ${procRolls})`);
  }
  const resource = cls.passiveSkill.partyResource;
  if (resource) {
    const where = `data/classes.json: class "${cls.id}"'s passive partyResource`;
    if (!(resource.start >= 0 && resource.max >= resource.start)) throw new Error(`${where} needs 0 <= start <= max`);
    if (!(resource.fearPerPoint > 0)) throw new Error(`${where} needs a positive fearPerPoint`);
    if (!(resource.absorbedFearPercent >= 0 && resource.absorbedFearPercent <= 100)) throw new Error(`${where} needs an absorbedFearPercent between 0 and 100`);
  }
}

if (CLASSES.length === 0) throw new Error("data/classes.json: no classes defined");
for (const cls of CLASSES) validateClass(cls);

export function getClass(id: string): CharacterClass {
  const cls = CLASSES.find((c) => c.id === id);
  if (!cls) throw new Error(`Unknown class: ${id}`);
  return cls;
}

export function getSkill(id: string): SkillDefinition {
  for (const cls of CLASSES) {
    const found = cls.skills.find((s) => s.id === id);
    if (found) return found;
  }
  throw new Error(`Unknown skill: ${id}`);
}

export function getEffectiveSkill(skill: SkillDefinition, level: number): SkillDefinition {
  if (!skill.ranks || skill.ranks.length === 0) return skill;
  let effective: SkillRankDefinition | undefined;
  for (const r of skill.ranks) {
    if (r.unlockLevel <= level && (!effective || r.rank > effective.rank)) effective = r;
  }
  if (!effective) return skill;
  return {
    ...skill,
    mpCost: effective.mpCost,
    effects: effective.effects,
  };
}

/** The skill at an explicit rank, clamped to the ranks it has: the highest at or below `rank`, else the lowest. */
export function skillAtRank(skill: SkillDefinition, rank: number): SkillDefinition {
  const ranks = skill.ranks ?? [];
  if (ranks.length === 0) return skill;
  const chosen = ranks.filter((r) => r.rank <= rank).reduce<SkillRankDefinition | undefined>((best, r) => (!best || r.rank > best.rank ? r : best), undefined) ?? ranks.reduce((lowest, r) => (r.rank < lowest.rank ? r : lowest));
  return { ...skill, mpCost: chosen.mpCost, effects: chosen.effects };
}

export interface UpgradedSkill {
  skill: SkillDefinition;
  rank: number;
  overchargePercent: number;
}

export function rankTokenCost(actor: Character, skill: SkillDefinition): number {
  return rankTokenCostAtRank(getClass(actor.classId).passiveSkill, ownPassiveRank(actor), skill.slot);
}

export function rankTokenCostAtRank(passive: PassiveSkillDefinition, rank: PassiveRankDefinition | null, slot: number): number {
  const base = passive.rankTokens?.upgradeCostsBySlot?.[slot] ?? 1;
  return Math.max(1, base - (slot === 0 ? 0 : rank?.rankTokenCostReduction ?? 0));
}

export function basicAttackUpgrade(actor: Character): NonNullable<FormDefinition["basicAttack"]>["upgrade"] | undefined {
  return formStrikeOf(actor)?.upgrade ?? undefined;
}

/** One rank above the actor's own at its normal MP cost; use authored upgrade effects or overcharge at the top rank. */
export function upgradedSkill(actor: Character, skill: SkillDefinition): UpgradedSkill {
  const normal = getEffectiveSkill(skill, actor.level);
  const basicUpgrade = skill.slot === 0 ? basicAttackUpgrade(actor) : undefined;
  if (basicUpgrade) {
    const strike = formStrikeOf(actor)!;
    return {
      skill: {
        ...normal,
        name: strike.name,
        isMagic: strike.isMagic,
        cooldownTurns: basicUpgrade.cooldownTurns,
        effects: [{ kind: "damage", animation: normal.effects?.find((e) => e.kind === "damage")?.animation, amount: basicUpgrade.amount, offenseMultiplierPercent: basicUpgrade.offenseMultiplierPercent, damageType: strike.damageType }],
      },
      rank: 1,
      overchargePercent: 0,
    };
  }
  const current = effectiveSkillRank(skill, actor.level) || 1;
  const top = Math.max(1, ...(skill.ranks ?? []).map((r) => r.rank));
  if (current >= top && skill.upgradeEffects) return { skill: { ...normal, effects: skill.upgradeEffects }, rank: current + 1, overchargePercent: 0 };
  if (current >= top) return { skill: normal, rank: current, overchargePercent: getClass(actor.classId).passiveSkill.rankTokens?.overchargePercent ?? 0 };
  return { skill: { ...skillAtRank(skill, current + 1), mpCost: normal.mpCost }, rank: current + 1, overchargePercent: 0 };
}

export function effectiveSkillRank(skill: SkillDefinition, level: number): number {
  let rank = 0;
  for (const r of skill.ranks ?? []) {
    if (r.unlockLevel <= level && r.rank > rank) rank = r.rank;
  }
  return rank;
}

export function getUnlockedPassiveRank(passive: PassiveSkillDefinition, level: number): 0 | 1 | 2 | 3 {
  let rank: 0 | 1 | 2 | 3 = 0;
  for (const r of passive.ranks) {
    if (r.unlockLevel <= level && r.rank > rank) rank = r.rank;
  }
  return rank;
}

export function passiveRankDef(passive: PassiveSkillDefinition, level: number): PassiveRankDefinition | null {
  const rank = getUnlockedPassiveRank(passive, level);
  if (rank === 0) return null;
  return passive.ranks.find((r) => r.rank === rank) ?? null;
}

/** The unlocked rank of the character's own class passive; a mechanic reads its field, so any class declaring the field gets it. */
export function ownPassiveRank(character: { classId: Id; level: number }): PassiveRankDefinition | null {
  return passiveRankDef(getClass(character.classId).passiveSkill, character.level);
}
