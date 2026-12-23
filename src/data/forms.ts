import type { CharacterForm, CombatStat, FormDefinition, Id, StatusEffectDefinition } from "../types";
import formsJson from "../../data/forms.json";
import spritesJson from "../../data/sprites.json";
import { ATTACK_RANGES } from "./balanceConfig";
import { COMBAT_STAT_LABEL, latestActiveStatus } from "./statusEffects";
import { t } from "./strings";

export const FORMS = formsJson as unknown as FormDefinition[];

const FORM_STATS: Exclude<CombatStat, "accuracy">[] = ["maxHp", "attack", "defense", "magicPower", "speed", "aggro"];
const COMBAT_ROLES = ["attack", "magic", "guard"];
const FIELDS: (keyof FormDefinition)[] = ["id", "name", "description", "kind", "statPercent", "combatRole", "attackRange", "basicAttack", "spriteId", "targetPull", "countdown"];

export function getForm(id: Id): FormDefinition {
  const form = FORMS.find((f) => f.id === id);
  if (!form) throw new Error(`Unknown form: ${id}`);
  return form;
}

export function validateForm(form: FormDefinition, formSprites: Record<string, unknown> = spritesJson.forms): void {
  const where = `data/forms.json: form "${form.id}"`;
  for (const field of FIELDS) if (form[field] === undefined) throw new Error(`${where} needs a "${field}"`);
  for (const field of Object.keys(form)) if (field !== "durationOverrides" && !FIELDS.includes(field as keyof FormDefinition)) throw new Error(`${where} has an unknown field "${field}"`);
  if (form.durationOverrides !== undefined) {
    if (!Array.isArray(form.durationOverrides)) throw new Error(`${where} needs an array of durationOverrides`);
    const seen = new Set<Id>();
    for (const rule of form.durationOverrides) {
      if (!Array.isArray(rule?.groups) || !rule.groups.length) throw new Error(`${where} needs duration groups`);
      for (const group of rule.groups) {
        if (typeof group !== "string" || !group.trim() || seen.has(group)) throw new Error(`${where} has an invalid or duplicate duration group`);
        seen.add(group);
      }
      const turns = rule.turns;
      if (!Number.isSafeInteger(turns?.min) || !Number.isSafeInteger(turns?.max) || turns.min < 1 || turns.max < turns.min) throw new Error(`${where} needs a positive duration range`);
    }
  }
  if (form.kind !== "shape" && form.kind !== "overlay") throw new Error(`${where} needs a "kind" of shape or overlay (has ${form.kind})`);
  for (const stat of FORM_STATS) {
    const percent = form.statPercent[stat];
    if (!Number.isFinite(percent) || percent < 0) throw new Error(`${where} statPercent for "${stat}" must be a number from 0 up (has ${percent})`);
  }
  for (const stat of Object.keys(form.statPercent)) if (!FORM_STATS.includes(stat as (typeof FORM_STATS)[number])) throw new Error(`${where} statPercent names an unknown stat "${stat}"`);
  if (form.combatRole !== null && !COMBAT_ROLES.includes(form.combatRole)) throw new Error(`${where} needs a "combatRole" of ${COMBAT_ROLES.join(", ")} or null (has ${form.combatRole})`);
  if (form.attackRange !== null && !ATTACK_RANGES.includes(form.attackRange)) throw new Error(`${where} needs an "attackRange" of ${ATTACK_RANGES.join(", ")} or null (has ${form.attackRange})`);
  if (form.spriteId !== null && !Object.hasOwn(formSprites, form.spriteId)) throw new Error(`${where} names an unknown spriteId "${form.spriteId}"`);
  if (!(form.targetPull >= 0 && form.targetPull <= 1)) throw new Error(`${where} targetPull must be a number from 0 to 1 (has ${form.targetPull})`);
  const countdowns: FormDefinition["countdown"][] = form.kind === "shape" ? [null] : ["ownTurn", "roundEnd"];
  if (!countdowns.includes(form.countdown)) throw new Error(`${where} needs a "countdown" of ${countdowns.join(" or ")} (has ${form.countdown})`);
  const basic = form.basicAttack;
  if (basic && (!basic.name || ![basic.amount, basic.offenseMultiplierPercent].every((n) => Number.isFinite(n) && n >= 0))) throw new Error(`${where} basicAttack needs a name and non-negative damage`);
  if (basic && typeof basic.grantsRankTokens !== "boolean") throw new Error(`${where} basicAttack grantsRankTokens must be a boolean`);
  if (basic && basic.upgrade === undefined) throw new Error(`${where} basicAttack needs an "upgrade" (null for none)`);
  if (basic?.upgrade) {
    const { amount, offenseMultiplierPercent, cooldownTurns } = basic.upgrade;
    if (![amount, offenseMultiplierPercent].every((n) => Number.isFinite(n) && n >= 0)) throw new Error(`${where} basicAttack upgrade needs non-negative damage`);
    if (!Number.isInteger(cooldownTurns) || cooldownTurns <= 0) throw new Error(`${where} basicAttack upgrade needs a positive integer cooldownTurns`);
  }
}

