import { createArtifactInstance } from "../src/engine/artifactInstances";
import { captureChoiceNarration, resolveChoiceNarration } from "../src/engine/choiceNarration";
import { bloodAltarPay } from "../src/engine/events/bloodAltar";
import { describe, test, expect } from "bun:test";
import { Rng } from "../src/engine/rng";
import { getRoom, moveToRoom, pickEventText } from "../src/engine/dungeon";
import { rollArtifact, rollArtifactWithMinRarity, rollArtifactOrCursed, getArtifact } from "../src/data/artifacts";
import { rollEvent, EVENTS, getEvent, assertEventDataConsistent, eventTexts, eventTextParts, plainEventText } from "../src/data/events";
import { curseAggroBoostSum } from "../src/engine/artifacts";
import { grantArtifact, recomputeAllPartyStats, removeArtifactFromCharacter } from "../src/engine/party";
import { drainSatiety } from "../src/engine/survival";
import { MERCHANT_PRICE_COINS } from "../src/engine/events/merchant";
import { spawnEventGuardianMonsters } from "../src/data/floor";
import { spawnMonster } from "../src/data/monsters";
import { Game } from "../src/engine/game";
import { armEventExit, pickReflectionPrompt } from "../src/engine/events/shared";
import { eventUiState } from "../src/ui/state";
import { artifactFixtureId, artifactFixtures, makeCtx, pinData } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";
import { getItem } from "../src/data/items";
import { t } from "../src/data/strings";
import { getClass } from "../src/data/classes";

pinData(
  [getArtifact("shackle-of-hunger"), { rules: { 1: { operations: { 0: { defensePenaltyPercent: 30, magicPowerPercent: 30, threshold: 50 } } } }, satietyDrain: { belowPercent: 50, percent: 20 }, statPackage: { attack: { flat: 12 } } }],
  [getArtifact("unstable-core"), { statPackage: { maxMp: { flat: 30 } } }],
  [BALANCE.events, { cursedArtifactChance: 0.3, gamblingDenPotMultiplier: 2 }],
  [getClass("mage"), { baseDefense: 5, baseMagicPower: 16 }],
);

function forceEventRoom(game: Game, eventId: string) {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  room.type = "event";
  room.cleared = false;
  room.rolledEventId = eventId;
  return room;
}

describe("events", () => {
  test("rollEvent picks only Common/Rare ids, roughly 65/35", () => {
    const rng = new Rng(3);
    const commonIds = new Set(EVENTS.filter((e) => e.tier === "common").map((e) => e.id));
    const rareIds = new Set(EVENTS.filter((e) => e.tier === "rare").map((e) => e.id));
    let commonCount = 0;
    const total = 4000;
    for (let i = 0; i < total; i++) {
      const id = rollEvent(rng, 999, []);
      expect(commonIds.has(id) || rareIds.has(id)).toBe(true);
      if (commonIds.has(id)) commonCount++;
    }
    expect(commonCount / total).toBeGreaterThan(0.6);
    expect(commonCount / total).toBeLessThan(0.7);
  });

  test("rollArtifactWithMinRarity('rare') never rolls Common", () => {
    const rng = new Rng(4);
    const counts: Record<string, number> = {};
    const total = 6000;
    for (let i = 0; i < total; i++) {
      const rarity = getArtifact(rollArtifactWithMinRarity("rare", rng)).rarity;
      counts[rarity] = (counts[rarity] ?? 0) + 1;
    }
    expect(counts["common"] ?? 0).toBe(0);
    expect((counts["rare"] ?? 0) / total).toBeGreaterThan(0.55);
    expect((counts["rare"] ?? 0) / total).toBeLessThan(0.65);
    expect((counts["epic"] ?? 0) / total).toBeGreaterThan(0.06);
    expect((counts["epic"] ?? 0) / total).toBeLessThan(0.14);
  });

  test("rollArtifactWithMinRarity('epic') always returns an Epic", () => {
    const rng = new Rng(6);
    for (let i = 0; i < 20; i++) expect(getArtifact(rollArtifactWithMinRarity("epic", rng)).rarity).toBe("epic");
  });

  test("rollArtifactOrCursed rolls Cursed roughly 30% of the time", () => {
    const rng = new Rng(7);
    let cursedCount = 0;
    const total = 4000;
    for (let i = 0; i < total; i++) {
      if (getArtifact(rollArtifactOrCursed(rng, 35)).isCursed) cursedCount++;
    }
    expect(cursedCount / total).toBeGreaterThan(0.24);
    expect(cursedCount / total).toBeLessThan(0.36);
  });

  test("moveToRoom doesn't auto-resolve open-chest — it stays pending until opened", () => {
    const game = new Game(1);
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "open-chest";
    moveToRoom(game.state, target.id, game.ctx);
    expect(game.state.pendingArtifactDecision).toBeNull();
    expect(room.cleared).toBe(false);
  });

  test("openChest grants a pending decision and clears the room", () => {
    const game = new Game(1);
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "open-chest";
    moveToRoom(game.state, target.id, game.ctx);

    expect(game.openChest()).toBeNull();
    expect(game.state.pendingArtifactDecision).not.toBeNull();
    expect(game.state.pendingArtifactDecision!.forceEquip).toBe(false);
    expect(room.cleared).toBe(true);
  });

  test("openChest rejects without a chest room to open", () => {
    const game = new Game(1);
    expect(game.openChest()).not.toBeNull();
  });

  test("moveToRoom doesn't start combat for a guardian-fight room", () => {
    const game = new Game(2);
    game.state.combat = null;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.monsterIds = [];
    room.rolledEventId = "guardian-fight";
    const monsterCountBefore = game.ctx.monsters.length;
    moveToRoom(game.state, target.id, game.ctx);
    expect(game.state.combat).toBeNull();
    expect(room.monsterIds.length).toBe(0);
    expect(game.ctx.monsters.length).toBe(monsterCountBefore);
    expect(room.cleared).toBe(false);
  });

  test("enterGuardianFight starts combat, skipGuardianFight closes with no fight", () => {
    const game = new Game(2);
    game.state.combat = null;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.monsterIds = [];
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);

    expect(game.enterGuardianFight()).toBeNull();
    expect(game.state.combat).not.toBeNull();
    expect(room.monsterIds.length).toBeGreaterThanOrEqual(1);
    expect(room.monsterIds.length).toBeLessThanOrEqual(2);

    const game2 = new Game(9);
    game2.state.combat = null;
    const target2 = game2.connectedRoomChoices()[0]!;
    const room2 = getRoom(game2.state.floor, target2.id);
    room2.type = "event";
    room2.monsterIds = [];
    room2.rolledEventId = "guardian-fight";
    moveToRoom(game2.state, target2.id, game2.ctx);

    expect(game2.skipGuardianFight()).toBeNull();
    expect(game2.state.combat).toBeNull();
    expect(room2.cleared).toBe(true);
    expect(room2.monsterIds.length).toBe(0);
  });

  test("enterGuardianFight/skipGuardianFight reject without a pending fight", () => {
    const game = new Game(2);
    expect(game.enterGuardianFight()).not.toBeNull();
    expect(game.skipGuardianFight()).not.toBeNull();
  });

  test("spawnEventGuardianMonsters scales stats by the guardian multiplier, not exp", () => {
    const rng = new Rng(1);
    const depth = 5;
    const monsters = spawnEventGuardianMonsters(rng, depth);
    expect(monsters.length).toBeGreaterThanOrEqual(1);
    expect(monsters.length).toBeLessThanOrEqual(2);
    for (const m of monsters) {
      const base = spawnMonster(m.archetypeId, depth);
      expect(m.maxHp).toBe(Math.round(base.maxHp * BALANCE.events.eventGuardianStatMultiplier.maxHp));
      expect(m.hp).toBe(m.maxHp);
      expect(m.attack).toBe(Math.round(base.attack * BALANCE.events.eventGuardianStatMultiplier.attack));
      expect(m.defense).toBe(Math.round(base.defense * BALANCE.events.eventGuardianStatMultiplier.defense));
      expect(m.expReward).toBe(base.expReward);
    }
  });

  test("moveToRoom pre-rolls 4 merchant offers", () => {
    const game = new Game(3);
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "merchant";
    moveToRoom(game.state, target.id, game.ctx);
    expect(game.state.activeEvent?.eventId).toBe("merchant");
    expect(game.state.activeEvent?.offerArtifactIds).toHaveLength(4);
    expect(game.state.activeEvent?.refreshCount).toBe(0);
  });

  test("merchantPurchase deducts coins and grants the artifact, rejects when short", () => {
    const game = new Game(4);
    forceEventRoom(game, "merchant");
    game.state.activeEvent = { eventId: "merchant", offerArtifactIds: ["iron-gauntlet"], refreshCount: 0 };
    const cost = MERCHANT_PRICE_COINS[getArtifact("iron-gauntlet").rarity];
    game.state.coins = cost;
    expect(game.merchantPurchase(0)).toBeNull();
    expect(game.state.coins).toBe(0);
    expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe("iron-gauntlet");
    expect(getRoom(game.state.floor, game.state.currentRoomId).cleared).toBe(true);

    const game2 = new Game(5);
    forceEventRoom(game2, "merchant");
    game2.state.activeEvent = { eventId: "merchant", offerArtifactIds: ["iron-gauntlet"], refreshCount: 0 };
    game2.state.coins = cost - 1;
    expect(game2.merchantPurchase(0)).not.toBeNull();
  });

  test("merchantRefresh re-rolls offers, capped per visit", () => {
    const game = new Game(6);
    forceEventRoom(game, "merchant");
    game.state.activeEvent = { eventId: "merchant", offerArtifactIds: ["iron-gauntlet", "sharp-claw", "ancient-sword", "heart-of-stone"], refreshCount: 0 };
    game.state.coins = 1000;
    expect(game.merchantRefresh()).toBeNull();
    expect(game.state.coins).toBe(1000 - BALANCE.events.merchantRefreshCostCoins);
    expect(game.state.activeEvent?.refreshCount).toBe(1);
    game.acknowledgeChoiceNarration();
    for (let used = 1; used < BALANCE.events.merchantMaxRefreshes; used++) {
      expect(game.merchantRefresh()).toBeNull();
      game.acknowledgeChoiceNarration();
    }
    expect(game.state.activeEvent?.refreshCount).toBe(BALANCE.events.merchantMaxRefreshes);
    expect(game.merchantRefresh()).not.toBeNull(); // exhausted
  });

  test("bloodAltarPay costs a share of max HP for a random artifact", () => {
    const game = new Game(7);
    forceEventRoom(game, "blood-altar");
    const c = game.state.party[0]!;
    const before = c.hp;
    const cost = Math.floor((c.maxHp * BALANCE.events.bloodAltarHpPercent) / 100);
    expect(game.bloodAltarPay(c.id)).toBeNull();
    expect(c.hp).toBe(before - cost);
    expect(game.state.pendingArtifactDecision).not.toBeNull();
  });

  test("cursedShrineDecide: accept grants the offer, decline grants nothing", () => {
    const game = new Game(8);
    forceEventRoom(game, "cursed-shrine");
    game.state.activeEvent = { eventId: "cursed-shrine", offerArtifactIds: ["blackened-locket"] };
    expect(game.cursedShrineDecide(true)).toBeNull();
    expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe("blackened-locket");
    expect(game.state.pendingArtifactDecision?.forceEquip).toBe(true); // isCursed auto-detected

    const game2 = new Game(9);
    forceEventRoom(game2, "cursed-shrine");
    game2.state.activeEvent = { eventId: "cursed-shrine", offerArtifactIds: ["blackened-locket"] };
    expect(game2.cursedShrineDecide(false)).toBeNull();
    expect(game2.state.pendingArtifactDecision).toBeNull();
  });

  test("twinAltarsChoose forces equip, requiring a replacement when full", () => {
    const game = new Game(10);
    forceEventRoom(game, "twin-altars");
    game.state.activeEvent = { eventId: "twin-altars", offerArtifactIds: ["iron-gauntlet", "sharp-claw"] };
    const c = game.state.party[0]!;
    expect(game.twinAltarsChoose(0)).toBeNull();
    expect(game.state.pendingArtifactDecision).toMatchObject({ artifact: { artifactId: "iron-gauntlet" }, forceEquip: true });
    expect(game.resolveArtifactEquip(c.id)).toBeNull();
    expect(c.equippedArtifacts.map((artifact) => artifact.artifactId)).toContain("iron-gauntlet");

    const game2 = new Game(11);
    const c2 = game2.state.party[0]!;
    for (const id of ["ancient-sword", "heart-of-stone", "eternal-vial"]) {
      grantArtifact(game2.state, id);
      expect(game2.resolveArtifactEquip(c2.id)).toBeNull();
    }
    forceEventRoom(game2, "twin-altars");
    game2.state.activeEvent = { eventId: "twin-altars", offerArtifactIds: ["iron-gauntlet", "sharp-claw"] };
    expect(game2.twinAltarsChoose(0)).toBeNull();
    expect(game2.resolveArtifactEquip(c2.id)).not.toBeNull(); // full, no replaceArtifactId
    expect(game2.resolveArtifactEquip(c2.id, artifactFixtureId([c2], "ancient-sword"))).toBeNull();
    expect(c2.equippedArtifacts.map((artifact) => artifact.artifactId)).toContain("iron-gauntlet");
    expect(c2.equippedArtifacts.map((artifact) => artifact.artifactId)).not.toContain("ancient-sword");
  });

  test("sacrifice removes an artifact and rolls at/above its rarity", () => {
    const game = new Game(12);
    forceEventRoom(game, "sacrificial-circle");
    const c = game.state.party[0]!;
    let sawSubUnique = false;
    for (let i = 0; i < 60 && !sawSubUnique; i++) {
      forceEventRoom(game, "sacrificial-circle");
      c.equippedArtifacts = artifactFixtures("bloodthirsty-blade");
      expect(game.sacrifice(artifactFixtureId(game.state.party, "bloodthirsty-blade"))).toBeNull();
      const rarity = getArtifact(game.state.pendingArtifactDecision!.artifact.artifactId).rarity;
      if (rarity === "common" || rarity === "rare") sawSubUnique = true;
      game.acknowledgeChoiceNarration();
      game.state.pendingArtifactDecision = null;
      game.state.pendingEventExit = null;
    }
    expect(sawSubUnique).toBe(false);
  });

  test("sacrificial-circle allows one sacrifice per visit, then the room closes", () => {
    const game = new Game(12);
    forceEventRoom(game, "sacrificial-circle");
    const c = game.state.party[0]!;
    c.equippedArtifacts = artifactFixtures("scholars-insight", "scholars-insight");
    expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
    expect(getRoom(game.state.floor, game.state.currentRoomId).cleared).toBe(true);
    expect(game.state.narrativeCounters.artifactsSacrificed).toBe(1);
    expect(game.state.pendingEventExit).toEqual({ eventId: "sacrificial-circle", withReflection: true });
    expect(game.state.pendingChoiceNarration?.caseKey).toBe("sacrifice");
    game.acknowledgeChoiceNarration();
    game.state.pendingArtifactDecision = null;
    expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).not.toBeNull();
    expect(c.equippedArtifacts.map((artifact) => artifact.artifactId)).toEqual(["scholars-insight"]);
    expect(game.state.narrativeCounters.artifactsSacrificed).toBe(1);
  });

  test("gambling den: enter, continue, stop, and loss flows", () => {
    let sawWin = false;
    let sawLoss = false;
    for (let seed = 1; seed < 100 && !(sawWin && sawLoss); seed++) {
      const game = new Game(seed);
      forceEventRoom(game, "gambling-den");
      game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
      game.state.coins = 20;
      expect(game.gamblingDenEnter()).toBeNull();
      expect(game.state.coins).toBe(0);
      const gamble = game.state.activeEvent?.gambleState;
      if (gamble) {
        expect(gamble.pot).toBe(40);
        game.acknowledgeChoiceNarration();
        expect(game.gamblingDenStop()).toBeNull();
        expect(game.state.coins).toBe(40);
        sawWin = true;
      } else {
        sawLoss = true;
      }
    }
    expect(sawWin).toBe(true);
    expect(sawLoss).toBe(true);
  });

  test("gambling den round 4 win awards 2 Epic artifacts sequentially", () => {
    let seed = 1;
    let jackpotHit = false;
    for (; seed < 400 && !jackpotHit; seed++) {
      const game = new Game(seed);
      forceEventRoom(game, "gambling-den");
      game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
      game.state.coins = 20;
      game.gamblingDenEnter();
      for (let round = 1; round <= 3 && game.state.activeEvent?.gambleState; round++) {
        game.acknowledgeChoiceNarration();
        game.gamblingDenContinue();
      }
      if (game.state.pendingArtifactDecision && !game.state.activeEvent?.gambleState) {
        jackpotHit = true;
        expect(getArtifact(game.state.pendingArtifactDecision.artifact.artifactId).rarity).toBe("epic");
        expect(game.state.secondJackpotArtifact).not.toBeNull();
        const c = game.state.party[0]!;
        expect(game.resolveArtifactEquip(c.id)).toBeNull();
        // the 2nd jackpot artifact chains in automatically once the 1st decision resolves
        expect(game.state.pendingArtifactDecision).not.toBeNull();
        expect(getArtifact(game.state.pendingArtifactDecision!.artifact.artifactId).rarity).toBe("epic");
        expect(game.state.secondJackpotArtifact).toBeNull();
      }
    }
    expect(jackpotHit).toBe(true);
  });

  test("hermitExchangeFortune costs coins and rolls a replacement ≥ its rarity", () => {
    const game = new Game(13);
    forceEventRoom(game, "wandering-hermit");
    const c = game.state.party[0]!;
    c.equippedArtifacts.push(...artifactFixtures("blackened-locket")); // isCursed
    game.state.coins = BALANCE.events.wanderingHermitExchangeCostCoins;
    expect(game.hermitExchangeFortune(artifactFixtureId(game.state.party, "blackened-locket"))).toBeNull();
    expect(game.state.coins).toBe(0);
    expect(c.equippedArtifacts.map((artifact) => artifact.artifactId)).not.toContain("blackened-locket");
    expect(game.state.pendingArtifactDecision).not.toBeNull();

    const game2 = new Game(14);
    forceEventRoom(game2, "wandering-hermit");
    const c2 = game2.state.party[0]!;
    c2.equippedArtifacts.push(...artifactFixtures("iron-gauntlet"));
    game2.state.coins = BALANCE.events.wanderingHermitExchangeCostCoins - 1;
    expect(game2.hermitExchangeFortune(artifactFixtureId(game2.state.party, "iron-gauntlet"))).not.toBeNull(); // not enough coins
  });

  test("collapsedFloorAttempt costs HP, grants an artifact rolled from the depth-scaled boss odds on success", () => {
    let sawSuccess = false;
    let sawFailure = false;
    for (let seed = 1; seed < 60 && !(sawSuccess && sawFailure); seed++) {
      const game = new Game(seed);
      forceEventRoom(game, "collapsed-floor");
      game.state.floor.depth = 131; // the deepest step of the depth-scaled boss odds: Rare is about 1 in 50 million there
      const c = game.state.party[0]!;
      const hpBefore = c.hp;
      expect(game.collapsedFloorAttempt(c.id)).toBeNull();
      expect(c.hp).toBeLessThan(hpBefore);
      if (game.state.pendingArtifactDecision) {
        expect(["unique", "epic"]).toContain(getArtifact(game.state.pendingArtifactDecision.artifact.artifactId).rarity);
        sawSuccess = true;
      } else {
        sawFailure = true;
      }
    }
    expect(sawSuccess).toBe(true);
    expect(sawFailure).toBe(true);
  });

  test("Shackle of Hunger raises drain and trades Defense for attack and magic below half Satiety", () => {
    const game = new Game(15, ["mage", "knight", "rogue", "acolyte"]);
    const wearer = game.state.party[0]!;
    const { attack, defense, magicPower } = wearer;
    game.state.satiety = 60;
    grantArtifact(game.state, "shackle-of-hunger");
    expect(game.resolveArtifactEquip(wearer.id)).toBeNull();
    expect(getArtifact("shackle-of-hunger").rarity).toBe("unique");
    expect(wearer.defense).toBe(defense);
    expect(wearer.attack).toBe(attack + 12);
    expect(wearer.magicPower).toBe(magicPower);

    drainSatiety(game.state, 10, []);
    expect(game.state.satiety).toBe(48);
    recomputeAllPartyStats(game.state);
    expect(wearer.attack).toBe(attack + 13);
    expect(wearer.magicPower).toBe(magicPower + Math.round(magicPower * 0.3));
    expect(wearer.defense).toBe(defense - 2);
    drainSatiety(game.state, 10, []);
    expect(game.state.satiety).toBe(33);
  });

  test("Unstable Core adds its MP stat package on equip without changing Aggro", () => {
    const game = new Game(15);
    const c = game.state.party[0]!;
    const baseAggro = c.aggro;
    const baseMp = c.maxMp;
    grantArtifact(game.state, "unstable-core");
    expect(game.resolveArtifactEquip(c.id)).toBeNull();
    expect(curseAggroBoostSum(c)).toBe(0);
    expect(c.aggro).toBe(baseAggro);
    expect(c.maxMp).toBe(baseMp + 30);
    expect(removeArtifactFromCharacter(game.state, c.id, artifactFixtureId([c], "unstable-core"))).toBeNull();
    expect(c.aggro).toBe(baseAggro);
    expect(c.maxMp).toBe(baseMp);
  });
});

