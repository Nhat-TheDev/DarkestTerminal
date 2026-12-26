import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { startCombat, spawnAdditionalSummon } from "../src/engine/combat";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { spawnMonster } from "../src/data/monsters";
import { getRoom } from "../src/engine/dungeon";
import { getClass, getSkill, ownPassiveRank } from "../src/data/classes";
import { createCharacter } from "../src/engine/party";
import { formatPassiveEffect, renderMain as renderProfile } from "../src/ui/screens/characterInfo";
import { renderMain as renderCombat } from "../src/ui/screens/combat";
import { renderMain as renderMonster } from "../src/ui/screens/monsterInfo";
import { monsterPanelLines, partyPanelLines } from "../src/ui/panels";
import { skillEntries } from "../src/ui/state";
import { t } from "../src/data/strings";
import type { StyledText, TextChunk } from "@opentui/core";
import type { Character } from "../src/types";
import { getStatusEffect } from "../src/data/statusEffects";
import { pinData } from "./helpers";

pinData(
  [getClass("plague-doctor").passiveSkill, { ranks: { 1: { toxicityMax: 5 }, 3: { toxicityMax: 5 } } }],
  [getSkill("vial-toss"), { toxicity: { build: 1, spend: 2 } }],
  [getSkill("total-plague"), { toxicity: { build: 3, spend: 5 } }],
  [getClass("archer").passiveSkill, { ranks: { 1: { focusCritChancePercent: 7, focusDamagePercent: 12, focusMax: 2 } } }],
  [getClass("jester"), { dice: { commands: { press: { cost: 3 } }, maxCount: 12, startCount: 3 } }],
  [getClass("clockmaker").passiveSkill, { ranks: { 2: { emergencyRepair: { perRoom: 2 } }, 3: { emergencyRepair: { perRoom: 2 } } } }],
  [getStatusEffect("gear"), { maxStacks: 10 }],
);

const CLASS_IDS = ["knight", "mage", "rogue", "acolyte", "viking", "plague-doctor", "archer", "ninja", "summoner", "jester", "paladin", "warlock", "bard", "clockmaker", "druid"];

const plain = (text: StyledText | string): string => (typeof text === "string" ? text : text.chunks.map((c) => c.text).join(""));
const rows = (lines: TextChunk[][]): string => lines.map((l) => l.map((c) => c.text).join("")).join("\n");

function fight(classIds: string[], level: number, monsters = ["dungeon-rat"]) {
  const game = new Game(3, classIds);
  game.state.party.forEach((c, i) => (game.state.party[i] = createCharacter(c.id, c.name, getClass(c.classId), level)));
  game.ctx.party.splice(0, game.ctx.party.length, ...game.state.party);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const spawned = monsters.map((id) => spawnMonster(id, 1));
  spawned.forEach((m, i) => {
    m.id = `${m.archetypeId}-${i}`;
    m.maxHp = m.hp = 100000;
    game.ctx.monsters.push(m);
  });
  room.monsterIds = spawned.map((m) => m.id);
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  const combat = game.state.combat;
  const actor = game.state.party[0]!;
  actor.mp = actor.maxMp = 999;
  const party = () => rows(partyPanelLines(game, { combat, snapshots: null, focus: null } as never, 0, 60));
  const panel = () => rows(monsterPanelLines(game, { combat, snapshots: null, focus: null } as never, 60));
  return { game, combat, actor, monsters: spawned, actorRef: { kind: "character" as const, id: actor.id }, party, panel };
}

function profile(classId: string, level: number): string {
  const { game } = fight([classId, "knight", "mage", "rogue"].filter((id, i, all) => all.indexOf(id) === i).concat("acolyte").slice(0, 4), level);
  return plain(renderProfile(game, { kind: "characterInfo", characterIndex: 0 } as never)).replace(/\s+/g, " ");
}

const flat = (classId: string, level: number) =>
  formatPassiveEffect(getClass(classId).passiveSkill, ownPassiveRank({ classId, level })!, level).replace(/\s+/g, " ");

