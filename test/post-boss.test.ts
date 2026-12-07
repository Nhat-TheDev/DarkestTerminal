import { expect, test } from "bun:test";
import { Game } from "../src/engine/game";
import { enterRoom, getRoom } from "../src/engine/dungeon";
import { migrateGameState } from "../src/engine/migration";
import { clearSlot, gameFromSave, loadSave, saveRun } from "../src/engine/save";
import { startCombat } from "../src/engine/combat";
import { CAMP_KIT_ITEM_ID } from "../src/data/items";
import { spawnMonster } from "../src/data/monsters";
import { grantArtifact } from "../src/engine/party";
import { artifactFixtures } from "./helpers";

const PARTY = ["knight", "mage", "rogue", "acolyte"];

function clearGuard(tier: "elite" | "boss", depth: number, slot: string | null = null): Game {
  const game = new Game(2, PARTY, undefined, undefined, false, slot);
  const state = game.state;
  state.floor.depth = depth;
  const room = getRoom(state.floor, state.currentRoomId);
  room.type = "boss";
  room.cleared = true;
  const guard = spawnMonster("skeleton-guard", depth, { tier });
  game.ctx.monsters.push(guard);
  room.monsterIds = [guard.id];
  const combat = startCombat(room.id, [guard.id], game.ctx, true);
  state.combat = combat;
  combat.phase = "over";
  combat.outcome = "victory";
  guard.hp = 0;
  game.clearFinishedCombat();
  return game;
}

test.each([5, 10, 15])("milestone %i marks only actual boss victories Forge-eligible", (depth) => {
  expect(clearGuard("boss", depth).state.postBoss?.forgeEligible).toBe(true);
  expect(clearGuard("elite", depth).state.postBoss?.forgeEligible).toBe(false);
});

test("post-boss camp survives reload and can only be completed once", () => {
  const game = clearGuard("elite", 4);
  expect(game.state.postBoss?.stage).toBe("rewards");
  game.nextPostBossStage();
  expect(game.state.postBoss?.stage).toBe("camp");
  const resumed = migrateGameState(JSON.parse(JSON.stringify(game.state)));
  const loaded = new Game(1, undefined, { state: resumed, monsters: game.ctx.monsters, summons: [], rngState: 1, playTimeSec: 0 });
  expect(loaded.state.postBoss?.stage).toBe("camp");
  const kits = resumed.inventory[CAMP_KIT_ITEM_ID]!;
  expect(loaded.completePostBossCamp(true)).toBeNull();
  expect(resumed.postBoss?.stage).toBe("advance");
  expect(resumed.inventory[CAMP_KIT_ITEM_ID]).toBe(kits - 1);
  expect(loaded.completePostBossCamp(true)).not.toBeNull();
  expect(resumed.inventory[CAMP_KIT_ITEM_ID]).toBe(kits - 1);
});

test("a cleared legacy boss save resumes at advancement without opening another camp", () => {
  const game = clearGuard("boss", 5);
  const legacy = JSON.parse(JSON.stringify(game.state));
  delete legacy.postBoss;
  const state = migrateGameState(legacy);
  expect(state.postBoss).toMatchObject({ stage: "advance", forgeEligible: false });
});

test("a legacy boss victory already paid out cannot create a Forge on combat dismissal", () => {
  const game = clearGuard("boss", 5);
  const state = game.state;
  const room = getRoom(state.floor, state.currentRoomId);
  delete state.postBoss;
  state.combat = startCombat(room.id, room.monsterIds, game.ctx, true);
  state.combat.phase = "over";
  state.combat.outcome = "victory";
  migrateGameState(state);
  game.clearFinishedCombat();
  expect(state.postBoss).toMatchObject({ stage: "rewards", forgeEligible: false });
});

test.each([45, 65])("Forge completes its own room once with zero base drain at %i Satiety", (satiety) => {
  const game = clearGuard("boss", 5);
  const { state } = game;
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("travelers-ration");
  owner.hp = 1;
  state.satiety = satiety;
  const source = state.currentRoomId;
  state.postBoss!.stage = "forge";
  state.postBoss!.forgeRoomId = "test-service-room";
  expect(game.skipForge()).toBeNull();
  if (satiety < 50) expect(owner.hp).toBe(1);
  else expect(owner.hp).toBeGreaterThan(1);
  const after = owner.hp;
  expect(state.satiety).toBe(satiety);
  expect(state.currentRoomId).toBe(source);
  expect(state.artifactRuntime?.rooms[JSON.stringify("test-service-room")]?.completionSampled).toBe(true);
  expect(game.skipForge()).not.toBeNull();
  expect(owner.hp).toBe(after);
});

