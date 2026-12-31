import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { CLASSES, getClass, getEffectiveSkill, getSkill, validateClass } from "../src/data/classes";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { getArchetype, getBossTelegraph } from "../src/data/monsters";
import { applySkillEffects, breakChannel, queueAction, queueItemAction, resolveRound, startCombat } from "../src/engine/combat";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { absorbFearGain } from "../src/engine/partyResource";
import { applyStatusEffectToActor, tickDotEffects, tickStatModEffects } from "../src/engine/resolver";
import { recomputeCharacterStats } from "../src/engine/party";
import { fearGainForHit, fearGainForRound, resistedFearGain, roundFear } from "../src/engine/survival";
import { BALANCE } from "../src/data/balanceConfig";
import type { Character, CharacterClass, CombatantRef, Monster, PartyResourceDefinition, SkillDefinition } from "../src/types";
import { makeCtx, spawnInto, withoutDamageRolls, pinData } from "./helpers";
import { getItem } from "../src/data/items";
import { getRace } from "../src/data/monsterRaces";

pinData(
  [BALANCE.combat, { resistance: { maxPercent: 100 } }],
  [getItem("small-health-potion"), { effects: { 0: { amount: 60 } } }],
  [getRace("shadow-creature"), { subRaces: { 0: { profile: { resistPercent: { poison: 100 } } } } }],
);

const clone = (): CharacterClass => structuredClone(getClass("knight"));

const resource: PartyResourceDefinition = { name: "Fervor", start: 10, max: 30, absorbedFearPercent: 50, fearPerPoint: 3, drainPerHit: 1, gainPerCast: 2 };

function withResource(patch: Partial<PartyResourceDefinition>): CharacterClass {
  const cls = clone();
  cls.passiveSkill.partyResource = { ...resource, ...patch };
  return cls;
}

describe("class validation for the Bard mechanics", () => {
  test("a valid class passes", () => {
    expect(() => validateClass(clone())).not.toThrow();
    expect(() => validateClass(withResource({}))).not.toThrow();
  });

  test("every shipped class declares a combatRole", () => {
    for (const cls of CLASSES) expect(["attack", "magic", "guard"]).toContain(cls.combatRole);
  });

  test("an invalid or missing combatRole throws", () => {
    const bad = clone();
    (bad as { combatRole: string }).combatRole = "healer";
    expect(() => validateClass(bad)).toThrow(/combatRole/);
    const missing = clone();
    delete (missing as { combatRole?: string }).combatRole;
    expect(() => validateClass(missing)).toThrow(/combatRole/);
  });

  test("statusByTargetRole naming an unknown status throws", () => {
    const cls = clone();
    cls.skills[1]!.effects![0]!.statusByTargetRole = { attack: "no-such-status", magic: "no-such-status", guard: "no-such-status" };
    expect(() => validateClass(cls)).toThrow(/unknown statusByTargetRole status "no-such-status"/);
  });

  test("a partyResource with max below start throws", () => {
    expect(() => validateClass(withResource({ start: 10, max: 5 }))).toThrow(/start <= max/);
  });

  test("a partyResource with fearPerPoint of zero or less throws", () => {
    expect(() => validateClass(withResource({ fearPerPoint: 0 }))).toThrow(/fearPerPoint/);
    expect(() => validateClass(withResource({ fearPerPoint: -1 }))).toThrow(/fearPerPoint/);
  });

  test("a partyResource with absorbedFearPercent outside 0..100 throws", () => {
    expect(() => validateClass(withResource({ absorbedFearPercent: 101 }))).toThrow(/absorbedFearPercent/);
    expect(() => validateClass(withResource({ absorbedFearPercent: -1 }))).toThrow(/absorbedFearPercent/);
  });
});

