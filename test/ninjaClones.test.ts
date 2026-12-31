import { describe, expect, test } from "bun:test";
import { applySkillEffects, spawnAdditionalSummon, startCombat, type EngineContext } from "../src/engine/combat";
import { runSummonTurn } from "../src/engine/combatTurns";
import { interceptTarget } from "../src/engine/interception";
import { mitigatedOffense } from "../src/engine/damageMath";
import { getClass, getEffectiveSkill, getSkill } from "../src/data/classes";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { spawnMonster } from "../src/data/monsters";
import { makeCtx, sk, withoutDamageRolls, pinData } from "./helpers";
import type { Character, CombatState, Monster, SkillDefinition, Summon } from "../src/types";
import { getSummonCast } from "../src/data/summons";

pinData(
  [getClass("ninja").passiveSkill, { echo: { ignoreDefensePercent: 30, statusChanceScalePercent: 50 }, ranks: { 1: { maxClones: 2, secondCloneChancePercent: 10, substitutionAllyPercent: 8, substitutionSelfPercent: 20 }, 3: { maxClones: 3, substitutionAllyPercent: 15, substitutionSelfPercent: 30 } } }],
  [getSkill("kunai-strike"), { effects: { 0: { offenseMultiplierPercent: 80 } } }],
  [getSkill("throwing-knives"), { ranks: { 1: { effects: { 1: { chance: 0.7 } } } } }],
  [getSummonCast("shadow-clone"), { maxActions: 2 }],
);

withoutDamageRolls();

interface Scene {
  ctx: EngineContext;
  combat: CombatState;
  boss: Monster;
  ninja: Character;
  get: (classId: string) => Character;
  clones: () => Summon[];
  addClone: () => Summon;
  cast: (skillId: string, target?: Monster) => void;
}

function scene(level: number, classIds: string[] = ["ninja"]): Scene {
  const { ctx } = makeCtx(1);
  for (const c of ctx.party) {
    c.level = level;
    c.maxHp = c.hp = 500;
    c.survival.fear = 0;
    if (!classIds.includes(c.classId)) {
      c.hp = 0;
      c.isAlive = false;
    }
  }
  const boss = spawnMonster("goblin", 1);
  boss.maxHp = boss.hp = 1_000_000;
  boss.defense = 0;
  ctx.monsters.push(boss);
  const combat = startCombat("r1", [boss.id], ctx, false);
  const get = (id: string) => ctx.party.find((c) => c.classId === id)!;
  const ninja = get("ninja");
  const clones = () => ctx.summons.filter((s) => s.ownerId === ninja.id && s.archetypeId === "shadow-clone" && s.hp > 0);
  const addClone = () => spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ninja, combat, ctx, [])!;
  const cast = (skillId: string, target: Monster = boss) =>
    applySkillEffects({ ...getEffectiveSkill(getSkill(skillId), level), alwaysHits: true }, ninja, [target], combat, ctx, combat.log);
  return { ctx, combat, boss, ninja, get, clones, addClone, cast };
}

/** Every roll answers `pass`; the probabilities asked for are recorded. */
function rig(s: Scene, pass: boolean | ((p: number) => boolean)): number[] {
  const asked: number[] = [];
  s.ctx.rng.chance = (p: number) => {
    asked.push(Math.round(p * 1000) / 1000);
    return typeof pass === "function" ? pass(p) : pass;
  };
  return asked;
}

const stealth = (s: Scene) => s.ninja.activeStatusEffects.push({ statusEffectId: "stealthed", turnsRemaining: 2 });
/** Keeps the clones from echoing, which would spend their actions. */
const hold = (s: Scene) => s.clones().forEach((c) => (c.attackedRound = s.combat.roundNumber));
const hpLost = (m: Monster, act: () => void) => {
  const before = m.hp;
  act();
  return before - m.hp;
};

