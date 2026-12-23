import { expect, test } from "bun:test";
import { getArtifact } from "../src/data/artifacts";
import { createArtifactInstance } from "../src/engine/artifactInstances";
import { commitForge, forgeOutcomeForRoll, quoteForge } from "../src/engine/forge";
import { Game } from "../src/engine/game";
import { clearSlot, gameFromSave, loadSave } from "../src/engine/save";
import { derivedRng } from "../src/engine/rng";
import type { ForgeOutcome, ForgeRequest } from "../src/types";
import { BALANCE } from "../src/data/balanceConfig";
import { pinData } from "./helpers";

pinData(
  [BALANCE.artifacts, { forgeCoinFees: { common: 25 }, forgeDestructionPercent: 5, forgeSuccessPercent: 50 }],
);

const PARTY = ["knight", "mage", "rogue", "acolyte"];

test.each([
  [0, "success"], [49, "success"], [50, "failure"], [94, "failure"], [95, "destroyed"], [99, "destroyed"],
] as const)("Forge roll %i resolves to %s", (roll, outcome) => {
  expect(forgeOutcomeForRoll(roll)).toBe(outcome);
});

test("Forge selects exact duplicate instances and rolls back the whole attempt if the save fails", () => {
  const game = new Game(1, PARTY);
  const { state } = game;
  state.combat = null;
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
  const owner = state.party[0]!;
  const target = createArtifactInstance(state, "pendant-of-calm");
  const ingredient = createArtifactInstance(state, "pendant-of-calm");
  owner.equippedArtifacts = [target, ingredient];
  const definition = getArtifact(target.artifactId);
  const approved = definition.upgradeProfile;
  definition.upgradeProfile = { rules: { calm: { amount: 6 } } };
  const request = { targetInstanceId: target.instanceId, payment: { kind: "artifact", instanceId: ingredient.instanceId } } as const;
  try {
    const before = structuredClone(state);
    expect(quoteForge(state, request)).toHaveProperty("targetInstanceId", target.instanceId);
    expect(quoteForge(state, { ...request, payment: { kind: "artifact", instanceId: target.instanceId } })).toHaveProperty("reason");
    let outcome: ForgeOutcome | undefined;
    expect(commitForge(state, request, () => {
      outcome = state.postBoss?.forgeReceipt?.outcome;
      throw new Error("disk unavailable");
    })).toHaveProperty("reason");
    expect(state).toEqual(before);
    expect(commitForge(state, request, () => {})).toBeNull();
    expect(state.postBoss?.forgeReceipt?.outcome).toBe(outcome);
    expect(state.postBoss?.forgeReceipt?.payment).toMatchObject({ kind: "artifact", instanceId: ingredient.instanceId });
    expect(owner.equippedArtifacts.some((entry) => entry.instanceId === ingredient.instanceId)).toBe(false);
    expect(commitForge(state, request, () => {})).toHaveProperty("reason");
  } finally {
    definition.upgradeProfile = approved;
  }
});

test("a committed coin payment and grade reload as a single Forge result", () => {
  const slot = "slot5";
  const game = new Game(1, PARTY, undefined, undefined, false, slot);
  const state = game.state;
  state.combat = null;
  state.floor.rooms.find((room) => room.id === state.currentRoomId)!.type = "boss";
  state.runId = "test-forge";
  state.coins = 100;
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
  const attempt = `${state.runId}:forge:${state.floor.depth}:${state.currentRoomId}`;
  const seed = Array.from({ length: 100 }, (_, index) => index).find((index) => derivedRng(index, attempt).int(0, 99) < 50);
  state.runSeed = seed!;
  const definition = getArtifact("pendant-of-calm");
  const approved = definition.upgradeProfile;
  definition.upgradeProfile = { statPackage: { maxHp: { flat: 22, percent: 12.5 } }, rules: { calm: { amount: 6 } } };
  const target = createArtifactInstance(state, definition.id);
  const retained = createArtifactInstance(state, definition.id);
  state.party[0]!.equippedArtifacts = [target, retained];
  const request = { targetInstanceId: target.instanceId, payment: { kind: "coins" } } as const;
  try {
    expect(game.forgeArtifact(request)).toBeNull();
    const resumed = gameFromSave(loadSave(slot), slot);
    expect(resumed.state.coins).toBe(75);
    expect(resumed.state.postBoss?.forgeReceipt).toMatchObject({ targetInstanceId: target.instanceId, outcome: "success", acknowledged: false });
    expect(resumed.state.party[0]!.equippedArtifacts).toEqual([{ ...target, grade: 1 }, retained]);
    expect(resumed.forgeArtifact(request)).not.toBeNull();
    expect(resumed.acknowledgeForgeResult()).toBeNull();
    expect(loadSave(slot).state.postBoss).toMatchObject({ stage: "advance", forgeReceipt: { acknowledged: true } });
  } finally {
    definition.upgradeProfile = approved;
    clearSlot(slot);
  }
});

