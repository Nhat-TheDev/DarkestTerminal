import { artifactFixtures, pinData } from "./helpers";
import { wearOverlay } from "../src/engine/forms";
import { describe, test, expect } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { KeyEvent } from "@opentui/core";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { startCombat, applySkillEffects } from "../src/engine/combat";
import { spawnMonster } from "../src/data/monsters";
import { getRoom } from "../src/engine/dungeon";
import { getSummonArchetype, getSummonCast } from "../src/data/summons";
import { getSkill, getClass, getEffectiveSkill } from "../src/data/classes";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { renderMain as renderCombat } from "../src/ui/screens/combat";
import { skillEntries } from "../src/ui/state";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import { isSaveStateValid } from "../src/engine/save";
import { renderMain as renderEvent, renderFooter as eventFooter } from "../src/ui/screens/events";
import { renderMain as renderArtifactDecision } from "../src/ui/screens/artifactDecision";
import { renderDonors, renderDonorsFooter } from "../src/ui/screens/temple";
import { religionOf } from "../src/data/religions";
import { getForm } from "../src/data/forms";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [getClass("clockmaker").passiveSkill, { rankTokens: { upgradeCostsBySlot: { 0: 1, 1: 3, 2: 3, 3: 4, 4: 4, 5: 5, 6: 7 } }, ranks: { 3: { bonusRankTokenChancePercent: 40, emergencyRepair: { belowHpPercent: 20, perRoom: 2, restorePercent: 30, tokenCost: 2 } } } }],
  [getSkill("limpet-charge"), { ranks: { 0: { mpCost: 7 } } }],
  [getSkill("underfoot-mines"), { ranks: { 0: { effects: { 0: { durationTurns: 3 } } } } }],
  [getForm("brass-shell-iii"), { basicAttack: { offenseMultiplierPercent: 90, upgrade: { cooldownTurns: 2, offenseMultiplierPercent: 130 } } }],
  [getStatusEffect("limpet"), { detonation: { amount: 10, offenseMultiplierPercent: 60 } }],
  [getStatusEffect("limpet-ii"), { detonation: { amount: 14, offenseMultiplierPercent: 70 } }],
  [getStatusEffect("limpet-iii"), { detonation: { amount: 18, offenseMultiplierPercent: 80 } }],
  [getStatusEffect("limpet-iiii"), { detonation: { amount: 22, offenseMultiplierPercent: 95 } }],
  [getStatusEffect("underfoot-mine"), { stepTrigger: { chance: 0.6 } }],
  [getStatusEffect("gear"), { maxStacks: 10 }],
  [getSummonCast("cog-brawler"), { coreCost: 2 }],
  [getSummonCast("anvil"), { coreCost: 3 }],
);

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

