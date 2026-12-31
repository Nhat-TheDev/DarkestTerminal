import { MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { abilityName, formatAbilityEffect, getAbility, getAbilityAtLevel, validateAbilities } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { getClass } from "../src/data/classes";
import { getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { basicAttackRelease, counterDraw, counterLimit, counterValue, emptyCounter, fillCounter, pendingHeal, shownCounter } from "../src/engine/abilityCounters";
import { castPower, drainLife } from "../src/engine/abilityFight";
import { startCombat } from "../src/engine/combat";
import { castOwnAction, runCharacterTurn } from "../src/engine/combatTurns";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import { Game } from "../src/engine/game";
import { characterBaseStats } from "../src/engine/party";
import { gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { App } from "../src/ui/app";
import { renderMain } from "../src/ui/screens/combat";
import type { ArtifactRoundHooks } from "../src/engine/combat";
import type { AbilityEffect, AbilityLevelEntry, Character, CombatantRef, CounterId, Id, Monster, SkillDefinition, SkillEffect, StatusEffectDefinition } from "../src/types";
import { pinData, artifactFixtures, makeCtx, mockAll, sk, spawnInto, withAbility, withFixture, withoutDamageRolls } from "./helpers";

withoutDamageRolls();
pinData([getStatusEffect("defiance"), { debuffsAttackerOnHit: { statusEffectIds: ["singled-out"], durationTurns: 2 } }]);

const HIT: SkillEffect = { kind: "damage", amount: 100, offenseMultiplierPercent: 0 };

const strike = sk("made-strike", { slot: 1, mpCost: 5, effects: [HIT] }) as SkillDefinition;
const sweep = sk("made-sweep", { slot: 1, mpCost: 5, target: "allEnemies", effects: [HIT] }) as SkillDefinition;
const mend = sk("made-mend", { slot: 1, mpCost: 5, target: "self", effects: [{ kind: "heal", amount: 10, offenseMultiplierPercent: 0 }] }) as SkillDefinition;
const flurry = sk("made-flurry", { target: "allEnemies", effects: [HIT, HIT, HIT] }) as SkillDefinition;
const jab = sk("made-jab", { effects: [HIT] }) as SkillDefinition;

const guarding = { id: "made-guard", name: "made-guard", description: "x", perTurnEffects: [], interceptsForSource: true } as unknown as StatusEffectDefinition;

const STORES: AbilityEffect = { kind: "counter", counter: "stance", on: "hitTaken", amount: 1, limit: 3 };
const SPENDS: AbilityEffect = { kind: "counterDamage", counter: "stance", percent: 10 };
const ALLIES: AbilityEffect = { kind: "counter", counter: "stance", on: "allyHitTaken", amount: 1 };
const STANCE: AbilityEffect[] = [STORES, SPENDS];
const SHIELDS: AbilityEffect = { kind: "counterShieldAllies", counter: "stance", percent: 2 };

const percentMore = (percent: number) => Math.round((100 * (100 + percent)) / 100);

function carrying(effects: AbilityEffect[], body: (give: (hero: Character) => void) => void, levels?: AbilityLevelEntry[]): void {
  withAbility(effects, (id: Id) => body((hero) => (hero.equippedAbilityId = id)), levels);
}

/** A knight and a mage against one foe that casts `skill`; the knight carries `effects`. */
function siege(effects: AbilityEffect[], skill: SkillDefinition, body: (f: ReturnType<typeof setUpSiege>) => void): void {
  carrying(effects, (give) => withFixture([skill], { roles: ["normal"], actionWeights: { normal: { [skill.id]: 1 } } }, () => {
    const f = setUpSiege();
    give(f.hero);
    body(f);
  }));
}

function setUpSiege() {
  const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
  const [hero, ally] = ["knight", "mage"].map((id) => game.state.party.find((c) => c.classId === id)!) as [Character, Character];
  for (const c of game.state.party) {
    c.isAlive = c === hero || c === ally;
    c.hp = c.maxHp = 10_000;
    c.defense = 0;
  }
  const foe = spawnInto(game.ctx, "fixture-boss");
  foe.maxHp = foe.hp = 1_000_000;
  const combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
  game.state.combat = combat;
  game.ctx.rng.next = () => 0.5;
  game.ctx.rng.chance = () => false;
  const held = () => counterValue(hero, "stance", combat);
  /** A round in which only the foe acts; returns the HP the knight lost. */
  const round = (): number => {
    hero.defense = 0;
    const before = hero.hp;
    game.resolve();
    return before - hero.hp;
  };
  const aimAt = (target: Character) => {
    for (const c of [hero, ally]) c.aggro = c === target ? 1_000_000 : 0;
  };
  return { game, combat, hero, ally, foe, held, round, aimAt };
}

/** The hero's own turns against a foe with no defense. */
function fight(classId = "knight") {
  const { ctx } = makeCtx();
  ctx.monsters.length = 0;
  const open = (foe: Monster) => {
    foe.maxHp = foe.hp = 1_000_000;
    foe.defense = 0;
    return foe;
  };
  const foe = open(spawnInto(ctx, "goblin"));
  const hero = ctx.party.find((c) => c.classId === classId)!;
  hero.hp = hero.maxHp = 10_000;
  const combat = startCombat("r1", [foe.id], ctx, false);
  ctx.rng.next = () => 0.5;
  ctx.rng.chance = () => false;
  const ref: CombatantRef = { kind: "character", id: hero.id };
  const lost = (body: () => void): number => {
    const before = foe.hp;
    body();
    return before - foe.hp;
  };
  const act = (skill: SkillDefinition, targets: (Monster | Character)[] = [foe], options: Parameters<typeof castOwnAction>[6] = {}): number =>
    lost(() => castOwnAction(skill, hero, targets, combat, ctx, combat.log, options));
  const hold = (stance: number) => (combat.abilityFight = { [hero.id]: { damagingActions: 0, counters: { stance } } });
  const held = () => counterValue(hero, "stance", combat);
  const another = () => {
    const extra = open(spawnInto(ctx, "goblin"));
    combat.combatants.push({ ref: { kind: "monster", id: extra.id }, speed: extra.speed });
    return extra;
  };
  return { ctx, combat, hero, foe, ref, act, hold, held, lost, another };
}

describe("storing", () => {
  test("stores once per enemy action, up to the limit", () => {
    siege(STANCE, flurry, (f) => {
      for (const stored of [1, 2, 3, 3]) {
        f.round();
        expect(f.held()).toBe(stored);
      }
    });
  });

  test("playback carries the counter as it stood after each action", () => {
    siege(STANCE, flurry, (f) => {
      f.round();
      const seen = f.combat.log.at(-1)!.snapshot!.find((s) => s.id === f.hero.id)!;
      expect(seen.counter).toBe(1);
    });
  });

  test("a fully shielded hit still stores", () => {
    siege(STANCE, jab, (f) => {
      f.aimAt(f.hero);
      f.hero.artifactShields = [{ artifactInstanceId: "made", amount: 100_000, ofAbility: true }];
      expect(f.round()).toBe(0);
      expect(f.held()).toBe(1);
    });
  });

  test("a dodged one does not", () => {
    siege([...STANCE, { kind: "dodgeChance", chance: 50 }], jab, (f) => {
      f.aimAt(f.hero);
      f.game.ctx.rng.chance = () => true;
      expect(f.round()).toBe(0);
      expect(f.held()).toBe(0);
    });
  });

  test("a missed one does not", () => {
    siege(STANCE, jab, (f) => {
      f.aimAt(f.hero);
      f.hero.speed = 1000;
      f.game.ctx.rng.next = () => 0;
      const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
      try {
        expect(f.round()).toBe(0);
      } finally {
        restore();
      }
      expect(f.held()).toBe(0);
    });
  });

  test("an intercepted one does not", () => {
    STATUS_EFFECTS.push(guarding);
    try {
      siege(STANCE, jab, (f) => {
        f.aimAt(f.hero);
        f.hero.activeStatusEffects.push({ statusEffectId: guarding.id, turnsRemaining: 3, sourceId: f.ally.id });
        expect(f.round()).toBe(0);
        expect(f.ally.hp).toBeLessThan(f.ally.maxHp);
        expect(f.held()).toBe(0);
      });
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(guarding), 1);
    }
  });

  test.each<[string, AbilityEffect[], number]>([
    ["stores one with the effect for it", [...STANCE, ALLIES], 1],
    ["stores none without", STANCE, 0],
  ])("an enemy action on allies alone %s", (_, effects, stored) => {
    siege(effects, jab, (f) => {
      f.aimAt(f.ally);
      f.round();
      expect(f.ally.hp).toBeLessThan(f.ally.maxHp);
      expect(f.held()).toBe(stored);
    });
  });

  test("an action that hits the bearer and an ally stores only one", () => {
    siege([...STANCE, ALLIES], flurry, (f) => {
      f.round();
      expect(f.held()).toBe(1);
    });
  });
});

describe("spending", () => {
  test("spending it shields every ally still there for each point, and only then", () => {
    carrying([...STANCE, SHIELDS], (give) => {
      const f = fight();
      give(f.hero);
      const [first, second, lost] = f.ctx.party.filter((c) => c !== f.hero) as [Character, Character, Character];
      applyStatusEffectToActor(lost, STATUS_EFFECTS.find((s) => s.inert)!.id, 9, { log: [] });
      const shield = (c: Character) => (c.artifactShields ?? []).reduce((sum, s) => sum + s.amount, 0);
      f.hold(3);
      f.act(mend, [f.hero]);
      expect([first, second].map(shield)).toEqual([0, 0]);
      f.act(jab);
      const each = Math.round((characterBaseStats(f.hero).maxHp * 2 * 3) / 100);
      expect([f.hero, first, second, lost].map(shield)).toEqual([0, each, each, 0]);
      expect(f.combat.log.map((e) => e.text)).toContain(t("artifact.shieldGranted", { target: first.name, amount: each }));
      f.act(jab);
      expect(shield(first)).toBe(each);
    });
  });

  test("the next damaging action spends all of it", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      f.hold(3);
      expect(f.act(strike)).toBe(percentMore(30));
      expect(f.held()).toBe(0);
      expect(f.act(strike)).toBe(percentMore(0));
    });
  });

  test("on every enemy of an area skill", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      const second = f.another();
      f.hold(2);
      expect(f.act(sweep, [f.foe, second])).toBe(percentMore(20));
      expect(second.maxHp - second.hp).toBe(percentMore(20));
      expect(f.held()).toBe(0);
    });
  });

  test("strikes past a stack cap spend it too", () => {
    const mark = { id: "made-mark", name: "made-mark", description: "x", perTurnEffects: [], stackable: true, maxStacks: 1, harmful: true } as StatusEffectDefinition;
    const overfill = sk("made-overfill", { slot: 1, mpCost: 5, effects: [{ kind: "applyStatusEffect", statusEffectId: mark.id, durationTurns: 3, stackCount: { min: 2, max: 2 }, overflowDamage: { amount: 100, offenseMultiplierPercent: 0, maxHitsPerTarget: 1 } }] }) as SkillDefinition;
    STATUS_EFFECTS.push(mark);
    try {
      carrying(STANCE, (give) => {
        const struck = (stance: number) => {
          const f = fight();
          give(f.hero);
          const second = f.another();
          f.hold(stance);
          f.act(overfill);
          return { damage: second.maxHp - second.hp, held: f.held() };
        };
        expect(struck(2)).toEqual({ damage: Math.round((struck(0).damage * 120) / 100), held: 0 });
      });
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(mark), 1);
    }
  });

  test("a miss and a heal keep it", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      f.hold(3);
      f.act(mend, [f.hero]);
      expect(f.held()).toBe(3);
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
      try {
        expect(f.act(strike)).toBe(0);
      } finally {
        restore();
      }
      expect(f.held()).toBe(3);
    });
  });

  test("an item keeps it", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      f.hold(3);
      f.ctx.inventory["cracker-string"] = 1;
      f.combat.queuedActions = [{ actor: f.ref, source: { kind: "item", itemId: "cracker-string" }, targets: [{ kind: "monster", id: f.foe.id }] }];
      expect(f.lost(() => runCharacterTurn(f.ref, f.combat, f.ctx))).toBeGreaterThan(0);
      expect(f.held()).toBe(3);
    });
  });

  test("a Command keeps it", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      f.hold(3);
      expect(f.act(strike, [f.foe], { commandedOwnerId: f.hero.id })).toBe(percentMore(0));
      expect(f.held()).toBe(3);
    });
  });

  test("a channel pulse keeps it", () => {
    const pulse = sk("made-pulse", { slot: 1, mpCost: 5, target: "allEnemies", effects: [HIT] }) as SkillDefinition;
    const holding = { id: "made-hold", name: "made-hold", description: "x", perTurnEffects: [], channelSkillId: pulse.id } as unknown as StatusEffectDefinition;
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      const classSkills = getClass(f.hero.classId).skills;
      STATUS_EFFECTS.push(holding);
      classSkills.push(pulse);
      try {
        f.hold(3);
        f.hero.activeStatusEffects.push({ statusEffectId: holding.id, turnsRemaining: 3 });
        expect(f.lost(() => runCharacterTurn(f.ref, f.combat, f.ctx))).toBeGreaterThan(0);
        expect(f.held()).toBe(3);
      } finally {
        classSkills.splice(classSkills.indexOf(pulse), 1);
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(holding), 1);
      }
    });
  });

  test("a free cast keeps it", () => {
    const mark = { id: "made-mark", name: "made-mark", description: "x", perTurnEffects: [], stackable: true, maxStacks: 3, harmful: true } as StatusEffectDefinition;
    const burst = sk("made-burst", { slot: 1, mpCost: 5, effects: [HIT] }) as SkillDefinition;
    const curse = sk("made-curse", { slot: 1, mpCost: 5, effects: [{ kind: "applyStatusEffect", statusEffectId: mark.id, durationTurns: 3 }] }) as SkillDefinition;
    carrying(STANCE, (give) => {
      const f = fight("warlock");
      f.hero.level = 100;
      give(f.hero);
      const passive = getClass("warlock").passiveSkill;
      const classSkills = getClass("warlock").skills;
      const restore = mockAll([[passive, { stackBurst: { statusEffectId: mark.id, atStacks: 1, removeStacks: 1, skillId: burst.id } }]]);
      STATUS_EFFECTS.push(mark);
      classSkills.push(burst, curse);
      try {
        f.hold(3);
        expect(f.act(curse)).toBeGreaterThan(0);
        expect(f.held()).toBe(3);
      } finally {
        classSkills.splice(classSkills.indexOf(burst), 2);
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(mark), 1);
        restore();
      }
    });
  });

  test("the bonus shares the damage cap with an Artifact", () => {
    const restore = mockAll([[BALANCE.artifacts, { damageBonusCapPercent: 25 }]]);
    try {
      carrying(STANCE, (give) => {
        const f = fight();
        give(f.hero);
        f.hold(3);
        expect(f.act(strike, [f.foe], { observation: { artifactDirectDamageBonusPercent: 15 } })).toBe(percentMore(25));
      });
    } finally {
      restore();
    }
  });
});

