import { describe, expect, test } from "bun:test";
import { MONSTER_ARCHETYPES, MONSTER_SKILLS, assertMonsterKitConsistent, getArchetype, spawnMonster } from "../src/data/monsters";
import { getStatusEffect, validateStatusEffect } from "../src/data/statusEffects";
import { applySkillEffects, startCombat } from "../src/engine/combat";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { predicateHolds } from "../src/engine/monsterAiRules";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import { ARTIFACTS } from "../src/data/artifacts";
import { resolveArtifactAttack } from "../src/engine/artifactRuntime";
import type { Character, SkillDefinition, SkillEffect } from "../src/types";
import { makeCtx, pinData, sk, withFixture, withoutDamageRolls } from "./helpers";

withoutDamageRolls();
pinData(
  [getStatusEffect("duel"), { resistsOutsiders: { statusEffectId: "challenged", percent: 60 } }],
  [getStatusEffect("defiance"), { debuffsAttackerOnHit: { statusEffectIds: ["singled-out"], durationTurns: 2 } }],
  [getStatusEffect("singled-out"), { damageTakenPercent: 50 }],
);

/** A boss with `allies` goblins beside it, whose only action is `skill`; every roll to hit lands. */
function scene(skill: SkillDefinition, allies: number, body: (s: ReturnType<typeof build>) => void): void {
  withFixture([skill], { actionWeights: { boss: { [skill.id]: 1 } }, roles: ["boss"], bossTelegraph: undefined }, () => body(build(allies)));
}

function build(allies: number) {
  const { ctx } = makeCtx(1);
  const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
  const goblins = Array.from({ length: allies }, () => spawnMonster("goblin", 1));
  for (const m of [boss, ...goblins]) Object.assign(m, { attack: 100, accuracy: 1e6, maxHp: 1e6, hp: 1e6 });
  for (const c of ctx.party) Object.assign(c, { maxHp: 1e6, hp: 1e6, defense: 0, speed: 0 });
  ctx.monsters.push(boss, ...goblins);
  const combat = startCombat("r1", [boss.id, ...goblins.map((g) => g.id)], ctx, true);
  const turn = () => runMonsterTurn({ kind: "monster", id: boss.id }, combat, ctx);
  const lost = () => ctx.party.map((c) => c.maxHp - c.hp);
  return { ctx, boss, goblins, combat, turn, lost };
}

const blow = (extra: Partial<SkillDefinition> = {}, effect: Partial<SkillEffect> = {}): SkillDefinition =>
  sk("fx-blow", { target: "singleEnemy", alwaysHits: true, effects: [{ kind: "damage", amount: 0, offenseMultiplierPercent: 100, ...effect }], ...extra }) as SkillDefinition;

test("a threshold phase fills the meter and releases on the following turn", () => {
  const { ctx } = makeCtx(1);
  const boss = spawnMonster("zombie-knight", 30, { tier: "boss" });
  ctx.monsters.push(boss);
  for (const hero of ctx.party) hero.hp = hero.maxHp = 10000;
  const combat = startCombat("r1", [boss.id], ctx, true);
  boss.hp = Math.floor(boss.maxHp / 4);
  const turn = () => runMonsterTurn({ kind: "monster", id: boss.id }, combat, ctx);
  turn();
  expect(boss.telegraphMeter).toBe(getArchetype(boss.archetypeId).bossTelegraph!.meterLength);
  turn();
  expect(boss.telegraphMeter).toBe(0);
});

describe("a pack leader's skills", () => {
  test("alliesAtLeast counts the living monsters beside the actor", () => {
    scene(blow(), 1, ({ boss, goblins, ctx }) => {
      const view = { self: boss, enemies: ctx.party, allies: goblins };
      expect(predicateHolds({ alliesAtLeast: 1 }, view)).toBe(true);
      expect(predicateHolds({ alliesAtLeast: 2 }, view)).toBe(false);
    });
  });

  test("scalesWithAllyCount raises the damage per living ally", () => {
    const damageWith = (allies: number, fallen = 0) => {
      let total = 0;
      scene(blow({}, { scalesWithAllyCount: { percentPerAlly: 50 } }), allies, ({ goblins, turn, lost }) => {
        goblins.slice(0, fallen).forEach((g) => (g.hp = 0));
        turn();
        total = lost().reduce((a, b) => a + b, 0);
      });
      return total;
    };
    const alone = damageWith(0);
    expect(alone).toBeGreaterThan(0);
    expect(damageWith(2)).toBe(alone * 2);
    expect(damageWith(2, 1)).toBe(alone * 1.5);
  });

  test("extraTargetPerAlly adds one distinct target per living ally", () => {
    for (const allies of [0, 2]) {
      scene(blow({ extraTargetPerAlly: true }), allies, ({ turn, lost }) => {
        turn();
        expect(lost().filter((n) => n > 0)).toHaveLength(1 + allies);
      });
    }
  });

  test("alliesStrikeFirst: each ally able to act lands a blow of its own before the skill", () => {
    scene(blow({ alliesStrikeFirst: { offenseMultiplierPercent: 100 } }), 2, ({ goblins, combat, turn }) => {
      applyStatusEffectToActor(goblins[1]!, "stunned", 2, { log: [] });
      const from = combat.log.length;
      turn();
      const lines = combat.log.slice(from).map((l) => l.text);
      expect(lines.filter((l) => l.startsWith(`${goblins[0]!.name} attacks`))).toHaveLength(1);
      expect(combat.log.slice(from).filter((l) => l.hit)).toHaveLength(2);
    });
  });
});

