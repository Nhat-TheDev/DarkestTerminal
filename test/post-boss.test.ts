import { afterEach, describe, expect, test } from "bun:test";
import { Game } from "../src/engine/game";
import { enterRoom, getRoom } from "../src/engine/dungeon";
import { migrateGameState } from "../src/engine/migration";
import { clearSlot, gameFromSave, loadSave, saveRun } from "../src/engine/save";
import { startCombat } from "../src/engine/combat";
import { CAMP_KIT_ITEM_ID } from "../src/data/items";
import { spawnMonster } from "../src/data/monsters";
import { grantArtifact } from "../src/engine/party";
import { artifactFixtures } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";
import { loadProfile, profileFilename, saveProfile } from "../src/engine/profile";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { changeCost, emptyMemory, mergeCost } from "../src/engine/memory";
import { t } from "../src/data/strings";
import type { HeldAbility, Id } from "../src/types";
import { ENDING_CHECKPOINT_FLOOR_DEPTH, FOUNDER_FLOOR_DEPTH } from "../src/data/endings";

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

const SPARE = "iron-skin";

function holdSpare(game: Game, spares = 1): Game {
  game.memory.held[SPARE] = { level: 0, spares };
  game.memory.stardust = mergeCost(game.memory, SPARE)!;
  return game;
}

/** Past the rewards and the camp offer, onto whatever follows them. */
function pastCamp(game: Game): Game {
  game.state.lastRoomDrops = null;
  game.state.pendingFloorMilestoneOmenId = null;
  game.state.pendingJournalFind = null;
  game.state.pendingJournal = null;
  game.state.inventory[CAMP_KIT_ITEM_ID] = 1;
  game.nextPostBossStage();
  expect(game.state.postBoss?.stage).toBe("camp");
  expect(game.completePostBossCamp(false)).toBeNull();
  return game;
}

function pastForge(game: Game): Game {
  if (game.state.postBoss?.stage === "forge") expect(game.skipForge()).toBeNull();
  return game;
}

test("a boss goes from camp to the Forge to the rest stop to the next floor", () => {
  const depth = BALANCE.artifacts.forgeMilestoneInterval;
  const game = pastCamp(holdSpare(clearGuard("boss", depth)));
  expect(game.state.postBoss?.stage).toBe("forge");
  expect(game.state.postBoss?.forgeRoomId).toBeDefined();
  expect(game.leaveRestStop()).toHaveProperty("reason");
  expect(game.skipForge()).toBeNull();
  expect(game.state.postBoss?.stage).toBe("rest");
  game.advancePostBoss();
  expect(game.state.floor.depth).toBe(depth);
  expect(game.leaveRestStop()).toBeNull();
  expect(game.state.postBoss?.stage).toBe("advance");
  game.advancePostBoss();
  expect(game.state.floor.depth).toBe(depth + 1);
});

test("an elite goes from camp to the rest stop", () => {
  const game = pastCamp(holdSpare(clearGuard("elite", BALANCE.artifacts.forgeMilestoneInterval)));
  expect(game.state.postBoss?.stage).toBe("rest");
});

test("a guard floor with no camp kit goes from its scenes to the rest stop", () => {
  const game = clearGuard("boss", 4);
  game.state.inventory[CAMP_KIT_ITEM_ID] = 0;
  game.state.lastRoomDrops = null;
  game.state.pendingJournalFind = null;
  game.state.pendingJournal = null;
  game.nextPostBossStage();
  expect(game.state.postBoss?.stage).toBe("rest");
});

test("the rest stop opens with no spares held", () => {
  const game = clearGuard("boss", 4);
  game.memory.held[SPARE] = { level: 0, spares: 0 };
  expect(pastCamp(game).state.postBoss?.stage).toBe("rest");
});

test("floor 100 has the rest stop before the ending choice", () => {
  const game = pastForge(pastCamp(clearGuard("boss", ENDING_CHECKPOINT_FLOOR_DEPTH)));
  expect(game.state.postBoss?.stage).toBe("rest");
  expect(game.state.pendingEndingCheckpoint).toBeFalsy();
  expect(game.leaveRestStop()).toBeNull();
  game.advancePostBoss();
  expect(game.state.pendingEndingCheckpoint).toBe(true);
});

