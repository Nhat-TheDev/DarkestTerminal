import { describe, expect, test } from "bun:test";
import { computeDamage, levelByDepthFloorSeed, previewSkillDamage, simulateLevelByDepth } from "../tools/game-editor/calc";
import { getEffectiveSkill, getSkill } from "../src/data/classes";
import { BALANCE } from "../src/data/balanceConfig";
import { createFloor } from "../src/data/floor";
import { Rng } from "../src/engine/rng";
import type { Room } from "../src/types";
import { pinData } from "./helpers";

pinData(
  [getSkill("rending-frenzy"), { ranks: { 0: { effects: { 0: { amount: 5, offenseMultiplierPercent: 45 }, 1: { amount: 5, offenseMultiplierPercent: 45 } } } } }],
);

test("multi-hit preview separates the primary and other enemy", () => {
  const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
  const preview = previewSkillDamage(skill, { attack: 100 }, { defense: 0 }, 1, true);
  expect(preview.totalFinalDamage).toBe(150);
  expect(preview.perEffect.map((effect) => [effect.hitCount, effect.target])).toEqual([[2, "primary"], [1, "randomOtherEnemy"]]);
});

test("random hit range shows its bounds and averages damage per target", () => {
  const skill = getEffectiveSkill(getSkill("shuriken-storm"), 65);
  const preview = previewSkillDamage(skill, { attack: 100 }, { defense: 0 }, 1, true);
  const hit = preview.perEffect[0]!;
  expect(hit.hitCountRange).toEqual({ min: 2, max: 3 });
  expect(hit.hitCount).toBe(2.5);
  expect(preview.totalFinalDamage).toBe(hit.finalDamage * 2.5);
  expect(preview.totalExpectedDamage).toBe(hit.expectedDamage! * 2.5);
});

test("random hit range includes extra-hit chance in the average", () => {
  const skill = getEffectiveSkill(getSkill("shuriken-storm"), 65);
  const effect = { ...skill.effects![0]!, extraHitChance: 0.5 };
  const preview = previewSkillDamage({ ...skill, effects: [effect] }, { attack: 100 }, { defense: 0 }, 1, true);
  expect(preview.totalFinalDamage).toBe(preview.perEffect[0]!.finalDamage * 3.75);
});

describe("game-editor computeDamage: the range of one swing", () => {
  const hit = () => {
    const result = computeDamage({ offense: 100, defense: 20, amount: 30 });
    if ("error" in result) throw new Error(result.error);
    return result;
  };

  test("brackets the unvaried damage by combat.damageVariancePercent", () => {
    const { rawTotal, finalDamage, finalDamageMin, finalDamageMax } = hit();
    const p = BALANCE.combat.damageVariancePercent / 100;
    expect(finalDamageMin).toBe(Math.max(1, Math.floor(rawTotal * (1 - p))));
    expect(finalDamageMax).toBe(Math.max(1, Math.ceil(rawTotal * (1 + p))));
    expect(finalDamageMin).toBeLessThanOrEqual(finalDamage);
    expect(finalDamageMax).toBeGreaterThanOrEqual(finalDamage);
  });

  test("is never below 1, whatever the variance", () => {
    const result = computeDamage({ offense: 0, defense: 500, amount: 0 });
    if ("error" in result) throw new Error(result.error);
    expect(result.finalDamageMin).toBeGreaterThanOrEqual(1);
  });
});

describe("game-editor simulateLevelByDepth: one path per floor", () => {
  const floorExp = (seed: number) => {
    const { floor, monsters } = createFloor(new Rng(levelByDepthFloorSeed(seed)), 1);
    const roomsById = new Map(floor.rooms.map((r) => [r.id, r]));
    const expById = new Map(monsters.map((m) => [m.id, m.expReward]));
    const roomExp = (room: Room) => room.monsterIds.reduce((sum, id) => sum + (expById.get(id) ?? 0), 0);
    const pathBound = (room: Room, pick: (...xs: number[]) => number): number =>
      roomExp(room) + (room.connectedRoomIds.length === 0 ? 0 : pick(...room.connectedRoomIds.map((id) => pathBound(roomsById.get(id)!, pick))));
    const entry = roomsById.get(floor.entryRoomId)!;
    return {
      minPath: pathBound(entry, Math.min),
      maxPath: pathBound(entry, Math.max),
      everyRoom: floor.rooms.reduce((sum, r) => sum + roomExp(r), 0),
    };
  };

  test("counts the EXP of one entry-to-guard path", () => {
    const { minPath, maxPath } = floorExp(0);
    const [row] = simulateLevelByDepth(1, 1);
    expect(row!.avgPartyExp).toBeGreaterThanOrEqual(minPath);
    expect(row!.avgPartyExp).toBeLessThanOrEqual(maxPath);
  });

  test("leaves out the branch rooms off that path", () => {
    const seeds = 20;
    let everyRoom = 0;
    for (let seed = 0; seed < seeds; seed++) everyRoom += floorExp(seed).everyRoom;
    const [row] = simulateLevelByDepth(seeds, 1);
    expect(row!.avgPartyExp).toBeLessThan(everyRoom / seeds);
  });

  test("returns one row per depth with EXP that never drops", () => {
    const rows = simulateLevelByDepth(3, 10);
    expect(rows.map((r) => r.depth)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.avgPartyExp).toBeGreaterThanOrEqual(rows[i - 1]!.avgPartyExp);
  });
});

describe("previewSkillDamage", () => {
  test("a damage effect that scales with attack and magic power reads both", () => {
    const skill = getEffectiveSkill(getSkill("cross-slash"), 10);
    const preview = (magicPower: number) => previewSkillDamage(skill, { attack: 20, magicPower }, { defense: 0 }, 1, true).totalFinalDamage;
    expect(preview(30)).toBeGreaterThan(preview(0));
  });
});
