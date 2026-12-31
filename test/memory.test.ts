import { afterEach, describe, expect, test } from "bun:test";
import { Game } from "../src/engine/game";
import { clearSlot, gameFromSave, loadSave, saveRun } from "../src/engine/save";
import { loadProfile, saveProfile } from "../src/engine/profile";
import { ABILITIES, formatAbilityEffect, getAbility, getAbilityAtLevel, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { emptyMemory } from "../src/engine/memory";
import type { AbilityMemory } from "../src/types";
import { statsForLevel } from "../src/engine/party";
import { getClass } from "../src/data/classes";
import { BALANCE } from "../src/data/balanceConfig";
import { nextUiState } from "../src/ui/uiSync";
import { MEMORY_LIST_ROWS, MEMORY_LIST_WIDTH, MEMORY_PAGE_SIZE, memoryPages, renderMain } from "../src/ui/screens/memory";
import { getRoom } from "../src/engine/dungeon";
import { startCombat } from "../src/engine/combat";
import { spawnMonster } from "../src/data/monsters";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { withTempleChance } from "./setup";
import { t } from "../src/data/strings";
import { wrapText } from "../src/ui/layout";

const SLOTS = ["slot1", "slot2"];

afterEach(() => {
  for (const id of SLOTS) clearSlot(id);
});

function slotGame(slot: string | null, seed = 1): Game {
  return new Game(seed, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, slot);
}

/** A guard-room fight against one 1-HP monster of `tier`, won with a single attack, then cleared as the UI does. */
function winGuardFight(game: Game, tier: "boss" | "elite"): Game {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  room.type = "boss";
  room.cleared = false;
  const guard = spawnMonster("skeleton-guard", 1, { tier });
  guard.hp = 1;
  guard.attack = 0;
  game.ctx.monsters.push(guard);
  room.monsterIds = [guard.id];
  game.state.combat = startCombat(room.id, [guard.id], game.ctx, true);
  const attacker = game.state.party[0]!;
  game.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: guard.id }]);
  game.resolve();
  expect(game.state.combat?.outcome).toBe("victory");
  game.clearFinishedCombat();
  return game;
}

const atTheGate = (slot: string | null, seed = 1): Game => {
  const game = new Game(seed, PARTY, undefined, undefined, true, slot);
  game.answerGatekeeper("refused");
  return game;
};

const entryMonsters = (game: Game) => getRoom(game.state.floor, game.state.currentRoomId).monsterIds;

describe("the Memory intro", () => {
  test("comes before the entry fight, and reading it starts the fight", () => {
    const game = atTheGate("slot1");
    game.enterDungeon();
    expect(entryMonsters(game).length).toBeGreaterThan(0);
    expect(game.memoryIntroPending).toBe(true);
    expect(game.state.combat).toBeNull();
    expect(nextUiState(game, { kind: "room" })).toEqual({ kind: "memoryIntro" });

    game.dismissMemoryIntro();

    expect(game.memoryIntroPending).toBe(false);
    expect(game.state.pendingEntry).toBe(false);
    expect(game.state.combat).not.toBeNull();
    expect(loadProfile("slot1").memoryIntroShown).toBe(true);
  });

  test("reloading during the intro shows it again, then the fight", () => {
    const game = atTheGate("slot1");
    game.enterDungeon();
    saveRun(game);

    const restored = gameFromSave(loadSave("slot1"), "slot1");

    expect(restored.state.combat).toBeNull();
    expect(nextUiState(restored, { kind: "room" })).toEqual({ kind: "memoryIntro" });
    restored.dismissMemoryIntro();
    expect(restored.state.combat).not.toBeNull();
  });

  test("on a floor that opens on a temple, it comes first and the temple after a reload", async () => {
    const game = withTempleChance(1, () => atTheGate("slot1"));
    expect(getRoom(game.state.floor, game.state.currentRoomId).type).toBe("temple");
    game.enterDungeon();
    saveRun(game);

    const restored = gameFromSave(loadSave("slot1"), "slot1");
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      const app = new App(setup.renderer, restored);
      expect(app.debugUiState.kind).toBe("memoryIntro");
      setup.mockInput.pressKey("RETURN");
      await setup.renderOnce();
      expect(app.debugUiState.kind).toBe("temple");
      expect(restored.state.combat).toBeNull();
    } finally {
      setup.renderer.destroy();
    }
  });

  test("a slot that read it goes straight in, on every later run", () => {
    const first = atTheGate("slot1");
    first.enterDungeon();
    first.dismissMemoryIntro();

    const next = atTheGate("slot1", 2);
    next.enterDungeon();

    expect(next.memoryIntroPending).toBe(false);
    expect(next.state.combat).not.toBeNull();
  });

  test("comes before a dropped journal, which still holds the entry fight", () => {
    const lines = { "the-last-mark": { directionId: "something-made-them-stop", struck: [] } };
    saveProfile("slot1", { ...loadProfile("slot1"), droppedJournal: { depth: 1, hands: [{ run: 1, classIds: ["knight", "viking"], lines }] } });
    const game = atTheGate("slot1");
    game.enterDungeon();
    expect(game.state.pendingJournalPickup).toBeNull();

    game.dismissMemoryIntro();

    expect(game.state.pendingJournalPickup).not.toBeNull();
    expect(game.state.combat).toBeNull();
  });

  test("a run that starts past the gate has none", () => {
    const game = slotGame("slot1");
    expect(game.memoryIntroPending).toBe(false);
    expect(game.state.combat).not.toBeNull();
  });

  test("a run saved without the held entry loads as not held", () => {
    const game = slotGame("slot1");
    delete game.state.pendingEntry;
    saveRun(game);

    const restored = gameFromSave(loadSave("slot1"), "slot1");

    expect(restored.state.pendingEntry).toBe(false);
    expect(restored.memoryIntroPending).toBe(false);
  });
});

