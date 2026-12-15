import { randomUUID } from "node:crypto";
import type { CombatantRef, CombatState, CommandOrder, DroppedJournal, GameState, PartyStateSnapshot, SkillTarget, Id, Monster, Summon, ArtifactRarity, SlotJournal, ReflectionOutcome } from "../types";
import { CLASSES, getClass } from "../data/classes";
import { createFloor } from "../data/floor";
import {
  ENDING_CHECKPOINT_FLOOR_DEPTH,
  endingCheckpointMode,
  hasLeaveEscapeArtifactEquipped,
  FOUNDER_FLOOR_DEPTH,
  FOUNDER_VICTORY_REMOVED_EVENT_IDS,
} from "../data/endings";
import { FINAL_BOSS_ARCHETYPE, spawnMonster } from "../data/monsters";
import { leaveForm } from "./forms";
import { createCharacter, applyPartyExp, resolveArtifactEquip, discardPendingArtifact, grantArtifact, recomputeAllPartyStats, type PartyActionError } from "./party";
import { restEatDrink, restEatDrinkSatiety, restChat, restPray, chatFaith, adjustFaith, campAction, drainSatiety, drainFaithOnFirstEntry, addItem, SATIETY_DRAIN_COMBAT } from "./survival";
import { Rng, derivedRng } from "./rng";
import {
  type EngineContext,
  autoResolveTargets,
  queueAction,
  queueItemAction,
  queueCommand,
  allLivingCharactersHaveQueuedActions,
  holdChannel,
  breakChannel,
  resolveRound,
  startCombat,
  type QueueActionError,
  livingTargetableMonsterRefs,
  livingCharacterRefs,
  livingPlayerCastTargetRefs,
  snapshotCombatants,
  tagLogRange,
  tagPartySnapshotRange,
  dismissSummonsAtCombatEnd,
  clearCombatResources,
} from "./combat";
import { templeGiveBlood, templeAskBoon, templeLeave } from "./temple";
import { captureChoiceNarration, resolveChoiceNarration } from "./choiceNarration";
import { getRoom, moveToRoom, connectedRooms } from "./dungeon";
import { CAMP_KIT_ITEM_ID, rollItemDrop } from "../data/items";
import { rollArtifact } from "../data/artifacts";
import { ABILITIES, rollAbility, getAbility } from "../data/abilities";
import { rollCoinDrop } from "../data/currency";
import { totalExpBoostPercent } from "./artifacts";
import { loadProfile, saveProfile, unlockAbility, lockAbility, addRetiredCharacter, markRetiredCharacterEventShown } from "./profile";
import { expireStatusEffect, isHelpfulStatusEffect } from "./resolver";
import { getStatusEffect } from "../data/statusEffects";
import { getEvent, RETIRED_CHARACTER_EVENT_IDS } from "../data/events";
import { t } from "../data/strings";
import { FLOOR_MILESTONE_INTERVAL, pickFloorMilestoneOmen } from "../data/floorMilestones";
import { BALANCE } from "../data/balanceConfig";
import { openChest } from "./events/openChest";
import { runnerBuy, runnerRefresh, runnerSell } from "./events/runner";
import { runnerBarter } from "./events/barter";
import { answerGatekeeper, applyBlessing, countBlessedRoom } from "./events/gatekeeper";
import { merchantPurchase, merchantRefresh, merchantLeave, MERCHANT_PRICE_COINS } from "./events/merchant";
import { bloodAltarPay, bloodAltarLeave, BLOOD_ALTAR_HP_PERCENT } from "./events/bloodAltar";
import { cursedShrineDecide } from "./events/cursedShrine";
import { twinAltarsChoose } from "./events/twinAltars";
import { sacrifice, sacrificeLeave } from "./events/sacrifice";
import { gamblingDenEnter, gamblingDenContinue, gamblingDenStop, gamblingDenLeave } from "./events/gamblingDen";
import { hermitExchangeFortune, hermitLeave } from "./events/hermit";
import { guardianFightEnter, guardianFightSkip } from "./events/guardianFight";
import { collapsedFloorAttempt, collapsedFloorLeave, COLLAPSED_FLOOR_HP_PERCENT } from "./events/collapsedFloor";
import { armEventExit } from "./events/shared";
import { applyReflectionEffects, resolveOutcome, shownOptions } from "./reflection";
import { campReflectionContent } from "../data/loreExposure";
import { applyMergeChoice, buildMergeSteps, drainAtFloorClear, driftDropped, endingEchoes, eventEcho, finishMerge, findOpensScene, grantFragments, type JournalTrigger, lookAtFind, mergedHands, passFind, recordEcho, resolveDeduction, showsBaseText, tearOut } from "./journal";

export { MERCHANT_PRICE_COINS, BLOOD_ALTAR_HP_PERCENT, COLLAPSED_FLOOR_HP_PERCENT };

export class Game {
  readonly ctx: EngineContext;
  readonly state: GameState;

  public currentSaveSlot: Id | null = null;
  public memoryUnlocked = false;
  public memoryIntroShown = false;
  /** The slot's journal, kept here and written back to the profile on every change; a run with no slot keeps it only in memory. */
  public journal: SlotJournal;
  /** Fragments copied without opening a scene, with who noticed them; the UI shows them once. */
  private journalNotice: { fragmentIds: Id[]; characterId: Id | null } | null = null;
  /** The slot's run count when this run began; journal entries and echoes are stamped with it. */
  readonly runNumber: number;
  /** The slot's dropped journal, kept in step with the profile so screens don't read the file to show it. */
  private dropped: DroppedJournal | null;
  /** Archetypes the slot has fought, kept in step with the profile; the bestiary lists them. */
  public seenMonsterIds: Id[];
  private readonly playTimeBaseSec: number;
  private readonly sessionStart = Date.now();

