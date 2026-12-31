import { basicAttackRelease, shownCounter } from "../../engine/abilityCounters";
import { isRepeatable, repeatDue } from "../../engine/abilityStrikes";
import { diceCommandBlocked, diceHandOf, dieSides, faceName, gambleCannotLose } from "../../engine/dice";
import { focusDraw } from "../../engine/focus";
import { threadsOn } from "../../engine/abilityWeb";
import { toxicityAfter } from "../../engine/formula";
import { StyledText, type TextChunk, type KeyEvent } from "@opentui/core";
import type { Character, CombatantRef, CombatStat, Id, SkillDefinition, SkillEffect, SkillTarget, ItemDefinition, StatusEffectDefinition, DiceCommand, Monster } from "../../types";
import type { Game } from "../../engine/game";
import { wearOverlay } from "../../engine/forms";
import { casterInitiativeBonus, getActorByRef, checkSkillUsable, checkItemUsable, itemManaIsBlocked, channelStatus, commandableSummons, commandedSkill, isCommandSkill, rolledSummonCast, skillExcludesSummons, deployedDeviceCounts, previewTempoCrossings, summonCoreUsage, summonCastUnavailable } from "../../engine/combat";
import { certainOnWatched, freeCastOf, freeCastOutput, packDamagePercent } from "../../engine/abilityFight";
import { durationRange, formatFormMechanics, getForm } from "../../data/forms";
import { getSkill, getClass, activeFormId, effectiveSkillRank, upgradedSkill, basicAttackUpgrade, rankTokenCost, ownPassiveRank } from "../../data/classes";
import { PALETTE, plainChunk, colorChunk, joinLines } from "../theme";
import { t } from "../../data/strings";
import { describeItemEffects, signed } from "../../data/items";
import { BALANCE } from "../../data/balanceConfig";
import { getStatusEffect, rankNumeral, statusDisplayName, statusMechanicsParts } from "../../data/statusEffects";
import { getSummonArchetype, getSummonCast, getSummonSkill } from "../../data/summons";
import type { UiState } from "../state";
import { combatInventoryEntries, skillEntries, buildRewardEntries, itemIcon, canUpgradeSkill, rankTokenStacks } from "../state";
import { paginate, ITEM_PAGE_SIZE } from "../pagination";
import { proceedAfterVictory, type ScreenContext } from "./context";
import { digitHint } from "../keyHints";
import { targetChoiceLines } from "../targetPicker";
import { counterText } from "../panels";
import { MAIN_TEXT_WIDTH } from "../layout";

export function lastsWholeFight(turns: number): boolean {
  return turns >= BALANCE.combat.statusLastsFightFromTurns;
}

/** The status's name, with what a shield on it has left. */
export function statusLabel(def: StatusEffectDefinition, active: { shieldRemaining?: number; shieldMax?: number }): string {
  if (active.shieldRemaining === undefined) return statusDisplayName(def);
  return `${statusDisplayName(def)}${t("ui.statusShieldSuffix", { amount: active.shieldRemaining, max: Math.max(active.shieldMax ?? 0, active.shieldRemaining) })}`;
}

export function statusTurnsSuffix(turns: number | undefined): string {
  if (turns === undefined) return "";
  return lastsWholeFight(turns) ? t("ui.statusLastsFightSuffix") : t("ui.statusTurnsSuffix", { turns });
}

const COMBAT_STAT_LABEL: Record<CombatStat, string> = {
  attack: t("ui.statLabelAttack"),
  defense: t("ui.statLabelDefense"),
  aggro: t("ui.statLabelAggro"),
  speed: t("ui.statLabelSpeed"),
  accuracy: t("ui.statLabelAccuracy"),
  magicPower: t("ui.statLabelMagicPower"),
  maxHp: t("ui.statLabelMaxHp"),
};
const SURVIVAL_STAT_LABEL: Record<string, string> = { fear: t("ui.statLabelFear"), satiety: t("ui.statLabelSatiety") };

const TARGET_SUFFIX: Partial<Record<SkillTarget | "randomOtherEnemy", string>> = {
  self: t("ui.targetSuffixSelf"),
  singleAlly: t("ui.targetSuffixSingleAlly"),
  allAllies: t("ui.targetSuffixAllAllies"),
  singleEnemy: t("ui.targetSuffixSingleEnemy"),
  allEnemies: t("ui.targetSuffixAllEnemies"),
  randomOtherEnemy: t("ui.targetSuffixRandomOtherEnemy"),
};

/** The same targets read from a monster's side, for the monster info screens. */
export const MONSTER_TARGET_SUFFIX: Partial<Record<SkillTarget | "randomOtherEnemy", string>> = {
  self: t("ui.monsterTargetSuffixSelf"),
  singleAlly: t("ui.monsterTargetSuffixSingleAlly"),
  allAllies: t("ui.monsterTargetSuffixAllAllies"),
  singleEnemy: t("ui.monsterTargetSuffixSingleEnemy"),
  allEnemies: t("ui.monsterTargetSuffixAllEnemies"),
  randomOtherEnemy: t("ui.monsterTargetSuffixRandomOtherEnemy"),
};

/** An effect may override the skill's target or narrow it with `appliesToRelation`; plurality still follows the skill's target, since `appliesToRelation` only filters. */
function targetSuffixFor(e: SkillEffect, sk: SkillDefinition, suffixes: Partial<Record<SkillTarget | "randomOtherEnemy", string>>): string {
  if (e.target) return suffixes[e.target] ?? "";
  if (e.appliesToRelation) {
    const isAllTargets = sk.target.startsWith("all");
    const target: SkillTarget =
      e.appliesToRelation === "ally" ? (isAllTargets ? "allAllies" : "singleAlly") : isAllTargets ? "allEnemies" : "singleEnemy";
    return suffixes[target]!;
  }
  return suffixes[sk.target] ?? "";
}


function orList(items: string[]): string {
  return items.length > 1 ? t("ui.listOr", { head: items.slice(0, -1).join(", "), last: items[items.length - 1]! }) : (items[0] ?? "");
}

function shiftFormEffect(skill: SkillDefinition): SkillEffect | undefined {
  return (skill.effects ?? []).find((e) => e.kind === "shiftForm");
}

type FormChoice = NonNullable<SkillEffect["formChoices"]>[number];

/** The shapes a `shiftForm` skill offers, minus the one the caster is in. */
function formChoices(game: Game, actorRef: CombatantRef, skill: SkillDefinition): FormChoice[] {
  const actor = getActorByRef(actorRef, game.ctx) as Character;
  const current = activeFormId(actor);
  return (shiftFormEffect(skill)?.formChoices ?? []).filter((c) => c.formId !== current);
}

export interface SkillEffectLineOptions {
  caster?: Character;
  /** A Gear-upgraded top-rank cast: a status's blast, mine and stat numbers carry this percent more. */
  overchargePercent?: number;
  /** The cast of a `summonCastIds` pool that this round rolled; without one the line lists the pool. */
  rolledCastId?: Id;
  overlayTurns?: number;
  rank?: number;
}

function scaledBy(percent: number, value: number): number {
  return Math.round((value * (100 + percent)) / 100);
}