describe("profile: rank, values in effect and next unlock", () => {
  test.each(CLASS_IDS)("%s at Lv.1 says what opens at Lv.5", (classId) => {
    const text = profile(classId, 1);
    expect(text).toContain("(Rank 0/3)");
    expect(text).toContain("Next rank at level 5:");
    const next = formatPassiveEffect(getClass(classId).passiveSkill, ownPassiveRank({ classId, level: 5 })!, 5);
    for (const word of next.split(/\s+/)) expect(text).toContain(word.slice(0, 20));
  });

  test.each(CLASS_IDS)("%s past Lv.5 names the next level only, and nothing at III", (classId) => {
    expect(profile(classId, 5)).toContain("Next rank at level 20.");
    expect(profile(classId, 35)).not.toContain("Next rank");
  });

  test("no line for a chance of zero", () => {
    expect(flat("clockmaker", 5)).not.toContain("0% chance to grant");
  });

  test("Kunai Strike alone echoes until Throwing Knives is learned", () => {
    expect(flat("ninja", 1)).toContain("repeats Kunai Strike for");
    expect(flat("ninja", 10)).toContain("repeats Kunai Strike, Throwing Knives for");
  });

  test("Grace names only learned skills", () => {
    expect(flat("acolyte", 1)).toContain("Casting Prayer, Heal leaves Grace");
    expect(flat("acolyte", 10)).toContain("Casting Prayer, Heal, Purify leaves Grace");
  });
});

describe("party panel counters", () => {
  const gear = (c: Character, n: number) => {
    for (let i = 0; i < n; i++) applyStatusEffectToActor(c, "gear", null, { log: [] });
  };

  const turn = (s: ReturnType<typeof fight>) => plain(renderCombat(s.game, { kind: "pickAction", actorRef: s.actorRef } as never));

  test("Clockmaker: free Gear, held Gear and repairs", () => {
    const s = fight(["clockmaker", "knight", "mage", "rogue"], 20);
    gear(s.actor, 4);
    expect(s.party()).toContain("Fear 0  Gear 4/10");
    expect(s.party()).not.toContain("Gear x");
    expect(turn(s)).toContain(`  ${s.actor.name}: Gear 4/10 · Repairs left 2/2`);
    s.combat.queuedActions.push({ actor: s.actorRef, source: { kind: "skill", skillId: "x" }, targets: [], upgraded: true, reservedTokens: 3 });
    s.actor.emergencyRepair = { roomUses: 1, round: s.combat.roundNumber, roundUses: 1 };
    expect(turn(s)).toContain("Gear 4/10 · 3 held · Repairs left 1/2");
  });

  test("Rank 0 Clockmaker shows Gear and no repairs", () => {
    const s = fight(["clockmaker", "knight", "mage", "rogue"], 4);
    expect(s.party()).toContain("Gear 0/10");
    expect(turn(s)).not.toContain("Repairs");
  });

  test("Focus and Grace are on screen", () => {
    const s = fight(["archer", "acolyte", "mage", "rogue"], 5);
    applyStatusEffectToActor(s.actor, "archer-focus", 99, { log: [] });
    applyStatusEffectToActor(s.actor, "grace", 2, { log: [] });
    expect(s.party()).toContain("Fear 0  Focus 1/2");
    expect(turn(s)).toContain(`  ${s.actor.name}: Focus 1/2 · Grace (2t)`);
  });

  test("a Clone shows the actions it has left", () => {
    const s = fight(["ninja", "knight", "mage", "rogue"], 5);
    spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, s.actor, s.combat, s.game.ctx, []);
    const clone = s.game.ctx.summons[0]!;
    clone.actionsTaken = clone.maxActions - 1;
    expect(s.party()).toContain("    1 action left");
    expect(plain(renderCombat(s.game, { kind: "pickAction", actorRef: s.actorRef } as never))).toContain("Shadow Clone, 1 action left");
  });
});