test.each(["target-owner", "material-owner", "material-removed", "coins"] as const)(
  "Forge rejects a confirmation after %s changes",
  (change) => {
    const { state } = new Game(1, PARTY);
    state.combat = null;
    state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
    state.coins = 25;
    const [owner, payer] = state.party;
    const target = createArtifactInstance(state, "pendant-of-calm");
    const material = createArtifactInstance(state, "pendant-of-calm");
    owner!.equippedArtifacts = [target];
    payer!.equippedArtifacts = [material];
    const request: ForgeRequest = {
      targetInstanceId: target.instanceId,
      payment: change === "coins" ? { kind: "coins" } : { kind: "artifact", instanceId: material.instanceId },
    };
    expect(quoteForge(state, request)).toHaveProperty("targetInstanceId", target.instanceId);
    if (change === "target-owner") owner!.isAlive = false;
    if (change === "material-owner") payer!.isAlive = false;
    if (change === "material-removed") payer!.equippedArtifacts = [];
    if (change === "coins") state.coins--;
    const before = structuredClone(state);
    let saves = 0;
    expect(commitForge(state, request, () => { saves++; })).toHaveProperty("reason");
    expect(saves).toBe(0);
    expect(state).toEqual(before);
  },
);

test("Forge destruction removes both selected copies and survives a reload", () => {
  const slot = "slot5";
  const game = new Game(1, PARTY, undefined, undefined, false, slot);
  const { state } = game;
  state.combat = null;
  state.floor.rooms.find((room) => room.id === state.currentRoomId)!.type = "boss";
  state.runId = "test-forge-material-destruction";
  state.coins = 100;
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
  const attempt = `${state.runId}:forge:${state.floor.depth}:${state.currentRoomId}`;
  state.runSeed = Array.from({ length: 100 }, (_, index) => index)
    .find((index) => forgeOutcomeForRoll(derivedRng(index, attempt).int(0, 99)) === "destroyed")!;
  const target = createArtifactInstance(state, "pendant-of-calm");
  const material = createArtifactInstance(state, "pendant-of-calm");
  const retained = createArtifactInstance(state, "pendant-of-calm");
  state.party[0]!.equippedArtifacts = [target, retained];
  state.party[1]!.equippedArtifacts = [material];
  const request = { targetInstanceId: target.instanceId, payment: { kind: "artifact", instanceId: material.instanceId } } as const;
  try {
    expect(game.forgeArtifact(request)).toBeNull();
    const resumed = gameFromSave(loadSave(slot), slot);
    expect(resumed.state.coins).toBe(100);
    expect(resumed.state.postBoss?.forgeReceipt).toMatchObject({
      targetInstanceId: target.instanceId,
      outcome: "destroyed",
      payment: { kind: "artifact", instanceId: material.instanceId, ownerId: state.party[1]!.id },
    });
    expect(resumed.state.party[0]!.equippedArtifacts).toEqual([retained]);
    expect(resumed.state.party[1]!.equippedArtifacts).toEqual([]);
    expect(resumed.forgeArtifact(request)).toHaveProperty("reason");
    expect(resumed.state.party[0]!.equippedArtifacts).toEqual([retained]);
  } finally {
    clearSlot(slot);
  }
});
