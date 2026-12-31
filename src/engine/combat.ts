import { decayToxicity } from "./formula";
import { getArchetype, getBossTelegraph } from "../data/monsters";
import { diceCap, diceHandOf } from "./dice";
import { isMonster, isSummon } from "./actors";
import { artifactDirectDamageExposure } from "./damageMath";
import type { ArtifactAttackProfile, ArtifactDamageTarget, ArtifactEvent, ArtifactEventToken, ArtifactGuardRecovery, ArtifactHealRecipient, ArtifactHostileTarget, ArtifactOffense, ArtifactRecovery, CleansedArtifactStatus, DirectArtifactAction, Id, ActiveStatusEffect, Character, Combatant, CombatantRef, CombatState, LogEntry, Monster, SkillDefinition } from "../types";
import { getClass } from "../data/classes";
import { activeStatusCombatStatSum, characterBaseStats } from "./party";
import { leaveForm, tickOverlay, wearShape } from "./forms";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { formShell } from "./monsterShell";
import { autoDamageEntries } from "./artifacts";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { fearGainForRound, applyDyingDamage, applyRoundFear, applyVictoryFearRelief, isPartyDying } from "./survival";
import { absorbFearGain, initPartyResource, partyResourcePowerPercent } from "./partyResource";
import { advanceBar, noteQuartersLost } from "./monsterBars";
import { fadeDamageMemory, fillTelegraphMeter, finishMonsterTurn, runMonsterTurn } from "./monsterAI";
import { noteAffected, noteBasicAttack, noteDotEffect, noteFearChange, noteLostTurn, noteMiss, runInSession, runTicksInSession, unitId } from "./logSession";
import { getBasicAttackVisual, getReactionVisual } from "../data/combatFx";
import {
  applyStatusEffectToActor,
  damageReaction,
  damageTakenMultiplier,
  expireStatusEffect,
  isActorAlive,
  isCharacter,
  isPlayerSide,
  noteDamageTaken,
  preserveRankTokens,
  resolveSkillEffect,
  rollHits,
  specialStatusSnapshot,
  tickDotEffects,
  tickSpecialEffects,
  tickStatModEffects,
  type Actor,
} from "./resolver";
import {
  getActorByRef,
  isCombatOver,
  isUntargetable,
  livingCharacterRefs,
  livingMonsterRefs,
  livingTargetableMonsterRefs,
  refEquals,
  sessionSnapshot,
  snapshotCombatants,
  tagLogRange,
  type EngineContext,
} from "./combatRefs";
import { syncConductedAuras, tickSummonLife } from "./combatSummons";
import { detonateStatus, tickField } from "./combatDevices";
import { gainRankTokens, shutOut } from "./combatHits";
import { clearDirectHits, runEmergencyRepairs } from "./emergencyRepair";
import { resolveWoundGrace } from "./protection";
import { releaseReservedTokens } from "./combatQueue";
import { afterDeaths } from "./combatCast";
import { actionDefinition, rollSummonPools } from "./combatQueue";
import { forgetFalls, releaseHeld, watchFalls } from "./abilitySaves";
import { abilityStatusContext, castPower, forgetRound, healAtRoundEnd, noteDamageDealt, buildForm, noteHpLost, ownDamagePercentOn, noteRoundCountdown, forgetRoundCountdown } from "./abilityFight";
import { formShells, regrowShells, settleBrokenShells } from "./abilityShell";
import { setSeals, settleBrokenSeals, takeSeals } from "./abilitySeals";
import { pullEnemies } from "./abilityPull";
import { endChannelBoundStatuses, refundQueuedAction, runCharacterTurn, healAtTurnStart, runSummonTurn } from "./combatTurns";

export {
  autoResolveTargets,
  FIELD_SNAPSHOT_ID,
  getActorByRef,
  hasStunningStatus,
  isCombatOver,
  livingCharacterRefs,
  livingMonsterRefs,
  livingPlayerCastTargetRefs,
  livingPlayerSideEnemyFacingRefs,
  livingSummonRefs,
  livingTargetableMonsterRefs,
  snapshotCombatants,
  tagLogRange,
  tagPartySnapshotRange,
  type EngineContext,
} from "./combatRefs";
export {
  dismissOrphanedMonsterSummons,
  dismissSummonsAtCombatEnd,
  rolledSummonCast,
  spawnAdditionalSummon,
  summonCastUnavailable,
  summonCoreUsage,
} from "./combatSummons";
export { deployedDeviceCounts, detonateMine, detonateStatus, rollMineStep } from "./combatDevices";
export { answerEnemyHits, applyMonsterHitFear, coinFlipWinChance, onStruckByMonster, passiveDebuffResistPercent } from "./combatHits";
export { applySkillEffects } from "./combatCast";
export {
  allLivingCharactersHaveQueuedActions,
  channelStatus,
  checkItemUsable,
  itemManaIsBlocked,
  checkSkillUsable,
  commandableSummons,
  commandedSkill,
  holdChannel,
  isCommandSkill,
  queueAction,
  queueCommand,
  queueItemAction,
  skillExcludesSummons,
  withBasicAttackOverride,
  type QueueActionError,
} from "./combatQueue";
export { applyOnActStatuses, breakChannel, rollSelfHarmOnAct } from "./combatTurns";