describe("Fervor, the party resource", () => {
  withoutDamageRolls();

  const passive = getClass("paladin").passiveSkill;
  const original = { partyResource: passive.partyResource, power: passive.ranks[1]!.partyResourcePowerPercentPerPoint };
  const ref = (c: Character): CombatantRef => ({ kind: "character", id: c.id });
  const tank = (m: Monster): Monster => {
    m.maxHp = 100000;
    m.hp = 100000;
    m.attack = 0;
    return m;
  };

  function useResource(patch: Partial<PartyResourceDefinition> = {}): void {
    passive.partyResource = { ...resource, ...patch };
    passive.ranks[1]!.partyResourcePowerPercentPerPoint = 2;
  }

  beforeEach(() => useResource());
  afterAll(() => {
    passive.partyResource = original.partyResource;
    passive.ranks[1]!.partyResourcePowerPercentPerPoint = original.power;
    if (original.partyResource === undefined) delete passive.partyResource;
    if (original.power === undefined) delete passive.ranks[1]!.partyResourcePowerPercentPerPoint;
  });

  function fight(level = 25) {
    const { ctx } = makeCtx();
    const owner = ctx.party.find((c) => c.classId === "paladin")!;
    owner.level = level;
    for (const id of ["lay-on-hands", "defiance", "cross-slash", "guardian-angel", "vigil"]) if (!owner.unlockedSkillIds.includes(id)) owner.unlockedSkillIds.push(id);
    recomputeCharacterStats(owner, 100, null);
    owner.hp = owner.maxHp;
    owner.mp = owner.maxMp;
    const ally = ctx.party.find((c) => c.classId === "mage")!;
    const rat = tank(spawnInto(ctx, "dungeon-rat"));
    const combat = startCombat("r1", [rat.id], ctx, false);
    return { ctx, owner, ally, rat, combat };
  }

  test("absorbs half of a fear gain at 3 per point", () => {
    const { ctx, ally, combat } = fight();
    expect(absorbFearGain(ally, 30, combat, ctx)).toBe(15);
    expect(combat.partyResource!.value).toBe(5);
  });

  test("pays what it can when short", () => {
    const { ctx, ally, combat } = fight();
    combat.partyResource!.value = 2;
    expect(absorbFearGain(ally, 30, combat, ctx)).toBe(24);
    expect(combat.partyResource!.value).toBe(0);
  });

  test("at zero the whole gain lands", () => {
    const { ctx, ally, combat } = fight();
    combat.partyResource!.value = 0;
    expect(absorbFearGain(ally, 9, combat, ctx)).toBe(9);
    expect(combat.partyResource!.value).toBe(0);
  });

  test("starts each fight at the start value of the owner's rank", () => {
    const { owner, combat } = fight();
    expect(combat.partyResource).toEqual({ ownerId: owner.id, value: 10 });
    expect(fight(1).combat.partyResource!.value).toBe(10);
  });

  test("a monster hit drains it; a DoT tick does not", () => {
    useResource({ absorbedFearPercent: 0 });
    const { ctx, ally, rat, combat } = fight();
    const strike = { id: "fx-hit", name: "fx-hit", description: "x", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 5 }], slot: 0, unlockLevel: 1 } as SkillDefinition;
    ally.hp = ally.maxHp = 100000;
    applySkillEffects(strike, rat, [ally], combat, ctx, combat.log);
    expect(combat.partyResource!.value).toBe(9);
    rat.attack = 500;
    ctx.rng.chance = () => false;
    ctx.rng.next = () => 0.5;
    runMonsterTurn({ kind: "monster", id: rat.id }, combat, ctx);
    expect(combat.partyResource!.value).toBe(8);
    combat.partyResource!.value = 9;
    applyStatusEffectToActor(ally, "poisoned", 3, { log: [] });
    const hpBefore = ally.hp;
    tickDotEffects(ally, { log: combat.log });
    expect(ally.hp).toBeLessThan(hpBefore);
    expect(combat.partyResource!.value).toBe(9);
  });

  test("an own skill cast in slots 1-6 adds gainPerCast, capped at max; the basic attack adds nothing; a channel pulse adds it", () => {
    useResource({ absorbedFearPercent: 0, drainPerHit: 0 });
    const cast = (skillId: string, target: CombatantRef, f: ReturnType<typeof fight>) => {
      expect(queueAction(f.combat, ref(f.owner), skillId, [target], f.ctx)).toBeNull();
      resolveRound(f.combat, f.ctx);
    };
    const a = fight();
    cast("lay-on-hands", ref(a.ally), a);
    expect(a.combat.partyResource!.value).toBe(12);

    const basic = fight();
    cast("mace-strike", { kind: "monster", id: basic.rat.id }, basic);
    expect(basic.combat.partyResource!.value).toBe(10);

    const capped = fight();
    capped.combat.partyResource!.value = 29;
    cast("lay-on-hands", ref(capped.ally), capped);
    expect(capped.combat.partyResource!.value).toBe(30);

    const channel = fight();
    const targets = [...channel.ctx.party.map(ref), { kind: "monster" as const, id: channel.rat.id }];
    expect(queueAction(channel.combat, ref(channel.owner), "vigil", targets, channel.ctx)).toBeNull();
    resolveRound(channel.combat, channel.ctx);
    expect(channel.combat.partyResource!.value).toBe(12);
    resolveRound(channel.combat, channel.ctx);
    expect(channel.combat.partyResource!.value).toBe(14);
  });

  test("fervor pauses while its owner is down", () => {
    const { ctx, owner, ally, combat } = fight();
    owner.isAlive = false;
    expect(absorbFearGain(ally, 30, combat, ctx)).toBe(30);
    expect(combat.partyResource!.value).toBe(10);
    owner.isAlive = true;
    expect(absorbFearGain(ally, 30, combat, ctx)).toBe(15);
    expect(combat.partyResource!.value).toBe(5);
  });

  test("a skill's fear gain passes through it, relief does not", () => {
    const { ctx, ally, rat, combat } = fight();
    const scare = (amount: number) => ({ id: "fx-scare", name: "fx-scare", description: "x", mpCost: 0, target: "singleEnemy", effects: [{ kind: "modifyStat", stat: "fear", amount }], slot: 0, unlockLevel: 1 }) as SkillDefinition;
    ally.survival.fear = 50;
    applySkillEffects(scare(30), rat, [ally], combat, ctx, combat.log);
    const gain = resistedFearGain(ally, 30, ctx.faith!, ctx.party);
    expect(ally.survival.fear - 50).toBeCloseTo(gain - Math.min(gain / 2 / 3, 10) * 3, 0);
    expect(combat.partyResource!.value).toBeCloseTo(10 - Math.min(gain / 2 / 3, 10), 5);
    const value = combat.partyResource!.value;
    applySkillEffects(scare(-20), rat, [ally], combat, ctx, combat.log);
    expect(combat.partyResource!.value).toBe(value);
  });

  test("a round's fear passes through it: half lands while the pool lasts, and the pool is spent", () => {
    useResource({ fearPerPoint: 1 });
    const { ctx, rat, combat } = fight();
    applyStatusEffectToActor(rat, "stunned", 5, { log: [] });
    combat.partyResource!.value = 30;
    const gains = ctx.party.map((c) => fearGainForRound(c, 1, BALANCE.faith.initial, ctx.party));
    const before = ctx.party.map((c) => c.survival.fear);
    resolveRound(combat, ctx);
    ctx.party.forEach((c, i) => expect(roundFear(c.survival.fear - before[i]!)).toBe(roundFear(gains[i]! / 2)));
    expect(combat.partyResource!.value).toBeCloseTo(30 - gains.reduce((sum, g) => sum + g / 2, 0), 5);
  });

  test("a monster's basic attack applies its hit fear through it", () => {
    useResource({ fearPerPoint: 1, drainPerHit: 0 });
    const { ctx, owner, rat, combat } = fight();
    for (const c of ctx.party) if (c !== owner) c.isAlive = false;
    owner.hp = owner.maxHp = 100000;
    rat.attack = 50;
    ctx.rng.chance = () => false;
    ctx.rng.next = () => 0.5;
    const gain = fearGainForHit(owner, 1, ctx.faith!, ctx.party);
    const before = owner.survival.fear;
    runMonsterTurn({ kind: "monster", id: rat.id }, combat, ctx);
    expect(owner.hp).toBeLessThan(100000);
    expect(roundFear(owner.survival.fear - before)).toBe(roundFear(gain / 2));
    expect(combat.partyResource!.value).toBeCloseTo(10 - gain / 2, 5);
  });
});

