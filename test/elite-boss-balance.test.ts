import { describe, test, expect } from "bun:test";
import { FINAL_BOSS_ARCHETYPE, GUARD_ROOM_ARCHETYPES, MONSTER_ARCHETYPES, getMonsterSkill, spawnMonster } from "../src/data/monsters";
import { forecastDamage, resolveSkillEffect } from "../src/engine/resolver";
import { growthBonusForDepth } from "../src/data/levelGrowth";
import { BALANCE } from "../src/data/balanceConfig";
import { monsterBalancePoints } from "../tools/game-editor/calc";
import type { MonsterArchetype } from "../src/types";
import { firstDepth } from "../tools/random-play/curve";
import { makeCtx, pinCombatBalance } from "./helpers";

const GUARD_IDS = [...GUARD_ROOM_ARCHETYPES, FINAL_BOSS_ARCHETYPE].map((a) => a.id);

/** The archetype's own telegraph, or one of its bars'. */
const isTelegraphOf = (archetype: MonsterArchetype, skillId: string): boolean =>
  archetype.bossTelegraph?.skillId === skillId || (archetype.bars ?? []).some((b) => b.bossTelegraph?.skillId === skillId);

describe("elite/boss skill rules", () => {
  pinCombatBalance({ defenseGroundBase: 10, maxDefenseReductionPercent: 60, defenseMitigationY: 20 });

  test("an ordinary boss hit can kill a full-health hero while a higher-defense hero survives", () => {
    const guard = GUARD_ROOM_ARCHETYPES.find((a) => a.id === "ancient-golem")!;
    const floorDepth = firstDepth(guard.id, "boss");
    const boss = spawnMonster(guard.id, floorDepth, { tier: "boss" });
    const skill = getMonsterSkill("stoneshear");
    expect(guard.skillIds).toContain(skill.id);
    expect(isTelegraphOf(guard, skill.id)).toBe(false);
    const hit = skill.effects!.find((e) => e.kind === "damage")!;
    const { party } = makeCtx();
    const ground = BALANCE.combat.defenseGroundBase + growthBonusForDepth("defense", floorDepth);
    const offense = boss.attack * (hit.offenseMultiplierPercent ?? 100) / 100;
    const fullHp = Math.round((hit.amount ?? 0) + offense * 0.7);
    for (const [hero, defense, survives] of [[party[0]!, ground / 2, false], [party[1]!, ground * 2, true]] as const) {
      hero.hp = hero.maxHp = fullHp;
      hero.defense = defense;
      const context = { floorDepth, isCrit: false };
      const forecast = forecastDamage(hit, boss, hero, context);
      if (!survives) expect(forecast).toBeGreaterThan(hero.maxHp);
      resolveSkillEffect(hit, boss, hero, { ...context, log: [] });
      expect(hero.hp).toBe(Math.max(0, hero.maxHp - forecast));
      expect(hero.isAlive).toBe(survives);
    }
  });

  test("boss skills follow the damage rules", () => {
    for (const id of GUARD_IDS) {
      const archetype = MONSTER_ARCHETYPES.find((a) => a.id === id)!;
      for (const skillId of archetype.skillIds) {
        for (const effect of getMonsterSkill(skillId).effects ?? []) {
          if (effect.kind !== "damage") continue;
          const percent = effect.offenseMultiplierPercent ?? 100;
          if (isTelegraphOf(archetype, skillId)) {
            const peak = percent + (getMonsterSkill(skillId).sacrificeSummonsAttackPercent ?? 0) * BALANCE.combat.maxSummonedMonsters;
            expect(peak, `${id} ${skillId} telegraph`).toBeGreaterThanOrEqual(190);
            expect(peak, `${id} ${skillId} telegraph`).toBeLessThanOrEqual(280);
          } else {
            expect(percent, `${id} ${skillId}`).toBeLessThanOrEqual(170);
          }
        }
      }
    }
  });

  test("guard-only archetypes keep their Monster Balance Points in the elite/boss band", () => {
    for (const a of MONSTER_ARCHETYPES.filter((m) => m.roles.includes("elite") && !m.roles.includes("normal") && !m.finalBoss)) {
      const points = monsterBalancePoints({ attack: a.baseAttack, defense: a.baseDefense, hp: a.baseHp, speed: a.baseSpeed, accuracy: a.baseAccuracy });
      expect(points, a.id).toBeGreaterThanOrEqual(23.9);
      expect(points, a.id).toBeLessThanOrEqual(25.9);
    }
  });
});
