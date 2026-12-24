import type { Character, CharacterClass, CharacterForm, CombatRole, FormDefinition, Id, SkillDefinition, SkillEffect, SkillRankDefinition, PassiveSkillDefinition, PassiveRankDefinition, StatusEffectDefinition, PartyResourceDefinition } from "../types";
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
    check(`rank ${rank.rank}`, "shareAttackerStatusId", rank.shareAttackerStatusId ? [rank.shareAttackerStatusId] : []);
    check(`rank ${rank.rank}`, "exposureStatusEffectId", rank.exposureStatusEffectId ? [rank.exposureStatusEffectId] : []);
  }
  check("skill", "requiresTargetStatusId", passive.requiresTargetStatusId ? [passive.requiresTargetStatusId] : []);
  check("skill", "woundGraceSources.statusEffectId", passive.woundGraceSources ? [passive.woundGraceSources.statusEffectId] : []);
  check("skill", "debuffPool", passive.debuffPool ?? []);
  check("skill", "swiftVenom.statusEffectId", passive.swiftVenom ? [passive.swiftVenom.statusEffectId] : []);
  check("skill", "stackBurst.statusEffectId", passive.stackBurst ? [passive.stackBurst.statusEffectId] : []);
  check("skill", "faceStatusIds", Object.values(passive.faceStatusIds ?? {}).flatMap((ids) => [ids.up, ids.down]));
  if (passive.cloneSummonCastId !== undefined && !SUMMON_CASTS.some((c) => c.id === passive.cloneSummonCastId)) {
    throw new Error(`data/classes.json: class "${classId}"'s passive names an unknown cloneSummonCastId "${passive.cloneSummonCastId}"`);
  }
}

export function validatePassiveProtection(cls: CharacterClass): void {
  const { damageShare, fearReduction, woundGraceSources, ranks } = cls.passiveSkill;
  const where = `data/classes.json: class "${cls.id}"'s passive`;
  const percent = (n: unknown) => typeof n === "number" && n >= 0 && n <= 100;
  const count = (n: unknown) => Number.isInteger(n) && (n as number) > 0;
  if (damageShare && !(percent(damageShare.allyBelowHpPercent) && percent(damageShare.fullAtHpPercent) && damageShare.fullAtHpPercent < damageShare.allyBelowHpPercent && count(damageShare.perRound))) throw new Error(`${where} damageShare is invalid`);
  if (fearReduction && !(percent(fearReduction.fullAtHpPercent) && fearReduction.fullAtHpPercent < 100)) throw new Error(`${where} fearReduction is invalid`);
  for (const grant of woundGraceSources?.grants ?? []) {
    if (!cls.skills.some((s) => s.id === grant.skillId)) throw new Error(`${where} woundGraceSources names an unknown skill "${grant.skillId}"`);
    if (!["target", "weakest", "party"].includes(grant.recipient)) throw new Error(`${where} woundGraceSources names an unknown recipient "${grant.recipient}"`);
    if (!ranks.some((r) => r.rank === grant.fromRank)) throw new Error(`${where} woundGraceSources names an unknown fromRank ${grant.fromRank}`);
  }
  for (const rank of ranks) {
    if (rank.sharePercent !== undefined && !(damageShare && percent(rank.sharePercent) && percent(rank.shareLowHpPercent) && percent(rank.shareCapMaxHpPercent))) throw new Error(`${where} rank ${rank.rank} needs damageShare and share percents from 0 to 100`);
    if (rank.shareAttackerStatusId !== undefined && !count(rank.shareAttackerStatusTurns)) throw new Error(`${where} rank ${rank.rank} needs positive shareAttackerStatusTurns`);
    if (rank.fearReductionPercent !== undefined && !(fearReduction && percent(rank.fearReductionPercent) && percent(rank.fearReductionLowHpPercent))) throw new Error(`${where} rank ${rank.rank} needs fearReduction and percents from 0 to 100`);
    const grace = rank.woundGrace;
    if (grace && !(woundGraceSources && count(grace.durationTurns) && percent(grace.restorePercent) && percent(grace.capMaxHpPercent) && grace.fearRelief >= 0)) throw new Error(`${where} rank ${rank.rank} woundGrace is invalid`);
  }
}

