import type { ActiveStatusEffect, CombatState, Id, LogEntry, Monster, SkillEffect } from "../types";
import { getStatusEffect, statusDisplayName } from "../data/statusEffects";
import { t } from "../data/strings";
import { noteBasicAttack, runInSession, unitId } from "./logSession";
import { getDamageAttackVisual } from "../data/combatFx";
import { expireStatusEffect, isActorAlive, isPlayerSide, placedOffense, resolveSkillEffect, type Actor } from "./resolver";
import { findActor, getActorByRef, livingPlayerSideEnemyFacingRefs, livingTargetableMonsterRefs, sessionSnapshot, type EngineContext } from "./combatRefs";
import { ownedSummons } from "./combatSummons";

/** Sets off one detonating status still carried by a fallen actor; false once none is left. A blast that fells another bearer leaves its status for the next pass. */
export function detonateOneFromFallen(combat: CombatState, ctx: EngineContext, log: LogEntry[]): boolean {
  for (const { ref } of combat.combatants) {
    const bearer = getActorByRef(ref, ctx);
    if (isActorAlive(bearer)) continue;
    const active = bearer.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).detonation);
    if (!active) continue;
    detonateStatus(bearer, active, combat, ctx, log);
    return true;
  }
  return false;
}

/** Everyone a blast on `side`'s own side can reach: the living, targetable members of that side. */
function sideTargets(side: Actor, combat: CombatState, ctx: EngineContext): Actor[] {
  const refs = isPlayerSide(side) ? livingPlayerSideEnemyFacingRefs(combat, ctx) : livingTargetableMonsterRefs(combat, ctx);
  return refs.map((ref) => getActorByRef(ref, ctx));
}

interface PlacedBlast {
  damageType?: SkillEffect["damageType"];
  isMagic?: boolean;
  statusDisplayName: string;
  offense: number;
  potencyPercent?: number;
}

/** `share` scales the whole hit, the flat amount and the offense alike. */
function blastTarget(source: Actor, target: Actor, hit: { amount: number; offenseMultiplierPercent: number }, blast: PlacedBlast, combat: CombatState, ctx: EngineContext, log: LogEntry[], share = 1): void {
  noteBasicAttack(combat, source, target);
  resolveSkillEffect({ kind: "damage", amount: hit.amount * share, offenseMultiplierPercent: hit.offenseMultiplierPercent * share, damageType: blast.damageType }, source, target, {
    log,
    isMagic: blast.isMagic,
    skillName: blast.statusDisplayName,
    attackVisual: getDamageAttackVisual(blast.damageType ?? (blast.isMagic ? "magic" : "physical")),
    offensiveStatOverride: blast.offense,
    bonusDamagePercent: blast.potencyPercent === undefined ? undefined : blast.potencyPercent - 100,
    party: ctx.party, rollDamage: () => ctx.rng.next(),
    noReflect: true,
  });
}

/**
 * Sets off a `detonation` status and every other one of the same caster on its bearer, together: they leave the bearer, then
 * hit its whole side (the bearer too while alive) in the order they were placed, each with the offense and potency frozen
 * on it. The bearer takes the full blast, everyone else `splashPercent` of it, and each bomb after the first is
 * `volleyFalloffPercent` weaker than the one before. Gone before they hit, so a blast can never set the same status off twice.
 */
