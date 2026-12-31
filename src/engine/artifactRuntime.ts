import type { ArtifactActivationLimit, ArtifactDamageTarget, ArtifactEvent, ArtifactEventToken, ArtifactInstance, ArtifactAttackProfile, ArtifactOffense, ArtifactOperation, ArtifactPreparedEffect, ArtifactRecovery, ArtifactSkillPayment, ArtifactRoomClock, Character, DamageType, GameState, Id, LogEntry, Monster, SkillDefinition, Summon } from "../types";
import { getArtifact, getArtifactAtGrade } from "../data/artifacts";
import { BALANCE } from "../data/balanceConfig";
import { outcome } from "./damageMath";
import { freeCastOf, skillDiscountPercent } from "./abilityFight";
import { raisedHealing } from "./artifacts";
import { getDamageAttackVisual } from "../data/combatFx";
import { getSkill } from "../data/classes";
import { getStatusEffect, isInert, statusFamilyOf } from "../data/statusEffects";
import { t } from "../data/strings";
import { artifactShieldCapacity, grantArtifactShield, totalArtifactShield } from "./artifactEffects";
import { activeStatusCombatStatSum, characterBaseStats, removeArtifactFromCharacter } from "./party";
import { adjustFaith, adjustFear } from "./survival";
import { noteLifesteal } from "./logSession";
import { activeForgeRoomId } from "./postBoss";
import { applyStatusEffectToActor, expireStatusEffect, getFearTier, isHelpfulStatusEffect, removeStatusStacks, resolveSkillEffect } from "./resolver";

interface ArtifactActivation {
  ownerId: Id;
  artifactId: Id;
  ruleKey: string;
  scope?: "team";
  limit: ArtifactActivationLimit;
}

function artifactRoomId(state: GameState): Id {
  return activeForgeRoomId(state) ?? state.currentRoomId;
}

function currentRoomClock(state: GameState): ArtifactRoomClock | undefined {
  const runtime = state.artifactRuntime;
  return runtime?.floorDepth === state.floor.depth ? runtime.rooms[JSON.stringify(artifactRoomId(state))] : undefined;
}

function roomClock(state: GameState): ArtifactRoomClock {
  if (state.artifactRuntime?.floorDepth !== state.floor.depth) {
    state.artifactRuntime = { floorDepth: state.floor.depth, rooms: {} };
  }
  return state.artifactRuntime.rooms[JSON.stringify(artifactRoomId(state))] ??= { round: 0, eventSequence: 0, ownerTurns: {}, rules: {} };
}

function ruleKey(activation: ArtifactActivation): string {
  return JSON.stringify([activation.scope ?? "owner", activation.scope ? null : activation.ownerId, activation.artifactId, activation.ruleKey]);
}

export function hasRoomCompletionArtifact(state: GameState): boolean {
  return state.party.some((owner) => owner.isAlive && owner.equippedArtifacts.some(({ artifactId }) =>
    getArtifact(artifactId).rules?.some((rule) => rule.event === "roomCompleted")));
}

export function artifactRoomCompletionDrain(state: GameState, drain: number, log?: LogEntry[]): number {
  const room = roomClock(state);
  if (room.completionSampled) return drain;
  room.completionSampled = true;
  delete room.heat;
  delete room.prepared;
  const event: ArtifactEvent = { kind: "roomCompleted", satiety: state.satiety, drain, token: beginArtifactEvent(state) };
  dispatchArtifactEvent(state, event, log);
  delete room.overhealBank;
  return event.drain;
}

export function advanceArtifactRoomRound(state: GameState): void {
  roomClock(state).round++;
}

export function takeArtifactRally(state: GameState, ownerId: Id): number {
  const room = currentRoomClock(state);
  const key = JSON.stringify(ownerId);
  const rally = room?.rallies?.[key];
  if (!room?.rallies || !rally) return 0;
  delete room.rallies[key];
  return rally.expiresAfterRound >= room.round ? rally.percent : 0;
}

export function expireArtifactRallies(state: GameState): void {
  const room = currentRoomClock(state);
  if (!room?.rallies) return;
  for (const [key, rally] of Object.entries(room.rallies)) {
    if (rally.expiresAfterRound <= room.round) delete room.rallies[key];
  }
}

export function artifactOwnerTurn(state: GameState, ownerId: Id): number {
  return currentRoomClock(state)?.ownerTurns[JSON.stringify(ownerId)] ?? 0;
}

export function advanceArtifactOwnerTurn(state: GameState, ownerId: Id): void {
  const ownerTurns = roomClock(state).ownerTurns;
  const key = JSON.stringify(ownerId);
  ownerTurns[key] = (ownerTurns[key] ?? 0) + 1;
}

export function beginArtifactEvent(state: GameState): ArtifactEventToken {
  const room = roomClock(state);
  return { floorDepth: state.floor.depth, roomId: artifactRoomId(state), round: room.round, sequence: ++room.eventSequence };
}

export function initializeArtifactRoom(state: GameState, enemies: Monster[], draw: () => number): void {
  dispatchArtifactEvent(state, { kind: "roomStarted", enemies, draw, token: beginArtifactEvent(state) });
}

export function splitHostileDamage(
  state: GameState,
  attackId: number,
  rawHits: Array<{ targetId: Id; damageBeforeDefense: number }>,
  direct: boolean,
  sourceKind: "enemy" | "dot" | "selfCost" | "artifact",
): Array<{ targetId: Id; damageBeforeDefense: number }> {
  const room = currentRoomClock(state);
  if (!room || !direct || sourceKind !== "enemy" || !room.linkedCharacters) return rawHits;
  return rawHits.flatMap((hit) => {
    let remaining = hit.damageBeforeDefense;
    const transferred: typeof rawHits = [];
    for (const owner of state.party) {
      const key = JSON.stringify(owner.id);
      if (!owner.isAlive || owner.hp <= 0 || room.linkedCharacters![key] !== JSON.stringify(hit.targetId)
        || !state.party.some((ally) => ally.id === hit.targetId && ally.hp > 0 && ally.isAlive)) continue;
      const last = room.linkedTransfer?.[key];
      if (last?.round === room.round && last.attackId !== attackId) continue;
      const operation = strongestEquippedArtifacts(owner).flatMap(({ artifactId, grade }) =>
        getArtifactAtGrade(artifactId, grade).rules?.flatMap((rule) => rule.operations) ?? []).find((op) => op.kind === "splitDamageWithLinkedAlly");
      if (!operation) continue;
      const share = remaining * operation.percent / 100;
      if (share <= 0) continue;
      remaining -= share;
      transferred.push({ targetId: owner.id, damageBeforeDefense: share });
      (room.linkedTransfer ??= {})[key] = { round: room.round, attackId };
    }
    return [{ ...hit, damageBeforeDefense: remaining }, ...transferred];
  });
}

export function endArtifactLinkForCharacter(state: GameState, characterId: Id): void {
  const room = currentRoomClock(state);
  if (!room?.linkedCharacters) return;
  const key = JSON.stringify(characterId);
  for (const [ownerId, allyId] of Object.entries(room.linkedCharacters)) {
    if (ownerId === key || allyId === key) delete room.linkedCharacters[ownerId];
  }
}

export function artifactRuleAvailable(state: GameState, activation: ArtifactActivation, pendingOwnerTurn = false): boolean {
  if (!state.party.some((owner) => owner.id === activation.ownerId && owner.isAlive)) return false;
  const room = currentRoomClock(state);
  const clock = room?.rules[ruleKey(activation)];
  if (!room || !clock) return true;
  const { limit } = activation;
  switch (limit.kind) {
    case "continuous":
      return true;
    case "room":
      return clock.uses < limit.uses && (!limit.oncePerRound || clock.lastRound !== room.round);
    case "ownerTurn":
      return artifactOwnerTurn(state, activation.ownerId) + (pendingOwnerTurn ? 1 : 0) >= clock.readyAtOwnerTurn;
  }
}

export function reserveArtifactActivation(state: GameState, activation: ArtifactActivation, token: ArtifactEventToken): boolean {
  const room = currentRoomClock(state);
  if (!room || token.floorDepth !== state.floor.depth || token.roomId !== artifactRoomId(state)
    || token.round !== room.round || token.sequence > room.eventSequence || !artifactRuleAvailable(state, activation)) return false;

  const clock = room.rules[ruleKey(activation)] ??= { uses: 0, readyAtOwnerTurn: 0, lastRound: -1, lastEvent: 0 };
  if (clock.lastEvent >= token.sequence) return false;
  clock.lastEvent = token.sequence;
  const { limit } = activation;
  if (limit.kind === "room") {
    clock.uses++;
    clock.lastRound = room.round;
  } else if (limit.kind === "ownerTurn") {
    clock.readyAtOwnerTurn = artifactOwnerTurn(state, activation.ownerId) + limit.turns;
  }
  return true;
}

export function previewArtifactPayment(
  state: GameState, owner: Character, skill: SkillDefinition, pendingOwnerTurn = false,
  hasHostileTarget = skill.target !== "singleAllyOrEnemy",
): ArtifactSkillPayment {
  const baseCost = skill.mpCost;
  const free = state.combat ? freeCastOf(owner, skill, state.party, state.combat) : null;
  // A hero choosing their action is not promised a free skill someone else may use first.
  const freed = free === "own" || (free === "given" && !pendingOwnerTurn);
  const discounts: ArtifactActivation[] = [];
  const costs: ArtifactActivation[] = [];
  let discount = 0;
  let surcharge = 0;
  let hp = 0;
  let bonus = 0;
  if (baseCost > 0) {
    const damaging = skill.effects?.some((effect) => effect.kind === "throwDice" && (owner.dice ?? 0) > 0
      || hasHostileTarget && effect.kind === "damage" && effect.appliesToRelation !== "ally");
    for (const { artifactId, grade } of strongestEquippedArtifacts(owner)) {
      const definition = getArtifactAtGrade(artifactId, grade);
      surcharge += definition.skillCostIncreasePercent ?? 0;
      for (const rule of definition.rules ?? []) {
        if (rule.event !== "skillPayment") continue;
        const activation = { ownerId: owner.id, artifactId, ruleKey: rule.key, limit: rule.limit };
        if (!artifactRuleAvailable(state, activation, pendingOwnerTurn)) continue;
        const operation = rule.operations[0]!;
        if (operation.kind === "discountSkillMp") {
          const below = owner.mp * 100 < owner.maxMp * operation.threshold;
          if (below !== (operation.low === true)) continue;
          discount += operation.percent;
          discounts.push(activation);
        } else if (operation.kind === "surchargeSkillMp" && (damaging || operation.percent > 0)) {
          surcharge += operation.percent;
          if (damaging) bonus += operation.damageBonus;
          costs.push(activation);
        } else if (damaging && operation.kind === "payHpForDamage") {
          hp += Math.round(characterBaseStats(owner).maxHp * operation.percent / 100);
          bonus += operation.damageBonus;
          costs.push(activation);
        }
      }
    }
  }
  const raised = baseCost * (100 + surcharge);
  const artifactMp = baseCost > 0 ? Math.max(1, Math.ceil(raised * (100 - Math.min(discount, BALANCE.artifacts.mpDiscountCapPercent)) / 10000)) : 0;
  const abilityDiscount = skillDiscountPercent(owner, skill, state.combat);
  const discounted = abilityDiscount > 0 ? Math.max(1, Math.ceil(artifactMp * (100 - abilityDiscount) / 100)) : artifactMp;
  const mp = freed ? 0 : discounted;
  return {
    mp, hp, bonus,
    commit(token) {
      for (const activation of costs) reserveArtifactActivation(state, activation, token);
      if (!freed && artifactMp < Math.ceil(raised / 100)) {
        for (const activation of discounts) reserveArtifactActivation(state, activation, token);
      }
    },
  };
}

function rollArtifactChance(percent: number, draw?: () => number): boolean {
  return percent >= 100 || (percent > 0 && draw !== undefined && draw() < percent / 100);
}

function strongestEquippedArtifacts(owner: Character): ArtifactInstance[] {
  const instances = new Map<Id, ArtifactInstance>();
  for (const instance of owner.equippedArtifacts) {
    if ((instances.get(instance.artifactId)?.grade ?? -1) < instance.grade) instances.set(instance.artifactId, instance);
  }
  return [...instances.values()];
}

function prepareKey(kind: ArtifactPreparedEffect["kind"], ownerId: Id, artifactId: Id): string {
  return JSON.stringify([kind, ownerId, artifactId]);
}

function prepareBonus(state: GameState, owner: Character, instance: ArtifactInstance, kind: ArtifactPreparedEffect["kind"],
  percent: number, turns?: number, consumeOnHpDamage?: true): boolean {
  const entries = roomClock(state).prepared ??= {};
  const key = prepareKey(kind, owner.id, instance.artifactId);
  if (entries[key]) return false;
  entries[key] = { ownerId: owner.id, kind, percent, artifactId: instance.artifactId, instanceId: instance.instanceId,
    expiry: turns === undefined ? undefined : artifactOwnerTurn(state, owner.id) + turns, consumeOnHpDamage };
  return true;
}

function artifactShieldContribution(instance: ArtifactInstance, amount: number, options: { durationTurns?: number; capacityPercent?: number; repairable?: false } = {}) {
  return {
    artifactInstanceId: instance.instanceId,
    amount,
    originalAmount: amount,
    turnsRemaining: options.durationTurns,
    originalTurnsRemaining: options.durationTurns,
    capacityPercent: options.capacityPercent,
    repairable: options.repairable,
  };
}

export function artifactFearFrozen(state: GameState, target: Character): boolean {
  const until = currentRoomClock(state)?.fearFreezeUntilOwnerTurn?.[JSON.stringify(target.id)];
  return until !== undefined && artifactOwnerTurn(state, target.id) <= until;
}

export function applyArtifactFearGain(state: GameState, target: Character, amount: number, hostile: boolean, log: LogEntry[], spent = new Set<Id>()): number {
  if (!target.isAlive || amount <= 0) return 0;
  if (artifactFearFrozen(state, target)) return 0;
  const room = currentRoomClock(state);
  const key = JSON.stringify(target.id);
  const buff = room?.fearReduction?.[key];
  if (buff) amount *= 1 - buff.percent / 100;
  const shield = room?.fearShields?.[key];
  if (shield) {
    const absorbed = Math.min(amount, shield.amount);
    shield.amount -= absorbed;
    amount -= absorbed;
    if (shield.amount <= 0) delete room!.fearShields![key];
  }
  if (amount <= 0) return 0;
  const before = target.survival.fear;
  if (room && room.round > 0) {
    const event: Extract<ArtifactEvent, { kind: "hostileFearPending" }> = { kind: "hostileFearPending", target, amount, spent, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, event, log);
    amount = event.amount;
  }
  const delta = adjustFear(target, amount);
  if (delta > 0) dispatchArtifactEvent(state, { kind: "fearGained", ownerId: target.id, before, hostile, token: beginArtifactEvent(state) }, log);
  return delta;
}