const CARRIED = "thornhide";
const PARTY = ["knight", "mage", "rogue", "acolyte"];

function storeMemory(slot: string, level: number, extra: Partial<ReturnType<typeof emptyMemory>> = {}): void {
  saveProfile(slot, { ...loadProfile(slot), memory: { ...emptyMemory(), held: { [CARRIED]: { level, spares: 0 } }, ...extra } });
}

function carryingGame(slot: string | null): Game {
  return new Game(1, PARTY, undefined, [CARRIED, null, null, null], false, slot);
}

function expectedMaxHp(game: Game, level: number): number {
  const knight = game.state.party[0]!;
  const base = statsForLevel(getClass(knight.classId), knight.level).maxHp;
  return getAbilityAtLevel(CARRIED, level).effects.reduce((total, effect) => {
    if (effect.kind !== "statBoost" || effect.stat !== "maxHp") return total;
    return total + Math.max(effect.amount, Math.round((base * (effect.minPercent ?? 0)) / 100));
  }, base);
}

describe("a run and its slot's Memory", () => {
  test("a new run carries the level Memory holds, at full HP", () => {
    storeMemory("slot1", 3);
    const game = carryingGame("slot1");
    const knight = game.state.party[0]!;
    expect(knight.equippedAbilityLevel).toBe(3);
    expect(knight.maxHp).toBe(expectedMaxHp(game, 3));
    expect(knight.hp).toBe(knight.maxHp);
    expect(game.carriedAbilityIds()).toEqual([CARRIED]);
  });

  test("a boss win keeps the drop and its Stardust in the slot profile", () => {
    const game = slotGame("slot1");
    winGuardFight(game, "boss");
    const dropped = game.state.lastRoomDrops!.abilityIds;
    expect(dropped).toHaveLength(1);
    expect(loadProfile("slot1").memory).toEqual({
      ...emptyMemory(),
      held: { [dropped[0]!]: { level: 0, spares: 0 } },
      stardust: game.state.lastRoomDrops!.stardust!,
      lastPaid: { runId: game.state.runId, depth: game.state.floor.depth },
    });
    expect(game.memory).toEqual(loadProfile("slot1").memory);
  });

  test("a wipe takes nothing", () => {
    expect(getAbility(CARRIED).rarity).not.toBe("common");
    storeMemory("slot1", 2, { stardust: 3 });
    const game = carryingGame("slot1");
    const before = loadProfile("slot1").memory;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const guard = spawnMonster("skeleton-guard", 1, { tier: "boss" });
    guard.attack = 100_000;
    game.ctx.monsters.push(guard);
    room.monsterIds = [guard.id];
    game.state.combat = startCombat(room.id, [guard.id], game.ctx, true);
    const [last, ...fallen] = game.state.party;
    for (const c of fallen) {
      c.hp = 0;
      c.isAlive = false;
    }
    for (let round = 0; round < 20 && game.state.gameOver === null; round++) {
      last!.hp = 1;
      game.queue({ kind: "character", id: last!.id }, last!.unlockedSkillIds[0]!, [{ kind: "monster", id: guard.id }]);
      game.resolve();
    }
    expect(game.state.gameOver).toBe("defeat");
    expect(loadProfile("slot1").memory).toEqual(before);
    expect(nextUiState(game, { kind: "room" })).toEqual({ kind: "gameover" });
  });

  test("a carried ability missing from Memory is added on load, at the level the hero had", () => {
    const game = carryingGame("slot1");
    game.state.party[0]!.equippedAbilityLevel = 2;
    saveRun(game);
    expect(loadProfile("slot1").memory.held).toEqual({});

    const restored = gameFromSave(loadSave("slot1"), "slot1");

    expect(restored.memory.held).toEqual({ [CARRIED]: { level: 2, spares: 0 } });
    expect(loadProfile("slot1").memory.held).toEqual(restored.memory.held);
  });

  test("the hero's level follows Memory on load, without refilling HP", () => {
    storeMemory("slot1", 1);
    const game = carryingGame("slot1");
    const hpBefore = game.state.party[0]!.hp;
    saveRun(game);
    storeMemory("slot1", 2);
    expect(expectedMaxHp(game, 2)).toBeGreaterThan(expectedMaxHp(game, 1));

    const knight = gameFromSave(loadSave("slot1"), "slot1").state.party[0]!;

    expect(knight.equippedAbilityLevel).toBe(2);
    expect(knight.maxHp).toBe(expectedMaxHp(game, 2));
    expect(knight.hp).toBe(hpBefore);
  });

  test("a hero above Memory's level is brought down, with its stats", () => {
    storeMemory("slot1", 2);
    const game = carryingGame("slot1");
    const knight = game.state.party[0]!;
    game.memory.held[CARRIED]!.level = 1;
    expect(expectedMaxHp(game, 1)).toBeLessThan(knight.maxHp);

    game.syncCarriedAbilities();

    expect(knight.equippedAbilityLevel).toBe(1);
    expect(knight.maxHp).toBe(expectedMaxHp(game, 1));
    expect(knight.hp).toBeLessThanOrEqual(knight.maxHp);
  });

  test("a run with no slot holds Memory in the game only", () => {
    const game = winGuardFight(slotGame(null), "boss");
    expect(game.memory.stardust).toBe(game.state.lastRoomDrops!.stardust!);
    expect(slotGame(null, 2).memory).toEqual(emptyMemory());
  });
});

