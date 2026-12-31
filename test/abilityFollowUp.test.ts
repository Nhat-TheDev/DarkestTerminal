import { createTestRenderer } from "@opentui/core/testing";
import { describe, expect, test } from "bun:test";
import { getArtifact } from "../src/data/artifacts";
import { getClass, getSkill } from "../src/data/classes";
import { getStatusEffect, heldStacks, statusSatisfiesRequirement, STATUS_EFFECTS, validateStatusEffect } from "../src/data/statusEffects";
import { BALANCE } from "../src/data/balanceConfig";
import { t } from "../src/data/strings";
import { formatAbilityEffect, getAbility, getAbilityAtLevel, MAX_ABILITY_LEVEL, validateAbilities } from "../src/data/abilities";
import { basicAttackRelease, counterLimit, counterValue, shownCounter } from "../src/engine/abilityCounters";
import { pendingBlast } from "../src/engine/abilityStrikes";
import { isCombatOver, resolveRound, startCombat } from "../src/engine/combat";
import { applySkillEffects } from "../src/engine/combatCast";
import { noteStatusRoll } from "../src/engine/abilityFight";
import { bothersMonsters, isHelpfulStatusEffect } from "../src/engine/statusRoles";
import { gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import monsterSkills from "../data/monster-skills.json";
import { runCharacterTurn, runSummonTurn } from "../src/engine/combatTurns";
import { spawnSummon } from "../src/engine/combatSummons";
import { queueAction } from "../src/engine/combatQueue";
import { isCharacter, isSummon, type Actor } from "../src/engine/actors";
import { getSummonArchetype } from "../src/data/summons";
import { wearOverlay, wearShape } from "../src/engine/forms";
import { Game } from "../src/engine/game";
import { applyStatusEffectToActor, forecastDamage, resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import { isImmuneToStatus } from "../src/engine/statuses";
import { App } from "../src/ui/app";
import { renderMain } from "../src/ui/screens/combat";
import type { ArtifactRoundHooks } from "../src/engine/combat";
import type { AbilityEffect, Character, CombatantRef, Id, Monster, SkillDefinition, SkillEffect } from "../src/types";
import { pinData, artifactFixtures, makeCtx, mockAll, sk, spawnInto, withAbility, withFixture, withoutDamageRolls } from "./helpers";
import { spawnMonster } from "../src/data/monsters";
import { playRoom } from "./roomScript";

withoutDamageRolls();
pinData([getStatusEffect("defiance"), { debuffsAttackerOnHit: { statusEffectIds: ["singled-out"], durationTurns: 2 } }]);

const EXTRA: AbilityEffect = { kind: "extraStrike", percent: 50 };
const STORES: AbilityEffect = { kind: "counter", counter: "strikes", on: "skillUsed", amount: 1, limit: 2 };
const HELD: AbilityEffect = { kind: "counterStrikes", counter: "strikes" };
const MARKS: AbilityEffect = { kind: "strikeStatus", statusEffectId: "chipped-guard", durationTurns: 2 };
const VIGOR = [EXTRA, STORES, HELD];

const HIT: SkillEffect = { kind: "damage", amount: 100, offenseMultiplierPercent: 0 };
const poke = sk("made-poke", { effects: [HIT] }) as SkillDefinition;
const bolt = sk("made-bolt", { slot: 1, mpCost: 5, effects: [HIT] }) as SkillDefinition;
const FIRST = 100;
const ADDED = 50;

/** Every accuracy roll that comes up 0 misses the faster goblin. */
const missable = () => mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);

/** The party shares one level. */
const reach = (party: { level: number }[], level: number) => party.forEach((c) => (c.level = level));

/** One hero's own turns against goblins with no defense; its made-up basic attack deals 100 and its skill the same. */
function fight(effects: AbilityEffect[], body: (f: ReturnType<typeof setUp>) => void, classId = "knight"): void {
  const skills = getClass(classId).skills;
  skills.push(poke, bolt);
  const restore = missable();
  try {
    withAbility(effects, (id) => {
      const f = setUp(classId);
      f.hero.equippedAbilityId = id;
      body(f);
    });
  } finally {
    restore();
    skills.splice(skills.indexOf(poke), 2);
  }
}

function setUp(classId: Id) {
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
  const turn = (skillId: Id, target: Monster = foe, hooks?: ArtifactRoundHooks, upgraded?: true) => {
    combat.queuedActions = [{ actor: ref, source: { kind: "skill", skillId }, targets: [{ kind: "monster", id: target.id }], ...(upgraded ? { upgraded, reservedTokens: 1 } : {}) }];
    runCharacterTurn(ref, combat, ctx, hooks);
  };
  const another = () => {
    const extra = open(spawnInto(ctx, "goblin"));
    combat.combatants.push({ ref: { kind: "monster", id: extra.id }, speed: extra.speed });
    return extra;
  };
  const lost = (body: () => void, from: Monster = foe): number => {
    const before = from.hp;
    body();
    return before - from.hp;
  };
  const held = () => counterValue(hero, "strikes", combat);
  const store = (strikes: number) => (combat.abilityFight = { [hero.id]: { damagingActions: 0, counters: { strikes } } });
  return { ctx, combat, hero, foe, turn, attack: (hooks?: ArtifactRoundHooks) => turn(poke.id, foe, hooks), another, lost, held, store };
}

describe("added strikes", () => {
  test("a landed basic attack strikes twice", () => {
    fight(VIGOR, (f) => {
      expect(f.lost(() => f.attack())).toBe(FIRST + ADDED);
    });
  });

  test("a missed one strikes once and keeps its Strikes", () => {
    fight(VIGOR, (f) => {
      f.store(1);
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      expect(f.lost(() => f.attack())).toBe(0);
      expect(f.combat.log.filter((entry) => entry.text.includes("miss")).length).toBe(1);
      expect(f.held()).toBe(1);
    });
  });

  test("an added strike rolls no accuracy, only its own critical hit", () => {
    fight([EXTRA], (f) => {
      f.foe.speed = 1000;
      let rolls = 0;
      // The first roll passes the basic attack's accuracy; a second accuracy roll would miss.
      f.ctx.rng.next = () => (rolls++ === 0 ? 0.99 : 0);
      expect(f.lost(() => f.attack())).toBe(FIRST + ADDED);
    });
    const restore = mockAll([[BALANCE.combat, { baseCritChancePercent: 10 }]]);
    try {
      fight([EXTRA], (f) => {
        const rolled: number[] = [];
        // Only the second critical-hit roll comes up: the added strike's.
        f.ctx.rng.chance = (chance) => rolled.push(chance) === 2;
        expect(f.lost(() => f.attack())).toBe(FIRST + (ADDED * BALANCE.combat.defaultCritMultiplierPercent) / 100);
        expect(rolled).toEqual([0.1, 0.1]);
      });
    } finally {
      restore();
    }
  });

  test("each skill stores a Strike up to the limit and the next basic attack spends them all", () => {
    fight(VIGOR, (f) => {
      for (const stored of [1, 2, 2]) {
        expect(f.lost(() => f.turn(bolt.id))).toBe(FIRST);
        expect(f.held()).toBe(stored);
      }
      expect(f.lost(() => f.attack())).toBe(FIRST + ADDED * 3);
      expect(f.held()).toBe(0);
      expect(f.lost(() => f.attack())).toBe(FIRST + ADDED);
      expect(f.held()).toBe(0);
    });
  });

  test("a skill that missed still stores a Strike", () => {
    fight(VIGOR, (f) => {
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      expect(f.lost(() => f.turn(bolt.id))).toBe(0);
      expect(f.held()).toBe(1);
    });
  });

  test("strikes left after a kill go to another enemy", () => {
    fight(VIGOR, (f) => {
      const other = f.another();
      f.store(2);
      f.foe.hp = FIRST;
      expect(f.lost(() => f.attack(), other)).toBe(ADDED * 3);
      expect(f.foe.hp).toBeLessThanOrEqual(0);
    });
  });

  test("with none left the fight ends and nothing is thrown", () => {
    fight(VIGOR, (f) => {
      f.store(2);
      f.foe.hp = FIRST;
      f.attack();
      expect(isCombatOver(f.combat, f.ctx)).toBe(true);
      expect(f.combat.log.filter((entry) => entry.text.includes("damage")).length).toBe(1);
      expect(f.held()).toBe(0);
    });
  });

  test("a shape strike repeats as itself", () => {
    fight([{ kind: "extraStrike", percent: 100 }], (f) => {
      wearShape(f.hero, "bear", []);
      const basic = getClass("druid").skills.find((s) => s.slot === 0)!;
      const hit = f.lost(() => f.turn(basic.id));
      const hits = f.combat.log.filter((entry) => entry.text.includes("damage"));
      expect(hits.length).toBe(2);
      expect(hits[1]!.text).toBe(hits[0]!.text);
      expect(hit).toBeGreaterThan(0);
    }, "druid");
  });

  test("a Jester's strike repeats the attack's face and pressed die, turning and rolling nothing", () => {
    fight([{ kind: "extraStrike", percent: 100 }], (f) => {
      const dice = getClass("jester").passiveSkill.ranks.find((rank) => rank.unlocksDice)!;
      reach(f.ctx.party, dice.unlockLevel);
      const { commands, maxCount } = getClass("jester").dice!;
      f.hero.dice = maxCount;
      const basic = getClass("jester").skills.find((s) => s.slot === 0)!;
      const rolls: number[] = [];
      let coins = 0;
      f.ctx.rng.int = (min) => (rolls.push(min), min);
      f.ctx.rng.chance = (chance) => (chance === 0.5 || chance === commands.press.chancePercent / 100 ? ++coins > 0 : false);
      f.combat.queuedActions = [{ actor: { kind: "character", id: f.hero.id }, source: { kind: "skill", skillId: basic.id }, targets: [{ kind: "monster", id: f.foe.id }], diceCommand: "press" }];
      runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
      const lines = (part: string) => f.combat.log.filter((entry) => entry.text.includes(part)).map((entry) => entry.text);
      expect(lines("damage").length).toBe(2);
      expect(lines("damage")[1]).toBe(lines("damage")[0]!);
      expect(lines("turns the mask").length).toBe(1);
      expect(lines("rolls").length).toBe(1);
      expect(rolls.length).toBe(1);
      expect(coins).toBe(2);
    }, "jester");
  });

  test("an upgraded basic attack repeats as itself, paying its token once", () => {
    fight([{ kind: "extraStrike", percent: 100 }], (f) => {
      reach(f.ctx.party, getClass("clockmaker").skills.find((s) => s.id === "reactive-plating")!.unlockLevel);
      wearOverlay(f.hero, "brass-shell", 10, []);
      const basic = getClass("clockmaker").skills.find((s) => s.slot === 0)!;
      const gear = getClass("clockmaker").passiveSkill.rankTokens!.statusEffectId;
      applyStatusEffectToActor(f.hero, gear, null, { log: [] });
      applyStatusEffectToActor(f.hero, gear, null, { log: [] });
      const before = f.hero.activeStatusEffects.find((s) => s.statusEffectId === gear)!.stacks!;
      f.turn(basic.id, f.foe, undefined, true);
      const hits = f.combat.log.filter((entry) => entry.text.includes("damage"));
      expect(hits.length).toBe(2);
      expect(hits[1]!.text).toBe(hits[0]!.text);
      expect(f.hero.activeStatusEffects.find((s) => s.statusEffectId === gear)!.stacks).toBe(before);
      expect(f.hero.cooldownsRemaining[basic.id]).toBeGreaterThan(0);
    }, "clockmaker");
  });

  test.each(["archer", "clockmaker"])("added strikes give a %s no Focus, Gear or MP", (classId) => {
    const gains = (effects: AbilityEffect[]) => {
      let found = { mp: 0, focus: 0, gear: 0 };
      fight(effects, (f) => {
        reach(f.ctx.party, 35);
        f.hero.mp = 0;
        const basic = getClass(classId).skills.find((s) => s.slot === 0)!;
        f.turn(basic.id);
        const { focus, rankTokens } = getClass(classId).passiveSkill;
        const stacks = (id: Id | undefined) => f.hero.activeStatusEffects.find((s) => s.statusEffectId === id)?.stacks ?? 0;
        found = { mp: f.hero.mp, focus: stacks(focus?.statusEffectId), gear: stacks(rankTokens?.statusEffectId) };
      }, classId);
      return found;
    };
    const plain = gains([{ kind: "expBoost", percent: 1 }]);
    expect(plain.mp).toBeGreaterThan(0);
    expect(plain.focus + plain.gear).toBeGreaterThan(0);
    expect(gains([EXTRA])).toEqual(plain);
  });

  test("an ability or Artifact that answers once per action answers once", () => {
    fight([...VIGOR, { kind: "countedStrike", percent: 1, every: 3 }], (f) => {
      const calls: string[] = [];
      const hooks = new Proxy({}, {
        get: (_, name: string) => () => {
          calls.push(name);
          if (name === "beginAction") return {};
          return name === "takeDirectDamageBonus" ? 0 : undefined;
        },
      }) as ArtifactRoundHooks;
      f.attack(hooks);
      expect(calls.filter((name) => name === "onBasicAttackHit")).toHaveLength(1);
      expect(calls.filter((name) => name === "onDirectActionResolved")).toHaveLength(1);
      expect(f.combat.abilityFight![f.hero.id]!.damagingActions).toBe(1);
    });
  });

  test("an added strike waives the Fear penalty when the attack does", () => {
    fight([EXTRA], (f) => {
      f.hero.survival.fear = 100;
      // The attack reads the waiver only in a fight that has Artifact hooks.
      const hooks = new Proxy({}, {
        get: (_, name: string) => () => (name === "beginAction" ? {} : name === "takeDirectDamageBonus" ? 0 : undefined),
      }) as ArtifactRoundHooks;
      expect(f.lost(() => f.attack(hooks))).toBeLessThan(FIRST + ADDED);
      f.ctx.ignoreArtifactFearPenalty = () => true;
      expect(f.lost(() => f.attack(hooks))).toBe(FIRST + ADDED);
    });
  });

  test("a Vial Toss with an added strike adds Toxicity once and shows one reaction", () => {
    fight([EXTRA], (f) => {
      reach(f.ctx.party, 35);
      const basic = getClass("plague-doctor").skills.find((s) => s.slot === 0)!;
      f.turn(basic.id);
      expect(f.foe.toxicity!.value).toBe(basic.toxicity!.build);
      f.foe.toxicity = { value: 1000, idleTurns: 0 };
      f.combat.log.length = 0;
      f.turn(basic.id);
      expect(f.foe.toxicity!.value).toBe(1000 - basic.toxicity!.spend);
      expect(f.combat.log.filter((entry) => entry.text.includes(basic.toxicity!.reaction.name))).toHaveLength(1);
      expect(f.combat.log.filter((entry) => entry.text.includes("damage"))).toHaveLength(2);
    }, "plague-doctor");
  });

  test("a hero who falls to what a strike turns back throws no more", () => {
    const reflect = STATUS_EFFECTS.find((s) => s.reflectDamagePercent)!;
    fight(VIGOR, (f) => {
      applyStatusEffectToActor(f.foe, reflect.id, 9, { log: [] });
      f.store(1);
      // What the attack turns back leaves the hero 1 HP, so the first added strike is the last.
      f.hero.hp = Math.round((FIRST * reflect.reflectDamagePercent!) / 100) + 1;
      expect(f.lost(() => f.attack())).toBe(FIRST + ADDED);
      expect(f.hero.hp).toBeLessThanOrEqual(0);
    });
  });

  test("a stack of Chipped Guard takes at least 1 defense", () => {
    fight([...VIGOR, MARKS], (f) => {
      f.foe.defense = 3;
      f.attack();
      expect(f.foe.defense).toBeLessThan(3);
    });
  });

  test("each added strike leaves one stack of the declared status, the first none", () => {
    const restore = mockAll([[getStatusEffect("chipped-guard"), { maxStacks: 4 }]]);
    try {
      fight([...VIGOR, MARKS], (f) => {
        const stacks = () => f.foe.activeStatusEffects.find((s) => s.statusEffectId === "chipped-guard")?.stacks ?? 0;
        f.store(1);
        f.attack();
        expect(stacks()).toBe(2);
        expect(f.foe.activeStatusEffects.find((s) => s.statusEffectId === "chipped-guard")!.turnsRemaining).toBe(2);
        f.store(2);
        f.attack();
        expect(stacks()).toBe(4);
      });
    } finally {
      restore();
    }
  });
});

test("poison coat and the storm ride on every strike", () => {
  const percent = 50;
  withAbility([{ kind: "extraStrike", percent }], (ability) => {
    playRoom({
      party: ["rogue", "viking"],
      mocks: [
        [getSkill("stab"), { effects: { 0: { amount: 100, offenseMultiplierPercent: 0 } } }],
        [getSkill("axe-slash"), { effects: { 0: { amount: 100, offenseMultiplierPercent: 0 } } }],
        [getStatusEffect("storm-empowered"), { onHitAoeDamage: { amount: 30, offenseMultiplierPercent: 0 } }],
      ],
      level: 1,
      abilities: { rogue: ability, viking: ability },
      statuses: { rogue: { "poison-coated": 9 }, viking: { "storm-empowered": 9 } },
      stats: { rogue: { speed: 30 }, viking: { speed: 20 }, Rat: { speed: 1, defense: 0 } },
      monsters: { Rat: { kind: "goblin", hp: 100_000 } },
      rounds: [[
        { who: "rogue", uses: "stab", on: "Rat", log: ["Rat takes 100 damage", "Poisoned", "Rat takes 50 damage", "Poisoned"] },
        { who: "viking", uses: "axe-slash", on: "Rat", log: ["Rat takes 100 damage", "Rat takes 30", "Rat takes 50 damage", "Rat takes 30"] },
        { who: "Rat", uses: "attack", on: "rogue" },
      ]],
    });
  });
});

describe("Restless Vigor's text", () => {
  test("the row counts the basic attack and every strike it adds", () => {
    fight(VIGOR, (f) => {
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Strikes 2 times");
      f.store(1);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Strikes 3 times");
      expect(counterLimit(f.hero, "strikes")).toBe(2);
    });
  });

  test("the row ends in it on the skill list, at 150x45", async () => {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const hero = game.state.party.find((c) => c.classId === "knight")!;
    hero.equippedAbilityId = "restless-vigor";
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    for (const c of game.state.party.slice(0, game.state.party.indexOf(hero))) c.isAlive = false;
    const basic = getClass("knight").skills.find((s) => s.slot === 0)!;
    const chunks = (renderMain(game, { kind: "pickSkill", actorRef: { kind: "character", id: hero.id } }) as { chunks: { text: string }[] }).chunks;
    const row = chunks.map((c) => c.text).join("").split("\n").find((line) => line.includes(basic.name))!;
    expect(row).toEndWith(`${basic.shortDescription} · Strikes 2 times`);
    const setup = await createTestRenderer({ width: 150, height: 45 });
    try {
      new App(setup.renderer, game);
      setup.mockInput.pressKey("1");
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      expect(frame).toContain("Strikes 2 times");
    } finally {
      setup.renderer.destroy();
    }
  });

  test("strikes again, then stores Strikes, then chips the guard", () => {
    const kinds = (level: number) => getAbilityAtLevel("restless-vigor", level).effects.map((e) => e.kind);
    expect(kinds(0)).toEqual(["statBoost", "extraStrike"]);
    expect(kinds(3)).toEqual(["statBoost", "extraStrike", "counter", "counterStrikes"]);
    expect(kinds(5)).toEqual(["statBoost", "extraStrike", "counter", "counterStrikes", "strikeStatus"]);
  });

  test("reads as written for each effect", () => {
    const line = (...effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("restless-vigor"), effects });
    expect(line({ kind: "statBoost", stat: "speed", amount: 4 }, { kind: "extraStrike", percent: 35 })).toBe("+4 speed. Basic attacks strike a second time at 35% strength.");
    expect(line({ ...STORES, limit: 3 } as AbilityEffect, HELD)).toBe("Each skill you use stores 1 Strike, up to 3. Your next basic attack adds one strike for each.");
    expect(line(MARKS)).toBe("Each added strike leaves a stack of Chipped Guard for 2 turns.");
  });
});

