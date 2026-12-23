import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import type { StyledText, TextChunk } from "@opentui/core";
import { App } from "../src/ui/app";
import { CLASSES, getSkill, ownPassiveRank, getClass } from "../src/data/classes";
import { expCostForLevel } from "../src/data/levelGrowth";
import { spawnMonster } from "../src/data/monsters";
import { getStatusEffect, statusDisplayName } from "../src/data/statusEffects";
import { resolveRound, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { getRoom } from "../src/engine/dungeon";
import { Game } from "../src/engine/game";
import { applyPartyExp } from "../src/engine/party";
import { applyStatusEffectToActor, expireStatusEffect } from "../src/engine/resolver";
import { gameFromSave, loadSave, saveBody, saveRun } from "../src/engine/save";
import { t } from "../src/data/strings";
import { monsterPanelLines, partyPanelLines } from "../src/ui/panels";
import { renderMain as renderProfile } from "../src/ui/screens/characterInfo";
import { renderMain as renderCombat } from "../src/ui/screens/combat";
import { skillEntries } from "../src/ui/state";
import { MONSTER_HP, scene, statusOf } from "./acceptanceScene";
import { withoutDamageRolls, pinData } from "./helpers";
import { getSummonCast } from "../src/data/summons";

pinData(
  [getClass("mage"), { baseDefense: 5, baseMaxHp: 75 }],
  [getClass("archer").passiveSkill, { ranks: { 1: { focusMax: 2 } } }],
  [getClass("paladin").passiveSkill, { damageShare: { allyBelowHpPercent: 50 }, ranks: { 1: { shareLowHpPercent: 30 } } }],
  [getSummonCast("shadow-clone"), { maxActions: 2 }],
);

withoutDamageRolls();

const plain = (text: StyledText | string) => (typeof text === "string" ? text : text.chunks.map((c) => c.text).join(""));
const rows = (lines: TextChunk[][]) => lines.map((l) => l.map((c) => c.text).join("")).join("\n");
const squash = (text: string) => text.replace(/\s+/g, " ");

function run(classIds: string[], level: number) {
  const game = new Game(3, classIds);
  applyPartyExp(game.state, expCostForLevel(level) - game.state.partyExp);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const rat = spawnMonster("dungeon-rat", 1);
  rat.hp = rat.maxHp = MONSTER_HP;
  game.ctx.monsters.push(rat);
  room.monsterIds = [rat.id];
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  const combat = game.state.combat;
  const fight = { combat, snapshots: null, focus: null } as never;
  const party = () => rows(partyPanelLines(game, fight, 0, 200));
  const monsters = () => rows(monsterPanelLines(game, fight, 200));
  return { game, combat, rat, party, monsters, hero: game.state.party[0]!, actorRef: { kind: "character" as const, id: game.state.party[0]!.id } };
}

describe("a Clone's actions left during the reveal", () => {
  test("shows the count as it stood at that point, not the end of the round", () => {
    const s = run(["ninja", "knight", "mage", "rogue"], 5);
    spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, s.hero, s.combat, s.game.ctx, []);
    const clone = s.game.ctx.summons[0]!;
    const before = clone.maxActions - clone.actionsTaken;
    s.game.resolve();
    expect(clone.maxActions - clone.actionsTaken).toBe(before - 1);

    const snapshots = new Map(s.combat.roundStartSnapshot!.map((c) => [c.id, c]));
    const shown = rows(partyPanelLines(s.game, { combat: s.combat, snapshots, focus: null } as never, 0, 200));
    expect(shown).toContain(t("ui.summonActionsLeft", { left: before }));
    expect(s.party()).toContain(t("ui.summonActionsLeft", { left: before - 1 }));
  });
});

