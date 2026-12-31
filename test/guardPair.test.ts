import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { BALANCE, stardustChestConfigError } from "../src/data/balanceConfig";
import { CLASSES } from "../src/data/classes";
import { FOUNDER_VICTORY_REMOVED_EVENT_IDS } from "../src/data/endings";
import { assertEventDataConsistent, EVENTS, rollEvent } from "../src/data/events";
import { rollGuardPair } from "../src/data/floor";
import { getItem } from "../src/data/items";
import * as items from "../src/data/items";
import { FINAL_BOSS_ARCHETYPE, GUARD_ROOM_ARCHETYPES, MONSTER_ARCHETYPES, spawnMonster } from "../src/data/monsters";
import { t } from "../src/data/strings";
import { connectedRooms, getRoom, resolveEventEntry } from "../src/engine/dungeon";
import { rollStardustChest } from "../src/engine/events/guardPair";
import { Game } from "../src/engine/game";
import { payChest, emptyMemory } from "../src/engine/memory";
import { loadProfile } from "../src/engine/profile";
import { Rng } from "../src/engine/rng";
import { clearSlot, gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import type { EventDefinition, Id, Room } from "../src/types";
import { mockAll, pinData } from "./helpers";

pinData([BALANCE.temple, { chance: 0 }]);

const event = EVENTS.find((e) => e.kind === "guardPair")!;
const DEPTH = event.minFloorDepth!;
const byMinFloor = [...GUARD_ROOM_ARCHETYPES].sort((a, b) => b.minFloor! - a.minFloor!);
const byStrength = [...GUARD_ROOM_ARCHETYPES].sort((a, b) => a.strength! - b.strength!);
/** One guard with a trophy to drop, met second, so the two item rolls can differ. */
const trophied = GUARD_ROOM_ARCHETYPES.find((a) => items.ITEMS.some((i) => i.archetypeIds?.includes(a.id)))!;
const partner = GUARD_ROOM_ARCHETYPES.find((a) => a.id !== trophied.id)!;

afterEach(() => clearSlot("slot1"));

function slotGame(seed = 1): Game {
  return new Game(seed, CLASSES.slice(0, BALANCE.party.size).map((c) => c.id), undefined, undefined, false, "slot1");
}

/** Walks into the event room next door, with the pair's two picks forced to `ids`. */
function enterPairRoom(game: Game, ids?: [Id, Id], roomIndex = 0): Room {
  game.state.combat = null;
  game.state.floor.depth = DEPTH;
  const room = connectedRooms(game.state.floor, game.state.currentRoomId)[roomIndex]!;
  Object.assign(room, { type: "event", cleared: false, monsterIds: [], rolledEventId: event.id });
  const pick = game.ctx.rng.pick;
  if (ids) {
    const queue = [...ids];
    game.ctx.rng.pick = <T>(pool: T[]) => {
      const id = queue.shift();
      return (pool as { id: Id }[]).find((a) => a.id === id) as T;
    };
  }
  game.move(room.id);
  game.ctx.rng.pick = pick;
  return room;
}

/** Ends the current fight as a win. */
function win(game: Game): string[] {
  game.acknowledgeChoiceNarration();
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  for (const id of room.monsterIds) game.ctx.monsters.find((m) => m.id === id)!.hp = 0;
  const attacker = game.state.party[0]!;
  game.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: room.monsterIds[0]! }]);
  game.resolve();
  expect(game.state.combat?.outcome).toBe("victory");
  return game.state.combat!.log.map((entry) => entry.text);
}