const DURATION = 3;
const OPENS: AbilityEffect = { kind: "statusOnStrike", statusEffectId: "wound", durationTurns: DURATION, percent: 150 };
const TEARS: AbilityEffect = { kind: "tearStatus", statusEffectId: "wound" };
const DRINKS: AbilityEffect = { kind: "statusLifesteal", percent: 50, statusEffectId: "wound" };

const woundOf = (foe: Monster) => foe.activeStatusEffects.filter((s) => s.statusEffectId === "wound");

/** One tick of a Wound on a foe with no defense, at `percent` strength. */
function woundTick(foe: Monster, percent = 150): number {
  const [tick] = getStatusEffect("wound").perTurnEffects;
  return Math.round(((tick!.amount! + (foe.maxHp * tick!.maxHpPercent!) / 100) * percent) / 100);
}

describe("Wounds", () => {
  type Fight = Parameters<Parameters<typeof fight>[1]>[0];
  const tick = (f: Fight, foe: Monster = f.foe) => tickDotEffects(foe, { log: f.combat.log, party: f.ctx.party });
  /** A foe whose HP is small enough for a tick to be told apart from a hit. */
  const sized = (f: Fight) => ((f.foe.maxHp = f.foe.hp = 10_000), f.foe);

  function withSkills(skills: SkillDefinition[], body: () => void): void {
    const list = getClass("knight").skills;
    list.push(...skills);
    try {
      body();
    } finally {
      for (const skill of skills) list.splice(list.indexOf(skill), 1);
    }
  }

  test("each enemy a damaging action hits is wounded once, at the declared strength", () => {
    const sweep = sk("made-sweep", { slot: 2, target: "allEnemies", effects: [{ ...HIT, target: "allEnemies", hitCount: 2 }] }) as SkillDefinition;
    const curse = sk("made-curse", { slot: 3, effects: [{ kind: "applyStatusEffect", statusEffectId: "chipped-guard", durationTurns: 2 }] }) as SkillDefinition;
    withSkills([sweep, curse], () => {
      fight([OPENS], (f) => {
        const other = f.another();
        f.turn(curse.id);
        expect(woundOf(f.foe)).toEqual([]);
        f.combat.queuedActions = [{ actor: { kind: "character", id: f.hero.id }, source: { kind: "skill", skillId: sweep.id }, targets: [f.foe, other].map((m) => ({ kind: "monster", id: m.id })) }];
        runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
        for (const foe of [f.foe, other]) {
          expect(woundOf(foe)).toHaveLength(1);
          expect(woundOf(foe)[0]!.turnsRemaining).toBe(DURATION);
          foe.maxHp = foe.hp = 10_000;
          expect(f.lost(() => tick(f, foe), foe)).toBe(woundTick(foe));
        }
      });
    });
  });

  test("the Wound it puts on is shown as landed", () => {
    fight([OPENS], (f) => {
      f.attack();
      expect(f.combat.log.find((e) => e.statusLandedOf === f.foe.id)?.statusLanded).toBe("dot");
    });
  });

  test("an ally's lift makes it drain more", () => {
    fight([OPENS], (f) => {
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, readyOutput: 20 } };
      f.attack();
      const foe = sized(f);
      expect(f.lost(() => tick(f))).toBe(woundTick(foe, 150 * 1.2));
    });
  });

  test("an enemy that falls to the hit gets none", () => {
    fight([OPENS], (f) => {
      f.another();
      f.foe.hp = FIRST;
      f.attack();
      expect(woundOf(f.foe)).toEqual([]);
    });
  });

  test("lands on an enemy immune to bleeding and ticks in full", () => {
    fight([OPENS], (f) => {
      const other = f.another();
      const skeleton = spawnInto(f.ctx, "skeleton");
      skeleton.defense = 0;
      skeleton.maxHp = skeleton.hp = 10_000;
      f.combat.combatants.push({ ref: { kind: "monster", id: skeleton.id }, speed: skeleton.speed });
      expect(isImmuneToStatus(skeleton, getStatusEffect("bleeding"))).toBe(true);
      f.turn(poke.id, skeleton);
      expect(woundOf(other)).toEqual([]);
      expect(f.lost(() => tick(f, skeleton), skeleton)).toBe(woundTick(skeleton));
    });
  });

  test("counts as one stack of Bleeding, and Bleeding never counts as a Wound", () => {
    expect(statusSatisfiesRequirement("wound", "bleeding")).toBe(true);
    expect(statusSatisfiesRequirement("bleeding", "wound")).toBe(false);
    fight([OPENS], (f) => {
      const other = f.another();
      for (let i = 0; i < 3; i++) applyStatusEffectToActor(f.foe, "bleeding", 3, { log: [] });
      for (let i = 0; i < 4; i++) applyStatusEffectToActor(other, "bleeding", 3, { log: [] });
      f.attack();
      expect(heldStacks(f.foe, "bleeding")).toBe(4);
      expect(heldStacks(other, "wound")).toBe(0);
      const rend: SkillEffect = { kind: "damage", offenseMultiplierPercent: 100, scalesWithStatusStacks: { statusEffectId: "bleeding", percentPerStack: 10 } };
      const forecast = (target: Monster) => forecastDamage(rend, f.hero, target, { isCrit: false });
      expect(forecast(f.foe)).toBe(forecast(other));
    });
  });

  test("a call for Bleeding finds it in a skill, stacks and all", () => {
    const rend = sk("made-rend", { slot: 2, effects: [{ kind: "damage", offenseMultiplierPercent: 100, requiresTargetStatusId: "bleeding", scalesWithStatusStacks: { statusEffectId: "bleeding", percentPerStack: 100 } }] }) as SkillDefinition;
    withSkills([rend], () => {
      fight([OPENS], (f) => {
        f.hero.attack = 100;
        expect(f.lost(() => f.turn(rend.id))).toBe(0);
        f.attack();
        expect(f.lost(() => f.turn(rend.id))).toBe(200);
      });
    });
  });

  test("what makes Bleeding drain more makes it drain more", () => {
    fight([OPENS], (f) => {
      f.attack();
      const foe = sized(f);
      applyStatusEffectToActor(foe, "bleeding-vulnerable", 3, { log: [] });
      const { multiplier } = getStatusEffect("bleeding-vulnerable").vulnerableTo!;
      expect(f.lost(() => tick(f))).toBe(Math.round(((woundTick(foe, 100) * 150) / 100) * multiplier));
    });
  });

  test("a second one renews it without stacking", () => {
    fight([OPENS], (f) => {
      f.attack();
      tick(f);
      expect(woundOf(f.foe)[0]!.turnsRemaining).toBe(DURATION - 1);
      f.attack();
      expect(woundOf(f.foe)).toHaveLength(1);
      expect(woundOf(f.foe)[0]!.turnsRemaining).toBe(DURATION);
      expect(woundOf(f.foe)[0]!.stacks).toBeUndefined();
    });
  });

  test("one renewed without a lent output goes back to its plain tick", () => {
    fight([{ ...OPENS, percent: 100 } as AbilityEffect], (f) => {
      const foe = sized(f);
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, readyOutput: 20 } };
      f.attack();
      expect(f.lost(() => tick(f))).toBe(woundTick(foe, 120));
      f.attack();
      expect(f.lost(() => tick(f))).toBe(woundTick(foe, 100));
    });
  });

  test("heals from Wounds alone, not from other damage over time", () => {
    fight([OPENS, DRINKS], (f) => {
      f.attack();
      const foe = sized(f);
      applyStatusEffectToActor(foe, "poisoned", 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, f.hero.id);
      f.hero.hp = 100;
      const before = foe.hp;
      tick(f);
      expect(before - foe.hp).toBeGreaterThan(woundTick(foe));
      expect(f.hero.hp).toBe(100 + Math.round(woundTick(foe) / 2));
    });
  });

  test("a strike drains what is left and opens a new one", () => {
    fight([OPENS, TEARS, DRINKS], (f) => {
      const foe = sized(f);
      f.attack();
      expect(f.combat.log.filter((entry) => entry.text.includes("tears"))).toEqual([]);
      tick(f);
      const drained = woundTick(foe) * (DURATION - 1);
      f.hero.hp = 100;
      expect(f.lost(() => f.attack())).toBe(FIRST + drained);
      const torn = f.combat.log.find((entry) => entry.text.includes("tears"))!;
      expect(torn.text).toBe(`The Wound on ${foe.name} tears: ${drained} damage.`);
      expect(torn.effect?.damage).toBe(drained);
      expect(f.hero.hp).toBe(100 + Math.round(drained / 2));
      expect(woundOf(foe)).toHaveLength(1);
      expect(woundOf(foe)[0]!.turnsRemaining).toBe(DURATION);
    });
  });

  test("a tear meets the defense of the floor it happens on", () => {
    const torn = (floorDepth: number) => {
      let drained = 0;
      fight([OPENS, TEARS], (f) => {
        sized(f).defense = 100;
        f.ctx.floorDepth = floorDepth;
        f.attack();
        f.attack();
        drained = f.combat.log.find((entry) => entry.text.includes("tears"))!.effect!.damage!;
      });
      return drained;
    };
    expect(torn(60)).toBeGreaterThan(torn(1));
  });

  test("a tear that empties a boss's HP bar runs on into the next one", () => {
    withFixture([sk("made-claw")], { bars: [{ hpMultiplier: 1 }, { hpMultiplier: 1 }] }, () => {
      fight([OPENS, TEARS], (f) => {
        const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
        boss.defense = 0;
        boss.maxHp = boss.hp = boss.barBaseHp = 10_000;
        f.ctx.monsters.push(boss);
        f.combat.combatants.push({ ref: { kind: "monster", id: boss.id }, speed: boss.speed });
        f.turn(poke.id, boss);
        boss.hp = FIRST + 1;
        f.turn(poke.id, boss);
        expect(boss.barIndex).toBe(1);
        expect(boss.hp).toBe(boss.maxHp - woundTick(boss) * (DURATION - 1));
        expect(woundOf(boss)).toHaveLength(1);
        expect(woundOf(boss)[0]!.turnsRemaining).toBe(DURATION);
      });
    });
  });

  test("when a tear fells the first enemy of an area action, the next is still torn and wounded", () => {
    const sweep = sk("made-sweep", { slot: 2, target: "allEnemies", effects: [{ ...HIT, target: "allEnemies" }] }) as SkillDefinition;
    withSkills([sweep], () => {
      fight([OPENS, TEARS], (f) => {
        const foes = [sized(f), f.another()];
        const [first, next] = foes as [Monster, Monster];
        next.maxHp = next.hp = 10_000;
        const sweepBoth = () => {
          f.combat.queuedActions = [{ actor: { kind: "character", id: f.hero.id }, source: { kind: "skill", skillId: sweep.id }, targets: foes.map((m) => ({ kind: "monster", id: m.id })) }];
          runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
        };
        sweepBoth();
        first.hp = FIRST + 1;
        expect(f.lost(sweepBoth, next)).toBe(FIRST + woundTick(next) * DURATION);
        expect(first.hp).toBe(0);
        expect(woundOf(first)).toEqual([]);
        expect(woundOf(next)).toHaveLength(1);
      });
    });
  });

  test("a kill by the tear is the hero's kill", () => {
    fight([OPENS, TEARS, { kind: "healOnKill", amount: 50 }], (f) => {
      f.another();
      const foe = sized(f);
      f.attack();
      foe.hp = FIRST + 1;
      f.hero.hp = 100;
      const deaths: unknown[][] = [];
      f.ctx.recordArtifactDeathSource = (...args) => void deaths.push(args);
      f.attack();
      expect(foe.hp).toBe(0);
      expect(f.hero.hp).toBe(150);
      expect(deaths).toEqual([[foe.id, "dot"]]);
      expect(woundOf(foe)).toEqual([]);
    });
  });
});