describe("ranks, cap and bonus clone", () => {
  test("breaking Stealth calls a clone from rank 1 on", () => {
    expect(getClass("ninja").passiveSkill.ranks.map((r) => r.cloneOnStealthBreak ?? false)).toEqual([false, true, true, true]);
  });

  test("rank 0 keeps one clone and never adds a bonus one, even breaking Stealth", () => {
    const s = scene(4);
    rig(s, true);
    s.cast("shadow-strike");
    stealth(s);
    s.cast("shadow-strike");
    expect(s.clones()).toHaveLength(1);
  });

  test("the bonus clone needs a clone already, rolls once per cast and stops at the cap", () => {
    const s = scene(5);
    let asked = rig(s, true);
    s.cast("kunai-strike");
    expect(s.clones()).toHaveLength(0);
    expect(asked).not.toContain(0.1);

    s.addClone();
    hold(s);
    asked = rig(s, true);
    s.cast("kunai-strike");
    expect(asked.filter((p) => p === 0.1)).toHaveLength(1);
    expect(s.clones()).toHaveLength(2);

    hold(s);
    asked = rig(s, true);
    s.cast("kunai-strike");
    expect(asked).not.toContain(0.1);
    expect(s.clones()).toHaveLength(2);
  });

  test("breaking Stealth with a clone adds exactly one without a roll", () => {
    const s = scene(35);
    s.addClone();
    stealth(s);
    const asked = rig(s, false);
    s.cast("kunai-strike");
    expect(asked).not.toContain(0.2);
    expect(s.clones()).toHaveLength(2);
  });

  test("Stealth broken without a clone adds nothing", () => {
    const s = scene(35);
    stealth(s);
    rig(s, true);
    s.cast("kunai-strike");
    expect(s.clones()).toHaveLength(0);
  });

  test("Shadow Strike out of Stealth ends with two clones, not three", () => {
    const s = scene(35);
    stealth(s);
    rig(s, true);
    s.cast("shadow-strike");
    expect(s.clones()).toHaveLength(2);
  });

  test("rank III fills the cap with distinct names, and a recast never goes over it", () => {
    const s = scene(35);
    rig(s, true);
    s.cast("shadow-strike");
    for (let i = 0; i < 2; i++) {
      hold(s);
      s.cast("kunai-strike");
    }
    expect(new Set(s.clones().map((c) => c.name)).size).toBe(3);
    for (const clone of s.clones()) if (!clone.fromPassive) clone.hp = 0;
    hold(s);
    s.cast("kunai-strike");
    expect(s.clones().every((c) => c.fromPassive)).toBe(true);
    expect(s.clones()).toHaveLength(3);
    s.cast("shadow-strike");
    expect(s.clones()).toHaveLength(3);
    expect(s.clones().filter((c) => !c.fromPassive)).toHaveLength(1);
  });
});

describe("Shadow Substitution", () => {
  const aim = (s: Scene, target: Character, single = true) => interceptTarget(s.boss, target, [], s.combat, s.ctx, single);

  test.each([
    [5, 0.2, 0.08],
    [35, 0.3, 0.15],
  ])("level %s protects the Ninja at %s and an ally at %s", (level, self, ally) => {
    const s = scene(level, ["ninja", "mage"]);
    const clone = s.addClone();
    let asked = rig(s, false);
    expect(aim(s, s.ninja)).toBe(s.ninja);
    expect(aim(s, s.get("mage"))).toBe(s.get("mage"));
    expect(asked).toEqual([self, ally]);
    asked = rig(s, true);
    expect(aim(s, s.ninja)).toBe(clone);
    expect(s.combat.log.at(-1)!.text).toBe(`Shadow Clone steps in front of ${s.ninja.name}.`);
    // The round's one use is spent; a failed roll before it was not.
    expect(aim(s, s.get("mage"))).toBe(s.get("mage"));
    s.combat.roundNumber += 1;
    expect(aim(s, s.get("mage"))).toBe(clone);
  });

  test.each([
    ["rank 0", 4, true],
    ["an attack on several", 35, false],
  ])("%s is never redirected and rolls nothing", (_name, level, single) => {
    const s = scene(level);
    s.addClone();
    const asked = rig(s, true);
    expect(aim(s, s.ninja, single)).toBe(s.ninja);
    expect(asked).toEqual([]);
  });

  test("the clone with the fewest actions left takes it; a tie goes to the first summoned", () => {
    const s = scene(35);
    const [first, second] = [s.addClone(), s.addClone()];
    rig(s, true);
    expect(aim(s, s.ninja)).toBe(first);
    second.actionsTaken = 1;
    s.combat.roundNumber += 1;
    expect(aim(s, s.ninja)).toBe(second);
  });

  test("passive protectors try in order of current SPD", () => {
    const s = scene(35, ["ninja", "knight", "mage"]);
    const clone = s.addClone();
    const mage = s.get("mage");
    mage.hp = 10;
    s.get("knight").speed = 30;
    s.ninja.speed = 5;
    rig(s, true);
    expect(aim(s, mage)).toBe(s.get("knight"));
    s.combat.roundNumber += 1;
    s.ninja.speed = 40;
    expect(aim(s, mage)).toBe(clone);
  });
});

