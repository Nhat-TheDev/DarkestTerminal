import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { CLASSES, getClass, getSkill, skillAtRank, upgradedSkill, validateClass } from "../src/data/classes";
import { spawnMonster } from "../src/data/monsters";
import { applySkillEffects, detonateMine, detonateStatus, livingTargetableMonsterRefs, getActorByRef, queueAction, resolveRound, rolledSummonCast, rollMineStep, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import { BALANCE } from "../src/data/balanceConfig";
import { makeCtx, spawnInto, withFixture, withoutDamageRolls, sk } from "./helpers";
import { STATUS_EFFECTS, formatStatusEffectMechanics, getStatusEffect, validateStatusEffect } from "../src/data/statusEffects";
import { SUMMON_ARCHETYPES, SUMMON_CASTS, validateSummonCast } from "../src/data/summons";
import { describeEffect } from "../tools/docs-sync/effects";
import { spriteForForm } from "../src/ui/sprites";
import type { Character, CharacterClass, Monster, SkillDefinition, SkillEffect, StatusEffectDefinition, SummonCast } from "../src/types";

const status = (patch: Partial<StatusEffectDefinition>): StatusEffectDefinition => ({ ...structuredClone(getStatusEffect("burning")), ...patch });
const classWithEffect = (effect: Partial<SkillEffect>): CharacterClass => {
  const cls = structuredClone(getClass("knight"));
  cls.skills[1]!.effects = [{ kind: "summon", ...effect } as SkillEffect];
  cls.skills[1]!.ranks = undefined;
  return cls;
};
const stackableId = STATUS_EFFECTS.find((s) => s.stackable)!.id;
const plainId = STATUS_EFFECTS.find((s) => !s.stackable)!.id;
const withTokens = (statusEffectId: string): CharacterClass => {
  const cls = structuredClone(getClass("knight"));
  cls.passiveSkill.rankTokens = { statusEffectId, gainOnBasicAttackHit: 1, gainPerRound: 1, overchargePercent: 50 };
  return cls;
};
const step = { chance: 0.5, primary: { amount: 1, offenseMultiplierPercent: 100 }, splashPercent: 50 };

describe("status validation for the Clockmaker mechanics", () => {
  test("an unmodified status passes", () => {
    expect(() => validateStatusEffect(status({}))).not.toThrow();
  });
  test("rejects a stepTrigger chance outside 0..1", () => {
    expect(() => validateStatusEffect(status({ stepTrigger: { ...step, chance: 1.5 } }))).toThrow(/chance/);
    expect(() => validateStatusEffect(status({ stepTrigger: { ...step, chance: -0.1 } }))).toThrow(/chance/);
    expect(() => validateStatusEffect(status({ stepTrigger: step }))).not.toThrow();
  });
  test("spriteForForm rejects unknown ids", () => {
    expect(() => spriteForForm("no-such-form")).toThrow("No sprite for form: no-such-form");
    expect(() => spriteForForm("toString")).toThrow("No sprite for form: toString");
  });
});

describe("summon cast validation", () => {
  const cast = (): SummonCast => structuredClone(SUMMON_CASTS[0]!);
  test("lifeTurns must be a positive integer", () => {
    for (const bad of [0, -1, 1.5]) expect(() => validateSummonCast({ ...cast(), lifeTurns: bad })).toThrow(/lifeTurns/);
    expect(() => validateSummonCast({ ...cast(), lifeTurns: 3 })).not.toThrow();
  });
  test("onDeath.target must be all or random", () => {
    const base = cast();
    const onDeath = { ...(base.onDeath ?? { offenseMultiplierPercent: 1, amount: 1, sourceStat: "attack" as const, statusEffectChance: 0 }) };
    expect(() => validateSummonCast({ ...base, onDeath: { ...onDeath, target: "nobody" as never } })).toThrow(/target/);
    expect(() => validateSummonCast({ ...base, onDeath: { ...onDeath, target: "random" } })).not.toThrow();
  });
});

describe("class validation for the Clockmaker mechanics", () => {
  test("rejects an unknown summonCastIds entry", () => {
    expect(() => validateClass(classWithEffect({ summonCastIds: ["no-such-cast"] }))).toThrow(/summonCastIds/);
    expect(() => validateClass(classWithEffect({ summonCastIds: [SUMMON_CASTS[0]!.id] }))).not.toThrow();
  });
  test("a placeFieldStatus effect needs a status with a stepTrigger", () => {
    const laying = (statusEffectId: string) => classWithEffect({ kind: "placeFieldStatus", statusEffectId, durationTurns: 3 });
    expect(() => validateClass(laying(plainId))).toThrow(/stepTrigger/);
    expect(() => validateClass(laying("no-such-status"))).toThrow(/stepTrigger/);
    expect(() => validateClass(laying("underfoot-mine"))).not.toThrow();
  });
  test("rankTokens needs a known, stackable status", () => {
    expect(() => validateClass(withTokens("no-such-status"))).toThrow(/rankTokens/);
    expect(() => validateClass(withTokens(plainId))).toThrow(/stackable/);
    expect(() => validateClass(withTokens(stackableId))).not.toThrow();
  });
  test("shipped classes still validate", () => {
    for (const cls of CLASSES) expect(() => validateClass(structuredClone(cls))).not.toThrow();
  });
});

const bomb: StatusEffectDefinition = { id: "fx-bomb", name: "Fixture Bomb", description: "x", perTurnEffects: [], harmful: true, detonation: { animation: "explosion", amount: 10, offenseMultiplierPercent: 100, splashPercent: 100 } };
const magicBomb: StatusEffectDefinition = { ...bomb, id: "fx-magic-bomb", detonation: { amount: 10, offenseMultiplierPercent: 100, splashPercent: 100, isMagic: true } };
const mine: StatusEffectDefinition = {
  id: "fx-mine",
  name: "Fixture Mine",
  description: "x",
  perTurnEffects: [],
  harmful: true,
  stepTrigger: { animation: "impact", chance: 0.37, primary: { amount: 20, offenseMultiplierPercent: 200 }, splashPercent: 25 },
};
const otherMine: StatusEffectDefinition = { ...mine, id: "fx-other-mine" };
STATUS_EFFECTS.push(bomb, magicBomb, mine, otherMine);
afterAll(() => {
  for (const def of [bomb, magicBomb, mine, otherMine]) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(def), 1);
});

const BLAST = 110;

function scene(count = 3) {
  const { ctx } = makeCtx();
  const caster = ctx.party[0]!;
  caster.attack = 100;
  const monsters = Array.from({ length: count }, () => {
    const m = spawnInto(ctx, "dungeon-rat");
    m.maxHp = m.hp = 100000;
    m.defense = 0;
    m.attack = 0;
    return m;
  });
  const combat = startCombat("r1", monsters.map((m) => m.id), ctx, false);
  const place = (statusId: string, bearer: Monster, turns = 3, from: Character = caster, potencyPercent?: number) =>
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: statusId, durationTurns: turns }, from, bearer, { log: [], potencyPercent });
  const lost = (m: Monster) => 100000 - m.hp;
  const count_ = (text: string) => combat.log.filter((l) => l.text === text).length;
  return { ctx, caster, monsters, combat, place, lost, count_ };
}

const find = (m: Monster, id: string) => m.activeStatusEffects.find((s) => s.statusEffectId === id);