describe("Fervor powers the owner's effects", () => {
  withoutDamageRolls();

  const passive = getClass("paladin").passiveSkill;
  const original = { partyResource: passive.partyResource, power: passive.ranks.map((r) => r.partyResourcePowerPercentPerPoint) };
  const statusCount = STATUS_EFFECTS.length;

  beforeEach(() => {
    passive.partyResource = { ...resource };
    for (const rank of passive.ranks) rank.partyResourcePowerPercentPerPoint = 2;
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCount;
    passive.partyResource = original.partyResource;
    if (original.partyResource === undefined) delete passive.partyResource;
    passive.ranks.forEach((rank, i) => {
      if (original.power[i] === undefined) delete rank.partyResourcePowerPercentPerPoint;
      else rank.partyResourcePowerPercentPerPoint = original.power[i];
    });
  });

  function fight(value = 10) {
    const { ctx } = makeCtx();
    const owner = ctx.party.find((c) => c.classId === "paladin")!;
    owner.level = 25;
    recomputeCharacterStats(owner, 100, null);
    const ally = ctx.party.find((c) => c.classId === "mage")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    rat.defense = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    combat.partyResource!.value = value;
    return { ctx, owner, ally, rat, combat };
  }

  const ownSkill = (id: string, effects: SkillDefinition["effects"]): SkillDefinition => ({ ...getSkill(id), effects });

  function damageDealt(value: number, caster: "owner" | "other" = "owner", percent = 100): number {
    const f = fight(value);
    const skill = ownSkill("mace-strike", [{ kind: "damage", amount: percent, offenseMultiplierPercent: percent }]);
    const source = caster === "owner" ? f.owner : f.ally;
    applySkillEffects(skill, source, [f.rat], f.combat, f.ctx, f.combat.log);
    return 100000 - f.rat.hp;
  }

  function healed(value: number, caster: "owner" | "other" = "owner", amount = 50): number {
    const f = fight(value);
    f.ally.hp = 1;
    const source = caster === "owner" ? f.owner : f.ctx.party.find((c) => c.classId === "rogue")!;
    applySkillEffects(ownSkill("lay-on-hands", [{ kind: "heal", amount }]), source, [f.ally], f.combat, f.ctx, f.combat.log);
    return f.ally.hp - 1;
  }

  test("fervor raises the owner's damage and direct heal by its power", () => {
    expect(damageDealt(10)).toBe(damageDealt(0, "owner", 120));
    expect(damageDealt(10)).toBeGreaterThan(damageDealt(0));
    expect(healed(10)).toBe(healed(0, "owner", 60));
    expect(healed(10)).toBeGreaterThan(healed(0));
  });

  test("a status the owner applies freezes the power", () => {
    STATUS_EFFECTS.push({
      id: "fx-fervor-buff",
      name: "Fx Fervor Buff",
      description: "",
      perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: 10 }],
    });
    const f = fight(10);
    const before = f.ally.attack;
    const skill = ownSkill("lay-on-hands", [{ kind: "applyStatusEffect", statusEffectId: "fx-fervor-buff", durationTurns: 2 }]);
    applySkillEffects(skill, f.owner, [f.ally], f.combat, f.ctx, f.combat.log);
    const landed = f.ally.attack - before;
    expect(landed).toBe(12);
    expect(f.ally.activeStatusEffects[0]!.potencyPercent).toBe(120);
    f.combat.partyResource!.value = 30;
    expect(f.ally.attack).toBe(before + 12);
    const log: typeof f.combat.log = [];
    for (let i = 0; i < 2; i++) tickStatModEffects(f.ally, { log });
    expect(f.ally.activeStatusEffects).toHaveLength(0);
    expect(f.ally.attack).toBe(before);
  });

  test("a heal-over-time tick from the owner is raised", () => {
    STATUS_EFFECTS.push({
      id: "fx-fervor-hot",
      name: "Fx Fervor Hot",
      description: "",
      perTurnEffects: [{ kind: "heal", amount: 10 }],
    });
    const tick = (value: number): number => {
      const f = fight(value);
      f.ally.hp = 1;
      const skill = ownSkill("lay-on-hands", [{ kind: "applyStatusEffect", statusEffectId: "fx-fervor-hot", durationTurns: 3 }]);
      applySkillEffects(skill, f.owner, [f.ally], f.combat, f.ctx, f.combat.log);
      f.combat.partyResource!.value = 0;
      tickDotEffects(f.ally, { log: [] });
      return f.ally.hp - 1;
    };
    const base = tick(0);
    expect(base).toBe(10);
    expect(tick(10)).toBe(12);
  });

  test("another class's skills are not raised", () => {
    expect(damageDealt(10, "other")).toBe(damageDealt(0, "other"));
    expect(healed(10, "other")).toBe(healed(0, "other"));
  });
});

