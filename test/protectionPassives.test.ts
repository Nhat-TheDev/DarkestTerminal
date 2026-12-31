import { describe, expect, test } from "bun:test";
import { applySkillEffects, resolveRound, spawnAdditionalSummon, startCombat, type EngineContext } from "../src/engine/combat";
import { interceptTarget } from "../src/engine/interception";
import { resistedFearGain } from "../src/engine/survival";
import { resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import { runEmergencyRepairs } from "../src/engine/emergencyRepair";
import { resolveWoundGrace } from "../src/engine/protection";
import { weakestAlly } from "../src/engine/protection";
import { getClass, getEffectiveSkill, getSkill, ownPassiveRank, validatePassiveProtection, validatePassiveStatusIds } from "../src/data/classes";
import { getStatusEffect } from "../src/data/statusEffects";
import { spawnMonster } from "../src/data/monsters";
import { migrateGameState } from "../src/engine/migration";
import { Game } from "../src/engine/game";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import { makeCtx, NEUTRAL_FAITH, sk, withFixture, withoutDamageRolls, pinData } from "./helpers";
import type { Character, CombatState, Monster, SkillDefinition } from "../src/types";
import { BALANCE } from "../src/data/balanceConfig";

pinData(
  [BALANCE.floorGeneration, { crossMergeChance: 0.35, eventRoomWeight: 0.25, nestedSplitChance: 0.25 }],
  [getClass("acolyte").passiveSkill, { ranks: { 0: { woundGrace: { capMaxHpPercent: 4, durationTurns: 2, fearRelief: 0, restorePercent: 15 } }, 1: { woundGrace: { capMaxHpPercent: 7, durationTurns: 2, fearRelief: 3, restorePercent: 25 } }, 2: { woundGrace: { capMaxHpPercent: 10, durationTurns: 3, fearRelief: 5, restorePercent: 35 } }, 3: { woundGrace: { capMaxHpPercent: 13, durationTurns: 3, fearRelief: 8, restorePercent: 45 } } } }],
  [getClass("paladin").passiveSkill, { damageShare: { allyBelowHpPercent: 50, fullAtHpPercent: 20 }, fearReduction: { fullAtHpPercent: 20 }, ranks: { 0: { shareLowHpPercent: 10, sharePercent: 10 }, 1: { fearReductionLowHpPercent: 45, fearReductionPercent: 10, shareAttackerStatusTurns: 2 }, 2: { fearReductionLowHpPercent: 60, fearReductionPercent: 15, shareAttackerStatusTurns: 2, shareCapMaxHpPercent: 12, shareLowHpPercent: 40, sharePercent: 20 }, 3: { fearReductionLowHpPercent: 80, fearReductionPercent: 20, shareAttackerStatusTurns: 2, shareCapMaxHpPercent: 15, shareLowHpPercent: 50, sharePercent: 25 } } }],
  [getClass("clockmaker").passiveSkill, { ranks: { 2: { emergencyRepair: { restorePercent: 30, tokenCost: 2 } } } }],
  [getStatusEffect("condemned"), { weakPercent: { holy: 20 } }],
  [getStatusEffect("sacred-flame"), { perTurnEffects: { 0: { amount: 4, maxHpPercent: 2.2 } } }],
  [getStatusEffect("sacred-flame-ii"), { perTurnEffects: { 0: { amount: 6, maxHpPercent: 3 } } }],
  [getStatusEffect("sacred-flame-iii"), { perTurnEffects: { 0: { amount: 8, maxHpPercent: 3.5 } } }],
);

withoutDamageRolls();

/** A blow of exactly `amount` that cannot miss. */
const blow = (amount: number, over: object = {}) => sk("fx-blow", { alwaysHits: true, effects: [{ kind: "damage", amount, offenseMultiplierPercent: 0 }], ...over }) as SkillDefinition;

interface Scene {
  ctx: EngineContext;
  combat: CombatState;
  boss: Monster;
  get: (classId: string) => Character;
  log: () => string[];
}

/** A guard-room monster against the named classes only, everyone at `level` with round numbers for HP and no DEF. */
function scene(classIds: string[], level = 20): Scene {
  const { ctx } = makeCtx(1);
  for (const c of ctx.party) {
    c.level = level;
    c.maxHp = c.hp = 200;
    c.defense = 0;
    c.survival.fear = 0;
    if (!classIds.includes(c.classId)) {
      c.hp = 0;
      c.isAlive = false;
    }
  }
  const boss = spawnMonster("goblin", 1);
  boss.maxHp = boss.hp = 1000;
  boss.defense = 0;
  ctx.monsters.push(boss);
  const combat = startCombat("r1", [boss.id], ctx, false);
  const s: Scene = { ctx, combat, boss, get: (id) => ctx.party.find((c) => c.classId === id)!, log: () => s.combat.log.map((l) => l.text) };
  return s;
}

const hit = (s: Scene, skill: SkillDefinition, targets: Character[]) => applySkillEffects(skill, s.boss, targets, s.combat, s.ctx, s.combat.log);
const cast = (s: Scene, classId: string, skillId: string, targets: (Character | Monster)[]) => {
  const hero = s.get(classId);
  applySkillEffects({ ...getEffectiveSkill(getSkill(skillId), hero.level), alwaysHits: true }, hero, targets, s.combat, s.ctx, s.combat.log);
};
const statusOf = (actor: Character | Monster, id: string) => actor.activeStatusEffects.find((e) => e.statusEffectId === id);
const flameOf = (actor: Monster) => actor.activeStatusEffects.find((e) => getStatusEffect(e.statusEffectId).burstsOnSourceHit);

/** One resolved round in which the only actor with anything to do is a boss using `skill`. */
function round(classIds: string[], level: number, skill: SkillDefinition, prepare: (s: Scene) => void, check: (s: Scene) => void): void {
  withFixture([skill], { actionWeights: { boss: { [skill.id]: 100 } } }, () => {
    const s = scene(classIds, level);
    const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
    boss.maxHp = boss.hp = 1000;
    s.ctx.monsters.splice(0, s.ctx.monsters.length, boss);
    s.boss = boss;
    s.combat = startCombat("r1", [boss.id], s.ctx, true);
    // Every pick goes to the second class named.
    const aim = <T extends { id?: string }>(items: T[]): T => items.find((i) => i.id === s.get(classIds[1]!).id) ?? items[0]!;
    s.ctx.rng.weightedPick = ((items: any[]) => aim(items)) as typeof s.ctx.rng.weightedPick;
    s.ctx.rng.pick = ((items: any[]) => aim(items)) as typeof s.ctx.rng.pick;
    prepare(s);
    resolveRound(s.combat, s.ctx);
    check(s);
  });
}

describe("Devotion sources and recipients", () => {
  test.each([["prayer", 1], ["heal", 1], ["purify", 10]] as const)("%s leaves Grace on the recipient from level %s, where it unlocks", (skillId, level) => {
    const s = scene(["acolyte", "knight", "mage"], level);
    cast(s, "acolyte", skillId, [s.get("mage")]);
    expect(statusOf(s.get("mage"), "grace")).toBeDefined();
    expect(statusOf(s.get("knight"), "grace")).toBeUndefined();
  });

  test("Purify on an enemy leaves no Grace", () => {
    const s = scene(["acolyte"], 20);
    cast(s, "acolyte", "purify", [s.boss]);
    expect(statusOf(s.boss, "grace")).toBeUndefined();
  });

  test.each([
    ["mass-heal", 19, []],
    ["mass-heal", 20, ["mage"]],
    ["sanctuary", 34, []],
    ["sanctuary", 35, ["mage"]],
    ["divine-descent", 35, ["acolyte", "knight", "mage"]],
  ] as [string, number, string[]][])("%s at level %s marks %p", (skillId, level, marked) => {
    const s = scene(["acolyte", "knight", "mage"], level);
    s.get("mage").hp = 40;
    s.get("knight").hp = 60;
    cast(s, "acolyte", skillId, [s.get("acolyte"), s.get("knight"), s.get("mage"), ...(skillId === "divine-descent" ? [s.boss] : [])]);
    expect(s.ctx.party.filter((c) => statusOf(c, "grace")).map((c) => c.classId).sort()).toEqual([...marked].sort());
    expect(statusOf(s.boss, "grace")).toBeUndefined();
  });

  test("Mass Heal picks the weakest ally before it heals", () => {
    const s = scene(["acolyte", "knight", "mage"], 20);
    // The mage is lowest before the heal; a flat heal would leave the knight's share the lower one.
    s.get("mage").maxHp = 40;
    s.get("mage").hp = 4;
    s.get("knight").maxHp = 400;
    s.get("knight").hp = 48;
    cast(s, "acolyte", "mass-heal", [s.get("acolyte"), s.get("knight"), s.get("mage")]);
    expect(statusOf(s.get("mage"), "grace")).toBeDefined();
    expect(statusOf(s.get("knight"), "grace")).toBeUndefined();
  });
});

describe("one Grace per bearer", () => {
  test.each([
    [1, 2],
    [5, 2],
    [20, 3],
    [35, 3],
  ])("level %s Grace lasts %sT and reapplying refreshes it", (level, turns) => {
    const s = scene(["acolyte", "mage"], level);
    const mage = s.get("mage");
    cast(s, "acolyte", "heal", [mage]);
    expect(statusOf(mage, "grace")!.turnsRemaining).toBe(turns);
    statusOf(mage, "grace")!.turnsRemaining = 1;
    cast(s, "acolyte", "heal", [mage]);
    expect(mage.activeStatusEffects.filter((e) => e.statusEffectId === "grace")).toHaveLength(1);
    expect(statusOf(mage, "grace")!.turnsRemaining).toBe(turns);
  });

  test("Grace runs out on the bearer's turns", () => {
    round(["acolyte", "mage"], 1, blow(0), (s) => cast(s, "acolyte", "heal", [s.get("mage")]), (s) => {
      resolveRound(s.combat, s.ctx);
      expect(statusOf(s.get("mage"), "grace")).toBeUndefined();
    });
  });

  test("Rank II: 80 of 200 HP lost restores 20 and removes 5 Fear, once", () => {
    round(["acolyte", "mage"], 20, blow(80), (s) => {
      cast(s, "acolyte", "heal", [s.get("mage")]);
      s.get("mage").hp = 200;
      s.get("mage").survival.fear = 50;
    }, (s) => {
      const mage = s.get("mage");
      expect(mage.hp).toBe(140);
      expect(statusOf(mage, "grace")).toBeUndefined();
      expect(s.log()).toContain("Grace closes Mage's wound: 20 HP.");
      const fear = mage.survival.fear;
      resolveRound(s.combat, s.ctx);
      expect(mage.hp).toBe(60);
      expect(mage.survival.fear).toBeGreaterThan(fear);
    });
  });

  test.each([
    [1, 80, 8, 0],
    [5, 40, 10, 3],
    [20, 40, 14, 5],
    [35, 60, 26, 8],
  ])("level %s: %s lost restores %s and removes %s Fear", (level, damage, restored, fear) => {
    let fearWithout = 0;
    const prepare = (s: Scene) => {
      cast(s, "acolyte", "heal", [s.get("mage")]);
      s.get("mage").hp = 200;
      s.get("mage").survival.fear = 50;
    };
    round(["acolyte", "mage"], level, blow(damage), (s) => {
      prepare(s);
      s.get("mage").activeStatusEffects = s.get("mage").activeStatusEffects.filter((e) => e.statusEffectId !== "grace");
    }, (s) => { fearWithout = s.get("mage").survival.fear; });
    round(["acolyte", "mage"], level, blow(damage), prepare, (s) => {
      expect(s.get("mage").hp).toBe(200 - damage + restored);
      expect(fearWithout - s.get("mage").survival.fear).toBeCloseTo(fear, 5);
    });
  });
});

describe("what consumes Grace", () => {
  const graced = (s: Scene) => cast(s, "acolyte", "heal", [s.get("mage")]);

  test("a shield's share is not counted, and a full block keeps Grace", () => {
    for (const [soak, hp, kept] of [[30, 150 + 17, false], [500, 200, true]] as const) {
      round(["acolyte", "mage"], 20, blow(80), (s) => {
        graced(s);
        const mage = s.get("mage");
        mage.hp = 200;
        mage.artifactShields = [{ artifactInstanceId: "a", amount: soak }];
      }, (s) => {
        expect(s.get("mage").hp).toBe(hp);
        expect(statusOf(s.get("mage"), "grace") !== undefined).toBe(kept);
      });
    }
  });

  test("DoT does not consume it", () => {
    round(["acolyte", "mage"], 20, blow(0, { effects: [{ kind: "applyStatusEffect", statusEffectId: "burning", durationTurns: 2 }] }), graced, (s) => {
      resolveRound(s.combat, s.ctx);
      expect(s.get("mage").hp).toBeLessThan(200);
      expect(statusOf(s.get("mage"), "grace")).toBeDefined();
    });
  });

  test("a multi-hit is counted whole, at its end", () => {
    const double = blow(30, { effects: [{ kind: "damage", amount: 30, offenseMultiplierPercent: 0, hitCount: 2 }] });
    round(["acolyte", "mage"], 20, double, (s) => {
      graced(s);
      s.get("mage").hp = 200;
    }, (s) => {
      expect(s.get("mage").hp).toBe(200 - 60 + 20);
    });
  });

  test("it never saves a killed bearer", () => {
    round(["acolyte", "mage"], 35, blow(500), graced, (s) => {
      expect(s.get("mage").isAlive).toBe(false);
      expect(s.log().some((l) => l.startsWith("Grace closes"))).toBe(false);
    });
  });

  test("Emergency Repair resolves first, then Grace on the whole attack", () => {
    const double = blow(40, { effects: [{ kind: "damage", amount: 40, offenseMultiplierPercent: 0, hitCount: 2 }] });
    round(["acolyte", "clockmaker"], 20, double, (s) => {
      const clock = s.get("clockmaker");
      cast(s, "acolyte", "heal", [clock]);
      clock.maxHp = 200;
      clock.hp = 100;
      clock.activeStatusEffects.push({ statusEffectId: getClass("clockmaker").passiveSkill.rankTokens!.statusEffectId, stacks: 2 });
    }, (s) => {
      expect(s.get("clockmaker").hp).toBe(100 - 80 + 60 + 20);
      const log = s.log();
      const repair = log.findIndex((l) => l.includes("gears catch"));
      expect(repair).toBeGreaterThan(-1);
      expect(log.findIndex((l) => l.startsWith("Grace closes"))).toBeGreaterThan(repair);
    });
  });
});

describe("Fear reduction follows the Paladin's HP", () => {
  test.each([
    [1, [0, 0, 0, 0]],
    [5, [10, 27.5, 45, 45]],
    [20, [15, 37.5, 60, 60]],
    [35, [20, 50, 80, 80]],
  ])("level %s", (level, reductions) => {
    const paladin = scene(["paladin"], level).get("paladin");
    [200, 120, 40, 20].forEach((hp, i) => {
      paladin.hp = hp;
      expect(resistedFearGain(paladin, 100, NEUTRAL_FAITH, [paladin])).toBeCloseTo(100 - reductions[i]!, 1);
    });
  });

  test("fear penalties apply to the Paladin like anyone else: no immunity", () => {
    expect(getClass("paladin").passiveSkill).not.toHaveProperty("ignoresFearEffects");
    expect(getClass("paladin").passiveSkill.ranks.some((r) => "reflectPercent" in r)).toBe(false);
  });
});

describe("sharing a blow", () => {
  test.each([
    [1, 102, 0],
    [1, 100, 8],
    [1, 20, 8],
    [20, 102, 0],
    [20, 100, 16],
    [20, 70, 24],
    [20, 40, 24],
    [20, 20, 24],
    [35, 70, 30],
    [35, 40, 30],
    [35, 20, 30],
  ])("level %s, ally at %s of 200 HP, 80 damage: Paladin takes %s", (level, hp, taken) => {
    const s = scene(["paladin", "mage"], level);
    const mage = s.get("mage");
    mage.hp = hp;
    hit(s, blow(80), [mage]);
    expect(200 - s.get("paladin").hp).toBe(taken);
    expect(hp - mage.hp).toBe(Math.min(hp, 80 - taken));
  });

  test("Rank III example: 37.5% of 80, but the Paladin keeps 1 HP", () => {
    const s = scene(["paladin", "mage"], 35);
    const paladin = s.get("paladin");
    paladin.hp = 21;
    s.get("mage").hp = 70;
    hit(s, blow(80), [s.get("mage")]);
    expect(paladin.hp).toBe(1);
    expect(s.get("mage").hp).toBe(10);
    expect(s.log()).toContain("Paladin takes 20 of the blow meant for Mage.");
  });

  test("once a round, again the next one; nothing is reflected", () => {
    const s = scene(["paladin", "mage"], 20);
    const mage = s.get("mage");
    mage.hp = 100;
    hit(s, blow(10), [mage]);
    hit(s, blow(10), [mage]);
    expect(s.get("paladin").hp).toBe(198);
    s.combat.roundNumber++;
    hit(s, blow(10), [mage]);
    expect(s.get("paladin").hp).toBe(196);
    expect(s.boss.hp).toBe(1000);
  });

  test("a transfer of 0 does not use the round", () => {
    const s = scene(["paladin", "mage"], 1);
    const mage = s.get("mage");
    mage.hp = 100;
    hit(s, blow(5), [mage]);
    hit(s, blow(50), [mage]);
    expect(s.get("paladin").hp).toBe(195);
  });

  test("the Paladin does not share its own hit", () => {
    const s = scene(["paladin"], 20);
    s.get("paladin").hp = 100;
    hit(s, blow(50), [s.get("paladin")]);
    expect(s.get("paladin").hp).toBe(50);
  });

  test("a monster's basic attack is shared too", () => {
    withFixture([], { actionWeights: { boss: { basicAttack: 100 } } }, () => {
      const s = scene(["paladin", "mage"], 20);
      const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
      boss.attack = 40;
      s.ctx.monsters.splice(0, 1, boss);
      const combat = startCombat("r1", [boss.id], s.ctx, true);
      s.get("mage").hp = 40;
      s.ctx.rng.next = () => 0.5;
      s.ctx.rng.weightedPick = ((items: any[]) => items.find((i) => i.id === s.get("mage").id) ?? items[0]) as typeof s.ctx.rng.weightedPick;
      resolveRound(combat, s.ctx);
      expect(s.get("paladin").hp).toBeLessThan(200);
      expect(combat.log.some((l) => l.text.startsWith("Paladin takes"))).toBe(true);
    });
  });
});

describe("shares across an area attack", () => {
  const area = (amount: number) => blow(amount, { target: "allEnemies" });

  test("only the lowest HP % ally is shared", () => {
    const s = scene(["paladin", "mage", "knight"], 20);
    s.get("knight").hp = 90;
    s.get("mage").hp = 60;
    hit(s, area(40), [s.get("knight"), s.get("mage"), s.get("paladin")]);
    expect(s.get("knight").hp).toBe(50);
    expect(s.get("mage").hp).toBeGreaterThan(20);
    expect(s.get("paladin").hp).toBe(200 - 40 - (s.get("mage").hp - 20));
  });

  test("a tie on HP % goes to the lowest current HP", () => {
    const s = scene(["paladin", "mage", "knight"], 20);
    s.get("knight").hp = 80;
    s.get("mage").maxHp = 100;
    s.get("mage").hp = 40;
    hit(s, area(20), [s.get("knight"), s.get("mage")]);
    expect(s.get("knight").hp).toBe(60);
    expect(s.get("mage").hp).toBeGreaterThan(20);
  });

  test.each([
    [0, 18, 0],
    [10, 8, 0],
    [100, 0, 82],
  ])("a %s-point shield takes the transfer first; DEF does not; the round is used", (soak, hpLost, left) => {
    const s = scene(["paladin", "mage"], 20);
    const paladin = s.get("paladin");
    paladin.defense = 500;
    if (soak) paladin.artifactShields = [{ artifactInstanceId: "a", amount: soak }];
    const mage = s.get("mage");
    mage.hp = 70;
    hit(s, blow(60), [mage]);
    hit(s, blow(10), [mage]);
    expect(200 - paladin.hp).toBe(hpLost);
    expect(paladin.artifactShields?.[0]?.amount ?? 0).toBe(left);
    expect(mage.hp).toBe(70 - 42 - 10);
  });
});

describe("Sacred Flame", () => {
  function burn(level: number, defense = 0) {
    const s = scene(["paladin", "mage"], level);
    s.boss.defense = defense;
    s.get("mage").hp = 100;
    hit(s, blow(50), [s.get("mage")]);
    return s;
  }
  const tick = (s: Scene) => {
    const before = s.boss.hp;
    tickDotEffects(s.boss, { log: s.combat.log, party: s.ctx.party });
    return before - s.boss.hp;
  };

  test("Rank 0 sets no flame", () => {
    expect(flameOf(burn(1).boss)).toBeUndefined();
  });

  test.each([
    [5, 26],
    [20, 36],
    [35, 43],
  ])("level %s burns for %s a tick, twice", (level, damage) => {
    const s = burn(level);
    expect(s.log()).toContain("A white flame takes hold of Goblin.");
    expect([tick(s), tick(s), tick(s)]).toEqual([damage, damage, 0]);
  });

  test("the monster's DEF blunts it", () => {
    const damage = tick(burn(5, 40));
    expect(damage).toBeGreaterThan(0);
    expect(damage).toBeLessThan(26);
  });

  test("reapplying refreshes 2T without stacking", () => {
    const s = burn(20);
    tick(s);
    s.combat.roundNumber++;
    s.get("mage").hp = 100;
    hit(s, blow(50), [s.get("mage")]);
    expect(s.boss.activeStatusEffects).toHaveLength(1);
    expect(flameOf(s.boss)!.turnsRemaining).toBe(2);
  });
});

describe("detonation", () => {
  function burning(turns: number) {
    const s = scene(["paladin", "mage", "knight"], 5);
    s.boss.maxHp = s.boss.hp = 1000;
    s.get("mage").hp = 100;
    hit(s, blow(50), [s.get("mage")]);
    flameOf(s.boss)!.turnsRemaining = turns;
    return s;
  }

  test("an ally's hit leaves the flame", () => {
    const s = burning(2);
    cast(s, "knight", getClass("knight").skills[0]!.id, [s.boss]);
    expect(flameOf(s.boss)!.turnsRemaining).toBe(2);
  });

  test("a miss leaves the flame", () => {
    const s = burning(2);
    s.get("paladin").survival.fear = 100;
    s.ctx.rng.next = () => 0;
    applySkillEffects(getSkill("mace-strike"), s.get("paladin"), [s.boss], s.combat, s.ctx, s.combat.log);
    expect(flameOf(s.boss)).toBeDefined();
  });

  test.each([2, 1])("the Paladin's hit bursts exactly %sT and removes it", (turns) => {
    const plain = burning(turns);
    plain.boss.activeStatusEffects = [];
    cast(plain, "paladin", "mace-strike", [plain.boss]);
    const s = burning(turns);
    cast(s, "paladin", "mace-strike", [s.boss]);
    expect(plain.boss.hp - s.boss.hp).toBe(26 * turns);
    expect(flameOf(s.boss)).toBeUndefined();
    expect(s.log()).toContain(`The flame on Goblin bursts: ${26 * turns} damage.`);
  });

  test("Cross Slash's Condemned lands first", () => {
    const s = burning(1);
    cast(s, "paladin", "cross-slash", [s.boss]);
    const burst = s.log().find((l) => l.startsWith("The flame on"))!;
    expect(Number(burst.match(/\d+/)![0])).toBeGreaterThan(26);
  });
});

describe("the weakest ally", () => {
  const ally = (id: string, hp: number, maxHp: number) => ({ id, hp, maxHp }) as Character;

  test("lowest HP %, then lowest current HP", () => {
    const { ctx } = makeCtx(1);
    expect(weakestAlly([ally("a", 30, 100), ally("b", 40, 200), ally("c", 20, 100)], ctx.rng)!.id).toBe("c");
    expect(weakestAlly([ally("a", 40, 200), ally("b", 20, 100)], ctx.rng)!.id).toBe("b");
  });

  test("a full tie rolls among the tied only", () => {
    const { ctx } = makeCtx(1);
    const allies = [ally("a", 90, 100), ally("b", 20, 100), ally("c", 20, 100)];
    ctx.rng.next = () => 0;
    expect(weakestAlly(allies, ctx.rng)!.id).toBe("b");
    ctx.rng.next = () => 0.999;
    expect(weakestAlly(allies, ctx.rng)!.id).toBe("c");
  });
});

describe("redirect order", () => {
  test("passive protectors at equal speed are tried in a random order", () => {
    const { ctx } = makeCtx(1);
    const get = (classId: string) => ctx.party.find((c) => c.classId === classId)!;
    const [knight, ninja, mage] = [get("knight"), get("ninja"), get("mage")];
    ctx.party.splice(0, ctx.party.length, knight, ninja, mage);
    for (const c of ctx.party) c.level = 35;
    knight.speed = ninja.speed;
    mage.hp = 1;
    const boss = spawnMonster("goblin", 1);
    ctx.monsters.push(boss);
    const combat = startCombat("r1", [boss.id], ctx, false);
    const clone = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ninja, combat, ctx, [])!;
    ctx.rng.chance = () => true;
    const take = (draw: number) => {
      combat.roundNumber += 1;
      ctx.rng.next = () => draw;
      return interceptTarget(boss, mage, [], combat, ctx, true).id;
    };
    expect(take(0)).toBe(knight.id);
    expect(take(0.999)).toBe(clone.id);
  });
});

