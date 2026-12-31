import { describe, test, expect } from "bun:test";
import {
  startCombat,
  queueAction,
  resolveRound,
  livingCharacterRefs,
  livingMonsterRefs,
  livingTargetableMonsterRefs,
  autoResolveTargets,
  dismissOrphanedMonsterSummons,
  applySkillEffects,
} from "../src/engine/combat";
import { STATUS_EFFECTS, getStatusEffect } from "../src/data/statusEffects";
import { runCharacterTurn } from "../src/engine/combatTurns";
import { specialStatusSnapshot, tickSpecialEffects, tickStatModEffects, applyStatusEffectToActor, resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import { applyArtifactReflectDamage } from "../src/engine/combatHooks";
import type { CombatantRef } from "../src/types";
import { MONSTER_SKILLS, spawnMonster, getArchetype, getMonsterSkill } from "../src/data/monsters";
import { BALANCE } from "../src/data/balanceConfig";
import { advanceShellAfterOwnTurn } from "../src/engine/monsterShell";
import { afterDeaths } from "../src/engine/combatCast";
import { spawnSummon } from "../src/engine/combatSummons";
import { detonateMine, detonateStatus } from "../src/engine/combatDevices";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { artifactFixtures, makeCtx, pickAnyAction, spawnInto, sk, withFixture, pinData, pinAbility, AUTO_STRIKE } from "./helpers";
import { CLASSES, effectiveCombatRole, getSkill, getEffectiveSkill } from "../src/data/classes";
import { createCharacter } from "../src/engine/party";
import { GROWTH_WEIGHTS } from "../src/data/growthWeights";
import { getRace } from "../src/data/monsterRaces";

pinAbility("lodestone", AUTO_STRIKE);

pinData(
  [BALANCE.combat, { resistance: { maxPercent: 100 } }],
  [GROWTH_WEIGHTS, { monsterGrowthTotal: 5, fixedStatRates: { speed: 12, accuracy: 12 }, monsterGrowthWeights: { sentinel: { defense: 1.1 } } }],
  [getRace("golem"), { profile: { statBuff: { defensePercent: 7 } }, subRaces: { 0: { profile: { resistPercent: { bleed: 100 } } } } }],
  [getMonsterSkill("undying"), { cooldownTurns: 8, effects: { 0: { durationTurns: 3 } } }],
  [getMonsterSkill("grave-communion"), { effects: { 0: { maxHpPercent: 45 } } }],
  [getArchetype("ancient-golem"), { baseDefense: 2, baseSpeed: 5, baseAccuracy: 11 }],
  [getStatusEffect("riposte"), { reflectDamagePercent: 40 }],
  [getStatusEffect("stone-shell"), { perTurnEffects: { 0: { minPercent: 20 }, 1: { minPercent: 35 } }, shield: { percent: 250 } }],
  [getStatusEffect("exposed-stone"), { perTurnEffects: { 0: { minPercent: -50 }, 1: { minPercent: -40 } } }],
);

function bossFight(seed = 1) {
  const { ctx } = makeCtx(seed);
  const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
  boss.maxHp = 100000;
  boss.hp = 100000;
  ctx.monsters.push(boss);
  for (const c of ctx.party) {
    c.maxHp = 1e9;
    c.hp = 1e9;
  }
  const roomMonsterIds = [boss.id];
  const combat = startCombat("r1", roomMonsterIds, ctx, true);
  const turn = () => runMonsterTurn({ kind: "monster", id: boss.id }, combat, ctx);
  const addsOf = () => ctx.monsters.filter((m) => m.summonerId === boss.id);
  const round = () => {
    for (const ref of livingCharacterRefs(combat, ctx)) {
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      queueAction(combat, ref, skillId, targets, ctx);
    }
    resolveRound(combat, ctx);
  };
  return { ctx, boss, combat, turn, addsOf, round, roomMonsterIds };
}

const summonGoblins = (count: number) => sk("fx-summon", { target: "self", effects: [{ kind: "summonMonster", monsterArchetypeId: "goblin", count }] });
const summonKit = { actionWeights: { boss: { "fx-summon": 100 } } };

describe("summonMonster", () => {
  test("spawns adds up to the per-summoner cap, registered in the fight, rewarding nothing", () => {
    withFixture([summonGoblins(3)], summonKit, () => {
      const { ctx, boss, combat, turn, addsOf, roomMonsterIds } = bossFight();
      turn();
      const adds = addsOf();
      expect(adds.length).toBe(BALANCE.combat.maxSummonedMonsters);
      for (const add of adds) {
        expect(add.archetypeId).toBe("goblin");
        expect(add.tier).toBe("normal");
        expect(add.summonerId).toBe(boss.id);
        expect(add.expReward).toBe(0);
        expect(combat.combatants.some((c) => c.ref.kind === "monster" && c.ref.id === add.id)).toBe(true);
        expect(roomMonsterIds).not.toContain(add.id);
      }
      expect(new Set(ctx.monsters.map((m) => m.id)).size).toBe(ctx.monsters.length);
      expect(combat.log.filter((l) => l.text.includes("calls up")).length).toBe(adds.length);
    });
  });

  test("casting again at the cap adds nothing", () => {
    withFixture([summonGoblins(3)], summonKit, () => {
      const { combat, turn, addsOf } = bossFight();
      turn();
      const first = addsOf().length;
      turn();
      expect(addsOf().length).toBe(first);
      expect(combat.log.filter((l) => l.text.includes("calls up")).length).toBe(first);
    });
  });

  test("an add that falls frees room under the cap for the next cast", () => {
    withFixture([summonGoblins(3)], summonKit, () => {
      const { ctx, turn, addsOf } = bossFight();
      turn();
      addsOf()[0]!.hp = 0;
      turn();
      expect(addsOf().filter((m) => m.hp > 0).length).toBe(BALANCE.combat.maxSummonedMonsters);
      expect(new Set(ctx.monsters.map((m) => m.id)).size).toBe(ctx.monsters.length);
    });
  });

  test("adds are in the next round's turn order", () => {
    withFixture([summonGoblins(3)], summonKit, () => {
      const { combat, turn, addsOf, round } = bossFight();
      turn();
      round();
      expect(addsOf().length).toBeGreaterThan(0);
      for (const add of addsOf()) expect(combat.turnQueue.some((r) => r.kind === "monster" && r.id === add.id)).toBe(true);
    });
  });

  test("adds fall when their summoner does, one log line each", () => {
    withFixture([summonGoblins(3)], summonKit, () => {
      const { ctx, boss, combat, turn, addsOf } = bossFight();
      turn();
      expect(addsOf().length).toBeGreaterThan(0);
      boss.hp = 0;
      dismissOrphanedMonsterSummons(combat, ctx, combat.log);
      for (const add of addsOf()) expect(add.hp).toBe(0);
      expect(combat.log.filter((l) => l.text.includes("does not outlast")).length).toBe(addsOf().length);
    });
  });

  test("killing the summoner with adds alive wins the fight in that same round", () => {
    withFixture([summonGoblins(3)], summonKit, () => {
      const { boss, combat, turn, addsOf, round } = bossFight();
      turn();
      expect(addsOf().some((a) => a.hp > 0)).toBe(true);
      boss.hp = 1;
      round();
      expect(combat.outcome).toBe("victory");
      expect(addsOf().every((a) => a.hp === 0)).toBe(true);
    });
  });
});

describe("untargetable monsters", () => {
  function withAirborne(body: () => void) {
    STATUS_EFFECTS.push({ id: "fx-airborne", name: "Airborne", description: "x", perTurnEffects: [], untargetable: true } as any);
    try {
      body();
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.findIndex((s) => s.id === "fx-airborne"), 1);
    }
  }
  const airborne = { statusEffectId: "fx-airborne", turnsRemaining: 99 };

  function airborneFight() {
    const { ctx } = makeCtx(1);
    const boss = spawnMonster("giant-spider", 1, { tier: "boss" });
    boss.hp = boss.maxHp = 100000;
    boss.speed = 1;
    boss.activeStatusEffects.push({ ...airborne });
    ctx.monsters.push(boss);
    const combat = startCombat("r1", [boss.id], ctx, true);
    const ref = (classId: string): CombatantRef => ({ kind: "character", id: ctx.party.find((p) => p.classId === classId)!.id });
    return { ctx, boss, combat, ref };
  }

  test("is left out of the party's target pool and its area targeting", () => {
    withAirborne(() => {
      const { ctx, boss, combat, ref } = airborneFight();
      expect(livingMonsterRefs(combat, ctx).some((r) => r.id === boss.id)).toBe(true);
      expect(livingTargetableMonsterRefs(combat, ctx)).toEqual([]);
      expect(autoResolveTargets("allEnemies", ref("knight"), combat, ctx)).toEqual([]);
    });
  });

  test("a single-target attack on it fizzles while a self-buff still resolves", () => {
    withAirborne(() => {
      const { ctx, boss, combat, ref } = airborneFight();
      const archer = ref("archer");
      const attack = pickAnyAction(ctx, combat, archer);
      queueAction(combat, archer, attack.skillId, attack.targets, ctx);
      queueAction(combat, ref("knight"), "interpose", [ref("mage")], ctx);
      const before = boss.hp;
      resolveRound(combat, ctx);
      expect(boss.hp).toBe(before);
      const mage = ctx.party.find((p) => p.classId === "mage")!;
      expect(combat.log.some((l) => l.text === `${mage.name} gains the Interposed effect.`)).toBe(true);
    });
  });

  test("an area attack skips it, lands on the rest, and the round still finishes", () => {
    withAirborne(() => {
      const { ctx, boss, ref } = airborneFight();
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.hp = rat.maxHp = 9999;
      const combat = startCombat("r1", [boss.id, rat.id], ctx, true);
      // Fire Pillar opens at level 10; the default party is level 1.
      const mage = ctx.party.find((p) => p.classId === "mage")!;
      mage.level = 10;
      mage.unlockedSkillIds.push("fire-pillar");
      mage.mp = mage.maxMp = 999;
      const targets = autoResolveTargets("allEnemies", ref("mage"), combat, ctx)!;
      expect(targets).toEqual([{ kind: "monster", id: rat.id }]);
      expect(queueAction(combat, ref("mage"), "fire-pillar", [...targets, { kind: "monster", id: boss.id }], ctx)).toBeNull();
      const before = boss.hp;
      resolveRound(combat, ctx);
      expect(boss.hp).toBe(before);
      expect(rat.hp).toBeLessThan(9999);
      expect(combat.roundNumber).toBe(2);
      expect(combat.outcome).toBeUndefined();
    });
  });

  test("a single-target attack aimed at it lands on a targetable monster instead", () => {
    withAirborne(() => {
      const { ctx, boss, ref } = airborneFight();
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.hp = rat.maxHp = 9999;
      const combat = startCombat("r1", [boss.id, rat.id], ctx, true);
      const archer = ref("archer");
      queueAction(combat, archer, pickAnyAction(ctx, combat, archer).skillId, [{ kind: "monster", id: boss.id }], ctx);
      const bossBefore = boss.hp;
      resolveRound(combat, ctx);
      expect(boss.hp).toBe(bossBefore);
      expect(rat.hp).toBeLessThan(9999);
    });
  });

  test("Overwatch holds its shot: no shot at it, its turn goes ahead, the watcher stays primed", () => {
    withAirborne(() => {
      const { ctx, boss, combat, ref } = airborneFight();
      boss.attack = 0;
      const archer = ctx.party.find((p) => p.classId === "archer")!;
      // Primed for several rounds, so what is under test is the hold itself, not the status running out.
      archer.activeStatusEffects.push({ statusEffectId: "overwatched", turnsRemaining: 5 });
      const before = boss.hp;
      resolveRound(combat, ctx);
      expect(boss.hp).toBe(before);
      expect(combat.log.some((l) => l.text.includes("fires from Overwatch") || l.text.includes("Overwatch shot misses"))).toBe(false);
      const acted = new RegExp(`^${boss.name.replace(/[()]/g, "\\$&")} (uses|attacks|misses|gathers|unleashes) `);
      expect(combat.log.some((l) => acted.test(l.text))).toBe(true);
      expect(archer.activeStatusEffects.some((s) => s.statusEffectId === "overwatched")).toBe(true);
    });
  });
});

