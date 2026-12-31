import { beginArtifactEvent, dispatchArtifactEvent } from "./artifactRuntime";
import type { AbilityMemory, ArtifactEvent, CombatState, GameState, PartyStateSnapshot, Id } from "../types";
import { FOUNDER_VICTORY_REMOVED_EVENT_IDS } from "../data/endings";
import { FINAL_BOSS_ARCHETYPE } from "../data/monsters";
import { leaveForm } from "./forms";
import { applyPartyExp, grantArtifact, recomputeAllPartyStats } from "./party";
import { drainSatiety, addItem, SATIETY_DRAIN_COMBAT } from "./survival";
import { derivedRng } from "./rng";
import { type EngineContext, snapshotCombatants, tagLogRange, tagPartySnapshotRange } from "./combat";
import { applyRoomCompletionSatiety, getRoom } from "./dungeon";
import { rollItemDrop } from "../data/items";
import { rollArtifact } from "../data/artifacts";
import { rollCoinDrop } from "../data/currency";
import { totalExpBoostPercent } from "./artifacts";
import { payChest, payGuard } from "./memory";
import { rollStardustChest } from "./events/guardPair";
import { expireStatusEffect, isHelpfulStatusEffect } from "./resolver";
import { getClass } from "../data/classes";
import { getStatusEffect } from "../data/statusEffects";
import { getEvent } from "../data/events";
import { t } from "../data/strings";

export function partySnapshot(state: GameState): PartyStateSnapshot {
  const { coins, partyExp, satiety, combat } = state;
  return { coins, partyExp, satiety, ...(combat?.partyResource ? { partyResource: combat.partyResource.value } : {}) };
}

/**
 * A won fight's aftermath: buffs end, satiety drains, then EXP, drops, coins and the event outcome, all logged as one block.
 * True when a guard or a chest paid into `memory`.
 */
