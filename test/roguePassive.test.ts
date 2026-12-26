import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getClass, getEffectiveSkill, getSkill, validatePassiveStatusIds, validatePassiveVenom } from "../src/data/classes";
import { spawnMonster } from "../src/data/monsters";
import { STATUS_EFFECTS, getStatusEffect } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { startCombat } from "../src/engine/combat";
import { applySkillEffects } from "../src/engine/combatCast";
import { effectiveResistPercent } from "../src/engine/damageMath";
import { resolveSkillEffect, tickSpecialEffects, specialStatusSnapshot } from "../src/engine/resolver";
import { applyStatusEffectToActor } from "../src/engine/statuses";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import type { LogEntry, Monster, SkillDefinition, StatusEffectDefinition } from "../src/types";
import { makeCtx, withoutDamageRolls, pinData } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";
import { getRace } from "../src/data/monsterRaces";

pinData(
  [BALANCE.combat, { damageVariancePercent: 3, resistance: { maxPercent: 100, minPercent: -100 } }],
  [getClass("rogue").passiveSkill, { ranks: { 0: { bonusFlat: 2, bonusPercent: 5, swiftVenomChancePercent: 50 }, 1: { bonusFlat: 4, bonusPercent: 10, swiftVenomChancePercent: 60 }, 2: { bonusFlat: 8, bonusPercent: 15, swiftVenomChancePercent: 70 }, 3: { bonusFlat: 12, bonusPercent: 20, swiftVenomChancePercent: 80 } }, swiftVenom: { durationTurns: 2, exposureDurationTurns: 2 } }],
  [getSkill("poison-bomb"), { ranks: { 0: { effects: { 1: { durationTurns: 3 } } }, 1: { effects: { 1: { durationTurns: 3 } } }, 2: { effects: { 1: { durationTurns: 3 } } } } }],
  [getRace("shadow-creature"), { subRaces: { 0: { profile: { resistPercent: { poison: 100 } } } } }],
  [getStatusEffect("poison-vulnerable"), { damageTakenByTypePercent: { poison: 30 }, resistReductionPercent: { poison: 20 } }],
  [getStatusEffect("venom-exposure"), { resistReductionPercent: { poison: 20 } }],
  [getStatusEffect("venom-exposure-ii"), { resistReductionPercent: { poison: 25 } }],
  [getStatusEffect("venom-exposure-iii"), { resistReductionPercent: { poison: 30 } }],
);

withoutDamageRolls();

const cut: StatusEffectDefinition = { id: "fx-rogue-cut", name: "fx", description: "x", perTurnEffects: [], resistReductionPercent: { poison: 80 } };
const mark: StatusEffectDefinition = { id: "fx-rogue-mark", name: "fx mark", description: "x", perTurnEffects: [] };
beforeAll(() => { STATUS_EFFECTS.push(cut, mark); });
afterAll(() => { for (const def of [cut, mark]) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(def), 1); });

const LEVELS = [1, 5, 20, 35];
const POISONS = ["poisoned", "poisoned-ii", "poisoned-iii"];

function scene(level = 35, rogueSpeed = 21, targetSpeed = 20, seed = 1) {
  const { ctx } = makeCtx(seed);
  const rogue = ctx.party.find((p) => p.classId === "rogue")!;
  rogue.level = level;
  rogue.speed = rogueSpeed;
  const spawn = (): Monster => {
    const m = spawnMonster("goblin", 1);
    m.hp = m.maxHp = 100000;
    m.defense = 0;
    m.speed = targetSpeed;
    ctx.monsters.push(m);
    return m;
  };
  const target = spawn();
  const combat = startCombat("venom", [target.id], ctx, false);
  const rolls: number[] = [];
  let succeed = true;
  ctx.rng.chance = (p: number) => {
    rolls.push(p);
    return succeed;
  };
  const log: LogEntry[] = [];
  const cast = (skill: SkillDefinition | string, targets: Monster[] = [target]) => {
    const def = typeof skill === "string" ? getEffectiveSkill(getSkill(skill), rogue.level) : skill;
    applySkillEffects({ ...def, alwaysHits: true }, rogue, targets, combat, ctx, log);
  };
  const coat = (rank: number) => {
    for (const effect of getSkill("poison-coat").ranks![rank - 1]!.effects!) resolveSkillEffect(effect, rogue, rogue, { log: [] });
    rogue.speed = rogueSpeed;
  };
  return { ctx, rogue, target, spawn, combat, log, cast, coat, rolls, fail: () => { succeed = false; }, pass: () => { succeed = true; } };
}

