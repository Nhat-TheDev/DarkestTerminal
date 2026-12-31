import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { ABILITIES, abilityConfigError, abilityPool, deeperRares, getAbility, rollAbility, validateAbilities, MAX_ABILITY_LEVEL, formatAbilityEffect } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { FINAL_BOSS_ARCHETYPE, getArchetype, GUARD_ROOM_ARCHETYPES, MONSTER_ARCHETYPES, spawnMonster } from "../src/data/monsters";
import { t } from "../src/data/strings";
import { startCombat } from "../src/engine/combat";
import { getRoom } from "../src/engine/dungeon";
import { Game } from "../src/engine/game";
import { emptyMemory, payGuard } from "../src/engine/memory";
import { loadProfile, saveProfile } from "../src/engine/profile";
import { Rng } from "../src/engine/rng";
import { migrateGameState } from "../src/engine/migration";
import { clearSlot, gameFromSave, loadSave, saveRun } from "../src/engine/save";
import { App } from "../src/ui/app";
import { PARTY_PANEL_WIDTH, SIDE_PANEL_WIDTH } from "../src/ui/layout";
import { renderFooter, renderMain, type RewardsUiState } from "../src/ui/screens/rewards";
import { buildRewardEntries } from "../src/ui/state";
import { nextUiState } from "../src/ui/uiSync";
import type { AbilityDefinition, ArtifactRarity, Id } from "../src/types";
import { pinData } from "./helpers";

pinData([BALANCE.abilities, { dropChance: { boss: 1 }, stardustPerGuard: { elite: { min: 11, max: 13 }, boss: { min: 31, max: 37 } } }]);

const RARITIES: ArtifactRarity[] = ["common", "rare", "unique", "epic"];
const commons = ABILITIES.filter((a) => a.rarity === "common");
const guard = GUARD_ROOM_ARCHETYPES[0]!.id;

afterEach(() => clearSlot("slot1"));

/** Inside the boss's range and not at either end. */
const bossRoll = () => BALANCE.abilities.stardustPerGuard.boss.max - 1;

/** A game draws its rewards from a stream of its own, so the boss's Stardust roll is forced on the class. */
function forceBossStardust() {
  let spy: { mockRestore(): void };
  beforeEach(() => {
    const int = Rng.prototype.int;
    spy = spyOn(Rng.prototype, "int").mockImplementation(function (this: Rng, min: number, max: number) {
      const range = BALANCE.abilities.stardustPerGuard.boss;
      return min === range.min && max === range.max ? bossRoll() : int.call(this, min, max);
    });
  });
  afterEach(() => spy.mockRestore());
}

/** Every chance roll answers `success`, the first entry of a weighted pick wins and a range roll takes `end`. */
function forced(success: boolean, end: "min" | "max" = "max") {
  const rng = new Rng(1);
  const chances: number[] = [];
  const weighted: [ArtifactRarity, number][][] = [];
  const ranges: [number, number][] = [];
  rng.chance = (p) => (chances.push(p), success);
  rng.int = (min, max) => (ranges.push([min, max]), end === "min" ? min : max);
  rng.weightedPick = <T>(items: T[], weight: (item: T) => number) => {
    weighted.push(items.map((item) => [(item as [ArtifactRarity, number])[0], weight(item)]));
    return items[0]!;
  };
  return { rng, chances, weighted, ranges };
}

function heldAll(ids: Id[]) {
  return Object.fromEntries(ids.map((id) => [id, { level: MAX_ABILITY_LEVEL, spares: 0 }]));
}