describe("Bloodletting's text", () => {
  const wound = () => getStatusEffect("wound").perTurnEffects[0]!;

  test("opens Wounds, then drinks from them, then tears them", () => {
    const kinds = (level: number) => getAbilityAtLevel("bloodletting", level).effects.map((e) => e.kind);
    expect(kinds(0)).toEqual(["statusOnStrike"]);
    expect(kinds(3)).toEqual(["statusOnStrike", "statusLifesteal"]);
    expect(kinds(5)).toEqual(["statusOnStrike", "statusLifesteal", "tearStatus"]);
  });

  test("reads as written, with the Wound's numbers at the ability's strength", () => {
    const line = (...effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("bloodletting"), effects });
    const opened = (percent: number) =>
      `Your damaging actions open a Wound on each enemy they hit, draining ${(wound().amount! * percent) / 100} + ${(wound().maxHpPercent! * percent) / 100}% of its max HP a turn for 3 turns. No immunity or resistance stops it.`;
    for (const percent of [100, 110]) expect(line({ ...OPENS, percent } as AbilityEffect)).toBe(opened(percent));
    expect(line({ kind: "statusLifesteal", percent: 30, statusEffectId: "wound" })).toBe("Heals 30% of what your Wounds drain.");
    expect(line(TEARS)).toBe("Striking a wounded enemy drains the rest of its Wound at once, then opens a new one.");
  });

  test("a status counts as another only if that one exists and is not itself", () => {
    const def = STATUS_EFFECTS.find((s) => s.id === "wound")!;
    expect(() => validateStatusEffect({ ...def, countsAs: "wound" })).toThrow();
    expect(() => validateStatusEffect({ ...def, countsAs: "no-such-status" })).toThrow();
  });
});

const RESIST: AbilityEffect = { kind: "debuffResist", percent: 50 };
const KEEPS: AbilityEffect = { kind: "holdStatus", on: "thrownOff", limit: 3 };
const LANDED: AbilityEffect = { kind: "holdStatus", on: "landed" };
const SHARES: AbilityEffect = { kind: "shareDebuffResist", percent: 50 };
const FOR_ALLIES: AbilityEffect = { kind: "holdStatus", on: "allyThrownOff" };
const WARD = [RESIST, KEEPS];