describe("buff by target role", () => {
  const statusCount = STATUS_EFFECTS.length;
  beforeEach(() => {
    for (const id of ["fx-a", "fx-m", "fx-g"]) STATUS_EFFECTS.push({ id, name: id, description: "", perTurnEffects: [] });
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCount;
  });

  const roleBuff = (): SkillDefinition =>
    ({
      ...getSkill("lay-on-hands"),
      effects: [{ kind: "applyStatusEffect", durationTurns: 2, statusByTargetRole: { attack: "fx-a", magic: "fx-m", guard: "fx-g" } }],
    }) as SkillDefinition;

  function landedOn(classId: string): string[] {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const target = ctx.party.find((c) => c.classId === classId)!;
    applySkillEffects(roleBuff(), ctx.party[0]!, [target], combat, ctx, combat.log);
    return target.activeStatusEffects.map((s) => s.statusEffectId);
  }

  test("a character receives the status of its combat role", () => {
    expect(landedOn("knight")).toEqual(["fx-g"]);
    expect(landedOn("mage")).toEqual(["fx-m"]);
    expect(landedOn("rogue")).toEqual(["fx-a"]);
  });

  test("a summon is skipped", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    applySkillEffects(roleBuff(), ctx.party[0]!, [rat], combat, ctx, combat.log);
    expect(rat.activeStatusEffects).toHaveLength(0);
  });
});

describe("damage scaling by enemy count and against summoned monsters", () => {
  withoutDamageRolls();

  function dealt(effect: object, enemies = 1, summoned = false): number {
    const { ctx } = makeCtx();
    const rats = Array.from({ length: enemies }, () => {
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.maxHp = rat.hp = 100000;
      rat.defense = 40;
      return rat;
    });
    if (summoned) rats[0]!.summonerId = "someone";
    const combat = startCombat("r1", rats.map((r) => r.id), ctx, false);
    const skill = { ...getSkill("mace-strike"), effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 100, ...effect }] } as SkillDefinition;
    applySkillEffects(skill, ctx.party[0]!, [rats[0]!], combat, ctx, combat.log);
    return 100000 - rats[0]!.hp;
  }

  const scales = { scalesWithEnemyCount: { percentPerExtraEnemy: 10, maxPercent: 20 } };

  test("scalesWithEnemyCount adds per extra living enemy up to its cap", () => {
    const base = dealt({}, 1);
    expect(dealt(scales, 1)).toBe(base);
    expect(dealt(scales, 2)).toBeGreaterThan(base);
    expect(dealt(scales, 3)).toBeGreaterThan(dealt(scales, 2));
    expect(dealt(scales, 4)).toBe(dealt(scales, 3));
    const capped = dealt({ amount: 120, offenseMultiplierPercent: 120 }, 1);
    expect(dealt(scales, 3)).toBe(capped);
  });

  test("scalesWithEnemyCount counts only living enemies", () => {
    const { ctx } = makeCtx();
    const [a, b, c] = [1, 2, 3].map(() => {
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.maxHp = rat.hp = 100000;
      rat.defense = 40;
      return rat;
    });
    const combat = startCombat("r1", [a!.id, b!.id, c!.id], ctx, false);
    c!.hp = 0;
    const skill = { ...getSkill("mace-strike"), effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 100, ...scales }] } as SkillDefinition;
    applySkillEffects(skill, ctx.party[0]!, [a!], combat, ctx, combat.log);
    expect(100000 - a!.hp).toBe(dealt({ amount: 110, offenseMultiplierPercent: 110 }, 1));
  });

  test("summonedMonsterDamagePercent multiplies damage against a summoned monster only", () => {
    const summonedBonus = { summonedMonsterDamagePercent: 200 };
    expect(dealt(summonedBonus, 1, true)).toBe(dealt({ amount: 200, offenseMultiplierPercent: 200 }, 1));
    expect(dealt(summonedBonus, 1, false)).toBe(dealt({}, 1));
  });
});

