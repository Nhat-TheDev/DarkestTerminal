import { describe, expect, test } from "bun:test";
import { getClass, getEffectiveSkill, getSkill } from "../src/data/classes";
import { activeSpriteId, getStatusEffect } from "../src/data/statusEffects";
import { FIELD_SNAPSHOT_ID, applySkillEffects, detonateMine, getActorByRef, livingTargetableMonsterRefs, queueAction, resolveRound, rollMineStep, startCombat } from "../src/engine/combat";
import { effectiveAttackRange } from "../src/engine/monsterAI";
import { createCharacter } from "../src/engine/party";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import { spriteForForm } from "../src/ui/sprites";
import type { Character, CombatantRef, Monster } from "../src/types";
import { makeCtx, spawnInto, withoutDamageRolls } from "./helpers";

const CLASS_ID = "clockmaker";
const HP = 100000;

function scene(level = 50, monsterCount = 3) {
  const { ctx } = makeCtx();
  const cls = getClass(CLASS_ID);
  const index = ctx.party.findIndex((c) => c.classId === CLASS_ID);
  const clock = createCharacter("clock", cls.name, cls, level);
  clock.mp = clock.maxMp = 500;
  clock.attack = 100;
  if (index >= 0) ctx.party[index] = clock;
  else ctx.party.push(clock);
  const monsters: Monster[] = Array.from({ length: monsterCount }, () => {
    const m = spawnInto(ctx, "dungeon-rat");
    m.maxHp = m.hp = HP;
    m.defense = 0;
    m.attack = 0;
    applyStatusEffectToActor(m, "stunned", 99, { log: [] });
    return m;
  });
  const combat = startCombat("r1", monsters.map((m) => m.id), ctx, false);
  const ref = { kind: "character" as const, id: clock.id };
  const monsterRefs = monsters.map((m) => ({ kind: "monster" as const, id: m.id }));
  const lost = (m: Monster) => HP - m.hp;
  const has = (m: Monster, id: string) => m.activeStatusEffects.some((s) => s.statusEffectId === id);
  const cast = (skillId: string, targets: CombatantRef[] = monsterRefs, options?: { upgraded?: boolean }) => {
    expect(queueAction(combat, ref, skillId, targets, ctx, options)).toBeNull();
    resolveRound(combat, ctx);
  };
  const fire = (skillId: string, from: Character = clock) => {
    const skill = getEffectiveSkill(getSkill(skillId), from.level);
    const targets = (skill.target === "allEnemies" ? livingTargetableMonsterRefs(combat, ctx) : [monsterRefs[0]!]).map((r) => getActorByRef(r, ctx));
    return applySkillEffects(skill, from, targets, combat, ctx, combat.log);
  };
  return { ctx, clock, monsters, combat, ref, monsterRefs, lost, has, cast, fire };
}

const GEAR = "gear";
const device = (skillId: string, level = 5) =>
  getEffectiveSkill(getSkill(skillId), level).effects!.find((effect) => effect.statusEffectId)!;
const bombTurns = device("limpet-charge").durationTurns!;
const mineTurns = device("underfoot-mines").durationTurns!;
const falloff = (statusId: string) => 1 - (getStatusEffect(statusId).volleyFalloffPercent ?? 0) / 100;