/** The status as an overcharged cast lays it: only what the engine scales by potency (blasts, mines, healing, stat changes). */
function overchargedStatus(def: StatusEffectDefinition, percent: number): StatusEffectDefinition {
  if (percent === 0) return def;
  const scale = (value: number) => scaledBy(percent, value);
  const hit = (h: { amount: number; offenseMultiplierPercent: number }) => ({ ...h, amount: scale(h.amount), offenseMultiplierPercent: scale(h.offenseMultiplierPercent) });
  return {
    ...def,
    perTurnEffects: def.perTurnEffects.map((p) => {
      if (p.kind === "heal") return { ...p, amount: p.amount === undefined ? p.amount : scale(p.amount), offenseMultiplierPercent: p.offenseMultiplierPercent === undefined ? undefined : scale(p.offenseMultiplierPercent) };
      if (p.kind === "modifyCombatStat") return { ...p, amount: p.amount === undefined ? p.amount : scale(p.amount), minPercent: p.minPercent === undefined ? undefined : scale(p.minPercent) };
      return p;
    }),
    detonation: def.detonation && { ...def.detonation, ...hit(def.detonation) },
    stepTrigger: def.stepTrigger && { ...def.stepTrigger, primary: hit(def.stepTrigger.primary) },
  };
}

/** The skill as an overcharged cast resolves it: its damage and healing at the percent more. */
function overchargedSkill(sk: SkillDefinition, percent: number): SkillDefinition {
  if (percent === 0) return sk;
  return {
    ...sk,
    effects: sk.effects?.map((e) =>
      e.kind === "damage" || e.kind === "heal"
        ? { ...e, amount: e.amount === undefined ? e.amount : scaledBy(percent, e.amount), offenseMultiplierPercent: e.offenseMultiplierPercent === undefined ? undefined : scaledBy(percent, e.offenseMultiplierPercent) }
        : e
    ),
  };
}

export function skillMenuHead(option: number, sk: SkillDefinition, usesSuffix = ""): string {
  return `  [${option}] ${sk.name} (MP ${sk.mpCost}${usesSuffix})`;
}

/** A skill's menu row. What it releases takes a row of its own when the two do not fit one line at the smallest terminal. */
export function skillRowLines(head: string, text: string, release?: string | null): string[] {
  const row = `${head} — ${text}`;
  if (!release) return [row];
  const tail = t("ui.skillRelease", { release });
  return row.length + tail.length <= MAIN_TEXT_WIDTH ? [row + tail] : [row, `      ${tail.trimStart()}`];
}

function durationSuffix(caster: Character | undefined, group: Id | undefined, turns?: number): string {
  const range = caster && durationRange(caster, group);
  if (!range) return statusTurnsSuffix(turns);
  return t("ui.statusTurnsSuffix", { turns: range.min === range.max ? range.min : `${range.min}–${range.max}` });
}

/** Damage reads as its formula (offenseMultiplierPercent of Attack, absent meaning 100, plus flat `amount`), not a trigger chance; other kinds lead with their trigger chance. */
export function skillEffectLine(e: SkillEffect, sk: SkillDefinition, suffixes: Partial<Record<SkillTarget | "randomOtherEnemy", string>> = TARGET_SUFFIX, options: SkillEffectLineOptions = {}): string | null {
  if (e.kind === "applyStatusEffect" && (e.requiresTargetControl || e.requiresTargetStatusId)) {
    const line = skillEffectLine({ ...e, requiresTargetControl: undefined, requiresTargetStatusId: undefined }, sk, suffixes, options);
    if (!line) return null;
    const [first, ...rest] = line.split("\n");
    const label = e.requiresTargetStatusId
      ? t("ui.skillTaggedHit", { damage: first!, status: statusDisplayName(getStatusEffect(e.requiresTargetStatusId)) })
      : t("ui.skillControlledHit", { damage: first! });
    return [label, ...rest].join("\n");
  }
  const targetSuffix = targetSuffixFor(e, sk, suffixes);
  if (e.kind === "damage") {
    const statLabel = e.scalesWithAttackAndMagic ? "(Attack + Magic Power)" : sk.isMagic ? "Magic Power" : "Attack";
    const percent = e.offenseMultiplierPercent ?? 100;
    const base = e.amount ?? 0;
    if (e.scalesWithAttackAndMagic && base !== 0) return t("ui.skillEffectDamageHybrid", { percent, statAmount: base, targetSuffix });
    const damage = base === 0
      ? t("ui.skillEffectDamageScalingOnly", { percent, statLabel, targetSuffix })
      : t("ui.skillEffectDamageScaling", { percent, statLabel, statAmount: base, targetSuffix });
    if (e.requiresTargetControl) return t("ui.skillControlledHit", { damage });
    if (e.requiresTargetStatusId) return t("ui.skillTaggedHit", { damage, status: statusDisplayName(getStatusEffect(e.requiresTargetStatusId)) });
    if (!e.hitCount && !e.onHitStatus) return damage;
    const status = e.onHitStatus && skillEffectLine({ kind: "applyStatusEffect", ...e.onHitStatus, target: e.target }, sk, suffixes, options);
    return [e.hitCount ? t("ui.skillEffectRepeatedHit", { count: e.hitCount, damage: damage.trim() }) : damage, ...(status ? [status.replace(/^[^\n]+/, (line) => t("ui.skillEffectPerHit", { effect: line }))] : [])].join("\n");
  }
  if (e.kind === "heal" && e.casterMaxHpPercent) {
    const parts = [String(e.amount ?? 0)];
    parts.push(t("ui.healCasterMaxHpPart", { percent: e.casterMaxHpPercent }));
    const head = t("ui.skillEffectHealParts", { parts: parts.join(" + "), targetSuffix });
    return e.lowHpHealBonus ? `${head}\n${t("ui.skillLowHpHealLine", { percent: e.lowHpHealBonus.maxBonusPercent, threshold: e.lowHpHealBonus.fullBonusBelowHpPercent })}` : head;
  }
  if (e.kind === "heal" && sk.isMagic) {
    const head = t("ui.skillEffectHealScaling", { percent: e.offenseMultiplierPercent ?? 100, amount: e.amount ?? 0, targetSuffix });
    return e.highFearHealBonus ? `${head}\n${t("ui.skillHighFearHealLine", { percent: e.highFearHealBonus.maxBonusPercent, threshold: e.highFearHealBonus.fullBonusAtFear })}` : head;
  }
  if (e.kind === "summon" && e.summonCastIds?.length) {
    const ids = options.rolledCastId ? [options.rolledCastId] : e.summonCastIds;
    const names = ids.map((id) => {
      const cast = getSummonCast(id);
      return getSummonArchetype(cast.archetypeId).name + durationSuffix(options.caster, cast.durationGroup);
    });
    return t("ui.skillEffectSummonVariant", { names: orList(names) });
  }
  if (e.kind === "summon") return e.summonCastId ? summonEffectLine(e.summonCastId, options.rank) : null;
  if (e.kind === "placeFieldStatus" && e.statusEffectId) {
    const def = overchargedStatus(getStatusEffect(e.statusEffectId), options.overchargePercent ?? 0);
    const laid = t("ui.skillEffectPlaceField", { status: statusDisplayName(def), turns: durationSuffix(options.caster, def.durationGroup, e.durationTurns ?? 1) });
    return [t("ui.skillEffectBullet", { chance: "100%", body: laid, targetSuffix: "" }), ...statusMechanicsParts(def).map((mechanics) => t("ui.skillEffectStatusDetail", { mechanics }))].join("\n");
  }
  if (e.kind === "shiftForm") return t("ui.skillEffectShiftForm", { shapes: orList((e.formChoices ?? []).map((c) => getForm(c.formId).name)) });
  const chance = `${Math.round((e.chance ?? 1) * 100)}%`;
  let body: string | null;
  switch (e.kind) {
    case "heal":
      body = e.maxHpPercent && !e.amount
        ? t("ui.skillHealMaxHp", { percent: e.maxHpPercent })
        : t("ui.skillEffectHeal", { amount: e.amount ?? 0 });
      break;
    case "restoreMp":
      body = t("ui.skillEffectRestoreMp", { amount: e.amount ?? 0 });
      break;
    case "modifyStat":
      body = `${signed(e.amount ?? 0)} ${e.stat ? SURVIVAL_STAT_LABEL[e.stat] ?? e.stat : ""}${e.percentOfCurrent ? `, ${signed(Math.sign(e.amount ?? 0) * e.percentOfCurrent)}% of current` : ""}`;
      break;
    case "modifyCombatStat":
      body = `${signed(e.amount ?? 0)} ${e.combatStat ? COMBAT_STAT_LABEL[e.combatStat] : ""}`;
      break;
    case "applyStatusEffect": {
      if (!e.statusEffectId) {
        if (!e.statusByTargetRole) return null;
        if (suffixes === MONSTER_TARGET_SUFFIX) {
          const { attack, magic, guard } = e.statusByTargetRole;
          return t("ui.skillEffectCountersByRole", {
            attack: statusDisplayName(getStatusEffect(attack)), magic: statusDisplayName(getStatusEffect(magic)),
            guard: statusDisplayName(getStatusEffect(guard)), turns: statusTurnsSuffix(e.durationTurns ?? 1),
          });
        }
        const stats = [
          ...new Set(
            Object.values(e.statusByTargetRole).flatMap((id) =>
              getStatusEffect(id).perTurnEffects.flatMap((p) => (p.kind === "modifyCombatStat" && p.combatStat ? [COMBAT_STAT_LABEL[p.combatStat].toLowerCase()] : []))
            )
          ),
        ];
        const listed = orList(stats);
        return t("ui.skillEffectBullet", { chance, body: `${t("ui.skillEffectRaisesByRole", { stats: listed })}${statusTurnsSuffix(e.durationTurns ?? 1)}`, targetSuffix });
      }
      const overcharge = options.overchargePercent ?? 0;
      const def = overchargedStatus(getStatusEffect(e.statusEffectId), overcharge);
      const stacks = e.stackCount ? ` ${t("ui.skillStackCount", { range: e.stackCount.min === e.stackCount.max ? String(e.stackCount.min) : `${e.stackCount.min}-${e.stackCount.max}` })}` : "";
      const applied = `${t("ui.skillEffectApplyStatus", { status: statusDisplayName(def) })}${stacks}${def.shield?.endsWithOverlay ? statusTurnsSuffix(options.overlayTurns) : durationSuffix(options.caster, def.durationGroup, e.durationTurns ?? 1)}`;
      const bullet = t("ui.skillEffectBullet", { chance, body: applied, targetSuffix });
      const parts = statusMechanicsParts(def, {
        amount: e.amount === undefined ? undefined : scaledBy(overcharge, e.amount),
        minPercent: e.minPercent === undefined ? undefined : scaledBy(overcharge, e.minPercent),
      });
      if (def.shield?.endsWithOverlay && options.overlayTurns === undefined) parts.push(def.description);
      if (e.healOnApply) parts.unshift(t("ui.skillEffectHealOnApply"));
      const overflow = e.overflowDamage
        ? [t("ui.skillOverflowLine", { amount: e.overflowDamage.amount, percent: e.overflowDamage.offenseMultiplierPercent, statLabel: sk.isMagic ? "Magic Power" : "Attack", max: e.overflowDamage.maxHitsPerTarget })]
        : [];
      return [bullet, ...parts.map((mechanics) => t("ui.skillEffectStatusDetail", { mechanics })), ...overflow].join("\n");
    }
    case "overlayForm": {
      const form = getForm(e.formId!);
      const body = `${t("ui.skillEffectApplyStatus", { status: form.name })}${statusTurnsSuffix(e.durationTurns ?? 1)}`;
      return [t("ui.skillEffectBullet", { chance, body, targetSuffix }), t("ui.skillEffectStatusDetail", { mechanics: formatFormMechanics(form) })].join("\n");
    }
    case "removeStatusEffect":
      body =
        e.stacks !== undefined && e.statusEffectId
          ? t("ui.skillEffectRemoveStacks", { count: e.stacks, status: statusDisplayName(getStatusEffect(e.statusEffectId)) })
          : t("ui.skillEffectRemoveStatus");
      break;
    case "commandSummons":
      return t("ui.skillEffectCommandSummons", { percent: e.powerPercent ?? 100 });
    case "throwDice":
      return t("ui.skillEffectThrowDice", { amount: e.amount ?? 0, percent: e.offenseMultiplierPercent ?? 100, statLabel: sk.isMagic ? "Magic Power" : "Attack" });
    default:
      body = null;
  }
  return body === null ? null : t("ui.skillEffectBullet", { chance, body, targetSuffix });
}

