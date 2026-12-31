import { saveRun } from "./save";
import { commitForge } from "./forge";
import { advanceArtifactOwnerTurn, advanceArtifactRoomRound, applyArtifactFearGain, artifactFearFrozen, artifactRoomCompletionDrain, artifactSummonMultiplier, beginArtifactEvent, dispatchArtifactEvent, endArtifactLinkForCharacter, expireArtifactRallies, expirePreparedArtifacts, initializeArtifactRoom, prepareArtifactOffense, prepareArtifactRecovery, previewArtifactPayment, splitHostileDamage, takeArtifactRally } from "./artifactRuntime";
import { activePostBoss, beginPostBoss, continueAfterPostBossCamp, nextPostBossStage } from "./postBoss";
import type { ArtifactEvent, Character, ForgeRequest, CombatantRef, CommandOrder, AbilityMemory, DroppedJournal, GameState, SkillTarget, Id, Monster, Summon, SlotJournal, ReflectionOutcome, DiceCommand } from "../types";
import { getClass } from "../data/classes";
import { createFloor } from "../data/floor";
import {
  ENDING_CHECKPOINT_FLOOR_DEPTH,
  endingCheckpointMode,
  hasLeaveEscapeArtifactEquipped,
  FOUNDER_FLOOR_DEPTH,
} from "../data/endings";
import { FINAL_BOSS_ARCHETYPE, spawnMonster } from "../data/monsters";
import { resolveArtifactEquip, discardPendingArtifact, exchangeArtifact, recomputeAllPartyStats, recomputeCharacterStats, type PartyActionError } from "./party";
import { restEatDrink, restEatDrinkSatiety, restChat, restPray, chatFaith, adjustFaith, campAction, drainFaithOnFirstEntry } from "./survival";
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
  dismissSummonsAtCombatEnd,
  clearCombatResources,
} from "./combat";
import { templeGiveBlood, templeAskBoon, templeLeave } from "./temple";
import { captureChoiceNarration, resolveChoiceNarration } from "./choiceNarration";
import { applyRoomCompletionSatiety, getRoom, moveToRoom, connectedRooms } from "./dungeon";
import { changeCost, changeError, letGo, merge, settleWaiting, settleWaitingByMerge } from "./memory";
import { loadProfile, saveProfile, addRetiredCharacter, markRetiredCharacterEventShown } from "./profile";
import { getEvent } from "../data/events";
import { t } from "../data/strings";
import { FLOOR_MILESTONE_INTERVAL, pickFloorMilestoneOmen } from "../data/floorMilestones";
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
import { guardPairEnter, guardPairLeave } from "./events/guardPair";
import { collapsedFloorAttempt, collapsedFloorLeave, COLLAPSED_FLOOR_HP_PERCENT } from "./events/collapsedFloor";
import { armEventExit } from "./events/shared";
import { applyReflectionEffects, resolveOutcome, shownOptions } from "./reflection";
import { campReflectionContent } from "../data/loreExposure";
import { applyMergeChoice, buildMergeSteps, drainAtFloorClear, driftDropped, endingEchoes, eventEcho, finishMerge, findOpensScene, grantFragments, type JournalTrigger, lookAtFind, mergedHands, passFind, recordEcho, resolveDeduction, showsBaseText, tearOut } from "./journal";
import { createRun } from "./newRun";
import { grantVictoryRewards, partySnapshot } from "./victoryRewards";

export { MERCHANT_PRICE_COINS, BLOOD_ALTAR_HP_PERCENT, COLLAPSED_FLOOR_HP_PERCENT };

export class Game {
  readonly ctx: EngineContext;
  readonly state: GameState;

