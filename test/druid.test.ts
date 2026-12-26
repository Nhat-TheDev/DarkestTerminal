import { describe, expect, test } from "bun:test";
import { FORMS, formatFormMechanics, getForm } from "../src/data/forms";
import { removeOverlay, wearOverlay, wearShape } from "../src/engine/forms";
import { getClass, getEffectiveSkill, getSkill, passiveFormBonus, skillInForm, validateClass } from "../src/data/classes";
import { STATUS_EFFECTS, formatStatusEffectMechanics, getStatusEffect, statusFamilyOf } from "../src/data/statusEffects";
import { applySkillEffects, clearCombatResources, queueAction, resolveRound, startCombat } from "../src/engine/combat";
import { createCharacter } from "../src/engine/party";
import { rollHits, applyStatusEffectToActor, expireStatusEffect, resolveSkillEffect } from "../src/engine/resolver";
import { skillEntries } from "../src/ui/state";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import type { Character, CombatantRef, Monster, StatusEffectDefinition } from "../src/types";
import { makeCtx, spawnInto, withoutDamageRolls, pinData } from "./helpers";

pinData(
  [getSkill("change-of-skin"), { ranks: { 0: { effects: { 0: { formChoices: { 0: { buffDurationTurns: 2 }, 1: { buffDurationTurns: 2 }, 2: { buffDurationTurns: 2 } } } } }, 1: { effects: { 0: { formChoices: { 0: { buffDurationTurns: 2 }, 1: { buffDurationTurns: 2 }, 2: { buffDurationTurns: 2 } } } } }, 2: { effects: { 0: { formChoices: { 0: { buffDurationTurns: 2 }, 1: { buffDurationTurns: 2 }, 2: { buffDurationTurns: 2 } } } } } } }],
  [getSkill("cave-roar"), { ranks: { 2: { effects: { 1: { durationTurns: 2 } } } } }],
  [getSkill("feral-surge"), { ranks: { 1: { effects: { 2: { durationTurns: 2 } } } } }],
  [getSkill("thorn-tempest"), { ranks: { 0: { effects: { 2: { durationTurns: 2 }, 3: { durationTurns: 2 } } } } }],
  [getForm("own-shape"), { statPercent: { maxHp: 100 } }],
  [getForm("lynx"), { statPercent: { aggro: 100 } }],
  [getStatusEffect("terrified"), { maxStacks: 2, onMaxStacks: { durationTurns: 1 } }],
  [getStatusEffect("bark-ward"), { shield: { amount: 10, percent: 65 } }],
  [getStatusEffect("thorn-mantle-iii"), { shield: { amount: 24, percent: 60 } }],
);

const BUFF_FAMILIES = ["clear-mind", "thick-hide", "light-feet", "stalkers-poise"];
const SHIELD_FAMILIES = ["bark-ward", "thorn-mantle"];
const family = (base: string) => STATUS_EFFECTS.filter((s) => statusFamilyOf(s) === base).sort((a, b) => (a.rankLevel ?? 1) - (b.rankLevel ?? 1));
const statDelta = (def: StatusEffectDefinition, stat: string) => def.perTurnEffects.find((e) => e.combatStat === stat);

const wears = (c: Character, id: string) => c.form?.shape.formId === id || c.form?.overlay?.formId === id;

