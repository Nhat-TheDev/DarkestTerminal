import { expect, test } from "bun:test";
import { Game } from "../src/engine/game";
import { createArtifactInstance, findEquippedArtifact } from "../src/engine/artifactInstances";
import { migrateGameState } from "../src/engine/migration";
import { grantArtifact } from "../src/engine/party";
import { isSaveStateValid } from "../src/engine/save";

const PARTY = ["knight", "mage", "rogue", "acolyte"];

test("replacing one copy keeps the other copy and its grade", () => {
  const game = new Game(1);
  const owner = game.state.party[0]!;
  const first = createArtifactInstance(game.state, "pendant-of-calm");
  const second = createArtifactInstance(game.state, "pendant-of-calm");
  first.grade = 1;
  owner.equippedArtifacts = [first, second, createArtifactInstance(game.state, "sharp-claw")];

  expect(first.instanceId).not.toBe(second.instanceId);
  grantArtifact(game.state, "heart-of-stone");
  expect(game.resolveArtifactEquip(owner.id, second.instanceId)).toBeNull();
  expect(findEquippedArtifact(game.state, first.instanceId)).toEqual({ owner, instance: first });
  expect(findEquippedArtifact(game.state, second.instanceId)).toBeNull();
  expect(owner.equippedArtifacts.map(({ artifactId, grade }) => [artifactId, grade])).toEqual([
    ["pendant-of-calm", 1], ["sharp-claw", 0], ["heart-of-stone", 0],
  ]);
});

test("1.3.0 save migration assigns stable distinct identities to equipment and both pending grants", () => {
  const save = JSON.parse(JSON.stringify(new Game(1, PARTY).state));
  delete save.artifactInventoryRevision;
  delete save.artifactInstanceSequence;
  for (const member of save.party) {
    delete member.equippedArtifacts;
    member.equippedArtifactIds = ["iron-gauntlet", "iron-gauntlet"];
  }
  save.pendingArtifactDecision = { artifactId: "iron-gauntlet", forceEquip: true };
  save.secondJackpotArtifactId = "iron-gauntlet";
  delete save.secondJackpotArtifact;

  const state = migrateGameState(structuredClone(save), "1.3.0");
  const artifacts = [
    ...state.party.flatMap((member) => member.equippedArtifacts),
    state.pendingArtifactDecision!.artifact,
    state.secondJackpotArtifact!,
  ];
  expect(new Set(artifacts.map(({ instanceId }) => instanceId)).size).toBe(artifacts.length);
  expect(artifacts.every(({ grade }) => grade === 0)).toBe(true);
  expect(state.pendingArtifactDecision!.forceEquip).toBe(true);
  expect(state).toEqual(migrateGameState(structuredClone(save), "1.3.0"));
  expect(state).toEqual(migrateGameState(structuredClone(state), "1.3.0"));
  const another = createArtifactInstance(state, "iron-gauntlet");
  expect(artifacts.some(({ instanceId }) => instanceId === another.instanceId)).toBe(false);
  expect(isSaveStateValid(state)).toBe(true);
  state.secondJackpotArtifact!.instanceId = state.pendingArtifactDecision!.artifact.instanceId;
  expect(isSaveStateValid(state)).toBe(false);
});