for (const form of FORMS) validateForm(form);

type Wearer = { form?: CharacterForm };

/** The forms on the character, the active one first. */
export function wornForms(actor: Wearer): FormDefinition[] {
  const { overlay, shape } = actor.form ?? {};
  return [overlay, shape].flatMap((worn) => (worn ? [getForm(worn.formId)] : []));
}

export function durationRange(actor: Wearer, group: Id | undefined) {
  if (group) for (const form of wornForms(actor)) {
    const rule = form.durationOverrides?.find((r) => r.groups.includes(group));
    if (rule) return rule.turns;
  }
}

/** The active form's value for `field`, or the one beneath it; undefined when no worn form sets it. */
export function formTrait<K extends "combatRole" | "attackRange" | "basicAttack" | "spriteId">(actor: Wearer, field: K): NonNullable<FormDefinition[K]> | undefined {
  for (const form of wornForms(actor)) if (form[field] !== null) return form[field] as NonNullable<FormDefinition[K]>;
  return undefined;
}

/** The worn form's own strike, unless a status puts another in its place. */
export function formStrikeOf(actor: Wearer & { activeStatusEffects: { statusEffectId: Id }[] }): NonNullable<FormDefinition["basicAttack"]> | undefined {
  return latestActiveStatus(actor, (d) => d.basicAttackOverride !== undefined) ? undefined : formTrait(actor, "basicAttack");
}

/** The strike that stands in for the class's basic attack: a status's before a form's. */
export function basicAttackOverrideOf(actor: Wearer & { activeStatusEffects: { statusEffectId: Id }[] }): StatusEffectDefinition["basicAttackOverride"] {
  return latestActiveStatus(actor, (d) => d.basicAttackOverride !== undefined)?.basicAttackOverride ?? formTrait(actor, "basicAttack");
}

/** The sprite a character shows instead of its class's. */
export function activeSpriteId(actor: Wearer): Id | undefined {
  return formTrait(actor, "spriteId");
}

export function formatFormMechanics(form: FormDefinition): string {
  const percents = FORM_STATS.filter((stat) => form.statPercent[stat] !== 100);
  const parts: string[] = [];
  if (percents.length > 0) parts.push(t("item.effectStatProfile", { body: percents.map((stat) => t("item.effectStatProfilePart", { stat: COMBAT_STAT_LABEL[stat], percent: form.statPercent[stat] })).join(", ") }));
  const basic = form.basicAttack;
  if (basic) {
    const stat = basic.isMagic ? "magic power" : "attack";
    parts.push(t("item.effectBasicAttackOverride", { name: basic.name, amount: basic.amount, percent: basic.offenseMultiplierPercent, stat }));
    if (basic.upgrade) parts.push(t("item.effectBasicAttackUpgrade", { amount: basic.upgrade.amount, percent: basic.upgrade.offenseMultiplierPercent, stat, turns: basic.upgrade.cooldownTurns }));
    if (!basic.grantsRankTokens) parts.push(t("item.effectBasicAttackNoRankTokens"));
  }
  if (form.targetPull) parts.push(t("item.effectTargetPull", { percent: Math.round(form.targetPull * 100) }));
  if (form.attackRange) parts.push(t("item.effectAttackRange", { range: form.attackRange }));
  if (form.combatRole) parts.push(t("item.effectCombatRole", { role: form.combatRole }));
  return parts.join("; ");
}
