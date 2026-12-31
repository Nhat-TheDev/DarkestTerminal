import { grantArtifact } from "../src/engine/party";
import { chatFaith } from "../src/engine/survival";
import { artifactFixtures, pickAnyAction, pinData } from "./helpers";
import { describe, test, expect, onTestFinished } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KeyEvent, RGBA, TextAttributes, type CapturedFrame, type StyledText } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { App, type RunExit } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { saveRun, loadSave, gameFromSave, listSlots, continuableSlots, clearSlot, SLOT_IDS } from "../src/engine/save";
import { getSkill, getEffectiveSkill, getClass } from "../src/data/classes";
import { ABILITIES, abilityName, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { loadProfile, saveProfile } from "../src/engine/profile";
import { addCopy } from "../src/engine/memory";
import type { Character, SkillDefinition, SkillEffect } from "../src/types";
import { getActorByRef, startCombat } from "../src/engine/combat";
import { getMonsterSkill, spawnMonster, getArchetype, GUARD_ROOM_ARCHETYPES, MONSTER_ARCHETYPES } from "../src/data/monsters";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import { wearOverlay, wearShape } from "../src/engine/forms";
import { connectedRooms, getRoom, enterRoom } from "../src/engine/dungeon";
import { getEvent } from "../src/data/events";
import { GATEKEEPER_EVENT_ID } from "../src/engine/events/gatekeeper";
import { ARTIFACTS } from "../src/data/artifacts";
import { showMainMenu } from "../src/ui/mainMenu";
import { showSlotSelect } from "../src/ui/saveSelect";
import { t } from "../src/data/strings";
import { renderFloorMap } from "../src/ui/floorMap";
import { CLASSES } from "../src/data/classes";
import { TORCH_SPRITES, TEMPLE_SPRITES } from "../src/ui/sprites";
import { EVENTS } from "../src/data/events";
import { renderMain as renderCombat, MONSTER_TARGET_SUFFIX, skillEffectLine, skillMechanicLines } from "../src/ui/screens/combat";
import { BALANCE } from "../src/data/balanceConfig";
import * as runnerScreen from "../src/ui/screens/runner";
import * as gatekeeperScreen from "../src/ui/screens/gatekeeper";
import * as artifactsScreen from "../src/ui/screens/artifacts";
import * as inventoryScreen from "../src/ui/screens/inventory";
import * as artifactDecisionScreen from "../src/ui/screens/artifactDecision";
import * as roomScreen from "../src/ui/screens/room";
import * as templeScreen from "../src/ui/screens/temple";
import * as choiceNarrationScreen from "../src/ui/screens/choiceNarration";
import { getReligion, RELIGIONS } from "../src/data/religions";
import { digitHint } from "../src/ui/keyHints";
import { withTempleChance } from "./setup";
import * as eventsScreen from "../src/ui/screens/events";
import * as campScreen from "../src/ui/screens/camp";
import * as campReflectionScreen from "../src/ui/screens/campReflection";
import { formatArtifactEffect, getArtifact } from "../src/data/artifacts";
import { TROPHY_ICON } from "../src/ui/state";
import { getStatusEffect } from "../src/data/statusEffects";
import { ITEMS, describeItemEffects, getItem } from "../src/data/items";
import { getSummonArchetype, getSummonCast, getSummonSkill } from "../src/data/summons";
import { UNIT_BLOCK_HEIGHT, BATTLEFIELD_CONTENT_WIDTH, PARTY_PANEL_WIDTH, SIDE_PANEL_WIDTH } from "../src/ui/layout";
import { PALETTE } from "../src/ui/theme";
import { SAVE_DIR } from "../src/engine/paths";
import { panelContentRows } from "../tools/random-play/checks";
import { getForm } from "../src/data/forms";
import { getBarterEntry } from "../src/data/barter";

pinData(
  [BALANCE.events, { gamblingDenPotMultiplier: 2 }],
  [BALANCE.reflection, { effectSizes: { faith: { large: 10, medium: 6, small: 3 }, fear: { medium: 10, small: 5 }, hp: { large: 0.2, medium: 0.1 }, mp: { medium: 0.1, small: 0.05 }, satiety: { medium: 10, small: 5 } } }],
  [BALANCE.rest, { pray: { faith: 20, fearRelief: 5 } }],
  [BALANCE.runner, { buybackDivisor: 5 }],
  [BALANCE.temple, { giveBlood: { matching: { faithGain: 18, hpCost: 0.5 } } }],
  [getBarterEntry("rat-tail"), { effects: { 0: { percent: 4 }, 1: { percent: 4 }, 2: { percent: 4 } } }],
  [getSkill("heal"), { ranks: { 0: { effects: { 0: { amount: 16, highFearHealBonus: { fullBonusAtFear: 70, maxBonusPercent: 40 }, offenseMultiplierPercent: 90 } } } } }],
  [getSkill("purify"), { ranks: { 0: { effects: { 2: { amount: 15, offenseMultiplierPercent: 100 } } } } }],
  [getSkill("throw-axe"), { ranks: { 1: { effects: { 0: { amount: 20, offenseMultiplierPercent: 110 } } } } }],
  [getSkill("volley-shot"), { ranks: { 0: { effects: { 0: { amount: 10, offenseMultiplierPercent: 60 } } } } }],
  [getSkill("ode-to-the-unbroken"), { ranks: { 0: { effects: { 0: { durationTurns: 2 } } } } }],
  [getClass("clockmaker").passiveSkill, { rankTokens: { upgradeCostsBySlot: { 5: 5 } } }],
  [getSkill("walking-engine"), { ranks: { 0: { effects: { 1: { amount: 15, offenseMultiplierPercent: 50 }, 2: { durationTurns: 2 } } }, 1: { effects: { 1: { amount: 20, offenseMultiplierPercent: 60 }, 2: { durationTurns: 2 } } }, 2: { effects: { 1: { amount: 25, offenseMultiplierPercent: 70 }, 2: { durationTurns: 2 } } } }, upgradeEffects: { 1: { amount: 30, offenseMultiplierPercent: 75 }, 2: { durationTurns: 2 } } }],
  [getForm("on-foot"), { statPercent: { attack: 100 } }],
  [getForm("brass-shell"), { statPercent: { attack: 115 } }],
  [getForm("brass-shell-ii"), { statPercent: { attack: 120 } }],
  [getForm("brass-shell-iii"), { statPercent: { attack: 125 } }],
  [getForm("brass-shell-iiii"), { statPercent: { attack: 130 } }],
  [getItem("small-health-potion"), { effects: { 0: { amount: 60 } } }],
  [getStatusEffect("stone-shell"), { shield: { percent: 250 } }],
  [getSummonCast("shadow-clone"), { maxActions: 2 }],
);

function prepareBossFinisher(game: Game) {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  room.type = "boss";
  const boss = spawnMonster("skeleton-guard", 1, { tier: "boss" });
  boss.hp = 1;
  game.ctx.monsters.push(boss);
  room.monsterIds = [boss.id];
  room.cleared = false;
  const combat = game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, true);
  // Leave the last command to the UI so the fight is still open when the screen mounts.
  for (const actor of game.livingCharactersNeedingAction().slice(0, -1)) {
    const action = pickAnyAction(game.ctx, combat, actor);
    expect(game.queue(actor, action.skillId, action.targets)).toBeNull();
  }
}

describe("headless UI smoke test", () => {
  test("Stardust alone still opens the screen", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 45 });
    const game = new Game(7);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "combat";
    const monster = spawnMonster("skeleton-guard", 1, { tier: "normal" });
    monster.hp = 1;
    monster.attack = 0;
    game.ctx.monsters.push(monster);
    room.monsterIds = [monster.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [monster.id], game.ctx, true);
    const attacker = game.state.party[0]!;
    game.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: monster.id }]);
    game.resolve();
    expect(game.state.combat?.outcome).toBe("victory");
    game.state.lastRoomDrops = { itemIds: [], artifactIds: [], abilityIds: [], stardust: 6 };
    const app = new App(renderer, game);
    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("roomReward");
    const frame = captureCharFrame();
    expect(frame).toContain("✦ Stardust +6");
    expect(frame).toContain("[Enter] Continue");
    expect(frame).not.toContain("[Esc] Back");
    renderer.destroy();
  });

  test("a boss kill's pending artifact decision surfaces before the floor advances", async () => {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 100, height: 40 });
    onTestFinished(() => renderer.destroy());
    const game = new Game(7);
    prepareBossFinisher(game);
    const app = new App(renderer, game, { autoReveal: false });

    let guard = 0;
    while (app.debugUiState.kind !== "artifactDecision" && guard < 80) {
      guard++;
      if (app.debugUiState.kind === "roomReward" || app.debugUiState.kind === "skillDetail") mockInput.pressKey("RETURN");
      else mockInput.pressKey("1");
    }
    await renderOnce();
    expect(app.debugUiState.kind).toBe("artifactDecision");
    expect(game.state.floor.depth).toBe(1); // the decision comes first

    mockInput.pressKey("1"); // Equip
    mockInput.pressKey("1"); // pick character 1

    expect(game.state.pendingArtifactDecision).toBeNull();
    expect(app.debugUiState.kind).toBe("campPrompt"); // after the decision, before the floor advances
    expect(game.state.floor.depth).toBe(1);

    mockInput.pressKey("RETURN"); // skip Camp
    await renderOnce();
    expect(app.debugUiState.kind).toBe("restStop");
    mockInput.pressKey("RETURN"); // leave the rest stop
    await renderOnce();

    expect(game.state.floor.depth).toBe(2);
  }, 20000);

  // The camp offer and the floor advance are held by the App, not the save, so a run reloaded
  // between the boss kill and the advance must pick the sequence back up from the cleared boss room.
  async function bossKilledThenReloadedAt(stopAt: "artifactDecision" | "campPrompt") {
    saveProfile("slot1", { ...loadProfile("slot1"), memoryIntroShown: true });
    let game = new Game(7, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, "slot1");
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "boss";
    const boss = spawnMonster("skeleton-guard", 1, { tier: "boss" });
    boss.hp = 1;
    game.ctx.monsters.push(boss);
    room.monsterIds = [boss.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [boss.id], game.ctx, true);
    let setup = await createTestRenderer({ width: 100, height: 40 });
    let app = new App(setup.renderer, game);
    await setup.renderOnce();

    for (let guard = 0; app.debugUiState.kind !== stopAt && guard < 40; guard++) {
      const kind = app.debugUiState.kind;
      setup.mockInput.pressKey(kind === "roomReward" || kind === "skillDetail" ? "RETURN" : "1");
      await setup.renderOnce();
    }
    expect(app.debugUiState.kind).toBe(stopAt);

    saveRun(game);
    game = gameFromSave(loadSave("slot1"), "slot1", 7);
    setup = await createTestRenderer({ width: 100, height: 40 });
    app = new App(setup.renderer, game);
    await setup.renderOnce();
    return { game, app, setup };
  }

  test("a run reloaded on a boss kill's artifact decision still offers Camp and advances the floor", async () => {
    const { game, app, setup } = await bossKilledThenReloadedAt("artifactDecision");
    expect(app.debugUiState.kind).toBe("artifactDecision");

    setup.mockInput.pressKey("2"); // Discard
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("campPrompt");
    expect(game.state.floor.depth).toBe(1);

    setup.mockInput.pressKey("RETURN"); // skip Camp
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("restStop");
    setup.mockInput.pressKey("RETURN"); // leave the rest stop
    await setup.renderOnce();
    expect(game.state.floor.depth).toBe(2);
    clearSlot("slot1");
  }, 20000);

  test("a run reloaded on the post-boss Camp offer is offered Camp again and then advances", async () => {
    const { game, app, setup } = await bossKilledThenReloadedAt("campPrompt");
    expect(app.debugUiState.kind).toBe("campPrompt");
    expect(game.state.floor.depth).toBe(1);

    setup.mockInput.pressKey("RETURN"); // skip Camp
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("restStop");
    setup.mockInput.pressKey("RETURN"); // leave the rest stop
    await setup.renderOnce();
    expect(game.state.floor.depth).toBe(2);
    clearSlot("slot1");
  }, 20000);

  test("the monster panel shows a shell bearer's shell: HP while intact, broken after the break", async () => {
    // A real archetype (the panel needs its sprite) given a shell for the length of the test.
    const spider = MONSTER_ARCHETYPES.find((a) => a.id === "giant-spider")!;
    spider.shell = { shieldStatusId: "stone-shell", brokenStatusId: "exposed-stone", breakStatusId: "stunned", breakDurationTurns: 1, reformAfterOwnTurns: 2 };
    try {
      const frameWith = async (hits: number) => {
        const { renderer, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
        const game = new Game(7);
        const room = getRoom(game.state.floor, game.state.currentRoomId);
        room.type = "boss";
        const boss = spawnMonster("giant-spider", 1, { tier: "boss" });
        boss.defense = 10;
        game.ctx.monsters.push(boss);
        room.monsterIds = [boss.id];
        room.cleared = false;
        game.state.combat = startCombat(room.id, [boss.id], game.ctx, true);
        for (let i = 0; i < hits; i++) resolveSkillEffect({ kind: "damage", amount: 10, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, game.state.party[0]!, boss, { log: [] });
        new App(renderer, game);
        await renderOnce();
        return captureCharFrame();
      };
      expect(await frameWith(0)).toContain("Shell 25/25 HP");
      expect(await frameWith(1)).toContain("Shell 15/25 HP");
      expect(await frameWith(2)).toContain("Shell 5/25 HP");
      const broken = await frameWith(3);
      expect(broken).toContain("Shell broken");
      expect(broken).not.toContain("/25 HP");
    } finally {
      delete spider.shell;
    }
  }, 20000);

  test("a target prompt with nothing in reach says so instead of showing an empty list", () => {
    const game = new Game(7);
    const actor = game.state.party[0]!;
    const skill = getSkill(actor.unlockedSkillIds.map(getSkill).find((s) => s.target === "singleEnemy")!.id);
    const out = renderCombat(game, { kind: "pickTarget", actorRef: { kind: "character", id: actor.id }, source: { kind: "skill", skill }, candidates: [] }) as unknown as {
      chunks: { text: string }[];
    };
    const text = out.chunks.map((c) => c.text).join("");
    expect(text).toContain(t("ui.noTargetReachable"));
  });

  test.each([1, 2])("a queued basic attack recovers MP only if it lands after %i initial Airborne turns", async (turnsRemaining) => {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const enemy = spawnMonster("dungeon-rat", 1);
    enemy.speed = 100;
    enemy.activeStatusEffects.push({ statusEffectId: "airborne", turnsRemaining });
    const initialHp = enemy.hp;
    game.ctx.monsters.push(enemy);
    room.type = "combat";
    room.monsterIds = [enemy.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
    const owner = game.state.party[0]!;
    owner.mp = 0;
    for (const member of game.state.party.slice(1)) { member.hp = 0; member.isAlive = false; }
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 150, height: 45 });
    try {
      new App(renderer, game, { autoReveal: false });
      await renderOnce();
      for (const key of ["1", "1", "RETURN"]) {
        mockInput.pressKey(key);
        await renderOnce();
      }
      expect(game.state.combat.roundNumber).toBe(2);
      if (turnsRemaining === 1) {
        expect(enemy.hp).toBeLessThan(initialHp);
        expect(owner.mp).toBe(Math.max(1, Math.round(owner.maxMp * BALANCE.combat.basicAttackMpPercent / 100)));
      } else {
        expect(enemy.hp).toBe(initialHp);
        expect(owner.mp).toBe(0);
      }
    } finally {
      renderer.destroy();
    }
  });

  test("merchant offer detail: cancel returns to list, buy purchases and closes", async () => {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 100, height: 40 });
    const game = new Game(7);
    game.state.combat = null;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "event";
    room.rolledEventId = "merchant";
    room.cleared = false;
    const artifactId = ARTIFACTS[0]!.id;
    game.state.activeEvent = { eventId: "merchant", offerArtifactIds: [artifactId] };
    game.state.coins = 9999;
    const app = new App(renderer, game);
    await renderOnce();

    expect(app.debugUiState.kind).toBe("eventArtifactShop");

    mockInput.pressKey("1"); // view the first offer's detail
    await renderOnce();
    let ui = app.debugUiState;
    if (ui.kind !== "eventArtifactShop") throw new Error(`expected eventArtifactShop, got ${ui.kind}`);
    expect(ui.viewingOfferIndex).toBe(0);

    mockInput.pressKey("2"); // cancel back to the offer list
    await renderOnce();
    ui = app.debugUiState;
    if (ui.kind !== "eventArtifactShop") throw new Error(`expected eventArtifactShop, got ${ui.kind}`);
    expect(ui.viewingOfferIndex).toBeNull();
    expect(game.state.coins).toBe(9999);
    expect(game.state.activeEvent).not.toBeNull();

    mockInput.pressKey("1"); // view again
    await renderOnce();
    mockInput.pressKey("1"); // buy
    await renderOnce();
    expect(game.state.coins).toBe(9999);
    expect(app.debugUiState.kind).toBe("eventArtifactShop");
    mockInput.pressKey("1"); // confirm
    await renderOnce();

    expect(game.state.coins).toBeLessThan(9999);
    expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe(artifactId);
    expect(app.debugUiState.kind).toBe("choiceNarration");
    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("artifactDecision");
  });

  test("q opens the save menu instead of quitting", async () => {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 80, height: 24 });
    const originalExit = process.exit;
    let exitCalled = false;
    process.exit = ((code?: number) => {
      exitCalled = true;
      throw new Error("__exit__");
    }) as typeof process.exit;
    try {
      const app = new App(renderer, new Game(1));
      await renderOnce();
      mockInput.pressKey("q");
      expect(app.debugUiState.kind).toBe("saveMenu");
      expect(exitCalled).toBe(false);
    } finally {
      process.exit = originalExit;
    }
  });

  test("ctrl+c quits the process", async () => {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 80, height: 24 });
    const originalExit = process.exit;
    let exitCode: number | undefined;
    process.exit = ((code?: number) => {
      exitCode = code;
      throw new Error("__exit__");
    }) as typeof process.exit;
    try {
      new App(renderer, new Game(1));
      await renderOnce();
      try {
        mockInput.pressCtrlC();
      } catch (e) {
        if (!(e instanceof Error) || e.message !== "__exit__") throw e;
      }
      expect(exitCode).toBe(0);
    } finally {
      process.exit = originalExit;
    }
  });
});