describe("the Druid's forms and statuses", () => {
  test("the four forms are one own shape, two animals and the Feral overlay, and none is a status", () => {
    expect(["own-shape", "bear", "lynx", "feral"].map((id) => getForm(id).kind)).toEqual(["shape", "shape", "shape", "overlay"]);
    for (const { id } of FORMS) expect(STATUS_EFFECTS.some((s) => s.id === id), id).toBe(false);
  });

  test("the own shape trades attack for magic power, the Bear speed for max HP and the Lynx defense for speed", () => {
    const own = getForm("own-shape").statPercent;
    expect(own.magicPower).toBeGreaterThan(100);
    expect(own.attack).toBeLessThan(100);
    const bear = getForm("bear").statPercent;
    expect(bear.maxHp).toBeGreaterThan(100);
    expect(bear.speed).toBeLessThan(100);
    const lynx = getForm("lynx").statPercent;
    expect(lynx.speed).toBeGreaterThan(100);
    expect(lynx.defense).toBeLessThan(100);
  });

  test("Feral keeps the animal's strike, role and range, and raises attack, defense and speed", () => {
    const feral = getForm("feral");
    expect([feral.basicAttack, feral.combatRole, feral.attackRange]).toEqual([null, null, null]);
    for (const stat of ["attack", "defense", "speed"] as const) expect(feral.statPercent[stat]).toBeGreaterThan(100);
  });

  test("Terrified stacks twice into a one-turn stun, and a second layer stuns even an elite for one turn", () => {
    const terrified = getStatusEffect("terrified");
    expect(terrified.stackable).toBe(true);
    expect(terrified.maxStacks).toBe(2);
    const panic = getStatusEffect(terrified.onMaxStacks!.statusEffectId);
    expect(panic.stuns).toBe(true);
    expect(panic.eliteBossMaxTurns).toBe(1);

    const { ctx } = makeCtx();
    const elite = spawnInto(ctx, "skeleton-guard");
    elite.tier = "elite";
    elite.activeStatusEffects = [];
    const log: never[] = [];
    applyStatusEffectToActor(elite, "terrified", 3, { log });
    expect(elite.activeStatusEffects.some((s) => s.statusEffectId === panic.id)).toBe(false);
    applyStatusEffectToActor(elite, "terrified", 3, { log });
    const stun = elite.activeStatusEffects.find((s) => s.statusEffectId === panic.id);
    expect(stun).toBeDefined();
    expect(stun!.turnsRemaining).toBe(terrified.onMaxStacks!.durationTurns);
  });

  test("Panic-Stricken lasts longer on a normal monster than on an elite", () => {
    const { ctx } = makeCtx();
    const normal = spawnInto(ctx, "dungeon-rat");
    const elite = spawnInto(ctx, "skeleton-guard");
    elite.tier = "elite";
    for (const m of [normal, elite]) {
      m.activeStatusEffects = [];
      applyStatusEffectToActor(m, "panic-stricken", 4, { log: [] });
    }
    expect(normal.activeStatusEffects[0]!.turnsRemaining).toBe(4);
    expect(elite.activeStatusEffects[0]!.turnsRemaining).toBe(getStatusEffect("panic-stricken").eliteBossMaxTurns!);
  });

  test("a Terrified monster's attacks miss more often", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.activeStatusEffects = [];
    const roll = () => getStatusEffect("terrified").accuracyPenaltyPercent! / 100 - 0.01;
    expect(rollHits(rat, ctx.party[0]!, ctx.party, roll)).toBe(true);
    applyStatusEffectToActor(rat, "terrified", 3, { log: [] });
    expect(rollHits(rat, ctx.party[0]!, ctx.party, roll)).toBe(false);
  });

  test.each([...BUFF_FAMILIES, ...SHIELD_FAMILIES])("%s has exactly ranks 1 to 3, each no weaker than the last", (base) => {
    const ranks = family(base);
    expect(ranks.map((r) => r.rankLevel ?? 1)).toEqual([1, 2, 3]);
    const strength = (def: StatusEffectDefinition) => [
      ...def.perTurnEffects.flatMap((e) => [e.amount ?? 0, e.minPercent ?? 0]),
      def.dodgePercent ?? 0,
      def.critChancePercent ?? 0,
      def.shield?.amount ?? 0,
      def.shield?.percent ?? 0,
    ];
    for (let i = 1; i < ranks.length; i++) {
      const [prev, next] = [strength(ranks[i - 1]!), strength(ranks[i]!)];
      next.forEach((value, k) => expect(value, `${ranks[i]!.id}[${k}]`).toBeGreaterThanOrEqual(prev[k]!));
      expect(next.reduce((a, b) => a + b, 0), ranks[i]!.id).toBeGreaterThan(prev.reduce((a, b) => a + b, 0));
    }
  });

  test("the buff families count down on the bearer's own actions", () => {
    for (const id of BUFF_FAMILIES.flatMap((b) => family(b).map((s) => s.id))) expect(getStatusEffect(id).tickCategory, id).toBe("special");
  });

  test.each(SHIELD_FAMILIES)("%s absorbs the amount its data gives, from a source with a known stat", (base) => {
    for (const def of family(base)) {
      const { ctx } = makeCtx();
      const [hero, caster] = ctx.party as [(typeof ctx.party)[number], (typeof ctx.party)[number]];
      const { amount, percent, stat } = def.shield!;
      expect(def.stackable).toBeFalsy();
      caster[stat] = 100;
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: def.id, durationTurns: 3 }, caster, hero, { log: [] });
      expect(hero.activeStatusEffects.find((s) => s.statusEffectId === def.id)?.shieldRemaining, def.id).toBe(Math.round(amount + (percent * 100) / 100));
    }
  });

  describe("mechanical text", () => {
    test("a shield states its size from the caster's stat", () => {
      expect(formatStatusEffectMechanics(getStatusEffect("bark-ward"))).toBe("absorbs 10 + 65% of the caster's magic power in damage");
      expect(formatStatusEffectMechanics(getStatusEffect("thorn-mantle-iii"))).toContain("absorbs 24 + 60% of the caster's attack in damage");
    });

    test("a form states the stats it changes in a fixed order, its strike, range and role", () => {
      const { statPercent: p, basicAttack } = getForm("lynx");
      expect(formatFormMechanics(getForm("lynx"))).toBe(
        `reshapes stats: max HP ${p.maxHp}%, attack ${p.attack}%, defense ${p.defense}%, magic power ${p.magicPower}%, speed ${p.speed}%; basic attack becomes Raking Claws (${basicAttack!.amount} + ${basicAttack!.offenseMultiplierPercent}% attack); counts as melee while it lasts; counts as the attack role for role buffs`
      );
      expect(formatFormMechanics(getForm("bear"))).toContain("counts as the guard role for role buffs");
    });

    test("a shield drops the part of its size that is zero", () => {
      const flat = { ...getStatusEffect("bark-ward"), shield: { amount: 12, percent: 0, stat: "defense" as const } };
      const scaled = { ...getStatusEffect("bark-ward"), shield: { amount: 0, percent: 80, stat: "magicPower" as const } };
      expect(formatStatusEffectMechanics(flat)).toBe("absorbs 12 damage");
      expect(formatStatusEffectMechanics(scaled)).toBe("absorbs 80% of the caster's magic power in damage");
    });
  });
});