describe("saves and data", () => {
  test("an older save loads with no new state and takes its rank from level", () => {
    const game = new Game();
    const raw = JSON.parse(JSON.stringify(game.state));
    for (const c of raw.party) c.level = 4;
    const state = migrateGameState(raw, "1.3.0");
    for (const c of state.party) expect(ownPassiveRank(c)!.rank).toBe(0);
  });

  test("an unknown status in the new passive fields is rejected", () => {
    const acolyte = structuredClone(getClass("acolyte").passiveSkill);
    acolyte.woundGraceSources!.statusEffectId = "nope";
    expect(() => validatePassiveStatusIds("acolyte", acolyte)).toThrow("nope");
    const paladin = structuredClone(getClass("paladin").passiveSkill);
    paladin.ranks[1]!.shareAttackerStatusId = "nope";
    expect(() => validatePassiveStatusIds("paladin", paladin)).toThrow("nope");
  });

  test("Sacred Burden and Devotion show the values in effect", () => {
    const text = (classId: string, rank: number) => formatPassiveEffect(getClass(classId).passiveSkill, getClass(classId).passiveSkill.ranks[rank]!);
    expect(getClass("paladin").passiveSkill.id).toBe("sacred-burden");
    expect(text("paladin", 0)).toContain("10%");
    expect(text("paladin", 0)).not.toContain("Fear");
    expect(text("paladin", 3)).toContain("Sacred Flame");
    expect(text("acolyte", 0)).toContain("Grace");
    expect(text("acolyte", 0)).not.toContain("Mass Heal");
    expect(text("acolyte", 3)).toContain("Divine Descent");
  });
});

