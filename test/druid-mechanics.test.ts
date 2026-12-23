import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CLASSES, activeFormId, effectiveCombatRole, getClass, getSkill, passiveFormBonus, skillInForm, validateClass } from "../src/data/classes";
import { FORMS, activeSpriteId, getForm, validateForm } from "../src/data/forms";
import { leaveForm, removeOverlay, tickOverlay, wearOverlay, wearShape } from "../src/engine/forms";
import { effectiveAttackRange } from "../src/engine/monsterAI";
import { STATUS_EFFECTS, validateStatusEffect, getStatusEffect } from "../src/data/statusEffects";
import { applySkillEffects, queueAction, resolveRound, spawnAdditionalSummon, startCombat, withBasicAttackOverride } from "../src/engine/combat";
import { recomputeCharacterStats } from "../src/engine/party";
import { migrateMonsters } from "../src/engine/migration";
import { applyStatusEffectToActor, expireStatusEffect, resolveSkillEffect, tickDotEffects, tickStatModEffects } from "../src/engine/resolver";
import { Game } from "../src/engine/game";
import { SLOT_IDS, clearSlot, gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { BALANCE } from "../src/data/balanceConfig";
import { skillEntries } from "../src/ui/state";
import { getAbility } from "../src/data/abilities";
import { spawnMonster } from "../src/data/monsters";
import { makeCtx, pickAnyAction, spawnInto, withoutDamageRolls, pinData } from "./helpers";
import { livingCharacterRefs } from "../src/engine/combat";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import type { Character, CharacterClass, FormDefinition, PassiveRankDefinition, SkillDefinition, StatusEffectDefinition } from "../src/types";

pinData(
  [getAbility("thornhide"), { effects: { 0: { percent: 15 } } }],
  [BALANCE.floorGeneration, { crossMergeChance: 0.35, eventRoomWeight: 0.25 }],
  [getClass("mage"), { baseDefense: 5 }],
  [getForm("own-shape"), { statPercent: { maxHp: 100 } }],
  [getForm("on-foot"), { statPercent: { maxHp: 100 } }],
  [getStatusEffect("riposte"), { reflectDamagePercent: 40 }],
  [getStatusEffect("engaged"), { counterAttack: { maxCounters: 2 } }],
  [getStatusEffect("defiance"), { debuffsAttackerOnHit: { durationTurns: 2 } }],
  [getStatusEffect("martyrs-grace"), { healOnHitPercent: 90 }],
);

const status = (id: string): StatusEffectDefinition => ({ id, name: id, description: "", perTurnEffects: [], endsWithCombat: true });
const form = (id: string, statPercent: Partial<FormDefinition["statPercent"]> = {}, over: Partial<FormDefinition> = {}): FormDefinition => ({
  id,
  name: id,
  description: "",
  kind: "shape",
  statPercent: { maxHp: 100, attack: 100, defense: 100, magicPower: 100, speed: 100, aggro: 100, ...statPercent },
  combatRole: null,
  attackRange: null,
  basicAttack: null,
  spriteId: null,
  targetPull: 0,
  countdown: over.kind === "overlay" ? "ownTurn" : null,
  ...over,
});
const skill = (id: string, slot: number, over: Partial<SkillDefinition> = {}): SkillDefinition =>
  ({ id, name: id, description: "x", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 1 }], slot, unlockLevel: 1, ...over }) as SkillDefinition;

const remove = (actor: { activeStatusEffects: { statusEffectId: string }[] }, id: string) => {
  actor.activeStatusEffects = actor.activeStatusEffects.filter((s) => s.statusEffectId !== id) as never;
};

const formCount = FORMS.length;
beforeAll(() => {
  FORMS.push(form("fx-own"), form("fx-bear"), form("fx-lynx"), form("fx-over", {}, { kind: "overlay" }));
});
afterAll(() => {
  FORMS.length = formCount;
});

describe("active form", () => {
  function withForms(body: (hero: ReturnType<typeof makeCtx>["ctx"]["party"][number]) => void) {
    const { ctx } = makeCtx();
    const hero = ctx.party[0]!;
    const cls = getClass(hero.classId);
    cls.defaultFormId = "fx-own";
    try {
      body(hero);
    } finally {
      delete cls.defaultFormId;
    }
  }
  test("outside a fight the class default is active", () => {
    withForms((hero) => expect(activeFormId(hero)).toBe("fx-own"));
  });

  test("a class without a default form has no active form", () => {
    const { ctx } = makeCtx();
    expect(activeFormId(ctx.party[0]!)).toBeUndefined();
  });

  test("a worn shape replaces the default, and an overlay is active until it comes off", () => {
    withForms((hero) => {
      wearShape(hero, "fx-bear", []);
      expect(activeFormId(hero)).toBe("fx-bear");
      wearOverlay(hero, "fx-over", 2, []);
      expect(activeFormId(hero)).toBe("fx-over");
      removeOverlay(hero, []);
      expect(activeFormId(hero)).toBe("fx-bear");
      leaveForm(hero, []);
      expect(activeFormId(hero)).toBe("fx-own");
    });
  });

  test("a combat starts every class with forms in its default shape, and a class without forms in none", () => {
    withForms((hero) => {
      const { ctx } = makeCtx();
      ctx.party[0] = hero;
      startCombat("r1", [spawnInto(ctx, "dungeon-rat").id], ctx, false);
      expect(hero.form?.shape.formId).toBe("fx-own");
      expect(ctx.party.filter((c) => !getClass(c.classId).defaultFormId).every((c) => c.form === undefined)).toBe(true);
    });
  });

  test("an overlay needs a shape beneath it", () => {
    withForms((hero) => {
      wearOverlay(hero, "fx-over", 2, []);
      expect(hero.form).toBeUndefined();
    });
  });

  test("skillInForm: no forms means every form, otherwise only the listed ones", () => {
    expect(skillInForm({}, undefined)).toBe(true);
    expect(skillInForm({}, "fx-bear")).toBe(true);
    expect(skillInForm({ forms: ["fx-bear"] }, "fx-bear")).toBe(true);
    expect(skillInForm({ forms: ["fx-bear"] }, "fx-lynx")).toBe(false);
    expect(skillInForm({ forms: ["fx-bear"] }, undefined)).toBe(false);
  });
});