test("winning the founder fight opens the rest stop", () => {
  const game = new Game(2, PARTY);
  game.state.floor.depth = FOUNDER_FLOOR_DEPTH;
  game.state.pendingFounderDialogue = true;
  game.enterFounderFight();
  const founder = game.ctx.monsters.find((m) => m.id === getRoom(game.state.floor, game.state.currentRoomId).monsterIds[0])!;
  founder.attack = 0;
  const attacker = game.state.party[0]!;
  for (const c of game.state.party) c.hp = c.maxHp = 1_000_000;
  // One hit per HP bar, past whatever it recovers.
  attacker.attack = 1_000_000;
  for (let round = 0; round < 10 && game.state.combat!.phase !== "over"; round++) {
    founder.hp = 1;
    game.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: founder.id }]);
    game.resolve();
  }
  expect(game.state.combat?.outcome).toBe("victory");
  expect(game.clearFinishedCombat()).toBe(true);
  game.state.pendingArtifactDecision = null;

  expect(pastForge(pastCamp(game)).state.postBoss?.stage).toBe("rest");
});

test("the rest stop survives a reload and is left once", () => {
  const slot = "slot5";
  try {
    const game = pastCamp(holdSpare(clearGuard("boss", 4, slot)));
    expect(game.mergeAbility(SPARE)).toBeNull();
    saveRun(game);

    const loaded = gameFromSave(loadSave(slot), slot);
    loaded.nextPostBossStage();

    expect(loaded.state.postBoss?.stage).toBe("rest");
    expect(loaded.leaveRestStop()).toBeNull();
    expect(loaded.state.postBoss?.stage).toBe("advance");
    expect(loaded.leaveRestStop()).toHaveProperty("reason");
    expect(loaded.state.postBoss?.stage).toBe("advance");
  } finally {
    clearSlot(slot);
  }
});

test.each([
  [true, "forge"],
  [false, "rest"],
] as const)("a run saved at the merge stop goes to the Forge it is owed, otherwise to the rest stop (Forge owed: %p)", (forgeEligible, stage) => {
  const slot = "slot5";
  try {
    const game = clearGuard("boss", BALANCE.artifacts.forgeMilestoneInterval, slot);
    Object.assign(game.state.postBoss!, { stage: "merge", mergeEligible: true, forgeEligible });
    saveRun(game);

    const loaded = gameFromSave(loadSave(slot), slot);

    expect(loaded.state.postBoss?.stage).toBe(stage);
    expect(loaded.state.postBoss?.forgeRoomId !== undefined).toBe(forgeEligible);
    expect(pastForge(loaded).state.postBoss?.stage).toBe("rest");
  } finally {
    clearSlot(slot);
  }
});

test("a merge, letting go or leaving outside the rest stop is refused", () => {
  const game = holdSpare(clearGuard("boss", 4));
  const before = structuredClone(game.memory);
  expect(game.mergeAbility(SPARE)).toHaveProperty("reason");
  expect(game.letGoAbility(SPARE)).toHaveProperty("reason");
  expect(game.leaveRestStop()).toHaveProperty("reason");
  expect(game.memory).toEqual(before);
  expect(game.state.postBoss?.stage).toBe("rewards");
});

test("Artifacts are exchanged only at the rest stop", () => {
  const game = clearGuard("boss", 4);
  const [giver, taker] = game.state.party;
  giver!.equippedArtifacts = artifactFixtures("travelers-ration");
  const { instanceId } = giver!.equippedArtifacts[0]!;
  expect(game.exchangeArtifact(instanceId, taker!.id)).toHaveProperty("reason");
  expect(giver!.equippedArtifacts).toHaveLength(1);

  pastCamp(game);

  expect(game.exchangeArtifact(instanceId, taker!.id)).toBeNull();
  expect(taker!.equippedArtifacts.map((artifact) => artifact.instanceId)).toContain(instanceId);
});

