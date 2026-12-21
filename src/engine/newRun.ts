import { ARTIFACT_INVENTORY_REVISION } from "./artifactInstances";
import { randomUUID } from "node:crypto";
import type { GameState, Id } from "../types";
import { CLASSES, getClass } from "../data/classes";
import { createFloor } from "../data/floor";
import { createCharacter, recomputeAllPartyStats } from "./party";
import { Rng, derivedRng } from "./rng";
import type { EngineContext } from "./combat";
import { getRoom } from "./dungeon";
import { CAMP_KIT_ITEM_ID } from "../data/items";
import { RETIRED_CHARACTER_EVENT_IDS } from "../data/events";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import type { Profile } from "./profile";

/** A fresh party on floor 1, before anything on the floor reacts to it. */
export function createRun(
  seed: number,
  rng: Rng,
  profile: Profile,
  options: { classIds?: Id[]; abilityIds?: (Id | null)[]; withGatekeeper: boolean }
): { ctx: EngineContext; state: GameState } {
  const { classIds, abilityIds, withGatekeeper } = options;
  const runSeed = seed >>> 0;
  const { floor, monsters } = createFloor(derivedRng(runSeed, "floor", 1));
  const classes = classIds ? classIds.map((id) => getClass(id)) : CLASSES;
  // No two characters may share an Ability: the death flow relies on each one losing a distinct id.
  // A later duplicate enters the run with nothing equipped.
  const takenAbilityIds = new Set<Id>();
  const party = classes.map((cls, i) => {
    const character = createCharacter(`p${i + 1}`, cls.name, cls);
    const requested = abilityIds?.[i] ?? null;
    character.equippedAbilityId = requested !== null && !takenAbilityIds.has(requested) ? requested : null;
    if (character.equippedAbilityId) takenAbilityIds.add(character.equippedAbilityId);
    return character;
  });
  const inventory: Record<Id, number> = { [CAMP_KIT_ITEM_ID]: BALANCE.party.startingExplorationKits, ...BALANCE.party.startingItems };
  const ctx: EngineContext = { party, monsters, summons: [], rng, inventory };
  // Whether a retiredCharacterEvent can roll this run is encoded only by whether its id starts in firedOnceEventIds.
  const retiredCharacter = profile.retiredCharacters.at(-1);
  const retiredCharacterEventEligible = retiredCharacter !== undefined && !profile.shownRetiredCharacterEvent;
  const state: GameState = {
    runId: randomUUID(),
    runSeed,
    party,
    floor,
    currentRoomId: floor.entryRoomId,
    roomPath: [floor.entryRoomId],
    combat: null,
    message: withGatekeeper ? "" : t("game.enteredRoom", { room: getRoom(floor, floor.entryRoomId).name }),
    gameOver: null,
    partyExp: 0,
    inventory,
    coins: BALANCE.party.startingCoins,
    satiety: BALANCE.survival.initialSatiety,
    faith: BALANCE.faith.initial,
    boon: null,
    artifactInventoryRevision: ARTIFACT_INVENTORY_REVISION,
    artifactInstanceSequence: 0,
    postBoss: null,
    pendingArtifactDecision: null,
    secondJackpotArtifact: null,
    activeEvent: null,
    lastRoomDrops: null,
    metNarrativeNpcIds: [],
    narrativeCounters: { guardianFightsSkipped: 0, artifactsSacrificed: 0, altarPaymentsCount: 0, guardianGrudgeFiredCount: 0, freeRewardsTakenCount: 0 },
    pendingEventExit: null,
    pendingChoiceNarration: null,
    eventReflectionStances: {},
    eventOutcomes: {},
    firedOnceEventIds: retiredCharacterEventEligible ? [] : [...RETIRED_CHARACTER_EVENT_IDS],
    loreExposureCount: 0,
    pendingCampReflectionTier: null,
    restRunner: null,
    pendingBarterBuffs: [],
    barterUsedDepth: null,
    pendingFloorMilestoneOmenId: null,
    shownFloorMilestoneIds: [],
    campReflectionChoices: {},
    pendingEndingCheckpoint: false,
    continuedPastCheckpoint: false,
    pendingFounderDialogue: false,
    pendingGatekeeper: withGatekeeper,
    gatekeeperAnswer: null,
    blessingRoomsLeft: 0,
    blessedRoomId: null,
    retiredCharacterClassId: retiredCharacterEventEligible ? retiredCharacter.classId : null,
    runStardust: 0,
    pendingAbilityBuyback: null,
    abilityDeathResults: null,
    pendingJournal: null,
    pendingJournalFind: null,
    journalQueue: [],
    journalOffered: {},
    journalFragmentsSeen: [],
    journalEventVisits: {},
    journalLeftBlank: [],
    journalHandledRoomId: null,
    pendingJournalPickup: null,
    journalPickupReached: false,
    journalEchoesFired: [],
    journalEndingEchoIds: [],
  };
  // Abilities were equipped after `createCharacter` filled hp/mp from base stats. Rebuild before the
  // entry ambush reads `speed`, and refill because recompute only clamps hp down to maxHp.
  recomputeAllPartyStats(state);
  for (const character of state.party) {
    character.hp = character.maxHp;
    character.mp = character.maxMp;
  }
  return { ctx, state };
}