describe("recurring narrative NPCs (docs/gameplay-decisions/08-events.md §8.3)", () => {
  test("resolveEventEntry shows the original description on the 1st visit; metNarrativeNpcIds is only marked once the event closes, not on room entry", () => {
    const game = new Game(20);
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "merchant";
    moveToRoom(game.state, target.id, game.ctx);
    const merchantEvent = EVENTS.find((e) => e.id === "merchant")!;
    expect(game.state.message).toBe(plainEventText(merchantEvent.description));
    expect(game.state.metNarrativeNpcIds).not.toContain("merchant"); // still the 1st visit
    game.merchantLeave();
    expect(game.state.metNarrativeNpcIds).toContain("merchant"); // marked only once the visit closes
  });

  test("resolveEventEntry shows returnDescription once the event id is already in metNarrativeNpcIds", () => {
    const game = new Game(21);
    game.state.metNarrativeNpcIds = ["wandering-hermit"];
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "wandering-hermit";
    moveToRoom(game.state, target.id, game.ctx);
    const hermitReturnDescription = EVENTS.find((e) => e.id === "wandering-hermit")!.returnDescription;
    expect(typeof hermitReturnDescription).toBe("string");
    expect(game.state.message).toBe(plainEventText(hermitReturnDescription as string));
  });

  test("resolveEventEntry leaves events without a returnDescription unaffected by metNarrativeNpcIds (e.g. cursed-shrine)", () => {
    const game = new Game(22);
    game.state.metNarrativeNpcIds = ["cursed-shrine"];
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "cursed-shrine";
    moveToRoom(game.state, target.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "cursed-shrine")!.description));
  });

  test("gambling den closing paths set lastGamblingDenOutcome to lost/won/declined", () => {
    let sawLoss = false;
    let sawBankedWin = false;
    for (let seed = 1; seed < 100 && !(sawLoss && sawBankedWin); seed++) {
      const game = new Game(seed);
      forceEventRoom(game, "gambling-den");
      game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
      game.state.coins = 20;
      game.gamblingDenEnter();
      if (game.state.activeEvent?.gambleState) {
        game.acknowledgeChoiceNarration();
        game.gamblingDenStop();
        expect(game.state.lastGamblingDenOutcome).toBe("won");
        sawBankedWin = true;
      } else {
        expect(game.state.lastGamblingDenOutcome).toBe("lost");
        sawLoss = true;
      }
    }
    expect(sawLoss).toBe(true);
    expect(sawBankedWin).toBe(true);

    let jackpotHit = false;
    for (let seed = 1; seed < 400 && !jackpotHit; seed++) {
      const game = new Game(seed);
      forceEventRoom(game, "gambling-den");
      game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
      game.state.coins = 20;
      game.gamblingDenEnter();
      for (let round = 1; round <= 3 && game.state.activeEvent?.gambleState; round++) {
        game.acknowledgeChoiceNarration();
        game.gamblingDenContinue();
      }
      if (game.state.pendingArtifactDecision && !game.state.activeEvent?.gambleState) {
        expect(game.state.lastGamblingDenOutcome).toBe("won");
        jackpotHit = true;
      }
    }
    expect(jackpotHit).toBe(true);

    const declinedGame = new Game(50);
    forceEventRoom(declinedGame, "gambling-den");
    declinedGame.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
    declinedGame.gamblingDenLeave();
    expect(declinedGame.state.lastGamblingDenOutcome).toBe("declined");
  });

  test("resolveEventEntry picks gambling-den's returnDescription branch off lastGamblingDenOutcome", () => {
    const gamblingEvent = EVENTS.find((e) => e.id === "gambling-den")!;
    const returnVariants = gamblingEvent.returnDescription as Record<"won" | "lost" | "declined", string>;

    for (const outcome of ["won", "lost", "declined"] as const) {
      const game = new Game(23);
      game.state.metNarrativeNpcIds = ["gambling-den"];
      game.state.lastGamblingDenOutcome = outcome;
      const target = game.connectedRoomChoices()[0]!;
      const room = getRoom(game.state.floor, target.id);
      room.type = "event";
      room.rolledEventId = "gambling-den";
      moveToRoom(game.state, target.id, game.ctx);
      expect(game.state.message).toBe(plainEventText(returnVariants[outcome]));
    }
  });
});