const DRUID = "druid";
const HP = 100000;
const BARS: Record<string, string[]> = {
  "own-shape": ["thorn-lash", "change-of-skin", "sap-of-the-old-root", "bramble-bolt", "bark-ward"],
  bear: ["thorn-lash", "change-of-skin", "skull-cuff", "cave-roar", "trampling-charge", "feral-surge"],
  lynx: ["thorn-lash", "change-of-skin", "hamstring-bite", "rending-frenzy", "stalkers-poise", "feral-surge"],
  feral: ["thorn-lash", "thorn-tempest"],
};
const stats = (c: Character) => [c.attack, c.defense, c.speed, c.magicPower, c.aggro, c.maxHp];

function scene(level = 50, monsterCount = 3) {
  const { ctx } = makeCtx();
  const cls = getClass(DRUID);
  const druid = createCharacter("dru", cls.name, cls, level);
  druid.mp = druid.maxMp = 500;
  ctx.party[ctx.party.findIndex((c) => c.classId === DRUID)] = druid;
  const monsters: Monster[] = Array.from({ length: monsterCount }, () => {
    const m = spawnInto(ctx, "dungeon-rat");
    m.maxHp = m.hp = HP;
    m.defense = 0;
    m.attack = 0;
    applyStatusEffectToActor(m, "stunned", 99, { log: [] });
    return m;
  });
  const combat = startCombat("r1", monsters.map((m) => m.id), ctx, false);
  const ref = { kind: "character" as const, id: druid.id };
  const monsterRefs = monsters.map((m) => ({ kind: "monster" as const, id: m.id }));
  const has = (a: { activeStatusEffects: { statusEffectId: string }[] }, id: string) => a.activeStatusEffects.some((x) => x.statusEffectId === id);
  const lost = (m: Monster) => HP - m.hp;
  const round = () => resolveRound(combat, ctx);
  const cast = (skillId: string, targets: CombatantRef[] = monsterRefs, options?: { formId?: string }) => {
    expect(queueAction(combat, ref, skillId, targets, ctx, options), skillId).toBeNull();
    round();
  };
  const shift = (form: string) => cast("change-of-skin", [ref], { formId: form });
  const wait = () => {
    for (let i = 0; i < 3; i++) round();
  };
  return { ctx, druid, monsters, combat, ref, monsterRefs, has, lost, round, cast, shift, wait };
}