describe("a detonating status", () => {
  withoutDamageRolls();

  test("freezes the caster's attack, or magic power, and the cast's potency when placed", () => {
    const { caster, monsters, place } = scene();
    place(bomb.id, monsters[0]!, 3, caster, 150);
    place(magicBomb.id, monsters[1]!);
    expect(find(monsters[0]!, bomb.id)).toMatchObject({ sourceOffense: 100, potencyPercent: 150, sourceId: caster.id });
    expect(find(monsters[1]!, magicBomb.id)!.sourceOffense).toBe(caster.magicPower);
  });

  test("blows on every monster when it runs out, the bearer included", () => {
    const { ctx, monsters, combat, place, lost, count_ } = scene();
    place(bomb.id, monsters[0]!, 1);
    resolveRound(combat, ctx);
    expect(combat.log.filter((e) => e.hit?.visual === "explosion")).toHaveLength(3);
    expect(monsters.map(lost)).toEqual([BLAST, BLAST, BLAST]);
    expect(find(monsters[0]!, bomb.id)).toBeUndefined();
    expect(count_("Fixture Bomb on Dungeon Rat goes off.")).toBe(1);
  });

  test("keeps its placed strength when the caster's attack changes afterwards", () => {
    const { ctx, caster, monsters, combat, place, lost } = scene();
    place(bomb.id, monsters[0]!, 1);
    caster.attack = 500;
    resolveRound(combat, ctx);
    expect(lost(monsters[1]!)).toBe(BLAST);
  });

  test("scales by the potency it was placed with", () => {
    const { ctx, caster, monsters, combat, place, lost } = scene();
    place(bomb.id, monsters[0]!, 1, caster, 150);
    resolveRound(combat, ctx);
    expect(lost(monsters[1]!)).toBe(Math.round(BLAST * 1.5));
  });

  test("blows on the others when its bearer is already down", () => {
    const { ctx, monsters, combat, place, lost } = scene();
    place(bomb.id, monsters[0]!);
    monsters[0]!.hp = 0;
    resolveRound(combat, ctx);
    expect(lost(monsters[1]!)).toBe(BLAST);
    expect(lost(monsters[2]!)).toBe(BLAST);
    expect(find(monsters[0]!, bomb.id)).toBeUndefined();
  });

  test("two bombed monsters that fall together each blow once", () => {
    const { ctx, monsters, combat, place, lost, count_ } = scene();
    place(bomb.id, monsters[0]!);
    place(bomb.id, monsters[1]!);
    monsters[0]!.hp = 0;
    monsters[1]!.hp = 0;
    resolveRound(combat, ctx);
    expect(combat.log.filter((e) => e.hit?.visual === "explosion")).toHaveLength(2);
    expect(lost(monsters[2]!)).toBe(BLAST * 2);
    expect(count_("Fixture Bomb on Dungeon Rat goes off.")).toBe(2);
    expect(monsters[0]!.activeStatusEffects).toEqual([]);
    expect(monsters[1]!.activeStatusEffects).toEqual([]);
  });

  test("a blast that kills another bombed monster sets that one off once", () => {
    const { ctx, monsters, combat, place, lost, count_ } = scene();
    place(bomb.id, monsters[0]!);
    place(bomb.id, monsters[1]!);
    monsters[0]!.hp = 0;
    monsters[1]!.hp = BLAST;
    resolveRound(combat, ctx);
    expect(monsters[1]!.hp).toBe(0);
    expect(lost(monsters[2]!)).toBe(BLAST * 2);
    expect(count_("Fixture Bomb on Dungeon Rat goes off.")).toBe(2);
  });

  test("recasting on a bearer resets its count instead of stacking", () => {
    const { monsters, place } = scene();
    place(bomb.id, monsters[0]!, 1);
    place(bomb.id, monsters[0]!, 3);
    const bombs = monsters[0]!.activeStatusEffects.filter((s) => s.statusEffectId === bomb.id);
    expect(bombs).toHaveLength(1);
    expect(bombs[0]!.turnsRemaining).toBe(3);
  });

  test("detonateStatus takes the status off before it hits, so nothing re-enters it", () => {
    const { ctx, monsters, combat, place, lost } = scene();
    place(bomb.id, monsters[0]!);
    detonateStatus(monsters[0]!, find(monsters[0]!, bomb.id)!, combat, ctx, combat.log);
    expect(find(monsters[0]!, bomb.id)).toBeUndefined();
    expect(monsters.map(lost)).toEqual([BLAST, BLAST, BLAST]);
  });
});

