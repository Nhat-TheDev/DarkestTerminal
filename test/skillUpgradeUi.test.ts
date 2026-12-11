import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { KeyEvent } from "@opentui/core";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { startCombat } from "../src/engine/combat";
import { spawnMonster } from "../src/data/monsters";
import { getRoom } from "../src/engine/dungeon";
import { getSummonArchetype, getSummonCast } from "../src/data/summons";
import { getSkill } from "../src/data/classes";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { renderMain as renderCombat } from "../src/ui/screens/combat";
import { skillEntries } from "../src/ui/state";

const SUMMONING_SKILL = "key-wound-automaton";

async function clockFight(level: number, gears: number) {
  const harness = await createTestRenderer({ width: 150, height: 47 });
  const game = new Game(3, ["clockmaker", "knight", "mage", "rogue"]);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const rat = spawnMonster("dungeon-rat", 1);
  rat.maxHp = rat.hp = 1e5;
  game.ctx.monsters.push(rat);
  room.monsterIds = [rat.id];
  room.cleared = false;
  const clock = game.state.party[0]!;
  clock.level = level;
  clock.mp = clock.maxMp = 500;
  for (const id of ["flung-cog", "limpet-charge", "underfoot-mines", SUMMONING_SKILL]) if (!clock.unlockedSkillIds.includes(id)) clock.unlockedSkillIds.push(id);
  for (let i = 0; i < gears; i++) applyStatusEffectToActor(clock, "gear", 99, { log: [] });
  game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);
  const app = new App(harness.renderer, game, { autoReveal: false });
  await harness.renderOnce();
  const press = async (key: string) => {
    // A lone Esc from the mock input waits on the parser's escape-sequence timeout; emitting the event directly keeps the test off the clock.
    if (key === "ESCAPE")
      harness.renderer.keyInput.emit("keypress", new KeyEvent({ name: "escape", ctrl: false, meta: false, shift: false, option: false, sequence: "\x1b", number: false, raw: "\x1b", eventType: "press", source: "raw" }));
    else harness.mockInput.pressKey(key);
    await harness.renderOnce();
  };
  const openSkill = async (skillId: string) => {
    await press("1");
    await press(String(skillEntries(clock).findIndex((s) => s.id === skillId) + 1));
    expect(app.debugUiState.kind).toBe("skillDetail");
  };
  return { game, app, clock, rat, press, openSkill, frame: () => harness.captureCharFrame(), renderer: harness.renderer };
}

const UPGRADE_LINE = /\[g\] Upgrade \(1 Gear, (\d+) left\)/;

describe("skill info screen: a mine laid on the field", () => {
  test("the effect reads as laying the mine on the field, with its chance and blast below", async () => {
    const fight = await clockFight(1, 0);
    await fight.openSkill("underfoot-mines");
    const frame = fight.frame();
    expect(frame).toContain("Lays Underfoot Mine (3t) on the field");
    expect(frame).toContain("60% chance to go off each time a monster makes a damaging action");
  });
});