export function grantVictoryRewards(combat: CombatState, state: GameState, ctx: EngineContext, memory: AbilityMemory): boolean {
  const room = getRoom(state.floor, combat.roomId);
  room.cleared = true;
  // Its own stream, so what a room drops does not depend on how its fight was played.
  const rewardRng = derivedRng(state.runSeed, "rewards", state.floor.depth, room.id);
  const rewardBlockStart = combat.log.length;
  // Buffs don't carry past a cleared room, except a class's persistent tokens. Debuffs do, and keep ticking down into the next fight.
  for (const c of state.party) {
    if (!c.isAlive) continue;
    leaveForm(c, combat.log);
    const tokens = getClass(c.classId).passiveSkill.rankTokens;
    for (const active of [...c.activeStatusEffects]) {
      if (tokens?.persistsBetweenCombats && active.statusEffectId === tokens.statusEffectId) continue;
      if (isHelpfulStatusEffect(getStatusEffect(active.statusEffectId))) {
        expireStatusEffect(c, active, { log: combat.log });
      }
    }
  }
  applyRoomCompletionSatiety(state, room, SATIETY_DRAIN_COMBAT, combat.log);
  const baseExpGained = room.monsterIds.reduce((sum, id) => sum + (ctx.monsters.find((m) => m.id === id)?.expReward ?? 0), 0);
  const expGained = Math.round(baseExpGained * (1 + totalExpBoostPercent(state.party) / 100));
  const levelBefore = state.party[0]?.level ?? 1;
  applyPartyExp(state, expGained);
  combat.log.push({ text: t("game.expGained", { amount: expGained }), kind: "info" });
  const levelAfter = state.party[0]?.level ?? levelBefore;
  if (levelAfter > levelBefore) combat.log.push({ text: t("game.leveledUp", { level: levelAfter }), kind: "info" });
  const droppedItemIds: Id[] = [];
  const droppedArtifactIds: Id[] = [];
  const droppedAbilityIds: Id[] = [];
  const newAbilityIds: Id[] = [];
  let memoryPaid = false;
  let stardustGained = 0;
  let coinsGained = 0;
  for (const id of room.monsterIds) {
    const monster = ctx.monsters.find((m) => m.id === id);
    if (!monster) continue;
    coinsGained += rollCoinDrop(monster, rewardRng);
    const itemId = rollItemDrop(monster.archetypeId, rewardRng);
    if (itemId && addItem(state, itemId, 1) > 0) droppedItemIds.push(itemId);
    // The elite pair's chest is its whole reward: neither elite pays as a guard.
    if ((monster.tier === "elite" || monster.tier === "boss") && !room.guardPair) {
      // Only a real Boss kill may roll boss-restricted artifacts; Collapsed Floor rolls the same table without qualifying.
      const artifactId = rollArtifact(monster.tier, rewardRng, state.floor.depth, monster.tier === "boss" ? "boss" : undefined);
      grantArtifact(state, artifactId);
      droppedArtifactIds.push(artifactId);

      const paid = payGuard(memory, { archetypeId: monster.archetypeId, tier: monster.tier }, { runId: state.runId, depth: state.floor.depth }, rewardRng);
      if (paid) {
        memoryPaid = true;
        stardustGained += paid.stardust;
        if (paid.abilityId) droppedAbilityIds.push(paid.abilityId);
        if (paid.abilityId && paid.isNew) newAbilityIds.push(paid.abilityId);
        combat.log.push({ text: t("game.stardustGained", { amount: paid.stardust }), kind: "info" });
      }
    }
  }
  if (room.guardPair) {
    const chest = payChest(memory, rollStardustChest(room.guardPair, rewardRng), { runId: state.runId, depth: state.floor.depth, roomId: room.id });
    if (chest !== null) {
      memoryPaid = true;
      stardustGained += chest;
      combat.log.push({ text: t("game.chestStardust", { amount: chest }), kind: "info" });
    }
  }
  if (coinsGained > 0) {
    const loot: ArtifactEvent = { kind: "combatVictory", baseCoins: coinsGained, bonusCoins: 0, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, loot, combat.log);
    coinsGained += loot.bonusCoins;
    state.coins += coinsGained;
    combat.log.push({ text: t("game.coinsEarned", { amount: coinsGained }), kind: "info" });
  }
  const eventKind = room.type === "event" && room.rolledEventId ? getEvent(room.rolledEventId).kind : undefined;
  if (eventKind === "combatReward") {
    const artifactId = rollArtifact("treasureOrEvent", rewardRng, state.floor.depth);
    grantArtifact(state, artifactId);
    droppedArtifactIds.push(artifactId);
  }
  // A won event fight never reaches closeEvent(), so its outcome tag and lore count are written here.
  if (eventKind === "combatReward" || eventKind === "guardPair") {
    state.eventOutcomes[room.rolledEventId!] = "resolved";
    state.loreExposureCount += 1;
  }
  // Deduped: some of these ids are onceLifetime and may have fired already.
  if (room.monsterIds.some((id) => ctx.monsters.find((m) => m.id === id)?.archetypeId === FINAL_BOSS_ARCHETYPE.id)) {
    for (const id of FOUNDER_VICTORY_REMOVED_EVENT_IDS) {
      if (!state.firedOnceEventIds.includes(id)) state.firedOnceEventIds.push(id);
    }
  }
  state.lastRoomDrops =
    droppedItemIds.length > 0 || droppedArtifactIds.length > 0 || droppedAbilityIds.length > 0 || stardustGained > 0
      ? { itemIds: droppedItemIds, artifactIds: droppedArtifactIds, abilityIds: droppedAbilityIds, newAbilityIds, stardust: stardustGained }
      : null;
  // Tag the reward block like resolveRound tags its actions, so the reveal shows these values when it reaches them.
  tagLogRange(combat, rewardBlockStart, snapshotCombatants(combat, ctx));
  tagPartySnapshotRange(combat, rewardBlockStart, partySnapshot(state));
  return memoryPaid;
}