describe("a clone dying mid-attack", () => {
  test("the hits left over are lost, and spare the protected ally", () => {
    const s = scene(35, ["ninja", "mage"]);
    const clone = s.addClone();
    clone.hp = 1;
    rig(s, true);
    const mage = s.get("mage");
    const target = interceptTarget(s.boss, mage, [], s.combat, s.ctx, true);
    expect(target).toBe(clone);
    const blows = sk("fx-blows", { alwaysHits: true, effects: [{ kind: "damage", amount: 50, offenseMultiplierPercent: 0, hitCount: 3 }] }) as SkillDefinition;
    applySkillEffects(blows, s.boss, [target], s.combat, s.ctx, s.combat.log);
    expect(mage.hp).toBe(mage.maxHp);
    expect(clone.hp).toBe(0);
  });
});

describe("Echo damage", () => {
  const DEF = 100;
  /** Kunai Strike's pre-DEF hit is 200 at this attack. */
  function echoed(level: number, prepare: (s: Scene) => void = () => {}) {
    const s = scene(level);
    const clone = s.addClone();
    rig(s, false);
    prepare(s);
    s.ninja.attack = 250;
    s.boss.defense = DEF;
    const log = s.combat.log.length;
    const total = hpLost(s.boss, () => s.cast("kunai-strike"));
    const texts = s.combat.log.slice(log).map((l) => l.text);
    return { s, clone, total, texts };
  }
  const echoDamage = (percent: number) => Math.round(mitigatedOffense((200 * percent) / 100, DEF * 0.7));
  const ownDamage = Math.round(mitigatedOffense(200, DEF));

  test.each([
    [4, 10],
    [5, 12],
    [20, 16],
    [35, 20],
  ])("level %s echoes %s%% of the hit, against 70%% of DEF", (level, percent) => {
    const { total, texts, s } = echoed(level);
    expect(total - ownDamage).toBe(echoDamage(percent));
    expect(texts).toContain(`${s.clones()[0]!.name} repeats Kunai Strike.`);
  });

  test("a crit by the Ninja is not copied", () => {
    const { s, total } = echoed(35, stealth);
    const crit = s.combat.log.find((l) => l.hit?.crit)!;
    expect(total - crit.hit!.amount).toBe(echoDamage(20));
  });

  test("only Kunai Strike and Throwing Knives echo", () => {
    const s = scene(35);
    const clone = s.addClone();
    rig(s, false);
    s.cast("shuriken-storm");
    s.cast("death-mark");
    expect(clone.actionsTaken).toBe(0);
  });
});