describe("sleep that wakes on a direct hit", () => {
  withoutDamageRolls();
  const statusCount = STATUS_EFFECTS.length;
  beforeEach(() => {
    STATUS_EFFECTS.push({ id: "fx-breakable-guard", name: "Fx Guard", description: "", perTurnEffects: [], removeOnDirectHit: true });
    STATUS_EFFECTS.push({ id: "fx-sleep", name: "Fx Sleep", description: "", perTurnEffects: [], harmful: true, stuns: true, removeOnDirectHit: true });
    STATUS_EFFECTS.push({ id: "fx-sleep-capped", name: "Fx Sleep Capped", description: "", perTurnEffects: [], harmful: true, stuns: true, removeOnDirectHit: true, eliteBossMaxTurns: 1 });
    STATUS_EFFECTS.push({ id: "fx-dot", name: "Fx Dot", description: "", perTurnEffects: [{ kind: "damage", amount: 3 }], harmful: true });
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCount;
  });

  function setup(count = 1) {
    const { ctx } = makeCtx();
    const rats = Array.from({ length: count }, () => {
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.maxHp = rat.hp = 100000;
      rat.defense = 0;
      return rat;
    });
    const combat = startCombat("r1", rats.map((r) => r.id), ctx, false);
    return { ctx, rats, combat, hero: ctx.party[0]! };
  }
  const strike = (target: SkillDefinition["target"] = "singleEnemy"): SkillDefinition => ({ ...getSkill("mace-strike"), target, effects: [{ kind: "damage", amount: 10 }] }) as SkillDefinition;
  const asleep = (m: Monster) => m.activeStatusEffects.some((s) => s.statusEffectId === "fx-sleep");

  test("a direct hit ends the sleep and logs the expiry", () => {
    const { ctx, rats, combat, hero } = setup();
    applyStatusEffectToActor(rats[0]!, "fx-sleep", 5, { log: [] });
    applySkillEffects(strike(), hero, [rats[0]!], combat, ctx, combat.log);
    expect(asleep(rats[0]!)).toBe(false);
    expect(combat.log.some((l) => l.text.includes("Fx Sleep"))).toBe(true);
  });

  test("a direct hit removes any status marked for removal, without removing unrelated statuses", () => {
    const { ctx, rats, combat, hero } = setup();
    applyStatusEffectToActor(rats[0]!, "fx-breakable-guard", 5, { log: [] });
    applyStatusEffectToActor(rats[0]!, "fx-dot", 5, { log: [] });
    applySkillEffects(strike(), hero, [rats[0]!], combat, ctx, combat.log);
    expect(rats[0]!.activeStatusEffects.some((s) => s.statusEffectId === "fx-breakable-guard")).toBe(false);
    expect(rats[0]!.activeStatusEffects.some((s) => s.statusEffectId === "fx-dot")).toBe(true);
  });

  test("a hit that deals nothing leaves the sleeper asleep", () => {
    const { ctx, rats, combat, hero } = setup();
    rats[0]!.race = "shadow-creature";
    rats[0]!.subRace = "wraithkin";
    applyStatusEffectToActor(rats[0]!, "fx-sleep", 5, { log: [] });
    const poisonStrike = { ...strike(), effects: [{ kind: "damage", amount: 10, damageType: "poison" }] } as SkillDefinition;
    applySkillEffects(poisonStrike, hero, [rats[0]!], combat, ctx, combat.log);
    expect(rats[0]!.hp).toBe(100000);
    expect(asleep(rats[0]!)).toBe(true);
  });

  test("a damage-over-time tick does not wake the sleeper", () => {
    const { rats } = setup();
    applyStatusEffectToActor(rats[0]!, "fx-sleep", 5, { log: [] });
    applyStatusEffectToActor(rats[0]!, "fx-dot", 3, { log: [] });
    const hp = rats[0]!.hp;
    tickDotEffects(rats[0]!, { log: [] });
    expect(rats[0]!.hp).toBeLessThan(hp);
    expect(asleep(rats[0]!)).toBe(true);
  });

  test("an area hit wakes every sleeper it lands on", () => {
    const { ctx, rats, combat, hero } = setup(2);
    for (const rat of rats) applyStatusEffectToActor(rat, "fx-sleep", 5, { log: [] });
    applySkillEffects(strike("allEnemies"), hero, rats, combat, ctx, combat.log);
    expect(rats.map(asleep)).toEqual([false, false]);
  });

  test("a sleeper hit earlier in the round acts on its turn", () => {
    const { ctx, rats, combat, hero } = setup();
    const rat = rats[0]!;
    rat.speed = 0;
    rat.attack = 500;
    applyStatusEffectToActor(rat, "fx-sleep", 5, { log: [] });
    const hpBefore = ctx.party.map((c) => c.hp);
    const skill = { ...strike(), id: "fx-wake-strike", mpCost: 0, cooldownTurns: undefined } as SkillDefinition;
    const cls = getClass(hero.classId);
    cls.skills.push(skill);
    hero.unlockedSkillIds.push(skill.id);
    try {
      expect(queueAction(combat, { kind: "character", id: hero.id }, skill.id, [{ kind: "monster", id: rat.id }], ctx)).toBeNull();
      resolveRound(combat, ctx);
    } finally {
      cls.skills.splice(cls.skills.indexOf(skill), 1);
    }
    expect(asleep(rat)).toBe(false);
    expect(combat.log.some((l) => l.text.includes("too dazed to act") && l.text.includes(rat.name))).toBe(false);
    expect(ctx.party.some((c, i) => c.hp < hpBefore[i]!)).toBe(true);
  });

  test("eliteBossMaxTurns caps the sleep on an elite and not on a normal monster", () => {
    const { ctx, rats } = setup();
    const rat = rats[0]!;
    applyStatusEffectToActor(rat, "fx-sleep-capped", 5, { log: [] });
    expect(rat.activeStatusEffects[0]!.turnsRemaining).toBe(5);
    rat.activeStatusEffects = [];
    rat.tier = "elite";
    applyStatusEffectToActor(rat, "fx-sleep-capped", 5, { log: [] });
    expect(rat.activeStatusEffects[0]!.turnsRemaining).toBe(1);
    expect(ctx.monsters).toContain(rat);
  });
});