describe("held statuses", () => {
  type Fight = Parameters<Parameters<typeof fight>[1]>[0];
  const curse = (statusEffectId: Id, durationTurns = 3): SkillEffect => ({ kind: "applyStatusEffect", statusEffectId, durationTurns });
  /** A monster's curse on `target`, whose resist roll comes up `roll`: 0 lands and 0.99 is thrown off. */
  function cursed(f: Fight, statusEffectId: Id, roll = 0.99, target = f.hero, turns = 3): void {
    const skill = sk("made-hex", { alwaysHits: true, effects: [curse(statusEffectId, turns)] }) as SkillDefinition;
    const { next } = f.ctx.rng;
    f.ctx.rng.next = () => roll;
    applySkillEffects(skill, f.foe, [target], f.combat, f.ctx, f.combat.log);
    f.ctx.rng.next = next;
  }
  const held = (f: Fight) => (f.combat.abilityFight?.[f.hero.id]?.heldStatuses ?? []).map((entry) => entry.statusEffectId);
  const on = (foe: Monster) => foe.activeStatusEffects.map((entry) => [entry.statusEffectId, entry.turnsRemaining]);
  const hold = (f: Fight, ...ids: Id[]) => (f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, heldStatuses: ids.map((statusEffectId) => ({ statusEffectId, durationTurns: 3 })) } });

  test("a status thrown off is held once, and the newest push out the oldest", () => {
    fight(WARD.map((e) => (e === KEEPS ? { ...KEEPS, limit: 2 } : e)), (f) => {
      cursed(f, "poisoned");
      cursed(f, "slowed");
      cursed(f, "poisoned", 0.99, f.hero, 5);
      expect(f.combat.abilityFight![f.hero.id]!.heldStatuses).toEqual([{ statusEffectId: "slowed", durationTurns: 3 }, { statusEffectId: "poisoned", durationTurns: 5 }]);
      cursed(f, "burning");
      expect(held(f)).toEqual(["poisoned", "burning"]);
      expect(shownCounter(f.hero, f.combat)).toEqual({ name: "Held", value: 2, max: 2 });
      expect(f.hero.activeStatusEffects).toEqual([]);
    });
  });

  test("the next damaging action puts all of them on the first enemy it hits, without a roll", () => {
    fight(WARD, (f) => {
      cursed(f, "poisoned", 0.99, f.hero, 4);
      cursed(f, "slowed", 0.99, f.hero, 2);
      f.ctx.rng.chance = () => false;
      f.combat.log.length = 0;
      f.attack();
      expect(on(f.foe)).toEqual([["poisoned", 4], ["slowed", 2]]);
      expect(held(f)).toEqual([]);
      const lines = f.combat.log.map((entry) => entry.text);
      const summary = lines.indexOf(`${f.hero.name} turns Poisoned, Slowed on ${f.foe.name}.`);
      expect(summary).toBeGreaterThan(-1);
      expect(lines.slice(summary + 1).filter((text) => text.includes(f.foe.name))).toHaveLength(2);
    });
  });

  test("a status put back ticks with its own numbers", () => {
    fight(WARD, (f) => {
      cursed(f, "poisoned");
      f.hero.attack = f.hero.magicPower = 1000;
      f.attack();
      const other = f.another();
      applyStatusEffectToActor(other, "poisoned", 3, { log: [] });
      const tick = (foe: Monster) => ((foe.defense = 0), f.lost(() => tickDotEffects(foe, { log: [], party: f.ctx.party }), foe));
      expect(tick(f.foe)).toBe(tick(other));
    });
  });

  test("a miss keeps them, and so does a skill with no damage", () => {
    fight(WARD, (f) => {
      cursed(f, "poisoned");
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      f.attack();
      expect(on(f.foe)).toEqual([]);
      expect(held(f)).toEqual(["poisoned"]);
      f.ctx.rng.next = () => 0.99;
      const hex = sk("made-curse", { slot: 3, effects: [curse("slowed")] }) as SkillDefinition;
      getClass("knight").skills.push(hex);
      try {
        f.turn(hex.id);
      } finally {
        getClass("knight").skills.splice(getClass("knight").skills.indexOf(hex), 1);
      }
      expect(on(f.foe).map(([id]) => id)).toEqual(["slowed"]);
      expect(held(f)).toEqual(["poisoned"]);
    });
  });

  test("a curse aimed past the skill's own target is noted the same", () => {
    fight([...WARD, LANDED], (f) => {
      const wail = sk("made-wail", { alwaysHits: true, effects: [{ ...curse("poisoned"), target: "allEnemies" }] }) as SkillDefinition;
      for (const [roll, id] of [[0.99, "poisoned"], [0, "slowed"]] as const) {
        f.ctx.rng.next = () => roll;
        applySkillEffects({ ...wail, effects: [{ ...wail.effects![0]!, statusEffectId: id }] }, f.foe, [f.hero], f.combat, f.ctx, f.combat.log);
      }
      expect(held(f)).toEqual(["poisoned", "slowed"]);
    });
  });

  test("an enemy that fell to the hit is passed over, and with none standing they stay", () => {
    const sweep = sk("made-sweep", { slot: 2, target: "allEnemies", effects: [{ ...HIT, target: "allEnemies" }] }) as SkillDefinition;
    getClass("knight").skills.push(sweep);
    try {
      fight(WARD, (f) => {
        const other = f.another();
        hold(f, "poisoned");
        f.foe.hp = FIRST;
        f.combat.queuedActions = [{ actor: { kind: "character", id: f.hero.id }, source: { kind: "skill", skillId: sweep.id }, targets: [f.foe, other].map((m) => ({ kind: "monster", id: m.id })) }];
        runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
        expect(on(f.foe)).toEqual([]);
        expect(on(other).map(([id]) => id)).toEqual(["poisoned"]);
      });
      fight(WARD, (f) => {
        hold(f, "poisoned");
        f.foe.hp = FIRST;
        f.attack();
        expect(held(f)).toEqual(["poisoned"]);
      });
    } finally {
      getClass("knight").skills.splice(getClass("knight").skills.indexOf(sweep), 1);
    }
  });

  test("a boss's stun resistance and turn caps still apply", () => {
    const capped = STATUS_EFFECTS.find((s) => s.eliteBossMaxTurns !== undefined && bothersMonsters(s))!;
    fight(WARD, (f) => {
      f.foe.tier = "boss";
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, heldStatuses: [{ statusEffectId: capped.id, durationTurns: capped.eliteBossMaxTurns! + 3 }, { statusEffectId: "stunned", durationTurns: 1 }] } };
      let rolls = 0;
      // The first roll is the attack's accuracy; every one after it comes up in the boss's favor.
      f.ctx.rng.next = () => (rolls++ === 0 ? 0.99 : 0);
      f.attack();
      expect(on(f.foe)).toEqual([[capped.id, capped.eliteBossMaxTurns!]]);
      const line = f.combat.log.find((entry) => entry.text.includes(" turns "))!;
      expect(line.text).not.toContain(getStatusEffect("stunned").name);
    });
  });

  test("every harmful status a monster puts out either bothers monsters or is not held", () => {
    const ids = new Set<Id>(STATUS_EFFECTS.flatMap((s) => s.debuffsAttackerOnHit?.statusEffectIds ?? []));
    const walk = (value: unknown): void => {
      if (!value || typeof value !== "object") return;
      for (const [key, inner] of Object.entries(value)) {
        if (key === "statusEffectId" && typeof inner === "string") ids.add(inner);
        if (key === "alsoApplyStatusEffectIds") for (const id of inner as Id[]) ids.add(id);
        walk(inner);
      }
    };
    walk(monsterSkills);
    let kept = 0;
    let dropped = 0;
    fight(WARD, (f) => {
      for (const id of ids) {
        const def = getStatusEffect(id);
        if (isHelpfulStatusEffect(def)) continue;
        delete f.combat.abilityFight;
        noteStatusRoll(f.hero, curse(id), "resisted", f.ctx.party, f.combat);
        const isHeld = held(f).length > 0;
        /** Everything a status can change on a monster: its stats, what hits and ticks take, what it can do. */
        const measure = (status?: Id) => {
          const foe = f.another();
          foe.defense = 20;
          foe.attack = 100;
          foe.speed = 100;
          if (status) applyStatusEffectToActor(foe, status, 3, { log: [] });
          const hits = (["physical", "fire", "poison"] as const).map((damageType) => f.lost(() => resolveSkillEffect({ kind: "damage", amount: 100, offenseMultiplierPercent: 0, damageType }, f.hero, foe, { log: [] }), foe));
          const burns = def.vulnerableTo?.statusEffectId;
          if (burns) applyStatusEffectToActor(foe, burns, 3, { log: [] });
          const ticks = f.lost(() => tickDotEffects(foe, { log: [], party: f.ctx.party }), foe);
          const restrained = foe.activeStatusEffects.some((s) => {
            const found = getStatusEffect(s.statusEffectId);
            return found.stuns || found.silences || found.accuracyPenaltyPercent;
          });
          return [foe.attack, foe.defense, foe.speed, foe.maxHp, ...hits, ticks, restrained].join();
        };
        if (isHeld) {
          kept++;
          expect([id, measure(id)]).not.toEqual([id, measure()]);
        } else {
          dropped++;
          expect([id, measure(id)]).toEqual([id, measure()]);
        }
      }
    });
    expect(kept).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0);
  });

  test("one that lands is held only with the effect for it", () => {
    fight(WARD, (f) => {
      cursed(f, "poisoned", 0);
      expect(held(f)).toEqual([]);
    });
    fight([...WARD, LANDED], (f) => {
      cursed(f, "poisoned", 0);
      expect(f.hero.activeStatusEffects.map((s) => s.statusEffectId)).toContain("poisoned");
      expect(held(f)).toEqual(["poisoned"]);
      cursed(f, "marked", 0);
      expect(held(f)).toEqual(["poisoned"]);
    });
  });

  test("a status an Artifact cancels is not held, even by a hero who already carries it", () => {
    fight([...WARD, LANDED], (f) => {
      applyStatusEffectToActor(f.hero, "poisoned", 3, { log: [] });
      let cancels = 0;
      f.ctx.cancelHostileStatus = () => (cancels++, true);
      f.ctx.rng.next = () => 0;
      cursed(f, "poisoned", 0);
      const stacked: SkillEffect = { ...curse("poisoned"), stackCount: { min: 1, max: 1 } };
      const aimedPast: SkillEffect = { ...curse("poisoned"), target: "allEnemies" };
      for (const effect of [stacked, aimedPast]) {
        applySkillEffects(sk("made-hex", { alwaysHits: true, effects: [effect] }) as SkillDefinition, f.foe, [f.hero], f.combat, f.ctx, f.combat.log);
      }
      expect(cancels).toBe(f.ctx.party.length + 2);
      expect(held(f)).toEqual([]);
    });
  });

  test("a status whose own chance failed is not held", () => {
    fight([...WARD, LANDED], (f) => {
      const hex = sk("made-hex", { alwaysHits: true, effects: [{ ...curse("poisoned"), chance: 0.5 }] }) as SkillDefinition;
      f.ctx.rng.next = () => 0.99;
      applySkillEffects(hex, f.foe, [f.hero], f.combat, f.ctx, f.combat.log);
      expect(f.hero.activeStatusEffects).toEqual([]);
      expect(held(f)).toEqual([]);
    });
  });

  test("the bearer resists with their own share only", () => {
    fight([...WARD, SHARES], (f) => {
      // The bearer's 50% lets a sure curse land below 0.5; their own share on top would end that at 0.375.
      cursed(f, "poisoned", 0.4);
      expect(f.hero.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["poisoned"]);
    });
  });

  test("an inert bearer shares no resistance", () => {
    fight([...WARD, SHARES], (f) => {
      const inert = STATUS_EFFECTS.find((s) => s.inert)!;
      applyStatusEffectToActor(f.hero, inert.id, 3, { log: [] });
      const ally = f.ctx.party.find((c) => c.classId === "mage")!;
      cursed(f, "poisoned", 0.76, ally);
      expect(ally.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["poisoned"]);
    });
  });

  test("the mark a guarding enemy puts on its attacker is held for the action after", () => {
    fight([...WARD, LANDED], (f) => {
      applyStatusEffectToActor(f.foe, "defiance", 9, { log: [] });
      f.attack();
      expect(held(f)).toEqual(["singled-out"]);
      expect(on(f.foe).map(([id]) => id)).not.toContain("singled-out");
      f.attack();
      expect(on(f.foe).map(([id]) => id)).toContain("singled-out");
    });
  });

  test("a status the class or an Artifact threw off counts too", () => {
    fight([KEEPS], (f) => {
      reach(f.ctx.party, getClass("acolyte").passiveSkill.ranks.find((rank) => rank.debuffResistPercent)!.unlockLevel);
      cursed(f, "poisoned", 0.99);
      expect(held(f)).toEqual(["poisoned"]);
    }, "acolyte");
    const artifact = getArtifact("pendant-of-calm");
    artifact.effects.push({ kind: "debuffResist", percent: 50 });
    try {
      fight([KEEPS], (f) => {
        f.hero.equippedArtifacts = artifactFixtures(artifact.id);
        cursed(f, "poisoned", 0.99);
        expect(held(f)).toEqual(["poisoned"]);
      });
    } finally {
      artifact.effects.pop();
    }
  });

  test("allies resist at the declared share while the bearer stands, not after they fall", () => {
    fight([...WARD, SHARES, FOR_ALLIES], (f) => {
      const ally = f.ctx.party.find((c) => c.classId === "mage")!;
      // Half of the bearer's 50% leaves a sure curse landing below 0.75.
      cursed(f, "poisoned", 0.74, ally);
      expect(ally.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["poisoned"]);
      expect(held(f)).toEqual([]);
      cursed(f, "slowed", 0.76, ally);
      expect(ally.activeStatusEffects).toHaveLength(1);
      expect(held(f)).toEqual(["slowed"]);
      f.hero.isAlive = false;
      f.hero.hp = 0;
      cursed(f, "burning", 0.76, ally);
      expect(ally.activeStatusEffects.map((s) => s.statusEffectId)).toContain("burning");
      expect(held(f)).toEqual(["slowed"]);
    });
  });

  test("without the effect for them, what an ally throws off is not held", () => {
    fight([...WARD, SHARES], (f) => {
      cursed(f, "slowed", 0.99, f.ctx.party.find((c) => c.classId === "mage")!);
      expect(held(f)).toEqual([]);
    });
  });

  function savedFight(body: (game: Game, heroId: Id) => void): void {
    const game = new Game(11, ["knight", "paladin", "mage", "acolyte"]);
    const hero = game.state.party[1]!;
    hero.equippedAbilityId = "warded-flesh";
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    game.currentSaveSlot = "slot1";
    body(game, hero.id);
  }

  test("a save made mid-fight brings them back", () => {
    savedFight((game, heroId) => {
      const heldStatuses = [{ statusEffectId: "poisoned", durationTurns: 3 }];
      game.state.combat!.abilityFight = { [heroId]: { damagingActions: 0, heldStatuses } };
      expect(saveRun(game)).not.toBeNull();
      expect(gameFromSave(loadSave("slot1"), "slot1").state.combat!.abilityFight![heroId]!.heldStatuses).toEqual(heldStatuses);
    });
  });

  test.each<[string, unknown]>([
    ["an unknown status", [{ statusEffectId: "nothing", durationTurns: 1 }]],
    ["no turns", [{ statusEffectId: "poisoned", durationTurns: 0 }]],
    ["part of a turn", [{ statusEffectId: "poisoned", durationTurns: 1.5 }]],
    ["one status twice", [{ statusEffectId: "poisoned", durationTurns: 1 }, { statusEffectId: "poisoned", durationTurns: 2 }]],
    ["no list", {}],
  ])("a save holding %s is refused", (_, heldStatuses) => {
    savedFight((game, heroId) => {
      game.state.combat!.abilityFight = { [heroId]: { damagingActions: 0, heldStatuses: heldStatuses as [] } };
      expect(isSaveStateValid(game.state)).toBe(false);
    });
  });
});

