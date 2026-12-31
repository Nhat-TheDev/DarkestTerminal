import { describe, expect, test } from "bun:test";
import { getClass, getEffectiveSkill, getSkill, validateClass } from "../src/data/classes";
import { spawnMonster } from "../src/data/monsters";
import { getStatusEffect, validateStatusEffect } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { clearCombatResources, resolveRound, startCombat } from "../src/engine/combat";
import { applySkillEffects } from "../src/engine/combatCast";
import { isHelpfulStatusEffect } from "../src/engine/statusRoles";
import { COMBAT_FX } from "../src/data/combatFx";
import { effectiveResistPercent } from "../src/engine/damageMath";
import { applyStatusEffectToActor, resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import { isSaveMonstersValid } from "../src/engine/save";
import type { CharacterClass, LogEntry, Monster } from "../src/types";
import { makeCtx, withoutDamageRolls, pinData } from "./helpers";
import { getRace } from "../src/data/monsterRaces";

pinData(
  [getClass("plague-doctor").passiveSkill, { ranks: { 0: { durationTurns: 2, procChancePercent: 20 }, 1: { durationTurns: 2, procChancePercent: 25, toxicityMax: 5 }, 2: { durationTurns: 2, procChancePercent: 30, toxicityMax: 5 }, 3: { durationTurns: 2, procChancePercent: 35, toxicityMax: 5 } }, toxicity: { decayPerTurn: 1, holdTurns: 2 } }],
  [getSkill("vial-toss"), { toxicity: { build: 1, reaction: { procChanceBonusPercent: 30 }, spend: 2 } }],
  [getSkill("fire-vial"), { ranks: { 2: { effects: { 0: { onReaction: { precededBy: { durationTurns: 3 } } } } } }, toxicity: { build: 2, spend: 3 } }],
  [getSkill("blinding-vial"), { ranks: { 0: { effects: { 1: { durationTurns: 2 } } }, 1: { effects: { 1: { durationTurns: 2 } } }, 2: { effects: { 1: { durationTurns: 2 } } } }, toxicity: { build: 2, spend: 4 } }],
  [getSkill("spreading-toxic-fog"), { ranks: { 0: { effects: { 1: { onReaction: { precededBy: { durationTurns: 3 } } } } }, 1: { effects: { 1: { onReaction: { precededBy: { durationTurns: 3 } } } } }, 2: { effects: { 1: { onReaction: { precededBy: { durationTurns: 3 } } } } } }, toxicity: { build: 2, spend: 4 } }],
  [getSkill("volatile-flask"), { toxicity: { build: 1, spend: 5 } }],
  [getSkill("total-plague"), { ranks: { 2: { effects: { 0: { onReaction: { precededBy: { durationTurns: 3 } } } } } }, toxicity: { build: 3, spend: 5 } }],
  [getRace("beast"), { subRaces: { 2: { profile: { resistPercent: { fire: 40 } } } } }],
  [getStatusEffect("flammable"), { resistReductionPercent: { fire: 40 } }],
  [getStatusEffect("toxic-saturation"), { resistReductionPercent: { poison: 20 } }],
  [getStatusEffect("systemic-collapse"), { healingReceivedReductionPercent: 80 }],
);

withoutDamageRolls();

const POOL = ["poisoned", "burning", "weakened", "blinded", "slowed", "enfeebled"];
const FORMULA = [0.2, 0.25, 0.3, 0.35];
const VIALS = ["vial-toss", "fire-vial", "blinding-vial", "spreading-toxic-fog", "volatile-flask", "total-plague"];

function scene(level = 35, count = 1, seed = 1) {
  const { ctx } = makeCtx(seed);
  const doctor = ctx.party.find((p) => p.classId === "plague-doctor")!;
  doctor.level = level;
  const monsters: Monster[] = Array.from({ length: count }, () => {
    const m = spawnMonster("goblin", 1);
    m.hp = m.maxHp = 100000;
    m.defense = 0;
    m.name = `${m.name} ${ctx.monsters.length}`;
    ctx.monsters.push(m);
    return m;
  });
  const combat = startCombat("formula", monsters.map((m) => m.id), ctx, false);
  const rolls: number[] = [];
  const state = { formula: false as boolean, other: true as boolean };
  ctx.rng.chance = (p: number) => {
    rolls.push(Math.round(p * 100) / 100);
    return FORMULA.includes(p) || (p >= 0.5 && p <= 0.65) ? state.formula : state.other;
  };
  const log: LogEntry[] = [];
  const cast = (skillId: string, targets: Monster[] = monsters, skillLevel = level, alwaysHits = true) => {
    applySkillEffects({ ...getEffectiveSkill(getSkill(skillId), skillLevel), alwaysHits }, doctor, targets, combat, ctx, log);
  };
  const toxic = (m: Monster, value: number) => { m.toxicity = { value, idleTurns: 0 }; };
  return { ctx, doctor, monsters, target: monsters[0]!, combat, rolls, state, log, cast, toxic };
}

const value = (m: Monster) => m.toxicity?.value ?? 0;
const has = (m: Pick<Monster, "activeStatusEffects">, id: string) => m.activeStatusEffects.find((s) => s.statusEffectId === id);
const reacts = (m: Monster, reaction: string) => t("combat.reaction", { target: m.name, reaction });
const formulaRolls = (rolls: number[]) => rolls.filter((p) => FORMULA.includes(p));

describe("Formula", () => {
  test("the passive is Experimental Formula", () => {
    const passive = getClass("plague-doctor").passiveSkill;
    expect(passive.id).toBe("experimental-formula");
    expect(passive.name).toBe("Experimental Formula");
    expect(passive.debuffPool).toEqual(POOL);
    expect(passive.ranks.map((r) => r.toxicityMax !== undefined)).toEqual([false, true, true, true]);
  });

  test("rolls 1/2/2/2 times at 20/25/30/35% per target, once after a multi-hit cast", () => {
    for (const [index, level] of [1, 5, 20, 35].entries()) {
      const s = scene(level, 2);
      s.cast("volatile-flask", s.monsters, 25);
      expect(formulaRolls(s.rolls)).toEqual(Array(2 * (index ? 2 : 1)).fill(FORMULA[index]!));
    }
  });

  test("comes after every hit of the cast", () => {
    const s = scene(35);
    s.state.formula = true;
    s.cast("volatile-flask");
    const lastHit = s.log.map((e) => e.hit?.targetId).lastIndexOf(s.target.id);
    const gained = s.log.findIndex((e) => e.kind === "debuff");
    expect(gained).toBeGreaterThan(lastHit);
  });

  test("a success applies one of the six statuses for 2 turns, a failure none", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 80; seed++) {
      const s = scene(1, 1, seed);
      s.state.formula = true;
      s.cast("vial-toss");
      expect(s.target.activeStatusEffects).toHaveLength(1);
      expect(s.target.activeStatusEffects[0]!.turnsRemaining).toBe(2);
      seen.add(s.target.activeStatusEffects[0]!.statusEffectId);
    }
    expect([...seen].sort()).toEqual([...POOL].sort());
    const s = scene(35);
    s.cast("vial-toss");
    expect(s.target.activeStatusEffects).toEqual([]);
  });

  test("duplicates refresh by family", () => {
    const s = scene(35);
    s.state.formula = true;
    s.ctx.rng.pick = <T,>(list: readonly T[]) => list[0]!;
    s.cast("vial-toss");
    expect(s.target.activeStatusEffects.map((a) => a.statusEffectId)).toEqual(["poisoned"]);
  });

  test("a dead or missed target gets no roll", () => {
    const dead = scene(35);
    dead.target.hp = 1;
    dead.cast("vial-toss");
    expect(formulaRolls(dead.rolls)).toEqual([]);
    const missed = scene(35);
    applyStatusEffectToActor(missed.doctor, "blinded", 3, { log: [] });
    missed.ctx.rng.next = () => 0;
    missed.cast("vial-toss", missed.monsters, 35, false);
    expect(missed.target.hp).toBe(missed.target.maxHp);
    expect(formulaRolls(missed.rolls)).toEqual([]);
    expect(value(missed.target)).toBe(0);
  });

  test("the party gets nothing", () => {
    const s = scene(35);
    s.state.formula = true;
    s.cast("vial-toss");
    for (const c of s.ctx.party) {
      expect(c.activeStatusEffects).toEqual([]);
      expect("toxicity" in c).toBe(false);
    }
  });

  test("Rank 0 builds no Toxicity and never reacts", () => {
    const s = scene(4);
    s.cast("vial-toss");
    expect(s.target.toxicity).toBeUndefined();
    s.toxic(s.target, 5);
    s.cast("vial-toss");
    expect(value(s.target)).toBe(5);
    expect(s.log.map((e) => e.text)).not.toContain(reacts(s.target, "Catalysis"));
  });
});