describe("statuses that outlast a channel break", () => {
  const statusCount = STATUS_EFFECTS.length;
  beforeEach(() => {
    STATUS_EFFECTS.push({ id: "fx-march", name: "Fx March", description: "", perTurnEffects: [], channelSkillId: "fx-channel", endsWithCombat: true });
    STATUS_EFFECTS.push({ id: "fx-keeps", name: "Fx Keeps", description: "", perTurnEffects: [], outlastsChannelBreak: true });
    STATUS_EFFECTS.push({ id: "fx-keeps-bad", name: "Fx Keeps Bad", description: "", perTurnEffects: [], harmful: true, outlastsChannelBreak: true });
    STATUS_EFFECTS.push({ id: "fx-goes", name: "Fx Goes", description: "", perTurnEffects: [] });
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCount;
  });

  const ids = (c: Character) => c.activeStatusEffects.map((s) => s.statusEffectId).sort();

  test("breaking a channel keeps outlasting statuses and strips the rest", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const bard = ctx.party[0]!;
    const ally = ctx.party[1]!;
    const channel: SkillDefinition = {
      ...getSkill("mace-strike"),
      id: "fx-channel",
      target: "allAllies",
      effects: ["fx-march", "fx-keeps", "fx-keeps-bad", "fx-goes"].map((statusEffectId) => ({ kind: "applyStatusEffect", statusEffectId, durationTurns: 5, ...(statusEffectId === "fx-march" ? { target: "self" } : {}) })),
    } as SkillDefinition;
    const original = getClass(bard.classId).skills.slice();
    getClass(bard.classId).skills.push(channel);
    try {
      applySkillEffects(channel, bard, [bard, ally], combat, ctx, combat.log);
      expect(ids(bard)).toContain("fx-march");
      expect(ids(ally)).toEqual(["fx-goes", "fx-keeps", "fx-keeps-bad"]);
      breakChannel(bard, combat, ctx, combat.log);
      expect(ids(bard)).toEqual(["fx-keeps", "fx-keeps-bad"]);
      expect(ids(ally)).toEqual(["fx-keeps", "fx-keeps-bad"]);
    } finally {
      getClass(bard.classId).skills.length = 0;
      getClass(bard.classId).skills.push(...original);
    }
  });

  test("breaking Vigil still strips vigil-light", () => {
    const { ctx } = makeCtx();
    const paladin = ctx.party.find((c) => c.classId === "paladin")!;
    paladin.level = 25;
    recomputeCharacterStats(paladin, 100, null);
    paladin.hp = paladin.maxHp;
    paladin.mp = paladin.maxMp;
    if (!paladin.unlockedSkillIds.includes("vigil")) paladin.unlockedSkillIds.push("vigil");
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const targets = [...ctx.party.map((c) => ({ kind: "character" as const, id: c.id })), { kind: "monster" as const, id: rat.id }];
    expect(queueAction(combat, { kind: "character", id: paladin.id }, "vigil", targets, ctx)).toBeNull();
    resolveRound(combat, ctx);
    expect(ctx.party.some((c) => ids(c).includes("vigil-light"))).toBe(true);
    breakChannel(paladin, combat, ctx, combat.log);
    expect(ctx.party.some((c) => ids(c).includes("vigil-light"))).toBe(false);
  });
});