describe("held", () => {
  const held: AbilityEffect[] = [...STANCE, { kind: "counterMitigation", counter: "stance", percent: 10 }];

  test("lowers direct damage, under the mitigation cap", () => {
    siege(held, jab, (f) => {
      f.aimAt(f.hero);
      const restore = mockAll([[BALANCE.artifacts, { mitigationCapPercent: 15 }]]);
      try {
        // Each round's hit stores one more, after the damage is taken.
        expect([f.round(), f.round(), f.round()]).toEqual([100, 90, 85]);
      } finally {
        restore();
      }
    });
  });
});

describe("kept in the fight", () => {
  test("a counter starts empty in the next fight", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      fillCounter(f.hero, "hitTaken", f.combat);
      expect(f.held()).toBe(1);
      const next = startCombat("r2", [f.foe.id], f.ctx, false);
      expect(counterValue(f.hero, "stance", next)).toBe(0);
    });
  });

  test("emptying returns what it held, and a fallen hero stores nothing", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      give(f.hero);
      f.hold(2);
      expect(emptyCounter(f.hero, "stance", f.combat)).toBe(2);
      expect(emptyCounter(f.hero, "stance", f.combat)).toBe(0);
      f.hero.isAlive = false;
      fillCounter(f.hero, "hitTaken", f.combat);
      expect(f.held()).toBe(0);
    });
  });

  test("a limit counted in max MP is that share of base max MP", () => {
    carrying([{ kind: "counter", counter: "wellspring", on: "mpPaid", amount: 50, limit: 20, limitOf: "maxMp" }], (give) => {
      const f = fight("mage");
      give(f.hero);
      const limit = Math.round((characterBaseStats(f.hero).maxMp * 20) / 100);
      expect(counterLimit(f.hero, "wellspring")).toBe(limit);
      fillCounter(f.hero, "mpPaid", f.combat, 10);
      expect(counterValue(f.hero, "wellspring", f.combat)).toBe(5);
      fillCounter(f.hero, "mpPaid", f.combat, 100_000);
      expect(counterValue(f.hero, "wellspring", f.combat)).toBe(limit);
    });
  });

  test("nothing is shown outside a fight, or for a hero with no counter", () => {
    carrying(STANCE, (give) => {
      const f = fight();
      expect(shownCounter(f.hero, f.combat)).toBeNull();
      give(f.hero);
      expect(shownCounter(f.hero, null)).toBeNull();
      expect(shownCounter(f.hero, f.combat)).toMatchObject({ value: 0, max: 3 });
    });
  });

  function savedFight(body: (game: Game, hero: Character) => void): void {
    carrying(STANCE, (give) => {
      const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
      const hero = game.state.party[1]!;
      give(hero);
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      game.currentSaveSlot = "slot1";
      body(game, hero);
    });
  }

  test("a save made mid-fight brings it back", () => {
    savedFight((game, hero) => {
      for (let i = 0; i < 2; i++) fillCounter(hero, "hitTaken", game.state.combat!);
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      expect(counterValue(loaded.state.party[1]!, "stance", loaded.state.combat!)).toBe(2);
    });
  });

  test("a save without the field loads", () => {
    savedFight((game, hero) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 1 } };
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      expect(counterValue(loaded.state.party[1]!, "stance", loaded.state.combat!)).toBe(0);
    });
  });

  test.each<[string, unknown]>([
    ["a negative", { stance: -1 }],
    ["a fractional", { stance: 1.5 }],
    ["an unknown", { nothing: 1 }],
    ["a list of", [1]],
  ])("a save with %s counter is refused", (_, counters) => {
    savedFight((game, hero) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, counters: counters as Record<CounterId, number> } };
      expect(isSaveStateValid(game.state)).toBe(false);
    });
  });
});

