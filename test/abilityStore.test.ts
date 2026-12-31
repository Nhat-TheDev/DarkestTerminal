import { describe, expect, test } from "bun:test";
import type { StyledText } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { ABILITIES, formatAbilityEffect, getAbility, getAbilityAtLevel, MAX_ABILITY_LEVEL, nextUnlock, unlockEffects } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { getRoom } from "../src/engine/dungeon";
import { Game } from "../src/engine/game";
import { changeCost, emptyMemory, heldAbilityIds, letGoReturn, mergeCost } from "../src/engine/memory";
import { clearSlot } from "../src/engine/save";
import type { AbilityEffect, AbilityLevelEntry, AbilityMemory, Id } from "../src/types";
import { App } from "../src/ui/app";
import { PAGE_SIZE } from "../src/ui/pagination";
import { renderMain } from "../src/ui/screens/abilityStore";
import { EFFECT_INDENT } from "../src/ui/screens/memory";
import { t } from "../src/data/strings";
import { colorChunk, PALETTE } from "../src/ui/theme";
import { withAbility } from "./helpers";

const RARE = "bloodletting";

/** A run standing at the rest stop, its Memory holding `held`. */
function atStop(held: AbilityMemory["held"], stardust = 0, carried: Id | null = null, slot?: string): Game {
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, slot);
  const { state } = game;
  state.combat = null;
  getRoom(state.floor, state.currentRoomId).type = "boss";
  state.party[0]!.equippedAbilityId = carried;
  state.party[0]!.equippedAbilityLevel = carried ? held[carried]!.level : 0;
  game.memory = { ...emptyMemory(), held, stardust };
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "rest", forgeEligible: false };
  return game;
}

/** One rare with `spares`, among enough commons that one may be let go. */
function crowd(level: number, spares: number): AbilityMemory["held"] {
  const commons = ABILITIES.filter((a) => a.rarity === "common").slice(0, BALANCE.party.size);
  return { ...Object.fromEntries(commons.map((a) => [a.id, { level: 0, spares: 0 }])), [RARE]: { level, spares } };
}

const holding = (count: number) => Object.fromEntries(ABILITIES.slice(0, count).map((a) => [a.id, { level: 0, spares: 0 }]));