describe("redirect, share and Grace edge cases", () => {
  test("a missed weakest ally leaves the share to the next one hit", () => {
    const s = scene(["paladin", "knight", "mage"], 20);
    const [paladin, knight, mage] = [s.get("paladin"), s.get("knight"), s.get("mage")];
    knight.hp = 90;
    mage.hp = 60;
    s.boss.activeStatusEffects.push({ statusEffectId: "blinded", turnsRemaining: 2 });
    let rolls = 0;
    s.ctx.rng.next = () => (rolls++ === 0 ? 0 : 0.999);
    hit(s, blow(40, { alwaysHits: false }), [mage, knight]);
    expect(mage.hp).toBe(60);
    expect(paladin.hp).toBeLessThan(200);
    expect(200 - paladin.hp).toBe(40 - (90 - knight.hp));
  });

  test("a transferred portion neither spends Grace nor marks Emergency Repair", () => {
    const s = scene(["acolyte", "mage", "clockmaker"], 20);
    const [mage, clock] = [s.get("mage"), s.get("clockmaker")];
    cast(s, "acolyte", "heal", [mage]);
    mage.hp = 200;
    clock.hp = 60;
    clock.activeStatusEffects.push({ statusEffectId: getClass("clockmaker").passiveSkill.rankTokens!.statusEffectId, stacks: 2 });
    for (const target of [mage, clock]) resolveSkillEffect({ kind: "damage", amount: 40, offenseMultiplierPercent: 0 }, s.boss, target, { log: s.combat.log, transferred: true });
    runEmergencyRepairs(s.ctx.party, s.combat);
    resolveWoundGrace(s.ctx.party, s.combat);
    expect(mage.hp).toBe(160);
    expect(statusOf(mage, "grace")).toBeDefined();
    expect(clock.hp).toBe(20);
  });

  test("the share shows as a hit on the Paladin", () => {
    const s = scene(["paladin", "mage"], 20);
    const paladin = s.get("paladin");
    s.get("mage").hp = 80;
    hit(s, blow(60), [s.get("mage")]);
    const shown = s.combat.log.find((l) => l.hit?.targetId === paladin.id);
    expect(shown?.hit).toMatchObject({ amount: 200 - paladin.hp, sourceId: s.boss.id });
  });

  test("Grace source lines read correctly for any number of skills", () => {
    const text = formatPassiveEffect(getClass("acolyte").passiveSkill, ownPassiveRank({ classId: "acolyte", level: 35 })!);
    expect(text).toContain("Casting Prayer, Heal, Purify leaves Grace on the ally it is cast on.");
    expect(text).toContain("Casting Mass Heal, Sanctuary leaves it on the weakest ally.");
    expect(text).toContain("Casting Divine Descent leaves it on the whole party.");
  });

  test.each([{ recipient: "nobody" }, { fromRank: 4 }, { fromRank: -1 }, { fromRank: 1.5 }])("a grant with %o is rejected", (bad) => {
    const acolyte = structuredClone(getClass("acolyte"));
    Object.assign(acolyte.passiveSkill.woundGraceSources!.grants[0]!, bad);
    expect(() => validatePassiveProtection(acolyte)).toThrow("woundGraceSources");
  });
});
