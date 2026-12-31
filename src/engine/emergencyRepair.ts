import { getClass, ownPassiveRank } from "../data/classes";
import { getStatusEffect, isInert, statusDisplayName } from "../data/statusEffects";
import { t } from "../data/strings";
import type { Character, CombatState } from "../types";
import { outcome } from "./damageMath";
import { raisedHealing } from "./artifacts";
import { preserveRankTokens, removeStatusStacks } from "./statuses";

// Transient: marked and read within one turn, never saved.
const directlyHit = new WeakSet<Character>();

const attackLoss = new WeakMap<Character, number>();

/** An enemy took HP from `target`; DoT and self-inflicted loss are not marked. `attackHpLost` is the part a monster's attack took, not a reflect. */
export function noteDirectHit(target: Character, attackHpLost = 0): void {
  directlyHit.add(target);
  if (attackHpLost > 0) attackLoss.set(target, (attackLoss.get(target) ?? 0) + attackHpLost);
}

export function takeAttackLoss(target: Character): number {
  const lost = attackLoss.get(target) ?? 0;
  attackLoss.delete(target);
  return lost;
}

export function clearDirectHits(party: Character[]): void {
  for (const c of party) {
    directlyHit.delete(c);
    attackLoss.delete(c);
  }
}

/** Runs once an attack or cast is over, so no repair lands between its hits. */
export function runEmergencyRepairs(party: Character[], combat: CombatState): void {
  for (const c of party) {
    if (!directlyHit.delete(c) || !c.isAlive || c.hp <= 0 || isInert(c)) continue;
    const repair = ownPassiveRank(c)?.emergencyRepair;
    const tokens = getClass(c.classId).passiveSkill.rankTokens;
    if (!repair || !tokens || c.hp * 100 >= c.maxHp * repair.belowHpPercent) continue;
    const roomUses = c.emergencyRepair?.roomUses ?? 0;
    const roundUses = c.emergencyRepair?.round === combat.roundNumber ? c.emergencyRepair.roundUses : 0;
    const held = c.activeStatusEffects.find((s) => s.statusEffectId === tokens.statusEffectId)?.stacks ?? 0;
    if (roomUses >= repair.perRoom || roundUses >= repair.perRound || held < repair.tokenCost) continue;
    preserveRankTokens(c);
    removeStatusStacks(c, tokens.statusEffectId, repair.tokenCost, { log: [] });
    c.emergencyRepair = { roomUses: roomUses + 1, round: combat.roundNumber, roundUses: roundUses + 1 };
    const amount = raisedHealing(c, Math.max(1, Math.floor((c.maxHp * repair.restorePercent) / 100)));
    c.hp = Math.min(c.maxHp, c.hp + amount);
    const text = t("combat.emergencyRepair", { actor: c.name, amount, cost: repair.tokenCost, token: statusDisplayName(getStatusEffect(tokens.statusEffectId)), left: repair.perRoom - roomUses - 1 });
    combat.log.push({ text, kind: "heal", ...outcome(c, "heal") });
  }
}