describe("Chain 1: The Guardian's Grudge (docs/gameplay-decisions/08-events.md §8.5)", () => {
  test("counter is shared across guardian-fight and desecrated-altar — skipping 1 of each reaches the threshold", () => {
    const game = new Game(30);
    forceEventRoom(game, "guardian-fight");
    expect(game.skipGuardianFight()).toBeNull();
    expect(game.state.narrativeCounters.guardianFightsSkipped).toBe(1);

    game.acknowledgeChoiceNarration();
    forceEventRoom(game, "desecrated-altar");
    expect(game.skipGuardianFight()).toBeNull();
    expect(game.state.narrativeCounters.guardianFightsSkipped).toBe(2);
  });

  test("at 2 skips: the next guardian-fight/desecrated-altar shows the buildup description, Skip is still offered", () => {
    const game = new Game(31);
    game.state.narrativeCounters.guardianFightsSkipped = 2;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    const buildupDescription = EVENTS.find((e) => e.id === "guardian-fight")!.chainBuildupDescription;
    expect(room.chainVariant).toBe("buildup");
    expect(typeof buildupDescription).toBe("string");
    expect(game.state.message).toBe(plainEventText(buildupDescription as string));
    expect(game.skipGuardianFight()).toBeNull(); // still allowed at 2
  });

  test("at 3 skips: the next guardian-fight/desecrated-altar shows the forced description, Skip is rejected", () => {
    const game = new Game(32);
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "desecrated-altar";
    moveToRoom(game.state, target.id, game.ctx);
    const forcedDescription = EVENTS.find((e) => e.id === "desecrated-altar")!.chainForcedDescription;
    expect(room.chainVariant).toBe("forced");
    expect(typeof forcedDescription).toBe("string");
    expect(game.state.message).toBe(plainEventText(forcedDescription as string));
    expect(game.skipGuardianFight()).not.toBeNull(); // rejected past the threshold
    expect(game.state.narrativeCounters.guardianFightsSkipped).toBe(3);
  });

  test("entering the forced encounter resets the counter back to 0", () => {
    const game = new Game(33);
    game.state.combat = null;
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.monsterIds = [];
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(room.chainVariant).toBe("forced");
    expect(game.enterGuardianFight()).toBeNull();
    expect(game.state.narrativeCounters.guardianFightsSkipped).toBe(0);
  });

  test("below the threshold, guardian-fight/desecrated-altar show the plain description as before", () => {
    const game = new Game(34);
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(room.chainVariant).toBeUndefined();
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "guardian-fight")!.description));
  });

  test("12-world-bible.md §12.13 tier 2: the 2nd+ forced encounter past chainTier2MinFloorDepth shows chainForced2Description, Skip still rejected", () => {
    const game = new Game(35);
    game.state.floor.depth = BALANCE.events.chainTier2MinFloorDepth;
    game.state.narrativeCounters.guardianGrudgeFiredCount = 1; // already fired once before
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    const forced2Description = EVENTS.find((e) => e.id === "guardian-fight")!.chainForced2Description;
    expect(room.chainVariant).toBe("forced2");
    expect(typeof forced2Description).toBe("string");
    expect(game.state.message).toBe(plainEventText(forced2Description as string));
    expect(game.skipGuardianFight()).not.toBeNull(); // still rejected at tier 2
  });

  test("tier 2 stays tier 1 below chainTier2MinFloorDepth, even after the chain has already fired once", () => {
    const game = new Game(36);
    game.state.floor.depth = 1;
    game.state.narrativeCounters.guardianGrudgeFiredCount = 1;
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(room.chainVariant).toBe("forced");
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "guardian-fight")!.chainForcedDescription as string));
  });

  test("guardianGrudgeFiredCount increments on every forced entry and never resets", () => {
    const game = new Game(37);
    game.state.combat = null;
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.monsterIds = [];
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(game.enterGuardianFight()).toBeNull();
    expect(game.state.narrativeCounters.guardianGrudgeFiredCount).toBe(1);
    expect(game.state.narrativeCounters.guardianFightsSkipped).toBe(0); // resets, unlike firedCount
  });
});

describe("Chain 2/3: The Circle Remembers & Blood Debt (docs/gameplay-decisions/08-events.md §8.5)", () => {
  test("sacrificial-circle shows the plain description below the threshold, the escalated one at/past it — and it stays escalated on a later visit", () => {
    const game = new Game(40);
    const c = game.state.party[0]!;

    for (let i = 0; i < 4; i++) {
      forceEventRoom(game, "sacrificial-circle");
      c.equippedArtifacts = artifactFixtures("scholars-insight");
      expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
      game.acknowledgeChoiceNarration();
      game.state.pendingArtifactDecision = null;
      game.state.pendingEventExit = null;
    }
    expect(game.state.narrativeCounters.artifactsSacrificed).toBe(4);

    const target1 = game.connectedRoomChoices()[0]!;
    const room1 = getRoom(game.state.floor, target1.id);
    room1.type = "event";
    room1.rolledEventId = "sacrificial-circle";
    moveToRoom(game.state, target1.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "sacrificial-circle")!.description)); // still below 5

    c.equippedArtifacts = artifactFixtures("scholars-insight");
    expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
    expect(game.state.narrativeCounters.artifactsSacrificed).toBe(5);

    const escalated = EVENTS.find((e) => e.id === "sacrificial-circle")!.chainEscalatedDescription;
    expect(typeof escalated).toBe("string");

    const target2 = game.connectedRoomChoices().find((r) => r.id !== target1.id) ?? game.connectedRoomChoices()[0]!;
    const room2 = getRoom(game.state.floor, target2.id);
    room2.type = "event";
    room2.rolledEventId = "sacrificial-circle";
    moveToRoom(game.state, target2.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(escalated as string));

    // stays escalated — the counter never resets for Chain 2/3 (unlike Chain 1)
    expect(game.state.narrativeCounters.artifactsSacrificed).toBe(5);
    expect(pickEventText(game.state, room2, EVENTS.find((e) => e.id === "sacrificial-circle")!)).toBe(escalated as string);
  });

  test("blood-altar escalates once altarPaymentsCount (bloodAltarPay + collapsedFloorAttempt combined) reaches the threshold", () => {
    const game = new Game(41);
    const c = game.state.party[0]!;

    c.hp = c.maxHp;
    forceEventRoom(game, "blood-altar");
    expect(game.bloodAltarPay(c.id)).toBeNull();
    game.acknowledgeChoiceNarration();
    game.state.pendingArtifactDecision = null;
    c.hp = c.maxHp;
    forceEventRoom(game, "collapsed-floor");
    expect(game.collapsedFloorAttempt(c.id)).toBeNull();
    game.acknowledgeChoiceNarration();
    game.state.pendingArtifactDecision = null;
    c.hp = c.maxHp;
    forceEventRoom(game, "blood-altar");
    expect(game.bloodAltarPay(c.id)).toBeNull();
    expect(game.state.narrativeCounters.altarPaymentsCount).toBe(3);

    const target1 = game.connectedRoomChoices()[0]!;
    const room1 = getRoom(game.state.floor, target1.id);
    room1.type = "event";
    room1.rolledEventId = "blood-altar";
    moveToRoom(game.state, target1.id, game.ctx);
    // Still below the chain-4 threshold, but the cross-event variant fires: collapsedFloorAttempt() set eventOutcomes["collapsed-floor"] to "rescued" or "failed", and either matches.
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "blood-altar")!.crossEventVariants![1]!.description));

    game.acknowledgeChoiceNarration();
    game.state.pendingArtifactDecision = null;
    c.hp = c.maxHp;
    forceEventRoom(game, "collapsed-floor");
    expect(game.collapsedFloorAttempt(c.id)).toBeNull();
    expect(game.state.narrativeCounters.altarPaymentsCount).toBe(4);

    const escalated = EVENTS.find((e) => e.id === "blood-altar")!.chainEscalatedDescription;
    expect(typeof escalated).toBe("string");

    const target2 = game.connectedRoomChoices().find((r) => r.id !== target1.id) ?? game.connectedRoomChoices()[0]!;
    const room2 = getRoom(game.state.floor, target2.id);
    room2.type = "event";
    room2.rolledEventId = "blood-altar";
    moveToRoom(game.state, target2.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(escalated as string));
  });

  test("collapsedFloorAttempt counts toward Chain 3 even when the 60% success roll fails — only the HP payment matters", () => {
    let sawFailure = false;
    for (let seed = 1; seed < 60 && !sawFailure; seed++) {
      const game = new Game(seed);
      const c = game.state.party[0]!;
      c.hp = c.maxHp;
      forceEventRoom(game, "collapsed-floor");
      expect(game.collapsedFloorAttempt(c.id)).toBeNull();
      if (!game.state.pendingArtifactDecision) {
        expect(game.state.narrativeCounters.altarPaymentsCount).toBe(1);
        sawFailure = true;
      }
    }
    expect(sawFailure).toBe(true);
  });

  test("12-world-bible.md §12.13 tier 2: sacrificial-circle needs both threshold2 and chainTier2MinFloorDepth, not the counter alone", () => {
    const game = new Game(42);
    const c = game.state.party[0]!;
    for (let i = 0; i < BALANCE.events.circleRemembersThreshold2; i++) {
      forceEventRoom(game, "sacrificial-circle");
      c.equippedArtifacts = artifactFixtures("scholars-insight");
      expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
      game.acknowledgeChoiceNarration();
      game.state.pendingArtifactDecision = null;
      game.state.pendingEventExit = null;
    }
    expect(game.state.narrativeCounters.artifactsSacrificed).toBe(BALANCE.events.circleRemembersThreshold2);

    // still shallow — counter alone isn't enough, falls back to tier 1's escalated text
    const target1 = game.connectedRoomChoices()[0]!;
    const room1 = getRoom(game.state.floor, target1.id);
    room1.type = "event";
    room1.rolledEventId = "sacrificial-circle";
    moveToRoom(game.state, target1.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "sacrificial-circle")!.chainEscalatedDescription as string));

    // deep enough now — tier 2 text takes over
    game.state.floor.depth = BALANCE.events.chainTier2MinFloorDepth;
    const target2 = game.connectedRoomChoices().find((r) => r.id !== target1.id) ?? game.connectedRoomChoices()[0]!;
    const room2 = getRoom(game.state.floor, target2.id);
    room2.type = "event";
    room2.rolledEventId = "sacrificial-circle";
    moveToRoom(game.state, target2.id, game.ctx);
    const escalated2 = EVENTS.find((e) => e.id === "sacrificial-circle")!.chainEscalated2Description;
    expect(typeof escalated2).toBe("string");
    expect(game.state.message).toBe(plainEventText(escalated2 as string));
  });

  test("12-world-bible.md §12.13 tier 2: blood-altar needs both threshold2 and chainTier2MinFloorDepth", () => {
    const game = new Game(43);
    const c = game.state.party[0]!;
    for (let i = 0; i < BALANCE.events.bloodDebtThreshold2; i++) {
      c.hp = c.maxHp;
      forceEventRoom(game, "blood-altar");
      expect(game.bloodAltarPay(c.id)).toBeNull();
      game.acknowledgeChoiceNarration();
      game.state.pendingArtifactDecision = null;
    }
    expect(game.state.narrativeCounters.altarPaymentsCount).toBe(BALANCE.events.bloodDebtThreshold2);

    const target1 = game.connectedRoomChoices()[0]!;
    const room1 = getRoom(game.state.floor, target1.id);
    room1.type = "event";
    room1.rolledEventId = "blood-altar";
    moveToRoom(game.state, target1.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "blood-altar")!.chainEscalatedDescription as string));

    game.state.floor.depth = BALANCE.events.chainTier2MinFloorDepth;
    const target2 = game.connectedRoomChoices().find((r) => r.id !== target1.id) ?? game.connectedRoomChoices()[0]!;
    const room2 = getRoom(game.state.floor, target2.id);
    room2.type = "event";
    room2.rolledEventId = "blood-altar";
    moveToRoom(game.state, target2.id, game.ctx);
    const escalated2 = EVENTS.find((e) => e.id === "blood-altar")!.chainEscalated2Description;
    expect(typeof escalated2).toBe("string");
    expect(game.state.message).toBe(plainEventText(escalated2 as string));
  });
});