function summonEffectLine(castId: string, rank = 1): string {
  const cast = getSummonCast(castId);
  const archetype = getSummonArchetype(cast.archetypeId);
  const head = archetype.passive
    ? t("ui.skillEffectSummonPassive", { name: archetype.name, aggro: cast.aggro })
    : t("ui.skillEffectSummon", { name: archetype.name, actions: cast.maxActions, aggro: cast.aggro });
  const skills = (archetype.signatureSkillIds ?? []).map((id) => getSummonSkill(id).name);
  const lines = [head];
  if (skills.length > 0) lines.push(t("ui.skillEffectSummonSkills", { skills: skills.join(", ") }));
  if (cast.healTriage && rank >= cast.healTriage.fromRank) lines.push(t("ui.skillEffectSummonTriage"));
  return lines.join("\n");
}

const DICE_COMMAND_KEYS: Record<string, DiceCommand> = { y: "press", f: "switch", d: "break" };

/** The lines for what the cast's die and face change, for a skill that declares them. */
function dieLines(sk: SkillDefinition): string[] {
  const lines: string[] = [];
  if (sk.preferredFace) lines.push(t("ui.skillPreferredFaceLine", { face: faceName(sk.preferredFace) }));
  const sides = dieSides(sk);
  const { chanceShift, potencyPercents, preferredFaceBonus } = sk.die ?? {};
  if (chanceShift) lines.push(t("ui.skillDieChanceLine", { sides: sides!, status: statusDisplayName(getStatusEffect(chanceShift.statusEffectId)), points: chanceShift.points.map(signed).join(" / ") }));
  if (potencyPercents) lines.push(t("ui.skillDiePotencyLine", { sides: sides!, percents: potencyPercents.map((p) => `${p}%`).join(" / ") }));
  if (preferredFaceBonus && sk.preferredFace) lines.push(t("ui.skillDieFaceBonusLine", { face: faceName(sk.preferredFace), points: preferredFaceBonus }));
  return lines;
}

