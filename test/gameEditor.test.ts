import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BACKDROPS } from "../src/data/backdrops";
import { BALANCE } from "../src/data/balanceConfig";
import { BATTLEFIELD_CONTENT_WIDTH, DIVIDER_WIDTH, ICON_BAND_ROWS, SLOT_WIDTH, battlefieldSlotGap } from "../src/ui/layout";
import { compositeSpriteRow, MAX_BOSS_HEIGHT, spriteForClass, spriteForMonster } from "../src/ui/sprites";
import { previewScene } from "../tools/game-editor/backdropPreview";
import { nestedBalanceError } from "../tools/game-editor/balanceCheck";

test("a full backdrop preview keeps every enemy pixel at its in-game position", () => {
  const party = ["knight", "plague-doctor", "viking", "paladin"];
  const monsters = Array.from({ length: 3 }, () => ({ id: "vampire-lord", tier: "elite" as const }));
  const height = ICON_BAND_ROWS + MAX_BOSS_HEIGHT;
  const partySprites = party.map(spriteForClass);
  const monsterSprites = monsters.map((m) => spriteForMonster(m.id, m.tier));
  const gap = battlefieldSlotGap(partySprites, monsterSprites);
  const partyRow = compositeSpriteRow(partySprites, SLOT_WIDTH, height, gap);
  const enemyRows = compositeSpriteRow(monsterSprites, SLOT_WIDTH, height, gap);
  const enemyLeft = partyRow[0]!.reduce((width, chunk) => width + chunk.text.length, 0) + DIVIDER_WIDTH;
  const grid = previewScene(BACKDROPS, Object.keys(BACKDROPS.scenes)[0]!, { dimmed: false, shadow: false, party, monsters });
  for (const row of grid) expect(row).toHaveLength(BATTLEFIELD_CONTENT_WIDTH);
  let pixels = 0;
  for (const [y, row] of enemyRows.entries()) {
    let x = enemyLeft;
    for (const chunk of row) {
      if (chunk.bg) {
        const color = "#" + chunk.bg.toInts().slice(0, 3).map((value) => value.toString(16).padStart(2, "0")).join("");
        for (let i = 0; i < chunk.text.length; i++) {
          expect(grid[y]?.[x + i]?.bg).toBe(color);
          pixels++;
        }
      }
      x += chunk.text.length;
    }
  }
  expect(pixels).toBeGreaterThan(0);
});

test("the editor refuses nested balance edits the game would reject at startup", () => {
  const balance = JSON.parse(readFileSync(new URL("../data/balance-config.json", import.meta.url), "utf8")) as Record<string, Record<string, Record<string, Record<string, number>>>>;
  const live = JSON.stringify(BALANCE);
  expect(nestedBalanceError(balance)).toBeNull();
  for (const [stat, size, value] of [["faith", "small", 0], ["faith", "large", 2], ["fear", "large", 1]] as const) {
    const patched = structuredClone(balance);
    patched.reflection!.effectSizes![stat]![size] = value;
    expect(nestedBalanceError(patched), `${stat}.${size} = ${value}`).not.toBeNull();
  }
  expect(JSON.stringify(BALANCE)).toBe(live);
});
