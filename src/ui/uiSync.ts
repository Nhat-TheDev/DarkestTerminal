import type { Game } from "../engine/game";
import { getRoom } from "../engine/dungeon";
import { activePostBoss } from "../engine/postBoss";
import { buildRewardEntries, eventUiState, type UiState } from "./state";

const RUNNER_TRADE_KINDS: readonly UiState["kind"][] = ["runnerShop", "runnerSell", "runnerBarter"];

/**
 * The screen the game's state calls for, the most urgent pending scene first. Null in a boss room whose fight is won: the camp offer and
 * floor advance it still owes decide the screen.
 */
export function nextUiState(game: Game, current: UiState): UiState | null {
  const s = game.state;
  if (s.pendingGatekeeper) return { kind: "gatekeeper" };
  // Checked before a pending artifact decision from the same boss kill.
  if (s.pendingEndingCheckpoint) return { kind: "endingCheckpoint" };
  if (s.pendingFounderDialogue) return { kind: "founderDialogue" };
  if (s.pendingJournalPickup) return { kind: "journalPickup" };
  if (s.gameOver) return { kind: "gameover" };
  if (s.pendingChoiceNarration) return { kind: "choiceNarration" };
  return s.combat ? combatUiState(game, s.combat) : roomUiState(game, current);
}

function roomUiState(game: Game, current: UiState): UiState | null {
  const s = game.state;
  if (activePostBoss(s) && s.lastRoomDrops) return { kind: "roomReward", entries: buildRewardEntries(s.lastRoomDrops), stardust: s.lastRoomDrops.stardust ?? 0, viewing: null };
  if (game.memory.waitingId) return { kind: "memoryFull" };
  if (s.pendingArtifactDecision) return { kind: "artifactDecision" };
  const journalWaiting = s.pendingJournalFind || s.pendingJournal || game.journalNoticeView();
  if (s.pendingEventExit && (s.pendingEventExit.withReflection || !journalWaiting)) return { kind: "eventExit" };
  const room = getRoom(s.floor, s.currentRoomId);
  const restOpen = room.type === "rest" && !room.cleared;
  if (s.pendingCampReflectionTier !== null && (!restOpen || room.rested)) return { kind: "campReflection" };
  if (s.pendingFloorMilestoneOmenId) return { kind: "floorMilestone" };
  if (journalWaiting) return { kind: "journalDeduction" };
  if (game.memoryIntroPending) return { kind: "memoryIntro" };
  if (restOpen) {
    if (s.restRunner && !s.restRunner.noticeShown) return { kind: "runnerNotice" };
    return s.restRunner && RUNNER_TRADE_KINDS.includes(current.kind) ? current : { kind: "rest" };
  }
  if (room.type === "temple" && !room.cleared) return { kind: "temple" };
  if (room.type === "event" && !room.cleared && room.rolledEventId) return eventUiState(room.rolledEventId);
  if (activePostBoss(s)) return null;
  return { kind: "room" };
}

function combatUiState(game: Game, combat: NonNullable<Game["state"]["combat"]>): UiState {
  if (combat.phase === "over") return { kind: "combatOver" };
  if (combat.phase === "resolution") return { kind: "roundResolved" };
  const next = game
    .livingCharactersNeedingAction()
    .find((ref) => !combat.queuedActions.some((qa) => qa.actor.id === ref.id && qa.actor.kind === ref.kind) && !combat.heldChannelIds?.includes(ref.id));
  return next ? { kind: "pickAction", actorRef: next } : { kind: "roundResolved" };
}