describe("the Echo's cost", () => {
  test("each clone copies both knives for one action and rolls Bleed once at half chance", () => {
    const s = scene(35);
    const clones = [s.addClone(), s.addClone()];
    const asked = rig(s, (p) => p === 0.5);
    s.cast("throwing-knives");
    expect(clones.map((c) => c.actionsTaken)).toEqual([1, 1]);
    // The Ninja's two knives, then two from each clone.
    expect(s.combat.log.filter((l) => l.hit).length).toBe(6);
    expect(asked.filter((p) => p === 0.35)).toHaveLength(2);
  });

  test("an echoing clone makes no normal attack that turn, and attacks again next round", () => {
    const s = scene(35);
    const clone = s.addClone();
    clone.maxActions = 5;
    rig(s, false);
    s.cast("kunai-strike");
    expect(hpLost(s.boss, () => runSummonTurn({ kind: "summon", id: clone.id }, s.combat, s.ctx))).toBe(0);
    expect(clone.actionsTaken).toBe(1);
    s.combat.roundNumber += 1;
    runSummonTurn({ kind: "summon", id: clone.id }, s.combat, s.ctx);
    expect(clone.actionsTaken).toBe(2);
  });

  test("a clone that already attacked this round does not echo", () => {
    const s = scene(35);
    const clone = s.addClone();
    clone.maxActions = 5;
    rig(s, false);
    runSummonTurn({ kind: "summon", id: clone.id }, s.combat, s.ctx);
    s.cast("kunai-strike");
    expect(clone.actionsTaken).toBe(1);
  });

  test("the last action is spent by the Echo and the clone leaves", () => {
    const s = scene(35);
    const clone = s.addClone();
    clone.actionsTaken = clone.maxActions - 1;
    rig(s, false);
    s.cast("kunai-strike");
    expect(clone.hp).toBe(0);
  });

  test("no target left means no action spent", () => {
    const s = scene(35);
    const clone = s.addClone();
    rig(s, false);
    s.boss.hp = 1;
    s.cast("kunai-strike");
    expect(clone.actionsTaken).toBe(0);
  });
});

describe("Shadow Substitution beside other guards", () => {
  test("perRound sets how many hits it takes each round", () => {
    const passive = getClass("ninja").passiveSkill;
    const saved = passive.substitution!.perRound;
    passive.substitution!.perRound = 2;
    try {
      const s = scene(35);
      const clone = s.addClone();
      rig(s, true);
      const aim = () => interceptTarget(s.boss, s.ninja, [], s.combat, s.ctx, true);
      expect([aim(), aim(), aim()]).toEqual([clone, clone, s.ninja]);
      s.combat.roundNumber += 1;
      expect(aim()).toBe(clone);
    } finally {
      passive.substitution!.perRound = saved;
    }
  });

  test("Interpose comes first and leaves the Substitution unused", () => {
    const s = scene(35, ["ninja", "knight", "mage"]);
    const clone = s.addClone();
    const mage = s.get("mage");
    mage.activeStatusEffects.push({ statusEffectId: "interposed", turnsRemaining: 2, sourceId: s.get("knight").id });
    const asked = rig(s, true);
    expect(interceptTarget(s.boss, mage, [], s.combat, s.ctx, true)).toBe(s.get("knight"));
    expect(asked).toEqual([]);
    expect(interceptTarget(s.boss, s.ninja, [], s.combat, s.ctx, true)).toBe(clone);
  });

  test("an artifact guard is not offered a clone's hit", () => {
    const s = scene(35, ["ninja", "mage"]);
    const clone = s.addClone();
    rig(s, true);
    let offered = 0;
    s.ctx.monsterArtifactGuard = () => {
      offered++;
      return s.get("mage");
    };
    expect(interceptTarget(s.boss, s.ninja, [], s.combat, s.ctx, true)).toBe(clone);
    expect(offered).toBe(0);
  });

  test("a monster's own turn aimed at the Ninja lands on the Clone", () => {
    const s = scene(35);
    const clone = s.addClone();
    rig(s, true);
    s.ctx.rng.next = () => 0;
    const pick = s.ctx.rng.weightedPick.bind(s.ctx.rng);
    s.ctx.rng.weightedPick = ((items: unknown[], weight: (item: unknown) => number) =>
      items.includes(s.ninja) ? s.ninja : pick(items, weight)) as typeof s.ctx.rng.weightedPick;
    runMonsterTurn({ kind: "monster", id: s.boss.id }, s.combat, s.ctx);
    expect(s.ninja.hp).toBe(s.ninja.maxHp);
    expect(clone.hp).toBeLessThan(clone.maxHp);
    expect(s.combat.log.map((l) => l.text)).toContain(`Shadow Clone steps in front of ${s.ninja.name}.`);
  });
});
