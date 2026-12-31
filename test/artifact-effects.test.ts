import { describe, test, expect } from "bun:test";
import { getClass, getSkill } from "../src/data/classes";
import { Rng } from "../src/engine/rng";
import { startCombat, queueAction, resolveRound, livingMonsterRefs, livingCharacterRefs, applySkillEffects } from "../src/engine/combat";
import { getRoom } from "../src/engine/dungeon";
import { spawnMonster } from "../src/data/monsters";
import { rollArtifactRarity, artifactRarityWeights, ARTIFACTS, getArtifact, formatArtifactEffect } from "../src/data/artifacts";
import { BALANCE } from "../src/data/balanceConfig";
import { t } from "../src/data/strings";
import { grantArtifact, applyPartyExp, statsForLevel, recomputeCharacterStats, MAX_EQUIPPED_ARTIFACTS } from "../src/engine/party";
import {
  rollDodge,
  artifactStatBoostSum,
  totalReflectDamagePercent,
  totalLifestealPercent,
  totalHealOnKill,
  autoDamageEntries,
  totalExpBoostPercent,
  fearResistMultiplier,
  totalCooldownReduction,
  alwaysHitChance,
  debuffResistPercent,
} from "../src/engine/artifacts";
import { fearGainForRound, fearGainForHit, applyRoundFear, applyHitFear, adjustFear, formatFear, applyVictoryFearRelief, drainSatiety, SATIETY_DRAIN_COMBAT, SATIETY_DRAIN_EVENT, isPartyExhausted, isPartyDying, roundFear } from "../src/engine/survival";
import { Game } from "../src/engine/game";
import type { Character, CombatantRef, SkillDefinition } from "../src/types";
import { artifactFixtureId, artifactFixtures, makeCtx, spawnInto, pickAnyAction, NEUTRAL_FAITH, pinAbility, pinData, withAbility, AUTO_STRIKE } from "./helpers";
import { getAbility } from "../src/data/abilities";

pinAbility("lodestone", AUTO_STRIKE);

const MADE_BOLT = { kind: "autoDamage" as const, amount: 20, offenseMultiplierPercent: 40, isMagic: true };

pinAbility("unerring-will", [{ kind: "alwaysHit", chance: 20 }, { kind: "fearResist", percent: 12 }]);
pinAbility("grandmasters-focus", [{ kind: "cooldownReduction", turns: 1 }, { kind: "expBoost", percent: 20 }]);
pinAbility("reapers-instinct", [{ kind: "healOnKill", amount: 25, minPercent: 5 }, { kind: "lifesteal", percent: 8 }]);

pinData(
  [getAbility("warded-flesh"), { effects: { 0: { percent: 16 } } }],
  [getAbility("thornhide"), { effects: { 1: { percent: 15 } } }],
  [getArtifact("iron-gauntlet"), { statPackage: { attack: { flat: 8, percent: 20 } } }],
  [getArtifact("cracked-scrying-glass"), { statPackage: { magicPower: { flat: 8, percent: 20 } } }],
  [getArtifact("runners-ankle-cord"), { statPackage: { speed: 2 } }],
  [getArtifact("heart-of-the-furnace"), { statPackage: { attack: { flat: 18, percent: 28 }, defense: { flat: 10, percent: 16 } } }],
  [BALANCE.artifacts, { maxStepsFromAnchor: 10, tilt: 2.5 }],
  [getClass("knight"), { baseAttack: 12 }],
  [getSkill("poison-coat"), { cooldownTurns: 4 }],
);

const SURVIVAL = BALANCE.survival;
/** HP low enough for the larger fear gain. */
const belowFearLine = (c: Character) => Math.floor(c.maxHp * (SURVIVAL.fearLowHpThresholdFraction - 0.01));
/** What Unerring Will lets through. */
const FEAR_KEPT = 0.88;