describe("breakable shell", () => {
  const shell = { shieldStatusId: "stone-shell", brokenStatusId: "exposed-stone", breakStatusId: "stunned", breakDurationTurns: 1, reformAfterOwnTurns: 2 };

  function withShell(skills: any[], archetypeOver: any, body: () => void) {
    withFixture(skills, { shell, actionWeights: { boss: { basicAttack: 100 } }, ...archetypeOver }, body);
  }

  function shellFight() {
    const { ctx } = makeCtx(1);
    const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
    boss.defense = 10;
    boss.maxHp = 1000;
    boss.hp = 1000;
    ctx.monsters.push(boss);
    const combat = startCombat("r1", [boss.id], ctx, true);
    const hitter = ctx.party[0]!;
    const hit = (amount = 10) => {
      const before = boss.hp;
      resolveSkillEffect({ kind: "damage", amount, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, hitter, boss, { log: combat.log });
      return before - boss.hp;
    };
    const turn = () => runMonsterTurn({ kind: "monster", id: boss.id }, combat, ctx);
    const lines = (text: string) => combat.log.filter((l) => l.text.includes(text)).length;
    const status = (id: string) => ({ statusEffectId: id, turnsRemaining: 5 });
    return { ctx, boss, combat, hitter, hit, turn, lines, status };
  }

  test("a shell bearer starts the fight with a shield based on its unbuffed defense", () => {
    withShell([], {}, () => {
      const { boss } = shellFight();
      expect(boss.shell).toEqual({ state: "intact", ownTurnsSinceBreak: 0 });
      expect(boss.defense).toBe(12);
      expect(boss.activeStatusEffects.find(s => s.shieldMax)?.shieldRemaining).toBe(25);
    });
  });

  test("the shell moves each stat by its own percentage of that stat without its statuses", () => {
    withShell([], {}, () => {
      const { ctx } = makeCtx(1);
      const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
      Object.assign(boss, { defense: 100, attack: 1000, maxHp: 1e6, hp: 1e6 });
      applyStatusEffectToActor(boss, "empower", 5, { log: [] }, { amount: 500, minPercent: 0 });
      ctx.monsters.push(boss);
      const combat = startCombat("r1", [boss.id], ctx, true);
      expect([boss.attack, boss.defense]).toEqual([1850, 120]);
      resolveSkillEffect({ kind: "damage", amount: 251, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, ctx.party[0]!, boss, { log: combat.log });
      expect(boss.shell!.state).toBe("broken");
      expect([boss.attack, boss.defense]).toEqual([1100, 50]);
    });
  });

  test("damage beyond the remaining shield reaches HP", () => {
    withShell([], {}, () => {
      const { boss, hit } = shellFight();
      expect(hit(10)).toBe(0);
      expect(boss.activeStatusEffects[0]!.shieldRemaining).toBe(15);
      expect(hit(400)).toBe(385);
      expect(boss.defense).toBe(5);
    });
  });

  test("the fifth turn restores defense without stacking, preserving charges and mines", () => {
    const { ctx } = makeCtx();
    const boss = spawnMonster("ancient-golem", 90, { tier: "boss" });
    ctx.monsters.push(boss);
    const base = boss.defense;
    const combat = startCombat("golem", [boss.id], ctx, true);
    const hero = ctx.party[0]!;
    const bomb = { statusEffectId: "limpet", turnsRemaining: 2, sourceId: hero.id, sourceOffense: 50 };
    const mine = { ...bomb, statusEffectId: "underfoot-mine" };
    combat.field = [mine];
    boss.activeStatusEffects.push(bomb);
    for (let cycle = 0; cycle < 2; cycle++) {
      expect(boss.defense).toBe(base + Math.round(base * 0.2));
      resolveSkillEffect({ kind: "damage", amount: Math.round(base * 2.5), damageType: "fire", ignoreDefensePercent: 100, offenseMultiplierPercent: 0 }, hero, boss, { log: [] });
      expect(boss.defense).toBe(base + Math.round(-base * 0.5));
      boss.activeStatusEffects.push({ statusEffectId: "burning", turnsRemaining: 3 });
      for (let i = 0; i < 4; i++) advanceShellAfterOwnTurn(boss, ctx.rng, { log: [] });
      expect(boss.shell?.state).toBe("broken");
      advanceShellAfterOwnTurn(boss, ctx.rng, { log: [] });
      expect(boss.activeStatusEffects.map(s => s.statusEffectId)).toEqual(["limpet", "stone-shell"]);
      expect(boss.activeStatusEffects[1]!.shieldRemaining).toBe(Math.round(base * 2.5));
      expect(combat.field[0]).toBe(mine);
      expect(bomb.turnsRemaining).toBe(2);
    }
    detonateStatus(boss, bomb, combat, ctx, combat.log);
    detonateMine(hero.id, boss, combat, ctx, combat.log);
    expect(combat.field).toHaveLength(0);
    expect(boss.activeStatusEffects).not.toContain(bomb);
    expect(boss.activeStatusEffects.find(s => s.shieldMax)!.shieldRemaining).toBeLessThan(Math.round(base * 2.5));
  });

  test("stone golems resist bleeding and both wound ranks, but mimics can bleed", () => {
    const { ctx } = makeCtx();
    for (const id of ["lesser-golem", "gargoyle", "ancient-golem", "mimic"]) {
      const target = spawnMonster(id, 90, { tier: id === "ancient-golem" ? "boss" : "normal" });
      for (const statusEffectId of ["bleeding", "deep-wound", "deep-wound-ii"]) {
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns: 3 }, ctx.party[0]!, target, { log: [] });
        expect(target.activeStatusEffects.some(s => s.statusEffectId === statusEffectId)).toBe(id === "mimic");
      }
    }
  });

  test("an intact shell turns a status tick away", () => {
    withShell([], {}, () => {
      const { boss, combat } = shellFight();
      boss.activeStatusEffects.push({ statusEffectId: "burning", turnsRemaining: 3 });
      tickDotEffects(boss, { log: combat.log });
      expect(boss.hp).toBe(1000);
    });
  });

  test("a multi-hit counts every hit, an area skill counts the bearer once", () => {
    withShell([], {}, () => {
      const { ctx, boss, combat, hitter } = shellFight();
      const multi = { id: "fx-multi", name: "fx-multi", description: "x", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 11, hitCountRange: { min: 3, max: 3 } }], slot: 0, unlockLevel: 1 } as any;
      applySkillEffects(multi, hitter, [boss], combat, ctx, combat.log);
      expect(boss.shell!.state).toBe("broken");
    });
    withShell([], {}, () => {
      const { ctx, boss, combat, hitter } = shellFight();
      const rat = spawnInto(ctx, "dungeon-rat");
      combat.combatants.push({ ref: { kind: "monster", id: rat.id }, speed: rat.speed });
      const area = { id: "fx-area", name: "fx-area", description: "x", mpCost: 0, target: "allEnemies", effects: [{ kind: "damage", amount: 1 }], slot: 0, unlockLevel: 1 } as any;
      applySkillEffects(area, hitter, [boss, rat], combat, ctx, combat.log);
      expect(boss.activeStatusEffects[0]!.shieldRemaining).toBeLessThan(25);
    });
  });

  test("breaking stuns the bearer once, halves defense and lets ticks bite", () => {
    withShell([], {}, () => {
      const { boss, hit, lines, combat } = shellFight();
      hit();
      hit();
      hit();
      expect(boss.shell!.state).toBe("broken");
      expect(boss.activeStatusEffects.some((s) => s.statusEffectId === "stunned")).toBe(true);
      expect(lines("cracks open")).toBe(1);
      expect(hit(400)).toBeGreaterThan(50);
      boss.hp = 1000;
      boss.activeStatusEffects.push({ statusEffectId: "burning", turnsRemaining: 3 });
      tickDotEffects(boss, { log: combat.log });
      expect(boss.hp).toBeLessThan(1000);
    });
  });

  test("it re-forms after the configured own turn, shedding debuffs and keeping buffs", () => {
    withShell([], {}, () => {
      const { boss, hit, turn, lines, status } = shellFight();
      hit();
      hit();
      hit();
      boss.activeStatusEffects.push(status("burning"), status("empower"));
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "weakened", durationTurns: 5 }, boss, boss, { log: [] });
      turn();
      expect(boss.shell!.state).toBe("broken");
      turn();
      expect(boss.shell).toEqual({ state: "intact", ownTurnsSinceBreak: 0 });
      expect(boss.defense).toBe(12);
      expect(boss.activeStatusEffects.find(s => s.shieldMax)?.shieldRemaining).toBe(25);
      expect(lines("closes over again")).toBe(1);
      expect(boss.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["empower", "stone-shell"]);
    });
  });

  for (const remaining of [360, 40, 3]) {
    test(`a reflect hits Stone Shell before HP with ${remaining} shield left`, () => {
      const { ctx } = makeCtx();
      const boss = spawnMonster("ancient-golem", 90, { tier: "boss" });
      boss.defense = 144;
      ctx.monsters.push(boss);
      const { log } = startCombat("r1", [boss.id], ctx, true);
      const paladin = createCharacter("paladin", "Paladin", CLASSES.find(c => c.id === "paladin")!, 5);
      const shield = boss.activeStatusEffects.find(s => s.shieldRemaining)!;
      expect(shield.shieldRemaining).toBe(360);
      shield.shieldRemaining = remaining;
      paladin.activeStatusEffects.push({ statusEffectId: "riposte", turnsRemaining: 2 });
      const hp = boss.hp;
      const hit = () => resolveSkillEffect({ kind: "damage", amount: 100, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, boss, paladin, { log });
      hit();
      expect(shield.shieldRemaining).toBe(Math.max(0, remaining - 40));
      expect(hp - boss.hp).toBe(Math.max(0, 40 - remaining));
      expect(boss.shell?.state).toBe(remaining > 40 ? "intact" : "broken");
      if (remaining <= 40) {
        expect(boss.defense).toBe(72);
        expect(boss.activeStatusEffects.some(s => s.statusEffectId === "stunned")).toBe(true);
        const before = boss.hp;
        paladin.hp = paladin.maxHp;
        hit();
        expect(before - boss.hp).toBe(40);
      }
    });
  }

  test("Riposte and Thornhide each drain the shell once on the same hit", () => {
    withShell([], {}, () => {
      const { boss, hitter, combat, status } = shellFight();
      hitter.activeStatusEffects.push(status("riposte"));
      hitter.equippedAbilityId = "thornhide";
      const dealt = resolveSkillEffect({ kind: "damage", amount: 20, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, boss, hitter, { log: combat.log });
      const shield = boss.activeStatusEffects.find(s => s.shieldRemaining)!;
      expect(shield.shieldRemaining).toBe(17);
      applyArtifactReflectDamage(hitter, boss, dealt, combat.log);
      expect(shield.shieldRemaining).toBe(14);
      expect(boss.hp).toBe(1000);
    });
  });

  test("an artifact reflection drains the shell and carries excess damage through", () => {
    withShell([], {}, () => {
      const { boss, hitter, combat } = shellFight();
      hitter.equippedAbilityId = "thornhide";
      const before = boss.hp;
      applyArtifactReflectDamage(hitter, boss, 5000, combat.log);
      expect(before - boss.hp).toBeGreaterThan(0);
      expect(boss.shell!.state).toBe("broken");
    });
  });
});