describe("Toxicity", () => {
  const doctor = (level: number) => {
    const s = fight(["plague-doctor", "knight", "mage", "rogue"], level, ["dungeon-rat", "dungeon-rat"]);
    s.monsters[0]!.toxicity = { value: 5, idleTurns: 0 };
    return s;
  };
  const viewer = (s: ReturnType<typeof doctor>) => plain(renderMonster(s.game, { kind: "monsterInfo", monsterIndex: 0 } as never, 75)).replace(/\s+/g, " ");

  test("each monster shows its count and whether it reacts", () => {
    const s = doctor(5);
    expect(s.panel()).toContain("  Toxicity 5/5 · reactive");
    expect(s.panel()).toContain("  Toxicity 0/5");
    expect(viewer(s)).toContain("Toxicity 5/5 · reactive");
    expect(viewer(s)).toContain("Builds with the Doctor's vials. At full, the next vial reacts.");
  });

  test("Rank 0 shows none", () => {
    const s = doctor(1);
    delete s.monsters[0]!.toxicity;
    expect(s.panel()).not.toContain("Toxicity");
    expect(viewer(s)).not.toContain("Toxicity");
  });

  test("targeting previews the build and the reaction cost without touching anything", () => {
    const s = doctor(5);
    const before = JSON.stringify([s.game.state, s.game.ctx.monsters, s.game.ctx.rng]);
    const candidates = s.game.livingEnemyRefs();
    const text = plain(renderCombat(s.game, { kind: "pickTarget", actorRef: s.actorRef, source: { kind: "skill", skill: getSkill("vial-toss") }, candidates } as never));
    expect(text).toContain("— Catalysis reacts: Toxicity 5 → 3");
    expect(text).toContain("— Toxicity 0 → 1");
    expect(JSON.stringify([s.game.state, s.game.ctx.monsters, s.game.ctx.rng])).toBe(before);
  });

  test("an all-enemy skill names its cost and who would react", () => {
    const s = doctor(35);
    const skill = skillEntries(s.actor).find((sk) => sk.id === "total-plague")!;
    const text = plain(renderCombat(s.game, { kind: "skillDetail", actorRef: s.actorRef, skill } as never));
    expect(text).toContain("  • Toxicity: +3 on each foe hit");
    expect(text).toContain("  • At 5 Toxicity: Systemic Collapse, spends 5");
    expect(text).toContain(`  • Would react: ${s.monsters[0]!.name}`);
  });
});

describe("casting preview", () => {
  test("the target list names the Dice command that goes with the cast", () => {
    const s = fight(["jester", "knight", "mage", "rogue"], 5);
    s.actor.dice = 12;
    const ui = { kind: "pickTarget", actorRef: s.actorRef, source: { kind: "skill", skill: getSkill("knife-flick"), diceCommand: "press" }, candidates: s.game.livingEnemyRefs() };
    expect(plain(renderCombat(s.game, ui as never))).toContain("Dice command: Press Your Luck (3 Dice)");
  });

  test("the skill screen states the Focus the cast would draw", () => {
    const s = fight(["archer", "knight", "mage", "rogue"], 5);
    const skill = skillEntries(s.actor).find((sk) => sk.mpCost > 0 && sk.effects?.some((e) => e.kind === "damage") && sk.target === "singleEnemy")!;
    const detail = () => plain(renderCombat(s.game, { kind: "skillDetail", actorRef: s.actorRef, skill } as never));
    expect(detail()).not.toContain("Focus ");
    for (let i = 0; i < 2; i++) applyStatusEffectToActor(s.actor, "archer-focus", 99, { log: [] });
    expect(detail()).toContain("  • Focus x2: +24% damage, +14% crit chance");
  });
});

test("every Toxicity line is in the strings", () => {
  expect(t("ui.toxicityDescription")).toBe("Builds with the Doctor's vials. At full, the next vial reacts.");
});

describe("layout at 150x45", () => {
  test("counters are on screen and every character keeps its four rows", async () => {
    const s = fight(["clockmaker", "plague-doctor", "jester", "ninja"], 35, ["dungeon-rat", "dungeon-rat", "dungeon-rat"]);
    const harness = await createTestRenderer({ width: 150, height: 45 });
    new App(harness.renderer, s.game, { autoReveal: false });
    await harness.renderOnce();
    const frame = harness.captureCharFrame();
    expect(frame).toContain("Gear 0/10");
    expect(frame).toContain("Repairs left 2/2");
    expect(frame.match(/Fear 0/g)).toHaveLength(4);
    expect(frame).toContain("Dice 3/12");
    expect(frame.match(/Toxicity 0\/5/g)).toHaveLength(3);
    harness.renderer.destroy();
  });
});