describe("a Frenzied character hurts itself instead of acting", () => {
  withoutDamageRolls();
  const statusCount = STATUS_EFFECTS.length;
  const original = getClass("knight").passiveSkill.partyResource;
  beforeEach(() => {
    STATUS_EFFECTS.push({ id: "fx-frenzied", name: "Fx Frenzied", description: "", perTurnEffects: [], harmful: true, selfHarmOnAct: { chance: 0.6, amount: 10, maxHpPercent: 5 } });
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCount;
    getClass("knight").passiveSkill.partyResource = original;
    if (original === undefined) delete getClass("knight").passiveSkill.partyResource;
  });

  const MAX_HP = 1000;
  const SELF_DAMAGE = 10 + MAX_HP * 0.05;

  function setup(frenzied: boolean) {
    const { ctx } = makeCtx();
    const hero = ctx.party[0]!;
    hero.level = 100;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    rat.attack = 0;
    rat.speed = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    hero.hp = hero.maxHp = MAX_HP;
    hero.mp = hero.maxMp = 1000;
    hero.defense = 500;
    if (frenzied) applyStatusEffectToActor(hero, "fx-frenzied", 5, { log: [] });
    const chances: number[] = [];
    return { ctx, hero, rat, combat, chances };
  }
  type Fixture = ReturnType<typeof setup>;

  const slotted = (id: string, slot: number, over: Partial<SkillDefinition>): SkillDefinition => ({ id, name: id, description: "x", mpCost: 5, cooldownTurns: 3, target: "singleEnemy", effects: [], slot, unlockLevel: 1, ...over }) as SkillDefinition;
  const attack = slotted("fx-strike", 1, { effects: [{ kind: "damage", amount: 50 }] });
  const buff = slotted("fx-ward", 2, { target: "self", isBuff: true, effects: [{ kind: "applyStatusEffect", statusEffectId: "poison-coated", durationTurns: 3 }] });
  const mon = (m: Monster): CombatantRef => ({ kind: "monster", id: m.id });
  const statusIds = (c: Character) => c.activeStatusEffects.map((s) => s.statusEffectId);

  function act(f: Fixture, skill: SkillDefinition | null, roll: number): void {
    const cls = getClass(f.hero.classId);
    const chance = (p: number) => {
      f.chances.push(p);
      return roll < p;
    };
    f.ctx.rng.chance = chance;
    f.ctx.rng.next = () => 0.5;
    const added = skill && !cls.skills.includes(skill);
    if (skill && added) cls.skills.push(skill);
    try {
      const skillId = skill ? skill.id : cls.skills.find((s) => s.slot === 0)!.id;
      if (skill && !f.hero.unlockedSkillIds.includes(skill.id)) f.hero.unlockedSkillIds.push(skill.id);
      const target = skill?.target === "self" ? { kind: "character" as const, id: f.hero.id } : mon(f.rat);
      expect(queueAction(f.combat, { kind: "character", id: f.hero.id }, skillId, [target], f.ctx)).toBeNull();
      resolveRound(f.combat, f.ctx);
    } finally {
      if (skill && added) cls.skills.splice(cls.skills.indexOf(skill), 1);
    }
  }

  const selfHarmLogged = (f: Fixture) => f.combat.log.some((l) => l.text.includes("on itself"));

  test("an attack is lost: no effect, no MP, no cooldown, exact self-damage", () => {
    const f = setup(true);
    act(f, attack, 0);
    expect(f.rat.hp).toBe(100000);
    expect(f.hero.mp).toBe(1000);
    expect(f.hero.cooldownsRemaining[attack.id] ?? 0).toBe(0);
    expect(f.hero.hp).toBe(MAX_HP - SELF_DAMAGE);
    expect(selfHarmLogged(f)).toBe(true);
  });

  test("a buff is lost the same way", () => {
    const f = setup(true);
    act(f, buff, 0);
    expect(statusIds(f.hero)).not.toContain("poison-coated");
    expect(f.hero.mp).toBe(1000);
    expect(f.hero.cooldownsRemaining[buff.id] ?? 0).toBe(0);
    expect(f.hero.hp).toBe(MAX_HP - SELF_DAMAGE);
  });

  test("the basic attack is lost the same way", () => {
    const f = setup(true);
    act(f, null, 0);
    expect(f.rat.hp).toBe(100000);
    expect(f.hero.hp).toBe(MAX_HP - SELF_DAMAGE);
    expect(selfHarmLogged(f)).toBe(true);
  });

  test("a roll above the chance acts normally and the status draws only its own roll", () => {
    const f = setup(true);
    act(f, attack, 0.99);
    expect(f.rat.hp).toBeLessThan(100000);
    expect(f.hero.mp).toBe(1000 - attack.mpCost);
    expect(f.hero.cooldownsRemaining[attack.id]).toBeGreaterThan(0);
    expect(f.hero.hp).toBe(MAX_HP);
    expect(f.chances.filter((p) => p === 0.6)).toHaveLength(1);
    expect(selfHarmLogged(f)).toBe(false);
  });

  test("using an item never rolls", () => {
    const f = setup(true);
    f.hero.hp = 500;
    f.ctx.inventory["small-health-potion"] = 1;
    f.ctx.rng.chance = (p: number) => {
      f.chances.push(p);
      return true;
    };
    const self = { kind: "character" as const, id: f.hero.id };
    expect(queueItemAction(f.combat, self, "small-health-potion", [self], f.ctx)).toBeNull();
    resolveRound(f.combat, f.ctx);
    expect(f.hero.hp).toBe(560);
    expect(f.chances).not.toContain(0.6);
    expect(selfHarmLogged(f)).toBe(false);
  });

  test("a character without the status draws nothing for the check", () => {
    const f = setup(false);
    act(f, attack, 0);
    expect(f.chances).not.toContain(0.6);
    expect(f.rat.hp).toBeLessThan(100000);
    expect(f.hero.hp).toBe(MAX_HP);
  });

  test("the self-damage can kill, with normal death handling", () => {
    const f = setup(true);
    f.hero.hp = 20;
    act(f, attack, 0);
    expect(f.hero.hp).toBe(0);
    expect(f.hero.isAlive).toBe(false);
    expect(f.rat.hp).toBe(100000);
  });

  test("a lost action gains no party resource", () => {
    const passive = getClass("knight").passiveSkill;
    passive.partyResource = { ...resource, absorbedFearPercent: 0, drainPerHit: 0 };
    const f = setup(true);
    f.combat.partyResource = { ownerId: f.hero.id, value: 10 };
    act(f, attack, 0);
    expect(f.combat.partyResource.value).toBe(10);
    act(f, attack, 0.99);
    expect(f.combat.partyResource.value).toBe(10 + resource.gainPerCast);
  });
});