describe("a party caster felled by riposte", () => {
  /** A boss Skeleton Guard under riposte (first target) and a plain second target, against one hero on 1 HP. */
  function riposteFight(classId: string, level: number, artifactIds: string[] = []) {
    const { ctx } = makeCtx(2);
    const guard = spawnMonster("skeleton-guard", 1, { tier: "boss" });
    guard.maxHp = 1e6;
    guard.hp = 1e6;
    guard.activeStatusEffects.push({ statusEffectId: "riposte", turnsRemaining: 2 });
    const second = spawnMonster("skeleton-guard", 1, { tier: "boss" });
    second.maxHp = 1e6;
    second.hp = 1e6;
    ctx.monsters.push(guard, second);
    const hero = createCharacter("hero", "Hero", CLASSES.find((c) => c.id === classId)!, level);
    hero.equippedArtifacts = artifactFixtures(...artifactIds);
    hero.attack = 5000;
    hero.magicPower = 5000;
    hero.hp = 1;
    ctx.party[ctx.party.findIndex((c) => c.classId === classId)] = hero;
    const combat = startCombat("r1", [guard.id, second.id], ctx, true);
    const cast = (skillId: string) => applySkillEffects(getEffectiveSkill(getSkill(skillId), level), hero, [guard, second], combat, ctx, combat.log);
    return { hero, guard, second, combat, cast };
  }

  test("stays dead: no lifesteal heals it after the reflect", () => {
    const { hero, combat, cast } = riposteFight("knight", 1, ["bloodthirsty-blade"]);
    cast("slash");
    expect(hero.isAlive).toBe(false);
    expect(hero.hp).toBe(0);
    const defeatedAt = combat.log.findIndex((l) => l.text.includes("Hero is defeated"));
    expect(defeatedAt).toBeGreaterThan(-1);
    expect(combat.log.slice(defeatedAt).some((l) => l.text.startsWith("Hero recovers"))).toBe(false);
  });

  test("stops the cast: no further hits, no further targets", () => {
    const { hero, guard, second, cast } = riposteFight("ninja", 20);
    const guardBefore = guard.hp;
    cast("shuriken-storm");
    expect(hero.isAlive).toBe(false);
    expect(guard.hp).toBeLessThan(guardBefore);
    expect(second.hp).toBe(second.maxHp);
  });

  test("a Viking's blood-fury self-damage does not bring it back to 1 HP", () => {
    // Blood Fury opens at level 5; on 1 HP it is active, so the self-damage branch is reached.
    const { hero, cast } = riposteFight("viking", 5);
    cast("axe-slash");
    expect(hero.isAlive).toBe(false);
    expect(hero.hp).toBe(0);
  });
});