describe("key handler lifecycle", () => {
  test("the main menu leaves no keypress listener behind once the game is running", async () => {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 130, height: 45 });
    const press = async (key: string) => {
      mockInput.pressKey(key);
      await renderOnce();
    };
    const listeners = () => renderer.keyInput.listenerCount("keypress");

    const menu = showMainMenu(renderer);
    await renderOnce();
    await press("x"); // title screen -> the New/Continue choice
    await press("1"); // choose New
    expect(await menu).toBe("new");

    const classIds = CLASSES.slice(0, 4).map((c) => c.id);
    new App(renderer, new Game(7, classIds));
    await renderOnce();

    // `.once("keypress", ...)` never removes itself under InternalKeyHandler.emit, so the menu would stack a handler per keypress.
    const settled = listeners();
    for (const key of ["b", "b", "1", "2", "b"]) await press(key);

    expect(listeners()).toBe(settled);
  });

  test("Esc out of the slot list draws the main menu without another keypress", async () => {
    const { renderer, mockInput, captureCharFrame } = await createTestRenderer({ width: 130, height: 45 });
    // No renderOnce() here: the bug only shows when the renderer schedules its own frames.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

    const slot = showSlotSelect(renderer, "new");
    await settle();
    mockInput.pressEscape();
    expect(await slot).toBeNull();

    void showMainMenu(renderer);
    await settle();
    expect(captureCharFrame()).toContain(t("mainMenu.tagline"));
  });

  test("New Game asks before overwriting a slot whose run ended", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 45 });
    clearSlot("slot3");
    saveProfile("slot3", { ...loadProfile("slot3"), runCount: 2 });
    const warning = t("saveSelect.overwriteWarningEnded", { slot: 3 });

    const slot = showSlotSelect(renderer, "new");
    await renderOnce();
    mockInput.pressKey("3");
    await renderOnce();
    expect(captureCharFrame()).toContain(warning);

    mockInput.pressEscape();
    // A lone Esc reaches the handler only once the parser stops waiting for an escape sequence.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await renderOnce();
    expect(captureCharFrame()).not.toContain(warning);

    mockInput.pressKey("3");
    await renderOnce();
    mockInput.pressKey("1");
    expect(await slot).toMatchObject({ id: "slot3", overwrite: true });
    clearSlot("slot3");
  });
});

describe("autosave", () => {
  async function fightInSlot(slotId: string) {
    const setup = await createTestRenderer({ width: 150, height: 45 });
    clearSlot(slotId);
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, slotId);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const monster = spawnMonster("skeleton-guard", 1, { tier: "boss" });
    game.ctx.monsters.push(monster);
    room.monsterIds = [monster.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [monster.id], game.ctx, true);
    const app = new App(setup.renderer, game);
    await setup.renderOnce();
    return { setup, game, app, path: join(SAVE_DIR, `${slotId}.json`) };
  }

  test("a key that leaves the run as it was writes nothing", async () => {
    const { setup, app, path } = await fightInSlot("slot2");
    setup.mockInput.pressKey("b");
    expect(app.debugUiState.kind).toBe("characterInfo");
    expect(existsSync(path)).toBe(false);
    clearSlot("slot2");
  });

  test("a key that changes the run writes it to the slot", async () => {
    const { setup, game, app, path } = await fightInSlot("slot2");
    for (let presses = 0; presses < 10 && game.state.combat!.queuedActions.length === 0; presses++) {
      setup.mockInput.pressKey(app.debugUiState.kind === "skillDetail" ? "RETURN" : "1");
      await setup.renderOnce();
    }
    expect(game.state.combat!.queuedActions.length).toBeGreaterThan(0);
    expect(existsSync(path)).toBe(true);
    expect(loadSave("slot2").state.combat?.queuedActions).toEqual(game.state.combat!.queuedActions);
    clearSlot("slot2");
  });
});

describe("game over", () => {
  async function defeatedRunInSlot() {
    const setup = await createTestRenderer({ width: 150, height: 45 });
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, "slot1");
    saveRun(game);
    game.state.combat = null;
    game.state.gameOver = "defeat";
    const exits: RunExit[] = [];
    const app = new App(setup.renderer, game, { onExit: (next) => exits.push(next) });
    await setup.renderOnce();
    return { setup, game, app, exits };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

  test("defeat clears the run but keeps the slot for the next run", async () => {
    const { game, app, setup } = await defeatedRunInSlot();
    expect(app.debugUiState.kind).toBe("gameover");
    expect(listSlots()[0]!.meta).toBeNull();
    expect(game.currentSaveSlot).toBe("slot1");
    const frame = setup.captureCharFrame();
    expect(frame).toContain("[n] New Run   [Esc] Main Menu");
    const lines = frame.split("\n");
    expect(lines.some((line) => line.includes("[n] New Run") && !line.includes("[Esc]"))).toBe(true);
    expect(lines.some((line) => line.includes("[Esc] Main Menu") && !line.includes("[n]"))).toBe(true);
  });

  test("[n] asks for a new run and [Esc] for the main menu; a stray [1] from the screen before does nothing", async () => {
    const first = await defeatedRunInSlot();
    first.setup.mockInput.pressKey("1");
    await tick();
    expect(first.exits).toEqual([]);
    expect(first.app.debugUiState.kind).toBe("gameover");
    first.setup.mockInput.pressKey("n");
    await tick();
    expect(first.exits).toEqual(["newRun"]);

    const second = await defeatedRunInSlot();
    second.setup.mockInput.pressEscape();
    await tick();
    await tick();
    expect(second.exits).toEqual(["menu"]);
  });

  test("a key pressed on the game over screen does not write the ended run back", async () => {
    const { setup } = await defeatedRunInSlot();
    setup.mockInput.pressKey("1");
    await tick();
    expect(listSlots()[0]!.meta).toBeNull();
    expect(existsSync(join(SAVE_DIR, "slot1.json"))).toBe(false);
  });

  test("a slot whose run ended before the next party was picked still shows in Continue", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 45 });
    clearSlot("slot5");
    saveProfile("slot5", { ...loadProfile("slot5"), runCount: 2 });
    const index = continuableSlots().findIndex((slot) => slot.id === "slot5");

    const menu = showMainMenu(renderer);
    await renderOnce();
    mockInput.pressKey("x");
    await renderOnce();
    mockInput.pressKey("2");
    expect(await menu).toBe("continue");

    const slot = showSlotSelect(renderer, "continue");
    await renderOnce();
    expect(captureCharFrame()).toContain(t("saveSelect.endedLine", { i: index + 1, slot: 5, run: 2 }).trim());
    mockInput.pressKey(String(index + 1));
    expect(await slot).toEqual({ id: "slot5", overwrite: false, hasRun: false });
  });

  test("a wipe records the run's play time and end for the slot list", async () => {
    const before = Date.now();
    const { game } = await defeatedRunInSlot();
    const lastRun = loadProfile("slot1").lastRun!;
    expect(lastRun.playTime).toBe(game.playTimeSec());
    expect(lastRun.endedAt).toBeGreaterThanOrEqual(before);
  });

  test("an ended slot reads as bright as a run, with its play time and end", async () => {
    const { renderer, renderOnce, captureCharFrame, captureSpans } = await createTestRenderer({ width: 130, height: 45 });
    SLOT_IDS.forEach(clearSlot);
    const endedAt = Date.UTC(2026, 9, 31, 12);
    saveProfile("slot2", { ...loadProfile("slot2"), runCount: 3, lastRun: { playTime: 3720, endedAt } });
    saveProfile("slot4", { ...loadProfile("slot4"), runCount: 1 });

    void showSlotSelect(renderer, "continue");
    await renderOnce();
    const frame = captureCharFrame();
    const timed = t("saveSelect.endedLineTime", { i: 1, slot: 2, run: 3, playTime: "1h 2m" }).trim();
    const plain = t("saveSelect.endedLine", { i: 2, slot: 4, run: 1 }).trim();
    expect(frame).toContain(timed);
    expect(frame).toContain(new Date(endedAt).toLocaleString());
    expect(frame).toContain(plain);

    const textColor = RGBA.fromHex(PALETTE.text);
    const spanWith = (text: string) => captureSpans().lines.flatMap((line) => line.spans).find((span) => span.text.includes(text))!;
    expect(spanWith(timed).fg).toEqual(textColor);
    expect(spanWith(plain).fg).toEqual(textColor);
    SLOT_IDS.forEach(clearSlot);
  });

  test("New Game names a save it can't load and asks before overwriting it", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 45 });
    SLOT_IDS.forEach(clearSlot);
    const path = join(SAVE_DIR, "slot3.json");
    saveProfile("slot3", { ...loadProfile("slot3"), runCount: 2, lastRun: { playTime: 3720, endedAt: Date.UTC(2026, 9, 31, 12) } });
    writeFileSync(path, "{");

    const slot = showSlotSelect(renderer, "new");
    await renderOnce();
    expect(captureCharFrame()).toContain(t("saveSelect.unreadableLine", { i: 3, slot: 3 }).trim());
    expect(captureCharFrame()).not.toContain("1h 2m");

    mockInput.pressKey("3");
    await renderOnce();
    expect(captureCharFrame()).toContain(t("saveSelect.confirmHint"));
    mockInput.pressEscape();
    await tick();
    await renderOnce();
    expect(captureCharFrame()).not.toContain(t("saveSelect.confirmHint"));
    expect(readFileSync(path, "utf8")).toBe("{");

    mockInput.pressKey("3");
    await renderOnce();
    mockInput.pressKey("1");
    expect(await slot).toEqual({ id: "slot3", overwrite: true, hasRun: true });
    SLOT_IDS.forEach(clearSlot);
  });
});

describe("character info screen", () => {
  test("shows which digit switches to which party member, and switches on that digit", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
    const classIds = CLASSES.slice(0, 4).map((c) => c.id);
    const app = new App(renderer, new Game(7, classIds));
    await renderOnce();
    mockInput.pressKey("RETURN"); // skip the ambush reveal
    await renderOnce();
    mockInput.pressKey("b");
    await renderOnce();

    const opened = captureCharFrame();
    expect(opened).toContain("[2] Mage");
    expect(opened).toContain("Knight (Level 1 Knight)");
    expect(opened).toContain("[1-4] Character");

    mockInput.pressKey("3");
    await renderOnce();
    expect(captureCharFrame()).toContain("Rogue (Level 1 Rogue)");
  });
});

describe("list paging", () => {
  test("right/left arrows turn the page of the item list instead of being taken by the log panel", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 47 });
    const game = new Game(1);
    for (const item of ITEMS) game.state.inventory[item.id] = 1;
    const app = new App(renderer, game);
    await renderOnce();
    expect(app.debugUiState.kind).toBe("pickAction");
    mockInput.pressKey("2");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("pickItemInCombat");
    const firstItemLine = () => captureCharFrame().split("\n").find((l) => l.includes("[1] "))!;
    const page1 = firstItemLine();

    mockInput.pressArrow("right");
    await renderOnce();
    expect(firstItemLine()).not.toBe(page1);

    mockInput.pressArrow("left");
    await renderOnce();
    expect(firstItemLine()).toBe(page1);
  });
});

describe("playtest fixes", () => {
  test("Twin Altars names each artifact in its Result and explains it in a * and ** note", () => {
    const game = new Game(1);
    forceTwinAltars(game);
    const out = eventsScreen.renderMain(game, { kind: "eventPairedOffer" });
    const text = typeof out === "string" ? out : out.chunks.map((c) => c.text).join("");
    for (const [i, id] of game.state.activeEvent!.offerArtifactIds.entries()) {
      const a = ARTIFACTS.find((x) => x.id === id)!;
      const marker = "*".repeat(i + 1);
      expect(text).toContain(`[${i + 1}] ${a.name} (${a.rarity})\n      Result: Receive ${a.name}; the other altar shatters ${marker}\n`);
      expect(text).toContain(`\n${marker} ${a.name} (${a.rarity}${a.isCursed ? ", cursed" : ""}): ${formatArtifactEffect(a)}\n${" ".repeat(marker.length + 1)}${a.description}`);
    }
  });

  test("the artifact list and the wearer/replace pickers advertise [Esc] Back", () => {
    const game = new Game(1);
    const c = game.state.party[0]!;
    c.equippedArtifacts = artifactFixtures(...ARTIFACTS.filter((a) => !a.isCursed).slice(0, 3).map((a) => a.id));
    expect(artifactsScreen.renderFooter({ kind: "artifactMenu" }, game)).toContain("[Esc] Back");
    grantArtifact(game.state, ARTIFACTS[5]!.id);
    expect(artifactDecisionScreen.renderFooter({ kind: "artifactDecisionPickCharacter" }, game)).toContain("[Esc] Back");
    expect(artifactDecisionScreen.renderFooter({ kind: "artifactDecisionPickReplace", characterId: c.id }, game)).toContain("[Esc] Back");
  });

  test("the Camp option reads its satiety from the balance config", () => {
    const game = new Game(1);
    const original = BALANCE.survival.campSatietyRestore;
    (BALANCE.survival as { campSatietyRestore: number }).campSatietyRestore = 17;
    try {
      expect(campScreen.renderMain(game, { kind: "campPrompt" })).toContain("restore 17 satiety");
    } finally {
      (BALANCE.survival as { campSatietyRestore: number }).campSatietyRestore = original;
    }
  });
});

describe("rest room options", () => {
  test("Eat and Talk read their numbers from the balance config", () => {
    const game = new Game(1);
    game.state.combat = null;
    const survival = BALANCE.survival as { eatDrinkRestoreFraction: number; eatDrinkSatietyRestore: number; chatRestoreFraction: number; chatFearRelief: number };
    const original = { ...survival };
    Object.assign(survival, { eatDrinkRestoreFraction: 0.25, eatDrinkSatietyRestore: 35, chatRestoreFraction: 0.15, chatFearRelief: 12 });
    try {
      const out = roomScreen.renderMain(game, { kind: "rest" });
      const text = typeof out === "string" ? out : out.chunks.map((c) => c.text).join("");
      expect(text).toContain("HP +25%   ·   MP +25%   ·   Satiety +35");
      expect(text).toContain("Fear −12   ·   HP +15%   ·   MP +15%");
    } finally {
      Object.assign(survival, original);
    }
  });
});

describe("rest room effect lines", () => {
  const renderRest = (game: Game): string => {
    const out = roomScreen.renderMain(game, { kind: "rest" });
    return typeof out === "string" ? out : out.chunks.map((c) => c.text).join("");
  };

  test("Pray shows Faith and Fear relief from the config", () => {
    const game = new Game(1);
    game.state.combat = null;
    expect(renderRest(game)).toContain("      Faith +20   ·   Fear −5\n");
  });

  test("Chat shows its Faith only when the party shares a religion", () => {
    const game = new Game(1);
    game.state.combat = null;
    const byReligion = new Map<string, string[]>();
    for (const c of CLASSES) byReligion.set(c.religionId, [...(byReligion.get(c.religionId) ?? []), c.id]);
    const groups = [...byReligion.values()];
    const pair = groups.find((g) => g.length >= 2)!;
    const singles = groups.filter((g) => g !== pair).map((g) => g[0]!);
    const party = game.state.party;
    party[0]!.classId = singles[0]!;
    party[1]!.classId = singles[1]!;
    for (const c of party.slice(2)) c.isAlive = false;
    const { chatFearRelief, chatRestoreFraction } = BALANCE.survival;
    const restored = Math.round(chatRestoreFraction * 100);
    const chat = `Fear −${chatFearRelief}   ·   HP +${restored}%   ·   MP +${restored}%`;
    expect(renderRest(game)).toContain(`${chat}\n`);
    party[0]!.classId = pair[0]!;
    party[1]!.classId = pair[1]!;
    expect(renderRest(game)).toContain(`${chat}   ·   Faith +${chatFaith(party)}\n`);
  });
});