const MARROW: AbilityEffect = { kind: "counter", counter: "marrow", on: "partyHitOrAfflicted", amount: 1, limit: 2 };
const HARDENS: AbilityEffect = { kind: "counterOutput", counter: "marrow", percent: 10 };
const WARDS: AbilityEffect = { kind: "counterImmunity", counter: "marrow" };

const affliction = (statusEffectId: Id, chance?: number): SkillEffect => ({ kind: "applyStatusEffect", statusEffectId, durationTurns: 3, ...(chance === undefined ? {} : { chance }) });
const made = (id: string, over: Partial<StatusEffectDefinition>) => ({ id, name: id, description: "x", perTurnEffects: [], ...over }) as StatusEffectDefinition;

describe("Marrow", () => {
  const curse = (chance?: number) => sk("made-curse", { alwaysHits: true, effects: [affliction("weakened", chance)] }) as SkillDefinition;
  const bite = sk("made-bite", { alwaysHits: true, effects: [HIT, affliction("weakened")] }) as SkillDefinition;
  const marrow = (f: ReturnType<typeof setUpSiege>) => counterValue(f.hero, "marrow", f.combat);
  const cursed = (hero: Character) => hero.activeStatusEffects.some((s) => s.statusEffectId === "weakened");

  test.each([["hits", jab], ["only afflicts", curse()], ["does both", bite]] as const)("an action that %s stores 1", (_, skill) => {
    siege([MARROW], skill, (f) => {
      f.aimAt(f.hero);
      f.round();
      expect(marrow(f)).toBe(1);
      f.round();
      f.round();
      expect(marrow(f)).toBe(2);
    });
  });

  test("a status that failed, was thrown off or met immunity still counts as a try", () => {
    const tries: [SkillDefinition, StatusEffectDefinition[], (hero: Character) => void][] = [
      [curse(0.5), [], () => {}],
      [curse(), [made("made-ward", { debuffResistPercent: 100 })], (hero) => applyStatusEffectToActor(hero, "made-ward", 9, { log: [] })],
      [
        sk("made-venom-spit", { alwaysHits: true, effects: [affliction("made-venom")] }) as SkillDefinition,
        [made("made-venom", { harmful: true, perTurnEffects: [{ kind: "damage", amount: 1, damageType: "poison" }] }), made("made-antidote", { damageTakenByTypePercent: { poison: -100 } })],
        (hero) => applyStatusEffectToActor(hero, "made-antidote", 9, { log: [] }),
      ],
    ];
    for (const [skill, statuses, prepare] of tries) {
      STATUS_EFFECTS.push(...statuses);
      try {
        siege([MARROW], skill, (f) => {
          f.aimAt(f.hero);
          prepare(f.hero);
          f.round();
          expect(cursed(f.hero) || f.hero.activeStatusEffects.some((s) => s.statusEffectId === "made-venom")).toBe(false);
          expect(marrow(f)).toBe(1);
        });
      } finally {
        for (const status of statuses) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(status), 1);
      }
    }
  });

  test.each([["blow", jab, 1], ["curse", curse(), 0]] as const)("a %s on an ally alone stores as many as it should", (_, skill, stored) => {
    siege([MARROW], skill, (f) => {
      f.aimAt(f.ally);
      f.round();
      expect(marrow(f)).toBe(stored);
    });
  });

  test("an action that hits the whole party stores 1", () => {
    siege([MARROW], { ...bite, target: "allEnemies" }, (f) => {
      const before = f.ally.hp;
      expect(f.round()).toBeGreaterThan(0);
      expect(f.ally.hp).toBeLessThan(before);
      expect(marrow(f)).toBe(1);
    });
  });

  test("each point makes basic attacks and skills stronger", () => {
    carrying([MARROW, HARDENS], (give) => {
      const f = fight();
      give(f.hero);
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { marrow: 2 } } };
      for (const skill of [jab, strike]) expect(castPower(f.hero, skill, f.combat, skill.slot !== 0, f.ctx.party).outputPercent).toBe(20);
      expect(f.act(jab)).toBe(percentMore(20));
    });
  });

  test("with atFull, half a counter gives half", () => {
    carrying([MARROW, { ...HARDENS, percent: 30, atFull: true } as AbilityEffect], (give) => {
      const f = fight();
      give(f.hero);
      for (const [held, percent] of [[1, 15], [2, 30]] as const) {
        f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { marrow: held } } };
        expect(castPower(f.hero, jab, f.combat, false, f.ctx.party).outputPercent).toBe(percent);
      }
    });
  });

  test("at the limit a harmful status is thrown off without a roll, and those there stay", () => {
    siege([MARROW, WARDS], curse(0.5), (f) => {
      const rolled: number[] = [];
      f.game.ctx.rng.chance = (chance) => (rolled.push(chance), true);
      f.aimAt(f.hero);
      f.round();
      expect(cursed(f.hero)).toBe(true);
      f.hero.activeStatusEffects = [];
      f.round();
      expect(cursed(f.hero)).toBe(true);
      expect(marrow(f)).toBe(2);
      const before = rolled.length;
      applyStatusEffectToActor(f.hero, "slowed", 9, { log: [] });
      f.hero.activeStatusEffects = f.hero.activeStatusEffects.filter((s) => s.statusEffectId !== "weakened");
      f.round();
      expect(cursed(f.hero)).toBe(false);
      expect(rolled.slice(before)).not.toContain(rolled[0]!);
      expect(f.combat.log.map((e) => e.text)).toContain(t("combat.debuffResisted", { target: f.hero.name, status: getStatusEffect("weakened").name }));
      expect(f.hero.activeStatusEffects.some((s) => s.statusEffectId === "slowed")).toBe(true);
    });
  });

  test("an event's or an ally's status is not stopped", () => {
    carrying([MARROW, WARDS], (give) => {
      const f = fight();
      give(f.hero);
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { marrow: 2 } } };
      applyStatusEffectToActor(f.hero, "weakened", 3, { log: [] });
      expect(cursed(f.hero)).toBe(true);
      f.hero.activeStatusEffects = [];
      const ally = f.ctx.party.find((c) => c !== f.hero)!;
      castOwnAction(curse(), ally, [f.hero], f.combat, f.ctx, f.combat.log);
      expect(cursed(f.hero)).toBe(true);
    });
  });

  test("at the limit the mark of a guarding enemy does not land either", () => {
    for (const [held, marked] of [[1, true], [2, false]] as const) {
      carrying([MARROW, WARDS], (give) => {
        const f = fight();
        give(f.hero);
        f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { marrow: held } } };
        applyStatusEffectToActor(f.foe, "defiance", 3, { log: [] });
        f.act(jab);
        expect(f.hero.activeStatusEffects.some((s) => s.statusEffectId === "singled-out")).toBe(marked);
      });
    }
  });

  test("a turn that throws after a status roll leaves no mark behind", () => {
    siege([MARROW], curse(0.5), (f) => {
      f.aimAt(f.hero);
      f.game.ctx.rng.chance = () => {
        throw new Error("made");
      };
      expect(f.round).toThrow("made");
      const held = marrow(f);
      f.game.ctx.rng.chance = () => false;
      f.aimAt(f.ally);
      f.round();
      expect(marrow(f)).toBe(held);
    });
  });

  test("a save made with a half-full counter loads as it was", () => {
    carrying([MARROW], (give) => {
      const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
      give(game.state.party[1]!);
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      game.currentSaveSlot = "slot1";
      fillCounter(game.state.party[1]!, "partyHitOrAfflicted", game.state.combat);
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      expect(counterValue(loaded.state.party[1]!, "marrow", loaded.state.combat!)).toBe(1);
    });
  });
});