describe("a monster turn lost to Overwatch", () => {
  /** An Overwatch status that always hits and either always or never interrupts. */
  function withWatch(interruptChance: number, body: () => void) {
    STATUS_EFFECTS.push({
      id: "fx-watch",
      name: "Watch",
      description: "x",
      perTurnEffects: [],
      tickCategory: "statMod",
      triggersOverwatch: true,
      overwatchShot: { amount: 10, offenseMultiplierPercent: 100 },
      interruptChance,
    } as any);
    try {
      body();
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.findIndex((s) => s.id === "fx-watch"), 1);
    }
  }
  const shell = { shieldStatusId: "stone-shell", brokenStatusId: "exposed-stone", breakStatusId: "stunned", breakDurationTurns: 1, reformAfterOwnTurns: 2 };

  /** The fixture boss alone against the party, with the Archer primed on Overwatch. */
  function watchedFight() {
    const { ctx } = makeCtx(1);
    const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
    boss.hp = boss.maxHp = 100000;
    ctx.monsters.push(boss);
    const combat = startCombat("r1", [boss.id], ctx, true);
    ctx.party.find((p) => p.classId === "archer")!.activeStatusEffects.push({ statusEffectId: "fx-watch", turnsRemaining: 9 });
    return { ctx, boss, combat };
  }

  test("still counts down its cooldowns", () => {
    withWatch(1, () => {
      withFixture([], { actionWeights: { boss: { basicAttack: 100 } } }, () => {
        const { ctx, boss, combat } = watchedFight();
        boss.skillCooldowns = { "some-skill": 2 };
        resolveRound(combat, ctx);
        expect(combat.log.some((l) => l.text.includes("Overwatch"))).toBe(true);
        expect(boss.skillCooldowns["some-skill"]).toBe(1);
      });
    });
  });

  test("a shell broken by the shot costs the bearer exactly one turn", () => {
    withWatch(0, () => {
      withFixture([], { shell, actionWeights: { boss: { basicAttack: 100 } } }, () => {
        const { ctx, boss, combat } = watchedFight();
        boss.activeStatusEffects.find(s => s.shieldRemaining)!.shieldRemaining = 1;
        resolveRound(combat, ctx);
        expect(boss.shell!.state).toBe("broken");
        expect(combat.log.some((l) => l.text.includes(`${boss.name} is stunned`))).toBe(true);
        expect(boss.activeStatusEffects.some((s) => s.statusEffectId === "stunned")).toBe(false);
        expect(boss.shell!.ownTurnsSinceBreak).toBe(1);
      });
    });
  });

  test("a shell broken by an interrupting shot is counted on that lost turn", () => {
    withWatch(1, () => {
      withFixture([], { shell, actionWeights: { boss: { basicAttack: 100 } } }, () => {
        const { ctx, boss, combat } = watchedFight();
        boss.activeStatusEffects.find(s => s.shieldRemaining)!.shieldRemaining = 1;
        resolveRound(combat, ctx);
        expect(boss.shell!.state).toBe("broken");
        expect(boss.activeStatusEffects.some((s) => s.statusEffectId === "stunned")).toBe(false);
        expect(boss.shell!.ownTurnsSinceBreak).toBe(1);
      });
    });
  });
});

