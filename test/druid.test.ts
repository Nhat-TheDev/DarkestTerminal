import { describe, expect, test } from "bun:test";
import sprites from "../data/sprites.json";
import { getClass, getEffectiveSkill, getSkill, passiveFormBonus, skillInForm, validateClass } from "../src/data/classes";
import { STATUS_EFFECTS, formatStatusEffectMechanics, getStatusEffect, statusFamilyOf } from "../src/data/statusEffects";
import { applySkillEffects, clearCombatResources, queueAction, resolveRound, startCombat } from "../src/engine/combat";
import { createCharacter } from "../src/engine/party";
import { rollHits, applyStatusEffectToActor, expireStatusEffect, resolveSkillEffect, specialStatusSnapshot, tickSpecialEffects } from "../src/engine/resolver";
import { skillEntries } from "../src/ui/state";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import type { Character, CombatantRef, Monster, StatusEffectDefinition } from "../src/types";
import { makeCtx, spawnInto, withoutDamageRolls } from "./helpers";

const FORMS = ["bear", "lynx", "feral"];
const BUFF_FAMILIES = ["clear-mind", "thick-hide", "light-feet", "stalkers-poise"];
const SHIELD_FAMILIES = ["bark-ward", "thorn-mantle"];
const family = (base: string) => STATUS_EFFECTS.filter((s) => statusFamilyOf(s) === base).sort((a, b) => (a.rankLevel ?? 1) - (b.rankLevel ?? 1));
const statDelta = (def: StatusEffectDefinition, stat: string) => def.perTurnEffects.find((e) => e.combatStat === stat);

