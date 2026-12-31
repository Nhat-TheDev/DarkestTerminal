import { describe, expect, test } from "bun:test";
import { getClass } from "../src/data/classes";
import { characterStatBreakdown, createCharacter, exchangeArtifact, MAX_EQUIPPED_ARTIFACTS, recomputeCharacterStats } from "../src/engine/party";
import { ARTIFACTS, getArtifact } from "../src/data/artifacts";
import { Game } from "../src/engine/game";
import { isSaveStateValid } from "../src/engine/save";
import { t } from "../src/data/strings";
import { getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { applyStatusEffectToActor, expireStatusEffect } from "../src/engine/statuses";
import { applyExhaustedMultiplier } from "../src/engine/survival";
import { MAX_LEVEL } from "../src/data/levelGrowth";
import { RELIGIONS } from "../src/data/religions";
import type { ArtifactInstance, Character, GameState, Id, Summon, StatusEffectDefinition } from "../src/types";
import { artifactFixtures, pinData, spawnInto, makeCtx } from "./helpers";

pinData(
  [getClass("knight").passiveSkill, { ranks: { 1: { maxHpPercent: 5 }, 2: { defensePercent: 10, maxHpPercent: 10 }, 3: { defensePercent: 14, maxHpPercent: 15 } } }],
);

describe("Knight passive: permanent stat buff", () => {
  test("the passive adds no aggro at any rank", () => {
    const cls = getClass("knight");
    for (const level of [4, 5, 20, 35]) {
      const knight = createCharacter(`v${level}`, "Knight", cls, level);
      recomputeCharacterStats(knight, 100, null);
      expect(knight.aggro).toBe(cls.baseAggro);
    }
  });

  test("rank 1/2/3 grant +5%/+10%/+15% maxHp and +7%/+10%/+14% defense over the same level with the passive artificially removed", () => {
    const cls = getClass("knight");
    for (const [level, hpPercent, defPercent] of [
      [5, 5, 7],
      [20, 10, 10],
      [35, 15, 14],
    ] as const) {
      const withPassive = createCharacter(`v-${level}`, "Knight", cls, level);
      recomputeCharacterStats(withPassive, 100, null);
      const noPassive = createCharacter(`v-${level}-base`, "Knight", cls, level);
      // createCharacter never runs recomputeCharacterStats, so this is the passive-free base.
      expect(withPassive.maxHp).toBe(Math.round(noPassive.maxHp * (1 + hpPercent / 100)));
      expect(withPassive.defense).toBe(Math.round(noPassive.defense * (1 + defPercent / 100)));
    }
  });
});

describe("accuracy", () => {
  test("accuracy does not grow with level", () => {
    const cls = getClass("knight");
    for (const level of [1, MAX_LEVEL]) {
      expect(createCharacter("a", "A", cls, level).accuracy).toBe(cls.baseAccuracy);
    }
  });

  test("an exhausted party loses accuracy, a boon does not change it", () => {
    const cls = getClass("knight");
    const hero = createCharacter("a", "A", cls);
    expect(characterStatBreakdown(hero, 0, null).accuracy.total).toBe(applyExhaustedMultiplier(cls.baseAccuracy, 0));
    for (const religion of RELIGIONS) {
      expect(characterStatBreakdown(hero, 100, { religionId: religion.id, depth: 1 }).accuracy.boon).toBe(0);
    }
  });

  test("an accuracy status on a minion or a monster changes nothing", () => {
    const status: StatusEffectDefinition = { id: "fx-sharp-eye", name: "Fixture Sharp Eye", description: "x", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "accuracy", amount: 6 }] };
    STATUS_EFFECTS.push(status);
    try {
      const { ctx } = makeCtx();
      const monster = spawnInto(ctx, "goblin");
      const minion: Summon = { id: "s1", ownerId: "p1", archetypeId: "shadow-clone", name: "Clone", hp: 5, maxHp: 5, attack: 1, defense: 1, magicPower: 0, aggro: 1, speed: 1, activeStatusEffects: [], actionsTaken: 0, maxActions: 2 };
      for (const actor of [monster, minion]) {
        applyStatusEffectToActor(actor, status.id, 2, { log: [] });
        expect("accuracy" in actor).toBe(false);
        const active = actor.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId) === status)!;
        expireStatusEffect(actor, active, { log: [] });
        expect("accuracy" in actor).toBe(false);
      }
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(status), 1);
    }
  });
});