test("merging a carried ability changes the hero now", () => {
  const slot = "slot5";
  const carried = "thornhide";
  const carrying = (level: number) => {
    const memory = { ...emptyMemory(), held: { [carried]: { level, spares: 1 } } };
    saveProfile(slot, { ...loadProfile(slot), memory });
    return new Game(1, PARTY, undefined, [carried, null, null, null], false, slot);
  };
  const stats = ({ maxHp, maxMp, attack, defense, magicPower, speed }: Game["state"]["party"][number]) => ({ maxHp, maxMp, attack, defense, magicPower, speed });
  try {
    const upgraded = stats(carrying(1).state.party[0]!);
    const game = carrying(0);
    const knight = game.state.party[0]!;
    expect(stats(knight)).not.toEqual(upgraded);
    game.state.combat = null;
    game.state.postBoss = { floorDepth: game.state.floor.depth, roomId: game.state.currentRoomId, stage: "rest", forgeEligible: false };
    game.memory.stardust = mergeCost(game.memory, carried)!;
    knight.hp = 1;

    expect(game.mergeAbility(carried)).toBeNull();

    expect(knight.equippedAbilityLevel).toBe(1);
    expect(stats(knight)).toEqual(upgraded);
    expect(knight.hp).toBe(1);
    expect(loadProfile(slot).memory).toMatchObject({ held: { [carried]: { level: 1, spares: 0 } }, stardust: 0 });
    expect(game.letGoAbility(carried)).toHaveProperty("reason");
    expect(loadProfile(slot).memory.held[carried]).toBeDefined();
  } finally {
    clearSlot(slot);
  }
});