test("a milestone holds rewards before entering its service room and preserves the floor-100 checkpoint", () => {
  const game = clearGuard("boss", 100);
  const { state } = game;
  state.inventory[CAMP_KIT_ITEM_ID] = 0;
  state.pendingFloorMilestoneOmenId = null;
  state.pendingJournalFind = null;
  state.pendingJournal = null;
  state.lastRoomDrops = { itemIds: [], artifactIds: ["pendant-of-calm"], abilityIds: [] };
  grantArtifact(state, "pendant-of-calm");
  game.nextPostBossStage();
  expect(state.postBoss?.stage).toBe("rewards");
  game.acknowledgePostBossRewards();
  game.nextPostBossStage();
  expect(state.postBoss?.stage).toBe("narrative");
  expect(game.discardPendingArtifact()).toBeNull();
  game.nextPostBossStage();
  expect(state.postBoss).toMatchObject({ roomId: state.currentRoomId, stage: "forge" });
  expect(state.postBoss?.forgeRoomId).not.toBe(state.currentRoomId);
  game.advanceToNextFloor();
  expect(state.pendingEndingCheckpoint).toBe(false);
  expect(game.skipForge()).toBeNull();
  game.advancePostBoss();
  expect(state.floor.depth).toBe(100);
  expect(state.pendingEndingCheckpoint).toBe(true);
  expect(state.postBoss?.stage).toBe("complete");
});

test("each post-boss stage resumes once through the final checkpoint", () => {
  const slot = "slot5";
  try {
    let game = clearGuard("boss", 100, slot);
    const reload = (stage: NonNullable<typeof game.state.postBoss>["stage"]) => {
      expect(saveRun(game)).not.toBeNull();
      game = gameFromSave(loadSave(slot), slot);
      expect(game.state.postBoss?.stage).toBe(stage);
    };

    game.state.lastRoomDrops = { itemIds: [], artifactIds: ["pendant-of-calm"], abilityIds: [] };
    grantArtifact(game.state, "pendant-of-calm");
    reload("rewards");
    game.nextPostBossStage();
    expect(game.state.postBoss?.stage).toBe("rewards");
    game.acknowledgePostBossRewards();
    game.nextPostBossStage();
    reload("narrative");
    game.nextPostBossStage();
    expect(game.state.postBoss?.stage).toBe("narrative");
    expect(game.discardPendingArtifact()).toBeNull();
    expect(game.state.pendingFloorMilestoneOmenId).not.toBeNull();
    game.nextPostBossStage();
    expect(game.state.postBoss?.stage).toBe("narrative");
    game.state.pendingFloorMilestoneOmenId = null;
    game.state.pendingJournalFind = null;
    game.state.pendingJournal = null;
    game.nextPostBossStage();
    reload("camp");
    game.state.inventory[CAMP_KIT_ITEM_ID] = 0;
    expect(game.completePostBossCamp(true)).toHaveProperty("reason");
    expect(game.state.postBoss?.stage).toBe("camp");
    expect(game.completePostBossCamp(false)).toBeNull();
    reload("forge");
    const bossRoomId = game.state.currentRoomId;
    const nextRoom = game.connectedRoomChoices()[0]!;
    game.move(nextRoom.id);
    expect(game.state.currentRoomId).toBe(bossRoomId);
    expect(game.skipForge()).toBeNull();
    reload("advance");
    expect(game.skipForge()).toHaveProperty("reason");
    game.advancePostBoss();
    reload("complete");
    expect(game.state.pendingEndingCheckpoint).toBe(true);
    enterRoom(game.state, getRoom(game.state.floor, bossRoomId), game.ctx);
    expect(game.state.combat).toBeNull();
    expect(game.clearFinishedCombat()).toBe(false);
    game.nextPostBossStage();
    expect(game.state.postBoss?.stage).toBe("complete");
    expect(game.skipForge()).toHaveProperty("reason");
    game.pickEndingChoice("stay");
    expect(game.state.gameOver).toBe("stay");
    expect(game.state.pendingEndingCheckpoint).toBe(false);
    expect(game.skipForge()).toHaveProperty("reason");
  } finally {
    clearSlot(slot);
  }
});