describe("the skill bar follows the form", () => {
  const ownOnly = skill("fx-own-only", 1, { forms: ["fx-own"], cooldownTurns: 3 });
  const bearOnly = skill("fx-bear-only", 1, { forms: ["fx-bear"] });
  const anyForm = skill("fx-any-form", 2);

  function setup() {
    const { ctx } = makeCtx();
    const hero = ctx.party[0]!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    rat.attack = 0;
    rat.speed = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const cls = getClass(hero.classId);
    cls.defaultFormId = "fx-own";
    cls.skills.push(ownOnly, bearOnly, anyForm);
    hero.unlockedSkillIds.push(ownOnly.id, bearOnly.id, anyForm.id);
    hero.hp = hero.maxHp = 1e6;
    const restore = () => {
      delete cls.defaultFormId;
      for (const s of [ownOnly, bearOnly, anyForm]) cls.skills.splice(cls.skills.indexOf(s), 1);
    };
    return { ctx, hero, rat, combat, restore, target: [{ kind: "monster" as const, id: rat.id }], me: { kind: "character" as const, id: hero.id } };
  }

  test("a skill outside the active form is refused, and queues in its own form", () => {
    const { ctx, hero, combat, restore, target, me } = setup();
    try {
      expect(queueAction(combat, me, bearOnly.id, target, ctx)).toEqual({ reason: "This skill belongs to another shape." });
      expect(queueAction(combat, me, ownOnly.id, target, ctx)).toBeNull();
      combat.queuedActions.length = 0;
      wearShape(hero, "fx-bear", []);
      expect(queueAction(combat, me, ownOnly.id, target, ctx)).toEqual({ reason: "This skill belongs to another shape." });
      expect(queueAction(combat, me, bearOnly.id, target, ctx)).toBeNull();
    } finally {
      restore();
    }
  });

  test("a skill with no forms queues in every form", () => {
    const { ctx, hero, combat, restore, target, me } = setup();
    try {
      expect(queueAction(combat, me, anyForm.id, target, ctx)).toBeNull();
      combat.queuedActions.length = 0;
      wearShape(hero, "fx-bear", []);
      expect(queueAction(combat, me, anyForm.id, target, ctx)).toBeNull();
    } finally {
      restore();
    }
  });

  test("skillEntries lists only the active form's skills", () => {
    const { hero, restore } = setup();
    try {
      const ids = () => skillEntries(hero).map((s) => s.id).filter((id) => id.startsWith("fx-"));
      expect(ids()).toEqual(["fx-own-only", "fx-any-form"]);
      wearShape(hero, "fx-bear", []);
      expect(ids()).toEqual(["fx-bear-only", "fx-any-form"]);
      expect(skillEntries(hero).some((s) => s.slot === 0)).toBe(true);
    } finally {
      restore();
    }
  });

  test("a cooldown keeps counting down while its skill is hidden", () => {
    const { ctx, hero, combat, restore, target, me } = setup();
    try {
      hero.cooldownsRemaining[ownOnly.id] = 3;
      wearShape(hero, "fx-bear", []);
      resolveRound(combat, ctx);
      expect(hero.cooldownsRemaining[ownOnly.id]).toBe(2);
      resolveRound(combat, ctx);
      resolveRound(combat, ctx);
      expect(hero.cooldownsRemaining[ownOnly.id]).toBe(0);
      leaveForm(hero, []);
      expect(queueAction(combat, me, ownOnly.id, target, ctx)).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("class validation for forms", () => {
  const clone = (): CharacterClass => structuredClone(getClass("knight"));
  const ranked = (id: string, slot: number, forms: string[] | undefined, rankLevels: number[]): SkillDefinition => {
    const base = skill(id, slot, { ...(forms ? { forms } : {}) });
    return { ...base, unlockLevel: rankLevels[0]!, ranks: rankLevels.map((unlockLevel, i) => ({ rank: (i + 1) as 1 | 2 | 3, unlockLevel, mpCost: 0, effects: base.effects })) } as SkillDefinition;
  };
  /** The knight with slot 1 split into an own-shape and a bear skill, so it is a valid forms class. */
  const formsClass = (): CharacterClass => {
    const cls = clone();
    cls.defaultFormId = "fx-own";
    cls.skills[1] = ranked("fx-s1-own", 1, ["fx-own"], [1, 7, 15]);
    cls.skills.push(ranked("fx-s1-bear", 1, ["fx-bear"], [1, 7, 15]));
    return cls;
  };

  test("a valid forms class passes, with 8 skills", () => {
    const cls = formsClass();
    expect(cls.skills).toHaveLength(8);
    expect(() => validateClass(cls)).not.toThrow();
  });

  test("a skill with no forms fills its slot in every form", () => {
    const cls = formsClass();
    cls.skills.pop();
    cls.skills[1] = ranked("fx-s1-all", 1, undefined, [1, 7, 15]);
    cls.skills[2]!.forms = ["fx-own"];
    expect(() => validateClass(cls)).not.toThrow();
  });

  test("a class without forms keeps the exactly-7-skills rule", () => {
    expect(() => validateClass(clone())).not.toThrow();
    const eight = clone();
    eight.skills.push(structuredClone(eight.skills[1]!));
    expect(() => validateClass(eight)).toThrow(/must have exactly 7 skills/);
    const six = clone();
    six.skills.pop();
    expect(() => validateClass(six)).toThrow(/must have exactly 7 skills/);
  });

  test("an unknown form throws, as does a default form that is not a shape", () => {
    const cls = formsClass();
    cls.skills[1]!.forms = ["no-such-form"];
    expect(() => validateClass(cls)).toThrow(/unknown form "no-such-form"/);
    for (const bad of [undefined, "no-such-form", "fx-over"]) expect(() => validateClass({ ...formsClass(), defaultFormId: bad })).toThrow(/"defaultFormId" that is a shape/);
  });

  test("a default form that is not a shape throws even when no skill names a form", () => {
    expect(() => validateClass({ ...clone(), defaultFormId: "fx-over" })).toThrow(/"defaultFormId" that is a shape/);
    expect(() => validateClass({ ...clone(), defaultFormId: "fx-own" })).not.toThrow();
  });

  test("a slot outside 0..6 throws", () => {
    const cls = formsClass();
    cls.skills[2]!.slot = 7 as never;
    expect(() => validateClass(cls)).toThrow(/needs a slot from 0 to 6/);
  });

  test("two skills in one slot in the same form throw", () => {
    const cls = formsClass();
    cls.skills[7]!.forms = ["fx-own"];
    expect(() => validateClass(cls)).toThrow(/two skills in slot 1 in form "fx-own"/);
  });

  test("a skill with no forms collides with a form skill in its slot", () => {
    const cls = formsClass();
    cls.skills[1]!.forms = undefined;
    expect(() => validateClass(cls)).toThrow(/two skills in slot 1/);
  });

  test("slot 0 must be one skill that declares no forms", () => {
    const withForms = formsClass();
    withForms.skills[0]!.forms = ["fx-own"];
    expect(() => validateClass(withForms)).toThrow(/exactly one slot 0 skill/);
    const two = formsClass();
    two.skills.push({ ...structuredClone(two.skills[0]!), id: "fx-second-strike" });
    expect(() => validateClass(two)).toThrow(/exactly one slot 0 skill/);
    const none = formsClass();
    none.skills.splice(0, 1);
    expect(() => validateClass(none)).toThrow(/exactly one slot 0 skill/);
  });

  test("skills sharing a slot must share their unlock level", () => {
    const cls = formsClass();
    cls.skills[7] = ranked("fx-s1-bear", 1, ["fx-bear"], [2, 7, 15]);
    expect(() => validateClass(cls)).toThrow(/share slot 1 and must share their unlockLevel/);
  });

  test("skills sharing a slot must share their rank schedule", () => {
    const cls = formsClass();
    cls.skills[7] = ranked("fx-s1-bear", 1, ["fx-bear"], [1, 8, 15]);
    expect(() => validateClass(cls)).toThrow(/share slot 1 and must share their unlockLevel/);
  });

  test("each non-Druid class offers slots 0–6 exactly once in every form", () => {
    for (const cls of CLASSES) {
      if (cls.id === "druid") continue;
      const forms = new Set([cls.defaultFormId, ...cls.skills.flatMap((skill) => skill.forms ?? [])]);
      for (const form of forms) {
        const slots = cls.skills.filter((skill) => skillInForm(skill, form)).map((skill) => skill.slot).sort();
        expect(slots).toEqual([0, 1, 2, 3, 4, 5, 6]);
      }
    }
  });
});

describe("form stats", () => {
  const ALL = { attack: 150, defense: 50, speed: 200, magicPower: 0, aggro: 300, maxHp: 200 };
  let count = 0;
  let statuses = 0;
  beforeAll(() => {
    count = FORMS.length;
    statuses = STATUS_EFFECTS.length;
    FORMS.push(
      form("fx-p-atk", { attack: 150 }),
      form("fx-p-all", ALL),
      form("fx-p-hp", { maxHp: 200 }),
      form("fx-p-hp-half", { maxHp: 50 }),
      form("fx-p-hp-tiny", { maxHp: 1 }),
      form("fx-p-hp-most", { maxHp: 80 }),
      form("fx-p-over", { attack: 200 }, { kind: "overlay" })
    );
    STATUS_EFFECTS.push({ ...status("fx-buff-atk"), perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: 10 }] });
  });
  afterAll(() => {
    FORMS.length = count;
    STATUS_EFFECTS.length = statuses;
  });

  const hero = () => Object.assign(makeCtx().ctx.party[0]!, { attack: 40, defense: 20, speed: 10, magicPower: 10, aggro: 5, maxHp: 200, hp: 200 });
  type Hero = ReturnType<typeof hero>;
  const stats = (h: Hero) => [h.attack, h.defense, h.speed, h.magicPower, h.aggro, h.maxHp, h.hp];
  const wear = (h: Hero, id: string) => wearShape(h, id, []);
  const leave = (h: Hero) => leaveForm(h, []);

  test("every stat is set to its percent, and all return exactly", () => {
    const h = hero();
    wear(h, "fx-p-all");
    expect(stats(h)).toEqual([60, 10, 20, 0, 15, 400, 400]);
    expect(h.form!.shape.statAmounts).toEqual({ attack: 20, defense: -10, speed: 10, magicPower: -10, aggro: 10, maxHp: 200 });
    leave(h);
    expect(stats(h)).toEqual([40, 20, 10, 10, 5, 200, 200]);
    expect(h.form).toBeUndefined();
  });

  test("shifting straight from one shape to another measures from the character's own stats", () => {
    const h = hero();
    wear(h, "fx-p-all");
    wear(h, "fx-p-atk");
    expect(stats(h)).toEqual([60, 20, 10, 10, 5, 200, 200]);
  });

  test("a buff already on the bearer is not copied into a shape or an overlay", () => {
    const h = hero();
    applyStatusEffectToActor(h, "fx-buff-atk", 5, { log: [] });
    wear(h, "fx-p-atk");
    expect(h.attack).toBe(70);
    wearOverlay(h, "fx-p-over", 2, []);
    expect(h.form!.overlay!.statAmounts).toEqual({ attack: 60 });
    leave(h);
    expect(h.attack).toBe(50);
  });

  test("an overlay multiplies the stats of the shape beneath, and only its own share comes off", () => {
    const h = hero();
    wear(h, "fx-p-atk");
    wearOverlay(h, "fx-p-over", 2, []);
    expect(h.attack).toBe(120);
    wearOverlay(h, "fx-p-over", 2, []);
    expect(h.attack).toBe(120);
    removeOverlay(h, []);
    expect(h.attack).toBe(60);
  });

  test("an own-turn overlay counts down only after a turn it was worn for, not at the end of a round", () => {
    const h = hero();
    wear(h, "fx-p-atk");
    wearOverlay(h, "fx-p-over", 2, []);
    tickOverlay(h, "ownTurn", undefined, []);
    tickOverlay(h, "roundEnd", h.form!.overlay, []);
    expect(h.form!.overlay!.turnsRemaining).toBe(2);
    tickOverlay(h, "ownTurn", h.form!.overlay, []);
    tickOverlay(h, "ownTurn", h.form!.overlay, []);
    expect(h.form!.overlay).toBeUndefined();
    expect(h.attack).toBe(60);
  });

  test("HP keeps its share on the way in, and the HP held on leaving a form that raised max HP", () => {
    const h = hero();
    h.hp = 100;
    wear(h, "fx-p-hp");
    expect([h.maxHp, h.hp]).toEqual([400, 200]);
    leave(h);
    expect([h.maxHp, h.hp]).toEqual([200, 200]);
    Object.assign(h, { maxHp: 100, hp: 7 });
    wear(h, "fx-p-hp-most");
    expect([h.maxHp, h.hp]).toEqual([80, 6]);
    leave(h);
    expect([h.maxHp, h.hp]).toEqual([100, 7]);
  });

  test("a fallen bearer stays at 0 HP, and a living one keeps at least 1", () => {
    const fallen = hero();
    fallen.hp = 0;
    wear(fallen, "fx-p-hp");
    expect(fallen.hp).toBe(0);
    leave(fallen);
    expect(fallen.hp).toBe(0);
    const low = hero();
    low.hp = 1;
    wear(low, "fx-p-hp-tiny");
    expect([low.maxHp, low.hp]).toEqual([2, 1]);
    leave(low);
    expect([low.maxHp, low.hp]).toEqual([200, 1]);
    wear(low, "fx-p-hp-half");
    expect(low.hp).toBe(1);
  });

  test("a recompute keeps the form, also after a JSON round trip", () => {
    const h = hero();
    const unshaped = hero();
    wear(h, "fx-p-all");
    wearOverlay(h, "fx-p-over", 2, []);
    const amounts = structuredClone(h.form!);
    recomputeCharacterStats(h, 100, null);
    recomputeCharacterStats(unshaped, 100, null);
    expect(h.attack - unshaped.attack).toBe(amounts.shape.statAmounts.attack! + amounts.overlay!.statAmounts.attack!);
    expect(h.maxHp - unshaped.maxHp).toBe(amounts.shape.statAmounts.maxHp!);
    const loaded = JSON.parse(JSON.stringify(h)) as Hero;
    expect(loaded.form).toEqual(h.form);
    recomputeCharacterStats(loaded, 100, null);
    expect(stats(loaded)).toEqual(stats(h));
    leave(h);
    expect(h.attack).toBe(unshaped.attack);
  });
});

describe("what a form lends its wearer", () => {
  let count = 0;
  let statuses = 0;
  const strike = { name: "Maul", amount: 3, offenseMultiplierPercent: 90, damageType: "physical" as const, isMagic: false, grantsRankTokens: true, upgrade: null };
  beforeAll(() => {
    count = FORMS.length;
    statuses = STATUS_EFFECTS.length;
    FORMS.push(form("fx-r-guard", {}, { combatRole: "guard", attackRange: "melee", basicAttack: strike, spriteId: "bear" }), form("fx-r-over", {}, { kind: "overlay", combatRole: "magic" }));
    STATUS_EFFECTS.push(...["fx-r-a", "fx-r-m", "fx-r-g"].map(status), { ...status("fx-r-strike"), basicAttackOverride: { name: "Wrench", amount: 1, offenseMultiplierPercent: 10 } });
  });
  afterAll(() => {
    FORMS.length = count;
    STATUS_EFFECTS.length = statuses;
  });

  test("the combat role comes from the overlay, then the shape, then the class", () => {
    const h = makeCtx().ctx.party.find((c) => getClass(c.classId).combatRole === "attack")!;
    expect(effectiveCombatRole(h)).toBe("attack");
    wearShape(h, "fx-bear", []);
    expect(effectiveCombatRole(h)).toBe("attack");
    wearShape(h, "fx-r-guard", []);
    expect(effectiveCombatRole(h)).toBe("guard");
    wearOverlay(h, "fx-over", 2, []);
    expect(effectiveCombatRole(h)).toBe("guard");
    wearOverlay(h, "fx-r-over", 2, []);
    expect(effectiveCombatRole(h)).toBe("magic");
  });

  test("the strike of a form gives way to a status that sets its own; range and sprite stay the form's", () => {
    const mage = makeCtx().ctx.party.find((c) => c.classId === "mage")!;
    const basic = getClass("mage").skills.find((s) => s.slot === 0)!;
    const shown = () => [withBasicAttackOverride(basic, mage).name, effectiveAttackRange(mage), activeSpriteId(mage)];
    expect(shown()).toEqual([basic.name, "ranged", undefined]);
    wearShape(mage, "fx-r-guard", []);
    wearOverlay(mage, "fx-over", 2, []);
    expect(shown()).toEqual(["Maul", "melee", "bear"]);
    applyStatusEffectToActor(mage, "fx-r-strike", 5, { log: [] });
    expect(shown()).toEqual(["Wrench", "melee", "bear"]);
  });

  test("statusByTargetRole picks the variant of the form's role", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const target = ctx.party.find((c) => getClass(c.classId).combatRole === "attack")!;
    const roleBuff = { ...getSkill("lay-on-hands"), effects: [{ kind: "applyStatusEffect", durationTurns: 2, statusByTargetRole: { attack: "fx-r-a", magic: "fx-r-m", guard: "fx-r-g" } }] } as SkillDefinition;
    const landed = () => target.activeStatusEffects.map((s) => s.statusEffectId).filter((id) => ["fx-r-a", "fx-r-m", "fx-r-g"].includes(id));
    applySkillEffects(roleBuff, ctx.party[0]!, [target], combat, ctx, combat.log);
    expect(landed()).toEqual(["fx-r-a"]);
    target.activeStatusEffects = [];
    wearShape(target, "fx-r-guard", []);
    applySkillEffects(roleBuff, ctx.party[0]!, [target], combat, ctx, combat.log);
    expect(landed()).toEqual(["fx-r-g"]);
  });
});

describe("form validation", () => {
  const ok = form("fx-v");
  test("a form that declares every field passes, and one missing any field is refused", () => {
    expect(() => validateForm(ok)).not.toThrow();
    for (const field of Object.keys(ok)) {
      const partial: Record<string, unknown> = { ...ok };
      delete partial[field];
      expect(() => validateForm(partial as never), field).toThrow(new RegExp(`needs a "${field}"`));
    }
  });
  test("an unknown field is refused", () => {
    expect(() => validateForm({ ...ok, perTurnEffects: [] } as never)).toThrow(/unknown field "perTurnEffects"/);
  });
  test("every stat needs a percent from 0 up, and no other stat is taken", () => {
    for (const attack of [-1, Number.NaN, Infinity, undefined]) expect(() => validateForm(form("fx-v", { attack }))).toThrow(/statPercent for "attack"/);
    expect(() => validateForm(form("fx-v", { luck: 100 } as never))).toThrow(/unknown stat "luck"/);
  });
  test("a bad kind, role, range, sprite or strike is refused", () => {
    expect(() => validateForm({ ...ok, kind: "skin" as never })).toThrow(/"kind"/);
    expect(() => validateForm({ ...ok, combatRole: "tank" as never })).toThrow(/combatRole/);
    expect(() => validateForm({ ...ok, attackRange: "far" as never })).toThrow(/attackRange/);
    expect(() => validateForm({ ...ok, spriteId: "no-such" })).toThrow(/spriteId/);
    const strike = { name: "x", amount: 1, offenseMultiplierPercent: 100, damageType: "physical" as const, isMagic: false, grantsRankTokens: true, upgrade: null };
    expect(() => validateForm({ ...ok, basicAttack: strike })).not.toThrow();
    expect(() => validateForm({ ...ok, basicAttack: { ...strike, amount: -1 } })).toThrow(/basicAttack/);
    expect(() => validateForm({ ...ok, basicAttack: { ...strike, grantsRankTokens: undefined as never } })).toThrow(/grantsRankTokens/);
    expect(() => validateForm({ ...ok, basicAttack: { ...strike, upgrade: undefined as never } })).toThrow(/"upgrade"/);
  });
  test("a target pull outside 0 to 1, a shape that counts down and an overlay that does not are refused", () => {
    for (const targetPull of [-0.1, 1.1, Number.NaN]) expect(() => validateForm({ ...ok, targetPull })).toThrow(/targetPull/);
    expect(() => validateForm({ ...ok, countdown: "ownTurn" })).toThrow(/countdown/);
    expect(() => validateForm({ ...ok, kind: "overlay" })).toThrow(/countdown/);
  });
});

describe("shifting into a chosen form", () => {
  let shiftCount = 0;
  let shiftForms = 0;
  const own = { formId: "fx-own", buffStatusId: "fx-sh-b-own", buffDurationTurns: 2 };
  const bear = { formId: "fx-sh-bear", buffStatusId: "fx-sh-b-bear", buffDurationTurns: 2 };
  const lynx = { formId: "fx-sh-lynx", buffStatusId: "fx-sh-b-lynx", buffDurationTurns: 3 };
  const shift = skill("fx-shift", 1, { target: "self", effects: [{ kind: "shiftForm", formChoices: [own, bear, lynx] }] });
  const buff = (id: string, stat: "attack" | "defense" | "speed" | "magicPower") =>
    ({ id, name: id, description: "", tickCategory: "special", endsWithCombat: true, perTurnEffects: [{ kind: "modifyCombatStat", combatStat: stat, amount: 5 }] }) as StatusEffectDefinition;

  beforeAll(() => {
    shiftCount = STATUS_EFFECTS.length;
    shiftForms = FORMS.length;
    FORMS.push(form("fx-sh-bear", { attack: 150, maxHp: 200 }), form("fx-sh-lynx", { speed: 200, defense: 50 }));
    STATUS_EFFECTS.push(
      buff("fx-sh-b-own", "magicPower"),
      buff("fx-sh-b-bear", "defense"),
      buff("fx-sh-b-lynx", "speed")
    );
  });
  afterAll(() => {
    STATUS_EFFECTS.length = shiftCount;
    FORMS.length = shiftForms;
  });

  function setup() {
    const { ctx } = makeCtx();
    const hero = ctx.party[0]!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    rat.attack = 0;
    rat.speed = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const cls = getClass(hero.classId);
    cls.defaultFormId = "fx-own";
    cls.skills.push(shift);
    hero.unlockedSkillIds.push(shift.id);
    Object.assign(hero, { attack: 40, defense: 20, speed: 10, magicPower: 10, aggro: 5, maxHp: 200, hp: 200, mp: 99 });
    const me = { kind: "character" as const, id: hero.id };
    const stats = () => [hero.attack, hero.defense, hero.speed, hero.magicPower, hero.aggro, hero.maxHp, hero.hp];
    const cast = (pick?: string) => {
      const err = queueAction(combat, me, shift.id, [me], ctx, pick === undefined ? {} : { formId: pick });
      return err;
    };
    const round = (pick: string) => {
      expect(cast(pick)).toBeNull();
      resolveRound(combat, ctx);
    };
    const restore = () => {
      delete cls.defaultFormId;
      cls.skills.splice(cls.skills.indexOf(shift), 1);
    };
    const ids = () => hero.activeStatusEffects.map((s) => s.statusEffectId);
    return { ctx, hero, rat, combat, me, cast, round, restore, stats, ids };
  }

  test("a cast with no pick is refused and queues nothing", () => {
    const s = setup();
    try {
      expect(s.cast()).toEqual({ reason: "Choose a shape first." });
      expect(s.combat.queuedActions).toHaveLength(0);
    } finally {
      s.restore();
    }
  });

  test("a pick that is not one of the choices is refused", () => {
    const s = setup();
    try {
      expect(s.cast("fx-bear")).toEqual({ reason: "Choose one of the listed shapes." });
      expect(s.cast("no-such-form")).toEqual({ reason: "Choose one of the listed shapes." });
      expect(s.combat.queuedActions).toHaveLength(0);
    } finally {
      s.restore();
    }
  });

  test("a plain skill takes no pick", () => {
    const s = setup();
    try {
      const plain = skill("fx-plain", 2);
      getClass(s.hero.classId).skills.push(plain);
      s.hero.unlockedSkillIds.push(plain.id);
      const target = [{ kind: "monster" as const, id: s.rat.id }];
      expect(queueAction(s.combat, s.me, plain.id, target, s.ctx, { formId: "fx-own" })).toEqual({ reason: "Choose one of the listed shapes." });
      expect(queueAction(s.combat, s.me, plain.id, target, s.ctx)).toBeNull();
      getClass(s.hero.classId).skills.splice(getClass(s.hero.classId).skills.indexOf(plain), 1);
    } finally {
      s.restore();
    }
  });

  test("the form the caster already has is refused, for an animal and for the own shape", () => {
    const s = setup();
    try {
      expect(s.cast("fx-own")).toEqual({ reason: "You already wear that shape." });
      expect(s.combat.queuedActions).toHaveLength(0);
      wearShape(s.hero, "fx-sh-bear", []);
      expect(s.cast("fx-sh-bear")).toEqual({ reason: "You already wear that shape." });
      expect(s.combat.queuedActions).toHaveLength(0);
      expect(s.cast("fx-sh-lynx")).toBeNull();
      expect(s.combat.queuedActions).toHaveLength(1);
    } finally {
      s.restore();
    }
  });

  test("a legal pick queues with the pick on the action", () => {
    const s = setup();
    try {
      expect(s.cast("fx-sh-bear")).toBeNull();
      expect(s.combat.queuedActions[0]!.formId).toBe("fx-sh-bear");
      s.combat.queuedActions.length = 0;
      wearShape(s.hero, "fx-sh-bear", []);
      expect(s.cast("fx-own")).toBeNull();
      expect(s.combat.queuedActions[0]).toHaveProperty("formId", "fx-own");
    } finally {
      s.restore();
    }
  });

  test("resolving shifts the form: new stats in, the buff lands, no old form left", () => {
    const s = setup();
    try {
      s.round("fx-sh-bear");
      expect(activeFormId(s.hero)).toBe("fx-sh-bear");
      expect(s.ids()).toEqual(["fx-sh-b-bear"]);
      expect(s.stats()).toEqual([60, 25, 10, 10, 5, 400, 400]);
      const buffEntry = s.hero.activeStatusEffects.find((a) => a.statusEffectId === "fx-sh-b-bear")!;
      expect([buffEntry.turnsRemaining, buffEntry.durationTurns]).toEqual([2, 2]);
      s.round("fx-sh-lynx");
      expect(activeFormId(s.hero)).toBe("fx-sh-lynx");
      expect(s.hero.activeStatusEffects.find((a) => a.statusEffectId === "fx-sh-b-lynx")!.durationTurns).toBe(3);
      expect([s.hero.attack, s.hero.maxHp, s.hero.hp]).toEqual([40, 200, 200]);
      expect(s.hero.speed).toBe(10 + 5 + 10);
    } finally {
      s.restore();
    }
  });

  test("the form stays through rounds without a countdown", () => {
    const s = setup();
    try {
      s.round("fx-sh-bear");
      for (let i = 0; i < 3; i++) resolveRound(s.combat, s.ctx);
      expect(activeFormId(s.hero)).toBe("fx-sh-bear");
    } finally {
      s.restore();
    }
  });

  test("own shape to bear to lynx and back to the own shape leaves the stats as they were", () => {
    const s = setup();
    try {
      const before = s.stats();
      s.round("fx-sh-bear");
      s.round("fx-sh-lynx");
      s.round("fx-own");
      expect(activeFormId(s.hero)).toBe("fx-own");
      for (const active of [...s.hero.activeStatusEffects]) expireStatusEffect(s.hero, active, { log: [] });
      expect(s.stats()).toEqual(before);
      expect(s.hero.activeStatusEffects).toEqual([]);
    } finally {
      s.restore();
    }
  });

  test("a cleanse leaves the form and its overlay alone, and the next shift drops both", () => {
    const s = setup();
    try {
      s.round("fx-sh-bear");
      wearOverlay(s.hero, "fx-over", 5, []);
      resolveSkillEffect({ kind: "removeStatusEffect" }, s.hero, s.hero, { log: [] });
      expect(s.hero.form).toMatchObject({ shape: { formId: "fx-sh-bear" }, overlay: { formId: "fx-over" } });
      s.round("fx-own");
      expect(s.hero.form!.overlay).toBeUndefined();
      expect(activeFormId(s.hero)).toBe("fx-own");
    } finally {
      s.restore();
    }
  });

  test("the shift resolves in speed order: a faster monster acts while the old form is still on", () => {
    const s = setup();
    try {
      wearShape(s.hero, "fx-sh-bear", []);
      s.rat.speed = 1000;
      s.rat.attack = 1;
      expect(s.cast("fx-sh-lynx")).toBeNull();
      resolveRound(s.combat, s.ctx);
      const texts = s.combat.log.map((l) => l.text);
      const ratActs = texts.findIndex((x) => x.startsWith(`${s.rat.name} attacks`));
      const bearGone = texts.findIndex((x) => x.includes("fx-sh-bear") && x.toLowerCase().includes("expire"));
      expect(ratActs).toBeGreaterThanOrEqual(0);
      expect(bearGone).toBeGreaterThan(ratActs);
      expect(activeFormId(s.hero)).toBe("fx-sh-lynx");
    } finally {
      s.restore();
    }
  });

  test("a slower monster acts after the shift has resolved", () => {
    const s = setup();
    try {
      s.hero.speed = 1000;
      s.rat.speed = 1;
      s.rat.attack = 1;
      expect(s.cast("fx-sh-lynx")).toBeNull();
      resolveRound(s.combat, s.ctx);
      const texts = s.combat.log.map((l) => l.text);
      const ratActs = texts.findIndex((x) => x.startsWith(`${s.rat.name} attacks`));
      const shiftAt = texts.findIndex((x) => x.includes(shift.name));
      expect(shiftAt).toBeGreaterThanOrEqual(0);
      expect(ratActs).toBeGreaterThan(shiftAt);
    } finally {
      s.restore();
    }
  });

  describe("on a real Game", () => {
    const cls = () => getClass("knight");
    beforeAll(() => {
      cls().defaultFormId = "fx-own";
      cls().skills.push(shift);
    });
    afterAll(() => {
      delete cls().defaultFormId;
      cls().skills.splice(cls().skills.indexOf(shift), 1);
      SLOT_IDS.forEach(clearSlot);
    });

    function fight() {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      const hero = game.ctx.party[0]!;
      hero.unlockedSkillIds.push(shift.id);
      const rat = spawnInto(game.ctx, "dungeon-rat");
      rat.maxHp = rat.hp = 100000;
      rat.attack = 0;
      rat.speed = 0;
      game.state.combat = startCombat("r1", [rat.id], game.ctx, false);
      const me = { kind: "character" as const, id: hero.id };
      return { game, hero, rat, me };
    }
    const reload = (game: Game) => {
      game.currentSaveSlot = "slot1";
      expect(saveRun(game)).not.toBeNull();
      return gameFromSave(loadSave("slot1"), "slot1");
    };

    test("the form, its profile and the buff survive a save round trip", () => {
      const { game, hero, me } = fight();
      expect(game.queue(me, shift.id, [me], { formId: "fx-sh-bear" })).toBeNull();
      resolveRound(game.state.combat!, game.ctx);
      const loaded = reload(game).ctx.party[0]!;
      expect(activeFormId(loaded)).toBe("fx-sh-bear");
      expect(loaded.activeStatusEffects.map((a) => a.statusEffectId)).toEqual(["fx-sh-b-bear"]);
      expect([loaded.attack, loaded.maxHp, loaded.hp]).toEqual([hero.attack, hero.maxHp, hero.hp]);
      expect(loaded.form).toEqual(hero.form);
    });

    test("a queued shift survives a save round trip and resolves to the same form", () => {
      const { game, me } = fight();
      expect(game.queue(me, shift.id, [me], { formId: "fx-sh-lynx" })).toBeNull();
      const resumed = reload(game);
      const queued = resumed.state.combat!.queuedActions;
      expect(queued).toHaveLength(1);
      expect(queued[0]!.formId).toBe("fx-sh-lynx");
      resolveRound(resumed.state.combat!, resumed.ctx);
      expect(activeFormId(resumed.ctx.party[0]!)).toBe("fx-sh-lynx");
    });

    test("a queued pick for the own shape survives a save round trip", () => {
      const { game, hero, me } = fight();
      wearShape(hero, "fx-sh-bear", []);
      expect(game.queue(me, shift.id, [me], { formId: "fx-own" })).toBeNull();
      const resumed = reload(game);
      expect(resumed.state.combat!.queuedActions[0]).toHaveProperty("formId", "fx-own");
    });

    test("a save whose queued pick names no shape is invalid", () => {
      const { game, me } = fight();
      expect(game.queue(me, shift.id, [me], { formId: "fx-sh-bear" })).toBeNull();
      expect(isSaveStateValid(game.state)).toBe(true);
      game.state.combat!.queuedActions[0]!.formId = "no-such-form";
      expect(isSaveStateValid(game.state)).toBe(false);
      game.state.combat!.queuedActions[0]!.formId = 7 as never;
      expect(isSaveStateValid(game.state)).toBe(false);
    });

    test("the form ends with the fight and the character is back in its own shape", () => {
      const { game, hero, rat, me } = fight();
      const before = [hero.attack, hero.defense, hero.speed, hero.maxHp, hero.hp];
      expect(game.queue(me, shift.id, [me], { formId: "fx-sh-bear" })).toBeNull();
      resolveRound(game.state.combat!, game.ctx);
      expect(activeFormId(hero)).toBe("fx-sh-bear");
      rat.hp = 0;
      game.state.combat!.phase = "over";
      expect(game.clearFinishedCombat()).toBe(false);
      expect(game.state.combat).toBeNull();
      expect(hero.form).toBeUndefined();
      expect(activeFormId(hero)).toBe("fx-own");
      expect([hero.attack, hero.defense, hero.speed, hero.maxHp, hero.hp]).toEqual(before);
    });
  });
});

describe("shiftForm validation", () => {
  let validationCount = 0;
  beforeAll(() => {
    validationCount = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(status("fx-sv-buff"));
  });
  afterAll(() => {
    STATUS_EFFECTS.length = validationCount;
  });

  const withChoices = (formChoices: unknown): CharacterClass => {
    const cls = structuredClone(getClass("knight"));
    cls.skills[1]!.effects = [{ kind: "shiftForm", formChoices } as never];
    delete cls.skills[1]!.ranks;
    return cls;
  };
  const good = { formId: "fx-bear", buffStatusId: "fx-sv-buff", buffDurationTurns: 2 };

  test("valid choices pass", () => {
    expect(() => validateClass(withChoices([good, { formId: "fx-own", buffStatusId: "fx-sv-buff", buffDurationTurns: 1 }]))).not.toThrow();
  });
  test("empty or missing choices throw", () => {
    expect(() => validateClass(withChoices([]))).toThrow(/non-empty "formChoices"/);
    expect(() => validateClass(withChoices(undefined))).toThrow(/non-empty "formChoices"/);
  });
  test("a missing or unknown formId throws, and so does an overlay", () => {
    for (const formId of ["no-such", undefined]) expect(() => validateClass(withChoices([{ ...good, formId }]))).toThrow(/unknown formId/);
    expect(() => validateClass(withChoices([{ ...good, formId: "fx-over" }]))).toThrow(/must be a form of kind shape/);
  });
  test("overlayForm needs an overlay and a positive integer duration", () => {
    const withOverlay = (over: object): CharacterClass => {
      const cls = withChoices([good]);
      cls.skills[1]!.effects = [{ kind: "overlayForm", formId: "fx-over", durationTurns: 2, ...over } as never];
      return cls;
    };
    expect(() => validateClass(withOverlay({}))).not.toThrow();
    expect(() => validateClass(withOverlay({ formId: "fx-bear" }))).toThrow(/must be a form of kind overlay/);
    for (const durationTurns of [0, 1.5, undefined]) expect(() => validateClass(withOverlay({ durationTurns }))).toThrow(/durationTurns/);
  });
  test("an unknown buffStatusId throws", () => {
    expect(() => validateClass(withChoices([{ ...good, buffStatusId: "no-such" }]))).toThrow(/unknown buffStatusId "no-such"/);
  });
  test("a buffDurationTurns that is not a positive integer throws", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, undefined]) {
      expect(() => validateClass(withChoices([{ ...good, buffDurationTurns: bad }]))).toThrow(/buffDurationTurns/);
    }
  });
});