describe("§8.6: Post-event reflection choice (docs/gameplay-decisions/08-events.md)", () => {
  test("armEventExit is a no-op until the room is actually cleared", () => {
    const game = new Game(60);
    forceEventRoom(game, "wandering-hermit"); // forceEventRoom leaves cleared: false
    armEventExit(game.state, game.ctx);
    expect(game.state.pendingEventExit?.withReflection).toBeFalsy();
  });

  test("always triggers on the 1st encounter with an in-scope event; ~50% on repeat encounters", () => {
    // merchant has no engagement gate, so this tests only the trigger frequency.
    const game = new Game(61);
    forceEventRoom(game, "merchant");
    getRoom(game.state.floor, game.state.currentRoomId).cleared = true;
    armEventExit(game.state, game.ctx);
    expect(game.state.pendingEventExit).toEqual({ eventId: "merchant", withReflection: true });

    let sawTriggered = false;
    let sawSkipped = false;
    for (let seed = 1; seed < 200 && !(sawTriggered && sawSkipped); seed++) {
      const g = new Game(seed);
      g.state.eventReflectionStances["merchant"] = "curious"; // already reflected once before
      forceEventRoom(g, "merchant");
      getRoom(g.state.floor, g.state.currentRoomId).cleared = true;
      armEventExit(g.state, g.ctx);
      if (g.state.pendingEventExit?.withReflection) sawTriggered = true;
      else sawSkipped = true;
    }
    expect(sawTriggered).toBe(true);
    expect(sawSkipped).toBe(true);
  });

  test("open-chest and collapsed-floor never trigger a reflection — deliberately out of scope", () => {
    for (const eventId of ["open-chest", "collapsed-floor"]) {
      const game = new Game(62);
      forceEventRoom(game, eventId);
      getRoom(game.state.floor, game.state.currentRoomId).cleared = true;
      armEventExit(game.state, game.ctx);
      expect(game.state.pendingEventExit?.withReflection).toBeFalsy();
    }
  });

  test("pickReflectionPrompt returns the escalated prompt once the matching §8.5 chain has fired", () => {
    const game = new Game(63);
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(room.chainVariant).toBe("forced");

    const event = EVENTS.find((e) => e.id === "guardian-fight")!;
    const prompt = pickReflectionPrompt(game.state, room, event);
    expect(prompt).toBe(event.reflection!.escalatedPrompt);
    expect(prompt).not.toBe(event.reflection!.prompt);
  });

  test("pickReflectionPrompt returns the tier-2 escalated2 prompt once the chain has fired a 2nd time past chainTier2MinFloorDepth (12-world-bible.md §12.13)", () => {
    const game = new Game(66);
    game.state.floor.depth = BALANCE.events.chainTier2MinFloorDepth;
    game.state.narrativeCounters.guardianGrudgeFiredCount = 1;
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(room.chainVariant).toBe("forced2");

    const event = EVENTS.find((e) => e.id === "guardian-fight")!;
    const prompt = pickReflectionPrompt(game.state, room, event);
    expect(prompt).toBe(event.reflection!.escalated2Prompt);
    expect(prompt).not.toBe(event.reflection!.escalatedPrompt);
    expect(prompt).not.toBe(event.reflection!.prompt);
  });

  test("pickReflectionAnswer records the chosen stance and clears pendingEventExit", () => {
    const game = new Game(64);
    forceEventRoom(game, "merchant");
    getRoom(game.state.floor, game.state.currentRoomId).cleared = true;
    armEventExit(game.state, game.ctx);
    expect(game.state.pendingEventExit).toEqual({ eventId: "merchant", withReflection: true });

    game.pickReflectionAnswer(1);
    expect(game.state.pendingEventExit).toBeNull();
    expect(game.state.eventReflectionStances["merchant"]).toBe("wary");
  });

  test("completing a trade (hermitExchangeFortune) triggers a reflection end-to-end", () => {
    const game = new Game(65);
    const c = game.state.party[0]!;
    c.equippedArtifacts = artifactFixtures("scholars-insight");
    game.state.coins = BALANCE.events.wanderingHermitExchangeCostCoins;
    forceEventRoom(game, "wandering-hermit");
    expect(game.hermitExchangeFortune(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
    expect(game.state.pendingEventExit).toEqual({ eventId: "wandering-hermit", withReflection: true });
  });

  test("leaving wandering-hermit without trading doesn't trigger a reflection — nothing happened to reflect on", () => {
    const game = new Game(65);
    forceEventRoom(game, "wandering-hermit");
    game.hermitLeave();
    expect(game.state.pendingEventExit?.withReflection).toBeFalsy();
  });

  test("declining blood-altar (or failing to afford it) doesn't trigger a reflection", () => {
    const game = new Game(66);
    forceEventRoom(game, "blood-altar");
    game.bloodAltarLeave();
    expect(game.state.pendingEventExit?.withReflection).toBeFalsy();
    expect(game.state.eventOutcomes["blood-altar"]).toBe("declined");
  });

  test("paying at blood-altar still triggers a reflection", () => {
    const game = new Game(66);
    const c = game.state.party[0]!;
    c.hp = c.maxHp;
    forceEventRoom(game, "blood-altar");
    expect(game.bloodAltarPay(c.id)).toBeNull();
    expect(game.state.pendingEventExit).toEqual({ eventId: "blood-altar", withReflection: true });
  });

  test("leaving sacrificial-circle without ever sacrificing doesn't trigger a reflection", () => {
    const game = new Game(67);
    forceEventRoom(game, "sacrificial-circle");
    game.sacrificeLeave();
    expect(game.state.pendingEventExit?.withReflection).toBeFalsy();
  });

  test.each([
    ["wandering-hermit", "traded", (g: Game) => g.hermitLeave()],
    ["sacrificial-circle", "sacrificed", (g: Game) => g.sacrificeLeave()],
  ] as const)("leaving %s after engaging on an earlier visit doesn't replay that visit's reflection", (eventId, outcome, leave) => {
    const game = new Game(67);
    forceEventRoom(game, eventId);
    game.state.eventOutcomes[eventId] = outcome;
    leave(game);
    expect(game.state.pendingEventExit).toEqual({ eventId, withReflection: false });
  });

  test("a paid choice can't be taken twice once its room has closed", () => {
    const game = new Game(66);
    const c = game.state.party[0]!;
    c.hp = c.maxHp;
    game.state.coins = 10 * BALANCE.events.wanderingHermitExchangeCostCoins;
    forceEventRoom(game, "blood-altar");
    expect(game.bloodAltarPay(c.id)).toBeNull();
    game.acknowledgeChoiceNarration();
    game.state.pendingArtifactDecision = null;
    const hp = c.hp;
    expect(game.bloodAltarPay(c.id)?.reason).toBe(t("errors.nothingToDecide"));
    expect(c.hp).toBe(hp);
    expect(game.state.narrativeCounters.altarPaymentsCount).toBe(1);
    expect(game.collapsedFloorAttempt(c.id)?.reason).toBe(t("errors.nothingToDecide"));
    c.equippedArtifacts = artifactFixtures("scholars-insight");
    const coins = game.state.coins;
    expect(game.hermitExchangeFortune(artifactFixtureId(game.state.party, "scholars-insight"))?.reason).toBe(t("errors.nothingToDecide"));
    expect(game.state.coins).toBe(coins);
  });

  test("skipping guardian-fight doesn't trigger a reflection written for having fought", () => {
    const game = new Game(68);
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(game.skipGuardianFight()).toBeNull();
    expect(game.state.pendingEventExit?.withReflection).toBeFalsy();
    expect(game.state.eventOutcomes["guardian-fight"]).toBe("skipped");
  });

  test("an action that doesn't close the event (gamblingDenContinue mid-round) never triggers a reflection", () => {
    let seed = 1;
    let sawContinue = false;
    for (; seed < 100 && !sawContinue; seed++) {
      const game = new Game(seed);
      forceEventRoom(game, "gambling-den");
      game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
      game.state.coins = 20;
      game.gamblingDenEnter();
      if (game.state.activeEvent?.gambleState) {
        sawContinue = true;
        expect(game.state.pendingEventExit).toBeFalsy(); // pot doubled, visit still open
      }
    }
    expect(sawContinue).toBe(true);
  });
});

describe("Part C.2: chain tier 3 (10-event-narrative.md)", () => {
  test("Chain 2 tier 3: sacrificial-circle needs both threshold3 and chainTier3MinFloorDepth, not tier 2's bar alone", () => {
    const game = new Game(70);
    const c = game.state.party[0]!;
    for (let i = 0; i < BALANCE.events.circleRemembersThreshold3; i++) {
      forceEventRoom(game, "sacrificial-circle");
      c.equippedArtifacts = artifactFixtures("scholars-insight");
      expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
      game.acknowledgeChoiceNarration();
      game.state.pendingArtifactDecision = null;
      game.state.pendingEventExit = null;
    }
    expect(game.state.narrativeCounters.artifactsSacrificed).toBe(BALANCE.events.circleRemembersThreshold3);

    // deep enough for tier 2 only — tier 2 text still shows, not tier 3
    game.state.floor.depth = BALANCE.events.chainTier2MinFloorDepth;
    const target1 = game.connectedRoomChoices()[0]!;
    const room1 = getRoom(game.state.floor, target1.id);
    room1.type = "event";
    room1.rolledEventId = "sacrificial-circle";
    moveToRoom(game.state, target1.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "sacrificial-circle")!.chainEscalated2Description as string));

    // deep enough now — tier 3 text takes over
    game.state.floor.depth = BALANCE.events.chainTier3MinFloorDepth;
    const target2 = game.connectedRoomChoices().find((r) => r.id !== target1.id) ?? game.connectedRoomChoices()[0]!;
    const room2 = getRoom(game.state.floor, target2.id);
    room2.type = "event";
    room2.rolledEventId = "sacrificial-circle";
    moveToRoom(game.state, target2.id, game.ctx);
    const escalated3 = EVENTS.find((e) => e.id === "sacrificial-circle")!.chainEscalated3Description;
    expect(typeof escalated3).toBe("string");
    expect(game.state.message).toBe(plainEventText(escalated3 as string));
  });

  test("Chain 3 tier 3: blood-altar needs both threshold3 and chainTier3MinFloorDepth", () => {
    const game = new Game(71);
    const c = game.state.party[0]!;
    for (let i = 0; i < BALANCE.events.bloodDebtThreshold3; i++) {
      c.hp = c.maxHp;
      forceEventRoom(game, "blood-altar");
      expect(game.bloodAltarPay(c.id)).toBeNull();
      game.acknowledgeChoiceNarration();
      game.state.pendingArtifactDecision = null;
    }
    expect(game.state.narrativeCounters.altarPaymentsCount).toBe(BALANCE.events.bloodDebtThreshold3);

    game.state.floor.depth = BALANCE.events.chainTier2MinFloorDepth;
    const target1 = game.connectedRoomChoices()[0]!;
    const room1 = getRoom(game.state.floor, target1.id);
    room1.type = "event";
    room1.rolledEventId = "blood-altar";
    moveToRoom(game.state, target1.id, game.ctx);
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "blood-altar")!.chainEscalated2Description as string));

    game.state.floor.depth = BALANCE.events.chainTier3MinFloorDepth;
    const target2 = game.connectedRoomChoices().find((r) => r.id !== target1.id) ?? game.connectedRoomChoices()[0]!;
    const room2 = getRoom(game.state.floor, target2.id);
    room2.type = "event";
    room2.rolledEventId = "blood-altar";
    moveToRoom(game.state, target2.id, game.ctx);
    const escalated3 = EVENTS.find((e) => e.id === "blood-altar")!.chainEscalated3Description;
    expect(typeof escalated3).toBe("string");
    expect(game.state.message).toBe(plainEventText(escalated3 as string));
  });

  test("Chain 1 tier 3: forced3 requires guardianGrudgeFiredCount>=2 AND chainTier3MinFloorDepth — count alone falls back to forced2", () => {
    const game = new Game(72);
    game.state.floor.depth = BALANCE.events.chainTier2MinFloorDepth; // deep enough for tier 2 only
    game.state.narrativeCounters.guardianGrudgeFiredCount = 2;
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(room.chainVariant).toBe("forced2");
  });

  test("Chain 1 tier 3: forced3 fires once both the count and the depth gate are met; escalated3Prompt follows", () => {
    const game = new Game(73);
    game.state.floor.depth = BALANCE.events.chainTier3MinFloorDepth;
    game.state.narrativeCounters.guardianGrudgeFiredCount = 2;
    game.state.narrativeCounters.guardianFightsSkipped = 3;
    const target = game.connectedRoomChoices()[0]!;
    const room = getRoom(game.state.floor, target.id);
    room.type = "event";
    room.rolledEventId = "guardian-fight";
    moveToRoom(game.state, target.id, game.ctx);
    expect(room.chainVariant).toBe("forced3");
    expect(game.state.message).toBe(plainEventText(EVENTS.find((e) => e.id === "guardian-fight")!.chainForced3Description as string));

    const event = EVENTS.find((e) => e.id === "guardian-fight")!;
    const prompt = pickReflectionPrompt(game.state, room, event);
    expect(prompt).toBe(event.reflection!.escalated3Prompt);
    expect(prompt).not.toBe(event.reflection!.escalated2Prompt);

    const err = game.skipGuardianFight();
    expect(err).not.toBeNull(); // still non-skippable at tier 3
  });
});