export function startCombat(roomId: string, monsterIds: string[], ctx: EngineContext, isBossFight: boolean): CombatState {
  // A summon never outlives its combat. Emptied in place: a round's context shares this array.
  ctx.summons.length = 0;
  for (const c of ctx.party) {
    preserveRankTokens(c);
    forgetRound(c);
    // Round numbers restart with each fight; the room count carries on.
    if (c.emergencyRepair) c.emergencyRepair.roundUses = 0;
    c.usesRemainingThisCombat = {};
    c.cooldownsRemaining = {};
    const hand = diceHandOf(c);
    if (hand) c.dice = Math.min(hand.startCount, diceCap(c));
    else delete c.dice;
    const shape = getClass(c.classId).defaultFormId;
    if (shape) wearShape(c, shape, []);
  }
  const combatants: Combatant[] = [
    ...ctx.party.filter((c) => c.isAlive).map((c) => ({ ref: { kind: "character" as const, id: c.id }, speed: c.speed })),
    ...monsterIds.map((id) => {
      const m = ctx.monsters.find((mo) => mo.id === id)!;
      return { ref: { kind: "monster" as const, id: m.id }, speed: m.speed };
    }),
  ];
  ctx.initializeCombatArtifacts?.(ctx.monsters.filter((monster) => monsterIds.includes(monster.id) && monster.hp > 0));
  for (const id of monsterIds) formShell(ctx.monsters.find((m) => m.id === id)!, ctx.rng);
  const combat: CombatState = {
    roomId,
    combatants,
    roundNumber: 1,
    phase: "command",
    queuedActions: [],
    turnQueue: [],
    activeTurnIndex: 0,
    isBossFight,
    log: [{ text: t("combat.started"), kind: "info" }],
  };
  formShells(ctx.party, combat);
  setSeals(ctx.party, combat);
  initPartyResource(combat, ctx);
  rollSummonPools(combat, ctx);
  return combat;
}

function isSummonSkill(def: SkillDefinition): boolean {
  return (def.effects ?? []).some((e) => e.kind === "summon");
}

/** Initiative the caster of `def` gains in the round it is queued. */
export function casterInitiativeBonus(def: SkillDefinition): number {
  return (def.initiativeBonus ?? 0) + (def.isBuff && !isSummonSkill(def) ? BALANCE.combat.buffInitiativeBonus : 0);
}

/** What this round's queued actions add to a combatant's speed to make its Initiative. */
export function initiativeBonus(ref: CombatantRef, combat: CombatState): number {
  if (ref.kind !== "character") return 0;
  return combat.queuedActions.reduce((sum, { actor, source }) => {
    if (actor.kind !== "character") return sum;
    const def = actionDefinition(source);
    return sum + (refEquals(actor, ref) ? casterInitiativeBonus(def) : def.allyInitiativeBonus ?? 0);
  }, 0);
}

function actsLast(actor: Actor): boolean {
  if (!actor.activeStatusEffects.some((status) => getStatusEffect(status.statusEffectId).actsLast)) return false;
  if (!isMonster(actor) || actor.tier !== "boss") return true;
  const telegraph = getBossTelegraph(getArchetype(actor.archetypeId), actor.barIndex);
  // The meter fills one more icon as the turn starts.
  return !telegraph || (actor.telegraphMeter ?? 0) + 1 < telegraph.meterLength;
}

function buildTurnQueue(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  const living = combat.combatants.filter((c) => isActorAlive(getActorByRef(c.ref, ctx)));
  for (const c of living) c.speed = getActorByRef(c.ref, ctx).speed;
  const orderKey = (c: Combatant) => {
    if (c.ref.kind === "character" && combat.abilityFight?.[c.ref.id]?.actsFirst) return Infinity;
    if (actsLast(getActorByRef(c.ref, ctx))) return -Infinity;
    return c.speed + initiativeBonus(c.ref, combat);
  };
  const sorted = [...living].sort((a, b) => {
    const bKey = orderKey(b);
    const aKey = orderKey(a);
    if (bKey !== aKey) return bKey - aKey;
    if (a.ref.kind !== b.ref.kind) return a.ref.kind === "character" ? -1 : 1;
    return 0;
  });
  for (const state of Object.values(combat.abilityFight ?? {})) delete state.actsFirst;
  return sorted.map((c) => c.ref);
}