const DRINKS: AbilityEffect = { kind: "lifesteal", percent: 50 };
const KEEPS: AbilityEffect = { kind: "counter", counter: "blood", on: "overheal", amount: 100, limit: 100, limitOf: "maxHp" };
const POURS: AbilityEffect = { kind: "counterHeal", counter: "blood" };
const BLOOD: AbilityEffect[] = [DRINKS, KEEPS];

describe("Blood", () => {
  const swing = sk("made-swing", { slot: 0, effects: [HIT] }) as SkillDefinition;
  /** A full party, the knight carrying `effects`; `ally` is another of them. */
  function bleeding(effects: AbilityEffect[], body: (f: ReturnType<typeof fight> & { ally: Character; blood: () => number; fill: (held: number) => void; turn: (skill: SkillDefinition) => void }) => void): void {
    const classSkills = getClass("knight").skills;
    classSkills.push(swing, strike);
    try {
      carrying(effects, (give) => {
        const f = fight();
        give(f.hero);
        for (const c of f.ctx.party) c.hp = c.maxHp = 10_000;
        const ally = f.ctx.party.find((c) => c !== f.hero)!;
        const blood = () => counterValue(f.hero, "blood", f.combat);
        const fill = (held: number) => void (f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { blood: held } } });
        const turn = (skill: SkillDefinition) => {
          f.combat.queuedActions = [{ actor: f.ref, source: { kind: "skill", skillId: skill.id }, targets: [{ kind: "monster", id: f.foe.id }] }];
          runCharacterTurn(f.ref, f.combat, f.ctx);
        };
        body({ ...f, ally, blood, fill, turn });
      });
    } finally {
      for (const skill of [swing, strike]) classSkills.splice(classSkills.indexOf(skill), 1);
    }
  }

  test("what full HP turns away is kept up to the limit", () => {
    bleeding([DRINKS, { ...KEEPS, limit: 25 } as AbilityEffect], (f) => {
      const limit = Math.round((characterBaseStats(f.hero).maxHp * 25) / 100);
      expect(counterLimit(f.hero, "blood")).toBe(limit);
      f.turn(swing);
      expect(f.blood()).toBe(Math.min(limit, 50));
      for (let i = 0; i < limit; i += 25) f.turn(swing);
      expect(f.blood()).toBe(limit);
    });
  });

  test("a healer's overheal and a potion's are not", () => {
    bleeding(BLOOD, (f) => {
      f.turn(swing);
      const held = f.blood();
      expect(held).toBeGreaterThan(0);
      castOwnAction(mend, f.ally, [f.hero], f.combat, f.ctx, f.combat.log);
      resolveSkillEffect({ kind: "heal", amount: 100 }, f.hero, f.hero, { log: [], fromConsumable: true });
      expect(f.blood()).toBe(held);
    });
  });

  test("below full HP the wound closes first", () => {
    bleeding(BLOOD, (f) => {
      f.hero.hp -= 10;
      drainLife(f.hero, "lifesteal", 60, f.combat.log, undefined, f.combat);
      expect(f.hero.hp).toBe(f.hero.maxHp);
      expect(f.blood()).toBe(20);
    });
  });

  test("output rises with the share of the limit held", () => {
    bleeding([...BLOOD, { kind: "counterOutput", counter: "blood", percent: 20, atFull: true }], (f) => {
      const limit = counterLimit(f.hero, "blood");
      f.fill(limit);
      expect(castPower(f.hero, jab, f.combat, false, f.ctx.party).outputPercent).toBe(20);
      f.fill(Math.round(limit / 2));
      expect(castPower(f.hero, jab, f.combat, false, f.ctx.party).outputPercent).toBeCloseTo((20 * Math.round(limit / 2)) / limit);
    });
  });

  test("a landed basic attack heals the most wounded ally and keeps what does not fit", () => {
    bleeding([...BLOOD, POURS], (f) => {
      const [first, second] = f.ctx.party.filter((c) => c !== f.hero) as [Character, Character];
      first.hp -= 10;
      second.hp -= 30;
      f.fill(50);
      f.turn(swing);
      expect(second.hp).toBe(second.maxHp);
      expect(first.hp).toBe(first.maxHp - 10);
      // What this attack drained is kept before the release.
      expect(f.blood()).toBe(50 + 50 - 30);
      expect(f.combat.log.map((e) => e.text)).toContain(t("combat.counterHeal", { actor: f.hero.name, counter: "Blood", target: second.name, amount: 30 }));
    });
  });

  test("the ally gets no more than is held", () => {
    bleeding([...BLOOD, POURS], (f) => {
      f.ally.hp -= 500;
      f.fill(40);
      f.hero.hp -= 1000;
      f.turn(swing);
      expect(f.ally.hp).toBe(f.ally.maxHp - 460);
      expect(f.blood()).toBe(0);
    });
  });

  test("a miss, a skill, a party at full HP and a fallen ally spend nothing", () => {
    bleeding([...BLOOD, POURS], (f) => {
      f.fill(100);
      f.hero.hp -= 1000;
      f.turn(swing);
      expect(f.blood()).toBe(100);
      f.ally.hp = 0;
      f.ally.isAlive = false;
      f.turn(swing);
      expect(f.blood()).toBe(100);
      expect(f.ally.hp).toBe(0);
      const other = f.ctx.party.find((c) => c !== f.hero && c !== f.ally)!;
      other.hp -= 30;
      f.turn(strike);
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
      try {
        const before = f.foe.hp;
        f.turn(swing);
        expect(f.foe.hp).toBe(before);
      } finally {
        restore();
      }
      expect(f.blood()).toBe(100);
      expect(other.hp).toBe(other.maxHp - 30);
    });
  });

  test("the heal sets off nothing", () => {
    bleeding([...BLOOD, POURS, { kind: "helpedOutput", percent: 20 }], (f) => {
      // Each answers a skill's heal.
      f.hero.equippedArtifacts = artifactFixtures("half-a-chalice", "tethered-needle");
      const calls: string[] = [];
      const hooks = new Proxy({} as Record<string, unknown>, {
        get: (_, name: string) => () => (calls.push(name), name === "takeDirectDamageBonus" ? 0 : name === "beginAction" ? {} : undefined),
      }) as unknown as ArtifactRoundHooks;
      f.ally.hp -= 30;
      f.fill(100);
      f.combat.queuedActions = [{ actor: f.ref, source: { kind: "skill", skillId: swing.id }, targets: [{ kind: "monster", id: f.foe.id }] }];
      runCharacterTurn(f.ref, f.combat, f.ctx, hooks);
      expect(f.ally.hp).toBe(f.ally.maxHp);
      expect(calls).not.toContain("onSkillHealed");
      expect(f.combat.abilityFight?.[f.ally.id]).toBeUndefined();
    });
  });

  test("what an ally receives is what their healing bonus and curses leave of it", () => {
    bleeding([...BLOOD, POURS], (f) => {
      withAbility([{ kind: "healingBonus", percent: 50 }], (id) => {
        f.ally.equippedAbilityId = id;
        f.ally.hp -= 150;
        f.fill(40);
        expect(pendingHeal(f.hero, f.ctx.party, f.combat)?.amount).toBe(60);
        // The swing drinks 50 before the Blood is given.
        f.turn(swing);
        expect([f.ally.maxHp - f.ally.hp, f.blood()]).toEqual([15, 0]);
        f.ally.equippedAbilityId = undefined;
        f.ally.hp = f.ally.maxHp;
      });
      STATUS_EFFECTS.push(made("made-rot", { healingReceivedReductionPercent: 50 }));
      try {
        f.ally.hp -= 30;
        applyStatusEffectToActor(f.ally, "made-rot", 9, { log: [] });
        f.fill(100);
        expect(pendingHeal(f.hero, f.ctx.party, f.combat)).toMatchObject({ ally: f.ally, amount: 30, drawn: 60 });
        f.hero.hp -= 1000;
        f.turn(swing);
        expect(f.ally.hp).toBe(f.ally.maxHp);
        expect(f.blood()).toBe(100 - 60);
        f.ally.hp -= 30;
        f.fill(40);
        expect(pendingHeal(f.hero, f.ctx.party, f.combat)?.amount).toBe(20);
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.findIndex((s) => s.id === "made-rot"), 1);
      }
    });
  });

  test("the row names the ally and the amount", () => {
    bleeding([...BLOOD, POURS], (f) => {
      f.fill(100);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBeNull();
      f.ally.hp -= 64;
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe(`Heals ${f.ally.name} 64 HP`);
    });
  });

  test("reads as written", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("vampiric-discipline", level));
    const { effects } = getAbilityAtLevel("vampiric-discipline", 5);
    const percent = <K extends AbilityEffect["kind"]>(kind: K) => (effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: K }>);
    const base = getAbility("vampiric-discipline").effects;
    const heals = (base[0] as { percent: number }).percent;
    const limit = (base[1] as { limit: number }).limit;
    expect(at(0)).toBe(`Heals ${heals}% of direct damage dealt. What full HP turns away is kept as Blood, up to ${limit}% of base max HP.`);
    expect(at(5)).toBe(`Heals ${percent("lifesteal").percent}% of direct damage dealt. What full HP turns away is kept as Blood, up to ${limit}% of base max HP. The more Blood you hold, the stronger your actions, up to ${percent("counterOutput").percent}%. A basic attack that lands spends the Blood to heal the most wounded ally.`);
  });
});

