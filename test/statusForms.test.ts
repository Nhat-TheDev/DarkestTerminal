import { afterAll, describe, expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { getClass } from "../src/data/classes";
import { STATUS_EFFECTS, activeSpriteId, statusAttackRange } from "../src/data/statusEffects";
import { FORM_SPRITES, spriteForClass } from "../src/ui/sprites";
import { applyStatusEffectToActor, expireStatusEffect } from "../src/engine/resolver";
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
STATUS_EFFECTS.push({ id: "fx-shell", name: "Fx Shell", description: "", perTurnEffects: [], spriteId: FORM, attackRange: "melee" });
STATUS_EFFECTS.push({ id: "fx-plain", name: "Fx Plain", description: "", perTurnEffects: [] });
STATUS_EFFECTS.push({ id: "fx-reach", name: "Fx Reach", description: "", perTurnEffects: [], attackRange: "ranged" });

afterAll(() => {
  delete FORM_SPRITES[FORM];
  for (const id of ["fx-shell", "fx-plain", "fx-reach"]) STATUS_EFFECTS.splice(STATUS_EFFECTS.findIndex((s) => s.id === id), 1);
});

function mageWithStatus(...ids: string[]) {
  const { ctx, party } = makeCtx();
  const mage = party.find((c) => c.classId === "mage")!;
  expect(getClass("mage").attackRange).toBe("ranged");
  for (const id of ids) applyStatusEffectToActor(mage, id, 3, { log: [] });
  return { ctx, mage };
}

describe("status sprite and attack range", () => {
  test("a status's form sprite and range replace the class's while it lasts, and return after", () => {
    const { ctx, mage } = mageWithStatus();
    expect(activeSpriteId(mage)).toBeUndefined();
    expect(effectiveAttackRange(mage)).toBe("ranged");
    applyStatusEffectToActor(mage, "fx-shell", 3, { log: [] });
    expect(activeSpriteId(mage)).toBe(FORM);
    expect(effectiveAttackRange(mage)).toBe("melee");
    expireStatusEffect(mage, mage.activeStatusEffects.find((a) => a.statusEffectId === "fx-shell")!, { log: [] });
    expect(activeSpriteId(mage)).toBeUndefined();
    expect(effectiveAttackRange(mage)).toBe("ranged");
  });

  test("the most recently applied status carrying the field wins; one without it is skipped", () => {
    const { mage } = mageWithStatus("fx-shell", "fx-reach", "fx-plain");
    expect(statusAttackRange(mage, "melee")).toBe("ranged");
    expect(effectiveAttackRange(mage)).toBe("ranged");
    expect(activeSpriteId(mage)).toBe(FORM);
  });

  test("the range targeting factor treats a shelled ranged character as melee", () => {
    const { ctx, mage } = mageWithStatus();
    const monster = spawnInto(ctx, "skeleton");
    const others = ctx.party.filter((c) => c !== mage);
    const pool = [mage, ...others];
    const withoutShell = targetingWeight(monster, pool, "melee")(mage);
    applyStatusEffectToActor(mage, "fx-shell", 3, { log: [] });
    expect(targetingWeight(monster, pool, "melee")(mage)).toBeGreaterThan(withoutShell);
  });

  test("the battlefield draws the form sprite while the status lasts", async () => {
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
      applyStatusEffectToActor(mage, "fx-shell", 3, { log: [] });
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
      if (leavingBear) applyStatusEffectToActor(druid, "bear", null, { log: [] });
      const before = druid.maxHp;
      const app = new App(renderer, game, { autoReveal: false });
      const revealing = () => app.debugRevealActive;
      await renderOnce();
      while (revealing()) app.tickReveal();
      combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
      runInSession(combat, druid.id, () => {
        if (leavingBear) expireStatusEffect(druid, druid.activeStatusEffects.find((status) => status.statusEffectId === "bear")!, { log: combat.log });
        else applyStatusEffectToActor(druid, "bear", null, { log: combat.log });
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
      runInSession(combat, mage.id, () => applyStatusEffectToActor(mage, "fx-shell", 3, { log: combat.log }), { snapshot: () => snapshotCombatants(combat, game.ctx) });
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