function forceTwinAltars(game: Game): void {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  room.type = "event";
  room.rolledEventId = "twin-altars";
  game.state.activeEvent = { eventId: "twin-altars", offerArtifactIds: [ARTIFACTS[0]!.id, ARTIFACTS[1]!.id] };
}

describe("event choices show their Cost and Result", () => {
  const plain = (out: string | StyledText) => (typeof out === "string" ? out : out.chunks.map((c) => c.text).join(""));
  function eventGame(eventId: string): Game {
    const game = new Game(1);
    game.state.combat = null;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "event";
    room.rolledEventId = eventId;
    room.cleared = false;
    game.state.activeEvent = { eventId, offerArtifactIds: [] };
    return game;
  }

  test("the blood altar's cost and result sit under Pay, and Leave has neither", () => {
    const text = plain(eventsScreen.renderMain(eventGame("blood-altar"), { kind: "eventHpGamble", gamble: "hpGamble" }));
    expect(text).toContain(`  [1] Pay the price\n      Cost: ${BALANCE.events.bloodAltarHpPercent}% max HP from one member\n      Result: 1 random artifact\n  [2] Leave`);
    expect(text.trimEnd().endsWith("  [2] Leave")).toBe(true);
  });

  test("the gambling den shows the stake, the next pot and the jackpot", () => {
    const [first, second] = BALANCE.events.gamblingDenRounds;
    const game = eventGame("gambling-den");
    const pct = (chance: number) => Math.round(chance * 100);
    expect(plain(eventsScreen.renderMain(game, { kind: "eventCoinGamble" }))).toContain(
      `  [1] Play\n      Cost: ${first!.stake} coins\n      Result: ${pct(first!.winChance)}% to win a ${first!.stake * 2}-coin pot\n  [2] Leave`
    );
    game.state.activeEvent!.gambleState = { round: 1, pot: 40, maxRounds: 4 };
    expect(plain(eventsScreen.renderMain(game, { kind: "eventCoinGamble" }))).toContain(
      `  [1] Stop\n      Result: bank 40 coins\n  [2] Continue\n      Cost: the 40-coin pot\n      Result: ${pct(second!.winChance)}% to win a 80-coin pot`
    );
    const last = BALANCE.events.gamblingDenRounds.at(-1)!;
    game.state.activeEvent!.gambleState = { round: 3, pot: 160, maxRounds: 4 };
    expect(plain(eventsScreen.renderMain(game, { kind: "eventCoinGamble" }))).toContain(`Result: ${pct(last.winChance)}% to win ${last.jackpotArtifactCount} ${last.jackpotRarity} artifacts`);
  });

  test("a chest names what it gives, and a scene that gives nothing adds no line", () => {
    expect(plain(eventsScreen.renderMain(eventGame("open-chest"), { kind: "eventInstantReward" }))).toContain("  [1] Open it\n      Result: 1 random artifact");
    expect(plain(eventsScreen.renderMain(eventGame("waiting-supplies"), { kind: "eventInstantReward" }))).toContain(
      `Result: Receive ${getArtifact("travelers-ration").name}, ${getItem("exploration-kit").name} ×3 *\n\n* ${getArtifact("travelers-ration").name} (`
    );
    const nothing = plain(eventsScreen.renderMain(eventGame("the-delay"), { kind: "eventInstantReward" }));
    expect(nothing).not.toContain("Result:");
    expect(nothing).not.toContain("Cost:");
  });

  test("a choice list taller than the panel scrolls with Shift+arrows and says so", async () => {
    const { renderer, renderOnce, captureCharFrame, mockInput } = await createTestRenderer({ width: 150, height: 40 });
    const game = eventGame("merchant");
    game.state.activeEvent!.offerArtifactIds = ARTIFACTS.slice(0, 4).map((a) => a.id);
    new App(renderer, game);
    await renderOnce();
    let frame = captureCharFrame();
    expect(frame).toContain(t("ui.panelMainMoreBelow"));
    expect(frame).not.toContain("[r] Refresh offers");
    for (let i = 0; i < 10; i++) mockInput.pressArrow("down", { shift: true });
    await renderOnce();
    frame = captureCharFrame();
    expect(frame).toContain("[r] Refresh offers");
    expect(frame).toContain(t("ui.panelMainMoreAbove"));
    expect(frame).not.toContain(t("ui.panelMainMoreBelow"));
    renderer.destroy();
  });

  test("unaffordable event actions report the cost error before confirmation", async () => {
    for (const scenario of ["buy", "refresh", "gamble", "hermit"]) {
      const { renderer, renderOnce, captureCharFrame, mockInput } = await createTestRenderer({ width: 180, height: 70 });
      const game = eventGame(scenario === "gamble" ? "gambling-den" : scenario === "hermit" ? "wandering-hermit" : "merchant");
      game.state.coins = 0;
      game.state.activeEvent!.offerArtifactIds = [ARTIFACTS[0]!.id];
      if (scenario === "hermit") game.state.party[0]!.equippedArtifacts = artifactFixtures(ARTIFACTS[0]!.id);
      new App(renderer, game);
      try {
        await renderOnce();
        if (scenario === "buy" || scenario === "hermit") {
          mockInput.pressKey("1");
          await renderOnce();
        }
        mockInput.pressKey(scenario === "refresh" ? "r" : "1");
        await renderOnce();
        expect(captureCharFrame()).toContain(t("errors.notEnoughCoins"));
        expect(captureCharFrame()).not.toContain(t("ui.confirmPending").trim());
        expect(game.state.coins).toBe(0);
      } finally {
        renderer.destroy();
      }
    }
  });

  test("confirming a merchant refresh after scrolling keeps the highlighted action and confirmation footer visible", async () => {
    const { renderer, renderOnce, captureCharFrame, captureSpans, mockInput } = await createTestRenderer({ width: 150, height: 40 });
    const game = eventGame("merchant");
    game.state.activeEvent!.offerArtifactIds = ARTIFACTS.slice(0, 4).map((a) => a.id);
    game.state.coins = 1000;
    new App(renderer, game);
    try {
      await renderOnce();
      for (let i = 0; i < 10; i++) mockInput.pressArrow("down", { shift: true });
      await renderOnce();
      expect(captureCharFrame()).toContain(t("ui.panelMainMoreAbove"));

      mockInput.pressKey("r");
      await renderOnce();
      expect(captureCharFrame()).toContain(t("ui.footerConfirm", { key: "r" }));
      const refresh = captureSpans().lines.flatMap(line => line.spans).find(span => span.text.includes("[r] Refresh offers"))!;
      expect(refresh.fg).toEqual(RGBA.fromHex(PALETTE.title));
      expect(refresh.attributes & TextAttributes.BOLD).not.toBe(0);
      expect(game.state.coins).toBe(1000);

      mockInput.pressKey("r");
      await renderOnce();
      expect(game.state.coins).toBe(1000 - BALANCE.events.merchantRefreshCostCoins);
      expect(game.state.activeEvent!.refreshCount).toBe(1);
    } finally {
      renderer.destroy();
    }
  });

  test.each([
    ["merchant", "r", "[r] Refresh offers"],
    ["merchant", "ESCAPE", "[2] Leave empty-handed"],
    ["guardian-fight", "ESCAPE", "[2] Leave"],
  ])("pending %s %s highlights its action row", async (eventId, key, label) => {
    const { renderer, renderOnce, captureSpans, mockInput } = await createTestRenderer({ width: 180, height: 70 });
    const game = eventGame(eventId!);
    game.state.coins = 1000;
    game.state.activeEvent!.offerArtifactIds = [ARTIFACTS[0]!.id];
    new App(renderer, game);
    const row = () => captureSpans().lines.flatMap(line => line.spans).find(span => span.text.includes(label!))!;
    try {
      await renderOnce();
      expect(row().fg).toEqual(RGBA.fromHex(PALETTE.text));
      mockInput.pressKey(key!);
      await Bun.sleep(30);
      await renderOnce();
      expect(row().fg).toEqual(RGBA.fromHex(PALETTE.title));
      expect(row().attributes & TextAttributes.BOLD).not.toBe(0);
      mockInput.pressKey("x");
      await renderOnce();
      expect(row().fg).toEqual(RGBA.fromHex(PALETTE.text));
      expect(row().attributes & TextAttributes.BOLD).toBe(0);
    } finally { renderer.destroy(); }
  });

  test("the sacrifice list states its cost and result once, above one line per artifact", () => {
    const game = eventGame("sacrificial-circle");
    game.state.party[0]!.equippedArtifacts = artifactFixtures(ARTIFACTS[0]!.id);
    const text = plain(eventsScreen.renderMain(game, { kind: "eventArtifactSacrifice" }));
    expect(text).toContain(`Choose 1 artifact to sacrifice:\n      Cost: the chosen artifact\n      Result: 1 random artifact of equal or higher rarity\n  [1] ${ARTIFACTS[0]!.name} (${ARTIFACTS[0]!.rarity})\n  [2] Leave the ritual circle`);
  });

  test("the temple shows the cost and result of Give blood and Ask a boon, and nothing under Leave", () => {
    const game = withTempleChance(1, () => new Game(7));
    game.state.faith = 50;
    const text = plain(templeScreen.renderMain(game));
    const { matching, other } = BALANCE.temple.giveBlood;
    const gains = [matching.faithGain, matching.lowFaithGain, other.faithGain];
    expect(text).toContain(`  [1] Give blood\n      Cost: HP from each chosen member\n      Result: +${Math.min(...gains)} to +${Math.max(...gains)} Faith per member`);
    const religion = getReligion(getRoom(game.state.floor, game.state.currentRoomId).templeReligionId!);
    expect(text).toContain(`  [2] Ask a boon\n      Cost: ${BALANCE.temple.boon.faithCost} Faith\n      Result: ${religion.name} boon until the floor ends *\n`);
    expect(text).toContain(`  [Enter] Leave\n\n* ${religion.name} boon\n  ${templeScreen.boonEffectText(religion)}`);
  });

  test("a boon's note reads its stats from the religion and temple.boon", () => {
    const boon = BALANCE.temple.boon;
    const decay = `Faith fades ${Math.round((1 - boon.decayMultiplier) * 100)}% slower.`;
    const emphasised = RELIGIONS.find((r) => r.boon.emphasis === "defense")!;
    expect(templeScreen.boonEffectText(emphasised)).toBe(
      `+${boon.emphasisPercent}% defense, +${boon.statPercent}% attack, magic power and speed (+${boon.matchingEmphasisPercent}% and +${boon.matchingStatPercent}% for its followers). ${decay}`
    );
    const healing = RELIGIONS.find((r) => r.boon.emphasis === null && r.boon.recoversHpMp)!;
    expect(templeScreen.boonEffectText(healing)).toBe(
      `+${boon.statPercent}% attack, magic power, defense and speed (+${boon.matchingStatPercent}% for its followers). ` +
        `Each room restores ${Math.round(boon.recoveryPerRoom * 100)}% HP and MP (${Math.round(boon.matchingRecoveryPerRoom * 100)}% for its followers). ${decay}`
    );
  });

  test("the cursed shrine keeps the artifact out of the description and explains it in a note", () => {
    const game = eventGame("cursed-shrine");
    const a = ARTIFACTS.find((x) => x.isCursed)!;
    game.state.activeEvent!.offerArtifactIds = [a.id];
    const text = plain(eventsScreen.renderMain(game, { kind: "eventCursedOffer" }));
    expect(text).toContain(`  [1] Accept\n      Result: Receive ${a.name} (cursed) *\n  [2] Decline\n\n* ${a.name} (${a.rarity}, cursed): ${formatArtifactEffect(a)}\n  ${a.description}`);
    expect(text.indexOf(a.description)).toBeGreaterThan(text.indexOf("[2] Decline"));
  });

  test("an event's [[ ]] parts show in the title colour and the marks never reach the screen", () => {
    const shrine = eventGame("cursed-shrine");
    shrine.state.activeEvent!.offerArtifactIds = [ARTIFACTS.find((x) => x.isCursed)!.id];
    const gate = new Game(1);
    gate.state.gatekeeperAnswer = null;
    const screens = [
      { out: eventsScreen.renderMain(shrine, { kind: "eventCursedOffer" }), phrase: "something rests in the cupped palms" },
      { out: gatekeeperScreen.renderMain(gate, { kind: "gatekeeper", mapTaken: false }), phrase: "Most who pass leave something with me. Coin, by custom." },
    ];
    for (const { out, phrase } of screens) {
      const chunks = typeof out === "string" ? [] : out.chunks;
      expect(chunks.map((c) => c.text).join("")).not.toContain("[[");
      expect(chunks.find((c) => c.text === phrase)?.fg).toEqual(RGBA.fromHex(PALETTE.title));
    }
  });

  test("the Dungeon panel border has no scroll marker when the text fits", async () => {
    const { renderer, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 45 });
    const game = eventGame("cursed-shrine");
    game.state.activeEvent!.offerArtifactIds = [ARTIFACTS.find((x) => x.isCursed)!.id];
    new App(renderer, game);
    await renderOnce();
    const frame = captureCharFrame();
    expect(frame).toContain("[1] Accept");
    expect(frame).not.toContain(t("ui.panelMainMoreBelow"));
    expect(frame).not.toContain(t("ui.panelMainMoreAbove"));
    renderer.destroy();
  });
});

describe("the elite pair's screen", () => {
  const PAIR: [string, string] = ["vampire-lord", "skeleton-guard"];
  const event = EVENTS.find((e) => e.kind === "guardPair")!;
  const plain = (out: string | StyledText) => (typeof out === "string" ? out : out.chunks.map((c) => c.text).join(""));
  const description = event.description.replaceAll("[[", "").replaceAll("]]", "");

  const fourGame = (slot?: "slot1") => new Game(7, CLASSES.slice(0, BALANCE.party.size).map((c) => c.id), undefined, undefined, false, slot);

  async function pairApp(pair: [string, string] = PAIR, game = fourGame()) {
    game.state.combat = null;
    const room = connectedRooms(game.state.floor, game.state.currentRoomId)[0]!;
    Object.assign(room, { type: "event", cleared: false, monsterIds: [], rolledEventId: event.id, guardPair: pair });
    game.move(room.id);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    const app = new App(setup.renderer, game, { autoReveal: false });
    const press = async (key: string) => {
      setup.mockInput.pressKey(key);
      if (key === "ESCAPE") await Bun.sleep(30);
      await setup.renderOnce();
    };
    await setup.renderOnce();
    return { ...setup, app, game, room, press };
  }

  test("names both guards under Fight, in the saved order, with the footer for two choices", async () => {
    const { app, game, renderer, captureCharFrame } = await pairApp();
    expect(app.debugUiState.kind).toBe("eventGuardPair");
    expect(plain(eventsScreen.renderMain(game, { kind: "eventGuardPair" }))).toBe(
      [
        "Two at the Chest",
        "",
        description,
        "",
        "  [1] Fight",
        "      Cost: a fight with Vampire Lord (Elite) and Skeleton Guard (Elite)",
        "      Result: a chest of Stardust if you win",
        "  [2] Leave",
      ].join("\n")
    );
    expect(eventsScreen.renderFooter({ kind: "eventGuardPair" }, game)).toBe("[1-2] Choose");
    expect(captureCharFrame()).toContain("[1-2] Choose");
    renderer.destroy();
  });

  test("a reload in the room shows the same pair", async () => {
    const game = fourGame("slot1");
    const { renderer } = await pairApp([PAIR[1], PAIR[0]], game);
    try {
      saveRun(game);
      const restored = gameFromSave(loadSave("slot1"), "slot1");
      expect(plain(eventsScreen.renderMain(restored, { kind: "eventGuardPair" }))).toContain("a fight with Skeleton Guard (Elite) and Vampire Lord (Elite)");
    } finally {
      clearSlot("slot1");
      renderer.destroy();
    }
  });

  test("the two longest guard names fit the smallest terminal", async () => {
    const [first, second] = [...GUARD_ROOM_ARCHETYPES].sort((a, b) => b.name.length - a.name.length);
    const { renderer, captureCharFrame } = await pairApp([first!.id, second!.id]);
    const frame = captureCharFrame();
    expect(frame).toContain(`Cost: a fight with ${first!.name} (Elite) and ${second!.name} (Elite)`);
    expect(frame).toContain("[2] Leave");
    expect(frame).not.toContain(t("ui.panelMainMoreBelow"));
    renderer.destroy();
  });

  test("Fight asks twice, shows its passage, and the win lists the chest's Stardust", async () => {
    const { app, game, renderer, press, captureCharFrame } = await pairApp();
    await press("1");
    expect(captureCharFrame()).toContain(t("ui.footerConfirm", { key: "1" }));
    expect(game.state.combat).toBeNull();
    await press("1");
    expect(app.debugUiState.kind).toBe("choiceNarration");
    expect(captureCharFrame()).toContain(event.narration!.fight!);
    await press("RETURN");
    expect(app.debugUiState.kind).toBe("pickAction");
    for (const monster of game.ctx.monsters) monster.hp = Math.min(monster.hp, 1);
    for (let step = 0; step < 100 && app.debugUiState.kind !== "roomReward"; step++) {
      const kind = app.debugUiState.kind;
      await press(kind === "roundResolved" || kind === "combatOver" || kind === "skillDetail" ? "RETURN" : "1");
    }
    expect(app.debugUiState.kind).toBe("roomReward");
    const paid = BALANCE.events.stardustChest.sizes.filter((amount) => captureCharFrame().includes(t("ui.roomRewardStardustLine", { amount }).trim()));
    expect(paid).toHaveLength(1);
    renderer.destroy();
  });

  test.each(["2", "ESCAPE"])("%s asks twice, leaves and shows its passage", async (key) => {
    const { app, game, room, renderer, press, captureCharFrame, captureSpans } = await pairApp();
    await press(key);
    expect(captureCharFrame()).toContain(t("ui.footerConfirm", { key: key === "ESCAPE" ? "Esc" : key }));
    const leave = captureSpans().lines.flatMap((line) => line.spans).find((span) => span.text.includes("[2] Leave"))!;
    expect(leave.fg).toEqual(RGBA.fromHex(PALETTE.title));
    expect(room.cleared).toBe(false);
    await press(key);
    expect(room.cleared).toBe(true);
    expect(game.state.combat).toBeNull();
    expect(app.debugUiState.kind).toBe("choiceNarration");
    expect(captureCharFrame()).toContain(event.narration!.leave!);
    renderer.destroy();
  });
});