describe("a Frenzied monster hurts itself instead of acting", () => {
  withoutDamageRolls();
  const statusCount = STATUS_EFFECTS.length;
  beforeEach(() => {
    STATUS_EFFECTS.push({ id: "fx-frenzied", name: "Fx Frenzied", description: "", perTurnEffects: [], harmful: true, selfHarmOnAct: { chance: 0.6, amount: 10, maxHpPercent: 5 } });
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCount;
  });

  const MAX_HP = 1000;
  const SELF_DAMAGE = 10 + MAX_HP * 0.05;
  const partyHp = (ctx: ReturnType<typeof makeCtx>["ctx"]) => ctx.party.reduce((sum, c) => sum + c.hp, 0);

  function setup(frenzied: boolean) {
    const { ctx } = makeCtx();
    for (const c of ctx.party) c.hp = c.maxHp = 1e6;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = MAX_HP;
    rat.attack = 200;
    rat.defense = 500;
    const combat = startCombat("r1", [rat.id], ctx, false);
    if (frenzied) applyStatusEffectToActor(rat, "fx-frenzied", 5, { log: [] });
    const chances: number[] = [];
    return { ctx, rat, combat, chances };
  }
  type Fixture = ReturnType<typeof setup>;

  function turn(f: Fixture, roll: number): void {
    f.ctx.rng.chance = (p: number) => {
      f.chances.push(p);
      return roll < p;
    };
    f.ctx.rng.next = () => 0.5;
    runMonsterTurn({ kind: "monster", id: f.rat.id }, f.combat, f.ctx);
  }

  test("a roll under the chance loses the action and deals exactly the self-damage", () => {
    const f = setup(true);
    const before = partyHp(f.ctx);
    turn(f, 0);
    expect(f.rat.hp).toBe(MAX_HP - SELF_DAMAGE);
    expect(partyHp(f.ctx)).toBe(before);
    expect(f.combat.log.some((l) => l.text.includes("on itself"))).toBe(true);
  });

  test("a roll above the chance acts normally", () => {
    const f = setup(true);
    const before = partyHp(f.ctx);
    turn(f, 0.99);
    expect(f.rat.hp).toBe(MAX_HP);
    expect(partyHp(f.ctx)).toBeLessThan(before);
    expect(f.chances.filter((p) => p === 0.6)).toHaveLength(1);
  });

  test("a monster without the status draws nothing for the check", () => {
    const f = setup(false);
    const before = partyHp(f.ctx);
    turn(f, 0);
    expect(f.chances).not.toContain(0.6);
    expect(partyHp(f.ctx)).toBeLessThan(before);
  });

  test("the self-damage can kill, with normal death handling", () => {
    const f = setup(true);
    f.rat.hp = 20;
    turn(f, 0);
    expect(f.rat.hp).toBe(0);
    expect(f.combat.log.some((l) => l.kind === "death")).toBe(true);
  });

  test("a boss that loses the turn does not release its telegraph", () => {
    const { ctx } = makeCtx();
    const boss = spawnInto(ctx, "skeleton-guard");
    boss.tier = "boss";
    const combat = startCombat("r1", [boss.id], ctx, true);
    boss.maxHp = boss.hp = MAX_HP;
    applyStatusEffectToActor(boss, "fx-frenzied", 5, { log: [] });
    boss.telegraphMeter = getBossTelegraph(getArchetype("skeleton-guard"))!.meterLength;
    const before = partyHp(ctx);
    ctx.rng.chance = () => true;
    runMonsterTurn({ kind: "monster", id: boss.id }, combat, ctx);
    expect(partyHp(ctx)).toBe(before);
    expect(boss.telegraphMeter).toBe(getBossTelegraph(getArchetype("skeleton-guard"))!.meterLength);
    expect(boss.hp).toBeLessThan(MAX_HP);
  });

  test("Frenzied applied after the bearer's turn, with no stat effects, takes hold on its next action", () => {
    const { ctx } = makeCtx();
    const hero = ctx.party[0]!;
    for (const c of ctx.party) c.hp = c.maxHp = 1e6;
    hero.mp = hero.maxMp = 1000;
    hero.speed = 1;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = MAX_HP;
    rat.attack = 200;
    rat.defense = 500;
    rat.speed = 1000;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const curse = { id: "fx-curse", name: "fx-curse", description: "x", mpCost: 0, target: "singleEnemy", slot: 1, unlockLevel: 1, effects: [{ kind: "applyStatusEffect", statusEffectId: "fx-frenzied", durationTurns: 1 }] } as SkillDefinition;
    const idle = { id: "fx-idle", name: "fx-idle", description: "x", mpCost: 0, target: "self", isBuff: true, slot: 2, unlockLevel: 1, effects: [{ kind: "heal", amount: 1 }] } as SkillDefinition;
    const cls = getClass(hero.classId);
    cls.skills.push(curse, idle);
    hero.unlockedSkillIds.push(curse.id, idle.id);
    ctx.rng.chance = (p: number) => 0 < p;
    ctx.rng.next = () => 0.5;
    const heroRef: CombatantRef = { kind: "character", id: hero.id };
    try {
      expect(queueAction(combat, heroRef, curse.id, [{ kind: "monster", id: rat.id }], ctx)).toBeNull();
      let before = partyHp(ctx);
      resolveRound(combat, ctx);
      expect(partyHp(ctx)).toBeLessThan(before);
      expect(rat.hp).toBe(MAX_HP);
      expect(rat.activeStatusEffects.map((s) => s.statusEffectId)).toContain("fx-frenzied");

      combat.queuedActions = [];
      expect(queueAction(combat, heroRef, idle.id, [heroRef], ctx)).toBeNull();
      before = partyHp(ctx);
      resolveRound(combat, ctx);
      expect(partyHp(ctx)).toBeLessThanOrEqual(before + 1);
      expect(rat.hp).toBe(MAX_HP - SELF_DAMAGE);
      expect(rat.activeStatusEffects.map((s) => s.statusEffectId)).not.toContain("fx-frenzied");
    } finally {
      cls.skills.splice(cls.skills.indexOf(curse), 1);
      cls.skills.splice(cls.skills.indexOf(idle), 1);
    }
  });
});