describe("a stepTrigger status", () => {
  withoutDamageRolls();

  const throwing = (statusEffectId: string) => ({ id: "fx-throw-mine", name: "Fixture Mine Throw", description: "x", mpCost: 0, target: "self", slot: 1, unlockLevel: 1, effects: [{ kind: "placeFieldStatus", statusEffectId, durationTurns: 3 }] }) as SkillDefinition;
  const cast = (s: ReturnType<typeof scene>, from: Character = s.caster, statusEffectId = mine.id) =>
    applySkillEffects(throwing(statusEffectId), from, livingTargetableMonsterRefs(s.combat, s.ctx).map((r) => getActorByRef(r, s.ctx)), s.combat, s.ctx, s.combat.log);
  const mines = (s: ReturnType<typeof scene>) => (s.combat.field ?? []).filter((a) => a.statusEffectId === mine.id || a.statusEffectId === otherMine.id);
  const chanceSpy = (s: ReturnType<typeof scene>, answer: (p: number) => boolean) => {
    const drawn: number[] = [];
    s.ctx.rng.chance = (p: number) => {
      drawn.push(p);
      return answer(p);
    };
    return () => drawn.filter((p) => p === 0.37).length;
  };
  const turn = (s: ReturnType<typeof scene>, m: Monster) => runMonsterTurn({ kind: "monster", id: m.id }, s.combat, s.ctx);

  test("a cast lays one mine on the field, not on an enemy, remembering who laid it and their attack", () => {
    const s = scene();
    cast(s);
    expect(mines(s)).toEqual([expect.objectContaining({ turnsRemaining: 3, sourceId: s.caster.id, sourceOffense: 100 })]);
    for (const m of s.monsters) expect(m.activeStatusEffects.filter((a) => a.statusEffectId === mine.id)).toEqual([]);
  });

  test("a new cast adds a mine of its own and replaces neither the caster's earlier ones nor another caster's", () => {
    const s = scene();
    const other = s.ctx.party[1]!;
    cast(s);
    cast(s, other, otherMine.id);
    for (const a of mines(s)) a.turnsRemaining = 1;
    s.caster.attack = 150;
    cast(s);
    expect(mines(s)).toHaveLength(3);
    expect(mines(s).filter((a) => a.sourceId === s.caster.id).map((a) => [a.turnsRemaining, a.sourceOffense])).toEqual([[1, 100], [3, 150]]);
    expect(mines(s).find((a) => a.sourceId === other.id)).toMatchObject({ statusEffectId: otherMine.id, turnsRemaining: 1 });
  });

  test("a basic attack rolls the chance once", () => {
    const s = scene();
    cast(s);
    const rolls = chanceSpy(s, () => false);
    turn(s, s.monsters[0]!);
    expect(rolls()).toBe(1);
    expect(mines(s)).toHaveLength(1);
  });

  test("a damaging skill rolls it once and a non-damaging one never does", () => {
    const skills = [sk("fx-hit"), sk("fx-mend", { target: "self", effects: [{ kind: "heal", amount: 1 }] })];
    for (const [skillId, expected] of [["fx-hit", 1], ["fx-mend", 0]] as const) {
      withFixture(skills, { actionWeights: { boss: { [skillId]: 100 } } }, () => {
        const s = scene(1);
        const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
        boss.attack = 0;
        boss.maxHp = boss.hp = 100000;
        s.ctx.monsters.push(boss);
        const fight = startCombat("r1", [boss.id], s.ctx, true);
        fight.field = [{ statusEffectId: mine.id, turnsRemaining: 3, durationTurns: 3, appliedAmounts: {}, sourceId: s.caster.id, sourceOffense: 100 }];
        const rolls = chanceSpy({ ...s, combat: fight }, () => false);
        runMonsterTurn({ kind: "monster", id: boss.id }, fight, s.ctx);
        expect(rolls(), skillId).toBe(expected);
      });
    }
  });

  test("an attack aimed at a summon rolls it too", () => {
    const s = scene(1);
    const ninja = s.ctx.party.find((c) => c.classId === "ninja")!;
    const clone = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ninja, s.combat, s.ctx, [])!;
    clone.hp = clone.maxHp = 100000;
    s.ctx.rng.weightedPick = ((items: any[]) => items.find((i) => "ownerId" in i) ?? items[0]) as typeof s.ctx.rng.weightedPick;
    cast(s, ninja);
    const rolls = chanceSpy(s, () => false);
    turn(s, s.monsters[0]!);
    expect(clone.hp).toBeLessThan(100000);
    expect(rolls()).toBe(1);
  });

  test.each(["explosion", null, undefined])("single-action Ember Mine uses %s and still deals damage", (animation) => {
    const s = scene();
    const trigger = getStatusEffect("ember-mine").stepTrigger!;
    const before = trigger.animation;
    try {
      trigger.animation = animation;
      cast(s, s.caster, "ember-mine");
      rollMineStep(s.monsters[0]!, s.combat, s.ctx, s.combat.log, false);
      const hits = s.combat.log.flatMap((entry) => entry.hit ?? []);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.amount).toBeGreaterThan(0);
      expect(hits[0]!.visual).toBe(animation === undefined ? "fireball" : animation ?? undefined);
    } finally {
      if (before === undefined) delete trigger.animation; else trigger.animation = before;
    }
  });

  test("on a hit the stepper takes the primary blast, the others the splash, and every mine goes", () => {
    const s = scene();
    cast(s);
    chanceSpy(s, (p) => p === 0.37);
    turn(s, s.monsters[0]!);
    expect(s.lost(s.monsters[0]!)).toBe(220);
    expect(s.lost(s.monsters[1]!)).toBe(55);
    expect(s.lost(s.monsters[2]!)).toBe(55);
    expect(mines(s)).toEqual([]);
  });

  test("a hit takes only that caster's mines off", () => {
    const s = scene();
    const other = s.ctx.party[1]!;
    cast(s);
    cast(s, other, otherMine.id);
    chanceSpy(s, (p) => p === 0.37);
    turn(s, s.monsters[0]!);
    expect(mines(s)).toEqual([expect.objectContaining({ sourceId: other.id })]);
  });

  test("a stunned monster never rolls", () => {
    const s = scene();
    cast(s);
    applyStatusEffectToActor(s.monsters[0]!, "stunned", 2, { log: [] });
    const rolls = chanceSpy(s, () => true);
    turn(s, s.monsters[0]!);
    expect(rolls()).toBe(0);
    expect(mines(s)).toHaveLength(1);
  });

  test("a monster that loses its action to Frenzied never rolls", () => {
    const s = scene();
    cast(s);
    applyStatusEffectToActor(s.monsters[0]!, "frenzied", 2, { log: [] });
    const rolls = chanceSpy(s, (p) => p !== 0.37);
    turn(s, s.monsters[0]!);
    expect(rolls()).toBe(0);
  });

  test("with no mine nothing is drawn", () => {
    const s = scene();
    const before = s.ctx.rng.getState();
    rollMineStep(s.monsters[0]!, s.combat, s.ctx, s.combat.log);
    applyStatusEffectToActor(s.monsters[0]!, bomb.id, 3, { log: [] });
    rollMineStep(s.monsters[0]!, s.combat, s.ctx, s.combat.log);
    expect(s.ctx.rng.getState()).toBe(before);
  });

  test("detonateMine with nobody named has a random enemy take the primary blast", () => {
    const s = scene();
    cast(s);
    detonateMine(s.caster.id, undefined, s.combat, s.ctx, s.combat.log);
    expect(s.monsters.map(s.lost).sort((a, b) => a - b)).toEqual([55, 55, 220]);
    expect(mines(s)).toEqual([]);
  });
});

describe("mechanics text for devices", () => {
  test("a detonating status shows its blast and a stepTrigger status its chance and both hits", () => {
    expect(formatStatusEffectMechanics(bomb)).toContain("10 + 100% of the caster's attack");
    expect(formatStatusEffectMechanics(magicBomb)).toContain("caster's magic power");
    const text = formatStatusEffectMechanics(mine);
    for (const needle of ["37%", "20 + 200%", "25% of that"]) expect(text).toContain(needle);
  });
});

const burst = { offenseMultiplierPercent: 100, amount: 10, sourceStat: "attack" as const, statusEffectChance: 0 };
const botArchetype = (id: string) => ({ ...structuredClone(SUMMON_ARCHETYPES.find((a) => a.id === "shadow-clone")!), id, name: `Bot ${id}` });
const botCast = (id: string, patch: Partial<SummonCast> = {}): SummonCast => ({ ...structuredClone(SUMMON_CASTS.find((c) => c.id === "shadow-clone")!), id, archetypeId: id, maxActions: 9, onDeath: burst, ...patch });
const windUp: SkillDefinition = { id: "fx-wind", name: "Fixture Wind-Up", description: "x", mpCost: 0, target: "self", slot: 1, unlockLevel: 1, effects: [{ kind: "summon", summonCastIds: ["fx-bot-a", "fx-bot-b"] }] } as SkillDefinition;
const BOT_CASTS = [botCast("fx-bot-a"), botCast("fx-bot-b", { stacksWithSameType: true }), botCast("fx-bot-one", { onDeath: { ...burst, target: "random" } }), botCast("fx-bot-life", { lifeTurns: 3 }), botCast("fx-bot-evict", { burstsWhenEvicted: true })];
const BOT_ARCHETYPES = BOT_CASTS.map((c) => botArchetype(c.id));
const poolFixtures = () => {
  beforeAll(() => {
    SUMMON_ARCHETYPES.push(...BOT_ARCHETYPES);
    SUMMON_CASTS.push(...BOT_CASTS);
    getClass("summoner").skills.push(windUp);
  });
  afterAll(() => {
    for (const x of BOT_ARCHETYPES) SUMMON_ARCHETYPES.splice(SUMMON_ARCHETYPES.indexOf(x), 1);
    for (const x of BOT_CASTS) SUMMON_CASTS.splice(SUMMON_CASTS.indexOf(x), 1);
    getClass("summoner").skills.splice(getClass("summoner").skills.indexOf(windUp), 1);
  });
};

function botScene(level = 75, count = 3) {
  const { ctx } = makeCtx();
  const owner = ctx.party.find((c) => c.classId === "summoner")!;
  owner.level = level;
  owner.attack = 100;
  const monsters = Array.from({ length: count }, () => {
    const m = spawnInto(ctx, "dungeon-rat");
    m.maxHp = m.hp = 100000;
    m.defense = 0;
    m.attack = 0;
    return m;
  });
  const roll = (picks?: number[]) => {
    const drawn: string[][] = [];
    const queue = [...(picks ?? [])];
    ctx.rng.pick = (<T>(items: T[]) => {
      if (items.includes("fx-bot-a" as T)) {
        drawn.push(items as string[]);
        return items[queue.shift() ?? 0]!;
      }
      return items[0]!;
    }) as typeof ctx.rng.pick;
    return drawn;
  };
  const ref = { kind: "character" as const, id: owner.id };
  const cast = (combat: ReturnType<typeof startCombat>, effect: Partial<SkillEffect>) =>
    applySkillEffects({ ...windUp, effects: [{ kind: "summon", ...effect } as SkillEffect] }, owner, [owner], combat, ctx, combat.log);
  const lost = (m: Monster) => 100000 - m.hp;
  const bots = () => ctx.summons.filter((s) => s.ownerId === owner.id && s.hp > 0);
  const burstLines = (combat: ReturnType<typeof startCombat>) => combat.log.filter((l) => l.text.includes("detonates as it fades")).length;
  return { ctx, owner, monsters, roll, ref, cast, lost, bots, burstLines, start: () => startCombat("r1", monsters.map((m) => m.id), ctx, false) };
}