describe("the pair's room", () => {
  test("any two different guards can meet at any depth", () => {
    const [first, second] = byMinFloor;
    expect(first!.minFloor!).toBeGreaterThan(DEPTH);
    const game = new Game(1);
    const room = enterPairRoom(game, [first!.id, second!.id]);
    expect(room.guardPair).toEqual([first!.id, second!.id]);
    expect(game.state.combat).toBeNull();

    expect(game.enterGuardPair()).toBeNull();
    const monsters = room.monsterIds.map((id) => game.ctx.monsters.find((m) => m.id === id)!);
    expect(monsters.map((m) => [m.archetypeId, m.tier])).toEqual([[first!.id, "elite"], [second!.id, "elite"]]);
    for (const m of monsters) expect(m.maxHp).toBe(spawnMonster(m.archetypeId, DEPTH, { tier: "elite" }).maxHp);
    expect(game.state.combat!.combatants.filter((c) => c.ref.kind === "monster")).toHaveLength(2);
  });

  test("the pick is over every guard but the final boss, then over the rest", () => {
    const rng = new Rng(1);
    const pools: Id[][] = [];
    rng.pick = <T>(pool: T[]) => (pools.push((pool as { id: Id }[]).map((a) => a.id)), pool[0]!);
    const [first, second] = rollGuardPair(rng);
    const all = GUARD_ROOM_ARCHETYPES.map((a) => a.id);
    expect(pools).toEqual([all, all.filter((id) => id !== first)]);
    expect(second).not.toBe(first);
    expect(all).not.toContain(FINAL_BOSS_ARCHETYPE.id);
  });

  test("the pair is drawn once and saved", () => {
    const game = slotGame();
    const room = enterPairRoom(game);
    const pair = [...room.guardPair!];
    expect(new Set(pair).size).toBe(2);
    resolveEventEntry(game.state, room, game.ctx);
    expect(room.guardPair).toEqual(pair as [Id, Id]);
    saveRun(game);
    const restored = gameFromSave(loadSave("slot1"), "slot1");
    expect(getRoom(restored.state.floor, room.id).guardPair).toEqual(pair as [Id, Id]);

    const normal = MONSTER_ARCHETYPES.find((a) => a.roles.length === 1 && a.roles[0] === "normal")!.id;
    for (const bad of [[pair[0]!, pair[0]!], [pair[0]!, normal], [pair[0]!, FINAL_BOSS_ARCHETYPE.id], [pair[0]!]]) {
      const save = loadSave("slot1");
      save.state.floor.rooms.find((r) => r.id === room.id)!.guardPair = bad as [Id, Id];
      expect(isSaveStateValid(save.state)).toBe(false);
      expect(() => gameFromSave(save, "slot1")).toThrow();
    }
  });

  test("leaving closes the room and counts nothing", () => {
    const game = new Game(1);
    const room = enterPairRoom(game);
    const counters = { ...game.state.narrativeCounters };
    expect(game.leaveGuardPair()).toBeNull();
    expect(room.cleared).toBe(true);
    expect(game.state.combat).toBeNull();
    expect(game.state.narrativeCounters).toEqual(counters);
    expect(game.state.eventOutcomes[event.id]).toBe("skipped");
    expect(game.state.pendingChoiceNarration?.text).toBe(event.narration!.leave!);
    expect(game.enterGuardPair()).toEqual({ reason: t("errors.pendingChoiceNarration") });
    game.acknowledgeChoiceNarration();
    expect(game.enterGuardPair()).toEqual({ reason: t("errors.nothingToDecide") });
  });

  test("there is nothing to decide outside the pair's room", () => {
    const game = new Game(1);
    expect(game.enterGuardPair()).toEqual({ reason: t("errors.nothingToDecide") });
    expect(game.leaveGuardPair()).toEqual({ reason: t("errors.nothingToDecide") });
  });
});

