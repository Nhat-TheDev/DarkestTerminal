import { BALANCE } from "../data/balanceConfig";
import { CAMP_KIT_ITEM_ID } from "../data/items";
import type { GameState, Id, PostBossState } from "../types";

export function beginPostBoss(state: GameState, roomId: Id, actualBoss: boolean): void {
  if (state.postBoss?.floorDepth === state.floor.depth && state.postBoss.roomId === roomId) return;
  state.postBoss = {
    floorDepth: state.floor.depth,
    roomId,
    stage: "rewards",
    forgeEligible: actualBoss && state.floor.depth % BALANCE.artifacts.forgeMilestoneInterval === 0,
  };
}

export function activePostBoss(state: GameState): PostBossState | undefined {
  const postBoss = state.postBoss;
  if (postBoss?.floorDepth === state.floor.depth && postBoss.roomId === state.currentRoomId && !state.combat && !state.gameOver) return postBoss;
}

export function activeForgeRoomId(state: GameState): Id | undefined {
  const postBoss = activePostBoss(state);
  return postBoss?.stage === "forge" ? postBoss.forgeRoomId ?? `forge:${postBoss.floorDepth}:${postBoss.roomId}` : undefined;
}

export function continueAfterPostBossCamp(postBoss: PostBossState): void {
  postBoss.stage = postBoss.forgeEligible ? "forge" : "advance";
  if (postBoss.forgeEligible) postBoss.forgeRoomId = `forge:${postBoss.floorDepth}:${postBoss.roomId}`;
}

export function nextPostBossStage(state: GameState, extraNarrativePending = false): void {
  const postBoss = activePostBoss(state);
  if (!postBoss) return;
  if (postBoss.stage === "rewards" && !state.lastRoomDrops) postBoss.stage = "narrative";
  if (postBoss.stage === "narrative" && !extraNarrativePending
    && !state.pendingArtifactDecision && !state.pendingChoiceNarration && !state.pendingEventExit
    && !state.pendingJournalFind && !state.pendingJournal && !state.pendingFloorMilestoneOmenId
    && state.pendingCampReflectionTier == null) {
    if ((state.inventory[CAMP_KIT_ITEM_ID] ?? 0) > 0) postBoss.stage = "camp";
    else continueAfterPostBossCamp(postBoss);
  }
}