describe("bots: the variant pool", () => {
  poolFixtures();
  withoutDamageRolls();

  test("rolledSummonCast reads this round's roll for a pool, then summonCastId, then the pool's first cast", () => {
    const s = botScene();
    const combat = s.start();
    combat.rolledSummonCasts = { [s.owner.id]: "fx-bot-b" };
    expect(rolledSummonCast({ kind: "summon", summonCastIds: ["fx-bot-a", "fx-bot-b"] }, s.owner, combat)).toBe("fx-bot-b");
    expect(rolledSummonCast({ kind: "summon", summonCastId: "fx-bot-a" }, s.owner, combat)).toBe("fx-bot-a");
    expect(rolledSummonCast({ kind: "summon", summonCastIds: ["fx-bot-a"], summonCastId: "fx-bot-a" }, s.owner, combat)).toBe("fx-bot-a");
    delete combat.rolledSummonCasts;
    expect(rolledSummonCast({ kind: "summon", summonCastIds: ["fx-bot-a", "fx-bot-b"] }, s.owner, combat)).toBe("fx-bot-a");
  });

  test("the pool is rolled once at the start of the fight, for the character who owns a pool skill", () => {
    const s = botScene();
    const drawn = s.roll([1]);
    const combat = s.start();
    expect(drawn).toHaveLength(1);
    expect(combat.rolledSummonCasts).toEqual({ [s.owner.id]: "fx-bot-b" });
  });

  test("it is rolled again after every round", () => {
    const s = botScene();
    const drawn = s.roll([0, 1, 0]);
    const combat = s.start();
    resolveRound(combat, s.ctx);
    expect(combat.rolledSummonCasts![s.owner.id]).toBe("fx-bot-b");
    resolveRound(combat, s.ctx);
    expect(combat.rolledSummonCasts![s.owner.id]).toBe("fx-bot-a");
    expect(drawn).toHaveLength(3);
  });

  test("the queued skill spawns exactly the variant shown that round", () => {
    const s = botScene();
    s.roll([1]);
    const combat = s.start();
    expect(queueAction(combat, s.ref, "fx-wind", [s.ref], s.ctx)).toBeNull();
    resolveRound(combat, s.ctx);
    expect(s.bots().map((b) => b.archetypeId)).toEqual(["fx-bot-b"]);
  });

  test("a party with no pool skill rolls nothing", () => {
    const { ctx } = makeCtx();
    for (const c of ctx.party) c.unlockedSkillIds = c.unlockedSkillIds.filter((id) => id !== "fx-wind");
    const rat = spawnInto(ctx, "dungeon-rat");
    const before = ctx.rng.getState();
    const combat = startCombat("r1", [rat.id], ctx, false);
    expect(combat.rolledSummonCasts).toBeUndefined();
    expect(ctx.rng.getState()).toBe(before);
  });
});

describe("bots: stacking, eviction and life", () => {
  poolFixtures();
  withoutDamageRolls();

  test("without stacksWithSameType a second bot of the type replaces the first, silently", () => {
    const s = botScene();
    const combat = s.start();
    s.cast(combat, { summonCastId: "fx-bot-a" });
    s.cast(combat, { summonCastId: "fx-bot-a" });
    expect(s.bots()).toHaveLength(1);
    expect(s.burstLines(combat)).toBe(0);
  });

  test("stacksWithSameType adds a second bot of the type beside the first", () => {
    const s = botScene();
    const combat = s.start();
    s.cast(combat, { summonCastId: "fx-bot-b" });
    s.cast(combat, { summonCastId: "fx-bot-b" });
    expect(s.bots().map((b) => b.archetypeId)).toEqual(["fx-bot-b", "fx-bot-b"]);
  });

  test("at the cap the oldest bot bursts when its cast has burstsWhenEvicted", () => {
    const s = botScene(1);
    const combat = s.start();
    s.cast(combat, { summonCastId: "fx-bot-evict" });
    s.cast(combat, { summonCastId: "fx-bot-a" });
    expect(s.bots().map((b) => b.archetypeId)).toEqual(["fx-bot-a"]);
    expect(s.burstLines(combat)).toBe(1);
    expect(s.monsters.map(s.lost)).toEqual([110, 110, 110]);
  });

  test("at the cap the oldest bot without it is dismissed without a burst", () => {
    const s = botScene(1);
    const combat = s.start();
    s.cast(combat, { summonCastId: "fx-bot-a" });
    s.cast(combat, { summonCastId: "fx-bot-evict" });
    expect(s.bots().map((b) => b.archetypeId)).toEqual(["fx-bot-evict"]);
    expect(s.burstLines(combat)).toBe(0);
    expect(s.monsters.map(s.lost)).toEqual([0, 0, 0]);
  });

  test("lifeTurns ends the bot with its burst at the end of that round, even if it acted fewer times", () => {
    const s = botScene();
    const combat = s.start();
    s.cast(combat, { summonCastId: "fx-bot-life" });
    const [bot] = s.bots();
    expect(bot!.lifeTurnsLeft).toBe(3);
    resolveRound(combat, s.ctx);
    resolveRound(combat, s.ctx);
    expect(bot!.hp).toBeGreaterThan(0);
    expect(s.burstLines(combat)).toBe(0);
    expect(bot!.lifeTurnsLeft).toBe(1);
    resolveRound(combat, s.ctx);
    expect(bot!.hp).toBe(0);
    expect(bot!.actionsTaken).toBeLessThan(bot!.maxActions);
    expect(s.burstLines(combat)).toBe(1);
    expect(combat.combatants.some((c) => c.ref.id === bot!.id)).toBe(false);
  });

  test("a bot cast during a round counts that round as its first", () => {
    const s = botScene();
    s.roll([0]);
    const combat = s.start();
    const cast = SUMMON_CASTS.find((c) => c.id === "fx-bot-a")!;
    cast.lifeTurns = 2;
    try {
      queueAction(combat, s.ref, "fx-wind", [s.ref], s.ctx);
      resolveRound(combat, s.ctx);
      const [spawned] = s.bots();
      expect(spawned!.lifeTurnsLeft).toBe(1);
      resolveRound(combat, s.ctx);
      expect(spawned!.hp).toBe(0);
    } finally {
      delete cast.lifeTurns;
    }
  });

  test("a summon cast without lifeTurns never gets a life counter", () => {
    const s = botScene();
    const combat = s.start();
    s.cast(combat, { summonCastId: "fx-bot-a" });
    expect(s.bots()[0]!.lifeTurnsLeft).toBeUndefined();
    resolveRound(combat, s.ctx);
    expect(s.bots()).toHaveLength(1);
  });

  test("onDeath.target random hits exactly one living enemy, the one the pick names", () => {
    const s = botScene();
    const combat = s.start();
    s.ctx.rng.pick = (<T>(items: T[]) => items[items.length - 1]!) as typeof s.ctx.rng.pick;
    s.cast(combat, { summonCastId: "fx-bot-one" });
    s.bots()[0]!.hp = 0;
    resolveRound(combat, s.ctx);
    expect(s.monsters.map(s.lost)).toEqual([0, 0, 110]);
  });

  test("a burst without a target still hits every enemy", () => {
    const s = botScene();
    const combat = s.start();
    s.cast(combat, { summonCastId: "fx-bot-a" });
    s.bots()[0]!.hp = 0;
    resolveRound(combat, s.ctx);
    expect(s.monsters.map(s.lost)).toEqual([110, 110, 110]);
  });
});