describe("Toxicity", () => {
  test("builds or spends once per target per cast, and reaching 5 does not react", () => {
    const s = scene(35, 3);
    [0, 4, 5].forEach((v, i) => s.toxic(s.monsters[i]!, v));
    s.cast("volatile-flask");
    expect(s.monsters.map(value)).toEqual([1, 5, 0]);
    expect(s.log.filter((e) => e.text === reacts(s.monsters[2]!, "Chain Reaction"))).toHaveLength(1);
  });

  test("is capped at 5", () => {
    const s = scene(35);
    s.toxic(s.target, 4);
    s.cast("total-plague");
    expect(value(s.target)).toBe(5);
    expect(s.log.map((e) => e.text)).not.toContain(reacts(s.target, "Systemic Collapse"));
  });

  test("is not a status: cleanse, dispel, DoT, Formula and other classes leave it", () => {
    const s = scene(35);
    s.toxic(s.target, 3);
    applyStatusEffectToActor(s.target, "poisoned", 2, { log: [] });
    resolveSkillEffect({ kind: "removeStatusEffect" }, s.target, s.target, { log: [] });
    resolveSkillEffect({ kind: "removeStatusEffect", removesHarmfulDots: true }, s.target, s.target, { log: [] });
    applyStatusEffectToActor(s.target, "burning", 2, { log: [] });
    tickDotEffects(s.target, { log: [] });
    const knight = s.ctx.party.find((c) => c.classId === "knight")!;
    applySkillEffects({ ...getEffectiveSkill(knight.unlockedSkillIds.map(getSkill)[0]!, 1), alwaysHits: true }, knight, [s.target], s.combat, s.ctx, s.log);
    expect(value(s.target)).toBe(3);
    s.state.formula = true;
    s.cast("vial-toss");
    expect(value(s.target)).toBe(4);
  });
});