const status = (m: Monster, ids: string[]) => m.activeStatusEffects.filter((s) => ids.includes(s.statusEffectId));
const poisonOn = (m: Monster) => status(m, POISONS);
const exposureOn = (m: Monster) => m.activeStatusEffects.filter((s) => getStatusEffect(s.statusEffectId).id.startsWith("venom-exposure"));
const landed = (log: LogEntry[], m: Monster) => log.filter((e) => e.hit?.targetId === m.id).map((e) => e.hit!.amount);

describe("Swift Venom", () => {
  test("needs the Rogue strictly faster", () => {
    for (const speed of [21, 22]) {
      const s = scene(35, 21, speed);
      s.cast("stab");
      expect(s.rolls).not.toContain(0.8);
      expect(poisonOn(s.target)).toEqual([]);
      expect(exposureOn(s.target)).toEqual([]);
    }
  });

  test("rolls 50/60/70/80% and applies Exposure from Rank I, then Poisoned I for 2 turns", () => {
    for (const [index, level] of LEVELS.entries()) {
      const s = scene(level);
      s.cast("stab");
      expect(s.rolls.filter((p) => p === [0.5, 0.6, 0.7, 0.8][index])).toHaveLength(1);
      expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: "poisoned", turnsRemaining: 2 }]);
      expect(effectiveResistPercent(s.target, "poison")).toBe([0, -20, -25, -30][index]!);
      expect(exposureOn(s.target).map((e) => e.turnsRemaining)).toEqual(index ? [2] : []);
      expect(s.log.map((e) => e.text)).toContain(t("combat.swiftVenom", { actor: s.rogue.name, target: s.target.name }));
      // Exposure is on before the Poison lands.
      if (index) expect(s.target.activeStatusEffects.map((e) => e.statusEffectId)[0]).toStartWith("venom-exposure");
    }
  });

  test("a failed roll applies nothing and logs nothing", () => {
    const s = scene();
    s.fail();
    s.cast("stab");
    expect(s.target.activeStatusEffects).toEqual([]);
    expect(s.log.map((e) => e.text)).not.toContain(t("combat.swiftVenom", { actor: s.rogue.name, target: s.target.name }));
  });

  test("Flurry rolls once per target per cast, even after a failure", () => {
    const s = scene();
    s.fail();
    s.cast("flurry-assault");
    expect(s.rolls.filter((p) => p === 0.8)).toHaveLength(1);
    s.cast("flurry-assault");
    expect(s.rolls.filter((p) => p === 0.8)).toHaveLength(2);
  });

  test("each target of one cast has its own roll", () => {
    const s = scene();
    const other = s.spawn();
    const sweep: SkillDefinition = { ...getSkill("stab"), target: "allEnemies" };
    s.cast(sweep, [s.target, other]);
    expect(s.rolls.filter((p) => p === 0.8)).toHaveLength(2);
    expect(poisonOn(other)).toHaveLength(1);
  });

  test("a total miss rolls nothing", () => {
    const s = scene();
    s.rogue.survival.fear = 100;
    s.ctx.rng.next = () => 0;
    applySkillEffects(getEffectiveSkill(getSkill("stab"), 35), s.rogue, [s.target], s.combat, s.ctx, s.log);
    expect(s.rolls).not.toContain(0.8);
    expect(s.target.activeStatusEffects).toEqual([]);
  });

  test("Exposure refreshes without adding up and expires after 2 turns", () => {
    const s = scene();
    s.cast("stab");
    s.cast("stab");
    expect(exposureOn(s.target)).toHaveLength(1);
    expect(effectiveResistPercent(s.target, "poison")).toBe(-30);
    for (let turn = 0; turn < 2; turn++) tickSpecialEffects(s.target, specialStatusSnapshot(s.target), { log: [] });
    expect(exposureOn(s.target)).toEqual([]);
  });
});