describe("the Memory list", () => {
  const openList = (memory: AbilityMemory) => ({ kind: "memory" as const, previous: { kind: "room" as const }, previousPage: 0, pages: memoryPages(memory) });
  const holding = (held: AbilityMemory["held"], stardust = 0): AbilityMemory => ({ ...emptyMemory(), held, stardust });
  const entryLine = /^ {2}\S.*\((common|rare|unique|epic)\)( {3}\d+ spare)?$/;
  const everyAbility = () => holding(Object.fromEntries(ABILITIES.map((a) => [a.id, { level: MAX_ABILITY_LEVEL, spares: 12 }])));

  test("shows commons, levels, spares and room, in catalog order", () => {
    const common = ABILITIES.find((a) => a.rarity === "common")!;
    const upgraded = getAbility("bloodletting");
    const memory = holding({ [upgraded.id]: { level: 2, spares: 3 }, [common.id]: { level: 0, spares: 0 } }, 3);
    const effect = formatAbilityEffect(getAbilityAtLevel(upgraded.id, 2));
    expect(effect).not.toBe(formatAbilityEffect(upgraded));

    const lines = renderMain(memory, openList(memory), 0).split("\n");

    expect(lines[0]).toBe(`MEMORY   5/${BALANCE.abilities.capacity}   ✦Stardust 3`);
    expect(lines.slice(2)).toEqual([
      `  ${common.name} (common)`,
      `      ${formatAbilityEffect(common)}`,
      `  ${upgraded.name} +2 (${upgraded.rarity})   3 spare`,
      ...wrapText(effect, MEMORY_LIST_WIDTH - 6).map((line) => `      ${line}`),
    ]);
  });

  test("every page fits the Dungeon panel at the minimum terminal size and holds at most five entries", () => {
    const pages = memoryPages(everyAbility());
    for (const page of pages) {
      expect(page.length).toBeLessThanOrEqual(MEMORY_LIST_ROWS);
      expect(page.filter((line) => entryLine.test(line)).length).toBeLessThanOrEqual(MEMORY_PAGE_SIZE);
      for (const line of page) expect(line.length).toBeLessThanOrEqual(MEMORY_LIST_WIDTH);
    }
    expect(pages.flat().filter((line) => entryLine.test(line))).toHaveLength(ABILITIES.length);
  });

  test("a wrapped effect stays indented under its entry", () => {
    const memory = holding({ "arcane-font": { level: 0, spares: 0 } });
    const lines = renderMain(memory, openList(memory), 0).split("\n").slice(3);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.startsWith("      ")).toBe(true);
  });

  test("a slot holding nothing shows only the title", () => {
    const memory = holding({});
    expect(renderMain(memory, openList(memory), 0).trim().split("\n")).toHaveLength(1);
  });
});

describe("the Memory screen at 150x45", () => {
  test.each([0, MAX_ABILITY_LEVEL])("shows each common, Rare and Unique whole at +%i", async (level) => {
    const game = new Game(1, PARTY);
    game.state.combat = null;
    const listed = ABILITIES.filter((a) => a.rarity !== "epic");
    game.memory = { ...emptyMemory(), held: Object.fromEntries(listed.map((a) => [a.id, { level, spares: 0 }])) };
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      const app = new App(setup.renderer, game);
      const pages = memoryPages(game.memory);
      for (const [page, lines] of pages.entries()) {
        setup.mockInput.pressKey(page === 0 ? "m" : "ARROW_RIGHT");
        await setup.renderOnce();
        expect(app.debugUiState.kind).toBe("memory");
        const frame = setup.captureCharFrame();
        for (const line of lines) expect(frame, `page ${page + 1}`).toContain(line);
        expect(frame).not.toContain(t("ui.panelMainMoreBelow"));
      }
      expect(pages.flat().filter((line) => listed.some((a) => line.startsWith(`  ${a.name} `)))).toHaveLength(listed.length);
    } finally {
      setup.renderer.destroy();
    }
  });
});