export function artifactSummonMultiplier(state: GameState, summons: Summon[], ownerId: Id, departingId?: Id): number {
  const owner = state.party.find((member) => member.id === ownerId && member.isAlive && member.hp > 0);
  if (!owner) return 1;
  const turn = artifactOwnerTurn(state, ownerId);
  const entries = currentRoomClock(state)?.prepared;
  const conducting = entries && Object.values(entries).find((entry) => entry.kind === "conducting" && entry.ownerId === ownerId
    && entry.expiry !== undefined && turn < entry.expiry
    && owner.equippedArtifacts.some((artifact) => artifact.artifactId === entry.artifactId));
  if (!conducting) return 1;
  const living = summons.filter((summon) => summon.ownerId === ownerId && (summon.hp > 0 || summon.id === departingId)).length;
  return living > 0 ? 1 + (conducting.percent + (living - 1) * (conducting.perSummon ?? 0)) / 100 : 1;
}

export function expirePreparedArtifacts(state: GameState, ownerId: Id, monsters: Monster[] = []): void {
  const turn = artifactOwnerTurn(state, ownerId);
  for (const enemy of monsters) {
    for (const status of [...enemy.activeStatusEffects]) {
      if (status.artifactMark?.ownerId === ownerId && status.artifactMark.expiry <= turn) {
        expireStatusEffect(enemy, status, { log: [] });
        continue;
      }
      if (status.resonance?.ownerId === ownerId && (status.resonance.expiry <= turn || !state.party.some((member) => member.id === ownerId && member.isAlive))) {
        expireStatusEffect(enemy, status, { log: [] });
      }
    }
  }
  const entries = currentRoomClock(state)?.prepared;
  for (const [key, entry] of Object.entries(entries ?? {})) {
    if (entry.ownerId === ownerId && entry.expiry !== undefined && turn >= entry.expiry) delete entries![key];
  }
  const output = currentRoomClock(state)?.skillOutput;
  for (const [key, entry] of Object.entries(output ?? {})) {
    if (entry.ownerId === ownerId && (entry.consumedAt !== undefined || (entry.expiry !== undefined && turn >= entry.expiry))) delete output![key];
  }
}

export function prepareArtifactRecovery(state: GameState, owner: Character, item: boolean, token: ArtifactEventToken): ArtifactRecovery | undefined {
  const rules = strongestEquippedArtifacts(owner).flatMap(({ artifactId, grade }) => (getArtifactAtGrade(artifactId, grade).rules ?? []).flatMap((rule) => {
    const operation = rule.operations[0]!;
    if (rule.event !== "recoveryModifier" || operation.kind !== (item ? "amplifyItemRecovery" : "amplifyAfflictedHeal")) return [];
    const activation = { ownerId: owner.id, artifactId, ruleKey: rule.key, limit: rule.limit };
    return artifactRuleAvailable(state, activation) ? [{ operation, activation, active: false }] : [];
  }));
  if (!rules.length) return undefined;
  let afflicted: { target: Character; status: Character["activeStatusEffects"][number] } | undefined;
  return {
    modifier(target, resource, amount) {
      let bonus = 0;
      for (const rule of rules) {
        if (rule.active) {
          if (item || (resource === "hp" && afflicted?.target === target)) bonus += rule.operation.percent;
          continue;
        }
        const missing = resource === "hp" ? target.maxHp - target.hp : target.maxMp - target.mp;
        if (!target.isAlive || missing <= 0 || amount <= 0) continue;
        if (item) {
          if (Math.min(missing, Math.round(amount * (1 + rule.operation.percent / 100))) <= Math.min(missing, Math.round(amount))) continue;
        } else {
          if (resource !== "hp" || Math.round(amount * (1 + rule.operation.percent / 100)) <= 0) continue;
          const status = target.activeStatusEffects.find((entry) => !isHelpfulStatusEffect(getStatusEffect(entry.statusEffectId)));
          if (!status) continue;
          if (!reserveArtifactActivation(state, rule.activation, token)) continue;
          afflicted = { target, status };
          rule.active = true;
          bonus += rule.operation.percent;
          continue;
        }
        if (reserveArtifactActivation(state, rule.activation, token)) {
          rule.active = true;
          bonus += rule.operation.percent;
        }
      }
      return bonus;
    },
    finish(log) {
      if (afflicted?.target.activeStatusEffects.includes(afflicted.status)) {
        expireStatusEffect(afflicted.target, afflicted.status, { log, removalVisuals: true });
      }
    },
  };
}

export function prepareArtifactOffense(state: GameState, owner: Character, attackers: ReadonlySet<Id>, token: ArtifactEventToken, profile?: ArtifactAttackProfile): ArtifactOffense | undefined {
  const room = currentRoomClock(state);
  const equipped = strongestEquippedArtifacts(owner);
  const readyRules = equipped.flatMap(({ artifactId, grade }) => (getArtifactAtGrade(artifactId, grade).rules ?? []).flatMap((rule) => {
    if (rule.event !== "outgoingAttack") return [];
    const activation = { ownerId: owner.id, artifactId, ruleKey: rule.key, limit: rule.limit };
    return [{ operation: rule.operations[0]!, activation, ready: artifactRuleAvailable(state, activation), committed: undefined as Id | undefined }];
  }));
  const entries = room?.prepared;
  const prepared = profile && entries ? Object.entries(entries).filter(([, entry]) => entry.ownerId === owner.id && entry.kind === "damage"
    && (profile.damaging || !entry.consumeOnHpDamage)) : [];
  const armedBasic = profile?.basic && entries ? Object.entries(entries).filter(([, entry]) => entry.ownerId === owner.id && entry.kind === "basicStrike") : [];
  const turn = artifactOwnerTurn(state, owner.id);
  const strikes = profile?.damaging && entries ? Object.entries(entries).filter(([, entry]) => entry.ownerId === owner.id
    && entry.kind === "strike" && entry.targetId !== undefined && entry.expiry === turn) : [];
  const skillOutput = profile?.skillId && !profile.basic ? Object.entries(room?.skillOutput ?? {}).filter(([, entry]) =>
    entry.ownerId === owner.id && entry.consumedAt === undefined
    && (entry.round === undefined ? entry.expiry === undefined || turn <= entry.expiry : entry.round === room?.round && entry.skillId === profile.skillId)) : [];
  if (!readyRules.length && !prepared.length && !armedBasic.length && !skillOutput.length && !strikes.length && !profile?.magic) return undefined;
  const base = characterBaseStats(owner);
  let actionBonus = profile?.damaging ? prepared.reduce((sum, [, entry]) => sum + entry.percent, 0) : 0;
  const offensiveStatBonus = armedBasic.reduce((sum, [, entry]) => sum + Math.round(base.attack * entry.percent / 100) + (entry.flatDamage ?? 0), 0);
  for (const [key, entry] of prepared) {
    if (!entry.consumeOnHpDamage) delete entries![key];
  }
  let actionPenalty = 0;
  let healingBonus = 0;
  let magicBonus = 0;
  let skillOutputBonus = 0;
  for (const [key, entry] of skillOutput) {
    if (entry.round !== undefined) delete room!.skillOutput![key];
    else entry.consumedAt = token.sequence;
    if (entry.skillId !== profile?.skillId) continue;
    actionBonus += entry.percent;
    healingBonus += entry.percent;
    skillOutputBonus += entry.percent;
  }
  const destroyed: ArtifactInstance[] = [];
  if (profile) {
    const afflicted = owner.activeStatusEffects.some((status) => !isHelpfulStatusEffect(getStatusEffect(status.statusEffectId)));
    for (const { operation, activation, ready } of readyRules) {
      if (operation.kind === "destroyingSkillProc" && profile.skillId && !profile.basic && profile.damaging && ready
        && rollArtifactChance(operation.chance, profile.draw) && reserveArtifactActivation(state, activation, token)) {
        const instance = equipped.find(({ artifactId }) => artifactId === activation.artifactId)!;
        for (const rule of getArtifactAtGrade(instance.artifactId, instance.grade).rules ?? []) {
          const payment = rule.operations[0];
          if (payment?.kind === "surchargeSkillMp" && room?.rules[ruleKey({ ...activation, ruleKey: rule.key })]?.lastEvent === token.sequence) {
            actionBonus -= payment.damageBonus;
          }
        }
        actionBonus += operation.totalDamageBonusPercent;
        destroyed.push(instance);
      }
      if (operation.kind !== "actionOffense") continue;
      if (profile.damaging && profile.mpPaid > 0) actionPenalty += operation.paidPenalty ?? 0;
      const matches = operation.gate === "basic" ? profile.basic && profile.damaging
        : operation.gate === "cleanPaidMagic" ? profile.mpPaid > 0 && profile.magic && profile.damaging && !afflicted
          : operation.gate === "wounded" ? profile.damaging && (profile.startingHp ?? owner.hp) * 100 <= owner.maxHp * operation.threshold!
            : profile.mpPaid > 0 && (profile.damaging || profile.healing) && state.faith < operation.threshold!;
      if (!ready || !matches || !reserveArtifactActivation(state, activation, token)) continue;
      if (operation.gate === "cleanPaidMagic") magicBonus += operation.percent;
      else actionBonus += operation.percent;
      healingBonus += operation.healingPercent ?? 0;
    }
  }
  const deferred = new Map<Id, typeof readyRules>();
  const strikeTargets = new Map<Id, Monster>();
  const hitTargets = new Set<Id>();
  const resonances = new Map<Id, { target: Monster; status: Monster["activeStatusEffects"][number]; consumed: boolean }>();
  const targetSnapshots = new Map<Id, {
    hp: number; maxHp: number; advantage: number; statuses: ReturnType<typeof getStatusEffect>[];
  }>();

  return {
    healingBonus,
    skillOutputBonus,
    modifierFor(target: Monster, magic = profile?.magic === true) {
      if (strikes.some(([, entry]) => entry.targetId === target.id)) strikeTargets.set(target.id, target);
      let snapshot = targetSnapshots.get(target.id);
      if (!snapshot) {
        snapshot = { hp: target.hp, maxHp: target.maxHp, advantage: owner.speed - target.speed,
          statuses: target.activeStatusEffects.map((status) => getStatusEffect(status.statusEffectId)).filter((status) => !isHelpfulStatusEffect(status)) };
        targetSnapshots.set(target.id, snapshot);
      }
      const { advantage, hp, maxHp, statuses } = snapshot;
      let bonus = actionBonus + (magic ? magicBonus : 0);
      if (magic && !resonances.has(target.id)) {
        const status = target.activeStatusEffects.find((entry) => entry.resonance && state.party.some((member) => member.id === entry.resonance!.ownerId && member.isAlive));
        if (status) resonances.set(target.id, { target, status, consumed: false });
      }
      if (magic) bonus += resonances.get(target.id)?.status.resonance?.percent ?? 0;
      let penalty = actionPenalty;
      let armorBypass = 0;
      const conditional = [];
      for (const rule of readyRules) {
        const { operation } = rule;
        if (operation.kind === "fasterWearerBonus") {
          if (advantage < 0) penalty += operation.slowerPenalty;
          if (advantage > 0 && rule.ready && (!rule.committed || rule.committed === target.id)) {
            bonus += operation.percent + advantage * operation.gapPercent;
            conditional.push(rule);
          }
        } else if (operation.kind === "targetOffense") {
          if (!rule.ready || (rule.committed && rule.committed !== target.id && operation.gate !== "fullHp")) continue;
          if (operation.paid && (!profile?.mpPaid || magic !== (operation.paid === "magic"))) continue;
          let multiplier = 1;
          switch (operation.gate) {
            case "fullHp":
              if (hp < maxHp) continue;
              break;
            case "hpAbove":
              if (hp * 100 <= maxHp * operation.threshold!) continue;
              break;
            case "hpAtMost":
              if (hp * 100 > maxHp * operation.threshold!) continue;
              break;
            case "defenseDebuff":
              if (!statuses.some((status) => status.perTurnEffects.some((effect) => effect.combatStat === "defense" && (effect.amount ?? 0) < 0))) continue;
              break;
            case "harmfulFamilies":
              multiplier = Math.min(operation.threshold!, new Set(statuses.map(statusFamilyOf)).size);
              if (!multiplier) continue;
              break;
            case "poison":
              if (!statuses.some((status) => status.perTurnEffects.some((effect) => effect.kind === "damage" && effect.damageType === "poison"))) continue;
              break;
          }
          if (operation.defenseBypass) armorBypass += operation.percent;
          else bonus += operation.percent * multiplier;
          conditional.push(rule);
        } else if (operation.kind === "bonusAgainstStatus") {
          if (rule.ready && (!rule.committed || rule.committed === target.id)
            && target.activeStatusEffects.some((status) => status.statusEffectId === operation.statusEffectId)) {
            bonus += operation.percent;
            conditional.push(rule);
          }
        } else if (operation.kind === "bonusAgainstMarkedTarget") {
          const instance = equipped.find(({ artifactId }) => artifactId === rule.activation.artifactId);
          if (rule.ready && profile?.mpPaid && instance && room?.markedEnemies?.[instance.instanceId] === target.id) {
            const eliteOrBoss = target.tier === "elite" || target.tier === "boss";
            bonus += operation.percent * (operation.halfForBossElite && eliteOrBoss ? 0.5 : 1);
            conditional.push(rule);
          }
        } else if (operation.kind === "retaliatoryDamageBonus") {
          bonus += operation.percent;
          if (!rule.ready) continue;
          const extra = (advantage < 0 ? operation.fasterBonus : 0) + (attackers.has(target.id) ? operation.priorAttackerBonus : 0);
          bonus += extra;
          if (extra > 0) conditional.push(rule);
        }
      }
      deferred.set(target.id, conditional);
      return { bonus, penalty, ...(armorBypass && { armorBypass }), ...(offensiveStatBonus && { offensiveStatBonus }) };
    },
    finishHit(target, unboosted, damageWithBonus, log) {
      const lethal = target.hp + totalArtifactShield(target);
      if (unboosted >= lethal) return unboosted;
      for (const rule of readyRules) {
        const { operation } = rule;
        if (operation.kind !== "statusFinisher" || !rule.ready || rule.committed) continue;
        const active = statusInFamily(target, operation.statusEffectId);
        const stacks = operation.stacksToConsume ?? 1;
        if (!active || (active.stacks ?? 1) < stacks) continue;
        const boosted = damageWithBonus(operation.percent);
        if (boosted < lethal || !reserveArtifactActivation(state, rule.activation, token)) continue;
        rule.committed = target.id;
        removeStatusStacks(target, active.statusEffectId, stacks, { log });
        return boosted;
      }
      return unboosted;
    },
    finish(log) {
      for (const { target, status, consumed } of resonances.values()) {
        if (consumed && target.activeStatusEffects.includes(status)) expireStatusEffect(target, status, { log });
      }
      for (const [key, entry] of strikes) {
        const target = strikeTargets.get(entry.targetId!);
        if (!target || !hitTargets.has(target.id)) continue;
        delete entries![key];
        resolveArtifactAttack(state.party, owner, target, { artifactId: entry.artifactId, instanceId: entry.instanceId, grade: 0 },
          Math.max(base.attack, base.magicPower), entry.percent, base.attack >= base.magicPower ? "physical" : "magic", log, preparedStrikeAnimation(entry), state.floor.depth);
      }
      for (const instance of destroyed) {
        if (!owner.equippedArtifacts.some(({ instanceId }) => instanceId === instance.instanceId)) continue;
        const artifact = getArtifactAtGrade(instance.artifactId, instance.grade);
        const granted = artifact.statPackage?.maxMp;
        const before = owner.hp;
        removeArtifactFromCharacter(state, owner.id, instance.instanceId);
        if (owner.hp > 0 && granted) {
          const hpCost = Math.max(granted.flat, Math.round(base.maxMp * granted.percent / 100));
          owner.hp = Math.max(1, owner.hp - hpCost);
        }
        log.push({ text: t("artifact.coreDestroyed", { artifact: artifact.name, target: owner.name, amount: before - owner.hp }), kind: "debuff" });
      }
    },
    recordHpDamage(targetId, magic = profile?.magic === true) {
      hitTargets.add(targetId);
      const resonance = resonances.get(targetId);
      if (resonance && magic) resonance.consumed = true;
      for (const [key, entry] of prepared) if (entry.consumeOnHpDamage) delete entries![key];
      for (const [key] of armedBasic) delete entries![key];
      for (const rule of deferred.get(targetId) ?? []) {
        if (rule.committed || !reserveArtifactActivation(state, rule.activation, token)) continue;
        rule.committed = targetId;
        if (rule.operation.kind === "targetOffense" && rule.operation.cooldownReduction && profile?.skillId) {
          const before = owner.cooldownsRemaining[profile.skillId] ?? 0;
          if (before > 0) owner.cooldownsRemaining[profile.skillId] = Math.max(1, before - rule.operation.cooldownReduction);
        }
      }
    },
  };
}