describe("rank, values and next unlock", () => {
  const profileOf = (s: ReturnType<typeof run>) => squash(plain(renderProfile(s.game, { kind: "characterInfo", characterIndex: 0 } as never)));
  const others = (id: string) => ["knight", "mage", "rogue", "acolyte"].filter((o) => o !== id).slice(0, 3);

  test.each(CLASSES.map((c) => c.id))("%s: every rank shows its own values, and reading it changes nothing", (classId) => {
    const texts = [1, 5, 20, 35].map((level, rank) => {
      const s = run([classId, ...others(classId)], level);
      const before = saveBody(s.game);
      const text = profileOf(s);
      expect(text).toContain(`(Rank ${rank}/3)`);
      expect(text.includes("Next rank")).toBe(level < 35);
      s.game.currentSaveSlot = "slot1";
      saveRun(s.game);
      expect(profileOf({ ...s, game: gameFromSave(loadSave("slot1"), "slot1", 3) })).toBe(text);
      s.game.currentSaveSlot = null;
      expect(saveBody(s.game)).toBe(before);
      return text;
    });
    expect(new Set(texts).size).toBe(4);
  });

  test("targeting a Jester skill shows no Face, and cancelling leaves the run untouched", () => {
    const s = run(["jester", "knight", "mage", "rogue"], 20);
    const before = saveBody(s.game);
    const skill = skillEntries(s.hero).find((k) => k.id === "knife-flick")!;
    const screens = [
      { kind: "pickAction", actorRef: s.actorRef },
      { kind: "skillDetail", actorRef: s.actorRef, skill },
      { kind: "pickTarget", actorRef: s.actorRef, source: { kind: "skill", skill: getSkill("knife-flick") }, candidates: s.game.livingEnemyRefs() },
      { kind: "pickAction", actorRef: s.actorRef },
    ].map((ui) => plain(renderCombat(s.game, ui as never)));
    for (const screen of screens) expect(screen).not.toContain("turns the mask");
    expect(screens[3]).toBe(screens[0]!);
    expect(saveBody(s.game)).toBe(before);
  });

  test.each([1, 35])("Lv.%s combat and profile stay inside the narrow terminal", async (level) => {
    const s = run(["clockmaker", "plague-doctor", "jester", "paladin"], level);
    const harness = await createTestRenderer({ width: 150, height: 45 });
    new App(harness.renderer, s.game, { autoReveal: false });
    await harness.renderOnce();
    const frame = harness.captureCharFrame();
    for (const line of frame.split("\n")) expect(line.length).toBeLessThanOrEqual(150);
    for (const c of s.game.state.party) expect(frame).toContain(c.name);
    harness.renderer.destroy();
  });
});

describe("counters, statuses, lock reasons and expiry", () => {
  test.each([
    ["grace", "ally"],
    ["archer-focus", "ally"],
    ["sacred-flame", "foe"],
    ["venom-exposure", "foe"],
    ["flammable", "foe"],
    ["toxic-saturation", "foe"],
    ["systemic-collapse", "foe"],
  ])("%s is on its panel while it lasts and gone once it expires", (statusId, side) => {
    const s = run([statusId === "archer-focus" ? "archer" : "acolyte", "knight", "mage", "rogue"], 5);
    const actor = side === "ally" ? s.hero : s.rat;
    const panel = () => (side === "ally" ? s.party() : s.monsters());
    const name = statusDisplayName(getStatusEffect(statusId));
    const counter = statusId === "archer-focus";
    const shown = counter ? `${name} 1/2` : name;
    expect(panel()).not.toContain(shown);
    applyStatusEffectToActor(actor, statusId, 2, { log: [] });
    expect(panel()).toContain(shown);
    expireStatusEffect(actor, statusOf(actor, statusId)!, { log: [] });
    expect(panel()).not.toContain(shown);
  });

  test("a spent room of repairs reads as none left", () => {
    const s = run(["clockmaker", "knight", "mage", "rogue"], 20);
    const perRoom = ownPassiveRank(s.hero)!.emergencyRepair!.perRoom;
    s.hero.emergencyRepair = { roomUses: perRoom, round: s.combat.roundNumber, roundUses: 0 };
    expect(plain(renderCombat(s.game, { kind: "pickAction", actorRef: s.actorRef } as never))).toContain(`Repairs left 0/${perRoom}`);
  });

  test.each([
    ["press", 0, t("errors.notEnoughDice")],
    ["break", 2, t("errors.notEnoughDice")],
  ] as const)("the %s command names why it is locked", (_command, dice, reason) => {
    const s = run(["jester", "knight", "mage", "rogue"], 5);
    s.hero.dice = dice;
    const skill = skillEntries(s.hero).find((k) => k.id === "knife-flick")!;
    expect(plain(renderCombat(s.game, { kind: "skillDetail", actorRef: s.actorRef, skill } as never))).toContain(reason);
  });

  test("a Grace heal and a shared blow are each logged once, with source, target and amount", () => {
    const s = scene(["acolyte", "paladin", "mage"], 5);
    const [paladin, mage] = [s.get("paladin"), s.get("mage")];
    mage.maxHp = 400;
    mage.hp = 120;
    applyStatusEffectToActor(mage, "grace", 3, { log: [] });
    statusOf(mage, "grace")!.woundGrace = { restorePercent: 25, capMaxHpPercent: 7, fearRelief: 3 };
    const rat = s.rats[0]!;
    rat.activeStatusEffects = [];
    rat.attack = 60;
    s.ctx.rng.weightedPick = ((items: { id?: string }[]) => items.find((i) => i.id === mage.id) ?? items[0]) as never;
    s.ctx.rng.chance = () => false;
    s.ctx.rng.next = () => 0.999;
    resolveRound(s.combat, s.ctx);
    const texts = s.combat.log.map((l) => l.text);
    expect(texts.filter((l) => l.startsWith("Grace closes"))).toEqual([expect.stringMatching(new RegExp(`^Grace closes ${mage.name}'s wound: \\d+ HP\\.$`))]);
    expect(texts.filter((l) => l.includes("of the blow meant for"))).toEqual([expect.stringMatching(new RegExp(`^${paladin.name} takes \\d+ of the blow meant for ${mage.name}\\.$`))]);
  });
});