describe("shields", () => {
  const ward = (id: string, amount: number, percent = 0, stat: NonNullable<StatusEffectDefinition["shield"]>["stat"] = "defense"): StatusEffectDefinition => ({
    id,
    name: id,
    description: "",
    perTurnEffects: [],
    tickCategory: "statMod",
    shield: { amount, percent, stat },
  });
  const bleed: StatusEffectDefinition = { id: "fx-sh-bleed", name: "fx-sh-bleed", description: "", perTurnEffects: [{ kind: "damage", amount: 7 }], harmful: true };
  let shieldCount = 0;
  beforeAll(() => {
    shieldCount = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(ward("fx-ward", 10, 50), ward("fx-ward-flat", 30), ward("fx-ward-big", 100), ward("fx-ward-small", 5), bleed);
  });
  afterAll(() => {
    STATUS_EFFECTS.length = shieldCount;
  });

  const place = (id: string, source: Parameters<typeof resolveSkillEffect>[1], bearer: Parameters<typeof resolveSkillEffect>[2], potencyPercent?: number, log: never[] = []) =>
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: id, durationTurns: 3 }, source, bearer, { log, potencyPercent });
  const strike = (amount: number, source: Parameters<typeof resolveSkillEffect>[1], target: Parameters<typeof resolveSkillEffect>[2], log: never[] = []) =>
    resolveSkillEffect({ kind: "damage", amount, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, source, target, { log });
  const remaining = (bearer: { activeStatusEffects: { statusEffectId: string; shieldRemaining?: number }[] }, id: string) =>
    bearer.activeStatusEffects.find((s) => s.statusEffectId === id)?.shieldRemaining;

  function setup(seed = 1) {
    const { ctx } = makeCtx(seed);
    const [hero, caster] = ctx.party as [typeof ctx.party[number], typeof ctx.party[number]];
    hero.maxHp = hero.hp = 1000;
    caster.defense = 40;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 1000;
    rat.activeStatusEffects = [];
    return { ctx, hero, caster, rat };
  }

  describe("size", () => {
    test("is the flat amount plus the percent of the source's stat", () => {
      const { hero, caster } = setup();
      place("fx-ward", caster, hero);
      expect(remaining(hero, "fx-ward")).toBe(30);
    });

    test("is scaled by the cast's potency", () => {
      const { hero, caster } = setup();
      place("fx-ward", caster, hero, 150);
      expect(remaining(hero, "fx-ward")).toBe(45);
    });

    test("reads the source, not the bearer, and is frozen when the source's stat changes later", () => {
      const { hero, caster } = setup();
      hero.defense = 500;
      place("fx-ward", caster, hero);
      caster.defense = 400;
      expect(remaining(hero, "fx-ward")).toBe(30);
    });

    test("a monster can be the source", () => {
      const { hero, rat } = setup();
      rat.defense = 20;
      place("fx-ward", rat, hero);
      expect(remaining(hero, "fx-ward")).toBe(20);
    });
  });

  describe("absorbing", () => {
    test("a hit below the remaining amount costs no HP and lowers the shield", () => {
      const { hero, rat, caster } = setup();
      place("fx-ward", caster, hero);
      expect(strike(20, rat, hero)).toBe(20);
      expect(hero.hp).toBe(1000);
      expect(remaining(hero, "fx-ward")).toBe(10);
    });

    test("a hit equal to the remaining amount breaks the shield and costs no HP", () => {
      const { hero, rat, caster } = setup();
      const log: { text: string }[] = [];
      place("fx-ward", caster, hero);
      strike(30, rat, hero, log as never[]);
      expect(hero.hp).toBe(1000);
      expect(hero.activeStatusEffects.map((s) => s.statusEffectId)).not.toContain("fx-ward");
      expect(log.map((l) => l.text)).toContain(`${hero.name}'s fx-ward effect expires.`);
    });

    test("a hit above the remaining amount reaches HP with the overflow and breaks the shield", () => {
      const { hero, rat, caster } = setup();
      place("fx-ward", caster, hero);
      strike(50, rat, hero);
      expect(hero.hp).toBe(980);
      expect(hero.activeStatusEffects).toHaveLength(0);
    });

    test("the log names the absorbed amount, and the damage line the amount that got through", () => {
      const { hero, rat, caster } = setup();
      const log: { text: string }[] = [];
      place("fx-ward", caster, hero);
      strike(50, rat, hero, log as never[]);
      expect(log.some((l) => l.text === `${hero.name}'s fx-ward absorbs 30 damage from ${rat.name}.`)).toBe(true);
      expect(log.some((l) => l.text === `${hero.name} takes 20 damage from ${rat.name}.`)).toBe(true);
    });

    test("a fully absorbed hit logs no damage line; its hit mark sits on the absorb line and is all overkill, so no HP is counted", () => {
      const { hero, rat, caster } = setup();
      const log: { text: string; hit?: { amount: number; overkill?: number } }[] = [];
      place("fx-ward", caster, hero);
      strike(10, rat, hero, log as never[]);
      expect(log.some((l) => l.text.includes("takes"))).toBe(false);
      const marked = log.filter((l) => l.hit);
      expect(marked.length).toBe(1);
      expect(marked[0]!.text).toContain("absorbs 10");
      expect(marked[0]!.hit).toMatchObject({ amount: 10, overkill: 10 });
    });

    test("a hit through the shield carries a hit mark of the amount that got through", () => {
      const { hero, rat, caster } = setup();
      const log: { text: string; hit?: { amount: number } }[] = [];
      place("fx-ward", caster, hero);
      strike(50, rat, hero, log as never[]);
      expect(log.find((l) => l.hit)!.hit!.amount).toBe(20);
    });

    test("damage over time bypasses the shield", () => {
      const { ctx, hero, caster } = setup();
      place("fx-ward", caster, hero);
      applyStatusEffectToActor(hero, "fx-sh-bleed", 3, { log: [] });
      tickDotEffects(hero, { log: [] });
      expect(hero.hp).toBe(993);
      expect(remaining(hero, "fx-ward")).toBe(30);
      expect(ctx.party).toContain(hero);
    });

    test("an unspent shield expires with its duration", () => {
      const { hero, caster } = setup();
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "fx-ward", durationTurns: 1 }, caster, hero, { log: [] });
      tickStatModEffects(hero, { log: [] });
      expect(hero.activeStatusEffects).toHaveLength(0);
      expect(hero.hp).toBe(1000);
    });

    test("a character, a summon and a monster each bear a shield", () => {
      const { ctx, caster, hero, rat } = setup();
      const combat = startCombat("r1", [rat.id], ctx, false);
      const summon = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ctx.party.find((c) => c.classId === "acolyte")!, combat, ctx, [])!;
      for (const bearer of [hero, summon, rat] as const) {
        place("fx-ward", caster, bearer);
        const before = bearer.hp;
        const dealt = strike(10, caster, bearer);
        expect(dealt).toBeGreaterThan(0);
        expect(bearer.hp).toBe(before);
        expect(remaining(bearer, "fx-ward")).toBe(30 - dealt);
      }
    });
  });

  describe("a fully absorbed hit still lands", () => {
    test("it wakes a sleeper", () => {
      const { hero, rat, caster } = setup();
      place("fx-ward", caster, hero);
      applyStatusEffectToActor(hero, "asleep", 3, { log: [] });
      strike(10, rat, hero);
      expect(hero.hp).toBe(1000);
      expect(hero.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["fx-ward"]);
    });

    test("a monster's shield absorbs the hit", () => {
      const { ctx, hero, caster } = setup();
      const boss = spawnMonster("ancient-golem", 1, { tier: "elite" });
      ctx.monsters.push(boss);
      place("fx-ward-big", caster, boss);
      const hp = boss.hp;
      strike(10, hero, boss);
      expect(boss.hp).toBe(hp);
      expect(remaining(boss, "fx-ward-big")).toBeLessThan(100);
    });

    test("a wound-on-hit status still tears the bearer", () => {
      const { hero, rat, caster } = setup();
      const woundId = STATUS_EFFECTS.find((s) => s.woundOnHit)!.id;
      place("fx-ward-big", caster, hero);
      applyStatusEffectToActor(hero, woundId, 3, { log: [] });
      strike(10, rat, hero);
      expect(hero.hp).toBeLessThan(1000);
    });

    test("through-damage drives reflect, heal-on-hit and lifesteal", () => {
      const { hero, rat, caster } = setup();
      place("fx-ward", caster, hero);
      applyStatusEffectToActor(hero, "riposte", 3, { log: [] });
      strike(10, rat, hero);
      expect(rat.hp).toBe(1000);
      strike(50, rat, hero);
      expect(rat.hp).toBe(1000 - 12);

      const { hero: h2, rat: r2, caster: c2 } = setup();
      place("fx-ward", c2, h2);
      applyStatusEffectToActor(h2, "martyrs-grace", 3, { log: [] });
      h2.hp = 500;
      strike(10, r2, h2);
      expect(h2.hp).toBe(500);
      strike(50, r2, h2);
      expect(h2.hp).toBe(500 - 30 + 27);

      const { hero: h3, rat: r3, caster: c3 } = setup();
      place("fx-ward", c3, r3);
      h3.hp = 500;
      const drain = { kind: "damage" as const, amount: 20, offenseMultiplierPercent: 0, ignoreDefensePercent: 100, lifestealPercent: 100 };
      resolveSkillEffect(drain, h3, r3, { log: [] });
      expect(h3.hp).toBe(500);
      resolveSkillEffect({ ...drain, amount: 40 }, h3, r3, { log: [] });
      expect(h3.hp).toBe(530);
    });

    describe("in a round of combat", () => {
      const passive = getClass("paladin").passiveSkill;
      const originalResource = passive.partyResource;
      beforeAll(() => {
        passive.partyResource = { name: "Fervor", start: 10, max: 30, absorbedFearPercent: 0, fearPerPoint: 3, drainPerHit: 1, gainPerCast: 2 };
      });
      afterAll(() => {
        if (originalResource === undefined) delete passive.partyResource;
        else passive.partyResource = originalResource;
      });

      function round() {
        const { ctx } = makeCtx();
        const rat = spawnInto(ctx, "dungeon-rat");
        rat.maxHp = rat.hp = 100000;
        rat.attack = 30;
        rat.speed = 999;
        const caster = ctx.party[1]!;
        for (const c of ctx.party) {
          c.maxHp = c.hp = 100000;
          c.survival.fear = 0;
          place("fx-ward-big", caster, c);
          applyStatusEffectToActor(c, "engaged", 5, { log: [] });
          applyStatusEffectToActor(c, "defiance", 5, { log: [] });
        }
        const owner = ctx.party.find((c) => c.classId === "paladin")!;
        owner.level = 25;
        recomputeCharacterStats(owner, 100, null);
        const combat = startCombat("r1", [rat.id], ctx, false);
        resolveRound(combat, ctx);
        return { ctx, rat, combat };
      }

      test("fear, Fervor drain, the counter attack and the attacker debuff all fire for an absorbed hit", () => {
        const { ctx, rat, combat } = round();
        const struck = ctx.party.filter((c) => remaining(c, "fx-ward-big")! < 100);
        expect(struck.length).toBeGreaterThan(0);
        for (const c of struck) {
          expect(c.hp).toBe(100000);
          expect(c.survival.fear).toBeGreaterThan(0);
          expect(c.activeStatusEffects.find((s) => s.statusEffectId === "engaged")!.countersStruck).toBeGreaterThan(0);
        }
        expect(rat.hp).toBeLessThan(100000);
        expect(rat.activeStatusEffects.some((s) => s.statusEffectId === "weakened")).toBe(true);
        expect(combat.partyResource!.value).toBeLessThan(10);
      });
    });
  });

  describe("through a cast", () => {
    withoutDamageRolls();
    const drain = skill("fx-sh-drain", 1, {
      effects: [{ kind: "damage", amount: 40, offenseMultiplierPercent: 0, ignoreDefensePercent: 100, lifestealPercent: 100, lifestealPartySharePercent: 50 }],
    });

    test("lifesteal and its party share draw on the damage that got through", () => {
      const { ctx, hero, caster, rat } = setup();
      const ally = ctx.party[2]!;
      ally.maxHp = ally.hp = 1000;
      const combat = startCombat("r1", [rat.id], ctx, false);
      place("fx-ward", caster, rat);
      hero.hp = 500;
      ally.hp = 500;
      applySkillEffects(drain, hero, [rat], combat, ctx, []);
      expect(rat.hp).toBe(990);
      expect(remaining(rat, "fx-ward")).toBeUndefined();
      expect(hero.hp).toBe(510);
      expect(ally.hp).toBe(505);
    });

    test("a thrown die's Ability lifesteal draws on the damage that got through", () => {
      const { ctx, caster, rat } = setup();
      const jester = ctx.party.find((c) => c.classId === "jester")!;
      const cloak = getAbility("reapers-instinct");
      const percent = cloak.effects.find((e) => e.kind === "lifesteal")!.percent;
      jester.maxHp = 1000;
      jester.hp = 500;
      jester.equippedAbilityId = cloak.id;
      const combat = startCombat("r1", [rat.id], ctx, false);
      jester.dice = 1;
      rat.defense = 0;
      place("fx-ward", caster, rat);
      const die = skill("fx-sh-die", 1, { effects: [{ kind: "throwDice", amount: 40, offenseMultiplierPercent: 0, damageRollFaces: [100] }] });
      applySkillEffects(die, jester, [rat], combat, ctx, []);
      expect(rat.hp).toBe(990);
      expect(jester.hp).toBe(500 + Math.round((10 * percent) / 100));
    });

    test("an Ability reflect on a shielded bearer turns back the damage that got through", () => {
      const { ctx, hero, caster, rat } = setup();
      const combat = startCombat("r1", [rat.id], ctx, false);
      hero.equippedAbilityId = "thornhide";
      place("fx-ward", caster, hero);
      applySkillEffects(skill("fx-sh-blow", 1, { effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }] }), rat, [hero], combat, ctx, []);
      expect(hero.hp).toBe(930);
      expect(rat.hp).toBe(1000 - Math.round(70 * 0.15));
    });

    test("a monster's basic attack on a shielded bearer reflects only the damage that got through", () => {
      const { ctx, hero, caster, rat } = setup(4);
      rat.attack = 200;
      for (const c of ctx.party) {
        c.maxHp = c.hp = 1000;
        c.defense = 0;
        c.equippedAbilityId = "thornhide";
        place("fx-ward", caster, c);
      }
      const combat = startCombat("r1", [rat.id], ctx, false);
      const hpBefore = rat.hp;
      const heroHpBefore = hero.hp;
      resolveRound(combat, ctx);
      const hit = ctx.party.filter((c) => remaining(c, "fx-ward") === undefined || remaining(c, "fx-ward")! < 30);
      expect(hit.length).toBeGreaterThan(0);
      const through = hit.reduce((sum, c) => sum + (c.maxHp - c.hp), 0);
      expect(hpBefore - rat.hp).toBe(Math.round(through * 0.15));
    });
  });

  describe("two shields", () => {
    test("the same shield landing again keeps the larger of the old remaining and the new size", () => {
      const { hero, rat, caster } = setup();
      place("fx-ward", caster, hero);
      strike(25, rat, hero);
      place("fx-ward", caster, hero);
      expect(remaining(hero, "fx-ward")).toBe(30);
      place("fx-ward", caster, hero, 50);
      expect(remaining(hero, "fx-ward")).toBe(30);
      strike(5, rat, hero);
      place("fx-ward", caster, hero, 100);
      expect(hero.activeStatusEffects).toHaveLength(1);
      expect(remaining(hero, "fx-ward")).toBe(30);
    });

    test("a refresh keeps the larger old remaining over a smaller new size", () => {
      const { hero, caster } = setup();
      place("fx-ward", caster, hero, 300);
      place("fx-ward", caster, hero, 100);
      expect(remaining(hero, "fx-ward")).toBe(90);
    });

    test("the size it landed with is kept as its maximum, and a refresh raises it to the larger size", () => {
      const { hero, rat, caster } = setup();
      const entry = () => hero.activeStatusEffects.find((s) => s.statusEffectId === "fx-ward")!;
      place("fx-ward", caster, hero);
      expect([entry().shieldRemaining, entry().shieldMax]).toEqual([30, 30]);
      strike(12, rat, hero);
      expect([entry().shieldRemaining, entry().shieldMax]).toEqual([18, 30]);
      place("fx-ward", caster, hero, 50);
      expect([entry().shieldRemaining, entry().shieldMax]).toEqual([18, 30]);
      place("fx-ward", caster, hero, 300);
      expect([entry().shieldRemaining, entry().shieldMax]).toEqual([90, 90]);
    });

    test("a lower shield of another kind is not applied", () => {
      const { hero, caster } = setup();
      place("fx-ward", caster, hero);
      place("fx-ward-small", caster, hero);
      expect(hero.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["fx-ward"]);
    });

    test("a higher shield of another kind replaces the existing one", () => {
      const { hero, caster } = setup();
      place("fx-ward", caster, hero);
      place("fx-ward-big", caster, hero);
      expect(hero.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["fx-ward-big"]);
      expect(remaining(hero, "fx-ward-big")).toBe(100);
    });

    test("a tie keeps the existing shield", () => {
      const { hero, caster } = setup();
      place("fx-ward", caster, hero);
      place("fx-ward-flat", caster, hero);
      expect(hero.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["fx-ward"]);
    });
  });

  describe("save", () => {
    afterAll(() => SLOT_IDS.forEach(clearSlot));

    test("the remaining amount survives a save round trip", () => {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      const hero = game.ctx.party[0]!;
      hero.maxHp = hero.hp = 1000;
      place("fx-ward", game.ctx.party[1]!, hero);
      const rat = spawnInto(game.ctx, "dungeon-rat");
      strike(12, rat, hero);
      game.state.combat = startCombat("r1", [rat.id], game.ctx, false);
      game.currentSaveSlot = "slot1";
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      expect(remaining(loaded.ctx.party[0]!, "fx-ward")).toBe(remaining(hero, "fx-ward")!);
      expect(remaining(hero, "fx-ward")).toBeLessThan(30);
    });
  });

  describe("validation", () => {
    const base = ward("fx-v", 5, 10);
    test("a valid shield passes", () => expect(() => validateStatusEffect(base)).not.toThrow());
    test("a negative or non-finite amount or percent throws", () => {
      for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => validateStatusEffect({ ...base, shield: { ...base.shield!, amount: bad } })).toThrow(/shield amount and percent/);
        expect(() => validateStatusEffect({ ...base, shield: { ...base.shield!, percent: bad } })).toThrow(/shield amount and percent/);
      }
    });
    test("an unknown stat throws", () => {
      expect(() => validateStatusEffect({ ...base, shield: { ...base.shield!, stat: "luck" as never } })).toThrow(/unknown stat "luck"/);
    });
    test("a stackable shield throws", () => {
      expect(() => validateStatusEffect({ ...base, stackable: true, maxStacks: 3 })).toThrow(/shield and stackable/);
    });
  });
});