/** What each character's passive and ability hold going into the round: Gear and repairs, Focus, counters, Grace and Clone actions. */
function turnCounterLines(game: Game): string[] {
  const { party, combat } = game.state;
  const graceIds = party.flatMap((c) => getClass(c.classId).passiveSkill.woundGraceSources?.statusEffectId ?? []);
  return party.filter((c) => c.isAlive).flatMap((c) => {
    const passive = getClass(c.classId).passiveSkill;
    const parts: string[] = [];
    if (passive.rankTokens) {
      parts.push(counterText(c, passive.rankTokens.statusEffectId));
      const held = combat?.queuedActions.filter((a) => a.actor.kind === "character" && a.actor.id === c.id).reduce((sum, a) => sum + (a.reservedTokens ?? 0), 0) ?? 0;
      if (held > 0) parts.push(t("ui.gearHeldStat", { held }));
    }
    const repair = ownPassiveRank(c)?.emergencyRepair;
    if (repair) {
      const left = Math.max(0, repair.perRoom - (c.emergencyRepair?.roomUses ?? 0));
      parts.push(t("ui.repairStat", { left, max: repair.perRoom }));
    }
    if (passive.focus) parts.push(counterText(c, passive.focus.statusEffectId));
    const counter = shownCounter(c, combat);
    if (counter) parts.push(t("ui.partyResourceStat", { ...counter }));
    for (const status of c.activeStatusEffects) {
      if (graceIds.includes(status.statusEffectId)) parts.push(`${statusLabel(getStatusEffect(status.statusEffectId), status)}${statusTurnsSuffix(status.turnsRemaining)}`);
    }
    for (const summon of game.ctx.summons) {
      if (summon.ownerId !== c.id || summon.hp <= 0 || getSummonArchetype(summon.archetypeId).passive) continue;
      parts.push(t("ui.turnStatusSummon", { name: summon.name, left: t("ui.summonActionsLeft", { left: summon.maxActions - summon.actionsTaken }) }));
    }
    return parts.length > 0 ? [t("ui.turnStatusLine", { name: c.name, parts: parts.join(t("ui.turnStatusGap")) })] : [];
  });
}

/** What the cast would draw from the caster's passive as things stand: Focus, and Toxicity built or spent. */
function castPreviewLines(game: Game, actor: Character, sk: SkillDefinition): string[] {
  const lines: string[] = [];
  const focus = focusDraw(actor, sk);
  if (focus) {
    const crit = focus.critChancePercent ? t("ui.skillFocusCrit", { chance: focus.critChancePercent }) : "";
    lines.push(t("ui.skillFocusLine", { stacks: focus.stacks, damage: focus.damagePercent, crit }));
  }
  const max = ownPassiveRank(actor)?.toxicityMax;
  if (sk.toxicity && !sk.fromItem && max !== undefined) {
    lines.push(t("ui.skillToxicityLine", { build: sk.toxicity.build }));
    lines.push(t("ui.skillReactionLine", { max, reaction: sk.toxicity.reaction.name, spend: sk.toxicity.spend }));
    // A single target is previewed in the target list instead.
    const reacting = sk.target !== "singleEnemy" && game.state.combat ? game.livingEnemyRefs().map((r) => getActorByRef(r, game.ctx) as Monster).filter((m) => toxicityAfter(actor, sk, m)?.reaction) : [];
    if (reacting.length > 0) lines.push(t("ui.skillReactingLine", { names: reacting.map((m) => m.name).join(", ") }));
  }
  return lines;
}

/** `actor`, when given, hides what its rank has not opened. */
export function skillMechanicLines(sk: SkillDefinition, actor?: Character): string[] {
  const lines: string[] = [];
  if (sk.sacrificeSummonsAttackPercent) lines.push(t("ui.skillSacrificeLine", { percent: sk.sacrificeSummonsAttackPercent }));
  if (sk.isUltimate) lines.push(t("ui.skillUltimateLine"));
  if (sk.executeBonus) {
    const { hpPercentThreshold, bonusDamageFlat, bonusDamagePercent } = sk.executeBonus;
    const bonus = [bonusDamageFlat ? `+${bonusDamageFlat}` : null, bonusDamagePercent ? `+${bonusDamagePercent}%` : null].filter((b) => b !== null).join(" and ");
    if (bonus !== "") lines.push(t("ui.skillExecuteBonusLine", { bonus, threshold: hpPercentThreshold }));
  }
  if (sk.conditionalBonus) {
    const status = statusDisplayName(getStatusEffect(sk.conditionalBonus.requiresStatusId));
    lines.push(t("ui.skillConditionalBonusLine", { percent: sk.conditionalBonus.ignoreDefensePercentBonus, status }));
    if (sk.conditionalBonus.consumesStatus) lines.push(t("ui.skillConsumesStatusLine", { status }));
  }
  if (sk.alliesStrikeFirst) lines.push(t("ui.skillAlliesStrikeFirstLine", { percent: sk.alliesStrikeFirst.offenseMultiplierPercent }));
  if (sk.extraTargetPerAlly) lines.push(t("ui.skillExtraTargetPerAllyLine"));
  if (sk.cannotBeIntercepted) lines.push(t("ui.skillCannotBeInterceptedLine"));
  const critPercents = new Set(
    (sk.effects ?? [])
      .filter((e) => e.kind === "damage" && (e.critChance ?? 0) > 0)
      .map((e) => Math.min(100, Math.round((e.critChance ?? 0) * 100 + BALANCE.combat.baseCritChancePercent)))
  );
  for (const percent of critPercents) lines.push(t("ui.skillCritChanceLine", { percent }));
  for (const e of sk.effects ?? []) {
    if (e.kind !== "damage") continue;
    if (e.damageRollFaces?.length) lines.push(t("ui.skillDamageRollLine", { faces: e.damageRollFaces.map((f) => `${f}%`).join(" / ") }));
    if (e.hitCountRange) lines.push(t("ui.skillHitCountLine", { min: e.hitCountRange.min, max: e.hitCountRange.max }));
    if (e.scalesWithStatusStacks) lines.push(t("ui.skillStatusStacksLine", { percent: e.scalesWithStatusStacks.percentPerStack, stat: e.scalesWithAttackAndMagic ? "Attack + Magic Power" : sk.isMagic ? "Magic Power" : "Attack", status: getStatusEffect(e.scalesWithStatusStacks.statusEffectId).name }));
    if (e.scalesWithDebuffCount) lines.push(t("ui.skillDebuffScalingLine", { percent: e.scalesWithDebuffCount.percentPerDebuff }));
    if (e.scalesWithAllyCount) lines.push(t("ui.skillAllyScalingLine", { percent: e.scalesWithAllyCount.percentPerAlly }));
    if (e.ignoreDefensePercent) lines.push(t("ui.skillIgnoreDefenseLine", { percent: e.ignoreDefensePercent }));
    if (e.lifestealPercent) lines.push(t("ui.skillLifestealLine", { percent: e.lifestealPercent }));
    if (e.lifestealPercent && e.lifestealPartySharePercent) lines.push(t("ui.skillLifestealShareLine", { percent: e.lifestealPartySharePercent }));
  }
  for (const e of sk.effects ?? []) {
    if (e.kind !== "applyStatusEffect" || !e.rankWeights?.length || !e.statusEffectId) continue;
    const total = e.rankWeights.reduce((sum, w) => sum + w, 0);
    const odds = e.rankWeights.flatMap((w, i) => (w > 0 ? [`${rankNumeral(i + 1)} ${Math.round((w / total) * 100)}%`] : [])).join(" · ");
    lines.push(t("ui.skillRankOddsLine", { status: getStatusEffect(e.statusEffectId).name, odds }));
  }
  for (const e of sk.effects ?? []) {
    if (e.kind === "throwDice" && e.damageRollFaces?.length) lines.push(t("ui.skillDiceFacesLine", { faces: e.damageRollFaces.map((f) => `${f}%`).join(" / ") }));
  }
  if (sk.coinFlip) {
    const { winFromFace, sides, loseSelfStatuses, resetCooldownOnLose } = sk.coinFlip;
    lines.push(t("ui.skillCoinFlipLine", { from: winFromFace, sides }));
    const statuses = (loseSelfStatuses ?? []).map((s) => statusDisplayName(getStatusEffect(s.statusEffectId))).join(", ");
    if (statuses) lines.push(t("ui.skillCoinFlipLoseLine", { statuses }));
    if (resetCooldownOnLose) lines.push(t("ui.skillCoinFlipResetLine"));
  }
  lines.push(...dieLines(sk));
  if (sk.grantsDice && (!actor || diceHandOf(actor))) lines.push(t("ui.skillGrantsDiceLine", { count: sk.grantsDice }));
  if (sk.alwaysHits) lines.push(t("ui.skillAlwaysHitsLine"));
  if (sk.hpCost) lines.push(t("ui.skillHpCostLine", { full: sk.hpCost.atFullHpPercent, low: sk.hpCost.atLowHpPercent, threshold: sk.hpCost.lowHpBelowPercent }));
  if (sk.targetsOtherAlliesOnly) lines.push(t("ui.skillOthersOnlyLine"));
  if (sk.allyInitiativeBonus) lines.push(t("ui.skillAllyInitiativeLine", { amount: sk.allyInitiativeBonus }));
  const initiative = casterInitiativeBonus(sk);
  if (initiative) lines.push(t("ui.skillInitiativeLine", { amount: initiative }));
  if (sk.casterHpBelowBonus) {
    const { hpPercentThreshold, offenseMultiplierPercentBonus, lifestealPercent } = sk.casterHpBelowBonus;
    lines.push(t(lifestealPercent ? "ui.skillCasterLowHpLifestealLine" : "ui.skillCasterLowHpLine", { threshold: hpPercentThreshold, percent: offenseMultiplierPercentBonus, lifesteal: lifestealPercent ?? 0 }));
  }
  return [...new Set(lines)];
}