  public currentSaveSlot: Id | null = null;
  public memoryIntroShown = false;
  /** The slot's ability Memory, kept here and written back to the profile on every change; a run with no slot keeps it only in memory. */
  public memory: AbilityMemory;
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
    /** Holds floor 1's entry ambush until `enterDungeon()`, the Memory intro and any waiting ability. */
    withGatekeeper = false,
    /** Read before the run starts: the slot's profile decides the opening event pool. */
    saveSlot: Id | null = null
  ) {
    this.currentSaveSlot = saveSlot;
    const profile = loadProfile(saveSlot);
    this.memoryIntroShown = profile.memoryIntroShown;
    this.journal = profile.journal;
    this.memory = profile.memory;
    this.dropped = profile.droppedJournal;
    this.seenMonsterIds = profile.seenMonsterIds;
    this.runNumber = profile.runCount;
    this.playTimeBaseSec = restore?.playTimeSec ?? 0;
    const rng = new Rng(seed);
    const artifactPayment: EngineContext["artifactPayment"] = (owner, skill, pendingOwnerTurn, hostile) => previewArtifactPayment(this.state, owner, skill, pendingOwnerTurn, hostile);
    const initializeCombatArtifacts = (enemies: Monster[]) => initializeArtifactRoom(this.state, enemies, () => rng.next());
    const ignoreArtifactFearPenalty = (owner: Character) => artifactFearFrozen(this.state, owner);
    if (restore) {
      rng.setState(restore.rngState);
      this.ctx = { party: restore.state.party, monsters: restore.monsters, summons: restore.summons, rng, inventory: restore.state.inventory, artifactPayment, initializeCombatArtifacts, ignoreArtifactFearPenalty };
      this.state = restore.state;
      this.noteSeenMonsters();
      this.syncCarriedAbilities();
      // The profile may have moved past what held the entry while the run save still holds it.
      if (this.state.pendingEntry) this.resumeEntry();
      return;
    }
    const { ctx, state } = createRun(seed, rng, profile, { classIds, abilityIds, withGatekeeper });
    this.ctx = { ...ctx, artifactPayment, initializeCombatArtifacts, ignoreArtifactFearPenalty };
    this.state = state;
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

  private saveMemory(): void {
    if (this.currentSaveSlot) {
      const profile = loadProfile(this.currentSaveSlot);
      profile.memory = this.memory;
      saveProfile(this.currentSaveSlot, profile);
    }
    this.syncCarriedAbilities();
  }

  carriedAbilityIds(): Id[] {
    return this.state.party.map((c) => c.equippedAbilityId).filter((id): id is Id => !!id);
  }

  /** Every carried ability is in Memory, and each hero carries it at Memory's level. */
  syncCarriedAbilities(): void {
    let added = false;
    let levelChanged = false;
    for (const c of this.state.party) {
      if (!c.equippedAbilityId) continue;
      const level = c.equippedAbilityLevel ?? 0;
      const held = this.memory.held[c.equippedAbilityId];
      if (!held) {
        this.memory.held[c.equippedAbilityId] = { level, spares: 0 };
        added = true;
      } else if (held.level !== level) {
        c.equippedAbilityLevel = held.level;
        levelChanged = true;
      }
    }
    if (levelChanged) recomputeAllPartyStats(this.state);
    if (added) this.saveMemory();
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
    this.ctx.initializeCombatArtifacts?.([]);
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
    this.state.pendingEntry = true;
    this.resumeEntry();
  }

  /** Floor 1's journal pickup and entry ambush, once no Memory scene is left in front of them. */
  private resumeEntry(): void {
    if (this.memoryIntroPending || this.memory.waitingId) return;
    this.state.pendingEntry = false;
    if (this.startJournalPickup()) return;
    this.checkEntryRoomAmbush();
  }

  connectedRoomChoices() {
    return connectedRooms(this.state.floor, this.state.currentRoomId);
  }

  move(targetRoomId: string): void {
    const continuation = activePostBoss(this.state);
    if (continuation && continuation.stage !== "complete") return;
    if (this.state.combat && this.state.combat.phase !== "over") {
      this.state.message = t("errors.combatInProgress");
      return;
    }
    const previousRoomId = this.state.currentRoomId;
    moveToRoom(this.state, targetRoomId, this.ctx);
    if (this.state.currentRoomId !== previousRoomId) {
      // An ability's shield ends with its fight, and one on the party now was formed by the fight just entered.
      for (const member of this.state.party) {
        if (!member.artifactShields?.some((shield) => shield.repairable === false && !shield.ofAbility)) continue;
        member.artifactShields = member.artifactShields.filter((shield) => shield.repairable !== false || shield.ofAbility);
        if (!member.artifactShields.length) delete member.artifactShields;
      }
      if (this.state.combat?.roomId !== targetRoomId || this.state.combat.phase === "over") this.ctx.initializeCombatArtifacts?.([]);
    }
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
    this.tearOutJournal();
  }

  restAction(choice: "eat" | "chat" | "pray" | "leave"): void {
    const room = getRoom(this.state.floor, this.state.currentRoomId);
    if (room.type !== "rest" || room.cleared) return;
    if (choice === "leave") {
      if (!room.rested) this.state.message = t("game.restSkip");
      applyRoomCompletionSatiety(this.state, room);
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

  queue(actorRef: CombatantRef, skillId: string, targets: CombatantRef[], options?: { upgraded?: boolean; formId?: Id; summonCastId?: Id; diceCommand?: DiceCommand }): QueueActionError | null {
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

  resolveArtifactEquip(characterId: Id, replaceInstanceId?: string): PartyActionError | null {
    return resolveArtifactEquip(this.state, characterId, replaceInstanceId);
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

  sacrifice(instanceId: string): PartyActionError | null {
    return this.choiceAction("sacrifice", () => {
      const result = sacrifice(this.state, this.ctx, instanceId);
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

  hermitExchangeFortune(instanceId: string): PartyActionError | null {
    return this.choiceAction("exchange", () => hermitExchangeFortune(this.state, this.ctx, instanceId), this.choiceError(), {}, true);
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

  enterGuardPair(): PartyActionError | null {
    return this.choiceAction("fight", () => {
      const error = guardPairEnter(this.state, this.ctx);
      this.noteSeenMonsters();
      return error;
    }, this.choiceError());
  }

  leaveGuardPair(): PartyActionError | null {
    return this.choiceAction("leave", () => guardPairLeave(this.state), this.choiceError(), {}, true);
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

  resolve(): void {
    if (!this.state.combat) return;
    // Coins/EXP/satiety only change in `grantVictoryRewards`, so this is the reveal's baseline for the whole round.
    this.state.combat.roundStartPartySnapshot = partySnapshot(this.state);
    advanceArtifactRoomRound(this.state);
    resolveRound(this.state.combat, this.ctx, this.state.floor.depth, this.state.satiety, this.state.faith, {
      onCharacterTurn: (ownerId, log, enemies) => {
        advanceArtifactOwnerTurn(this.state, ownerId);
        dispatchArtifactEvent(this.state, { kind: "ownerTurnStarted", ownerId, enemies, summons: this.ctx.summons, chooseEnemy: (targets) => this.ctx.rng.pick(targets), draw: () => this.ctx.rng.next(), token: beginArtifactEvent(this.state) }, log);
      },
      onFearLossRolled: (ownerId, log) => {
        const event: ArtifactEvent = { kind: "fearLossRolled", ownerId, prevented: false, token: beginArtifactEvent(this.state) };
        dispatchArtifactEvent(this.state, event, log);
        return event.prevented;
      },
      onFearActionLost: (ownerId, log) => {
        dispatchArtifactEvent(this.state, { kind: "fearActionLost", ownerId, token: beginArtifactEvent(this.state) }, log);
      },
      onCharacterTurnEnded: (ownerId, log) => {
        dispatchArtifactEvent(this.state, { kind: "ownerTurnEnded", ownerId, token: beginArtifactEvent(this.state) }, log);
        expirePreparedArtifacts(this.state, ownerId, this.ctx.monsters);
      },
      onPaidSkillExecuted: (outcome, log) => {
        dispatchArtifactEvent(this.state, { ...outcome, token: beginArtifactEvent(this.state) }, log);
      },
      onOwnSkillExecuted: (event, token, log) => {
        dispatchArtifactEvent(this.state, { ...event, token }, log);
      },
      beginAction: () => beginArtifactEvent(this.state),
      prepareRecovery: (owner, fromItem, token) => prepareArtifactRecovery(this.state, owner, fromItem, token),
      prepareOffense: (owner, attackers, token, profile) => prepareArtifactOffense(this.state, owner, attackers, token, profile),
      onBasicAttackHit: (ownerId, token, log) => {
        dispatchArtifactEvent(this.state, { kind: "basicAttackHit", ownerId, token }, log);
      },
      onDirectActionResolved: (ownerId, outcome, token, log) => {
        dispatchArtifactEvent(this.state, { kind: "directActionResolved", ownerId, ...outcome, token }, log);
      },
      onPaidDebuffResolved: (event, log) => {
        dispatchArtifactEvent(this.state, event, log);
      },
      onSkillKilled: (ownerId, skillId, basic, token, log, channelPulse) => {
        dispatchArtifactEvent(this.state, { kind: "skillKilled", ownerId, skillId, basic, token, channelPulse }, log);
      },
      onSkillHealed: (ownerId, ordinary, recipients, token, log) => {
        dispatchArtifactEvent(this.state, { kind: "skillHealed", ownerId, ordinary, recipients, token }, log);
      },
      onStatusesCleansed: (ownerId, ordinary, removed, token, log) => {
        dispatchArtifactEvent(this.state, { kind: "statusesCleansed", ownerId, ordinary, removed, token }, log);
      },
      onRoundEnded: () => {
        expireArtifactRallies(this.state);
        return dispatchArtifactEvent(this.state, { kind: "roundEnded", token: beginArtifactEvent(this.state) });
      },
      takeDirectDamageBonus: (ownerId) => takeArtifactRally(this.state, ownerId),
      onHostileActionStarted: (targets, attackerSpeed, log) => {
        const mitigation = new Map<Id, number>();
        dispatchArtifactEvent(this.state, { kind: "hostileActionStarted", targets, attackerSpeed, mitigation, token: beginArtifactEvent(this.state) }, log);
        return mitigation;
      },
      onInterceptionProposed: (ally, candidates) => {
        const event: ArtifactEvent = { kind: "interceptionProposed", ally, candidates, token: beginArtifactEvent(this.state) };
        dispatchArtifactEvent(this.state, event);
        return event.selection;
      },
      onEvadableHit: (ownerId, log, attacker, naturalDodge) => {
        const event: ArtifactEvent = {
          kind: "evadableHit", ownerId, evaded: false, token: beginArtifactEvent(this.state),
          ...(attacker ? { attacker } : {}), ...(naturalDodge ? { naturalDodge: true } : {}),
        };
        dispatchArtifactEvent(this.state, event, log);
        if (event.evaded) log.push({ text: t("artifact.evadedHit", { owner: this.state.party.find((member) => member.id === ownerId)?.name ?? ownerId }), kind: "info" });
        return event.evaded;
      },
      onHostileHit: (ownerId, singleTarget, damage, blocked, used) => {
        const event = { kind: "hostileHit" as const, ownerId, singleTarget, damage, blocked, used, token: beginArtifactEvent(this.state) };
        dispatchArtifactEvent(this.state, event);
        return event.blocked;
      },
      onOrdinaryFear: (target, amount, hostile, log, spent) => applyArtifactFearGain(this.state, target, amount, hostile, log, spent),
      onHostileStatus: (owner, log, attackId) => {
        const event: ArtifactEvent = { kind: "harmfulStatusLanding", ownerId: owner.id, attackId, canceled: false, token: beginArtifactEvent(this.state) };
        dispatchArtifactEvent(this.state, event, log);
        if (event.canceled) log.push({ text: t("artifact.harmfulStatusCanceled", { owner: owner.name }), kind: "buff" });
        return event.canceled;
      },
      onSkillRelievedFear: (event, log) => { dispatchArtifactEvent(this.state, event, log); },
      summonMultiplier: (ownerId, departingId) => artifactSummonMultiplier(this.state, this.ctx.summons, ownerId, departingId),
      onSummonEnd: (ownerId, enemies, log, cause) => {
        dispatchArtifactEvent(this.state, { kind: "summonEnded", ownerId, enemies, cause, token: beginArtifactEvent(this.state) }, log);
      },
      onCharacterDied: (ownerId) => endArtifactLinkForCharacter(this.state, ownerId),
      splitIncomingHit: (attackId, target, rawDamage) => {
        const portions = splitHostileDamage(this.state, attackId, [{ targetId: target.id, damageBeforeDefense: rawDamage }], true, "enemy");
        if (portions.length < 2) return undefined;
        return portions.map(({ targetId, damageBeforeDefense }) => ({
          recipient: this.state.party.find((member) => member.id === targetId)!, rawDamage: damageBeforeDefense,
        }));
      },
      onEnemyDeath: (enemy, enemies, log, deathBy, deathStatusEffectId, artifactTerminalDeath) => {
        dispatchArtifactEvent(this.state, { kind: "enemyDied", enemy, enemies, draw: () => this.ctx.rng.next(), deathBy, deathStatusEffectId, artifactTerminalDeath: artifactTerminalDeath ? true : undefined, token: beginArtifactEvent(this.state) }, log);
      },
      onHostileDamage: (targets, direct, log, attacker, enemies, detail) => {
        dispatchArtifactEvent(this.state, { kind: "hostileDamage", targets, direct, attacker, enemies, ...detail, draw: () => this.ctx.rng.next(), token: beginArtifactEvent(this.state) }, log);
      },
    });
    // A round can summon monsters the fight did not start with.
    this.noteSeenMonsters();
    if (this.state.combat.phase === "over") {
      if (this.state.combat.outcome === "victory") {
        if (grantVictoryRewards(this.state.combat, this.state, this.ctx, this.memory)) this.saveMemory();
        // A combat event's win path never calls closeEvent(), so this is its only reflection trigger.
        this.afterEventAction(getRoom(this.state.floor, this.state.currentRoomId).chainVariant === undefined);
      } else if (this.state.combat.outcome === "defeat") {
        this.triggerDefeat();
      }
    }
    this.postMoveCheck();
  }

  advanceToNextFloor(): void {
    const continuation = activePostBoss(this.state);
    if (continuation && continuation.stage !== "complete") return;
    // Depth is still the cleared floor's here. `continuedPastCheckpoint` stops this refiring on the call pickEndingChoice("continue") makes.
    if (this.state.floor.depth === ENDING_CHECKPOINT_FLOOR_DEPTH && !this.state.continuedPastCheckpoint) {
      this.state.pendingEndingCheckpoint = true;
      return;
    }
    const nextDepth = this.state.floor.depth + 1;
    for (const c of this.state.party) {
      delete c.emergencyRepair;
      delete c.diceBreak;
    }
    this.state.boon = null;
    recomputeAllPartyStats(this.state);
    this.state.pendingBarterBuffs = []; // a buff bartered for this floor's elite/boss room is lost if the floor ends without it
    this.state.restRunner = null; // room ids repeat on every floor, so a leftover runner must not match a room on the next one
    this.state.journalHandledRoomId = null;
    const { floor, monsters } = createFloor(derivedRng(this.state.runSeed, "floor", nextDepth), nextDepth);
    this.ctx.monsters = monsters;
    this.state.floor = floor;
    delete this.state.artifactRuntime;
    this.state.postBoss = null;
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
      const room = getRoom(this.state.floor, this.state.combat.roomId);
      const actualBoss = room.monsterIds.some((id) => this.ctx.monsters.some((monster) => monster.id === id && monster.tier === "boss" && monster.hp <= 0));
      beginPostBoss(this.state, room.id, actualBoss);
      drainAtFloorClear(this.journal, this.state);
      this.saveJournal();
    }
    this.endCombat();
    return wasBossRoomVictory;
  }

  nextPostBossStage(): void {
    nextPostBossStage(this.state, !!this.journalNoticeView() || !!this.memory.waitingId);
  }

  acknowledgePostBossRewards(): void {
    if (activePostBoss(this.state)) this.state.lastRoomDrops = null;
  }

  completePostBossCamp(useKit: boolean): PartyActionError | null {
    const postBoss = activePostBoss(this.state);
    if (postBoss?.stage !== "camp") return { reason: t("errors.nothingToDecide") };
    const error = useKit ? this.camp() : null;
    if (!error) continueAfterPostBossCamp(postBoss);
    return error;
  }

  exchangeArtifact(instanceId: string, toCharacterId: Id, returnInstanceId?: string): PartyActionError | null {
    if (!this.atRestStop()) return { reason: t("errors.nothingToDecide") };
    return exchangeArtifact(this.state, instanceId, toCharacterId, returnInstanceId);
  }

  changeAbility(characterId: Id, abilityId: Id): PartyActionError | null {
    if (!this.atRestStop()) return { reason: t("errors.nothingToDecide") };
    const character = this.state.party.find((c) => c.id === characterId);
    if (!character) return { reason: t("errors.characterNotFound") };
    if (!character.isAlive) return { reason: t("errors.needLivingCharacter") };
    const reason = changeError(this.memory, abilityId, this.carriedAbilityIds());
    if (reason) return { reason };

    const { equippedAbilityId, equippedAbilityLevel, hp, mp } = character;
    const { stardust } = this.memory;
    this.memory.stardust -= changeCost(this.memory, abilityId);
    character.equippedAbilityId = abilityId;
    character.equippedAbilityLevel = this.memory.held[abilityId]!.level;
    recomputeCharacterStats(character, this.state.satiety, this.state.boon);

    // The run is written first: a kill between the two writes leaves the change unpaid, never paid and missing.
    let runWritten = false;
    try {
      if (!saveRun(this)) throw new Error("Changing an ability requires an active save slot");
      runWritten = true;
      this.saveMemory();
      return null;
    } catch {
      this.memory.stardust = stardust;
      Object.assign(character, { equippedAbilityId, equippedAbilityLevel });
      recomputeCharacterStats(character, this.state.satiety, this.state.boon);
      Object.assign(character, { hp, mp });
      if (runWritten) saveRun(this);
      return { reason: t("errors.changeSaveFailed") };
    }
  }

  mergeAbility(id: Id): PartyActionError | null {
    return this.changeMemoryAtRestStop(() => merge(this.memory, id));
  }

  letGoAbility(id: Id): PartyActionError | null {
    return this.changeMemoryAtRestStop(() => letGo(this.memory, id, this.carriedAbilityIds()));
  }

  /** Makes room for the waiting ability by letting go of `letGoId`, or of the waiting ability itself when null. */
  settleWaitingAbility(letGoId: Id | null): PartyActionError | null {
    return this.changeWaitingAbility(() => settleWaiting(this.memory, letGoId, this.carriedAbilityIds()));
  }

  /** Makes room for the waiting ability by merging `id`. */
  mergeForWaiting(id: Id): PartyActionError | null {
    return this.changeWaitingAbility(() => settleWaitingByMerge(this.memory, id));
  }

  leaveRestStop(): PartyActionError | null {
    if (!this.atRestStop()) return { reason: t("errors.nothingToDecide") };
    this.state.postBoss!.stage = "advance";
    return null;
  }

  private atRestStop(): boolean {
    return activePostBoss(this.state)?.stage === "rest";
  }

  private changeWaitingAbility(change: () => string | null): PartyActionError | null {
    const reason = change();
    if (reason) return { reason };
    this.saveMemory();
    if (this.state.pendingEntry) this.resumeEntry();
    return null;
  }

  private changeMemoryAtRestStop(change: () => string | null): PartyActionError | null {
    if (!this.atRestStop()) return { reason: t("errors.nothingToDecide") };
    const reason = change();
    if (reason) return { reason };
    this.saveMemory();
    return null;
  }

  advancePostBoss(): void {
    const postBoss = activePostBoss(this.state);
    if (postBoss?.stage !== "advance") return;
    postBoss.stage = "complete";
    this.advanceToNextFloor();
  }

  forgeArtifact(request: ForgeRequest): PartyActionError | null {
    return commitForge(this.state, request, () => {
      if (!saveRun(this)) throw new Error("Forge requires an active save slot");
    });
  }

  skipForge(): PartyActionError | null {
    const forge = activePostBoss(this.state);
    if (forge?.stage !== "forge" || forge.forgeReceipt) return { reason: t("errors.nothingToDecide") };
    return this.finishForge();
  }

  acknowledgeForgeResult(): PartyActionError | null {
    const forge = activePostBoss(this.state);
    if (forge?.stage !== "forge" || !forge.forgeReceipt || forge.forgeReceipt.acknowledged) return { reason: t("errors.nothingToDecide") };
    return this.finishForge();
  }

  private finishForge(): PartyActionError | null {
    const forge = activePostBoss(this.state)!;
    const runtime = structuredClone(this.state.artifactRuntime);
    const previousHp = this.state.party.map((member) => member.hp);
    try {
      artifactRoomCompletionDrain(this.state, 0);
      forge.stage = "rest";
      if (forge.forgeReceipt) forge.forgeReceipt.acknowledged = true;
      saveRun(this);
      return null;
    } catch {
      this.state.artifactRuntime = runtime;
      this.state.party.forEach((member, index) => { member.hp = previousHp[index]!; });
      forge.stage = "forge";
      if (forge.forgeReceipt) forge.forgeReceipt.acknowledged = false;
      return { reason: t("errors.forgeSaveFailed") };
    }
  }

  dismissFloorMilestoneMessage(): void {
    this.state.pendingFloorMilestoneOmenId = null;
  }

  /** Kept in the slot profile, not the run, so quitting before it is read cannot skip it. */
  get memoryIntroPending(): boolean {
    return !!this.state.pendingEntry && !this.memoryIntroShown;
  }

  dismissMemoryIntro(): void {
    if (!this.memoryIntroPending) return;
    this.memoryIntroShown = true;
    const profile = loadProfile(this.currentSaveSlot);
    profile.memoryIntroShown = true;
    saveProfile(this.currentSaveSlot, profile);
    this.resumeEntry();
  }

  className(classId: string): string {
    return getClass(classId).name;
  }
}