describe("small fields: status crit chance and randomOtherEnemy", () => {
  withoutDamageRolls();
  const critStatus = (id: string, critChancePercent: number): StatusEffectDefinition => ({ id, name: id, description: "", perTurnEffects: [], endsWithCombat: true, critChancePercent });
  const untargetable: StatusEffectDefinition = { id: "fx-ghost", name: "fx-ghost", description: "", perTurnEffects: [], endsWithCombat: true, untargetable: true };
  let count = 0;
  beforeAll(() => {
    count = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(critStatus("fx-crit-40", 40), critStatus("fx-crit-60", 60), critStatus("fx-crit-neg", -100), untargetable);
  });
  afterAll(() => {
    STATUS_EFFECTS.length = count;
  });

  const flat = (amount: number, over: object = {}) => ({ kind: "damage", amount, offenseMultiplierPercent: 0, ignoreDefensePercent: 100, ...over }) as never;
  const hp = (a: { hp: number }) => a.hp;

  function critDamage(seed: number, statusIds: string[], useBasicAttack = false): number {
    const { ctx } = makeCtx(seed);
    const hero = ctx.party[0]!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    const combat = startCombat("r1", [rat.id], ctx, false);
    for (const id of statusIds) applyStatusEffectToActor(hero, id, 5, { log: [] });
    const used = useBasicAttack ? { ...getClass(hero.classId).skills.find((s) => s.slot === 0)!, effects: [flat(20)] } : skill("fx-hit", 1, { effects: [flat(20)] });
    applySkillEffects(used, hero, [rat], combat, ctx, []);
    return 100000 - hp(rat);
  }
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  describe("critChancePercent on a status", () => {
    test("with no status a hit never crits, with the base crit pinned to 0", () => {
      expect(new Set(range(40).map((s) => critDamage(s, []))).size).toBe(1);
    });

    test("two statuses add up: 40 and 60 always crit, 40 alone sometimes does", () => {
      const plain = critDamage(1, []);
      expect(range(60).every((s) => critDamage(s, ["fx-crit-40", "fx-crit-60"]) > plain)).toBe(true);
      const alone = range(60).map((s) => critDamage(s, ["fx-crit-40"]) > plain);
      expect(alone.some(Boolean)).toBe(true);
      expect(alone.every(Boolean)).toBe(false);
    });

    test("it applies to a basic attack as well as to a skill", () => {
      const plain = critDamage(1, [], true);
      expect(range(20).every((s) => critDamage(s, ["fx-crit-40", "fx-crit-60"], true) > plain)).toBe(true);
    });

    test("a negative value lowers the chance", () => {
      const plain = critDamage(1, []);
      expect(range(40).every((s) => critDamage(s, ["fx-crit-neg"]) === plain)).toBe(true);
    });

    test("an item's effect never crits", () => {
      const { ctx } = makeCtx(3);
      const hero = ctx.party[0]!;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.maxHp = rat.hp = 100000;
      const combat = startCombat("r1", [rat.id], ctx, false);
      applyStatusEffectToActor(hero, "fx-crit-60", 5, { log: [] });
      applyStatusEffectToActor(hero, "fx-crit-40", 5, { log: [] });
      applySkillEffects(skill("fx-item", 0, { fromItem: true, effects: [flat(20)] }), hero, [rat], combat, ctx, []);
      expect(100000 - rat.hp).toBe(critDamage(1, []));
    });

    test("the loader accepts any finite number and refuses the rest", () => {
      expect(() => validateStatusEffect(critStatus("fx-v", -30))).not.toThrow();
      expect(() => validateStatusEffect(critStatus("fx-v", Number.NaN))).toThrow(/critChancePercent/);
      expect(() => validateStatusEffect(critStatus("fx-v", Number.POSITIVE_INFINITY))).toThrow(/critChancePercent/);
    });
  });

  describe("randomOtherEnemy", () => {
    const kit = skill("fx-rand", 1, { effects: [flat(10), flat(10), flat(7, { target: "randomOtherEnemy" })] });

    function cast(seed: number, enemies: number, tweak: (rats: ReturnType<typeof spawnInto>[]) => void = () => {}) {
      const { ctx } = makeCtx(seed);
      const hero = ctx.party[0]!;
      const rats = range(enemies).map(() => {
        const rat = spawnInto(ctx, "dungeon-rat");
        rat.maxHp = rat.hp = 1000;
        return rat;
      });
      const combat = startCombat("r1", rats.map((r) => r.id), ctx, false);
      tweak(rats);
      applySkillEffects(kit, hero, [rats[0]!], combat, ctx, []);
      return rats.map((r) => 1000 - r.hp);
    }

    test("the main target takes its own effects, one other enemy takes the effect once", () => {
      for (const seed of range(20)) {
        const taken = cast(seed, 4);
        expect(taken[0]).toBe(20);
        expect(taken.slice(1).filter((d) => d === 7)).toHaveLength(1);
        expect(taken.slice(1).filter((d) => d === 0)).toHaveLength(2);
      }
    });

    test("with the main target alone, the effect lands on it", () => {
      expect(cast(1, 1)).toEqual([27]);
    });

    test("a dead or untargetable enemy is never picked, and with only them left the main target takes it", () => {
      for (const seed of range(40)) {
        const taken = cast(seed, 4, (rats) => {
          rats[1]!.hp = 0;
          applyStatusEffectToActor(rats[2]!, "fx-ghost", 5, { log: [] });
        });
        expect(taken).toEqual([20, 1000, 0, 7]);
      }
      expect(cast(2, 3, (rats) => {
        rats[1]!.hp = 0;
        applyStatusEffectToActor(rats[2]!, "fx-ghost", 5, { log: [] });
      })).toEqual([27, 1000, 0]);
    });

    test("the same seed picks the same enemy, and over many seeds every other enemy is picked", () => {
      const pick = (seed: number) => cast(seed, 4).findIndex((d, i) => i > 0 && d === 7);
      expect(range(30).map(pick)).toEqual(range(30).map(pick));
      expect(new Set(range(80).map(pick))).toEqual(new Set([1, 2, 3]));
    });
  });
});