describe("Warded Flesh's text", () => {
  test("holds what it throws off, then what lands, then shares", () => {
    const kinds = (level: number) => getAbilityAtLevel("warded-flesh", level).effects.map((e) => e.kind);
    expect(kinds(0)).toEqual(["debuffResist", "holdStatus"]);
    expect(kinds(3)).toEqual(["debuffResist", "holdStatus", "holdStatus"]);
    expect(kinds(5)).toEqual(["debuffResist", "holdStatus", "holdStatus", "shareDebuffResist", "holdStatus"]);
  });

  test("reads as written at each step", () => {
    const line = (...effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("warded-flesh"), effects });
    expect(line({ ...RESIST, percent: 35 } as AbilityEffect, KEEPS, LANDED, SHARES, FOR_ALLIES)).toBe(
      "Harmful statuses enemies apply are 35% less likely to land. Each one you throw off is held, up to 3. Your next damaging action puts them all on the first enemy it hits. A harmful status that does land on you is held as well. Allies gain 50% of your resistance, and what they throw off is held for you.",
    );
  });

  test("needs exactly one effect to name how many are held", () => {
    const load = (...effects: AbilityEffect[]) => () => validateAbilities([{ ...getAbility("warded-flesh"), effects, levels: Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => ({ effects: { "0": { percent: 60 + i } } })) }]);
    expect(load(RESIST, KEEPS)).not.toThrow();
    expect(load(RESIST, LANDED)).toThrow("limit");
    expect(load(RESIST, KEEPS, { ...LANDED, limit: 3 } as AbilityEffect)).toThrow("limit");
  });
});

const SHARE = 30;
const SPREAD: AbilityEffect = { kind: "spread", percent: SHARE, durationTurns: 1 };
const TO_ALL: AbilityEffect = { kind: "spreadToAll" };
const HARMFUL: AbilityEffect = { kind: "spreadHarmful", durationTurns: 1 };
const part = (amount: number) => Math.round((amount * SHARE) / 100);

describe("Deepened Channel", () => {
  const made = (id: string, over: object) => sk(id, { slot: 1, ...over }) as SkillDefinition;
  const apply = (statusEffectId: Id, turns = 3): SkillEffect => ({ kind: "applyStatusEffect", statusEffectId, durationTurns: turns });

  /** A turn of `fight` with made-up skills beside the class's own; `cast` aims one of them at anyone. */
  function channel(
    effects: AbilityEffect[],
    skills: SkillDefinition[],
    body: (f: ReturnType<typeof setUp> & { cast: (skillId: Id, ...targets: Actor[]) => void; ally: (classId: Id) => Character }) => void,
    classId = "knight",
  ): void {
    const own = getClass(classId).skills;
    own.push(...skills);
    try {
      fight(effects, (f) => {
        const ally = (id: Id) => {
          const found = f.ctx.party.find((c) => c.classId === id)!;
          found.hp = found.maxHp = 1000;
          return found;
        };
        for (const c of f.ctx.party) if (c !== f.hero) c.hp = c.maxHp = 1000;
        const cast = (skillId: Id, ...targets: Actor[]) => {
          const ref: CombatantRef = { kind: "character", id: f.hero.id };
          f.combat.queuedActions = [{ actor: ref, source: { kind: "skill", skillId }, targets: targets.map((target) => ({ kind: isCharacter(target) ? "character" as const : isSummon(target) ? "summon" as const : "monster" as const, id: target.id })) }];
          runCharacterTurn(ref, f.combat, f.ctx);
        };
        body({ ...f, cast, ally });
      }, classId);
    } finally {
      own.splice(own.length - skills.length, skills.length);
    }
  }

  const strike = made("made-strike", { effects: [HIT] });
  const mend = made("made-mend", { target: "singleAlly", effects: [{ kind: "heal", amount: 100 }] });
  const turnsOf = (actor: Actor, statusEffectId: Id) => actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)?.turnsRemaining;

  test("carries a share of the damage dealt to the most wounded other enemy, its defense left out", () => {
    channel([SPREAD], [strike], (f) => {
      const hurt = f.another();
      const hale = f.another();
      hurt.hp = hurt.maxHp / 2;
      hurt.defense = 10_000;
      const before = [f.foe.hp, hurt.hp, hale.hp];
      f.cast(strike.id, f.foe);
      expect([before[0]! - f.foe.hp, before[1]! - hurt.hp, before[2]! - hale.hp]).toEqual([100, part(100), 0]);
      expect(f.combat.log.map((e) => e.text)).toContain(`${hurt.name} takes ${part(100)} damage from ${f.hero.name}'s ${strike.name}.`);
      expect(f.combat.log.find((e) => e.hit?.targetId === hurt.id)?.hit?.amount).toBe(part(100));
    });
  });

  test("a critical hit and the die are in the share", () => {
    const restore = mockAll([[BALANCE.combat, { baseCritChancePercent: 10 }]]);
    try {
      channel([SPREAD], [], (f) => {
        const other = f.another();
        f.ctx.rng.chance = () => true;
        const main = f.foe.hp;
        const before = other.hp;
        f.turn("loaded-dice");
        expect(f.combat.log.some((e) => e.hit?.targetId === f.foe.id && e.hit.crit)).toBe(true);
        expect(before - other.hp).toBe(part(main - f.foe.hp));
        expect(f.combat.log.some((e) => e.hit?.targetId === other.id && e.hit.crit)).toBe(false);
      }, "jester");
    } finally {
      restore();
    }
  });

  test("counts the hit before a shield and past the last HP", () => {
    channel([SPREAD], [strike], (f) => {
      const other = f.another();
      applyStatusEffectToActor(f.foe, "bark-ward", 3, { log: [] });
      f.foe.hp = 10;
      const before = other.hp;
      f.cast(strike.id, f.foe);
      expect(before - other.hp).toBe(part(100));
    });
  });

  test("an enemy that cannot be targeted is skipped, and with none left the same one takes the share", () => {
    channel([SPREAD], [strike], (f) => {
      const hidden = f.another();
      hidden.hp = 1000;
      applyStatusEffectToActor(hidden, "airborne", 3, { log: [] });
      expect(f.lost(() => f.cast(strike.id, f.foe))).toBe(100 + part(100));
      expect(hidden.hp).toBe(1000);
    });
  });

  test("alone and felled, the target takes nothing more", () => {
    channel([SPREAD], [strike], (f) => {
      f.foe.hp = 10;
      f.cast(strike.id, f.foe);
      expect(f.combat.log.filter((e) => e.hit?.targetId === f.foe.id).length).toBe(1);
      expect(f.combat.log.filter((e) => e.kind === "death").length).toBe(1);
    });
  });

  test("reaches every other target at +3", () => {
    channel([SPREAD, TO_ALL], [strike], (f) => {
      const others = [f.another(), f.another()];
      const before = others.map((o) => o.hp);
      expect(f.lost(() => f.cast(strike.id, f.foe))).toBe(100);
      expect(others.map((o, i) => before[i]! - o.hp)).toEqual([part(100), part(100)]);
    });
  });

  test("carries a share of a heal, counted before the first hero's HP limit, never onto a summon", () => {
    channel([SPREAD], [mend], (f) => {
      const main = f.ally("mage");
      const hurt = f.ally("paladin");
      main.hp = main.maxHp - 1;
      hurt.hp = 100;
      f.hero.hp = 9000;
      const summon = spawnSummon({ kind: "summon", summonCastId: "summon-golem" }, f.hero, f.combat, f.ctx, [])!;
      summon.hp = 1;
      f.cast(mend.id, main);
      expect([main.hp, hurt.hp, summon.hp]).toEqual([main.maxHp, 100 + part(100), 1]);
    });
  });

  test("a healed summon's share goes to a hero", () => {
    channel([SPREAD], [mend], (f) => {
      const hurt = f.ally("paladin");
      hurt.hp = 100;
      const summon = spawnSummon({ kind: "summon", summonCastId: "summon-golem" }, f.hero, f.combat, f.ctx, [])!;
      f.cast(mend.id, summon);
      expect(hurt.hp).toBe(100 + part(100));
    });
  });

  test("a heal takes the second hero's own healing bonus, and the first hero's stays out", () => {
    const cut = getStatusEffect("systemic-collapse").healingReceivedReductionPercent!;
    const taken = (on: "main" | "other") => {
      let gained = 0;
      channel([SPREAD], [mend], (f) => {
        const main = f.ally("mage");
        const other = f.ally("paladin");
        main.hp = 500;
        other.hp = 100;
        applyStatusEffectToActor(on === "main" ? main : other, "systemic-collapse", 3, { log: [] });
        f.cast(mend.id, main);
        gained = other.hp - 100;
      });
      return gained;
    };
    expect(taken("main")).toBe(part(100));
    expect(taken("other")).toBe(Math.round(part(100) * (1 - cut / 100)));
  });

  test("alone, the same target takes the share of damage and healing, no status with it", () => {
    const both = made("made-both", { target: "singleAlly", effects: [{ kind: "heal", amount: 100 }, apply("odes-edge")] });
    const sear = made("made-sear", { effects: [HIT, apply("hexed")] });
    channel([SPREAD, HARMFUL], [both, sear], (f) => {
      expect(f.lost(() => f.cast(sear.id, f.foe))).toBe(100 + part(100));
      expect(f.combat.log.filter((e) => e.text.includes(getStatusEffect("hexed").name)).length).toBe(1);
      for (const c of f.ctx.party) if (c !== f.hero) c.isAlive = false;
      f.hero.hp = 100;
      f.combat.log.length = 0;
      f.cast(both.id, f.hero);
      expect(f.hero.hp).toBe(100 + 100 + part(100));
      expect(turnsOf(f.hero, "odes-edge")).toBe(3);
    });
  });

  test("helpful statuses go along for one turn, an Ode by the second hero's own role", () => {
    channel([SPREAD], [], (f) => {
      const main = f.ally("mage");
      const second = f.ally("paladin");
      second.hp = 10;
      f.cast("ode-to-the-unbroken", main);
      expect(turnsOf(main, "odes-fire")).toBe(2);
      expect(turnsOf(second, "odes-ward")).toBe(1);
      expect(turnsOf(second, "unbroken")).toBe(1);
    }, "bard");
  });

  test("never the caster for a skill that leaves them out", () => {
    channel([SPREAD, TO_ALL], [], (f) => {
      const main = f.ally("mage");
      f.hero.hp = 1;
      f.cast("ode-to-the-unbroken", main);
      expect(f.hero.activeStatusEffects).toEqual([]);
      expect(turnsOf(f.ally("paladin"), "unbroken")).toBe(1);
    }, "bard");
  });

  test("a shield goes along at the share", () => {
    const ward = made("made-ward", { target: "singleAlly", effects: [apply("bark-ward")] });
    channel([SPREAD], [ward], (f) => {
      const main = f.ally("mage");
      const second = f.ally("paladin");
      second.hp = 10;
      f.cast(ward.id, main);
      const size = (c: Character) => c.activeStatusEffects.find((s) => s.statusEffectId === "bark-ward")!.shieldMax!;
      const { amount, percent, stat } = getStatusEffect("bark-ward").shield!;
      const whole = amount + ((f.hero[stat] as number) * percent) / 100;
      expect(size(main)).toBe(Math.round(whole));
      expect(size(second)).toBe(Math.round((Math.round(whole) * SHARE) / 100));
    });
  });

  test("a status that stands for one hero stays put", () => {
    for (const statusEffectId of ["interposed", "guardian-angel"]) {
      const guard = made("made-guard", { target: "singleAlly", targetsOtherAlliesOnly: true, effects: [apply(statusEffectId)] });
      channel([SPREAD, TO_ALL, HARMFUL], [guard], (f) => {
        const main = f.ally("mage");
        f.cast(guard.id, main);
        expect(turnsOf(main, statusEffectId)).toBe(3);
        for (const c of f.ctx.party) if (c !== main) expect(turnsOf(c, statusEffectId)).toBeUndefined();
      });
    }
    expect(STATUS_EFFECTS.filter((s) => s.interceptsForSource || s.reviveHpPercent).every((s) => s.standsForOne)).toBe(true);
  });

  test("harmful statuses need the +5 effect, and a stun or a bomb never travels", () => {
    const sear = made("made-sear", { effects: [HIT, apply("hexed"), apply("stunned"), apply("limpet")] });
    for (const [effects, travels] of [[[SPREAD], undefined], [[SPREAD, HARMFUL], 1]] as const) {
      channel([...effects], [sear], (f) => {
        const other = f.another();
        f.cast(sear.id, f.foe);
        expect(turnsOf(other, "hexed")).toBe(travels);
        expect([turnsOf(other, "stunned"), turnsOf(other, "limpet")]).toEqual([undefined, undefined]);
        expect(turnsOf(f.foe, "stunned")).toBeDefined();
      });
    }
  });

  const statusOn = (actor: Actor, statusEffectId: Id) => actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)!;

  test.each(["hexed", "bleeding"])("%s carried onto a longer one keeps its turns and adds its stack", (statusEffectId) => {
    const curse = made("made-curse", { effects: [apply(statusEffectId)] });
    channel([SPREAD, HARMFUL], [curse], (f) => {
      const other = f.another();
      f.cast(curse.id, f.foe);
      // The first cast reached the other enemy for a turn; give it the longer one of its own.
      other.activeStatusEffects = [];
      f.foe.activeStatusEffects = [];
      applyStatusEffectToActor(f.foe, statusEffectId, 3, { log: [] });
      f.cast(curse.id, other);
      expect([statusOn(f.foe, statusEffectId).turnsRemaining, statusOn(f.foe, statusEffectId).stacks]).toEqual([3, 2]);
      // Bleeding counts each stack down on its own: the new one still lasts its single turn.
      if (statusEffectId === "bleeding") expect(statusOn(f.foe, statusEffectId).stackRemainingTurns).toEqual([3, 1]);
    });
  });

  test("a stack already at its cap leaves the longer one as it was", () => {
    const curse = made("made-curse", { effects: [apply("hexed")] });
    channel([SPREAD, HARMFUL], [curse], (f) => {
      const other = f.another();
      for (let i = 0; i < getStatusEffect("hexed").maxStacks!; i++) applyStatusEffectToActor(f.foe, "hexed", 3, { log: [] });
      const held = statusOn(f.foe, "hexed");
      f.cast(curse.id, other);
      expect(statusOn(f.foe, "hexed")).toBe(held);
    });
  });

  test("Hex on one enemy, then on another, leaves the first its turns", () => {
    channel([SPREAD, HARMFUL], [], (f) => {
      const other = f.another();
      f.turn("hex", f.foe);
      const turns = statusOn(f.foe, "hexed").turnsRemaining!;
      expect(turns).toBeGreaterThan(1);
      f.hero.cooldownsRemaining = {};
      f.turn("hex", other);
      expect(statusOn(f.foe, "hexed").turnsRemaining).toBe(turns);
      expect(statusOn(f.foe, "hexed").stacks).toBe(2);
    }, "warlock");
  });

  test("an Ode on one hero, then on another, leaves the first its own", () => {
    channel([SPREAD], [], (f) => {
      const [first, second] = [f.ally("mage"), f.ally("paladin")];
      f.cast("ode-to-the-unbroken", first);
      const held = statusOn(first, "odes-fire");
      expect(held.turnsRemaining).toBeGreaterThan(1);
      first.hp = 1;
      f.hero.cooldownsRemaining = {};
      f.cast("ode-to-the-unbroken", second);
      expect(statusOn(first, "odes-fire")).toBe(held);
      expect(statusOn(first, "odes-fire").turnsRemaining).toBe(2);
    }, "bard");
  });

  test("the share is no direct hit: it opens no Deep Wound and wakes no sleeper", () => {
    channel([SPREAD], [strike], (f) => {
      const other = f.another();
      applyStatusEffectToActor(other, "deep-wound", 3, { log: [] });
      applyStatusEffectToActor(other, "asleep", 3, { log: [] });
      expect(f.lost(() => f.cast(strike.id, f.foe), other)).toBe(part(100));
      expect(turnsOf(other, "asleep")).toBe(3);
    });
  });

  test("alone, a Deep Wound opens for the hit and not again for the share", () => {
    channel([SPREAD], [strike], (f) => {
      applyStatusEffectToActor(f.foe, "deep-wound", 3, { log: [] });
      const hit = f.lost(() => f.cast(strike.id, f.foe));
      const wounded = f.combat.log.filter((e) => e.text.includes(getStatusEffect("deep-wound").name));
      expect(wounded).toHaveLength(1);
      expect(hit).toBeGreaterThan(100 + part(100));
    });
  });

  test("a carried stack never completes a status that costs a turn", () => {
    channel([SPREAD, TO_ALL, HARMFUL], [], (f) => {
      reach(f.ctx.party, 60);
      f.hero.mp = f.hero.maxMp = 10_000;
      const others = [f.another(), f.another()];
      f.cast("ice-age", f.foe, ...others);
      for (const foe of [f.foe, ...others]) expect(statusOn(foe, "chilled").stacks).toBe(1);
      f.cast("frost-lance", f.foe);
      expect(turnsOf(f.foe, "frozen")).toBeDefined();
      for (const foe of others) {
        expect(turnsOf(foe, "frozen")).toBeUndefined();
        expect(statusOn(foe, "chilled").stacks).toBe(1);
      }
    }, "mage");
  });

  const watching = (calls: [string, unknown[]][]) => new Proxy({}, {
    get: (_, name: string) => (...args: unknown[]) => {
      calls.push([name, args]);
      return name === "beginAction" ? {} : name === "takeDirectDamageBonus" ? 0 : undefined;
    },
  }) as ArtifactRoundHooks;

  test("the share reports nothing to Artifacts and fills no counter", () => {
    const heard = (effects: AbilityEffect[]) => {
      const calls: [string, unknown[]][] = [];
      let others: Monster[] = [];
      channel(effects, [], (f) => {
        others = [f.another()];
        f.turn(poke.id, f.foe, watching(calls));
        expect(others[0]!.maxHp - others[0]!.hp).toBe(effects.includes(SPREAD) ? part(100) : 0);
        expect(f.combat.abilityFight?.[f.hero.id]?.counters).toBeUndefined();
      });
      const resolved = calls.find(([name]) => name === "onDirectActionResolved")![1][1] as { affected: Id[]; hpLost: number };
      return { names: calls.map(([name]) => name), affected: resolved.affected.length, hpLost: resolved.hpLost };
    };
    expect(heard([SPREAD])).toEqual(heard([]));
  });

  test("a channel pulse carries nothing", () => {
    channel([SPREAD, TO_ALL, HARMFUL], [], (f) => {
      const other = f.another();
      f.ally("mage");
      applyStatusEffectToActor(f.hero, "vigil-channel", 3, { log: [] });
      f.combat.queuedActions = [];
      runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
      expect(f.foe.hp).toBeLessThan(f.foe.maxHp);
      expect(f.foe.maxHp - f.foe.hp).toBe(other.maxHp - other.hp);
      expect(f.combat.log.filter((e) => e.hit?.targetId === other.id)).toHaveLength(1);
    }, "paladin");
  });

  test("a carried recovery takes the recipient's penalty on skill healing", () => {
    const tend = made("made-tend", { target: "singleAlly", effects: [apply("mending-iii")] });
    const ticked = (artifacts: Id[]) => {
      let gained = 0;
      channel([SPREAD], [tend], (f) => {
        const [main, second] = [f.ally("mage"), f.ally("paladin")];
        second.equippedArtifacts = artifactFixtures(...artifacts);
        second.hp = 10;
        f.cast(tend.id, main);
        const before = second.hp;
        tickDotEffects(second, { log: [], party: f.ctx.party });
        gained = second.hp - before;
      });
      return gained;
    };
    const penalty = getArtifact("leaden-mantle").skillHealingPenaltyPercent!;
    expect(ticked(["leaden-mantle"])).toBe(Math.round(ticked([]) * (1 - penalty / 100)));
  });

  test("a missed attack and an area skill carry nothing", () => {
    const sweep = made("made-sweep", { target: "allEnemies", effects: [HIT, apply("hexed")] });
    channel([SPREAD, HARMFUL], [strike, sweep], (f) => {
      const other = f.another();
      f.cast(sweep.id, f.foe, other);
      expect([other.maxHp - other.hp, f.foe.maxHp - f.foe.hp]).toEqual([100, 100]);
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      expect(f.lost(() => f.cast(strike.id, f.foe))).toBe(0);
      expect(other.maxHp - other.hp).toBe(100);
    });
  });

  test("a Command carries nothing", () => {
    channel([SPREAD, TO_ALL], [], (f) => {
      const other = f.another();
      const minion = spawnSummon({ kind: "summon", summonCastId: "summon-goblin" }, f.hero, f.combat, f.ctx, [])!;
      const ref: CombatantRef = { kind: "character", id: f.hero.id };
      const skillId = getSummonArchetype(minion.archetypeId).signatureSkillIds![0]!;
      f.combat.queuedActions = [{ actor: ref, source: { kind: "skill", skillId: "command", command: { summonId: minion.id, skillId } }, targets: [{ kind: "monster", id: f.foe.id }] }];
      runCharacterTurn(ref, f.combat, f.ctx);
      expect(f.foe.hp).toBeLessThan(f.foe.maxHp);
      expect(other.hp).toBe(other.maxHp);
    }, "summoner");
  });

  test("sets off no lifesteal or reflection, and an enemy it fells is the hero's kill", () => {
    const DRAIN: AbilityEffect = { kind: "lifesteal", percent: 50 };
    const REAP: AbilityEffect = { kind: "healOnKill", amount: 1000 };
    channel([SPREAD, DRAIN, REAP], [strike], (f) => {
      const other = f.another();
      applyStatusEffectToActor(other, "riposte", 3, { log: [] });
      other.hp = 1;
      f.hero.hp = 100;
      f.cast(strike.id, f.foe);
      expect(other.hp).toBe(0);
      expect(f.hero.hp).toBe(100 + 50 + 1000);
    });
  });
});