describe("Part B.1: cross-event continuity (10-event-narrative.md)", () => {
  test("a matching crossEventVariant replaces the base description", () => {
    const game = new Game(90);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    game.state.eventOutcomes["blood-altar"] = "paid";
    const event = EVENTS.find((e) => e.id === "sacrificial-circle")!;
    const text = pickEventText(game.state, room, event);
    expect(text).toBe(event.crossEventVariants![0]!.description);
    expect(text).not.toBe(event.description);
  });

  test("match: 'any' resolves true if any single listed condition matches, across different source events", () => {
    const game = new Game(91);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    game.state.eventOutcomes["open-chest"] = "resolved";
    const event = EVENTS.find((e) => e.id === "doubled-back")!;
    const text = pickEventText(game.state, room, event);
    expect(text).toBe(event.crossEventVariants![0]!.description);
  });

  test("no condition matching falls back to the base description", () => {
    const game = new Game(92);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "doubled-back")!;
    const text = pickEventText(game.state, room, event);
    expect(text).toBe(event.description);
  });

  test("first matching crossEventVariant wins when 2 independent entries both match (wandering-hermit pairs 7/8)", () => {
    const game = new Game(93);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    game.state.eventOutcomes["blood-altar"] = "paid";
    game.state.eventOutcomes["guardian-fight"] = "resolved";
    const event = EVENTS.find((e) => e.id === "wandering-hermit")!;
    const text = pickEventText(game.state, room, event);
    expect(text).toBe(event.crossEventVariants![0]!.description);
    expect(text).not.toBe(event.crossEventVariants![1]!.description);
  });

  test("returnDescription still takes priority over crossEventVariants after the 1st encounter", () => {
    const game = new Game(94);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    game.state.eventOutcomes["still-breathing"] = "resolved";
    game.state.metNarrativeNpcIds.push("merchant");
    const event = EVENTS.find((e) => e.id === "merchant")!;
    const text = pickEventText(game.state, room, event);
    expect(text).toBe(event.returnDescription as string);
  });

  test("bloodAltarPay/bloodAltarLeave write the 'paid'/'declined' outcome tags", () => {
    const game1 = new Game(95);
    forceEventRoom(game1, "blood-altar");
    game1.bloodAltarPay(game1.state.party[0]!.id);
    expect(game1.state.eventOutcomes["blood-altar"]).toBe("paid");

    const game2 = new Game(96);
    forceEventRoom(game2, "blood-altar");
    game2.bloodAltarLeave();
    expect(game2.state.eventOutcomes["blood-altar"]).toBe("declined");
  });

  test("collapsedFloorAttempt writes 'rescued' or 'failed' depending on the roll; collapsedFloorLeave writes 'declined'", () => {
    const game1 = new Game(97);
    forceEventRoom(game1, "collapsed-floor");
    game1.collapsedFloorAttempt(game1.state.party[0]!.id);
    expect(["rescued", "failed"]).toContain(game1.state.eventOutcomes["collapsed-floor"] as string);

    const game2 = new Game(98);
    forceEventRoom(game2, "collapsed-floor");
    game2.collapsedFloorLeave();
    expect(game2.state.eventOutcomes["collapsed-floor"]).toBe("declined");
  });

  test("sacrifice() writes the 'sacrificed' tag immediately, and a later sacrificeLeave() doesn't overwrite it with the generic fallback", () => {
    const game = new Game(99);
    forceEventRoom(game, "sacrificial-circle");
    const c = game.state.party[0]!;
    c.equippedArtifacts = artifactFixtures("scholars-insight");
    expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
    expect(game.state.eventOutcomes["sacrificial-circle"]).toBe("sacrificed");
    game.acknowledgeChoiceNarration();
    game.state.pendingArtifactDecision = null;
    game.sacrificeLeave();
    expect(game.state.eventOutcomes["sacrificial-circle"]).toBe("sacrificed");
  });

  test("closeEvent() writes the generic 'resolved' fallback for an event with no specific handler write", () => {
    const game = new Game(100);
    forceEventRoom(game, "wandering-hermit");
    game.hermitLeave();
    expect(game.state.eventOutcomes["wandering-hermit"]).toBe("resolved");
  });
});

describe("Part B.2: description variant pool (10-event-narrative.md)", () => {
  test("a variant is picked once at roll time and stays pinned across re-renders of the same room", () => {
    const seenIndexes = new Set<number>();
    let sawMultipleVariants = false;
    for (let seed = 1; seed < 400 && !sawMultipleVariants; seed++) {
      const game = new Game(seed);
      const target = game.connectedRoomChoices()[0]!;
      const room = getRoom(game.state.floor, target.id);
      room.type = "event";
      room.cleared = false;
      room.rolledEventId = undefined;
      moveToRoom(game.state, target.id, game.ctx);
      if (room.rolledEventId !== "open-chest") continue;
      const event = EVENTS.find((e) => e.id === "open-chest")!;
      const possibleTexts = [event.description, ...(event.descriptionVariants ?? [])];
      const text1 = pickEventText(game.state, room, event);
      const text2 = pickEventText(game.state, room, event);
      expect(text1).toBe(text2); // pinned
      expect(possibleTexts).toContain(text1);
      seenIndexes.add(room.descriptionVariantIndex ?? 0);
      if (seenIndexes.size >= 2) sawMultipleVariants = true;
    }
    expect(sawMultipleVariants).toBe(true);
  });
});

describe("Part C.3/D: depth gates and once-lifetime events (10-event-narrative.md)", () => {
  test("rollEvent never returns a depth-gated event before its minFloorDepth", () => {
    const rng = new Rng(10);
    const gatedIds = new Set(["vigil-candle", "broken-seal", "half-a-warning", "still-breathing"]);
    for (let i = 0; i < 2000; i++) {
      expect(gatedIds.has(rollEvent(rng, 5, []))).toBe(false);
    }
  });

  test("rollEvent can return a depth-gated event once its floor is reached", () => {
    const rng = new Rng(11);
    let sawIt = false;
    for (let i = 0; i < 5000 && !sawIt; i++) {
      if (rollEvent(rng, 15, []) === "vigil-candle") sawIt = true;
    }
    expect(sawIt).toBe(true);
  });

  test("events with a coin/artifact price are depth-gated past floor 1 and roll once their gate opens", () => {
    const pricedIds = ["merchant", "gambling-den", "sacrificial-circle", "wandering-hermit"];
    const rng = new Rng(13);
    for (let i = 0; i < 3000; i++) {
      expect(pricedIds).not.toContain(rollEvent(rng, 1, []));
    }
    for (const id of pricedIds) {
      const gate = getEvent(id).minFloorDepth;
      expect(gate).toBeGreaterThan(1);
      let sawIt = false;
      for (let i = 0; i < 5000 && !sawIt; i++) {
        if (rollEvent(rng, gate!, []) === id) sawIt = true;
      }
      expect(sawIt).toBe(true);
    }
  });

  test("rollEvent excludes a onceLifetime event once it's already fired, even past its depth gate", () => {
    const rng = new Rng(12);
    for (let i = 0; i < 3000; i++) {
      expect(rollEvent(rng, 70, ["vigil-candle"])).not.toBe("vigil-candle");
    }
  });

  test("closeEvent marks a resolved onceLifetime event into firedOnceEventIds", () => {
    const game = new Game(101);
    forceEventRoom(game, "vigil-candle");
    expect(game.state.firedOnceEventIds).not.toContain("vigil-candle");
    expect(game.openChest()).toBeNull();
    expect(game.state.firedOnceEventIds).toContain("vigil-candle");
    expect(game.state.eventOutcomes["vigil-candle"]).toBe("resolved");
  });

  test("still-breathing grants no artifact (noArtifactReward)", () => {
    const game = new Game(102);
    forceEventRoom(game, "still-breathing");
    expect(game.openChest()).toBeNull();
    expect(game.state.pendingArtifactDecision).toBeNull();
  });

  test("the-delay grants no artifact (noArtifactReward)", () => {
    const game = new Game(114);
    forceEventRoom(game, "the-delay");
    expect(game.openChest()).toBeNull();
    expect(game.state.pendingArtifactDecision).toBeNull();
  });

  test("waiting-supplies grants its guaranteedArtifactId, never a random roll", () => {
    for (const seed of [115, 116, 117]) {
      const game = new Game(seed);
      forceEventRoom(game, "waiting-supplies");
      expect(game.openChest()).toBeNull();
      expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe("travelers-ration");
    }
  });

  test("waiting-supplies also adds its guaranteedItems to the inventory and says so", () => {
    const game = new Game(118);
    const kitsBefore = game.state.inventory["exploration-kit"] ?? 0;
    forceEventRoom(game, "waiting-supplies");
    expect(game.openChest()).toBeNull();
    expect(game.state.inventory["exploration-kit"]).toBe(kitsBefore + 3);
    expect(game.state.message).toBe("Received Exploration Kit ×3.");
  });

  test("an instantReward event without guaranteedItems leaves the inventory alone", () => {
    const game = new Game(119);
    const inventoryBefore = { ...game.state.inventory };
    forceEventRoom(game, "open-chest");
    expect(game.openChest()).toBeNull();
    expect(game.state.inventory).toEqual(inventoryBefore);
  });

  test("every guaranteedItems entry names a real item with a positive whole count, on an instantReward event", () => {
    for (const event of EVENTS) {
      for (const entry of event.guaranteedItems ?? []) {
        expect(event.kind).toBe("instantReward");
        expect(() => getItem(entry.itemId)).not.toThrow();
        expect(Number.isInteger(entry.count) && entry.count >= 1).toBe(true);
      }
    }
  });
});