describe("room screen", () => {
  test("the first line names the room, and an event room adds the event's name", () => {
    const game = new Game(1);
    game.state.combat = null;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.cleared = true;
    const firstLine = () => {
      const out = roomScreen.renderMain(game, { kind: "room" });
      return (typeof out === "string" ? out : out.chunks.map((c) => c.text).join("")).split("\n")[0];
    };
    room.type = "combat";
    room.rolledEventId = undefined;
    expect(firstLine()).toBe(room.name);
    room.type = "event";
    room.rolledEventId = "merchant";
    expect(firstLine()).toBe(`${room.name} — ${getEvent("merchant").name}`);
  });
});

describe("artifact decision", () => {
  test("choosing a wearer lists only living characters, numbered in that order", () => {
    const game = new Game(1);
    const fallen = game.state.party[1];
    fallen!.isAlive = false;
    fallen!.hp = 0;
    grantArtifact(game.state, ARTIFACTS[0]!.id, true);
    const ui = { kind: "artifactDecisionPickCharacter" } as const;
    const text = artifactDecisionScreen.renderMain(game, ui);
    const living = game.state.party.filter((c) => c.isAlive);
    expect(living).toHaveLength(game.state.party.length - 1);
    expect(text).not.toContain(`${fallen!.name} (`);
    living.forEach((c, i) => expect(text).toContain(`[${i + 1}] ${c.name} (`));
    expect(artifactDecisionScreen.renderFooter(ui, game)).toContain(`[1-${living.length}]`);
  });
});

describe("item lists", () => {
  test("each item shows its effect summary on a second line", () => {
    const game = new Game(1);
    game.state.inventory = { "small-health-potion": 2 };
    const potion = getItem("small-health-potion");
    const lines = inventoryScreen.renderMain(game, { kind: "pickItemOutOfCombat" }).split("\n");
    const row = lines.findIndex((l) => l.includes("[1] ") && l.includes(potion.name));
    expect(lines[row + 1]).toBe(t("ui.inventoryEffectLine", { effect: describeItemEffects(potion) }));
  });

  test("an item flagged combatUsable: false is listed out of combat but not in combat", () => {
    const game = new Game(1);
    const kit = getItem("exploration-kit");
    expect(kit.combatUsable).toBe(false);
    game.state.inventory = { [kit.id]: 1, "small-health-potion": 1 };
    expect(inventoryScreen.renderMain(game, { kind: "pickItemOutOfCombat" })).toContain(kit.name);
    const actorRef = { kind: "character", id: game.state.party[0]!.id } as const;
    const inCombat = renderCombat(game, { kind: "pickItemInCombat", actorRef }) as string;
    expect(inCombat).not.toContain(kit.name);
    expect(inCombat).toContain(getItem("small-health-potion").name);
  });

  test("out of combat an item can only be viewed: the camp kit says Camp spends it, the rest say combat", () => {
    const game = new Game(1);
    const kit = ITEMS.find((i) => i.campKit)!;
    const potion = getItem("small-health-potion");
    game.state.inventory = { [kit.id]: 1, [potion.id]: 1 };
    expect(inventoryScreen.renderMain(game, { kind: "pickItemOutOfCombat" }).split("\n")[0]).toBe(t("ui.inventoryTitle"));
    const detail = (item: typeof kit) => inventoryScreen.renderMain(game, { kind: "itemDetail", item, origin: { kind: "outOfCombat" } });
    expect(detail(kit)).toContain(t("ui.itemCampKitHint"));
    expect(detail(potion)).toContain(t("ui.itemOutOfCombatViewOnlyHint"));
    expect(detail(potion)).not.toContain(t("ui.itemDetailUseOption"));
  });

  test("a trophy is marked with its own icon", () => {
    const game = new Game(1);
    const trophy = ITEMS.find((i) => i.archetypeIds?.length)!;
    game.state.inventory = { [trophy.id]: 1, "small-health-potion": 1 };
    const list = inventoryScreen.renderMain(game, { kind: "pickItemOutOfCombat" });
    expect(list).toContain(`${TROPHY_ICON} ${trophy.name}`);
    expect(list).toContain(`✚ ${getItem("small-health-potion").name}`);
  });
});

test("monster details show the Duel counters and the price of leaving summons alive", () => {
  const cut = getMonsterSkill("measured-cut");
  const line = skillEffectLine(cut.effects![1]!, cut, MONSTER_TARGET_SUFFIX);
  for (const name of ["Blinded", "Silenced", "Breached", "Challenged"]) expect(line).toContain(name);
  const release = getMonsterSkill("name-struck-out");
  expect(skillMechanicLines(release).join(" ")).toContain(`+${release.sacrificeSummonsAttackPercent}% ATK`);
});

describe("skillEffectLine: damage/heal scaling description shows the effect's real offenseMultiplierPercent", () => {
  test("a damage effect below 100% shows its own percent, not a hardcoded 100%", () => {
    const skill = getSkill("volley-shot");
    const effect = skill.effects![0]!; // amount:10, offenseMultiplierPercent:60
    expect(skillEffectLine(effect, skill)).toBe("  • 60% Base Attack + 10 Attack to all enemies");
  });

  test("a damage effect above 100% shows its own percent too", () => {
    const skill = getEffectiveSkill(getSkill("throw-axe"), 25);
    const effect = skill.effects![0]!;
    expect(skillEffectLine(effect, skill)).toBe("  • 110% Base Attack + 20 Attack to an enemy");
  });

  test("a flat-amount-only damage effect (e.g. a basic attack) with no offenseMultiplierPercent falls back to 100%", () => {
    const skill = getSkill("slash");
    const effect = { kind: "damage" as const, amount: 0 };
    expect(skillEffectLine(effect, skill)).toBe("  • 100% Base Attack to an enemy");
  });

  test("a heal effect with a non-100% offenseMultiplierPercent shows its own percent", () => {
    const skill = getSkill("heal");
    const effect = skill.effects![0]!; // amount:16, offenseMultiplierPercent:90 (rank 1)
    expect(skillEffectLine(effect, skill)).toBe("  • Heals: 90% Base Magic Power + 16 HP to an ally\n  • Up to +40% healing the greater their fear, in full at 70");
  });
});

describe("skillEffectLine: per-effect target overrides (replaces the old effectsByRelation)", () => {
  test("appliesToRelation on a singleAllyOrEnemy skill (Purify) shows the singular ally/enemy suffix per effect", () => {
    const skill = getSkill("purify");
    const [removeStatus, , damage] = skill.effects!;
    expect(removeStatus!.appliesToRelation).toBe("ally");
    expect(skillEffectLine(removeStatus!, skill)).toBe("  • 100%: Removes 1 debuff to an ally");
    expect(damage!.appliesToRelation).toBe("enemy");
    expect(skillEffectLine(damage!, skill)).toBe("  • 100% Base Magic Power + 15 Magic Power to an enemy");
  });

  test("appliesToRelation on an allAlliesAndEnemies skill (Total Plague) shows the plural party/all-enemies suffix per effect", () => {
    const skill = getSkill("total-plague");
    const heal = skill.effects!.find((e) => e.kind === "heal")!;
    const damage = skill.effects!.find((e) => e.kind === "damage")!;
    expect(skillEffectLine(heal, skill)).toContain("to your party");
    expect(skillEffectLine(damage, skill)).toContain("to all enemies");
  });

  test("effect.target overrides the skill's own target for that 1 effect's suffix", () => {
    const skill = getSkill("fireball"); // any allEnemies-less singleEnemy skill works as a stand-in host
    const overriddenEffect: SkillEffect = { kind: "damage", amount: 5, target: "self" };
    expect(skillEffectLine(overriddenEffect, skill)).toContain("to yourself");
  });
});

describe("skillMechanicLines: skill-level mechanics derived from the skill's own data", () => {
  test("a skill card shows the Initiative it gives, and none for a summon", () => {
    const own = (amount: number) => t("ui.skillInitiativeLine", { amount });
    const lines = (id: string) => skillMechanicLines(getSkill(id)).filter((line) => line.includes("Initiative"));
    const buff = BALANCE.combat.buffInitiativeBonus;
    expect(lines("breach")).toEqual([own(getSkill("breach").initiativeBonus!)]);
    expect(lines("rally")).toEqual([own(buff)]);
    expect(lines("battle-ballad")).toEqual([t("ui.skillAllyInitiativeLine", { amount: getSkill("battle-ballad").allyInitiativeBonus! }), own(buff)]);
    for (const id of ["summon-goblin", "slash"]) expect(lines(id), id).toEqual([]);
  });

  test("an ultimate shows the always-hit / fear rule", () => {
    expect(skillMechanicLines(getSkill("sword-judgment"))).toEqual(["  • Always hits; effectiveness is reduced by fear"]);
  });

  test("executeBonus shows its bonus and HP threshold", () => {
    const { hpPercentThreshold, bonusDamageFlat } = getSkill("death-mark").executeBonus!;
    expect(skillMechanicLines(getSkill("death-mark"))).toContain(`  • +${bonusDamageFlat} damage against targets below ${hpPercentThreshold}% HP`);
  });

  test("conditionalBonus shows the defense ignored, and a consumed status gets its own line", () => {
    const frenzied = getSkill("frenzied-slash");
    expect(skillMechanicLines(frenzied)).toEqual([`  • Ignores ${frenzied.conditionalBonus!.ignoreDefensePercentBonus}% more defense while Storm-Empowered`]);
    expect(skillMechanicLines(getSkill("thunder-gods-fury"))).toContain("  • Consumes Storm-Empowered");
  });

  test("a damage effect's critChance is shown with the base chance every hit has", () => {
    const { critChance } = getSkill("aimed-shot").effects!.find((e) => e.kind === "damage")!;
    const percent = Math.round(critChance! * 100) + BALANCE.combat.baseCritChancePercent;
    expect(percent).toBeGreaterThan(Math.round(critChance! * 100));
    expect(skillMechanicLines(getSkill("aimed-shot"))).toContain(`  • Critical chance: ${percent}%`);
  });

  test("a skill that always crits reads 100%, not more", () => {
    const { critChance } = getSkill("deadeye-shot").effects!.find((e) => e.kind === "damage")!;
    expect(critChance).toBe(1);
    expect(skillMechanicLines(getSkill("deadeye-shot"))).toContain("  • Critical chance: 100%");
  });

  test("a skill with none of these mechanics yields no lines", () => {
    expect(skillMechanicLines(getSkill("slash"))).toEqual([]);
  });
});

describe("skillEffectLine: summon effects show their minion", () => {
  const summonLine = (skillId: string) => {
    const skill = getSkill(skillId);
    return skillEffectLine(skill.effects!.find((e) => e.kind === "summon")!, skill);
  };

  const minion = (castId: string) => {
    const cast = getSummonCast(castId);
    const archetype = getSummonArchetype(cast.archetypeId);
    return { cast, archetype, skills: (archetype.signatureSkillIds ?? []).map((id) => getSummonSkill(id).name) };
  };

  test("a minion with signature skills lists them under its bullet", () => {
    for (const id of ["summon-goblin", "summon-spirit"]) {
      const { cast, archetype, skills } = minion(id);
      expect(skills.length).toBeGreaterThan(0);
      expect(summonLine(id)).toBe(`  • Summons ${archetype.name}: acts up to ${cast.maxActions} times, aggro ${cast.aggro}\n      Skills: ${skills.join(", ")}`);
    }
  });

  test("a minion with no signature skills gets a single line", () => {
    const { cast, archetype, skills } = minion("shadow-clone");
    expect(skills).toEqual([]);
    expect(summonLine("shadow-strike")).toBe(`  • Summons ${archetype.name}: acts up to ${cast.maxActions} times, aggro ${cast.aggro}`);
  });

  test("a passive minion has no action count", () => {
    const { cast, archetype } = minion("totem-recall");
    expect(archetype.passive).toBe(true);
    expect(summonLine("totem-recall")).toBe(`  • Summons ${archetype.name}: aggro ${cast.aggro}`);
  });
});

describe("skillEffectLine: an applied status shows what it does", () => {
  test("every status a class skill applies, at every rank, has a derived line under its bullet", () => {
    for (const cls of CLASSES) {
      for (const base of cls.skills) {
        const effects = [...(base.effects ?? []), ...(base.ranks ?? []).flatMap((r) => r.effects ?? [])];
        for (const e of effects) {
          if (e.kind !== "applyStatusEffect" || !e.statusEffectId) continue;
          const detail = skillEffectLine(e, base)!.split("\n")[1];
          expect(detail, `${base.id} → ${e.statusEffectId}`).toBeDefined();
          expect(detail!.trim(), `${base.id} → ${e.statusEffectId}`).not.toBe("");
          expect(detail, `${base.id} → ${e.statusEffectId}`).not.toContain("no per-turn effect");
        }
      }
    }
  });

  test("a status whose magnitude the skill sets shows that magnitude and its floor, not the status's own 0", () => {
    const skill = getSkill("totem-recall");
    const effect = skill.effects!.find((e) => e.kind === "applyStatusEffect")!;
    expect(skillEffectLine(effect, skill)).toContain(`\n      +${effect.amount} attack (or ${effect.minPercent}% of the bearer's attack if larger)`);
  });

  test("Storm-Empowered shows its splash with the multiplier and the defense it ignores", () => {
    const skill = getSkill("lightning-axe");
    const effect = skill.effects!.find((e) => e.kind === "applyStatusEffect" && e.statusEffectId?.startsWith("storm-empowered"))!;
    const aoe = getStatusEffect(effect.statusEffectId!).onHitAoeDamage!;
    expect(skillEffectLine(effect, skill)).toContain(
      `splashes ${aoe.amount} damage plus ${aoe.offenseMultiplierPercent}% of the bearer's magic power to all enemies, ignoring ${aoe.ignoreDefensePercent}% of their defense`
    );
  });

  test("Poison Coat says that its hits also poison", () => {
    const skill = getSkill("poison-coat");
    const line = skillEffectLine(skill.effects!.find((e) => e.kind === "applyStatusEffect")!, skill);
    expect(line).toContain("every landed hit also applies Poisoned");
  });
});

