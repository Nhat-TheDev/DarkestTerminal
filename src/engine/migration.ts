import { reserveRankTokens } from "./combatQueue";
import { randomUUID } from "node:crypto";
import type { ActiveStatusEffect, ArtifactInstance, CombatantSnapshot, CombatState, GameState, Id, LogSession, Monster, Summon } from "../types";
import { MAX_EQUIPPED_ARTIFACTS, characterBaseStats } from "./party";
import { ARTIFACT_INVENTORY_REVISION, createArtifactInstance } from "./artifactInstances";
import { Rng, derivedRng } from "./rng";
import { getItem } from "../data/items";
import { getEvent, RETIRED_CHARACTER_EVENT_IDS } from "../data/events";
import { getReligion } from "../data/religions";
import { CLASSES, getClass, getSkill } from "../data/classes";
import { SUMMON_ARCHETYPES } from "../data/summons";
import { getStatusEffect } from "../data/statusEffects";
import { getArtifact } from "../data/artifacts";
import { ABILITIES } from "../data/abilities";
import { BALANCE } from "../data/balanceConfig";
import { getArchetype, getBossTelegraph } from "../data/monsters";
import { getFloorMilestoneOmen, pickFloorMilestoneOmen } from "../data/floorMilestones";
import { getJournalEcho, getJournalFragment, getJournalLine } from "../data/journal";
import { diceHandOf } from "./dice";
import { applyShellState } from "./monsterShell";
import { MAX_LEVEL } from "../data/levelGrowth";
import { continueAfterPostBossCamp } from "./postBoss";

export function isVersion(version: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(version);
}