describe("the Druid", () => {
  const druid = () => getClass(DRUID);

  test("the class loads and its data passes validateClass", () => {
    expect(druid().name).toBe("Druid");
    expect(druid().defaultFormId).toBe("own-shape");
    expect(druid().combatRole).toBe("magic");
    expect(() => validateClass(structuredClone(druid()))).not.toThrow();
  });

  test("each form has exactly its skills in slots 0 to 6, slot 0 shared, in slot order", () => {
    for (const [form, ids] of Object.entries(BARS)) {
      const bar = druid().skills.filter((s) => skillInForm(s, form)).sort((a, b) => a.slot - b.slot);
      expect(bar.map((s) => s.id), form).toEqual(ids);
      expect(new Set(bar.map((s) => s.slot)).size, form).toBe(bar.length);
    }
    expect(druid().skills.filter((s) => s.slot === 0).map((s) => s.id)).toEqual(["thorn-lash"]);
    expect(druid().skills.filter((s) => s.slot === 6).map((s) => s.forms)).toEqual([["feral"]]);
  });

  test("every slot 1 to 6 skill has three ranks on its slot's schedule, rising in MP", () => {
    const schedule: Record<number, number[]> = { 1: [1, 7, 15], 2: [1, 7, 15], 3: [10, 25, 45], 4: [15, 40, 65], 5: [25, 50, 75], 6: [35, 70, 100] };
    for (const s of druid().skills.filter((x) => x.slot > 0)) {
      expect(s.ranks!.map((r) => r.rank), s.id).toEqual([1, 2, 3]);
      expect(s.ranks!.map((r) => r.unlockLevel), s.id).toEqual(schedule[s.slot]!);
      expect(s.ranks![2]!.mpCost, s.id).toBeGreaterThan(s.ranks![0]!.mpCost);
    }
  });

  test("a level 100 Druid lists exactly the bar of its form", () => {
    const hero = createCharacter("dru", "Druid", druid(), 100);
    const listed = () => skillEntries(hero).map((s) => s.id).sort((a, b) => getSkill(a).slot - getSkill(b).slot);
    expect(listed()).toEqual(BARS["own-shape"]!);
    wearShape(hero, "bear", []);
    expect(listed()).toEqual(BARS.bear!);
    wearOverlay(hero, "feral", 2, []);
    expect(listed()).toEqual(BARS.feral!);
    wearShape(hero, "lynx", []);
    expect(listed()).toEqual(BARS.lynx!);
  });

  test("every Change of Skin choice names a shape and the buff of its rank", () => {
    const family: Record<string, string> = { bear: "thick-hide", lynx: "light-feet", "own-shape": "clear-mind" };
    for (const rank of getSkill("change-of-skin").ranks!) {
      const effects = rank.effects!;
      expect(effects).toHaveLength(1);
      expect(effects[0]!.kind).toBe("shiftForm");
      const choices = effects[0]!.formChoices!;
      expect(choices).toHaveLength(3);
      for (const choice of choices) {
        const key = choice.formId;
        const buff = getStatusEffect(choice.buffStatusId);
        expect(statusFamilyOf(buff), key).toBe(family[key]!);
        expect(buff.rankLevel ?? 1, key).toBe(rank.rank);
        expect(choice.buffDurationTurns, key).toBe(2);
      }
      expect(choices.map((c) => c.formId).sort()).toEqual(["bear", "lynx", "own-shape"]);
    }
  });

  test("Feral Surge is a climax and Thorn Tempest an ultimate only Feral has", () => {
    const surge = getSkill("feral-surge");
    expect(surge.cooldownTurns).toBeGreaterThanOrEqual(6);
    expect(skillInForm(surge, "own-shape")).toBe(false);
    expect(skillInForm(surge, "feral")).toBe(false);
    expect(skillInForm(surge, "bear") && skillInForm(surge, "lynx")).toBe(true);
    const tempest = getSkill("thorn-tempest");
    expect(tempest.isUltimate).toBe(true);
    for (const form of ["own-shape", "bear", "lynx"]) expect(skillInForm(tempest, form), form).toBe(false);
    expect(skillInForm(tempest, "feral")).toBe(true);
    expect(druid().skills.filter((s) => s.isUltimate).map((s) => s.id)).toEqual(["thorn-tempest"]);
  });

  describe("in a fight", () => {
    withoutDamageRolls();

    test("a shifted form has no turn limit and stays until the next shift", () => {
      const s = scene();
      s.shift("bear");
      for (let turn = 0; turn < 20; turn++) s.round();
      expect(wears(s.druid, "bear")).toBe(true);
      s.wait();
      s.shift("lynx");
      expect(wears(s.druid, "bear")).toBe(false);
      expect(wears(s.druid, "lynx")).toBe(true);
      clearCombatResources(s.ctx);
      expect(wears(s.druid, "lynx")).toBe(false);
    });

    test("healing to full HP as Bear keeps the Druid full after returning to its own shape", () => {
      const s = scene();
      s.druid.hp = 2;
      s.shift("bear");
      resolveSkillEffect({ kind: "heal", amount: s.druid.maxHp }, s.druid, s.druid, { log: [] });
      expect(s.druid.hp).toBe(s.druid.maxHp);
      s.wait();
      s.shift("own-shape");
      expect(s.druid.hp).toBe(s.druid.maxHp);
    });

    test("returning from a severe HP reduction cannot create health", () => {
      const s = scene();
      const profile = getForm("lynx").statPercent;
      const previous = profile.maxHp;
      s.druid.maxHp = 100;
      s.druid.hp = 1;
      try {
        for (const percent of [40, 0]) {
          profile.maxHp = percent;
          s.shift("lynx");
          expect(s.druid.maxHp).toBeGreaterThan(0);
          expect(s.druid.hp).toBe(1);
          s.wait();
          s.shift("own-shape");
          expect(s.druid.maxHp).toBe(100);
          expect(s.druid.hp).toBe(1);
          s.wait();
        }
      } finally {
        profile.maxHp = previous;
      }
    });

    test("shifting to the Bear and back restores every stat and keeps the HP held", () => {
      const s = scene();
      const before = stats(s.druid);
      s.druid.hp = Math.floor(s.druid.maxHp / 2);
      const share = s.druid.hp / s.druid.maxHp;
      const hpBefore = s.druid.hp;
      s.shift("bear");
      expect(wears(s.druid, "bear")).toBe(true);
      expect(s.druid.maxHp).toBeGreaterThan(before[5]!);
      expect(Math.abs(s.druid.hp - Math.round(share * s.druid.maxHp))).toBeLessThanOrEqual(1);
      const bearHp = s.druid.hp;
      expect(bearHp).toBeGreaterThan(hpBefore);
      expect(s.druid.speed).toBeLessThan(before[2]!);
      s.wait();
      s.shift("own-shape");
      expect(wears(s.druid, "bear")).toBe(false);
      for (const id of ["clear-mind-iii"]) expireStatusEffect(s.druid, s.druid.activeStatusEffects.find((x) => x.statusEffectId === id)!, { log: [] });
      expect(stats(s.druid)).toEqual(before);
      expect(s.druid.hp).toBe(Math.min(bearHp, s.druid.maxHp));
    });

    test("Cave Roar then Feral Surge turns Terrified into Panic-Stricken, and Surge alone only Terrifies when status rolls succeed", () => {
      const s = scene();
      s.ctx.rng.chance = (probability) => probability > 0;
      s.shift("bear");
      s.wait();
      s.cast("cave-roar");
      for (const m of s.monsters) expect(s.has(m, "terrified")).toBe(true);
      s.cast("feral-surge");
      for (const m of s.monsters) {
        expect(s.has(m, "panic-stricken")).toBe(true);
        expect(s.has(m, "terrified")).toBe(false);
      }
      const fresh = scene();
      fresh.ctx.rng.chance = (probability) => probability > 0;
      fresh.shift("bear");
      fresh.wait();
      fresh.cast("feral-surge");
      for (const m of fresh.monsters) {
        expect(fresh.has(m, "terrified")).toBe(true);
        expect(fresh.has(m, "panic-stricken")).toBe(false);
      }
    });

    test("Trampling Charge adds its authored attack scaling for a Terrified target", () => {
      const s = scene();
      s.shift("bear");
      s.wait();
      const hit = getEffectiveSkill(getSkill("trampling-charge"), s.druid.level).effects![0]!;
      expect(hit.scalesWithStatusStacks!.statusEffectId).toBe("terrified");
      applyStatusEffectToActor(s.monsters[0]!, "terrified", 5, { log: [] });
      const bonusDamage = s.druid.attack * hit.scalesWithStatusStacks!.percentPerStack / 100;
      s.cast("trampling-charge");
      const plain = s.lost(s.monsters[1]!);
      expect(plain).toBeGreaterThan(0);
      expect(s.lost(s.monsters[2]!)).toBe(plain);
      expect(Math.abs(s.lost(s.monsters[0]!) - plain - bonusDamage)).toBeLessThanOrEqual(1);
    });

    test("Feral lasts the Druid's next two actions, then the Bear is back", () => {
      const s = scene();
      s.shift("bear");
      s.wait();
      s.cast("feral-surge");
      expect(wears(s.druid, "feral")).toBe(true);
      expect(skillEntries(s.druid).map((x) => x.id)).toEqual(BARS.feral!);
      s.cast("thorn-lash", [s.monsterRefs[0]!]);
      expect(wears(s.druid, "feral")).toBe(true);
      s.cast("thorn-tempest");
      expect(wears(s.druid, "feral")).toBe(false);
      expect(wears(s.druid, "bear")).toBe(true);
      expect(skillEntries(s.druid).map((x) => x.id).sort((a, b) => getSkill(a).slot - getSkill(b).slot)).toEqual(BARS.bear!);
      const refused = queueAction(s.combat, s.ref, "feral-surge", s.monsterRefs, s.ctx);
      expect(refused).not.toBeNull();
    });

    test("Thorn Tempest wounds, weakens and shields in one cast when status rolls succeed", () => {
      const s = scene();
      s.ctx.rng.chance = (probability) => probability > 0;
      s.shift("lynx");
      s.wait();
      s.cast("feral-surge");
      s.cast("thorn-tempest", [...s.monsterRefs, s.ref]);
      for (const m of s.monsters) {
        expect(s.lost(m)).toBeGreaterThan(0);
        for (const id of ["bleeding", "enfeebled", "weakened"]) expect(s.has(m, id), id).toBe(true);
      }
      expect(s.druid.activeStatusEffects.some((a) => a.shieldRemaining !== undefined && statusFamilyOf(getStatusEffect(a.statusEffectId)) === "thorn-mantle")).toBe(true);
    });

    test("Bark Ward shields every ally with the amount its data gives", () => {
      const s = scene();
      s.druid.magicPower = 100;
      const level = s.druid.level;
      const status = getStatusEffect("bark-ward-ii");
      const boost = passiveFormBonus(s.druid)!.healBoostPercent!;
      const expected = Math.round(Math.round(status.shield!.amount + (100 * status.shield!.percent) / 100) * (1 + boost / 100));
      expect(level).toBeGreaterThanOrEqual(40);
      s.cast("bark-ward", s.ctx.party.map((c) => ({ kind: "character" as const, id: c.id })));
      for (const c of s.ctx.party) {
        const ward = c.activeStatusEffects.find((a) => a.statusEffectId === "bark-ward-ii");
        expect(ward, c.classId).toBeDefined();
        expect(Math.abs(ward!.shieldRemaining! - expected), c.classId).toBeLessThanOrEqual(1);
      }
      const ally = s.ctx.party.find((c) => c.classId === "knight")!;
      const hp = ally.hp;
      const before = ally.activeStatusEffects.find((a) => a.statusEffectId === "bark-ward-ii")!.shieldRemaining!;
      resolveSkillEffect({ kind: "damage", amount: 10, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, s.monsters[0]!, ally, { log: [] });
      expect(ally.hp).toBe(hp);
      expect(ally.activeStatusEffects.find((a) => a.statusEffectId === "bark-ward-ii")!.shieldRemaining).toBe(before - 10);
    });
  });

  describe("Many Skins", () => {
    withoutDamageRolls();
    const ranks = () => druid().passiveSkill.ranks.filter((rank) => rank.rank > 0);
    const druidAt = (level: number) => createCharacter("dru", "Druid", druid(), level);

    test("Many Skins reads the authored bonus for the active form and level", () => {
      for (const rank of ranks()) {
        const hero = druidAt(rank.unlockLevel);
        expect(passiveFormBonus(hero)).toEqual(rank.formBonuses!.find((bonus) => bonus.formId === "own-shape"));
        for (const form of ["bear", "lynx"]) {
          wearShape(hero, form, []);
          expect(passiveFormBonus(hero)).toEqual(rank.formBonuses!.find((bonus) => bonus.formId === form));
        }
      }
    });

    test("the Bear's max HP uses its form profile and passive rank together", () => {
      for (const rank of ranks()) {
        const hero = druidAt(rank.unlockLevel);
        const own = hero.maxHp;
        const profile = getForm("bear").statPercent.maxHp;
        const bonus = rank.formBonuses!.find((form) => form.formId === "bear")!.maxHpPercent!;
        wearShape(hero, "bear", []);
        expect(hero.maxHp).toBe(Math.round(own * (profile + bonus) / 100));
      }
    });

    test("the own shape's heals use the passive rank bonus", () => {
      const healed = (level: number) => {
        const s = scene(level);
        s.druid.magicPower = 100;
        const ally = s.ctx.party.find((c) => c.classId === "knight")!;
        ally.hp = 1;
        ally.maxHp = 100000;
        s.cast("sap-of-the-old-root", [{ kind: "character", id: ally.id }]);
        return ally.hp - 1;
      };
      const level = getSkill("sap-of-the-old-root").ranks!.at(-1)!.unlockLevel;
      const effect = getEffectiveSkill(getSkill("sap-of-the-old-root"), level).effects!.find((entry) => entry.kind === "heal")!;
      const baseHeal = (effect.amount ?? 0) + (effect.offenseMultiplierPercent ?? 0);
      const bonus = passiveFormBonus(druidAt(level))!.healBoostPercent!;
      expect(healed(level)).toBe(Math.round(baseHeal * (1 + bonus / 100)));
    });

    test("the passive text names each form and its bonus at every rank", () => {
      const passive = druid().passiveSkill;
      for (const rank of ranks()) {
        const text = formatPassiveEffect(passive, rank);
        const [own, bear, lynx] = ["own-shape", "bear", "lynx"].map((f) => rank.formBonuses!.find((b) => b.formId === f)!);
        expect(text, `rank ${rank.rank}`).toContain(`Own shape — healing and shields +${own!.healBoostPercent}%`);
        expect(text, `rank ${rank.rank}`).toContain(`Bear — max HP +${bear!.maxHpPercent}%`);
        expect(text, `rank ${rank.rank}`).toContain(`Lynx — crit chance +${lynx!.critChancePercent}%`);
      }
    });
  });

  test("the Bard's Ode gives a Druid the buff of its current form's role", () => {
    const given = (form: string) => {
      const s = scene();
      wearShape(s.druid, form, []);
      const bard = s.ctx.party.find((c) => c.classId === "bard")!;
      const ode = getEffectiveSkill(getSkill("ode-to-the-unbroken"), bard.level);
      applySkillEffects(ode, bard, [s.druid], s.combat, s.ctx, s.combat.log);
      return ["odes-ward", "odes-edge", "odes-fire"].filter((id) => s.has(s.druid, id));
    };
    expect(given("bear")).toEqual(["odes-ward"]);
    expect(given("lynx")).toEqual(["odes-edge"]);
    expect(given("own-shape")).toEqual(["odes-fire"]);
  });
});

describe("Many Skins while Feral", () => {
  const dress = (animal: string) => {
    const druid = createCharacter("druid-feral", "Druid", getClass("druid"), 50);
    wearShape(druid, animal, []);
    return druid;
  };

  test("Feral on top of the Lynx keeps the Lynx's bonus, and on top of the Bear the Bear's", () => {
    const lynx = dress("lynx");
    expect(passiveFormBonus(lynx)?.formId).toBe("lynx");
    wearOverlay(lynx, "feral", 2, []);
    expect(passiveFormBonus(lynx)?.formId).toBe("lynx");
    const bear = dress("bear");
    wearOverlay(bear, "feral", 2, []);
    expect(passiveFormBonus(bear)?.formId).toBe("bear");
  });

  test("outside a fight the own shape's bonus applies, and when Feral ends the animal's bonus is the one left", () => {
    const druid = createCharacter("druid-own", "Druid", getClass("druid"), 50);
    expect(passiveFormBonus(druid)?.formId).toBe("own-shape");
    wearShape(druid, "lynx", []);
    wearOverlay(druid, "feral", 2, []);
    removeOverlay(druid, []);
    expect(passiveFormBonus(druid)?.formId).toBe("lynx");
  });
});
