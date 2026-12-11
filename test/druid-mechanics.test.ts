import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CLASSES, activeFormId, effectiveCombatRole, getClass, getSkill, passiveFormBonus, skillInForm, validateClass } from "../src/data/classes";
import { STATUS_EFFECTS, validateStatusEffect } from "../src/data/statusEffects";
import { applySkillEffects, queueAction, resolveRound, spawnAdditionalSummon, startCombat, withBasicAttackOverride } from "../src/engine/combat";
import { recomputeCharacterStats } from "../src/engine/party";
import { migrateMonsters } from "../src/engine/migration";
import { applyStatusEffectToActor, expireStatusEffect, resolveSkillEffect, tickDotEffects, tickStatModEffects } from "../src/engine/resolver";
import { Game } from "../src/engine/game";
import { SLOT_IDS, clearSlot, gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { BALANCE } from "../src/data/balanceConfig";
import { skillEntries } from "../src/ui/state";
import { ARTIFACTS } from "../src/data/artifacts";
import { spawnMonster } from "../src/data/monsters";
import { makeCtx, pickAnyAction, spawnInto, withoutDamageRolls } from "./helpers";
import { livingCharacterRefs } from "../src/engine/combat";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import type { CharacterClass, PassiveRankDefinition, SkillDefinition, StatusEffectDefinition } from "../src/types";

const formStatus = (id: string, formId?: string): StatusEffectDefinition => ({ id, name: id, description: "", perTurnEffects: [], endsWithCombat: true, ...(formId ? { formId } : {}) });
const skill = (id: string, slot: number, over: Partial<SkillDefinition> = {}): SkillDefinition =>
  ({ id, name: id, description: "x", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 1 }], slot, unlockLevel: 1, ...over }) as SkillDefinition;

const remove = (actor: { activeStatusEffects: { statusEffectId: string }[] }, id: string) => {
  actor.activeStatusEffects = actor.activeStatusEffects.filter((s) => s.statusEffectId !== id) as never;
};