describe("existing mechanics the Druid leans on", () => {
  withoutDamageRolls();
  const base = { description: "", perTurnEffects: [] as StatusEffectDefinition["perTurnEffects"], endsWithCombat: true };
  const defs: StatusEffectDefinition[] = [
    { ...base, id: "fx-chill", name: "fx-chill", stackable: true, maxStacks: 2, onMaxStacks: { statusEffectId: "fx-freeze", durationTurns: 3 } },
    { ...base, id: "fx-freeze", name: "fx-freeze", stuns: true, eliteBossMaxTurns: 1 },
    { ...base, id: "fx-blind", name: "fx-blind", accuracyPenaltyPercent: 50 },
    { ...base, id: "fx-mark", name: "fx-mark", stackable: true, maxStacks: 3 },
    { ...base, id: "fx-evade", name: "fx-evade", dodgePercent: 30 },
    { ...base, id: "fx-swift", name: "fx-swift", tickCategory: "statMod", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "speed", amount: 100 }] },
  ];
  let count = 0;
  beforeAll(() => {
    count = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(...defs);
  });
  afterAll(() => {
    STATUS_EFFECTS.length = count;
  });
  const give = (actor: Parameters<typeof applyStatusEffectToActor>[0], id: string) => applyStatusEffectToActor(actor, id, 5, { log: [] });
  const has = (actor: { activeStatusEffects: { statusEffectId: string }[] }, id: string) => actor.activeStatusEffects.some((s) => s.statusEffectId === id);

  describe("stacks that turn into a stun", () => {
    test("the second stack replaces both with the stun, which lasts its own duration", () => {
      const { ctx } = makeCtx();
      const rat = spawnInto(ctx, "dungeon-rat");
      give(rat, "fx-chill");
      expect(has(rat, "fx-freeze")).toBe(false);
      give(rat, "fx-chill");
      expect(has(rat, "fx-chill")).toBe(false);
      expect(rat.activeStatusEffects.find((s) => s.statusEffectId === "fx-freeze")!.turnsRemaining).toBe(3);
    });

    test("on an elite or boss the stun is capped by eliteBossMaxTurns", () => {
      for (const tier of ["elite", "boss"] as const) {
        const { ctx } = makeCtx();
        const rat = spawnInto(ctx, "dungeon-rat");
        rat.tier = tier;
        give(rat, "fx-chill");
        give(rat, "fx-chill");
        expect(rat.activeStatusEffects.find((s) => s.statusEffectId === "fx-freeze")!.turnsRemaining).toBe(1);
      }
    });

    test("the stunned monster loses its action", () => {
      const hurt = (stunned: boolean) => {
        const { ctx } = makeCtx(5);
        for (const p of ctx.party) p.maxHp = p.hp = 100000;
        const rat = spawnInto(ctx, "dungeon-rat");
        rat.maxHp = rat.hp = 100000;
        rat.attack = 500;
        if (stunned) {
          give(rat, "fx-chill");
          give(rat, "fx-chill");
        }
        const combat = startCombat("r1", [rat.id], ctx, false);
        for (let i = 0; i < 2; i++) resolveRound(combat, ctx);
        return ctx.party.reduce((sum, p) => sum + (100000 - p.hp), 0);
      };
      expect(hurt(false)).toBeGreaterThan(0);
      expect(hurt(true)).toBe(0);
    });
  });

  describe("attacks against a character", () => {
    const strike = skill("fx-claw", 1, { effects: [{ kind: "damage", amount: 1, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }] });
    function hitRate(status: string | null, attackerStatus: string | null, n = 3000): number {
      const { ctx } = makeCtx(7);
      const hero = ctx.party[0]!;
      hero.maxHp = hero.hp = 1e9;
      const rat = spawnInto(ctx, "dungeon-rat");
      const combat = startCombat("r1", [rat.id], ctx, false);
      if (status) give(hero, status);
      if (attackerStatus) give(rat, attackerStatus);
      for (let i = 0; i < n; i++) applySkillEffects(strike, rat, [hero], combat, ctx, []);
      return (1e9 - hero.hp) / n;
    }

    test("an accuracy penalty on a monster makes its attacks miss at about that rate", () => {
      expect(hitRate(null, null)).toBeGreaterThan(0.97);
      const penalised = hitRate(null, "fx-blind");
      expect(penalised).toBeGreaterThan(0.45);
      expect(penalised).toBeLessThan(0.55);
    });

    test("a dodge status on a character makes monster attacks miss at about that rate", () => {
      const dodged = hitRate("fx-evade", null);
      expect(dodged).toBeGreaterThan(0.65);
      expect(dodged).toBeLessThan(0.75);
    });
  });

  test("scalesWithStatusStacks adds exactly its percent per stack, and nothing without the status", () => {
    const dealt = (stacks: number) => {
      const { ctx } = makeCtx(3);
      const hero = ctx.party[0]!;
      hero.attack = 100;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.maxHp = rat.hp = 100000;
      rat.defense = 0;
      const combat = startCombat("r1", [rat.id], ctx, false);
      for (let i = 0; i < stacks; i++) give(rat, "fx-mark");
      applySkillEffects(skill("fx-rend", 1, { effects: [{ kind: "damage", amount: 0, scalesWithStatusStacks: { statusEffectId: "fx-mark", percentPerStack: 20 } }] }), hero, [rat], combat, ctx, []);
      return 100000 - rat.hp;
    };
    const plain = dealt(0);
    expect(plain).toBeGreaterThan(0);
    expect(dealt(1)).toBe(Math.round(plain * 1.2));
    expect(dealt(2)).toBe(Math.round(plain * 1.4));
  });

  test("a speed buff on a character changes the turn order", () => {
    const order = (buffed: boolean) => {
      const { ctx } = makeCtx();
      const tanky = spawnInto(ctx, "lesser-golem");
      tanky.maxHp = tanky.hp = 100000;
      const knight = ctx.party.find((p) => p.classId === "knight")!;
      if (buffed) give(knight, "fx-swift");
      const combat = startCombat("r1", [tanky.id], ctx, false);
      for (const ref of livingCharacterRefs(combat, ctx)) {
        const { skillId, targets } = pickAnyAction(ctx, combat, ref);
        queueAction(combat, ref, skillId, targets, ctx);
      }
      resolveRound(combat, ctx);
      const line = (name: string) => combat.log.findIndex((l) => l.text.includes(name) && l.text.includes("uses"));
      return line("Knight") < line("Rogue");
    };
    expect(order(false)).toBe(false);
    expect(order(true)).toBe(true);
  });
});

