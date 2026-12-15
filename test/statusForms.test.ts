import { afterAll, describe, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { getClass } from "../src/data/classes";
import { FORMS, activeSpriteId, getForm } from "../src/data/forms";
import { leaveForm, wearShape } from "../src/engine/forms";
import { FORM_SPRITES, spriteForClass } from "../src/ui/sprites";
import { snapshotCombatants, startCombat } from "../src/engine/combat";
import { runInSession } from "../src/engine/logSession";
import { spawnMonster } from "../src/data/monsters";
import { getRoom } from "../src/engine/dungeon";
import { effectiveAttackRange, targetingWeight } from "../src/engine/monsterAI";
import type { Sprite } from "../src/ui/sprites";
import { makeCtx, spawnInto } from "./helpers";

const FORM = "fx-form-sprite";
const FORM_COLOR = "#123456";
const classSprite = spriteForClass("mage");
FORM_SPRITES[FORM] = { palette: Object.fromEntries(Object.keys(classSprite.palette).map((k) => [k, FORM_COLOR])), rows: classSprite.rows } as Sprite;
FORMS.push({ ...structuredClone(getForm("bear")), id: "fx-shell", spriteId: FORM });

afterAll(() => {
  delete FORM_SPRITES[FORM];
  FORMS.splice(FORMS.findIndex((f) => f.id === "fx-shell"), 1);
});

function mageInParty() {
  const { ctx, party } = makeCtx();
  const mage = party.find((c) => c.classId === "mage")!;
  expect(getClass("mage").attackRange).toBe("ranged");
  return { ctx, mage };
}

describe("form sprite and attack range", () => {
  test("a form's sprite and range replace the class's while it is worn, and return after", () => {
    const { ctx, mage } = mageInParty();
    expect(activeSpriteId(mage)).toBeUndefined();
    expect(effectiveAttackRange(mage)).toBe("ranged");
    wearShape(mage, "fx-shell", []);
    expect(activeSpriteId(mage)).toBe(FORM);
    expect(effectiveAttackRange(mage)).toBe("melee");
    leaveForm(mage, []);
    expect(activeSpriteId(mage)).toBeUndefined();
    expect(effectiveAttackRange(mage)).toBe("ranged");
  });

  test("the range targeting factor treats a shelled ranged character as melee", () => {
    const { ctx, mage } = mageInParty();
    const monster = spawnInto(ctx, "skeleton");
    const others = ctx.party.filter((c) => c !== mage);
    const pool = [mage, ...others];
    const withoutShell = targetingWeight(monster, pool, "melee")(mage);
    wearShape(mage, "fx-shell", []);
    expect(targetingWeight(monster, pool, "melee")(mage)).toBeGreaterThan(withoutShell);
  });

  test("the battlefield draws the form sprite while the form is worn", async () => {
    const { renderer, renderOnce, captureSpans, mockInput } = await createTestRenderer({ width: 150, height: 45 });
    try {
      const game = new Game(7, ["mage", "knight", "rogue", "acolyte"]);
      const room = getRoom(game.state.floor, game.state.currentRoomId);
      const monster = spawnMonster("skeleton", 1);
      game.ctx.monsters.push(monster);
      room.monsterIds = [monster.id];
      room.cleared = false;
      game.state.combat = startCombat(room.id, [monster.id], game.ctx, true);
      const mage = game.ctx.party.find((c) => c.classId === "mage")!;
      const target = RGBA.fromHex(FORM_COLOR);
      const drawn = () => captureSpans().lines.some((line) => line.spans.some((span) => span.bg.equals(target) || span.fg.equals(target)));
      new App(renderer, game);
      await renderOnce();
      expect(drawn()).toBe(false);
      wearShape(mage, "fx-shell", []);
      mockInput.pressKey("i");
      await renderOnce();
      mockInput.pressKey("ESCAPE");
      await renderOnce();
      expect(drawn()).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  test.each([["entering", false], ["leaving", true]] as const)("the Party sidebar replays max HP when %s Bear", async (_direction, leavingBear) => {
    const { renderer, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 45 });
    try {
      const game = new Game(3, ["druid", "knight", "mage", "rogue"]);
      const room = getRoom(game.state.floor, game.state.currentRoomId);
      const monster = spawnMonster("dungeon-rat", 1);
      game.ctx.monsters.push(monster);
      room.monsterIds = [monster.id];
      room.cleared = false;
      const combat = (game.state.combat = startCombat(room.id, [monster.id], game.ctx, false));
      const druid = game.state.party[0]!;
      if (leavingBear) wearShape(druid, "bear", []);
      const before = druid.maxHp;
      const app = new App(renderer, game, { autoReveal: false });
      const revealing = () => app.debugRevealActive;
      await renderOnce();
      while (revealing()) app.tickReveal();
      combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
      runInSession(combat, druid.id, () => {
        if (leavingBear) wearShape(druid, "own-shape", combat.log);
        else wearShape(druid, "bear", combat.log);
      }, { snapshot: () => snapshotCombatants(combat, game.ctx) });
      const after = druid.maxHp;
      expect(after).not.toBe(before);
      const partyHpLine = () => captureCharFrame().split("\n").find((line) => line.includes("HP"))!;
      app.tickReveal();
      await renderOnce();
      expect(revealing()).toBe(true);
      expect(partyHpLine()).toContain(`${before}/${before}`);
      let guard = 0;
      while (revealing() && guard++ < 400) {
        app.tickReveal();
        await renderOnce();
      }
      expect(revealing()).toBe(false);
      expect(partyHpLine()).toContain(`${after}/${after}`);
    } finally {
      renderer.destroy();
    }
  });

  test("a replayed round draws the form its snapshot held, not the one the live state has since gained", async () => {
    const { renderer, renderOnce, captureSpans } = await createTestRenderer({ width: 150, height: 45 });
    try {
      const game = new Game(7, ["mage", "knight", "rogue", "acolyte"]);
      const room = getRoom(game.state.floor, game.state.currentRoomId);
      const monster = spawnMonster("skeleton", 1);
      game.ctx.monsters.push(monster);
      room.monsterIds = [monster.id];
      room.cleared = false;
      const combat = (game.state.combat = startCombat(room.id, [monster.id], game.ctx, true));
      const mage = game.ctx.party.find((c) => c.classId === "mage")!;
      const target = RGBA.fromHex(FORM_COLOR);
      const drawn = () => captureSpans().lines.some((line) => line.spans.some((span) => span.bg.equals(target) || span.fg.equals(target)));
      const app = new App(renderer, game, { autoReveal: false });
      const revealing = () => app.debugRevealActive;
      await renderOnce();
      while (revealing()) app.tickReveal();
      combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
      runInSession(combat, mage.id, () => wearShape(mage, "fx-shell", combat.log), { snapshot: () => snapshotCombatants(combat, game.ctx) });
      app.tickReveal();
      await renderOnce();
      expect(revealing()).toBe(true);
      expect(drawn()).toBe(false);
      let guard = 0;
      while (revealing() && guard++ < 400) {
        app.tickReveal();
        await renderOnce();
      }
      expect(drawn()).toBe(true);
    } finally {
      renderer.destroy();
    }
  });
});