const GATHERS: AbilityEffect = { kind: "counter", counter: "wellspring", on: "mpPaid", amount: 50, limit: 100, limitOf: "maxMp" };
const DRAWN: AbilityEffect = { kind: "counterMp", counter: "wellspring" };
const WELL: AbilityEffect[] = [GATHERS, DRAWN];

describe("the Wellspring", () => {
  const MAX_MP = 100;
  const RECOVERY = 10;
  const bolt = sk("made-bolt", { slot: 1, mpCost: 20, effects: [HIT] }) as SkillDefinition;
  const sip = sk("made-sip", { slot: 1, mpCost: 20, effects: [HIT, { kind: "restoreMp", amount: 3, target: "self" }] }) as SkillDefinition;
  const heal = sk("made-heal", { slot: 1, mpCost: 20, target: "self", effects: [{ kind: "heal", amount: 100, offenseMultiplierPercent: 0 }] }) as SkillDefinition;

  /** A mage with 100 max MP whose basic attack recovers 10 of it, carrying `effects`. */
  function drawing(effects: AbilityEffect[], body: (f: ReturnType<typeof setUp>) => void): void {
    const restore = mockAll([
      [BALANCE.combat, { magicBasicAttackMpPercent: RECOVERY }],
      [BALANCE.artifacts, { mpRefundCapPercent: 100 }],
    ]);
    const classSkills = getClass("mage").skills;
    const made = [bolt, sip, heal];
    classSkills.push(...made);
    try {
      carrying(effects, (give) => {
        const f = setUp();
        give(f.hero);
        body(f);
      });
    } finally {
      for (const skill of made) classSkills.splice(classSkills.indexOf(skill), 1);
      restore();
    }
  }

  function setUp() {
    const f = fight("mage");
    f.hero.maxMp = f.hero.mp = MAX_MP;
    const basicId = getClass("mage").skills.find((s) => s.slot === 0)!.id;
    const turn = (skillId: Id, target: CombatantRef = { kind: "monster", id: f.foe.id }, hooks?: ArtifactRoundHooks) => {
      f.combat.queuedActions = [{ actor: f.ref, source: { kind: "skill", skillId }, targets: [target] }];
      runCharacterTurn(f.ref, f.combat, f.ctx, hooks);
    };
    const stored = () => counterValue(f.hero, "wellspring", f.combat);
    const store = (wellspring: number) => (f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { wellspring } } });
    const full = () => store(counterLimit(f.hero, "wellspring"));
    const bonus = () => f.combat.abilityFight?.[f.hero.id]?.readySkillOutput;
    return { ...f, turn, attack: () => turn(basicId), basicId, stored, store, full, bonus };
  }

  const price = (mp: number, hp = 0) => () => ({ mp, hp, bonus: 0, commit: () => {} });

  test("a share of the MP paid gathers", () => {
    drawing(WELL, (f) => {
      f.turn(bolt.id);
      expect(f.stored()).toBe(10);
      f.ctx.artifactPayment = price(12);
      f.turn(bolt.id);
      expect(f.stored()).toBe(16);
      f.ctx.artifactPayment = price(5);
      f.turn(bolt.id);
      expect(f.stored()).toBe(19);
      f.ctx.artifactPayment = price(0);
      f.turn(bolt.id);
      f.ctx.artifactPayment = price(0, 5);
      f.turn(bolt.id);
      expect(f.hero.hp).toBe(f.hero.maxHp - 5);
      expect(f.stored()).toBe(19);
    });
  });

  test("a skill that missed still gathers", () => {
    drawing(WELL, (f) => {
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
      try {
        const before = f.foe.hp;
        f.turn(bolt.id);
        expect(f.foe.hp).toBe(before);
      } finally {
        restore();
      }
      expect(f.stored()).toBe(10);
    });
  });

  test("a hero who falls on their own landed basic attack draws nothing", () => {
    drawing(WELL, (f) => {
      const reflect = STATUS_EFFECTS.find((s) => s.reflectDamagePercent)!;
      applyStatusEffectToActor(f.foe, reflect.id, 9, { log: [] });
      f.full();
      const held = f.stored();
      f.hero.hp = 1;
      f.hero.mp = 0;
      const before = f.foe.hp;
      f.attack();
      expect(f.foe.hp).toBeLessThan(before);
      expect(f.hero.hp).toBeLessThanOrEqual(0);
      expect(f.stored()).toBe(held);
      expect(f.combat.log.some((entry) => entry.text.includes("from the Wellspring"))).toBe(false);
    });
  });

  test("what gathers and what came back stay under the refund cap", () => {
    drawing(WELL, (f) => {
      const restore = mockAll([[BALANCE.artifacts, { mpRefundCapPercent: 40 }]]);
      try {
        const budget = (bolt.mpCost * 40) / 100;
        f.turn(bolt.id);
        expect(f.stored()).toBe(budget);
        f.store(0);
        f.turn(sip.id);
        expect(f.stored()).toBe(budget - 3);
        f.store(0);
        const refunds = new Proxy({}, {
          get: (_, name) => (name === "onPaidSkillExecuted" ? () => (f.hero.mp += 5) : () => undefined),
        }) as ArtifactRoundHooks;
        f.turn(bolt.id, undefined, refunds);
        expect(f.stored()).toBe(budget - 5);
        f.store(4);
        const tooMuch = new Proxy({}, {
          get: (_, name) => (name === "onPaidSkillExecuted" ? () => (f.hero.mp += budget + 1) : () => undefined),
        }) as ArtifactRoundHooks;
        f.turn(bolt.id, undefined, tooMuch);
        expect(f.stored()).toBe(4);
      } finally {
        restore();
      }
    });
  });

  test("a landed basic attack draws it and says so", () => {
    drawing(WELL, (f) => {
      f.hero.mp = 40;
      f.store(20);
      f.attack();
      expect(f.hero.mp).toBe(40 + RECOVERY + 20);
      expect(f.stored()).toBe(0);
      expect(f.combat.log.map((entry) => entry.text)).toContain(`${f.hero.name} draws 20 MP from the Wellspring.`);
    });
  });

  test("a missed one does not, and a skill never does", () => {
    drawing(WELL, (f) => {
      f.hero.mp = 40;
      f.store(20);
      f.turn(bolt.id);
      expect(f.hero.mp).toBe(40 - bolt.mpCost);
      const before = f.stored();
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
      try {
        const hp = f.foe.hp;
        f.attack();
        expect(f.foe.hp).toBe(hp);
      } finally {
        restore();
      }
      expect(f.hero.mp).toBe(40 - bolt.mpCost);
      expect(f.stored()).toBe(before);
    });
  });

  test("what does not fit stays", () => {
    drawing(WELL, (f) => {
      f.hero.mp = MAX_MP - RECOVERY - 5;
      f.store(20);
      f.attack();
      expect(f.hero.mp).toBe(MAX_MP);
      expect(f.stored()).toBe(15);
    });
  });

  test("the row names what the next basic attack would draw", () => {
    drawing(WELL, (f) => {
      f.store(20);
      expect(counterDraw(f.hero, f.combat)).toBe(0);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBeNull();
      f.hero.mp = MAX_MP - RECOVERY;
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBeNull();
      f.hero.mp = MAX_MP - RECOVERY - 7;
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Draws 7 MP");
      f.hero.mp = 40;
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Draws 20 MP");
      expect(basicAttackRelease(f.hero, f.ctx.party, null)).toBeNull();
      f.store(0);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBeNull();
    });
  });

  describe("drawn when full", () => {
    const STRONGER: AbilityEffect = { kind: "fullCounterOutput", counter: "wellspring", percent: 40 };

    test("the next skill is stronger, once, past a basic attack and an item", () => {
      drawing([...WELL, STRONGER], (f) => {
        f.hero.mp = 40;
        f.full();
        f.attack();
        expect(f.bonus()).toBe(40);
        f.attack();
        f.ctx.inventory["cracker-string"] = 1;
        f.combat.queuedActions = [{ actor: f.ref, source: { kind: "item", itemId: "cracker-string" }, targets: [{ kind: "monster", id: f.foe.id }] }];
        runCharacterTurn(f.ref, f.combat, f.ctx);
        expect(f.bonus()).toBe(40);
        expect(f.lost(() => f.turn(bolt.id))).toBe(percentMore(40));
        expect(f.bonus()).toBeUndefined();
        expect(f.lost(() => f.turn(bolt.id))).toBe(percentMore(0));
      });
    });

    test("a heal takes it", () => {
      drawing([...WELL, STRONGER], (f) => {
        f.hero.mp = 40;
        f.full();
        f.attack();
        f.hero.hp = 100;
        f.turn(heal.id, f.ref);
        expect(f.hero.hp).toBe(100 + percentMore(40));
        expect(f.bonus()).toBeUndefined();
      });
    });

    test("a skill that missed uses it up", () => {
      drawing([...WELL, STRONGER], (f) => {
        f.hero.mp = 40;
        f.full();
        f.attack();
        f.foe.speed = 1000;
        f.ctx.rng.next = () => 0;
        const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
        try {
          f.turn(bolt.id);
        } finally {
          restore();
        }
        expect(f.bonus()).toBeUndefined();
      });
    });

    test("a Command leaves it", () => {
      drawing([...WELL, STRONGER], (f) => {
        f.hero.mp = 40;
        f.full();
        f.attack();
        expect(f.act(strike, [f.foe], { commandedOwnerId: f.hero.id })).toBe(percentMore(0));
        expect(f.bonus()).toBe(40);
      });
    });

    test("not from a counter short of full, nor from a full one with nothing to draw into", () => {
      drawing([...WELL, STRONGER], (f) => {
        f.hero.mp = 0;
        f.store(counterLimit(f.hero, "wellspring") - 1);
        f.attack();
        expect(f.bonus()).toBeUndefined();
        f.hero.mp = MAX_MP;
        f.full();
        f.attack();
        expect(f.bonus()).toBeUndefined();
        expect(f.stored()).toBe(counterLimit(f.hero, "wellspring"));
      });
    });

    test("it is saved with the fight", () => {
      drawing([...WELL, STRONGER], (f) => {
        const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
        const hero = game.state.party[2]!;
        const foe = spawnInto(game.ctx, "goblin");
        game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
        game.currentSaveSlot = "slot1";
        hero.equippedAbilityId = f.hero.equippedAbilityId;
        game.state.combat.abilityFight = { [hero.id]: { damagingActions: 0, readySkillOutput: 40 } };
        expect(saveRun(game)).not.toBeNull();
        expect(gameFromSave(loadSave("slot1"), "slot1").state.combat!.abilityFight![hero.id]!.readySkillOutput).toBe(40);
        game.state.combat.abilityFight[hero.id]!.readySkillOutput = -1;
        expect(isSaveStateValid(game.state)).toBe(false);
      });
    });
  });

  describe("shared", () => {
    const SHARED: AbilityEffect = { kind: "counterMpShare", percent: 50 };

    function allies(f: ReturnType<typeof setUp>, mp: number[]): Character[] {
      const others = f.ctx.party.filter((c) => c !== f.hero).slice(0, mp.length);
      for (const c of f.ctx.party) c.mp = c.maxMp = MAX_MP;
      others.forEach((c, i) => (c.mp = mp[i]!));
      return others;
    }

    function draw(f: ReturnType<typeof setUp>): void {
      f.hero.mp = 40;
      f.store(20);
      f.attack();
    }

    test("the ally with the smallest share of MP recovers from what the bearer drew", () => {
      drawing([...WELL, SHARED], (f) => {
        const [first, second] = allies(f, [50, 30]) as [Character, Character];
        second.maxMp = 40;
        second.mp = 30;
        draw(f);
        expect([first.mp, second.mp]).toEqual([60, 30]);
        expect(f.combat.log.map((entry) => entry.text)).toContain(`${first.name} recovers 10 MP.`);
      });
    });

    test("ties go by party order, and a fallen or inert hero is passed over", () => {
      const stone = { id: "made-stone", name: "made-stone", description: "x", perTurnEffects: [], inert: true } as unknown as StatusEffectDefinition;
      STATUS_EFFECTS.push(stone);
      try {
        drawing([...WELL, SHARED], (f) => {
          const [fallen, inert, first, second] = allies(f, [0, 0, 20, 20]) as [Character, Character, Character, Character];
          fallen.isAlive = false;
          inert.activeStatusEffects.push({ statusEffectId: stone.id, turnsRemaining: 3 });
          draw(f);
          expect([fallen.mp, inert.mp, first.mp, second.mp]).toEqual([0, 0, 30, 20]);
        });
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(stone), 1);
      }
    });

    test("a nearly full ally takes what fits, and nothing when the bearer draws nothing", () => {
      drawing([...WELL, SHARED], (f) => {
        const [ally] = allies(f, [MAX_MP - 4]) as [Character];
        draw(f);
        expect(ally.mp).toBe(MAX_MP);
        ally.mp = 0;
        f.hero.mp = MAX_MP;
        f.store(20);
        f.attack();
        expect(ally.mp).toBe(0);
      });
    });
  });

  test("Wellspring gathers and is drawn, then strengthens, then shares", () => {
    const kinds = (level: number) => {
      const ability = getAbility("wellspring");
      return [...ability.effects, ...ability.levels.slice(0, level).flatMap((entry) => entry.adds ?? [])].map((e) => e.kind);
    };
    expect(kinds(0)).toEqual(["counter", "counterMp"]);
    expect(kinds(3)).toEqual(["counter", "counterMp", "fullCounterOutput"]);
    expect(kinds(5)).toEqual(["counter", "counterMp", "fullCounterOutput", "counterMpShare"]);
  });

  test("its row ends with the draw, at 150x45", async () => {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const hero = game.state.party.find((c) => c.classId === "mage")!;
    hero.equippedAbilityId = "wellspring";
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    for (const c of game.state.party.slice(0, game.state.party.indexOf(hero))) c.isAlive = false;
    const ref: CombatantRef = { kind: "character", id: hero.id };
    const basic = getClass("mage").skills.find((s) => s.slot === 0)!;
    const row = () => String((renderMain(game, { kind: "pickSkill", actorRef: ref }) as { chunks: { text: string }[] }).chunks.map((c) => c.text).join("")).split("\n").find((line) => line.includes(basic.name))!;
    expect(row()).not.toContain("Draws");
    hero.mp = 0;
    fillCounter(hero, "mpPaid", game.state.combat, 10_000);
    const draw = counterDraw(hero, game.state.combat);
    expect(draw).toBeGreaterThan(0);
    expect(row()).toEndWith(`${basic.shortDescription} · Draws ${draw} MP`);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      new App(setup.renderer, game);
      setup.mockInput.pressKey("1");
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      expect(frame).toContain(`Draws ${draw} MP`);
    } finally {
      setup.renderer.destroy();
    }
  });
});

