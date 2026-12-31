import { afterEach, describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { ABILITIES, formatAbilityEffect, getAbility, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { CAMP_KIT_ITEM_ID } from "../src/data/items";
import { spawnMonster } from "../src/data/monsters";
import { startCombat } from "../src/engine/combat";
import { getRoom } from "../src/engine/dungeon";
import { Game } from "../src/engine/game";
import { copiesHeld, emptyMemory, heldAbilityIds, settleWaiting } from "../src/engine/memory";
import { loadProfile, saveProfile } from "../src/engine/profile";
import { clearSlot, gameFromSave, loadSave, saveRun } from "../src/engine/save";
import type { AbilityMemory, Id } from "../src/types";
import { App } from "../src/ui/app";
import { wrapText } from "../src/ui/layout";
import { MEMORY_FULL_PAGE_SIZE } from "../src/ui/pagination";
import { EFFECT_INDENT, MEMORY_LIST_WIDTH } from "../src/ui/screens/memory";
import { renderMain } from "../src/ui/screens/memoryFull";
import { nextUiState } from "../src/ui/uiSync";
import { pinData } from "./helpers";
import { t } from "../src/data/strings";

pinData([BALANCE.abilities, { dropChance: { boss: 1, elite: 1 } }]);

const SLOT = "slot1";
const PARTY = ["knight", "mage", "rogue", "acolyte"];
const WAITING = "fixed-gaze";
const commons = ABILITIES.filter((a) => a.rarity === "common").map((a) => a.id);
const titled = (id: Id) => `${getAbility(id).name} (${getAbility(id).rarity})`;
const rarityNumbers = (id: Id) => BALANCE.abilities.letGoStardust[getAbility(id).rarity];
const firstMergeCost = (id: Id) => BALANCE.abilities.mergeCost[getAbility(id).rarity][0]!;
/** More than any one merge costs. */
const PLENTY = 9999;

afterEach(() => clearSlot(SLOT));

const mains = (ids: Id[]): AbilityMemory["held"] => Object.fromEntries(ids.map((id) => [id, { level: 0, spares: 0 }]));

/** Memory at capacity: one common per party seat, the first of them holding every spare. */
function fullHeld(): AbilityMemory["held"] {
  const ids = commons.slice(0, BALANCE.party.size);
  return { ...mains(ids), [ids[0]!]: { level: 0, spares: BALANCE.abilities.capacity - ids.length } };
}

const waitingMemory = (held = fullHeld(), waitingId: Id = WAITING): AbilityMemory => ({ ...emptyMemory(), held, waitingId });

/** A run between fights with `memory` waiting on a choice, `carried` in the first hero's ability slot. */
function choosing(memory = waitingMemory(), carried: Id | null = null): Game {
  const game = new Game(1, PARTY);
  game.state.combat = null;
  game.memory = memory;
  game.state.party[0]!.equippedAbilityId = carried;
  game.state.party[0]!.equippedAbilityLevel = carried ? memory.held[carried]!.level : 0;
  return game;
}

async function withApp(game: Game, body: (app: App, press: (...keys: string[]) => Promise<string>) => Promise<void>): Promise<void> {
  const setup = await createTestRenderer({ width: 150, height: 45, kittyKeyboard: true });
  try {
    const app = new App(setup.renderer, game);
    await body(app, async (...keys) => {
      for (const key of keys) setup.mockInput.pressKey(key);
      await setup.renderOnce();
      return setup.captureCharFrame();
    });
  } finally {
    setup.renderer.destroy();
  }
}

const effectOf = (id: Id) =>
  wrapText(formatAbilityEffect(getAbility(id)), MEMORY_LIST_WIDTH - EFFECT_INDENT.length).map((line) => EFFECT_INDENT + line);

const rowsOf = (game: Game) => renderMain(game, 0).split("\n").filter((line) => /^ {2}\[\d\]/.test(line));

/** Wins a fight against one 1-HP guard of `tier` in the current room. */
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

function slotGame(memory: AbilityMemory, withGatekeeper = false): Game {
  saveProfile(SLOT, { ...loadProfile(SLOT), memory, memoryIntroShown: true });
  return new Game(1, PARTY, undefined, undefined, withGatekeeper, SLOT);
}

/** A run of the slot just past the Gatekeeper, its entry fight still held by whatever Memory has to say. */
function atTheEntrance(memory: AbilityMemory, introRead = true): Game {
  saveProfile(SLOT, { ...loadProfile(SLOT), memory, memoryIntroShown: introRead });
  const game = new Game(1, PARTY, undefined, undefined, true, SLOT);
  game.answerGatekeeper("refused");
  game.enterDungeon();
  return game;
}

describe("settling the waiting ability", () => {
  test("letting go of the new one keeps what is held and returns a copy's Stardust", () => {
    const memory = waitingMemory();
    const held = structuredClone(memory.held);
    expect(settleWaiting(memory, null, [])).toBeNull();
    expect(memory.held).toEqual(held);
    expect(memory.stardust).toBe(rarityNumbers(WAITING).copy);
    expect(memory.waitingId).toBeNull();
  });

  test("letting go of a held copy stores the new one", () => {
    const memory = waitingMemory();
    const spares = memory.held[commons[0]!]!.spares;
    expect(settleWaiting(memory, commons[0]!, [])).toBeNull();
    expect(memory.held[commons[0]!]).toEqual({ level: 0, spares: spares - 1 });
    expect(memory.held[WAITING]).toEqual({ level: 0, spares: 0 });
    expect(memory.stardust).toBe(rarityNumbers(commons[0]!).copy);
    expect(memory.waitingId).toBeNull();
    expect(copiesHeld(memory)).toBe(BALANCE.abilities.capacity);
  });

  test("a copy that cannot go leaves the ability waiting", () => {
    const memory = waitingMemory(mains(commons.slice(0, BALANCE.party.size)));
    const before = structuredClone(memory);
    expect(settleWaiting(memory, commons[1]!, [])).not.toBeNull();
    expect(memory).toEqual(before);
  });

  test("with nothing waiting there is nothing to settle", () => {
    const memory = { ...emptyMemory(), held: fullHeld() };
    const before = structuredClone(memory);
    for (const id of [null, commons[0]!]) expect(settleWaiting(memory, id, [])).not.toBeNull();
    expect(memory).toEqual(before);
  });
});

describe("the choice", () => {
  test("lists the new ability, then what can be merged, then what can go", () => {
    const upgraded = "bloodletting";
    const stardust = firstMergeCost(commons[0]!);
    const game = choosing({ ...waitingMemory({ ...fullHeld(), [upgraded]: { level: 2, spares: 0 } }), stardust });
    const merged = commons[0]!;
    const mergedRow = `${titled(merged)}   ${game.memory.held[merged]!.spares} spare`;
    const lines = renderMain(game, 0).split("\n");
    const { copy, perLevel } = rarityNumbers(upgraded);

    const head = [
      `MEMORY IS FULL   ${copiesHeld(game.memory)}/${BALANCE.abilities.capacity}   ✦Stardust ${stardust}`,
      "",
      `No room for ${titled(WAITING)}. Merge a spare or let one go.`,
      ...effectOf(WAITING),
      "",
    ];
    expect(lines.slice(0, head.length)).toEqual(head);
    const rows = [
      `${titled(WAITING)}   let go: +${rarityNumbers(WAITING).copy} Stardust`,
      `${mergedRow}   merge to +1: ${stardust} Stardust`,
      ...heldAbilityIds(game.memory).map((id) => {
        const { spares } = game.memory.held[id]!;
        if (id === upgraded) return `${getAbility(id).name} +2 (${getAbility(id).rarity})   let go: +${copy + 2 * perLevel} Stardust`;
        const spare = spares > 0 ? `   ${spares} spare` : "";
        return `${titled(id)}${spare}   let go: +${rarityNumbers(id).copy} Stardust`;
      }),
    ];
    const pages = Math.ceil(rows.length / MEMORY_FULL_PAGE_SIZE);
    for (let page = 0; page < pages; page++) {
      const onPage = rows.slice(page * MEMORY_FULL_PAGE_SIZE, (page + 1) * MEMORY_FULL_PAGE_SIZE);
      expect(renderMain(game, page).split("\n").slice(head.length)).toEqual([
        ...onPage.map((row, i) => `  [${i + 1}] ${row}`),
        `  (Page ${page + 1}/${pages})`,
      ]);
    }
  });

  test("a merge that cannot be paid for, or has no spare, is not listed", () => {
    const merges = (game: Game) => rowsOf(game).filter((row) => row.includes("merge to"));
    const short = choosing({ ...waitingMemory(), stardust: firstMergeCost(commons[0]!) - 1 });
    expect(merges(short)).toEqual([]);
    expect(renderMain(short, 0).split("\n")[2]).toBe(`There is no room for ${titled(WAITING)}. Let go of one.`);

    // Only the first common has a spare.
    const spareless = choosing({ ...waitingMemory(), stardust: PLENTY });
    expect(merges(spareless)).toHaveLength(1);
    expect(merges(spareless)[0]).toContain(getAbility(commons[0]!).name);
  });

  test("merging takes one press, stores the new ability and goes on to what follows", async () => {
    const stardust = firstMergeCost(commons[0]!);
    const game = slotGame({ ...emptyMemory(), held: fullHeld(), stardust });
    game.state.inventory[CAMP_KIT_ITEM_ID] = 1;
    winGuardFight(game, "elite");
    game.state.pendingArtifactDecision = null;
    // The drop is rolled: name it, so that the rows do not depend on which ability it was.
    game.memory.waitingId = WAITING;
    const spares = game.memory.held[commons[0]!]!.spares;
    const paid = game.memory.stardust - stardust;
    await withApp(game, async (app, press) => {
      await press("RETURN");
      expect(app.debugUiState.kind).toBe("memoryFull");
      await press("2");
      expect(game.memory.held[commons[0]!]).toEqual({ level: 1, spares: spares - 1 });
      expect(game.memory.held[WAITING]).toEqual({ level: 0, spares: 0 });
      expect(game.memory.waitingId).toBeNull();
      expect(game.memory.stardust).toBe(paid);
      expect(loadProfile(SLOT).memory).toEqual(game.memory);
      expect(app.debugUiState.kind).toBe("campPrompt");
    });
  });

  test("a waiting copy of a held ability with no spare can be merged from the list", async () => {
    const id = commons[1]!;
    const game = choosing({ ...waitingMemory(fullHeld(), id), stardust: firstMergeCost(id) });
    expect(rowsOf(game)[2]).toBe(`  [3] ${titled(id)}   merge to +1: ${firstMergeCost(id)} Stardust`);
    await withApp(game, async (_app, press) => {
      await press("3");
      expect(game.memory.held[id]).toEqual({ level: 1, spares: 0 });
      expect(game.memory.waitingId).toBeNull();
      expect(game.memory.stardust).toBe(0);
    });
  });

  test("a carried ability merged here changes the hero at once", async () => {
    const carried = commons[0]!;
    const game = choosing({ ...waitingMemory(), stardust: firstMergeCost(carried) }, carried);
    await withApp(game, async (_app, press) => {
      await press("2");
      expect(game.state.party[0]!.equippedAbilityLevel).toBe(1);
    });
  });

  test("a new copy of a held ability goes on one press", async () => {
    const game = choosing(waitingMemory(fullHeld(), commons[1]!));
    expect(rowsOf(game)[0]).toStartWith(`  [1] ${titled(commons[1]!)}   let go: +`);
    await withApp(game, async (_app, press) => {
      await press("1");
      expect(game.memory.waitingId).toBeNull();
    });
  });

  test("says nothing of what a spare does", () => {
    const lines = renderMain(choosing(waitingMemory(fullHeld(), commons[1]!)), 0).split("\n");
    expect(lines.slice(2, 4)).toEqual([t("ui.memoryFullPrompt", { entry: titled(commons[1]!) }), ""]);
  });

  test("rows that cannot go are not listed", () => {
    const carried = "thornhide";
    const four = choosing(waitingMemory());
    expect(rowsOf(four)).toHaveLength(2);
    expect(rowsOf(four)[1]).toContain(getAbility(commons[0]!).name);

    const five = choosing(waitingMemory({ ...fullHeld(), [carried]: { level: 0, spares: 0 } }), carried);
    expect(rowsOf(five).join("\n")).not.toContain(getAbility(carried).name);
    expect(rowsOf(five)).toHaveLength(2 + BALANCE.party.size - 1);
  });

  test("letting go of the new one asks for the key twice", async () => {
    const game = choosing();
    const held = structuredClone(game.memory.held);
    await withApp(game, async (app, press) => {
      expect(app.debugUiState.kind).toBe("memoryFull");
      expect(await press()).toContain("[1-2] Choose");
      expect(await press("1")).toContain("[1] Confirm");
      expect(game.memory.waitingId).toBe(WAITING);
      await press("1");
      expect(game.memory.waitingId).toBeNull();
      expect(game.memory.held).toEqual(held);
      expect(app.debugUiState.kind).not.toBe("memoryFull");
    });
  });

  test("a spare goes on one press", async () => {
    const game = choosing();
    await withApp(game, async (_app, press) => {
      await press("2");
      expect(game.memory.held[WAITING]).toBeDefined();
      expect(game.memory.waitingId).toBeNull();
    });
  });

  test("a main copy asks for the key twice", async () => {
    const game = choosing(waitingMemory(mains(ABILITIES.slice(0, BALANCE.abilities.capacity).map((a) => a.id)), ABILITIES.at(-1)!.id));
    const [first] = heldAbilityIds(game.memory);
    await withApp(game, async (_app, press) => {
      expect(await press("2")).toContain("[2] Confirm");
      expect(game.memory.held[first!]).toBeDefined();
      await press("2");
      expect(game.memory.held[first!]).toBeUndefined();
      expect(game.memory.held[ABILITIES.at(-1)!.id]).toBeDefined();
    });
  });

  test("page 2 digits act on page 2", async () => {
    const game = choosing(waitingMemory(mains(ABILITIES.slice(0, BALANCE.abilities.capacity).map((a) => a.id)), ABILITIES.at(-1)!.id));
    // The new ability takes the first row of page 1.
    const first = heldAbilityIds(game.memory)[MEMORY_FULL_PAGE_SIZE - 1]!;
    await withApp(game, async (_app, press) => {
      expect(await press("ARROW_RIGHT")).toContain("(Page 2/");
      await press("1", "1");
      expect(game.memory.held[first]).toBeUndefined();
    });
  });

  test("the arrows stop at the last page, and the last row of page 2 is its digit", async () => {
    const game = choosing(waitingMemory(mains(ABILITIES.slice(0, BALANCE.abilities.capacity).map((a) => a.id)), ABILITIES.at(-1)!.id));
    const pages = Math.ceil((BALANCE.abilities.capacity + 1) / MEMORY_FULL_PAGE_SIZE);
    const last = heldAbilityIds(game.memory)[2 * MEMORY_FULL_PAGE_SIZE - 2]!;
    await withApp(game, async (_app, press) => {
      let frame = "";
      for (let i = 0; i <= pages; i++) frame = await press("ARROW_RIGHT");
      expect(frame).toContain(`(Page ${pages}/${pages})`);
      for (let i = 2; i < pages; i++) frame = await press("ARROW_LEFT");
      expect(frame).toContain(`(Page 2/${pages})`);
      expect(frame).toContain(`[1-${MEMORY_FULL_PAGE_SIZE}] Choose`);
      expect(await press(String(MEMORY_FULL_PAGE_SIZE))).toContain(`[${MEMORY_FULL_PAGE_SIZE}] Confirm`);
      await press(String(MEMORY_FULL_PAGE_SIZE));
      expect(game.memory.held[last]).toBeUndefined();
    });
  });

  test("an old slot with 24 copies trades one for one", async () => {
    const game = choosing(waitingMemory(mains(ABILITIES.slice(0, 24).map((a) => a.id)), ABILITIES[24]!.id));
    await withApp(game, async (app, press) => {
      await press("2", "2");
      expect(copiesHeld(game.memory)).toBe(24);
      expect(game.memory.held[ABILITIES[24]!.id]).toBeDefined();
      expect(app.debugUiState.kind).not.toBe("memoryFull");
    });
  });

  test("Memory can be read from it and leads back", async () => {
    await withApp(choosing(), async (app, press) => {
      await press("m");
      expect(app.debugUiState.kind).toBe("memory");
      await press("ESCAPE");
      expect(app.debugUiState.kind).toBe("memoryFull");
    });
  });

  test.each([0, MAX_ABILITY_LEVEL - 1, MAX_ABILITY_LEVEL])("every page fits 150x45 with every ability at +%i", async (level) => {
    const merges = level < MAX_ABILITY_LEVEL;
    const held = Object.fromEntries(ABILITIES.map((a) => [a.id, { level, spares: merges ? 1 : 0 }]));
    const game = choosing({ ...waitingMemory(held), stardust: PLENTY });
    await withApp(game, async (_app, press) => {
      // The waiting ability is one of those held: a row for it, then a merge where one is left and a letting go of each.
      const pages = Math.ceil(((merges ? 2 : 1) * ABILITIES.length + 1) / MEMORY_FULL_PAGE_SIZE);
      for (let page = 0; page < pages; page++) {
        const frame = await press(...(page > 0 ? ["ARROW_RIGHT"] : []));
        expect(frame).toContain("MEMORY IS FULL");
        expect(frame).toContain(`(Page ${page + 1}/${pages})`);
        for (const row of renderMain(game, page).split("\n").filter((line) => line !== "")) expect(frame).toContain(row);
      }
    });
  });
});

describe("the longest new ability", () => {
  const longest = ABILITIES.reduce((a, b) => (effectOf(b.id).join(" ").length > effectOf(a.id).join(" ").length ? b : a)).id;
  const tallest = Math.max(...ABILITIES.map((a) => effectOf(a.id).length));

  test("fits 150x45 with a full page of merges, its page line and the confirm prompt", async () => {
    expect(effectOf(longest)).toHaveLength(tallest);
    const held = Object.fromEntries(ABILITIES.filter((a) => a.id !== longest).map((a) => [a.id, { level: MAX_ABILITY_LEVEL - 1, spares: 1 }]));
    const game = choosing({ ...waitingMemory(held, longest), stardust: PLENTY });
    await withApp(game, async (_app, press) => {
      await press();
      const frame = await press("1");
      expect(frame).toContain(t("ui.confirmPending"));
      expect(frame).not.toContain(t("ui.panelMainMoreBelow"));
      expect(frame).not.toContain(t("ui.panelMainMoreAbove"));
      const rows = renderMain(game, 0).split("\n").filter((line) => line !== "");
      expect(rows).toEqual(expect.arrayContaining(effectOf(longest)));
      expect(rows.at(-1)).toContain("(Page 1/");
      expect(rows.at(-2)).toStartWith(`  [${MEMORY_FULL_PAGE_SIZE}] `);
      expect(rows.at(-2)).toContain("merge to");
      for (const row of rows) expect(frame).toContain(row);
    });
  });
});

describe("when the choice opens", () => {
  test("right after the reward screen, before an artifact decision, holding the floor", async () => {
    const game = slotGame({ ...emptyMemory(), held: fullHeld() });
    winGuardFight(game, "boss");
    const depth = game.state.floor.depth;
    expect(game.memory.waitingId).not.toBeNull();
    expect(game.state.pendingArtifactDecision).toBeTruthy();
    await withApp(game, async (app, press) => {
      expect(app.debugUiState.kind).toBe("roomReward");
      await press("RETURN");
      expect(app.debugUiState.kind).toBe("memoryFull");
      game.nextPostBossStage();
      game.advanceToNextFloor();
      expect(game.state.postBoss?.stage).toBe("narrative");
      expect(game.state.floor.depth).toBe(depth);
      await press("2");
      expect(app.debugUiState.kind).toBe("artifactDecision");
      expect(loadProfile(SLOT).memory).toEqual(game.memory);
      expect(game.memory.waitingId).toBeNull();
    });
  });

  test("an elite's drop comes before the camp offer", async () => {
    const game = slotGame({ ...emptyMemory(), held: fullHeld() });
    game.state.inventory[CAMP_KIT_ITEM_ID] = 1;
    winGuardFight(game, "elite");
    game.state.pendingArtifactDecision = null;
    await withApp(game, async (app, press) => {
      await press("RETURN");
      expect(app.debugUiState.kind).toBe("memoryFull");
      game.nextPostBossStage();
      expect(game.state.postBoss?.stage).toBe("narrative");
      await press("2");
      expect(app.debugUiState.kind).toBe("campPrompt");
    });
  });

  test("again after quitting and reloading in the guard room", async () => {
    const game = slotGame({ ...emptyMemory(), held: fullHeld() });
    winGuardFight(game, "boss");
    saveRun(game);
    const restored = gameFromSave(loadSave(SLOT), SLOT);
    await withApp(restored, async (app, press) => {
      await press("RETURN");
      expect(app.debugUiState.kind).toBe("memoryFull");
      expect(restored.memory).toEqual(game.memory);
    });
  });

  test("in whatever room a loaded run stands in without a fight", () => {
    const game = slotGame(waitingMemory());
    game.state.combat = null;
    game.state.currentRoomId = game.connectedRoomChoices()[0]!.id;
    saveRun(game);
    const restored = gameFromSave(loadSave(SLOT), SLOT);
    expect(nextUiState(restored, { kind: "room" })).toEqual({ kind: "memoryFull" });
  });

  test("after a restored ordinary fight, before the camp offer", async () => {
    const game = slotGame(waitingMemory());
    game.state.inventory[CAMP_KIT_ITEM_ID] = 1;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "combat";
    room.cleared = false;
    const monster = spawnMonster("skeleton-guard", 1, { tier: "normal" });
    monster.hp = 1;
    monster.attack = 0;
    game.ctx.monsters.push(monster);
    room.monsterIds = [monster.id];
    game.state.combat = startCombat(room.id, [monster.id], game.ctx, true);
    saveRun(game);
    const restored = gameFromSave(loadSave(SLOT), SLOT);
    const attacker = restored.state.party[0]!;
    restored.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: monster.id }]);
    restored.resolve();
    expect(restored.state.combat?.outcome).toBe("victory");
    await withApp(restored, async (app, press) => {
      await press("RETURN");
      if (app.debugUiState.kind === "roomReward") await press("RETURN");
      expect(app.debugUiState.kind).toBe("memoryFull");
      await press("2");
      expect(app.debugUiState.kind).toBe("campPrompt");
    });
  });

  test("on floor 1 of the next run, before the entry fight", async () => {
    const game = atTheEntrance(waitingMemory());
    expect(getRoom(game.state.floor, game.state.currentRoomId).monsterIds.length).toBeGreaterThan(0);
    expect(game.state.combat).toBeNull();
    expect(game.state.pendingEntry).toBe(true);
    await withApp(game, async (app, press) => {
      expect(app.debugUiState.kind).toBe("memoryFull");
      await press("2");
      expect(game.state.pendingEntry).toBe(false);
      expect(game.state.combat).not.toBeNull();
      expect(app.debugUiState.kind).toBe("pickAction");
    });
  });

  test("settling by a merge on floor 1 starts the held entry fight", async () => {
    const game = atTheEntrance({ ...waitingMemory(), stardust: firstMergeCost(commons[0]!) });
    await withApp(game, async (app, press) => {
      expect(app.debugUiState.kind).toBe("memoryFull");
      await press("2");
      expect(game.memory.held[commons[0]!]!.level).toBe(1);
      expect(game.state.pendingEntry).toBe(false);
      expect(game.state.combat).not.toBeNull();
      expect(app.debugUiState.kind).toBe("pickAction");
    });
  });

  test("an unread intro still holds the entry fight after the choice", () => {
    const game = atTheEntrance(waitingMemory(), false);
    expect(game.settleWaitingAbility(null)).toBeNull();
    expect(game.state.combat).toBeNull();
    game.dismissMemoryIntro();
    expect(game.state.combat).not.toBeNull();
  });

  test("reading the intro does not start the fight while an ability waits", () => {
    const game = atTheEntrance(waitingMemory(), false);
    game.dismissMemoryIntro();
    expect(game.state.combat).toBeNull();
    expect(game.settleWaitingAbility(null)).toBeNull();
    expect(game.state.combat).not.toBeNull();
  });

  test("settling mid-run does not restart the current room", () => {
    const game = slotGame(waitingMemory());
    game.state.combat = null;
    expect(game.settleWaitingAbility(null)).toBeNull();
    expect(game.state.combat).toBeNull();
    expect(game.settleWaitingAbility(null)).not.toBeNull();
  });
});

describe("a run saved while its entry was held", () => {
  const reload = () => gameFromSave(loadSave(SLOT), SLOT);

  test("starts the fight once the profile says the intro was read", () => {
    saveRun(atTheEntrance({ ...emptyMemory() }, false));
    saveProfile(SLOT, { ...loadProfile(SLOT), memoryIntroShown: true });

    const restored = reload();

    expect(restored.state.pendingEntry).toBe(false);
    expect(restored.state.combat).not.toBeNull();
  });

  test("starts the fight once the profile says the ability was settled", () => {
    saveRun(atTheEntrance(waitingMemory()));
    saveProfile(SLOT, { ...loadProfile(SLOT), memory: { ...emptyMemory(), held: fullHeld() } });

    const restored = reload();

    expect(restored.state.pendingEntry).toBe(false);
    expect(restored.state.combat).not.toBeNull();
  });

  test("stays held while the ability still waits", () => {
    saveRun(atTheEntrance(waitingMemory()));

    const restored = reload();

    expect(restored.state.pendingEntry).toBe(true);
    expect(restored.state.combat).toBeNull();
  });
});
