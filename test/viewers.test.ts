import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { getRoom } from "../src/engine/dungeon";
import { startCombat } from "../src/engine/combat";
import { spawnMonster, MONSTER_ARCHETYPES } from "../src/data/monsters";
import { loadProfile, parseProfile, saveProfile } from "../src/engine/profile";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { t } from "../src/data/strings";

async function boot(game: Game, height = 45) {
  const setup = await createTestRenderer({ width: 150, height });
  const app = new App(setup.renderer, game);
  await setup.renderOnce();
  const press = async (key: string) => {
    setup.mockInput.pressKey(key);
    await setup.renderOnce();
  };
  const escape = async () => {
    setup.mockInput.pressEscape();
    // A lone Esc reaches the handler only once the parser stops waiting for an escape sequence.
    await new Promise((resolve) => setTimeout(resolve, 50));
    await setup.renderOnce();
  };
  return { app, frame: setup.captureCharFrame, press, escape };
}

function gameInFight(seed: number, archetypeIds: string[], tier: "normal" | "boss" = "normal"): Game {
  const game = new Game(seed);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const monsters = archetypeIds.map((id) => spawnMonster(id, 1, { tier }));
  game.ctx.monsters.push(...monsters);
  room.type = "combat";
  room.monsterIds = monsters.map((m) => m.id);
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  return game;
}

/** The heading up to the race, which varies with the spawned sub-race. */
const headingStart = (name: string, tier: string): string => t("ui.monsterInfoHeading", { name, tier, nature: "\u0000" }).split("\u0000")[0]!;

const panelOf = (frame: string, title: string): string => {
  const rows = frame.split("\n");
  const top = rows.findIndex((r) => r.includes(`─${title}`));
  const left = rows[top]!.indexOf(`─${title}`) - 1;
  const right = rows[top]!.indexOf("┐", left);
  const bottom = rows.findIndex((r, i) => i > top && r[left] === "└");
  return rows.slice(top + 1, bottom).map((r) => r.slice(left + 1, right)).join("\n");
};

describe("floor map viewer", () => {
  test("[p] draws the floor on the Battlefield and its summary in the Dungeon panel, and [Esc] goes back", async () => {
    const game = new Game(11);
    game.state.combat = null;
    getRoom(game.state.floor, game.state.currentRoomId).cleared = true;
    const { app, frame, press, escape } = await boot(game);
    expect(app.debugUiState.kind).toBe("room");
    expect(frame()).toContain(t("ui.hintMap"));

    await press("p");
    expect(app.debugUiState.kind).toBe("floorMap");
    const shown = frame();
    expect(panelOf(shown, t("ui.panelBattlefield"))).toContain(t("ui.floorMapTitle", { depth: game.state.floor.depth }));
    expect(panelOf(shown, t("ui.panelMain"))).toContain(t("ui.floorMapExitsLabel"));
    expect(shown).toContain(t("ui.panelParty"));
    expect(shown).toContain(t("ui.panelMonsters"));

    await escape();
    expect(app.debugUiState.kind).toBe("room");
  });

  test("an unknown room ahead stays unknown on the map's list of ways on", async () => {
    const game = new Game(11);
    game.state.combat = null;
    const here = getRoom(game.state.floor, game.state.currentRoomId);
    here.cleared = true;
    const next = getRoom(game.state.floor, here.connectedRoomIds[0]!);
    next.hidden = true;
    const { app, frame, press } = await boot(game);
    expect(app.debugUiState.kind).toBe("room");
    await press("p");
    expect(frame()).toContain(t("ui.floorMapExitUnknown").trim());
    expect(frame()).not.toContain(next.name);
  });
});