describe("artifacts", () => {
  test("artifactRarityWeights: the anchor step returns the configured anchor, every step sums to 100", () => {
    const { anchorFirstFloor, anchorWeights } = BALANCE.artifacts;
    for (const source of ["elite", "boss", "treasureOrEvent"] as const) {
      const anchor = anchorWeights[source];
      const total = Object.values(anchor).reduce((sum, w) => sum + w, 0);
      const atAnchor = artifactRarityWeights(source, anchorFirstFloor);
      for (const rarity of ["common", "rare", "unique", "epic"] as const) expect(atAnchor[rarity]).toBeCloseTo((100 * anchor[rarity]) / total, 6);
      for (const depth of [1, 10, 11, 25, 35, 60, 200]) {
        const sum = Object.values(artifactRarityWeights(source, depth)).reduce((a, b) => a + b, 0);
        expect(sum).toBeCloseTo(100, 6);
      }
    }
  });

  test("artifactRarityWeights: deeper floors shift weight up the rarities, one 10-floor step at a time", () => {
    for (const source of ["elite", "boss", "treasureOrEvent"] as const) {
      const at = (depth: number) => artifactRarityWeights(source, depth);
      expect(at(1)).toEqual(at(10));
      expect(at(10)).not.toEqual(at(11));
      let previous = at(1);
      for (const depth of [11, 21, 31, 41, 51, 61]) {
        const current = at(depth);
        expect(current.common).toBeLessThan(previous.common);
        if (source !== "elite") expect(current.epic).toBeGreaterThan(previous.epic);
        expect(current.unique / (current.common + current.rare)).toBeGreaterThan(previous.unique / (previous.common + previous.rare));
        previous = current;
      }
    }
  });

  test("Elite never rolls Epic at any depth; floors 1-10 almost never roll Unique or Epic", () => {
    for (const depth of [1, 10, 35, 80, 300]) expect(artifactRarityWeights("elite", depth).epic).toBe(0);
    for (const source of ["elite", "boss", "treasureOrEvent"] as const) {
      const early = artifactRarityWeights(source, 5);
      expect(early.unique + early.epic).toBeLessThan(5);
    }
  });

  test("rollArtifactRarity draws from the depth's odds: early floors never show Epic, deep Boss floors mostly do", () => {
    const rng = new Rng(5);
    const counts = (source: "elite" | "boss" | "treasureOrEvent", depth: number) => {
      const seen = { common: 0, rare: 0, unique: 0, epic: 0 };
      for (let i = 0; i < 4000; i++) seen[rollArtifactRarity(source, rng, depth)]++;
      return seen;
    };
    expect(counts("elite", 400).epic).toBe(0);
    expect(counts("treasureOrEvent", 5).epic).toBe(0);
    expect(counts("boss", 55).epic / 4000).toBeGreaterThan(0.5);
    expect(counts("boss", 5).common / 4000).toBeGreaterThan(0.6);
  });

  test("artifactRarityWeights: odds freeze beyond maxStepsFromAnchor and stay finite at absurd depths", () => {
    for (const source of ["elite", "boss", "treasureOrEvent"] as const) {
      const frozen = artifactRarityWeights(source, 140);
      expect(artifactRarityWeights(source, 1_000_000)).toEqual(frozen);
      expect(Object.values(frozen).every(Number.isFinite)).toBe(true);
    }
  });

  test("equip fills slots up to MAX_EQUIPPED_ARTIFACTS, then requires a replacement", () => {
    const game = new Game(1);
    const c = game.state.party[0]!;
    for (const artifactId of ["iron-gauntlet", "sharp-claw", "ancient-sword"]) {
      grantArtifact(game.state, artifactId);
      expect(game.resolveArtifactEquip(c.id)).toBeNull();
    }
    expect(c.equippedArtifacts).toHaveLength(MAX_EQUIPPED_ARTIFACTS);
    expect(game.state.pendingArtifactDecision).toBeNull();

    grantArtifact(game.state, "heart-of-stone");
    expect(game.resolveArtifactEquip(c.id)).not.toBeNull(); // full — needs a replaceArtifactId
    expect(game.resolveArtifactEquip(c.id, artifactFixtureId([c], "sharp-claw"))).toBeNull();
    expect(c.equippedArtifacts.map((artifact) => artifact.artifactId)).toEqual(["iron-gauntlet", "ancient-sword", "heart-of-stone"]);
  });

  test("a fallen character can't take an artifact; it stays pending for a living one", () => {
    const game = new Game(1);
    const [fallen, living] = game.state.party;
    fallen!.isAlive = false;
    fallen!.hp = 0;
    grantArtifact(game.state, "iron-gauntlet", true);
    expect(game.resolveArtifactEquip(fallen!.id)).toEqual({ reason: t("errors.needLivingCharacter") });
    expect(fallen!.equippedArtifacts).toEqual([]);
    expect(game.state.pendingArtifactDecision).not.toBeNull();
    expect(game.resolveArtifactEquip(living!.id)).toBeNull();
    expect(living!.equippedArtifacts.map((artifact) => artifact.artifactId)).toEqual(["iron-gauntlet"]);
  });

  test("discarding a pending ordinary artifact leaves no trace; a forceEquip one can't be discarded", () => {
    const game = new Game(1);
    grantArtifact(game.state, "iron-gauntlet");
    expect(game.discardPendingArtifact()).toBeNull();
    expect(game.state.pendingArtifactDecision).toBeNull();
    expect(game.state.party.some((c) => c.equippedArtifacts.some((artifact) => artifact.artifactId === "iron-gauntlet"))).toBe(false);

    grantArtifact(game.state, "shackle-of-hunger", true);
    expect(game.discardPendingArtifact()).not.toBeNull();
  });

  test("statBoost recomputes attack from scratch and survives a level-up", () => {
    const game = new Game(2);
    const c = game.state.party[0]!;
    const baseAttack = c.attack;
    grantArtifact(game.state, "iron-gauntlet");
    expect(game.resolveArtifactEquip(c.id)).toBeNull();
    expect(c.attack).toBe(baseAttack + Math.max(8, Math.round(baseAttack * 0.2)));

    applyPartyExp(game.state, 999999);
    expect(c.level).toBeGreaterThan(1);
    const scaledBase = statsForLevel(getClass(c.classId), c.level).attack;
    expect(c.attack).toBe(scaledBase + Math.max(8, Math.round(scaledBase * 0.2)));
  });

  test("rollDodge fires close to the equipped Ability’s chance", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    withAbility([{ kind: "dodgeChance", chance: 12 }], (id) => {
      c.equippedAbilityId = id;
      const combat = startCombat("r1", [ctx.monsters[0]!.id], ctx, false);
      const rng = new Rng(9);
      let dodges = 0;
      const total = 6000;
      for (let i = 0; i < total; i++) if (rollDodge(c, rng, combat)) dodges++;
      expect(dodges / total).toBeGreaterThan(0.1);
      expect(dodges / total).toBeLessThan(0.14);
    });
  });

  test("rollDodge sums the Ninja passive's dodge% alongside equipped artifact dodgeChance sources", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    ninja.level = 35; // rank 3: +15% dodge
    const combat = startCombat("r1", [ctx.monsters[0]!.id], ctx, false);
    const rng = new Rng(9);
    let dodges = 0;
    const total = 6000;
    for (let i = 0; i < total; i++) if (rollDodge(ninja, rng, combat)) dodges++;
    expect(dodges / total).toBeGreaterThan(0.1);
    expect(dodges / total).toBeLessThan(0.2);
  });

  test("aggregation helpers sum correctly across multi-effect and stacked artifacts", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.equippedArtifacts.push(...artifactFixtures("immortal-heart"));
    c.equippedAbilityId = "thornhide";
    expect(totalReflectDamagePercent(c)).toBe(15);
    const base = { attack: c.attack, defense: c.defense, maxHp: c.maxHp, maxMp: c.maxMp, magicPower: c.magicPower, speed: c.speed };
    const stats = getArtifact("immortal-heart").statPackage!;
    const boost = artifactStatBoostSum(c, base);
    for (const stat of ["defense", "maxHp"] as const) {
      const { flat, percent } = stats[stat]!;
      expect(boost[stat]).toBe(Math.max(flat, Math.round(base[stat] * percent / 100)));
    }

    c.equippedAbilityId = "reapers-instinct";
    c.equippedArtifacts.push(...artifactFixtures("bloodthirsty-blade"));
    expect(totalHealOnKill(c, c.maxHp)).toBe(25);
    expect(totalLifestealPercent(c)).toBe(8);

    c.equippedAbilityId = "lodestone";
    expect(autoDamageEntries(c).map((e) => e.effect.amount)).toEqual([20]);
  });

  test("totalExpBoostPercent is party-wide; fearResist/cooldownReduction are per-character", () => {
    const { ctx } = makeCtx();
    ctx.party[1]!.equippedAbilityId = "grandmasters-focus";
    expect(totalExpBoostPercent(ctx.party)).toBe(20);
    expect(totalCooldownReduction(ctx.party[1]!)).toBe(1);
    expect(totalCooldownReduction(ctx.party[0]!)).toBe(0);

    ctx.party[0]!.equippedAbilityId = "unerring-will";
    expect(fearResistMultiplier(ctx.party[0]!, ctx.party)).toBeCloseTo(0.88);
  });

  test("fearGainForRound: base amount at depth 1, no fearResist", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    expect(fearGainForRound(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(SURVIVAL.fearPerRoundBase);
  });

  test("fearGainForRound: low-HP amount replaces (not adds to) the base amount", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.hp = belowFearLine(c);
    expect(fearGainForRound(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(SURVIVAL.fearPerRoundLowHp);
  });

  test("fearGainForRound: scales with floor depth, capped separately for base vs low-HP", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    expect(fearGainForRound(c, 3, NEUTRAL_FAITH, ctx.party)).toBe(roundFear(SURVIVAL.fearPerRoundBase * (1 + 2 * SURVIVAL.fearPerRoundDepthGrowth)));
    expect(fearGainForRound(c, 1000, NEUTRAL_FAITH, ctx.party)).toBe(SURVIVAL.fearPerRoundBaseCap);
    c.hp = belowFearLine(c);
    expect(fearGainForRound(c, 1000, NEUTRAL_FAITH, ctx.party)).toBe(SURVIVAL.fearPerRoundLowHpCap);
  });

  test("fearGainForRound: reduced by fearResist artifacts", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.hp = belowFearLine(c);
    c.equippedAbilityId = "unerring-will";
    expect(fearGainForRound(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(roundFear(SURVIVAL.fearPerRoundLowHp * FEAR_KEPT));
  });

  test("applyRoundFear adds the gain and skips dead characters", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.survival.fear = 10;
    expect(applyRoundFear(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(SURVIVAL.fearPerRoundBase);
    expect(c.survival.fear).toBe(10 + SURVIVAL.fearPerRoundBase);

    c.isAlive = false;
    expect(applyRoundFear(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(0);
    expect(c.survival.fear).toBe(10 + SURVIVAL.fearPerRoundBase);
  });

  test("fearGainForHit: a base amount per hit at depth 1, scaled by depth up to its cap, reduced by fearResist", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    expect(fearGainForHit(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(SURVIVAL.fearPerHitTaken);
    expect(fearGainForHit(c, 3, NEUTRAL_FAITH, ctx.party)).toBe(roundFear(SURVIVAL.fearPerHitTaken * (1 + 2 * SURVIVAL.fearPerRoundDepthGrowth)));
    expect(fearGainForHit(c, 1000, NEUTRAL_FAITH, ctx.party)).toBe(SURVIVAL.fearPerHitTakenCap);
    c.equippedAbilityId = "unerring-will";
    expect(fearGainForHit(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(roundFear(SURVIVAL.fearPerHitTaken * FEAR_KEPT));
    expect(fearGainForHit(c, 1000, NEUTRAL_FAITH, ctx.party)).toBe(roundFear(SURVIVAL.fearPerHitTakenCap * FEAR_KEPT));
  });

  test("adjustFear keeps one decimal place with no float drift, clamps to 0-100 and returns the real change", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.survival.fear = 12.3;
    expect(adjustFear(c, -5)).toBe(-5);
    expect(c.survival.fear).toBe(7.3);
    expect(adjustFear(c, 0.1 + 0.2)).toBe(0.3);
    expect(c.survival.fear).toBe(7.6);
    c.survival.fear = 99.5;
    expect(adjustFear(c, 2.1)).toBe(0.5);
    expect(c.survival.fear).toBe(100);
    expect(adjustFear(c, -150)).toBe(-100);
    expect(c.survival.fear).toBe(0);
  });

  test("formatFear drops a trailing .0 and keeps the sign of a drop", () => {
    expect(formatFear(2)).toBe("2");
    expect(formatFear(2.1)).toBe("2.1");
    expect(formatFear(-15)).toBe("-15");
    expect(formatFear(0.30000000000000004)).toBe("0.3");
  });

  test("applyVictoryFearRelief returns only the living characters it calmed", () => {
    const { ctx } = makeCtx();
    const [a, b, c] = ctx.party;
    a!.survival.fear = 20.4;
    b!.survival.fear = 0;
    c!.survival.fear = 30;
    c!.isAlive = false;
    const calmed = applyVictoryFearRelief(ctx.party, false, SURVIVAL.fearQuickVictoryRoundThreshold);
    expect(calmed).toEqual([a!]);
    expect(a!.survival.fear).toBe(roundFear(20.4 - SURVIVAL.fearVictoryRelief));
    expect(c!.survival.fear).toBe(30);
  });

  test("applyHitFear returns what was actually added: nothing past 100, nothing for the dead", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.survival.fear = 99;
    expect(applyHitFear(c, 100, NEUTRAL_FAITH, ctx.party)).toBe(1);
    expect(c.survival.fear).toBe(100);
    expect(applyHitFear(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(0);
    c.survival.fear = 10;
    c.isAlive = false;
    expect(applyHitFear(c, 1, NEUTRAL_FAITH, ctx.party)).toBe(0);
    expect(c.survival.fear).toBe(10);
  });

  test("applyVictoryFearRelief: regular vs elite/boss, quick-win vs normal, never stacked", () => {
    const { ctx } = makeCtx();
    for (const c of ctx.party) c.survival.fear = 50;
    applyVictoryFearRelief(ctx.party, false, SURVIVAL.fearQuickVictoryRoundThreshold);
    expect(ctx.party.every((c) => c.survival.fear === 50 - SURVIVAL.fearVictoryRelief)).toBe(true);

    for (const c of ctx.party) c.survival.fear = 50;
    applyVictoryFearRelief(ctx.party, false, SURVIVAL.fearQuickVictoryRoundThreshold - 1);
    expect(ctx.party.every((c) => c.survival.fear === 50 - SURVIVAL.fearVictoryReliefQuick)).toBe(true);

    for (const c of ctx.party) c.survival.fear = 50;
    applyVictoryFearRelief(ctx.party, true, SURVIVAL.fearEliteOrBossQuickVictoryRoundThreshold);
    expect(ctx.party.every((c) => c.survival.fear === 50 - SURVIVAL.fearEliteOrBossVictoryRelief)).toBe(true);

    for (const c of ctx.party) c.survival.fear = 50;
    applyVictoryFearRelief(ctx.party, true, SURVIVAL.fearEliteOrBossQuickVictoryRoundThreshold - 1);
    expect(ctx.party.every((c) => c.survival.fear === 50 - SURVIVAL.fearEliteOrBossVictoryReliefQuick)).toBe(true);
  });

  test("beating an Elite in round 1 gets the quick elite/boss relief", () => {
    const { ctx } = makeCtx();
    const elite = spawnMonster("skeleton-guard", 1, { tier: "elite" });
    elite.hp = 1;
    ctx.monsters.push(elite);

    const combat = startCombat("r1", [elite.id], ctx, false);
    for (const c of ctx.party) c.survival.fear = 50;
    for (const ref of livingCharacterRefs(combat, ctx)) {
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      queueAction(combat, ref, skillId, targets, ctx);
    }
    resolveRound(combat, ctx, 1);
    expect(combat.outcome).toBe("victory");
    expect(ctx.party.every((c) => c.survival.fear === 50 - SURVIVAL.fearEliteOrBossVictoryReliefQuick)).toBe(true);
  });

  test("satiety: drain by room type, Exhausted and Dying thresholds", () => {
    const { state } = new Game(1, ["knight", "mage", "rogue", "acolyte"]);
    drainSatiety(state, SATIETY_DRAIN_COMBAT, []);
    expect(state.satiety).toBe(100 - SATIETY_DRAIN_COMBAT);
    drainSatiety(state, SATIETY_DRAIN_EVENT, []);
    expect(state.satiety).toBe(100 - SATIETY_DRAIN_COMBAT - SATIETY_DRAIN_EVENT);
    drainSatiety(state, 0, []); // Rest room
    expect(state.satiety).toBe(100 - SATIETY_DRAIN_COMBAT - SATIETY_DRAIN_EVENT);
    expect(isPartyExhausted(state.satiety)).toBe(false);
    expect(isPartyDying(state.satiety)).toBe(false);

    state.satiety = SURVIVAL.exhaustedThreshold;
    expect(isPartyExhausted(state.satiety)).toBe(false);
    state.satiety = SURVIVAL.exhaustedThreshold - 1;
    expect(isPartyExhausted(state.satiety)).toBe(true);
    expect(isPartyDying(state.satiety)).toBe(false);

    state.satiety = SURVIVAL.dyingThreshold;
    expect(isPartyDying(state.satiety)).toBe(false);
    state.satiety = SURVIVAL.dyingThreshold - 1;
    expect(isPartyExhausted(state.satiety)).toBe(true);
    expect(isPartyDying(state.satiety)).toBe(true);
  });

  test("Exhausted multiplies a character's own base stats but leaves artifact statBoost untouched", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.equippedArtifacts.push(...artifactFixtures("iron-gauntlet")); // +3 attack
    const baseAttack = statsForLevel(getClass(c.classId), c.level).attack;

    recomputeCharacterStats(c, 100, null);
    expect(c.attack).toBe(baseAttack + Math.max(8, Math.round(baseAttack * 0.2)));

    recomputeCharacterStats(c, SURVIVAL.exhaustedThreshold - 1, null);
    expect(c.attack).toBe(Math.round(baseAttack * SURVIVAL.exhaustedStatMultiplier) + Math.max(8, Math.round(baseAttack * 0.2)));
    expect(c.maxHp).toBe(statsForLevel(getClass(c.classId), c.level).maxHp);
  });

  test("reflectDamage: a monster's attack on the bearer reflects a percent back", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.equippedAbilityId = "thornhide";

    for (const c of ctx.party) {
      if (c.id !== knight.id) c.isAlive = false;
    }
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 200;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };
    queueAction(combat, self, "slash", [{ kind: "monster", id: rat.id }], ctx);
    const ratHpBefore = rat.hp;
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("reflected from"))).toBe(true);
    expect(rat.hp).toBeLessThan(ratHpBefore);
  });

  test("lifesteal and healOnKill heal the equipped character on their own damage", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.equippedAbilityId = "reapers-instinct";
    knight.hp = Math.max(1, knight.maxHp - 100);
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.hp = 1;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const attackSkill = knight.unlockedSkillIds.map(getSkill).find((s) => s.target === "singleEnemy")!;
    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    queueAction(combat, { kind: "character", id: knight.id }, attackSkill.id, [enemyRef], ctx);
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("from an artifact after a kill"))).toBe(true);
    const [before, after] = t("combat.lifesteal", { bearer: knight.name, amount: "|" }).split("|");
    expect(combat.log.some((l) => l.text.startsWith(before!) && l.text.endsWith(after!))).toBe(true);
  });

  test("lifesteal rounds separately for each hit of a multi-hit skill", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.equippedAbilityId = "reapers-instinct"; // 8% lifesteal
    knight.hp = Math.max(1, knight.maxHp - 100);
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.hp = 99999;
    rat.defense = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    // offenseMultiplierPercent 0 makes each hit a flat 20, so the total (60) is exact.
    const multiHitSkill: SkillDefinition = {
      id: "test-multi-hit",
      name: "Test Multi Hit",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 20, offenseMultiplierPercent: 0, hitCountRange: { min: 3, max: 3 } }],
      slot: 0,
      unlockLevel: 1,
    };
    const hpBefore = knight.hp;
    applySkillEffects(multiHitSkill, knight, [rat], combat, ctx, combat.log);
    expect(knight.hp - hpBefore).toBe(6);
  });

  test("autoDamage fires at the start of the round, independent of turn order", () => {
    withAbility([MADE_BOLT], (id) => {
      const { ctx } = makeCtx();
      const mage = ctx.party.find((p) => p.classId === "mage")!;
      mage.equippedAbilityId = id;
      const rat = spawnInto(ctx, "dungeon-rat");
      const combat = startCombat("r1", [rat.id], ctx, false);
      const self: CombatantRef = { kind: "character", id: mage.id };
      queueAction(combat, self, "arcane-bolt", [{ kind: "monster", id: rat.id }], ctx);
      resolveRound(combat, ctx);
      const firstAutoHit = combat.log.findIndex((l) => l.text.includes("Fixture Ability"));
      const firstAction = combat.log.findIndex((l) => l.text.includes("Arcane Bolt"));
      expect(firstAutoHit).toBeGreaterThanOrEqual(0);
      expect(firstAction).toBeGreaterThanOrEqual(0);
      expect(firstAutoHit).toBeLessThan(firstAction);
    });
  });

  test("autoDamage Abilities hit one target and scale off base magicPower or base attack", () => {
    withAbility([MADE_BOLT], (made) => {
      const taken = (abilityId: string, classId: string, liveStat: number | null) => {
        const { ctx } = makeCtx();
        const c = ctx.party.find((p) => p.classId === classId)!;
        c.level = 60;
        c.equippedAbilityId = abilityId;
        const rats = [spawnInto(ctx, "dungeon-rat"), spawnInto(ctx, "dungeon-rat")];
        for (const r of rats) r.maxHp = r.hp = 50000;
        const combat = startCombat("r1", rats.map((r) => r.id), ctx, false);
        if (liveStat !== null) c.attack = c.magicPower = liveStat;
        resolveRound(combat, ctx);
        const hits = rats.map((r) => 50000 - r.hp).filter((d) => d > 0);
        expect(hits).toHaveLength(1);
        return hits[0]!;
      };
      expect(taken(made, "mage", null)).toBeGreaterThan(taken(made, "rogue", null));
      expect(taken("lodestone", "rogue", null)).toBeGreaterThan(taken("lodestone", "mage", null));
      // live stats (buffs, equipment) never feed the tick
      expect(taken(made, "mage", 9999)).toBe(taken(made, "mage", null));
      expect(taken("lodestone", "rogue", 1)).toBe(taken("lodestone", "rogue", null));
    });
  });

  test("cooldownReduction shortens a skill's cooldown at resolution", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    rogue.equippedAbilityId = "grandmasters-focus";
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: rogue.id };
    expect(queueAction(combat, self, "poison-coat", [self], ctx)).toBeNull();
    resolveRound(combat, ctx);
    // 4 - 1 reduction = 3 when cast mid-round, then the same round's end tick takes it to 2.
    expect(rogue.cooldownsRemaining["poison-coat"]).toBe(2);
  });

  test("expBoost from an Ability increases EXP gained on victory", () => {
    withAbility([{ kind: "expBoost", percent: 15 }], (id) => {
      const game = new Game(3);
      const knight = game.state.party[0]!;
      knight.equippedAbilityId = id;

      const rat = spawnMonster("dungeon-rat", 1);
      rat.hp = 1;
      game.ctx.monsters.push(rat);
      const room = getRoom(game.state.floor, game.state.currentRoomId);
      room.monsterIds = [rat.id];
      room.cleared = false;
      game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);

      const attackSkill = knight.unlockedSkillIds.map(getSkill).find((s) => s.target === "singleEnemy")!;
      const enemyRef: CombatantRef = { kind: "monster", id: rat.id };
      expect(game.queue({ kind: "character", id: knight.id }, attackSkill.id, [enemyRef])).toBeNull();
      game.resolve();

      const expectedExp = Math.round(rat.expReward * 1.15);
      expect(game.state.combat!.log.some((l) => l.text.includes(`gains ${expectedExp} EXP`))).toBe(true);
    });
  });

  test("magicPower and speed statBoosts apply to the bearer and survive Exhausted", () => {
    const { ctx } = makeCtx();
    const c = ctx.party.find((character) => character.classId === "mage")!;
    const cls = getClass(c.classId);
    const baseMagic = statsForLevel(cls, c.level).magicPower;
    c.equippedArtifacts.push(...artifactFixtures("heart-of-the-furnace", "runners-ankle-cord", "cracked-scrying-glass"));
    recomputeCharacterStats(c, 100, null);
    expect(c.magicPower).toBe(baseMagic + Math.max(8, Math.round(baseMagic * 0.2)));
    expect(c.speed).toBe(cls.baseSpeed + 2);

    recomputeCharacterStats(c, SURVIVAL.exhaustedThreshold - 1, null);
    expect(c.magicPower).toBe(Math.round(baseMagic * SURVIVAL.exhaustedStatMultiplier) + Math.max(8, Math.round(baseMagic * 0.2)));
    expect(c.speed).toBe(Math.round(cls.baseSpeed * SURVIVAL.exhaustedStatMultiplier) + 2);
  });

  test("alwaysHit and debuffResist combine as independent chances across artifacts and the Ability", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    expect(alwaysHitChance(c)).toBe(0);
    expect(debuffResistPercent(c)).toBe(0);

    c.equippedAbilityId = "warded-flesh";
    expect(debuffResistPercent(c)).toBe(16);
    c.equippedAbilityId = "unerring-will";
    expect(alwaysHitChance(c)).toBe(20);
    expect(debuffResistPercent(c)).toBe(0);
  });

  test("every artifact effect kind has a formatter line", () => {
    for (const artifact of ARTIFACTS) {
      expect(formatArtifactEffect(artifact)).not.toContain(t("effect.default"));
    }
  });
});
