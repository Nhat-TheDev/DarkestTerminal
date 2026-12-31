import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { KeyEvent } from "@opentui/core";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { applySkillEffects, snapshotCombatants, startCombat } from "../src/engine/combat";
import { runInSession } from "../src/engine/logSession";
import { spawnMonster } from "../src/data/monsters";
import { t } from "../src/data/strings";
import { activeFormId, getClass, getSkill } from "../src/data/classes";
import { getRoom } from "../src/engine/dungeon";
import { skillEntries } from "../src/ui/state";
import { wearOverlay, wearShape } from "../src/engine/forms";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { renderMain } from "../src/ui/screens/combat";
import { previewSkills } from "../src/ui/partySelect";
import type { Character, Monster, SkillDefinition } from "../src/types";
import { pinData } from "./helpers";

pinData(
  [getSkill("trampling-charge"), { ranks: { 0: { effects: { 0: { scalesWithStatusStacks: { percentPerStack: 20 } } } } } }],
);

async function druidFight(form?: "bear" | "lynx", height = 45, extraMonsters: Monster[] = []) {
  const harness = await createTestRenderer({ width: 150, height });
  const game = new Game(3, ["druid", "knight", "mage", "rogue"]);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const rat = spawnMonster("dungeon-rat", 1);
  rat.maxHp = rat.hp = 1e5;
  game.ctx.monsters.push(rat, ...extraMonsters);
  room.monsterIds = [rat.id, ...extraMonsters.map((monster) => monster.id)];
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  const druid = game.state.party[0]!;
  druid.mp = druid.maxMp;
  if (form) wearShape(druid, form, []);
  const app = new App(harness.renderer, game, { autoReveal: false });
  await harness.renderOnce();
  const press = async (key: string) => {
    // A lone Esc from the mock input waits on the parser's escape-sequence timeout; emitting the event directly keeps the test off the clock.
    if (key === "ESCAPE")
      harness.renderer.keyInput.emit("keypress", new KeyEvent({ name: "escape", ctrl: false, meta: false, shift: false, option: false, sequence: "\x1b", number: false, raw: "\x1b", eventType: "press", source: "raw" }));
    else harness.mockInput.pressKey(key);
    await harness.renderOnce();
  };
  const toPicker = async () => {
    await press("1");
    await press(String(skillEntries(druid).findIndex((s) => s.id === "change-of-skin") + 1));
    await press("RETURN");
  };
  const druidRef = { kind: "character" as const, id: druid.id };
  return { ...harness, app, game, druid, druidRef, rat, press, toPicker, frame: () => harness.captureCharFrame() };
}

describe("the shape picker", () => {
  test("a Druid in the Bear shifts to the Lynx by keys, and the round puts it in the Lynx", async () => {
    const { app, frame, press, toPicker, game, druid, rat, renderer } = await druidFight("bear");
    await toPicker();
    expect(app.debugUiState.kind).toBe("pickForm");
    expect(renderMain(game, app.debugUiState as never)).toBe("Choose a shape:\n  [1] Lynx — Light Feet\n  [2] Own shape — Clear Mind");
    expect(frame()).toContain("Choose a shape:");
    expect(frame()).toContain("  [1] Lynx — Light Feet");
    expect(frame()).toContain("  [2] Own shape — Clear Mind");
    expect(frame()).not.toContain("[3]");
    expect(frame()).toContain("[1-2] Shape   [Esc] Back   │   [b] Party   [m] Memory   [p] Map   [v] Monsters");
    await press("1");
    expect(game.state.combat!.queuedActions).toHaveLength(1);
    expect(game.state.combat!.queuedActions[0]!.formId).toBe("lynx");
    expect(app.debugUiState.kind).not.toBe("pickForm");
    for (const c of game.state.party.slice(1)) {
      expect(game.queue({ kind: "character", id: c.id }, skillEntries(c)[0]!.id, [{ kind: "monster", id: rat.id }])).toBeNull();
    }
    game.resolve();
    expect(activeFormId(druid)).toBe("lynx");
    renderer.destroy();
  });

  test("picking the own shape queues it like any other", async () => {
    const { press, toPicker, game, renderer } = await druidFight("bear");
    await toPicker();
    await press("2");
    expect(game.state.combat!.queuedActions[0]).toHaveProperty("formId", "own-shape");
    renderer.destroy();
  });

  test("a Druid in its own shape is offered the Bear and the Lynx", async () => {
    const { frame, press, toPicker, game, renderer } = await druidFight();
    await toPicker();
    expect(frame()).toContain("  [1] Bear — Thick Hide");
    expect(frame()).toContain("  [2] Lynx — Light Feet");
    expect(frame()).not.toContain("Own shape");
    await press("1");
    expect(game.state.combat!.queuedActions[0]!.formId).toBe("bear");
    renderer.destroy();
  });

  test("the picker never offers the shape the Druid is in", async () => {
    for (const [form, offered, hidden] of [
      [undefined, ["Bear", "Lynx"], "Own shape"],
      ["bear", ["Lynx", "Own shape"], "Bear"],
      ["lynx", ["Bear", "Own shape"], "Lynx"],
    ] as const) {
      const { frame, toPicker, renderer } = await druidFight(form);
      await toPicker();
      const picker = frame().split("Choose a shape:")[1]!.split("\n").slice(0, 3).join("\n");
      for (const name of offered) expect(picker).toContain(name);
      expect(picker).not.toContain(hidden);
      renderer.destroy();
    }
  });

  test("Esc goes back to the skill detail without queuing anything", async () => {
    const { app, press, toPicker, game, renderer } = await druidFight("bear");
    await toPicker();
    await press("ESCAPE");
    expect(app.debugUiState.kind).toBe("skillDetail");
    expect(game.state.combat!.queuedActions).toHaveLength(0);
    renderer.destroy();
  });

  test("a digit past the last choice does nothing", async () => {
    const { app, press, toPicker, game, renderer } = await druidFight("bear");
    await toPicker();
    await press("3");
    expect(app.debugUiState.kind).toBe("pickForm");
    expect(game.state.combat!.queuedActions).toHaveLength(0);
    renderer.destroy();
  });
});