describe("Poison Coat", () => {
  test("faster: Swift Venom is certain and Poison takes the Coat's rank for 3 turns", () => {
    for (const rank of [1, 2, 3]) {
      const s = scene(20);
      s.coat(rank);
      s.fail();
      s.cast("stab");
      expect(s.rolls).not.toContain(0.7);
      expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: POISONS[rank - 1], turnsRemaining: 3 }]);
      expect(effectiveResistPercent(s.target, "poison")).toBe(-25);
    }
  });

  test("not faster: the Coat still poisons but cuts no resistance", () => {
    const s = scene(35, 21, 21);
    s.coat(3);
    s.cast("stab");
    expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: "poisoned-iii", turnsRemaining: 3 }]);
    expect(exposureOn(s.target)).toEqual([]);
  });

  test("Rank 0 with a Coat adds no Exposure", () => {
    const s = scene(1);
    s.coat(1);
    s.cast("stab");
    expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: "poisoned", turnsRemaining: 3 }]);
    expect(exposureOn(s.target)).toEqual([]);
  });

  test("Coat and passive poison apply once per target per cast", () => {
    const s = scene();
    s.coat(1);
    s.cast("flurry-assault");
    const lines = s.log.filter((e) => e.text.includes(getStatusEffect("poisoned").name) && e.kind === "debuff");
    expect(lines).toHaveLength(1);
    expect(poisonOn(s.target)).toHaveLength(1);
  });

  test("Poison Bomb and the Coat keep the stronger rank and poison once", () => {
    for (const [coat, level, expected] of [[3, 15, "poisoned-iii"], [1, 65, "poisoned-iii"], [1, 40, "poisoned-ii"]] as const) {
      for (const speed of [20, 30]) {
        const s = scene(level, 21, speed);
        s.coat(coat);
        s.cast("poison-bomb");
        expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: expected, turnsRemaining: 3 }]);
        expect(s.log.filter((e) => e.text.includes(getStatusEffect("poisoned").name) && e.kind === "debuff")).toHaveLength(1);
      }
    }
  });

  test("Poison Bomb and Swift Venom alone also poison once, at the Bomb's rank", () => {
    for (const speed of [20, 30]) {
      const s = scene(65, 21, speed);
      s.cast("poison-bomb");
      expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: "poisoned-iii", turnsRemaining: 3 }]);
      expect(s.log.filter((e) => e.text.includes(getStatusEffect("poisoned").name) && e.kind === "debuff")).toHaveLength(1);
    }
  });

  test("Venom Edge stays from skill rank II", () => {
    const s = scene();
    const before = s.rogue.attack;
    s.coat(3);
    expect(s.rogue.attack).toBeGreaterThan(before);
  });
});