describe("Deepened Channel's text", () => {
  test("spreads, then to all, then harmful statuses", () => {
    const kinds = (level: number) => getAbilityAtLevel("deepened-channel", level).effects.map((e) => e.kind);
    expect(kinds(0)).toEqual(["spread"]);
    expect(kinds(3)).toEqual(["spread", "spreadToAll"]);
    expect(kinds(5)).toEqual(["spread", "spreadToAll", "spreadHarmful"]);
  });

  test("reads as written for each effect", () => {
    const line = (...effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("deepened-channel"), effects });
    expect(line(SPREAD)).toBe("30% of the damage and healing of your single-target actions also reaches the most wounded other target on that side, with helpful statuses for 1 turn. With no other, the same target takes it.");
    expect(line(TO_ALL)).toBe("It reaches every other target on that side.");
    expect(line(HARMFUL)).toBe("Harmful statuses go with it for 1 turn, unless they cost a turn.");
  });
});

const HEX_TURNS = 3;
const binds = (statusEffectIds: Id[], percent = 100): AbilityEffect => ({ kind: "afflict", statusEffectIds, durationTurns: HEX_TURNS, percent });
const cut = (id: Id, over: object = {}) => ({ id, name: id, description: "x", perTurnEffects: [{ kind: "modifyCombatStat" as const, combatStat: "defense" as const, amount: -10 }], ...over });
const HEXES = [
  cut("made-first"),
  cut("made-first-ii", { rankOf: "made-first", rankLevel: 2 }),
  cut("made-rot", { perTurnEffects: [{ kind: "damage", amount: 100, damageType: "poison" }] }),
  cut("made-third"),
  cut("made-gash", { perTurnEffects: [{ kind: "damage", amount: 100, damageType: "bleed" }] }),
];
const HEX_LIST = ["made-first", "made-rot", "made-third"];