export type CombatUiState = Extract<
  UiState,
  | { kind: "pickAction" }
  | { kind: "pickSkill" }
  | { kind: "skillDetail" }
  | { kind: "pickForm" }
  | { kind: "pickCommandMinion" }
  | { kind: "pickCommandSkill" }
  | { kind: "pickItemInCombat" }
  | { kind: "pickTarget" }
  | { kind: "roundResolved" }
  | { kind: "combatOver" }
>;

function skillMeta(actor: Character, sk: SkillDefinition): { dmgAmount: number | null; usesLeft: number | null } {
  const dmgEffect = sk.effects?.find((e) => e.kind === "damage");
  const overlay = dmgEffect && sk.effects?.find((e) => e.kind === "overlayForm");
  const caster = overlay ? structuredClone(actor) : actor;
  if (overlay) wearOverlay(caster, overlay.formId!, overlay.durationTurns!, []);
  const offensiveStat = dmgEffect?.scalesWithAttackAndMagic ? caster.attack + caster.magicPower : sk.isMagic ? caster.magicPower : caster.attack;
  const dmgAmount = dmgEffect ? Math.max(1, Math.round((dmgEffect.amount ?? 0) + offensiveStat * ((dmgEffect.offenseMultiplierPercent ?? 100) / 100))) : null;
  const usesLeft = sk.usesPerCombat !== undefined ? actor.usesRemainingThisCombat[sk.id] ?? sk.usesPerCombat : null;
  return { dmgAmount, usesLeft };
}

/** The minions the acting character can Command right now. */
function commandMinions(game: Game, actorRef: CombatantRef) {
  return game.state.combat ? commandableSummons(getActorByRef(actorRef, game.ctx) as Character, game.state.combat, game.ctx) : [];
}

/** The minion's signature skills, each as the caster would cast it through `command`. */
function commandSkillChoices(game: Game, ui: Extract<UiState, { kind: "pickCommandSkill" }>) {
  const summon = commandMinions(game, ui.actorRef).find((s) => s.id === ui.summonId);
  if (!summon) return [];
  return (getSummonArchetype(summon.archetypeId).signatureSkillIds ?? []).map((id) => ({ id, skill: commandedSkill(ui.skill, summon, id), base: getSummonSkill(id) }));
}

export function trySelectSkill(ctx: ScreenContext, actorRef: CombatantRef, skill: SkillDefinition, upgraded = false, summonCastId?: Id, diceCommand?: DiceCommand): void {
  const actor = getActorByRef(actorRef, ctx.game.ctx);
  if (upgraded && skill.effects?.some((e) => e.kind === "summon" && e.summonCastIds?.length) && summonCastId === undefined) {
    ctx.reportUnusable(t("errors.summonChoiceNeeded"));
    return;
  }
  const unusable = checkSkillUsable(actor, skill, ctx.game.ctx);
  if (unusable) {
    ctx.reportUnusable(t("ui.skillUnusableNamed", { skill: skill.name, reason: unusable.reason }));
    return;
  }
  if (shiftFormEffect(skill)) {
    ctx.setUi({ kind: "pickForm", actorRef, skill });
    return;
  }
  if (isCommandSkill(skill)) {
    if (commandMinions(ctx.game, actorRef).length === 0) {
      ctx.reportUnusable(t("ui.skillUnusableNamed", { skill: skill.name, reason: t("errors.commandNeedsMinion") }));
      return;
    }
    ctx.setUi({ kind: "pickCommandMinion", actorRef, skill });
    return;
  }
  if (skill.target === "singleEnemy" || skill.target === "singleAlly") {
    const allies = ctx.game
      .livingAllyRefs()
      .filter((r) => !(skill.targetsOtherAlliesOnly && r.kind === actorRef.kind && r.id === actorRef.id))
      .filter((r) => !(skillExcludesSummons(skill) && r.kind === "summon"));
    const candidates = skill.target === "singleEnemy" ? ctx.game.livingEnemyRefs() : allies;
    if (candidates.length === 0 && skill.target === "singleEnemy" && skill.slot === 0 && !upgraded) {
      const err = ctx.game.queue(actorRef, skill.id, [], { diceCommand });
      if (err) ctx.reportUnusable(err.reason);
      ctx.syncUiToGameState();
      return;
    }
    if (candidates.length === 0) {
      if (skill.target === "singleEnemy" && skill.slot === 0 && skill.mpCost === 0) {
        const error = ctx.game.queue(actorRef, skill.id, [], { diceCommand });
        if (error) ctx.reportUnusable(error.reason);
        ctx.syncUiToGameState();
      } else {
        const reason = t(skill.target === "singleEnemy" ? "ui.noTargetReachable" : "errors.cannotTargetSelf");
        ctx.reportUnusable(t("ui.skillUnusableNamed", { skill: skill.name, reason }));
      }
      return;
    }
    ctx.setUi({ kind: "pickTarget", actorRef, source: { kind: "skill", skill, upgraded, summonCastId, diceCommand }, candidates });
    return;
  }
  if (skill.target === "singleAllyOrEnemy") {
    const candidates = [...ctx.game.livingAllyRefs().filter((r) => !(skillExcludesSummons(skill) && r.kind === "summon")), ...ctx.game.livingEnemyRefs()];
    ctx.setUi({ kind: "pickTarget", actorRef, source: { kind: "skill", skill, upgraded, summonCastId, diceCommand }, candidates });
    return;
  }
  const targets = ctx.game.autoTargets(skill.target, actorRef) ?? [actorRef];
  const err = ctx.game.queue(actorRef, skill.id, targets, { upgraded, summonCastId, diceCommand });
  if (err) {
    ctx.reportUnusable(err.reason);
    return;
  }
  ctx.syncUiToGameState();
}


export function trySelectItem(ctx: ScreenContext, actorRef: CombatantRef, item: ItemDefinition): void {
  const actor = getActorByRef(actorRef, ctx.game.ctx);
  const unusable = checkItemUsable(actor, item.id, ctx.game.state.inventory);
  if (unusable) {
    ctx.reportUnusable(t("ui.itemUnusableNamed", { item: item.name, reason: unusable.reason }));
    return;
  }
  if (item.target === "singleEnemy" || item.target === "singleAlly" || item.target === "self") {
    const candidates = item.target === "singleEnemy" ? ctx.game.livingEnemyRefs() : ctx.game.livingAllyRefs();
    ctx.setUi({ kind: "pickTarget", actorRef, source: { kind: "item", item }, candidates });
    return;
  }
  const targets = ctx.game.autoTargets(item.target, actorRef) ?? [actorRef];
  const err = ctx.game.queueItem(actorRef, item.id, targets);
  if (err) ctx.reportUnusable(err.reason);
  ctx.syncUiToGameState();
}