describe("Metabolism", () => {
  function rounds(s: ReturnType<typeof scene>, n: number) {
    return Array.from({ length: n }, () => {
      resolveRound(s.combat, s.ctx);
      return value(s.target);
    });
  }
  const stunned = () => {
    const s = scene(35);
    applyStatusEffectToActor(s.target, "stunned", 99, { log: [] });
    return s;
  };

  test("holds two turns, then drops 1 a turn, skipped turns included", () => {
    const s = stunned();
    s.toxic(s.target, 5);
    expect(rounds(s, 4)).toEqual([5, 5, 4, 3]);
  });

  test("building or spending resets the delay", () => {
    for (const [start, after] of [[3, 4], [5, 3]] as const) {
      const s = stunned();
      s.toxic(s.target, start);
      s.target.toxicity!.idleTurns = 9;
      s.cast("vial-toss");
      expect(rounds(s, 3)).toEqual([after, after, after - 1]);
    }
  });

  test("is cleared when the fight ends", () => {
    const s = scene(35);
    s.toxic(s.target, 5);
    clearCombatResources(s.ctx);
    expect(s.target.toxicity).toBeUndefined();
  });
});

describe("reactions", () => {
  test("every vial builds less than it spends, and Healing Draught does neither", () => {
    for (const id of VIALS) expect(getSkill(id).toxicity!.spend).toBeGreaterThan(getSkill(id).toxicity!.build);
    expect(getSkill("healing-draught").toxicity).toBeUndefined();
  });

  test.each(VIALS.map((id, i) => [id, [1, 2, 2, 2, 1, 3][i]!, [3, 2, 1, 1, 0, 0][i]!] as const))("%s: 0 to %s, 5 to %s", (id, built, left) => {
    const s = scene(100, 2);
    s.toxic(s.monsters[1]!, 5);
    s.cast(id);
    expect(s.monsters.map(value)).toEqual([built, left]);
    const name = getSkill(id).toxicity!.reaction.name;
    expect(s.log.map((e) => e.text)).toContain(reacts(s.monsters[1]!, name));
    expect(s.log.map((e) => e.text)).not.toContain(reacts(s.monsters[0]!, name));
  });

  test.each(VIALS)("%s: a total miss keeps 5 and nothing reacts", (id) => {
    const s = scene(100);
    s.toxic(s.target, 5);
    applyStatusEffectToActor(s.doctor, "blinded", 9, { log: [] });
    s.ctx.rng.next = () => 0;
    const skill = getEffectiveSkill(getSkill(id), 100);
    applySkillEffects({ ...skill, isUltimate: false }, s.doctor, [s.target], s.combat, s.ctx, s.log);
    expect(value(s.target)).toBe(5);
    expect(s.target.activeStatusEffects).toEqual([]);
    expect(s.log.map((e) => e.text)).not.toContain(reacts(s.target, skill.toxicity!.reaction.name));
  });

  test("Catalysis: +30 points on each roll, spent though the rolls fail", () => {
    for (const [index, level] of [5, 20, 35].entries()) {
      const s = scene(level, 2);
      s.toxic(s.monsters[1]!, 5);
      s.cast("vial-toss");
      const base = [0.25, 0.3, 0.35][index]!;
      const boosted = Math.round((base + 0.3) * 100) / 100;
      expect(s.rolls.filter((p) => p === base || p === boosted)).toEqual([base, base, boosted, boosted]);
      expect(value(s.monsters[1]!)).toBe(3);
    }
  });

  test("Combustion: Flammable is on before the hit, refreshes, never stacks", () => {
    const hit = (start: number) => {
      const s = scene(35);
      s.toxic(s.target, start);
      s.cast("fire-vial");
      return s;
    };
    const plain = hit(0);
    const react = hit(5);
    expect(effectiveResistPercent(react.target, "fire")).toBe(effectiveResistPercent(plain.target, "fire") - 40);
    expect(react.target.maxHp - react.target.hp).toBeGreaterThan(plain.target.maxHp - plain.target.hp);
    expect(has(react.target, "flammable")!.turnsRemaining).toBe(3);
    react.toxic(react.target, 5);
    react.cast("fire-vial");
    expect(react.target.activeStatusEffects.filter((a) => a.statusEffectId === "flammable")).toHaveLength(1);
  });

  test("Neurotoxin: Blind lands at its own size and duration", () => {
    for (const [level, id] of [[10, "blinded"], [25, "blinded-ii"], [45, "blinded-iii"]] as const) {
      const s = scene(level);
      s.state.other = false;
      s.cast("blinding-vial");
      expect(has(s.target, id)).toBeUndefined();
      s.toxic(s.target, 5);
      s.ctx.rng.chance = (p) => p >= 1;
      s.cast("blinding-vial");
      expect(has(s.target, id)!.turnsRemaining).toBe(2);
    }
  });

  test.each([
    [15, [15, 55, 30]],
    [40, [10, 50, 40]],
    [65, [5, 45, 50]],
  ] as const)("Toxic Saturation at skill level %s: -20 points before a sure Poison weighted %p", (level, weights) => {
    const s = scene(level);
    s.toxic(s.target, 5);
    const picks: number[][] = [];
    s.ctx.rng.weightedPick = <T,>(items: readonly T[], weightFor: (item: T) => number) => {
      picks.push(items.map(weightFor));
      return items[0]!;
    };
    const before = effectiveResistPercent(s.target, "poison");
    s.cast("spreading-toxic-fog");
    expect(picks[0]).toEqual([...weights]);
    expect(s.rolls).toContain(1);
    expect(effectiveResistPercent(s.target, "poison")).toBe(before - 20);
    expect(has(s.target, "toxic-saturation")!.turnsRemaining).toBe(3);
    const at = (text: string) => s.log.findIndex((e) => e.text.includes(text));
    expect(at("Toxic Saturation effect")).toBeLessThan(at("Poisoned effect"));
    expect(has(s.target, "poison-vulnerable")).toBeUndefined();
  });

  test("Chain Reaction: 4 to 8 hits on the full target only", () => {
    for (const [pick, plain, chained] of [["min", 2, 4], ["max", 6, 8]] as const) {
      const s = scene(35, 3);
      [5, 3, 4].forEach((v, i) => s.toxic(s.monsters[i]!, v));
      s.ctx.rng.int = (min, max) => (pick === "min" ? min : max);
      s.cast("volatile-flask");
      expect(s.monsters.map((m) => s.log.filter((e) => e.hit?.targetId === m.id).length)).toEqual([chained, plain, plain]);
      expect(s.monsters.map(value)).toEqual([0, 4, 5]);
    }
  });

  test("Systemic Collapse: healing -80% for 3 turns, revival excluded", () => {
    const s = scene(100);
    s.toxic(s.target, 5);
    const ally = s.ctx.party.find((c) => c.classId === "knight")!;
    ally.hp = 1;
    applyStatusEffectToActor(ally, "weakened", 2, { log: [] });
    s.cast("total-plague", [s.target]);
    applySkillEffects(getEffectiveSkill(getSkill("total-plague"), 100), s.doctor, [ally], s.combat, s.ctx, s.log);
    expect(ally.hp).toBeGreaterThan(1);
    expect(has(ally, "weakened")).toBeUndefined();
    const m = s.target;
    expect(has(m, "systemic-collapse")!.turnsRemaining).toBe(3);
    m.activeStatusEffects = m.activeStatusEffects.filter((a) => a.statusEffectId === "systemic-collapse");

    const healed = (apply: () => void) => {
      m.hp = 1000;
      apply();
      return m.hp - 1000;
    };
    expect(healed(() => resolveSkillEffect({ kind: "heal", amount: 100 }, m, m, { log: [] }))).toBe(20);
    const tick = getStatusEffect("mending").perTurnEffects[0]!.amount!;
    expect(healed(() => { applyStatusEffectToActor(m, "mending", 2, { log: [] }); tickDotEffects(m, { log: [] }); })).toBe(Math.round(tick * 0.2));
    const prey = s.ctx.party.find((c) => c.classId === "mage")!;
    prey.hp = prey.maxHp = 100000;
    prey.defense = 0;
    let dealt = 0;
    expect(healed(() => { dealt = resolveSkillEffect({ kind: "damage", amount: 100, offenseMultiplierPercent: 0, lifestealPercent: 100 }, m, prey, { log: [] }); })).toBe(Math.round(dealt * 0.2));

    applyStatusEffectToActor(m, "guardian-angel", 9, { log: [] });
    const percent = getStatusEffect("guardian-angel").reviveHpPercent!;
    resolveSkillEffect({ kind: "damage", amount: m.maxHp * 2, offenseMultiplierPercent: 0 }, s.doctor, m, { log: [] });
    expect(m.hp).toBe(Math.round((m.maxHp * percent) / 100));
  });

  test("Healing Draught heals and touches no enemy", () => {
    const s = scene(35);
    s.toxic(s.target, 5);
    const ally = s.ctx.party.find((c) => c.classId === "knight")!;
    ally.hp = 1;
    applySkillEffects(getEffectiveSkill(getSkill("healing-draught"), 35), s.doctor, [ally], s.combat, s.ctx, s.log);
    expect(ally.hp).toBeGreaterThan(1);
    expect(value(s.target)).toBe(5);
    expect(formulaRolls(s.rolls)).toEqual([]);
  });

  test("an item's hit rolls no Formula and builds nothing", () => {
    const s = scene(35);
    applySkillEffects({ ...getSkill("vial-toss"), fromItem: true, alwaysHits: true }, s.doctor, [s.target], s.combat, s.ctx, s.log);
    expect(formulaRolls(s.rolls)).toEqual([]);
    expect(s.target.toxicity).toBeUndefined();
  });
});