  constructor(
    seed = Date.now(),
    classIds?: Id[],
    restore?: { state: GameState; monsters: Monster[]; summons: Summon[]; rngState: number; playTimeSec: number },
    abilityIds?: (Id | null)[],
    /** Holds floor 1's entry ambush until `enterDungeon()`. */
    withGatekeeper = false,
    /** Read before the run starts: the slot's profile decides the opening event pool. */
    saveSlot: Id | null = null
  ) {
    this.currentSaveSlot = saveSlot;
    const profile = loadProfile(saveSlot);
    this.memoryUnlocked = profile.memoryUnlocked;
    this.memoryIntroShown = profile.memoryIntroShown;
    this.journal = profile.journal;
    this.dropped = profile.droppedJournal;
    this.seenMonsterIds = profile.seenMonsterIds;
    this.runNumber = profile.runCount;
    this.playTimeBaseSec = restore?.playTimeSec ?? 0;
    const rng = new Rng(seed);
    if (restore) {
      rng.setState(restore.rngState);
      this.ctx = { party: restore.state.party, monsters: restore.monsters, summons: restore.summons, rng, inventory: restore.state.inventory };
      this.state = restore.state;
      this.noteSeenMonsters();
      return;
    }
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
    this.ctx = { party, monsters, summons: [], rng, inventory };
    // Whether a retiredCharacterEvent can roll this run is encoded only by whether its id starts in firedOnceEventIds.
    const retiredCharacter = profile.retiredCharacters.at(-1);
    const retiredCharacterEventEligible = retiredCharacter !== undefined && !profile.shownRetiredCharacterEvent;
    this.state = {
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
      pendingArtifactDecision: null,
      secondJackpotArtifactId: null,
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
    recomputeAllPartyStats(this.state);
    for (const character of this.state.party) {
      character.hp = character.maxHp;
      character.mp = character.maxMp;
    }
    if (!withGatekeeper && !this.startJournalPickup()) this.checkEntryRoomAmbush();
  }

  /** Read before an event action: whether the room is showing its own text, which some journal fragments need. */
  private eventBaseTextShown(): boolean {
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    return room.rolledEventId ? showsBaseText(this.state, room, getEvent(room.rolledEventId)) : false;
  }

  /** Once an event room is cleared: find its journal fragments, then the exit scene, whose reflection a find that would open a scene replaces. */
  private afterEventAction(baseTextShown: boolean): void {
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    let journalFind = false;
    if (room.cleared && room.rolledEventId && this.state.journalHandledRoomId !== room.id) {
      this.state.journalHandledRoomId = room.id;
      journalFind = this.grantJournalFind({ kind: "eventResolved", eventId: room.rolledEventId, outcome: this.state.eventOutcomes[room.rolledEventId], baseTextShown });
    }
    armEventExit(this.state, this.ctx, journalFind);
  }

  private choiceAction<T extends PartyActionError | null | void>(caseKey: string, run: () => T, blocked: T, selection: { characterId?: Id; donorIds?: readonly Id[] } = {}, event = false, source: "event" | "temple" = "event"): T {
    if (this.state.pendingChoiceNarration || this.state.pendingArtifactDecision) return blocked;
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    const before = room.type === source ? captureChoiceNarration(this.state) : null;
    const baseTextShown = event ? this.eventBaseTextShown() : false;
    const result = run();
    if (event) this.afterEventAction(baseTextShown);
    if (before?.source === source && !result && Object.keys(before.cases).some((key) => key === caseKey || key.startsWith(`${caseKey}.`))) {
      this.state.pendingChoiceNarration = resolveChoiceNarration(before, this.state, caseKey, selection);
    }
    return result;
  }

  acknowledgeChoiceNarration(): void {
    if (!this.state.pendingChoiceNarration) return;
    const narration = this.state.pendingChoiceNarration;
    this.state.pendingChoiceNarration = null;
    if (narration.source === "event" && this.state.pendingEventExit?.eventId === narration.sourceId && this.state.pendingEventExit.withReflection === false) this.state.pendingEventExit = null;
  }

  private choiceError(): PartyActionError {
    return { reason: t(this.state.pendingChoiceNarration ? "errors.pendingChoiceNarration" : "errors.pendingArtifactDecision") };
  }

  /** Holds the trigger's fragments as a find only when looking would open a scene; otherwise copies them straight in. */
  private grantJournalFind(trigger: JournalTrigger): boolean {
    grantFragments(trigger, this.state);
    if (findOpensScene(this.journal, this.state)) return true;
    this.resolveJournalFind(true);
    return false;
  }

  /** Looks at the pending find, or moves on from it. Returns the fragments looked at that opened no scene. */
  resolveJournalFind(look: boolean): Id[] {
    if (!this.state.pendingJournalFind) return [];
    if (!look) {
      passFind(this.state);
      return [];
    }
    const characterId = this.state.pendingJournalFind.characterId;
    const unshown = lookAtFind(this.journal, this.state, this.runNumber);
    if (unshown.length > 0) {
      this.journalNotice = { fragmentIds: [...(this.journalNotice?.fragmentIds ?? []), ...unshown], characterId: this.journalNotice?.characterId ?? characterId };
    }
    this.saveJournal();
    return unshown;
  }

  private saveJournal(): void {
    if (!this.currentSaveSlot) return;
    const profile = loadProfile(this.currentSaveSlot);
    profile.journal = this.journal;
    saveProfile(this.currentSaveSlot, profile);
  }

  private tearOutJournal(): void {
    const profile = loadProfile(this.currentSaveSlot);
    const lying = this.state.journalPickupReached ? profile.droppedJournal : driftDropped(profile.droppedJournal);
    profile.droppedJournal = tearOut(this.journal, lying, this.state.party, this.runNumber, this.state.floor.depth);
    this.dropped = profile.droppedJournal;
    profile.journal = this.journal;
    saveProfile(this.currentSaveSlot, profile);
  }

  /** Writes the chosen option of the open journal scene. */
  resolveJournalDeduction(optionIndex: number): PartyActionError | null {
    if (!resolveDeduction(optionIndex, this.journal, this.state, this.runNumber)) return { reason: t("errors.noJournalScene") };
    this.saveJournal();
    return null;
  }

  /** The viewer is offered once the slot holds a written line. */
  hasJournalEntries(): boolean {
    return Object.values(this.journal.lines).some((e) => e.directionId || e.split);
  }

  /** Adds every monster of the current fight to the slot's bestiary; writes the profile only when one is new. */
  noteSeenMonsters(): void {
    const combat = this.state.combat;
    if (!combat) return;
    const fresh: Id[] = [];
    for (const c of combat.combatants) {
      if (c.ref.kind !== "monster") continue;
      const monster = this.ctx.monsters.find((m) => m.id === c.ref.id);
      if (monster && !this.seenMonsterIds.includes(monster.archetypeId) && !fresh.includes(monster.archetypeId)) fresh.push(monster.archetypeId);
    }
    if (fresh.length === 0) return;
    this.seenMonsterIds = [...this.seenMonsterIds, ...fresh];
    const profile = loadProfile(this.currentSaveSlot);
    profile.seenMonsterIds = this.seenMonsterIds;
    saveProfile(this.currentSaveSlot, profile);
  }

  /** The torn-out readings still lying somewhere in the dungeon, for the viewer. */
  droppedJournal(): DroppedJournal | null {
    return this.dropped;
  }

  journalNoticeView(): { fragmentIds: Id[]; characterId: Id | null } | null {
    return this.journalNotice;
  }

  /** Closes the notice and returns the fragments it showed. */
  dismissJournalNotice(): Id[] {
    const ids = this.journalNotice?.fragmentIds ?? [];
    this.journalNotice = null;
    return ids;
  }

  playTimeSec(): number {
    return this.playTimeBaseSec + Math.floor((Date.now() - this.sessionStart) / 1000);
  }

  private checkEntryRoomAmbush(): void {
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    const hasLiving = room.monsterIds.some((id) => (this.ctx.monsters.find((m) => m.id === id)?.hp ?? 0) > 0);
    if (hasLiving && !room.cleared) {
      this.state.combat = startCombat(room.id, room.monsterIds, this.ctx, room.type === "boss");
      this.noteSeenMonsters();
      applyBlessing(this.state, this.ctx, room.id);
      this.state.message = t("dungeon.ambush", { room: room.name });
    }
  }

  answerGatekeeper(answer: "paid" | "refused"): PartyActionError | null {
    if (!this.state.pendingGatekeeper || this.state.gatekeeperAnswer !== null) return null;
    return answerGatekeeper(this.state, answer);
  }

  enterDungeon(): void {
    if (!this.state.pendingGatekeeper || this.state.gatekeeperAnswer === null) return;
    this.state.pendingGatekeeper = false;
    const entry = getRoom(this.state.floor, this.state.currentRoomId);
    countBlessedRoom(this.state, entry);
    this.state.message = t("game.enteredRoom", { room: entry.name });
    if (this.startJournalPickup()) return;
    this.checkEntryRoomAmbush();
  }

  connectedRoomChoices() {
    return connectedRooms(this.state.floor, this.state.currentRoomId);
  }

  move(targetRoomId: string): void {
    if (this.state.combat && this.state.combat.phase !== "over") {
      this.state.message = t("errors.combatInProgress");
      return;
    }
    moveToRoom(this.state, targetRoomId, this.ctx);
    this.noteSeenMonsters();
    this.pickEventEcho();
    this.postMoveCheck();
  }

  /** Picked once per event visit, on entry, so re-renders keep the same echo. */
  private pickEventEcho(): void {
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    if (room.type !== "event" || room.cleared || !room.rolledEventId || room.journalEchoId !== undefined) return;
    const echo = eventEcho(room.rolledEventId, this.journal, this.state);
    room.journalEchoId = echo?.id ?? null;
    if (!echo) return;
    recordEcho(echo, this.journal, this.state, this.runNumber);
    this.saveJournal();
  }

  /** On arrival at the dropped journal's floor: opens the merge, which holds the entry ambush until it is done. */
  private startJournalPickup(): boolean {
    if (this.state.journalPickupReached || this.state.pendingFounderDialogue) return false;
    const dropped = this.dropped;
    if (!dropped || dropped.depth !== this.state.floor.depth) return false;
    this.state.journalPickupReached = true;
    const merged = mergedHands(dropped);
    const hands = [...dropped.hands].sort((a, b) => a.run - b.run);
    const steps = buildMergeSteps(merged, this.journal, this.state);
    this.state.pendingJournalPickup = { steps, step: 0, merged, classIds: [hands[0]!.classIds[0]!, hands.at(-1)!.classIds.at(-1)!] };
    this.saveJournal();
    return true;
  }

  /** Answers the current merge screen; the last one empties the dropped journal and runs the entry ambush check it held back. */
  resolveJournalPickup(choice: number): PartyActionError | null {
    const pickup = this.state.pendingJournalPickup;
    const step = pickup?.steps[pickup.step];
    if (!pickup || !step) return { reason: t("errors.noJournalScene") };
    const choices = step.kind === "copyPage" ? 2 : step.kind === "conflict" ? 3 : 1;
    if (!Number.isInteger(choice) || choice < 0 || choice >= choices) return { reason: t("errors.noJournalScene") };
    applyMergeChoice(step, choice, pickup.merged, this.journal, this.state);
    pickup.step += 1;
    if (pickup.step < pickup.steps.length) {
      this.saveJournal();
      return null;
    }
    finishMerge(pickup.merged, this.journal, this.state);
    this.state.pendingJournalPickup = null;
    const profile = loadProfile(this.currentSaveSlot);
    profile.droppedJournal = null;
    this.dropped = null;
    profile.journal = this.journal;
    saveProfile(this.currentSaveSlot, profile);
    this.checkEntryRoomAmbush();
    return null;
  }

  private postMoveCheck(): void {
    if (this.state.party.every((c) => !c.isAlive)) {
      this.triggerDefeat();
    }
  }

  /** Defeat needs this too: the UI checks `gameOver` first, so `clearFinishedCombat` never runs on a wipe. */
  private endCombat(): void {
    if (!this.state.combat) return;
    dismissSummonsAtCombatEnd(this.ctx);
    clearCombatResources(this.ctx);
    this.state.combat = null;
  }

  private triggerDefeat(): void {
    if (this.state.gameOver !== null) return;
    this.endCombat();
    this.state.gameOver = "defeat";
    this.runAbilityDeathFlow();
    this.tearOutJournal();
  }

  /** With nothing lost, `abilityDeathResults` is `[]` rather than null so the results screen renders at once. */
  private runAbilityDeathFlow(): void {
    const profile = loadProfile(this.currentSaveSlot);
    const lostSet: { characterId: Id; lostAbilityId: Id; rarity: Exclude<ArtifactRarity, "common"> }[] = [];
    for (const character of this.state.party) {
      const abilityId = character.equippedAbilityId;
      if (!abilityId) continue;
      const ability = getAbility(abilityId);
      if (ability.rarity === "common") continue;
      lockAbility(profile, abilityId);
      lostSet.push({ characterId: character.id, lostAbilityId: abilityId, rarity: ability.rarity });
    }
    saveProfile(this.currentSaveSlot, profile);
    this.state.pendingAbilityBuyback = lostSet.length > 0 ? { entries: lostSet, resolvedIndex: 0 } : null;
    this.state.abilityDeathResults = lostSet.length > 0 ? null : [];
  }

  resolveAbilityBuyback(action: "reclaim" | "skip"): PartyActionError | null {
    const pending = this.state.pendingAbilityBuyback;
    const entry = pending?.entries[pending.resolvedIndex];
    if (!pending || !entry) return { reason: t("errors.noPendingAbilityBuyback") };

    if (action === "reclaim") {
      const cost = BALANCE.abilities.stardustCostByRarity[entry.rarity];
      if (this.state.runStardust < cost) return { reason: t("errors.notEnoughStardust") };
      this.state.runStardust -= cost;
      const profile = loadProfile(this.currentSaveSlot);
      unlockAbility(profile, entry.lostAbilityId);
      saveProfile(this.currentSaveSlot, profile);
      this.pushAbilityDeathResult(entry.characterId, entry.lostAbilityId, "reclaimed");
    } else {
      this.pushAbilityDeathResult(entry.characterId, entry.lostAbilityId, "lost");
    }

    pending.resolvedIndex += 1;
    if (pending.resolvedIndex >= pending.entries.length) this.state.pendingAbilityBuyback = null;
    return null;
  }

  private pushAbilityDeathResult(characterId: Id, lostAbilityId: Id, outcome: "reclaimed" | "lost"): void {
    if (!this.state.abilityDeathResults) this.state.abilityDeathResults = [];
    this.state.abilityDeathResults.push({ characterId, lostAbilityId, outcome });
  }

  restAction(choice: "eat" | "chat" | "pray" | "leave"): void {
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    if (room.type !== "rest" || room.cleared) return;
    if (choice === "leave") {
      if (!room.rested) this.state.message = t("game.restSkip");
      room.cleared = true;
      this.state.restRunner = null;
      return;
    }
    if (room.rested) return;
    if (choice === "eat") {
      for (const c of this.state.party) restEatDrink(c);
      restEatDrinkSatiety(this.state);
      recomputeAllPartyStats(this.state);
      this.state.message = t("game.restEat");
    } else if (choice === "chat") {
      const faith = chatFaith(this.state.party);
      for (const c of this.state.party) restChat(c);
      if (faith > 0) adjustFaith(this.state, faith);
      this.state.message = t("game.restChat");
    } else {
      restPray(this.state);
      this.state.message = t("game.restPray");
    }
    room.rested = true;
  }

  runnerBuy(offerIndex: number): PartyActionError | null {
    return runnerBuy(this.state, offerIndex);
  }

  runnerRefresh(): PartyActionError | null {
    return runnerRefresh(this.state, this.ctx);
  }

  runnerSell(itemId: Id): PartyActionError | null {
    return runnerSell(this.state, itemId);
  }

  runnerBarter(offerIndex: number): PartyActionError | null {
    return runnerBarter(this.state, offerIndex);
  }

  dismissRunnerNotice(): void {
    if (this.state.restRunner) this.state.restRunner.noticeShown = true;
  }

  /** Returns to the rest menu; the rest action and the runner stay available. */
  leaveRunner(): void {
    this.state.message = t("game.leftRunner");
  }

  camp(): PartyActionError | null {
    const err = campAction(this.state);
    if (err) return err;
    recomputeAllPartyStats(this.state);
    return null;
  }

  templeGiveBlood(donorIds: readonly Id[]): PartyActionError | null {
    return this.choiceAction("giveBlood", () => templeGiveBlood(this.state, donorIds), this.choiceError(), { donorIds }, false, "temple");
  }

  templeAskBoon(): PartyActionError | null {
    return this.choiceAction("boon", () => templeAskBoon(this.state), this.choiceError(), {}, false, "temple");
  }

  templeLeave(): void {
    this.choiceAction("leave", () => templeLeave(this.state), undefined, {}, false, "temple");
  }

  autoTargets(target: SkillTarget, actor: CombatantRef): CombatantRef[] | null {
    if (!this.state.combat) return null;
    return autoResolveTargets(target, actor, this.state.combat, this.ctx);
  }

  livingEnemyRefs(): CombatantRef[] {
    if (!this.state.combat) return [];
    return livingTargetableMonsterRefs(this.state.combat, this.ctx);
  }

  livingAllyRefs(): CombatantRef[] {
    if (!this.state.combat) return [];
    return livingPlayerCastTargetRefs(this.state.combat, this.ctx);
  }

  /** Characters only: summons act via AI and never get a queued action. */
  livingCharactersNeedingAction(): CombatantRef[] {
    if (!this.state.combat) return [];
    return livingCharacterRefs(this.state.combat, this.ctx);
  }

  /** Keeps a channeling character channeling this round (`holdChannel`). */
  holdChannel(actorRef: CombatantRef): void {
    if (this.state.combat) holdChannel(this.state.combat, actorRef);
  }

  /** Ends a character's channel now, so it can act this round (`breakChannel`). */
  breakChannel(actorRef: CombatantRef): void {
    const character = this.state.party.find((c) => c.id === actorRef.id);
    if (this.state.combat && character) breakChannel(character, this.state.combat, this.ctx, this.state.combat.log);
  }

  queue(actorRef: CombatantRef, skillId: string, targets: CombatantRef[], options?: { upgraded?: boolean; formId?: Id; summonCastId?: Id }): QueueActionError | null {
    if (!this.state.combat) return { reason: t("errors.notInCombat") };
    return queueAction(this.state.combat, actorRef, skillId, targets, this.ctx, options);
  }

  queueCommand(actorRef: CombatantRef, skillId: string, order: CommandOrder, targets: CombatantRef[]): QueueActionError | null {
    if (!this.state.combat) return { reason: t("errors.notInCombat") };
    return queueCommand(this.state.combat, actorRef, skillId, order, targets, this.ctx);
  }

  queueItem(actorRef: CombatantRef, itemId: Id, targets: CombatantRef[]): QueueActionError | null {
    if (!this.state.combat) return { reason: t("errors.notInCombat") };
    return queueItemAction(this.state.combat, actorRef, itemId, targets, this.ctx);
  }

  readyToResolve(): boolean {
    if (!this.state.combat) return false;
    return allLivingCharactersHaveQueuedActions(this.state.combat, this.ctx);
  }

  resolveArtifactEquip(characterId: Id, replaceArtifactId?: Id): PartyActionError | null {
    return resolveArtifactEquip(this.state, characterId, replaceArtifactId);
  }

  discardPendingArtifact(): PartyActionError | null {
    return discardPendingArtifact(this.state);
  }

  openChest(): PartyActionError | null {
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    const caseKey = room.rolledEventId && getEvent(room.rolledEventId).narration?.moveOn ? "moveOn" : "take";
    return this.choiceAction(caseKey, () => {
      const eventId = getRoom(this.state.floor, this.state.currentRoomId).rolledEventId;
      const err = openChest(this.state, this.ctx);
      if (!err && eventId && getEvent(eventId).retiredCharacterEvent) markRetiredCharacterEventShown(this.currentSaveSlot);
      return err;
    }, this.choiceError(), {}, true);
  }

  merchantPurchase(offerIndex: number): PartyActionError | null {
    return this.choiceAction("purchase", () => merchantPurchase(this.state, offerIndex), this.choiceError(), {}, true);
  }

  merchantRefresh(): PartyActionError | null {
    return this.choiceAction("refresh", () => merchantRefresh(this.state, this.ctx), this.choiceError());
  }

  merchantLeave(): void {
    this.choiceAction("leave", () => merchantLeave(this.state), undefined, {}, true);
  }

  bloodAltarPay(characterId: Id): PartyActionError | null {
    return this.choiceAction("pay", () => bloodAltarPay(this.state, this.ctx, characterId), this.choiceError(), { characterId }, true);
  }

  bloodAltarLeave(): void {
    this.choiceAction("leave", () => bloodAltarLeave(this.state), undefined, {}, true);
  }

  cursedShrineDecide(accept: boolean): PartyActionError | null {
    return this.choiceAction(accept ? "accept" : "decline", () => cursedShrineDecide(this.state, accept), this.choiceError(), {}, true);
  }

  twinAltarsChoose(offerIndex: 0 | 1): PartyActionError | null {
    return this.choiceAction(offerIndex === 0 ? "chooseFirst" : "chooseSecond", () => twinAltarsChoose(this.state, offerIndex), this.choiceError(), {}, true);
  }

  sacrifice(sacrificeArtifactId: Id): PartyActionError | null {
    return this.choiceAction("sacrifice", () => {
      const result = sacrifice(this.state, this.ctx, sacrificeArtifactId);
      const room = getRoom(this.state.floor, this.state.currentRoomId);
      if (!result) room.eventSacrificesThisVisit = (room.eventSacrificesThisVisit ?? 0) + 1;
      return result;
    }, this.choiceError(), {}, true);
  }

  sacrificeLeave(): void {
    this.choiceAction("leave", () => sacrificeLeave(this.state), undefined, {}, true);
  }

  gamblingDenEnter(): PartyActionError | null {
    return this.choiceAction("enter", () => gamblingDenEnter(this.state, this.ctx), this.choiceError(), {}, true);
  }

  gamblingDenContinue(): PartyActionError | null {
    return this.choiceAction("continue", () => gamblingDenContinue(this.state, this.ctx), this.choiceError(), {}, true);
  }

  gamblingDenStop(): PartyActionError | null {
    return this.choiceAction("stop", () => gamblingDenStop(this.state), this.choiceError(), {}, true);
  }

  gamblingDenLeave(): void {
    this.choiceAction("leave", () => gamblingDenLeave(this.state), undefined, {}, true);
  }

  hermitExchangeFortune(artifactId: Id): PartyActionError | null {
    return this.choiceAction("exchange", () => hermitExchangeFortune(this.state, this.ctx, artifactId), this.choiceError(), {}, true);
  }

  hermitLeave(): void {
    this.choiceAction("leave", () => hermitLeave(this.state), undefined, {}, true);
  }

  collapsedFloorAttempt(characterId: Id): PartyActionError | null {
    return this.choiceAction("rescue", () => collapsedFloorAttempt(this.state, this.ctx, characterId), this.choiceError(), { characterId }, true);
  }

  collapsedFloorLeave(): void {
    this.choiceAction("leave", () => collapsedFloorLeave(this.state), undefined, {}, true);
  }

  enterGuardianFight(): PartyActionError | null {
    return this.choiceAction("fight", () => {
      const error = guardianFightEnter(this.state, this.ctx);
      this.noteSeenMonsters();
      return error;
    }, this.choiceError());
  }

  skipGuardianFight(): PartyActionError | null {
    return this.choiceAction("leave", () => guardianFightSkip(this.state), this.choiceError(), {}, true);
  }

  /** `index` is into the answers `shownOptions` returns for the pending event's reflection; returns the outcome that was rolled. */
  pickReflectionAnswer(index: number): ReflectionOutcome | null {
    const pending = this.state.pendingEventExit;
    const reflection = pending?.withReflection ? getEvent(pending.eventId).reflection : undefined;
    const option = reflection && shownOptions(this.state, reflection.options)[index];
    if (!pending || !option) return null;
    this.state.eventReflectionStances[pending.eventId] = option.stance;
    const outcome = resolveOutcome(this.state, this.ctx, option);
    applyReflectionEffects(this.state, outcome.effects);
    this.state.pendingEventExit = null;
    return outcome;
  }

  /** Leaves the cleared event room without a word: no effect, and no stance recorded. */
  leaveEventRoom(): void {
    this.state.pendingEventExit = null;
  }

  /** `index` is into the pending tier's shown answers. Tier 4 writes the synthetic tag the-wanderer/wandering-hermit's crossEventVariants read. */
  pickCampReflectionChoice(index: number): ReflectionOutcome | null {
    const tier = this.state.pendingCampReflectionTier;
    const option = tier !== null ? shownOptions(this.state, campReflectionContent(tier).options)[index] : undefined;
    if (tier === null || !option) return null;
    const outcome = resolveOutcome(this.state, this.ctx, option);
    applyReflectionEffects(this.state, outcome.effects);
    this.state.campReflectionChoices[tier] = index;
    this.state.pendingCampReflectionTier = null;
    if (tier === 4) this.state.eventOutcomes["camp-reflection"] = "unaware";
    return outcome;
  }

  private partySnapshot(): PartyStateSnapshot {
    const { coins, partyExp, satiety, combat } = this.state;
    return { coins, partyExp, satiety, ...(combat?.partyResource ? { partyResource: combat.partyResource.value } : {}) };
  }

  resolve(): void {
    if (!this.state.combat) return;
    // Coins/EXP/satiety only change in `grantVictoryRewards`, so this is the reveal's baseline for the whole round.
    this.state.combat.roundStartPartySnapshot = this.partySnapshot();
    resolveRound(this.state.combat, this.ctx, this.state.floor.depth, this.state.satiety, this.state.faith);
    // A round can summon monsters the fight did not start with.
    this.noteSeenMonsters();
    if (this.state.combat.phase === "over") {
      if (this.state.combat.outcome === "victory") {
        this.grantVictoryRewards(this.state.combat);
      } else if (this.state.combat.outcome === "defeat") {
        this.triggerDefeat();
      }
    }
    this.postMoveCheck();
  }

  /** A won fight's aftermath: buffs end, satiety drains, then EXP, drops, coins and the event or journal follow-ups, all logged as one block. */
  private grantVictoryRewards(combat: CombatState): void {
    const room = getRoom(this.state.floor, combat.roomId);
    room.cleared = true;
    // Its own stream, so what a room drops does not depend on how its fight was played.
    const rewardRng = derivedRng(this.state.runSeed, "rewards", this.state.floor.depth, room.id);
    const rewardBlockStart = combat.log.length;
    // Buffs don't carry past a cleared room — debuffs do, and keep ticking down into the next fight.
    for (const c of this.state.party) {
      if (!c.isAlive) continue;
      leaveForm(c, combat.log);
      for (const active of [...c.activeStatusEffects]) {
        if (isHelpfulStatusEffect(getStatusEffect(active.statusEffectId))) {
          expireStatusEffect(c, active, { log: combat.log });
        }
      }
    }
    drainSatiety(this.state, SATIETY_DRAIN_COMBAT, combat.log);
    recomputeAllPartyStats(this.state);
    const baseExpGained = room.monsterIds.reduce((sum, id) => sum + (this.ctx.monsters.find((m) => m.id === id)?.expReward ?? 0), 0);
    const expGained = Math.round(baseExpGained * (1 + totalExpBoostPercent(this.state.party) / 100));
    const levelBefore = this.state.party[0]?.level ?? 1;
    applyPartyExp(this.state, expGained);
    combat.log.push({ text: t("game.expGained", { amount: expGained }), kind: "info" });
    const levelAfter = this.state.party[0]?.level ?? levelBefore;
    if (levelAfter > levelBefore) combat.log.push({ text: t("game.leveledUp", { level: levelAfter }), kind: "info" });
    const droppedItemIds: Id[] = [];
    const droppedArtifactIds: Id[] = [];
    const droppedAbilityIds: Id[] = [];
    let coinsGained = 0;
    for (const id of room.monsterIds) {
      const monster = this.ctx.monsters.find((m) => m.id === id);
      if (!monster) continue;
      coinsGained += rollCoinDrop(monster, rewardRng);
      const itemId = rollItemDrop(monster.archetypeId, rewardRng);
      if (itemId && addItem(this.state, itemId, 1) > 0) droppedItemIds.push(itemId);
      if (monster.tier === "elite" || monster.tier === "boss") {
        // Only a real Boss kill may roll boss-restricted artifacts; Collapsed Floor rolls the same table without qualifying.
        const artifactId = rollArtifact(monster.tier, rewardRng, this.state.floor.depth, monster.tier === "boss" ? "boss" : undefined);
        grantArtifact(this.state, artifactId);
        droppedArtifactIds.push(artifactId);

        const profile = loadProfile(this.currentSaveSlot);
        const abilityId = rollAbility(monster.tier, this.state.floor.depth, rewardRng, profile.unlockedAbilityIds);
        if (abilityId) {
          unlockAbility(profile, abilityId);
          saveProfile(this.currentSaveSlot, profile);
          droppedAbilityIds.push(abilityId);
        }
        if (monster.tier === "boss") {
          this.state.runStardust += 1;
          combat.log.push({ text: t("game.stardustGained"), kind: "info" });
          this.unlockMemory();
        }
      }
    }
    if (coinsGained > 0) {
      this.state.coins += coinsGained;
      combat.log.push({ text: t("game.coinsEarned", { amount: coinsGained }), kind: "info" });
    }
    if (room.type === "event" && room.rolledEventId && getEvent(room.rolledEventId).kind === "combatReward") {
      const artifactId = rollArtifact("treasureOrEvent", rewardRng, this.state.floor.depth);
      grantArtifact(this.state, artifactId);
      droppedArtifactIds.push(artifactId);
      // This win path never reaches closeEvent(), so its outcome tag and lore count are written here.
      this.state.eventOutcomes[room.rolledEventId] = "resolved";
      this.state.loreExposureCount += 1;
    }
    // Deduped: some of these ids are onceLifetime and may have fired already.
    if (room.monsterIds.some((id) => this.ctx.monsters.find((m) => m.id === id)?.archetypeId === FINAL_BOSS_ARCHETYPE.id)) {
      for (const id of FOUNDER_VICTORY_REMOVED_EVENT_IDS) {
        if (!this.state.firedOnceEventIds.includes(id)) this.state.firedOnceEventIds.push(id);
      }
    }
    this.state.lastRoomDrops =
      droppedItemIds.length > 0 || droppedArtifactIds.length > 0 || droppedAbilityIds.length > 0
        ? { itemIds: droppedItemIds, artifactIds: droppedArtifactIds, abilityIds: droppedAbilityIds }
        : null;
    // Tag the reward block like resolveRound tags its actions, so the reveal shows these values when it reaches them.
    tagLogRange(combat, rewardBlockStart, snapshotCombatants(combat, this.ctx));
    tagPartySnapshotRange(combat, rewardBlockStart, this.partySnapshot());
    // A combat event's win path never calls closeEvent(), so this is its only reflection trigger.
    this.afterEventAction(getRoom(this.state.floor, this.state.currentRoomId).chainVariant === undefined);
  }

  advanceToNextFloor(): void {
    // Depth is still the cleared floor's here. `continuedPastCheckpoint` stops this refiring on the call pickEndingChoice("continue") makes.
    if (this.state.floor.depth === ENDING_CHECKPOINT_FLOOR_DEPTH && !this.state.continuedPastCheckpoint) {
      this.state.pendingEndingCheckpoint = true;
      return;
    }
    const nextDepth = this.state.floor.depth + 1;
    for (const c of this.state.party) delete c.deathSaveUsed;
    this.state.boon = null;
    recomputeAllPartyStats(this.state);
    this.state.pendingBarterBuffs = []; // a buff bartered for this floor's elite/boss room is lost if the floor ends without it
    this.state.restRunner = null; // room ids repeat on every floor, so a leftover runner must not match a room on the next one
    this.state.journalHandledRoomId = null;
    const { floor, monsters } = createFloor(derivedRng(this.state.runSeed, "floor", nextDepth), nextDepth);
    this.ctx.monsters = monsters;
    this.state.floor = floor;
    this.state.currentRoomId = floor.entryRoomId;
    this.state.roomPath = [floor.entryRoomId];
    drainFaithOnFirstEntry(this.state, getRoom(floor, floor.entryRoomId), true);
    this.state.message = t("game.nextFloor", { depth: nextDepth });
    if (nextDepth === FOUNDER_FLOOR_DEPTH && this.state.continuedPastCheckpoint) {
      this.state.pendingFounderDialogue = true;
      return;
    }
    if (this.startJournalPickup()) return;
    this.checkEntryRoomAmbush();
  }

  pickEndingChoice(choice: "stay" | "letGo" | "leave" | "continue"): void {
    if (!this.state.pendingEndingCheckpoint) return;
    const mode = endingCheckpointMode(this.state);
    if (choice === "leave" && mode !== "leaveOnly") return;
    if (choice === "continue" && mode !== "full") return;
    if ((choice === "stay" || choice === "letGo") && mode === "leaveOnly") return;

    this.state.pendingEndingCheckpoint = false;
    if (choice === "stay") {
      this.state.gameOver = "stay";
      // Persisted at once so a later run finds it even if this save is never reopened. Party members may already be dead here.
      const living = this.state.party.filter((c) => c.isAlive);
      addRetiredCharacter(this.currentSaveSlot, this.ctx.rng.pick(living.length > 0 ? living : this.state.party).classId);
    } else if (choice === "letGo") {
      this.state.gameOver = "letGo";
    } else if (choice === "leave") {
      this.state.gameOver = hasLeaveEscapeArtifactEquipped(this.state) ? "leaveEscaped" : "leaveAmbushed";
    }
    if (this.state.gameOver) {
      const echoes = endingEchoes(this.state.gameOver, this.journal);
      for (const echo of echoes) recordEcho(echo, this.journal, this.state, this.runNumber);
      this.state.journalEndingEchoIds = echoes.map((e) => e.id);
      this.saveJournal();
    } else {
      // Set first so advanceToNextFloor's checkpoint gate doesn't refire.
      this.state.continuedPastCheckpoint = true;
      this.advanceToNextFloor();
    }
  }

  enterFounderFight(): void {
    if (!this.state.pendingFounderDialogue) return;
    this.state.pendingFounderDialogue = false;
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    room.type = "boss";
    room.cleared = false;
    const founder = spawnMonster(FINAL_BOSS_ARCHETYPE.id, this.state.floor.depth, { tier: "boss" });
    this.ctx.monsters.push(founder);
    room.monsterIds = [founder.id];
    this.state.combat = startCombat(room.id, room.monsterIds, this.ctx, true);
    this.noteSeenMonsters();
    this.state.message = t("dungeon.ambush", { room: room.name });
  }

  clearFinishedCombat(): boolean {
    if (this.state.combat?.phase !== "over") return false;
    const wasBossRoomVictory = this.state.combat.outcome === "victory" && getRoom(this.state.floor, this.state.combat.roomId).type === "boss";
    if (wasBossRoomVictory && this.state.floor.depth % FLOOR_MILESTONE_INTERVAL === 0) {
      const omen = pickFloorMilestoneOmen(this.state.floor.depth, this.state.shownFloorMilestoneIds, this.ctx.rng);
      this.state.shownFloorMilestoneIds.push(omen.id);
      this.state.pendingFloorMilestoneOmenId = omen.id;
      this.grantJournalFind({ kind: "omen", omenId: omen.id });
    }
    if (wasBossRoomVictory) {
      drainAtFloorClear(this.journal, this.state);
      this.saveJournal();
    }
    this.endCombat();
    return wasBossRoomVictory;
  }

  dismissFloorMilestoneMessage(): void {
    this.state.pendingFloorMilestoneOmenId = null;
  }

  private unlockMemory(): void {
    if (this.memoryUnlocked) return;
    this.memoryUnlocked = true;
    const profile = loadProfile(this.currentSaveSlot);
    profile.memoryUnlocked = true;
    saveProfile(this.currentSaveSlot, profile);
  }

  /** Kept in the slot profile, not the run, so quitting before it is read cannot skip it. */
  get memoryIntroPending(): boolean {
    return this.memoryUnlocked && !this.memoryIntroShown;
  }

  dismissMemoryIntro(): void {
    if (!this.memoryIntroPending) return;
    this.memoryIntroShown = true;
    const profile = loadProfile(this.currentSaveSlot);
    profile.memoryIntroShown = true;
    saveProfile(this.currentSaveSlot, profile);
  }

  /** Non-common abilities the slot holds, in catalog order. */
  memoryAbilityIds(): Id[] {
    const held = loadProfile(this.currentSaveSlot).unlockedAbilityIds;
    return ABILITIES.filter((a) => a.rarity !== "common" && held.includes(a.id)).map((a) => a.id);
  }

  className(classId: string): string {
    return getClass(classId).name;
  }
}