function preparedStrikeAnimation(entry: ArtifactPreparedEffect) {
  const kind = entry.targetId === undefined ? "evadeAndReadyStrike" : "markAttackerAfterDodge";
  return getArtifact(entry.artifactId).rules?.find((rule) => rule.operations[0]?.kind === kind)?.operations[0]?.animation;
}

export function resolveArtifactAttack(party: readonly Character[], owner: Character, target: Monster, instance: ArtifactInstance,
  stat: number, percent: number, damageType: DamageType, log: LogEntry[] = [], animation?: string | null, floorDepth = 1): boolean {
  if (target.hp <= 0 || stat <= 0) return false;
  const hp = target.hp;
  const shield = totalArtifactShield(target);
  resolveSkillEffect({ kind: "damage", offenseMultiplierPercent: percent, damageType, animation: animation === undefined ? getDamageAttackVisual(damageType) : animation }, owner, target, {
    log, party, floorDepth, skillName: getArtifact(instance.artifactId).name,
    offensiveStatOverride: stat, effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId },
  });
  return target.hp < hp || totalArtifactShield(target) < shield;
}

function logArtifactShield(log: LogEntry[] | undefined, target: Character | Summon, amount: number, operation: ArtifactOperation): void {
  if (amount > 0) log?.push({ text: t("artifact.shieldGranted", { target: target.name, amount }), kind: "buff",
    ...outcome(target, "buff", target.id, operation.shieldAnimation) });
}

function prepareCleanse(
  state: GameState,
  event: Extract<ArtifactEvent, { kind: "statusesCleansed" }>,
  owner: Character,
  instance: ArtifactInstance,
  operation: ArtifactOperation,
  log?: LogEntry[],
): (() => Character[]) | null {
  const eligible = event.removed.filter((status) => state.party.some((member) => member.isAlive && member.id === status.targetId));
  if (!eligible.length) return null;
  if (operation.kind === "cleanseSelfAndShield") {
    if (!eligible.some((status) => status.targetId === owner.id)) return null;
    const oldest = owner.activeStatusEffects.find((status) => !isHelpfulStatusEffect(getStatusEffect(status.statusEffectId)));
    const baseHp = characterBaseStats(owner).maxHp;
    const amount = Math.round(baseHp * operation.percent / 100);
    if (!oldest && (amount <= 0 || artifactShieldCapacity(owner, baseHp) <= 0)) return null;
    return () => {
      if (oldest && owner.activeStatusEffects.includes(oldest)) expireStatusEffect(owner, oldest, { log: log ?? [] });
      const added = grantArtifactShield(owner, { artifactInstanceId: instance.instanceId, amount }, baseHp);
      logArtifactShield(log, owner, added, operation);
      return [owner];
    };
  }
  if (operation.kind === "refundMpForRemovedTurns") {
    const first = eligible.find((status) => status.targetId !== owner.id);
    if (!first) return null;
    const duration = (first.originalDuration ?? first.remainingTurns) >= 99 ? operation.permanentTurns : first.remainingTurns;
    const percent = Math.min(operation.maxPercent, duration * operation.percentPerTurn);
    const amount = Math.round(characterBaseStats(owner).maxMp * percent / 100);
    if (Math.min(owner.maxMp - owner.mp, amount) <= 0) return null;
    return () => {
      if (!owner.isAlive) return [];
      const recovered = Math.min(owner.maxMp - owner.mp, amount);
      if (recovered <= 0) return [];
      owner.mp += recovered;
      log?.push({ text: t("resolver.restoreMp", { target: owner.name, amount: recovered }), kind: "heal", ...outcome(owner, "mana", owner.id, operation.manaAnimation) });
      return [owner];
    };
  }
  if (operation.kind === "shortenCleansedCooldown" && event.ordinary) {
    for (const { targetId } of eligible) {
      const target = state.party.find((member) => member.id === targetId)!;
      const [candidate] = Object.entries(target.cooldownsRemaining)
        .filter(([id, remaining]) => remaining > 1 && !getSkill(id).isUltimate)
        .sort(([left, a], [right, b]) => b - a || getSkill(left).slot - getSkill(right).slot);
      if (!candidate) continue;
      const [skillId] = candidate;
      return () => {
        const before = target.cooldownsRemaining[skillId] ?? 0;
        if (!target.isAlive || before <= 1) return [];
        target.cooldownsRemaining[skillId] = Math.max(0, before - operation.turns);
        const turns = before - target.cooldownsRemaining[skillId]!;
        log?.push({ text: t("artifact.cooldownShortened", { target: target.name, skill: getSkill(skillId).name, turns }), kind: "buff" });
        return [target];
      };
    }
  }
  if (operation.kind === "shieldPartyAfterCleanse" || operation.kind === "shieldBearerMaxHp") {
    const targets = state.party.filter((target) => target.isAlive).map((target) => {
      const baseHp = characterBaseStats(target).maxHp;
      return { target, baseHp, amount: Math.round((operation.kind === "shieldBearerMaxHp" ? owner.maxHp : baseHp) * operation.percent / 100) };
    }).filter(({ target, amount, baseHp }) => amount > 0 && artifactShieldCapacity(target, baseHp) > 0);
    if (!targets.length) return null;
    return () => targets.flatMap(({ target, amount, baseHp }) => {
      if (!target.isAlive) return [];
      const added = grantArtifactShield(target, artifactShieldContribution(instance, amount, operation), baseHp);
      if (added <= 0) return [];
      logArtifactShield(log, target, added, operation);
      return [target];
    });
  }
  return null;
}

function healArtifactRecipient(target: Character, amount: number, log: LogEntry[] | undefined, visual: string | null | undefined, sourceId = target.id): (() => Character[]) | null {
  if (!target.isAlive || isInert(target) || target.hp <= 0 || target.hp >= target.maxHp || amount <= 0) return null;
  return () => {
    const recovered = Math.min(target.maxHp - target.hp, raisedHealing(target, amount));
    if (!target.isAlive || isInert(target) || recovered <= 0) return [];
    target.hp += recovered;
    log?.push({ text: t("resolver.heal", { target: target.name, amount: recovered }), kind: "heal",
      ...outcome(target, "heal", sourceId, visual) });
    return [target];
  };
}

function prepareArtifactStatBoost(owner: Character, operation: Extract<ArtifactOperation, { kind: "boostAfterHit" }>, log?: LogEntry[]): (() => Character[]) | null {
  if (owner.activeStatusEffects.some((status) => status.statusEffectId === operation.statusEffectId)) return null;
  const amount = Math.round(characterBaseStats(owner)[operation.stat] * operation.percent / 100);
  if (amount <= 0) return null;
  return () => {
    applyStatusEffectToActor(owner, operation.statusEffectId, 1, { log: log ?? [] }, { amount });
    return [owner];
  };
}

/** Whether anything reached the target: HP, or an Artifact's or ability's shield. A status shield does not count. */
function wasHit(damage: ArtifactDamageTarget): boolean {
  return damage.hpLost > 0 || damage.shieldAbsorbed > 0 || !!damage.absorbedWhole;
}