describe("a release that does not fit its row", () => {
  test("takes a row of its own on the Summoner's skill list, whole at 150x45", async () => {
    const game = new Game(11, ["paladin", "knight", "summoner", "acolyte"]);
    const hero = game.state.party.find((c) => c.classId === "summoner")!;
    hero.equippedAbilityId = "wellspring";
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    for (const c of game.state.party.slice(0, game.state.party.indexOf(hero))) c.isAlive = false;
    hero.mp = 0;
    fillCounter(hero, "mpPaid", game.state.combat, 10_000);
    const release = `· Draws ${counterDraw(hero, game.state.combat)} MP`;
    const basic = getClass("summoner").skills.find((s) => s.slot === 0)!;
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      new App(setup.renderer, game);
      setup.mockInput.pressKey("1");
      await setup.renderOnce();
      const rows = setup.captureCharFrame().split("\n");
      const first = rows.findIndex((row) => row.includes(basic.name));
      expect(rows[first]).toContain(basic.shortDescription!);
      expect(rows[first + 1]).toContain(release);
    } finally {
      setup.renderer.destroy();
    }
  });
});

describe("loading a counter", () => {
  const { limit: _, ...limitless } = STORES as Extract<AbilityEffect, { kind: "counter" }>;

  /** The made-up ability's load error, or "" when it loads. Every level raises an effect of its own, so only the counters can fail. */
  function loadError(effects: AbilityEffect[], adds: Partial<Record<number, AbilityEffect>> = {}): string {
    const all: AbilityEffect[] = [...effects, { kind: "expBoost", percent: 1 }];
    const levels: AbilityLevelEntry[] = [1, 2, 3, 4, 5].map((level) => ({
      effects: { [effects.length]: { percent: level + 1 } },
      ...(adds[level] ? { adds: [adds[level]] } : {}),
    }));
    let message = "";
    withAbility(all, (id) => {
      try {
        validateAbilities([getAbility(id)]);
      } catch (error) {
        expect((error as Error).message).toStartWith(`Ability ${id}: `);
        message = (error as Error).message;
      }
    }, levels);
    return message;
  }

  test("takes one limit, which may sit on either effect", () => {
    expect(loadError(STANCE)).toBe("");
    expect(loadError([limitless, { ...ALLIES, limit: 2 } as AbilityEffect, SPENDS])).toBe("");
  });

  test.each<[string, string, AbilityEffect[]]>([
    ["two limits", "exactly one limit", [STORES, { ...ALLIES, limit: 2 } as AbilityEffect]],
    ["no limit", "exactly one limit", [limitless, SPENDS]],
    ["a bonus from a counter nothing fills", "exactly one limit", [SPENDS]],
    ["a limit unit and no limit", "limitOf and no limit", [STORES, { ...ALLIES, limitOf: "maxMp" } as AbilityEffect]],
    ["a shield from a counter nothing spends", "counterDamage of its counter", [STORES, SHIELDS]],
    ["an unknown trigger", `needs "on"`, [{ ...STORES, on: "sneezed" as "hitTaken" } as AbilityEffect]],
    ["an unknown counter", `needs "counter"`, [{ ...STORES, counter: "nothing" as CounterId } as AbilityEffect]],
    ["an unknown counter to spend", `needs "counter"`, [STORES, { ...SPENDS, counter: "nothing" as CounterId } as AbilityEffect]],
  ])("refuses %s", (_, reason, effects) => {
    expect(loadError(effects)).toContain(reason);
  });

  test("refuses a second limit that a level adds", () => {
    expect(loadError(STANCE, { 3: { ...ALLIES, limit: 2 } as AbilityEffect, 5: ALLIES })).toContain("exactly one limit");
    expect(loadError(STANCE, { 3: ALLIES, 5: ALLIES })).toBe("");
  });

  test("refuses a counter a level adds before its limit arrives", () => {
    const counts: AbilityEffect = { kind: "counterDamage", counter: "stance", percent: 1 };
    expect(loadError([], { 3: counts, 5: STORES })).toContain("exactly one limit");
    expect(loadError([], { 3: STORES, 5: counts })).toBe("");
  });

  test("a level may raise the limit", () => {
    const levels: AbilityLevelEntry[] = [1, 2, 3, 4, 5].map((level) => ({ effects: { "0": { limit: 3 + level } } }));
    withAbility(STANCE, (id) => expect(() => validateAbilities([getAbility(id)])).not.toThrow(), levels);
  });
});