const statusCount = STATUS_EFFECTS.length;
beforeAll(() => {
  STATUS_EFFECTS.push(formStatus("fx-bear-shape", "fx-bear"), formStatus("fx-lynx-shape", "fx-lynx"), formStatus("fx-no-form"));
});
afterAll(() => {
  STATUS_EFFECTS.length = statusCount;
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
  const apply = (hero: Parameters<typeof applyStatusEffectToActor>[0], id: string) => applyStatusEffectToActor(hero, id, 5, { log: [] });

  test("with no form status the class default is active", () => {
    withForms((hero) => expect(activeFormId(hero)).toBe("fx-own"));
  });

  test("a class without a default form has no active form", () => {
    const { ctx } = makeCtx();
    expect(activeFormId(ctx.party[0]!)).toBeUndefined();
  });

  test("a form status replaces the default, and a status without a formId changes nothing", () => {
    withForms((hero) => {
      apply(hero, "fx-no-form");
      expect(activeFormId(hero)).toBe("fx-own");
      apply(hero, "fx-bear-shape");
      expect(activeFormId(hero)).toBe("fx-bear");
    });
  });

  test("the later of two form statuses wins and the earlier returns when it is removed", () => {
    withForms((hero) => {
      apply(hero, "fx-bear-shape");
      apply(hero, "fx-lynx-shape");
      expect(activeFormId(hero)).toBe("fx-lynx");
      remove(hero, "fx-lynx-shape");
      expect(activeFormId(hero)).toBe("fx-bear");
      remove(hero, "fx-bear-shape");
      expect(activeFormId(hero)).toBe("fx-own");
    });
  });

  test("a monster has a form only through a form status", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    applyStatusEffectToActor(rat, "fx-bear-shape", 5, { log: [] });
    expect(activeFormId(rat)).toBe("fx-bear");
    expect(activeFormId(spawnInto(ctx, "dungeon-rat"))).toBeUndefined();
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
      applyStatusEffectToActor(hero, "fx-bear-shape", 5, { log: [] });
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
      applyStatusEffectToActor(hero, "fx-bear-shape", 5, { log: [] });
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
      applyStatusEffectToActor(hero, "fx-bear-shape", 5, { log: [] });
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
      applyStatusEffectToActor(hero, "fx-bear-shape", 9, { log: [] });
      resolveRound(combat, ctx);
      expect(hero.cooldownsRemaining[ownOnly.id]).toBe(2);
      resolveRound(combat, ctx);
      resolveRound(combat, ctx);
      expect(hero.cooldownsRemaining[ownOnly.id]).toBe(0);
      remove(hero, "fx-bear-shape");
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

  test("a form the class and statuses do not know throws", () => {
    const cls = formsClass();
    cls.skills[1]!.forms = ["no-such-form"];
    expect(() => validateClass(cls)).toThrow(/unknown form "no-such-form"/);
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

  test("the live classes are untouched", () => {
    expect(CLASSES.filter((c) => c.id !== "druid").every((c) => c.skills.length === 7 && c.defaultFormId === undefined)).toBe(true);
  });
});

describe("form stat profiles", () => {
  let profileCount = 0;
  const prof = (id: string, over: Partial<StatusEffectDefinition>): StatusEffectDefinition => ({ ...formStatus(id), ...over });
  beforeAll(() => {
    profileCount = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(
      prof("fx-p-atk", { statProfile: { percent: { attack: 150 } } }),
      prof("fx-p-atk2", { statProfile: { percent: { attack: 200 } } }),
      prof("fx-p-all", { statProfile: { percent: { attack: 150, defense: 50, speed: 200, magicPower: 0, aggro: 300, maxHp: 200 } } }),
      prof("fx-p-gain", { statProfile: { percent: { attack: 100 }, gains: [{ from: "defense", to: "attack", percent: 50 }] } }),
      prof("fx-p-hp", { statProfile: { percent: { maxHp: 200 } } }),
      prof("fx-p-hp-half", { statProfile: { percent: { maxHp: 50 } } }),
      prof("fx-p-hp-tiny", { statProfile: { percent: { maxHp: 1 } } }),
      prof("fx-buff-atk", { perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: 10 }] })
    );
  });
  afterAll(() => {
    STATUS_EFFECTS.length = profileCount;
  });

  const hero = () => {
    const h = makeCtx().ctx.party[0]!;
    h.attack = 40;
    h.defense = 20;
    h.speed = 10;
    h.magicPower = 10;
    h.aggro = 5;
    h.maxHp = 200;
    h.hp = 200;
    return h;
  };
  const give = (h: ReturnType<typeof hero>, id: string) => applyStatusEffectToActor(h, id, 5, { log: [] });
  const entry = (h: ReturnType<typeof hero>, id: string) => h.activeStatusEffects.find((s) => s.statusEffectId === id)!;
  const expire = (h: ReturnType<typeof hero>, id: string) => expireStatusEffect(h, entry(h, id), { log: [] });

  test("percent sets a stat to that percent of its base, and expiry returns it", () => {
    const h = hero();
    give(h, "fx-p-atk");
    expect(h.attack).toBe(60);
    expect(entry(h, "fx-p-atk").profileAmounts).toEqual({ attack: 20 });
    expect(entry(h, "fx-p-atk").appliedAmounts).toEqual({});
    expire(h, "fx-p-atk");
    expect(h.attack).toBe(40);
  });

  test("every stat in percent is reshaped, including maxHp, and all return", () => {
    const h = hero();
    give(h, "fx-p-all");
    expect([h.attack, h.defense, h.speed, h.magicPower, h.aggro, h.maxHp]).toEqual([60, 10, 20, 0, 15, 400]);
    expire(h, "fx-p-all");
    expect([h.attack, h.defense, h.speed, h.magicPower, h.aggro, h.maxHp, h.hp]).toEqual([40, 20, 10, 10, 5, 200, 200]);
  });

  test("a buff already on the bearer is not copied into the form", () => {
    const h = hero();
    give(h, "fx-buff-atk");
    expect(h.attack).toBe(50);
    give(h, "fx-p-atk");
    expect(entry(h, "fx-p-atk").profileAmounts).toEqual({ attack: 20 });
    expect(h.attack).toBe(70);
    expire(h, "fx-p-atk");
    expect(h.attack).toBe(50);
    expect(entry(h, "fx-buff-atk").appliedAmounts).toEqual({ attack: 10 });
    expire(h, "fx-buff-atk");
    expect(h.attack).toBe(40);
  });

  test("gains adds a percent of one base stat to another, read before any delta lands", () => {
    const h = hero();
    give(h, "fx-p-gain");
    expect(h.attack).toBe(50);
    expect(entry(h, "fx-p-gain").profileAmounts).toEqual({ attack: 10 });
    expire(h, "fx-p-gain");
    expect(h.attack).toBe(40);
  });

  test("HP keeps its share of max HP on apply and on undo", () => {
    const h = hero();
    h.hp = 100;
    give(h, "fx-p-hp");
    expect([h.maxHp, h.hp]).toEqual([400, 200]);
    expire(h, "fx-p-hp");
    expect([h.maxHp, h.hp]).toEqual([200, 100]);
  });

  test("a fallen bearer stays at 0 HP, and a living one keeps at least 1", () => {
    const fallen = hero();
    fallen.hp = 0;
    give(fallen, "fx-p-hp");
    expect(fallen.hp).toBe(0);
    expire(fallen, "fx-p-hp");
    expect(fallen.hp).toBe(0);
    const low = hero();
    low.hp = 1;
    give(low, "fx-p-hp-tiny");
    expect([low.maxHp, low.hp]).toEqual([2, 1]);
    expire(low, "fx-p-hp-tiny");
    expect([low.maxHp, low.hp]).toEqual([200, 1]);
    const shrunk = hero();
    shrunk.hp = 1;
    give(shrunk, "fx-p-hp-half");
    expect(shrunk.hp).toBe(1);
  });

  test("a refresh keeps the profile and does not apply it twice", () => {
    const h = hero();
    give(h, "fx-p-atk");
    const before = entry(h, "fx-p-atk").profileAmounts;
    give(h, "fx-p-atk");
    expect(h.activeStatusEffects).toHaveLength(1);
    expect(h.attack).toBe(60);
    expect(entry(h, "fx-p-atk").profileAmounts).toEqual(before);
    expire(h, "fx-p-atk");
    expect(h.attack).toBe(40);
  });

  test("layered forms stack, and each removal undoes only its own, in either order", () => {
    const h = hero();
    give(h, "fx-p-atk");
    give(h, "fx-p-atk2");
    expect(h.attack).toBe(100);
    expire(h, "fx-p-atk2");
    expect(h.attack).toBe(60);
    expire(h, "fx-p-atk");
    expect(h.attack).toBe(40);
    const g = hero();
    give(g, "fx-p-atk");
    give(g, "fx-p-atk2");
    expire(g, "fx-p-atk");
    expect(g.attack).toBe(80);
    expire(g, "fx-p-atk2");
    expect(g.attack).toBe(40);
  });

  test("a recompute keeps the profile", () => {
    const h = hero();
    give(h, "fx-p-all");
    const shaped = [h.attack, h.defense, h.speed, h.magicPower, h.aggro, h.maxHp];
    const unshaped = hero();
    recomputeCharacterStats(h, 100, null);
    recomputeCharacterStats(unshaped, 100, null);
    expect(h.attack - unshaped.attack).toBe(entry(h, "fx-p-all").profileAmounts!.attack!);
    expect(h.maxHp - unshaped.maxHp).toBe(entry(h, "fx-p-all").profileAmounts!.maxHp!);
    expect(shaped).toHaveLength(6);
    expire(h, "fx-p-all");
    recomputeCharacterStats(h, 100, null);
    expect(h.attack).toBe(unshaped.attack);
  });

  test("a JSON round trip keeps profileAmounts and a recompute agrees", () => {
    const h = hero();
    give(h, "fx-p-all");
    recomputeCharacterStats(h, 100, null);
    const loaded = JSON.parse(JSON.stringify(h)) as typeof h;
    expect(loaded.activeStatusEffects[0]!.profileAmounts).toEqual(h.activeStatusEffects[0]!.profileAmounts);
    const { attack, maxHp, aggro } = loaded;
    recomputeCharacterStats(loaded, 100, null);
    expect([loaded.attack, loaded.maxHp, loaded.aggro]).toEqual([attack, maxHp, aggro]);
  });
});

describe("form combat role", () => {
  let roleCount = 0;
  beforeAll(() => {
    roleCount = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(
      { ...formStatus("fx-r-guard"), combatRole: "guard" },
      { ...formStatus("fx-r-magic"), combatRole: "magic" },
      ...["fx-r-a", "fx-r-m", "fx-r-g"].map((id) => formStatus(id))
    );
  });
  afterAll(() => {
    STATUS_EFFECTS.length = roleCount;
  });
  const give = (h: Parameters<typeof applyStatusEffectToActor>[0], id: string) => applyStatusEffectToActor(h, id, 5, { log: [] });

  test("effectiveCombatRole: class role by default, the latest declared form role wins, and it falls back", () => {
    const h = makeCtx().ctx.party.find((c) => getClass(c.classId).combatRole === "attack")!;
    expect(effectiveCombatRole(h)).toBe("attack");
    give(h, "fx-no-form");
    expect(effectiveCombatRole(h)).toBe("attack");
    give(h, "fx-r-guard");
    expect(effectiveCombatRole(h)).toBe("guard");
    give(h, "fx-r-magic");
    expect(effectiveCombatRole(h)).toBe("magic");
    remove(h, "fx-r-magic");
    expect(effectiveCombatRole(h)).toBe("guard");
    remove(h, "fx-r-guard");
    expect(effectiveCombatRole(h)).toBe("attack");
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
    give(target, "fx-r-guard");
    applySkillEffects(roleBuff, ctx.party[0]!, [target], combat, ctx, combat.log);
    expect(landed()).toEqual(["fx-r-g"]);
  });
});

describe("status profile and role validation", () => {
  const ok = formStatus("fx-v");
  test("a valid profile and role pass", () => {
    expect(() => validateStatusEffect({ ...ok, combatRole: "magic", statProfile: { percent: { attack: 0, maxHp: 150 }, gains: [{ from: "defense", to: "attack", percent: 20 }] } })).not.toThrow();
  });
  test("an unknown role throws", () => {
    expect(() => validateStatusEffect({ ...ok, combatRole: "tank" as never })).toThrow(/combatRole/);
  });
  test("a bad percent throws", () => {
    expect(() => validateStatusEffect({ ...ok, statProfile: { percent: { attack: -1 } } })).toThrow(/percent/);
    expect(() => validateStatusEffect({ ...ok, statProfile: { percent: { attack: Number.NaN } } })).toThrow(/percent/);
    expect(() => validateStatusEffect({ ...ok, statProfile: { gains: [{ from: "attack", to: "defense", percent: Infinity }] } })).toThrow(/percent/);
  });
  test("an unknown stat throws", () => {
    expect(() => validateStatusEffect({ ...ok, statProfile: { percent: { luck: 100 } as never } })).toThrow(/unknown stat/);
    expect(() => validateStatusEffect({ ...ok, statProfile: { gains: [{ from: "luck" as never, to: "attack", percent: 10 }] } })).toThrow(/unknown stat/);
    expect(() => validateStatusEffect({ ...ok, statProfile: { gains: [{ from: "attack", to: "luck" as never, percent: 10 }] } })).toThrow(/unknown stat/);
  });
});

describe("shifting into a chosen form", () => {
  let shiftCount = 0;
  const own = { buffStatusId: "fx-sh-b-own", buffDurationTurns: 2 };
  const bear = { formStatusId: "fx-sh-bear", buffStatusId: "fx-sh-b-bear", buffDurationTurns: 2 };
  const lynx = { formStatusId: "fx-sh-lynx", buffStatusId: "fx-sh-b-lynx", buffDurationTurns: 3 };
  const shift = skill("fx-shift", 1, { target: "self", effects: [{ kind: "shiftForm", formChoices: [own, bear, lynx] }] });
  const buff = (id: string, stat: "attack" | "defense" | "speed" | "magicPower") =>
    ({ id, name: id, description: "", tickCategory: "special", endsWithCombat: true, perTurnEffects: [{ kind: "modifyCombatStat", combatStat: stat, amount: 5 }] }) as StatusEffectDefinition;

  beforeAll(() => {
    shiftCount = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(
      { ...formStatus("fx-sh-bear", "fx-bear"), statProfile: { percent: { attack: 150, maxHp: 200 } } },
      { ...formStatus("fx-sh-lynx", "fx-lynx"), statProfile: { percent: { speed: 200, defense: 50 } } },
      buff("fx-sh-b-own", "magicPower"),
      buff("fx-sh-b-bear", "defense"),
      buff("fx-sh-b-lynx", "speed")
    );
  });
  afterAll(() => {
    STATUS_EFFECTS.length = shiftCount;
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
    const cast = (pick?: string | null) => {
      const err = queueAction(combat, me, shift.id, [me], ctx, pick === undefined ? {} : { formStatusId: pick });
      return err;
    };
    const round = (pick: string | null) => {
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
      expect(s.cast("fx-bear-shape")).toEqual({ reason: "That shape is not on offer." });
      expect(s.cast("no-such-status")).toEqual({ reason: "That shape is not on offer." });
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
      expect(queueAction(s.combat, s.me, plain.id, target, s.ctx, { formStatusId: null })).toEqual({ reason: "That shape is not on offer." });
      expect(queueAction(s.combat, s.me, plain.id, target, s.ctx)).toBeNull();
      getClass(s.hero.classId).skills.splice(getClass(s.hero.classId).skills.indexOf(plain), 1);
    } finally {
      s.restore();
    }
  });

  test("the form the caster already has is refused, for an animal and for the own shape", () => {
    const s = setup();
    try {
      expect(s.cast(null)).toEqual({ reason: "Already in that shape." });
      expect(s.combat.queuedActions).toHaveLength(0);
      applyStatusEffectToActor(s.hero, "fx-sh-bear", 5, { log: [] });
      expect(s.cast("fx-sh-bear")).toEqual({ reason: "Already in that shape." });
      expect(s.combat.queuedActions).toHaveLength(0);
      expect(s.cast("fx-sh-lynx")).toBeNull();
      expect(s.combat.queuedActions).toHaveLength(1);
    } finally {
      s.restore();
    }
  });

  test("a legal pick queues with the pick on the action, null included", () => {
    const s = setup();
    try {
      expect(s.cast("fx-sh-bear")).toBeNull();
      expect(s.combat.queuedActions[0]!.formStatusId).toBe("fx-sh-bear");
      s.combat.queuedActions.length = 0;
      applyStatusEffectToActor(s.hero, "fx-sh-bear", 5, { log: [] });
      expect(s.cast(null)).toBeNull();
      expect(s.combat.queuedActions[0]).toHaveProperty("formStatusId", null);
    } finally {
      s.restore();
    }
  });

  test("resolving shifts the form: new status and profile in, the buff lands, no old form left", () => {
    const s = setup();
    try {
      s.round("fx-sh-bear");
      expect(activeFormId(s.hero)).toBe("fx-bear");
      expect(s.ids()).toEqual(["fx-sh-bear", "fx-sh-b-bear"]);
      expect(s.stats()).toEqual([60, 25, 10, 10, 5, 400, 400]);
      const buffEntry = s.hero.activeStatusEffects.find((a) => a.statusEffectId === "fx-sh-b-bear")!;
      expect([buffEntry.turnsRemaining, buffEntry.durationTurns]).toEqual([2, 2]);
      s.round("fx-sh-lynx");
      expect(activeFormId(s.hero)).toBe("fx-lynx");
      expect(s.ids().filter((id) => id === "fx-sh-bear")).toEqual([]);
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
      const entry = s.hero.activeStatusEffects.find((a) => a.statusEffectId === "fx-sh-bear")!;
      expect(entry.turnsRemaining).toBeUndefined();
      expect(entry.durationTurns).toBeUndefined();
      for (let i = 0; i < 3; i++) resolveRound(s.combat, s.ctx);
      expect(activeFormId(s.hero)).toBe("fx-bear");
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
      s.round(null);
      expect(activeFormId(s.hero)).toBe("fx-own");
      expect(s.ids()).not.toContain("fx-sh-bear");
      expect(s.ids()).not.toContain("fx-sh-lynx");
      for (const active of [...s.hero.activeStatusEffects]) expireStatusEffect(s.hero, active, { log: [] });
      expect(s.stats()).toEqual(before);
      expect(s.hero.activeStatusEffects).toEqual([]);
    } finally {
      s.restore();
    }
  });

  test("a form layered by a plain apply is kept by an unrelated removal and dropped by the next shift", () => {
    const s = setup();
    try {
      s.round("fx-sh-bear");
      const log = { log: [] as never[] };
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "fx-sh-lynx", durationTurns: 5 }, s.hero, s.hero, log);
      expect(s.ids()).toContain("fx-sh-bear");
      expect(s.ids()).toContain("fx-sh-lynx");
      expect(activeFormId(s.hero)).toBe("fx-lynx");
      resolveSkillEffect({ kind: "removeStatusEffect", statusEffectId: "fx-no-form" }, s.hero, s.hero, log);
      resolveSkillEffect({ kind: "removeStatusEffect", removesHarmfulDots: true }, s.hero, s.hero, log);
      expect(s.ids()).toContain("fx-sh-bear");
      expect(s.ids()).toContain("fx-sh-lynx");
      s.round(null);
      expect(s.ids()).not.toContain("fx-sh-bear");
      expect(s.ids()).not.toContain("fx-sh-lynx");
      expect(activeFormId(s.hero)).toBe("fx-own");
      for (const active of [...s.hero.activeStatusEffects]) expireStatusEffect(s.hero, active, { log: [] });
      expect(s.stats()).toEqual([40, 20, 10, 10, 5, 200, 200]);
    } finally {
      s.restore();
    }
  });

  test("the shift resolves in speed order: a faster monster acts while the old form is still on", () => {
    const s = setup();
    try {
      applyStatusEffectToActor(s.hero, "fx-sh-bear", 5, { log: [] });
      s.rat.speed = 1000;
      s.rat.attack = 1;
      expect(s.cast("fx-sh-lynx")).toBeNull();
      resolveRound(s.combat, s.ctx);
      const texts = s.combat.log.map((l) => l.text);
      const ratActs = texts.findIndex((x) => x.startsWith(`${s.rat.name} attacks`));
      const bearGone = texts.findIndex((x) => x.includes("fx-sh-bear") && x.toLowerCase().includes("expire"));
      expect(ratActs).toBeGreaterThanOrEqual(0);
      expect(bearGone).toBeGreaterThan(ratActs);
      expect(activeFormId(s.hero)).toBe("fx-lynx");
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
      expect(game.queue(me, shift.id, [me], { formStatusId: "fx-sh-bear" })).toBeNull();
      resolveRound(game.state.combat!, game.ctx);
      const loaded = reload(game).ctx.party[0]!;
      expect(activeFormId(loaded)).toBe("fx-bear");
      expect(loaded.activeStatusEffects.map((a) => a.statusEffectId)).toEqual(["fx-sh-bear", "fx-sh-b-bear"]);
      expect([loaded.attack, loaded.maxHp, loaded.hp]).toEqual([hero.attack, hero.maxHp, hero.hp]);
      expect(loaded.activeStatusEffects[0]!.profileAmounts).toEqual(hero.activeStatusEffects[0]!.profileAmounts);
    });

    test("a queued shift survives a save round trip and resolves to the same form", () => {
      const { game, me } = fight();
      expect(game.queue(me, shift.id, [me], { formStatusId: "fx-sh-lynx" })).toBeNull();
      const resumed = reload(game);
      const queued = resumed.state.combat!.queuedActions;
      expect(queued).toHaveLength(1);
      expect(queued[0]!.formStatusId).toBe("fx-sh-lynx");
      resolveRound(resumed.state.combat!, resumed.ctx);
      expect(activeFormId(resumed.ctx.party[0]!)).toBe("fx-lynx");
    });

    test("a queued pick for the own shape (null) survives a save round trip", () => {
      const { game, hero, me } = fight();
      applyStatusEffectToActor(hero, "fx-sh-bear", 5, { log: [] });
      expect(game.queue(me, shift.id, [me], { formStatusId: null })).toBeNull();
      const resumed = reload(game);
      expect(resumed.state.combat!.queuedActions[0]).toHaveProperty("formStatusId", null);
    });

    test("a save whose queued pick names no status is invalid", () => {
      const { game, me } = fight();
      expect(game.queue(me, shift.id, [me], { formStatusId: "fx-sh-bear" })).toBeNull();
      expect(isSaveStateValid(game.state)).toBe(true);
      game.state.combat!.queuedActions[0]!.formStatusId = "no-such-status";
      expect(isSaveStateValid(game.state)).toBe(false);
      game.state.combat!.queuedActions[0]!.formStatusId = 7 as never;
      expect(isSaveStateValid(game.state)).toBe(false);
    });

    test("the form ends with the fight and the character is back in its own shape", () => {
      const { game, hero, rat, me } = fight();
      const before = [hero.attack, hero.defense, hero.speed, hero.maxHp, hero.hp];
      expect(game.queue(me, shift.id, [me], { formStatusId: "fx-sh-bear" })).toBeNull();
      resolveRound(game.state.combat!, game.ctx);
      expect(activeFormId(hero)).toBe("fx-bear");
      rat.hp = 0;
      game.state.combat!.phase = "over";
      expect(game.clearFinishedCombat()).toBe(false);
      expect(game.state.combat).toBeNull();
      expect(hero.activeStatusEffects.map((a) => a.statusEffectId)).not.toContain("fx-sh-bear");
      expect(activeFormId(hero)).toBe("fx-own");
      expect([hero.attack, hero.defense, hero.speed, hero.maxHp, hero.hp]).toEqual(before);
    });
  });
});