describe("detonateDevices", () => {
  poolFixtures();
  withoutDamageRolls();

  const rocket = { id: "fx-salvo", name: "Fixture Salvo", description: "x", mpCost: 0, target: "allEnemies", alwaysHits: true, slot: 6, unlockLevel: 1, effects: [{ kind: "damage", amount: 10, offenseMultiplierPercent: 100 }, { kind: "detonateDevices" }] } as SkillDefinition;
  const throwMine = (statusEffectId: string) => ({ ...rocket, id: "fx-throw", slot: 1, effects: [{ kind: "placeFieldStatus", statusEffectId, durationTurns: 3 }] }) as SkillDefinition;
  const fire = (s: ReturnType<typeof scene>, from: Character = s.caster, skill = rocket) =>
    applySkillEffects(skill, from, livingTargetableMonsterRefs(s.combat, s.ctx).map((r) => getActorByRef(r, s.ctx)), s.combat, s.ctx, s.combat.log);
  const bot = (s: ReturnType<typeof scene>, owner: Character = s.caster, castId = "fx-bot-a") => spawnAdditionalSummon({ kind: "summon", summonCastId: castId }, owner, s.combat, s.ctx, [])!;
  const devices = (s: ReturnType<typeof scene>, who: Character) => ({
    bombs: s.monsters.flatMap((m) => m.activeStatusEffects.filter((a) => a.statusEffectId === bomb.id && a.sourceId === who.id)),
    mines: (s.combat.field ?? []).filter((a) => a.statusEffectId === mine.id && a.sourceId === who.id),
    bots: s.ctx.summons.filter((x) => x.ownerId === who.id && x.hp > 0),
  });
  const order = (s: ReturnType<typeof scene>) =>
    s.combat.log.map((l) => (l.text === "Fixture Bomb on Dungeon Rat goes off." ? "bomb" : l.text.includes("A mine goes off") ? "mine" : l.text.includes("detonates as it fades") ? "bot" : "")).filter(Boolean);

  test("with nothing placed only the rocket lands", () => {
    const s = scene();
    const before = s.ctx.rng.getState();
    fire(s);
    expect(s.monsters.map(s.lost)).toEqual([110, 110, 110]);
    expect(order(s)).toEqual([]);
    expect(s.ctx.rng.getState()).toBe(before);
  });

  test("two bombs, a mine and two bots all go off once, bombs then the mine then bots, each at its frozen strength", () => {
    const s = scene();
    s.place(bomb.id, s.monsters[0]!);
    s.place(bomb.id, s.monsters[1]!, 3, s.caster, 150);
    fire(s, s.caster, throwMine(mine.id));
    bot(s);
    bot(s, s.caster, "fx-bot-b");
    s.caster.attack = 500;
    s.ctx.rng.pick = (<T>(items: T[]) => items[0]!) as typeof s.ctx.rng.pick;
    fire(s);
    expect(order(s)).toEqual(["bomb", "bomb", "mine", "bot", "bot"]);
    expect(s.combat.log.filter((e) => e.hit?.visual === "explosion")).toHaveLength(6);
    expect(s.combat.log.filter((e) => e.hit?.visual === "impact")).toHaveLength(3);
    // rocket 510 at the raised attack; bombs 110 + 165; mine 220 primary or 55 splash; two bots 110 each, all frozen at attack 100.
    expect(s.monsters.map(s.lost)).toEqual([510 + 275 + 220 + 220, 510 + 275 + 55 + 220, 510 + 275 + 55 + 220]);
    const left = devices(s, s.caster);
    expect([left.bombs.length, left.mines.length, left.bots.length]).toEqual([0, 0, 0]);
    expect(s.combat.combatants.filter((c) => c.ref.kind === "summon")).toHaveLength(0);
  });

  test("another caster's bombs, mine and bots are left alone", () => {
    const s = scene();
    const other = s.ctx.party[1]!;
    other.attack = 100;
    s.place(bomb.id, s.monsters[2]!, 3, other);
    fire(s, other, throwMine(otherMine.id));
    bot(s, other);
    s.place(bomb.id, s.monsters[0]!);
    fire(s);
    expect(s.lost(s.monsters[0]!)).toBe(110 + 110);
    expect(devices(s, other).bombs).toHaveLength(1);
    expect((s.combat.field ?? []).filter((a) => a.statusEffectId === otherMine.id)).toHaveLength(1);
    expect(devices(s, other).bots).toHaveLength(1);
  });

  test("a monster felled by the blasts has its own bomb go off once", () => {
    const s = scene();
    const other = s.ctx.party[1]!;
    other.attack = 100;
    s.place(bomb.id, s.monsters[0]!);
    s.place(bomb.id, s.monsters[1]!, 3, other);
    s.monsters[1]!.hp = 200;
    fire(s);
    expect(s.monsters[1]!.hp).toBe(0);
    expect(s.count_("Fixture Bomb on Dungeon Rat goes off.")).toBe(2);
    expect(s.lost(s.monsters[2]!)).toBe(110 + 110 + 110);
  });

  test("a bomb whose bearer the rocket already killed still goes off, once", () => {
    const s = scene();
    s.place(bomb.id, s.monsters[0]!);
    s.place(bomb.id, s.monsters[1]!);
    s.monsters[1]!.hp = 100;
    fire(s);
    expect(s.count_("Fixture Bomb on Dungeon Rat goes off.")).toBe(2);
    expect(s.lost(s.monsters[2]!)).toBe(110 + 220);
  });
});

describe("mechanics text for pools and detonateDevices", () => {
  test("a summon pool and detonateDevices are written out", () => {
    expect(describeEffect([{ kind: "summon", summonCastIds: ["a", "b"] }], "ATK")).toContain("a / b");
    expect(describeEffect([{ kind: "detonateDevices" }], "ATK")).toContain("bomb");
  });
});

const gearStatus: StatusEffectDefinition = { id: "fx-gear", name: "Fixture Gear", description: "x", perTurnEffects: [], stackable: true, maxStacks: 3, endsWithCombat: true };
const gearUp: StatusEffectDefinition = { id: "fx-gear-up", name: "Fixture Gear Up", description: "x", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: 10 }] };
const ranked = (id: string, slot: number, target: SkillDefinition["target"], mp: number[], effectsAt: (rank: 0 | 1 | 2) => SkillEffect[]): SkillDefinition =>
  ({
    id,
    name: id,
    description: "x",
    mpCost: mp[0]!,
    target,
    slot,
    unlockLevel: 1,
    effects: effectsAt(0),
    ranks: ([1, 2, 3] as const).map((rank, i) => ({ rank, unlockLevel: [1, 7, 15][i]!, mpCost: mp[i]!, effects: effectsAt(i as 0 | 1 | 2) })),
  }) as SkillDefinition;