describe("skill detail screen", () => {
  function detail(skill: SkillDefinition, setUp?: (actor: Character) => void): string {
    const game = new Game(1);
    const actor = game.state.party[0]!;
    setUp?.(actor);
    return renderCombat(game, { kind: "skillDetail", actorRef: { kind: "character", id: actor.id }, skill }) as string;
  }

  test.each([[25, false, 73], [50, false, 92], [75, false, 113], [100, true, 128]] as const)("Walking Engine previews the equipped shell at level %s", (level, upgraded, damage) => {
    const game = new Game(1, ["clockmaker", "knight", "mage", "acolyte"]);
    const actor = game.state.party[0]!;
    actor.level = level;
    actor.attack = 100;
    wearShape(actor, "on-foot", []);
    if (upgraded) for (let i = 0; i < 3; i++) applyStatusEffectToActor(actor, "gear", null, { log: [] });
    const before = structuredClone(actor);
    const skill = getEffectiveSkill(getSkill("walking-engine"), level);
    const text = renderCombat(game, { kind: "skillDetail", actorRef: { kind: "character", id: actor.id }, skill, upgraded }) as string;
    expect(text).toContain(`Estimated damage: ~${damage}`);
    expect(text).toMatch(/Applies Brass Shell .*to yourself/);
    expect(text).toContain("Applies Burning (2t) to all enemies");
    expect(actor).toEqual(before);
  });

  test.each([1, 2, 3, 4])("Reactive Plating follows the shell's %s remaining rounds", (turns) => {
    const skill = getEffectiveSkill(getSkill("reactive-plating"), 40);
    const text = detail(skill, (actor) => {
      wearShape(actor, "on-foot", []);
      wearOverlay(actor, "brass-shell-iii", turns, []);
    });
    expect(text).toContain(`Reactive Plating (${turns}t) to yourself`);
  });

  test("plating without a live overlay explains its expiry instead of guessing one turn", () => {
    const skill = getEffectiveSkill(getSkill("reactive-plating"), 40);
    const line = skillEffectLine(skill.effects![0]!, skill);
    expect(line).toContain("Ends with Brass Shell");
    expect(line).not.toContain("(1t)");
  });

  test("every class skill shows at least one Effects line", () => {
    for (const cls of CLASSES) {
      for (const base of cls.skills) {
        const skill = getSkill(base.id);
        const lines = [...(skill.effects ?? []).map((e) => skillEffectLine(e, skill)).filter((l) => l !== null), ...skillMechanicLines(skill)];
        expect(lines.length, base.id).toBeGreaterThan(0);
      }
    }
  });

  test("lists the mechanic lines under Effects", () => {
    const text = detail(getSkill("sword-judgment"));
    expect(text).toContain("Effects:");
    expect(text).toContain("  • Always hits; effectiveness is reduced by fear");
  });

  test("estimated damage follows the effect's offenseMultiplierPercent", () => {
    const check = (skillId: string, stat: "attack" | "magicPower", value: number) => {
      const skill = getSkill(skillId);
      const effect = skill.effects!.find((e) => e.kind === "damage")!;
      const expected = Math.round((effect.amount ?? 0) + value * ((effect.offenseMultiplierPercent ?? 100) / 100));
      expect(detail(skill, (a) => (a[stat] = value))).toContain(`Estimated damage: ~${expected}`);
    };
    check("quick-shot", "attack", 20);
    check("hollow-pulse", "magicPower", 30);
  });

  test("an executeBonus shows a percent bonus, both bonuses, and nothing when it carries no bonus", () => {
    const withBonus = (executeBonus: NonNullable<SkillDefinition["executeBonus"]>) => ({ ...getSkill("death-mark"), executeBonus });
    expect(skillMechanicLines(withBonus({ hpPercentThreshold: 25, bonusDamagePercent: 20 }))).toContain("  • +20% damage against targets below 25% HP");
    expect(skillMechanicLines(withBonus({ hpPercentThreshold: 25, bonusDamageFlat: 10, bonusDamagePercent: 20 }))).toContain("  • +10 and +20% damage against targets below 25% HP");
    expect(skillMechanicLines(withBonus({ hpPercentThreshold: 25 })).some((l) => l.includes("damage against"))).toBe(false);
  });
});

describe("Rest room runner screens", () => {
  async function restApp(opts: { runner: boolean; campReflection?: boolean }) {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 100, height: 40 });
    const game = new Game(7);
    game.state.combat = null;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "rest";
    room.cleared = false;
    if (opts.runner) {
      game.state.restRunner = {
        roomId: room.id,
        noticeShown: false,
        noticeVariant: 1,
        offers: [{ itemId: "small-health-potion", lot: false }, { itemId: "antidote", lot: true }],
        refreshCount: 0,
      };
    }
    if (opts.campReflection) game.state.pendingCampReflectionTier = 1;
    const app = new App(renderer, game);
    await renderOnce();
    return { app, game, room, mockInput, renderOnce };
  }

  test("the notice comes first, then the Rest choices with Trade, then the shop returns to the Rest choices", async () => {
    const { app, game, room, mockInput, renderOnce } = await restApp({ runner: true, campReflection: true });
    expect(app.debugUiState.kind).toBe("runnerNotice");

    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("rest");

    game.state.coins = 100;
    mockInput.pressKey("4");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerShop");

    mockInput.pressKey("1"); // buy the single Small Health Potion for 15
    await renderOnce();
    expect(game.state.coins).toBe(85);
    expect(app.debugUiState.kind).toBe("runnerShop");
    expect(game.state.restRunner?.offers[0]?.sold).toBe(true);

    mockInput.pressKey("r"); // refresh
    await renderOnce();
    expect(game.state.coins).toBe(85 - BALANCE.events.merchantRefreshCostCoins);
    expect(app.debugUiState.kind).toBe("runnerShop");

    mockInput.pressKey("RETURN"); // back to the rest menu: the room and its rest are still open
    await renderOnce();
    expect(room.cleared).toBe(false);
    expect(room.rested).toBeFalsy();
    expect(game.state.restRunner).not.toBeNull();
    expect(app.debugUiState.kind).toBe("rest");

    mockInput.pressKey("3"); // Pray: the rest action is taken, so Camp Reflection shows
    await renderOnce();
    expect(room.rested).toBe(true);
    expect(app.debugUiState.kind).toBe("campReflection");
  });

  test("an artifact's detail view offers Back as its only option", () => {
    const artifact = ARTIFACTS[0]!;
    const game = new Game(7);
    const [instance] = artifactFixtures(artifact.id);
    game.state.party[0]!.equippedArtifacts = [instance!];
    const text = artifactsScreen.renderMain(game, { kind: "artifactDetail", instanceId: instance!.instanceId });
    expect(text).toContain(artifact.name);
    expect(text.split("\n").at(-1)).toBe("  [1] Back");
  });

  test("each shop offer shows what the item does", async () => {
    const { game } = await restApp({ runner: true });
    const text = runnerScreen.renderMain(game, { kind: "runnerShop" });
    expect(text).toContain("Small Health Potion — costs 15 coins");
    expect(text).toContain("Instantly restores 60 HP.");
    expect(text).toContain("Antidote ×3 — costs 40 coins");
    expect(text).toContain("Removes Poisoned.");
  });

  test("selling lists what the runner buys, pays out, and returns to the shop", async () => {
    const { app, game, mockInput, renderOnce } = await restApp({ runner: true });
    mockInput.pressKey("RETURN");
    await renderOnce();
    game.state.inventory = { "rat-tail": 1 };
    game.state.coins = 0;
    mockInput.pressKey("4");
    await renderOnce();
    mockInput.pressKey("x");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerSell");

    mockInput.pressEscape(); // back to the shop without selling
    await new Promise((resolve) => setTimeout(resolve, 100)); // a lone Esc is held back briefly to tell it from an escape sequence
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerShop");
    expect(game.state.inventory["rat-tail"]).toBe(1);
    mockInput.pressKey("x");
    await renderOnce();

    mockInput.pressKey("1");
    await renderOnce();
    expect(game.state.coins).toBe(5);
    expect(game.state.inventory["rat-tail"]).toBe(0);
    expect(app.debugUiState.kind).toBe("runnerShop"); // nothing left to sell
  });

  test("bartering lists each offer with the buff it buys, trades it, and hides [t] once none are left", async () => {
    const { app, game, mockInput, renderOnce } = await restApp({ runner: true });
    game.state.restRunner!.barterOffers = [{ itemId: "rat-tail" }, { itemId: "warped-vambrace" }];
    mockInput.pressKey("RETURN");
    await renderOnce();
    mockInput.pressKey("4");
    await renderOnce();
    expect(runnerScreen.renderFooter({ kind: "runnerShop" }, game)).toContain("[t] Barter");

    mockInput.pressKey("t");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerBarter");
    const text = runnerScreen.renderMain(game, { kind: "runnerBarter" });
    expect(text).toContain("Rat Tail ×5 (you have 0)");
    expect(text).toContain("attack and magic power +4%, defense +4%, speed +4%");
    expect(text).toContain("Warped Vambrace ×3");

    game.state.inventory["rat-tail"] = 5;
    mockInput.pressKey("1");
    await renderOnce();
    expect(game.state.inventory["rat-tail"]).toBe(0);
    expect(game.state.pendingBarterBuffs).toEqual(["rat-tail"]);
    expect(app.debugUiState.kind).toBe("runnerBarter");
    expect(runnerScreen.renderMain(game, { kind: "runnerBarter" })).not.toContain("Rat Tail");

    mockInput.pressEscape();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerShop");

    game.state.inventory["warped-vambrace"] = 3;
    mockInput.pressKey("t");
    await renderOnce();
    mockInput.pressKey("1"); // the one offer left
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerShop"); // nothing left to trade
    expect(runnerScreen.renderFooter({ kind: "runnerShop" }, game)).not.toContain("[t] Barter");
  });

  test("a Rest room without the runner keeps its two choices, and Camp Reflection waits for the choice", async () => {
    const { app, game, room, mockInput, renderOnce } = await restApp({ runner: false, campReflection: true });
    expect(app.debugUiState.kind).toBe("rest");

    mockInput.pressKey("4"); // no Trade option here
    await renderOnce();
    expect(app.debugUiState.kind).toBe("rest");
    expect(room.cleared).toBe(false);

    mockInput.pressKey("RETURN"); // skip
    await renderOnce();
    expect(room.cleared).toBe(true);
    expect(game.state.restRunner ?? null).toBeNull();
    expect(app.debugUiState.kind).toBe("campReflection");
  });
});

describe("a panel scrolled with the mouse wheel", () => {
  /** A Rest room with a Runner in it, entered from a fresh run. */
  function gameInRunnerRoom(): Game {
    for (let seed = 1; seed < 300; seed++) {
      const game = new Game(seed, ["knight", "mage", "rogue", "acolyte"]);
      game.state.combat = null;
      const rest = game.state.floor.rooms.find((r) => r.type === "rest")!;
      game.state.currentRoomId = rest.id;
      enterRoom(game.state, rest, game.ctx);
      if (game.state.restRunner) return game;
    }
    throw new Error("no seed rolled a Runner");
  }

  /** The Dungeon panel and everything below it. */
  const dungeonOf = (frame: string) => {
    const rows = frame.split("\n");
    return rows.slice(rows.findIndex((r) => r.includes("─Dungeon")) + 1).join("\n");
  };

  test("does not carry its offset into the next, shorter screen", async () => {
    // Short enough that the shop overflows the Dungeon panel, so there is an offset to carry.
    const { renderer, mockInput, mockMouse, renderOnce, captureCharFrame } = await createTestRenderer({ width: 160, height: 44 });
    const app = new App(renderer, gameInRunnerRoom(), { autoReveal: false });
    await renderOnce();
    const dungeon = () => dungeonOf(captureCharFrame());

    mockInput.pressKey("RETURN");
    await renderOnce();
    mockInput.pressKey("4");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerShop");
    expect(dungeon()).toContain("You have");
    await mockMouse.scroll(90, 33, "down");
    await renderOnce();
    expect(dungeon()).not.toContain("You have");

    mockInput.pressKey("RETURN"); // back to the rest menu
    await renderOnce();
    mockInput.pressKey("RETURN"); // leave it
    await renderOnce();
    mockInput.pressKey("1");
    await renderOnce();
    for (let i = 0; i < 50 && app.debugRevealActive; i++) app.tickReveal();
    await renderOnce();
    expect(app.debugUiState.kind).toBe("pickAction");
    expect(dungeon()).toContain("choose an action");
  });

  test("keeps its offset across re-renders when its lines wrap", async () => {
    // At this width the shop's lines wrap: the panel holds more rows than it has lines of text.
    const { renderer, mockInput, mockMouse, renderOnce, captureCharFrame } = await createTestRenderer({ width: 100, height: 50 });
    const app = new App(renderer, gameInRunnerRoom(), { autoReveal: false });
    await renderOnce();
    mockInput.pressKey("RETURN");
    await renderOnce();
    mockInput.pressKey("4");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("runnerShop");
    const top = dungeonOf(captureCharFrame());
    for (let i = 0; i < 20; i++) await mockMouse.scroll(50, 33, "down");
    await renderOnce();
    const scrolled = dungeonOf(captureCharFrame());
    expect(scrolled).not.toBe(top);

    app.tickReveal(); // a render with nothing new to show
    await renderOnce();
    expect(dungeonOf(captureCharFrame())).toBe(scrolled);
  });
});

