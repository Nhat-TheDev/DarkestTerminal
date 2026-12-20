import type { Id } from "./base";
import type { Character } from "./characters";
import type { CombatState } from "./combat";
import type { ReflectionStance, PendingChoiceNarration } from "./events";
import type { ArtifactInstance, ArtifactRuntimeState, ArtifactRarity } from "./items";
import type { JournalVoiceAssignment, JournalLineState, JournalMergeStep } from "./journal";

export interface ShopOffer {
  itemId: Id;
  /** A lot of `BALANCE.runner.lotSize` of the same item instead of a single one. */
  lot: boolean;
  sold?: boolean;
}

export interface BarterOffer {
  itemId: Id;
  done?: boolean;
}

export interface RestRunner {
  roomId: Id;
  noticeShown: boolean;
  /** Kept so the appearance text survives save/load. */
  noticeVariant: number;
  offers: ShopOffer[];
  refreshCount: number;
  /** Empty once the floor's barter has been used. */
  barterOffers?: BarterOffer[];
}

export interface ActiveBoon {
  religionId: Id;
  /** The floor depth it was asked on. */
  depth: number;
}

export type RoomType = "combat" | "rest" | "boss" | "event" | "temple";

export interface Room {
  id: Id;
  name: string;
  type: RoomType;
  /** The journal echo this event visit shows under its text, picked on entry. */
  journalEchoId?: Id | null;
  connectedRoomIds: Id[];
  monsterIds: Id[];
  cleared: boolean;
  pendingCompletionSatietyDrain?: number;
  /** A rest room whose rest action (Eat & Drink, Chat or Pray) has been taken; the room stays open for the runner until the party leaves. */
  rested?: boolean;
  /** Shown as unknown until the party enters it; absent means visible. */
  hidden?: boolean;
  rolledEventId?: Id;
  eventSacrificesThisVisit?: number;
  /** The religion this floor's temple belongs to; set only on a temple room. */
  templeReligionId?: Id;
  chainVariant?: "buildup" | "forced" | "forced2" | "forced3";
  /** Index into `[event.description, ...event.descriptionVariants]`; undefined when the event has no variants. */
  descriptionVariantIndex?: number;
}

export interface Floor {
  depth: number;
  rooms: Room[];
  entryRoomId: Id;
}

export interface PostBossState {
  floorDepth: number;
  roomId: Id;
  stage: "rewards" | "narrative" | "camp" | "forge" | "advance" | "complete";
  forgeEligible: boolean;
  forgeRoomId?: Id;
  forgeReceipt?: ForgeReceipt;
}

export type ForgePayment = { kind: "coins" } | { kind: "artifact"; instanceId: string };
export type ForgeRequest = { targetInstanceId: string; payment: ForgePayment };
export type ForgeOutcome = "success" | "failure" | "destroyed";
export type ForgePaid = { kind: "coins"; amount: number; rarity?: ArtifactRarity }
  | ({ kind: "artifact"; rarity?: ArtifactRarity; ownerId?: Id } & Omit<ArtifactInstance, "grade"> & { grade?: ArtifactInstance["grade"] });
export interface ForgeReceipt {
  attemptId: string;
  targetInstanceId: string;
  targetArtifactId: Id;
  payment: ForgePaid;
  outcome: ForgeOutcome;
  acknowledged: boolean;
}