describe("the skill detail", () => {
  test("Change of Skin lists every shape it offers", async () => {
    const { game, druidRef, druid, renderer } = await druidFight();
    const skill = skillEntries(druid).find((s) => s.id === "change-of-skin")!;
    const text = renderMain(game, { kind: "skillDetail", actorRef: druidRef, skill }) as string;
    expect(text).toContain("Effects:\n  • Choose a shape and gain its brief bonus: Bear, Lynx or Own shape");
    renderer.destroy();
  });

  test("Trampling Charge states its bonus against Terrified targets", async () => {
    const { game, druidRef, renderer } = await druidFight();
    const text = renderMain(game, { kind: "skillDetail", actorRef: druidRef, skill: getSkill("trampling-charge") }) as string;
    expect(text).toContain("  • +20% of Attack per stack of Terrified on the target");
    renderer.destroy();
  });
});

function panelRows(frame: string, title: string): string[] {
  const rows = frame.split("\n");
  const top = rows.findIndex((row) => row.includes(`─${title}`));
  const left = rows[top]!.indexOf(`─${title}`) - 1;
  const right = rows[top]!.indexOf("┐", left);
  const bottom = rows.findIndex((row, index) => index > top && row[left] === "└");
  return rows.slice(top + 1, bottom).map((row) => row.slice(left + 1, right).trim());
}

describe("the combat sidebars at 150×45", () => {
  test("all four party members keep their vitals visible when they have statuses", async () => {
    const { frame, mockInput, press, game, renderer, renderOnce, resize } = await druidFight("bear");
    for (const member of game.state.party) {
      applyStatusEffectToActor(member, "bark-ward", 2, { log: [] });
      applyStatusEffectToActor(member, "thick-hide", 2, { log: [] });
    }
    await press("1");

    const party = panelRows(frame(), t("ui.panelParty"));
    for (const member of game.state.party) {
      const name = party.findIndex((line) => line.includes(member.name));
      expect(name, member.name).toBeGreaterThanOrEqual(0);
      expect(party[name + 1] ?? "", member.name).toContain(`${member.hp}/${member.maxHp}`);
      expect(party[name + 2]).toContain(`${member.mp}/${member.maxMp}`);
      expect(party[name + 3]).toContain(t("ui.fearStat", { fear: 0 }));
    }
    await press("b");
    for (let i = 0; i < 100; i++) mockInput.pressArrow("down", { shift: true });
    await renderOnce();
    expect(panelRows(frame(), t("ui.panelMain")).join("\n")).toContain("Thick Hide (2 turns)");

    resize(150, 70);
    await renderOnce();
    expect(panelRows(frame(), t("ui.panelParty")).join("\n")).toContain("Thick Hide (2t)");
    renderer.destroy();
  }, 20000);

  test("all three monster HP rows stay visible when multiple Limpet Charges are attached", async () => {
    const extraMonsters = [spawnMonster("dungeon-rat", 1), spawnMonster("dungeon-rat", 1)];
    const { frame, mockInput, press, rat, renderOnce, renderer } = await druidFight(undefined, 45, extraMonsters);
    const monsters = [rat, ...extraMonsters];
    for (const [index, monster] of monsters.entries()) {
      monster.name = `Rat ${index + 1}`;
      monster.hp = index + 1;
      for (let turns = 1; turns <= 6; turns++) applyStatusEffectToActor(monster, "limpet", turns, { log: [] });
    }
    await press("1");

    const sidebar = panelRows(frame(), t("ui.panelMonsters"));
    for (const monster of monsters) {
      const name = sidebar.findIndex((line) => line.includes(monster.name));
      expect(name, monster.name).toBeGreaterThanOrEqual(0);
      expect(sidebar[name + 1]).toContain(`${monster.hp}/${monster.maxHp}`);
    }
    expect(sidebar.join("\n")).toContain("Limpet Charge (1t)");

    await press("v");
    await press("3");
    for (let i = 0; i < 100; i++) mockInput.pressArrow("down", { shift: true });
    await renderOnce();
    expect(panelRows(frame(), t("ui.panelMain")).join("\n")).toContain("Limpet Charge (6t)");
    renderer.destroy();
  }, 20000);
});

