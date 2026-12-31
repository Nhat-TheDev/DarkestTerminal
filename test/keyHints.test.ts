import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { STRINGS, t } from "../src/data/strings";
import { composeFooter, globalHints, withPageHint, digitRange, digitHint, HINT_GAP } from "../src/ui/keyHints";
import { MIN_TERMINAL_WIDTH } from "../src/ui/layout";
import type { UiState } from "../src/ui/state";
import { getRoom } from "../src/engine/dungeon";
import { renderFooter as renderRoomFooter } from "../src/ui/screens/room";

const FOOTER_KEYS = Object.keys(STRINGS).filter(
  (k) =>
    k.startsWith("ui.footer") ||
    k.startsWith("ui.hint") ||
    ["ui.detailFooter", "ui.saveMenuFooter", "ui.roomRewardFooter", "ui.characterInfoFooter", "mainMenu.chooseHint", "mainMenu.continueHint", "mainMenu.pressAnyKey", "partySelect.browseHint", "partySelect.undoHint", "partySelect.mainMenuHint", "partySelect.abilityHint", "partySelect.starterHint", "partySelect.abilityHintSkipOnly", "partySelect.abilityBackHint", "saveSelect.hint", "saveSelect.confirmHint"].includes(k)
);

describe("key-hint grammar (R2/R3)", () => {
  test("covers every footer string in the catalog", () => {
    expect(FOOTER_KEYS.length).toBeGreaterThan(20);
  });

  for (const key of FOOTER_KEYS) {
    test(`${key} follows the footer grammar`, () => {
      const value = STRINGS[key]!;
      if (value === "") return; // a screen may contribute nothing but the globals

      expect(value).not.toContain("Press ");
      expect(value.endsWith(".")).toBe(false);
      expect(value).toBe(value.trim());

      // `{{keys}}` is the digit-range placeholder each screen fills in from its own option count.
      for (const hint of value.replace("{{keys}}", "1-4").split(HINT_GAP)) {
        expect(hint).toMatch(/^\[[^\]]+\] [^\[\]]+$/);
      }

      for (const bracket of value.match(/\[[^\]]+\]/g) ?? []) {
        if (bracket === "[←/→]" || bracket === "[{{keys}}]") continue;
        expect(bracket).not.toContain("/");
      }

      // A hard-coded [1-9] would advertise digits most screens never accept.
      expect(value).not.toContain("[1-9]");
    });
  }

  test("no key hint leaks into a body string", () => {
    const bodyKeyHints = Object.entries(STRINGS).filter(
      ([k, v]) => !FOOTER_KEYS.includes(k) && /^Press \[/.test(v)
    );
    expect(bodyKeyHints).toEqual([]);
  });
});

describe("rest footer", () => {
  test("offers [1-3] without the runner, [1-4] with it, and only Leave and Trade once rested", () => {
    const game = new Game(1);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "rest";
    expect(renderRoomFooter({ kind: "rest" }, game)).toBe("[1-3] Choose   [Enter] Leave");
    game.state.restRunner = { roomId: room.id, noticeShown: true, noticeVariant: 0, offers: [], refreshCount: 0 };
    expect(renderRoomFooter({ kind: "rest" }, game)).toBe("[1-4] Choose   [Enter] Leave");
    room.rested = true;
    expect(renderRoomFooter({ kind: "rest" }, game)).toBe("[4] Trade   [Enter] Leave");
    game.state.restRunner = null;
    expect(renderRoomFooter({ kind: "rest" }, game)).toBe("[Enter] Leave");
  });
});