function prepareHostileEffect(
  state: GameState,
  event: Extract<ArtifactEvent, { kind: "hostileDamage" | "hostileActionStarted" }>,
  owner: Character,
  instance: ArtifactInstance,
  operation: ArtifactOperation,
  log?: LogEntry[],
): (() => Character[]) | null {
  let target: Character | Summon = owner;
  let baseHp = characterBaseStats(owner).maxHp;
  let amount: number;
  const damage = event.kind === "hostileDamage" ? event.targets.find((entry) => entry.target === owner) : undefined;
  const incoming = event.kind === "hostileActionStarted" ? event.targets.find((entry) => entry.target === owner) : damage;
  const survivedInterception = event.kind === "hostileDamage" && event.direct && owner.hp > 0
    && !!damage?.interceptedAlly && wasHit(damage);
  switch (operation.kind) {
    case "shieldAndMitigateAtLowHp":
    case "mitigateInterception":
    case "mitigateAtLowHp":
    case "mitigateFasterAttacker":
      if (event.kind !== "hostileActionStarted" || !incoming
        || (operation.kind === "mitigateInterception" && !incoming.interceptedAlly)
        || (operation.kind === "mitigateFasterAttacker" && (event.attackerSpeed ?? -Infinity) <= owner.speed)
        || (operation.kind === "mitigateAtLowHp" && owner.hp * 100 >= owner.maxHp * operation.hpThreshold)) return null;
      return () => {
        const multiplier = (event.mitigation.get(owner.id) ?? 1) * (1 - operation.percent / 100);
        event.mitigation.set(owner.id, Math.max(1 - BALANCE.artifacts.mitigationCapPercent / 100, multiplier));
        if (operation.kind !== "shieldAndMitigateAtLowHp") return [];
        const added = grantArtifactShield(owner, {
          artifactInstanceId: instance.instanceId, amount: Math.round(baseHp * operation.shieldPercent / 100),
        }, baseHp);
        if (added <= 0) return [];
        logArtifactShield(log, owner, added, operation);
        return [owner];
      };
    case "shieldAfterEnemyHit":
      if (event.kind !== "hostileDamage" || !event.enemyHit || !damage?.hpLost || damage.transferred
        || (damage.shieldBefore ?? damage.shieldAbsorbed) > 0) return null;
      amount = Math.round(damage.hpLost * operation.damagePercent / 100);
      break;
    case "shieldOnHpCrossing":
      if (!damage?.hpLost || (damage.hpBefore ?? owner.hp + damage.hpLost) * 100 < owner.maxHp * operation.hpThreshold
        || (damage.hpAfter ?? owner.hp) * 100 >= owner.maxHp * operation.hpThreshold) return null;
      amount = Math.round(baseHp * operation.shieldPercent / 100);
      break;
    case "repairPartialShield": {
      if (!damage || !wasHit(damage)) return null;
      const shield = owner.artifactShields?.find((shield) => shield.repairable !== false && shield.amount > 0 && shield.amount < (shield.originalAmount ?? 0));
      if (!shield) return null;
      return () => {
        logArtifactShield(log, owner, shield.originalAmount! - shield.amount, operation);
        shield.amount = shield.originalAmount!;
        shield.turnsRemaining = shield.originalTurnsRemaining;
        return [owner];
      };
    }
    case "growShieldOnBreak": {
      if (!damage || !wasHit(damage) || event.kind !== "hostileDamage" || event.sourceKind === "selfCost"
        || owner.artifactShields?.some((shield) => shield.artifactInstanceId === instance.instanceId)) return null;
      const room = roomClock(state);
      const previous = room.shieldGrowth?.[instance.instanceId];
      const initial = previous?.initial ?? owner.maxHp * operation.basePercent / 100;
      const breaks = (previous?.breaks ?? 0) + Number(damage.brokenArtifactShieldInstanceIds?.includes(instance.instanceId) ?? false);
      return () => {
        const magnitude = initial * (1 + operation.growthPercent / 100) ** breaks;
        const capacity = Math.min(baseHp * operation.capacityPercent / 100, magnitude);
        const added = grantArtifactShield(owner, artifactShieldContribution(instance, Math.max(1, Math.round(capacity)), { ...operation, repairable: false }), baseHp);
        logArtifactShield(log, owner, added, operation);
        (room.shieldGrowth ??= {})[instance.instanceId] = { initial, breaks };
        return added > 0 ? [owner] : [];
      };
    }
    case "markAttackerAfterInterception": {
      if (!survivedInterception || event.kind !== "hostileDamage" || !event.attacker || event.attacker.hp <= 0) return null;
      const enemy = event.attacker;
      return () => {
        applyStatusEffectToActor(enemy, operation.statusEffectId, 99, { log: log ?? [] });
        const mark = enemy.activeStatusEffects.find((status) => status.statusEffectId === operation.statusEffectId);
        if (mark) {
          mark.artifactDirectExposurePercent = operation.percent;
          mark.artifactMark = { ownerId: owner.id, expiry: artifactOwnerTurn(state, owner.id) + operation.turns };
        }
        return [];
      };
    }
    case "healInterceptedAlly": {
      const ally = damage?.interceptedAlly;
      if (!survivedInterception || !ally) return null;
      return healArtifactRecipient(owner, Math.round(baseHp * operation.percent / 100), log, operation.healAnimation);
    }
    case "rallyAfterInterception": {
      if (!survivedInterception) return null;
      const allies = state.party.filter((ally) => ally !== owner && ally.isAlive && ally.hp > 0);
      if (!allies.length) return null;
      return () => {
        const room = roomClock(state);
        const rallies = room.rallies ??= {};
        for (const ally of allies) {
          rallies[JSON.stringify(ally.id)] = { percent: operation.percent, expiresAfterRound: room.round + 1 };
        }
        log?.push({ text: t("artifact.rallyGranted", { owner: owner.name, percent: operation.percent }), kind: "buff" });
        return allies;
      };
    }
    case "boostAfterHit":
      return event.kind === "hostileDamage" && event.direct && damage?.hpLost ? prepareArtifactStatBoost(owner, operation, log) : null;
    case "retaliate": {
      if (event.kind !== "hostileDamage" || !event.direct || !damage?.hpLost || !event.attacker || !event.enemies?.includes(event.attacker)
        || (operation.afflictedOnly && !damage.afflicted)) return null;
      const base = characterBaseStats(owner);
      const stat = operation.scaling === "power" ? Math.max(base.attack, base.magicPower) : base.attack;
      if (stat <= 0) return null;
      const attacker = event.attacker;
      return () => {
        resolveArtifactAttack(state.party, owner, attacker, instance, stat, operation.percent, operation.damageType, log, operation.animation, state.floor.depth);
        if (attacker.hp > 0 && operation.statusEffectId) applyStatusEffectToActor(attacker, operation.statusEffectId, operation.statusTurns, {
          log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId },
        }, undefined, undefined, undefined, undefined, undefined, owner.id);
        return [];
      };
    }
    case "restoreMpAfterCalmHit": {
      if (event.kind !== "hostileDamage" || !event.direct || !damage?.hpLost
        || getFearTier(owner.survival.fear) !== 1 || owner.mp >= owner.maxMp) return null;
      const recovery = Math.round(characterBaseStats(owner).maxMp * operation.percent / 100);
      if (recovery <= 0) return null;
      return () => {
        const restored = Math.min(owner.maxMp - owner.mp, recovery);
        if (restored <= 0) return [];
        owner.mp += restored;
        log?.push({ text: t("resolver.restoreMp", { target: owner.name, amount: restored }), kind: "heal", ...outcome(owner, "mana", owner.id, operation.manaAnimation) });
        return [owner];
      };
    }
    case "healWearerAfterDamage":
      return damage?.hpLost ? healArtifactRecipient(owner, Math.round(baseHp * operation.percent / 100), log, operation.healAnimation) : null;
    case "shieldHighestAggro":
      if (event.kind !== "hostileDamage" || !event.direct || !event.enemyHit || !damage?.hpLost || damage.transferred || !damage.highestAggro
        || !state.party.some((ally) => ally !== owner && ally.isAlive && ally.hp > 0 && ally.hp * 2 < ally.maxHp)) return null;
      amount = Math.round((operation.currentHpPercent ? damage.hpAfter ?? owner.hp : baseHp) * operation.percent / 100);
      break;
    case "shieldInjuredAlly": {
      if (event.kind !== "hostileDamage" || !event.direct) return null;
      const ally = state.party.reduce<Character | undefined>((lowest, member) => {
        if (member === owner || !member.isAlive || member.hp <= 0 || member.hp * 100 > member.maxHp * operation.hpThreshold
          || !event.targets.some((entry) => entry.target === member && entry.hpLost > 0)) return lowest;
        return !lowest || member.hp * lowest.maxHp < lowest.hp * member.maxHp ? member : lowest;
      }, undefined);
      if (!ally) return null;
      target = ally;
      baseHp = characterBaseStats(ally).maxHp;
      amount = Math.round(baseHp * operation.percent / 100);
      break;
    }
    case "shieldWearerAfterDamage":
      if (!damage?.hpLost) return null;
      amount = Math.round(baseHp * operation.percent / 100);
      break;
    case "recycleBrokenShield":
      if (event.kind !== "hostileDamage" || !event.direct || !damage?.shieldAbsorbed || totalArtifactShield(owner) > 0) return null;
      amount = Math.round(damage.shieldAbsorbed * operation.percent / 100);
      break;
    case "shieldInjuredSummon": {
      if (event.kind !== "hostileDamage" || !event.direct) return null;
      const eligible = event.targets.flatMap(({ target, hpLost }) =>
        "ownerId" in target && hpLost > 0 && target.ownerId === owner.id && target.hp > 0
          && target.hp * 100 <= target.maxHp * operation.hpThreshold ? [target] : []);
      const weakest = eligible.reduce<Summon | undefined>((best, summon) =>
        !best || summon.hp * best.maxHp < best.hp * summon.maxHp ? summon : best, undefined);
      if (!weakest) return null;
      target = weakest;
      baseHp = weakest.spawnMaxHp ?? (weakest.maxHp - activeStatusCombatStatSum(weakest, "maxHp"));
      amount = Math.round(baseHp * operation.percent / 100);
      break;
    }
    default:
      return null;
  }
  if (amount <= 0 || artifactShieldCapacity(target, baseHp) <= 0) return null;
  return () => {
    if (!owner.isAlive) return [];
    const durationTurns = "durationTurns" in operation ? operation.durationTurns : undefined;
    const added = grantArtifactShield(target, { artifactInstanceId: instance.instanceId, amount,
      originalAmount: amount, turnsRemaining: durationTurns, originalTurnsRemaining: durationTurns }, baseHp);
    if (added <= 0) return [];
    logArtifactShield(log, target, added, operation);
    return "isAlive" in target ? [target] : [];
  };
}

function prepareSkillResult(
  state: GameState,
  event: Extract<ArtifactEvent, { kind: "skillHealed" | "skillKilled" | "paidDebuffResolved" }>,
  owner: Character,
  instance: ArtifactInstance,
  operation: ArtifactOperation,
  log?: LogEntry[],
): (() => Character[]) | null {
  if (event.kind === "paidDebuffResolved" && operation.kind === "refreshDebuffCooldown") {
    if (!event.ordinary || !event.mpPaid || !(owner.cooldownsRemaining[event.skillId]! > 0)) return null;
    return () => { owner.cooldownsRemaining[event.skillId] = 0; return [owner]; };
  }
  if (event.kind === "skillHealed" && operation.kind === "healCooldownOutputBuff" && event.ordinary) {
    for (const recipient of event.recipients) {
      const ally = state.party.find((member) => member.id === recipient.targetId && member.isAlive && member.hp > 0);
      if (!ally || recipient.effectiveHp <= 0) continue;
      const candidate = Object.entries(ally.cooldownsRemaining).filter(([id, remaining]) => remaining > 0 && !getSkill(id).isUltimate)
        .sort(([a, left], [b, right]) => right - left || getSkill(a).slot - getSkill(b).slot)[0];
      if (!candidate) continue;
      const [skillId, remaining] = candidate;
      return () => {
        ally.cooldownsRemaining[skillId] = Math.max(0, remaining - operation.cooldownTurns);
        const room = roomClock(state);
        (room.skillOutput ??= {})[JSON.stringify([instance.instanceId, ally.id])] = { ownerId: ally.id, skillId, percent: operation.outputPercent, round: room.round + operation.expiresAfterRounds };
        return [ally];
      };
    }
  }
  if (event.kind === "skillKilled" && operation.kind === "skillOutputAfterKill" && !event.basic) {
    const room = roomClock(state);
    const prior = room.skillOutput?.[instance.instanceId];
    const chained = prior?.consumedAt === event.token.sequence && prior.skillId === event.skillId;
    return () => {
      (room.skillOutput ??= {})[instance.instanceId] = { ownerId: owner.id, skillId: event.skillId,
        percent: chained ? operation.maxPercent : operation.percent, expiry: artifactOwnerTurn(state, owner.id) + operation.turns };
      return [owner];
    };
  }
  if (event.kind === "skillKilled" && operation.kind === "reducePartyFearOnKill") {
    const allies = state.party.filter((ally) => ally !== owner && ally.isAlive && ally.survival.fear > 0);
    return allies.length ? () => allies.filter((ally) => adjustFear(ally, -operation.amount) !== 0) : null;
  }
  if (event.kind === "paidDebuffResolved" && operation.kind === "burnAfterDebuff") {
    if (state.faith < operation.faithThreshold) return null;
    const target = event.targets?.find((enemy) => {
      if (enemy.hp <= 0) return false;
      const current = statusInFamily(enemy, operation.statusEffectId);
      if (!current) return true;
      if (current.statusEffectId === operation.statusEffectId) return current.turnsRemaining !== undefined && current.turnsRemaining < operation.turns;
      return current.turnsRemaining !== undefined && current.turnsRemaining < (current.durationTurns ?? BALANCE.combat.lowerRankStatusExtendDefaultCapTurns);
    });
    if (!target) return null;
    return () => {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: operation.turns },
        owner, target, { log: log ?? [], artifactStatusDamageBonus: operation.dotDamageBonusPercent, effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
      return [];
    };
  }
  if ((event.kind === "skillKilled" && operation.kind === "shortenKillingCooldown")
    || (event.kind === "paidDebuffResolved" && operation.kind === "shortenDebuffCooldown")) {
    if (event.kind === "skillKilled" && event.basic) return null;
    if (event.kind === "paidDebuffResolved" && (!event.mpPaid || !event.ordinary)) return null;
    const before = owner.cooldownsRemaining[event.skillId] ?? 0;
    if (before <= 1) return null;
    const after = Math.max(0, before - operation.turns);
    return () => {
      owner.cooldownsRemaining[event.skillId] = after;
      log?.push({ text: t("artifact.cooldownShortened", { target: owner.name, skill: getSkill(event.skillId).name, turns: before - after }), kind: "buff" });
      return [owner];
    };
  }
  if (event.kind !== "skillHealed") return null;
  const living = state.party.filter((member) => member.isAlive && member.hp > 0);
  if (operation.kind === "healAndShieldVulnerable" && event.ordinary) {
    const candidate = living.reduce<{ ally: Character; share: number } | undefined>((lowest, ally) => {
      const heal = event.recipients.find((entry) => entry.targetId === ally.id);
      const share = heal?.preHealHpShare ?? 1;
      if (!heal?.effectiveHp || share * 100 > operation.hpThreshold || (lowest && share >= lowest.share)) return lowest;
      return { ally, share };
    }, undefined);
    if (!candidate) return null;
    const { ally } = candidate;
    const baseHp = characterBaseStats(ally).maxHp;
    const heal = healArtifactRecipient(ally, Math.round(baseHp * operation.percent / 100), log, operation.healAnimation, owner.id);
    const shield = Math.round(baseHp * operation.shieldPercent / 100);
    if (!heal && (shield <= 0 || artifactShieldCapacity(ally, baseHp) <= 0)) return null;
    return () => {
      heal?.();
      const added = grantArtifactShield(ally, { artifactInstanceId: instance.instanceId, amount: shield }, baseHp);
      logArtifactShield(log, ally, added, operation);
      return [ally];
    };
  }
  const first = event.recipients.find((entry) => entry.targetId !== owner.id && entry.effectiveHp > 0
    && living.some((member) => member.id === entry.targetId));
  if (!first) return null;
  if (operation.kind === "healFromSkillRecovery" && event.ordinary) {
    const total = event.recipients.reduce((sum, recipient) => sum + (recipient.targetId === owner.id ? 0 : recipient.effectiveHp), 0);
    return healArtifactRecipient(owner, Math.min(Math.round(total * operation.percent / 100),
      Math.round(characterBaseStats(owner).maxHp * operation.maxPercent / 100)), log, operation.healAnimation);
  }
  if (operation.kind === "reduceFearOfHealedAlly") {
    const ally = living.find((member) => member.id === first.targetId)!;
    return ally.survival.fear > 0 ? () => adjustFear(ally, -operation.amount) !== 0 ? [ally] : [] : null;
  }
  if (operation.kind === "shieldHealedAlly") {
    const ally = living.find((member) => member.id === first.targetId)!;
    const baseHp = characterBaseStats(ally).maxHp;
    const amount = Math.round(first.effectiveHp * operation.percent / 100);
    if (amount <= 0 || artifactShieldCapacity(ally, baseHp) <= 0) return null;
    return () => {
      const added = grantArtifactShield(ally, { artifactInstanceId: instance.instanceId, amount }, baseHp);
      if (added <= 0) return [];
      logArtifactShield(log, ally, added, operation);
      return [ally];
    };
  }
  if (operation.kind !== "spreadSkillHeal" || !event.ordinary) return null;
  const recipients = event.recipients.filter((entry) => living.some((member) => member.id === entry.targetId));
  const target = living.reduce<Character | undefined>((lowest, ally) => {
    if (ally === owner || isInert(ally) || ally.hp >= ally.maxHp || (recipients.length === 1 && ally.id === first.targetId)) return lowest;
    return !lowest || ally.hp * lowest.maxHp < lowest.hp * ally.maxHp ? ally : lowest;
  }, undefined);
  if (!target) return null;
  const total = recipients.reduce((sum, recipient) => sum + recipient.effectiveNoncriticalHp, 0);
  return healArtifactRecipient(target, Math.floor(total * operation.percent / (100 * recipients.length)), log, operation.healAnimation, owner.id);
}

function statusInFamily(target: Monster, statusEffectId: Id) {
  const family = statusFamilyOf(getStatusEffect(statusEffectId));
  return target.activeStatusEffects.find((status) => statusFamilyOf(getStatusEffect(status.statusEffectId)) === family);
}

function ensureArtifactPoison(owner: Character, instance: ArtifactInstance,
  operation: Extract<ArtifactOperation, { kind: "poisonGatedBurst" }>, log?: LogEntry[]) {
  const existing = owner.activeStatusEffects.find((status) => operation.poisonRankStatusEffectIds.includes(status.statusEffectId));
  if (existing) return existing;
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.selfPoisonStatusEffectId, durationTurns: 99 }, owner, owner,
    { log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
  const poison = owner.activeStatusEffects.find((status) => status.statusEffectId === operation.selfPoisonStatusEffectId);
  if (poison) poison.requiresArtifactId = instance.artifactId;
  return poison;
}

function firstSurvivingDamagedEnemy(event: Extract<ArtifactEvent, { kind: "directActionResolved" }>, affected = event.affected) {
  for (const id of affected) {
    const enemy = event.enemies.find((target) => target.id === id && target.hp > 0);
    if (enemy) return enemy;
  }
  return undefined;
}