describe("skill info screen: Gear upgrade", () => {
  test("the upgrade line shows under Use with the stacks left, only with a Gear in hand", async () => {
    const withGears = await clockFight(1, 3);
    await withGears.openSkill("limpet-charge");
    const lines = withGears.frame().split("\n");
    const use = lines.findIndex((l) => l.includes("  [Enter] Use"));
    expect(lines[use + 1]).toContain("  [g] Upgrade (1 Gear, 3 left)");
    withGears.renderer.destroy();

    const none = await clockFight(1, 0);
    await none.openSkill("limpet-charge");
    expect(none.frame()).not.toContain("[g]");
    none.renderer.destroy();
  });

  test("the basic attack is never offered an upgrade, and neither is a class without Gears", async () => {
    const fight = await clockFight(1, 3);
    await fight.openSkill("flung-cog");
    expect(fight.frame()).not.toContain("[g]");
    fight.renderer.destroy();

    const game = new Game(3, ["knight", "mage", "rogue", "acolyte"]);
    const knight = game.state.party[0]!;
    applyStatusEffectToActor(knight, "gear", 99, { log: [] });
    const skill = skillEntries(knight)[1]!;
    const text = renderCombat(game, { kind: "skillDetail", actorRef: { kind: "character", id: knight.id }, skill }) as string;
    expect(text).not.toContain("[g]");
  });

  test("g redraws the screen at the next rank and reads Downgrade; g again restores it", async () => {
    const fight = await clockFight(1, 3);
    await fight.openSkill("limpet-charge");
    const before = fight.frame();
    expect(before).toContain("blows on the bearer for 10 + 60%");
    expect(before).toContain("MP Cost: 7");

    await fight.press("g");
    const after = fight.frame();
    expect(after).toContain("[g] Downgrade");
    expect(after).not.toContain("[g] Upgrade");
    expect(after).toContain("blows on the bearer for 14 + 70%");
    expect(after).toContain("MP Cost: 7");

    await fight.press("g");
    expect(fight.frame()).toBe(before);
    fight.renderer.destroy();
  });

  test("at the top rank the upgrade displays the authored fourth rank", async () => {
    const fight = await clockFight(15, 2);
    await fight.openSkill("limpet-charge");
    expect(fight.frame()).toContain("blows on the bearer for 18 + 80%");
    await fight.press("g");
    expect(fight.frame()).toContain("blows on the bearer for 22 + 95%");
    fight.renderer.destroy();
  });

  test("Enter queues the cast upgraded only while the toggle is on", async () => {
    const plain = await clockFight(1, 3);
    await plain.openSkill("underfoot-mines");
    await plain.press("RETURN");
    expect(plain.game.state.combat!.queuedActions[0]!.upgraded).toBeUndefined();
    plain.renderer.destroy();

    const upgraded = await clockFight(1, 3);
    await upgraded.openSkill("underfoot-mines");
    await upgraded.press("g");
    await upgraded.press("RETURN");
    expect(upgraded.game.state.combat!.queuedActions[0]!.upgraded).toBe(true);
    upgraded.renderer.destroy();
  });

  test("leaving the screen drops the toggle", async () => {
    const fight = await clockFight(1, 3);
    await fight.openSkill("limpet-charge");
    await fight.press("g");
    expect(fight.frame()).toContain("[g] Downgrade");
    await fight.press("ESCAPE");
    expect(fight.app.debugUiState.kind).toBe("pickSkill");
    await fight.press("2");
    expect(fight.app.debugUiState.kind).toBe("skillDetail");
    expect(fight.frame()).toContain("[g] Upgrade");
    fight.renderer.destroy();
  });

  test("the upgrade line counts the stacks left", async () => {
    const fight = await clockFight(1, 5);
    await fight.openSkill("underfoot-mines");
    expect(UPGRADE_LINE.exec(fight.frame())?.[1]).toBe("5");
    fight.renderer.destroy();
  });
});

describe("Key-Wound Automaton on the skill info screen", () => {
  test("names this round's rolled variant", async () => {
    const fight = await clockFight(10, 0);
    const rolled = fight.game.state.combat!.rolledSummonCasts![fight.clock.id]!;
    const name = getSummonArchetype(getSummonCast(rolled).archetypeId).name;
    await fight.openSkill(SUMMONING_SKILL);
    expect(fight.frame()).toContain(`  • Summons ${name}`);
    expect(fight.frame()).not.toContain(" or ");
    fight.renderer.destroy();
  });

  test("outside a fight it lists the pool", () => {
    const game = new Game(3, ["clockmaker", "knight", "mage", "rogue"]);
    const clock = game.state.party[0]!;
    const text = renderCombat(game, { kind: "skillDetail", actorRef: { kind: "character", id: clock.id }, skill: getSkill(SUMMONING_SKILL) }) as string;
    expect(text).toContain("  • Summons Cog Brawler, Anvil or Skitterer");
  });
});