describe("pools", () => {
  test("a guard drops commons and its own abilities", () => {
    for (const { id } of GUARD_ROOM_ARCHETYPES) {
      const own = ABILITIES.filter((a) => a.archetypeIds?.includes(id));
      expect(own.length).toBeGreaterThan(0);
      expect(abilityPool(id)).toEqual(ABILITIES.filter((a) => commons.includes(a) || own.includes(a)));
    }
    expect(abilityPool(FINAL_BOSS_ARCHETYPE.id)).toEqual(ABILITIES);
  });

  test("the loader rejects a wrong archetypeIds", () => {
    const made = (rarity: ArtifactRarity, archetypeIds?: Id[]): AbilityDefinition => ({
      id: "made-up", name: "Made Up", description: "", rarity, archetypeIds,
      effects: [{ kind: "lifesteal", percent: 8 }],
      levels: [9, 10, 11, 12, 13].map((percent) => ({ effects: { 0: { percent } } })),
    });
    const normalOnly = MONSTER_ARCHETYPES.find((a) => a.roles.every((r) => r === "normal"))!.id;
    expect(() => validateAbilities([made("rare", [guard]), made("common")])).not.toThrow();
    for (const bad of [made("rare"), made("rare", []), made("common", [guard]), made("rare", [normalOnly]), made("rare", ["nobody"])]) {
      expect(() => validateAbilities([bad])).toThrow("made-up");
    }
  });

  test("the loader rejects bad drop numbers", () => {
    expect(abilityConfigError(BALANCE.abilities)).toBeNull();
    const broken: ((c: typeof BALANCE.abilities) => void)[] = [
      (c) => (c.capacity = 0),
      (c) => (c.stardustPerGuard.elite.min = 1.5),
      (c) => (c.stardustPerGuard.elite.min = 0),
      (c) => (c.stardustPerGuard.boss.max = c.stardustPerGuard.boss.max + 0.5),
      (c) => (c.stardustPerGuard.boss.min = c.stardustPerGuard.boss.max + 1),
      (c) => delete (c.stardustPerGuard.boss as Partial<{ max: number }>).max,
      (c) => (c.letGoStardust.rare.copy = 0),
      (c) => (c.letGoStardust.epic.perLevel = Number.NaN),
      (c) => (c.mergeCost.common[0] = 0),
      (c) => c.mergeCost.unique.pop(),
      (c) => (c.ownRareShare = -0.1),
      (c) => (c.ownRareShare = 1.1),
      (c) => delete (c as Partial<typeof c>).ownRareShare,
      (c) => delete (c.changeCost as Partial<typeof c.changeCost>).epic,
      (c) => (c.changeCost.common = []),
      (c) => (c.changeCost.rare = [{ fromLevel: 1, cost: 3 }]),
      (c) => (c.changeCost.rare = [{ fromLevel: 0, cost: 3 }, { fromLevel: 0, cost: 4 }]),
      (c) => (c.changeCost.unique = [{ fromLevel: 0, cost: 3 }, { fromLevel: MAX_ABILITY_LEVEL + 1, cost: 4 }]),
      (c) => (c.changeCost.unique = [{ fromLevel: 0, cost: 3 }, { fromLevel: 1.5, cost: 4 }]),
      (c) => (c.changeCost.epic = [{ fromLevel: 0, cost: 0 }]),
      (c) => (c.changeCost.epic = [{ fromLevel: 0, cost: 4 }, { fromLevel: 3, cost: 3 }]),
      (c) => (c.dropChance.elite = -0.1),
      (c) => (c.dropChance.boss = 1.1),
      (c) => delete (c.dropChance as Partial<typeof c.dropChance>).elite,
      (c) => (c.depthCap = 1),
      (c) => (c.depthCap = 2.5),
      (c) => (c.rarityWeightsByDepth.elite.atDepth1.rare = -1),
      (c) => (c.rarityWeightsByDepth.boss.atDepthCap.epic = Number.NaN),
      (c) => delete (c.rarityWeightsByDepth.boss.atDepth1 as Partial<Record<ArtifactRarity, number>>).common,
      (c) => (c.rarityWeightsByDepth.elite.atDepthCap = { common: 0, rare: 0, unique: 0, epic: 0 }),
    ];
    for (const breakIt of broken) {
      const config = structuredClone(BALANCE.abilities);
      breakIt(config);
      expect(abilityConfigError(config)).toStartWith("abilities.");
    }
  });
});

