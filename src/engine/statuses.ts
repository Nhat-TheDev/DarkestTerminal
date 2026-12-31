import { artifactStackCap } from "./artifacts";
import { noteQuartersLost } from "./monsterBars";
import { absorbArtifactShield, type ArtifactObservation } from "./artifactEffects";
import type { Character, SkillEffect, CombatStat, SurvivalStats, ActiveStatusEffect, LogEntry, StatusEffectDefinition, DamageType, Id } from "../types";
import { getStatusVisual, getReactionVisual } from "../data/combatFx";
import { getStatusEffect, statusDisplayName, statusFamilyOf, rankLevelOf, isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { getClass } from "../data/classes";
import { shellAdjustedDamage } from "./monsterShell";
import { type Actor, isCharacter, isSummon, isMonster, isActorAlive, type ResolveContext, nameOf, noteDamageTaken, isPlayerSide } from "./actors";
import { computeCombatStatDelta, statusDamageAfterDefense, raceMultiplierFor, outcome, damageReaction, scaledDelta } from "./damageMath";
import { isHelpfulStatusEffect, statusRole, costsActions, completesLostTurn } from "./statusRoles";
import { noteHpLost } from "./abilityFight";

export const SURVIVAL_STAT_LABEL: Record<keyof SurvivalStats, string> = {
  fear: t("resolver.statLabelFear"),
};

export function rescaleLinkedSummonAura(actor: Character, status: ActiveStatusEffect, multiplier: number): void {
  if (!status.appliedAmounts || (multiplier === 1 && !status.ordinaryAuraAmounts)) return;
  const ordinary = status.ordinaryAuraAmounts ??= { ...status.appliedAmounts };
  for (const stat of Object.keys(ordinary) as CombatStat[]) {
    const amount = Math.round(ordinary[stat]! * multiplier);
    applyCombatStatDelta(actor, stat, amount - (status.appliedAmounts[stat] ?? 0));
    status.appliedAmounts[stat] = amount;
  }
}

export function applyCombatStatDelta(actor: Actor, stat: CombatStat, amount: number): void {
  if (stat === "aggro") {
    // Monsters have no aggro or magicPower field, so the change is dropped for them.
    if (isCharacter(actor) || isSummon(actor)) actor.aggro += amount;
    return;
  }
  if (stat === "magicPower") {
    if (isCharacter(actor) || isSummon(actor)) actor.magicPower += amount;
    return;
  }
  if (stat === "accuracy") {
    if (isCharacter(actor)) actor.accuracy += amount;
    return;
  }
  if (stat === "maxHp") {
    // Gaining max HP raises HP by the same amount (a fallen actor stays at 0); losing it only clamps.
    actor.maxHp += amount;
    actor.hp = amount > 0 ? (actor.hp > 0 && !isInert(actor) ? actor.hp + amount : actor.hp) : Math.min(actor.hp, actor.maxHp);
    return;
  }
  actor[stat] += amount;
}

/** Each `woundOnHit` status on a bearer that survived a direct hit tears it for more, the more so the lower its HP; the hit's own defense ignore carries over, and so does the output of the action that opened it. */
export function openWounds(bearer: Actor, attacker: Actor, ctx: ResolveContext, ignoreDefensePercent: number): void {
  for (const active of bearer.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    const wound = def.woundOnHit;
    if (!wound || bearer.hp <= 0) continue;
    const progress = Math.min(1, Math.max(0, (1 - bearer.hp / bearer.maxHp) / (1 - wound.fullAtHpPercent / 100)));
    const percent = wound.minMaxHpPercent + (wound.maxMaxHpPercent - wound.minMaxHpPercent) * progress;
    const raceMultiplier = raceMultiplierFor(bearer, wound.damageType);
    const torn = (wound.amount + (bearer.maxHp * percent) / 100) * (1 + (active.artifactStatusDamageBonus ?? 0) / 100);
    const raw = raceMultiplier === 0 ? 0 : Math.max(1, Math.round(statusDamageAfterDefense(bearer, torn, ignoreDefensePercent, ctx.floorDepth) * raceMultiplier));
    const mitigated = shellAdjustedDamage(bearer, raw, true);
    const amount = mitigated - absorbArtifactShield(bearer, mitigated);
    if (amount <= 0) continue;
    const hpBefore = bearer.hp;
    bearer.hp = Math.max(0, bearer.hp - amount);
    noteQuartersLost(bearer);
    noteDamageTaken(bearer, attacker.id, hpBefore - bearer.hp);
    if (isCharacter(bearer)) noteHpLost(bearer, hpBefore - bearer.hp);
    ctx.log.push({ text: t("resolver.woundOnHit", { target: nameOf(bearer), status: statusDisplayName(def), amount }), kind: "attack", ...damageReaction(bearer, hpBefore - bearer.hp, getReactionVisual("woundOnHit", wound.animation), attacker.id) });
  }
}

interface StatusMagnitudeOverride {
  amount?: number;
  /** Per stat, over `amount`. */
  amountByStat?: Partial<Record<CombatStat, number>>;
  minPercent?: number;
}

function modifyCombatStatEffects(def: StatusEffectDefinition, override: StatusMagnitudeOverride | undefined): SkillEffect[] {
  return def.perTurnEffects
    .filter((e) => e.kind === "modifyCombatStat" && e.combatStat)
    .map((e) => (override ? { ...e, amount: override.amountByStat?.[e.combatStat!] ?? override.amount ?? e.amount, minPercent: override.minPercent ?? e.minPercent } : e));
}

/** A ward can block a named status. Racial immunity only blocks fully resisted damage with no other effect. */
export function isImmuneToStatus(actor: Actor, def: StatusEffectDefinition, ignoreResistance = false): boolean {
  if (ignoreResistance || def.ignoreStatusResistance) return false;
  if (actor.activeStatusEffects.some(s => getStatusEffect(s.statusEffectId).blocksStatusId === def.id)) return true;
  const resists = (type: DamageType) => raceMultiplierFor(actor, type) === 0;
  return (
    statusRole(def) === null &&
    (def.perTurnEffects.length > 0 || def.woundOnHit !== undefined) &&
    def.perTurnEffects.every((e) => e.kind === "damage" && resists(e.damageType ?? "physical")) &&
    (def.woundOnHit === undefined || resists(def.woundOnHit.damageType))
  );
}

function statusLandedTag(def: StatusEffectDefinition, landedOf: Id | undefined): Pick<LogEntry, "statusLandedOf" | "statusLanded"> {
  if (landedOf === undefined) return {};
  if (statusRole(def) === "debuff") return { statusLandedOf: landedOf, statusLanded: "debuff" };
  if (def.perTurnEffects.some((e) => e.kind === "damage")) return { statusLandedOf: landedOf, statusLanded: "dot" };
  return {};
}

/**
 * Whether an applied status remembers who applied it: a taunt needs it to force the target, an
 * intercept or a landed-hit or channel status to reach its source, a damage-over-time tick to credit the damage.
 */
function statusKeepsSource(def: StatusEffectDefinition): boolean {
  return (
    def.forcesTargetOnSource === true ||
    def.interceptsForSource === true ||
    def.onLandedHitSourceStatus !== undefined ||
    def.buffsAttackerOnHit !== undefined ||
    def.endsWithChannel === true ||
    def.detonation !== undefined ||
    def.stepTrigger !== undefined ||
    def.perTurnEffects.some((e) => e.kind === "damage")
  );
}

/** Removes the old finite lifetime from a persistent class resource, including one restored from a save. */
export function preserveRankTokens(actor: Character): void {
  const tokens = getClass(actor.classId).passiveSkill.rankTokens;
  if (!tokens?.persistsBetweenCombats) return;
  const active = actor.activeStatusEffects.find((s) => s.statusEffectId === tokens.statusEffectId);
  if (!active) return;
  delete active.turnsRemaining;
  delete active.durationTurns;
}

export function applyStatusEffectToActor(
  actor: Actor,
  statusEffectId: string,
  durationTurns: number | null | undefined,
  ctx: ResolveContext,
  magnitudeOverride?: StatusMagnitudeOverride,
  linkedSummonId?: Id,
  casterMagicPower?: number,
  onHitDurationTurns?: number,
  landedOf?: Id,
  sourceId?: Id,
  sourceOffense?: number,
  shieldSourceStat?: number
): void {
  const def = getStatusEffect(statusEffectId);
  const observe = (statusEffectId: Id, outcome: Extract<ArtifactObservation, { kind: "status" }>["outcome"]) => {
    if (!ctx.effectSource) return;
    ctx.onArtifactObservation?.({
      kind: "status", source: ctx.effectSource, token: ctx.artifactEventToken, targetId: actor.id, statusEffectId, outcome,
    });
  };
  // A harmful status on the caster's own side is a price, which the ability leaves as it was.
  if (ctx.abilityOutputPercent !== undefined && isPlayerSide(actor) && !isHelpfulStatusEffect(def)) {
    const share = ctx.abilityPotencyShare ?? 1;
    const potencyPercent = ctx.potencyPercent === undefined || share === 1 ? ctx.potencyPercent : Math.round(ctx.potencyPercent / share);
    ctx = { ...ctx, abilityOutputPercent: 0, abilityStatusTurns: 0, potencyPercent };
  }
  if (ctx.abilityStatusTurns && durationTurns != null && !costsActions(def) && !def.detonation && !def.channelSkillId) durationTurns += ctx.abilityStatusTurns;
  if (def.eliteBossMaxTurns !== undefined && durationTurns != null && isMonster(actor) && actor.tier !== "normal") {
    durationTurns = Math.min(durationTurns, def.eliteBossMaxTurns);
  }
  if (isInert(actor) || isImmuneToStatus(actor, def, ctx.ignoreStatusResistance)) {
    ctx.log.push({
      text: t("resolver.statusImmune", { actor: nameOf(actor), effect: statusDisplayName(def) }),
      kind: "info",
      ...(landedOf !== undefined ? { statusImmuneOf: landedOf } : {}),
    });
    observe(statusEffectId, "immune");
    return;
  }
  if (ctx.keepsLostTurn && completesLostTurn(def, actor.activeStatusEffects)) return;
  const stunResistPercent = def.stuns && isMonster(actor) ? BALANCE.combat.stunResistPercentByTier[actor.tier] : 0;
  if (stunResistPercent > 0 && ctx.rollDamage && ctx.rollDamage() * 100 < stunResistPercent) {
    ctx.log.push({ text: t("combat.debuffResisted", { target: nameOf(actor), status: statusDisplayName(def) }), kind: "info" });
    observe(statusEffectId, "immune");
    return;
  }
  const shieldSize = def.shield ? scaledDelta(scaledDelta(scaledDelta(Math.round(def.shield.amount + ((shieldSourceStat ?? 0) * def.shield.percent) / 100), ctx.potencyPercent), ctx.shieldBoostPercent === undefined ? undefined : 100 + ctx.shieldBoostPercent), ctx.strengthPercent) : undefined;
  if (shieldSize !== undefined) {
    const rival = actor.activeStatusEffects.find((s) => s.shieldRemaining !== undefined && s.statusEffectId !== statusEffectId);
    if (rival) {
      if (rival.shieldRemaining! >= shieldSize) {
        ctx.log.push({ text: t("resolver.shieldHolds", { target: nameOf(actor), shield: statusDisplayName(getStatusEffect(rival.statusEffectId)) }), kind: "info" });
        return;
      }
      expireStatusEffect(actor, rival, ctx);
    }
  }
  if (landedOf !== undefined && isCharacter(actor) && !isHelpfulStatusEffect(def) && ctx.effectSource?.kind !== "artifact"
    && ctx.cancelHostileStatus?.(actor)) return;
  ctx.onStatusLanded?.(statusEffectId);
  const artifactOrigin = ctx.effectSource?.kind === "artifact" ? ctx.effectSource.artifactInstanceId : undefined;
  const stackDamageBonus = artifactOrigin ? ctx.artifactStatusDamageBonus : ctx.abilityOutputPercent || undefined;
  const firstTickBonus = ctx.artifactFirstTickBonus && def.perTurnEffects.some((effect) =>
    (effect.kind === "damage" || effect.kind === "heal") && ctx.artifactFirstTickBonus?.[effect.kind])
    ? ctx.artifactFirstTickBonus : undefined;
  const sourceMagicPower = def.perTurnEffects.some((e) => e.kind === "heal" && e.offenseMultiplierPercent !== undefined) ? casterMagicPower : undefined;
  const castOutput = def.channelSkillId && ctx.abilityOutputPercent ? { castOutputPercent: ctx.abilityOutputPercent } : {};
  const healingGiven = ctx.healingGivenPercent && def.perTurnEffects.some((e) => e.kind === "heal") ? { healingGivenPercent: ctx.healingGivenPercent } : {};
  const family = statusFamilyOf(def);
  const kin = def.separateInstances || getStatusEffect(family).levelsStack ? [] : actor.activeStatusEffects.filter((s) => statusFamilyOf(getStatusEffect(s.statusEffectId)) === family);
  const highest = kin.reduce<ActiveStatusEffect | undefined>((top, s) => (!top || rankLevelOf(getStatusEffect(s.statusEffectId)) > rankLevelOf(getStatusEffect(top.statusEffectId)) ? s : top), undefined);
  const keepHighest = highest !== undefined && rankLevelOf(getStatusEffect(highest.statusEffectId)) > rankLevelOf(def);
  // Every other level goes; the new level's own entry stays only when it is the one being refreshed.
  for (const s of kin) {
    if (keepHighest ? s === highest : s.statusEffectId === statusEffectId) continue;
    undoStatusDeltas(actor, s);
    actor.activeStatusEffects = actor.activeStatusEffects.filter((other) => other !== s);
  }
  if (keepHighest) {
    const highestDef = getStatusEffect(highest.statusEffectId);
    const cap = highest.durationTurns ?? BALANCE.combat.lowerRankStatusExtendDefaultCapTurns;
    const remaining = highest.turnsRemaining;
    const extended = remaining === undefined ? undefined : Math.min(cap, remaining + BALANCE.combat.lowerRankStatusExtendTurns);
    const grew = remaining !== undefined && extended !== undefined && extended > remaining;
    if (grew) highest.turnsRemaining = extended;
    ctx.log.push({
      text: grew
        ? t("resolver.statusExtendedByLowerRank", { actor: nameOf(actor), effect: statusDisplayName(highestDef) })
        : t("resolver.statusRefresh", { actor: nameOf(actor), effect: statusDisplayName(highestDef) }),
      kind: isHelpfulStatusEffect(highestDef) ? "buff" : "debuff",
      ...statusLandedTag(highestDef, landedOf),
      ...(grew ? outcome(actor, isHelpfulStatusEffect(highestDef) ? "buff" : "debuff", sourceId, ctx.animation !== undefined ? ctx.animation : getStatusVisual(highestDef.id, isHelpfulStatusEffect(highestDef))) : {}),
    });
    observe(highestDef.id, grew ? "extended" : "unchanged");
    return;
  }
  const statEffects = modifyCombatStatEffects(def, magnitudeOverride);
  const existingIndex = def.separateInstances ? -1 : actor.activeStatusEffects.findIndex((s) => s.statusEffectId === statusEffectId);
  if (existingIndex !== -1) {
    // Replaced, not mutated: the new identity drops a refreshed special status out of
    // specialStatusSnapshot, so it doesn't tick on the turn that refreshed it.
    const existing = actor.activeStatusEffects[existingIndex]!;
    const stackedBefore = existing.stacks ?? 1;
    const cap = ctx.stackSource ? artifactStackCap(ctx.stackSource, def) : def.maxStacks ?? 1;
    const stackedAfter = def.stackable ? Math.max(stackedBefore, Math.min(cap, stackedBefore + 1)) : existing.stacks;
    const gainedANewStack = def.stackable && stackedAfter !== undefined && stackedAfter > stackedBefore;
    const nextStackRemainingTurns = def.trackStackSources
      ? gainedANewStack
        ? [...(existing.stackRemainingTurns ?? Array<number>(stackedBefore).fill(existing.turnsRemaining ?? 1)), durationTurns ?? existing.durationTurns ?? existing.turnsRemaining ?? 1]
        : durationTurns != null
          ? Array<number>(stackedAfter ?? stackedBefore).fill(durationTurns)
          : existing.stackRemainingTurns ?? Array<number>(stackedBefore).fill(existing.turnsRemaining ?? 1)
      : undefined;
    const keptOffense = sourceOffense ?? existing.sourceOffense;
    const appliedAmounts = { ...existing.appliedAmounts };
    if (!def.stackable && ctx.potencyPercent !== undefined && ctx.potencyPercent !== (existing.potencyPercent ?? 100)) {
      for (const e of statEffects) {
        const stat = e.combatStat!;
        applyCombatStatDelta(actor, stat, -(appliedAmounts[stat] ?? e.amount ?? 0));
      }
      for (const e of statEffects) {
        const stat = e.combatStat!;
        appliedAmounts[stat] = scaledDelta(computeCombatStatDelta(actor, e), ctx.potencyPercent);
      }
      for (const e of statEffects) applyCombatStatDelta(actor, e.combatStat!, appliedAmounts[e.combatStat!]!);
    } else if (gainedANewStack) {
      // Accumulated, not overwritten, so expireStatusEffect undoes the running total.
      for (const e of statEffects) {
        const delta = scaledDelta(computeCombatStatDelta(actor, e), ctx.potencyPercent);
        applyCombatStatDelta(actor, e.combatStat!, delta);
        appliedAmounts[e.combatStat!] = (appliedAmounts[e.combatStat!] ?? 0) + delta;
      }
    }
    // Without an Artifact behind it, the latest skill cast decides the bonus, as it does the potency.
    const keptDamageBonus = artifactOrigin !== undefined || existing.artifactOriginInstanceId !== undefined
      || (ctx.abilityOutputPercent === undefined && ctx.potencyPercent === undefined)
      ? existing.artifactStatusDamageBonus : stackDamageBonus;
    const preserveOrigin = !def.stackable && (existing.artifactOriginInstanceId !== undefined || artifactOrigin !== undefined);
    actor.activeStatusEffects[existingIndex] = {
      statusEffectId,
      ...(durationTurns !== null ? { turnsRemaining: nextStackRemainingTurns ? Math.max(...nextStackRemainingTurns) : durationTurns ?? existing.turnsRemaining, durationTurns: durationTurns ?? existing.durationTurns } : {}),
      stacks: stackedAfter,
      ...(def.trackStackSources ? {
        stackSources: gainedANewStack ? [...(existing.stackSources ?? Array<Id | null>(stackedBefore).fill(existing.sourceId ?? null)), sourceId ?? null] : existing.stackSources,
        ...(nextStackRemainingTurns ? { stackRemainingTurns: nextStackRemainingTurns } : {}),
        artifactStackOrigins: gainedANewStack && (existing.artifactStackOrigins || existing.artifactOriginInstanceId || artifactOrigin)
          ? [...(existing.artifactStackOrigins ?? Array<Id | null>(stackedBefore).fill(existing.artifactOriginInstanceId ?? null)), artifactOrigin ?? null]
          : existing.artifactStackOrigins,
        artifactStackDamageBonuses: gainedANewStack && (existing.artifactStackDamageBonuses || stackDamageBonus !== undefined)
          ? [...(existing.artifactStackDamageBonuses ?? Array<number>(stackedBefore).fill(0)), stackDamageBonus ?? 0]
          : existing.artifactStackDamageBonuses,
      } : {}),
      appliedAmounts,
      linkedSummonId: linkedSummonId ?? existing.linkedSummonId,
      sourceMagicPower: sourceMagicPower ?? existing.sourceMagicPower,
      fromConsumable: preserveOrigin ? existing.fromConsumable : ctx.fromConsumable || ctx.effectSource?.kind === "item" ? true : undefined,
      ...(ctx.fromSkillRecovery && def.perTurnEffects.some((effect) => effect.kind === "heal") ? { fromSkillRecovery: true as const } : {}),
      ...healingGiven,
      ...castOutput,
      ...(existing.protectedFromArtifactDispel === false ? { protectedFromArtifactDispel: !ctx.allowArtifactDispel } : {}),
      onHitDurationTurns: onHitDurationTurns ?? existing.onHitDurationTurns,
      ...(keptOffense !== undefined ? { sourceOffense: keptOffense } : {}),
      ...(shieldSize !== undefined ? { shieldRemaining: Math.max(existing.shieldRemaining ?? 0, shieldSize), shieldMax: Math.max(existing.shieldMax ?? 0, shieldSize) } : {}),
      ...(ctx.potencyPercent !== undefined && ctx.potencyPercent !== 100
        ? { potencyPercent: ctx.potencyPercent }
        : ctx.potencyPercent === undefined && existing.potencyPercent !== undefined && !(def.detonation || def.stepTrigger)
          ? { potencyPercent: existing.potencyPercent }
          : {}),
      ...(statusKeepsSource(def) ? { sourceId: preserveOrigin ? existing.sourceId : sourceId ?? existing.sourceId } : {}),
      ...(existing.artifactOriginInstanceId !== undefined ? { artifactOriginInstanceId: existing.artifactOriginInstanceId } : {}),
      ...(keptDamageBonus !== undefined && !def.trackStackSources ? { artifactStatusDamageBonus: keptDamageBonus } : {}),
      ...(firstTickBonus ? { artifactFirstTickBonus: firstTickBonus } : {}),
    };
    ctx.log.push({
      text: gainedANewStack
        ? t("resolver.statusStack", { actor: nameOf(actor), effect: statusDisplayName(def), stacks: stackedAfter })
        : t("resolver.statusRefresh", { actor: nameOf(actor), effect: statusDisplayName(def) }),
      kind: isHelpfulStatusEffect(def) ? "buff" : "debuff",
      ...statusLandedTag(def, landedOf),
      ...outcome(actor, isHelpfulStatusEffect(def) ? "buff" : "debuff", sourceId, ctx.animation !== undefined ? ctx.animation : getStatusVisual(def.id, isHelpfulStatusEffect(def))),
    });
    const refreshed = actor.activeStatusEffects[existingIndex]!;
    observe(statusEffectId, gainedANewStack ? "applied" : (refreshed.turnsRemaining ?? 0) > (existing.turnsRemaining ?? 0) ? "extended" : "unchanged");
    if (def.onMaxStacks && gainedANewStack && stackedAfter === def.maxStacks) {
      expireStatusEffect(actor, actor.activeStatusEffects[existingIndex]!, ctx);
      applyStatusEffectToActor(actor, def.onMaxStacks.statusEffectId, def.onMaxStacks.durationTurns, ctx, undefined, undefined, undefined, undefined, landedOf, sourceId);
    }
    return;
  }
  // All deltas computed before any lands, so one entry's delta never shifts another's minPercent floor.
  const appliedAmounts: Partial<Record<CombatStat, number>> = {};
  for (const e of statEffects) appliedAmounts[e.combatStat!] = scaledDelta(computeCombatStatDelta(actor, e), ctx.potencyPercent);
  const entry: ActiveStatusEffect = {
    statusEffectId,
    ...(durationTurns !== null ? { turnsRemaining: durationTurns ?? 1, durationTurns: durationTurns ?? 1 } : {}),
    stacks: def.stackable ? 1 : undefined,
    appliedAmounts,
    linkedSummonId,
    sourceMagicPower,
    ...(firstTickBonus ? { artifactFirstTickBonus: firstTickBonus } : {}),
    ...(ctx.fromSkillRecovery && def.perTurnEffects.some((effect) => effect.kind === "heal") ? { fromSkillRecovery: true as const } : {}),
    ...healingGiven,
    ...castOutput,
    ...(ctx.allowArtifactDispel && isMonster(actor) && isHelpfulStatusEffect(def) ? { protectedFromArtifactDispel: false } : {}),
    ...(artifactOrigin !== undefined && !def.trackStackSources ? { artifactOriginInstanceId: artifactOrigin } : {}),
    ...(stackDamageBonus !== undefined && !def.trackStackSources ? { artifactStatusDamageBonus: stackDamageBonus } : {}),
    ...(def.trackStackSources ? {
      stackSources: [sourceId ?? null],
      stackRemainingTurns: [durationTurns ?? 1],
      ...(artifactOrigin ? { artifactStackOrigins: [artifactOrigin] } : {}),
      ...(stackDamageBonus !== undefined ? { artifactStackDamageBonuses: [stackDamageBonus] } : {}),
    } : {}),
    fromConsumable: ctx.fromConsumable || ctx.effectSource?.kind === "item" ? true : undefined,
    onHitDurationTurns,
    ...(sourceOffense !== undefined ? { sourceOffense } : {}),
    ...(shieldSize !== undefined ? { shieldRemaining: shieldSize, shieldMax: shieldSize } : {}),
    ...(ctx.potencyPercent !== undefined && ctx.potencyPercent !== 100 ? { potencyPercent: ctx.potencyPercent } : {}),
    ...(statusKeepsSource(def) && sourceId !== undefined ? { sourceId } : {}),
  };
  actor.activeStatusEffects.push(entry);
  if (def.inert && isCharacter(actor)) {
    const tokens = getClass(actor.classId).passiveSkill.rankTokens;
    if (tokens) removeStatusEffectFromActor(actor, tokens.statusEffectId, ctx);
  }
  for (const e of statEffects) applyCombatStatDelta(actor, e.combatStat!, appliedAmounts[e.combatStat!]!);
  ctx.log.push({
    text: t("resolver.statusApply", { actor: nameOf(actor), effect: statusDisplayName(def) }),
    kind: isHelpfulStatusEffect(def) ? "buff" : "debuff",
    ...statusLandedTag(def, landedOf),
      ...outcome(actor, isHelpfulStatusEffect(def) ? "buff" : "debuff", sourceId, ctx.animation !== undefined ? ctx.animation : getStatusVisual(def.id, isHelpfulStatusEffect(def))),
  });
  observe(statusEffectId, "applied");
}

export function removeStatusEffectFromActor(actor: Actor, statusEffectId: string | undefined, ctx: ResolveContext): void {
  // No id means cleanse: the first harmful status it can take, never whatever buff sits at index 0.
  const target = statusEffectId
    ? actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)
    : actor.activeStatusEffects.find((s) => {
        const def = getStatusEffect(s.statusEffectId);
        return !isHelpfulStatusEffect(def) && !def.uncleansable;
      });
  if (!target) return;
  expireStatusEffect(actor, target, ctx);
}