async function withApp(game: Game, body: (app: App, press: (...keys: string[]) => Promise<string>) => Promise<void>): Promise<void> {
  const setup = await createTestRenderer({ width: 150, height: 45 });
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

/** Opens the ability list from the rest stop's menu, then presses `keys`. */
const openStore = (press: (...keys: string[]) => Promise<string>, ...keys: string[]) => press("2", ...keys);

const CHOICES = ["[1] Merge:", "[2] Let go of", "[3] Change to it"];

/** Every frame of one ability's screen: `→` until it changes nothing. */
async function pagesOf(press: (...keys: string[]) => Promise<string>, first: string): Promise<string[]> {
  const frames = [first];
  for (let frame = await press("ARROW_RIGHT"); frame !== frames.at(-1); frame = await press("ARROW_RIGHT")) frames.push(frame);
  return frames;
}

/** The list's row for `id`, as its digit among the held abilities. */
const digitOf = (game: Game, id: Id) => String(heldAbilityIds(game.memory).indexOf(id) + 1);
const rowsOf = (frame: string) => frame.match(/\[\d\] [^│]*?\((common|rare|unique|epic)\)[^│]*?(?=\s*│)/g) ?? [];
const plain = (screen: StyledText | string) => (typeof screen === "string" ? screen : screen.chunks.map((chunk) => chunk.text).join(""));
const abilityView = (game: Game, id: Id = RARE, page = 0) => plain(renderMain(game, { kind: "abilityDetail", abilityId: id }, page)).split("\n");
/** A long effect wraps under its label; this puts each back on one line. */
const unwrapped = (lines: string[]) => lines.join("\n").replace(/\n {6}/g, " ").split("\n");
const effectAt = (level: number) => formatAbilityEffect(getAbilityAtLevel(RARE, level));

describe("the ability list", () => {
  test("lists every held ability and marks the ones ready to merge", async () => {
    const held = crowd(2, 3);
    const game = atStop(held, mergeCost({ ...emptyMemory(), held }, RARE)!);

    const lines = plain(renderMain(game, { kind: "abilityStore" }, 0)).split("\n");

    expect(lines[0]).toBe(`MEMORY   ${BALANCE.party.size + 4}/${BALANCE.abilities.capacity}   ✦Stardust ${game.memory.stardust}`);
    expect(lines.slice(2)).toEqual(heldAbilityIds(game.memory).map((id, i) =>
      id === RARE
        ? `  [${i + 1}] ${getAbility(id).name} +2 (rare)   3 spare   ready to merge`
        : `  [${i + 1}] ${getAbility(id).name} (common)`));
    await withApp(game, async (app, press) => {
      expect(await openStore(press)).toContain(`[1-${BALANCE.party.size + 1}] Choose   [Enter] Back`);
      expect(app.debugUiState.kind).toBe("abilityStore");
    });
  });

  test("a spare that cannot be paid for is not marked", () => {
    const game = atStop(crowd(0, 1));
    expect(plain(renderMain(game, { kind: "abilityStore" }, 0))).not.toContain("ready to merge");
  });

  test("Enter goes back to the rest stop's menu", async () => {
    await withApp(atStop(crowd(0, 1)), async (app, press) => {
      await openStore(press, "RETURN");
      expect(app.debugUiState.kind).toBe("restStop");
    });
  });

  test("an empty Memory can still be left", async () => {
    await withApp(atStop({}), async (app, press) => {
      const frame = await openStore(press);
      expect(frame).toContain("[Enter] Back");
      expect(frame).not.toContain("Choose");
      await press("RETURN");
      expect(app.debugUiState.kind).toBe("restStop");
    });
  });

  test("names who carries an ability", () => {
    const game = atStop(crowd(2, 3), 999, RARE);
    const hero = game.state.party[0]!.name;
    expect(plain(renderMain(game, { kind: "abilityStore" }, 0))).toContain(`${getAbility(RARE).name} +2 (rare)   3 spare   ${hero}   ready to merge`);
  });

  test("page 2 digits act on page 2, and letting go of its only row shows page 1", async () => {
    const game = atStop(holding(PAGE_SIZE + 1));
    const last = heldAbilityIds(game.memory)[PAGE_SIZE]!;
    await withApp(game, async (app, press) => {
      expect(await openStore(press, "ARROW_RIGHT")).toContain("(Page 2/2)");
      await press("1");
      expect(app.debugUiState).toEqual({ kind: "abilityDetail", abilityId: last });
      await press("2", "2");
      expect(app.debugUiState.kind).toBe("abilityStore");
      expect(game.memory.held[last]).toBeUndefined();
      const frame = await press();
      expect(rowsOf(frame)).toHaveLength(PAGE_SIZE);
      expect(frame).not.toContain("(Page");
    });
  });

  test("fits 150x45 with every ability held", async () => {
    const held = Object.fromEntries(ABILITIES.map((a) => [a.id, { level: MAX_ABILITY_LEVEL - 1, spares: 12 }]));
    const game = atStop(held, 999);
    await withApp(game, async (_app, press) => {
      await openStore(press);
      const seen: string[] = [];
      for (let page = 0; page * PAGE_SIZE < ABILITIES.length; page++) {
        const frame = await press(...(page > 0 ? ["ARROW_RIGHT"] : []));
        expect(frame).toContain(`(Page ${page + 1}/`);
        seen.push(...rowsOf(frame));
      }
      expect(seen).toHaveLength(ABILITIES.length);
      for (const row of seen) expect(row).toEndWith("12 spare   ready to merge");
    });
  });

  test("every ability's own screen fits 150x45 with all three choices in view", async () => {
    const held = Object.fromEntries(ABILITIES.map((a) => [a.id, { level: MAX_ABILITY_LEVEL - 1, spares: 12 }]));
    const game = atStop(held, 999);
    await withApp(game, async (_app, press) => {
      await openStore(press);
      for (const [index, id] of heldAbilityIds(game.memory).entries()) {
        const turns = Array<string>(Math.floor(index / PAGE_SIZE)).fill("ARROW_RIGHT");
        for (const frame of await pagesOf(press, await press(...turns, String((index % PAGE_SIZE) + 1)))) {
          expect(frame, id).toContain("[1] Merge: 1 spare and");
          expect(frame, id).toContain("[2] Let go of 1 spare:");
          expect(frame, id).toContain("[3] Change to it:");
        }
        await press("RETURN");
      }
    });
  });

  test("letting a main copy go keeps the three choices in view on every page", async () => {
    for (const level of [0, 3, MAX_ABILITY_LEVEL]) {
      const game = atStop(Object.fromEntries(ABILITIES.map((a) => [a.id, { level, spares: 0 }])), 999);
      await withApp(game, async (_app, press) => {
        await openStore(press);
        for (const [index, id] of heldAbilityIds(game.memory).entries()) {
          const turns = Array<string>(Math.floor(index / PAGE_SIZE)).fill("ARROW_RIGHT");
          let frame = await press(...turns, String((index % PAGE_SIZE) + 1));
          for (let page = 0; ; page++) {
            const asked = await press("2");
            expect(asked, `${id} +${level}`).toContain(t("ui.confirmPending"));
            for (const choice of CHOICES) expect(asked, `${id} +${level}`).toContain(choice.replace(":", ""));
            expect(asked, id).not.toContain(t("ui.panelMainMoreBelow"));
            expect(asked, id).not.toContain(t("ui.panelMainMoreAbove"));
            await press("x");
            const next = await press("ARROW_RIGHT");
            if (next === frame) break;
            frame = next;
          }
          await press("RETURN");
        }
      });
    }
  }, 30_000);
});

describe("one ability at the rest stop", () => {
  test("shows what it does now and after a merge", () => {
    const held = crowd(2, 3);
    const memory = { ...emptyMemory(), held };
    const cost = mergeCost(memory, RARE)!;
    const lines = unwrapped(abilityView(atStop(held, cost)));

    expect(lines).toEqual([
      `${getAbility(RARE).name} +2 (rare)   3 spare`,
      "",
      `Now:  ${effectAt(2)}`,
      `+3:   ${effectAt(3)}`,
      "",
      `  [1] Merge: 1 spare and ${cost} Stardust`,
      `  [2] Let go of 1 spare: +${letGoReturn(memory, RARE)} Stardust`,
      cost < changeCost(memory, RARE)
        ? `  [3] Change to it: needs ${changeCost(memory, RARE)} Stardust (you have ${cost})`
        : `  [3] Change to it: ${changeCost(memory, RARE)} Stardust`,
    ]);
  });

  test("merging spends a spare and stays on the ability", async () => {
    const held = crowd(2, 3);
    const game = atStop(held, mergeCost({ ...emptyMemory(), held }, RARE)!);
    await withApp(game, async (app, press) => {
      await openStore(press, digitOf(game, RARE));
      expect(await press()).toContain("[1-3] Choose   [Enter] Back");
      await press("1");
      expect(app.debugUiState).toEqual({ kind: "abilityDetail", abilityId: RARE });
      expect(game.memory.held[RARE]).toEqual({ level: 3, spares: 2 });
      expect(game.memory.stardust).toBe(0);
      await press("RETURN");
      expect(app.debugUiState.kind).toBe("abilityStore");
    });
  });

  test("says what a merge needs when Stardust is short, and the key changes nothing", async () => {
    const game = atStop(crowd(2, 1));
    const cost = mergeCost(game.memory, RARE)!;
    const before = structuredClone(game.memory);
    expect(abilityView(game)).toContain(`  [1] Merge: needs ${cost} Stardust (you have 0)`);
    await withApp(game, async (_app, press) => {
      await openStore(press, digitOf(game, RARE), "1");
      expect(await press()).toContain("Not enough Stardust.");
      expect(game.memory).toEqual(before);
    });
  });

  test("with no spare, merging is refused and letting go names the copy itself", () => {
    const game = atStop(crowd(2, 0));
    const lines = abilityView(game);
    expect(lines).toContain("  [1] Merge — No spare to merge.");
    expect(lines).toContain(`  [2] Let go of it: +${letGoReturn(game.memory, RARE)} Stardust`);
  });

  test("at the top level there is no next effect", () => {
    const lines = unwrapped(abilityView(atStop(crowd(MAX_ABILITY_LEVEL, 0), 0, RARE)));
    expect(lines).toEqual([
      `${getAbility(RARE).name} +${MAX_ABILITY_LEVEL} (rare)`,
      "",
      `Now:  ${effectAt(MAX_ABILITY_LEVEL)}`,
      "",
      "  [1] Merge — Fully upgraded.",
      "  [2] Let go — A hero is carrying it.",
      "  [3] Change to it — Knight carries it.",
    ]);
  });

  test("the last different abilities cannot be let go", async () => {
    const game = atStop(holding(BALANCE.party.size));
    const before = structuredClone(game.memory);
    const [first] = heldAbilityIds(game.memory);
    expect(abilityView(game, first!)).toContain(`  [2] Let go — Memory must keep ${BALANCE.party.size} different abilities.`);
    await withApp(game, async (_app, press) => {
      await openStore(press, "1", "2", "2");
      expect(game.memory).toEqual(before);
    });
  });

  test("letting go of a spare takes one press", async () => {
    const game = atStop(crowd(0, 2));
    const back = letGoReturn(game.memory, RARE);
    await withApp(game, async (app, press) => {
      await openStore(press, digitOf(game, RARE), "2");
      expect(game.memory.held[RARE]).toEqual({ level: 0, spares: 1 });
      expect(game.memory.stardust).toBe(back);
      expect(app.debugUiState.kind).toBe("abilityDetail");
    });
  });

  test("letting go of the main copy asks for the key twice", async () => {
    const game = atStop(crowd(2, 0));
    const back = letGoReturn(game.memory, RARE);
    await withApp(game, async (app, press) => {
      const frame = await openStore(press, digitOf(game, RARE), "2");
      expect(frame).toContain("[2] Confirm");
      expect(game.memory.held[RARE]).toBeDefined();
      await press("2");
      expect(game.memory.held[RARE]).toBeUndefined();
      expect(game.memory.stardust).toBe(back);
      expect(app.debugUiState.kind).toBe("abilityStore");
    });
  });
});

describe("changing the ability a hero carries", () => {
  const SPARE = ABILITIES.filter((a) => a.rarity === "common")[0]!.id;

  test("shows what each hero puts down and returns to the list", async () => {
    const slot = "slot2";
    const held = crowd(2, 0);
    const cost = changeCost({ ...emptyMemory(), held }, RARE);
    const game = atStop(held, cost, SPARE, slot);
    const [knight, mage, rogue, acolyte] = game.state.party;
    rogue!.isAlive = false;
    try {
      expect(abilityView(game)).toContain(`  [3] Change to it: ${cost} Stardust`);
      await withApp(game, async (app, press) => {
        const frame = await openStore(press, digitOf(game, RARE), "3");
        expect(app.debugUiState).toEqual({ kind: "abilityHero", abilityId: RARE });
        expect(frame).toContain("[1-3] Choose   [Enter] Back");
        expect(plain(renderMain(game, { kind: "abilityHero", abilityId: RARE }, 0)).split("\n")).toEqual([
          `Who takes ${getAbility(RARE).name} +2?   ${cost} Stardust`,
          `  [1] ${knight!.name}   puts down ${getAbility(SPARE).name}`,
          `  [2] ${mage!.name}   carries nothing`,
          `  [3] ${acolyte!.name}   carries nothing`,
        ]);
        await press("2");
        expect(app.debugUiState.kind).toBe("abilityStore");
        expect(mage!.equippedAbilityId).toBe(RARE);
        expect(game.memory.stardust).toBe(0);
      });
    } finally {
      clearSlot(slot);
    }
  });

  test("Enter goes back from the hero list to the ability", async () => {
    const game = atStop(crowd(2, 0), 999);
    await withApp(game, async (app, press) => {
      await openStore(press, digitOf(game, RARE), "3", "RETURN");
      expect(app.debugUiState).toEqual({ kind: "abilityDetail", abilityId: RARE });
    });
  });

  test("a carried ability says who carries it, a fallen hero too", async () => {
    const game = atStop(crowd(2, 0), 999, RARE);
    const [knight] = game.state.party;
    knight!.isAlive = false;
    expect(abilityView(game)).toContain(`  [3] Change to it — ${knight!.name} carries it.`);
    await withApp(game, async (app, press) => {
      await openStore(press, digitOf(game, RARE), "3");
      expect(app.debugUiState.kind).toBe("abilityDetail");
      expect(app.debugRoomLog.at(-1)!.text).toBe("A hero is carrying it.");
    });
  });

  test("a change short of Stardust says what it needs", async () => {
    const held = crowd(2, 0);
    const cost = changeCost({ ...emptyMemory(), held }, RARE);
    const game = atStop(held, cost - 1);
    expect(abilityView(game)).toContain(`  [3] Change to it: needs ${cost} Stardust (you have ${cost - 1})`);
    await withApp(game, async (app, press) => {
      await openStore(press, digitOf(game, RARE), "3");
      expect(app.debugUiState.kind).toBe("abilityDetail");
      expect(app.debugRoomLog.at(-1)!.text).toBe("Not enough Stardust.");
    });
  });
});

describe("the next unlock on an ability", () => {
  const first: AbilityEffect = { kind: "statusOnHitTaken", statusEffectId: "braced", durationTurns: 1 };
  const third: AbilityEffect = { kind: "turnStartHeal", percent: 2 };
  const fifth: AbilityEffect = { kind: "healingBonus", percent: 15 };
  const levels: AbilityLevelEntry[] = [
    { effects: { "0": { durationTurns: 2 } } },
    { effects: {} },
    { adds: [third] },
    { effects: {} },
    { adds: [fifth] },
  ];

  /** The lines under the "now" and "next" effects for an ability at `level`, unwrapped. */
  function underNext(id: Id, level: number): string {
    const lines = abilityView(atStop({ [id]: { level, spares: 0 } }), id);
    const next = lines.findIndex((line) => line.startsWith(`+${level + 1}:`));
    if (next < 0) return "";
    let end = next + 1;
    while (lines[end]!.startsWith(EFFECT_INDENT)) end++;
    return lines.slice(end, lines.indexOf("", end)).map((line) => line.trim()).join(" ");
  }
  const unlockLine = (id: Id, level: 3 | 5, effects: AbilityEffect[]) =>
    t("ui.mergeUnlock", { level, effect: formatAbilityEffect({ ...getAbility(id), effects }) });

  test("is named at +0, +1 and +3, and nothing is at +5 or right before it", () => {
    withAbility([first], (id) => {
      for (const level of [0, 1]) expect(underNext(id, level)).toBe(unlockLine(id, 3, [third]));
      expect(underNext(id, 3)).toBe(unlockLine(id, 5, [fifth]));
      for (const level of [2, 4, MAX_ABILITY_LEVEL]) expect(underNext(id, level), `+${level}`).toBe("");
      expect(abilityView(atStop({ [id]: { level: MAX_ABILITY_LEVEL, spares: 0 } }), id).join("\n")).not.toContain("At +");
    }, levels);
  });

  test("shows a duration the unlock changes, at the numbers it has there", () => {
    const longer: AbilityLevelEntry[] = [{ effects: {} }, { effects: {} }, { adds: [third] }, { effects: {} }, { effects: { "0": { durationTurns: 99 } } }];
    withAbility([first], (id) => {
      expect(underNext(id, 3)).toBe(unlockLine(id, 5, [{ ...first, durationTurns: 99 }]));
    }, longer);
  });

  test("is dimmer than the lines above it", () => {
    withAbility([first], (id) => {
      const screen = renderMain(atStop({ [id]: { level: 0, spares: 0 } }), { kind: "abilityDetail", abilityId: id }, 0) as StyledText;
      const chunkOf = (start: string) => screen.chunks.find((chunk) => chunk.text.startsWith(start))!;
      expect(chunkOf("At +3:").fg).toEqual(colorChunk("", PALETTE.dim).fg);
      for (const start of ["Now:", "+1:"]) expect(chunkOf(start).fg).toBeUndefined();
    }, levels);
  });

  test("wraps under its own text", () => {
    const long: AbilityLevelEntry[] = [{ effects: { "0": { durationTurns: 2 } } }, { effects: {} }, { adds: [third, fifth, third] }, { effects: {} }, { adds: [fifth] }];
    withAbility([first], (id) => {
      const lines = abilityView(atStop({ [id]: { level: 0, spares: 0 } }), id);
      const start = lines.findIndex((line) => line.startsWith("At +3: "));
      const wrapped = lines.slice(start + 1, lines.indexOf("", start));
      expect(wrapped.length).toBeGreaterThan(0);
      for (const line of wrapped) expect(line.length - line.trimStart().length).toBe("At +3: ".length);
    }, long);
  });

  test("says nothing for an ability without unlocks", () => {
    withAbility([first], (id) => expect(underNext(id, 0)).toBe(""));
  });

  test("shows each ability whole at 150x45, with every choice in view", async () => {
    for (const level of [0, 3, MAX_ABILITY_LEVEL]) {
      const game = atStop(Object.fromEntries(ABILITIES.map((a) => [a.id, { level, spares: 12 }])), 999);
      await withApp(game, async (_app, press) => {
        await openStore(press);
        for (const [index, id] of heldAbilityIds(game.memory).entries()) {
          const turns = Array<string>(Math.floor(index / PAGE_SIZE)).fill("ARROW_RIGHT");
          const frames = await pagesOf(press, await press(...turns, String((index % PAGE_SIZE) + 1)));
          let body = "";
          for (const [page, frame] of frames.entries()) {
            const lines = abilityView(game, id, page).filter((line) => line !== "");
            for (const line of lines) expect(frame, `${id} +${level}`).toContain(line);
            for (const choice of CHOICES.slice(2)) expect(frame, id).toContain(choice);
            expect(frame, id).not.toContain(t("ui.panelMainMoreBelow"));
            if (frames.length > 1) expect(frame, id).toContain(`(Page ${page + 1}/${frames.length})`);
            body += ` ${lines.join(" ")}`;
          }
          const words = body.replace(/\s+/g, " ");
          for (const shown of [level, Math.min(level + 1, MAX_ABILITY_LEVEL)]) {
            expect(words, `${id} +${level}`).toContain(formatAbilityEffect(getAbilityAtLevel(id, shown)));
          }
          const unlock = nextUnlock(id, level);
          if (unlock !== null && unlock !== level + 1) {
            expect(words, `${id} +${level}`).toContain(formatAbilityEffect({ ...getAbility(id), effects: unlockEffects(id, unlock) }));
          }
          await press("RETURN");
        }
      });
    }
  }, 30_000);
});
