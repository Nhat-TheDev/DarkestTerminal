import type { Character, CombatStat, FormDefinition, Id, LogEntry, WornForm } from "../types";
import { ownPassiveRank } from "../data/classes";
import { getStatusVisual } from "../data/combatFx";
import { isCharacter, isSummon, type Actor } from "./actors";
import type { EngineContext } from "./combatRefs";
import { durationRange, getForm } from "../data/forms";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { activeStatusCombatStatSum } from "./party";
import { applyCombatStatDelta, expireStatusEffect, getCombatStatValue } from "./resolver";

export function resolveDuration(source: Actor, group: Id | undefined, turns: number, ctx: EngineContext): number {
  if (!group) return turns;
  const owner = isSummon(source) ? ctx.party.find((c) => c.id === source.ownerId) : source;
  const range = owner && isCharacter(owner) && durationRange(owner, group);
  if (!range) return turns;
  return range.min === range.max ? range.min : ctx.rng.int(range.min, range.max);
}

/** Measured on the stats beneath the new form, with every temporary status left out, so a buff is never copied into the form. */
function formStatAmounts(character: Character, formId: Id): WornForm["statAmounts"] {
  const maxHpBonus = ownPassiveRank(character)?.formBonuses?.find((b) => b.formId === formId)?.maxHpPercent ?? 0;
  const amounts: WornForm["statAmounts"] = {};
  for (const [stat, percent] of Object.entries(getForm(formId).statPercent) as [CombatStat, number][]) {
    const base = getCombatStatValue(character, stat) - activeStatusCombatStatSum({ activeStatusEffects: character.activeStatusEffects }, stat);
    const delta = Math.round((base * (percent + (stat === "maxHp" ? maxHpBonus : 0))) / 100) - base;
    const amount = stat === "maxHp" ? Math.max(1 - character.maxHp, delta) : delta;
    if (amount !== 0) amounts[stat] = amount;
  }
  return amounts;
}

/** A max HP change keeps the character's share of its HP, except that leaving a form that raised it keeps the HP held, up to the new maximum. */
function applyFormStats(character: Character, worn: WornForm, sign: 1 | -1): void {
  for (const [stat, delta] of Object.entries(worn.statAmounts) as [CombatStat, number][]) {
    if (stat !== "maxHp") {
      applyCombatStatDelta(character, stat, sign * delta);
      continue;
    }
    const oldMax = character.maxHp;
    const hpBefore = character.hp;
    character.maxHp = Math.max(1, oldMax + sign * delta);
    if (character.hp <= 0 || oldMax <= 0) continue;
    if (sign === 1) {
      const numerator = character.hp * character.maxHp;
      character.hp = Math.max(1, Math.round(numerator / oldMax));
      const remainder = numerator - character.hp * oldMax;
      if (remainder !== 0) {
        worn.hpRemainder = remainder;
        worn.hpAtShift = character.hp;
      }
    } else if (delta > 0) {
      character.hp = Math.min(character.maxHp, character.hp);
    } else {
      const remainder = character.hp === worn.hpAtShift ? worn.hpRemainder ?? 0 : 0;
      const numerator = character.hp * character.maxHp + remainder;
      character.hp = Math.min(character.maxHp, Math.max(1, Math.floor(numerator / oldMax)));
    }
    if (isInert(character)) character.hp = Math.min(character.hp, hpBefore);
  }
}

function logGain(character: Character, formId: Id, log: LogEntry[], visual: string | null = getStatusVisual(formId, true)): void {
  log.push({ text: t("resolver.statusApply", { actor: character.name, effect: getForm(formId).name }), kind: "buff", ...(visual === null ? {} : { effect: { targetId: character.id, sourceId: character.id, visual } }) });
}

function logLoss(character: Character, formId: Id, log: LogEntry[]): void {
  log.push({ text: t("resolver.statusExpire", { actor: character.name, effect: getForm(formId).name }), kind: "info" });
}

export function removeOverlay(character: Character, log: LogEntry[]): void {
  const form = character.form;
  if (!form?.overlay) return;
  applyFormStats(character, form.overlay, -1);
  logLoss(character, form.overlay.formId, log);
  delete form.overlay;
  for (const active of character.activeStatusEffects) {
    if (getStatusEffect(active.statusEffectId).shield?.endsWithOverlay) expireStatusEffect(character, active, { log });
  }
}

/** Back to the character's own stats, with no form at all. */
export function leaveForm(character: Character, log: LogEntry[]): void {
  removeOverlay(character, log);
  if (!character.form) return;
  applyFormStats(character, character.form.shape, -1);
  logLoss(character, character.form.shape.formId, log);
  delete character.form;
}

/** Takes off every form worn and puts on the shape. */
export function wearShape(character: Character, formId: Id, log: LogEntry[], visual?: string | null): void {
  leaveForm(character, log);
  const shape: WornForm = { formId, statAmounts: formStatAmounts(character, formId) };
  character.form = { shape };
  applyFormStats(character, shape, 1);
  logGain(character, formId, log, visual);
}

/** Lays an overlay on the shape worn, replacing the one already there; does nothing to a character with no shape. */
export function wearOverlay(character: Character, formId: Id, turns: number, log: LogEntry[], visual?: string | null): void {
  removeOverlay(character, log);
  if (!character.form) return;
  const overlay = { formId, statAmounts: formStatAmounts(character, formId), turnsRemaining: turns };
  character.form.overlay = overlay;
  applyFormStats(character, overlay, 1);
  logGain(character, formId, log, visual);
}

/** Takes a turn off the overlay if this is when its form counts down. For `ownTurn`, `eligible` is the overlay worn when that turn began, so one never counts down on the turn that laid it. */
export function tickOverlay(character: Character, when: FormDefinition["countdown"], eligible: WornForm | undefined, log: LogEntry[]): void {
  const overlay = character.form?.overlay;
  if (!overlay || overlay !== eligible || getForm(overlay.formId).countdown !== when) return;
  overlay.turnsRemaining -= 1;
  if (overlay.turnsRemaining <= 0) removeOverlay(character, log);
}