describe("a binding affliction", () => {
  function hexed(body: () => void): void {
    STATUS_EFFECTS.push(...HEXES);
    try {
      body();
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(HEXES[0]!), HEXES.length);
    }
  }
  const on = (foe: Monster) => foe.activeStatusEffects.map((s) => s.statusEffectId);
  type Fight = Parameters<Parameters<typeof fight>[1]>[0];

  test("each enemy hit takes the first status it does not carry", () => {
    hexed(() => fight([binds(HEX_LIST)], (f) => {
      const other = f.another();
      f.attack();
      expect(on(f.foe)).toEqual(["made-first"]);
      expect(on(other)).toEqual([]);
      expect(f.foe.activeStatusEffects[0]!.turnsRemaining).toBe(HEX_TURNS);
      f.attack();
      f.attack();
      expect(on(f.foe)).toEqual(HEX_LIST);
      const before = structuredClone(f.foe.activeStatusEffects);
      f.attack();
      expect(f.foe.activeStatusEffects).toEqual(before);
    }));
  });

  test("a higher rank of a status counts as carried", () => {
    hexed(() => fight([binds(HEX_LIST)], (f) => {
      applyStatusEffectToActor(f.foe, "made-first-ii", 2, { log: [] });
      f.attack();
      expect(on(f.foe)).toEqual(["made-first-ii", "made-rot"]);
    }));
  });

  test("a status the enemy is immune to is passed over", () => {
    hexed(() => fight([binds(["made-gash", "made-third"])], (f) => {
      const bony = spawnInto(f.ctx, "skeleton-guard");
      bony.hp = bony.maxHp = 1_000_000;
      f.combat.combatants.push({ ref: { kind: "monster", id: bony.id }, speed: bony.speed });
      expect(isImmuneToStatus(bony, getStatusEffect("made-gash"))).toBe(true);
      f.turn(poke.id, bony);
      expect(on(bony)).toEqual(["made-third"]);
    }));
  });

  test("a status-only skill and a miss put nothing on", () => {
    hexed(() => fight([binds(HEX_LIST)], (f) => {
      const curse = sk("made-curse", { slot: 1, effects: [{ kind: "applyStatusEffect", statusEffectId: "made-third", durationTurns: 2 }] }) as SkillDefinition;
      getClass("knight").skills.push(curse);
      try {
        f.turn(curse.id);
        expect(on(f.foe)).toEqual(["made-third"]);
        f.foe.speed = 1000;
        f.ctx.rng.next = () => 0;
        f.attack();
        expect(on(f.foe)).toEqual(["made-third"]);
      } finally {
        getClass("knight").skills.pop();
      }
    }));
  });

  const bound = (percent: number, id: Id, read: (f: Fight) => number): number => {
    let result = 0;
    hexed(() => fight([binds([id], percent)], (f) => {
      f.foe.defense = 100;
      f.foe.maxHp = f.foe.hp = 1_000_000;
      f.attack();
      result = read(f);
    }));
    return result;
  };

  test("the declared strength reaches a stat cut and a tick", () => {
    const defense = (f: Fight) => 100 - f.foe.defense;
    expect(bound(100, "made-first", defense)).toBe(10);
    expect(bound(150, "made-first", defense)).toBe(15);
    const tick = (f: Fight) => {
      f.foe.defense = 0;
      return f.lost(() => tickDotEffects(f.foe, { log: f.combat.log, party: f.ctx.party }));
    };
    expect(bound(100, "made-rot", tick)).toBeGreaterThan(0);
    expect(bound(150, "made-rot", tick)).toBe(Math.round(bound(100, "made-rot", tick) * 1.5));
  });

  test("the loader refuses an unknown or a helpful status in the list, and an empty list", () => {
    const levels = Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => ({ effects: { "0": { percent: i + 2 } } }));
    const load = (effect: AbilityEffect) => () => validateAbilities([{ id: "made", name: "Made", description: "", rarity: "common", effects: [{ kind: "expBoost", percent: 1 }, effect], levels }]);
    const helpful = STATUS_EFFECTS.find(isHelpfulStatusEffect)!.id;
    const harmful = STATUS_EFFECTS.find((s) => !isHelpfulStatusEffect(s))!.id;
    expect(load(binds([harmful]))).not.toThrow();
    for (const list of [[], ["no-such-status"], [harmful, helpful]]) expect(load(binds(list))).toThrow("statusEffectIds");
    expect(load(binds([harmful], 90))).toThrow("percent");
  });

  test("the lines it shows", () => {
    const line = (percent: number) => formatAbilityEffect({ ...getAbility("hexbinder"), effects: [{ kind: "afflict", statusEffectIds: ["slowed", "weakened", "enfeebled", "poisoned"], durationTurns: 3, percent }] });
    const sentence = "Your damaging actions put on each enemy they hit the first of these it does not carry, for 3 turns: Slowed, Weakened, Enfeebled, Poisoned";
    expect(line(100)).toBe(`${sentence}.`);
    expect(line(110)).toBe(`${sentence}, 10% stronger than usual.`);
    const of = (effect: AbilityEffect) => formatAbilityEffect({ ...getAbility("hexbinder"), effects: [effect] });
    expect(of({ kind: "afflictedDamage", percent: 5 })).toBe("5% more direct damage for each harmful status on the target, whoever put it there.");
    expect(of({ kind: "afflictedExposure", count: 4, percent: 12 })).toBe("An enemy with 4 or more harmful statuses takes 12% more direct damage from everyone.");
  });
});

describe("a blast", () => {
  const PER_POINT = 10;
  const MARROW: AbilityEffect = { kind: "counter", counter: "marrow", on: "partyHitOrAfflicted", amount: 1, limit: 3 };
  const BLAST: AbilityEffect = { kind: "counterBlast", counter: "marrow", percent: PER_POINT, reach: "all", needsFull: true, animation: null };
  const HARDENS: AbilityEffect = { kind: "counterOutput", counter: "marrow", percent: 10 };
  const marrow = (f: ReturnType<typeof setUp>) => counterValue(f.hero, "marrow", f.combat);
  const hold = (f: ReturnType<typeof setUp>, points: number) => {
    Object.assign(f.hero, { attack: 200, magicPower: 0 });
    f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { marrow: points } } };
  };
  /** 3 points at 10% of 200, raised by the 30% of the same 3 points. */
  const BLOWN = 78;
  const STRUCK = 130;

  test("at the limit a landed basic attack strikes every enemy and empties it", () => {
    fight([MARROW, HARDENS, BLAST], (f) => {
      const other = f.another();
      hold(f, 3);
      const before = other.hp;
      expect(f.lost(() => f.attack())).toBe(STRUCK + BLOWN);
      expect(before - other.hp).toBe(BLOWN);
      expect(marrow(f)).toBe(0);
      expect(f.combat.log.map((e) => e.text)).toContain(t("combat.blast.marrow", { actor: f.hero.name }));
    });
  });

  test("below the limit, on a miss and on a skill nothing is spent", () => {
    fight([MARROW, BLAST], (f) => {
      hold(f, 2);
      expect(f.lost(() => f.attack())).toBe(FIRST);
      expect(marrow(f)).toBe(2);
      hold(f, 3);
      expect(f.lost(() => f.turn(bolt.id))).toBe(FIRST);
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      expect(f.lost(() => f.attack())).toBe(0);
      expect(marrow(f)).toBe(3);
    });
  });

  test("with its target dead the others are struck; with none left nothing is spent", () => {
    fight([MARROW, BLAST], (f) => {
      const other = f.another();
      hold(f, 3);
      f.foe.hp = 1;
      const before = other.hp;
      f.attack();
      expect(before - other.hp).toBe(60);
      expect(marrow(f)).toBe(0);
    });
    fight([MARROW, BLAST], (f) => {
      hold(f, 3);
      f.foe.hp = 1;
      f.attack();
      expect(marrow(f)).toBe(3);
    });
  });

  test("one that reaches its target takes another when the target falls", () => {
    fight([MARROW, { ...BLAST, reach: "target" } as AbilityEffect], (f) => {
      const other = f.another();
      hold(f, 3);
      let before = other.hp;
      expect(f.lost(() => f.attack())).toBe(FIRST + 60);
      expect(other.hp).toBe(before);
      hold(f, 3);
      f.foe.hp = 1;
      before = other.hp;
      f.attack();
      expect(before - other.hp).toBe(60);
    });
  });

  test("the row names the blast only when one is due", () => {
    fight([MARROW, BLAST], (f) => {
      hold(f, 2);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBeNull();
      expect(pendingBlast(f.hero, f.combat)).toBeNull();
      hold(f, 3);
      expect(pendingBlast(f.hero, f.combat)).toEqual({ counter: "marrow", points: 3, percent: PER_POINT, reach: "all" });
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Marrow strikes all enemies");
    });
  });
});