/**
 * Takes `count` stacks of a stackable status off `actor`, undoing the matching share of the stat
 * deltas those stacks applied; taking off every stack expires the status.
 */
export function removeStatusStacks(actor: Actor, statusEffectId: Id, count: number, ctx: ResolveContext, order?: "shortestRemaining"): void {
  const active = actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId);
  if (!active || count <= 0) return;
  const stacks = active.stacks ?? 1;
  if (count >= stacks) {
    expireStatusEffect(actor, active, ctx);
    return;
  }
  const stackIndexes = Array.from({ length: stacks }, (_, index) => index);
  const removalIndexes = [...stackIndexes];
  if (order === "shortestRemaining") {
    const remaining = active.stackRemainingTurns ?? Array<number>(stacks).fill(active.turnsRemaining ?? 1);
    removalIndexes.sort((a, b) => remaining[a]! - remaining[b]! || a - b);
  } else {
    removalIndexes.reverse();
  }
  const removedIndexes = new Set(removalIndexes.slice(0, count));
  const retainedIndexes = stackIndexes.filter((index) => !removedIndexes.has(index));
  const appliedAmounts = { ...active.appliedAmounts };
  for (const stat of Object.keys(appliedAmounts) as CombatStat[]) {
    const removed = Math.round((appliedAmounts[stat]! * count) / stacks);
    applyCombatStatDelta(actor, stat, -removed);
    appliedAmounts[stat] = appliedAmounts[stat]! - removed;
  }
  const index = actor.activeStatusEffects.indexOf(active);
  actor.activeStatusEffects[index] = {
    ...active, stacks: stacks - count, appliedAmounts,
    ...(active.stackSources ? { stackSources: retainedIndexes.map((index) => active.stackSources![index] ?? null) } : {}),
    ...(active.stackRemainingTurns ? { stackRemainingTurns: retainedIndexes.map((index) => active.stackRemainingTurns![index] ?? active.turnsRemaining ?? 1) } : {}),
    ...(active.artifactStackOrigins ? { artifactStackOrigins: retainedIndexes.map((index) => active.artifactStackOrigins![index] ?? null) } : {}),
    ...(active.artifactStackDamageBonuses ? { artifactStackDamageBonuses: retainedIndexes.map((index) => active.artifactStackDamageBonuses![index] ?? 0) } : {}),
    ...(active.stackRemainingTurns ? { turnsRemaining: Math.max(...retainedIndexes.map((index) => active.stackRemainingTurns![index] ?? active.turnsRemaining ?? 1)) } : {}),
  };
  ctx.log.push({ text: t("resolver.statusStacksRemoved", { actor: nameOf(actor), effect: statusDisplayName(getStatusEffect(statusEffectId)), stacks: stacks - count }), kind: "info", ...(ctx.removalVisuals ? outcome(actor, isHelpfulStatusEffect(getStatusEffect(statusEffectId)) ? "dispel" : "cleanse", undefined, ctx.animation) : {}) });
}

