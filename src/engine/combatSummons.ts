import { detonateStatus } from "./combatDevices";
import { getStatusEffect } from "../data/statusEffects";
import { rescaleLinkedSummonAura } from "./statuses";
import { getArtifactAtGrade } from "../data/artifacts";
import type { Character, CombatState, Id, LogEntry, Monster, SkillEffect, Summon, SummonSourceStat, SummonStatFormula } from "../types";
import { effectiveSkillRank, getClass, getSkill, ownPassiveRank } from "../data/classes";
import { activeStatusCombatStatSum } from "./party";
import { getSummonArchetype, getSummonCast, SUMMON_CASTS } from "../data/summons";
import { spawnMonster } from "../data/monsters";
import { t } from "../data/strings";
import { resolveDuration } from "./forms";
import { BALANCE } from "../data/balanceConfig";
import { noteAffected, noteBasicAttack, runInSession } from "./logSession";
import { expireStatusEffect, isActorAlive, resolveSkillEffect } from "./resolver";
import { getActorByRef, livingMonsterRefs, livingTargetableMonsterRefs, sessionSnapshot, type EngineContext } from "./combatRefs";

/** The cast a `summon` effect spawns this round: the caster's roll for a pool, else `summonCastId`, else the pool's first cast. */
export function rolledSummonCast(effect: SkillEffect, caster: Character, combat: CombatState): Id | undefined {
  const rolled = combat.rolledSummonCasts?.[caster.id];
  return rolled !== undefined && effect.summonCastIds?.includes(rolled) ? rolled : (effect.summonCastId ?? effect.summonCastIds?.[0]);
}

// Dead summons stay in `ctx.summons` (and in saves) until the next fight starts, so ids count past every
// existing one, dead included: a reused id would make getActorByRef resolve to the stale dead entry.
function nextSummonId(ownerId: Id, archetypeId: Id, ctx: EngineContext): Id {
  const prefix = `${ownerId}-${archetypeId}-`;
  let highest = 0;
  for (const s of ctx.summons) {
    if (!s.id.startsWith(prefix)) continue;
    const n = Number(s.id.slice(prefix.length));
    if (Number.isInteger(n) && n > highest) highest = n;
  }
  return `${prefix}${highest + 1}`;
}

export function summonCoreUsage(owner: Character, ctx: EngineContext): { used: number; max: number } {
  const used = ownedSummons(owner.id, ctx).filter((s) => !s.fromPassive).reduce((total, s) => {
    const cost = s.coreCost ?? SUMMON_CASTS.find((c) => c.archetypeId === s.archetypeId && getClass(owner.classId).skills.some((skill) => skill.id === c.skillId))?.coreCost ?? 0;
    return total + cost;
  }, 0);
  return { used, max: ownPassiveRank(owner)?.maxSummonCores ?? 0 };
}

export function summonCastUnavailable(owner: Character, castId: Id, ctx: EngineContext): string | undefined {
  const cast = getSummonCast(castId);
  const owned = ownedSummons(owner.id, ctx).filter((s) => !s.fromPassive);
  if (cast.maxActivePerType !== undefined && owned.filter((s) => s.archetypeId === cast.archetypeId).length >= cast.maxActivePerType) return t("errors.summonTypeLimit", { max: cast.maxActivePerType });
  const cores = summonCoreUsage(owner, ctx);
  if (cast.coreCost !== undefined && cores.used + cast.coreCost > cores.max) return t("errors.notEnoughCores");
  return undefined;
}

function maxActiveMinionsFor(owner: Character): number {
  return ownPassiveRank(owner)?.maxActiveMinions ?? 1;
}

export function ownedSummons(ownerId: Id, ctx: EngineContext): Summon[] {
  return ctx.summons.filter((s) => s.ownerId === ownerId && s.hp > 0);
}

/** The owner's summons its passive counts as clones, in the order they were summoned. */
export function ownedClones(owner: Character, ctx: EngineContext): Summon[] {
  const castId = getClass(owner.classId).passiveSkill.cloneSummonCastId;
  if (!castId) return [];
  const { archetypeId } = getSummonCast(castId);
  return ownedSummons(owner.id, ctx).filter((s) => s.archetypeId === archetypeId);
}