export function handleKey(ctx: ScreenContext, ui: CombatUiState, key: KeyEvent, digit: number | null): void {
  switch (ui.kind) {
    case "pickAction": {
      const channeling = channelStatus(getActorByRef(ui.actorRef, ctx.game.ctx));
      if (channeling) {
        if (digit === 1) {
          ctx.game.holdChannel(ui.actorRef);
          ctx.syncUiToGameState();
        } else if (digit === 2) {
          ctx.game.breakChannel(ui.actorRef);
          ctx.setUi({ kind: "pickAction", actorRef: ui.actorRef });
        }
        break;
      }
      if (digit === 1) {
        ctx.setUi({ kind: "pickSkill", actorRef: ui.actorRef });
      } else if (digit === 2) {
        if (combatInventoryEntries(ctx.game.state.inventory).length === 0) {
          ctx.reportUnusable(t("ui.noItemsToUse"));
          break;
        }
        ctx.setUi({ kind: "pickItemInCombat", actorRef: ui.actorRef });
      }
      break;
    }
    case "pickSkill": {
      if (digit === null) break;
      const actor = getActorByRef(ui.actorRef, ctx.game.ctx) as Character;
      const skill = skillEntries(actor)[digit - 1];
      if (!skill) break;
      const unusable = checkSkillUsable(actor, skill, ctx.game.ctx);
      if (unusable) {
        ctx.reportUnusable(t("ui.skillUnusableNamed", { skill: skill.name, reason: unusable.reason }));
        break;
      }
      ctx.setUi({ kind: "skillDetail", actorRef: ui.actorRef, skill });
      break;
    }
    case "skillDetail": {
      const actor = getActorByRef(ui.actorRef, ctx.game.ctx) as Character;
      const command = DICE_COMMAND_KEYS[key.name];
      if (key.name === "return") trySelectSkill(ctx, ui.actorRef, ui.skill, ui.upgraded === true && canUpgradeSkill(actor, ui.skill), ui.upgraded && canUpgradeSkill(actor, ui.skill) ? ui.summonCastId : undefined, ui.diceCommand);
      else if (command && diceHandOf(actor)) {
        const reason = diceCommandBlocked(actor, ui.skill, command);
        if (reason) ctx.reportUnusable(reason);
        else ctx.setUi({ ...ui, diceCommand: ui.diceCommand === command ? undefined : command });
      }
      else if (key.name === "g" && canUpgradeSkill(actor, ui.skill)) ctx.setUi({ ...ui, upgraded: ui.upgraded !== true, summonCastId: undefined });
      else if (digit !== null && ui.upgraded && canUpgradeSkill(actor, ui.skill)) {
        const choice = upgradedSkill(actor, ui.skill).skill.effects?.find((e) => e.kind === "summon")?.summonCastIds?.[digit - 1];
        if (choice) {
          const reason = summonCastUnavailable(actor, choice, ctx.game.ctx);
          if (reason) ctx.reportUnusable(reason);
          else ctx.setUi({ ...ui, summonCastId: choice });
        }
      }
      break;
    }
    case "pickForm": {
      if (digit === null) break;
      const choice = formChoices(ctx.game, ui.actorRef, ui.skill)[digit - 1];
      if (!choice) break;
      const err = ctx.game.queue(ui.actorRef, ui.skill.id, [ui.actorRef], { formId: choice.formId });
      if (err) ctx.reportUnusable(err.reason);
      ctx.syncUiToGameState();
      break;
    }
    case "pickCommandMinion": {
      if (digit === null) break;
      const summon = commandMinions(ctx.game, ui.actorRef)[digit - 1];
      if (summon) ctx.setUi({ kind: "pickCommandSkill", actorRef: ui.actorRef, skill: ui.skill, summonId: summon.id });
      break;
    }
    case "pickCommandSkill": {
      if (digit === null) break;
      const choice = commandSkillChoices(ctx.game, ui)[digit - 1];
      if (!choice) break;
      const order = { summonId: ui.summonId, skillId: choice.id };
      const target = choice.skill.target;
      if (target === "singleEnemy" || target === "singleAlly") {
        const candidates = target === "singleEnemy" ? ctx.game.livingEnemyRefs() : ctx.game.livingAllyRefs();
        ctx.setUi({ kind: "pickTarget", actorRef: ui.actorRef, source: { kind: "command", skill: choice.skill, commandSkillId: ui.skill.id, order }, candidates });
        break;
      }
      const err = ctx.game.queueCommand(ui.actorRef, ui.skill.id, order, ctx.game.autoTargets(target, ui.actorRef) ?? [ui.actorRef]);
      if (err) ctx.reportUnusable(err.reason);
      ctx.syncUiToGameState();
      break;
    }
    case "pickItemInCombat": {
      if (digit === null) break;
      const { pageItems } = paginate(combatInventoryEntries(ctx.game.state.inventory), ctx.getListPage(), ITEM_PAGE_SIZE);
      const entry = pageItems[digit - 1];
      if (!entry) break;
      ctx.setUi({ kind: "itemDetail", item: entry.item, origin: { kind: "combat", actorRef: ui.actorRef } });
      break;
    }
    case "pickTarget": {
      if (digit === null) break;
      const target = ui.candidates[digit - 1];
      if (!target) break;
      const err =
        ui.source.kind === "skill"
          ? ctx.game.queue(ui.actorRef, ui.source.skill.id, [target], { upgraded: ui.source.upgraded, summonCastId: ui.source.summonCastId, diceCommand: ui.source.diceCommand })
          : ui.source.kind === "command"
            ? ctx.game.queueCommand(ui.actorRef, ui.source.commandSkillId, ui.source.order, [target])
            : ctx.game.queueItem(ui.actorRef, ui.source.item.id, [target]);
      if (err) ctx.reportUnusable(err.reason);
      ctx.syncUiToGameState();
      break;
    }
    case "roundResolved":
    case "combatOver": {
      if (ui.kind === "combatOver") {
        const wasVictory = ctx.game.state.combat?.outcome === "victory";
        const wasBossRoomVictory = ctx.game.clearFinishedCombat();
        ctx.setPendingCampOffer(wasVictory && !wasBossRoomVictory);
        if (wasBossRoomVictory) {
          ctx.syncUiToGameState();
          break;
        }
        const drops = ctx.game.state.lastRoomDrops;
        ctx.game.state.lastRoomDrops = null;
        if (drops && (drops.itemIds.length > 0 || drops.artifactIds.length > 0 || drops.abilityIds.length > 0 || drops.stardust)) {
          ctx.setUi({ kind: "roomReward", entries: buildRewardEntries(drops), stardust: drops.stardust ?? 0, viewing: null });
          break;
        }
        proceedAfterVictory(ctx);
        break;
      }
      ctx.syncUiToGameState();
      break;
    }
  }
}