const UPGRADE_LINE = /\[g\] Upgrade \(\d+ Gear, (\d+) left\)/;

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
    expect(lines[use + 1]).toContain("  [g] Upgrade (3 Gear, 3 left)");
    withGears.renderer.destroy();

    const none = await clockFight(1, 0);
    await none.openSkill("limpet-charge");
    expect(none.frame()).not.toContain("[g]");
    none.renderer.destroy();
  });

  test("the unmodified basic attack has no upgrade, and neither does a class without Gears", async () => {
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

  test("Piston Strike offers its Gear upgrade only while ready in Brass Shell", async () => {
    const fight = await clockFight(75, 3);
    wearOverlay(fight.clock, "brass-shell-iii", 10, []);
    await fight.openSkill("flung-cog");
    expect(fight.frame()).toContain("Piston Strike");
    expect(fight.frame()).toContain("90%");
    expect(fight.frame()).toContain("Upgrade cooldown: 2 turns.");
    expect(fight.frame()).toMatch(UPGRADE_LINE);
    await fight.press("g");
    expect(fight.frame()).toContain("130%");
    await fight.press("RETURN");
    await fight.press("1");
    expect(fight.game.state.combat!.queuedActions[0]!.upgraded).toBe(true);
    fight.renderer.destroy();

    const cooling = await clockFight(75, 3);
    wearOverlay(cooling.clock, "brass-shell-iii", 10, []);
    cooling.clock.cooldownsRemaining["flung-cog"] = 1;
    await cooling.openSkill("flung-cog");
    expect(cooling.frame()).not.toContain("[g]");
    expect(cooling.frame()).toContain("Upgrade ready in 1 turn; normal attack available.");
    await cooling.press("RETURN");
    await cooling.press("1");
    expect(cooling.game.state.combat!.queuedActions[0]!.upgraded).toBeUndefined();
    cooling.renderer.destroy();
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
    const fight = await clockFight(15, 3);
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
  test("a saved Reassembly is excluded from ally and event pickers", async () => {
    const fight = await clockFight(35, 10);
    try {
      applyStatusEffectToActor(fight.clock, "reassembly", 2, { log: [] });
      expect(fight.game.livingAllyRefs()).not.toContainEqual({ kind: "character", id: fight.clock.id });
      const picker = renderEvent(fight.game, { kind: "eventHpGamblePickPayer", gamble: "hpGamble" });
      expect(picker).not.toContain(fight.clock.name);
      expect(picker).toContain("[1] Knight");
      expect(eventFooter({ kind: "eventHpGamblePickPayer", gamble: "hpGamble" }, fight.game)).toContain("[1-3]");
    } finally { fight.renderer.destroy(); }
  });

  test("artifact assignment includes the inert member while temple choices exclude it", async () => {
    const fight = await clockFight(35, 10);
    try {
      applyStatusEffectToActor(fight.clock, "reassembly", 2, { log: [] });
      fight.game.state.pendingArtifactDecision = { artifact: artifactFixtures("thorned-armor")[0]!, forceEquip: false };
      const artifacts = renderArtifactDecision(fight.game, { kind: "artifactDecisionPickCharacter" });
      expect(artifacts).toContain(fight.clock.name);
      expect(artifacts).toContain("[2] Knight");
      const room = getRoom(fight.game.state.floor, fight.game.state.currentRoomId);
      room.type = "temple";
      room.templeReligionId = religionOf(fight.game.state.party[1]!).id;
      const donors = JSON.stringify(renderDonors(fight.game, { kind: "templeDonors", selectedIds: [] }));
      expect(donors).not.toContain(fight.clock.name);
      expect(donors).toContain("Knight");
      expect(renderDonorsFooter(fight.game)).toContain("[1-3]");
    } finally { fight.renderer.destroy(); }
  });

  test.each([[5, 3], [20, 2], [35, 1]] as const)("passive rank at level %s shows cost %s", async (level, cost) => {
    const fight = await clockFight(level, 10);
    try {
      await fight.openSkill("limpet-charge");
      expect(fight.frame()).toContain(`Upgrade (${cost} Gear, 10 left)`);
    } finally { fight.renderer.destroy(); }
  });

  test("an upgraded summon waits for a pick, previews it, and queues that exact bot", async () => {
    const fight = await clockFight(35, 10);
    try {
      fight.game.state.combat!.rolledSummonCasts = { [fight.clock.id]: "cog-brawler" };
      await fight.openSkill(SUMMONING_SKILL);
      await fight.press("g");
      expect(fight.frame()).toContain("Choose automaton:");
      expect(fight.frame()).toContain("Cores: 0/7 used.");
      expect(fight.frame()).toContain("Anvil — 3 Cores");
      await fight.press("RETURN");
      expect(fight.game.state.combat!.queuedActions).toHaveLength(0);
      await fight.press("2");
      expect(fight.frame()).toContain("Anvil — 3 Cores *");
      expect(fight.frame()).toContain("  • Summons Anvil");
      await fight.press("RETURN");
      expect(fight.game.state.combat!.queuedActions[0]).toMatchObject({ upgraded: true, summonCastId: "anvil" });
      expect(isSaveStateValid(fight.game.state)).toBe(true);
      fight.game.state.combat!.queuedActions[0]!.summonCastId = "shadow-clone";
      expect(isSaveStateValid(fight.game.state)).toBe(false);
    } finally { fight.renderer.destroy(); }
  });

  test("downgrading clears the chosen bot and returns to the rolled normal variant", async () => {
    const fight = await clockFight(35, 10);
    try {
      fight.game.state.combat!.rolledSummonCasts = { [fight.clock.id]: "cog-brawler" };
      await fight.openSkill(SUMMONING_SKILL);
      await fight.press("g");
      await fight.press("2");
      await fight.press("g");
      expect(fight.frame()).not.toContain("Choose automaton:");
      expect(fight.frame()).toContain("  • Summons Cog Brawler");
      await fight.press("RETURN");
      expect(fight.game.state.combat!.queuedActions[0]!.summonCastId).toBeUndefined();
      expect(fight.game.state.combat!.queuedActions[0]!.upgraded).toBeUndefined();
    } finally { fight.renderer.destroy(); }
  });

  test("unavailable bot choices show why and cannot be selected", async () => {
    const fight = await clockFight(35, 10);
    try {
      const combat = fight.game.state.combat!;
      combat.rolledSummonCasts = { [fight.clock.id]: "cog-brawler" };
      await fight.openSkill(SUMMONING_SKILL);
      const skill = getEffectiveSkill(getSkill(SUMMONING_SKILL), fight.clock.level);
      for (let i = 0; i < 2; i++) applySkillEffects(skill, fight.clock, [fight.clock], combat, fight.game.ctx, []);
      await fight.press("g");
      expect(fight.frame()).toContain("Cores: 4/7 used.");
      expect(fight.frame()).toContain("At most 2 automata of this type can be active.");
      await fight.press("1");
      expect(fight.app.debugUiState.kind).toBe("skillDetail");
      if (fight.app.debugUiState.kind === "skillDetail") expect(fight.app.debugUiState.summonCastId).toBeUndefined();
      await fight.press("2");
      if (fight.app.debugUiState.kind === "skillDetail") expect(fight.app.debugUiState.summonCastId).toBe("anvil");
    } finally { fight.renderer.destroy(); }
  });

  test("passive text includes Gear income, costs, Cores and Emergency Repair without minion stat buffs", () => {
    const passive = getClass("clockmaker").passiveSkill;
    const text = formatPassiveEffect(passive, passive.ranks[3]!);
    expect(text).toContain("40% chance");
    expect(text).toContain("per enemy killed");
    expect(text).toContain("kept between battles");
    expect(text).toContain("1 / 1 / 1 / 2 / 2 / 3 / 5");
    expect(text).toContain("7 Cores");
    expect(text).toContain("below 20% Max HP, 2 Gear restore 30% Max HP");
    expect(text).toContain("Per room: 2.");
    expect(text).not.toContain("minion HP");
  });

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