describe("rolling", () => {
  test("an elite rolls from floor 1 with the declared chance", () => {
    const hit = forced(true);
    expect(rollAbility({ archetypeId: guard, tier: "elite" }, 1, hit.rng, [])).not.toBeNull();
    expect(hit.chances).toEqual([BALANCE.abilities.dropChance.elite]);
    expect(rollAbility({ archetypeId: guard, tier: "elite" }, 1, forced(false).rng, [])).toBeNull();
  });

  test("a boss always drops", () => {
    const rng = new Rng(1);
    rng.next = () => 0.999999;
    expect(rollAbility({ archetypeId: guard, tier: "boss" }, 1, rng, [])).not.toBeNull();
  });

  test("rarity weights follow the source and the depth", () => {
    const { depthCap, rarityWeightsByDepth } = BALANCE.abilities;
    for (const tier of ["elite", "boss"] as const) {
      for (const [depth, column] of [[1, "atDepth1"], [depthCap, "atDepthCap"]] as const) {
        const { rng, weighted } = forced(true);
        rollAbility({ archetypeId: FINAL_BOSS_ARCHETYPE.id, tier }, depth, rng, []);
        const table = rarityWeightsByDepth[tier][column];
        expect(weighted).toEqual([RARITIES.filter((r) => table[r] > 0).map((r) => [r, table[r]])]);
      }
    }
  });

  test("a finished ability is not rolled again", () => {
    const rares = abilityPool(guard).filter((a) => a.rarity === "rare");
    const all = ABILITIES.map((a) => a.id);
    const rng = forced(true).rng;
    const left = rares[0]!.id;
    expect(rollAbility({ archetypeId: guard, tier: "boss" }, 1, rng, all.filter((id) => id !== left))).toBe(left);
  });

  test("a rarity with nothing left gives its weight to the others", () => {
    const hit = forced(true);
    const id = rollAbility({ archetypeId: guard, tier: "boss" }, 1, hit.rng, commons.map((a) => a.id));
    expect(hit.weighted[0]!.map(([rarity]) => rarity)).not.toContain("common");
    expect(getAbility(id!).rarity).not.toBe("common");
    expect(rollAbility({ archetypeId: guard, tier: "boss" }, 1, forced(true).rng, ABILITIES.map((a) => a.id))).toBeNull();
  });
});