describe("duration refresh, extra hits and validation", () => {
  test("extra hits reach a ranged hit that applies its status on each hit", () => {
    const s = scene(35);
    s.toxic(s.target, 5);
    s.ctx.rng.int = (min) => min;
    const flask = getEffectiveSkill(getSkill("volatile-flask"), 35);
    const effects = flask.effects!.map((e) => ({ ...e, onHitStatus: { statusEffectId: "poisoned", durationTurns: 2, chance: 1 } }));
    applySkillEffects({ ...flask, effects, alwaysHits: true }, s.doctor, [s.target], s.combat, s.ctx, s.log);
    expect(s.log.filter((e) => e.hit?.targetId === s.target.id)).toHaveLength(4);
  });

  test("onReaction on an effect with its own target is refused", () => {
    const cls = structuredClone(getClass("plague-doctor"));
    const fire = cls.skills.find((k) => k.id === "fire-vial")!.effects![0]!;
    fire.target = "self";
    expect(() => validateClass(cls)).toThrow(/onReaction/);
  });

  test("a healing cut alone makes a status harmful", () => {
    const def = getStatusEffect("systemic-collapse");
    expect(isHelpfulStatusEffect({ ...def, harmful: false })).toBe(false);
  });

  test("new statuses have combat visuals", () => {
    expect(COMBAT_FX.statuses["toxic-saturation"]).toBe(COMBAT_FX.statuses["venom-exposure"]!);
    expect(COMBAT_FX.statuses["flammable"]).toBe(COMBAT_FX.statuses["burning"]!);
    expect(COMBAT_FX.statuses["systemic-collapse"]).toBe("debuff");
  });

  test("a repeat refreshes the duration and keeps a higher level", () => {
    const s = scene(35);
    s.state.formula = true;
    s.ctx.rng.pick = <T,>(list: readonly T[]) => list[0]!;
    applyStatusEffectToActor(s.target, "poisoned", 2, { log: [] });
    has(s.target, "poisoned")!.turnsRemaining = 1;
    s.cast("vial-toss");
    expect(has(s.target, "poisoned")!.turnsRemaining).toBe(2);
    s.target.activeStatusEffects = [];
    applyStatusEffectToActor(s.target, "poisoned-ii", 3, { log: [] });
    has(s.target, "poisoned-ii")!.turnsRemaining = 1;
    s.cast("vial-toss");
    expect(s.target.activeStatusEffects.map((a) => [a.statusEffectId, a.turnsRemaining])).toEqual([["poisoned-ii", 3]]);
  });

  test("Combustion cuts a fire-resistant target's resistance by 40 points", () => {
    const hit = (start: number) => {
      const s = scene(35);
      s.target.race = "beast";
      s.target.subRace = "draconic";
      const resist = effectiveResistPercent(s.target, "fire");
      s.toxic(s.target, start);
      s.cast("fire-vial");
      return { resist, after: effectiveResistPercent(s.target, "fire"), dealt: s.target.maxHp - s.target.hp };
    };
    const plain = hit(0);
    const react = hit(5);
    expect(react.resist).toBe(40);
    expect(react.after).toBe(0);
    expect(react.dealt).toBeGreaterThan(plain.dealt);
  });

  test("a chained Flask still grows with debuffs", () => {
    const dealt = (debuffed: boolean) => {
      const s = scene(35);
      s.toxic(s.target, 5);
      s.ctx.rng.int = (min) => min;
      if (debuffed) applyStatusEffectToActor(s.target, "distracted", 3, { log: [] });
      s.cast("volatile-flask");
      return s.target.maxHp - s.target.hp;
    };
    expect(dealt(true)).toBeGreaterThan(dealt(false));
  });

  test("a boss's next HP bar starts full under Systemic Collapse", () => {
    const s = scene(100);
    const boss = spawnMonster("the-founder", 1, { tier: "boss" });
    applyStatusEffectToActor(boss, "systemic-collapse", 3, { log: [] });
    resolveSkillEffect({ kind: "damage", amount: boss.maxHp * 3, offenseMultiplierPercent: 0 }, s.doctor, boss, { log: [] });
    expect(boss.barIndex).toBe(1);
    expect(boss.hp).toBe(boss.maxHp);
    expect(has(boss, "systemic-collapse")).toBeDefined();
  });
});