describe("bonus Poison damage", () => {
  const hit = (amount: number): SkillDefinition => ({
    ...getSkill("stab"),
    effects: [{ kind: "damage", amount, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }],
  });

  test("100 damage adds 7/14/23/32, with no crit, DEF or recursion", () => {
    for (const [index, level] of LEVELS.entries()) {
      const s = scene(level, 21, 30);
      s.target.defense = 500;
      applyStatusEffectToActor(s.target, "poisoned", 3, { log: [] });
      const plain = hit(100);
      s.cast(plain);
      expect(landed(s.log, s.target)).toEqual([100, [7, 14, 23, 32][index]!]);
    }
  });

  test("a critical hit's bonus is figured from it and does not crit again", () => {
    const s = scene(35, 21, 30);
    applyStatusEffectToActor(s.target, "poisoned", 3, { log: [] });
    const skill = hit(100);
    s.cast({ ...skill, effects: [{ ...skill.effects![0]!, critChance: 1 }] });
    const [main, bonus] = landed(s.log, s.target);
    expect(bonus).toBe(Math.round(main! * 0.2) + 12);
    expect(s.log.filter((e) => e.hit?.crit)).toHaveLength(1);
  });

  test("damage-taken effects on the target are not applied to the bonus twice", () => {
    const s = scene(35, 21, 30);
    applyStatusEffectToActor(s.target, "poisoned", 3, { log: [] });
    const marked = STATUS_EFFECTS.find((d) => (d.damageTakenPercent ?? 0) > 0)!;
    applyStatusEffectToActor(s.target, marked.id, 3, { log: [] });
    s.cast(hit(100));
    const [main, bonus] = landed(s.log, s.target);
    expect(bonus).toBe(Math.round(main! * 0.2) + 12);
  });

  test("each of Flurry's three hits checks it, after a failed Swift Venom", () => {
    const s = scene(35);
    s.fail();
    s.cast("flurry-assault");
    expect(landed(s.log, s.target)).toHaveLength(3);
    applyStatusEffectToActor(s.target, "poisoned", 2, { log: [] });
    s.log.length = 0;
    s.cast("flurry-assault");
    expect(landed(s.log, s.target)).toHaveLength(6);
  });

  test("the hit that Swift Venom poisons already earns the bonus", () => {
    const s = scene();
    s.cast("stab");
    expect(landed(s.log, s.target)).toHaveLength(2);
  });

  test("a clean target gets none, and a Bomb's own late poison does not count", () => {
    const s = scene(35, 21, 30);
    s.cast("stab");
    s.cast("poison-bomb");
    expect(landed(s.log, s.target)).toHaveLength(2);
  });
});

describe("Poison Vulnerable, direct Poison and the bonus", () => {
  test("Venom Brand's mark multiplies the bonus once", () => {
    const s = scene(35, 21, 30);
    applyStatusEffectToActor(s.target, "poisoned", 3, { log: [] });
    applyStatusEffectToActor(s.target, "poison-vulnerable", 3, { log: [] });
    s.cast({ ...getSkill("stab"), effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }] });
    const [main, bonus] = landed(s.log, s.target);
    const def = getStatusEffect("poison-vulnerable");
    const multiplier = (1 + def.resistReductionPercent!.poison! / 100) * (1 + def.damageTakenByTypePercent!.poison! / 100);
    expect(main).toBe(100);
    expect(bonus).toBe(Math.round(32 * multiplier));
  });

  test("at -100 effective resistance it is 2.6 times", () => {
    const s = scene(35, 21, 30);
    for (const id of ["poisoned", "poison-vulnerable", cut.id]) applyStatusEffectToActor(s.target, id, 3, { log: [] });
    s.cast({ ...getSkill("stab"), effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }] });
    expect(effectiveResistPercent(s.target, "poison")).toBe(-100);
    expect(landed(s.log, s.target)[1]).toBe(Math.round(32 * 2.6));
  });
});