describe("winning the pair's fight", () => {
  test("gives EXP, coins, items and the chest", () => {
    const game = slotGame();
    const room = enterPairRoom(game, [partner.id, trophied.id]);
    const { coins, partyExp, loreExposureCount } = game.state;
    expect(game.enterGuardPair()).toBeNull();
    const exp = room.monsterIds.reduce((sum, id) => sum + game.ctx.monsters.find((m) => m.id === id)!.expReward, 0);
    const stardust = game.memory.stardust;

    // The reward rng is its own stream: its item rolls are told what to answer, the combat's are left alone.
    const chance = Rng.prototype.chance;
    const partnerHasTrophy = items.ITEMS.some((i) => i.archetypeIds?.includes(partner.id));
    const answers = [true, ...(partnerHasTrophy ? [false] : []), true, true];
    const spy = spyOn(Rng.prototype, "chance").mockImplementation(function (this: Rng, p: number) {
      return this === game.ctx.rng || answers.length === 0 ? chance.call(this, p) : answers.shift()!;
    });
    let log: string[];
    try {
      log = win(game);
    } finally {
      spy.mockRestore();
    }

    const drops = game.state.lastRoomDrops!;
    expect(drops.itemIds.map((id) => !!getItem(id).archetypeIds?.length)).toEqual([false, true]);
    expect(drops.artifactIds).toEqual([]);
    expect(drops.abilityIds).toEqual([]);
    expect(game.state.pendingArtifactDecision).toBeNull();
    expect(BALANCE.events.stardustChest.sizes).toContain(drops.stardust!);
    expect(game.memory.stardust).toBe(stardust + drops.stardust!);
    expect(loadProfile("slot1").memory.stardust).toBe(stardust + drops.stardust!);
    expect(log).toContain(t("game.chestStardust", { amount: drops.stardust! }));
    expect(log).not.toContain(t("game.stardustGained", { amount: drops.stardust! }));
    expect(game.state.coins).toBeGreaterThan(coins);
    expect(game.state.partyExp).toBeGreaterThanOrEqual(partyExp);
    expect(log).toContain(t("game.expGained", { amount: exp }));
    expect(game.state.eventOutcomes[event.id]).toBe("resolved");
    expect(game.state.loreExposureCount).toBe(loreExposureCount + 1);
    expect(room.cleared).toBe(true);
  });

  test("the pair and the floor's guard both pay in full", () => {
    const game = slotGame();
    enterPairRoom(game);
    game.enterGuardPair();
    win(game);
    expect(game.memory.lastPaid).toBeNull();
    expect(loadProfile("slot1").memory.lastPaid).toBeNull();
  });

  test("a restored run is not paid the same chest twice, and another room on that floor is", () => {
    const game = slotGame();
    enterPairRoom(game);
    game.enterGuardPair();
    saveRun(game);
    win(game);
    const paid = loadProfile("slot1").memory.stardust;

    const restored = gameFromSave(loadSave("slot1"), "slot1");
    const log = win(restored);
    expect(loadProfile("slot1").memory.stardust).toBe(paid);
    expect(restored.state.lastRoomDrops?.stardust ?? 0).toBe(0);
    expect(log.join("\n")).not.toContain("Stardust");
    restored.clearFinishedCombat();
    restored.acknowledgeChoiceNarration();
    restored.leaveEventRoom();

    const first = getRoom(restored.state.floor, restored.state.currentRoomId);
    enterPairRoom(restored);
    expect(restored.state.currentRoomId).not.toBe(first.id);
    restored.enterGuardPair();
    win(restored);
    expect(loadProfile("slot1").memory.stardust).toBeGreaterThan(paid);
  });

  test("the room opens no post-guard stage", () => {
    const game = new Game(1);
    enterPairRoom(game);
    game.enterGuardPair();
    win(game);
    expect(game.clearFinishedCombat()).toBe(false);
    expect(game.state.postBoss ?? null).toBeNull();
  });
});

