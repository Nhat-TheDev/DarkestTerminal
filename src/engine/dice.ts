import type { Character, DiceCommand, FaceStat, LogEntry, SkillDefinition } from "../types";
import { getClass, ownPassiveRank } from "../data/classes";
import { getStatusEffect } from "../data/statusEffects";
import { t } from "../data/strings";
import { statsForLevel } from "./party";
import { expireStatusEffect, resolveSkillEffect } from "./resolver";
import type { Rng } from "./rng";

/** The class's hand, once the character's passive rank has opened it. */
export function diceHandOf(character: Character) {
  return ownPassiveRank(character)?.unlocksDice ? getClass(character.classId).dice : undefined;
}

export function diceCap(character: Character): number {
  const hand = getClass(character.classId).dice;
  if (!hand) return 0;
  return Math.max(hand.commands.break.minCap, hand.maxCount - (character.diceBreak?.capLoss ?? 0));
}

export function throwsDice(skill: SkillDefinition): boolean {
  return (skill.effects ?? []).some((effect) => effect.kind === "throwDice");
}

/** Faces on the die this cast rolls; undefined for a skill with no die of its own (a throw rolls one per die instead). */
export function dieSides(skill: SkillDefinition): number | undefined {
  return skill.coinFlip?.sides
    ?? (skill.effects ?? []).find((effect) => effect.kind === "damage" && effect.damageRollFaces?.length)?.damageRollFaces!.length
    ?? skill.die?.chanceShift?.points.length
    ?? skill.die?.potencyPercents?.length;
}

export function gambleCannotLose(character: Character): boolean {
  return character.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).coinFlipAlwaysWins);
}

function diceBroken(character: Character): boolean {
  return (character.diceBreak?.roomUses ?? 0) > 0;
}

/** Why `command` cannot go with this cast, or null when it can. */
export function diceCommandBlocked(actor: Character, skill: SkillDefinition, command: DiceCommand): string | null {
  const hand = diceHandOf(actor);
  if (!hand) return t("errors.noDiceCommands");
  const { cost } = hand.commands[command];
  const held = actor.dice ?? 0;
  if (held < cost) return t("errors.notEnoughDice");
  if (throwsDice(skill) && held - cost < 1) return t("errors.noDiceToThrow");
  if (command === "press") {
    if (diceBroken(actor)) return t("errors.pressBroken");
    if (skill.coinFlip && gambleCannotLose(actor)) return t("errors.pressRigged");
  }
  if (command === "switch" && !skill.preferredFace) return t("errors.switchNoFace");
  if (command === "break") {
    const { perRoom, capLoss, minCap } = hand.commands.break;
    if ((actor.diceBreak?.roomUses ?? 0) >= perRoom) return t("errors.breakUsed");
    if (hand.maxCount - (actor.diceBreak?.capLoss ?? 0) - capLoss < minCap) return t("errors.breakAtFloor");
  }
  return null;
}

/** The fee, and Break the Dice's effect, which holds from this cast on. */
export function payDiceCommand(actor: Character, command: DiceCommand, log: LogEntry[]): void {
  const hand = diceHandOf(actor)!;
  actor.dice = (actor.dice ?? 0) - hand.commands[command].cost;
  if (command !== "break") return;
  const held = actor.diceBreak;
  actor.diceBreak = { capLoss: (held?.capLoss ?? 0) + hand.commands.break.capLoss, roomUses: (held?.roomUses ?? 0) + 1 };
  actor.dice = Math.min(actor.dice, diceCap(actor));
  log.push({ text: t("combat.breakDice", { actor: actor.name, max: diceCap(actor) }), kind: "buff" });
}

/** One die, within the faces Break or a rigged gamble leaves, lifted by Press Your Luck. `announce` names the roll and a held press. */
export function rollDie(actor: Character, skill: SkillDefinition, sides: number, command: DiceCommand | undefined, rng: Rng, log: LogEntry[], announce: boolean): number {
  const commands = getClass(actor.classId).dice?.commands;
  const lowest = Math.max(
    diceBroken(actor) ? commands?.break.lowestFace ?? 1 : 1,
    skill.coinFlip && gambleCannotLose(actor) ? skill.coinFlip.winFromFace : 1
  );
  const rolled = rng.int(Math.min(lowest, sides), sides);
  if (announce) log.push({ text: t("combat.diceRolled", { actor: actor.name, face: rolled }), kind: "info" });
  if (command !== "press" || !commands) return rolled;
  const { upToFace, lift, chancePercent } = commands.press;
  if (rolled <= upToFace && rng.chance(chancePercent / 100)) {
    const lifted = Math.min(sides, rolled + lift);
    log.push({ text: t("combat.pressLifts", { actor: actor.name, from: rolled, to: lifted }), kind: "buff" });
    return lifted;
  }
  if (announce || rolled <= upToFace) log.push({ text: t("combat.pressHolds", { actor: actor.name, from: rolled }), kind: "info" });
  return rolled;
}

/** Which face this cast turns, without applying it; undefined when the cast turns none. */
export function rollFace(actor: Character, skill: SkillDefinition, command: DiceCommand | undefined, rng: Rng): FaceStat | undefined {
  const cls = getClass(actor.classId);
  const { faceStats, faceStatusIds } = cls.passiveSkill;
  if (!faceStats || !faceStatusIds || !ownPassiveRank(actor)?.faceWeights || skill.fromItem || !cls.skills.some((s) => s.id === skill.id)) return undefined;
  return command === "switch" && skill.preferredFace ? skill.preferredFace : rng.chance(0.5) ? faceStats[0] : faceStats[1];
}

/**
 * Turns the cast's face: one of the two `faceStats` takes the rank's `high`, the other its `low`, on the
 * class's base stat plus level growth. The difference rides on a status that `dropFace` takes off after
 * the cast, so the base stats never change and equipment and timed modifiers stay on top.
 */
export function turnFace(actor: Character, skill: SkillDefinition, command: DiceCommand | undefined, rng: Rng, log: LogEntry[], rolled?: FaceStat): FaceStat | undefined {
  const cls = getClass(actor.classId);
  const { faceStatusIds } = cls.passiveSkill;
  const weights = ownPassiveRank(actor)?.faceWeights;
  const face = rolled ?? rollFace(actor, skill, command, rng);
  const faceStats = cls.passiveSkill.faceStats;
  if (!face || !faceStats || !faceStatusIds || !weights) return undefined;
  log.push({ text: t("combat.turnsMask", { actor: actor.name, face: faceName(face) }), kind: "buff" });
  const base = statsForLevel(cls, actor.level);
  for (const stat of faceStats) {
    const shift = Math.round(base[stat] * (stat === face ? weights.high : weights.low)) - base[stat];
    if (shift === 0) continue;
    const ids = faceStatusIds[stat];
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: shift > 0 ? ids.up : ids.down, durationTurns: 1, amount: shift }, actor, actor, { log: [] });
  }
  return face;
}

export function faceName(face: FaceStat): string {
  return t(face === "attack" ? "ui.faceAttack" : "ui.faceMagicPower");
}

export function dropFace(actor: Character): void {
  const ids = Object.values(getClass(actor.classId).passiveSkill.faceStatusIds ?? {}).flatMap((pair) => [pair.up, pair.down]);
  for (const active of [...actor.activeStatusEffects]) if (ids.includes(active.statusEffectId)) expireStatusEffect(actor, active, { log: [] });
}
