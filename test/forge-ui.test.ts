import { expect, test } from "bun:test";
import { getArtifact } from "../src/data/artifacts";
import { createArtifactInstance } from "../src/engine/artifactInstances";
import { Game } from "../src/engine/game";
import { renderFooter, renderMain } from "../src/ui/screens/forge";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { clearSlot, gameFromSave, loadSave } from "../src/engine/save";
import { getRoom } from "../src/engine/dungeon";
import { BALANCE } from "../src/data/balanceConfig";
import { pinData } from "./helpers";

pinData(
  [getArtifact("pendant-of-calm"), { rules: { 0: { operations: { 0: { amount: 5 } } } } }],
  [BALANCE.artifacts, { forgeCoinFees: { common: 25 }, forgeDestructionPercent: 5, forgeSuccessPercent: 50 }],
);

test("Forge preview names the payment, exact fields, and risk before confirmation", () => {
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"]);
  const { state } = game;
  state.combat = null;
  state.coins = 100;
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
  const definition = getArtifact("pendant-of-calm");
  const approved = definition.upgradeProfile;
  const target = createArtifactInstance(state, definition.id);
  state.party[0]!.equippedArtifacts = [target];
  definition.upgradeProfile = { rules: { calm: { amount: 6 } } };
  try {
    const view = renderMain(game, { kind: "forgePreview", request: { targetInstanceId: target.instanceId, payment: { kind: "coins" } } });
    expect(view).toContain("25 coins");
    expect(view).toContain("lose 5 Fear");
    expect(view).toContain("lose 6 Fear");
    expect(view).toContain("50% success");
    expect(view).toContain("45% failure");
    expect(view).toContain("5% destruction");
  } finally {
    definition.upgradeProfile = approved;
  }
});

test("the terminal reopens a saved result and cannot charge twice", async () => {
  const slot = "slot4";
  const setup = await createTestRenderer({ width: 150, height: 45 });
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, slot);
  const { state } = game;
  state.combat = null;
  state.coins = 100;
  getRoom(state.floor, state.currentRoomId).type = "boss";
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge",
    forgeEligible: true, forgeRoomId: "test-forge" };
  const target = createArtifactInstance(state, "pendant-of-calm");
  state.party[0]!.equippedArtifacts = [target];
  try {
    expect(game.forgeArtifact({ targetInstanceId: target.instanceId, payment: { kind: "coins" } })).toBeNull();
    const loaded = gameFromSave(loadSave(slot), slot);
    const app = new App(setup.renderer, loaded);
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgeResult");
    setup.mockInput.pressKey("1");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgeResult");
    expect(loaded.state.coins).toBe(75);
    setup.mockInput.pressKey("RETURN");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("restStop");
    setup.mockInput.pressKey("RETURN");
    await setup.renderOnce();
    expect(loaded.state.floor.depth).toBe(2);
  } finally {
    setup.renderer.destroy();
    clearSlot(slot);
  }
});

test("a consumed +1 ingredient retains its name and owner on the reloaded receipt", () => {
  const slot = "slot4";
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, slot);
  const { state } = game;
  state.combat = null;
  getRoom(state.floor, state.currentRoomId).type = "boss";
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
  const target = createArtifactInstance(state, "pendant-of-calm");
  const ingredient = createArtifactInstance(state, "charm-of-life");
  ingredient.grade = 1;
  const owner = state.party[1]!;
  state.party[0]!.equippedArtifacts = [target];
  owner.equippedArtifacts = [ingredient];
  const request = { targetInstanceId: target.instanceId, payment: { kind: "artifact", instanceId: ingredient.instanceId } } as const;
  try {
    expect(renderMain(game, { kind: "forgePreview", request })).toContain("Charm of Life +1");
    expect(game.forgeArtifact(request)).toBeNull();
    const loaded = gameFromSave(loadSave(slot), slot);
    expect(loaded.state.postBoss?.forgeReceipt?.payment).toMatchObject({ grade: 1, ownerId: owner.id, rarity: "common" });
    expect(loaded.state.party[1]!.equippedArtifacts).toEqual([]);
    const result = renderMain(loaded, { kind: "forgeResult" });
    expect(result).toContain("Charm of Life +1");
    expect(result).toContain(owner.name);
  } finally {
    clearSlot(slot);
  }
});

test("Forge labels unavailable targets and an unaffordable sole payment", () => {
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"]);
  const { state } = game;
  state.combat = null;
  state.coins = 0;
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
  const targetUi = { kind: "forgeTarget" } as const;
  expect(renderMain(game, targetUi)).toContain("No artifacts can be tempered.");
  expect(renderFooter(game, targetUi)).toBe("[Enter] Leave");

  const tempered = createArtifactInstance(state, "pendant-of-calm");
  tempered.grade = 1;
  const target = createArtifactInstance(state, "pendant-of-calm");
  state.party[0]!.equippedArtifacts = [tempered];
  state.party[1]!.equippedArtifacts = [target];
  state.party[1]!.isAlive = false;
  const blocked = renderMain(game, targetUi);
  expect(blocked).toContain("No artifacts can be tempered.");
  expect(blocked).toContain("Pendant of Calm +1");
  expect(blocked).toContain("Already tempered.");
  expect(blocked).toContain("You must choose 1 living character.");

  state.party[1]!.isAlive = true;
  state.party[0]!.equippedArtifacts = [];
  const paymentUi = { kind: "forgePayment", targetInstanceId: target.instanceId } as const;
  expect(renderMain(game, paymentUi)).toContain("25 coins — Not enough coins on hand.");
  expect(renderFooter(game, paymentUi)).toBe("[1] Payment   [Enter] Back");
});

test("the terminal can back out of a Forge preview without spending the attempt", async () => {
  const setup = await createTestRenderer({ width: 100, height: 32 });
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"]);
  const { state } = game;
  state.combat = null;
  state.coins = 100;
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "forge", forgeEligible: true };
  const target = createArtifactInstance(state, "guardians-unburnt-ember");
  state.party[0]!.equippedArtifacts = [target];
  try {
    const app = new App(setup.renderer, game);
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgeTarget");
    expect(setup.captureCharFrame()).toContain("Guardian's Unburnt Ember");
    setup.mockInput.pressKey("1");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgePayment");
    setup.mockInput.pressKey("1");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgePreview");
    setup.mockInput.pressKey("1");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgePreview");
    expect(state.postBoss.forgeReceipt).toBeUndefined();
    setup.mockInput.pressKey("RETURN");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgePreview");
    setup.mockInput.pressKey("RETURN");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgePayment");
    setup.mockInput.pressKey("RETURN");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("forgeTarget");
    expect(state.coins).toBe(100);
    expect(state.postBoss.forgeReceipt).toBeUndefined();
    expect(state.party[0]!.equippedArtifacts).toEqual([target]);
    setup.mockInput.pressKey("RETURN");
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("restStop");
    setup.mockInput.pressKey("RETURN");
    await setup.renderOnce();
    expect(state.floor.depth).toBe(2);
    expect(setup.captureCharFrame()).toContain("Monsters");
  } finally {
    setup.renderer.destroy();
  }
});
