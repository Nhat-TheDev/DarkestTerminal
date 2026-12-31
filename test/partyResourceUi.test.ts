import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { startCombat } from "../src/engine/combat";
import { spawnMonster } from "../src/data/monsters";
import { SUMMON_ARCHETYPES } from "../src/data/summons";
import { getRoom } from "../src/engine/dungeon";
import { CLASSES, getClass } from "../src/data/classes";
import { abilityName, getAbilityAtLevel, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { MAX_LEVEL } from "../src/data/levelGrowth";
import { t } from "../src/data/strings";
import { renderMain } from "../src/ui/screens/combat";
import { MAIN_TEXT_WIDTH, PARTY_PANEL_WIDTH } from "../src/ui/layout";
import { counterLimit } from "../src/engine/abilityCounters";
import type { AbilityFightState, Character, Id } from "../src/types";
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

describe("an ability's endings at 150x45", () => {
  // The longest name a hero can have, hurt so that a heal from a counter goes to them.
  const WOUNDED = [...CLASSES].sort((a, b) => b.name.length - a.name.length)[0]!.id;

  /** `classId` first, each hero of `carried` with their ability at +5 from the start of the fight. */
  async function showing(classId: Id, carried: (Id | undefined)[], height = 45) {
    const harness = await createTestRenderer({ width: 150, height });
    const party = [...new Set([classId, WOUNDED, "knight", "mage", "rogue", "archer"])].slice(0, 4);
    const game = new Game(3, party);
    game.state.party.forEach((c, i) => {
      game.state.party[i] = createCharacter(c.id, c.name, getClass(c.classId), MAX_LEVEL);
      Object.assign(game.state.party[i]!, { equippedAbilityId: carried[i], equippedAbilityLevel: MAX_ABILITY_LEVEL });
    });
    game.ctx.party.splice(0, game.ctx.party.length, ...game.state.party);
    const rat = spawnMonster("dungeon-rat", 1);
    rat.maxHp = rat.hp = 1e5;
    game.ctx.monsters.push(rat);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.monsterIds = [rat.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);
    const app = new App(harness.renderer, game, { autoReveal: false });
    return {
      game,
      hero: game.state.party[0]!,
      /** The screen's own lines, each asserted to be on the terminal. */
      async lines(kind: "pickSkill" | "pickAction"): Promise<string[]> {
        const ui = { kind, actorRef: { kind: "character" as const, id: game.state.party[0]!.id } };
        app.setUi(ui);
        // A key the screen ignores, so the app draws it.
        harness.mockInput.pressKey("z");
        await harness.renderOnce();
        const frame = harness.captureCharFrame();
        const out = renderMain(game, ui);
        const lines = (typeof out === "string" ? out : out.chunks.map((chunk) => chunk.text).join("")).split("\n").filter((line) => line !== "");
        for (const line of lines) {
          expect(line.length, line).toBeLessThanOrEqual(MAIN_TEXT_WIDTH);
          expect(frame, `${classId} ${carried.join()}: ${line}`).toContain(line);
        }
        expect(frame).not.toContain(t("ui.panelMainMoreBelow"));
        return lines;
      },
      frame: harness.captureCharFrame,
      renderer: harness.renderer,
    };
  }

  const every = (getAbilityAtLevel("quickened-pulse", MAX_ABILITY_LEVEL).effects.find((e) => e.kind === "repeatAction") as { every: number }).every;
  const cases: [Id, (hero: Character, party: Character[]) => Partial<AbilityFightState>, string][] = [
    ["quickened-pulse", () => ({ actionsTaken: every - 1 }), t("ui.releaseTwice")],
    ["vampiric-discipline", (hero, party) => {
      party.filter((c) => c !== hero).sort((a, b) => b.name.length - a.name.length)[0]!.hp = 1;
      return { counters: { blood: 999 } };
    }, t("ui.releaseHeal", { target: "", amount: "" }).split("  ")[0]!],
    ["bitter-marrow", () => ({ counters: { marrow: 5 } }), t("ui.releaseBlast.marrow")],
    ["thunderous-aura", () => ({ counters: { charge: 7 } }), t("ui.releaseBlast.charge", { points: 7 })],
    ["thunderous-aura", () => ({ counters: { charge: 8 } }), t("ui.releaseBlastWidened.charge")],
    ["shed-stone", () => ({}), t("ui.releaseShell")],
  ];

  test.each(cases)("%s: every class's skill list is read whole", async (abilityId, state, ending) => {
    for (const cls of CLASSES) {
      const screen = await showing(cls.id, [abilityId]);
      try {
        const { hero, game } = screen;
        game.state.combat!.abilityFight = {
          ...game.state.combat!.abilityFight,
          [hero.id]: { damagingActions: 0, ...game.state.combat!.abilityFight?.[hero.id], ...state(hero, game.state.party) },
        };
        hero.mp = hero.maxMp;
        const text = (await screen.lines("pickSkill")).join(" ").replace(/\s+/g, " ");
        expect(text, cls.id).toContain(ending);
      } finally {
        screen.renderer.destroy();
      }
    }
  });

  /** The party panel's rows with the first hero's ability on it, `living` heroes standing. */
  async function panel(abilityId: Id, living: number, height: number, extra: { statuses?: boolean; summon?: boolean }) {
    const screen = await showing("viking", [abilityId], height);
    try {
      const { game, hero, lines, frame } = screen;
      for (const [i, c] of game.state.party.entries()) {
        if (i >= living) Object.assign(c, { hp: 0, isAlive: false });
        c.activeStatusEffects = extra.statuses ? ["slowed", "blinded"].map((statusEffectId) => ({ statusEffectId, turnsRemaining: 3 })) : [];
      }
      game.ctx.summons.length = 0;
      if (extra.summon) game.ctx.summons.push({ id: "made-summon", name: "Made Helper", archetypeId: SUMMON_ARCHETYPES.find((a) => !a.passive)!.id, ownerId: hero.id, hp: 40, maxHp: 40, actionsTaken: 0, maxActions: 3 } as (typeof game.ctx.summons)[number]);
      const max = counterLimit(hero, "blood") || 0;
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, counters: { blood: max } } };
      await lines("pickAction");
      return { rows: frame().split("\n").map((line) => line.slice(0, PARTY_PANEL_WIDTH)), count: `${max}/${max}` };
    } finally {
      screen.renderer.destroy();
    }
  }

  const crowded = [2, 3, 4].flatMap((living) => [45, 50].flatMap((height) => [
    [living, height, "two statuses each", { statuses: true }],
    [living, height, "a summon", { summon: true }],
    [living, height, "two statuses each and a summon", { statuses: true, summon: true }],
  ] as const));

  test.each(crowded)("%d living at %d rows with %s: the ability's count costs the party panel nothing", async (living, height, _, extra) => {
    // An ability with no count takes one row, whatever the panel's height.
    const plain = await panel("executioners-instinct", living, height, extra);
    const counted = await panel("vampiric-discipline", living, height, extra);
    const rest = (rows: string[]) => rows.filter((row) => !/Vampiric|Executioner|\d+\/\d+ *.?$/.test(row) || /HP|MP|Made Helper/.test(row)).map((row) => row.trim()).filter((row) => row && row !== "│" && !/^│ *│$/.test(row));
    expect(rest(counted.rows)).toEqual(rest(plain.rows));
    const shown = (rows: string[], name: string) => rows.some((row) => row.includes(name));
    expect(shown(counted.rows, counted.count)).toBe(shown(plain.rows, "Executioner"));
  });

  test("a count too long to stand beside the ability's name goes under it where a row is spare", async () => {
    const { rows, count } = await panel("vampiric-discipline", 2, 45, {});
    expect(rows.some((row) => row.includes(abilityName("vampiric-discipline", MAX_ABILITY_LEVEL)) && !row.includes(count))).toBe(true);
    expect(rows.some((row) => row.includes(count) && !row.includes("Vamp"))).toBe(true);
  });

  test("with no row to spare the name is cut short and the count stays whole", async () => {
    const { rows, count } = await panel("vampiric-discipline", 3, 45, { statuses: true });
    const row = rows.find((line) => line.includes("Vamp"))!;
    expect(row).toContain(count);
    expect(row).toContain("+5");
    expect(row).not.toContain(abilityName("vampiric-discipline", MAX_ABILITY_LEVEL));
  });

  test("the turn screen shows every hero's count whole", async () => {
    for (const [classId, ...carried] of [
      ["viking", "shed-stone", "vampiric-discipline", "battle-scholar", "thunderous-aura"],
      ["viking", "bitter-marrow", "quickened-pulse", "phantom-reflexes", "thunderous-aura"],
    ] as const) {
      const screen = await showing(classId!, carried);
      try {
        const lines = await screen.lines("pickAction");
        for (const hero of screen.game.state.party) expect(lines.some((line) => line.startsWith(`  ${hero.name}: `)), hero.name).toBe(true);
      } finally {
        screen.renderer.destroy();
      }
    }
  });
});