describe("Rares from deeper guards", () => {
  const floorOf = (id: Id) => getArchetype(id).minFloor ?? 0;
  const byFloor = GUARD_ROOM_ARCHETYPES.map((a) => a.id).sort((a, b) => floorOf(a) - floorOf(b));
  const first = byFloor[0]!;
  const deepest = byFloor.at(-1)!;
  const ownOf = (id: Id, rarity: ArtifactRarity) => ABILITIES.filter((a) => a.rarity === rarity && a.archetypeIds?.includes(id));
  const ids = (abilities: readonly AbilityDefinition[]) => abilities.map((a) => a.id);

  /** A boss kill that drops and lands on `rarity`; `keep` answers the share roll. */
  function rolled(archetypeId: Id, rarity: ArtifactRarity, depth: number, keep: boolean, finished: Id[] = []) {
    const rng = new Rng(1);
    const chances: number[] = [];
    let from: Id[] = [];
    rng.chance = (p) => (chances.push(p), chances.length === 1 || keep);
    rng.weightedPick = <T>(items: T[]) => items.find((item) => (item as [ArtifactRarity, number])[0] === rarity)!;
    rng.pick = <T>(items: readonly T[]) => ((from = ids(items as readonly unknown[] as AbilityDefinition[])), items[0]!);
    const id = rollAbility({ archetypeId, tier: "boss" }, depth, rng, finished);
    return { id, from, shareRolls: chances.slice(1) };
  }

  test("a Rare is the guard's own when the share roll succeeds, and a deeper guard's when it fails", () => {
    const depth = floorOf(first);
    const deeper = ids(deeperRares(depth));
    expect(deeper.length).toBeGreaterThan(0);
    const share = [BALANCE.abilities.ownRareShare];
    expect(rolled(first, "rare", depth, true)).toMatchObject({ from: ids(ownOf(first, "rare")), shareRolls: share });
    expect(rolled(first, "rare", depth, false)).toMatchObject({ from: deeper, shareRolls: share });
  });

  test("a guard met on this floor or above lends nothing", () => {
    const floor = floorOf(deepest);
    const theirs = ids(ownOf(deepest, "rare"));
    expect(ids(deeperRares(floor - 1))).toEqual(expect.arrayContaining(theirs));
    for (const id of theirs) expect(ids(deeperRares(floor))).not.toContain(id);
    for (const depth of byFloor.map(floorOf)) {
      const unmet = byFloor.filter((id) => floorOf(id) > depth).flatMap((id) => ids(ownOf(id, "rare")));
      expect(ids(deeperRares(depth)).sort()).toEqual(unmet.sort());
    }
  });

  test("past the last guard's floor, Rares are always the guard's own, with no roll", () => {
    expect(rolled(first, "rare", floorOf(deepest), false)).toMatchObject({ from: ids(ownOf(first, "rare")), shareRolls: [] });
  });

  test("a finished own Rare gives way without a roll, and the rarity stays on offer", () => {
    const depth = floorOf(first);
    expect(rolled(first, "rare", depth, true, ids(ownOf(first, "rare")))).toMatchObject({ from: ids(deeperRares(depth)), shareRolls: [] });
  });

  test("a finished deeper Rare leaves only the guard's own, without a roll", () => {
    const depth = floorOf(first);
    expect(rolled(first, "rare", depth, false, ids(deeperRares(depth)))).toMatchObject({ from: ids(ownOf(first, "rare")), shareRolls: [] });
  });

  test("no Unique or Epic comes from another guard", () => {
    for (const rarity of ["unique", "epic"] as const) {
      const id = byFloor.find((guard) => ownOf(guard, rarity).length)!;
      expect(rolled(id, rarity, floorOf(id), false)).toMatchObject({ from: ids(ownOf(id, rarity)), shareRolls: [] });
    }
  });

  test("a guard no ability names drops from the whole catalog, with no roll", () => {
    const rares = ids(ABILITIES.filter((a) => a.rarity === "rare"));
    expect(rolled(FINAL_BOSS_ARCHETYPE.id, "rare", 1, false)).toMatchObject({ from: rares, shareRolls: [] });
  });
});

describe("paying a guard", () => {
  const boss = { archetypeId: guard, tier: "boss" as const };

  test("a guard pays once", () => {
    const m = emptyMemory();
    const run = { runId: "one", depth: 3 };
    const range = BALANCE.abilities.stardustPerGuard.boss;
    const first = forced(true);
    const paid = payGuard(m, boss, run, first.rng)!;
    expect(first.ranges[0]).toEqual([range.min, range.max]);
    expect(paid).toEqual({ stardust: range.max, abilityId: paid.abilityId, isNew: true });
    expect(m.stardust).toBe(range.max);
    expect(m.held).toEqual({ [paid.abilityId!]: { level: 0, spares: 0 } });

    const after = structuredClone(m);
    const again = forced(true);
    for (const depth of [3, 2]) expect(payGuard(m, boss, { runId: "one", depth }, again.rng)).toBeNull();
    expect(again.ranges).toEqual([]);
    expect(m).toEqual(after);

    expect(payGuard(m, boss, { runId: "one", depth: 4 }, forced(true).rng)!.isNew).toBe(false);
    expect(m.held[paid.abilityId!]).toEqual({ level: 0, spares: 1 });
    expect(payGuard(m, boss, { runId: "two", depth: 1 }, forced(true).rng)).not.toBeNull();
    expect(m.lastPaid).toEqual({ runId: "two", depth: 1 });
  });

  test("a missed roll still pays Stardust", () => {
    const m = emptyMemory();
    const range = BALANCE.abilities.stardustPerGuard.elite;
    const roll = forced(false, "min");
    expect(payGuard(m, { archetypeId: guard, tier: "elite" }, { runId: "one", depth: 1 }, roll.rng)).toEqual({
      stardust: range.min, abilityId: null, isNew: false,
    });
    expect(roll.ranges).toEqual([[range.min, range.max]]);
    expect(m.stardust).toBe(range.min);
  });
});

function slotGame(): Game {
  return new Game(1, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, "slot1");
}