describe("layout", () => {
  const panelRows = (frame: string, title: string) => panelContentRows(frame.split("\n"), title);

  /** Seed 7 opens on an entry-room ambush of normal monsters; `boss` swaps it for a lone boss. */
  async function openFight(width: number, height: number, boss = false) {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
    if (boss) {
      const room = getRoom(game.state.floor, game.state.currentRoomId);
      const monster = spawnMonster("skeleton-guard", 1, { tier: "boss" });
      game.ctx.monsters.push(monster);
      room.monsterIds = [monster.id];
      game.state.combat = startCombat(room.id, [monster.id], game.ctx, true);
    }
    const setup = await createTestRenderer({ width, height });
    const app = new App(setup.renderer, game, { autoReveal: false });
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("pickAction");
    return { ...setup, game, app };
  }

  test("at 150x45 the Log sits beside the battlefield, as tall as it, and the Dungeon panel has room", async () => {
    const { captureCharFrame, game } = await openFight(150, 45);
    const frame = captureCharFrame();
    const rows = frame.split("\n");
    expect(frame).not.toContain("─Path─");
    expect(panelRows(frame, t("ui.panelBattlefield"))).toBe(UNIT_BLOCK_HEIGHT);
    expect(panelRows(frame, t("ui.panelLog"))).toBe(UNIT_BLOCK_HEIGHT);
    expect(rows.findIndex((r) => r.includes(`─${t("ui.panelLog")}`))).toBe(rows.findIndex((r) => r.includes(`─${t("ui.panelBattlefield")}`)));
    expect(panelRows(frame, t("ui.panelMain"))).toBeGreaterThanOrEqual(10);
    expect(rows[44]).toContain("[Ctrl+C] Quit");
    for (const abbr of ["KN", "MG", "RG", "AC"]) expect(frame).toMatch(new RegExp(`│[^│]*\\b${abbr}\\b`));
    for (const c of game.state.party) expect(frame).toContain(`${c.hp}/${c.maxHp}`);
  });

  test("the Log keeps its width on a wide terminal, and a long entry wraps under its icon", async () => {
    const { captureCharFrame, renderOnce, app } = await openFight(200, 45);
    app.pushToast("Knight uses Slash on Goblin for 23 damage, and the goblin staggers back into the corner.");
    app.tickReveal(); // the first tick renders, which queues the toast
    for (let i = 0; i < 500 && app.debugRevealActive; i++) app.tickReveal();
    await renderOnce();
    const rows = captureCharFrame().split("\n");
    const top = rows.findIndex((r) => r.includes(`─${t("ui.panelLog")}`));
    const left = rows[top]!.indexOf(`─${t("ui.panelLog")}`) - 1;
    expect(rows[top]!.indexOf("┐", left) - left + 1).toBe(35);
    const panel = rows.slice(top + 1, top + 1 + UNIT_BLOCK_HEIGHT).map((r) => r.slice(left + 1, left + 34));
    const first = panel.findIndex((line) => line.includes("Knight uses"));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(panel[first + 1]).toMatch(/^ {2}\S/);
  });

  test("the Log and the Monsters panel below it share their left edge", async () => {
    for (const width of [150, 200]) {
      const { captureCharFrame, renderer } = await openFight(width, 45);
      const rows = captureCharFrame().split("\n");
      const leftEdge = (title: string) => rows.find((r) => r.includes(`─${title}`))!.indexOf(`─${title}`) - 1;
      expect(leftEdge(t("ui.panelLog")), `${width}`).toBe(leftEdge(t("ui.panelMonsters")));
      renderer.destroy();
    }
  });

  test("the battlefield is as tall in an ordinary fight as against a boss", async () => {
    for (const boss of [false, true]) {
      const { captureCharFrame, renderer } = await openFight(150, 45, boss);
      expect(panelRows(captureCharFrame(), t("ui.panelBattlefield")), boss ? "boss" : "ordinary").toBe(UNIT_BLOCK_HEIGHT);
      renderer.destroy();
    }
  });

  async function openBossFight(archetypeId: string, tier: "boss" | "elite", meter?: number) {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const monster = spawnMonster(archetypeId, 1, { tier });
    if (meter !== undefined) monster.telegraphMeter = meter;
    game.ctx.monsters.push(monster);
    room.monsterIds = [monster.id];
    game.state.combat = startCombat(room.id, [monster.id], game.ctx, true);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    new App(setup.renderer, game, { autoReveal: false });
    await setup.renderOnce();
    return setup;
  }

  test("a boss shows its telegraph meter under its HP, filled icons first", async () => {
    const { captureCharFrame, renderer } = await openBossFight("skeleton-guard", "boss", 3);
    const rows = captureCharFrame().split("\n");
    const hpRow = rows.findIndex((r) => r.includes(t("ui.hpLabel")) && r.includes("/") && r.includes("█"));
    expect(rows[hpRow + 1]).toContain("◆◆◆◇◇");
    renderer.destroy();
  });

  test("the Founder shows his phase next to his name and the bar's HP and meter of that phase", async () => {
    const { captureCharFrame, renderer } = await openBossFight("the-founder", "boss", 2);
    const frame = captureCharFrame();
    expect(frame).toContain("Phase 1/3");
    expect(frame).toContain("◆◆◇");
    renderer.destroy();
  });

  test("a boss without bars shows no phase", async () => {
    const { captureCharFrame, renderer } = await openBossFight("skeleton-guard", "boss");
    expect(captureCharFrame()).not.toContain("Phase ");
    renderer.destroy();
  });

  test("the Founder on his second bar reads Phase 2/3 with that bar's HP", async () => {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const founder = spawnMonster("the-founder", 1, { tier: "boss" });
    founder.barIndex = 1;
    founder.maxHp = founder.hp = Math.round(founder.barBaseHp! * getArchetype("the-founder").bars![1]!.hpMultiplier);
    founder.telegraphMeter = 1;
    game.ctx.monsters.push(founder);
    room.monsterIds = [founder.id];
    game.state.combat = startCombat(room.id, [founder.id], game.ctx, true);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    new App(setup.renderer, game, { autoReveal: false });
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("Phase 2/3");
    expect(frame).toContain(`${founder.hp}/${founder.maxHp}`);
    expect(frame).toContain("◆◇◇");
    setup.renderer.destroy();
  });

  test("elites and meterless bosses show no meter", async () => {
    for (const [id, tier] of [["skeleton-guard", "elite"], ["orc-chieftain", "boss"]] as const) {
      const { captureCharFrame, renderer } = await openBossFight(id, tier);
      const frame = captureCharFrame();
      expect(frame, `${id} ${tier}`).not.toMatch(/[◆◇]/);
      renderer.destroy();
    }
  });

  test("a taller terminal gives its extra rows to the Dungeon panel, not the battlefield", async () => {
    const { captureCharFrame, resize, renderOnce } = await openFight(150, 45);
    const before = panelRows(captureCharFrame(), t("ui.panelMain"))!;
    resize(150, 70);
    await renderOnce();
    expect(panelRows(captureCharFrame(), t("ui.panelBattlefield"))).toBe(UNIT_BLOCK_HEIGHT);
    expect(panelRows(captureCharFrame(), t("ui.panelMain"))).toBe(before + 25);
  });

  const PANEL_BG = RGBA.fromHex(PALETTE.panelBg);
  const sameRgba = (a: RGBA, b: RGBA) => a.r === b.r && a.g === b.g && a.b === b.b;

  /** The background of terminal cell (x, y), read from the rendered spans. */
  function bgAt(frame: CapturedFrame, x: number, y: number): RGBA {
    let col = 0;
    for (const span of frame.lines[y]!.spans) {
      if (x < col + span.width) return span.bg;
      col += span.width;
    }
    throw new Error(`no cell at ${x},${y}`);
  }

  /** Left border column and first content row of the Battlefield panel. */
  function battlefieldOrigin(frame: string): { left: number; top: number } {
    const rows = frame.split("\n");
    const top = rows.findIndex((r) => r.includes(`─${t("ui.panelBattlefield")}`));
    return { left: rows[top]!.indexOf(`─${t("ui.panelBattlefield")}`) - 1, top: top + 1 };
  }

  test("the battlefield is painted to the panel's full width in a fight", async () => {
    for (const width of [150, 200]) {
      const { captureCharFrame, captureSpans, renderer } = await openFight(width, 45);
      const { left, top } = battlefieldOrigin(captureCharFrame());
      const spans = captureSpans();
      const innerWidth = width - 35 - 2;
      for (const x of [left + 1, left + innerWidth]) expect(sameRgba(bgAt(spans, x, top), PANEL_BG), `${width} col ${x}`).toBe(false);
      renderer.destroy();
    }
  });

  test("a resize repaints the backdrop at the new width and keeps the units centred", async () => {
    const { captureCharFrame, captureSpans, resize, renderOnce, renderer } = await openFight(150, 45);
    const labelColumn = () => {
      const rows = captureCharFrame().split("\n");
      const { left, top } = battlefieldOrigin(rows.join("\n"));
      const row = rows.slice(top, top + UNIT_BLOCK_HEIGHT).find((r) => /\bKN\b/.test(r.slice(left)))!;
      return row.slice(left).search(/\bKN\b/);
    };
    const before = labelColumn();
    resize(200, 45);
    await renderOnce();
    const { left, top } = battlefieldOrigin(captureCharFrame());
    expect(sameRgba(bgAt(captureSpans(), left + 200 - 35 - 2, top), PANEL_BG)).toBe(false);
    expect(labelColumn()).toBe(before + (200 - 150) / 2);
    renderer.destroy();
  });

  test("a resize re-centres the floor map on the battlefield", async () => {
    const game = new Game(10, ["knight", "mage", "rogue", "acolyte"]);
    game.state.combat = null;
    getRoom(game.state.floor, game.state.currentRoomId).cleared = true;
    const setup = await createTestRenderer({ width: 180, height: 70 });
    new App(setup.renderer, game, { autoReveal: false });
    await setup.renderOnce();
    setup.resize(150, 45);
    await setup.renderOnce();
    const map = renderFloorMap(game.state.floor, game.state.roomPath, game.state.currentRoomId);
    const frame = setup.captureCharFrame();
    const { left } = battlefieldOrigin(frame);
    const row = frame.split("\n").find((r) => r.includes("[ ■ ]"))!;
    expect(row.indexOf("[ ■ ]") - left - 1).toBe(Math.floor((150 - 35 - 2 - map.width) / 2));
    setup.renderer.destroy();
  });

  test("label and HP rows keep the panel colour", async () => {
    const { captureCharFrame, captureSpans, renderer } = await openFight(150, 45);
    const { left, top } = battlefieldOrigin(captureCharFrame());
    const spans = captureSpans();
    for (const row of [UNIT_BLOCK_HEIGHT - 2, UNIT_BLOCK_HEIGHT - 1]) {
      for (const x of [left + 1, left + 40, left + 113]) expect(sameRgba(bgAt(spans, x, top + row), PANEL_BG), `row ${row} col ${x}`).toBe(true);
    }
    renderer.destroy();
  });

  test("the backdrop dims while a round is narrated and not while choosing actions", async () => {
    const fight = await openFight(150, 45);
    try {
      const { left, top } = battlefieldOrigin(fight.captureCharFrame());
      const wall = () => bgAt(fight.captureSpans(), left + 1, top);
      const before = wall();
      for (let i = 0; !fight.app.debugRevealActive && i < 30; i++) {
        fight.mockInput.pressKey(fight.app.debugUiState.kind === "skillDetail" ? "RETURN" : "1");
      }
      expect(fight.app.debugRevealActive).toBe(true);
      for (let i = 0; fight.app.debugLastRender.focusId === null && fight.app.debugRevealActive && i < 400; i++) {
        fight.app.tickReveal();
      }
      expect(fight.app.debugLastRender.focusId).not.toBeNull();
      await fight.renderOnce();
      expect(sameRgba(wall(), before)).toBe(false);
      fight.mockInput.pressKey("space");
      await fight.renderOnce();
      expect(fight.app.debugRevealActive).toBe(false);
      expect(sameRgba(wall(), before)).toBe(true);
    } finally {
      fight.renderer.destroy();
    }
  }, 20000);

  test("a room whose name has no scene draws the plain panel", async () => {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
    getRoom(game.state.floor, game.state.currentRoomId).name = "No Such Room";
    const setup = await createTestRenderer({ width: 150, height: 45 });
    new App(setup.renderer, game, { autoReveal: false });
    await setup.renderOnce();
    const { left, top } = battlefieldOrigin(setup.captureCharFrame());
    const spans = setup.captureSpans();
    for (const x of [left + 1, left + 113]) expect(sameRgba(bgAt(spans, x, top), PANEL_BG)).toBe(true);
    setup.renderer.destroy();
  });

  test("a pending Gatekeeper shows its own backdrop, not the first room's", async () => {
    const topLeftBg = async (pending: boolean) => {
      const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
      game.state.pendingGatekeeper = pending;
      const setup = await createTestRenderer({ width: 150, height: 45 });
      new App(setup.renderer, game, { autoReveal: false });
      await setup.renderOnce();
      const { left, top } = battlefieldOrigin(setup.captureCharFrame());
      const bg = bgAt(setup.captureSpans(), left + 1, top);
      setup.renderer.destroy();
      return bg;
    };
    expect(getEvent(GATEKEEPER_EVENT_ID).backdrop).toBeDefined();
    const gatekeeper = await topLeftBg(true);
    expect(sameRgba(gatekeeper, PANEL_BG)).toBe(false);
    expect(sameRgba(gatekeeper, await topLeftBg(false))).toBe(false);
  });
});

describe("memory screen", () => {
  const SLOT = "slot1";
  const escape = () => new KeyEvent({ name: "escape", ctrl: false, meta: false, shift: false, option: false, sequence: "\x1b", number: false, raw: "\x1b", eventType: "press", source: "raw" });

  test("floor 1 of the first run: the intro before the entry fight, then [m] opens Memory and Esc returns", async () => {
    try {
      const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 45 });
      const profile = loadProfile(SLOT);
      addCopy(profile.memory, "bloodletting");
      saveProfile(SLOT, profile);
      const game = new Game(7, undefined, undefined, undefined, true, SLOT);
      const app = new App(renderer, game);
      const press = async (key: string) => {
        mockInput.pressKey(key);
        await renderOnce();
      };
      await renderOnce();
      for (const key of ["2", "1"]) {
        await press("m");
        expect(app.debugUiState.kind).toBe("gatekeeper");
        expect(captureCharFrame()).not.toContain("[m] Memory");
        await press(key);
      }
      await press("1");

      expect(app.debugUiState.kind).toBe("memoryIntro");
      expect(game.state.combat).toBeNull();
      expect(captureCharFrame()).toContain("Before the first stair");
      expect(captureCharFrame()).not.toContain("[m] Memory");
      await press("m");
      expect(app.debugUiState.kind).toBe("memoryIntro");

      await press("RETURN");
      expect(game.state.combat).not.toBeNull();
      expect(app.debugUiState.kind).toBe("pickAction");
      expect(captureCharFrame()).toContain("[m] Memory");

      await press("m");
      expect(app.debugUiState.kind).toBe("memory");
      expect(captureCharFrame()).toContain("Bloodletting");

      // A lone Esc from the mock input waits on the parser's escape-sequence timeout; emitting the event directly keeps the test off the clock.
      renderer.keyInput.emit("keypress", escape());
      await renderOnce();
      expect(app.debugUiState.kind).toBe("pickAction");
      renderer.destroy();
    } finally {
      clearSlot(SLOT);
    }
  }, 20000);

  test("the header shows the Stardust the slot holds", async () => {
    try {
      saveProfile(SLOT, { ...loadProfile(SLOT), memory: { ...loadProfile(SLOT).memory, stardust: 4 } });
      const { renderer, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 45 });
      new App(renderer, new Game(7, undefined, undefined, undefined, false, SLOT));
      await renderOnce();
      expect(captureCharFrame()).toContain(t("ui.stardustStat", { stardust: 4 }));
      renderer.destroy();
    } finally {
      clearSlot(SLOT);
    }
  });

  test("every Memory page fits the Dungeon panel at the minimum 150x45 terminal", async () => {
    try {
      const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 45 });
      const profile = loadProfile(SLOT);
      for (const ability of ABILITIES) profile.memory.held[ability.id] = { level: MAX_ABILITY_LEVEL, spares: 12 };
      saveProfile(SLOT, profile);
      const game = new Game(7, undefined, undefined, undefined, false, SLOT);
      game.state.combat = null;
      const app = new App(renderer, game);
      await renderOnce();
      mockInput.pressKey("m");
      await renderOnce();
      expect(app.debugUiState.kind).toBe("memory");
      const rows = ABILITIES.map((a) => ({ id: a.id, row: `${abilityName(a.id, MAX_ABILITY_LEVEL)} (${a.rarity})   12 spare` }));
      const seen = new Set<string>();
      let previous = "";
      for (let guard = 0; guard < ABILITIES.length && captureCharFrame() !== previous; guard++) {
        previous = captureCharFrame();
        for (const { id, row } of rows) if (previous.includes(row)) seen.add(id);
        mockInput.pressArrow("right");
        await renderOnce();
      }
      expect([...seen].sort()).toEqual(ABILITIES.map((a) => a.id).sort());
      renderer.destroy();
    } finally {
      clearSlot(SLOT);
    }
  }, 20000);
});

