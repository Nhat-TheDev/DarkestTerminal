import { artifactFixtures, pinData } from "./helpers";
import { describe, test, expect } from "bun:test";
import { formatPassiveEffect, renderMain, renderFooter, handleKey } from "../src/ui/screens/characterInfo";
import { CLASSES, getClass } from "../src/data/classes";
import { formatStatusEffectMechanics, getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { Game } from "../src/engine/game";
import type { UiState } from "../src/ui/state";
import type { Character, LogEntry, SkillEffect, Summon } from "../src/types";
import { SUMMON_ARCHETYPES, getSummonSkill } from "../src/data/summons";
import { t } from "../src/data/strings";
import type { ScreenContext } from "../src/ui/screens/context";
import { ARTIFACTS, getArtifact } from "../src/data/artifacts";
import { ABILITIES, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { BALANCE } from "../src/data/balanceConfig";
import { spawnMonster } from "../src/data/monsters";
import { queueAction, startCombat } from "../src/engine/combat";
import { createCharacter, recomputeCharacterStats, characterStatBreakdown } from "../src/engine/party";
import { resolveSkillEffect, expireStatusEffect } from "../src/engine/resolver";

pinData(
  [getClass("ninja").passiveSkill, { ranks: { 1: { maxClones: 2 } } }],
);

describe("formatPassiveEffect", () => {
  test("every class's rank-3 passive has a formatter line", () => {
    for (const cls of CLASSES) {
      const rank3 = cls.passiveSkill.ranks.find((r) => r.rank === 3)!;
      expect(formatPassiveEffect(cls.passiveSkill, rank3)).not.toBe("");
    }
  });

  test("the Clockmaker's rank-3 text names Gear gains, Cores and Emergency Repair", () => {
    const clockmaker = CLASSES.find((c) => c.id === "clockmaker")!;
    const tokens = clockmaker.passiveSkill.rankTokens!;
    const rank3 = clockmaker.passiveSkill.ranks.find((r) => r.rank === 3)!;
    const text = formatPassiveEffect(clockmaker.passiveSkill, rank3);
    const gear = getStatusEffect(tokens.statusEffectId);
    expect(text).toContain(`${gear.name}: +${tokens.gainOnBasicAttackHit} on a Flung Cog hit, up to ${gear.maxStacks}.`);
    expect(text).toContain("S0 applies only to Piston Strike.");
    expect(text).toContain(`${tokens.overchargePercent}% stronger`);
    expect(text).toContain(`Each skill has a ${rank3.bonusRankTokenChancePercent}% chance`);
    expect(text).toContain("Basic attacks must hit. Only one chance per cast.");
    expect(text).toContain(`${rank3.maxSummonCores} Cores`);
    expect(text).toContain(`restore ${rank3.emergencyRepair!.restorePercent}% Max HP`);
    expect(text).toContain(`Per room: ${rank3.emergencyRepair!.perRoom}.`);
  });

  test("mechanic text reflects the rank's actual fields, not placeholders", () => {
    const knight = CLASSES.find((c) => c.id === "knight")!;
    const rank3 = knight.passiveSkill.ranks.find((r) => r.rank === 3)!;
    const text = formatPassiveEffect(knight.passiveSkill, rank3);
    expect(text).toContain(`+${rank3.maxHpPercent}%`);
    expect(text).toContain(`+${rank3.defensePercent}%`);
    expect(text).toContain(`${rank3.interceptWeakestChancePercent}% chance`);
  });

  test("Viking and Ninja text reflects the passive's own top-level fields, not a hand-typed number", () => {
    const viking = CLASSES.find((c) => c.id === "viking")!;
    const vikingRank1 = viking.passiveSkill.ranks.find((r) => r.rank === 1)!;
    expect(formatPassiveEffect(viking.passiveSkill, vikingRank1)).toContain(`costs ${vikingRank1.selfDamagePerHitMaxHPPercent}%`);
    expect(formatPassiveEffect(viking.passiveSkill, vikingRank1)).toContain(formatStatusEffectMechanics(getStatusEffect(vikingRank1.thresholdStatusEffectId!)));

    const ninja = CLASSES.find((c) => c.id === "ninja")!;
    const ninjaRank1 = ninja.passiveSkill.ranks.find((r) => r.rank === 1)!;
    expect(formatPassiveEffect(ninja.passiveSkill, ninjaRank1)).toContain(`Up to ${ninjaRank1.maxClones} Shadow Clones`);
  });

  test("only fires the template for fields the rank actually has, not every class's template", () => {
    const rogue = CLASSES.find((c) => c.id === "rogue")!;
    const rank1 = rogue.passiveSkill.ranks.find((r) => r.rank === 1)!;
    const text = formatPassiveEffect(rogue.passiveSkill, rank1);
    expect(text).toContain("poisoned target");
    expect(text).not.toContain("max HP");
    expect(text).not.toContain("dodge chance");
  });
});

describe("renderMain: active statuses", () => {
  test("a status shows the stat delta it applied, not the status's own value", () => {
    const game = new Game(7);
    game.state.party[0]!.activeStatusEffects.push({ statusEffectId: "totems-strength", turnsRemaining: 2, appliedAmounts: { attack: 8 } });
    const out = renderMain(game, { kind: "characterInfo", characterIndex: 0, previousUi: { kind: "room" } as UiState });
    const text = typeof out === "string" ? out : out.chunks.map((c) => c.text).join("\n");
    expect(text).toContain("+8 attack");
  });
});

describe("renderMain: accuracy", () => {
  test("sits directly under speed and tags artifact and status amounts the same way", () => {
    const game = new Game(7);
    const member = game.state.party[0]!;
    const statusId = "fx-sharp-and-quick";
    STATUS_EFFECTS.push({ id: statusId, name: "Fixture", description: "x", perTurnEffects: [] });
    const artifact = getArtifact("iron-gauntlet");
    const original = { ...artifact };
    artifact.effects = [];
    artifact.statPackage = { speed: 2, accuracy: 5 };
    try {
      member.equippedArtifacts = artifactFixtures("iron-gauntlet");
      member.activeStatusEffects.push({ statusEffectId: statusId, turnsRemaining: 2, appliedAmounts: { speed: -3, accuracy: 6 } });
      recomputeCharacterStats(member, game.state.satiety, null);
      const out = renderMain(game, { kind: "characterInfo", characterIndex: 0, previousUi: { kind: "room" } as UiState });
      const rows = (typeof out === "string" ? out : out.chunks.map((c) => c.text).join("")).split("\n");
      const speed = rows.findIndex((r) => r.includes(t("ui.characterInfoStatSpeed")));
      const tag = (sign: string, amount: number) => t("ui.characterInfoStatTag", { sign, amount });
      const line = t("ui.characterInfoStatLine", { stat: t("ui.characterInfoStatAccuracy").padEnd(12), total: member.accuracy });
      expect(rows[speed + 1]).toContain(tag("+", 2));
      expect(rows[speed + 4]).toBe(line);
      expect(rows[speed + 5]).toContain(tag("+", 5));
      expect(rows[speed + 5]).toContain(tag("+", 6));
    } finally {
      Object.assign(artifact, original);
      STATUS_EFFECTS.splice(STATUS_EFFECTS.findIndex((s) => s.id === statusId), 1);
    }
  });
});

test("Initiative sits under speed and grows once a skill that raises it is queued", () => {
  const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
  const [knight, mage] = game.state.party;
  const rat = spawnMonster("dungeon-rat", 1);
  game.ctx.monsters.push(rat);
  const combat = (game.state.combat = startCombat("r1", [rat.id], game.ctx, false));
  const initiativeRows = () => {
    const out = renderMain(game, { kind: "characterInfo", characterIndex: 0, previousUi: { kind: "room" } as UiState });
    const rows = (typeof out === "string" ? out : out.chunks.map((c) => c.text).join("")).split("\n");
    const speed = rows.findIndex((r) => r.includes(t("ui.characterInfoStatSpeed")));
    return rows.slice(speed + 2, speed + 4);
  };
  const row = (total: number) => t("ui.characterInfoStatLine", { stat: t("ui.characterInfoStatInitiative").padEnd(12), total });
  const speedTag = `   ${t("ui.characterInfoSpeedTag", { speed: knight!.speed })}`;
  expect(initiativeRows()).toEqual([row(knight!.speed), speedTag]);

  expect(queueAction(combat, { kind: "character", id: knight!.id }, "interpose", [{ kind: "character", id: mage!.id }], game.ctx)).toBeNull();
  const amount = BALANCE.combat.buffInitiativeBonus;
  expect(initiativeRows()).toEqual([row(knight!.speed + amount), `${speedTag} ${t("ui.characterInfoStatTag", { sign: "+", amount })}`]);
});

describe("minion pages", () => {
  const archetype = SUMMON_ARCHETYPES.find((a) => (a.signatureSkillIds ?? []).length > 0)!;
  const textOf = (out: ReturnType<typeof renderMain>) => (typeof out === "string" ? out : out.chunks.map((c) => c.text).join(""));

  function setup() {
    const game = new Game(7);
    game.state.party.splice(4);
    const owner = game.state.party[1]!;
    const minion: Summon = {
      id: "m1", ownerId: owner.id, archetypeId: archetype.id, name: archetype.name,
      hp: 30, maxHp: 40, attack: 20, defense: 9, magicPower: 0, aggro: 1, speed: archetype.speed,
      activeStatusEffects: [], actionsTaken: 0, maxActions: 1,
    };
    game.ctx.summons.push(minion, { ...minion, id: "dead", name: "Gone", hp: 0 });
    const ui = { kind: "characterInfo" as const, characterIndex: 0, previousUi: { kind: "room" } as UiState };
    const ctx = { game, setUi: () => {} } as unknown as ScreenContext;
    return { game, owner, minion, ui, ctx };
  }

  test("a living minion is numbered after the party and its digit opens its page", () => {
    const { game, owner, minion, ui, ctx } = setup();
    expect(renderFooter(ui, game)).toContain("[1-5]");
    const picker = textOf(renderMain(game, ui));
    expect(picker).toContain(`${t("ui.characterInfoMinionsLabel")}${t("ui.characterInfoPartyPickerEntry", { index: 5, name: minion.name })}`);
    expect(picker).not.toContain("Gone");

    handleKey(ctx, ui, { name: "5" } as never, 5);
    expect(ui.characterIndex).toBe(4);
    const page = textOf(renderMain(game, ui));
    expect(page).toContain(t("ui.characterInfoMinionHeading", { name: minion.name, owner: owner.name }));
    expect(page).toContain(t("ui.characterInfoStatLine", { stat: t("ui.characterInfoStatAttack").padEnd(12), total: 20 }).trim());
    expect(page).toContain(getSummonSkill(archetype.signatureSkillIds![0]!).name);

    handleKey(ctx, ui, { name: "6" } as never, 6);
    expect(ui.characterIndex).toBe(4);
  });

  test("a minion's page falls back to the first character once it dies", () => {
    const { game, minion, ui } = setup();
    ui.characterIndex = 4;
    minion.hp = 0;
    const page = textOf(renderMain(game, ui));
    expect(page).not.toContain(t("ui.characterInfoMinionsLabel"));
    expect(page).toContain(t("ui.characterInfoStatMaxHp"));
    expect(renderFooter(ui, game)).toContain("[1-4]");
  });
});

describe("stat breakdown always adds up to the character's real stat", () => {
  const STATS = ["maxHp", "maxMp", "attack", "defense", "magicPower", "speed", "accuracy", "aggro"] as const;
  const STAT_ARTIFACTS = ARTIFACTS.filter((a) => a.effects.some((e) => e.kind === "statBoost" || e.kind === "curseAggroBoost")).map((a) => a.id);
  const STAT_ABILITY = ABILITIES.find((a) => a.effects.some((e) => e.kind === "statBoost" && e.minPercent !== undefined))!.id;
  const log: LogEntry[] = [];
  const applyStatus = (c: Character, statusEffectId: string, override: Partial<SkillEffect> = {}) =>
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns: 3, ...override }, c, c, { log });

  function expectSums(c: Character, satiety: number, label: string) {
    const stats = characterStatBreakdown(c, satiety, null);
    for (const stat of STATS) {
      const s = stats[stat];
      expect(s.base + s.artifact + s.ability + s.passive + s.status, `${label} ${stat} parts`).toBe(s.total);
      expect(s.total, `${label} ${stat} total`).toBe(c[stat]);
    }
  }

  for (const cls of CLASSES) {
    for (const level of [1, 5, 20, 35, 50, 100]) {
      for (const satiety of [100, 10]) {
        test(`${cls.id} level ${level} satiety ${satiety}`, () => {
          const c = createCharacter("p1", cls.name, cls, level);
          c.equippedArtifacts.push(...artifactFixtures(...STAT_ARTIFACTS.slice(0, 3)));
          c.equippedAbilityId = STAT_ABILITY;
          recomputeCharacterStats(c, satiety, null);
          expectSums(c, satiety, "equipped");

          applyStatus(c, "rallied-iii");
          applyStatus(c, "weakened");
          applyStatus(c, "totems-strength", { amount: 14, minPercent: 15 });
          applyStatus(c, "spirit-bound");
          applyStatus(c, "hellfire-kindled");
          applyStatus(c, "skittish");
          applyStatus(c, "stone-skin");
          expectSums(c, satiety, "buffed");

          recomputeCharacterStats(c, satiety, null);
          expectSums(c, satiety, "recomputed");

          for (const active of [...c.activeStatusEffects]) expireStatusEffect(c, active, { log });
          expectSums(c, satiety, "expired");
          recomputeCharacterStats(c, satiety, null);
          expectSums(c, satiety, "expired+recomputed");
        });
      }
    }
  }

  test("the screen shows the Knight passive as its own bracket", () => {
    const game = new Game(7);
    const knight = game.state.party.find((p) => p.classId === "knight") ?? game.state.party[0]!;
    knight.classId = "knight";
    knight.level = 35;
    recomputeCharacterStats(knight, game.state.satiety, null);
    const passive = characterStatBreakdown(knight, game.state.satiety, null).defense.passive;
    expect(passive).toBeGreaterThan(0);
    const out = renderMain(game, { kind: "characterInfo", characterIndex: game.state.party.indexOf(knight), previousUi: { kind: "room" } as UiState });
    const chunks = typeof out === "string" ? [] : out.chunks;
    expect(chunks.some((ch) => ch.text === `(+${passive})`)).toBe(true);
  });
});