function prepareDirectActionResult(
  state: GameState,
  event: Extract<ArtifactEvent, { kind: "directActionResolved" }>,
  owner: Character,
  instance: ArtifactInstance,
  operation: ArtifactOperation,
  log?: LogEntry[],
): (() => Character[]) | null {
  const base = characterBaseStats(owner);
  switch (operation.kind) {
    case "boostAfterHit":
      return (event.physicalDamage ?? !event.magic) && event.hpLost > 0 ? prepareArtifactStatBoost(owner, operation, log) : null;
    case "statusAfterEnemyTurn": {
      const target = event.affected.flatMap((id) => event.enemies.filter((enemy) => enemy.id === id && event.enemiesAlreadyActing?.has(id)))
        .find((enemy) => !enemy.activeStatusEffects.some((status) => status.statusEffectId === operation.statusEffectId));
      if (!target) return null;
      return () => {
        if (target.hp > 0) {
          applyStatusEffectToActor(target, operation.statusEffectId, 2, { log: log ?? [] });
          if (operation.secondStatusEffectId && operation.secondStatusPercent !== undefined) {
            applyStatusEffectToActor(target, operation.secondStatusEffectId, operation.secondStatusTurns, { log: log ?? [] },
              { amount: -Math.round(target.attack * operation.secondStatusPercent / 100) });
          }
          if (operation.percent !== undefined) {
            const applied = target.activeStatusEffects.find((status) => status.statusEffectId === operation.statusEffectId);
            if (applied) applied.artifactDirectExposurePercent = operation.percent;
          }
        }
        return [];
      };
    }
    case "magicalResonance": {
      const damaged = event.magicDamagedEnemies ?? [];
      if (event.mpPaid <= 0 || damaged.length < 2) return null;
      const targets = event.enemies.filter((enemy) => damaged.includes(enemy.id)
        && !enemy.activeStatusEffects.some((status) => status.resonance));
      if (!targets.length) return null;
      return () => {
        for (const enemy of targets) {
          applyStatusEffectToActor(enemy, operation.statusEffectId, 99, { log: log ?? [] });
          const mark = enemy.activeStatusEffects.find((status) => status.statusEffectId === operation.statusEffectId);
          if (mark) mark.resonance = { ownerId: owner.id, expiry: artifactOwnerTurn(state, owner.id) + operation.turns, percent: operation.percent };
        }
        return [];
      };
    }
    case "dispelListedBuff": {
      for (const id of event.affected) {
        const target = event.enemies.find((enemy) => enemy.id === id && enemy.hp > 0);
        const buff = target?.activeStatusEffects.find((status) => status.protectedFromArtifactDispel === false && operation.statuses.includes(status.statusEffectId));
        if (!target || !buff) continue;
        return () => {
          if (target.hp > 0 && target.activeStatusEffects.includes(buff)) expireStatusEffect(target, buff, { log: log ?? [], removalVisuals: true });
          return [];
        };
      }
      return null;
    }
    case "coordinateHit": {
      let ally: Character | undefined;
      for (const targetId of event.affected) {
        for (const id of event.previousDamageBy?.get(targetId) ?? []) {
          ally = state.party.find((member) => member.id === id && member !== owner && member.isAlive && member.hp > 0);
          if (ally) break;
        }
        if (ally) break;
      }
      if (!ally) return null;
      const recipient = ally;
      const heal = healArtifactRecipient(recipient, Math.round(characterBaseStats(recipient).maxHp * operation.allyHealPercent / 100), log, operation.healAnimation, owner.id);
      const shield = Math.round(base.maxHp * operation.percent / 100);
      if (!heal && (shield <= 0 || artifactShieldCapacity(owner, base.maxHp) <= 0)) return null;
      return () => {
        const affected = heal?.() ?? [];
        const amount = grantArtifactShield(owner, { artifactInstanceId: instance.instanceId, amount: shield }, base.maxHp);
        if (amount > 0) {
          logArtifactShield(log, owner, amount, operation);
          affected.push(owner);
        }
        return affected;
      };
    }
    case "speedKillMomentum": {
      const stacks = owner.activeStatusEffects.find((status) => status.statusEffectId === operation.attackStatus)?.stacks ?? 0;
      if (!event.killedSlowerEnemy || stacks >= 2) return null;
      const speedBoost = strongestEquippedArtifacts(owner).reduce((sum, artifact) => sum + Math.max(0, getArtifactAtGrade(artifact.artifactId, artifact.grade).statPackage?.speed ?? 0), 0);
      const momentumSpeed = owner.activeStatusEffects.find((status) => status.statusEffectId === operation.speedStatus)?.appliedAmounts?.speed ?? 0;
      return () => {
        const apply = (id: Id, amount: number) => {
          applyStatusEffectToActor(owner, id, 99, { log: log ?? [] }, { amount });
          const status = owner.activeStatusEffects.find((entry) => entry.statusEffectId === id);
          if (status) status.requiresArtifactId = instance.artifactId;
        };
        apply(operation.attackStatus, Math.round(base.attack * operation.percent / 100));
        if (speedBoost + momentumSpeed < BALANCE.artifacts.permanentSpeedBonusCap) apply(operation.speedStatus, 1);
        return [owner];
      };
    }
    case "extendStackedStatus":
    case "tradeStatusTickForHeal": {
      if (operation.kind === "tradeStatusTickForHeal" && event.magic) return null;
      const candidates = event.affected.flatMap((id) => event.enemies.filter((enemy) => enemy.id === id && enemy.hp > 0));
      const healing = operation.kind === "tradeStatusTickForHeal" ? Math.round(base.maxHp * operation.percent / 100) : 0;
      if (operation.kind === "tradeStatusTickForHeal" && (healing <= 0 || (!operation.allowFullHp && owner.maxHp - owner.hp < healing))) return null;
      for (const target of candidates) {
        const status = statusInFamily(target, operation.statusEffectId);
        if (!status) continue;
        if (operation.kind === "tradeStatusTickForHeal") {
          if (!(status.stacks ?? 1) || status.turnsRemaining === undefined || status.turnsRemaining < 1) continue;
          return () => {
            removeStatusStacks(target, status.statusEffectId, 1, { log: log ?? [] }, "shortestRemaining");
            return healArtifactRecipient(owner, healing, log, operation.healAnimation)?.() ?? [];
          };
        }
        const addsStack = status.stacks === operation.ordinaryCap;
        if (status.turnsRemaining === undefined) continue;
        const extended = Math.min(operation.maxTurns, status.turnsRemaining + 1);
        if (!addsStack && extended <= status.turnsRemaining) continue;
        return () => {
          if (addsStack) {
            resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: status.statusEffectId, durationTurns: Math.max(status.turnsRemaining ?? 0, extended, 2) },
              owner, target, { log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
          } else if (status.stackRemainingTurns) {
            status.stackRemainingTurns = status.stackRemainingTurns.map((turns) => Math.min(operation.maxTurns, turns + 1));
            status.turnsRemaining = Math.max(...status.stackRemainingTurns);
          } else {
            status.turnsRemaining = extended;
          }
          return [];
        };
      }
      return null;
    }
    case "ultimateBlast": {
      const stat = Math.max(base.attack, base.magicPower);
      if (!event.ultimate || !event.enemies.length || stat <= 0) return null;
      return () => {
        for (const enemy of event.enemies) resolveArtifactAttack(state.party, owner, enemy, instance, stat, operation.percent, operation.damageType ?? (base.attack >= base.magicPower ? "physical" : "magic"), log, operation.animation, state.floor.depth);
        return [];
      };
    }
    case "applyStatusAfterDirectHit": {
      if (operation.basicOnly && !event.basic) return null;
      const target = (event.hits ?? []).map((hit) => event.enemies.find((enemy) => enemy.id === hit.targetId && enemy.hp > 0))
        .find((enemy): enemy is Monster => !!enemy) ?? firstSurvivingDamagedEnemy(event);
      if (!target) return null;
      const stacks = statusInFamily(target, operation.statusEffectId)?.stacks ?? 0;
      const chances = operation.chanceByExistingStacks;
      const chance = chances?.[Math.min(stacks, chances.length - 1)] ?? operation.chance ?? 100;
      if (!rollArtifactChance(chance, event.draw)) return null;
      return () => {
        if (target.hp > 0) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: operation.turns },
          owner, target, { log: log ?? [], artifactStatusDamageBonus: operation.dotDamageBonusPercent,
            ignoreStatusResistance: operation.ignoreStatusResistance,
            effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
        return [];
      };
    }
    case "healFromDirectDamage": {
      const amount = Math.min(Math.round(event.hpLost * operation.percent / 100), Math.round(base.maxHp * operation.maxPercent / 100));
      const heal = healArtifactRecipient(owner, amount, log, operation.healAnimation);
      if (!heal) return null;
      return () => {
        const affected = heal();
        if (affected.length && state.combat) noteLifesteal(state.combat, owner);
        return affected;
      };
    }
    case "healAndShieldOnKill": {
      if (!event.killed) return null;
      const amount = Math.round(base.maxHp * operation.percent / 100);
      const shieldCap = Math.round(base.maxHp * operation.maxPercent / 100);
      const room = roomClock(state);
      const bankKey = JSON.stringify(owner.id);
      const bank = operation.storeExcessHeal ? room.overhealBank?.[bankKey] ?? 0 : 0;
      if (amount <= 0 || (!operation.storeExcessHeal && owner.hp >= owner.maxHp && bank <= 0 && Math.min(shieldCap, artifactShieldCapacity(owner, base.maxHp)) <= 0)) return null;
      return () => {
        const unused = Math.max(0, raisedHealing(owner, amount) - (owner.maxHp - owner.hp));
        const affected = healArtifactRecipient(owner, amount, log, operation.healAnimation)?.() ?? [];
        const shieldBudget = Math.min(shieldCap, bank + unused);
        const added = grantArtifactShield(owner, { artifactInstanceId: instance.instanceId, amount: shieldBudget }, base.maxHp);
        if (operation.storeExcessHeal) {
          room.overhealBank ??= {};
          room.overhealBank[bankKey] = Math.max(0, bank + unused - added);
          if (room.overhealBank[bankKey] === 0) delete room.overhealBank[bankKey];
        }
        if (added <= 0) return affected;
        logArtifactShield(log, owner, added, operation);
        return [owner];
      };
    }
    case "strikeAfterBasicKill":
    case "strikeDamagedMagicTarget": {
      const magic = operation.kind === "strikeDamagedMagicTarget";
      if (magic ? !event.magic || event.mpPaid <= 0 : !event.basic || !event.killed) return null;
      const target = magic
        ? firstSurvivingDamagedEnemy(event, event.magicDamagedEnemies)
        : event.enemies.reduce<(typeof event.enemies)[number] | undefined>((lowest, enemy) =>
          enemy.hp > 0 && (!lowest || enemy.hp * lowest.maxHp < lowest.hp * enemy.maxHp) ? enemy : lowest, undefined);
      if (!target || (magic ? base.magicPower : base.attack) <= 0) return null;
      return () => {
        if (target.hp <= 0) return [];
        resolveArtifactAttack(state.party, owner, target, instance, magic ? base.magicPower : base.attack, operation.percent, magic ? "lightning" : "physical", log, operation.animation, state.floor.depth);
        return [];
      };
    }
    default:
      return null;
  }
}

function prepareOwnSkillResult(
  state: GameState,
  event: Extract<ArtifactEvent, { kind: "ownSkillExecuted" }>,
  owner: Character,
  instance: ArtifactInstance,
  operation: ArtifactOperation,
  log?: LogEntry[],
  reserve?: () => boolean,
): (() => Character[]) | null {
  if (operation.kind === "fearGainOnAllyBuff") {
    const recipients = state.party.filter((member) => member.isAlive && event.buffedAllyIds?.includes(member.id));
    if (!recipients.length) return null;
    const depth = Math.min(100, Math.max(1, state.floor.depth));
    const percent = operation.percent + ((operation.maxPercent ?? operation.percent) - operation.percent) * (depth - 1) / 99;
    return () => {
      const buffs = roomClock(state).fearReduction ??= {};
      for (const ally of recipients) buffs[JSON.stringify(ally.id)] = { percent, expiresAt: artifactOwnerTurn(state, ally.id) + operation.turns };
      return recipients;
    };
  }
  if (operation.kind === "restoreMpOnSingleAllySkill") {
    if (event.skillTargetType !== "singleAlly" && event.skillTargetType !== "singleAllyOrEnemy") return null;
    const allyId = event.allyTargetIds?.find((id) => id !== owner.id);
    const ally = state.party.find((member) => member.id === allyId && member.isAlive && member.hp > 0);
    if (!ally) return null;
    const amount = Math.round(characterBaseStats(ally).maxMp * operation.percent / 100);
    if (amount <= 0 || ally.mp >= ally.maxMp) return null;
    return () => {
      const restored = Math.min(amount, ally.maxMp - ally.mp);
      ally.mp += restored;
      if (restored) log?.push({ text: t("resolver.restoreMp", { target: ally.name, amount: restored }), kind: "heal", ...outcome(ally, "mana", owner.id, operation.manaAnimation) });
      return restored ? [ally] : [];
    };
  }
  if (operation.kind === "skillSealOnHit") {
    if (getSkill(event.skillId).slot === 0) return null;
    const targets = event.targets.filter((target) => target.hp > 0 && target.tier !== "boss"
      && !target.activeStatusEffects.some((status) => status.statusEffectId === operation.statusEffectId));
    if (!targets.length) return null;
    return () => {
      const affected: Character[] = [];
      let reserved = false;
      const source = { kind: "artifact" as const, actorId: owner.id, artifactInstanceId: instance.instanceId };
      for (const target of targets) {
        if (target.hp <= 0 || !rollArtifactChance(operation.chance, event.draw)) continue;
        let applied = false;
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: operation.turns }, owner, target, {
          log: log ?? [], effectSource: source,
          onArtifactObservation: (result) => { applied = result.kind === "status" && result.outcome === "applied"; },
        });
        if (!applied) continue;
        if (!reserved && reserve?.() === false) break;
        reserved = true;
        for (const recipient of state.party.filter((member) => member.isAlive && member.hp > 0)) {
          const percent = recipient.id === owner.id ? operation.wearerMpPercent : operation.teamMpPercent;
          const restored = Math.min(recipient.maxMp - recipient.mp, Math.round(characterBaseStats(recipient).maxMp * percent / 100));
          if (restored <= 0) continue;
          recipient.mp += restored;
          affected.push(recipient);
          log?.push({ text: t("resolver.restoreMp", { target: recipient.name, amount: restored }), kind: "heal", ...outcome(recipient, "mana", owner.id, operation.manaAnimation) });
        }
      }
      return [...new Set(affected)];
    };
  }
  if (operation.kind === "holyBurnPaidSkill") {
    if (getSkill(event.skillId).slot === 0) return null;
    const targets = (event.targetedEnemies ?? event.targets).filter((target) => target.hp > 0
      && !target.activeStatusEffects.some((status) => status.statusEffectId === operation.statusEffectId));
    if (!targets.length || state.faith < operation.faithCost) return null;
    const chance = event.skillTargetType === "singleEnemy" || event.skillTargetType === "singleAllyOrEnemy"
      ? operation.singleTargetChance : operation.multiTargetChance;
    return () => {
      adjustFaith(state, -operation.faithCost, true);
      const source = { kind: "artifact" as const, actorId: owner.id, artifactInstanceId: instance.instanceId };
      for (const target of targets) {
        if (target.hp <= 0 || !rollArtifactChance(chance, event.draw)) continue;
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: operation.turns }, owner, target, {
          log: log ?? [], effectSource: source,
        });
        const burn = target.activeStatusEffects.find((status) => status.statusEffectId === operation.statusEffectId
          && status.artifactOriginInstanceId === instance.instanceId);
        if (burn) burn.artifactFaithRefund = operation.refundFaith;
      }
      return [];
    };
  }
  return null;
}