describe("review fixes", () => {
  let statusCountBefore = 0;
  let savedCrit = 0;
  let savedVariance = 0;
  beforeAll(() => {
    statusCountBefore = STATUS_EFFECTS.length;
    FORMS.push(form("rv-small"));
    savedCrit = BALANCE.combat.baseCritChancePercent;
    savedVariance = BALANCE.combat.damageVariancePercent;
    BALANCE.combat.baseCritChancePercent = 0;
    BALANCE.combat.damageVariancePercent = 0;
    STATUS_EFFECTS.push(
      { id: "rv-crit", name: "rv-crit", description: "", perTurnEffects: [], endsWithCombat: true, critChancePercent: 100 },
      { id: "rv-mark", name: "rv-mark", description: "", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "defense", amount: -1 }], endsWithCombat: true, harmful: true },
      { id: "rv-ward", name: "rv-ward", description: "", perTurnEffects: [], endsWithCombat: true, tickCategory: "statMod", shield: { amount: 1000, percent: 0, stat: "defense" } },
      { id: "rv-strike-a", name: "rv-strike-a", description: "", perTurnEffects: [], endsWithCombat: true, basicAttackOverride: { name: "Strike A", amount: 1, offenseMultiplierPercent: 100 } },
      { id: "rv-strike-b", name: "rv-strike-b", description: "", perTurnEffects: [], endsWithCombat: true, basicAttackOverride: { name: "Strike B", amount: 1, offenseMultiplierPercent: 100 } },
      { id: "rv-small-ward", name: "rv-small-ward", description: "", perTurnEffects: [], endsWithCombat: true, tickCategory: "statMod", shield: { amount: 10, percent: 0, stat: "defense" } }
    );
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCountBefore;
    FORMS.pop();
    BALANCE.combat.baseCritChancePercent = savedCrit;
    BALANCE.combat.damageVariancePercent = savedVariance;
  });

  test("a status crit chance lifts damage only: a heal never crits and a status-only skill draws no roll", () => {
    const { ctx } = makeCtx(1);
    const [hero, ally] = ctx.party as [(typeof ctx.party)[number], (typeof ctx.party)[number]];
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    ally.maxHp = 1000;
    ally.hp = 1;
    applyStatusEffectToActor(hero, "rv-crit", 5, { log: [] });
    const healLog: { healCritOf?: string }[] = [];
    applySkillEffects(skill("rv-heal", 1, { target: "singleAlly", effects: [{ kind: "heal", amount: 10 }] }), hero, [ally], combat, ctx, healLog as never);
    expect(healLog.some((e) => e.healCritOf === ally.id)).toBe(false);
    const before = ctx.rng.getState();
    applySkillEffects(skill("rv-mark-skill", 1, { alwaysHits: true, effects: [{ kind: "applyStatusEffect", statusEffectId: "rv-mark", durationTurns: 2 }] }), hero, [rat], combat, ctx, []);
    expect(ctx.rng.getState()).toBe(before);
  });

  test("a status whose id left the catalog gives back the deltas it applied", () => {
    const { ctx } = makeCtx(1);
    const rat = spawnInto(ctx, "dungeon-rat");
    const before = rat.attack;
    rat.attack += 20;
    rat.activeStatusEffects = [{ statusEffectId: "rv-gone-from-catalog", turnsRemaining: 5, durationTurns: 5, appliedAmounts: { attack: 20 } }];
    const [migrated] = migrateMonsters([rat]);
    expect(migrated!.activeStatusEffects).toHaveLength(0);
    expect(migrated!.attack).toBe(before);
  });

  test("a bonus hit that rides on the damage dealt does not fire on a fully absorbed hit", () => {
    const { ctx } = makeCtx(1);
    const rogue = ctx.party.find((c) => c.classId === "rogue")!;
    rogue.level = 40;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    rat.defense = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    applyStatusEffectToActor(rat, "poisoned", 5, { log: [] });
    applyStatusEffectToActor(rat, "rv-ward", 5, { log: [] });
    const log: { text: string }[] = [];
    applySkillEffects(skill("rv-stab", 1, { alwaysHits: true, effects: [{ kind: "damage", amount: 20 }] }), rogue, [rat], combat, ctx, log as never);
    expect(log.filter((e) => e.text.includes("absorbs"))).toHaveLength(1);
  });

  test("the basic attack becomes the strike of the status applied last, whichever order they landed in", () => {
    const { ctx } = makeCtx(1);
    const hero = ctx.party[0]!;
    const basic = skill("rv-basic", 0, { effects: [{ kind: "damage", amount: 3 }] });
    applyStatusEffectToActor(hero, "rv-strike-a", 5, { log: [] });
    applyStatusEffectToActor(hero, "rv-strike-b", 5, { log: [] });
    expect(withBasicAttackOverride(basic, hero).name).toBe("Strike B");
    hero.activeStatusEffects = [];
    applyStatusEffectToActor(hero, "rv-strike-b", 5, { log: [] });
    applyStatusEffectToActor(hero, "rv-strike-a", 5, { log: [] });
    expect(withBasicAttackOverride(basic, hero).name).toBe("Strike A");
  });

  test("a weaker ward that does not take says so", () => {
    const { ctx } = makeCtx(1);
    const hero = ctx.party[0]!;
    applyStatusEffectToActor(hero, "rv-ward", 3, { log: [] });
    const log: { text: string }[] = [];
    applyStatusEffectToActor(hero, "rv-small-ward", 3, { log: log as never });
    expect(log.some((e) => e.text.includes("still holds"))).toBe(true);
    expect(hero.activeStatusEffects.some((s) => s.statusEffectId === "rv-small-ward")).toBe(false);
  });

  test("a queued skill whose shape is gone by the time it resolves is wasted, nothing spent", () => {
    const { ctx } = makeCtx(1);
    const hero = ctx.party[0]!;
    const cls = getClass(hero.classId);
    const formSkill = skill("rv-form-skill", 1, { forms: ["rv-small"], mpCost: 3, cooldownTurns: 2 });
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 100000;
    rat.attack = 0;
    cls.skills.push(formSkill);
    hero.unlockedSkillIds.push(formSkill.id);
    try {
      hero.mp = 20;
      const combat = startCombat("r1", [rat.id], ctx, false);
      wearShape(hero, "rv-small", []);
      expect(queueAction(combat, { kind: "character", id: hero.id }, formSkill.id, [{ kind: "monster", id: rat.id }], ctx)).toBeNull();
      leaveForm(hero, []);
      resolveRound(combat, ctx);
      expect(hero.mp).toBe(20);
      expect(hero.cooldownsRemaining[formSkill.id] ?? 0).toBe(0);
      expect(combat.log.some((e) => e.text.includes("shape it needs is gone"))).toBe(true);
    } finally {
      cls.skills.splice(cls.skills.indexOf(formSkill), 1);
    }
  });

  test("randomOtherEnemy does not re-aim at the corpse of a lone main target", () => {
    const stateAfter = (withExtra: boolean) => {
      const { ctx } = makeCtx(1);
      const hero = ctx.party[0]!;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.hp = 1;
      const combat = startCombat("r1", [rat.id], ctx, false);
      const hit = { kind: "damage" as const, amount: 50, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 };
      applySkillEffects(skill("rv-rand", 1, { effects: withExtra ? [hit, { ...hit, amount: 5, target: "randomOtherEnemy" }] : [hit] }), hero, [rat], combat, ctx, []);
      return ctx.rng.getState();
    };
    expect(stateAfter(true)).toBe(stateAfter(false));
  });
});