describe("changing an ability", () => {
  const slot = "slot5";
  const [plain, roomy, spare] = ["iron-skin", "thornhide", "battle-instinct"] as const;

  afterEach(() => clearSlot(slot));

  /** At the rest stop, the first heroes carrying `carried`, with Stardust for exactly one change to `next`. */
  function resting(carried: (Id | null)[], next: Id, held: Record<Id, HeldAbility> = {}): Game {
    const all = Object.fromEntries([...carried, next].filter((id): id is Id => !!id).map((id) => [id, { level: 0, spares: 0 }]));
    const memory = { ...emptyMemory(), held: { ...all, ...held } };
    saveProfile(slot, { ...loadProfile(slot), memory });
    const game = new Game(1, PARTY, undefined, PARTY.map((_, i) => carried[i] ?? null), false, slot);
    game.state.combat = null;
    Object.assign(getRoom(game.state.floor, game.state.currentRoomId), { type: "boss", cleared: true });
    game.state.postBoss = { floorDepth: game.state.floor.depth, roomId: game.state.currentRoomId, stage: "rest", forgeEligible: false };
    game.memory.stardust = changeCost(game.memory, next);
    saveProfile(slot, { ...loadProfile(slot), memory: game.memory });
    saveRun(game);
    return game;
  }

  const stats = ({ maxHp, maxMp, attack, defense, magicPower, speed }: Game["state"]["party"][number]) => ({ maxHp, maxMp, attack, defense, magicPower, speed });
  const reload = () => gameFromSave(loadSave(slot), slot);

  test("a change is paid and the hero carries it at Memory's level", () => {
    const held = { [plain]: { level: 2, spares: 1 }, [roomy]: { level: 3, spares: 0 } };
    const upgraded = stats(resting([roomy], plain, held).state.party[0]!);
    const game = resting([plain], roomy, held);
    const hero = game.state.party[0]!;
    hero.hp = 1;
    game.memory.stardust += 1;

    expect(game.changeAbility(hero.id, roomy)).toBeNull();

    expect(game.memory.stardust).toBe(1);
    expect(hero.equippedAbilityId).toBe(roomy);
    expect(hero.equippedAbilityLevel).toBe(3);
    expect(stats(hero)).toEqual(upgraded);
    expect(hero.hp).toBe(1);
    expect(game.memory.held[plain]).toEqual({ level: 2, spares: 1 });
  });

  test("it survives a reload", () => {
    const game = resting([plain], roomy, { [roomy]: { level: 3, spares: 0 } });
    const hero = game.state.party[0]!;
    expect(game.changeAbility(hero.id, roomy)).toBeNull();

    expect(loadProfile(slot).memory).toEqual(game.memory);
    const loaded = reload();
    expect(loaded.state.party[0]).toMatchObject({ equippedAbilityId: roomy, equippedAbilityLevel: 3, ...stats(hero), hp: hero.hp });
    expect(loaded.memory).toEqual(game.memory);
  });

  test("taking the old one up again costs again", () => {
    const game = resting([plain], roomy);
    const hero = game.state.party[0]!;
    expect(game.changeAbility(hero.id, roomy)).toBeNull();
    expect(game.changeAbility(hero.id, plain)).toEqual({ reason: t("errors.notEnoughStardust") });
    game.memory.stardust = changeCost(game.memory, plain);

    expect(game.changeAbility(hero.id, plain)).toBeNull();

    expect(hero.equippedAbilityId).toBe(plain);
    expect(game.memory.stardust).toBe(0);
  });

  test("a carried ability cannot be taken, a fallen hero's included", () => {
    const game = resting([plain, roomy], spare);
    const [hero, other] = game.state.party;
    game.memory.stardust = changeCost(game.memory, roomy);
    expect(game.changeAbility(hero!.id, roomy)).toEqual({ reason: t("errors.abilityCarried") });
    Object.assign(other!, { isAlive: false, hp: 0 });
    expect(game.changeAbility(hero!.id, roomy)).toEqual({ reason: t("errors.abilityCarried") });
    expect(hero!.equippedAbilityId).toBe(plain);
  });

  test("a fallen hero cannot change", () => {
    const game = resting([plain], roomy);
    const hero = game.state.party[0]!;
    Object.assign(hero, { isAlive: false, hp: 0 });
    const before = structuredClone(game.memory);

    expect(game.changeAbility(hero.id, roomy)).toEqual({ reason: t("errors.needLivingCharacter") });

    expect(hero.equippedAbilityId).toBe(plain);
    expect(game.memory).toEqual(before);
  });

  test("a hero carrying nothing can take one up", () => {
    const game = resting([], roomy);
    const hero = game.state.party[0]!;
    expect(game.changeAbility(hero.id, roomy)).toBeNull();
    expect(hero.equippedAbilityId).toBe(roomy);
    expect(reload().state.party[0]!.equippedAbilityId).toBe(roomy);
  });

  test.each([
    ["Memory", profileFilename(slot)],
    ["the run", `${slot}.json`],
  ])("a failed write of %s undoes the change", (_, filename) => {
    // A directory where the atomic write puts its temporary file makes that write fail.
    const blocker = join(process.env.DARKEST_TERMINAL_SAVE_DIR!, `${filename}.tmp`);
    const game = resting([roomy], plain);
    const hero = game.state.party[0]!;
    const before = structuredClone({ hero, memory: game.memory });
    mkdirSync(blocker);
    try {
      expect(game.changeAbility(hero.id, plain)).toEqual({ reason: t("errors.changeSaveFailed") });
    } finally {
      rmSync(blocker, { recursive: true });
    }

    expect({ hero, memory: game.memory }).toEqual(before);
    expect(loadProfile(slot).memory).toEqual(before.memory);
    expect(reload().state.party[0]).toEqual(before.hero);
  });

  test("it is refused away from the rest stop", () => {
    const game = resting([plain], roomy);
    game.state.postBoss!.stage = "advance";
    const hero = game.state.party[0]!;

    expect(game.changeAbility(hero.id, roomy)).toEqual({ reason: t("errors.nothingToDecide") });

    expect(hero.equippedAbilityId).toBe(plain);
  });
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
  expect(resumed.postBoss?.stage).toBe("rest");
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
  expect(game.leaveRestStop()).toBeNull();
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
    reload("rest");
    expect(game.skipForge()).toHaveProperty("reason");
    expect(game.leaveRestStop()).toBeNull();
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