describe("a summoner killed by artifact auto-damage", () => {
  test("its adds fall before any of them takes a turn", () => {
    withFixture([summonGoblins(2)], { actionWeights: { boss: { basicAttack: 100 } } }, () => {
      let checked = 0;
      for (let seed = 0; seed < 40 && checked < 3; seed++) {
        const { ctx, boss, combat, addsOf } = bossFight(seed);
        // The summon is cast directly, so the adds are on the field before the round starts.
        applySkillEffects(MONSTER_SKILLS.find((s) => s.id === "fx-summon")!, boss, [boss], combat, { ...ctx, floorDepth: 1 }, combat.log);
        expect(addsOf().length).toBe(2);
        // First in the turn order, so only the prune right after the auto-damage can stop them.
        for (const add of addsOf()) {
          add.hp = add.maxHp = 1e6;
          add.speed = 999;
          combat.combatants.find((c) => c.ref.id === add.id)!.speed = 999;
        }
        boss.hp = 1;
        ctx.party[0]!.equippedAbilityId = "lodestone";
        const logStart = combat.log.length;
        resolveRound(combat, ctx);
        const roundLog = combat.log.slice(logStart).map((l) => l.text);
        const bossFellAt = roundLog.findIndex((l) => l.startsWith(`${boss.name} is defeated`));
        if (bossFellAt === -1) continue;
        // Only seeds where the auto-damage itself landed on the summoner prove anything.
        if (!roundLog.slice(0, bossFellAt).some((l) => l.includes("Lodestone"))) continue;
        checked += 1;
        const addNames = new Set(addsOf().map((a) => a.name));
        expect(roundLog.some((l) => [...addNames].some((n) => l.startsWith(`${n} attacks`) || l.startsWith(`${n} uses`)))).toBe(false);
        expect(combat.outcome).toBe("victory");
      }
      expect(checked).toBeGreaterThan(0);
    });
  });
});