describe("Part §12.13: reflection-stance payoff (stanceEcho)", () => {
  test("the party's dominant recorded stance appends the matching stanceEcho line on a return visit", () => {
    const game = new Game(120);
    game.state.metNarrativeNpcIds.push("wandering-hermit");
    game.state.eventReflectionStances = { a: "curious", b: "curious", c: "wary" };
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "wandering-hermit")!;
    const text = pickEventText(game.state, room, event);
    expect(text).toBe(`${event.returnDescription as string} ${event.stanceEcho!.curious}`);
  });

  test("no stanceEcho when stances are tied or none recorded yet", () => {
    const game = new Game(121);
    game.state.metNarrativeNpcIds.push("wandering-hermit");
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "wandering-hermit")!;
    expect(pickEventText(game.state, room, event)).toBe(event.returnDescription as string);

    game.state.eventReflectionStances = { a: "curious", b: "wary" }; // tied 1-1
    expect(pickEventText(game.state, room, event)).toBe(event.returnDescription as string);
  });

  test("stanceEcho never applies before the party has met the NPC once", () => {
    const game = new Game(122);
    game.state.eventReflectionStances = { a: "curious", b: "curious" };
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "wandering-hermit")!;
    expect(pickEventText(game.state, room, event)).toBe(event.description);
  });
});

describe("collapsed-floor's rescued/failed self-reference and its downstream reads", () => {
  test("a prior 'rescued' outcome colors the next collapsed-floor visit", () => {
    const game = new Game(123);
    game.state.eventOutcomes["collapsed-floor"] = "rescued";
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "collapsed-floor")!;
    expect(pickEventText(game.state, room, event)).toBe(event.crossEventVariants![0]!.description);
  });

  test("a prior 'failed' outcome colors the next collapsed-floor visit differently", () => {
    const game = new Game(124);
    game.state.eventOutcomes["collapsed-floor"] = "failed";
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "collapsed-floor")!;
    expect(pickEventText(game.state, room, event)).toBe(event.crossEventVariants![1]!.description);
  });

  test("blood-altar's pair-3 crossEventVariant fires off either a 'rescued' or 'failed' collapsed-floor outcome", () => {
    for (const outcome of ["rescued", "failed"] as const) {
      const game = new Game(125);
      game.state.eventOutcomes["collapsed-floor"] = outcome;
      const room = getRoom(game.state.floor, game.state.currentRoomId);
      const event = EVENTS.find((e) => e.id === "blood-altar")!;
      expect(pickEventText(game.state, room, event)).toBe(event.crossEventVariants![1]!.description);
    }
  });
});

describe("Part E: The Wanderer (10-event-narrative.md)", () => {
  test("all 3 base variants (index 0-2) each resolve to a distinct, listed text", () => {
    const game = new Game(126);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "the-wanderer")!;
    const possibleTexts = [event.description, ...(event.descriptionVariants ?? [])];
    expect(possibleTexts.length).toBe(3);
    const seen = new Set<string>();
    for (const index of [0, 1, 2]) {
      room.descriptionVariantIndex = index;
      seen.add(pickEventText(game.state, room, event));
    }
    expect(seen.size).toBe(3);
    for (const text of seen) expect(possibleTexts).toContain(text);
  });

  test("variant 4's crossEventVariant only shows once camp-reflection's synthetic tag is 'unaware'", () => {
    const game = new Game(127);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "the-wanderer")!;
    expect(pickEventText(game.state, room, event)).not.toBe(event.crossEventVariants![0]!.description);
    game.state.eventOutcomes["camp-reflection"] = "unaware";
    expect(pickEventText(game.state, room, event)).toBe(event.crossEventVariants![0]!.description);
  });

  test("resolving it grants no artifact", () => {
    const game = new Game(128);
    const before = game.state.party[0]!.equippedArtifacts.length;
    forceEventRoom(game, "the-wanderer");
    expect(game.openChest()).toBeNull();
    expect(game.state.party[0]!.equippedArtifacts.length).toBe(before);
    expect(game.state.pendingArtifactDecision).toBeFalsy();
  });

  test("it never joins metNarrativeNpcIds, having no returnDescription", () => {
    const game = new Game(129);
    forceEventRoom(game, "the-wanderer");
    game.openChest();
    expect(game.state.metNarrativeNpcIds).not.toContain("the-wanderer");
  });

  test("reflection fires the 1st time it's resolved", () => {
    const game = new Game(130);
    const room = forceEventRoom(game, "the-wanderer");
    game.openChest();
    armEventExit(game.state, game.ctx);
    expect(game.state.pendingEventExit).toEqual({ eventId: "the-wanderer", withReflection: true });
    const event = EVENTS.find((e) => e.id === "the-wanderer")!;
    expect(pickReflectionPrompt(game.state, room, event)).toBe(event.reflection!.prompt);
  });
});

describe("waystone-shard's restricted drop source (10-event-narrative.md §F.4)", () => {
  test("never rolls from the standard treasureOrEvent table", () => {
    const rng = new Rng(200);
    for (let i = 0; i < 5000; i++) {
      expect(rollArtifact("treasureOrEvent", rng, 35)).not.toBe("waystone-shard");
    }
  });

  test("never rolls from an Elite kill", () => {
    const rng = new Rng(201);
    for (let i = 0; i < 5000; i++) {
      expect(rollArtifact("elite", rng, 35)).not.toBe("waystone-shard");
    }
  });

  test("never rolls from collapsed-floor's own use of the 'boss' rarity table (not a Boss kill)", () => {
    const rng = new Rng(202);
    for (let i = 0; i < 5000; i++) {
      expect(rollArtifact("boss", rng, 35)).not.toBe("waystone-shard");
    }
  });

  test("can roll from a real Boss kill (allowRestrictedSource: 'boss')", () => {
    const rng = new Rng(203);
    let sawIt = false;
    for (let i = 0; i < 5000 && !sawIt; i++) {
      if (rollArtifact("boss", rng, 35, "boss") === "waystone-shard") sawIt = true;
    }
    expect(sawIt).toBe(true);
  });

  test("blood-altar never rolls it below bloodDebtThreshold2 payments", () => {
    const game = new Game(204);
    game.state.narrativeCounters.altarPaymentsCount = BALANCE.events.bloodDebtThreshold2 - 1;
    for (let i = 0; i < 2000; i++) {
      const c = game.state.party[0]!;
      c.hp = c.maxHp;
      game.bloodAltarPay(c.id);
      expect(game.state.pendingArtifactDecision?.artifact.artifactId).not.toBe("waystone-shard");
      game.state.narrativeCounters.altarPaymentsCount = BALANCE.events.bloodDebtThreshold2 - 1; // hold below threshold
    }
  });

  test("blood-altar can roll it once altarPaymentsCount reaches bloodDebtThreshold2", () => {
    const game = new Game(205);
    let sawIt = false;
    for (let i = 0; i < 3000 && !sawIt; i++) {
      const c = game.state.party[0]!;
      c.hp = c.maxHp;
      game.state.narrativeCounters.altarPaymentsCount = BALANCE.events.bloodDebtThreshold2;
      forceEventRoom(game, "blood-altar");
      game.bloodAltarPay(c.id);
      if (game.state.pendingArtifactDecision?.artifact.artifactId === "waystone-shard") sawIt = true;
      game.acknowledgeChoiceNarration();
      game.state.pendingArtifactDecision = null;
    }
    expect(sawIt).toBe(true);
  });
});

describe("Event-tied artifacts now wired (07-items-artifacts.md)", () => {
  test("vigil-candle grants exactly vigil-cloth", () => {
    const game = new Game(206);
    forceEventRoom(game, "vigil-candle");
    game.openChest();
    expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe("vigil-cloth");
  });

  test("broken-seal grants exactly torn-lock-plate", () => {
    const game = new Game(207);
    forceEventRoom(game, "broken-seal");
    game.openChest();
    expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe("torn-lock-plate");
  });

  test("half-a-warning grants exactly worn-chalk-stub", () => {
    const game = new Game(208);
    forceEventRoom(game, "half-a-warning");
    game.openChest();
    expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe("worn-chalk-stub");
  });
});

describe("Chain 4: 'Taken, Never Given' (08-events.md §8.5)", () => {
  const FREE_TAKE_IDS = ["open-chest", "old-count", "doubled-back", "waiting-supplies", "vigil-candle", "broken-seal", "half-a-warning"];

  test("resolving any of the 7 zero-cost events increments freeRewardsTakenCount by 1", () => {
    for (const id of FREE_TAKE_IDS) {
      const game = new Game(209);
      expect(game.state.narrativeCounters.freeRewardsTakenCount).toBe(0);
      forceEventRoom(game, id);
      game.openChest();
      expect(game.state.narrativeCounters.freeRewardsTakenCount).toBe(1);
    }
  });

  test("the-delay and still-breathing (noArtifactReward) never increment it", () => {
    for (const id of ["the-delay", "still-breathing"]) {
      const game = new Game(210);
      forceEventRoom(game, id);
      game.openChest();
      expect(game.state.narrativeCounters.freeRewardsTakenCount).toBe(0);
    }
  });

  test("no escalated text below freeTakenThreshold", () => {
    const game = new Game(211);
    game.state.narrativeCounters.freeRewardsTakenCount = BALANCE.events.freeTakenThreshold - 1;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const event = EVENTS.find((e) => e.id === "open-chest")!;
    expect(pickEventText(game.state, room, event)).not.toBe(event.chainEscalatedDescription);
  });

  test("escalated text shows once freeTakenThreshold is reached and no cost has been paid elsewhere", () => {
    const game = new Game(212);
    game.state.narrativeCounters.freeRewardsTakenCount = BALANCE.events.freeTakenThreshold;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    for (const id of FREE_TAKE_IDS) {
      const event = EVENTS.find((e) => e.id === id)!;
      expect(pickEventText(game.state, room, event)).toBe(event.chainEscalatedDescription as string);
    }
  });

  test("paying even once at blood-altar or sacrificial-circle disqualifies the escalation, however high the free-take count is", () => {
    const event = EVENTS.find((e) => e.id === "open-chest")!;

    const game1 = new Game(213);
    game1.state.narrativeCounters.freeRewardsTakenCount = BALANCE.events.freeTakenThreshold + 5;
    game1.state.narrativeCounters.altarPaymentsCount = 1;
    expect(pickEventText(game1.state, getRoom(game1.state.floor, game1.state.currentRoomId), event)).not.toBe(event.chainEscalatedDescription);

    const game2 = new Game(214);
    game2.state.narrativeCounters.freeRewardsTakenCount = BALANCE.events.freeTakenThreshold + 5;
    game2.state.narrativeCounters.artifactsSacrificed = 1;
    expect(pickEventText(game2.state, getRoom(game2.state.floor, game2.state.currentRoomId), event)).not.toBe(event.chainEscalatedDescription);
  });

  test("each of the 7 ids has its own escalated text", () => {
    const texts = FREE_TAKE_IDS.map((id) => EVENTS.find((e) => e.id === id)!.chainEscalatedDescription);
    expect(texts.every((t) => typeof t === "string" && t.length > 0)).toBe(true);
    expect(new Set(texts).size).toBe(FREE_TAKE_IDS.length);
  });
});