describe("exchanging Artifacts", () => {
  const MAX_HP_ARTIFACT = "charm-of-life";
  pinData([getArtifact(MAX_HP_ARTIFACT), { statPackage: { maxHp: { flat: 40, percent: 0 } } }]);

  const PLAIN = ["iron-gauntlet", "stone-of-endurance", "pendant-of-calm", "eternal-vial", "vigil-cloth", "linen-wrist-wrap"];
  const CURSED = ARTIFACTS.find((artifact) => artifact.isCursed)!.id;

  function twoHeroes(giverIds: Id[], takerIds: Id[]): { state: GameState; giver: Character; taker: Character } {
    const state = new Game(2, ["knight", "mage", "rogue", "acolyte"]).state;
    const [giver, taker] = state.party as [Character, Character];
    giver.equippedArtifacts = artifactFixtures(...giverIds);
    taker.equippedArtifacts = artifactFixtures(...takerIds);
    for (const hero of [giver, taker]) recomputeCharacterStats(hero, state.satiety, state.boon);
    return { state, giver, taker };
  }

  const fullOfPlain = (offset = 0) => PLAIN.slice(offset, offset + MAX_EQUIPPED_ARTIFACTS);

  function expectRecomputed(state: GameState, hero: Character): void {
    const expected = structuredClone(hero);
    recomputeCharacterStats(expected, state.satiety, state.boon);
    expect(hero).toEqual(expected);
  }

  function expectRefused(state: GameState, reason: string, instanceId: string, toCharacterId: Id, returnInstanceId?: string): void {
    const before = structuredClone(state.party);
    expect(exchangeArtifact(state, instanceId, toCharacterId, returnInstanceId)).toEqual({ reason });
    expect(state.party).toEqual(before);
  }

  test("an Artifact moves into an empty slot", () => {
    const { state, giver, taker } = twoHeroes([MAX_HP_ARTIFACT, "iron-gauntlet"], ["vigil-cloth"]);
    const moved: ArtifactInstance = giver.equippedArtifacts[0]!;
    moved.grade = 1;
    recomputeCharacterStats(giver, state.satiety, state.boon);
    const before = { giver: giver.maxHp, taker: taker.maxHp };

    expect(exchangeArtifact(state, moved.instanceId, taker.id)).toBeNull();

    expect(giver.equippedArtifacts.map((a) => a.artifactId)).toEqual(["iron-gauntlet"]);
    expect(taker.equippedArtifacts.at(-1)).toEqual({ instanceId: moved.instanceId, artifactId: MAX_HP_ARTIFACT, grade: 1 });
    expect(giver.maxHp).toBeLessThan(before.giver);
    expect(taker.maxHp).toBeGreaterThan(before.taker);
    expectRecomputed(state, giver);
    expectRecomputed(state, taker);
  });

  test.each([
    ["full slots", fullOfPlain(0), fullOfPlain(MAX_EQUIPPED_ARTIFACTS)],
    ["an empty slot", ["iron-gauntlet", MAX_HP_ARTIFACT], ["vigil-cloth", "linen-wrist-wrap"]],
  ])("a swap keeps both places with %s", (_, giverIds, takerIds) => {
    const { state, giver, taker } = twoHeroes(giverIds, takerIds);
    const given = giver.equippedArtifacts[0]!;
    const returned = taker.equippedArtifacts[1]!;
    const giverAfter = [returned, ...giver.equippedArtifacts.slice(1)];
    const takerAfter = taker.equippedArtifacts.map((artifact) => (artifact === returned ? given : artifact));

    expect(exchangeArtifact(state, given.instanceId, taker.id, returned.instanceId)).toBeNull();

    expect(giver.equippedArtifacts).toEqual(giverAfter);
    expect(taker.equippedArtifacts).toEqual(takerAfter);
    expectRecomputed(state, giver);
    expectRecomputed(state, taker);
  });

  test("a full hero needs one to give back", () => {
    const { state, giver, taker } = twoHeroes(["iron-gauntlet"], fullOfPlain(1));
    expectRefused(state, t("errors.needUnequipFirst"), giver.equippedArtifacts[0]!.instanceId, taker.id);
  });

  test("a full hero with only cursed Artifacts has none to give back", () => {
    const { state, giver, taker } = twoHeroes(["iron-gauntlet"], Array(MAX_EQUIPPED_ARTIFACTS).fill(CURSED));
    expectRefused(state, t("errors.nothingToGiveBack", { hero: taker.name }), giver.equippedArtifacts[0]!.instanceId, taker.id);
  });

  test("a cursed Artifact moves in neither direction", () => {
    const { state, giver, taker } = twoHeroes(["iron-gauntlet", CURSED], [CURSED]);
    const [plain, cursed] = giver.equippedArtifacts;
    expectRefused(state, t("errors.cursedStays"), cursed!.instanceId, taker.id);
    expectRefused(state, t("errors.cursedStays"), plain!.instanceId, taker.id, taker.equippedArtifacts[0]!.instanceId);
  });

  test("a fallen hero takes no part", () => {
    const { state, giver, taker } = twoHeroes(["iron-gauntlet"], ["vigil-cloth"]);
    for (const fallen of [giver, taker]) {
      fallen.isAlive = false;
      expectRefused(state, t("errors.needLivingCharacter"), giver.equippedArtifacts[0]!.instanceId, taker.id);
      fallen.isAlive = true;
    }
  });

  test("an Artifact cannot go to the hero who wears it, and an unknown one is refused", () => {
    const { state, giver, taker } = twoHeroes(["iron-gauntlet"], ["vigil-cloth"]);
    const given = giver.equippedArtifacts[0]!.instanceId;
    expectRefused(state, t("errors.sameWearer"), given, giver.id);
    expectRefused(state, t("errors.artifactNotOwned"), "no-such-instance", taker.id);
    expectRefused(state, t("errors.characterNotFound"), given, "no-such-hero");
    expectRefused(state, t("errors.artifactNotEquippedOnCharacter"), given, taker.id, "no-such-instance");
  });

  test("losing max HP clamps HP and gaining it does not heal", () => {
    const { state, giver, taker } = twoHeroes([MAX_HP_ARTIFACT], []);
    giver.hp = giver.maxHp;
    taker.hp = 1;

    expect(exchangeArtifact(state, giver.equippedArtifacts[0]!.instanceId, taker.id)).toBeNull();

    expect(giver.hp).toBe(giver.maxHp);
    expect(taker.hp).toBe(1);
    for (const hero of [giver, taker]) {
      expect(hero.hp).toBeGreaterThan(0);
      expect(hero.hp).toBeLessThanOrEqual(hero.maxHp);
    }
    expect(isSaveStateValid(state)).toBe(true);
  });
});