describe("party resource passive text", () => {
  test("lists the resource's rules and the power per point at the rank", () => {
    const bard = CLASSES.find((c) => c.id === "bard")!;
    const resource = bard.passiveSkill.partyResource!;
    const rank3 = bard.passiveSkill.ranks.find((r) => r.rank === 3)!;
    const text = formatPassiveEffect(bard.passiveSkill, rank3);
    expect(text).toContain(`${resource.name} starts at ${resource.start} of ${resource.max}`);
    expect(text).toContain(`${resource.absorbedFearPercent}%`);
    expect(text).toContain(`${resource.fearPerPoint}`);
    expect(text).toContain(`${rank3.partyResourcePowerPercentPerPoint}%`);
  });
});

describe("a carried ability at 150x45", () => {
  const cases = ABILITIES.filter((a) => a.rarity !== "epic").flatMap(({ id }) => [[id, 0], [id, MAX_ABILITY_LEVEL]] as const);
  test.each(cases)("%s +%i is read whole at the foot of the panel", async (id, level) => {
    const game = new Game(1, ["knight", "mage", "rogue", "acolyte"], undefined, [id]);
    game.state.combat = null;
    game.memory = { ...game.memory, held: { [id]: { level, spares: 0 } } };
    game.syncCarriedAbilities();
    const setup = await createTestRenderer({ width: 150, height: 45, kittyKeyboard: true });
    try {
      new App(setup.renderer, game);
      setup.mockInput.pressKey("b");
      await setup.renderOnce();
      let frame = setup.captureCharFrame();
      let shown = frame;
      while (frame.includes(t("ui.panelMainMoreBelow"))) {
        setup.mockInput.pressArrow("down", { shift: true });
        await setup.renderOnce();
        frame = setup.captureCharFrame();
        shown += frame;
      }
      const out = renderMain(game, { kind: "characterInfo", characterIndex: 0, previousUi: { kind: "room" } as UiState });
      const lines = (typeof out === "string" ? out : out.chunks.map((c) => c.text).join("")).split("\n");
      const heading = lines.indexOf(t("ui.characterInfoAbilityLabel"));
      const block = lines.slice(heading, lines.indexOf("", heading) === -1 ? lines.length : lines.indexOf("", heading));
      expect(block.length, id).toBeGreaterThan(2);
      for (const line of block.filter((line) => line !== "")) expect(shown, `${id} +${level}`).toContain(line);
    } finally {
      setup.renderer.destroy();
    }
  });
});