describe("the text", () => {
  const line = (...effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("bulwark-stance"), effects });

  test("reads as written for each effect", () => {
    expect(line(STORES, SPENDS)).toBe("Each enemy action that hits you stores 1 Stance, up to 3. Your next damaging action spends it all: 10% more direct damage for each.");
    expect(line({ ...SHIELDS, percent: 2.5 } as AbilityEffect)).toBe("Spending Stance also shields every ally for 2.5% of your base max HP for each.");
    expect(line(MARROW)).toBe("Each enemy action that hits anyone in the party, or tries to afflict you, stores 1 Marrow, up to 2.");
    expect(line({ kind: "counterMitigation", counter: "stance", percent: 4 }, ALLIES)).toBe(
      "You take 4% less direct damage for each Stance you hold. Enemy actions that hit only your allies store Stance too.",
    );
    expect(line({ kind: "counter", counter: "strikes", on: "skillUsed", amount: 1, limit: 2 })).toBe("Each skill you use stores 1 Strike, up to 2.");
    expect(line({ kind: "counter", counter: "wellspring", on: "mpPaid", amount: 30, limit: 20, limitOf: "maxMp" })).toBe(
      "30% of the MP you spend gathers in the Wellspring, up to 20% of base max MP.",
    );
  });

  test("reads as written for what the Wellspring does", () => {
    expect(line(DRAWN, { kind: "fullCounterOutput", counter: "wellspring", percent: 40 }, { kind: "counterMpShare", percent: 100 })).toBe(
      "A basic attack that lands draws it back. Drawn when full, it makes your next skill 40% stronger. The ally with the least MP recovers as much as you do.",
    );
    expect(line({ kind: "counterMpShare", percent: 50 })).toBe("The ally with the least MP recovers 50% as much as you do.");
  });

  test("Bulwark Stance stores, spends, then holds and watches its allies", () => {
    const kinds = (level: number) => {
      const ability = getAbility("bulwark-stance");
      return [...ability.effects, ...ability.levels.slice(0, level).flatMap((entry) => entry.adds ?? [])].map((e) => (e.kind === "counter" ? `${e.kind} ${e.on}` : e.kind));
    };
    expect(kinds(0)).toEqual(["counter hitTaken", "counterDamage"]);
    expect(kinds(3)).toEqual(["counter hitTaken", "counterDamage", "counterMitigation"]);
    expect(kinds(5)).toEqual(["counter hitTaken", "counterDamage", "counterMitigation", "counter allyHitTaken", "counterShieldAllies"]);
  });
});