/** The clone with the fewest actions left; a tie goes to the first summoned. */
export function mostSpentClone(clones: readonly Summon[]): Summon | undefined {
  return clones.reduce<Summon | undefined>((best, s) => (!best || s.maxActions - s.actionsTaken < best.maxActions - best.actionsTaken ? s : best), undefined);
}

/** Called wherever a summon leaves combat: death, out of actions, eviction or replacement. */
export function syncConductedAuras(ctx: EngineContext): void {
  if (!ctx.artifactSummonMultiplier) return;
  for (const member of ctx.party) {
    for (const status of member.activeStatusEffects) {
      if (!status.linkedSummonId) continue;
      const totem = ctx.summons.find((entry) => entry.id === status.linkedSummonId && entry.hp > 0);
      if (!totem || !getSummonArchetype(totem.archetypeId).amplifyLinkedAura) continue;
      const multiplier = ctx.artifactSummonMultiplier(totem.ownerId);
      rescaleLinkedSummonAura(member, status, 1 + (multiplier - 1) / 2);
    }
  }
}

function expireLinkedAllyBuffs(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const character of ctx.party) {
    for (const active of [...character.activeStatusEffects]) {
      if (active.linkedSummonId !== summon.id) continue;
      expireStatusEffect(character, active, { log });
      noteAffected(combat, character);
    }
  }
}

function recordDeparture(summon: Summon, combat: CombatState): void {
  (combat.departedSummons ??= []).push({ id: summon.id, hp: summon.hp, maxHp: summon.maxHp });
}

function dismissSummon(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  log.push({ text: t("combat.summonDismissed", { summon: summon.name }), kind: "info" });
  recordDeparture(summon, combat);
  summon.hp = 0;
  combat.combatants = combat.combatants.filter((c) => !(c.ref.kind === "summon" && c.ref.id === summon.id));
  expireLinkedAllyBuffs(summon, combat, ctx, log);
  syncConductedAuras(ctx);
}

function empowermentBonusFor(owner: Character): { maxHpPercent: number; attackPercent: number } {
  const rankDef = ownPassiveRank(owner);
  return { maxHpPercent: rankDef?.minionMaxHpPercent ?? 0, attackPercent: rankDef?.minionAttackPercent ?? 0 };
}

function resolveRankValue(value: number | [number, number, number] | [number, number, number, number], rank: number): number {
  return Array.isArray(value) ? value[Math.min(value.length - 1, Math.max(0, rank - 1))]! : value;
}

function resolveStatPercent(formula: SummonStatFormula, rank: number): number {
  return resolveRankValue(formula.percent, rank);
}

/** Without the owner's status deltas, so a short buff or debuff isn't frozen into a longer-lived minion. */
function ownerSourceStat(owner: Character, stat: SummonSourceStat): number {
  return owner[stat] - activeStatusCombatStatSum(owner, stat);
}

function computeSummonStat(formula: SummonStatFormula, owner: Character, rank: number, bonusPercent: number): number {
  return formula.base + (resolveStatPercent(formula, rank) / 100) * ownerSourceStat(owner, formula.sourceStat) * (1 + bonusPercent / 100);
}

interface SummonSpawnOptions {
  /** A rank forced by a Gear-upgraded cast, in place of the one the owner's level gives. */
  rank?: number;
  /** A Gear overcharge frozen onto the summon's hit points, attack, magic power and burst. */
  overchargePercent?: number;
  /** Ability output, already counted in `overchargePercent`, kept for the status of a death burst. */
  outputPercent?: number;
  name?: string;
  fromPassive?: boolean;
  logKey?: string;
  castId?: Id;
}