export function detonateStatus(bearer: Actor, active: ActiveStatusEffect, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (!getStatusEffect(active.statusEffectId).detonation || !bearer.activeStatusEffects.includes(active)) return;
  const volley = bearer.activeStatusEffects.filter((s) => getStatusEffect(s.statusEffectId).detonation && s.sourceId === active.sourceId);
  for (const bomb of volley) expireStatusEffect(bearer, bomb, { log: [] });
  const source = findActor(active.sourceId, ctx) ?? bearer;
  const targets = sideTargets(bearer, combat, ctx);
  if (isActorAlive(bearer) && !targets.includes(bearer)) targets.push(bearer);
  runInSession(
    combat,
    unitId(source),
    () => {
      let share = 1;
      volley.forEach((bomb, index) => {
        const def = getStatusEffect(bomb.statusEffectId);
        if (index > 0) share *= 1 - (def.volleyFalloffPercent ?? 0) / 100;
        const detonation = def.detonation!;
        const blast: PlacedBlast = { ...detonation, statusDisplayName: statusDisplayName(def), offense: bomb.sourceOffense ?? 0, potencyPercent: bomb.potencyPercent };
        log.push({ text: t("combat.detonation", { status: statusDisplayName(def), bearer: bearer.name }), kind: "attack" });
        for (const target of targets) {
          if (!isActorAlive(target)) continue;
          const reach = target === bearer ? 1 : detonation.splashPercent / 100;
          blastTarget(source, target, detonation, blast, combat, ctx, log, share * reach);
          if (detonation.statusEffectId && isActorAlive(target) && (detonation.statusChance === undefined || ctx.rng.chance(detonation.statusChance))) {
            resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: detonation.statusEffectId, durationTurns: detonation.statusDurationTurns }, source, target, { log, potencyPercent: bomb.potencyPercent });
          }
        }
      });
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

/** Lays a status on the battlefield: its own entry, with its own turns, strength frozen as for a bomb. */
export function placeFieldStatus(effect: SkillEffect, source: Actor, combat: CombatState, ctx: EngineContext, log: LogEntry[], potencyPercent: number): void {
  if (!effect.statusEffectId) return;
  const def = getStatusEffect(effect.statusEffectId);
  const turns = effect.durationTurns ?? 1;
  const entry: ActiveStatusEffect = {
    statusEffectId: def.id,
    turnsRemaining: turns,
    durationTurns: turns,
    appliedAmounts: {},
    sourceId: source.id,
    sourceOffense: placedOffense(def.id, source, effect, { log }),
    ...(potencyPercent !== 100 ? { potencyPercent } : {}),
  };
  (combat.field ??= []).push(entry);
  log.push({ text: t("combat.fieldPlaced", { actor: source.name, status: statusDisplayName(def) }), kind: "info", ...(effect.animation ? { effect: { targetId: source.id, sourceId: source.id, visual: effect.animation } } : {}) });
}

/** Every status on the field counts down once at the round's end, like a status on an actor, and leaves at zero without going off. */
export function tickField(combat: CombatState): void {
  if (!combat.field?.length) return;
  for (const entry of combat.field) {
    if (entry.turnsRemaining !== undefined) entry.turnsRemaining -= 1;
  }
  combat.field = combat.field.filter((entry) => (entry.turnsRemaining ?? 0) > 0);
}

/**
 * After a monster's damaging action, every `stepTrigger` status on the field rolls its chance, in the order they were placed,
 * so the more mines are out the likelier it is that one goes off; the first hit sets them off with that monster standing on them.
 */
export function rollMineStep(monster: Monster, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (!isActorAlive(monster)) return;
  for (const entry of (combat.field ?? []).filter((s) => getStatusEffect(s.statusEffectId).stepTrigger)) {
    if (!ctx.rng.chance(getStatusEffect(entry.statusEffectId).stepTrigger!.chance)) continue;
    detonateMine(entry.sourceId, monster, combat, ctx, log);
    return;
  }
}

function laidMines(sourceId: Id | undefined, combat: CombatState): ActiveStatusEffect[] {
  return (combat.field ?? []).filter((s) => getStatusEffect(s.statusEffectId).stepTrigger && s.sourceId === sourceId);
}

/**
 * Takes every `stepTrigger` status `sourceId` laid off the field, then the stepped-on actor takes them as one volley, in the order
 * they were placed, each `volleyFalloffPercent` weaker than the one before, and the rest of its side takes `splashPercent` of each.
 * With nobody named, a random one of the monsters stands on them.
 */
export function detonateMine(sourceId: Id | undefined, steppedOn: Actor | undefined, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const volley = laidMines(sourceId, combat);
  if (volley.length === 0) return;
  combat.field = combat.field!.filter((s) => !volley.includes(s));
  const stepper = steppedOn ?? (() => {
    const monsters = livingTargetableMonsterRefs(combat, ctx);
    return monsters.length > 0 ? getActorByRef(ctx.rng.pick(monsters), ctx) : undefined;
  })();
  if (!stepper) return;
  const targets = sideTargets(stepper, combat, ctx);
  if (isActorAlive(stepper) && !targets.includes(stepper)) targets.push(stepper);
  const source = findActor(sourceId, ctx) ?? stepper;
  runInSession(
    combat,
    unitId(source),
    () => {
      log.push({ text: t("combat.mineDetonation", { actor: stepper.name }), kind: "attack" });
      let share = 1;
      volley.forEach((mine, index) => {
        const def = getStatusEffect(mine.statusEffectId);
        if (index > 0) share *= 1 - (def.volleyFalloffPercent ?? 0) / 100;
        const trigger = def.stepTrigger!;
        const blast: PlacedBlast = { ...trigger, statusDisplayName: statusDisplayName(def), offense: mine.sourceOffense ?? 0, potencyPercent: mine.potencyPercent };
        for (const target of targets) {
          if (!isActorAlive(target)) continue;
          const reach = target === stepper ? 1 : trigger.splashPercent / 100;
          blastTarget(source, target, trigger.primary, blast, combat, ctx, log, share * reach);
        }
      });
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

export function placedBombs(sourceId: Id, combat: CombatState, ctx: EngineContext): { bearer: Actor; active: ActiveStatusEffect }[] {
  return combat.combatants.flatMap(({ ref }) => {
    const bearer = getActorByRef(ref, ctx);
    return bearer.activeStatusEffects.filter((s) => getStatusEffect(s.statusEffectId).detonation && s.sourceId === sourceId).map((active) => ({ bearer, active }));
  });
}

/** What is out now, not a prediction of which devices will survive to the cast. */
export function deployedDeviceCounts(sourceId: Id, combat: CombatState, ctx: EngineContext): { bombs: number; mines: number; automata: number } {
  return {
    bombs: placedBombs(sourceId, combat, ctx).length,
    mines: laidMines(sourceId, combat).length,
    automata: ownedSummons(sourceId, ctx).filter((summon) => summon.deathBurst).length,
  };
}