describe("global hints (R5)", () => {
  test("Memory is never offered on screens that cannot open it", () => {
    for (const kind of ["gameover", "gatekeeper", "memoryIntro", "memory", "fullLog", "abilityStore", "abilityDetail", "abilityHero"] as const) expect(globalHints(kind), kind).not.toContain("[m]");
  });

  test("the rest stop offers party info and Memory", () => {
    expect(globalHints("restStop", true, true, true)).toBe("[b] Party   [m] Memory   [j] Journal   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
  });

  test("every rest stop footer fits the smallest terminal", () => {
    const fullest: [UiState["kind"], string, boolean][] = [
      ["restStop", digitHint("ui.footerRestStop", 2), false],
      ["exchangeArtifact", digitHint("ui.footerRestPick", 9), true],
      ["exchangeHero", digitHint("ui.footerRestPick", 3), false],
      ["exchangeReturn", digitHint("ui.footerRestPick", 4), false],
      ["abilityStore", digitHint("ui.footerRestPick", 9), true],
      ["abilityDetail", digitHint("ui.footerRestPick", 3), false],
      ["abilityHero", digitHint("ui.footerRestPick", 4), false],
    ];
    for (const [kind, contextual, paged] of fullest) {
      const footer = composeFooter(contextual, kind, paged, true, true, true);
      expect(footer).toContain("[Enter] ");
      expect({ kind, length: footer.length }).toEqual({ kind, length: Math.min(footer.length, MIN_TERMINAL_WIDTH) });
    }
  });

  test("the skill detail screen leaves [m] out and keeps the journal", () => {
    expect(globalHints("skillDetail", true, true, true)).toBe("[b] Party   [j] Journal   [p] Map   [v] Monsters   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
  });

  test("room offers party info, the map, saving and quicksaving", () => {
    expect(globalHints("room")).toBe("[b] Party   [m] Memory   [p] Map   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
  });

  test("[v] is offered in a fight and at rest when there is something to show, never on the room screen", () => {
    expect(globalHints("pickAction", true, false, true)).toBe("[b] Party   [m] Memory   [p] Map   [v] Monsters   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
    expect(globalHints("rest", true, false, true)).toContain("[v] Monsters");
    expect(globalHints("pickAction")).not.toContain("[v]");
    expect(globalHints("room", true, false, true)).not.toContain("[v]");
  });

  test("the viewers offer each other, not themselves, and no party info", () => {
    expect(globalHints("floorMap", true, false, true)).toBe("[m] Memory   [v] Monsters   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
    expect(globalHints("monsterInfo", true, false, true)).toBe("[m] Memory   [p] Map   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
    expect(globalHints("bestiary", true, false, true)).toBe("[m] Memory   [p] Map   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
  });

  test("every screen offering [p] or [v] still fits its fullest footer on the smallest terminal", () => {
    const fullest: [UiState["kind"], string, boolean][] = [
      ["room", digitHint("ui.footerRoom", 3), false],
      ["rest", digitHint("ui.footerRest", 4), false],
      ["campPrompt", t("ui.footerCampPrompt"), false],
      ["pickAction", digitHint("ui.footerChooseAction", 2), false],
      ["pickSkill", digitHint("ui.footerChooseSkillEsc", 9), false],
      ["skillDetail", digitHint("ui.footerChooseBot", 9), false],
      ["pickForm", digitHint("ui.footerChooseShapeEsc", 9), false],
      ["pickItemInCombat", digitHint("ui.footerChooseItemEsc", 9), true],
      ["pickTarget", digitHint("ui.footerChooseTargetEsc", 9), false],
      ["roundResolved", t("ui.footerPressAnyKey"), false],
      ["floorMap", t("ui.footerBackOnly"), false],
      ["monsterInfo", digitHint("ui.footerMonsterInfo", 9), false],
      ["bestiary", digitHint("ui.footerBestiary", 9), true],
    ];
    for (const [kind, contextual, paged] of fullest) {
      const footer = composeFooter(contextual, kind, paged, true, true, true);
      expect({ kind, length: footer.length }).toEqual({ kind, length: Math.min(footer.length, MIN_TERMINAL_WIDTH) });
    }
    expect(composeFooter(digitHint("ui.footerRoom", 3), "room", false, true, true, true)).toContain("[p] Map");
  });

  test("the save menu hides [q], since [q] is what opened it", () => {
    expect(globalHints("saveMenu")).toBe("[m] Memory   [l] Log   [s] Quicksave   [Ctrl+C] Quit");
  });

  test("game over leaves only the quit key", () => {
    expect(globalHints("gameover")).toBe("[l] Log   [Ctrl+C] Quit");
  });

  test("the log screen offers only the quit key: nothing but Esc, ↑/↓ and Ctrl+C works inside it", () => {
    expect(globalHints("fullLog")).toBe("[Ctrl+C] Quit");
  });

  test("character info drops [b] — that screen is where [b] leads", () => {
    expect(globalHints("characterInfo")).toBe("[m] Memory   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
  });

  test("party info can be suppressed for a screen that swallows the key", () => {
    expect(globalHints("room", false, false, true)).toBe("[l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
  });
});

describe("page hint placement (R4)", () => {
  test("is spliced in before a trailing back hint, never after it", () => {
    expect(withPageHint("[1-9] Item   [Esc] Back", true)).toBe("[1-9] Item   [←/→] Page   [Esc] Back");
  });

  test("is appended when the screen has no back hint", () => {
    expect(withPageHint("[1-9] Choose", true)).toBe("[1-9] Choose   [←/→] Page");
  });

  test("is left out entirely on a single-page list", () => {
    expect(withPageHint("[1-9] Item   [Esc] Back", false)).toBe("[1-9] Item   [Esc] Back");
    expect(withPageHint("[Esc] Back", true)).toBe("[←/→] Page   [Esc] Back");
  });

  test("composeFooter divides the screen's hints from the global ones", () => {
    expect(composeFooter("[1-9] Action", "pickAction", false)).toBe("[1-9] Action   │   [b] Party   [m] Memory   [p] Map   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit");
  });

  test("a screen contributing no hints still renders the globals alone", () => {
    expect(composeFooter("", "gameover", false)).toBe("[l] Log   [Ctrl+C] Quit");
  });
});

describe("hints render into the footer, never into the body (R1)", () => {
  test("the room screen lists paths only — the [i]/[a] keys live in the footer", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
    const game = new Game(7);
    // Softens the opening ambush so the test reaches the room screen quickly.
    game.ctx.monsters.forEach((m) => (m.hp = 1));
    const app = new App(renderer, game);
    await renderOnce();

    let guard = 0;
    while (app.debugUiState.kind !== "room" && guard < 200) {
      guard++;
      const kind = app.debugUiState.kind;
      mockInput.pressKey(kind === "roundResolved" || kind === "combatOver" || kind === "skillDetail" || kind === "roomReward" ? "RETURN" : "1");
      await renderOnce();
    }
    expect(app.debugUiState.kind).toBe("room");

    const frame = captureCharFrame();
    expect(frame).toContain("Paths:");
    expect(frame).not.toContain("Press [i]");
    expect(frame).not.toContain("Press [a]");
    expect(frame).toMatch(/\[1(-\d)?\] Move {3}\[i\] Items {3}\[a\] Artifacts {3}│ {3}\[b\] Party/);
  }, 20000);
});

describe("digit ranges match the options actually on screen (R6)", () => {
  test("a single option is [1], never [1-1]", () => {
    expect(digitRange(1)).toBe("1");
  });

  test("several options span the real range", () => {
    expect(digitRange(4)).toBe("1-4");
  });

  test("no numbered option at all yields no range", () => {
    expect(digitRange(0)).toBeNull();
  });

  test("digitHint fills the placeholder rather than leaving it raw", () => {
    expect(digitHint("ui.footerRoom", 3)).toBe("[1-3] Move   [i] Items   [a] Artifacts");
  });

  test("digitHint falls back instead of printing an empty [] bracket", () => {
    expect(digitHint("ui.footerChooseArtifact", 0)).toBe("[Esc] Back");
  });
});

describe("footers resolve against a live game", () => {
  test("the room screen counts its actual exits, and combat its actual options", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
    const game = new Game(7);
    game.ctx.monsters.forEach((m) => (m.hp = 1));
    const app = new App(renderer, game);
    await renderOnce();

    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("pickAction");
    expect(captureCharFrame()).toContain("[1-2] Action");

    let guard = 0;
    while (app.debugUiState.kind !== "room" && guard < 200) {
      guard++;
      const kind = app.debugUiState.kind;
      mockInput.pressKey(kind === "roundResolved" || kind === "combatOver" || kind === "skillDetail" || kind === "roomReward" ? "RETURN" : "1");
      await renderOnce();
    }
    expect(app.debugUiState.kind).toBe("room");

    expect(app.debugGame.state.inventory).toBeDefined();
    const exits = app.debugGame.connectedRoomChoices().length;
    expect(exits).toBeLessThan(9);
    expect(captureCharFrame()).toContain(`[${exits === 1 ? "1" : `1-${exits}`}] Move`);
  }, 20000);

  test("no screen ever renders an unresolved template or an empty bracket", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
    const app = new App(renderer, new Game(7));
    try {
      let previous = "";
      for (let step = 0; step < 600 && app.debugUiState.kind !== "gameover"; step++) {
        await renderOnce();
        const frame = captureCharFrame();
        const kind = app.debugUiState.kind;
        if (kind === "rest" && frame === previous && !app.debugRevealActive) break;
        expect(frame).not.toContain("{{");
        expect(frame).not.toContain("[] ");
        previous = frame;
        mockInput.pressKey(kind === "roomReward" || kind === "skillDetail" ? "RETURN" : "1");
      }
    } finally {
      renderer.destroy();
    }
  }, 30000);
});

describe("room footer tracks what the room can actually do", () => {
  async function reachRoom(mockInput: { pressKey: (k: string) => void }, renderOnce: () => Promise<void>, app: App) {
    let guard = 0;
    while (app.debugUiState.kind !== "room" && guard < 200) {
      guard++;
      const kind = app.debugUiState.kind;
      mockInput.pressKey(kind === "roundResolved" || kind === "combatOver" || kind === "skillDetail" || kind === "roomReward" ? "RETURN" : "1");
      await renderOnce();
    }
    expect(app.debugUiState.kind).toBe("room");
  }

  test("[i] is dropped when the bag is empty, since the key does nothing then", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
    const game = new Game(7);
    game.ctx.monsters.forEach((m) => (m.hp = 1));
    const app = new App(renderer, game);
    await renderOnce();
    await reachRoom(mockInput, renderOnce, app);

    app.debugGame.state.inventory = {};
    mockInput.pressKey("9"); // an out-of-range path digit: repaints the screen without leaving the room
    await renderOnce();

    const frame = captureCharFrame();
    expect(frame).toContain("] Move   [a] Artifacts");
    expect(frame).not.toContain("[i] Items");
  }, 20000);

  test("[i] comes back once the party is carrying something", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
    const game = new Game(7);
    game.ctx.monsters.forEach((m) => (m.hp = 1));
    const app = new App(renderer, game);
    await renderOnce();
    await reachRoom(mockInput, renderOnce, app);

    app.debugGame.state.inventory = { "small-health-potion": 1 };
    mockInput.pressKey("9");
    await renderOnce();

    expect(captureCharFrame()).toContain("[i] Items   [a] Artifacts");
  }, 20000);
});