export function validatePassiveVenom(cls: CharacterClass): void {
  const { swiftVenom, ranks } = cls.passiveSkill;
  const where = `data/classes.json: class "${cls.id}"'s passive`;
  const count = (n: number) => Number.isInteger(n) && n > 0;
  if (swiftVenom && !(count(swiftVenom.durationTurns) && count(swiftVenom.exposureDurationTurns))) throw new Error(`${where} swiftVenom needs positive durations`);
  for (const rank of ranks) {
    const chance = rank.swiftVenomChancePercent;
    if ((chance !== undefined || rank.exposureStatusEffectId !== undefined) && !swiftVenom) throw new Error(`${where} rank ${rank.rank} needs a swiftVenom`);
    if (chance !== undefined && !(chance >= 0 && chance <= 100)) throw new Error(`${where} rank ${rank.rank} swiftVenomChancePercent must be from 0 to 100`);
  }
}

/** Faces and dice of a class: every die table has the same number of faces, and every reference into them resolves. */
export function validateDice(cls: CharacterClass, statuses: readonly StatusEffectDefinition[] = STATUS_EFFECTS): void {
  const where = `data/classes.json: class "${cls.id}"`;
  const count = (n: number) => Number.isInteger(n) && n > 0;
  const faces: readonly string[] = ["attack", "magicPower"];
  const sizes = new Set<number>();
  for (const skill of cls.skills) {
    const at = `${where} skill "${skill.id}"`;
    for (const effect of [...(skill.effects ?? []), ...(skill.ranks ?? []).flatMap((r) => r.effects ?? [])]) if (effect.damageRollFaces) sizes.add(effect.damageRollFaces.length);
    for (const table of [skill.die?.chanceShift?.points, skill.die?.potencyPercents]) if (table) sizes.add(table.length);
    if (skill.coinFlip) {
      sizes.add(skill.coinFlip.sides);
      if (!count(skill.coinFlip.winFromFace) || skill.coinFlip.winFromFace > skill.coinFlip.sides) throw new Error(`${at} winFromFace must be a face of the die`);
    }
    if (skill.preferredFace !== undefined && !faces.includes(skill.preferredFace)) throw new Error(`${at} names an unknown preferredFace "${skill.preferredFace}"`);
    if (skill.die?.preferredFaceBonus !== undefined && !skill.preferredFace) throw new Error(`${at} preferredFaceBonus needs a preferredFace`);
    const shifted = skill.die?.chanceShift?.statusEffectId;
    if (shifted !== undefined && !statuses.some((s) => s.id === shifted)) throw new Error(`${at} chanceShift names an unknown statusEffectId "${shifted}"`);
  }
  if (sizes.size > 1) throw new Error(`${where} die tables must have the same number of faces (has ${[...sizes].join(", ")})`);
  if (cls.passiveSkill.faceStats) {
    for (const rank of cls.passiveSkill.ranks) {
      const weights = rank.faceWeights;
      if (!weights || !(weights.high > 0 && weights.low > 0)) throw new Error(`${where} rank ${rank.rank} needs positive faceWeights`);
    }
  }
  if (!cls.dice) return;
  const { startCount, maxCount, maxPerTarget, commands } = cls.dice;
  const { press, break: breaking } = commands;
  if (![startCount, maxCount, maxPerTarget, press.cost, press.upToFace, press.lift, commands.switch.cost, breaking.cost, breaking.capLoss, breaking.minCap, breaking.lowestFace, breaking.perRoom].every(count)) {
    throw new Error(`${where} dice needs positive integers throughout`);
  }
  if (!(press.chancePercent >= 0 && press.chancePercent <= 100)) throw new Error(`${where} dice press.chancePercent must be from 0 to 100`);
  const sides = [...sizes][0];
  if (sides !== undefined && breaking.lowestFace > sides) throw new Error(`${where} dice break.lowestFace must be a face of the die`);
}