function undoStatusDeltas(actor: Actor, active: ActiveStatusEffect): void {
  for (const e of getStatusEffect(active.statusEffectId).perTurnEffects) {
    if (e.kind === "modifyCombatStat" && e.combatStat) {
      // Undo the stored delta, not a recompute: the stat may have moved since it was applied.
      applyCombatStatDelta(actor, e.combatStat, -(active.appliedAmounts?.[e.combatStat] ?? e.amount ?? 0));
    }
  }
}

export function expireStatusEffect(actor: Actor, active: ActiveStatusEffect, ctx: ResolveContext): void {
  const def = getStatusEffect(active.statusEffectId);
  undoStatusDeltas(actor, active);
  actor.activeStatusEffects = actor.activeStatusEffects.filter((s) => s !== active);
  ctx.log.push({
    text: t("resolver.statusExpire", { actor: nameOf(actor), effect: statusDisplayName(def) }),
    kind: "info",
    ...(ctx.removalVisuals ? outcome(actor, isHelpfulStatusEffect(def) ? "dispel" : "cleanse", undefined, ctx.animation) : {}),
    ...(statusRole(def) === "buff" ? { buffLostOf: isSummon(actor) ? actor.ownerId : actor.id, ...(isSummon(actor) ? { buffLostOfSummon: true as const } : {}) } : {}),
  });
  if (def.onEnd && isActorAlive(actor)) {
    applyStatusEffectToActor(actor, def.onEnd.statusEffectId, def.onEnd.durationTurns, { log: ctx.log });
  }
}

/** Keeps a max-HP heal floor and scales only the flat amount and the caster's snapshotted MAG. */
export function statusHealTick(effect: SkillEffect, sourceMagicPower?: number, potencyPercent?: number): SkillEffect {
  const amount = ((effect.amount ?? 0) + ((sourceMagicPower ?? 0) * (effect.offenseMultiplierPercent ?? 0)) / 100) * ((potencyPercent ?? 100) / 100);
  return { ...effect, amount, offenseMultiplierPercent: undefined };
}
