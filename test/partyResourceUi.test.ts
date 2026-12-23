import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { startCombat } from "../src/engine/combat";
import { spawnMonster } from "../src/data/monsters";
import { getRoom } from "../src/engine/dungeon";
import { getClass } from "../src/data/classes";
import { createCharacter } from "../src/engine/party";

async function fight(classIds: string[], level: number, inCombat = true, resource?: number) {
  const harness = await createTestRenderer({ width: 150, height: 45 });
  const game = new Game(3, classIds);
  game.state.party.forEach((c, i) => {
    game.state.party[i] = createCharacter(c.id, c.name, getClass(c.classId), level);
  });
  game.ctx.party.splice(0, game.ctx.party.length, ...game.state.party);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const rat = spawnMonster("dungeon-rat", 1);
  rat.maxHp = rat.hp = 1e5;
  game.ctx.monsters.push(rat);
  room.monsterIds = [rat.id];
  room.cleared = false;
  game.state.combat = inCombat ? startCombat(room.id, [rat.id], game.ctx, false) : null;
  if (resource !== undefined) game.state.combat!.partyResource!.value = resource;
  const app = new App(harness.renderer, game, { autoReveal: false });
  await harness.renderOnce();
  return { ...harness, app, game };
}

const firstLine = (frame: string) => frame.split("\n").find((line) => line.includes("Satiety")) ?? "";

describe("the Fervor chunk in the header", () => {
  test("a fight with a level-5 Bard ends the first line with Faith and Fervor", async () => {
    const { captureCharFrame, renderer, game } = await fight(["bard", "knight", "mage", "rogue"], 5);
    expect(firstLine(captureCharFrame())).toMatch(new RegExp(`Faith ${Math.floor(game.state.faith)}  Fervor 10/30`));
    renderer.destroy();
  });

  test("the shown value rounds down", async () => {
    const { captureCharFrame, renderer } = await fight(["bard", "knight", "mage", "rogue"], 5, true, 18.9);
    expect(firstLine(captureCharFrame())).toContain("Fervor 18/30");
    renderer.destroy();
  });

  test("no Bard in the party means no Fervor chunk", async () => {
    const { captureCharFrame, renderer } = await fight(["paladin", "knight", "mage", "rogue"], 5);
    expect(firstLine(captureCharFrame())).not.toContain("Fervor");
    renderer.destroy();
  });

  test("outside a fight there is no Fervor chunk", async () => {
    const { captureCharFrame, renderer } = await fight(["bard", "knight", "mage", "rogue"], 5, false);
    expect(firstLine(captureCharFrame())).not.toContain("Fervor");
    renderer.destroy();
  });
});