describe("assertEventDataConsistent", () => {
  const base = { id: "test-event", name: "Test", description: "x", kind: "instantReward", tier: "common", narration: { moveOn: "The party leaves." } } as const;

  test("the shipped catalog passes", () => {
    expect(() => assertEventDataConsistent(EVENTS)).not.toThrow();
  });

  test("[[ ]] highlight marks must open and close in pairs, unnested", () => {
    for (const description of ["a [[b", "a ]] b", "a [[b [[c]] d]]", "a ]]b[[ c"]) {
      expect(() => assertEventDataConsistent([{ ...base, description }])).toThrow(/don't pair up/);
    }
    expect(() => assertEventDataConsistent([{ ...base, description: "a [[b]] c [[d]]" }])).not.toThrow();
  });

  test("a room that gives, asks or fights highlights every text it can show; a room that gives nothing highlights none", () => {
    for (const event of EVENTS) {
      const givesNothing = event.kind === "instantReward" && event.noArtifactReward && !event.guaranteedItems?.length;
      for (const text of eventTexts(event)) {
        const highlights = eventTextParts(text).filter((part) => part.highlight).length;
        if (givesNothing) expect({ id: event.id, highlights }).toEqual({ id: event.id, highlights: 0 });
        else expect({ id: event.id, text, has: highlights > 0 }).toEqual({ id: event.id, text, has: true });
      }
    }
  });

  test("the plain text drops the marks and keeps every word", () => {
    expect(plainEventText("A [[chest]] sits in the [[far]] corner.")).toBe("A chest sits in the far corner.");
    expect(eventTextParts("A [[chest]] sits.")).toEqual([
      { text: "A ", highlight: false },
      { text: "chest", highlight: true },
      { text: " sits.", highlight: false },
    ]);
  });

  test("freeTake needs an instantReward that grants an artifact", () => {
    expect(() => assertEventDataConsistent([{ ...base, freeTake: true, noArtifactReward: true }])).toThrow(/sets freeTake/);
    expect(() => assertEventDataConsistent([{ ...base, kind: "artifactShop", freeTake: true }])).toThrow(/sets freeTake/);
  });

  test("reflectionRequiresOutcome needs a reflection and an engagement tag", () => {
    const reflection = getEvent("blood-altar").reflection!;
    expect(() => assertEventDataConsistent([{ ...base, reflectionRequiresOutcome: "paid" }])).toThrow(/has no reflection/);
    expect(() => assertEventDataConsistent([{ ...base, reflection, reflectionRequiresOutcome: "skipped" }])).toThrow(/is not one of/);
  });
});


describe("event choice narration catalog", () => {
  const required = {
    instantReward: ["moveOn"],
    combatReward: ["fight", "leave"],
    artifactShop: ["purchase", "refresh", "leave"],
    hpGamble: ["pay", "leave"],
    cursedOffer: ["accept", "decline"],
    pairedOffer: ["chooseFirst", "chooseSecond"],
    artifactSacrifice: ["sacrifice", "leave.untouched", "leave.afterOffering", "leave.legacy"],
    fortuneExchange: ["exchange", "leave"],
    rescueGamble: ["rescue.success", "rescue.failure", "leave"],
    coinGamble: ["enter.win", "enter.loss", "continue.win", "continue.loss", "jackpot", "stop", "leave"],
  } as const;
  const base = { id: "test-event", name: "Test", description: "A room.", tier: "common" } as const;

  test("every non-scripted kind requires its action cases, without unrelated source overrides", () => {
    for (const kind of Object.keys(required) as (keyof typeof required)[]) {
      const narration = Object.fromEntries(required[kind].map((key) => [key, "The party waits."]));
      const event = { ...base, kind, narration };
      expect(() => assertEventDataConsistent([event])).not.toThrow();
      for (const key of required[kind]) {
        const missing = { ...narration };
        delete missing[key];
        expect(() => assertEventDataConsistent([{ ...event, narration: missing }]), `${kind}: ${key}`).toThrow(/narration/);
      }
    }
    expect(() => assertEventDataConsistent([{ ...base, kind: "scripted" }])).not.toThrow();
  });

  test("every shipped narration case is nonempty and every required source override is present", () => {
    expect(() => assertEventDataConsistent(EVENTS)).not.toThrow();
    for (const event of EVENTS.filter((event) => event.kind !== "scripted")) {
      expect(event.narration, event.id).toBeDefined();
      for (const key of Object.keys(event.narration!)) {
        const narration = { ...event.narration };
        delete narration[key];
        if (key === "moveOn.habit") continue;
        expect(() => assertEventDataConsistent([{ ...event, narration }]), `${event.id}: ${key}`).toThrow(/narration/);
      }
    }
  });

  test("missing maps, blank or non-text passages, unsupported cases and placeholders fail", () => {
    const event = EVENTS.find((event) => event.kind === "artifactShop")!;
    for (const narration of [undefined, null, [], {}, { ...event.narration, purchase: "  " }, { ...event.narration, purchase: 2 }, { ...event.narration, invented: "A passage." }, { ...event.narration, purchase: "{{coins}}" }]) {
      expect(() => assertEventDataConsistent([{ ...event, narration: narration as never }])).toThrow(/narration/);
    }
    expect(() => assertEventDataConsistent([{ ...event, narration: { ...event.narration, purchase: "{{character}} {{artifact}} {{oldArtifact}} {{newArtifact}}" } }])).not.toThrow();
  });

  test("instant rewards use one scene family and support habit text only for an escalated source", () => {
    const event = { ...base, kind: "instantReward" } as const;
    expect(() => assertEventDataConsistent([{ ...event, narration: { "take.chest": "A chest." } }])).not.toThrow();
    expect(() => assertEventDataConsistent([{ ...event, narration: { moveOn: "A room.", "take.chest": "A chest." } }])).toThrow(/narration/);
    expect(() => assertEventDataConsistent([{ ...event, narration: { "take.chest": "A chest.", "take.lockbox": "A lockbox." } }])).toThrow(/narration/);
    expect(() => assertEventDataConsistent([{ ...event, narration: { moveOn: "A room.", "moveOn.habit": "A habit." } }])).toThrow(/narration/);
    expect(() => assertEventDataConsistent([{ ...event, chainEscalatedDescription: "A habit.", narration: { moveOn: "A room." } }])).not.toThrow();
    expect(() => assertEventDataConsistent([{ ...event, chainEscalatedDescription: "A habit.", narration: { moveOn: "A room.", "moveOn.habit": "A habit." } }])).not.toThrow();
    const renamed = { ...EVENTS.find((event) => event.narration?.["take.chest"])!, id: "another-chest" };
    expect(() => assertEventDataConsistent([renamed])).not.toThrow();
  });

  test("chest narration rejects an additional unsupported description variant", () => {
    const chest = EVENTS.find((event) => event.narration?.["take.chest"])!;
    const descriptionVariants = [...chest.descriptionVariants!, "A sealed urn rests in a narrow alcove."];
    expect(() => assertEventDataConsistent([{ ...chest, descriptionVariants }])).toThrow(/narration.*unsupported.*descriptionVariants/);
  });

  test("forced, tier and variant cases require their corresponding source fields", () => {
    const forced = EVENTS.find((event) => event.kind === "combatReward")!;
    for (const field of ["chainForcedDescription", "chainForced2Description", "chainForced3Description"] as const) {
      expect(() => assertEventDataConsistent([{ ...forced, [field]: undefined }]), field).toThrow(/narration/);
    }
    const tiered = EVENTS.find((event) => event.kind === "hpGamble")!;
    for (const field of ["escalation", "chainEscalatedDescription", "chainEscalated2Description", "chainEscalated3Description"] as const) {
      expect(() => assertEventDataConsistent([{ ...tiered, [field]: undefined }]), field).toThrow(/narration/);
    }
    const chest = EVENTS.find((event) => event.narration?.["take.chest"])!;
    expect(() => assertEventDataConsistent([{ ...chest, descriptionVariants: undefined }])).toThrow(/narration/);
    expect(() => assertEventDataConsistent([{ ...chest, descriptionVariants: chest.descriptionVariants!.slice(0, 1) }])).toThrow(/narration/);
    expect(() => assertEventDataConsistent([{ ...chest, chainEscalatedDescription: undefined }])).toThrow(/narration/);
  });
});

describe("choice narration resolution", () => {
  test("choice narration captures committed effects once", () => {
    const game = new Game(1);
    forceEventRoom(game, "blood-altar");
    const actor = game.state.party[0]!;
    const before = captureChoiceNarration(game.state)!;
    const hp = actor.hp;
    expect(bloodAltarPay(game.state, game.ctx, actor.id)).toBeNull();
    const narration = resolveChoiceNarration(before, game.state, "pay", { characterId: actor.id });
    expect(narration.result.hpChanges).toEqual([{ characterId: actor.id, name: actor.name, before: hp, after: actor.hp }]);
    expect(narration.result.offeredArtifacts?.[0]?.name).toBe(getArtifact(game.state.pendingArtifactDecision!.artifact.artifactId).name);
    expect(narration.text).toContain(actor.name);
  });
});

describe("event screens", () => {
  test("every event a room can roll has its own", () => {
    for (const event of EVENTS.filter((e) => e.kind !== "scripted")) expect(eventUiState(event.id).kind, event.id).not.toBe("room");
  });
});

describe("choice narration edge cases", () => {
  test("choice narration does not consume rng and pins the pre-action tier", () => {
    const game = new Game(2);
    forceEventRoom(game, "blood-altar");
    game.state.narrativeCounters.altarPaymentsCount = BALANCE.events.bloodDebtThreshold - 1;
    const rngState = game.ctx.rng.getState();
    const before = captureChoiceNarration(game.state)!;
    expect(game.ctx.rng.getState()).toBe(rngState);
    const actor = game.state.party[0]!;
    expect(bloodAltarPay(game.state, game.ctx, actor.id)).toBeNull();
    const afterRoll = game.ctx.rng.getState();
    expect(resolveChoiceNarration(before, game.state, "pay", { characterId: actor.id }).caseKey).toBe("pay");
    expect(game.ctx.rng.getState()).toBe(afterRoll);
  });

  test("stopping the den reports the pot it banked", () => {
    const game = new Game(4);
    forceEventRoom(game, "gambling-den");
    game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [], gambleState: { round: 1, pot: 40, maxRounds: BALANCE.events.gamblingDenRounds.length } };
    expect(game.gamblingDenStop()).toBeNull();
    expect(game.state.pendingChoiceNarration?.result.gamble).toEqual({ round: 1, potBefore: 40, potAfter: 40, outcome: "banked" });
  });

  test("an open chest shown with any other scene narrates as the plain chest", () => {
    const game = new Game(5);
    const chest = EVENTS.find((event) => event.narration?.["take.chest"])!;
    forceEventRoom(game, chest.id);
    const before = { ...captureChoiceNarration(game.state)!, scene: "A text no variant holds." };
    expect(resolveChoiceNarration(before, game.state, "take").caseKey).toBe("take.chest");
  });

  test("{{character}} names the chosen member, not the first whose HP moved", () => {
    const game = new Game(6);
    forceEventRoom(game, "blood-altar");
    const [other, chosen] = [game.state.party[0]!, game.state.party[1]!];
    const before = captureChoiceNarration(game.state)!;
    other.hp -= 1;
    expect(bloodAltarPay(game.state, game.ctx, chosen.id)).toBeNull();
    const narration = resolveChoiceNarration(before, game.state, "pay", { characterId: chosen.id });
    expect(narration.result.hpChanges?.[0]?.name).toBe(other.name);
    expect(narration.text.startsWith(chosen.name)).toBe(true);
  });

  test("ritual narration uses this room history", () => {
    const game = new Game(3);
    const room = forceEventRoom(game, "sacrificial-circle");
    for (const [count, key] of [[undefined, "leave.legacy"], [0, "leave.untouched"], [2, "leave.afterOffering"]] as const) {
      room.eventSacrificesThisVisit = count;
      expect(resolveChoiceNarration(captureChoiceNarration(game.state)!, game.state, "leave").caseKey).toBe(key);
    }
    room.type = "rest";
    expect(captureChoiceNarration(game.state)).toBeNull();
    room.type = "event";
    room.rolledEventId = "missing";
    expect(captureChoiceNarration(game.state)).toBeNull();
  });

  test("jackpot reports duplicate offers and entry stake", () => {
    const rounds = BALANCE.events.gamblingDenRounds;
    const saved = rounds.splice(1);
    try {
      const game = new Game(4);
      forceEventRoom(game, "gambling-den");
      game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
      game.state.coins = rounds[0]!.stake;
      const before = captureChoiceNarration(game.state)!;
      game.ctx.rng.chance = () => true;
      expect(game.gamblingDenEnter()).toBeNull();
      game.state.secondJackpotArtifact = createArtifactInstance(game.state, game.state.pendingArtifactDecision!.artifact.artifactId);
      const narration = resolveChoiceNarration(before, game.state, "enter");
      expect(narration.caseKey).toBe("jackpot");
      expect(narration.result.gamble).toEqual({ round: 1, potBefore: before.coins, potAfter: 0, outcome: "jackpot" });
      expect(narration.result.offeredArtifacts).toHaveLength(2);
      expect(narration.result.offeredArtifacts![0]).toEqual(narration.result.offeredArtifacts![1]);
    } finally {
      rounds.push(...saved);
    }
  });

  test("temple narration reports selected donors and capped faith", () => {
    const game = new Game(5);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "temple";
    room.cleared = false;
    room.templeReligionId = "light-and-glory";
    game.state.faith = 99.9;
    const donor = game.state.party[0]!;
    const oldHp = donor.hp;
    const before = captureChoiceNarration(game.state)!;
    expect(game.templeGiveBlood([donor.id])).toBeNull();
    const result = resolveChoiceNarration(before, game.state, "giveBlood", { donorIds: [donor.id] }).result;
    expect(result.faithDelta).toBe(0.1);
    expect(result.hpChanges).toEqual([{ characterId: donor.id, name: donor.name, before: oldHp, after: donor.hp }]);
  });
});

