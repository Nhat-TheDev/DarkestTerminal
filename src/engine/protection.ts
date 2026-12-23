import { getClass, ownPassiveRank } from "../data/classes";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import type { Character, CombatState, LogEntry, Monster, SkillDefinition } from "../types";
import { isCharacter, type Actor, type ResolveContext } from "./actors";
import { outcome } from "./damageMath";
import { takeAttackLoss } from "./emergencyRepair";
import { applyStatusEffectToActor, applyTransferredDamage } from "./resolver";
import type { Rng } from "./rng";
import { adjustFear } from "./survival";

const standing = (c: Character) => c.isAlive && c.hp > 0 && !isInert(c);

/** Lowest HP share, then lowest current HP; a full tie is drawn. */
export function weakestAlly(allies: readonly Character[], rng: Rng): Character | undefined {
  let tied: Character[] = [];
  let best = [Infinity, Infinity] as const;
  for (const ally of allies) {
    const key = [ally.hp / ally.maxHp, ally.hp] as const;
    const order = key[0] - best[0] || key[1] - best[1];
    if (order < 0) [tied, best] = [[ally], key];
    else if (order === 0) tied.push(ally);
  }
  return tied.length > 1 ? rng.pick(tied) : tied[0];
}

/**
 * One monster attack's damage share. `order` puts the hurt allies first, weakest first, so the share goes to
 * the weakest one the attack actually hits.
 */
export function planDamageShare(attacker: Monster, targets: Actor[], party: Character[], combat: CombatState, rng: Rng): { order: Actor[]; share?: ResolveContext["shareIncomingHit"] } {
  const bearer = party.find((c) => standing(c) && ownPassiveRank(c)?.sharePercent !== undefined);
  if (!bearer) return { order: targets };
  const config = getClass(bearer.classId).passiveSkill.damageShare!;
  const usesThisRound = () => {
    const used = combat.damageShares?.[bearer.id];
    return used?.round === combat.roundNumber ? used.uses : 0;
  };
  if (usesThisRound() >= config.perRound) return { order: targets };
  const isHurt = (c: Character) => c !== bearer && c.hp * 100 <= c.maxHp * config.allyBelowHpPercent;
  const order: Actor[] = [];
  let hurt = [...new Set(targets.filter(isCharacter))].filter((c) => standing(c) && isHurt(c));
  while (hurt.length > 0) {
    const next = weakestAlly(hurt, rng)!;
    order.push(next);
    hurt = hurt.filter((c) => c !== next);
  }
  order.push(...targets.filter((target) => !order.includes(target)));
  const share: ResolveContext["shareIncomingHit"] = (ally, damage, ctx) => {
    const rank = ownPassiveRank(bearer)!;
    if (!isHurt(ally) || !standing(bearer) || usesThisRound() >= config.perRound) return 0;
    const below = config.allyBelowHpPercent / 100;
    const factor = Math.min(1, Math.max(0, (below - ally.hp / ally.maxHp) / (below - config.fullAtHpPercent / 100)));
    const percent = rank.sharePercent! + ((rank.shareLowHpPercent ?? rank.sharePercent!) - rank.sharePercent!) * factor;
    // The epsilon keeps a whole result from flooring one short.
    const amount = Math.min(Math.floor((damage * percent) / 100 + 1e-9), Math.floor((bearer.maxHp * rank.shareCapMaxHpPercent!) / 100), bearer.hp - 1);
    if (amount <= 0) return 0;
    (combat.damageShares ??= {})[bearer.id] = { round: combat.roundNumber, uses: usesThisRound() + 1 };
    applyTransferredDamage(bearer, ally, attacker, amount, ctx);
    if (rank.shareAttackerStatusId) markAttacker(bearer, attacker, rank.shareAttackerStatusId, rank.shareAttackerStatusTurns!, ctx.log);
    return amount;
  };
  return { order, share };
}

function markAttacker(bearer: Character, attacker: Monster, statusEffectId: string, turns: number, log: LogEntry[]): void {
  const lines: LogEntry[] = [];
  applyStatusEffectToActor(attacker, statusEffectId, turns, { log: lines }, undefined, undefined, undefined, undefined, attacker.id, bearer.id);
  const landed = lines.find((entry) => entry.statusLandedOf !== undefined);
  if (landed) landed.text = t("combat.flameCatches", { target: attacker.name });
  log.push(...lines);
}

/** Who `skill` leaves the owner's grace on; read before the cast, so the weakest is picked as the party stood. */
export function woundGraceRecipients(skill: SkillDefinition, source: Actor, targets: readonly Actor[], party: Character[], rng: Rng): Character[] {
  if (!isCharacter(source) || skill.fromItem) return [];
  const sources = getClass(source.classId).passiveSkill.woundGraceSources;
  const rank = ownPassiveRank(source);
  const grant = sources?.grants.find((g) => g.skillId === skill.id);
  if (!rank?.woundGrace || !grant || rank.rank < grant.fromRank) return [];
  if (grant.recipient === "target") return targets.filter(isCharacter);
  const allies = party.filter(standing);
  if (grant.recipient === "party") return allies;
  const weakest = weakestAlly(allies, rng);
  return weakest ? [weakest] : [];
}

export function placeWoundGrace(source: Character, recipients: Character[], log: LogEntry[]): void {
  const statusEffectId = getClass(source.classId).passiveSkill.woundGraceSources?.statusEffectId;
  const grace = ownPassiveRank(source)?.woundGrace;
  if (!statusEffectId || !grace) return;
  for (const ally of recipients) {
    if (!standing(ally)) continue;
    const held = ally.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId);
    const kept = held?.woundGrace && held.woundGrace.restorePercent > grace.restorePercent ? held : undefined;
    const { durationTurns, ...strength } = grace;
    applyStatusEffectToActor(ally, statusEffectId, kept?.durationTurns ?? durationTurns, { log }, undefined, undefined, undefined, undefined, undefined, source.id);
    const placed = ally.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId);
    if (placed) placed.woundGrace = kept?.woundGrace ?? strength;
  }
}

/** Runs once a monster's attack is over, after any Emergency Repair. */
export function resolveWoundGrace(party: Character[], combat: CombatState): void {
  for (const c of party) {
    const lost = takeAttackLoss(c);
    if (lost <= 0 || !standing(c)) continue;
    const active = c.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).restoresAfterAttack);
    const grace = active?.woundGrace;
    if (!active || !grace) continue;
    c.activeStatusEffects = c.activeStatusEffects.filter((s) => s !== active);
    const amount = Math.min(Math.floor((lost * grace.restorePercent) / 100), Math.floor((c.maxHp * grace.capMaxHpPercent) / 100), c.maxHp - c.hp);
    c.hp += amount;
    if (grace.fearRelief > 0) adjustFear(c, -grace.fearRelief);
    combat.log.push({ text: t("combat.grace", { target: c.name, amount }), kind: "heal", ...outcome(c, "heal") });
  }
}