describe("the Druid's statuses", () => {
  test("every form status ends with combat and shows a sprite that exists in the forms set", () => {
    const forms = STATUS_EFFECTS.filter((s) => s.formId !== undefined);
    expect(forms.length).toBeGreaterThanOrEqual(FORMS.length);
    for (const def of forms) {
      expect(def.endsWithCombat, def.id).toBe(true);
      expect(Object.hasOwn(sprites.forms, def.spriteId ?? ""), def.id).toBe(true);
    }
  });

  test("the Bear, Lynx and Feral statuses carry their own id as form id and sprite", () => {
    for (const id of FORMS) {
      expect(getStatusEffect(id).formId).toBe(id);
      expect(getStatusEffect(id).spriteId).toBe(id);
    }
  });

  test("the Bear trades speed for max HP and the Lynx trades defense for speed", () => {
    const bear = getStatusEffect("bear").statProfile!.percent!;
    expect(bear.maxHp).toBeGreaterThan(100);
    expect(bear.speed).toBeLessThan(100);
    const lynx = getStatusEffect("lynx").statProfile!.percent!;
    expect(lynx.speed).toBeGreaterThan(100);
    expect(lynx.defense).toBeLessThan(100);
  });

  test("Feral keeps the animal's strike, role and range, and raises attack, defense and speed", () => {
    const feral = getStatusEffect("feral");
    expect(feral.statProfile).toBeUndefined();
    expect(feral.basicAttackOverride).toBeUndefined();
    expect(feral.combatRole).toBeUndefined();
    expect(feral.attackRange).toBeUndefined();
    for (const stat of ["attack", "defense", "speed"]) expect(statDelta(feral, stat)!.amount).toBeGreaterThan(0);
    expect(feral.tickCategory).toBe("special");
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
    expect(rollHits(rat, roll)).toBe(true);
    applyStatusEffectToActor(rat, "terrified", 3, { log: [] });
    expect(rollHits(rat, roll)).toBe(false);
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

  test("the buff families and Feral count down on the bearer's own actions", () => {
    for (const id of [...BUFF_FAMILIES.flatMap((b) => family(b).map((s) => s.id)), "feral"]) expect(getStatusEffect(id).tickCategory, id).toBe("special");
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

    test("a stat profile lists its shares in a fixed order, then its conversions", () => {
      expect(formatStatusEffectMechanics(getStatusEffect("bear"))).toContain("reshapes stats: max HP 120%, attack 110%, defense 100%, magic power 30%, speed 60%, aggro 180%");
    });

    test("a combat role is named for role buffs", () => {
      expect(formatStatusEffectMechanics(getStatusEffect("bear"))).toContain("counts as the guard role for role buffs");
      expect(formatStatusEffectMechanics(getStatusEffect("lynx"))).toContain("counts as the attack role for role buffs");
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
  const cast = (skillId: string, targets: CombatantRef[] = monsterRefs, options?: { formStatusId?: string | null }) => {
    expect(queueAction(combat, ref, skillId, targets, ctx, options), skillId).toBeNull();
    round();
  };
  const shift = (form: string | null) => cast("change-of-skin", [ref], { formStatusId: form });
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
    applyStatusEffectToActor(hero, "bear", null, { log: [] });
    expect(listed()).toEqual(BARS.bear!);
    applyStatusEffectToActor(hero, "feral", 2, { log: [] });
    expect(listed()).toEqual(BARS.feral!);
    for (const id of ["feral", "bear"]) expireStatusEffect(hero, hero.activeStatusEffects.find((x) => x.statusEffectId === id)!, { log: [] });
    applyStatusEffectToActor(hero, "lynx", null, { log: [] });
    expect(listed()).toEqual(BARS.lynx!);
  });

  test("every Change of Skin choice names a form status and the buff of its rank", () => {
    const family: Record<string, string> = { bear: "thick-hide", lynx: "light-feet", own: "clear-mind" };
    for (const rank of getSkill("change-of-skin").ranks!) {
      const effects = rank.effects!;
      expect(effects).toHaveLength(1);
      expect(effects[0]!.kind).toBe("shiftForm");
      const choices = effects[0]!.formChoices!;
      expect(choices).toHaveLength(3);
      for (const choice of choices) {
        const key = choice.formStatusId ?? "own";
        if (choice.formStatusId) expect(getStatusEffect(choice.formStatusId).formId, key).toBe(choice.formStatusId);
        const buff = getStatusEffect(choice.buffStatusId);
        expect(statusFamilyOf(buff), key).toBe(family[key]!);
        expect(buff.rankLevel ?? 1, key).toBe(rank.rank);
        expect(choice.buffDurationTurns, key).toBe(2);
      }
      expect(choices.filter((c) => c.formStatusId === undefined)).toHaveLength(1);
      expect(choices.map((c) => c.formStatusId).filter(Boolean).sort()).toEqual(["bear", "lynx"]);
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
      for (let turn = 0; turn < 120; turn++) tickSpecialEffects(s.druid, specialStatusSnapshot(s.druid), { log: [] });
      const form = s.druid.activeStatusEffects.find((status) => status.statusEffectId === "bear");
      expect(form).toBeDefined();
      expect(form?.turnsRemaining).toBeUndefined();
      s.wait();
      s.shift("lynx");
      expect(s.has(s.druid, "bear")).toBe(false);
      expect(s.has(s.druid, "lynx")).toBe(true);
      clearCombatResources(s.ctx);
      expect(s.has(s.druid, "lynx")).toBe(false);
    });

    test("healing to full HP as Bear keeps the Druid full after returning to its own shape", () => {
      const s = scene();
      s.druid.hp = 2;
      s.shift("bear");
      resolveSkillEffect({ kind: "heal", amount: s.druid.maxHp }, s.druid, s.druid, { log: [] });
      expect(s.druid.hp).toBe(s.druid.maxHp);
      s.wait();
      s.shift(null);
      expect(s.druid.hp).toBe(s.druid.maxHp);
    });

    test("returning from a severe HP reduction cannot create health", () => {
      const s = scene();
      const profile = getStatusEffect("lynx").statProfile!.percent!;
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
          s.shift(null);
          expect(s.druid.maxHp).toBe(100);
          expect(s.druid.hp).toBe(1);
          s.wait();
        }
      } finally {
        profile.maxHp = previous;
      }
    });

    test("shifting to the Bear and back restores every stat and the share of HP", () => {
      const s = scene();
      const before = stats(s.druid);
      s.druid.hp = Math.floor(s.druid.maxHp / 2);
      const share = s.druid.hp / s.druid.maxHp;
      const hpBefore = s.druid.hp;
      s.shift("bear");
      expect(s.has(s.druid, "bear")).toBe(true);
      expect(s.druid.maxHp).toBeGreaterThan(before[5]!);
      expect(Math.abs(s.druid.hp - Math.round(share * s.druid.maxHp))).toBeLessThanOrEqual(1);
      expect(s.druid.speed).toBeLessThan(before[2]!);
      s.wait();
      s.shift(null);
      expect(s.has(s.druid, "bear")).toBe(false);
      for (const id of ["clear-mind-iii"]) expireStatusEffect(s.druid, s.druid.activeStatusEffects.find((x) => x.statusEffectId === id)!, { log: [] });
      expect(stats(s.druid)).toEqual(before);
      expect(Math.abs(s.druid.hp - hpBefore)).toBeLessThanOrEqual(1);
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
      expect(s.has(s.druid, "feral")).toBe(true);
      expect(skillEntries(s.druid).map((x) => x.id)).toEqual(BARS.feral!);
      s.cast("thorn-lash", [s.monsterRefs[0]!]);
      expect(s.has(s.druid, "feral")).toBe(true);
      s.cast("thorn-tempest");
      expect(s.has(s.druid, "feral")).toBe(false);
      expect(s.has(s.druid, "bear")).toBe(true);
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
    const ranks = () => druid().passiveSkill.ranks;
    const druidAt = (level: number) => createCharacter("dru", "Druid", druid(), level);

    test("Many Skins reads the authored bonus for the active form and level", () => {
      for (const rank of ranks()) {
        const hero = druidAt(rank.unlockLevel);
        expect(passiveFormBonus(hero)).toEqual(rank.formBonuses!.find((bonus) => bonus.formId === "own-shape"));
        for (const form of ["bear", "lynx"]) {
          applyStatusEffectToActor(hero, form, null, { log: [] });
          expect(passiveFormBonus(hero)).toEqual(rank.formBonuses!.find((bonus) => bonus.formId === form));
          expireStatusEffect(hero, hero.activeStatusEffects.find((status) => status.statusEffectId === form)!, { log: [] });
        }
      }
    });

    test("the Bear's max HP uses its form profile and passive rank together", () => {
      for (const rank of ranks()) {
        const hero = druidAt(rank.unlockLevel);
        const own = hero.maxHp;
        const profile = getStatusEffect("bear").statProfile!.percent!.maxHp!;
        const bonus = rank.formBonuses!.find((form) => form.formId === "bear")!.maxHpPercent!;
        applyStatusEffectToActor(hero, "bear", null, { log: [] });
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
      for (const rank of passive.ranks) {
        const text = formatPassiveEffect(passive, rank);
        const [own, bear, lynx] = ["own-shape", "bear", "lynx"].map((f) => rank.formBonuses!.find((b) => b.formId === f)!);
        expect(text, `rank ${rank.rank}`).toContain(`Own shape — healing and shields +${own!.healBoostPercent}%`);
        expect(text, `rank ${rank.rank}`).toContain(`Bear — max HP +${bear!.maxHpPercent}%`);
        expect(text, `rank ${rank.rank}`).toContain(`Lynx — crit chance +${lynx!.critChancePercent}%`);
      }
    });
  });

  test("the Bard's Ode gives a Druid the buff of its current form's role", () => {
    const given = (form: string | null) => {
      const s = scene();
      if (form) applyStatusEffectToActor(s.druid, form, 99, { log: [] });
      const bard = s.ctx.party.find((c) => c.classId === "bard")!;
      const ode = getEffectiveSkill(getSkill("ode-to-the-unbroken"), bard.level);
      applySkillEffects(ode, bard, [s.druid], s.combat, s.ctx, s.combat.log);
      return ["odes-ward", "odes-edge", "odes-fire"].filter((id) => s.has(s.druid, id));
    };
    expect(given("bear")).toEqual(["odes-ward"]);
    expect(given("lynx")).toEqual(["odes-edge"]);
    expect(given(null)).toEqual(["odes-fire"]);
  });
});

describe("Many Skins while Feral", () => {
  const dress = (animal: string) => {
    const druid = createCharacter("druid-feral", "Druid", getClass("druid"), 50);
    applyStatusEffectToActor(druid, animal, 99, { log: [] });
    return druid;
  };

  test("Feral on top of the Lynx keeps the Lynx's bonus, and on top of the Bear the Bear's", () => {
    const lynx = dress("lynx");
    expect(passiveFormBonus(lynx)?.formId).toBe("lynx");
    applyStatusEffectToActor(lynx, "feral", 2, { log: [] });
    expect(passiveFormBonus(lynx)?.formId).toBe("lynx");
    const bear = dress("bear");
    applyStatusEffectToActor(bear, "feral", 2, { log: [] });
    expect(passiveFormBonus(bear)?.formId).toBe("bear");
  });

  test("with no form status the own shape's bonus applies, and when Feral ends the animal's bonus is the one left", () => {
    const druid = createCharacter("druid-own", "Druid", getClass("druid"), 50);
    expect(passiveFormBonus(druid)?.formId).toBe("own-shape");
    applyStatusEffectToActor(druid, "lynx", null, { log: [] });
    applyStatusEffectToActor(druid, "feral", 2, { log: [] });
    expireStatusEffect(druid, druid.activeStatusEffects.find((s) => s.statusEffectId === "feral")!, { log: [] });
    expect(passiveFormBonus(druid)?.formId).toBe("lynx");
  });
});