describe("the chest", () => {
  /** The weights the chest roll is made with, by size. */
  function weightsFor(pair: [Id, Id]): number[] {
    const rng = new Rng(1);
    let weights: number[] = [];
    rng.weightedPick = <T>(sizes: T[], weight: (size: T) => number) => ((weights = sizes.map(weight)), sizes[0]!);
    expect(rollStardustChest(pair, rng)).toBe(BALANCE.events.stardustChest.sizes[0]!);
    return weights;
  }

  test("a stronger pair makes a larger chest likelier", () => {
    const [a, b] = byStrength;
    const [c, d] = byStrength.slice(-2);
    expect(weightsFor([a!.id, b!.id])).toEqual(BALANCE.events.stardustChest.weightsAtWeakest);
    expect(weightsFor([d!.id, c!.id])).toEqual(BALANCE.events.stardustChest.weightsAtStrongest);
  });

  test("the odds move in a straight line between them", () => {
    const [a, b] = byStrength;
    const [c, d] = byStrength.slice(-2);
    const middle = GUARD_ROOM_ARCHETYPES.filter((g) => ![a, b, c, d].includes(g)).slice(0, 2);
    const restore = mockAll([
      ...GUARD_ROOM_ARCHETYPES.map((g): [object, object] => [g, { strength: [a, b].includes(g) ? 1 : [c, d].includes(g) ? 9 : 5 }]),
      [BALANCE.events.stardustChest, { weightsAtWeakest: { 0: 80, 1: 20, 2: 0 }, weightsAtStrongest: { 0: 20, 1: 40, 2: 40 } }],
    ]);
    try {
      expect(weightsFor([middle[0]!.id, middle[1]!.id])).toEqual([50, 30, 20]);
    } finally {
      restore();
    }
  });

  test("each room pays once, and a new run starts over", () => {
    const m = emptyMemory();
    expect(payChest(m, 5, { runId: "a", depth: 6, roomId: "r1" })).toBe(5);
    expect(payChest(m, 5, { runId: "a", depth: 6, roomId: "r1" })).toBeNull();
    expect(payChest(m, 5, { runId: "a", depth: 6, roomId: "r2" })).toBe(5);
    expect(payChest(m, 5, { runId: "a", depth: 7, roomId: "r1" })).toBe(5);
    expect(m.stardust).toBe(15);
    expect(payChest(m, 5, { runId: "b", depth: 6, roomId: "r1" })).toBe(5);
    expect(m.paidChests!.rooms).toHaveLength(1);
  });

  test("the loader rejects bad chest numbers", () => {
    const { stardustChest } = BALANCE.events;
    const boss = BALANCE.abilities.stardustPerGuard.boss.max;
    expect(stardustChestConfigError(stardustChest, boss)).toBeNull();
    const broken: ((c: typeof stardustChest) => void)[] = [
      (c) => c.sizes.pop(),
      (c) => c.weightsAtWeakest.push(1),
      (c) => c.weightsAtStrongest.pop(),
      (c) => (c.sizes[0] = boss),
      (c) => (c.sizes[1] = c.sizes[0]!),
      (c) => (c.sizes[2] = c.sizes[2]! + 0.5),
      (c) => (c.weightsAtWeakest[0] = -1),
      (c) => (c.weightsAtStrongest = c.weightsAtStrongest.map(() => 0)),
      (c) => (c.sizes = c.weightsAtWeakest = c.weightsAtStrongest = []),
    ];
    for (const apply of broken) {
      const copy = structuredClone(stardustChest);
      apply(copy);
      expect(stardustChestConfigError(copy, boss)).toContain("stardustChest");
    }
  });
});

describe("the event record", () => {
  test("needs both narration cases and no reflection", () => {
    const made = (over: Partial<EventDefinition>): EventDefinition => ({ ...event, ...over });
    expect(() => assertEventDataConsistent([made({})])).not.toThrow();
    for (const missing of ["fight", "leave"]) {
      const narration = { ...event.narration };
      delete narration[missing];
      expect(() => assertEventDataConsistent([made({ narration })])).toThrow(missing);
    }
    const reflection = EVENTS.find((e) => e.reflection)!.reflection!;
    expect(() => assertEventDataConsistent([made({ reflection })])).toThrow("reflection");
  });

  test("it can still be rolled after the founder falls", () => {
    expect(FOUNDER_VICTORY_REMOVED_EVENT_IDS).not.toContain(event.id);
    const rng = new Rng(1);
    rng.chance = () => false;
    rng.pick = <T>(pool: T[]) => (pool as { id: Id }[]).find((e) => e.id === event.id) as T;
    expect(rollEvent(rng, DEPTH, [...FOUNDER_VICTORY_REMOVED_EVENT_IDS])).toBe(event.id);
  });
});