describe("a charge", () => {
  const PER_POINT = 10;
  const CHARGE: AbilityEffect = { kind: "counter", counter: "charge", on: "partyAction", amount: 1, limit: 3 };
  const BOLT: AbilityEffect = { kind: "counterBlast", counter: "charge", percent: PER_POINT, reach: "target", animation: null };
  const TO_ALL: AbilityEffect = { kind: "counterBlastToAll", counter: "charge" };
  const SEAL: AbilityEffect = { kind: "blastStatus", statusEffectId: "silenced", durationTurns: 1, guardStatusEffectId: "faltering", guardDurationTurns: 2 };
  const AURA = [CHARGE, BOLT];
  type Fight = ReturnType<typeof setUp>;
  const charge = (f: Fight) => counterValue(f.hero, "charge", f.combat);
  /** 10% of 200 for each point. */
  const hold = (f: Fight, points: number) => {
    Object.assign(f.hero, { attack: 200, magicPower: 0 });
    f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { charge: points } } };
  };
  const statuses = (actor: Actor) => actor.activeStatusEffects.map((s) => [s.statusEffectId, s.turnsRemaining]);
  const act = (f: Fight, classId: Id, queued: Partial<Parameters<typeof runCharacterTurn>[1]["queuedActions"][number]> = {}) => {
    const ally = f.ctx.party.find((c) => c.classId === classId)!;
    const ref: CombatantRef = { kind: "character", id: ally.id };
    const skillId = getClass(classId).skills.find((s) => s.slot === 0)!.id;
    f.combat.queuedActions = [{ actor: ref, source: { kind: "skill", skillId }, targets: [{ kind: "monster", id: f.foe.id }], ...queued }];
    runCharacterTurn(ref, f.combat, f.ctx);
    return ally;
  };

  test("every hero's action stores 1, the bearer's included, up to the limit", () => {
    fight(AURA, (f) => {
      f.turn(bolt.id);
      expect(charge(f)).toBe(1);
      act(f, "mage");
      expect(charge(f)).toBe(2);
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      f.turn(bolt.id);
      expect(charge(f)).toBe(3);
      act(f, "paladin");
      expect(charge(f)).toBe(3);
    });
  });

  test("a Command is its caster's action", () => {
    fight(AURA, (f) => {
      const minion = spawnSummon({ kind: "summon", summonCastId: "summon-goblin" }, f.hero, f.combat, f.ctx, [])!;
      const skillId = getSummonArchetype(minion.archetypeId).signatureSkillIds![0]!;
      const ref: CombatantRef = { kind: "character", id: f.hero.id };
      f.combat.queuedActions = [{ actor: ref, source: { kind: "skill", skillId: "command", command: { summonId: minion.id, skillId } }, targets: [{ kind: "monster", id: f.foe.id }] }];
      runCharacterTurn(ref, f.combat, f.ctx);
      expect(charge(f)).toBe(1);
      f.combat.queuedActions = [];
      expect(f.lost(() => runSummonTurn({ kind: "summon", id: minion.id }, f.combat, f.ctx))).toBeGreaterThan(0);
      expect(charge(f)).toBe(1);
    }, "summoner");
  });

  test("an item and a lost turn store nothing", () => {
    fight(AURA, (f) => {
      const item = "small-health-potion";
      f.ctx.inventory[item] = 1;
      f.turn(bolt.id);
      act(f, "mage", { source: { kind: "item", itemId: item }, targets: [{ kind: "character", id: f.hero.id }] });
      expect(charge(f)).toBe(1);
      applyStatusEffectToActor(f.ctx.party.find((c) => c.classId === "mage")!, "stunned", 1, { log: [] });
      act(f, "mage");
      expect(charge(f)).toBe(1);
    });
  });

  test("a channel pulse stores nothing", () => {
    fight(AURA, (f) => {
      applyStatusEffectToActor(f.hero, "vigil-channel", 3, { log: [] });
      f.combat.queuedActions = [];
      runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
      expect(f.combat.log.map((e) => e.text)).toContain(t("combat.channelPulse", { actor: f.hero.name, skill: getSkill("vigil").name }));
      expect(charge(f)).toBe(0);
    });
  });

  test("a save made mid-fight keeps the charge, and a bad one is refused", () => {
    withAbility(AURA, (id) => {
      const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
      const hero = game.state.party[2]!;
      hero.equippedAbilityId = id;
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      game.currentSaveSlot = "slot1";
      game.state.combat.abilityFight = { [hero.id]: { damagingActions: 0, counters: { charge: 2 } } };
      expect(saveRun(game)).not.toBeNull();
      expect(gameFromSave(loadSave("slot1"), "slot1").state.combat!.abilityFight![hero.id]!.counters).toEqual({ charge: 2 });
      game.state.combat.abilityFight[hero.id]!.counters = { charge: -1 };
      expect(isSaveStateValid(game.state)).toBe(false);
    });
  });

  test("a repeated action stores only its first time, an added strike nothing", () => {
    for (const [effect, casts] of [[{ kind: "repeatAction", every: 1, percent: 50 }, 2], [EXTRA, 2]] as const) {
      fight(AURA, (f) => {
        withAbility([effect as AbilityEffect], (id) => {
          const mage = f.ctx.party.find((c) => c.classId === "mage")!;
          mage.equippedAbilityId = id;
          act(f, "mage");
          expect(f.combat.log.filter((e) => e.hit?.targetId === f.foe.id)).toHaveLength(casts);
          expect(charge(f)).toBe(1);
        });
      });
    }
  });

  test("a landed basic attack calls down what was held, then stores 1", () => {
    fight(AURA, (f) => {
      hold(f, 2);
      expect(f.lost(() => f.attack())).toBe(FIRST + 40);
      expect(charge(f)).toBe(1);
      expect(f.combat.log.map((e) => e.text)).toContain(t("combat.blast.charge", { actor: f.hero.name }));
    });
  });

  test("a missed one keeps it all and stores 1", () => {
    fight(AURA, (f) => {
      hold(f, 2);
      f.foe.speed = 1000;
      f.ctx.rng.next = () => 0;
      expect(f.lost(() => f.attack())).toBe(0);
      expect(charge(f)).toBe(3);
    });
  });

  test("the target alone below full, every enemy at full with the effect for it", () => {
    fight([...AURA, TO_ALL], (f) => {
      const other = f.another();
      hold(f, 2);
      expect(f.lost(() => f.attack(), other)).toBe(0);
      hold(f, 3);
      expect(f.lost(() => f.attack(), other)).toBe(60);
    });
  });

  test("a target that fell passes the bolt on; with none left nothing is spent", () => {
    fight(AURA, (f) => {
      const other = f.another();
      hold(f, 2);
      f.foe.hp = 1;
      expect(f.lost(() => f.attack(), other)).toBe(40);
      expect(charge(f)).toBe(1);
    });
    fight(AURA, (f) => {
      hold(f, 1);
      f.foe.hp = 1;
      f.attack();
      expect(charge(f)).toBe(2);
    });
  });

  test("the row names what is due", () => {
    fight([...AURA, TO_ALL], (f) => {
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBeNull();
      hold(f, 2);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Lightning, 2 Charge");
      hold(f, 3);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Lightning on all enemies");
      expect(shownCounter(f.hero, f.combat)).toEqual({ name: "Charge", value: 3, max: 3 });
    });
    fight(AURA, (f) => {
      hold(f, 3);
      expect(basicAttackRelease(f.hero, f.ctx.party, f.combat)).toBe("Lightning, 3 Charge");
    });
  });

  const blow = sk("fx-thunder-blow", { effects: [{ kind: "damage", amount: 1 }] }) as SkillDefinition;

  /** Rounds against a guard that knows one skill, at the given speed; returns whether it used it in each. */
  function skillRounds(speed: number): boolean[] {
    const used: boolean[] = [];
    withFixture([blow], { actionWeights: { normal: { [blow.id]: 1 } }, roles: ["normal"] }, () => {
      fight([...AURA, SEAL], (f) => {
        const foe = spawnMonster("fixture-boss", 1, { tier: "normal" });
        Object.assign(foe, { maxHp: 1_000_000, hp: 1_000_000, defense: 0, speed });
        f.ctx.monsters.splice(0, 1, foe);
        const combat = startCombat("r2", [foe.id], f.ctx, false);
        f.ctx.rng.next = () => 0.99;
        Object.assign(f.hero, { speed: 50, attack: 200, magicPower: 0 });
        combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { charge: 1 } } };
        for (let round = 0; round < 3; round++) {
          combat.queuedActions = round === 0 ? [{ actor: { kind: "character", id: f.hero.id }, source: { kind: "skill", skillId: poke.id }, targets: [{ kind: "monster", id: foe.id }] }] : [];
          const from = combat.log.length;
          resolveRound(combat, f.ctx);
          used.push(combat.log.slice(from).some((e) => e.text.includes(blow.name)));
        }
      });
    });
    return used;
  }

  test("a struck enemy that has yet to act uses no skill this round", () => {
    expect(skillRounds(1)).toEqual([false, true, true]);
  });

  test("one that has already acted uses none in the next round", () => {
    expect(skillRounds(90)).toEqual([true, false, true]);
  });

  test("a second release before that turn does not add up", () => {
    fight([...AURA, SEAL], (f) => {
      hold(f, 1);
      f.attack();
      f.attack();
      expect(statuses(f.foe)).toEqual([["silenced", 1]]);
    });
  });

  test("an Elite and a Boss are left Faltering instead and keep their telegraph", () => {
    for (const tier of ["elite", "boss"] as const) {
      fight([...AURA, SEAL], (f) => {
        Object.assign(f.foe, { tier, telegraphMeter: 2 });
        hold(f, 1);
        f.attack();
        expect(statuses(f.foe)).toEqual([["faltering", 2]]);
        expect(f.foe.telegraphMeter).toBe(2);
      });
    }
  });

  test("the Faltering it leaves is shown as landed", () => {
    fight([...AURA, SEAL], (f) => {
      f.foe.tier = "boss";
      hold(f, 1);
      f.attack();
      expect(f.combat.log.find((e) => e.statusLandedOf === f.foe.id)?.statusLanded).toBe("debuff");
    });
  });

  test("the old damage at the start of each round is gone", () => {
    const { ctx } = makeCtx();
    ctx.party.find((c) => c.classId === "mage")!.equippedAbilityId = "thunderous-aura";
    const foe = spawnInto(ctx, "goblin");
    const combat = startCombat("r1", [foe.id], ctx, false);
    applyStatusEffectToActor(foe, "stunned", 1, { log: [] });
    const before = foe.hp;
    resolveRound(combat, ctx);
    expect(foe.hp).toBe(before);
  });

  test("a room entered through the game charges and releases", () => {
    withAbility([...AURA, SEAL], (id) => {
      const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
      const hero = game.state.party[2]!;
      hero.equippedAbilityId = id;
      const room = game.connectedRoomChoices()[0]!;
      const foe = spawnInto(game.ctx, "goblin");
      Object.assign(foe, { maxHp: 1_000_000, hp: 1_000_000 });
      Object.assign(room, { type: "combat", cleared: false, monsterIds: [foe.id] });
      game.state.combat = null;
      game.move(room.id);
      const combat = game.state.combat!;
      game.ctx.rng.next = () => 0.99;
      game.ctx.rng.chance = () => false;
      applyStatusEffectToActor(foe, "stunned", 9, { log: [] });
      const round = () => {
        for (const member of game.state.party) {
          const basic = getClass(member.classId).skills.find((s) => s.slot === 0)!.id;
          expect(queueAction(combat, { kind: "character", id: member.id }, basic, [{ kind: "monster", id: foe.id }], game.ctx)).toBeNull();
        }
        resolveRound(combat, game.ctx);
      };
      round();
      round();
      expect(combat.log.map((e) => e.text)).toContain(t("combat.blast.charge", { actor: hero.name }));
      expect(statuses(foe).map(([status]) => status)).toContain("silenced");
    });
  });

  test("a longer status the blast would put on is left as it is", () => {
    for (const [tier, statusEffectId] of [["normal", "silenced"], ["elite", "faltering"]] as const) {
      fight([...AURA, SEAL], (f) => {
        f.foe.tier = tier;
        applyStatusEffectToActor(f.foe, statusEffectId, 4, { log: [] });
        hold(f, 1);
        f.attack();
        expect(statuses(f.foe)).toEqual([[statusEffectId, 4]]);
      });
    }
  });

  test("a fizzled action stores nothing", () => {
    fight(AURA, (f) => {
      applyStatusEffectToActor(f.foe, "airborne", 3, { log: [] });
      f.turn(bolt.id);
      expect(f.combat.log.map((e) => e.text)).toContain(t("combat.wastedAction", { actor: f.hero.name, skill: bolt.name }));
      expect(charge(f)).toBe(0);
    });
  });

  test("Charge earned in one round is saved, loaded and released", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const hero = game.state.party[2]!;
    hero.equippedAbilityId = "thunderous-aura";
    const foe = spawnInto(game.ctx, "goblin");
    Object.assign(foe, { maxHp: 1_000_000, hp: 1_000_000, speed: 1 });
    for (const member of game.state.party) member.speed = member === hero ? 999 : 100;
    game.currentSaveSlot = "slot1";
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const round = (run: Game) => {
      run.ctx.rng.next = () => 0.99;
      run.ctx.rng.chance = () => false;
      applyStatusEffectToActor(run.ctx.monsters.find((m) => m.id === foe.id)!, "stunned", 1, { log: [] });
      for (const member of run.state.party) {
        const basic = getClass(member.classId).skills.find((s) => s.slot === 0)!.id;
        expect(queueAction(run.state.combat!, { kind: "character", id: member.id }, basic, [{ kind: "monster", id: foe.id }], run.ctx)).toBeNull();
      }
      run.resolve();
    };
    const released = (run: Game) => run.state.combat!.log.filter((e) => e.text === t("combat.blast.charge", { actor: hero.name })).length;
    round(game);
    expect(released(game)).toBe(0);
    const earned = counterValue(hero, "charge", game.state.combat);
    expect(earned).toBe(game.state.party.length);
    expect(saveRun(game)).not.toBeNull();
    const loaded = gameFromSave(loadSave("slot1"), "slot1");
    round(loaded);
    expect(released(loaded)).toBe(1);
    // The release spends what was held; the mage acts first, so all four store again.
    expect(counterValue(loaded.state.party[2]!, "charge", loaded.state.combat!)).toBe(earned);
  });

  test("a record that would fail in a fight fails at load", () => {
    const load = (...effects: AbilityEffect[]) => () => validateAbilities([{ id: "made", name: "Made", description: "", rarity: "common", effects: [{ kind: "expBoost", percent: 1 }, ...effects], levels: Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => ({ effects: { "0": { percent: i + 2 } } })) }]);
    const fills = (counter: "charge" | "marrow" | "blood"): AbilityEffect => ({ kind: "counter", counter, on: "partyAction", amount: 1, limit: 3 });
    expect(load(fills("charge"), BOLT, TO_ALL, SEAL)).not.toThrow();
    expect(load(SEAL)).toThrow("blastStatus needs a counterBlast");
    expect(load(fills("charge"), TO_ALL)).toThrow("counterBlastToAll needs a counterBlast");
    expect(load(fills("charge"), fills("marrow"), { ...BOLT, counter: "marrow" } as AbilityEffect, TO_ALL)).toThrow("counterBlastToAll needs a counterBlast");
    expect(load(fills("blood"), { ...BOLT, counter: "blood" } as AbilityEffect)).toThrow("combat.blast.blood");
    expect(load(fills("marrow"), { ...BOLT, counter: "marrow" } as AbilityEffect, { kind: "counterBlastToAll", counter: "marrow" })).toThrow("ui.releaseBlastWidened.marrow");
  });

  test("the lines it shows", () => {
    const lines = (level: number) => formatAbilityEffect(getAbilityAtLevel("thunderous-aura", level));
    const full = "Every action by a hero stores 1 Charge, up to 8. A basic attack that lands calls it all down on its target: ";
    expect(lines(0)).toStartWith(full);
    const of = (effect: AbilityEffect) => formatAbilityEffect({ ...getAbility("thunderous-aura"), effects: [effect] });
    expect(of({ ...BOLT, percent: 16.5 } as AbilityEffect)).toBe("A basic attack that lands calls it all down on its target: 16.5% of your higher offense for each.");
    expect(of(TO_ALL)).toBe("At full Charge, it strikes every enemy.");
    expect(of(SEAL)).toBe("Whoever it strikes cannot use skills on its next turn. An Elite or Boss is left Faltering instead.");
    expect(getAbilityAtLevel("thunderous-aura", 3).effects.map((e) => e.kind)).toEqual(["counter", "counterBlast", "counterBlastToAll"]);
    expect(getAbilityAtLevel("thunderous-aura", 5).effects.map((e) => e.kind)).toEqual(["counter", "counterBlast", "counterBlastToAll", "blastStatus"]);
  });
});