/** Core and per-type limits apply here; count-based eviction belongs to the caller. */
function addSummon(effect: SkillEffect, owner: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[], opts: SummonSpawnOptions = {}): Summon | undefined {
  if (opts.castId !== undefined && opts.castId !== effect.summonCastId && !effect.summonCastIds?.includes(opts.castId)) return undefined;
  const castId = opts.castId ?? rolledSummonCast(effect, owner, combat);
  if (!castId) return undefined;
  if (summonCastUnavailable(owner, castId, ctx)) return undefined;
  const cast = getSummonCast(castId);
  const archetype = getSummonArchetype(cast.archetypeId);
  // A cast is shared by all ranks of its skill, so the rank comes from the caster's level.
  const rank = opts.rank ?? (effectiveSkillRank(getSkill(cast.skillId), owner.level) || 1);
  const { stat } = cast;
  const overcharge = opts.overchargePercent ?? 0;
  const { maxHpPercent, attackPercent } = empowermentBonusFor(owner);
  const maxHp = Math.max(1, Math.round(computeSummonStat(stat.maxHp, owner, rank, maxHpPercent + overcharge)));
  const { onDeath, healTriage } = cast;
  const deathBurst = onDeath
    ? {
        amount: Math.round((resolveRankValue(onDeath.amount, rank) * (100 + overcharge)) / 100),
        offenseMultiplierPercent: Math.round((resolveRankValue(onDeath.offenseMultiplierPercent, rank) * (100 + overcharge)) / 100),
        offensiveStatOverride: ownerSourceStat(owner, onDeath.sourceStat),
        statusEffectId: onDeath.statusEffectId,
        statusEffectChance: resolveRankValue(onDeath.statusEffectChance, rank),
        durationTurns: onDeath.durationTurns,
        ...(onDeath.target ? { target: onDeath.target } : {}),
        ...(opts.outputPercent ? { outputPercent: opts.outputPercent } : {}),
      }
    : undefined;
  const summon: Summon = {
    id: nextSummonId(owner.id, archetype.id, ctx),
    ownerId: owner.id,
    archetypeId: archetype.id,
    ...(archetype.targetLowestHp ? { lockedTargetId: livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx)).sort((a, b) => a.hp - b.hp)[0]?.id } : {}),
    name: opts.name ?? archetype.name,
    hp: maxHp,
    maxHp,
    spawnMaxHp: maxHp,
    attack: Math.round(computeSummonStat(stat.attack, owner, rank, attackPercent + overcharge)),
    defense: Math.round(computeSummonStat(stat.defense, owner, rank, 0)),
    magicPower: Math.round(computeSummonStat(stat.magicPower, owner, rank, overcharge)),
    aggro: cast.aggro,
    speed: archetype.speed,
    activeStatusEffects: [],
    actionsTaken: 0,
    maxActions: cast.maxActions + Math.max(0, ...owner.equippedArtifacts.map(({ artifactId, grade }) => getArtifactAtGrade(artifactId, grade).summonActionBonus ?? 0)),
    ...(cast.coreCost !== undefined ? { coreCost: cast.coreCost } : {}),
    deathBurst,
    ...(healTriage && rank >= healTriage.fromRank ? { healTriage } : {}),
    ...(cast.lifeTurns !== undefined ? { lifeTurnsLeft: resolveDuration(owner, cast.durationGroup, cast.lifeTurns, ctx) } : {}),
    ...(cast.burstsWhenEvicted ? { burstsWhenEvicted: true } : {}),
    ...(opts.fromPassive ? { fromPassive: true } : {}),
  };
  ctx.summons.push(summon);
  syncConductedAuras(ctx);
  combat.combatants.push({ ref: { kind: "summon", id: summon.id }, speed: summon.speed });
  log.push({ text: t(opts.logKey ?? "combat.summonSpawned", { owner: owner.name, summon: summon.name }), kind: "info", ...(effect.animation ? { effect: { targetId: owner.id, sourceId: owner.id, visual: effect.animation } } : {}) });
  return summon;
}