describe("Zombie Knight contact", () => {
  function encounter() {
    const { ctx } = makeCtx();
    const knight = spawnMonster("zombie-knight", 30, { tier: "boss" });
    ctx.monsters.push(knight);
    const hero = ctx.party[0]!;
    hero.attack = hero.defense = 100;
    hero.hp = hero.maxHp = knight.hp = knight.maxHp = 100000;
    const combat = startCombat("r1", [knight.id], ctx, true);
    const hit = (incoming: boolean) => resolveSkillEffect({ kind: "damage", amount: 20, offenseMultiplierPercent: 0 },
      incoming ? knight : hero, incoming ? hero : knight, { log: combat.log, rollDamage: () => 0 });
    const tick = () => tickSpecialEffects(hero, specialStatusSnapshot(hero), { log: combat.log });
    const active = (id: string) => hero.activeStatusEffects.find(s => s.statusEffectId === id);
    return { ctx, knight, hero, combat, hit, tick, active };
  }

  test("a ward cancels Grave Rot on a basic attack", () => {
    const contactStatus = getArchetype("zombie-knight").contactStatus;
    withFixture([], { contactStatus, actionWeights: { boss: { basicAttack: 100 } } }, () => {
      const { ctx, turn } = bossFight();
      ctx.rng.next = () => 0.1;
      let wards = 0;
      ctx.cancelHostileStatus = () => { wards++; return true; };
      turn();
      expect(wards).toBe(1);
      expect(ctx.party.some(c => c.activeStatusEffects.some(s => s.statusEffectId === "grave-rot"))).toBe(false);
    });
  });

  test("attacking starts the timer, repeated contact never refreshes it, and Zombie costs one action", () => {
    const { ctx, hero, knight, hit, tick, active, combat } = encounter();
    const before = specialStatusSnapshot(hero);
    hit(false);
    tickSpecialEffects(hero, before, { log: [] });
    expect(active("grave-rot")?.turnsRemaining).toBe(3);
    expect(hero.attack).toBe(80);
    for (const remaining of [2, 1, 0]) {
      const snapshot = specialStatusSnapshot(hero);
      hit(true);
      hit(false);
      tickStatModEffects(hero, { log: [] });
      tickSpecialEffects(hero, snapshot, { log: [] });
      expect(active("grave-rot")?.turnsRemaining ?? 0).toBe(remaining);
    }
    expect(hero.attack).toBe(100);
    expect(hero.defense).toBe(70);
    expect(active("zombie")?.turnsRemaining).toBe(1);
    hit(true);
    expect(active("grave-rot")).toBeUndefined();
    const ref = { kind: "character", id: hero.id } as const;
    expect(queueAction(combat, ref, hero.unlockedSkillIds[0]!, [{ kind: "monster", id: knight.id }], ctx)).toBeNull();
    const hp = knight.hp;
    runCharacterTurn(ref, combat, ctx);
    expect(knight.hp).toBe(hp);
    expect(combat.log.some(l => l.text.includes("too dazed to act"))).toBe(true);
    tick();
    expect(hero.defense).toBe(100);
    expect(active("zombie")).toBeUndefined();
    const immunity = getStatusEffect("zombie").onEnd!;
    for (let remaining = immunity.durationTurns; remaining > 0; remaining--) {
      expect(active(immunity.statusEffectId)?.turnsRemaining).toBe(remaining);
      hit(true);
      hit(false);
      expect(active("grave-rot")).toBeUndefined();
      tick();
    }
    expect(active(immunity.statusEffectId)).toBeUndefined();
    hit(true);
    expect(active("grave-rot")?.turnsRemaining).toBe(3);
  });

  test("cleansing Zombie grants protection against Grave Rot alone", () => {
    const { hero, hit, active } = encounter();
    applyStatusEffectToActor(hero, "zombie", 1, { log: [] });
    resolveSkillEffect({ kind: "removeStatusEffect" }, hero, hero, { log: [] });
    hit(true);
    applyStatusEffectToActor(hero, "grave-rot", 1, { log: [] });
    expect(active("grave-rot")).toBeUndefined();
    applyStatusEffectToActor(hero, "blinded", 1, { log: [] });
    expect(active("blinded")).toBeDefined();
  });

  test("cleansing before expiry restores attack without triggering Zombie", () => {
    const { hero, hit, tick, active } = encounter();
    hit(true);
    tick();
    tick();
    expect(active("grave-rot")?.turnsRemaining).toBe(1);
    resolveSkillEffect({ kind: "removeStatusEffect" }, hero, hero, { log: [] });
    tick();
    expect(active("zombie")).toBeUndefined();
    expect(active("grave-rot")).toBeUndefined();
    expect(hero.attack).toBe(100);
    hit(false);
    expect(active("grave-rot")).toBeDefined();
  });

  test("device blasts and other enemies cannot spread the infection", () => {
    const { hero, knight, active } = encounter();
    resolveSkillEffect({ kind: "damage", amount: 10 }, hero, knight, { log: [], noReflect: true });
    resolveSkillEffect({ kind: "damage", amount: 10 }, spawnMonster("skeleton", 30), hero, { log: [] });
    expect(active("grave-rot")).toBeUndefined();
  });
});