describe("the torch on the Battlefield", () => {
  const FLAME = RGBA.fromHex(TORCH_SPRITES["full"]!.palette["Y"]!);

  function hasFlame(frame: CapturedFrame): boolean {
    return frame.lines.some((line) => line.spans.some((span) => span.bg.r === FLAME.r && span.bg.g === FLAME.g && span.bg.b === FLAME.b));
  }

  async function openRoom(type: "combat" | "rest" | "event" | "treasure", faith: number) {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    if (type !== "combat") {
      game.state.combat = null;
      room.cleared = false;
      room.type = type === "rest" ? "rest" : "event";
      if (type === "event") room.rolledEventId = "merchant";
      if (type === "treasure") {
        const reward = EVENTS.find((e) => e.kind === "instantReward")!;
        room.rolledEventId = reward.id;
      }
    }
    game.state.faith = faith;
    const setup = await createTestRenderer({ width: 150, height: 45 });
    const app = new App(setup.renderer, game, { autoReveal: false });
    await setup.renderOnce();
    return { ...setup, game, app };
  }

  test("torch replaces vs in every room", async () => {
    for (const type of ["combat", "rest", "event", "treasure"] as const) {
      const { captureCharFrame, captureSpans, renderer } = await openRoom(type, 100);
      const battlefield = captureCharFrame()
        .split("\n")
        .slice(1, 1 + UNIT_BLOCK_HEIGHT + 2)
        .join("\n");
      expect(battlefield, type).not.toContain(" vs ");
      expect(hasFlame(captureSpans()), type).toBe(true);
      renderer.destroy();
    }
  });

  test("the flame is gone when Faith is out", async () => {
    const { captureSpans, renderer } = await openRoom("combat", 0);
    expect(hasFlame(captureSpans())).toBe(false);
    renderer.destroy();
  });

  function pixels(frame: CapturedFrame): RGBA[][] {
    return frame.lines.map((line) => line.spans.flatMap((span) => Array.from({ length: span.width }, () => span.bg)));
  }

  test("a valid edited torch without palette Y still renders with positive Faith", async () => {
    const torch = TORCH_SPRITES["full"]!;
    const originalRows = torch.rows;
    const originalPalette = torch.palette;
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      torch.rows = torch.rows.map((row) => row.replaceAll("Y", "."));
      torch.palette = { ...torch.palette };
      delete torch.palette.Y;
      const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
      game.state.faith = 100;
      const app = new App(setup.renderer, game, { autoReveal: false });
      await setup.renderOnce();
      expect(setup.captureCharFrame()).toContain(`${t("ui.faithLabel")} 100`);
      game.state.faith = 50;
      app.tickReveal();
      await setup.renderOnce();
      expect(setup.captureCharFrame()).toContain(`${t("ui.faithLabel")} 50`);
    } finally {
      torch.rows = originalRows;
      torch.palette = originalPalette;
      setup.renderer.destroy();
    }
  });

  test("torch halo shrinks and fades continuously without changing the flame frame", async () => {
    const { game, app, renderer, renderOnce, captureSpans, captureCharFrame } = await openRoom("combat", 100);
    try {
      const origin = captureCharFrame().split("\n").findIndex((line) => line.includes("Battlefield")) + 1;
      const full = pixels(captureSpans());
      const flameXs = full.slice(origin, origin + UNIT_BLOCK_HEIGHT).flatMap((row) => row.flatMap((c, x) => c && c.r === FLAME.r && c.g === FLAME.g && c.b === FLAME.b ? [x] : []));
      expect(flameXs.length).toBeGreaterThan(0);
      const x = Math.round((Math.min(...flameXs) + Math.max(...flameXs)) / 2);
      const y = origin + 3;
      const brightness = (c: RGBA) => c.r + c.g + c.b;
      game.state.faith = 90;
      app.tickReveal();
      await renderOnce();
      const lower = pixels(captureSpans());
      expect(brightness(full[y]![x]!)).toBeGreaterThan(brightness(lower[y]![x]!));
      game.state.faith = 0;
      app.tickReveal();
      await renderOnce();
      const dark = pixels(captureSpans());
      expect(brightness(lower[y]![x]!)).toBeGreaterThan(brightness(dark[y]![x]!));
      expect(brightness(full[y]![x + 14]!)).toBeGreaterThan(brightness(dark[y]![x + 14]!));
      game.state.faith = 25;
      app.tickReveal();
      await renderOnce();
      expect(pixels(captureSpans())[y]![x + 14]!.equals(dark[y]![x + 14]!)).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  test("Gatekeeper hides the torch and does not light the backdrop with Faith", async () => {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, true);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    const app = new App(setup.renderer, game, { autoReveal: false });
    try {
      while (app.debugRevealActive) app.tickReveal();
      await setup.renderOnce();
      expect(game.state.pendingGatekeeper).toBe(true);
      expect(hasFlame(setup.captureSpans())).toBe(false);
      const origin = setup.captureCharFrame().split("\n").findIndex((line) => line.includes("Battlefield")) + 1;
      const before = pixels(setup.captureSpans()).slice(origin, origin + UNIT_BLOCK_HEIGHT).map((row) => row.slice(1, 1 + BATTLEFIELD_CONTENT_WIDTH));
      game.state.faith = 0;
      app.tickReveal();
      await setup.renderOnce();
      const after = pixels(setup.captureSpans()).slice(origin, origin + UNIT_BLOCK_HEIGHT).map((row) => row.slice(1, 1 + BATTLEFIELD_CONTENT_WIDTH));
      expect(after.map((row) => row.map((c) => c?.toInts()))).toEqual(before.map((row) => row.map((c) => c?.toInts())));
    } finally {
      setup.renderer.destroy();
    }
  });

  test("status shows faith", async () => {
    const { captureCharFrame, renderer } = await openRoom("combat", 92.1);
    expect(captureCharFrame()).toContain(`${t("ui.faithLabel")} 92`);
    expect(captureCharFrame()).not.toContain(`${t("ui.faithLabel")} 92.1`);
    renderer.destroy();
  });
});

describe("Temple screen", () => {
  const religionOfClass = (classId: string) => CLASSES.find((c) => c.id === classId)!.religionId;

  async function templeApp(opts: { slot?: string; prepare?: (game: Game) => void } = {}) {
    const classes = ["knight", "mage", "rogue", "acolyte"];
    const game = withTempleChance(1, () => new Game(7, classes, undefined, undefined, false, opts.slot ?? null));
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    expect(room.type).toBe("temple");
    room.templeReligionId = religionOfClass("knight");
    for (const c of game.state.party) {
      c.maxHp = 100;
      c.hp = 100;
    }
    opts.prepare?.(game);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    const app = new App(setup.renderer, game, { autoReveal: false });
    await setup.renderOnce();
    return { ...setup, game, app, room };
  }

  test("acknowledgement routes prepared combat after a quicksave", async () => {
    const { app, game, room, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({ prepare: (g) => {
      g.state.faith = 50;
      g.templeGiveBlood([g.state.party[0]!.id]);
      const monster = spawnMonster("skeleton-guard", 1);
      g.ctx.monsters.push(monster);
      g.state.combat = startCombat(g.state.currentRoomId, [monster.id], g.ctx, true);
    } });
    try {
      const combat = game.state.combat;
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(captureCharFrame()).toContain(t("ui.templeLabel"));
      expect(room.cleared).toBe(true);
      mockInput.pressKey("s"); await renderOnce();
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(captureCharFrame()).not.toContain(t("ui.revealingCombat"));
      mockInput.pressKey("RETURN"); await renderOnce();
      expect(game.state.pendingChoiceNarration).toBeNull();
      expect(game.state.combat).toBe(combat);
      expect(["pickAction", "roundResolved"]).toContain(app.debugUiState.kind);
    } finally { renderer.destroy(); }
  });

  test("confirmed choice opens narration before rewards", async () => {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, "slot1");
    game.state.combat = null;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "event"; room.rolledEventId = "merchant"; room.cleared = false;
    game.state.activeEvent = { eventId: "merchant", offerArtifactIds: [ARTIFACTS[0]!.id] };
    game.state.coins = 9999;
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      const app = new App(setup.renderer, game, { autoReveal: false });
      await setup.renderOnce();
      expect(app.debugUiState.kind).toBe("eventArtifactShop");
      setup.mockInput.pressKey("1"); setup.mockInput.pressKey("1"); setup.mockInput.pressKey("1");
      await setup.renderOnce();
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(setup.captureCharFrame()).toContain(`${ARTIFACTS[0]!.name} offered`);
      expect(game.state.pendingArtifactDecision?.artifact.artifactId).toBe(ARTIFACTS[0]!.id);
      saveRun(game);
    } finally { setup.renderer.destroy(); }
    const restored = gameFromSave(loadSave("slot1"), "slot1", 7);
    const next = await createTestRenderer({ width: 150, height: 45 });
    try {
      const app = new App(next.renderer, restored, { autoReveal: false });
      await next.renderOnce();
      expect(app.debugUiState.kind).toBe("choiceNarration");
      next.mockInput.pressKey("RETURN"); await next.renderOnce();
      expect(app.debugUiState.kind).toBe("artifactDecision");
    } finally { next.renderer.destroy(); }
  });

  test.each(["merchant", "guardian-fight"])("save and reload narration resumes the %s continuation", async (eventId) => {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, "slot1");
    game.state.combat = null;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "event"; room.rolledEventId = eventId; room.cleared = false;
    game.state.activeEvent = { eventId, offerArtifactIds: [] };
    game.state.coins = 1000;
    expect(eventId === "merchant" ? game.merchantRefresh() : game.enterGuardianFight()).toBeNull();
    const passage = game.state.pendingChoiceNarration;
    saveRun(game);
    const restored = gameFromSave(loadSave("slot1"), "slot1", 7);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      const app = new App(setup.renderer, restored, { autoReveal: false });
      await setup.renderOnce();
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(restored.state.pendingChoiceNarration).toEqual(passage);
      setup.mockInput.pressKey("RETURN"); await setup.renderOnce();
      expect(app.debugUiState.kind).toBe(eventId === "merchant" ? "eventArtifactShop" : "pickAction");
    } finally { setup.renderer.destroy(); }
  });

  test("narration acknowledgement preserves a pending Reflection", async () => {
    const { app, game, mockInput, renderOnce, renderer } = await templeApp({ prepare: (g) => {
      g.state.faith = 50; g.templeGiveBlood([g.state.party[0]!.id]);
      g.state.pendingEventExit = { eventId: "guardian-fight", withReflection: true };
    } });
    try {
      expect(app.debugUiState.kind).toBe("choiceNarration");
      mockInput.pressKey("RETURN"); await renderOnce();
      expect(app.debugUiState.kind).toBe("eventExit");
      expect(game.state.pendingEventExit?.withReflection).toBe(true);
    } finally { renderer.destroy(); }
  });

  test("narration shows resolved results without inventing effects", async () => {
    const { game, renderer } = await templeApp({ prepare: (g) => { g.state.faith = 50; g.templeGiveBlood([g.state.party[0]!.id]); } });
    try {
      const narration = game.state.pendingChoiceNarration!;
      narration.result = { coinsDelta: -3, faithDelta: 2, hpChanges: [{ characterId: "x", name: "Knight", before: 100, after: 50 }], offeredArtifacts: [{ artifactId: "a", name: "Offered" }], removedArtifacts: [{ artifactId: "b", name: "Lost" }], receivedItems: [{ itemId: "c", name: "Potion", count: 2 }], gamble: { round: 2, potBefore: 10, potAfter: 20, outcome: "win" }, boon: { religionId: "r", name: "Light", depth: 1 } };
      const text = choiceNarrationScreen.renderMain(game).chunks.map((c) => c.text).join("");
      for (const part of ["Coins −3", "Faith +2", "Knight HP 100 → 50", "Offered offered", "Lost removed", "Potion ×2 received", "pot 10 → 20 coins", "Light boon active"]) expect(text).toContain(part);
      narration.result = { coinsDelta: 40, gamble: { round: 1, potBefore: 40, potAfter: 40, outcome: "banked" } };
      const banked = choiceNarrationScreen.renderMain(game).chunks.map((c) => c.text).join("");
      expect(banked).toContain("Round 1: banked; pot 40 → +40 coins");
      narration.result = { offeredArtifacts: [{ artifactId: "a", name: "First" }, { artifactId: "b", name: "Second" }], gamble: { round: 3, potBefore: 160, potAfter: 0, outcome: "jackpot" } };
      expect(choiceNarrationScreen.renderMain(game).chunks.map((c) => c.text).join("")).toContain("Round 3: jackpot; pot 160 → 2 artifacts");
      narration.result = {};
      expect(choiceNarrationScreen.renderMain(game).chunks.map((c) => c.text).join("")).not.toContain("Result:");
    } finally { renderer.destroy(); }
  });

  test("save and reload resumes the narration before continuing", async () => {
    const setup = await templeApp({ slot: "slot1", prepare: (g) => { g.state.faith = 50; g.templeGiveBlood([g.state.party[0]!.id]); } });
    const { game, renderer } = setup;
    const passage = game.state.pendingChoiceNarration;
    saveRun(game);
    renderer.destroy();
    const restored = gameFromSave(loadSave("slot1"), "slot1", 7);
    const next = await createTestRenderer({ width: 150, height: 45 });
    try {
      const app = new App(next.renderer, restored, { autoReveal: false });
      await next.renderOnce();
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(restored.state.pendingChoiceNarration).toEqual(passage);
      next.mockInput.pressKey("RETURN"); await next.renderOnce();
      expect(app.debugUiState.kind).toBe("room");
    } finally { next.renderer.destroy(); }
  });

  test("donor commit Enter does not also continue", async () => {
    const { app, game, mockInput, renderOnce, renderer } = await templeApp({ prepare: (g) => { g.state.faith = 50; } });
    try {
      mockInput.pressKey("1");
      mockInput.pressKey("1");
      mockInput.pressKey("RETURN");
      await renderOnce();
      expect(game.state.party[0]!.hp).toBe(100);
      mockInput.pressKey("1");
      await renderOnce();
      expect(app.debugUiState).toEqual({ kind: "templeDonors", selectedIds: [game.state.party[0]!.id] });
      mockInput.pressKey("RETURN");
      mockInput.pressKey("RETURN");
      await renderOnce();
      expect(game.state.party[0]!.hp).toBe(50);
      expect(app.debugUiState.kind).toBe("choiceNarration");
      mockInput.pressKey("RETURN");
      await renderOnce();
      expect(app.debugUiState.kind).toBe("room");
    } finally { renderer.destroy(); }
  });

  test("narration blocks digits and escape", async () => {
    const { app, game, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({ prepare: (g) => { g.state.faith = 50; } });
    try {
      mockInput.pressKey("1"); mockInput.pressKey("1"); mockInput.pressKey("RETURN"); mockInput.pressKey("RETURN");
      await renderOnce();
      const passage = game.state.pendingChoiceNarration;
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(captureCharFrame()).toContain(t("ui.templeLabel"));
      mockInput.pressKey("1"); mockInput.pressEscape();
      await Bun.sleep(50); await renderOnce();
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(game.state.pendingChoiceNarration).toEqual(passage);
      expect(game.state.party[0]!.hp).toBe(50);
      expect(captureCharFrame()).toContain("[Enter] Continue");
    } finally { renderer.destroy(); }
  });

  test("narration retains scroll across viewers and resets for a new passage", async () => {
    const { app, game, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({ prepare: (g) => { g.state.faith = 50; g.templeGiveBlood([g.state.party[0]!.id]); g.state.pendingChoiceNarration!.text = Array.from({ length: 35 }, (_, i) => `Passage line ${i}`).join("\n"); } });
    try {
      expect(captureCharFrame()).toContain("Passage line 0");
      expect(captureCharFrame()).toContain(t("ui.panelMainMoreBelow"));
      for (let i = 0; i < 10; i++) mockInput.pressArrow("down", { shift: true });
      await renderOnce();
      expect(captureCharFrame()).toContain("Passage line 10");
      mockInput.pressKey("q"); await renderOnce();
      mockInput.pressKey("3"); await renderOnce();
      expect(captureCharFrame()).toContain("Passage line 10");
      mockInput.pressKey("l"); await renderOnce();
      mockInput.pressEscape(); await Bun.sleep(50); await renderOnce();
      expect(captureCharFrame()).toContain("Passage line 10");
      game.state.pendingChoiceNarration = { ...game.state.pendingChoiceNarration!, text: Array.from({ length: 35 }, (_, i) => `New passage ${i}`).join("\n") };
      app.syncUiToGameState(); mockInput.pressKey("1"); await renderOnce();
      expect(captureCharFrame()).toContain("New passage 0");
      expect(captureCharFrame()).toContain("[Enter] Continue");
    } finally { renderer.destroy(); }
  });

  test.each(RELIGIONS)("$name temple renders its own sprite regardless of the party's religions", async (religion) => {
    const sprite = TEMPLE_SPRITES[religion.templeSpriteId];
    expect(sprite, religion.id).toBeDefined();
    const { captureCharFrame, captureSpans, renderer } = await templeApp({
      prepare: (g) => { getRoom(g.state.floor, g.state.currentRoomId).templeReligionId = religion.id; },
    });
    try {
      const label = t("ui.templeLabel");
      const lines = captureCharFrame().split("\n");
      const labelY = lines.findIndex((line) => line.includes(label));
      expect(labelY).toBeGreaterThan(0);
      const slotX = lines[labelY]!.indexOf(label) - Math.floor((30 - label.length) / 2);
      const startY = labelY - 1 - sprite!.rows.length;
      const pixels = captureSpans().lines.map((line) => line.spans.flatMap((span) => Array.from({ length: span.width }, () => span.bg)));
      const cells = sprite!.rows.flatMap((row, y) => [...row].flatMap((key, x) => key === "." ? [] : [{ x, y, color: RGBA.fromHex(sprite!.palette[key]!) }]));
      const starts = Array.from({ length: 30 - sprite!.rows[0]!.length + 1 }, (_, x) => slotX + x);
      expect(starts.some((startX) => cells.every(({ x, y, color }) => pixels[startY + y]![startX + x]!.equals(color))), religion.id).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  test("temple screen lists the matching actions", async () => {
    const { app, game, captureCharFrame, renderer } = await templeApp();
    expect(app.debugUiState.kind).toBe("temple");
    const frame = captureCharFrame();
    const religion = getReligion(religionOfClass("knight"));
    expect(frame).toContain(religion.name);
    expect(frame).toContain(religion.templeDescription.split(". ")[0]!);
    expect(frame).toContain("[1] Give blood");
    expect(frame).toContain("[2] Ask a boon");
    expect(frame).toContain(digitHint("ui.footerTemple", 2));
    expect(frame).not.toContain("{{");
    expect(templeScreen.renderFooter(game)).toBe(digitHint("ui.footerTemple", 2));
    renderer.destroy();
  });

  test("confirmation highlights only the chosen boon or selected donors and clears on cancellation", async () => {
    const { game, mockInput, renderOnce, captureSpans, renderer } = await templeApp({ prepare: g => { g.state.faith = 50; } });
    const row = (label: string) => captureSpans().lines.flatMap(line => line.spans).find(span => span.text.includes(label))!;
    try {
      mockInput.pressKey("2"); await renderOnce();
      expect(row("[2] Ask a boon").fg).toEqual(RGBA.fromHex(PALETTE.title));
      expect(row("[2] Ask a boon").attributes & TextAttributes.BOLD).not.toBe(0);
      expect(row("[1] Give blood").fg).toEqual(RGBA.fromHex(PALETTE.text));
      expect(row(`Cost: ${BALANCE.temple.boon.faithCost} Faith`).fg).toEqual(RGBA.fromHex(PALETTE.dim));
      mockInput.pressKey("1"); await renderOnce();
      expect(row("[2] Ask a boon").fg).toEqual(RGBA.fromHex(PALETTE.text));
      expect(game.state.boon).toBeNull();
      mockInput.pressKey("1"); mockInput.pressKey("1"); mockInput.pressKey("RETURN"); await renderOnce();
      expect(row("[1] [x] Knight").fg).toEqual(RGBA.fromHex(PALETTE.title));
      expect(row("[1] [x] Knight").attributes & TextAttributes.BOLD).not.toBe(0);
      expect(row("[2] [ ] Mage").fg).toEqual(RGBA.fromHex(PALETTE.text));
      mockInput.pressKey("x"); await renderOnce();
      expect(row("[1] [x] Knight").fg).toEqual(RGBA.fromHex(PALETTE.title));
      expect(row("[1] [x] Knight").attributes & TextAttributes.BOLD).toBe(0);
      expect(game.state.party[0]!.hp).toBe(100);
      mockInput.pressEscape(); await Bun.sleep(30); await renderOnce();
      mockInput.pressKey("RETURN"); await renderOnce();
      expect(row("[Enter] Leave").fg).toEqual(RGBA.fromHex(PALETTE.title));
      expect(row("[Enter] Leave").attributes & TextAttributes.BOLD).not.toBe(0);
      mockInput.pressKey("x"); await renderOnce();
      expect(row("[Enter] Leave").fg).toEqual(RGBA.fromHex(PALETTE.text));
      expect(row("[Enter] Leave").attributes & TextAttributes.BOLD).toBe(0);
    } finally { renderer.destroy(); }
  });

  test.each(RELIGIONS)("$name boon shows its temple religion in the party and character details", async (religion) => {
    const { app, game, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({
      prepare: (g) => { getRoom(g.state.floor, g.state.currentRoomId).templeReligionId = religion.id; },
    });
    const label = `Boon: ${religion.name}`;
    try {
      expect(captureCharFrame()).not.toContain(label);
      mockInput.pressKey("2");
      await renderOnce();
      expect(game.state.boon).toBeNull();
      expect(captureCharFrame()).toContain(t("ui.confirmPending").trim());
      mockInput.pressKey("2");
      await renderOnce();
      expect(game.state.boon?.religionId).toBe(religion.id);
      expect(captureCharFrame()).toContain(label);
      expect(app.debugUiState.kind).toBe("choiceNarration");
      mockInput.pressKey("RETURN");
      await renderOnce();
      mockInput.pressKey("b");
      await renderOnce();
      expect(app.debugUiState.kind).toBe("characterInfo");
      const different = game.state.party.findIndex((c) => religionOfClass(c.classId) !== religion.id);
      mockInput.pressKey(String(different + 1));
      await renderOnce();
      const details = captureCharFrame().split("\n").map((row) => row.slice(PARTY_PANEL_WIDTH, 150 - SIDE_PANEL_WIDTH)).join("\n");
      expect(details).toContain(label);
      expect(details).toContain(t("ui.characterInfoReligion", { name: getReligion(religionOfClass(game.state.party[different]!.classId)).name }));
      game.state.combat = null;
      withTempleChance(0, () => game.advanceToNextFloor());
      app.syncUiToGameState();
      app.tickReveal();
      await renderOnce();
      expect(captureCharFrame()).not.toContain(label);
      mockInput.pressKey("b");
      await renderOnce();
      expect(captureCharFrame()).not.toContain(label);
    } finally {
      renderer.destroy();
    }
  });

  test("Give blood opens the donor list; the chosen give once Enter is pressed twice", async () => {
    const { game, room, app, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({ prepare: (g) => { g.state.faith = 50; } });
    try {
      const knight = game.state.party[0]!;
      mockInput.pressKey("1");
      await renderOnce();
      expect(app.debugUiState.kind).toBe("templeDonors");
      let frame = captureCharFrame();
      expect(frame).toContain(t("ui.templeDonorsTitle"));
      expect(frame).toContain(`Followers of ${getReligion(religionOfClass("knight")).name}`);
      expect(frame).toContain("[1] [ ] Knight");
      expect(frame).toContain("100/100 HP → 50 HP, +18 Faith");
      expect(frame).toContain("[1-4] Choose   [Enter] Give   [Esc] Back");
      expect(frame).not.toContain("{{");

      mockInput.pressKey("1");
      await renderOnce();
      expect(captureCharFrame()).toContain("[1] [x] Knight");
      mockInput.pressKey("RETURN");
      await renderOnce();
      frame = captureCharFrame();
      expect(frame).toContain(t("ui.confirmPending").trim());
      expect(frame).toContain("[Enter] Confirm   [Any] Cancel");
      expect(room.cleared).toBe(false);

      mockInput.pressKey("RETURN");
      await renderOnce();
      expect(room.cleared).toBe(true);
      expect(knight.hp).toBe(50);
      expect(game.state.party.slice(1).every((c) => c.hp === 100)).toBe(true);
      expect(game.state.faith).toBe(68);
      expect(app.debugUiState.kind).toBe("choiceNarration");
      expect(captureCharFrame()).toContain("Knight HP 100 → 50");
      mockInput.pressKey("RETURN");
      await renderOnce();
      expect(app.debugUiState.kind).toBe("room");
    } finally {
      renderer.destroy();
    }
  });

  test("any other key cancels the confirmation and does nothing else", async () => {
    const { game, room, app, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({ prepare: (g) => { g.state.faith = 50; } });
    try {
      mockInput.pressKey("1");
      mockInput.pressKey("1");
      mockInput.pressKey("RETURN");
      await renderOnce();
      mockInput.pressKey("2");
      await renderOnce();
      expect(room.cleared).toBe(false);
      expect(app.debugUiState).toEqual({ kind: "templeDonors", selectedIds: [game.state.party[0]!.id] });
      expect(captureCharFrame()).not.toContain(t("ui.confirmPending").trim());
      mockInput.pressEscape();
      await new Promise((resolve) => setTimeout(resolve, 30));
      await renderOnce();
      expect(app.debugUiState.kind).toBe("temple");
    } finally {
      renderer.destroy();
    }
  });

  test("a member the temple refuses cannot be chosen", async () => {
    const { game, app, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({
      prepare: (g) => {
        g.state.faith = 50;
        g.state.party[0]!.hp = 20;
      },
    });
    try {
      mockInput.pressKey("1");
      await renderOnce();
      expect(captureCharFrame()).toContain("20/100 HP — cannot give");
      mockInput.pressKey("1");
      await renderOnce();
      expect(app.debugUiState).toEqual({ kind: "templeDonors", selectedIds: [] });
      expect(game.state.party[0]!.hp).toBe(20);
    } finally {
      renderer.destroy();
    }
  });

  test.each([
    { name: "a full torch", faith: 100, hp: 100, reason: "ui.templeTorchFull" },
    { name: "no one able to give", faith: 50, hp: 20, reason: "ui.templeNoDonor" },
  ])("locked give blood shows its reason: $name", async ({ faith, hp, reason }) => {
    const { game, app, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp({
      prepare: (g) => {
        g.state.faith = faith;
        for (const c of g.state.party) c.hp = hp;
      },
    });
    try {
      expect(captureCharFrame()).toContain(t(reason));
      const line = templeScreen.renderMain(game) as StyledText;
      const dimmed = line.chunks.find((c) => c.text.includes("Give blood"))!;
      const want = RGBA.fromHex(PALETTE.disabled);
      expect([dimmed.fg!.r, dimmed.fg!.g, dimmed.fg!.b]).toEqual([want.r, want.g, want.b]);
      mockInput.pressKey("1");
      await renderOnce();
      expect(app.debugUiState.kind).toBe("temple");
    } finally {
      renderer.destroy();
    }
  });

  test("leaving the temple asks once, then returns to the room screen", async () => {
    const { room, app, mockInput, renderOnce, captureCharFrame, renderer } = await templeApp();
    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(room.cleared).toBe(false);
    expect(captureCharFrame()).toContain("[Enter] Confirm");
    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(room.cleared).toBe(true);
    expect(app.debugUiState.kind).toBe("choiceNarration");
    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(app.debugUiState.kind).toBe("room");
    expect(captureCharFrame()).toContain(t("ui.pathsLabel"));
    renderer.destroy();
  });

  test("advancing onto a temple floor drains no Faith and starts no fight", () => {
    const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
    game.state.combat = null;
    game.state.faith = 80;
    withTempleChance(1, () => game.advanceToNextFloor());
    expect(getRoom(game.state.floor, game.state.currentRoomId).type).toBe("temple");
    expect(game.state.faith).toBe(80);
    expect(game.state.combat).toBeNull();
  });

  test("a save keeps the temple's religion and reloads onto the temple screen", async () => {
    const { game, room, renderer } = await templeApp({ slot: "slot1" });
    renderer.destroy();
    saveRun(game);
    const loaded = gameFromSave(loadSave("slot1"), "slot1", 7);
    expect(getRoom(loaded.state.floor, loaded.state.currentRoomId).templeReligionId).toBe(room.templeReligionId);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    const app = new App(setup.renderer, loaded);
    await setup.renderOnce();
    expect(app.debugUiState.kind).toBe("temple");
    setup.renderer.destroy();
    clearSlot("slot1");
  });
});

describe("Event exit scene", () => {
  const classOfReligion = (religionId: string) => CLASSES.filter((c) => c.religionId === religionId).map((c) => c.id);
  const LIGHT_AND_FURY_PARTY = [...classOfReligion("light-and-glory"), ...classOfReligion("fury-and-blood")].slice(0, 4);

  async function exitApp(withReflection: boolean, eventId = "guardian-fight", party = LIGHT_AND_FURY_PARTY) {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 100, height: 40 });
    const game = new Game(7, party);
    game.state.combat = null;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "event";
    room.rolledEventId = eventId;
    room.cleared = true;
    game.state.pendingEventExit = { eventId, withReflection };
    const app = new App(renderer, game);
    await renderOnce();
    return { app, game, mockInput, renderOnce };
  }

  const plain = (out: string | StyledText) => (typeof out === "string" ? out : out.chunks.map((c) => c.text).join(""));
  const exitMain = (game: Game) => plain(eventsScreen.renderMain(game, { kind: "eventExit" }));
  const exitFooter = (game: Game) => eventsScreen.renderFooter({ kind: "eventExit" }, game);

  test("a reflection lists its answers and a digit picks one", async () => {
    const { app, game, mockInput, renderOnce } = await exitApp(true);
    expect(app.debugUiState.kind).toBe("eventExit");
    mockInput.pressKey("4");
    await renderOnce();
    expect(game.state.pendingEventExit).not.toBeNull();
    mockInput.pressKey("2");
    await renderOnce();
    expect(game.state.eventReflectionStances["guardian-fight"]).toBe("wary");
    expect(game.state.pendingEventExit).toBeNull();
    expect(app.debugUiState.kind).not.toBe("eventExit");
  });

  test("exit scene render: the event name, the prompt, each answer with its effect line, and the leave footer", async () => {
    const { game } = await exitApp(true, "the-delay");
    expect(exitMain(game)).toBe(
      [
        "The Delay",
        "",
        "In the far corner, water drips a beat after each step you take.",
        "",
        "[1] You pass a hand over the water once more and count the delay.",
        "      Fear −10   ·   Faith −3",
        "[2] You keep your eyes forward the rest of the way down.",
        "      Fear −10   ·   MP −5%",
        "[3] You rub your eyes and keep walking.",
        "      Fear −5",
      ].join("\n")
    );
    expect(exitFooter(game)).toBe("[1-3] Choose   [Enter] Leave without a word");
  });

  test("an exit without a reflection shows the event name and [Enter] Leave only, and Enter leaves with nothing recorded", async () => {
    const { app, game, mockInput, renderOnce } = await exitApp(false, "open-chest");
    expect(app.debugUiState.kind).toBe("eventExit");
    expect(exitMain(game)).toBe("Open Chest");
    expect(exitFooter(game)).toBe("[Enter] Leave");
    mockInput.pressKey("1");
    await renderOnce();
    expect(game.state.pendingEventExit).not.toBeNull();
    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(game.state.pendingEventExit).toBeNull();
    expect(game.state.eventReflectionStances).toEqual({});
    expect(app.debugUiState.kind).not.toBe("eventExit");
  });

  test("Enter on a reflection leaves without a word: no effect and no stance", async () => {
    const { app, game, mockInput, renderOnce } = await exitApp(true);
    const faith = game.state.faith;
    mockInput.pressKey("RETURN");
    await renderOnce();
    expect(game.state.pendingEventExit).toBeNull();
    expect(game.state.eventReflectionStances).toEqual({});
    expect(game.state.faith).toBe(faith);
    expect(app.debugUiState.kind).not.toBe("eventExit");
  });

  test("picking an answer logs one line with the rolled branch", async () => {
    const { app, mockInput, renderOnce } = await exitApp(true);
    mockInput.pressKey("1");
    await renderOnce();
    const logged = app.debugRoomLog.map((e) => e.text);
    expect(logged).toContain(t("reflection.result", { effects: "Faith +3   ·   Fear +5" }));
  });

  test("a hidden answer leaves contiguous digits, and a Night and Silence member brings the fourth with its label", async () => {
    const without = await exitApp(true, "cursed-shrine");
    expect(exitFooter(without.game)).toBe("[1-3] Choose   [Enter] Leave without a word");
    expect(exitMain(without.game)).not.toContain("[4]");
    without.mockInput.pressKey("4");
    await without.renderOnce();
    expect(without.game.state.pendingEventExit).not.toBeNull();
    expect(without.game.state.eventReflectionStances).toEqual({});

    const withMember = await exitApp(true, "cursed-shrine", [classOfReligion("night-and-silence")[0]!, ...LIGHT_AND_FURY_PARTY.slice(0, 3)]);
    expect(exitFooter(withMember.game)).toBe("[1-4] Choose   [Enter] Leave without a word");
    expect(exitMain(withMember.game)).toContain("[4] Night and Silence · You raise a hand at arm's length until it covers the open eye.\n      Faith +6   ·   Fear +5");
    withMember.mockInput.pressKey("4");
    await withMember.renderOnce();
    expect(withMember.game.state.eventReflectionStances["cursed-shrine"]).toBe("devout");
    expect(withMember.game.state.pendingEventExit).toBeNull();
  });

  test("a rolled answer renders both branches with their odds", async () => {
    const { game } = await exitApp(true, "merchant");
    expect(exitMain(game)).toContain("50%: Fear −5   ·   50%: Fear +10");
  });
});

describe("Camp reflection screen", () => {
  const plain = (out: string | StyledText) => (typeof out === "string" ? out : out.chunks.map((c) => c.text).join(""));
  const healer = CLASSES.find((c) => c.religionId === "plague-and-healing")!.id;

  async function campApp(party: string[]) {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 100, height: 40 });
    const game = new Game(7, party);
    game.state.combat = null;
    game.state.pendingCampReflectionTier = 3;
    const app = new App(renderer, game);
    await renderOnce();
    return { app, game, mockInput, renderOnce };
  }

  test("tier 3 with a Plague and Healing member offers four answers, the fourth under its label", async () => {
    const { app, game } = await campApp([healer, "knight", "viking", "acolyte"]);
    expect(app.debugUiState.kind).toBe("campReflection");
    expect(plain(campReflectionScreen.renderMain(game, { kind: "campReflection" }))).toBe(
      [
        "Whoever was closest paid today. At camp, the rest of you kept eating.",
        "",
        "[1] You put your bowl down and look at the one who paid.",
        "      Faith +10   ·   Satiety −10",
        "[2] You pass them the bread.",
        "      HP +10% (most hurt)   ·   Satiety −5",
        "[3] You look at your own hands, turning them over once.",
        "      50%: Faith +6   ·   50%: Fear +10",
        "[4] Plague and Healing · You clean and bind the hand of the one who paid.",
        "      HP +20% (most hurt)   ·   MP −10% (Plague and Healing)",
      ].join("\n")
    );
    expect(campReflectionScreen.renderFooter(game)).toBe("[1-4] Choose");
  });

  test("without that member tier 3 offers three answers and the fourth digit does nothing", async () => {
    const { game, mockInput, renderOnce } = await campApp(["knight", "viking", "acolyte", "mage"]);
    expect(campReflectionScreen.renderFooter(game)).toBe("[1-3] Choose");
    mockInput.pressKey("4");
    await renderOnce();
    expect(game.state.pendingCampReflectionTier).toBe(3);
    mockInput.pressKey("2");
    await renderOnce();
    expect(game.state.pendingCampReflectionTier).toBeNull();
  });
});

describe("skill detail for a status chosen by the target's role", () => {
  test("names the stats the role-picked statuses raise", () => {
    const skill = getSkill("ode-to-the-unbroken");
    const effect = skill.effects!.find((e) => e.statusByTargetRole)!;
    const line = skillEffectLine(effect, skill)!;
    expect(line).toContain("100%: Raises the ally's attack, magic power or defense by its role (2t) to an ally");
  });
});