describe("Venomcraft edges", () => {
  const swiftLine = (s: ReturnType<typeof scene>) => s.log.map((e) => e.text).includes(t("combat.swiftVenom", { actor: s.rogue.name, target: s.target.name }));

  test("a thrown item rolls no Swift Venom; the Coat still poisons it", () => {
    const bare = scene();
    bare.cast({ ...getSkill("stab"), fromItem: true });
    expect(bare.rolls).not.toContain(0.8);
    expect(bare.target.activeStatusEffects).toEqual([]);
    const coated = scene();
    coated.coat(1);
    coated.cast({ ...getSkill("stab"), fromItem: true });
    expect(poisonOn(coated.target)).toHaveLength(1);
    expect(exposureOn(coated.target)).toEqual([]);
    expect(swiftLine(coated)).toBe(false);
  });

  test("an Artifact mark's exposure is not added to the bonus again", () => {
    const s = scene(35, 21, 30);
    applyStatusEffectToActor(s.target, "poisoned", 3, { log: [] });
    s.target.activeStatusEffects.push({ statusEffectId: mark.id, turnsRemaining: 3, artifactMark: { ownerId: s.rogue.id, expiry: 3 }, artifactDirectExposurePercent: 50 });
    s.cast({ ...getSkill("stab"), effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }] });
    expect(landed(s.log, s.target)).toEqual([150, Math.round(150 * 0.2) + 12]);
  });

  test("an immune target gets no Swift Venom line", () => {
    const s = scene(1);
    const ghost = spawnMonster("ghost", 1);
    ghost.hp = ghost.maxHp = 100000;
    ghost.speed = 1;
    s.ctx.monsters.push(ghost);
    s.cast("stab", [ghost]);
    expect(poisonOn(ghost)).toEqual([]);
    expect(s.log.map((e) => e.text)).not.toContain(t("combat.swiftVenom", { actor: s.rogue.name, target: ghost.name }));
  });

  test("a target killed by the first hit is neither rolled nor poisoned", () => {
    const s = scene();
    s.coat(3);
    s.target.hp = 1;
    s.cast("flurry-assault");
    expect(s.target.hp).toBe(0);
    expect(s.rolls).not.toContain(0.8);
    expect(s.target.activeStatusEffects).toEqual([]);
    expect(swiftLine(s)).toBe(false);
  });

  const withExtra = (extra: object): SkillDefinition => ({
    ...getSkill("stab"),
    effects: [getSkill("stab").effects![0]!, { kind: "applyStatusEffect", statusEffectId: "poisoned-iii", durationTurns: 9, ...extra }],
  });

  test("an effect with a filter of its own is not merged into the on-hit poison", () => {
    for (const extra of [{ appliesToRelation: "ally" }, { requiresTargetControl: true }]) {
      const s = scene();
      s.coat(1);
      s.cast(withExtra(extra));
      expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: "poisoned", turnsRemaining: 3 }]);
    }
  });

  test("a rank-weighted poison still rolls its own level", () => {
    const s = scene();
    s.coat(1);
    s.cast(withExtra({ statusEffectId: "poisoned", rankWeights: [0, 0, 1] }));
    expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: "poisoned-iii" }]);
  });

  test("a damage effect's own on-hit poison still lands", () => {
    const s = scene();
    s.coat(1);
    const onHitStatus = { statusEffectId: "poisoned-iii", chance: 1, durationTurns: 3 };
    s.cast({ ...getSkill("stab"), effects: [{ ...getSkill("stab").effects![0]!, onHitStatus }] });
    expect(poisonOn(s.target)).toMatchObject([{ statusEffectId: "poisoned-iii" }]);
  });
});

describe("Venomcraft data and text", () => {
  const rogue = () => getClass("rogue");

  test("the loader rejects bad Swift Venom data", () => {
    const passive = rogue().passiveSkill;
    const bad = (over: object, rankOver: object = {}) =>
      () => validatePassiveVenom({ ...rogue(), passiveSkill: { ...passive, ranks: passive.ranks.map((r) => ({ ...r, ...rankOver })), ...over } });
    expect(bad({})).not.toThrow();
    expect(bad({ swiftVenom: undefined })).toThrow("swiftVenom");
    expect(bad({ swiftVenom: { ...passive.swiftVenom!, durationTurns: 0 } })).toThrow("swiftVenom");
    expect(bad({}, { swiftVenomChancePercent: 101 })).toThrow("swiftVenomChancePercent");
    expect(() => validatePassiveStatusIds("rogue", { ...passive, swiftVenom: { ...passive.swiftVenom!, statusEffectId: "nope" } })).toThrow("nope");
    expect(() => validatePassiveStatusIds("rogue", { ...passive, ranks: [{ ...passive.ranks[1]!, exposureStatusEffectId: "nope" }] })).toThrow("nope");
  });

  test("the passive line states each rank's figures", () => {
    const passive = rogue().passiveSkill;
    expect(formatPassiveEffect(passive, passive.ranks[0]!)).toBe(
      `${t("passive.rogueSwiftVenom", { chance: 50 })} ${t("passive.roguePoisonBonus", { percent: 5, flat: 2 })}`
    );
    expect(formatPassiveEffect(passive, passive.ranks[3]!)).toBe(
      `${t("passive.rogueSwiftVenom", { chance: 80 })} ${t("passive.rogueExposure", { resist: 30, turns: 2 })} ${t("passive.roguePoisonBonus", { percent: 20, flat: 12 })}`
    );
  });
});