/** Numeric per field, so 1.2.0 < 1.10.0. */
export function compareVersions(a: string, b: string): number {
  for (const v of [a, b]) if (!isVersion(v)) throw new Error(`Not an x.y.z version: ${v}`);
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = pa[i]! - pb[i]!;
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The EXP curve each release shipped: frozen records, never follow `data/level-growth.json`. */
const V1_2_0_EXP_TIERS = [
  { maxLevel: 5, expCost: 170 },
  { maxLevel: 10, expCost: 185 },
  { maxLevel: 15, expCost: 205 },
  { maxLevel: 20, expCost: 225 },
  { maxLevel: 25, expCost: 250 },
  { maxLevel: 30, expCost: 260 },
  { maxLevel: 35, expCost: 285 },
  { maxLevel: 40, expCost: 330 },
  { maxLevel: 45, expCost: 375 },
  { maxLevel: 50, expCost: 430 },
  { maxLevel: 55, expCost: 490 },
  { maxLevel: 60, expCost: 555 },
  { maxLevel: 65, expCost: 640 },
  { maxLevel: 70, expCost: 730 },
  { maxLevel: 75, expCost: 825 },
  { maxLevel: 80, expCost: 945 },
  { maxLevel: 85, expCost: 1080 },
  { maxLevel: 90, expCost: 1230 },
  { maxLevel: 95, expCost: 1410 },
  { maxLevel: 100, expCost: 1605 },
];

const V1_1_1_EXP_TIERS = [
  { maxLevel: 5, expCost: 200 },
  { maxLevel: 10, expCost: 215 },
  { maxLevel: 15, expCost: 230 },
  { maxLevel: 20, expCost: 240 },
  ...V1_2_0_EXP_TIERS.slice(4),
];

const V1_1_0_EXP_TIERS = [
  { maxLevel: 5, expCost: 115 },
  { maxLevel: 10, expCost: 135 },
  { maxLevel: 15, expCost: 150 },
  { maxLevel: 20, expCost: 165 },
  { maxLevel: 25, expCost: 195 },
  { maxLevel: 30, expCost: 255 },
  ...V1_2_0_EXP_TIERS.slice(6),
];

/** Cumulative EXP by level on a curve. */
function expCosts(tiers: { maxLevel: number; expCost: number }[]): number[] {
  const costs = [0, 0];
  for (let level = 2; level <= MAX_LEVEL; level++) costs[level] = costs[level - 1]! + (tiers.find((t) => level <= t.maxLevel) ?? tiers.at(-1)!).expCost;
  return costs;
}

/**
 * Moves a save onto a new EXP curve. Progress into the level keeps its share of that level's cost,
 * clamped inside it. Each snapshot rescales at its own level, since one can predate a level-up.
 */
function rescalePartyExp(state: GameState, oldCosts: number[], newCosts: number[]): void {
  const oldLevel = (exp: number) => {
    let level = 1;
    while (level < MAX_LEVEL && exp >= oldCosts[level + 1]!) level++;
    return level;
  };
  const rescale = (exp: number, level: number) => {
    const into = exp - oldCosts[level]!;
    if (level >= MAX_LEVEL) return newCosts[level]! + Math.max(0, into);
    const oldSpan = oldCosts[level + 1]! - oldCosts[level]!;
    const span = newCosts[level + 1]! - newCosts[level]!;
    return newCosts[level]! + Math.min(span - 1, Math.max(0, Math.floor((into * span) / oldSpan)));
  };
  state.partyExp = rescale(state.partyExp, state.party[0]?.level ?? oldLevel(state.partyExp));
  const combat = state.combat;
  if (!combat) return;
  const snapshots = new Set([combat.roundStartPartySnapshot, ...combat.log.map((entry) => entry.partySnapshot)]);
  for (const snapshot of snapshots) if (snapshot) snapshot.partyExp = rescale(snapshot.partyExp, oldLevel(snapshot.partyExp));
}

/** Saves before 1.1.1, which raised the cost of levels 2-30. */
function migrateToV1_1_1(state: GameState): void {
  rescalePartyExp(state, expCosts(V1_1_0_EXP_TIERS), expCosts(V1_1_1_EXP_TIERS));
}

/** Class ids 1.2.0 renamed, with the old display name a character carried: a frozen record, never follows `data/classes.json`. */
const V1_2_0_CLASS_RENAMES: Record<Id, { id: Id; oldName: string }> = { vanguard: { id: "knight", oldName: "Vanguard" } };

export function renamedClassId(id: Id): Id {
  return V1_2_0_CLASS_RENAMES[id]?.id ?? id;
}

/** Saves before 1.2.0, which lowered the cost of levels 2-20 and renamed the Vanguard to the Knight. A character's name is its class name. */
function migrateToV1_2_0(state: GameState): void {
  rescalePartyExp(state, expCosts(V1_1_1_EXP_TIERS), expCosts(V1_2_0_EXP_TIERS));
  for (const character of state.party) {
    const rename = V1_2_0_CLASS_RENAMES[character.classId];
    if (!rename) continue;
    character.classId = rename.id;
    if (character.name === rename.oldName) character.name = getClass(rename.id).name;
  }
  if (state.retiredCharacterClassId) state.retiredCharacterClassId = renamedClassId(state.retiredCharacterClassId);
}

/** Room names 1.2.1 renamed: a frozen record, never follows `data/room-names.json`. A room's backdrop is found by its name. */
const V1_2_1_ROOM_RENAMES: Record<string, string> = { "Safe Resting Corner": "Dry Corner", "Throne of Darkness": "Bare Throne Room" };

/** Saves before 1.2.1, which renamed two rooms. */
function migrateToV1_2_1(state: GameState): void {
  for (const room of state.floor.rooms) room.name = V1_2_1_ROOM_RENAMES[room.name] ?? room.name;
}

/** Saves before 1.3.0, which added Faith and moved the pending reflection into the exit scene. */
function migrateToV1_3_0(state: GameState & { pendingReflection?: { eventId: Id } | null }): void {
  if (typeof state.faith !== "number") state.faith = BALANCE.faith.initial;
  if (state.boon === undefined) state.boon = null;
  const pending = state.pendingReflection;
  if (pending && state.pendingEventExit === undefined) state.pendingEventExit = { eventId: pending.eventId, withReflection: true };
  delete state.pendingReflection;
}

/** One step per release that changed what a saved value means, oldest first. */
const VERSION_MIGRATIONS: { version: string; migrate: (state: GameState) => void }[] = [
  { version: "1.1.1", migrate: migrateToV1_1_1 },
  { version: "1.2.0", migrate: migrateToV1_2_0 },
  { version: "1.2.1", migrate: migrateToV1_2_1 },
  { version: "1.3.0", migrate: migrateToV1_3_0 },
];

/**
 * A status whose id left the catalog would throw on its next lookup. Its stat change was applied
 * straight onto the bearer, so take it back; only characters get recomputed on load.
 */
function dropUnknownStatuses(bearer: { activeStatusEffects: ActiveStatusEffect[] }): void {
  const stats = bearer as unknown as Record<string, unknown>;
  bearer.activeStatusEffects = bearer.activeStatusEffects.filter((active) => {
    try {
      getStatusEffect(active.statusEffectId);
      return true;
    } catch {
      for (const [stat, amount] of Object.entries(active.appliedAmounts ?? {})) {
        const current = stats[stat];
        if (typeof current === "number" && Number.isFinite(amount)) stats[stat] = current - amount;
      }
      return false;
    }
  });
}

function migrateStackDurations(bearer: { activeStatusEffects: ActiveStatusEffect[] }): void {
  for (const active of bearer.activeStatusEffects) {
    if (getStatusEffect(active.statusEffectId).trackStackSources && active.stackRemainingTurns === undefined) {
      active.stackRemainingTurns = Array<number>(active.stacks ?? 1).fill(active.turnsRemaining ?? 1);
    }
  }
}

function isKnown(lookup: (id: Id) => unknown, id: Id): boolean {
  try {
    lookup(id);
    return true;
  } catch {
    return false;
  }
}

/** Snapshots are display-only: no stat to take back. */
function stripUnknownStatuses(snapshot: CombatantSnapshot[] | undefined): void {
  for (const unit of snapshot ?? []) {
    if (!unit.activeStatusEffects) continue;
    unit.activeStatusEffects = unit.activeStatusEffects.filter((s) => isKnown(getStatusEffect, s.statusEffectId));
  }
}

const SESSION_ID_LISTS = [
  "attackedIds",
  "debuffedIds",
  "buffedIds",
  "healedIds",
  "missedIds",
  "lifestealIds",
  "tickDamageIds",
  "buffLostIds",
  "lostTurnIds",
  "summonIds",
  "affectedIds",
  "fearChangedIds",
  "debuffLandedIds",
  "dotLandedIds",
  "immuneIds",
] as const satisfies readonly (keyof LogSession)[];

/**
 * A queued action with an unknown id is dropped: an item's stock left the inventory with its id.
 * An upgraded skill's `reservedTokens` go with it, so removing such a skill needs a remap. The character is asked for a new action.
 */
function migrateCombat(combat: CombatState): void {
  combat.queuedActions = combat.queuedActions.filter(({ source, targets }) => {
    if (source.kind === "item") return isKnown(getItem, source.itemId);
    if (!isKnown(getSkill, source.skillId)) return false;
    // Older saves queued Walking Engine on its caster before it gained an enemy blast.
    return source.skillId !== "walking-engine" || targets.every((target) => target.kind === "monster");
  });
  stripUnknownStatuses(combat.roundStartSnapshot);
  if (combat.field) combat.field = combat.field.filter((s) => isKnown(getStatusEffect, s.statusEffectId));
  for (const entry of combat.log) {
    stripUnknownStatuses(entry.snapshot);
    const session = entry.session;
    if (!session) continue;
    for (const field of SESSION_ID_LISTS) if (!Array.isArray(session[field])) session[field] = [];
  }
}

function reconstructRoomPath(state: GameState): Id[] {
  const rooms = state.floor.rooms;
  const path = [state.floor.entryRoomId];
  for (;;) {
    const last = rooms.find((r) => r.id === path[path.length - 1]);
    const next = last?.connectedRoomIds.find((id) => !path.includes(id) && rooms.find((r) => r.id === id)?.cleared);
    if (next === undefined) break;
    path.push(next);
  }
  if (path[path.length - 1] !== state.currentRoomId) path.push(state.currentRoomId);
  return path;
}

/** An upgrade queued by a save that held no tokens for it reserves them now; it stays unreserved when they are short. */
function reserveQueuedUpgrades(state: GameState): void {
  for (const queued of state.combat!.queuedActions) {
    if (!queued.upgraded || queued.reservedTokens !== undefined || queued.source.kind !== "skill") continue;
    const actor = state.party.find((c) => c.id === queued.actor.id);
    const reserved = actor && reserveRankTokens(actor, getSkill(queued.source.skillId));
    if (reserved) queued.reservedTokens = reserved;
  }
}

/** Without `saveVersion`, no `VERSION_MIGRATIONS` step runs. */
export function migrateGameState(raw: unknown, saveVersion?: string): GameState {
  const state = raw as GameState & { unequippedArtifactIds?: string[]; pendingFloorMilestoneMessage?: string | null };

  if (saveVersion !== undefined) {
    for (const step of VERSION_MIGRATIONS) if (compareVersions(step.version, saveVersion) > 0) step.migrate(state);
  }

  if (typeof state.runId !== "string") state.runId = randomUUID();
  if (typeof state.runSeed !== "number") state.runSeed = derivedRng(0, state.runId).getState();
  if (state.postBoss === undefined) {
    const room = state.floor.rooms.find((candidate) => candidate.id === state.currentRoomId);
    const committedCombat = state.combat?.phase === "over" && state.combat.outcome === "victory";
    state.postBoss = (!state.combat || committedCombat) && room?.type === "boss" && room.cleared
      ? { floorDepth: state.floor.depth, roomId: room.id, stage: committedCombat ? "rewards" : "advance", forgeEligible: false }
      : null;
  }
  if (state.postBoss && (state.postBoss.stage as string) === "merge") continueAfterPostBossCamp(state.postBoss);
  if (typeof state.coins !== "number") state.coins = 0;
  if (typeof state.satiety !== "number") state.satiety = BALANCE.survival.initialSatiety;
  migrateArtifactInventory(state);
  if (!Array.isArray(state.metNarrativeNpcIds)) state.metNarrativeNpcIds = [];
  if (!state.narrativeCounters)
    state.narrativeCounters = { guardianFightsSkipped: 0, artifactsSacrificed: 0, altarPaymentsCount: 0, guardianGrudgeFiredCount: 0, freeRewardsTakenCount: 0 };
  // Guarded per field: an object predating one would hold `undefined`, and `+= 1` makes it NaN for the run.
  if (typeof state.narrativeCounters.guardianFightsSkipped !== "number") state.narrativeCounters.guardianFightsSkipped = 0;
  if (typeof state.narrativeCounters.artifactsSacrificed !== "number") state.narrativeCounters.artifactsSacrificed = 0;
  if (typeof state.narrativeCounters.altarPaymentsCount !== "number") state.narrativeCounters.altarPaymentsCount = 0;
  if (typeof state.narrativeCounters.guardianGrudgeFiredCount !== "number") state.narrativeCounters.guardianGrudgeFiredCount = 0;
  if (typeof state.narrativeCounters.freeRewardsTakenCount !== "number") state.narrativeCounters.freeRewardsTakenCount = 0;
  if (!state.eventReflectionStances) state.eventReflectionStances = {};
  if (state.pendingEventExit === undefined) state.pendingEventExit = null;
  const narration = state.pendingChoiceNarration;
  const narrationRoom = state.floor.rooms.find((room) => room.id === narration?.roomId && room.id === state.currentRoomId);
  const validNarrationSource = narration?.source === "event"
    ? narrationRoom?.type === "event" && narrationRoom.rolledEventId === narration.sourceId && isKnown(getEvent, narration.sourceId)
    : narration?.source === "temple" && narrationRoom?.type === "temple" && narrationRoom.templeReligionId === narration.sourceId && isKnown(getReligion, narration.sourceId);
  if (!narration || narration.floorDepth !== state.floor.depth || !validNarrationSource) {
    state.pendingChoiceNarration = null;
  }
  if (!state.eventOutcomes) state.eventOutcomes = {};
  if (!Array.isArray(state.firedOnceEventIds)) state.firedOnceEventIds = [];
  if (typeof state.loreExposureCount !== "number") state.loreExposureCount = 0;
  if (state.pendingCampReflectionTier === undefined) state.pendingCampReflectionTier = null;
  if (state.restRunner === undefined) state.restRunner = null;
  if (!Array.isArray(state.roomPath)) state.roomPath = reconstructRoomPath(state);
  if (!Array.isArray(state.pendingBarterBuffs)) state.pendingBarterBuffs = [];
  if (state.barterUsedDepth === undefined) state.barterUsedDepth = null;
  if (!Array.isArray(state.shownFloorMilestoneIds)) state.shownFloorMilestoneIds = [];
  // A pending milestone stored as text, or with an unknown omen id, gets a new omen. A separate Rng keeps the run's stream untouched.
  const pendingOmenId = state.pendingFloorMilestoneOmenId;
  if (state.pendingFloorMilestoneMessage || (pendingOmenId && !getFloorMilestoneOmen(pendingOmenId))) {
    const omen = pickFloorMilestoneOmen(state.floor.depth, state.shownFloorMilestoneIds, new Rng(state.floor.depth));
    state.shownFloorMilestoneIds.push(omen.id);
    state.pendingFloorMilestoneOmenId = omen.id;
  }
  delete state.pendingFloorMilestoneMessage;
  if (!state.campReflectionChoices) state.campReflectionChoices = {};
  if (state.pendingJournal === undefined || (state.pendingJournal && !getJournalLine(state.pendingJournal.lineId))) state.pendingJournal = null;
  if (state.pendingJournal?.fragmentId && !getJournalFragment(state.pendingJournal.fragmentId)) state.pendingJournal.fragmentId = null;
  state.journalQueue = Array.isArray(state.journalQueue) ? state.journalQueue.filter((q) => getJournalLine(q.lineId)) : [];
  const found = state.pendingJournalFind?.fragmentIds.filter((id) => getJournalFragment(id)) ?? [];
  state.pendingJournalFind = found.length > 0 ? { ...state.pendingJournalFind!, fragmentIds: found } : null;
  if (!state.journalOffered) state.journalOffered = {};
  state.journalFragmentsSeen = Array.isArray(state.journalFragmentsSeen) ? state.journalFragmentsSeen.filter((id) => getJournalFragment(id)) : [];
  if (!state.journalEventVisits) state.journalEventVisits = {};
  state.journalLeftBlank = Array.isArray(state.journalLeftBlank) ? state.journalLeftBlank.filter((id) => getJournalLine(id)) : [];
  if (state.journalHandledRoomId === undefined) state.journalHandledRoomId = null;
  if (state.pendingJournalPickup === undefined) state.pendingJournalPickup = null;
  if (typeof state.journalPickupReached !== "boolean") state.journalPickupReached = false;
  state.journalEchoesFired = Array.isArray(state.journalEchoesFired) ? state.journalEchoesFired.filter((id) => getJournalEcho(id)) : [];
  state.journalEndingEchoIds = Array.isArray(state.journalEndingEchoIds) ? state.journalEndingEchoIds.filter((id) => getJournalEcho(id)) : [];
  if (typeof state.pendingEndingCheckpoint !== "boolean") state.pendingEndingCheckpoint = false;
  if (typeof state.continuedPastCheckpoint !== "boolean") state.continuedPastCheckpoint = false;
  if (typeof state.pendingFounderDialogue !== "boolean") state.pendingFounderDialogue = false;
  if (typeof state.pendingGatekeeper !== "boolean") state.pendingGatekeeper = false;
  if (state.gatekeeperAnswer === undefined) state.gatekeeperAnswer = null;
  if (typeof state.pendingEntry !== "boolean") state.pendingEntry = false;
  if (typeof state.blessingRoomsLeft !== "number") state.blessingRoomsLeft = 0;
  if (state.blessedRoomId === undefined) state.blessedRoomId = null;
  if (state.retiredCharacterClassId === undefined) state.retiredCharacterClassId = null;
  // Same ineligibility marker the Game constructor sets; without it the event renders a raw {{class}} placeholder.
  if (!state.retiredCharacterClassId) {
    for (const id of RETIRED_CHARACTER_EVENT_IDS) if (!state.firedOnceEventIds.includes(id)) state.firedOnceEventIds.push(id);
  }
  const lossFlow = state as { runStardust?: unknown; pendingAbilityBuyback?: unknown; abilityDeathResults?: unknown };
  delete lossFlow.runStardust;
  delete lossFlow.pendingAbilityBuyback;
  delete lossFlow.abilityDeathResults;
  // Saving is allowed from `combatOver`, and the reward screen reads `abilityIds` unguarded.
  if (state.lastRoomDrops && !Array.isArray(state.lastRoomDrops.abilityIds)) state.lastRoomDrops.abilityIds = [];
  for (const character of state.party) {
    if (character.equippedAbilityId === undefined) character.equippedAbilityId = null;
    if (character.accuracy === undefined) character.accuracy = getClass(character.classId).baseAccuracy;
    // Re-derived from class and level, so a skill id renamed in data/classes.json never leaves a saved character holding the old one.
    character.unlockedSkillIds = characterBaseStats(character).unlockedSkillIds;
    for (const counters of [character.cooldownsRemaining, character.usesRemainingThisCombat]) {
      for (const skillId of Object.keys(counters)) if (!isKnown(getSkill, skillId)) delete counters[skillId];
    }
  }
  if (state.combat) migrateCombat(state.combat);

  for (const id of Object.keys(state.inventory)) {
    try {
      getItem(id);
    } catch {
      delete state.inventory[id];
    }
  }

  for (const character of state.party) {
    dropUnknownStatuses(character);
    migrateStackDurations(character);
    if (!diceHandOf(character)) delete character.dice;
  }

  for (const character of state.party) {
    if (character.equippedAbilityId && !ABILITIES.some((a) => a.id === character.equippedAbilityId)) {
      character.equippedAbilityId = null;
    }
  }

  if (state.combat?.phase === "command") reserveQueuedUpgrades(state);
  return state;
}

function migrateArtifactInventory(state: GameState & { unequippedArtifactIds?: Id[] }): void {
  if (state.artifactInventoryRevision === undefined) {
    const legacy = state as unknown as {
      party: { id: Id; equippedArtifactIds: Id[] }[];
      pendingArtifactDecision?: { artifactId: Id; forceEquip: boolean } | null;
      secondJackpotArtifactId?: Id | null;
    };
    const equipment = legacy.party.map((owner) => owner.equippedArtifactIds);
    const pending = legacy.pendingArtifactDecision;
    for (const [index, owner] of state.party.entries()) {
      owner.equippedArtifacts = equipment[index]!.map((artifactId, slot) => ({
        instanceId: `${state.runId}:legacy:owner:${owner.id}:${slot}`, artifactId, grade: 0,
      }));
      delete (owner as Partial<(typeof legacy.party)[number]>).equippedArtifactIds;
    }
    state.artifactInstanceSequence = 0;
    state.pendingArtifactDecision = pending ? {
      artifact: { instanceId: `${state.runId}:legacy:reward:0`, artifactId: pending.artifactId, grade: 0 },
      forceEquip: pending.forceEquip,
    } : null;
    state.secondJackpotArtifact = legacy.secondJackpotArtifactId === null || legacy.secondJackpotArtifactId === undefined ? null : {
      instanceId: `${state.runId}:legacy:reward:1`, artifactId: legacy.secondJackpotArtifactId, grade: 0,
    };
    delete legacy.secondJackpotArtifactId;
    state.artifactInventoryRevision = ARTIFACT_INVENTORY_REVISION;
  }

  const keepSupportedGrade = (artifact: ArtifactInstance) => {
    if (artifact.grade !== 1) return;
    try {
      if (!getArtifact(artifact.artifactId).upgradeProfile) artifact.grade = 0;
    } catch {
      artifact.grade = 0;
    }
  };
  for (const owner of state.party) for (const artifact of owner.equippedArtifacts) keepSupportedGrade(artifact);
  if (state.pendingArtifactDecision) keepSupportedGrade(state.pendingArtifactDecision.artifact);
  if (state.secondJackpotArtifact) keepSupportedGrade(state.secondJackpotArtifact);

  // Shared pools in old saves fill the first available slots in order.
  for (const artifactId of state.unequippedArtifactIds ?? []) {
    const target = state.party.find((owner) => owner.equippedArtifacts.length < MAX_EQUIPPED_ARTIFACTS);
    if (target) target.equippedArtifacts.push(createArtifactInstance(state, artifactId));
  }
  delete state.unequippedArtifactIds;
}

/** Monsters saved without `race`/`subRace`/`traitIds` would throw in `resolveRaceProfile` when hit. */
export function migrateMonsters(monsters: Monster[]): Monster[] {
  for (const monster of monsters) {
    dropUnknownStatuses(monster);
    const shell = monster.shell;
    if (shell && typeof shell === "object" && "hitsLeft" in shell && Number.isInteger(shell.hitsLeft) &&
        (shell.state === "intact" || shell.state === "broken") && monster.tier !== "normal" && getArchetype(monster.archetypeId).shell) {
      delete shell.hitsLeft;
      applyShellState(monster, { log: [] });
    }
    migrateStackDurations(monster);
    const saved = monster as Monster & { charging?: unknown };
    if (saved.charging !== undefined) {
      monster.telegraphMeter = getBossTelegraph(getArchetype(monster.archetypeId))?.meterLength ?? 0;
      delete saved.charging;
    }
    const bars = monster.tier === "boss" ? getArchetype(monster.archetypeId).bars : undefined;
    if (bars && monster.barBaseHp === undefined) {
      const ratio = Math.round(monster.maxHp * bars[0]!.hpMultiplier) / monster.maxHp;
      monster.barBaseHp = monster.maxHp;
      monster.barIndex = 0;
      monster.maxHp = Math.round(monster.barBaseHp * bars[0]!.hpMultiplier);
      monster.hp = monster.hp > 0 ? Math.max(1, Math.round(monster.hp * ratio)) : 0;
    }
    if (monster.race !== undefined) continue;
    const archetype = getArchetype(monster.archetypeId);
    monster.race = archetype.race;
    monster.subRace = archetype.subRace;
    monster.traitIds = archetype.traitIds;
  }
  return monsters;
}

/** A summon with an unknown archetype is dropped as if expired; `pruneOrphanedSummonRefs` clears the fight's refs to it. */
export function migrateSummons(summons: Summon[]): Summon[] {
  const known = summons.filter((s) => SUMMON_ARCHETYPES.some((a) => a.id === s.archetypeId));
  for (const summon of known) {
    dropUnknownStatuses(summon);
    migrateStackDurations(summon);
  }
  return known;
}