const gearStrike = ranked("fx-gear-strike", 1, "singleEnemy", [5, 6, 7], (i) => [
  { kind: "damage", amount: [10, 20, 30][i]!, offenseMultiplierPercent: 0 },
  { kind: "applyStatusEffect", statusEffectId: bomb.id, durationTurns: 3 },
]);
const gearMend = ranked("fx-gear-mend", 2, "singleAlly", [4, 5, 6], (i) => [
  { kind: "heal", amount: [20, 30, 40][i]! },
  { kind: "applyStatusEffect", statusEffectId: gearUp.id, durationTurns: 2 },
]);
const gearSelf = ranked("fx-gear-self", 3, "singleEnemy", [4, 5, 6], (i) => [
  { kind: "damage", amount: 1, offenseMultiplierPercent: 0 },
  { kind: "heal", amount: [20, 30, 40][i]!, target: "self" },
  { kind: "applyStatusEffect", statusEffectId: gearUp.id, durationTurns: 2, target: "self" },
]);
const gearSkills = [gearStrike, gearMend, gearSelf];
const gearClasses = ["knight", "ninja"];

describe("Gears: rankTokens", () => {
  withoutDamageRolls();

  const saved = gearClasses.map((id) => getClass(id).passiveSkill.rankTokens);
  const setTokens = (patch: Partial<NonNullable<CharacterClass["passiveSkill"]["rankTokens"]>> | undefined) => {
    for (const id of gearClasses) {
      const passive = getClass(id).passiveSkill;
      if (patch) passive.rankTokens = { statusEffectId: gearStatus.id, gainOnBasicAttackHit: 0, gainPerRound: 0, overchargePercent: 50, ...patch };
      else delete passive.rankTokens;
    }
  };
  beforeAll(() => {
    STATUS_EFFECTS.push(gearStatus, gearUp);
    getClass("knight").skills.push(...gearSkills);
  });
  afterAll(() => {
    for (const def of [gearStatus, gearUp]) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(def), 1);
    for (const skill of gearSkills) getClass("knight").skills.splice(getClass("knight").skills.indexOf(skill), 1);
    gearClasses.forEach((id, i) => {
      const passive = getClass(id).passiveSkill;
      if (saved[i]) passive.rankTokens = saved[i];
      else delete passive.rankTokens;
    });
  });
  beforeEach(() => setTokens({}));

  function gearScene(classId = "knight", level = 5) {
    const { ctx } = makeCtx();
    const owner = ctx.party.find((c) => c.classId === classId)!;
    owner.level = level;
    owner.attack = 100;
    owner.defense = 100;
    owner.mp = owner.maxMp = 100;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    rat.defense = 0;
    rat.attack = 0;
    const ally = ctx.party.find((c) => c !== owner && c.isAlive)!;
    ally.maxHp = 100000;
    ally.hp = 1000;
    applyStatusEffectToActor(rat, "stunned", 9, { log: [] });
    const combat = startCombat("r1", [rat.id], ctx, false);
    const ref = { kind: "character" as const, id: owner.id };
    const ratRef = { kind: "monster" as const, id: rat.id };
    const gears = (c: Character = owner) => c.activeStatusEffects.find((a) => a.statusEffectId === gearStatus.id)?.stacks ?? 0;
    const give = (n: number, c: Character = owner) => {
      for (let i = 0; i < n; i++) applyStatusEffectToActor(c, gearStatus.id, BALANCE.combat.statusLastsFightFromTurns, { log: [] });
    };
    const spent = () => combat.log.filter((l) => l.text === `${owner.name} spends a ${gearStatus.name}.`).length;
    return { ctx, owner, rat, ally, combat, ref, ratRef, gears, give, spent, lost: () => 100000 - rat.hp };
  }

  function strike(level: number, upgraded: boolean) {
    const s = gearScene("knight", level);
    if (upgraded) s.give(1);
    expect(queueAction(s.combat, s.ref, gearStrike.id, [s.ratRef], s.ctx, upgraded ? { upgraded } : undefined)).toBeNull();
    resolveRound(s.combat, s.ctx);
    return { ...s, mpSpent: 100 - s.owner.mp, bomb: s.rat.activeStatusEffects.find((a) => a.statusEffectId === bomb.id) };
  }

  describe("skillAtRank and upgradedSkill", () => {
    test("skillAtRank picks that rank's mp and effects, clamped to the skill's ranks", () => {
      expect(skillAtRank(gearStrike, 2)).toMatchObject({ mpCost: 6, effects: gearStrike.ranks![1]!.effects });
      expect(skillAtRank(gearStrike, 9).mpCost).toBe(7);
      expect(skillAtRank(gearStrike, 0).mpCost).toBe(5);
      const plain = getSkill("slash");
      expect(skillAtRank(plain, 3)).toBe(plain);
    });

    test("below the top rank the upgrade is the next rank at the normal rank's mp", () => {
      const knight = gearScene("knight", 5).owner;
      const up = upgradedSkill(knight, gearStrike);
      expect(up.skill.mpCost).toBe(5);
      expect(up.skill.effects).toEqual(gearStrike.ranks![1]!.effects);
      expect(up.overchargePercent).toBe(0);
      knight.level = 7;
      expect(upgradedSkill(knight, gearStrike).skill).toMatchObject({ mpCost: 6, effects: gearStrike.ranks![2]!.effects });
    });

    test("at the top rank it is the same rank with the passive's overcharge", () => {
      const knight = gearScene("knight", 15).owner;
      const up = upgradedSkill(knight, gearStrike);
      expect(up.skill).toMatchObject({ mpCost: 7, effects: gearStrike.ranks![2]!.effects });
      expect(up.overchargePercent).toBe(50);
    });
  });

  describe("gains", () => {
    test("a landed basic attack adds gainOnBasicAttackHit; a skill does not", () => {
      setTokens({ gainOnBasicAttackHit: 2 });
      const s = gearScene();
      queueAction(s.combat, s.ref, "slash", [s.ratRef], s.ctx);
      resolveRound(s.combat, s.ctx);
      expect(s.gears()).toBe(2);
      const t = gearScene();
      queueAction(t.combat, t.ref, gearStrike.id, [t.ratRef], t.ctx);
      resolveRound(t.combat, t.ctx);
      expect(t.gears()).toBe(0);
    });

    test("each round end adds gainPerRound, capped by the status's maxStacks", () => {
      setTokens({ gainPerRound: 1 });
      const s = gearScene();
      const seen: number[] = [];
      for (let i = 0; i < 5; i++) {
        resolveRound(s.combat, s.ctx);
        seen.push(s.gears());
      }
      expect(seen).toEqual([1, 2, 3, 3, 3]);
    });

    test("both gains in one round stop at the cap", () => {
      setTokens({ gainOnBasicAttackHit: 2, gainPerRound: 2 });
      const s = gearScene();
      queueAction(s.combat, s.ref, "slash", [s.ratRef], s.ctx);
      resolveRound(s.combat, s.ctx);
      expect(s.gears()).toBe(3);
    });

    test("a character whose passive is still locked gains nothing", () => {
      setTokens({ gainOnBasicAttackHit: 2, gainPerRound: 2 });
      const s = gearScene("knight", 1);
      queueAction(s.combat, s.ref, "slash", [s.ratRef], s.ctx);
      resolveRound(s.combat, s.ctx);
      expect(s.gears()).toBe(0);
    });

    test("a class without rankTokens gains nothing and the gains draw no rng", () => {
      const state = (withTokens: boolean) => {
        setTokens(withTokens ? { gainOnBasicAttackHit: 2, gainPerRound: 1 } : undefined);
        const s = gearScene();
        queueAction(s.combat, s.ref, "slash", [s.ratRef], s.ctx);
        resolveRound(s.combat, s.ctx);
        return { rng: s.ctx.rng.getState(), gears: s.gears(), statuses: s.owner.activeStatusEffects.length };
      };
      const without = state(false);
      const withGears = state(true);
      expect(without.gears).toBe(0);
      expect(withGears.gears).toBe(3);
      expect(withGears.rng).toBe(without.rng);
    });
  });

  describe("an upgraded action", () => {
    test("is refused without rankTokens or without a Gear in hand", () => {
      const s = gearScene();
      expect(queueAction(s.combat, s.ref, gearStrike.id, [s.ratRef], s.ctx, { upgraded: true })).toEqual({ reason: expect.any(String) });
      setTokens(undefined);
      s.give(1);
      expect(queueAction(s.combat, s.ref, gearStrike.id, [s.ratRef], s.ctx, { upgraded: true })).toEqual({ reason: expect.any(String) });
      expect(s.combat.queuedActions).toHaveLength(0);
    });

    test("is stored on the queued action", () => {
      const s = gearScene();
      s.give(1);
      queueAction(s.combat, s.ref, gearStrike.id, [s.ratRef], s.ctx, { upgraded: true });
      expect(s.combat.queuedActions[0]!.upgraded).toBe(true);
      const t = gearScene();
      queueAction(t.combat, t.ref, gearStrike.id, [t.ratRef], t.ctx);
      expect(t.combat.queuedActions[0]).not.toHaveProperty("upgraded");
    });

    test("spends 1 Gear at resolve, resolves the next rank and pays the normal rank's MP", () => {
      const s = gearScene();
      s.give(2);
      expect(queueAction(s.combat, s.ref, gearStrike.id, [s.ratRef], s.ctx, { upgraded: true })).toBeNull();
      expect(s.gears()).toBe(2);
      resolveRound(s.combat, s.ctx);
      const nextRank = strike(7, false);
      expect(s.gears()).toBe(1);
      expect(s.spent()).toBe(1);
      expect(s.lost()).toBe(20);
      expect(s.lost()).toBe(nextRank.lost());
      expect(100 - s.owner.mp).toBe(5);
      expect(nextRank.mpSpent).toBe(6);
    });

    test("at rank 3 it adds the overcharge to damage, heals and the potency of applied statuses", () => {
      const normal = strike(15, false);
      const over = strike(15, true);
      expect(normal.lost()).toBe(30);
      expect(over.lost()).toBe(45);
      expect(over.mpSpent).toBe(normal.mpSpent);
      expect(normal.bomb!.potencyPercent).toBeUndefined();
      expect(over.bomb).toMatchObject({ potencyPercent: 150, sourceOffense: 100 });

      const mend = (upgraded: boolean) => {
        const s = gearScene("knight", 15);
        if (upgraded) s.give(1);
        queueAction(s.combat, s.ref, gearMend.id, [{ kind: "character", id: s.ally.id }], s.ctx, upgraded ? { upgraded } : undefined);
        const attackBefore = s.ally.attack;
        resolveRound(s.combat, s.ctx);
        return { healed: s.ally.hp - 1000, buff: s.ally.attack - attackBefore, status: s.ally.activeStatusEffects.find((a) => a.statusEffectId === gearUp.id) };
      };
      expect(mend(false)).toMatchObject({ healed: 40, buff: 10 });
      expect(mend(true)).toMatchObject({ healed: 60, buff: 15, status: { potencyPercent: 150 } });
    });

    test("below rank 3 it adds no overcharge", () => {
      expect(strike(5, true).lost()).toBe(strike(7, false).lost());
      expect(strike(5, true).bomb!.potencyPercent).toBeUndefined();
    });

    test("a summon from an upgraded cast keeps the upgraded rank's stats and burst", () => {
      const clone = (level: number, upgraded: boolean) => {
        const s = gearScene("ninja", level);
        if (upgraded) s.give(1);
        queueAction(s.combat, s.ref, "shadow-strike", [s.ratRef], s.ctx, upgraded ? { upgraded } : undefined);
        resolveRound(s.combat, s.ctx);
        const bot = s.ctx.summons.find((x) => x.ownerId === s.owner.id && x.archetypeId === "shadow-clone")!;
        const { maxHp, defense, attack, magicPower, deathBurst } = bot;
        return { maxHp, defense, attack, magicPower, deathBurst };
      };
      expect(clone(5, true)).toEqual(clone(7, false));
      expect(clone(5, true).deathBurst).not.toEqual(clone(5, false).deathBurst);
      const top = clone(15, false).deathBurst!;
      expect(clone(15, true).deathBurst).toMatchObject({ amount: Math.round(top.amount * 1.5), offenseMultiplierPercent: Math.round(top.offenseMultiplierPercent * 1.5) });
    });

    test("an upgrade is refused for a basic attack, Gear in hand or not", () => {
      const s = gearScene();
      s.give(1);
      const basic = getClass("knight").skills.find((k) => k.slot === 0)!;
      expect(queueAction(s.combat, s.ref, basic.id, [s.ratRef], s.ctx, { upgraded: true })).toEqual({ reason: "A basic attack cannot be upgraded." });
      expect(s.combat.queuedActions).toHaveLength(0);
      expect(queueAction(s.combat, s.ref, basic.id, [s.ratRef], s.ctx)).toBeNull();
    });

    test("at rank 3 the overcharge also reaches effects aimed at the caster's own side", () => {
      const cast = (upgraded: boolean) => {
        const s = gearScene("knight", 15);
        if (upgraded) s.give(1);
        s.owner.maxHp = 100000;
        s.owner.hp = 100;
        queueAction(s.combat, s.ref, gearSelf.id, [s.ratRef], s.ctx, upgraded ? { upgraded } : undefined);
        const attackBefore = s.owner.attack;
        resolveRound(s.combat, s.ctx);
        return { healed: s.owner.hp - 100, buff: s.owner.attack - attackBefore, status: s.owner.activeStatusEffects.find((a) => a.statusEffectId === gearUp.id) };
      };
      expect(cast(false)).toMatchObject({ healed: 40, buff: 10 });
      expect(cast(false).status!.potencyPercent).toBeUndefined();
      expect(cast(true)).toMatchObject({ healed: 60, buff: 15, status: { potencyPercent: 150 } });
    });

    test("with no Gear left at resolve it resolves the normal rank, silently", () => {
      const s = gearScene();
      s.give(1);
      queueAction(s.combat, s.ref, gearStrike.id, [s.ratRef], s.ctx, { upgraded: true });
      s.owner.activeStatusEffects = [];
      resolveRound(s.combat, s.ctx);
      expect(s.lost()).toBe(10);
      expect(100 - s.owner.mp).toBe(5);
      expect(s.spent()).toBe(0);
      expect(s.gears()).toBe(0);
    });

    test("a lost action keeps the Gear", () => {
      const keeps = (lose: (s: ReturnType<typeof gearScene>) => void) => {
        const s = gearScene();
        s.give(2);
        queueAction(s.combat, s.ref, gearMend.id, [{ kind: "character", id: s.ally.id }], s.ctx, { upgraded: true });
        lose(s);
        resolveRound(s.combat, s.ctx);
        expect(s.gears()).toBe(2);
        expect(s.spent()).toBe(0);
        expect(s.owner.mp).toBe(100);
      };
      keeps((s) => applyStatusEffectToActor(s.owner, "stunned", 2, { log: [] }));
      keeps((s) => {
        applyStatusEffectToActor(s.owner, "frenzied", 2, { log: [] });
        s.ctx.rng.chance = () => true;
      });
      keeps((s) => {
        s.ally.hp = 0;
        s.ally.isAlive = false;
      });
    });
  });
});

