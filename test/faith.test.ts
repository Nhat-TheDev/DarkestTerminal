import { describe, expect, test } from "bun:test";
import { BALANCE, faithSourcesConfigError } from "../src/data/balanceConfig";
import { TORCH_SPRITES, torchThresholdsError } from "../src/ui/sprites";
import { Game } from "../src/engine/game";
import { getRoom, moveToRoom } from "../src/engine/dungeon";
import { adjustFaith, drainFaithOnFirstEntry, faithFearMultiplier, resistedFearGain } from "../src/engine/survival";
import type { GameState } from "../src/types";
import { makeCtx, pinData } from "./helpers";

pinData(
  [BALANCE.faith, { decayFlatPerRoom: 1, decayPercentPerRoom: 0.03, fearGainMultiplierAtFull: 0.5, fearGainMultiplierAtZero: 1.2 }],
);

const PARTY = ["knight", "mage", "rogue", "acolyte"];

function drainOnce(state: GameState): void {
  drainFaithOnFirstEntry(state, getRoom(state.floor, state.currentRoomId), true);
}

describe("Faith", () => {
  test("a new run starts at the configured Faith", () => {
    expect(new Game(1, PARTY).state.faith).toBe(BALANCE.faith.initial);
  });

  test("adjustFaith clamps and rounds", () => {
    const state = new Game(1, PARTY).state;
    expect(adjustFaith(state, 5)).toBe(0);
    expect(state.faith).toBe(100);
    state.faith = 10;
    adjustFaith(state, -12.34);
    expect(state.faith).toBe(0);
    state.faith = 50;
    adjustFaith(state, -1.26);
    expect(state.faith).toBe(48.7);
  });

  test("faith stores one decimal and displays rounded", () => {
    const state = new Game(1, PARTY).state;
    drainOnce(state);
    expect(state.faith).toBe(96);
    drainOnce(state);
    expect(state.faith).toBe(92.1);
    expect(Math.round(state.faith)).toBe(92);
  });

  test("fear multiplier ends and neutral point", () => {
    expect(faithFearMultiplier(0)).toBe(1.2);
    expect(faithFearMultiplier(100)).toBe(0.5);
    expect(Math.abs(faithFearMultiplier((100 * 0.2) / 0.7) - 1)).toBeLessThan(1e-9);
  });

  test("fear gain scales with faith", () => {
    const c = makeCtx().ctx.party[0]!;
    c.activeStatusEffects = [];
    expect(resistedFearGain(c, 10, 0, [c])).toBe(12);
    expect(resistedFearGain(c, 10, 100, [c])).toBe(5);
  });

  test("drain only on first entry, never in a temple", () => {
    const game = new Game(3, PARTY);
    const { state } = game;
    const startId = state.currentRoomId;
    const nextId = getRoom(state.floor, startId).connectedRoomIds[0]!;
    const next = getRoom(state.floor, nextId);

    moveToRoom(state, nextId, game.ctx);
    expect(state.faith).toBe(96);

    next.connectedRoomIds.push(startId);
    state.combat = null;
    moveToRoom(state, startId, game.ctx);
    expect(state.faith).toBe(96);

    state.faith = 100;
    const otherId = getRoom(state.floor, startId).connectedRoomIds.find((id) => id !== nextId) ?? nextId;
    const other = getRoom(state.floor, otherId);
    state.roomPath = state.roomPath.filter((id) => id !== otherId);
    other.type = "temple";
    state.combat = null;
    moveToRoom(state, otherId, game.ctx);
    expect(state.faith).toBe(100);
  });

  test("non-temple entry room drains on floor advance", () => {
    const game = new Game(4, PARTY);
    game.advanceToNextFloor();
    expect(game.state.faith).toBe(96);
  });
});

describe("Faith config checks", () => {
  const clone = () => structuredClone({ rest: BALANCE.rest, temple: BALANCE.temple });

  test("the shipped config passes", () => {
    expect(faithSourcesConfigError(BALANCE)).toBeNull();
    expect(torchThresholdsError(BALANCE.faith.torchFrameThresholds)).toBeNull();
  });

  test("a missing Talk group size is refused", () => {
    const config = clone();
    delete (config.rest.chat.faithByGroupSize as Partial<Record<string, number>>)["3"];
    expect(faithSourcesConfigError(config)).toContain("rest.chat.faithByGroupSize.3");
  });

  test("a Give blood share outside 0 to 1 is refused", () => {
    const config = clone();
    config.temple.giveBlood.other.hpCost = 1.5;
    expect(faithSourcesConfigError(config)).toContain("temple.giveBlood.other.hpCost");
  });

  test("blood thresholds must be ordered and Faith gains finite and nonnegative", () => {
    const config = clone();
    config.temple.giveBlood.matching.lowMinHpFraction = 1;
    expect(faithSourcesConfigError(config)).toContain("lowMinHpFraction");
    for (const value of [-1, NaN, Infinity]) {
      const invalid = clone();
      invalid.temple.giveBlood.matching.faithGain = value;
      expect(faithSourcesConfigError(invalid)).toContain("matching.faithGain");
      const talk = clone();
      talk.rest.chat.faithByGroupSize["2"] = value;
      expect(faithSourcesConfigError(talk)).toContain("faithByGroupSize.2");
    }
  });

  test("torch thresholds must match the frames and descend", () => {
    expect(torchThresholdsError([75, 50, 25])).toContain("must list 4 numbers");
    expect(torchThresholdsError([75, 50, 50, 0])).toContain("strictly descending");
    const { low: _low, ...frames } = TORCH_SPRITES;
    expect(torchThresholdsError([75, 50, 25, 0], frames)).toContain('no "low" frame');
  });
});