export interface GameState {
  runId: string;
  /** Seeds the run's derived streams (`derivedRng`): floor generation and a won fight's rewards. */
  runSeed: number;
  party: Character[];
  floor: Floor;
  currentRoomId: Id;
  roomPath: Id[];
  combat: CombatState | null;
  message: string;
  /** All but "victory"/"defeat" are terminal story endings; "leaveAmbushed" is unresolved fate, not a death. */
  gameOver: "victory" | "defeat" | "stay" | "letGo" | "leaveAmbushed" | "leaveEscaped" | null;
  /** Set on beating floor 100's boss and blocks normal play until `Game.pickEndingChoice()`; the offered endings are computed live, never stored. */
  pendingEndingCheckpoint: boolean;
  /** Never reset; read at floor-120 entry to decide whether the founder encounter fires. */
  continuedPastCheckpoint: boolean;
  /** The founder's pre-fight scene, shown before `Game.enterFounderFight()`; blocks everything else. */
  pendingFounderDialogue: boolean;
  /** Blocks floor 1's entry ambush until `Game.enterDungeon()` clears it. */
  pendingGatekeeper: boolean;
  gatekeeperAnswer: "paid" | "refused" | null;
  /** Floor-1 rooms the blessing still covers, counted on entry; rest rooms don't count. */
  blessingRoomsLeft: number;
  /** A fight that starts in this room starts with the blessing applied. */
  blessedRoomId: Id | null;
  /** From the on-disk profile at run start; only fills in `the-one-who-stayed`'s text, never gates it. */
  retiredCharacterClassId: Id | null;
  partyExp: number;
  inventory: Record<Id, number>;
  coins: number;
  satiety: number;
  /** Party-wide, 0-100, one decimal. */
  faith: number;
  /** The boon asked at this floor's temple; cleared when the floor ends. */
  boon: ActiveBoon | null;
  pendingChoiceNarration?: PendingChoiceNarration | null;
  artifactInventoryRevision: number;
  artifactInstanceSequence: number;
  artifactRuntime?: ArtifactRuntimeState;
  postBoss?: PostBossState | null;
  pendingArtifactDecision?: { artifact: ArtifactInstance; forceEquip: boolean } | null;
  /** Gambling Den's 2nd jackpot artifact, waiting until the 1st is resolved. */
  secondJackpotArtifact?: ArtifactInstance | null;
  activeEvent?: { eventId: Id; offerArtifactIds: Id[]; gambleState?: { round: number; pot: number; maxRounds: number }; refreshCount?: number } | null;
  /** Rolled once on entering an uncleared Rest room; `null`/absent when no Runner is there. */
  restRunner?: RestRunner | null;
  /** Applied when this floor's elite/boss combat starts; dropped if the floor ends first. */
  pendingBarterBuffs?: Id[];
  /** Later Rest rooms on this depth offer no barter. */
  barterUsedDepth?: number | null;
  lastRoomDrops: { itemIds: Id[]; artifactIds: Id[]; abilityIds: Id[] } | null;
  /** Drives the "return" text of merchant/wandering-hermit/gambling-den. */
  metNarrativeNpcIds: Id[];
  /** "declined" covers leaving before any round was played. */
  lastGamblingDenOutcome?: "won" | "lost" | "declined";
  /** Never decrease, except `guardianFightsSkipped`, which resets to 0 once its forced encounter is entered. */
  narrativeCounters: {
    guardianFightsSkipped: number;
    artifactsSacrificed: number;
    altarPaymentsCount: number;
    /** Forced guardian encounters entered; never resets, unlike `guardianFightsSkipped`. */
    guardianGrudgeFiredCount: number;
    /** Resolved `freeTake` events. */
    freeRewardsTakenCount: number;
  };
  /** Set once an event room is cleared; the party leaves the room only after it is answered or left. */
  pendingEventExit: { eventId: Id; withReflection: boolean } | null;
  eventReflectionStances: Partial<Record<Id, ReflectionStance>>;
  /** Events resolved from `LORE_EXPOSURE_EVENT_IDS`; never decreases. */
  loreExposureCount: number;
  /** Set on rest-room entry when a new tier exceeds the highest answered one; skipped while `pendingEventExit` is set. */
  pendingCampReflectionTier: 1 | 2 | 3 | 4 | null;
  /** The omen picked on a milestone-floor boss victory; cleared by `Game.dismissFloorMilestoneMessage()`. */
  pendingFloorMilestoneOmenId?: Id | null;
  /** In order; keeps an omen from repeating and lets one held back to its `maxFloor` show there. */
  shownFloorMilestoneIds: Id[];
  /** The journal line being argued over; the fragment that opened it, if any. Replaces that room's event reflection. */
  pendingJournal: { lineId: Id; fragmentId: Id | null; voices?: JournalVoiceAssignment[]; showFragment?: boolean } | null;
  /** Fragments a room clear or omen turned up, waiting on the party to look or move on; `characterId` noticed them. */
  pendingJournalFind: { fragmentIds: Id[]; characterId: Id | null } | null;
  /** Lines that became choosable while another was on screen; drained one per room clear or floor clear. */
  journalQueue: { lineId: Id; fragmentId: Id | null; showFragment?: boolean }[];
  /** Readings each line has already offered this run; a scene never offers one twice in a run. */
  journalOffered: Record<Id, Id[]>;
  /** Fragments seen this run, whether or not the slot already held them. */
  journalFragmentsSeen: Id[];
  /** Resolutions per event id this run, for `repeatInRun` fragment sources. */
  journalEventVisits: Record<Id, number>;
  /** Lines left unwritten this run; offered again only when a fragment for them arrives. */
  journalLeftBlank: Id[];
  /** The event room whose clear already granted its fragments, so later actions in it don't grant again. */
  journalHandledRoomId: Id | null;
  /** The dropped journal being read on arrival at its floor; `merged` is the readings it brought, newest hand winning per line. */
  pendingJournalPickup: { steps: JournalMergeStep[]; step: number; merged: Record<Id, JournalLineState>; classIds: Id[] } | null;
  /** This run arrived at the dropped journal's floor, so dying later doesn't drift it. */
  journalPickupReached: boolean;
  /** Echo ids shown this run; each shows once per run. */
  journalEchoesFired: Id[];
  /** The echoes the ending showed, for the Last page. */
  journalEndingEchoIds: Id[];
  campReflectionChoices: Partial<Record<1 | 2 | 3 | 4, number>>;
  /** Set once an event's defining choice resolves; most get the generic "resolved" from `closeEvent()`. */
  eventOutcomes: Partial<Record<Id, string>>;
  /** `onceLifetime` events already fired, plus every `removedOnFounderVictory` id once the founder falls; excluded from future rolls. */
  firedOnceEventIds: Id[];
  /** 1 per Boss kill; spent only in this run's death flow. */
  runStardust: number;
  /** Set at a party wipe when a non-common ability was lost; walks through reclaiming each entry. */
  pendingAbilityBuyback?: { entries: { characterId: Id; lostAbilityId: Id; rarity: Exclude<ArtifactRarity, "common"> }[]; resolvedIndex: number } | null;
  abilityDeathResults?: { characterId: Id; lostAbilityId: Id; outcome: "reclaimed" | "lost" }[] | null;
}