describe("review fixes", () => {
  withoutDamageRolls();

  const stunBomb: StatusEffectDefinition = { ...bomb, id: "fx-stun-bomb", detonation: { amount: 10, offenseMultiplierPercent: 100, splashPercent: 100, statusEffectId: "stunned", statusDurationTurns: 2 } };
  const slowSm: StatusEffectDefinition = { id: "fx-sm-up", name: "Fixture Boost", description: "x", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: 10 }] };
  const smBomb: StatusEffectDefinition = { ...bomb, id: "fx-sm-bomb", tickCategory: "statMod", detonation: { amount: 10, offenseMultiplierPercent: 100, splashPercent: 100, statusEffectId: slowSm.id, statusDurationTurns: 2 } };
  const endBomb: StatusEffectDefinition = { ...bomb, id: "fx-end-bomb", tickCategory: "statMod" };
  const fixtures = [stunBomb, slowSm, smBomb, endBomb];
  beforeAll(() => STATUS_EFFECTS.push(...fixtures));
  afterAll(() => {
    for (const def of fixtures) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(def), 1);
  });

  const reflected = (log: { text: string }[]) => log.filter((l) => l.text.includes("turned back by")).map((l) => l.text);

  describe("device blasts are not reflected", () => {
    poolFixtures();

    test("a bomb's blast does not riposte back onto its caster, living or fallen", () => {
      for (const fallen of [false, true]) {
        const s = scene();
        s.caster.hp = fallen ? 0 : 1000;
        s.caster.isAlive = !fallen;
        s.place(bomb.id, s.monsters[0]!);
        applyStatusEffectToActor(s.monsters[1]!, "riposte", 3, { log: [] });
        detonateStatus(s.monsters[0]!, find(s.monsters[0]!, bomb.id)!, s.combat, s.ctx, s.combat.log);
        expect(s.lost(s.monsters[1]!)).toBe(BLAST);
        expect(reflected(s.combat.log)).toEqual([]);
        expect(s.caster.hp).toBe(fallen ? 0 : 1000);
      }
    });

    test("a mine's blast does not riposte back onto its caster", () => {
      const s = scene();
      s.caster.hp = 1000;
      s.combat.field = [{ statusEffectId: mine.id, turnsRemaining: 3, durationTurns: 3, appliedAmounts: {}, sourceId: s.caster.id, sourceOffense: 100 }];
      applyStatusEffectToActor(s.monsters[1]!, "riposte", 3, { log: [] });
      detonateMine(s.caster.id, s.monsters[0]!, s.combat, s.ctx, s.combat.log);
      expect(s.lost(s.monsters[1]!)).toBeGreaterThan(0);
      expect(reflected(s.combat.log)).toEqual([]);
      expect(s.caster.hp).toBe(1000);
    });

    test("a summon's death burst does not riposte back onto the leaving summon", () => {
      const s = botScene(1);
      const combat = s.start();
      applyStatusEffectToActor(s.monsters[0]!, "riposte", 3, { log: [] });
      s.cast(combat, { summonCastId: "fx-bot-evict" });
      s.cast(combat, { summonCastId: "fx-bot-a" });
      expect(s.burstLines(combat)).toBe(1);
      expect(s.lost(s.monsters[0]!)).toBe(110);
      expect(reflected(combat.log)).toEqual([]);
    });

    test("a direct hit still ripostes", () => {
      const s = scene();
      s.caster.hp = 1000;
      applyStatusEffectToActor(s.monsters[0]!, "riposte", 3, { log: [] });
      resolveSkillEffect({ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }, s.caster, s.monsters[0]!, { log: s.combat.log });
      expect(s.caster.hp).toBeLessThan(1000);
    });
  });

  describe("a blast that rewrites the bearer's statuses mid-tick", () => {
    test("a bomb that re-stuns an already stunned bearer leaves the new stun alone", () => {
      const s = scene();
      const [bearer] = s.monsters;
      s.place(stunBomb.id, bearer!, 1);
      applyStatusEffectToActor(bearer!, "stunned", 1, { log: [] });
      resolveRound(s.combat, s.ctx);
      const stuns = bearer!.activeStatusEffects.filter((a) => a.statusEffectId === "stunned");
      expect(stuns).toHaveLength(1);
      expect(stuns[0]!.turnsRemaining).toBeGreaterThan(0);
      expect(s.combat.log.filter((l) => l.text.includes("Stunned effect expires"))).toEqual([]);
    });

    test("a statMod-tick bomb that refreshes a stat buff on its bearer does not undo it", () => {
      const s = scene();
      const [bearer] = s.monsters;
      const base = bearer!.attack;
      applyStatusEffectToActor(bearer!, slowSm.id, 1, { log: [] });
      s.place(smBomb.id, bearer!, 1);
      bearer!.activeStatusEffects.reverse();
      resolveRound(s.combat, s.ctx);
      expect(bearer!.attack).toBe(base + 10);
      const buffs = bearer!.activeStatusEffects.filter((a) => a.statusEffectId === slowSm.id);
      expect(buffs).toHaveLength(1);
      expect(buffs[0]!.turnsRemaining).toBe(2);
    });
  });

  describe("recasting a device", () => {
    test("a bomb recast at plain potency drops the earlier boost and takes the new offense", () => {
      const s = scene();
      const [bearer] = s.monsters;
      s.place(bomb.id, bearer!, 3, s.caster, 150);
      s.caster.attack = 300;
      s.place(bomb.id, bearer!, 3);
      expect(find(bearer!, bomb.id)!.potencyPercent).toBeUndefined();
      expect(find(bearer!, bomb.id)!.sourceOffense).toBe(300);
    });

    test("a mine recast at plain potency drops the earlier boost", () => {
      const s = scene();
      const [bearer] = s.monsters;
      s.place(mine.id, bearer!, 3, s.caster, 150);
      s.place(mine.id, bearer!, 3, s.caster, 100);
      expect(find(bearer!, mine.id)!.potencyPercent).toBeUndefined();
    });

    test("a plain status keeps its earlier potency on a recast at plain potency", () => {
      const s = scene();
      const [bearer] = s.monsters;
      s.place(slowSm.id, bearer!, 3, s.caster, 150);
      s.place(slowSm.id, bearer!, 3);
      expect(find(bearer!, slowSm.id)!.potencyPercent).toBe(150);
    });
  });

  describe("mechanics text", () => {
  });

  describe("a bomb that ends the fight at round end", () => {
    const lastRound = (killing: boolean) => {
      const s = scene(1);
      s.monsters[0]!.hp = killing ? BLAST : 100000;
      applyStatusEffectToActor(s.monsters[0]!, "stunned", 9, { log: [] });
      s.place(endBomb.id, s.monsters[0]!, 1);
      const fear = s.ctx.party.map((c) => c.survival.fear);
      const hp = s.ctx.party.map((c) => c.hp);
      resolveRound(s.combat, s.ctx, 20, 0, 0);
      return { fear: s.ctx.party.map((c, i) => c.survival.fear - fear[i]!), hp: s.ctx.party.map((c, i) => c.hp - hp[i]!), over: s.monsters[0]!.hp <= 0 };
    };

    test("a running fight still takes round fear and dying damage at the same depth", () => {
      const running = lastRound(false);
      expect(running.over).toBe(false);
      expect(running.fear.some((f) => f > 0)).toBe(true);
      expect(running.hp.some((h) => h < 0)).toBe(true);
    });

    test("a fight the bomb ended takes neither", () => {
      const ended = lastRound(true);
      expect(ended.over).toBe(true);
      expect(ended.fear.every((f) => f === 0)).toBe(true);
      expect(ended.hp.every((h) => h === 0)).toBe(true);
    });
  });
});
