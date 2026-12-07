import { beginArtifactEvent, dispatchArtifactEvent } from "./artifactRuntime";
import type { ArtifactEvent, CombatState, GameState, PartyStateSnapshot, Id } from "../types";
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
import { rollAbility } from "../data/abilities";
import { rollCoinDrop } from "../data/currency";
import { totalExpBoostPercent } from "./artifacts";
import { loadProfile, saveProfile, unlockAbility } from "./profile";
import { expireStatusEffect, isHelpfulStatusEffect } from "./resolver";
import { getClass } from "../data/classes";
import { getStatusEffect } from "../data/statusEffects";
import { getEvent } from "../data/events";
import { t } from "../data/strings";

export function partySnapshot(state: GameState): PartyStateSnapshot {
  const { coins, partyExp, satiety, combat } = state;
  return { coins, partyExp, satiety, ...(combat?.partyResource ? { partyResource: combat.partyResource.value } : {}) };
}

/** A won fight's aftermath: buffs end, satiety drains, then EXP, drops, coins and the event outcome, all logged as one block. */
export function grantVictoryRewards(combat: CombatState, state: GameState, ctx: EngineContext, saveSlot: Id | null, onBossFelled: () => void): void {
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
  let coinsGained = 0;
  for (const id of room.monsterIds) {
    const monster = ctx.monsters.find((m) => m.id === id);
    if (!monster) continue;
    coinsGained += rollCoinDrop(monster, rewardRng);
    const itemId = rollItemDrop(monster.archetypeId, rewardRng);
    if (itemId && addItem(state, itemId, 1) > 0) droppedItemIds.push(itemId);
    if (monster.tier === "elite" || monster.tier === "boss") {
      // Only a real Boss kill may roll boss-restricted artifacts; Collapsed Floor rolls the same table without qualifying.
      const artifactId = rollArtifact(monster.tier, rewardRng, state.floor.depth, monster.tier === "boss" ? "boss" : undefined);
      grantArtifact(state, artifactId);
      droppedArtifactIds.push(artifactId);

      const profile = loadProfile(saveSlot);
      const abilityId = rollAbility(monster.tier, state.floor.depth, rewardRng, profile.unlockedAbilityIds);
      if (abilityId) {
        unlockAbility(profile, abilityId);
        saveProfile(saveSlot, profile);
        droppedAbilityIds.push(abilityId);
      }
      if (monster.tier === "boss") {
        state.runStardust += 1;
        combat.log.push({ text: t("game.stardustGained"), kind: "info" });
        onBossFelled();
      }
    }
  }
  if (coinsGained > 0) {
    const loot: ArtifactEvent = { kind: "combatVictory", baseCoins: coinsGained, bonusCoins: 0, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, loot, combat.log);
    coinsGained += loot.bonusCoins;
    state.coins += coinsGained;
    combat.log.push({ text: t("game.coinsEarned", { amount: coinsGained }), kind: "info" });
  }
  if (room.type === "event" && room.rolledEventId && getEvent(room.rolledEventId).kind === "combatReward") {
    const artifactId = rollArtifact("treasureOrEvent", rewardRng, state.floor.depth);
    grantArtifact(state, artifactId);
    droppedArtifactIds.push(artifactId);
    // This win path never reaches closeEvent(), so its outcome tag and lore count are written here.
    state.eventOutcomes[room.rolledEventId] = "resolved";
    state.loreExposureCount += 1;
  }
  // Deduped: some of these ids are onceLifetime and may have fired already.
  if (room.monsterIds.some((id) => ctx.monsters.find((m) => m.id === id)?.archetypeId === FINAL_BOSS_ARCHETYPE.id)) {
    for (const id of FOUNDER_VICTORY_REMOVED_EVENT_IDS) {
      if (!state.firedOnceEventIds.includes(id)) state.firedOnceEventIds.push(id);
    }
  }
  state.lastRoomDrops =
    droppedItemIds.length > 0 || droppedArtifactIds.length > 0 || droppedAbilityIds.length > 0
      ? { itemIds: droppedItemIds, artifactIds: droppedArtifactIds, abilityIds: droppedAbilityIds }
      : null;
  // Tag the reward block like resolveRound tags its actions, so the reveal shows these values when it reaches them.
  tagLogRange(combat, rewardBlockStart, snapshotCombatants(combat, ctx));
  tagPartySnapshotRange(combat, rewardBlockStart, partySnapshot(state));
}