describe("choice narration snapshots", () => {
  test("uses lower authored scene tiers when higher descriptions are absent", () => {
    const game = new Game(7);
    const room = forceEventRoom(game, "blood-altar");
    game.state.floor.depth = BALANCE.events.chainTier3MinFloorDepth;
    game.state.narrativeCounters.altarPaymentsCount = BALANCE.events.bloodDebtThreshold3;
    const before = captureChoiceNarration(game.state)!;
    delete before.cases["pay.tier3"];
    delete before.cases["pay.tier2"];
    const actor = game.state.party[0]!;
    expect(bloodAltarPay(game.state, game.ctx, actor.id)).toBeNull();
    expect(resolveChoiceNarration(before, game.state, "pay", { characterId: actor.id }).caseKey).toBe("pay.tier1");
    room.cleared = false;
    room.rolledEventId = "guardian-fight";
    room.chainVariant = "forced3";
    const guardian = captureChoiceNarration(game.state)!;
    delete guardian.cases["fight.forced3"];
    expect(resolveChoiceNarration(guardian, game.state, "fight").caseKey).toBe("fight.forced2");
  });

  test("preserves zero-cost selected payer and duplicate removed artifacts", () => {
    const game = new Game(8);
    forceEventRoom(game, "blood-altar");
    const actor = game.state.party[0]!;
    actor.maxHp = 1;
    actor.hp = 1;
    actor.equippedArtifacts = artifactFixtures("iron-gauntlet", "iron-gauntlet");
    const before = captureChoiceNarration(game.state)!;
    expect(bloodAltarPay(game.state, game.ctx, actor.id)).toBeNull();
    actor.equippedArtifacts.pop();
    const result = resolveChoiceNarration(before, game.state, "pay", { characterId: actor.id }).result;
    expect(result.hpChanges).toEqual([{ characterId: actor.id, name: actor.name, before: 1, after: 1 }]);
    expect(result.removedArtifacts).toEqual([{ artifactId: "iron-gauntlet", name: getArtifact("iron-gauntlet").name }]);
  });

  test("active gamble pot takes precedence over stale jackpot outcome", () => {
    const game = new Game(9);
    forceEventRoom(game, "gambling-den");
    game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
    game.state.lastGamblingDenOutcome = "won";
    game.state.coins = BALANCE.events.gamblingDenRounds[0]!.stake;
    const before = captureChoiceNarration(game.state)!;
    game.ctx.rng.chance = () => true;
    expect(game.gamblingDenEnter()).toBeNull();
    const result = resolveChoiceNarration(before, game.state, "enter");
    expect(result.caseKey).toBe("enter.win");
    expect(result.result.gamble?.potAfter).toBe(game.state.activeEvent!.gambleState!.pot);
    expect(result.result.coinsDelta).toBe(-before.coins);
  });
});

test("choice narration captures committed effects once", () => {
  const game = new Game(1);
  forceEventRoom(game, "open-chest");
  expect(game.openChest()).toBeNull();
  expect(game.state.pendingChoiceNarration?.caseKey).toStartWith("take");
  const first = game.state.pendingChoiceNarration;
  expect(game.openChest()).not.toBeNull();
  expect(game.state.pendingChoiceNarration).toBe(first);
  game.acknowledgeChoiceNarration();
  expect(game.state.pendingChoiceNarration).toBeNull();
  expect(game.state.pendingArtifactDecision).not.toBeNull();
});

test("Game narrates supported event choices and rejects invalid actions", () => {
  const cases: [string, string, (game: Game) => unknown][] = [
    ["old-count", "moveOn", g => g.openChest()],
    ["merchant", "purchase", g => { g.state.coins = 999; g.state.activeEvent = { eventId: "merchant", offerArtifactIds: ["iron-gauntlet"], refreshCount: 0 }; return g.merchantPurchase(0); }],
    ["merchant", "refresh", g => { g.state.coins = 999; g.state.activeEvent = { eventId: "merchant", offerArtifactIds: ["iron-gauntlet"], refreshCount: 0 }; return g.merchantRefresh(); }],
    ["merchant", "leave", g => g.merchantLeave()],
    ["blood-altar", "pay", g => g.bloodAltarPay(g.state.party[0]!.id)],
    ["blood-altar", "leave", g => g.bloodAltarLeave()],
    ["cursed-shrine", "accept", g => { g.state.activeEvent = { eventId: "cursed-shrine", offerArtifactIds: ["blackened-locket"] }; return g.cursedShrineDecide(true); }],
    ["cursed-shrine", "decline", g => { g.state.activeEvent = { eventId: "cursed-shrine", offerArtifactIds: ["blackened-locket"] }; return g.cursedShrineDecide(false); }],
    ["twin-altars", "chooseFirst", g => { g.state.activeEvent = { eventId: "twin-altars", offerArtifactIds: ["iron-gauntlet", "sharp-claw"] }; return g.twinAltarsChoose(0); }],
    ["twin-altars", "chooseSecond", g => { g.state.activeEvent = { eventId: "twin-altars", offerArtifactIds: ["iron-gauntlet", "sharp-claw"] }; return g.twinAltarsChoose(1); }],
    ["sacrificial-circle", "sacrifice", g => { g.state.party[0]!.equippedArtifacts = artifactFixtures("scholars-insight"); return g.sacrifice(artifactFixtureId(g.state.party, "scholars-insight")); }],
    ["sacrificial-circle", "leave.legacy", g => g.sacrificeLeave()],
    ["gambling-den", "leave", g => { g.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] }; return g.gamblingDenLeave(); }],
    ["wandering-hermit", "exchange", g => { g.state.coins = 999; g.state.party[0]!.equippedArtifacts = artifactFixtures("iron-gauntlet"); return g.hermitExchangeFortune(artifactFixtureId(g.state.party, "iron-gauntlet")); }],
    ["wandering-hermit", "leave", g => g.hermitLeave()],
    ["collapsed-floor", "leave", g => g.collapsedFloorLeave()],
    ["guardian-fight", "fight", g => g.enterGuardianFight()],
    ["guardian-fight", "leave", g => g.skipGuardianFight()],
  ];
  for (const [id, key, act] of cases) {
    const game = new Game(1);
    forceEventRoom(game, id);
    expect(act(game), id).toBeFalsy();
    expect(game.state.pendingChoiceNarration?.caseKey, id).toBe(key);
  }
  const game = new Game(1);
  forceEventRoom(game, "merchant");
  game.state.activeEvent = { eventId: "merchant", offerArtifactIds: ["iron-gauntlet"], refreshCount: 0 };
  game.state.coins = 0;
  expect(game.merchantPurchase(0)).not.toBeNull();
  expect(game.state.pendingChoiceNarration).toBeNull();
});

test("ritual visit history is updated only after a successful offering", () => {
  const game = new Game(1);
  const room = forceEventRoom(game, "sacrificial-circle");
  expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).not.toBeNull();
  expect(room.eventSacrificesThisVisit).toBeUndefined();
  game.state.party[0]!.equippedArtifacts = artifactFixtures("scholars-insight");
  expect(game.sacrifice(artifactFixtureId(game.state.party, "scholars-insight"))).toBeNull();
  expect(room.eventSacrificesThisVisit).toBe(1);
  game.acknowledgeChoiceNarration();
  game.state.pendingArtifactDecision = null;
  expect(room.cleared).toBe(true);
  game.sacrificeLeave();
  expect(game.state.pendingChoiceNarration).toBeNull();
  expect(room.eventSacrificesThisVisit).toBe(1);
});

test("rescue narration follows each actual outcome", () => {
  const outcomes = new Set<string>();
  for (let seed = 1; seed < 100 && outcomes.size < 2; seed++) {
    const game = new Game(seed);
    forceEventRoom(game, "collapsed-floor");
    const actor = game.state.party[0]!;
    const hp = actor.hp;
    expect(game.collapsedFloorAttempt(actor.id)).toBeNull();
    const narration = game.state.pendingChoiceNarration!;
    expect(narration.caseKey).toBe(game.state.eventOutcomes["collapsed-floor"] === "rescued" ? "rescue.success" : "rescue.failure");
    expect(narration.result.hpChanges?.[0]).toMatchObject({ characterId: actor.id, before: hp, after: actor.hp });
    outcomes.add(narration.caseKey);
  }
  expect(outcomes.size).toBe(2);
});

test("narration acknowledgement clears only an empty exit and retains rewards", () => {
  const game = new Game(1);
  forceEventRoom(game, "open-chest");
  expect(game.openChest()).toBeNull();
  const reward = game.state.pendingArtifactDecision;
  game.state.pendingEventExit = { eventId: "open-chest", withReflection: false };
  game.acknowledgeChoiceNarration();
  expect(game.state.pendingEventExit).toBeNull();
  expect(game.state.pendingArtifactDecision).toEqual(reward);
  expect(game.openChest()?.reason).toBe("Resolve the offered artifact before taking another action.");
});

test("gambling narration follows the active pot through jackpot", () => {
  const game = new Game(1);
  forceEventRoom(game, "gambling-den");
  game.state.activeEvent = { eventId: "gambling-den", offerArtifactIds: [] };
  game.state.coins = BALANCE.events.gamblingDenRounds[0]!.stake;
  game.ctx.rng.chance = () => true;
  expect(game.gamblingDenEnter()).toBeNull();
  expect(game.state.pendingChoiceNarration?.caseKey).toBe("enter.win");
  const pot = game.state.activeEvent!.gambleState!.pot;
  expect(game.gamblingDenContinue()).not.toBeNull();
  expect(game.state.activeEvent!.gambleState!.pot).toBe(pot);
  while (game.state.activeEvent?.gambleState) {
    game.acknowledgeChoiceNarration();
    expect(game.gamblingDenContinue()).toBeNull();
  }
  expect(game.state.pendingChoiceNarration?.caseKey).toBe("jackpot");
  expect(game.state.pendingChoiceNarration?.result.offeredArtifacts).toHaveLength(2);
});