test("boss combos change the condition of the target without adding another hit", () => {
  withFixture([], {}, () => {
    for (const [id, trigger, result] of [
      ["venom-bite", "webbed", "silenced"],
      ["feed", "webbed", "hollow-bite"],
      ["claw-rake", "burning", "live-coal"],
      ["crimson-talon", "bleeding", "terrified"],
    ] as const) {
      for (const active of [false, true]) {
        const { ctx, combat, boss } = bossFight();
        const target = ctx.party[0]!;
        if (active) target.activeStatusEffects.push({ statusEffectId: trigger, turnsRemaining: 2 });
        const skill = MONSTER_SKILLS.find(s => s.id === id)!;
        applySkillEffects({ ...skill, alwaysHits: true }, boss, [target], combat, ctx, combat.log);
        expect(combat.log.filter(e => e.hit?.targetId === target.id), id).toHaveLength(1);
        expect(target.activeStatusEffects.some(s => s.statusEffectId === result), id).toBe(active);
      }
    }
  });
});

test("Grave Communion heals the caster and living adds without reviving the dead", () => {
  const weights = { "fx-summon": 1, "grave-communion": 0 };
  withFixture([summonGoblins(2)], { actionWeights: { boss: weights } }, () => {
    const { boss, turn, addsOf } = bossFight();
    turn();
    const [living, dead] = addsOf();
    dead!.hp = 0;
    living!.maxHp = 100;
    living!.hp = 50;
    boss.hp = 50000;
    weights["fx-summon"] = 0;
    weights["grave-communion"] = 1;
    turn();
    expect([boss.hp, living!.hp, dead!.hp]).toEqual([95000, 95, 0]);
  });
});

test("Undying heals over three rounds and cannot be recast until the cooldown ends", () => {
  withFixture([], { actionWeights: { boss: { undying: 1 } } }, () => {
    const { boss, combat, turn } = bossFight();
    boss.hp = 10000;
    turn();
    expect(boss.hp).toBe(10000);
    for (const hp of [16000, 22000, 28000, 28000]) {
      tickDotEffects(boss, { log: combat.log });
      expect(boss.hp).toBe(hp);
    }
    for (let i = 0; i < 7; i++) turn();
    expect(boss.activeStatusEffects).toHaveLength(0);
    turn();
    expect(boss.activeStatusEffects.some(s => s.statusEffectId === "knitting-iii")).toBe(true);
  });
});