describe("shiftForm validation", () => {
  let validationCount = 0;
  beforeAll(() => {
    validationCount = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(formStatus("fx-sv-form", "fx-sv"), formStatus("fx-sv-buff"));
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
  const good = { formStatusId: "fx-sv-form", buffStatusId: "fx-sv-buff", buffDurationTurns: 2 };

  test("valid choices pass, with and without a form status", () => {
    expect(() => validateClass(withChoices([good, { buffStatusId: "fx-sv-buff", buffDurationTurns: 1 }]))).not.toThrow();
  });
  test("empty or missing choices throw", () => {
    expect(() => validateClass(withChoices([]))).toThrow(/non-empty "formChoices"/);
    expect(() => validateClass(withChoices(undefined))).toThrow(/non-empty "formChoices"/);
  });
  test("an unknown formStatusId throws, and so does one that is not a form", () => {
    expect(() => validateClass(withChoices([{ ...good, formStatusId: "no-such" }]))).toThrow(/unknown formStatusId "no-such"/);
    expect(() => validateClass(withChoices([{ ...good, formStatusId: "fx-sv-buff" }]))).toThrow(/not a form status/);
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

    test("a monster's intact shell counts the hit", () => {
      const { ctx, hero, caster } = setup();
      const boss = spawnMonster("ancient-golem", 1, { tier: "elite" });
      ctx.monsters.push(boss);
      place("fx-ward-big", caster, boss);
      boss.shell = { state: "intact", hitsLeft: 3, ownTurnsSinceBreak: 0 };
      strike(10, hero, boss);
      expect(boss.shell.hitsLeft).toBe(2);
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

    test("a thrown die's artifact lifesteal draws on the damage that got through", () => {
      const { ctx, caster, rat } = setup();
      const jester = ctx.party.find((c) => c.classId === "jester")!;
      const cloak = ARTIFACTS.find((a) => a.id === "bloodthirsty-blade")!;
      const percent = (cloak.effects[0] as { percent: number }).percent;
      jester.maxHp = 1000;
      jester.hp = 500;
      jester.equippedArtifactIds = [cloak.id];
      const combat = startCombat("r1", [rat.id], ctx, false);
      jester.dice = 1;
      place("fx-ward", caster, rat);
      const die = skill("fx-sh-die", 1, { effects: [{ kind: "throwDice", amount: 40, offenseMultiplierPercent: 0, damageRollFaces: [100] }] });
      applySkillEffects(die, jester, [rat], combat, ctx, []);
      expect(rat.hp).toBe(990);
      expect(jester.hp).toBe(500 + Math.round((10 * percent) / 100));
    });

    test("an artifact reflect on a shielded bearer turns back the damage that got through", () => {
      const { ctx, hero, caster, rat } = setup();
      const combat = startCombat("r1", [rat.id], ctx, false);
      hero.equippedArtifactIds = ["spiked-cloak"];
      place("fx-ward", caster, hero);
      applySkillEffects(skill("fx-sh-blow", 1, { effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }] }), rat, [hero], combat, ctx, []);
      expect(hero.hp).toBe(930);
      expect(rat.hp).toBe(993);
    });

    test("a monster's basic attack on a shielded bearer reflects only the damage that got through", () => {
      const { ctx, caster, rat } = setup(4);
      rat.attack = 200;
      const target = ctx.party[0]!;
      target.maxHp = target.hp = 1000;
      target.defense = 0;
      for (const c of ctx.party) {
        c.equippedArtifactIds = ["spiked-cloak"];
        place("fx-ward", caster, c);
      }
      const combat = startCombat("r1", [rat.id], ctx, false);
      const hpBefore = rat.hp;
      resolveRound(combat, ctx);
      const hit = ctx.party.filter((c) => remaining(c, "fx-ward") === undefined || remaining(c, "fx-ward")! < 30);
      expect(hit.length).toBeGreaterThan(0);
      const through = hit.reduce((sum, c) => sum + (c.maxHp - c.hp), 0);
      expect(hpBefore - rat.hp).toBe(Math.round(through * 0.1));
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
    savedCrit = BALANCE.combat.baseCritChancePercent;
    savedVariance = BALANCE.combat.damageVariancePercent;
    BALANCE.combat.baseCritChancePercent = 0;
    BALANCE.combat.damageVariancePercent = 0;
    STATUS_EFFECTS.push(
      { id: "rv-crit", name: "rv-crit", description: "", perTurnEffects: [], endsWithCombat: true, critChancePercent: 100 },
      { id: "rv-mark", name: "rv-mark", description: "", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "defense", amount: -1 }], endsWithCombat: true, harmful: true },
      { id: "rv-small", name: "rv-small", description: "", perTurnEffects: [], endsWithCombat: true, formId: "rv-small", statProfile: { percent: { maxHp: 80 } } },
      { id: "rv-ward", name: "rv-ward", description: "", perTurnEffects: [], endsWithCombat: true, tickCategory: "statMod", shield: { amount: 1000, percent: 0, stat: "defense" } },
      { id: "rv-strike-a", name: "rv-strike-a", description: "", perTurnEffects: [], endsWithCombat: true, basicAttackOverride: { name: "Strike A", amount: 1, offenseMultiplierPercent: 100 } },
      { id: "rv-strike-b", name: "rv-strike-b", description: "", perTurnEffects: [], endsWithCombat: true, basicAttackOverride: { name: "Strike B", amount: 1, offenseMultiplierPercent: 100 } },
      { id: "rv-small-ward", name: "rv-small-ward", description: "", perTurnEffects: [], endsWithCombat: true, tickCategory: "statMod", shield: { amount: 10, percent: 0, stat: "defense" } }
    );
  });
  afterAll(() => {
    STATUS_EFFECTS.length = statusCountBefore;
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

  test("a form that shrinks max HP and ends gives the HP back without a free point", () => {
    const { ctx } = makeCtx(1);
    const hero = ctx.party[0]!;
    hero.activeStatusEffects = [];
    hero.maxHp = 100;
    hero.hp = 7;
    applyStatusEffectToActor(hero, "rv-small", 99, { log: [] });
    expect([hero.maxHp, hero.hp]).toEqual([80, 6]);
    expireStatusEffect(hero, hero.activeStatusEffects.find((s) => s.statusEffectId === "rv-small")!, { log: [] });
    expect([hero.maxHp, hero.hp]).toEqual([100, 7]);
  });

  test("a status whose id left the catalog gives back the deltas of its stat profile too", () => {
    const { ctx } = makeCtx(1);
    const rat = spawnInto(ctx, "dungeon-rat");
    const before = rat.attack;
    rat.attack += 20;
    rat.activeStatusEffects = [{ statusEffectId: "rv-gone-from-catalog", turnsRemaining: 5, durationTurns: 5, appliedAmounts: {}, profileAmounts: { attack: 20 } }];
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
      applyStatusEffectToActor(hero, "rv-small", 99, { log: [] });
      const combat = startCombat("r1", [rat.id], ctx, false);
      expect(queueAction(combat, { kind: "character", id: hero.id }, formSkill.id, [{ kind: "monster", id: rat.id }], ctx)).toBeNull();
      expireStatusEffect(hero, hero.activeStatusEffects.find((s) => s.statusEffectId === "rv-small")!, { log: [] });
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
  const profiled = (id: string, formId: string, percent: object): StatusEffectDefinition => ({ ...formStatus(id, formId), statProfile: { percent } as never });
  let count = 0;
  beforeAll(() => {
    count = STATUS_EFFECTS.length;
    STATUS_EFFECTS.push(formStatus("fx-bear-shape", "fx-bear"), formStatus("fx-lynx-shape", "fx-lynx"), formStatus("fx-no-form"), ward, profiled("fx-fb-bear-p", "fx-bear", { maxHp: 200 }), profiled("fx-fb-bear-plain", "fx-bear", { attack: 100 }), profiled("fx-fb-lynx-p", "fx-lynx", { maxHp: 200 }));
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
  const give = (hero: Parameters<typeof applyStatusEffectToActor>[0], id: string) => applyStatusEffectToActor(hero, id, 5, { log: [] });
  const own = (hero: { classId: string }, slot: number, effects: object[]) => ({ ...getClass(hero.classId).skills.find((x) => x.slot === slot)!, effects }) as SkillDefinition;

  test("passiveFormBonus reads the entry of the active form at the owner's rank", () => {
    withHero(({ hero }) => {
      expect(passiveFormBonus(hero)).toMatchObject({ healBoostPercent: 10 });
      give(hero, "fx-bear-shape");
      expect(passiveFormBonus(hero)).toMatchObject({ maxHpPercent: 20 });
      give(hero, "fx-no-form");
      expect(passiveFormBonus(hero)?.formId).toBe("fx-bear");
    });
    withHero(({ hero }) => {
      give(hero, "fx-bear-shape");
      expect(passiveFormBonus(hero)).toMatchObject({ maxHpPercent: 40 });
    }, 5);
    withHero(({ hero }) => {
      give(hero, "fx-bear-shape");
      expect(passiveFormBonus(hero)).toBeUndefined();
      expect(passiveFormBonus(spawnMonster("dungeon-rat", 1) as never)).toBeUndefined();
    }, 10);
  });

  describe("max HP", () => {
    const hero200 = (h: ReturnType<typeof setup>["hero"]) => {
      h.maxHp = 200;
      h.hp = 100;
    };
    const expireForm = (h: ReturnType<typeof setup>["hero"], id: string) => expireStatusEffect(h, h.activeStatusEffects.find((s) => s.statusEffectId === id)!, { log: [] });

    test("raises the profile's max HP percent while landing, keeps the HP share, and expiry undoes it exactly", () => {
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-fb-bear-p");
        expect(hero.maxHp).toBe(440);
        expect(hero.hp).toBe(220);
        expect(hero.activeStatusEffects.find((s) => s.statusEffectId === "fx-fb-bear-p")!.profileAmounts).toEqual({ maxHp: 240 });
        expireForm(hero, "fx-fb-bear-p");
        expect([hero.maxHp, hero.hp]).toEqual([200, 100]);
      });
    });

    test("a profile with no maxHp percent counts as 100", () => {
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-fb-bear-plain");
        expect(hero.maxHp).toBe(240);
        expireForm(hero, "fx-fb-bear-plain");
        expect(hero.maxHp).toBe(200);
      });
    });

    test("another form's status gets nothing, and the rank sets the amount", () => {
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-fb-lynx-p");
        expect(hero.maxHp).toBe(400);
      });
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-fb-bear-p");
        expect(hero.maxHp).toBe(480);
      }, 5);
      withHero(({ hero }) => {
        hero200(hero);
        give(hero, "fx-fb-bear-p");
        expect(hero.maxHp).toBe(400);
      }, 10);
    });

    test("a character whose passive declares nothing is unchanged", () => {
      withHero(({ ctx }) => {
        const other = ctx.party[1]!;
        other.maxHp = 200;
        give(other, "fx-fb-bear-p");
        expect(other.maxHp).toBe(400);
      });
    });
  });

  describe("healing and shields", () => {
    const heal = (hero: ReturnType<typeof setup>["hero"], ctx: ReturnType<typeof setup>["ctx"], used: SkillDefinition) => {
      hero.maxHp = 100000;
      hero.hp = 1;
      const rat = spawnInto(ctx, "dungeon-rat");
      applySkillEffects(used, hero, [hero], startCombat("r1", [rat.id], ctx, false), ctx, []);
      return hero.hp - 1;
    };
    const healing = { kind: "heal", amount: 100 };
    const placing = { kind: "applyStatusEffect", statusEffectId: "fx-fb-ward", durationTurns: 3 };
    const shield = (hero: ReturnType<typeof setup>["hero"], ctx: ReturnType<typeof setup>["ctx"], used: SkillDefinition) => {
      remove(hero, "fx-fb-ward");
      const rat = spawnInto(ctx, "dungeon-rat");
      applySkillEffects(used, hero, [hero], startCombat("r1", [rat.id], ctx, false), ctx, []);
      return hero.activeStatusEffects.find((s) => s.statusEffectId === "fx-fb-ward")?.shieldRemaining;
    };

    test("own-shape and bear heals and shields are boosted by their form's percent, and the rank picks it", () => {
      withHero(({ ctx, hero }) => {
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(110);
        expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(110);
        give(hero, "fx-bear-shape");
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
        give(hero, "fx-lynx-shape");
        expect(heal(hero, ctx, own(hero, 1, [healing]))).toBe(100);
        expect(shield(hero, ctx, own(hero, 1, [placing]))).toBe(100);
      });
      withHero(({ ctx, hero }) => {
        give(hero, "fx-bear-shape");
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
    function dealt(seed: number, formStatusId: string | undefined, level = 1, used?: (hero: ReturnType<typeof setup>["hero"]) => SkillDefinition): number {
      let result = 0;
      const s = setup(level);
      try {
        const rat = spawnInto(s.ctx, "dungeon-rat");
        rat.maxHp = rat.hp = 100000;
        const hero = s.ctx.party[0]!;
        if (formStatusId) give(hero, formStatusId);
        applySkillEffects((used ?? ((h) => own(h, 0, [hit])))(hero), hero, [rat], startCombat("r1", [rat.id], s.ctx, false), s.ctx, []);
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
      expect(seeds.every((n) => dealt(n, "fx-lynx-shape") > base)).toBe(true);
      expect(seeds.every((n) => dealt(n, "fx-bear-shape") === base)).toBe(true);
      expect(seeds.every((n) => dealt(n, undefined) === base)).toBe(true);
    });

    test("the rank picks the bonus: none at rank 2", () => {
      const base = plain();
      expect(seeds.every((n) => dealt(n, "fx-lynx-shape", 5) === base)).toBe(true);
    });

    test("it never lifts an item's damage", () => {
      const base = plain();
      expect(seeds.every((n) => dealt(n, "fx-lynx-shape", 1, () => skill("fx-fb-item", 0, { fromItem: true, effects: [hit as never] })) === base)).toBe(true);
    });
  });

  describe("loader", () => {
    const withBonuses = (formBonuses: object[]): CharacterClass => {
      const cls = structuredClone(getClass("knight"));
      cls.defaultFormId = "fx-own";
      cls.skills[1] = { ...cls.skills[1]!, forms: ["fx-own"] };
      cls.skills.push({ ...cls.skills[1]!, id: "fx-fb-s1-bear", forms: ["fx-bear"] });
      cls.passiveSkill.ranks[0]!.formBonuses = formBonuses as never;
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