describe("monster viewer", () => {
  test("the Zombie Knight warns about contagion, incubation and the lost turn", async () => {
    const { frame, press } = await boot(gameInFight(3, ["zombie-knight"], "boss"));
    await press("v");
    const main = panelOf(frame(), t("ui.panelMain"));
    expect(main).toContain("Grave Rot");
    expect(main).toContain("Zombie for 1 turn");
    expect(main).toContain("30%");
  });

  test("live status details show the saved Hourkeeper exposure magnitude", async () => {
    const game = gameInFight(3, ["dungeon-rat"]);
    game.ctx.monsters.at(-1)!.activeStatusEffects.push({ statusEffectId: "hourkeepers-opening", turnsRemaining: 2,
      artifactDirectExposurePercent: 31.25 });
    const { frame, press } = await boot(game, 65);
    await press("v");
    expect(panelOf(frame(), t("ui.panelMain"))).toContain("31.25% more direct damage");
  });

  test("[v] in a fight shows the monsters one at a time in the Dungeon panel, a digit picks one, [Esc] returns to the fight", async () => {
    const [first, second] = MONSTER_ARCHETYPES.filter((a) => a.roles.includes("normal"));
    const game = gameInFight(3, [first!.id, second!.id]);
    const { app, frame, press, escape } = await boot(game);
    const before = app.debugUiState.kind;
    expect(frame()).toContain(t("ui.hintMonsters"));

    await press("v");
    expect(app.debugUiState.kind).toBe("monsterInfo");
    const main = panelOf(frame(), t("ui.panelMain"));
    expect(main).toContain(headingStart(first!.name, t("ui.monsterTierNormal")));
    expect(main).toContain(t("ui.characterInfoStatLine", { stat: t("ui.characterInfoStatAttack").padEnd(12), total: game.ctx.monsters.at(-2)!.attack }).trim());
    expect(frame()).toContain(t("ui.panelBattlefield"));

    await press("2");
    expect(panelOf(frame(), t("ui.panelMain"))).toContain(headingStart(second!.name, t("ui.monsterTierNormal")));

    await escape();
    expect(app.debugUiState.kind).toBe(before);
  });

  test("a stat a status effect moved shows its base and the change under it, as on the character info screen", async () => {
    const archetype = MONSTER_ARCHETYPES.find((a) => a.roles.includes("normal"))!;
    const game = gameInFight(4, [archetype.id]);
    const monster = game.ctx.monsters.at(-1)!;
    const buff = STATUS_EFFECTS.find((s) => s.perTurnEffects.some((e) => e.kind === "modifyCombatStat" && e.combatStat === "attack"))!;
    const base = monster.attack;
    monster.attack += 4;
    monster.activeStatusEffects.push({ statusEffectId: buff.id, turnsRemaining: 2, appliedAmounts: { attack: 4 } });
    const { frame, press } = await boot(game);
    await press("v");
    const main = panelOf(frame(), t("ui.panelMain"));
    expect(main).toContain(t("ui.characterInfoStatLine", { stat: t("ui.characterInfoStatAttack").padEnd(12), total: base + 4 }).trim());
    expect(main).toContain(`${base} ${t("ui.characterInfoStatTag", { sign: "+", amount: 4 })}`);
    expect(main).not.toContain(`${monster.defense} (`);
  });

  test("accuracy sits under speed in the bestiary, and under the Initiative it makes in a fight", async () => {
    const archetype = MONSTER_ARCHETYPES.find((a) => a.roles.includes("normal"))!;
    const line = (key: string, total: number) => t("ui.characterInfoStatLine", { stat: t(key).padEnd(12), total }).trim();
    const under = (panel: string, speed: number, between: string[] = []) => {
      const rows = panel.split("\n").map((r) => r.trim());
      const at = rows.indexOf(line("ui.characterInfoStatSpeed", speed));
      expect(at).toBeGreaterThanOrEqual(0);
      expect(rows.slice(at + 1, at + 2 + between.length)).toEqual([...between, line("ui.characterInfoStatAccuracy", archetype.baseAccuracy)]);
    };

    const fight = gameInFight(6, [archetype.id]);
    const live = await boot(fight);
    await live.press("v");
    const { speed } = fight.ctx.monsters.at(-1)!;
    under(panelOf(live.frame(), t("ui.panelMain")), speed, [line("ui.characterInfoStatInitiative", speed)]);

    const game = new Game(11);
    game.state.combat = null;
    getRoom(game.state.floor, game.state.currentRoomId).cleared = true;
    game.seenMonsterIds = [archetype.id];
    const { frame, press } = await boot(game);
    await press("p");
    await press("v");
    await press("1");
    under(panelOf(frame(), t("ui.panelMain")), archetype.baseSpeed);
  });

  test("a fight adds its monsters to the slot's bestiary, kept in the profile, without any screen", () => {
    const archetype = MONSTER_ARCHETYPES.find((a) => a.roles.includes("normal"))!;
    const game = gameInFight(5, [archetype.id]);
    game.currentSaveSlot = "slot5";
    saveProfile("slot5", { ...loadProfile("slot5"), seenMonsterIds: [] });
    game.seenMonsterIds = [];
    game.resolve();
    expect(game.seenMonsterIds).toEqual([archetype.id]);
    expect(loadProfile("slot5").seenMonsterIds).toEqual([archetype.id]);
  });

  test("a run loaded mid-fight notes the monsters it is fighting", () => {
    const archetype = MONSTER_ARCHETYPES.find((a) => a.roles.includes("normal"))!;
    const fighting = gameInFight(9, [archetype.id]);
    const loaded = new Game(9, undefined, { state: fighting.state, monsters: fighting.ctx.monsters, summons: fighting.ctx.summons, rngState: 1, playTimeSec: 0 });
    expect(loaded.seenMonsterIds).toContain(archetype.id);
  });

  test("the bestiary lists what was fought, opens an entry, and backs out one step at a time", async () => {
    const game = new Game(11);
    game.state.combat = null;
    getRoom(game.state.floor, game.state.currentRoomId).cleared = true;
    const known = MONSTER_ARCHETYPES.slice(0, 2);
    game.seenMonsterIds = known.map((a) => a.id);
    const { app, frame, press, escape } = await boot(game);
    expect(app.debugUiState.kind).toBe("room");

    await press("p");
    await press("v");
    expect(app.debugUiState.kind).toBe("bestiary");
    expect(frame()).toContain(t("ui.bestiaryHeading", { seen: 2, total: MONSTER_ARCHETYPES.length }));
    expect(frame()).not.toContain(MONSTER_ARCHETYPES[2]!.name);

    await press("1");
    const entry = panelOf(frame(), t("ui.panelMain"));
    expect(entry).toContain(t("ui.characterInfoStatLine", { stat: t("ui.monsterStatHp").padEnd(12), total: known[0]!.baseHp }).trim());
    expect(entry).toContain(t("ui.monsterBaseStatsNote").trim());

    await escape();
    expect(app.debugUiState.kind).toBe("bestiary");
    await escape();
    expect(app.debugUiState.kind).toBe("room");
  });

  test("a profile keeps only monsters still in the catalog, each once", () => {
    const id = MONSTER_ARCHETYPES[0]!.id;
    expect(parseProfile(JSON.stringify({ seenMonsterIds: [id, "no-such-monster", id] })).seenMonsterIds).toEqual([id]);
    expect(parseProfile(JSON.stringify({})).seenMonsterIds).toEqual([]);
  });
});