test("a live coal blasts the host's party unless cleansed first", () => {
  withFixture([], {}, () => {
    for (const cleanse of [true, false]) {
      const { ctx, combat, boss } = bossFight();
      const [host, neighbor] = ctx.party;
      const apply = { kind: "applyStatusEffect", statusEffectId: "live-coal", durationTurns: 2 } as const;
      resolveSkillEffect(apply, boss, host!, { log: [] });
      const coal = host!.activeStatusEffects.find(s => s.statusEffectId === "live-coal")!;
      if (cleanse) resolveSkillEffect({ kind: "removeStatusEffect" }, host!, host!, { log: [] });
      detonateStatus(host!, coal, combat, ctx, combat.log);
      expect(neighbor!.hp === neighbor!.maxHp).toBe(cleanse);
      expect(boss.hp).toBe(boss.maxHp);
    }
  });
});

test("a coal on a slain summon explodes once, but a summon that times out leaves quietly", () => {
  withFixture([], {}, () => {
    for (const killed of [true, false]) {
      const { ctx, combat, boss } = bossFight();
      const owner = ctx.party[0]!;
      const host = spawnSummon({ kind: "summon", summonCastId: "summon-golem" }, owner, combat, ctx, [])!;
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "live-coal", durationTurns: 2 }, boss, host, { log: [] });
      if (killed) resolveSkillEffect({ kind: "damage", amount: host.maxHp * 10 }, boss, host, { log: [] });
      else host.actionsTaken = host.maxActions;
      afterDeaths(combat, ctx);
      expect(owner.hp < owner.maxHp).toBe(killed);
      expect(combat.combatants.some(c => c.ref.id === host.id)).toBe(false);
      const remaining = owner.hp;
      afterDeaths(combat, ctx);
      expect(owner.hp).toBe(remaining);
    }
  });
});

test("Unhurried fortifies only the king and soldiers present before reinforcements", () => {
  for (const count of [0, 1, 2]) {
    const { ctx } = makeCtx();
    const king = spawnMonster("lich", 80, { tier: "boss" });
    const old = Array.from({ length: count }, () => ({ ...spawnMonster("skeleton", 80), summonerId: king.id }));
    ctx.monsters.push(king, ...old);
    const combat = startCombat("r1", [king, ...old].map(m => m.id), ctx, true);
    king.hp = Math.floor(king.maxHp * 0.4);
    runMonsterTurn({ kind: "monster", id: king.id }, combat, ctx);
    const troops = ctx.monsters.filter(m => m.summonerId === king.id);
    expect(troops).toHaveLength(2);
    for (const m of [king, ...troops]) {
      expect(m.activeStatusEffects.some(s => s.statusEffectId === "fortify")).toBe(m === king || old.some(s => s.id === m.id));
    }
  }
});

test("Measured Cut reads the challenged hero's role and leaves outsiders alone", () => {
  withFixture([], {}, () => {
    const { ctx, combat, boss } = bossFight();
    const cut = MONSTER_SKILLS.find(s => s.id === "measured-cut")!;
    for (const role of ["attack", "magic", "guard"] as const) {
      const hero = ctx.party.find(c => effectiveCombatRole(c) === role)!;
      const cast = () => applySkillEffects({ ...cut, alwaysHits: true }, boss, [hero], combat, ctx, combat.log);
      const status = { attack: "blinded", magic: "silenced", guard: "breached" }[role];
      const affected = () => hero.activeStatusEffects.some(s => s.statusEffectId === status);
      cast();
      expect(affected()).toBe(false);
      hero.activeStatusEffects.push({ statusEffectId: "challenged", turnsRemaining: 3 });
      const resistance = { statusEffectId: "absolved-iii", turnsRemaining: 2 };
      hero.activeStatusEffects.push(resistance);
      ctx.rng.next = () => 0.99;
      cast();
      expect(affected()).toBe(false);
      hero.activeStatusEffects = hero.activeStatusEffects.filter(s => s !== resistance);
      cast();
      expect(affected()).toBe(true);
    }
  });
});

test("the Lich musters first, then sacrifices only its surviving soldiers", () => {
  const release = (count: number) => {
    const { ctx } = makeCtx(12);
    const king = spawnMonster("lich", 80, { tier: "boss" });
    for (const c of ctx.party) Object.assign(c, { hp: 1e6, maxHp: 1e6, defense: 0 });
    ctx.monsters.push(king);
    const combat = startCombat("r1", [king.id], ctx, true);
    const turn = () => runMonsterTurn({ kind: "monster", id: king.id }, combat, ctx);
    turn();
    const army = ctx.monsters.filter(m => m.summonerId === king.id);
    expect(army.length).toBeGreaterThan(0);
    while (army.length < 2) {
      const add = spawnMonster("skeleton", 80);
      add.summonerId = king.id;
      army.push(add);
      ctx.monsters.push(add);
      combat.combatants.push({ ref: { kind: "monster", id: add.id }, speed: add.speed });
    }
    for (const add of army.slice(count)) add.summonerId = "another-caster";
    king.telegraphMeter = 4;
    turn();
    expect(army.filter(m => m.hp === 0)).toHaveLength(count);
    expect(king.telegraphMeter).toBe(0);
    expect(ctx.party.every(c => c.hp < c.maxHp)).toBe(true);
    return ctx.party[0]!.maxHp - ctx.party[0]!.hp;
  };
  const base = release(0);
  const one = release(1);
  expect(one).toBeGreaterThan(base);
  expect(release(2)).toBeGreaterThan(one);
});