export function spawnSummon(effect: SkillEffect, owner: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[], opts: Pick<SummonSpawnOptions, "rank" | "overchargePercent" | "outputPercent" | "castId"> = {}): Summon | undefined {
  if (opts.castId !== undefined && opts.castId !== effect.summonCastId && !effect.summonCastIds?.includes(opts.castId)) return undefined;
  const castId = opts.castId ?? rolledSummonCast(effect, owner, combat);
  if (!castId) return undefined;
  if (summonCastUnavailable(owner, castId, ctx)) return undefined;
  const cast = getSummonCast(castId);
  const archetype = getSummonArchetype(cast.archetypeId);
  // A passive's clone is outside the same-type and minion limits; only the clone cap below can replace it.
  const owned = ownedSummons(owner.id, ctx).filter((s) => !s.fromPassive);
  if (cast.coreCost !== undefined) return addSummon(effect, owner, combat, ctx, log, opts);
  const sameType = cast.stacksWithSameType ? undefined : owned.find((s) => s.archetypeId === archetype.id);
  const evicted = sameType ?? (owned.length >= maxActiveMinionsFor(owner) ? owned[0] : undefined);
  if (evicted?.burstsWhenEvicted) endSummon(evicted, combat, ctx, log);
  else if (evicted) dismissSummon(evicted, combat, ctx, log);
  const cap = ownPassiveRank(owner)?.maxClones;
  const clones = ownedClones(owner, ctx);
  if (cap !== undefined && clones.length >= cap && archetype.id === getSummonCast(getClass(owner.classId).passiveSkill.cloneSummonCastId!).archetypeId) {
    dismissSummon(mostSpentClone(clones)!, combat, ctx, log);
  }
  return addSummon(effect, owner, combat, ctx, log, opts);
}

/** Bypasses replacement and count limits; Core and per-type limits still apply. */
export function spawnAdditionalSummon(effect: SkillEffect, owner: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[], opts: SummonSpawnOptions = {}): Summon | undefined {
  return addSummon(effect, owner, combat, ctx, log, opts);
}

/** Fires once, right before the summon leaves, off the owner's stat frozen at spawn. */
function triggerSummonDeathBurst(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const burst = summon.deathBurst;
  if (!burst) return;
  const open = livingTargetableMonsterRefs(combat, ctx).map((r) => getActorByRef(r, ctx) as Monster);
  if (open.length === 0) return;
  const targets = burst.target === "random" ? [ctx.rng.pick(open)] : open;
  const nativeSummonMultiplier = ctx.artifactSummonMultiplier?.(summon.ownerId, summon.id);
  // The burst gets its own session.
  runInSession(
    combat,
    summon.ownerId,
    () => {
      log.push({ text: burst.target === "random" ? t("combat.summonDeathBurstOne", { summon: summon.name, target: targets[0]!.name }) : t("combat.summonDeathBurst", { summon: summon.name }), kind: "attack" });
      for (const target of targets) {
        noteBasicAttack(combat, summon, target);
        resolveSkillEffect(
          { kind: "damage", amount: burst.amount, offenseMultiplierPercent: burst.offenseMultiplierPercent },
          summon,
          target,
          { log, nativeSummonMultiplier, offensiveStatOverride: burst.offensiveStatOverride, floorDepth: ctx.floorDepth, party: ctx.party, rollDamage: () => ctx.rng.next(), noReflect: true }
        );
        if (burst.statusEffectId && ctx.rng.chance(burst.statusEffectChance)) {
          resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: burst.statusEffectId, durationTurns: burst.durationTurns }, summon, target,
            { log, rollDamage: () => ctx.rng.next(), ...(burst.outputPercent ? { abilityOutputPercent: burst.outputPercent, potencyPercent: 100 + burst.outputPercent } : {}) });
        }
      }
    },
    { snapshot: sessionSnapshot(combat, ctx), bySummon: true, summonActorId: summon.id }
  );
}

/** Idempotent: a finished summon leaves `combat.combatants`, so later sweeps skip it. A dismiss never bursts. */
export function expireSummonIfDone(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (summon.actionsTaken < summon.maxActions && summon.hp > 0) return;
  endSummon(summon, combat, ctx, log);
}