/** A 1-HP boss waiting in the current room. */
function placeGuard(game: Game): void {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  room.type = "boss";
  room.cleared = false;
  const boss = spawnMonster("skeleton-guard", 1, { tier: "boss" });
  boss.hp = 1;
  boss.attack = 0;
  game.ctx.monsters.push(boss);
  room.monsterIds = [boss.id];
}

/** Wins the fight in the current room with one attack and returns its log. */
function fight(game: Game): string[] {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, true);
  const attacker = game.state.party[0]!;
  game.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: room.monsterIds[0]! }]);
  game.resolve();
  expect(game.state.combat?.outcome).toBe("victory");
  const log = game.state.combat!.log.map((entry) => entry.text);
  game.clearFinishedCombat();
  return log;
}

describe("a guard fight in a slot", () => {
  forceBossStardust();

  test("a restored run save is not paid again", () => {
    const game = slotGame();
    placeGuard(game);
    saveRun(game);
    expect(fight(game)).toContain(t("game.stardustGained", { amount: bossRoll() }));
    const paid = loadProfile("slot1").memory;
    expect(paid.stardust).toBe(bossRoll());
    expect(game.state.lastRoomDrops!.stardust).toBe(bossRoll());
    expect(game.state.lastRoomDrops!.newAbilityIds).toEqual(game.state.lastRoomDrops!.abilityIds);

    const restored = gameFromSave(loadSave("slot1"), "slot1");
    const log = fight(restored);

    expect(restored.memory).toEqual(paid);
    expect(loadProfile("slot1").memory).toEqual(paid);
    expect(log.join("\n")).not.toContain("Stardust");
    expect(restored.state.lastRoomDrops!.abilityIds).toEqual([]);
    expect(restored.state.lastRoomDrops!.artifactIds).toHaveLength(1);
  });

  test("an unpaid fight does not write Memory", () => {
    const game = slotGame();
    placeGuard(game);
    fight(game);
    const profile = loadProfile("slot1");
    saveProfile("slot1", { ...profile, memory: { ...profile.memory, stardust: 99 } });
    placeGuard(game);
    fight(game);
    expect(loadProfile("slot1").memory.stardust).toBe(99);
  });

  test("with Memory full, the drop waits", () => {
    const held = { [commons[0]!.id]: { level: 0, spares: BALANCE.abilities.capacity - 1 } };
    saveProfile("slot1", { ...loadProfile("slot1"), memory: { ...emptyMemory(), held } });
    const game = slotGame();
    placeGuard(game);
    fight(game);

    const drops = game.state.lastRoomDrops!;
    const memory = loadProfile("slot1").memory;
    expect(drops.abilityIds).toEqual([memory.waitingId!]);
    expect(drops.newAbilityIds).toEqual(drops.abilityIds);
    expect(memory.held).toEqual(held);
    expect(buildRewardEntries(drops)).toContainEqual({ kind: "ability", id: memory.waitingId!, isNew: true });
  });

  test("with Memory full, a spare waits too", () => {
    const held = Object.fromEntries(commons.map((a) => [a.id, { level: 0, spares: 0 }]));
    held[commons[0]!.id]!.spares = BALANCE.abilities.capacity - commons.length;
    saveProfile("slot1", { ...loadProfile("slot1"), memory: { ...emptyMemory(), held: { ...held, ...heldAll(ABILITIES.filter((a) => !commons.includes(a)).map((a) => a.id)) } } });
    const before = loadProfile("slot1").memory.held;
    const game = slotGame();
    placeGuard(game);
    fight(game);

    const memory = loadProfile("slot1").memory;
    expect(memory.held).toEqual(before);
    expect(commons.map((a) => a.id)).toContain(memory.waitingId!);
    expect(game.state.lastRoomDrops!.newAbilityIds).toEqual([]);
    expect(buildRewardEntries(game.state.lastRoomDrops!)).toContainEqual({ kind: "ability", id: memory.waitingId!, isNew: false });
  });

  test("a finished ability is left out of the fight's drop", () => {
    const all = ABILITIES.map((a) => a.id);
    saveProfile("slot1", { ...loadProfile("slot1"), memory: { ...emptyMemory(), held: heldAll(all) } });
    const game = slotGame();
    placeGuard(game);
    fight(game);
    expect(game.state.lastRoomDrops!.abilityIds).toEqual([]);
    expect(loadProfile("slot1").memory.stardust).toBe(bossRoll());
  });
});