export function validatePassiveClones(cls: CharacterClass): void {
  const { cloneSummonCastId, bonusCloneNames, echo, substitution, ranks } = cls.passiveSkill;
  const where = `data/classes.json: class "${cls.id}"'s passive`;
  const percent = (n: unknown) => typeof n === "number" && n >= 0 && n <= 100;
  const count = (n: unknown) => Number.isInteger(n) && (n as number) > 0;
  if (echo) {
    for (const id of echo.skillIds) if (!cls.skills.some((s) => s.id === id)) throw new Error(`${where} echo names an unknown skill "${id}"`);
    if (!percent(echo.ignoreDefensePercent) || !percent(echo.statusChanceScalePercent)) throw new Error(`${where} echo needs percents from 0 to 100`);
  }
  if (substitution && !count(substitution.perRound)) throw new Error(`${where} substitution needs a positive perRound`);
  for (const rank of ranks) {
    const at = `${where} rank ${rank.rank}`;
    if (rank.maxClones !== undefined && !(cloneSummonCastId && count(rank.maxClones))) throw new Error(`${at} maxClones needs a cloneSummonCastId and a positive integer`);
    if ((bonusCloneNames?.length ?? 0) < (rank.secondCloneChancePercent !== undefined || rank.cloneOnStealthBreak ? rank.maxClones ?? 0 : 0)) throw new Error(`${at} needs a bonusCloneNames entry per clone`);
    if (rank.echoPercent !== undefined && !(echo && cloneSummonCastId && percent(rank.echoPercent))) throw new Error(`${at} echoPercent needs an echo and a percent from 0 to 100`);
    const substitutes = rank.substitutionSelfPercent !== undefined || rank.substitutionAllyPercent !== undefined;
    if (substitutes && !(substitution && cloneSummonCastId && percent(rank.substitutionSelfPercent) && percent(rank.substitutionAllyPercent))) throw new Error(`${at} needs substitution and both percents from 0 to 100`);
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

const FOCUS_RANK_FIELDS = ["focusMax", "focusDamagePercent", "focusCritChancePercent", "focusCritMultiplierPercent", "focusPerOverwatchCast", "focusKeptOnKill"] as const;

function validatePassiveFocus(cls: CharacterClass, statuses: readonly StatusEffectDefinition[]): void {
  const where = `data/classes.json: class "${cls.id}"'s passive focus`;
  const focus = cls.passiveSkill.focus;
  const isCount = (n: number) => Number.isInteger(n) && n >= 0;
  if (focus) {
    if (!statuses.find((s) => s.id === focus.statusEffectId)?.stackable) throw new Error(`${where} needs a stackable status (has "${focus.statusEffectId}")`);
    if (![focus.gainOnBasicAttackHit, focus.lostOnTotalMiss, focus.aoeDamageScalePercent].every(isCount)) throw new Error(`${where} needs non-negative integers`);
  }
  const stackCap = statuses.find((s) => s.id === focus?.statusEffectId)?.maxStacks ?? 1;
  for (const rank of cls.passiveSkill.ranks) {
    if ((rank.focusMax ?? 0) > stackCap) throw new Error(`${where} rank ${rank.rank} "focusMax" is above the status's maxStacks`);
    for (const field of FOCUS_RANK_FIELDS) {
      if (rank[field] !== undefined && (!focus || !isCount(rank[field]))) throw new Error(`${where} rank ${rank.rank} "${field}" needs a non-negative integer and a passive "focus"`);
    }
  }
}

function validatePassiveFormula(cls: CharacterClass, statuses: readonly StatusEffectDefinition[]): void {
  const where = `data/classes.json: class "${cls.id}"'s passive`;
  const count = (n: unknown) => Number.isInteger(n) && (n as number) > 0;
  const { debuffPool, toxicity, ranks } = cls.passiveSkill;
  if (toxicity && !(Number.isInteger(toxicity.holdTurns) && toxicity.holdTurns >= 0 && count(toxicity.decayPerTurn))) throw new Error(`${where} toxicity needs a non-negative holdTurns and a positive decayPerTurn`);
  for (const rank of ranks) {
    const at = `${where} rank ${rank.rank}`;
    if (rank.procRolls !== undefined && !(debuffPool?.length && count(rank.procRolls))) throw new Error(`${at} "procRolls" must be a positive integer beside a debuffPool (has ${rank.procRolls})`);
    const chance = rank.procChancePercent;
    if (chance !== undefined && !(debuffPool?.length && chance >= 0 && chance <= 100 && count(rank.durationTurns))) throw new Error(`${at} "procChancePercent" must be from 0 to 100, with a debuffPool and durationTurns`);
    if (rank.toxicityMax !== undefined && !(toxicity && count(rank.toxicityMax))) throw new Error(`${at} "toxicityMax" must be a positive integer beside a passive toxicity`);
  }
  for (const skill of cls.skills) {
    const at = `data/classes.json: skill "${skill.id}"`;
    if (skill.toxicity) {
      const { build, spend, reaction } = skill.toxicity;
      const bonus = reaction?.procChanceBonusPercent ?? 0;
      if (!(toxicity && count(build) && count(spend) && reaction?.name && bonus >= 0 && bonus <= 100)) throw new Error(`${at} toxicity needs a passive toxicity, positive build and spend, and a named reaction`);
    }
    for (const effect of [...(skill.effects ?? []), ...(skill.ranks ?? []).flatMap((r) => r.effects ?? [])]) {
      const on = effect.onReaction;
      if (!on) continue;
      const bad = () => new Error(`${at} has an invalid onReaction`);
      if (!skill.toxicity || effect.target !== undefined || (on.chance !== undefined && !(on.chance >= 0 && on.chance <= 1))) throw bad();
      if (on.precededBy && !(statuses.some((s) => s.id === on.precededBy!.statusEffectId) && count(on.precededBy.durationTurns))) throw bad();
      if (on.extraHits !== undefined && !(effect.hitCountRange && count(on.extraHits))) throw bad();
      assertRankWeights(at, { ...effect, rankWeights: on.rankWeights }, statuses);
    }
  }
}

const COMBAT_ROLES: CombatRole[] = ["attack", "magic", "guard"];

export function validateClass(cls: CharacterClass, statuses: readonly StatusEffectDefinition[] = STATUS_EFFECTS): void {
  if (!COMBAT_ROLES.includes(cls.combatRole)) {
    throw new Error(`data/classes.json: class "${cls.id}" needs a "combatRole" of ${COMBAT_ROLES.join(", ")}`);
  }
  if (!Number.isInteger(cls.baseAccuracy) || cls.baseAccuracy < 0) {
    throw new Error(`data/classes.json: class "${cls.id}" needs a "baseAccuracy" that is a non-negative whole number`);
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
  if (passiveRanks.length !== 4 || !passiveRanks.every((rank, i) => rank === i)) {
    throw new Error(`data/classes.json: class "${cls.id}"'s passiveSkill must have exactly ranks 0, 1, 2 and 3 in order (has ${JSON.stringify(passiveRanks)})`);
  }
  const unlockLevels = cls.passiveSkill.ranks.map((r) => r.unlockLevel);
  if (unlockLevels[0] !== 1) throw new Error(`data/classes.json: class "${cls.id}"'s passive rank 0 must unlock at level 1`);
  if (!unlockLevels.every((level, i) => i === 0 || level > unlockLevels[i - 1]!)) {
    throw new Error(`data/classes.json: class "${cls.id}"'s passive unlock levels must rise (has ${JSON.stringify(unlockLevels)})`);
  }
  validatePassiveStatusIds(cls.id, cls.passiveSkill, statuses);
  validatePassiveFormBonuses(cls);
  const tokens = cls.passiveSkill.rankTokens;
  if (tokens) {
    const def = statuses.find((s) => s.id === tokens.statusEffectId);
    if (!def) throw new Error(`data/classes.json: class "${cls.id}"'s passive rankTokens names an unknown status "${tokens.statusEffectId}"`);
    if (!def.stackable) throw new Error(`data/classes.json: class "${cls.id}"'s passive rankTokens status "${tokens.statusEffectId}" must be stackable`);
    for (const [field, value] of Object.entries({ gainOnBasicAttackHit: tokens.gainOnBasicAttackHit, gainPerRound: tokens.gainPerRound })) {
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
    const onKill = rank.rankTokensOnKill;
    if (onKill !== undefined && (!tokens || !Number.isInteger(onKill) || onKill < 0)) throw new Error(`data/classes.json: class "${cls.id}" needs a non-negative rankTokensOnKill and rankTokens`);
    const repair = rank.emergencyRepair;
    const isPercent = (n: number) => Number.isFinite(n) && n > 0 && n <= 100;
    if (repair !== undefined && (!tokens || !isPercent(repair.belowHpPercent) || !isPercent(repair.restorePercent)
      || ![repair.tokenCost, repair.perRound, repair.perRoom].every((n) => Number.isInteger(n) && n > 0))) throw new Error(`data/classes.json: class "${cls.id}" needs a valid emergencyRepair and rankTokens`);
  }
  validatePassiveFocus(cls, statuses);
  validatePassiveProtection(cls);
  validatePassiveClones(cls);
  validatePassiveVenom(cls);
  validateDice(cls, statuses);
  validatePassiveFormula(cls, statuses);
  for (const rank of cls.passiveSkill.ranks) {
    const resource = passivePartyResource(cls.passiveSkill, rank.unlockLevel);
    if (!resource) continue;
    const where = `data/classes.json: class "${cls.id}"'s passive partyResource`;
    if (!(resource.start >= 0 && resource.max >= resource.start)) throw new Error(`${where} needs 0 <= start <= max`);
    if (!(resource.fearPerPoint > 0)) throw new Error(`${where} needs a positive fearPerPoint`);
    if (!(resource.absorbedFearPercent >= 0 && resource.absorbedFearPercent <= 100)) throw new Error(`${where} needs an absorbedFearPercent between 0 and 100`);
  }
}

if (CLASSES.length === 0) throw new Error("data/classes.json: no classes defined");
for (const cls of CLASSES) validateClass(cls);

/** The passive's party pool as the rank open at `level` has it. */
export function passivePartyResource(passive: PassiveSkillDefinition, level: number): PartyResourceDefinition | undefined {
  const rank = passiveRankDef(passive, level);
  return rank && passive.partyResource ? { ...passive.partyResource, ...rank.partyResource } : undefined;
}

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

/** The highest rank open at `level`, or null when none is; rank 0 is a rank of its own. */
export function getUnlockedPassiveRank(passive: PassiveSkillDefinition, level: number): PassiveRankDefinition["rank"] | null {
  let rank: PassiveRankDefinition["rank"] | null = null;
  for (const r of passive.ranks) {
    if (r.unlockLevel <= level && (rank === null || r.rank > rank)) rank = r.rank;
  }
  return rank;
}

export function passiveRankDef(passive: PassiveSkillDefinition, level: number): PassiveRankDefinition | null {
  const rank = getUnlockedPassiveRank(passive, level);
  if (rank === null) return null;
  return passive.ranks.find((r) => r.rank === rank) ?? null;
}

/** The unlocked rank of the character's own class passive; a mechanic reads its field, so any class declaring the field gets it. */
export function ownPassiveRank(character: { classId: Id; level: number }): PassiveRankDefinition | null {
  return passiveRankDef(getClass(character.classId).passiveSkill, character.level);
}