export function renderMain(game: Game, ui: CombatUiState, page = 0): string | StyledText {
  const s = game.state;
  switch (ui.kind) {
    case "combatOver": {
      const combat = s.combat!;
      return combat.outcome === "victory" ? t("ui.combatOverVictory") : t("ui.combatOverDefeat");
    }

    case "roundResolved":
      return t("ui.roundResolved");

    case "pickAction": {
      const actor = getActorByRef(ui.actorRef, game.ctx) as Character;
      const channeling = channelStatus(actor);
      if (channeling) {
        const skill = getSkill(getStatusEffect(channeling.statusEffectId).channelSkillId!);
        return [
          t("ui.channelingTurn", { actor: actor.name, skill: skill.name, turns: channeling.turnsRemaining }),
          t("ui.channelHoldOption", { skill: skill.name }),
          t("ui.channelBreakOption", { skill: skill.name }),
        ].join("\n");
      }
      const hasItems = combatInventoryEntries(s.inventory).length > 0;
      const lines = [
        t("ui.turnOfChooseAction", { actor: actor.name }),
        t("ui.fightOption"),
        t("ui.useItemOption", { suffix: hasItems ? "" : t("ui.noItemsSuffix") }),
      ];
      const counters = turnCounterLines(game);
      if (counters.length > 0) lines.push("", ...counters);
      return lines.join("\n");
    }

    case "pickSkill": {
      const actor = getActorByRef(ui.actorRef, game.ctx) as Character;
      const lines: TextChunk[][] = [[plainChunk(t("ui.turnOfChooseSkill", { actor: actor.name }))]];
      skillEntries(actor).forEach((sk, i) => {
        const unusable = checkSkillUsable(actor, sk, game.ctx);
        const { usesLeft } = skillMeta(actor, sk);
        const usesSuffix = usesLeft !== null ? t("ui.usesLeftSuffix", { count: usesLeft }) : "";
        const cost = game.ctx.artifactPayment?.(actor, sk, true).mp ?? sk.mpCost;
        const head = skillMenuHead(i + 1, { ...sk, mpCost: cost }, usesSuffix);
        if (unusable) {
          lines.push([colorChunk(`${head} — ${unusable.reason}`, PALETTE.disabled)]);
        } else {
          const again = s.combat && repeatDue(actor, s.combat) ? t(isRepeatable(sk) ? "ui.releaseTwice" : "ui.releaseThenBasic") : null;
          const freed = s.combat && freeCastOf(actor, sk, s.party, s.combat) === "own" ? freeCastOutput(actor) : null;
          const release = [sk.slot === 0 ? basicAttackRelease(actor, s.party, s.combat) : null, freed, again].filter(Boolean).join(t("ui.skillRelease", { release: "" }));
          for (const line of skillRowLines(head, sk.shortDescription ?? sk.description, release)) lines.push([plainChunk(line)]);
        }
      });
      return joinLines(lines);
    }

    case "skillDetail": {
      const actor = getActorByRef(ui.actorRef, game.ctx) as Character;
      const canUpgrade = canUpgradeSkill(actor, ui.skill);
      const upgrade = ui.upgraded && canUpgrade ? upgradedSkill(actor, ui.skill) : null;
      const overchargePercent = upgrade?.overchargePercent ?? 0;
      const shown = upgrade ? overchargedSkill(upgrade.skill, overchargePercent) : ui.skill;
      const { dmgAmount, usesLeft } = skillMeta(actor, shown);
      const lines = [shown.name, "", t("ui.skillMpCostLine", { mp: game.ctx.artifactPayment?.(actor, shown, true).mp ?? shown.mpCost })];
      const basicUpgrade = ui.skill.slot === 0 ? basicAttackUpgrade(actor) : undefined;
      if (basicUpgrade) lines.push(t("ui.skillBasicUpgradeCooldown", { turns: basicUpgrade.cooldownTurns }));
      if (dmgAmount !== null) lines.push(t("ui.skillDamageLine", { amount: dmgAmount }));
      if (usesLeft !== null) lines.push(t("ui.skillUsesLeftLine", { count: usesLeft }));
      const combat = s.combat;
      const effectLines = [
        ...(shown.effects ?? [])
          .map((e) => skillEffectLine(e, shown, TARGET_SUFFIX, { caster: actor, overchargePercent, overlayTurns: actor.form?.overlay?.turnsRemaining, rank: upgrade?.rank ?? effectiveSkillRank(shown, actor.level), rolledCastId: upgrade && e.summonCastIds ? ui.summonCastId : combat?.rolledSummonCasts?.[actor.id] !== undefined ? rolledSummonCast(e, actor, combat) : undefined }))
          .filter((l): l is string => l !== null),
        ...skillMechanicLines(shown, actor),
        ...castPreviewLines(game, actor, shown),
      ];
      if (combat) {
        if (shown.effects?.some((effect) => effect.kind === "detonateDevices")) {
          effectLines.push(t("ui.skillDeviceCounts", deployedDeviceCounts(actor.id, combat, game.ctx)));
        }
        const crossing = previewTempoCrossings(shown, actor, combat, game.ctx);
        if (crossing) {
          effectLines.push(t("ui.skillTempoNextRound"));
          if (crossing.length > 0) effectLines.push(t("ui.skillTempoCrossing", { allies: crossing.map((ally) => ally.name).join(", ") }));
        }
      }
      const hand = diceHandOf(actor);
      if (hand) {
        lines.push("", t("ui.skillDetailEnterOption"));
        for (const [command, { cost }] of Object.entries(hand.commands) as [DiceCommand, { cost: number }][]) {
          const reason = diceCommandBlocked(actor, ui.skill, command);
          const option = t(`ui.diceCommand.${command}`, { cost, loss: hand.commands.break.capLoss });
          lines.push(`${option}${ui.diceCommand === command ? " *" : ""}${reason ? ` — ${reason}` : ""}`);
        }
      }
      if (effectLines.length > 0) lines.push("", t("ui.skillEffectsLabel"), ...effectLines);
      const summonPool = shown.effects?.find((e) => e.kind === "summon")?.summonCastIds;
      if (summonPool && combat) {
        lines.push("", t("ui.skillCoreUsage", summonCoreUsage(actor, game.ctx)));
        if (upgrade) {
          lines.push(t("ui.skillSummonChoices"));
          summonPool.forEach((id, index) => {
            const cast = getSummonCast(id);
            const reason = summonCastUnavailable(actor, id, game.ctx);
            lines.push(t("ui.skillSummonChoice", { key: index + 1, name: getSummonArchetype(cast.archetypeId).name, cores: cast.coreCost ?? 0, selected: ui.summonCastId === id ? " *" : "", reason: reason ? ` (${reason})` : "" }));
          });
        }
      }
      lines.push("", t("ui.descriptionLabel"), shown.description);
      if (!hand) lines.push("", t("ui.skillDetailEnterOption"));
      if (canUpgrade) {
        const tokens = rankTokenStacks(actor)!;
        lines.push(t(upgrade ? "ui.skillDetailDowngradeOption" : "ui.skillDetailUpgradeOption", { token: tokens.name, left: tokens.held, cost: rankTokenCost(actor, ui.skill) }));
      } else if (basicUpgrade && (actor.cooldownsRemaining[ui.skill.id] ?? 0) > 0) {
        lines.push(t("ui.skillBasicUpgradeCooling", { turns: actor.cooldownsRemaining[ui.skill.id]! }));
      }
      return lines.join("\n");
    }

    case "pickForm": {
      const lines = [t("ui.chooseShape")];
      formChoices(game, ui.actorRef, ui.skill).forEach((c, i) => lines.push(t("ui.shapeLine", { i: i + 1, shape: getForm(c.formId).name, buff: getStatusEffect(c.buffStatusId).name })));
      return lines.join("\n");
    }

    case "pickCommandMinion": {
      const lines = [t("ui.chooseCommandMinion")];
      commandMinions(game, ui.actorRef).forEach((summon, i) => lines.push(t("ui.commandMinionLine", { i: i + 1, name: summon.name, left: summon.maxActions - summon.actionsTaken })));
      return lines.join("\n");
    }

    case "pickCommandSkill": {
      const summon = game.ctx.summons.find((x) => x.id === ui.summonId);
      const lines = [t("ui.chooseCommandSkill", { summon: summon?.name ?? "" })];
      commandSkillChoices(game, ui).forEach(({ skill, base }, i) => {
        lines.push(t("ui.commandSkillLine", { i: i + 1, name: base.name, desc: base.description }));
        for (const effect of skill.effects ?? []) {
          const line = skillEffectLine(effect, skill);
          if (line) lines.push(line);
        }
      });
      return lines.join("\n");
    }

    case "pickItemInCombat": {
      const { pageItems, page: p, pages } = paginate(combatInventoryEntries(s.inventory), page, ITEM_PAGE_SIZE);
      const lines = [t("ui.chooseItemToUse")];
      pageItems.forEach(({ item, qty }, i) => {
        lines.push(t("ui.inventoryLine", { i: i + 1, name: `${itemIcon(item)} ${item.name}`, qty }));
        lines.push(t("ui.inventoryEffectLine", { effect: describeItemEffects(item) }));
      });
      if (pages > 1) lines.push(t("ui.pageIndicator", { page: p + 1, pages }));
      return lines.join("\n");
    }

    case "pickTarget": {
      const sourceName = ui.source.kind === "item" ? ui.source.item.name : ui.source.skill.name;
      const sourceTarget = ui.source.kind === "item" ? ui.source.item.target : ui.source.skill.target;
      const effects = ui.source.kind === "item" ? ui.source.item.effects : ui.source.skill.effects ?? [];
      const candidates = ui.candidates.map((ref) => ({ ref, actor: getActorByRef(ref, game.ctx) }));
      // Every enemy can be untargetable at once (an airborne Dragon): say so rather than show an empty list.
      const unreachable: TextChunk[][] = candidates.length === 0 ? [[colorChunk(t("ui.noTargetReachable"), PALETTE.dim)]] : [];
      const itemId = ui.source.kind === "item" ? ui.source.item.id : undefined;
      const options = targetChoiceLines(candidates, effects, sourceTarget === "singleAllyOrEnemy");
      if (itemId) {
        candidates.forEach(({ actor }, index) => {
          if (itemManaIsBlocked(itemId, actor)) options[index]?.push(colorChunk(` — ${t("errors.consumableMpBlocked")}`, PALETTE.disabled));
        });
      }
      if (ui.source.kind === "skill" && sourceTarget === "singleAllyOrEnemy") {
        const owner = getActorByRef(ui.actorRef, game.ctx) as Character;
        const skill = ui.source.skill;
        candidates.forEach(({ ref }, index) => {
          const enemy = ref.kind === "monster";
          const payment = game.ctx.artifactPayment?.(owner, skill, true, enemy);
          if (!payment || payment.mp === skill.mpCost && !payment.hp) return;
          const cost = t("ui.skillTargetCost", { mp: payment.mp, hp: payment.hp });
          const unusable = checkSkillUsable(owner, skill, game.ctx, enemy);
          options[index]?.push(unusable ? colorChunk(` — ${cost} · ${unusable.reason}`, PALETTE.disabled) : plainChunk(` — ${cost}`));
        });
      }
      if (ui.source.kind === "skill") {
        const owner = getActorByRef(ui.actorRef, game.ctx) as Character;
        const skill = ui.source.skill;
        candidates.forEach(({ ref, actor }, index) => {
          if (ref.kind === "monster" && rollsAgainstEnemy(skill, owner) && certainOnWatched(owner, actor, game.state.combat!)) options[index]?.push(colorChunk(t("ui.targetCannotMiss"), PALETTE.dim));
        });
        const damaging = skill.effects?.some((effect) => effect.kind === "damage");
        candidates.forEach(({ ref, actor }, index) => {
          if (ref.kind !== "monster" || !damaging) return;
          const percent = Math.round(Math.min(BALANCE.artifacts.damageBonusCapPercent, packDamagePercent(owner, actor, s.party, game.state.combat!)));
          if (percent > 0) options[index]?.push(colorChunk(t("ui.targetPackDamage", { percent }), PALETTE.dim));
        });
        candidates.forEach(({ ref, actor }, index) => {
          const threads = ref.kind === "monster" ? threadsOn(actor as Monster, s.party, game.state.combat!) : null;
          if (threads?.held) options[index]?.push(colorChunk(t("ui.targetThread", threads), PALETTE.dim));
        });
        candidates.forEach(({ ref, actor }, index) => {
          const after = ref.kind === "monster" ? toxicityAfter(owner, skill, actor as Monster) : undefined;
          if (after) options[index]?.push(colorChunk(t(after.reaction ? "ui.targetReaction" : "ui.targetToxicity", { ...after, reaction: after.reaction ?? "" }), after.reaction ? PALETTE.fearPanic : PALETTE.dim));
        });
      }
      const heading: TextChunk[][] = [[plainChunk(t("ui.chooseTargetFor", { source: sourceName }))]];
      const command = ui.source.kind === "skill" ? ui.source.diceCommand : undefined;
      const hand = command ? diceHandOf(getActorByRef(ui.actorRef, game.ctx) as Character) : undefined;
      if (command && hand) heading.push([plainChunk(t(`ui.targetDiceCommand.${command}`, { cost: hand.commands[command].cost, loss: hand.commands.break.capLoss }))]);
      return joinLines([...heading, ...options, ...unreachable]);
    }
  }
}