describe("shape durations on the status line", () => {
  test.each([["bear", "Bear"], ["lynx", "Lynx"]] as const)("%s has no countdown, while Feral does", async (form, name) => {
    const { druid, frame, press, renderer, renderOnce, mockInput, resize } = await druidFight(form);
    wearOverlay(druid, "feral", 3, []);
    await press("1");
    // The Party panel drops status lines at 45 rows.
    resize(150, 70);
    await renderOnce();
    expect(panelRows(frame(), t("ui.panelParty"))).toContain(`${name}, Feral (3t)`);
    resize(150, 45);
    await renderOnce();

    await press("b");
    const lines = [t("ui.characterInfoListItem", { name }).trim(), t("ui.characterInfoStatusItem", { name: "Feral", turns: 3 }).trim()];
    const seen = new Set<string>();
    for (let i = 0; i < 100 && lines.some((line) => !seen.has(line)); i++) {
      for (const row of panelRows(frame(), t("ui.panelMain"))) seen.add(row);
      mockInput.pressArrow("down", { shift: true });
      await renderOnce();
    }
    for (const line of lines) expect(seen).toContain(line);
    renderer.destroy();
  });
});

describe("a shield on the status line", () => {
  test("the Party and Monsters panels and the character info show what is left", async () => {
    const { frame, press, druid, rat, renderer } = await druidFight(undefined, 90);
    applyStatusEffectToActor(druid, "bark-ward", 2, { log: [] });
    const ward = druid.activeStatusEffects.find((s) => s.statusEffectId === "bark-ward")!;
    ward.shieldRemaining = 30;
    ward.shieldMax = 45;
    applyStatusEffectToActor(druid, "thick-hide", 2, { log: [] });
    applyStatusEffectToActor(rat, "bark-ward", 2, { log: [] });
    const ratWard = rat.activeStatusEffects.find((s) => s.statusEffectId === "bark-ward")!;
    ratWard.shieldRemaining = 21;
    delete ratWard.shieldMax;
    await press("1");
    const text = frame();
    expect(text).toContain("Bark Ward 30/45 (2t)");
    expect(text).toContain("Thick Hide (2t)");
    expect(text).not.toMatch(/Thick Hide \d/);
    expect(text).toContain("Bark Ward 21/21 (2t)");
    await press("b");
    expect(frame()).toContain("Bark Ward 30/45 (2 turns)");
    expect(frame()).toContain("Thick Hide (2 turns)");
    renderer.destroy();
  });
});

describe("the party-select preview", () => {
  test("shows the default form's two skills", () => {
    const druid = getClass("druid");
    expect(previewSkills(druid).map((s) => s.id)).toEqual(["change-of-skin", "sap-of-the-old-root"]);
  });

  test("takes the default form's skill even when another form's skill of that slot is listed first", () => {
    const druid = getClass("druid");
    const reversed = { ...druid, skills: [...druid.skills].reverse() };
    expect(previewSkills(reversed).map((s) => s.id)).toEqual(["change-of-skin", "sap-of-the-old-root"]);
  });

  test("a class without forms still shows its slots 1 and 2", () => {
    const knight = getClass("knight");
    expect(previewSkills(knight).map((s) => s.slot)).toEqual([1, 2]);
  });
});

describe("a hit a shield takes whole", () => {
  test("still plays its attack and reads the absorbed number as the impact", async () => {
    const fight = await druidFight();
    const { app, game, druid, rat, renderOnce, captureCharFrame, press, renderer } = fight;
    const combat = game.state.combat!;
    applyStatusEffectToActor(druid, "bark-ward", 3, { log: [] });
    druid.activeStatusEffects.find((s) => s.statusEffectId === "bark-ward")!.shieldRemaining = 500;
    const strike: SkillDefinition = { id: "test-strike", name: "Test Strike", description: "", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 20, offenseMultiplierPercent: 0 }], slot: 1, unlockLevel: 1 };
    combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
    runInSession(combat, rat.id, () => applySkillEffects(strike, rat as Monster, [druid as Character], combat, game.ctx, combat.log), { snapshot: () => snapshotCombatants(combat, game.ctx) });
    const absorbed = Number(combat.log.find((l) => l.text.includes("absorbs"))!.text.match(/absorbs (\d+) damage/)![1]);
    const hpBefore = druid.hp;
    app.tickReveal();
    await renderOnce();
    let marker: string | null = null;
    let guard = 0;
    while (app.debugRevealActive && guard++ < 400) {
      const match = captureCharFrame().match(/⛨ -(\d+)/);
      if (match && !app.debugRevealHolding) marker = match[1]!;
      app.tickReveal();
      await renderOnce();
    }
    expect(druid.hp).toBe(hpBefore);
    expect(marker).toBe(String(absorbed));
    void press;
    renderer.destroy();
  }, 30000);
});