describe("text and data checks", () => {
  test("new debuffs carry their tooltip wording", () => {
    expect(getStatusEffect("flammable").description).toBe("Lowers fire resistance for the duration.");
    expect(getStatusEffect("toxic-saturation").description).toBe("Lowers poison resistance for the duration.");
    expect(getStatusEffect("systemic-collapse").description).toBe("Sharply cuts all healing received for the duration.");
  });

  test("Rank 0 text names no Toxicity, Rank I does", () => {
    const passive = getClass("plague-doctor").passiveSkill;
    expect(formatPassiveEffect(passive, passive.ranks[0]!)).not.toContain("Toxicity");
    expect(formatPassiveEffect(passive, passive.ranks[1]!)).toContain("Toxicity");
  });

  test("a save keeps Toxicity and refuses a broken one", () => {
    const s = scene(35);
    s.toxic(s.target, 3);
    expect(isSaveMonstersValid(s.ctx.monsters)).toBe(true);
    s.target.toxicity!.value = -1;
    expect(isSaveMonstersValid(s.ctx.monsters)).toBe(false);
  });

  test("the loaders refuse broken data", () => {
    const broken = (edit: (cls: CharacterClass) => void) => {
      const cls = structuredClone(getClass("plague-doctor"));
      edit(cls);
      return () => validateClass(cls);
    };
    expect(broken(() => {})).not.toThrow();
    expect(broken((c) => { c.passiveSkill.ranks[0]!.procRolls = 0; })).toThrow(/procRolls/);
    expect(broken((c) => { c.passiveSkill.ranks[0]!.procChancePercent = 200; })).toThrow(/procChancePercent/);
    expect(broken((c) => { delete c.passiveSkill.toxicity; })).toThrow(/toxicity/);
    expect(broken((c) => { c.skills[0]!.toxicity!.spend = 0; })).toThrow(/toxicity/);
    const fire = (c: CharacterClass) => c.skills.find((k) => k.id === "fire-vial")!.effects![0]!;
    expect(broken((c) => { fire(c).onReaction = { precededBy: { statusEffectId: "nope", durationTurns: 3 } }; })).toThrow(/onReaction/);
    expect(broken((c) => { fire(c).onReaction = { extraHits: 2 }; })).toThrow(/onReaction/);
    expect(() => validateStatusEffect({ ...getStatusEffect("systemic-collapse"), healingReceivedReductionPercent: 200 })).toThrow(/healingReceivedReductionPercent/);
  });
});