describe("a blow nobody can take for the target", () => {
  const guardedHit = (skill: SkillDefinition) => {
    let hurt: string[] = [];
    scene(skill, 0, ({ ctx, turn }) => {
      const [guardian, ward] = ctx.party as [Character, Character];
      for (const c of ctx.party.slice(2)) Object.assign(c, { hp: 0, isAlive: false });
      const interceptor = getStatusEffect("interposed");
      expect(interceptor.interceptsForSource).toBe(true);
      ward.activeStatusEffects.push({ statusEffectId: interceptor.id, turnsRemaining: 3, sourceId: guardian.id });
      ward.activeStatusEffects.push({ statusEffectId: "marked", turnsRemaining: 3 });
      turn();
      hurt = [guardian, ward].filter((c) => c.hp < c.maxHp).map((c) => (c === ward ? "ward" : "guardian"));
    });
    return hurt;
  };
  const atWard: Partial<SkillDefinition> = { targetRules: [{ if: { targetLacksStatusId: "marked" }, weightMultiplier: 0 }] };

  test("cannotBeIntercepted lands on the ward; without it the guardian steps in", () => {
    expect(guardedHit(blow(atWard))).toEqual(["guardian"]);
    expect(guardedHit(blow({ ...atWard, cannotBeIntercepted: true }))).toEqual(["ward"]);
  });
});

describe("resistsOutsiders", () => {
  const hit = (challenged: "striker" | "other" | "nobody") => {
    const { ctx } = makeCtx(1);
    const [striker, other] = ctx.party as [Character, Character];
    const boss = spawnMonster("dark-knight", 60, { tier: "boss" });
    Object.assign(boss, { defense: 0, hp: 1e6, maxHp: 1e6 });
    applyStatusEffectToActor(boss, "duel", 3, { log: [] });
    if (challenged !== "nobody") applyStatusEffectToActor(challenged === "striker" ? striker : other, "challenged", 3, { log: [] });
    return resolveSkillEffect({ kind: "damage", amount: 1000, offenseMultiplierPercent: 0 }, striker, boss, { log: [], party: ctx.party });
  };

  test("cuts a hit from anyone but the challenged, and nothing while nobody is challenged", () => {
    const full = hit("nobody");
    expect(hit("striker")).toBe(full);
    expect(hit("other")).toBe(full * 0.4);
  });

  test("cuts an artifact's own attack the same way", () => {
    const strike = (challenged: boolean) => {
      const { ctx } = makeCtx(1);
      const [striker, other] = ctx.party as [Character, Character];
      const boss = spawnMonster("dark-knight", 60, { tier: "boss" });
      Object.assign(boss, { defense: 0, hp: 1e6, maxHp: 1e6 });
      applyStatusEffectToActor(boss, "duel", 3, { log: [] });
      if (challenged) applyStatusEffectToActor(other, "challenged", 3, { log: [] });
      resolveArtifactAttack(ctx.party, striker, boss, { artifactId: ARTIFACTS[0]!.id, instanceId: "a1", grade: 0 }, 1000, 100, "physical");
      return boss.maxHp - boss.hp;
    };
    expect(strike(true)).toBe(strike(false) * 0.4);
  });

  test("an unknown status or a percent out of range fails at load", () => {
    const duel = getStatusEffect("duel");
    expect(() => validateStatusEffect({ ...duel, resistsOutsiders: { statusEffectId: "no-such-status", percent: 60 } })).toThrow("no-such-status");
    expect(() => validateStatusEffect({ ...duel, resistsOutsiders: { statusEffectId: "challenged", percent: 101 } })).toThrow("resistsOutsiders");
  });
});

test("a hero who strikes a monster with a retaliatory debuff is singled out, and takes more from every hit after", () => {
  scene(blow(), 0, ({ ctx, boss, combat }) => {
    const [striker, bystander] = ctx.party as [Character, Character];
    applyStatusEffectToActor(boss, "defiance", 3, { log: [] });
    applySkillEffects(blow({}, { amount: 10 }), striker, [boss], combat, ctx, combat.log);
    const marked = (c: Character) => c.activeStatusEffects.some((s) => s.statusEffectId === "singled-out");
    expect([marked(striker), marked(bystander)]).toEqual([true, false]);
    const taken = (c: Character) => resolveSkillEffect({ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }, boss, c, { log: [] });
    expect(taken(striker)).toBe(taken(bystander) * 1.5);
  });
});

test("kit fields that cannot work fail at load", () => {
  const withSkill = (id: string, change: Partial<SkillDefinition>) => () =>
    assertMonsterKitConsistent(MONSTER_ARCHETYPES, MONSTER_SKILLS.map((s) => (s.id === id ? { ...s, ...change } : s)));
  expect(withSkill("inferno", { extraTargetPerAlly: true })).toThrow("extraTargetPerAlly");
  expect(withSkill("rout", { alliesStrikeFirst: { offenseMultiplierPercent: 0 } })).toThrow("alliesStrikeFirst");
  expect(withSkill("undying", { effects: [{ kind: "heal", scalesWithAllyCount: { percentPerAlly: 10 } }] })).toThrow("scalesWithAllyCount");
});

test("a boss that fights in bars may have no telegraph", () => {
  const orc = getArchetype("orc-chieftain");
  expect(orc.bars!.length).toBeGreaterThan(1);
  expect(orc.bossTelegraph).toBeUndefined();
});
