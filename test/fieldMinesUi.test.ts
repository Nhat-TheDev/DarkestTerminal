import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import type { TextChunk } from "@opentui/core";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { startCombat } from "../src/engine/combat";
import { spawnMonster } from "../src/data/monsters";
import { getRoom } from "../src/engine/dungeon";
import { fieldMineRow } from "../src/ui/fieldRow";
import { ENEMY_SIDE_WIDTH, SLOT_WIDTH } from "../src/ui/layout";
import type { ActiveStatusEffect } from "../src/types";

const WIDTH = ENEMY_SIDE_WIDTH;
/** The enemy side once a full battlefield drops the gap: three slots, no gap. */
const NARROW = 3 * SLOT_WIDTH;
const text = (row: TextChunk[] | null) => (row ?? []).map((c) => c.text).join("");
const mine = (turns: number, id = "underfoot-mine-iii"): ActiveStatusEffect => ({ statusEffectId: id, turnsRemaining: turns, durationTurns: 3, appliedAmounts: {}, sourceId: "clock" });

describe("the row of mines on the battlefield", () => {
  test("nothing is drawn while no mine is out, and a status that is no mine is ignored", () => {
    expect(fieldMineRow([], WIDTH)).toBeNull();
    expect(fieldMineRow([{ ...mine(2), statusEffectId: "gear" }], WIDTH)).toBeNull();
  });

  test("one mark for each mine, then the turns each has left, longest first, filling the enemy side's width", () => {
    const row = text(fieldMineRow([mine(1), mine(3), mine(2)], WIDTH));
    expect(row.trimEnd()).toBe("▲   ▲   ▲   Mines 3t · 2t · 1t");
    expect(row).toHaveLength(WIDTH);
  });

  test("a crowded field gives up its spacing, then its marks, so the row never outgrows the side", () => {
    const crowded = text(fieldMineRow([mine(3), mine(3), mine(2), mine(2), mine(1)], NARROW));
    expect(crowded.trimEnd()).toBe("▲ ▲ ▲ ▲ ▲   Mines 3t · 3t · 2t · 2t · 1t");
    const many = text(fieldMineRow(Array.from({ length: 12 }, () => mine(3)), NARROW));
    expect(many).toHaveLength(NARROW);
    expect(many.trimEnd()).toBe("Mines ×12");
  });
});

describe("a fight with mines laid", () => {
  test("the mines show above the monsters' labels, and no monster carries one", async () => {
    const harness = await createTestRenderer({ width: 150, height: 45 });
    const game = new Game(3, ["clockmaker", "knight", "mage", "rogue"]);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const rats = [0, 1, 2].map(() => {
      const m = spawnMonster("dungeon-rat", 1);
      game.ctx.monsters.push(m);
      return m;
    });
    room.monsterIds = rats.map((m) => m.id);
    room.cleared = false;
    game.state.combat = startCombat(room.id, rats.map((m) => m.id), game.ctx, false);
    game.state.combat.field = [mine(3), mine(2)];
    new App(harness.renderer, game, { autoReveal: false });
    await harness.renderOnce();
    const lines = harness.captureCharFrame().split("\n");
    const mines = lines.findIndex((l) => l.includes("▲   ▲   Mines 3t · 2t"));
    const labels = lines.findIndex((l) => l.includes("RAT") && l.includes("CM"));
    expect(mines).toBeGreaterThan(0);
    expect(labels).toBe(mines + 1);
    expect(lines.some((l) => l.includes("Underfoot Mine"))).toBe(false);
  });
});