/** Which characters would pass a foe at next round's base speed if the cast's tempo effects land. */
export function previewTempoCrossings(skill: SkillDefinition, source: Actor, combat: CombatState, ctx: EngineContext): Character[] | undefined {
  if (skill.target !== "allAlliesAndEnemies") return undefined;
  const power = isCharacter(source) ? castPower(source, skill, combat, skill.slot !== 0, ctx.party) : undefined;
  const speedEffects = (skill.effects ?? []).filter((effect) => {
    if (effect.kind !== "applyStatusEffect" || !effect.statusEffectId || (effect.durationTurns ?? 1) + (power?.statusTurns ?? 0) < 2 ||
      effect.target !== undefined || effect.statusByTargetRole || effect.alsoApplyStatusEffectIds?.length || effect.rankWeights) return false;
    const def = getStatusEffect(effect.statusEffectId);
    return (!def.tickCategory || def.tickCategory === "statMod") && def.perTurnEffects.length > 0 &&
      def.perTurnEffects.every((tick) => tick.kind === "modifyCombatStat" && tick.combatStat === "speed");
  });
  if (speedEffects.length === 0) return undefined;
  const potencyPercent = 100 + partyResourcePowerPercent(source, skill, combat, ctx) + (power?.outputPercent ?? 0);
  const estimate = (actor: Actor, apply: boolean) => {
    const projected = structuredClone(actor);
    const log: LogEntry[] = [];
    if (apply) for (const effect of speedEffects) {
      if (effect.appliesToRelation && (effect.appliesToRelation === "ally") !== isPlayerSide(actor)) continue;
      if (effect.excludesCaster && source.id === actor.id) continue;
      resolveSkillEffect(effect, source, projected, { log, potencyPercent, ...(power && abilityStatusContext(power, potencyPercent)) });
    }
    tickStatModEffects(projected, { log });
    return projected.speed;
  };
  const foes = livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx))
    .map((actor) => ({ before: estimate(actor, false), after: estimate(actor, true) }));
  return livingCharacterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx) as Character).filter((actor) => {
    const before = estimate(actor, false), after = estimate(actor, true);
    return foes.some((foe) => before < foe.before && after >= foe.after);
  });
}

/** Party-wide fear has no actor or line of its own, so a hidden entry carries the session. */
function runFearSession(combat: CombatState, ctx: EngineContext, changeFear: () => Character[]): void {
  runInSession(
    combat,
    null,
    () => {
      const changed = changeFear();
      for (const c of changed) {
        noteAffected(combat, c);
        noteFearChange(combat, c);
      }
      if (changed.length > 0) combat.log.push({ text: "", kind: "info", hidden: true });
    },
    { cause: "fear", snapshot: sessionSnapshot(combat, ctx) }
  );
}

function runArtifactAutoDamage(combat: CombatState, ctx: EngineContext): void {
  runInSession(
    combat,
    null,
    () => {
      for (const character of ctx.party) {
        if (!character.isAlive) continue;
        for (const { effect, sourceName } of autoDamageEntries(character)) {
          const alive = livingTargetableMonsterRefs(combat, ctx);
          if (alive.length === 0) return;
          const target = getActorByRef(ctx.rng.pick(alive), ctx) as Monster;
          noteAffected(combat, character);
          noteBasicAttack(combat, character, target);
          if (effect.offenseMultiplierPercent !== undefined) {
            const base = characterBaseStats(character);
            resolveSkillEffect(
              { kind: "damage", animation: getReactionVisual("autoDamage", effect.animation), amount: effect.amount, offenseMultiplierPercent: effect.offenseMultiplierPercent },
              character,
              target,
              {
                log: combat.log,
                isMagic: effect.isMagic,
                skillName: sourceName,
                offensiveStatOverride: effect.isMagic ? base.magicPower : base.attack,
                isCrit: false,
                floorDepth: ctx.floorDepth, party: ctx.party, rollDamage: () => ctx.rng.next(),
              }
            );
            continue;
          }
          const amount = Math.round(effect.amount * damageTakenMultiplier(target) * (1 + artifactDirectDamageExposure(character, target) / 100));
          const hpBefore = target.hp;
          target.hp = Math.max(0, target.hp - amount);
          noteQuartersLost(target);
          const hpLost = hpBefore - target.hp;
          noteDamageTaken(target, character.id, hpBefore - target.hp);
          if (target.hp <= 0) advanceBar(target, combat.log);
          combat.log.push({ text: t("combat.artifactAutoDamage", { character: character.name, amount, target: target.name }), kind: "attack", ...damageReaction(target, hpLost, getReactionVisual("autoDamage", effect.animation), character.id) });
        }
      }
    },
    { cause: "artifact", snapshot: sessionSnapshot(combat, ctx) }
  );
}