describe("on screen at 150x45", () => {
  test("shows the counter after the ability's name and on the turn screen", async () => {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const hero = game.state.party.find((c) => c.classId === "knight")!;
    hero.equippedAbilityId = "bulwark-stance";
    hero.equippedAbilityLevel = 3;
    // Four living heroes fill the panel's 16 rows with their bars; the ability lines need a fallen one.
    game.state.party[0]!.isAlive = false;
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    for (let i = 0; i < 3; i++) fillCounter(hero, "hitTaken", game.state.combat);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      new App(setup.renderer, game);
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      const max = counterLimit(hero, "stance");
      expect(frame).toContain(`${abilityName("bulwark-stance", 3)}  3/${max}`);
      expect(frame).toContain(`${getClass("knight").name}: Stance 3/${max}`);
    } finally {
      setup.renderer.destroy();
    }
  });
});

test("a reflection by a counter with no text of its own is refused at load", () => {
  const effects = [{ kind: "counterReflect", counter: "heat", percent: 3 }, { kind: "counter", counter: "heat", on: "hitTaken", amount: 1, limit: 1 }] as AbilityEffect[];
  const levels = Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => ({ effects: { "0": { percent: i + 4 } } }));
  expect(() => validateAbilities([{ id: "made", name: "Made", description: "", rarity: "common", effects, levels }])).toThrow("counterReflect needs the string");
});