/** Ends a summon with its burst: out of actions, out of life, dead, set off or evicted from a full cap. */
export function endSummon(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (summon.hostileDeath && summon.hp <= 0) {
    for (const active of [...summon.activeStatusEffects]) {
      if (getStatusEffect(active.statusEffectId).detonation) detonateStatus(summon, active, combat, ctx, log);
    }
  }
  const qualifies = summon.hostileDeath || summon.actionsTaken >= summon.maxActions;
  const cause = ctx.summonEndCauses?.get(summon.id) ?? (summon.hostileDeath ? "enemyAttack" : "expired");
  noteAffected(combat, summon);
  // A deathBurst's own line announces the departure.
  if (!summon.deathBurst) log.push({ text: t("combat.summonExpired", { summon: summon.name }), kind: "info" });
  triggerSummonDeathBurst(summon, combat, ctx, log);
  combat.combatants = combat.combatants.filter((c) => !(c.ref.kind === "summon" && c.ref.id === summon.id));
  // Without hp 0, ownedSummons keeps counting an action-expired summon toward the minion cap.
  recordDeparture(summon, combat);
  summon.hp = 0;
  expireLinkedAllyBuffs(summon, combat, ctx, log);
  syncConductedAuras(ctx);
  if (qualifies) ctx.reportSummonEnd?.(summon.ownerId, livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx) as Monster), log, cause);
}

/** Zeroes every summon still alive, or it would linger in `ctx.summons` and count in `ownedSummons`. No deathBurst. */
export function dismissSummonsAtCombatEnd(ctx: EngineContext): void {
  for (const summon of ctx.summons) {
    if (summon.hp > 0) summon.hp = 0;
  }
}

/** At the end of a round every living summon with a life counter loses one turn of it; at none left it ends with its burst. */
export function tickSummonLife(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const summon of ctx.summons) {
    if (summon.hp <= 0 || summon.lifeTurnsLeft === undefined) continue;
    summon.lifeTurnsLeft -= 1;
    if (summon.lifeTurnsLeft <= 0) endSummon(summon, combat, ctx, log);
  }
}

export function pruneDeadSummons(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const c of combat.combatants) {
    if (c.ref.kind !== "summon") continue;
    const summon = ctx.summons.find((s) => s.id === c.ref.id);
    if (summon) expireSummonIfDone(summon, combat, ctx, log);
  }
  dismissOrphanedMonsterSummons(combat, ctx, log);
}

/**
 * Spawns up to `effect.count` of the named normal archetype next to the summoner, scaled to the
 * current floor depth, stopping at the cap on adds it already has alive. The add takes its first
 * turn next round (this round's turn queue was built before it existed). Its id is derived from
 * the summoner's: `spawnMonster`'s counter restarts after a save is loaded, so a counter id could
 * collide with a monster the floor already holds.
 */
export function spawnMonsterSummons(effect: SkillEffect, summoner: Monster, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const alive = livingMonsterRefs(combat, ctx).filter((r) => (getActorByRef(r, ctx) as Monster).summonerId === summoner.id);
  const count = Math.min(effect.count ?? 1, BALANCE.combat.maxSummonedMonsters - alive.length);
  for (let i = 0; i < count; i++) {
    const add = spawnMonster(effect.monsterArchetypeId!, ctx.floorDepth ?? 1);
    add.id = `${add.archetypeId}-${summoner.id}-${ctx.monsters.filter((m) => m.summonerId === summoner.id).length + 1}`;
    add.summonerId = summoner.id;
    add.expReward = 0;
    ctx.monsters.push(add);
    combat.combatants.push({ ref: { kind: "monster", id: add.id }, speed: add.speed });
    log.push({ text: t("combat.monsterSummoned", { actor: summoner.name, summon: add.name }), kind: "info", ...(i === 0 && effect.animation ? { effect: { targetId: summoner.id, sourceId: summoner.id, visual: effect.animation } } : {}) });
  }
}

/** A summoned monster does not outlive the monster that called it, so killing the summoner always ends the fight. */
export function dismissOrphanedMonsterSummons(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const ref of livingMonsterRefs(combat, ctx)) {
    const add = getActorByRef(ref, ctx) as Monster;
    if (add.summonerId === undefined) continue;
    const summoner = ctx.monsters.find((m) => m.id === add.summonerId);
    if (summoner && isActorAlive(summoner)) continue;
    add.hp = 0;
    log.push({ text: t("combat.summonedMonsterFalls", { summon: add.name, actor: summoner?.name ?? "" }), kind: "death" });
  }
}