/** A hit roll, or a chance roll on one of its effects, and no coin flip that can still undo the hit. */
function rollsAgainstEnemy(skill: SkillDefinition, caster: Character): boolean {
  if (skill.coinFlip && !gambleCannotLose(caster)) return false;
  return (!skill.isUltimate && !skill.alwaysHits) || !!skill.effects?.some((effect) => effect.chance !== undefined);
}

export function renderFooter(ui: CombatUiState, game: Game, page = 0): string {
  switch (ui.kind) {
    // "Use item" stays listed with an empty bag, so the footer counts it.
    case "pickAction":
      return digitHint("ui.footerChooseAction", 2);
    case "pickSkill": {
      const actor = getActorByRef(ui.actorRef, game.ctx) as Character;
      return digitHint("ui.footerChooseSkillEsc", skillEntries(actor).length);
    }
    case "skillDetail": {
      const actor = getActorByRef(ui.actorRef, game.ctx) as Character;
      const pool = ui.upgraded && canUpgradeSkill(actor, ui.skill) ? upgradedSkill(actor, ui.skill).skill.effects?.find((e) => e.kind === "summon")?.summonCastIds : undefined;
      return pool?.length ? digitHint("ui.footerChooseBot", pool.length) : t("ui.footerSkillDetail");
    }
    case "pickForm":
      return digitHint("ui.footerChooseShapeEsc", formChoices(game, ui.actorRef, ui.skill).length);
    case "pickCommandMinion":
      return digitHint("ui.footerChooseMinionEsc", commandMinions(game, ui.actorRef).length);
    case "pickCommandSkill":
      return digitHint("ui.footerChooseSkillEsc", commandSkillChoices(game, ui).length);
    case "pickItemInCombat": {
      const { pageItems } = paginate(combatInventoryEntries(game.state.inventory), page, ITEM_PAGE_SIZE);
      return digitHint("ui.footerChooseItemEsc", pageItems.length);
    }
    case "pickTarget":
      return digitHint("ui.footerChooseTargetEsc", ui.candidates.length);
    case "roundResolved":
    case "combatOver":
      return t("ui.footerPressAnyKey");
  }
}