export function dispatchArtifactEvent(state: GameState, event: ArtifactEvent, log?: LogEntry[]): Character[] {
  const room = roomClock(state);
  if (event.kind === "enemyDied") {
    for (const status of event.enemy.activeStatusEffects) {
      if (status.artifactFaithRefund === undefined) continue;
      adjustFaith(state, status.artifactFaithRefund);
      delete status.artifactFaithRefund;
    }
  }
  if (event.kind === "roundEnded") {
    for (const [key, entry] of Object.entries(room.skillOutput ?? {})) {
      if (entry.round !== undefined && room.round >= entry.round) delete room.skillOutput![key];
    }
  }
  const firstEntry = event.kind === "roomStarted" && !room.roomStarted;
  const firstEnemies = event.kind === "roomStarted" && !room.enemiesInitialized && event.enemies?.some((enemy) => enemy.hp > 0);
  if (event.kind === "roomStarted" && !firstEntry && !firstEnemies) return [];
  if (firstEnemies) room.enemiesInitialized = true;
  if (event.kind === "roomStarted" && firstEntry) {
    room.roomStarted = true;
    room.linkedCharacters = {};
    delete room.linkedTransfer;
    for (const owner of state.party.filter((member) => member.isAlive && member.hp > 0)) {
      if (owner.artifactShields?.some((shield) => shield.repairable === false)) {
        owner.artifactShields = owner.artifactShields.filter((shield) => shield.repairable !== false);
        if (!owner.artifactShields.length) delete owner.artifactShields;
      }
      const hasLink = strongestEquippedArtifacts(owner).some(({ artifactId, grade }) =>
        getArtifactAtGrade(artifactId, grade).rules?.some((rule) => rule.operations.some((operation) => operation.kind === "splitDamageWithLinkedAlly")));
      if (!hasLink) continue;
      const candidates = state.party.filter((member) => member !== owner && member.isAlive && member.hp > 0);
      if (!candidates.length || !event.draw) continue;
      const index = Math.min(candidates.length - 1, Math.floor(event.draw() * candidates.length));
      room.linkedCharacters[JSON.stringify(owner.id)] = JSON.stringify(candidates[index]!.id);
    }
  }
  if (event.kind === "ownerTurnEnded") {
    const key = JSON.stringify(event.ownerId);
    const turn = artifactOwnerTurn(state, event.ownerId);
    for (const entries of [room.fearReduction, room.firstHitWards, room.fearShields]) {
      if (entries?.[key] && entries[key]!.expiresAt <= turn) delete entries[key];
    }
    if (room.fearFreezeUntilOwnerTurn?.[key] !== undefined && room.fearFreezeUntilOwnerTurn[key]! <= turn) delete room.fearFreezeUntilOwnerTurn[key];
    const owner = state.party.find((member) => member.id === event.ownerId);
    if (owner?.artifactShields) {
      owner.artifactShields = owner.artifactShields.flatMap((shield) => {
        if (shield.turnsRemaining === undefined) return [shield];
        const turnsRemaining = shield.turnsRemaining - 1;
        return turnsRemaining > 0 ? [{ ...shield, turnsRemaining }] : [];
      });
      if (owner.artifactShields.length === 0) delete owner.artifactShields;
    }
  }
  const reserved: { owner: Character; resource: "fear" | "hp" | "mp"; amount: number; visual?: string | null }[] = [];
  const reservedEffects: (() => Character[])[] = [];
  const conversions: (() => Character[])[] = [];
  const mpPaid = event.kind === "paidSkillExecuted" ? event.mpPaid : 0;
  if (event.kind === "harmfulStatusLanding") {
    const entries = currentRoomClock(state)?.prepared;
    const pending = entries && Object.entries(entries).find(([, entry]) => entry.ownerId === event.ownerId && entry.kind === "cancelStatus");
    if (event.attackId !== undefined && room.canceledDebuffAction?.[JSON.stringify(event.ownerId)] === event.attackId) event.canceled = true;
    if (pending && !event.canceled) {
      delete entries![pending[0]];
      event.canceled = true;
    }
  }
  if (event.kind === "hostileHit" && event.damage > event.blocked) {
    const ward = room.firstHitWards?.[JSON.stringify(event.ownerId)];
    if (ward && ward.hits > 0) {
      const cap = Math.floor(event.damage * BALANCE.artifacts.mitigationCapPercent / 100);
      event.blocked = Math.min(cap, event.blocked + Math.round((event.damage - event.blocked) * ward.percent / 100));
      ward.hits--;
    }
  }
  let rallyReserved = false;
  const deathPulses = new Set<Id>();
  const refundBudget = Math.floor(mpPaid * BALANCE.artifacts.mpRefundCapPercent / 100);
  const refunds: { activation?: ArtifactActivation; allocations: typeof reserved }[] = [];
  for (const owner of state.party) {
    if (!owner.isAlive) continue;
    const isCasterOrUnscoped = !("ownerId" in event) || event.ownerId === owner.id;
    if (!isCasterOrUnscoped && (event.kind !== "statusesCleansed" || !event.removed.some(({ targetId }) => targetId === owner.id))) continue;
    const equipped = new Map<Id, ArtifactInstance>();
    for (const instance of owner.equippedArtifacts) {
      const already = equipped.get(instance.artifactId);
      if (!already || already.grade < instance.grade) equipped.set(instance.artifactId, instance);
    }
    for (const [artifactId, instance] of equipped) {
      const definition = getArtifact(artifactId);
      if (!definition.rules?.length) continue;
      for (const rule of getArtifactAtGrade(artifactId, instance.grade).rules ?? []) {
        const operation = rule.operations[0]!;
        if (event.kind === "roomStarted" && !(operation.kind === "markRandomEnemy" ? firstEnemies : firstEntry)) continue;
        const channeledKill = event.kind === "skillKilled" && event.channelPulse;
        const channeledRefund = channeledKill && operation.kind === "refundMpOnKill" && rule.event === "directActionResolved";
        if (channeledKill && !channeledRefund && operation.kind !== "skillOutputAfterKill") continue;
        const deathFollowup = event.kind === "enemyDied" && operation.kind === "markRandomEnemy";
        const beforeHit = event.kind === "hostileHit" && (operation.kind === "shieldBeforeHostileAction" || operation.kind === "mitigateWhileShielded");
        const poisonAtEntry = event.kind === "roomStarted" && firstEntry && operation.kind === "poisonGatedBurst";
        if (rule.event !== event.kind && !deathFollowup && !beforeHit && !channeledRefund && !poisonAtEntry || !rule.conditions.every((condition) => {
          if (condition.kind === "fearAbove") return owner.survival.fear > condition.threshold;
          if (condition.kind === "fearAtMost") return owner.survival.fear <= condition.threshold;
          if (condition.kind === "hpPercentAtMost") {
            const postHitHp = operation.kind === "shieldOnHpCrossing" && event.kind === "hostileDamage"
              ? event.targets.find(({ target }) => target === owner)?.hpAfter : undefined;
            return (postHitHp ?? owner.hp) * 100 <= owner.maxHp * condition.threshold;
          }
          if (condition.kind === "hpPercentBeforeHitAtMost") return event.kind === "hostileDamage"
            && (event.targets.find(({ target }) => target === owner)?.hpBefore ?? Infinity) * 100 <= owner.maxHp * condition.threshold;
          if (condition.kind === "roundAtMost") return room.round <= condition.rounds;
          const turns = artifactOwnerTurn(state, owner.id);
          return condition.kind === "ownerTurnAtLeast" ? turns >= condition.turns : turns <= condition.turns;
        })) continue;
        if (event.kind === "hostileDamage") {
          const anyDamage = operation.kind === "growShieldOnBreak" || operation.kind === "shieldOnHpCrossing";
          const repair = operation.kind === "repairPartialShield";
          const hitRule = anyDamage || repair || operation.kind === "shieldAfterEnemyHit"
            || operation.kind === "armBasicAfterHostileHit" || operation.kind === "shieldHighestAggro";
          // Detailed ticks include self-damage. Enemy HP loss is reported separately for hostile-only rules.
          if (event.sourceKind === "dot" || event.sourceKind === "reaction") {
            if (!anyDamage && !(repair && event.attacker)) continue;
          } else if (hitRule !== !!event.enemyHit) continue;
        }
        if (!isCasterOrUnscoped && operation.kind !== "cleanseSelfAndShield") continue;
        const activation = { ownerId: owner.id, artifactId, ruleKey: rule.key, limit: rule.limit };
        if (operation.kind === "refundMpOnKill" && (event.kind === "directActionResolved" || channeledRefund)) {
          const killed = event.kind === "directActionResolved" ? event.killedEnemyIds?.length : true;
          const amount = Math.min(Math.round(characterBaseStats(owner).maxMp * operation.percent / 100), owner.maxMp - owner.mp);
          if (killed && amount > 0 && reserveArtifactActivation(state, activation, event.token)) reserved.push({ owner, resource: "mp", amount, visual: operation.manaAnimation });
          continue;
        }
        if (event.kind === "roomStarted" && operation.kind === "roomStartFearShield") {
          (room.fearShields ??= {})[JSON.stringify(owner.id)] = { amount: operation.amount, expiresAt: artifactOwnerTurn(state, owner.id) + operation.turns };
          continue;
        }
        if (event.kind === "roomStarted" && operation.kind === "healMissingHpAtRoomStart") {
          const heal = healArtifactRecipient(owner, Math.round((owner.maxHp - owner.hp) * operation.percent / 100), log, operation.healAnimation);
          if (heal) reservedEffects.push(heal);
          continue;
        }
        if (poisonAtEntry) {
          ensureArtifactPoison(owner, instance, operation, log);
          continue;
        }
        if (event.kind === "hostileHit" && operation.kind === "shieldBeforeHostileAction") {
          const baseHp = characterBaseStats(owner).maxHp;
          if (event.damage > 0 && totalArtifactShield(owner) === 0 && reserveArtifactActivation(state, activation, event.token)) {
            const added = grantArtifactShield(owner, artifactShieldContribution(instance, Math.round(baseHp * operation.percent / 100), operation), baseHp);
            logArtifactShield(log ?? state.combat?.log, owner, added, operation);
          }
          continue;
        }
        if (event.kind === "hostileActionStarted" && (operation.kind === "shieldBeforeHostileAction" || operation.kind === "mitigateWhileShielded")) continue;
        if (event.kind === "hostileHit" && operation.kind === "mitigateWhileShielded" && totalArtifactShield(owner) > 0) {
          const cap = Math.floor(event.damage * BALANCE.artifacts.mitigationCapPercent / 100);
          event.blocked = Math.min(cap, event.blocked + Math.round((event.damage - event.blocked) * operation.percent / 100));
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "mitigateFirstHits") {
          if (reserveArtifactActivation(state, activation, event.token)) {
            (room.firstHitWards ??= {})[JSON.stringify(owner.id)] = { hits: operation.hits, percent: operation.percent,
              expiresAt: artifactOwnerTurn(state, owner.id) + operation.durationTurns - 1 };
          }
          continue;
        }
        if (event.kind === "evadableHit" && operation.kind === "markAttackerAfterDodge") {
          if (!event.attacker || !reserveArtifactActivation(state, activation, event.token)) continue;
          if (!event.naturalDodge) event.evaded = true;
          applyStatusEffectToActor(event.attacker, operation.statusEffectId, operation.turns, { log: log ?? [] });
          const mark = event.attacker.activeStatusEffects.find((status) => status.statusEffectId === operation.statusEffectId);
          const nextTurn = artifactOwnerTurn(state, owner.id) + 1;
          if (mark) mark.artifactMark = { ownerId: owner.id, expiry: nextTurn };
          (room.prepared ??= {})[prepareKey("strike", owner.id, artifactId)] = {
            kind: "strike", ownerId: owner.id, artifactId, instanceId: instance.instanceId, percent: operation.percent,
            expiry: nextTurn, targetId: event.attacker.id,
          };
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "healWhileShielded") {
          const heal = totalArtifactShield(owner) > 0 && healArtifactRecipient(owner, Math.round(characterBaseStats(owner).maxHp * operation.percent / 100), log, operation.healAnimation);
          if (heal && reserveArtifactActivation(state, activation, event.token)) reservedEffects.push(heal);
          continue;
        }
        if (event.kind === "summonEnded" && operation.kind === "healOnSummonKilledByEnemy") {
          const heal = event.cause === "enemyAttack" && healArtifactRecipient(owner, Math.round(owner.maxHp * operation.percent / 100), log, operation.healAnimation);
          if (heal && reserveArtifactActivation(state, activation, event.token)) reservedEffects.push(heal);
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "applyRandomStatusAtTurnStart") {
          const targets = event.enemies?.filter((enemy) => enemy.hp > 0);
          if (targets?.length && event.chooseEnemy) {
            const target = event.chooseEnemy(targets);
            resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: operation.turns }, owner, target,
              { log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
          }
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "poisonGatedBurst") {
          const poison = ensureArtifactPoison(owner, instance, operation, log);
          if (!poison || !event.enemies?.some((enemy) => enemy.hp > 0) || !reserveArtifactActivation(state, activation, event.token)) continue;
          for (const target of event.enemies) {
            if (target.hp <= 0) continue;
            resolveArtifactAttack(state.party, owner, target, instance, characterBaseStats(owner).magicPower, operation.damagePercent, "magic", log, operation.animation, state.floor.depth);
            if (target.hp > 0) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: poison.statusEffectId, durationTurns: operation.turns }, owner, target,
              { log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
          }
          continue;
        }
        if (event.kind === "roomStarted" && operation.kind === "markRandomEnemy") {
          const targets = event.enemies?.filter((enemy) => enemy.hp > 0) ?? [];
          if (!targets.length || !event.draw || !reserveArtifactActivation(state, activation, event.token)) continue;
          const target = targets[Math.min(targets.length - 1, Math.floor(event.draw() * targets.length))]!;
          (room.markedEnemies ??= {})[instance.instanceId] = target.id;
          resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: operation.turns ?? 99 }, owner, target,
            { log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
          continue;
        }
        if (event.kind === "enemyDied" && operation.kind === "markRandomEnemy") {
          const wasMarked = room.markedEnemies?.[instance.instanceId] === event.enemy.id;
          const targets = event.enemies.filter((enemy) => enemy.hp > 0);
          if (!operation.replaceOnDeath || !wasMarked) continue;
          delete room.markedEnemies![instance.instanceId];
          if (!targets.length || !event.draw) continue;
          const target = targets[Math.min(targets.length - 1, Math.floor(event.draw() * targets.length))]!;
          room.markedEnemies![instance.instanceId] = target.id;
          resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: operation.turns ?? 99 }, owner, target,
            { log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
          continue;
        }
        if (event.kind === "hostileFearPending" && operation.kind === "transferFearThreshold") {
          if (owner === event.target || artifactFearFrozen(state, owner)) continue;
          const activeRound = room.rules[ruleKey(activation)]?.lastRound;
          if (event.amount <= 0 || activeRound !== room.round && !reserveArtifactActivation(state, activation, event.token)) continue;
          const amount = event.amount;
          event.amount = 0;
          adjustFear(owner, amount);
          log?.push({ text: t("artifact.fearTransferred", { bearer: owner.name, target: event.target.name, amount }), kind: "debuff" });
          continue;
        }
        if (event.kind === "fearGained" && operation.kind === "fearGainRelief") {
          if (owner.survival.fear < operation.threshold || (operation.hostileOnly && !event.hostile)
            || (operation.crossingOnly && event.before >= operation.threshold) || !reserveArtifactActivation(state, activation, event.token)) continue;
          reserved.push({ owner, resource: "fear", amount: operation.amount });
          if (operation.seal) prepareBonus(state, owner, instance, "cancelStatus", 0, 1);
          if (operation.shieldPercent) {
            const baseHp = characterBaseStats(owner).maxHp;
            const amount = grantArtifactShield(owner, { artifactInstanceId: instance.instanceId, amount: Math.round(baseHp * operation.shieldPercent / 100) }, baseHp);
            logArtifactShield(log, owner, amount, operation);
          }
          continue;
        }
        if (event.kind === "harmfulStatusLanding" && operation.kind === "cancelHarmfulStatus") {
          if (event.attackId !== undefined && !event.canceled && reserveArtifactActivation(state, activation, event.token)) {
            event.canceled = true;
            (room.canceledDebuffAction ??= {})[JSON.stringify(owner.id)] = event.attackId;
          }
          continue;
        }
        if (event.kind === "skillRelievedFear" && (operation.kind === "shareFearRelief" || operation.kind === "inspireQueuedAttacker")) {
          if (!event.recipients.some((id) => id !== owner.id)) continue;
          if (operation.kind === "shareFearRelief") {
            const recipients = state.party.filter((ally) => ally !== owner && ally.isAlive && ally.survival.fear > 0);
            if (recipients.length && reserveArtifactActivation(state, activation, event.token)) {
              for (const ally of recipients) reserved.push({ owner: ally, resource: "fear", amount: operation.amount });
            }
          } else {
            const eligible = event.attackers.filter(({ id }) => id !== owner.id && event.recipients.includes(id))
              .sort((a,b) => Number(a.acted) - Number(b.acted) || b.offense - a.offense);
            const ally = state.party.find((member) => member.id === eligible[0]?.id && member.isAlive);
            if (ally && !currentRoomClock(state)?.prepared?.[prepareKey("damage", ally.id, artifactId)]
              && reserveArtifactActivation(state, activation, event.token)) prepareBonus(state, ally, instance, "damage", operation.percent, operation.turns, true);
          }
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "selfAfflictAndSpread") {
          if (!event.draw || !reserveArtifactActivation(state, activation, event.token) || event.draw() >= operation.percent / 100) continue;
          let chance = event.draw() * operation.pool.reduce((sum, entry) => sum + entry.weight, 0);
          const selection = operation.pool.find((entry) => (chance -= entry.weight) < 0) ?? operation.pool.at(-1)!;
          reservedEffects.push(() => {
            const effect = { kind: "applyStatusEffect" as const, statusEffectId: selection.id, durationTurns: operation.turns };
            const source = { kind: "artifact" as const, actorId: owner.id, artifactInstanceId: instance.instanceId };
            let afflicted = false;
            resolveSkillEffect(effect, owner, owner, { log: log ?? [], effectSource: source, artifactEventToken: event.token,
              onArtifactObservation: (result) => { afflicted = result.kind === "status" && (result.outcome === "applied" || result.outcome === "extended"); } });
            if (afflicted) {
              for (const enemy of event.enemies ?? []) {
                if (enemy.hp > 0) resolveSkillEffect(effect, owner, enemy, { floorDepth: state.floor.depth, log: log ?? [], effectSource: source, artifactEventToken: event.token });
              }
            }
            return afflicted ? [owner] : [];
          });
          continue;
        }
        if (event.kind === "hostileDamage" && operation.kind === "armBasicAfterHostileHit") {
          const hitOwner = event.targets.find(({ target, hpLost, transferred }) => target === owner && hpLost > 0 && !transferred);
          const key = prepareKey("basicStrike", owner.id, artifactId);
          if (!event.direct || !event.enemyHit || !hitOwner || room.prepared?.[key] || !reserveArtifactActivation(state, activation, event.token)) continue;
          (room.prepared ??= {})[key] = {
            ownerId: owner.id, kind: "basicStrike", percent: operation.attackPercent, flatDamage: operation.flatDamage,
            expiry: artifactOwnerTurn(state, owner.id) + operation.turns, artifactId, instanceId: instance.instanceId,
          };
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "conductSummons") {
          const key = prepareKey("conducting", owner.id, artifactId);
          const active = currentRoomClock(state)?.prepared?.[key];
          const turn = artifactOwnerTurn(state, owner.id);
          if (active?.expiry !== undefined && turn >= active.expiry) delete roomClock(state).prepared![key];
          if (event.summons?.some((summon) => summon.ownerId === owner.id && summon.hp > 0) && reserveArtifactActivation(state, activation, event.token)) {
            prepareBonus(state, owner, instance, "conducting", operation.percent, 1);
            roomClock(state).prepared![key]!.perSummon = operation.perSummon;
          }
          continue;
        }
        if (event.kind === "summonEnded" && operation.kind === "strikeOnSummonEnd") {
          const target = event.enemies.reduce<Monster | undefined>((lowest, enemy) =>
            enemy.hp > 0 && (!lowest || enemy.hp * lowest.maxHp < lowest.hp * enemy.maxHp) ? enemy : lowest, undefined);
          if (!target || !reserveArtifactActivation(state, activation, event.token)) continue;
          reservedEffects.push(() => {
            const base = characterBaseStats(owner);
            resolveArtifactAttack(state.party, owner, target, instance, Math.max(base.attack, base.magicPower), operation.percent, "magic", log, operation.animation, state.floor.depth);
            const shield = grantArtifactShield(owner, { artifactInstanceId: instance.instanceId, amount: Math.round(base.maxHp * operation.shieldPercent / 100) }, base.maxHp);
            logArtifactShield(log, owner, shield, operation);
            return shield > 0 ? [owner] : [];
          });
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "armWard") {
          if (owner.hp * 100 >= owner.maxHp * operation.hpThreshold
            && !owner.activeStatusEffects.some((status) => !isHelpfulStatusEffect(getStatusEffect(status.statusEffectId)))
            && !currentRoomClock(state)?.prepared?.[prepareKey("ward", owner.id, artifactId)]
            && reserveArtifactActivation(state, activation, event.token)) prepareBonus(state, owner, instance, "ward", operation.percent, 1);
          continue;
        }
        if (event.kind === "hostileDamage" && operation.kind === "armDamageAfterHostileHit") {
          if (event.direct && event.targets.some((entry) => entry.target === owner && entry.hpLost > 0)
            && !currentRoomClock(state)?.prepared?.[prepareKey("damage", owner.id, artifactId)]
            && reserveArtifactActivation(state, activation, event.token)) prepareBonus(state, owner, instance, "damage", operation.percent, operation.turns, true);
          continue;
        }
        if (event.kind === "enemyDied" && operation.kind === "deathPower") {
          if (event.artifactTerminalDeath) continue;
          const qualifies = operation.anyDotExceptHex
            ? event.deathBy === "dot" && !!event.deathStatusEffectId
              && getStatusEffect(event.deathStatusEffectId).dotCategory !== "hex"
            : operation.required?.length
              ? operation.mode === "all"
                ? operation.required.every((status) => !!statusInFamily(event.enemy, status))
                : operation.required.some((status) => !!statusInFamily(event.enemy, status))
              : false;
          if (!qualifies) continue;
          const survivors = event.enemies.filter((enemy) => enemy.hp > 0);
          const enemies = operation.allEnemies ? survivors : [survivors.reduce<Monster | undefined>((lowest, enemy) =>
            !lowest || enemy.hp * lowest.maxHp < lowest.hp * enemy.maxHp ? enemy : lowest, undefined)].filter((enemy) => enemy !== undefined);
          if (!enemies.length || deathPulses.has(artifactId) || !reserveArtifactActivation(state, activation, event.token)) continue;
          deathPulses.add(artifactId);
          reservedEffects.push(() => {
            const base = characterBaseStats(owner);
            for (const enemy of enemies) {
              if (operation.damageType) resolveArtifactAttack(state.party, owner, enemy, instance, base.magicPower, operation.percent, operation.damageType, log, operation.animation, state.floor.depth);
              if (enemy.hp > 0 && operation.statusEffectId) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId, durationTurns: 2 },
                owner, enemy, { floorDepth: state.floor.depth, log: log ?? [], effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
            }
            if (operation.followUpDamage) prepareBonus(state, owner, instance, "damage", operation.followUpDamage);
            return [];
          });
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "openingLightning") {
          if (owner.magicPower > 0 && event.enemies?.length && event.chooseEnemy && reserveArtifactActivation(state, activation, event.token)) {
            const target = event.chooseEnemy(event.enemies);
            reservedEffects.push(() => {
              const hit = resolveArtifactAttack(state.party, owner, target, instance, owner.magicPower, operation.percent, "lightning", log, operation.animation, state.floor.depth);
              if (hit && target.hp > 0 && operation.stunStatusEffectId && rollArtifactChance(operation.stunChance ?? 0, event.draw)) {
                applyStatusEffectToActor(target, operation.stunStatusEffectId, undefined, { log: log ?? [], rollDamage: event.draw });
              }
              return [];
            });
          }
          continue;
        }
        if (event.kind === "hostileDamage" && operation.kind === "heatRetaliation") {
          const damage = event.targets.find((target) => target.target === owner)?.hpLost ?? 0;
          if (!event.direct || damage <= 0 || !artifactRuleAvailable(state, activation)) continue;
          const base = characterBaseStats(owner);
          const threshold = Math.ceil(base.maxHp * operation.threshold / 100);
          const heat = roomClock(state).heat ??= {};
          const key = ruleKey(activation);
          heat[key] = Math.min(threshold, (heat[key] ?? 0) + damage);
          if (heat[key] >= threshold && base.attack > 0 && event.enemies?.length && reserveArtifactActivation(state, activation, event.token)) {
            heat[key] = 0;
            const enemies = event.enemies;
            reservedEffects.push(() => {
              for (const enemy of enemies) {
                const hit = resolveArtifactAttack(state.party, owner, enemy, instance, base.attack, operation.percent, "fire", log, operation.animation, state.floor.depth);
                if (hit && enemy.hp > 0 && operation.statusEffectId && rollArtifactChance(operation.statusChance ?? 0, event.draw)) {
                  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: operation.statusEffectId }, owner, enemy, { log: log ?? [],
                    effectSource: { kind: "artifact", actorId: owner.id, artifactInstanceId: instance.instanceId } });
                }
              }
              return [];
            });
          }
          continue;
        }
        if (event.kind === "ownerTurnStarted" && operation.kind === "purgeAndHealAtTurnStart") {
          const oldest = owner.activeStatusEffects.find((status) => !isHelpfulStatusEffect(getStatusEffect(status.statusEffectId)));
          if (oldest && reserveArtifactActivation(state, activation, event.token)) {
            reservedEffects.push(() => {
              if (!owner.activeStatusEffects.includes(oldest)) return [];
              expireStatusEffect(owner, oldest, { log: log ?? [] });
              healArtifactRecipient(owner, Math.round(characterBaseStats(owner).maxHp * operation.percent / 100), log, operation.healAnimation)?.();
              return [owner];
            });
          }
          continue;
        }
        if (event.kind === "fearLossRolled" && operation.kind === "preventFearLoss") {
          if (!event.prevented && reserveArtifactActivation(state, activation, event.token)) {
            event.prevented = true;
            if (operation.amount) reserved.push({ owner, resource: "fear", amount: operation.amount });
            if (operation.freezeFearGainTurns) {
              const room = roomClock(state);
              const key = JSON.stringify(owner.id);
              room.fearFreezeUntilOwnerTurn ??= {};
              room.fearFreezeUntilOwnerTurn[key] = artifactOwnerTurn(state, owner.id) + operation.freezeFearGainTurns - 1;
            }
            log?.push({ text: t("artifact.fearLossPrevented", { owner: owner.name }), kind: "buff" });
          }
          continue;
        }
        if (event.kind === "fearActionLost" && operation.kind === "shieldAfterFearLoss") {
          if (reserveArtifactActivation(state, activation, event.token)) {
            reserved.push({ owner, resource: "fear", amount: operation.amount });
            reservedEffects.push(() => {
              const baseHp = characterBaseStats(owner).maxHp;
              const added = grantArtifactShield(owner, { artifactInstanceId: instance.instanceId, amount: Math.round(baseHp * operation.percent / 100) }, baseHp);
              if (added <= 0) return [];
              logArtifactShield(log, owner, added, operation);
              return [owner];
            });
          }
          continue;
        }
        if (event.kind === "interceptionProposed" && operation.kind === "guardInjuredAlly") {
          if (!event.selection && event.candidates.includes(owner) && event.ally.hp * 100 < event.ally.maxHp * operation.hpThreshold
            && reserveArtifactActivation(state, activation, event.token)) {
            event.selection = { guardian: owner, recovery: operation };
          }
          continue;
        }
        if (event.kind === "hostileDamage" && operation.kind === "convertManaToShield") {
          if (owner.hp * 100 >= owner.maxHp * operation.hpThreshold || owner.hp <= 0
            || !event.targets.some((target) => target.target === owner && target.hpLost > 0)) continue;
          const budget = Math.floor(Math.min(owner.mp * operation.currentMpPercent, owner.maxMp * operation.maxMpPercent) / 100);
          if (budget <= 0) continue;
          conversions.push(() => {
            const baseHp = characterBaseStats(owner).maxHp;
            const capacity = artifactShieldCapacity(owner, baseHp, "currentMaxHp");
            const cost = Math.min(budget, owner.mp, Math.floor(capacity / operation.shieldPerMp));
            if (cost <= 0 || !reserveArtifactActivation(state, activation, event.token)) return [];
            const added = grantArtifactShield(owner, { artifactInstanceId: instance.instanceId, amount: cost * operation.shieldPerMp }, baseHp, "currentMaxHp");
            owner.mp -= cost;
            log?.push({ text: t("artifact.manaShieldGranted", { target: owner.name, cost, amount: added }), kind: "buff", ...outcome(owner, "buff", owner.id, operation.shieldAnimation) });
            return [owner];
          });
          continue;
        }
        if (event.kind === "evadableHit" && operation.kind === "evadeAndReadyStrike") {
          if (!event.evaded && reserveArtifactActivation(state, activation, event.token)) {
            event.evaded = true;
            prepareBonus(state, owner, instance, "strike", operation.percent, operation.turns, true);
          }
          continue;
        }
        if (event.kind === "hostileHit") {
          const remaining = Math.floor(event.damage * BALANCE.artifacts.mitigationCapPercent / 100) - event.blocked;
          if (remaining <= 0) continue;
          const key = JSON.stringify([owner.id, artifactId, rule.key]);
          if (event.used.has(key)) continue;
          const baseHp = characterBaseStats(owner).maxHp;
          const proposed = operation.kind === "blockSingleTargetHit" && event.singleTarget
            ? Math.round(baseHp * operation.percent / 100)
            : operation.kind === "mitigateHeavyHit" && Math.min(owner.hp, event.damage) * 100 >= baseHp * operation.hpThreshold
              ? Math.round((event.damage - event.blocked) * operation.percent / 100)
              : 0;
          if (proposed > 0 && reserveArtifactActivation(state, activation, event.token)) {
            event.blocked += Math.min(proposed, remaining);
            event.used.add(key);
          }
          continue;
        }
        if (event.kind === "combatVictory" && operation.kind === "bonusVictoryCoins") {
          if (event.baseCoins > 0 && reserveArtifactActivation(state, { ...activation, scope: "team" }, event.token)) {
            event.bonusCoins += Math.max(1, Math.floor(event.baseCoins * operation.percent / 100));
          }
          continue;
        }
        if (event.kind === "roomCompleted" && operation.kind === "rationAtRoomCompletion") {
          if (reserveArtifactActivation(state, { ...activation, scope: "team" }, event.token)) {
            if (event.satiety < operation.satietyThreshold) {
              event.drain = Math.round(event.drain * (1 - operation.drainReductionPercent / 100));
            } else {
              const apply = healArtifactRecipient(owner, Math.round(characterBaseStats(owner).maxHp * operation.healPercent / 100), log, operation.healAnimation);
              if (apply) reservedEffects.push(apply);
            }
          }
          continue;
        }
        if (event.kind === "paidSkillExecuted" && (operation.kind === "transferPaidMp" || operation.kind === "restoreMpOnAllyBuff")) {
          if (refundBudget <= 0 || (operation.kind === "transferPaidMp" && !event.ordinary)) continue;
          const allies = state.party.filter((ally) => ally !== owner && ally.isAlive && ally.hp > 0);
          let pool = operation.kind === "transferPaidMp" ? Math.floor(mpPaid * operation.percent / 100) : mpPaid;
          const allocations: typeof reserved = [];
          const recipients = operation.kind === "transferPaidMp"
            ? allies.sort((a, b) => a.mp * b.maxMp - b.mp * a.maxMp)
            : (event.buffedAllies ?? []).flatMap((id) => allies.filter((ally) => ally.id === id));
          for (const ally of recipients) {
            const cap = operation.kind === "restoreMpOnAllyBuff" ? Math.round(characterBaseStats(ally).maxMp * operation.percent / 100) : pool;
            const amount = Math.min(cap, pool, ally.maxMp - ally.mp);
            if (amount <= 0) continue;
            allocations.push({ owner: ally, resource: "mp", amount, visual: operation.manaAnimation });
            pool -= amount;
            if (pool === 0 || operation.kind === "restoreMpOnAllyBuff") break;
          }
          if (allocations.length && artifactRuleAvailable(state, activation)) refunds.push({ activation, allocations });
          continue;
        }
        if (event.kind === "paidSkillExecuted" && operation.kind === "shortenOtherCooldownsAndRefund") {
          if (!event.ordinary || !event.skillId) continue;
          const eligible = Object.entries(owner.cooldownsRemaining).filter(([skillId, remaining]) =>
            skillId !== event.skillId && remaining > 0 && !getSkill(skillId).isUltimate);
          if (!(eligible.length || (mpPaid > 0 && owner.mp < owner.maxMp)) || !reserveArtifactActivation(state, activation, event.token)) continue;
          reservedEffects.push(() => {
            for (const [skillId, remaining] of eligible) {
              const turns = Math.min(owner.cooldownsRemaining[skillId] ?? 0, remaining, operation.turns);
              if (turns <= 0) continue;
              owner.cooldownsRemaining[skillId] = (owner.cooldownsRemaining[skillId] ?? 0) - turns;
              log?.push({ text: t("artifact.cooldownShortened", { target: owner.name, skill: getSkill(skillId).name, turns }), kind: "buff" });
            }
            return [owner];
          });
          const amount = Math.min(owner.maxMp - owner.mp, Math.floor(mpPaid * operation.percent / 100));
          if (amount > 0) refunds.push({ allocations: [{ owner, resource: "mp", amount, visual: operation.manaAnimation }] });
          continue;
        }
        if (event.kind === "directActionResolved") {
          const apply = prepareDirectActionResult(state, event, owner, instance, operation, log);
          if (apply && reserveArtifactActivation(state, activation, event.token)) reservedEffects.push(apply);
          continue;
        }
        if (event.kind === "ownSkillExecuted") {
          if (operation.kind === "skillSealOnHit") {
            if (artifactRuleAvailable(state, activation)) {
              const apply = prepareOwnSkillResult(state, event, owner, instance, operation, log,
                () => reserveArtifactActivation(state, activation, event.token));
              if (apply) reservedEffects.push(apply);
            }
            continue;
          }
          const apply = prepareOwnSkillResult(state, event, owner, instance, operation, log);
          if (apply && reserveArtifactActivation(state, activation, event.token)) reservedEffects.push(apply);
          continue;
        }
        if (event.kind === "statusesCleansed" || event.kind === "hostileDamage" || event.kind === "hostileActionStarted"
          || event.kind === "skillHealed" || event.kind === "skillKilled" || event.kind === "paidDebuffResolved") {
          if (operation.kind === "rallyAfterInterception" && rallyReserved) continue;
          const apply = event.kind === "statusesCleansed"
            ? prepareCleanse(state, event, owner, instance, operation, log)
            : event.kind === "skillHealed" || event.kind === "skillKilled" || event.kind === "paidDebuffResolved"
              ? prepareSkillResult(state, event, owner, instance, operation, log)
              : prepareHostileEffect(state, event, owner, instance, operation, log);
          const chained = operation.kind === "skillOutputAfterKill" && event.kind === "skillKilled"
            && room.skillOutput?.[instance.instanceId]?.consumedAt === event.token.sequence && room.skillOutput[instance.instanceId]!.skillId === event.skillId;
          if (apply && (reserveArtifactActivation(state, activation, event.token) || chained)) {
            if (operation.kind === "rallyAfterInterception") rallyReserved = true;
            reservedEffects.push(apply);
          }
          continue;
        }
        let resource: "fear" | "hp" | "mp";
        let amount: number;
        switch (operation.kind) {
          case "reduceFearAtFaith":
            if (state.faith < operation.faithThreshold) continue;
            // Falls through to the common reduction.
          case "reduceFear":
            resource = "fear";
            amount = Math.min(owner.survival.fear, operation.amount);
            break;
          case "healBaseHpPercent":
            resource = "hp";
            amount = Math.min(owner.maxHp - owner.hp, Math.round(characterBaseStats(owner).maxHp * operation.percent / 100));
            break;
          case "refundPaidMpPercent":
            resource = "mp";
            amount = Math.min(owner.maxMp - owner.mp, Math.ceil(mpPaid * operation.percent / 100));
            break;
          case "refundMpOnStatus":
          case "refundMpOnKill":
            resource = "mp";
            amount = event.kind === "paidSkillExecuted" && (operation.kind === "refundMpOnKill" ? event.killedEnemy
              : operation.kind === "refundMpOnStatus" && event.inflictedStatuses?.some((id) => statusFamilyOf(getStatusEffect(id)) === statusFamilyOf(getStatusEffect(operation.statusEffectId))))
              ? Math.min(owner.maxMp - owner.mp, Math.ceil(mpPaid * operation.percent / 100),
                Math.round(characterBaseStats(owner).maxMp * operation.maxPercent / 100))
              : 0;
            break;
          case "restoreBaseMpPercent":
            resource = "mp";
            amount = Math.min(owner.maxMp - owner.mp, Math.round(characterBaseStats(owner).maxMp * operation.percent / 100));
            break;
          default:
            continue;
        }
        if (resource === "mp") {
          const committedMp = reserved.reduce((sum, entry) => entry.owner === owner && entry.resource === "mp" ? sum + entry.amount : sum, 0);
          amount = Math.min(amount, owner.maxMp - owner.mp - committedMp);
        }
        if (amount <= 0) continue;
        if (operation.kind === "refundPaidMpPercent" || operation.kind === "refundMpOnKill" || operation.kind === "refundMpOnStatus") {
          if (artifactRuleAvailable(state, activation)) refunds.push({ activation, allocations: [{ owner, resource, amount, visual: operation.manaAnimation }] });
        } else if (reserveArtifactActivation(state, activation, event.token)) {
          reserved.push({ owner, resource, amount, visual: resource === "hp" ? operation.healAnimation : operation.manaAnimation });
        }
      }
    }
  }
  const requestedMp = refunds.reduce((total, { allocations }) => total + allocations.reduce((sum, { amount }) => sum + amount, 0), 0);
  for (const { activation, allocations } of refunds) {
    const applied = requestedMp <= refundBudget ? allocations : allocations.map(({ amount, ...entry }) => ({
      ...entry, amount: Math.floor(amount * refundBudget / requestedMp),
    })).filter(({ amount }) => amount > 0);
    if (applied.length && (!activation || reserveArtifactActivation(state, activation, event.token))) reserved.push(...applied);
  }
  const affected = new Set<Character>();
  for (const { owner, resource, amount, visual } of reserved) {
    if (!owner.isAlive || (resource === "hp" && isInert(owner))) continue;
    if (resource === "fear") {
      if (adjustFear(owner, -amount) !== 0) affected.add(owner);
      continue;
    }
    const maximum = resource === "hp" ? owner.maxHp : owner.maxMp;
    const recovered = Math.min(maximum - owner[resource], resource === "hp" ? raisedHealing(owner, amount) : amount);
    if (recovered <= 0) continue;
    owner[resource] += recovered;
    log?.push({ text: t(resource === "hp" ? "resolver.heal" : "resolver.restoreMp", { target: owner.name, amount: recovered }), kind: "heal",
      ...outcome(owner, resource === "hp" ? "heal" : "mana", owner.id, visual) });
    affected.add(owner);
  }
  for (const apply of reservedEffects) for (const target of apply()) affected.add(target);
  if (event.kind === "directActionResolved" && event.hpLost > 0) {
    const entries = currentRoomClock(state)?.prepared;
    const owner = state.party.find((member) => member.id === event.ownerId && member.isAlive);
    if (owner && entries) {
      const pending = Object.entries(entries).filter(([, entry]) => entry.ownerId === owner.id && entry.kind === "strike" && entry.targetId === undefined);
      if (pending.length) {
        const target = firstSurvivingDamagedEnemy(event);
        const base = characterBaseStats(owner);
        for (const [key, entry] of pending) {
          delete entries[key];
          if (target) resolveArtifactAttack(state.party, owner, target, { artifactId: entry.artifactId, instanceId: entry.instanceId, grade: 0 },
            Math.max(base.attack, base.magicPower), entry.percent, base.attack >= base.magicPower ? "physical" : "magic", log, preparedStrikeAnimation(entry), state.floor.depth);
        }
      }
    }
  }
  if (event.kind === "hostileActionStarted") {
    const entries = currentRoomClock(state)?.prepared;
    if (entries) {
      for (const [key, entry] of Object.entries(entries)) {
        if (entry.kind !== "ward" || !event.targets.some(({ target }) => target.id === entry.ownerId)) continue;
        const multiplier = (event.mitigation.get(entry.ownerId) ?? 1) * (1 - entry.percent / 100);
        event.mitigation.set(entry.ownerId, Math.max(1 - BALANCE.artifacts.mitigationCapPercent / 100, multiplier));
        delete entries[key];
      }
    }
  }
  for (const apply of conversions) for (const target of apply()) affected.add(target);
  if (event.kind === "hostileDamage" && event.direct) {
    for (const { target, hpLost, guardRecovery } of event.targets) {
      if (!guardRecovery || !("isAlive" in target) || !target.isAlive || target.hp <= 0) continue;
      const amount = Math.round((characterBaseStats(target).maxHp * guardRecovery.basePercent + hpLost * guardRecovery.lossPercent) / 100);
      if (healArtifactRecipient(target, amount, log, guardRecovery.healAnimation)?.().length) affected.add(target);
      if (adjustFear(target, -guardRecovery.fear) !== 0) affected.add(target);
    }
  }
  return [...affected];
}