describe("passive form bonuses", () => {
  withoutDamageRolls();
  const bonus = (formId: string, over: object = {}) => ({ formId, name: formId, ...over });
  const rankDef = (rank: 1 | 2 | 3, unlockLevel: number, over: Partial<PassiveRankDefinition>): PassiveRankDefinition => ({ rank, unlockLevel, ...over });
  const RANKS: PassiveRankDefinition[] = [
    rankDef(1, 1, { formBonuses: [bonus("fx-own", { healBoostPercent: 10 }), bonus("fx-bear", { maxHpPercent: 20, healBoostPercent: 50 }), bonus("fx-lynx", { critChancePercent: 100 })] }),
    rankDef(2, 5, { formBonuses: [bonus("fx-own", { healBoostPercent: 30 }), bonus("fx-bear", { maxHpPercent: 40 })] }),
    rankDef(3, 10, { formBonuses: [bonus("fx-own", { healBoostPercent: 60 })] }),
  ];
  const ward: StatusEffectDefinition = { id: "fx-fb-ward", name: "fx-fb-ward", description: "", perTurnEffects: [], tickCategory: "statMod", shield: { amount: 100, percent: 0, stat: "defense" } };
  let count = 0;
  beforeAll(() => {
    count = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(ward);
  });
  afterAll(() => {
    STATUS_EFFECTS.length = count;
  });

  function setup(level = 1, ranks: PassiveRankDefinition[] = RANKS) {
    const { ctx } = makeCtx();
    const hero = ctx.party[0]!;
    hero.level = level;
    const cls = getClass(hero.classId);
    const saved = { ranks: cls.passiveSkill.ranks, form: cls.defaultFormId };
    cls.passiveSkill.ranks = ranks;
    cls.defaultFormId = "fx-own";
    return { ctx, hero, restore: () => ((cls.passiveSkill.ranks = saved.ranks), (cls.defaultFormId = saved.form)) };
  }
  const withHero = (body: (s: ReturnType<typeof setup>) => void, level = 1, ranks?: PassiveRankDefinition[]) => {
    const s = setup(level, ranks);
    try {
      body(s);
    } finally {
      s.restore();
    }
  };
  const give = (hero: Character, id: string) => wearShape(hero, id, []);
  /** Starts a fight with the hero still in the shape it wore. */
  const fight = (ctx: ReturnType<typeof setup>["ctx"], hero: Character, ratId: string) => {
    const worn = hero.form?.shape.formId;
    const combat = startCombat("r1", [ratId], ctx, false);
    if (worn) wearShape(hero, worn, []);
    return combat;
  };
  const own = (hero: { classId: string }, slot: number, effects: object[]) => ({ ...getClass(hero.classId).skills.find((x) => x.slot === slot)!, effects }) as SkillDefinition;

  test("passiveFormBonus reads the entry of the active form at the owner's rank", () => {
    withHero(({ hero }) => {
      expect(passiveFormBonus(hero)).toMatchObject({ healBoostPercent: 10 });
      give(hero, "fx-bear");
      expect(passiveFormBonus(hero)).toMatchObject({ maxHpPercent: 20 });
      wearOverlay(hero, "fx-over", 2, []);
      expect(passiveFormBonus(hero)?.formId).toBe("fx-bear");
    });
    withHero(({ hero }) => {
      give(hero, "fx-bear");
      expect(passiveFormBonus(hero)).toMatchObject({ maxHpPercent: 40 });
    }, 5);
    withHero(({ hero }) => {
      give(hero, "fx-bear");
      expect(passiveFormBonus(hero)).toBeUndefined();
      expect(passiveFormBonus(spawnMonster("dungeon-rat", 1) as never)).toBeUndefined();
    }, 10);
  });

  describe("max HP", () => {
    const hero200 = (h: ReturnType<typeof setup>["hero"]) => {
      h.maxHp = 200;
      h.hp = 100;
    };
    let before: number[] = [];
    const shapes = () => ["fx-bear", "fx-lynx"].map((id) => getForm(id).statPercent);
    beforeAll(() => {
      before = shapes().map((p) => p.maxHp);
      for (const p of shapes()) p.maxHp = 200;
    });
    afterAll(() => shapes().forEach((p, k) => (p.maxHp = before[k]!)));

    test("raises the shape's max HP percent, keeps the HP share going in, and expiry undoes the max HP", () => {
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-bear");
        expect(hero.maxHp).toBe(440);
        expect(hero.hp).toBe(220);
        expect(hero.form!.shape.statAmounts).toEqual({ maxHp: 240 });
        leaveForm(hero, []);
        expect([hero.maxHp, hero.hp]).toEqual([200, 200]);
      });
    });

    test("another form gets nothing, and the rank sets the amount", () => {
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-lynx");
        expect(hero.maxHp).toBe(400);
      });
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-bear");
        expect(hero.maxHp).toBe(480);
      }, 5);
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-bear");
        expect(hero.maxHp).toBe(400);
      }, 10);
    });

    test("a character whose passive declares nothing is unchanged", () => {
      withHero(({ ctx }) => {
        const other = ctx.party[1]!;
        other.maxHp = 200;
        give(other, "fx-bear");
        expect(other.maxHp).toBe(400);
      });
    });
  });

  describe("healing and shields", () => {
    const heal = (hero: ReturnType<typeof setup>["hero"], ctx: ReturnType<typeof setup>["ctx"], used: SkillDefinition) => {
      const combat = fight(ctx, hero, spawnInto(ctx, "dungeon-rat").id);
      hero.maxHp = 100000;
      hero.hp = 1;
      applySkillEffects(used, hero, [hero], combat, ctx, []);
      return hero.hp - 1;
    };
    const healing = { kind: "heal", amount: 100 };
    const placing = { kind: "applyStatusEffect", statusEffectId: "fx-fb-ward", durationTurns: 3 };
    const shield = (hero: ReturnType<typeof setup>["hero"], ctx: ReturnType<typeof setup>["ctx"], used: SkillDefinition) => {
      remove(hero, "fx-fb-ward");
      applySkillEffects(used, hero, [hero], fight(ctx, hero, spawnInto(ctx, "dungeon-rat").id), ctx, []);
      return hero.activeStatusEffects.find((s) => s.statusEffectId === "fx-fb-ward")?.shieldRemaining;
    };

    test("own-shape and bear heals and shields are boosted by their form's percent, and the rank picks it", () => {
      withHero(({ ctx, hero }) => {
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(110);
        expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(110);
        give(hero, "fx-bear");
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(150);
        expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(150);
      });
      withHero(({ ctx, hero }) => {
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(130);
        expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(130);
      }, 5);
    });

    test("a form with no healing bonus, or none at the rank, heals and shields unboosted", () => {
      withHero(({ ctx, hero }) => {
        give(hero, "fx-lynx");
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(100);
        expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(100);
      });
      withHero(({ ctx, hero }) => {
        give(hero, "fx-bear");
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(100);
      }, 10);
    });

    test("a character with no form is not boosted", () => {
      withHero(({ ctx, hero }) => {
        const cls = getClass(hero.classId);
        delete cls.defaultFormId;
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(100);
        expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(100);
      });
    });

    test("an item is not boosted", () => {
      withHero(({ ctx, hero }) => {
        const item = skill("fx-fb-item", 0, { fromItem: true, effects: [healing as never] });
        expect(heal(hero, ctx, item)).toBe(100);
        expect(shield(hero, ctx, skill("fx-fb-item", 0, { fromItem: true, effects: [placing as never] }))).toBe(100);
      });
    });

    test("a heal-boost passive that is not a form bonus boosts heals and not shields", () => {
      withHero(
        ({ ctx, hero }) => {
          expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(150);
          expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(100);
        },
        1,
        [rankDef(1, 1, { healBoostPercent: 50 }), rankDef(2, 5, {}), rankDef(3, 10, {})]
      );
    });

    test("the passive boost and the form bonus add together on a heal", () => {
      withHero(
        ({ ctx, hero }) => {
          expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(160);
          expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(110);
        },
        1,
        [rankDef(1, 1, { healBoostPercent: 50, formBonuses: [bonus("fx-own", { healBoostPercent: 10 })] }), rankDef(2, 5, {}), rankDef(3, 10, {})]
      );
    });
  });

  describe("crit chance", () => {
    const hit = { kind: "damage", amount: 20, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 };
    function dealt(seed: number, formId: string | undefined, level = 1, used?: (hero: ReturnType<typeof setup>["hero"]) => SkillDefinition): number {
      let result = 0;
      const s = setup(level);
      try {
        const rat = spawnInto(s.ctx, "dungeon-rat");
        rat.maxHp = rat.hp = 100000;
        const hero = s.ctx.party[0]!;
        if (formId) give(hero, formId);
        applySkillEffects((used ?? ((h) => own(h, 0, [hit])))(hero), hero, [rat], fight(s.ctx, hero, rat.id), s.ctx, []);
        result = 100000 - rat.hp;
      } finally {
        s.restore();
      }
      return result;
    }
    const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
    const plain = () => dealt(1, undefined);

    test("a 100 bonus always crits in its form and never outside it", () => {
      const base = plain();
      expect(seeds.every((n) => dealt(n, "fx-lynx") > base)).toBe(true);
      expect(seeds.every((n) => dealt(n, "fx-bear") === base)).toBe(true);
      expect(seeds.every((n) => dealt(n, undefined) === base)).toBe(true);
    });

    test("the rank picks the bonus: none at rank 2", () => {
      const base = plain();
      expect(seeds.every((n) => dealt(n, "fx-lynx", 5) === base)).toBe(true);
    });

    test("it never lifts an item's damage", () => {
      const base = plain();
      expect(seeds.every((n) => dealt(n, "fx-lynx", 1, () => skill("fx-fb-item", 0, { fromItem: true, effects: [hit as never] })) === base)).toBe(true);
    });
  });

  describe("loader", () => {
    const withBonuses = (formBonuses: object[]): CharacterClass => {
      const cls = structuredClone(getClass("knight"));
      cls.defaultFormId = "fx-own";
      cls.skills[1] = { ...cls.skills[1]!, forms: ["fx-own"] };
      cls.skills.push({ ...cls.skills[1]!, id: "fx-fb-s1-bear", forms: ["fx-bear"] });
      cls.passiveSkill.ranks[1]!.formBonuses = formBonuses as never;
      return cls;
    };

    test("a valid declaration passes", () => {
      expect(() => validateClass(withBonuses([bonus("fx-own", { healBoostPercent: 10 }), bonus("fx-bear", { maxHpPercent: 0 })]))).not.toThrow();
    });

    test("an unknown form, an empty name, a bad percent and an empty entry are refused", () => {
      expect(() => validateClass(withBonuses([bonus("fx-nope", { maxHpPercent: 5 })]))).toThrow(/unknown form "fx-nope"/);
      expect(() => validateClass(withBonuses([bonus("fx-own", { name: "", maxHpPercent: 5 })]))).toThrow(/non-empty name/);
      expect(() => validateClass(withBonuses([bonus("fx-own", { maxHpPercent: -1 })]))).toThrow(/0 or more/);
      expect(() => validateClass(withBonuses([bonus("fx-own", { critChancePercent: Number.NaN })]))).toThrow(/0 or more/);
      expect(() => validateClass(withBonuses([bonus("fx-own", { healBoostPercent: Number.POSITIVE_INFINITY })]))).toThrow(/0 or more/);
      expect(() => validateClass(withBonuses([bonus("fx-own")]))).toThrow(/at least one bonus/);
    });
  });

  test("formatPassiveEffect shows each entry in order, parts in a fixed order", () => {
    const passive = getClass("knight").passiveSkill;
    const rank = rankDef(1, 1, {
      formBonuses: [
        { formId: "fx-own", name: "Own shape", healBoostPercent: 15 },
        { formId: "fx-bear", name: "Bear", maxHpPercent: 20 },
        { formId: "fx-lynx", name: "Lynx", critChancePercent: 4 },
      ],
    });
    expect(formatPassiveEffect(passive, rank)).toBe("Own shape — healing and shields +15%. Bear — max HP +20%. Lynx — crit chance +4%.");
    const all = rankDef(1, 1, { formBonuses: [{ formId: "fx-bear", name: "Bear", critChancePercent: 4, healBoostPercent: 15, maxHpPercent: 20 }] });
    expect(formatPassiveEffect(passive, all)).toBe("Bear — max HP +20%, healing and shields +15%, crit chance +4%.");
  });
});