describe("a dropped ability's own screen", () => {
  test("shows every Rare and Unique whole at 150x45", async () => {
    for (const rare of ABILITIES.filter((a) => a.rarity === "rare" || a.rarity === "unique")) {
      const entry = { kind: "ability", id: rare.id } as const;
      const ui: RewardsUiState = { kind: "roomReward", entries: [entry], stardust: 0, viewing: entry };
      const game = new Game(1);
      game.state.combat = null;
      const setup = await createTestRenderer({ width: 150, height: 45 });
      try {
        const app = new App(setup.renderer, game);
        app.setUi(ui);
        // A key the screen ignores, so the app draws it.
        setup.mockInput.pressKey("z");
        await setup.renderOnce();
        const shown = setup.captureCharFrame().split("\n").map((row) => row.slice(PARTY_PANEL_WIDTH, -SIDE_PANEL_WIDTH).replace(/│/g, " ")).join(" ").replace(/\s+/g, " ");
        expect(shown, rare.id).toContain(formatAbilityEffect(rare));
        expect(shown, rare.id).toContain(t("ui.roomRewardBackOption").trim());
      } finally {
        setup.renderer.destroy();
      }
    }
  });
});

describe("the reward line", () => {
  const line = (newAbilityIds?: Id[]) => {
    const entries = buildRewardEntries({ itemIds: [], artifactIds: [], abilityIds: ["fixed-gaze"], newAbilityIds });
    return renderMain(new Game(1), { kind: "roomReward", entries, stardust: 0, viewing: null }).split("\n")[1];
  };

  test("says new or spare", () => {
    expect(line(["fixed-gaze"])).toBe("  [1] ◆ Fixed Gaze (rare)   new");
    expect(line([])).toBe("  [1] ◆ Fixed Gaze (rare)   spare");
  });

  test("says neither for a list saved without the field", () => {
    expect(line()).toBe("  [1] ◆ Fixed Gaze (rare)");
  });
});

describe("Stardust on the reward screen", () => {
  forceBossStardust();
  const row = (amount: number) => `  ✦ Stardust +${amount}`;
  const rewardScreen = (game: Game) => nextUiState(game, { kind: "room" }) as RewardsUiState;
  const stardustLines = (text: string) => text.split("\n").filter((line) => line.includes("Stardust"));

  test("a guard's Stardust is a line on the reward screen", () => {
    const game = slotGame();
    placeGuard(game);
    fight(game);
    const ui = rewardScreen(game);
    expect(stardustLines(renderMain(game, ui))).toEqual([row(bossRoll())]);
  });

  test("the line is on every page and takes no digit", () => {
    const entries = buildRewardEntries({ itemIds: [], artifactIds: [], abilityIds: Array(12).fill(commons[0]!.id) });
    const ui: RewardsUiState = { kind: "roomReward", entries, stardust: 3, viewing: null };
    for (const page of [0, 1]) expect(stardustLines(renderMain(new Game(1), ui, page))).toEqual([row(3)]);
    expect(renderFooter(ui, 1)).toBe(renderFooter({ ...ui, stardust: 0 }, 1));
  });

  test("a fight that pays none shows no line", () => {
    const game = slotGame();
    placeGuard(game);
    saveRun(game);
    fight(game);
    const restored = gameFromSave(loadSave("slot1"), "slot1");
    fight(restored);
    expect(stardustLines(renderMain(restored, rewardScreen(restored)))).toEqual([]);
  });

  test("a save without the field shows no line", () => {
    const game = slotGame();
    placeGuard(game);
    fight(game);
    delete game.state.lastRoomDrops!.stardust;
    migrateGameState(game.state);
    expect(stardustLines(renderMain(game, rewardScreen(game)))).toEqual([]);
  });
});