/** Fires before the monster's turn. True when that turn must be skipped (interrupted or killed); the status is consumed either way. */
function tryTriggerOverwatch(monsterRef: CombatantRef, combat: CombatState, ctx: EngineContext): boolean {
  const watcher = ctx.party.find((c) => c.isAlive && !isInert(c) && c.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).triggersOverwatch));
  if (!watcher) return false;
  // A monster that cannot be targeted (airborne) is not shot at, and the primed shot waits for one that can be.
  if (isUntargetable(getActorByRef(monsterRef, ctx))) return false;
  const active = watcher.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).triggersOverwatch)!;
  const def = getStatusEffect(active.statusEffectId);

  return runInSession(
    combat,
    watcher.id,
    () => {
      const target = getActorByRef(monsterRef, ctx) as Monster;
      if (!isActorAlive(target)) {
        expireStatusEffect(watcher, active, { log: combat.log });
        return false;
      }
      // Before the accuracy roll: a missed shot still marks its target.
      noteBasicAttack(combat, watcher, target);
      if (!rollHits(watcher, target, ctx.party, () => ctx.rng.next())) {
        noteMiss(combat, target);
        expireStatusEffect(watcher, active, { log: combat.log });
        combat.log.push({ text: t("combat.overwatchMiss", { actor: watcher.name, target: target.name }), kind: "info" });
        return false;
      }
      const interrupts = def.interruptChance === undefined || ctx.rng.chance(def.interruptChance);
      const hitText = interrupts ? "combat.overwatchHit" : "combat.overwatchHitNoInterrupt";
      combat.log.push({ text: t(hitText, { actor: watcher.name, target: target.name }), kind: "attack" });
      resolveSkillEffect({ kind: "damage", animation: getBasicAttackVisual("classes", watcher.classId), amount: def.overwatchShot?.amount ?? 0, offenseMultiplierPercent: def.overwatchShot?.offenseMultiplierPercent }, watcher, target, {
        log: combat.log,
        floorDepth: ctx.floorDepth, party: ctx.party, rollDamage: () => ctx.rng.next(), ownStrike: true,
        castDamagePercent: (foe) => ownDamagePercentOn(watcher, foe, combat),
        shutsOutContact: (hero, touch) => shutOut(touch, hero, ctx.party, combat, combat.log),
      });
      noteDamageDealt(watcher);
      expireStatusEffect(watcher, active, { log: combat.log });
      // A killed monster has no turn left to lose.
      if (interrupts && isActorAlive(target)) noteLostTurn(combat, target);
      return interrupts || !isActorAlive(target);
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

export function recordHostileHpLoss(ctx: EngineContext, targetId: Id, attackerId: Id): void {
  const history = ctx.hostileDamageByOwner;
  if (!history) return;
  const attackers = history.get(targetId) ?? new Set<Id>();
  attackers.add(attackerId);
  history.set(targetId, attackers);
}

export interface ArtifactRoundHooks {
  onCharacterTurn(ownerId: Id, log: LogEntry[], enemies: Monster[]): void;
  onFearLossRolled(ownerId: Id, log: LogEntry[]): boolean;
  onFearActionLost(ownerId: Id, log: LogEntry[]): void;
  onCharacterTurnEnded(ownerId: Id, log: LogEntry[]): void;
  onPaidSkillExecuted(result: Omit<Extract<ArtifactEvent, { kind: "paidSkillExecuted" }>, "token">, log: LogEntry[]): void;
  onOwnSkillExecuted?(event: Omit<Extract<ArtifactEvent, { kind: "ownSkillExecuted" }>, "token">, token: ArtifactEventToken, log: LogEntry[]): void;
  beginAction(): ArtifactEventToken;
  prepareRecovery(owner: Character, fromItem: boolean, token: ArtifactEventToken): ArtifactRecovery | undefined;
  prepareOffense(owner: Character, attackers: ReadonlySet<Id>, token: ArtifactEventToken, profile: ArtifactAttackProfile): ArtifactOffense | undefined;
  onBasicAttackHit(ownerId: Id, token: ArtifactEventToken, log: LogEntry[]): void;
  onDirectActionResolved(ownerId: Id, outcome: DirectArtifactAction, token: ArtifactEventToken, log: LogEntry[]): void;
  onPaidDebuffResolved(event: Extract<ArtifactEvent, { kind: "paidDebuffResolved" }>, log: LogEntry[]): void;
  onSkillKilled(ownerId: Id, skillId: Id, basic: boolean, token: ArtifactEventToken, log: LogEntry[], channelPulse?: true): void;
  onSkillHealed(ownerId: Id, ordinary: boolean, recipients: ArtifactHealRecipient[], token: ArtifactEventToken, log: LogEntry[]): void;
  onStatusesCleansed(ownerId: Id, ordinary: boolean, removed: CleansedArtifactStatus[], token: ArtifactEventToken, log: LogEntry[]): void;
  onRoundEnded(): Character[];
  takeDirectDamageBonus(ownerId: Id): number;
  onHostileActionStarted(targets: ArtifactHostileTarget[], attackerSpeed: number, log: LogEntry[]): Map<Id, number>;
  onInterceptionProposed(ally: Character, candidates: Character[]): { guardian: Character; recovery: ArtifactGuardRecovery } | undefined;
  onEvadableHit(ownerId: Id, log: LogEntry[], attacker?: Monster, naturalDodge?: boolean): boolean;
  onHostileHit(ownerId: Id, singleTarget: boolean, damage: number, blocked: number, used: Set<string>): number;
  onOrdinaryFear(target: Character, amount: number, hostile: boolean, log: LogEntry[], spent?: Set<Id>): number;
  onHostileStatus(wearer: Character, log: LogEntry[], attackId?: number): boolean;
  splitIncomingHit?(attackId: number, target: Character, rawDamage: number): { recipient: Character; rawDamage: number }[] | undefined;
  onCharacterDied?(ownerId: Id): void;
  onSkillRelievedFear(event: Extract<ArtifactEvent, { kind: "skillRelievedFear" }>, log: LogEntry[]): void;
  summonMultiplier(ownerId: Id, departingId?: Id): number;
  onSummonEnd(ownerId: Id, enemies: Monster[], log: LogEntry[], cause?: "enemyAttack" | "dot" | "expired" | "manualDismiss" | "selfCost" | "summonerDeath"): void;
  onEnemyDeath(enemy: Monster, enemies: Monster[], log: LogEntry[], deathBy?: "dot" | "direct" | "other", deathStatusEffectId?: Id, artifactTerminalDeath?: boolean): void;
  onHostileDamage(targets: ArtifactDamageTarget[], direct: boolean, log: LogEntry[], attacker?: Monster, enemies?: Monster[], detail?: Pick<Extract<ArtifactEvent, { kind: "hostileDamage" }>, "attackId" | "sourceKind" | "enemyHit">): void;
}

export function resolveRound(combat: CombatState, roundCtx: EngineContext, floorDepth = 1, satiety = 100, faith = BALANCE.faith.initial, artifactHooks?: ArtifactRoundHooks): void {
  watchFalls(roundCtx.party, combat);
  try {
    runRound(combat, roundCtx, floorDepth, satiety, faith, artifactHooks);
  } finally {
    forgetFalls(roundCtx.party);
  }
}

function runRound(combat: CombatState, roundCtx: EngineContext, floorDepth: number, satiety: number, faith: number, artifactHooks?: ArtifactRoundHooks): void {
  const ctx: EngineContext = { ...roundCtx, floorDepth, faith };
  if (artifactHooks) {
    const artifactDeathSources = new Map<Id, { deathBy: "dot" | "direct" | "other"; statusEffectId?: Id }>();
    ctx.summonEndCauses = new Map();
    ctx.hostileDamageByOwner = new Map();
    ctx.monstersThatBeganTurn = new Set();
    ctx.directDamageHistory = new Map();
    ctx.artifactSummonMultiplier = artifactHooks.summonMultiplier;
    ctx.reportSummonEnd = artifactHooks.onSummonEnd;
    ctx.charactersThatActed = new Set();
    ctx.ordinaryFear = (target, amount, hostile, log) => artifactHooks.onOrdinaryFear(target, amount, hostile, log);
    ctx.artifactIncomingReaction = {
      mitigate: (target, damage) => damage > 0 ? damage - artifactHooks.onHostileHit(target.id, false, damage, 0, new Set()) : damage,
      resolved: (source, hit) => {
        if (hit.hpLost > 0) recordHostileHpLoss(ctx, hit.target.id, source.id);
        artifactHooks.onHostileDamage([hit], true, combat.log, source, undefined, { sourceKind: "reaction" });
      },
    };
    ctx.cancelHostileStatus = (owner, log) => artifactHooks.onHostileStatus(owner, log);
    ctx.artifactNaturalDodge = (ownerId, attacker) => { artifactHooks.onEvadableHit(ownerId, combat.log, attacker, true); };
    ctx.recordArtifactDeathSource = (targetId, deathBy, statusEffectId) => {
      artifactDeathSources.set(targetId, { deathBy, ...(statusEffectId ? { statusEffectId } : {}) });
    };
    const reported = new Set(ctx.monsters.filter((enemy) => enemy.hp <= 0).map((enemy) => enemy.id));
    ctx.reportArtifactEnemyDeaths = (fight) => {
      for (const owner of ctx.party) if (!owner.isAlive || owner.hp <= 0) artifactHooks.onCharacterDied?.(owner.id);
      for (;;) {
        const fallen = fight.combatants.find(({ ref }) => ref.kind === "monster" && !reported.has(ref.id) && !isActorAlive(getActorByRef(ref, ctx)));
        if (!fallen) break;
        const enemy = getActorByRef(fallen.ref, ctx) as Monster;
        reported.add(enemy.id);
        const source = artifactDeathSources.get(enemy.id);
        artifactHooks.onEnemyDeath(enemy, livingTargetableMonsterRefs(fight, ctx).map((target) => getActorByRef(target, ctx) as Monster), fight.log, source?.deathBy ?? "other", source?.statusEffectId, enemy.artifactTerminalDeath === true);
      }
    };
  }
  combat.phase = "resolution";
  combat.turnQueue = buildTurnQueue(combat, ctx);
  combat.activeTurnIndex = 0;
  combat.roundStartSnapshot = snapshotCombatants(combat, ctx);

  const combatActors = () => combat.combatants.map((c) => getActorByRef(c.ref, ctx));
  const snapshot = sessionSnapshot(combat, ctx);
  const detonate = (bearer: Actor, active: ActiveStatusEffect) => detonateStatus(bearer, active, combat, ctx, combat.log);

  runTicksInSession(
    combat,
    combatActors(),
    (actor) => {
      if (!isActorAlive(actor)) return;
      tickDotEffects(actor, {
        floorDepth: ctx.floorDepth, party: ctx.party, detonate, log: combat.log,
        onDotEffect: (kind) => noteDotEffect(combat, actor, kind),
        onDrain: (hero) => noteAffected(combat, hero),
        onArtifactObservation: artifactHooks ? (observation) => {
          if (observation.kind !== "damage" || (!observation.hpLost && observation.outcome !== "absorbed")) return;
          if (isMonster(actor)) {
            if (observation.outcome === "killed") {
              ctx.recordArtifactDeathSource?.(actor.id, "dot", observation.source.kind === "periodic" ? observation.source.statusEffectId : undefined);
            }
            return;
          }
          if (isSummon(actor) && observation.outcome === "killed") ctx.summonEndCauses?.set(actor.id, "dot");
          if (!isCharacter(actor) && !isSummon(actor)) return;
          const contributions = observation.periodicContributions ?? [{ actorId: observation.source.actorId, hpLost: observation.hpLost }];
          let attacker: Monster | undefined;
          let hpLost = 0;
          for (const contribution of contributions) {
            const source = ctx.monsters.find((monster) => monster.id === contribution.actorId);
            if (!source) continue;
            attacker ??= source;
            if (contribution.hpLost > 0) recordHostileHpLoss(ctx, actor.id, source.id);
            hpLost += contribution.hpLost;
          }
          if (isSummon(actor) && hpLost > 0 && actor.hp <= 0) actor.hostileDeath = true;
          artifactHooks.onHostileDamage([{ target: actor, hpBefore: observation.hpBefore, hpAfter: observation.hpAfter, hpLost: observation.hpLost,
            shieldBefore: observation.shieldBefore, shieldAbsorbed: observation.shieldAbsorbed,
            absorbedWhole: observation.outcome === "absorbed", brokenArtifactShieldInstanceIds: observation.brokenArtifactShieldInstanceIds }], false, combat.log, attacker, undefined, { sourceKind: "dot" });
          if (hpLost > 0) artifactHooks.onHostileDamage([{ target: actor, hpLost, shieldAbsorbed: observation.shieldAbsorbed }], false, combat.log);
        } : undefined,
      });
    },
    { cause: "dot", snapshot }
  );
  releaseHeld(ctx.party);
  runInSession(combat, null, () => {
    settleBrokenShells(combat, ctx);
    settleBrokenSeals(null, combat, ctx);
    afterDeaths(combat, ctx);
  }, { snapshot });
  if (!isCombatOver(combat, ctx)) runInSession(combat, null, () => pullEnemies(combat, ctx), { snapshot });
  if (!isCombatOver(combat, ctx)) runArtifactAutoDamage(combat, ctx);
  // Auto-damage can kill a summoner before anyone acts; its adds fall before they get a turn.
  runInSession(combat, null, () => afterDeaths(combat, ctx), { snapshot });

  const actedRefs: CombatantRef[] = [];
  for (const ref of combat.turnQueue) {
    if (isCombatOver(combat, ctx)) break;
    const actor = getActorByRef(ref, ctx);
    if (!isActorAlive(actor)) continue;

    let eligibleSpecial = specialStatusSnapshot(actor);
    const overlay = isCharacter(actor) ? actor.form?.overlay : undefined;
    runInSession(
      combat,
      unitId(actor),
      () => {
        clearDirectHits(ctx.party);
        if (ref.kind === "character") {
          healAtTurnStart(actor as Character, combat.log);
          artifactHooks?.onCharacterTurn(ref.id, combat.log, livingTargetableMonsterRefs(combat, ctx).map((enemy) => getActorByRef(enemy, ctx) as Monster));
          afterDeaths(combat, ctx);
          if (isCombatOver(combat, ctx)) return;
          syncConductedAuras(ctx);
          runCharacterTurn(ref, combat, ctx, artifactHooks);
          releaseReservedTokens(ref, combat, ctx);
          actedRefs.push(ref);
          ctx.charactersThatActed?.add(ref.id);
        } else if (ref.kind === "summon") {
          runSummonTurn(ref, combat, ctx);
        } else {
          // An Overwatch shot lands before the monster's own turn, so a status it causes (a broken
          // shell's stun) already counts as present for that turn.
          ctx.monstersThatBeganTurn?.add(actor.id);
          fillTelegraphMeter(actor as Monster, combat, ctx);
          const interrupted = tryTriggerOverwatch(ref, combat, ctx);
          eligibleSpecial = specialStatusSnapshot(actor);
          if (interrupted) {
            if (isActorAlive(actor)) finishMonsterTurn(actor as Monster, combat, ctx);
          } else {
            runMonsterTurn(ref, combat, ctx, artifactHooks);
          }
        }
        if (ref.kind === "monster") decayToxicity(actor as Monster, ctx.party);
        runEmergencyRepairs(ctx.party, combat);
        resolveWoundGrace(ctx.party, combat);
        if (isActorAlive(actor)) {
          tickSpecialEffects(actor, eligibleSpecial, { log: combat.log, detonate });
          if (isCharacter(actor)) tickOverlay(actor, "ownTurn", overlay, combat.log);
        }
        if (ref.kind === "character") artifactHooks?.onCharacterTurnEnded(ref.id, combat.log);
        settleBrokenShells(combat, ctx);
        settleBrokenSeals(null, combat, ctx);
        afterDeaths(combat, ctx);
        releaseHeld(ctx.party);
      },
      { snapshot, bySummon: ref.kind === "summon", summonActorId: ref.kind === "summon" ? ref.id : undefined }
    );
  }

  if (isCombatOver(combat, ctx)) {
    // Refund what was pre-committed for characters who never got to act.
    for (const queued of combat.queuedActions) {
      if (queued.actor.kind !== "character") continue;
      if (actedRefs.some((ref) => refEquals(ref, queued.actor))) continue;
      const actor = getActorByRef(queued.actor, ctx) as Character;
      if (!isActorAlive(actor)) continue;
      refundQueuedAction(queued, ctx);
    }
  }

  if (!isCombatOver(combat, ctx)) {
    // A channel that ended this round (its last pulse, or its caster falling) takes its zone with it now, before the round's countdowns.
    runInSession(combat, null, () => endChannelBoundStatuses(combat, ctx, combat.log), { snapshot });
    runTicksInSession(
      combat,
      combatActors(),
      (actor) => {
        if (!isActorAlive(actor)) return;
        tickStatModEffects(actor, { log: combat.log, detonate });
        if (isCharacter(actor)) tickOverlay(actor, "roundEnd", actor.form?.overlay, combat.log);
      },
      { snapshot }
    );
    tickField(combat);
    noteRoundCountdown(combat);
    if (!isCombatOver(combat, ctx)) {
      runInSession(
        combat,
        null,
        () => {
          tickSummonLife(combat, ctx, combat.log);
          afterDeaths(combat, ctx);
        },
        { snapshot }
      );
    }
    if (!isCombatOver(combat, ctx)) {
      runInSession(
        combat,
        null,
        () => {
          for (const c of ctx.party) gainRankTokens(c, getClass(c.classId).passiveSkill.rankTokens?.gainPerRound ?? 0, combat.log);
        },
        { snapshot }
      );
    }
    buildForm(ctx.party, combat);
    for (const c of ctx.party) {
      if (!c.isAlive) continue;
      for (const skillId of Object.keys(c.cooldownsRemaining)) {
        if (c.cooldownsRemaining[skillId]! > 0) c.cooldownsRemaining[skillId]! -= 1;
      }
    }
    for (const ref of livingMonsterRefs(combat, ctx)) fadeDamageMemory(getActorByRef(ref, ctx) as Monster);
    if (!isCombatOver(combat, ctx)) {
      runFearSession(combat, ctx, () => {
        const changed = new Set(ctx.party.filter((c) => (
          ctx.ordinaryFear ? ctx.ordinaryFear(c, absorbFearGain(c, fearGainForRound(c, floorDepth, faith, ctx.party), combat, ctx), false, combat.log)
            : applyRoundFear(c, floorDepth, faith, ctx.party, (ch, gain) => absorbFearGain(ch, gain, combat, ctx))
        ) !== 0));
        for (const owner of artifactHooks?.onRoundEnded() ?? []) changed.add(owner);
        return [...changed];
      });
      if (isPartyDying(satiety)) {
        runInSession(combat, null, () => {
          const before = ctx.party.map((c) => c.hp);
          applyDyingDamage(ctx.party, combat.log);
          ctx.party.forEach((c, i) => noteHpLost(c, before[i]! - c.hp));
          afterDeaths(combat, ctx);
        }, {
          affectedIds: ctx.party.filter((c) => c.isAlive).map((c) => c.id),
          cause: "dying",
          snapshot,
        });
      }
    }
  }

  forgetRoundCountdown(combat);
  runInSession(combat, null, () => healAtRoundEnd(ctx.party, combat), { snapshot });

  // Every entry above belongs to a session that tagged its own state; finalizeRound's lines belong to none.
  const blockStart = combat.log.length;
  finalizeRound(combat, ctx);
  tagLogRange(combat, blockStart, snapshotCombatants(combat, ctx));
}

/** Drops every combat-only resource the party carried through the fight that just ended. */
export function clearCombatResources(ctx: EngineContext): void {
  for (const actor of [...ctx.party, ...ctx.monsters, ...ctx.summons]) delete actor.artifactShields;
  for (const monster of ctx.monsters) {
    delete monster.toxicity;
    delete monster.quartersLost;
  }
  for (const c of ctx.party) {
    preserveRankTokens(c);
    delete c.dice;
    leaveForm(c, []);
    for (const active of [...c.activeStatusEffects]) {
      if (getStatusEffect(active.statusEffectId).endsWithCombat) expireStatusEffect(c, active, { log: [] });
    }
  }
}

/** Each stack is a share of the boss's attack without its other statuses, so stacks add up instead of compounding. */
function enrageBosses(combat: CombatState, ctx: EngineContext): void {
  const { statusEffectId } = BALANCE.combat.bossRage;
  const percent = getStatusEffect(statusEffectId).perTurnEffects.find((e) => e.combatStat === "attack")!.minPercent!;
  for (const ref of livingMonsterRefs(combat, ctx)) {
    const boss = getActorByRef(ref, ctx) as Monster;
    if (boss.tier !== "boss") continue;
    const ownAttack = boss.attack - activeStatusCombatStatSum(boss, "attack");
    runInSession(
      combat,
      boss.id,
      () => applyStatusEffectToActor(boss, statusEffectId, null, { log: combat.log }, { amount: Math.round((ownAttack * percent) / 100), minPercent: 0 }),
      { snapshot: sessionSnapshot(combat, ctx) }
    );
  }
}

function finalizeRound(combat: CombatState, ctx: EngineContext): void {
  if (livingCharacterRefs(combat, ctx).length === 0) {
    combat.phase = "over";
    combat.outcome = "defeat";
    combat.log.push({ text: t("combat.partyWiped"), kind: "death" });
    return;
  }
  // A character who never reached their turn gets the reserved tokens back.
  for (const queued of combat.queuedActions) releaseReservedTokens(queued.actor, combat, ctx);
  if (livingMonsterRefs(combat, ctx).length === 0) {
    combat.phase = "over";
    combat.outcome = "victory";
    const hasEliteOrBoss = combat.combatants.some((c) => c.ref.kind === "monster" && (getActorByRef(c.ref, ctx) as Monster).tier !== "normal");
    runFearSession(combat, ctx, () => applyVictoryFearRelief(ctx.party, hasEliteOrBoss, combat.roundNumber));
    combat.log.push({ text: t("combat.roomCleared"), kind: "info" });
    return;
  }
  if (combat.roundNumber % BALANCE.combat.bossRage.everyRounds === 0) enrageBosses(combat, ctx);
  combat.roundNumber += 1;
  combat.queuedActions = [];
  delete combat.heldChannelIds;
  combat.phase = "command";
  // Off before the shells grow, or an old Seal keeps their room under the shield ceiling.
  const sealLeftovers = takeSeals(ctx.party);
  regrowShells(ctx.party, combat);
  setSeals(ctx.party, combat, sealLeftovers);
  rollSummonPools(combat, ctx);
}