describe("the Clockmaker's data", () => {
  test("the class loads with seven skills and passive ranks 1 to 3", () => {
    const cls = getClass(CLASS_ID);
    expect(cls.name).toBe("Clockmaker");
    expect(cls.combatRole).toBe("attack");
    expect(cls.attackRange).toBe("ranged");
    expect(cls.skills.map((s) => s.id)).toEqual(["flung-cog", "limpet-charge", "underfoot-mines", "key-wound-automaton", "riveted-line", "walking-engine", "midnight-salvo"]);
    expect(cls.skills.map((s) => s.slot)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(cls.skills[6]!.isUltimate).toBe(true);
    expect(cls.passiveSkill.ranks.map((r) => r.rank)).toEqual([1, 2, 3]);
    for (const skill of cls.skills.slice(1)) expect(skill.ranks!.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  test("the passive spends a stackable Gear status with a cap", () => {
    const tokens = getClass(CLASS_ID).passiveSkill.rankTokens!;
    const gear = getStatusEffect(tokens.statusEffectId);
    expect(tokens.statusEffectId).toBe(GEAR);
    expect(gear).toMatchObject({ stackable: true, endsWithCombat: true });
    expect(gear.maxStacks).toBeGreaterThan(1);
    expect(gear.harmful).toBeFalsy();
    expect(gear.perTurnEffects).toEqual([]);
    expect(tokens.overchargePercent).toBeGreaterThan(0);
  });
});

describe("Limpet Charge", () => {
  withoutDamageRolls();

  test("a bomb on one monster blows on every enemy when its fuse expires", () => {
    const s = scene(5);
    s.cast("limpet-charge", [s.monsterRefs[0]!]);
    expect(s.has(s.monsters[0]!, "limpet")).toBe(true);
    expect(s.monsters.map(s.lost)).toEqual([0, 0, 0]);
    for (let turn = 1; turn < bombTurns; turn++) {
      resolveRound(s.combat, s.ctx);
      expect(s.monsters.map(s.lost)).toEqual([0, 0, 0]);
    }
    resolveRound(s.combat, s.ctx);
    for (const m of s.monsters) expect(s.lost(m)).toBeGreaterThan(0);
    expect(s.has(s.monsters[0]!, "limpet")).toBe(false);
    const [bearer, ...others] = s.monsters.map(s.lost);
    expect(new Set(others).size).toBe(1);
    expect(bearer!).toBeGreaterThan(others[0]!);
    expect(others[0]! / bearer!).toBeCloseTo(getStatusEffect("limpet").detonation!.splashPercent / 100, 1);
  });

  test("it is a harmful status set to blow on the bearer's whole side", () => {
    const limpet = getStatusEffect("limpet");
    expect(limpet.harmful).toBe(true);
    expect(limpet.detonation).toBeDefined();
    expect(limpet.detonation!.damageType).toBe("fire");
  });

  test("an upgraded cast spends a Gear and freezes the next rank's bomb", () => {
    const s = scene(5);
    applyStatusEffectToActor(s.clock, GEAR, 99, { log: [] });
    s.cast("limpet-charge", [s.monsterRefs[0]!], { upgraded: true });
    expect(s.combat.log.some((l) => l.text === `${s.clock.name} spends a ${getStatusEffect(GEAR).name}.`)).toBe(true);
    expect(s.has(s.monsters[0]!, "limpet-ii")).toBe(true);
    expect(s.has(s.monsters[0]!, "limpet")).toBe(false);
  });

  test("at the top rank an upgraded cast uses the fourth rank", () => {
    const s = scene(20);
    applyStatusEffectToActor(s.clock, GEAR, 99, { log: [] });
    s.cast("limpet-charge", [s.monsterRefs[0]!], { upgraded: true });
    const bomb = s.monsters[0]!.activeStatusEffects.find((a) => a.statusEffectId === "limpet-iiii")!;
    expect(bomb).toBeDefined();
    expect(bomb.potencyPercent).toBeUndefined();
  });
});

describe("Stacked Limpet Charges", () => {
  withoutDamageRolls();

  test("mixed volley falloff compounds each later bomb's percentage", () => {
    const defs = ["limpet", "limpet-ii", "limpet-iii"].map(getStatusEffect);
    const saved = defs.map((def) => ({ falloff: def.volleyFalloffPercent, detonation: def.detonation }));
    try {
      defs.forEach((def, index) => { def.volleyFalloffPercent = [20, 50, 20][index]; def.detonation = { ...saved[0]!.detonation!, statusEffectId: undefined }; });
      const s = scene(5);
      for (const def of defs) applyStatusEffectToActor(s.monsters[0]!, def.id, 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, s.clock.id);
      for (let i = 0; i < bombTurns; i++) resolveRound(s.combat, s.ctx);
      const hits = s.combat.log.flatMap((entry) => entry.hit?.targetId === s.monsters[0]!.id ? [entry.hit.amount] : []);
      expect(hits).toHaveLength(3);
      expect(hits[1]).toBe(Math.round(hits[0]! * 0.5));
      expect(hits[2]).toBe(Math.round(hits[0]! * 0.4));
    } finally {
      defs.forEach((def, index) => { def.volleyFalloffPercent = saved[index]!.falloff; def.detonation = saved[index]!.detonation; });
    }
  });

  const bombs = (m: Monster) => m.activeStatusEffects.filter((a) => a.statusEffectId.startsWith("limpet"));
  const tick = (s: ReturnType<typeof scene>, rounds: number) => {
    for (let i = 0; i < rounds; i++) resolveRound(s.combat, s.ctx);
  };
  /** What one bomb alone does at this level: the bearer's loss and one other enemy's. */
  const single = (level = 5) => {
    const s = scene(level);
    s.fire("limpet-charge");
    tick(s, bombTurns);
    return { bearer: s.lost(s.monsters[0]!), other: s.lost(s.monsters[1]!) };
  };

  test("casting again on the same monster adds a bomb with its own turns and resets nothing", () => {
    const s = scene(5);
    s.fire("limpet-charge");
    tick(s, 1);
    s.fire("limpet-charge");
    expect(bombs(s.monsters[0]!).map((b) => b.turnsRemaining)).toEqual(bombTurns > 1 ? [bombTurns - 1, bombTurns] : [bombTurns]);
    s.fire("limpet-charge");
    expect(bombs(s.monsters[0]!).map((b) => b.turnsRemaining)).toEqual(bombTurns > 1 ? [bombTurns - 1, bombTurns, bombTurns] : [bombTurns, bombTurns]);
  });

  test("a cleanse passes over a bomb and takes the other harmful statuses instead", () => {
    const s = scene(5);
    const cleanse = () => resolveSkillEffect({ kind: "removeStatusEffect" }, s.clock, s.monsters[0]!, { log: [] });
    s.fire("limpet-charge");
    applyStatusEffectToActor(s.monsters[0]!, "poisoned", 3, { log: [] });
    cleanse();
    expect(s.has(s.monsters[0]!, "poisoned")).toBe(true);
    cleanse();
    expect(s.has(s.monsters[0]!, "poisoned")).toBe(false);
    expect(s.has(s.monsters[0]!, "stunned")).toBe(false);
    cleanse();
    expect(bombs(s.monsters[0]!)).toHaveLength(1);
    tick(s, bombTurns);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    expect(s.lost(s.monsters[1]!)).toBeGreaterThan(0);
  });

  test("the bearer takes the whole blast and every other enemy the splash share", () => {
    const { bearer, other } = single();
    expect(other).toBeGreaterThan(0);
    expect(other / bearer).toBeCloseTo(getStatusEffect("limpet").detonation!.splashPercent / 100, 1);
  });

  test("the first bomb to run out sets off every bomb on that monster with volley falloff", () => {
    const one = single();
    const s = scene(5);
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    expect(bombs(s.monsters[0]!)).toHaveLength(3);
    tick(s, bombTurns);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    const factor = falloff("limpet");
    const volley = 1 + factor + factor ** 2;
    expect(s.lost(s.monsters[0]!)).toBeCloseTo(one.bearer * volley, -1);
    expect(s.lost(s.monsters[1]!)).toBeCloseTo(one.other * volley, -1);
  });

  test("bombs on another monster stay where they are", () => {
    const s = scene(5);
    s.fire("limpet-charge");
    tick(s, 1);
    s.combat.log.length = 0;
    applySkillEffects(getEffectiveSkill(getSkill("limpet-charge"), s.clock.level), s.clock, [s.monsters[1]!], s.combat, s.ctx, s.combat.log);
    tick(s, bombTurns - 1);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    expect(bombs(s.monsters[1]!).map((bomb) => bomb.turnsRemaining)).toEqual([1]);
  });

  test("bombs on a monster that falls all go off together", () => {
    const s = scene(5);
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    const one = single();
    s.monsters[0]!.hp = 1;
    s.cast("flung-cog", [s.monsterRefs[0]!]);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    expect(s.lost(s.monsters[1]!)).toBeCloseTo(one.other * (1 + falloff("limpet")), -1);
    expect(s.lost(s.monsters[2]!)).toBeCloseTo(one.other * (1 + falloff("limpet")), -1);
  });

  test("Midnight Salvo sets off each monster's bombs as one volley", () => {
    const rocket = scene(50);
    rocket.fire("midnight-salvo");
    const s = scene(50);
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    s.fire("midnight-salvo");
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    const bombsOnly = s.lost(s.monsters[1]!) - rocket.lost(rocket.monsters[1]!);
    expect(bombsOnly).toBeCloseTo(single(50).other * (1 + falloff("limpet-iii")), -1);
  });
});

test("mixed mine falloff compounds each later mine's percentage", () => {
  const defs = ["underfoot-mine", "underfoot-mine-ii", "underfoot-mine-iii"].map(getStatusEffect);
  const saved = defs.map((def) => ({ falloff: def.volleyFalloffPercent, trigger: def.stepTrigger }));
  try {
    defs.forEach((def, index) => { def.volleyFalloffPercent = [20, 50, 20][index]; def.stepTrigger = { ...saved[0]!.trigger!, primary: { amount: 100, offenseMultiplierPercent: 0 } }; });
    const s = scene(5);
    for (let i = 0; i < 3; i++) s.fire("underfoot-mines");
    s.combat.field!.forEach((mine, i) => { mine.statusEffectId = defs[i]!.id; });
    detonateMine(s.clock.id, s.monsters[0], s.combat, s.ctx, s.combat.log);
    const hits = s.combat.log.flatMap((entry) => entry.hit?.targetId === s.monsters[0]!.id ? [entry.hit.amount] : []);
    expect(hits).toHaveLength(3);
    expect(hits[1]! / hits[0]!).toBeCloseTo(0.5, 1);
    expect(hits[2]! / hits[0]!).toBeCloseTo(0.4, 1);
  } finally {
    defs.forEach((def, index) => { def.volleyFalloffPercent = saved[index]!.falloff; def.stepTrigger = saved[index]!.trigger; });
  }
});

describe("Underfoot Mines", () => {
  test("a cast lays a mine on the field and puts nothing on the enemies", () => {
    const s = scene();
    s.cast("underfoot-mines", [s.ref]);
    expect((s.combat.field ?? []).map((m) => m.statusEffectId)).toEqual(["underfoot-mine-iii"]);
    for (const m of s.monsters) expect(m.activeStatusEffects.some((a) => a.statusEffectId.startsWith("underfoot-mine"))).toBe(false);
    expect(getStatusEffect("underfoot-mine").stepTrigger).toBeDefined();
  });
});

describe("Stacked Underfoot Mines", () => {
  withoutDamageRolls();

  const mines = (s: ReturnType<typeof scene>) => (s.combat.field ?? []).filter((a) => a.statusEffectId.startsWith("underfoot-mine"));
  const lay = (s: ReturnType<typeof scene>, sets: number) => {
    for (let i = 0; i < sets; i++) s.fire("underfoot-mines");
  };
  const step = (s: ReturnType<typeof scene>) => detonateMine(s.clock.id, s.monsters[0]!, s.combat, s.ctx, s.combat.log);

  test("each cast adds a mine to the field with its own turns and resets nothing", () => {
    const s = scene(5);
    lay(s, 1);
    resolveRound(s.combat, s.ctx);
    lay(s, 1);
    expect(mines(s).map((x) => x.turnsRemaining)).toEqual(mineTurns > 1 ? [mineTurns - 1, mineTurns] : [mineTurns]);
  });

  test("mines count down once a round and are gone when their turns run out, without going off", () => {
    const s = scene(5);
    lay(s, 1);
    for (let turn = 1; turn < mineTurns; turn++) resolveRound(s.combat, s.ctx);
    expect(mines(s).map((x) => x.turnsRemaining)).toEqual([1]);
    resolveRound(s.combat, s.ctx);
    expect(mines(s)).toEqual([]);
    expect(s.monsters.map(s.lost)).toEqual([0, 0, 0]);
  });

  test("the snapshots the reveal replays show the field as it stood: empty at the round's start, with the mine once it is laid", () => {
    const s = scene(5);
    s.cast("underfoot-mines", [s.ref]);
    const fieldIn = (snapshot: { id: string; activeStatusEffects?: unknown[] }[] | undefined) => snapshot?.find((c) => c.id === FIELD_SNAPSHOT_ID)?.activeStatusEffects?.length;
    expect(fieldIn(s.combat.roundStartSnapshot)).toBe(0);
    const laid = s.combat.log.find((l) => l.text.includes("lays"));
    expect(fieldIn(laid?.snapshot)).toBe(1);
  });

  test("a monster that joins the fight later can step on a mine already laid", () => {
    const s = scene(5, 1);
    lay(s, 1);
    const late = spawnInto(s.ctx, "dungeon-rat");
    late.maxHp = late.hp = HP;
    late.defense = 0;
    s.combat.combatants.push({ ref: { kind: "monster", id: late.id }, speed: late.speed });
    s.ctx.rng.chance = () => true;
    rollMineStep(late, s.combat, s.ctx, s.combat.log);
    expect(HP - late.hp).toBeGreaterThan(0);
    expect(mines(s)).toEqual([]);
  });

  test("the monster that steps takes the mine volley and the rest take the splash share", () => {
    const base = scene(5);
    lay(base, 1);
    step(base);
    const one = { stepper: base.lost(base.monsters[0]!), other: base.lost(base.monsters[1]!) };
    expect(one.other / one.stepper).toBeCloseTo(getStatusEffect("underfoot-mine").stepTrigger!.splashPercent / 100, 1);

    const s = scene(5);
    lay(s, 3);
    step(s);
    expect(mines(s)).toHaveLength(0);
    const factor = falloff("underfoot-mine");
    const volley = 1 + factor + factor ** 2;
    expect(s.lost(s.monsters[0]!)).toBeCloseTo(one.stepper * volley, -1);
    expect(s.lost(s.monsters[1]!)).toBeCloseTo(one.other * volley, -1);
  });

  test("every mine rolls the step chance, so more mines are likelier to go off", () => {
    const chance = getStatusEffect("underfoot-mine-iii").stepTrigger!.chance;
    const trials = 1500;
    const rate = (count: number) => {
      const s = scene(50, 1);
      let hits = 0;
      for (let i = 0; i < trials; i++) {
        s.monsters[0]!.hp = HP;
        lay(s, count);
        rollMineStep(s.monsters[0]!, s.combat, s.ctx, s.combat.log);
        if (mines(s).length === 0) hits += 1;
        s.combat.field = [];
      }
      return hits / trials;
    };
    expect(rate(1)).toBeCloseTo(chance, 1);
    expect(rate(2)).toBeCloseTo(1 - (1 - chance) ** 2, 1);
    expect(rate(3)).toBeCloseTo(1 - (1 - chance) ** 3, 1);
  });
});

describe("Key-Wound Automaton", () => {
  test("it spawns the variant rolled for the round", () => {
    for (const variant of ["cog-brawler", "anvil", "skitterer"]) {
      const s = scene();
      s.combat.rolledSummonCasts = { [s.clock.id]: variant };
      s.cast("key-wound-automaton", [s.ref]);
      const bots = s.ctx.summons.filter((b) => b.ownerId === s.clock.id);
      expect(bots.map((b) => b.archetypeId)).toEqual([variant]);
      expect(bots[0]!.lifeTurnsLeft).toBeGreaterThan(0);
      expect(bots[0]!.burstsWhenEvicted).toBe(true);
    }
  });

  test("a second cast adds another bot of the same type", () => {
    const s = scene();
    s.combat.rolledSummonCasts = { [s.clock.id]: "anvil" };
    s.fire("key-wound-automaton");
    s.fire("key-wound-automaton");
    expect(s.ctx.summons.filter((b) => b.ownerId === s.clock.id && b.hp > 0)).toHaveLength(2);
  });
});

describe("Walking Engine", () => {
  test("the shell swaps the sprite and the attack range while it lasts", () => {
    const s = scene();
    expect(activeSpriteId(s.clock)).toBeUndefined();
    expect(effectiveAttackRange(s.clock)).toBe("ranged");
    s.cast("walking-engine", [s.ref]);
    expect(activeSpriteId(s.clock)).toBe("brass-shell");
    expect(effectiveAttackRange(s.clock)).toBe("melee");
    expect(() => spriteForForm("brass-shell")).not.toThrow();
  });

  test("the shell turns the basic attack into a piston strike", () => {
    expect(getStatusEffect("brass-shell").basicAttackOverride!.name).toBe("Piston Strike");
  });
});

describe("Midnight Salvo", () => {
  withoutDamageRolls();

  test("the rocket sets off a placed bomb, mine and bot", () => {
    const s = scene();
    s.combat.rolledSummonCasts = { [s.clock.id]: "skitterer" };
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "limpet", durationTurns: 3 }, s.clock, s.monsters[0]!, { log: [] });
    s.fire("underfoot-mines");
    s.fire("key-wound-automaton");
    expect(s.has(s.monsters[0]!, "limpet")).toBe(true);
    expect((s.combat.field ?? []).map((m) => m.statusEffectId)).toEqual(["underfoot-mine-iii"]);
    expect(s.ctx.summons.filter((b) => b.ownerId === s.clock.id && b.hp > 0)).toHaveLength(1);

    s.fire("midnight-salvo");

    for (const m of s.monsters) expect(s.has(m, "limpet")).toBe(false);
    expect(s.combat.field).toEqual([]);
    expect(s.ctx.summons.filter((b) => b.ownerId === s.clock.id && b.hp > 0)).toHaveLength(0);
    expect(s.combat.log.some((l) => l.text.includes("goes off"))).toBe(true);
    expect(s.combat.log.some((l) => l.text.includes("detonates as it fades"))).toBe(true);
    for (const m of s.monsters) expect(s.lost(m)).toBeGreaterThan(0);
  });

  test("with nothing out the rocket still lands", () => {
    const s = scene();
    s.fire("midnight-salvo");
    for (const m of s.monsters) expect(s.lost(m)).toBeGreaterThan(0);
  });
});
