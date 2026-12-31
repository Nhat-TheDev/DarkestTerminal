import { describe, expect, test } from "bun:test";
import { wearShape } from "../src/engine/forms";
import { getClass, getEffectiveSkill, getSkill, upgradedSkill } from "../src/data/classes";
import { Game } from "../src/engine/game";
import { createCharacter } from "../src/engine/party";
import { spawnMonster } from "../src/data/monsters";
import { applySkillEffects, deployedDeviceCounts, previewTempoCrossings, queueAction, resolveRound, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { renderMain } from "../src/ui/screens/combat";
import { getStatusEffect } from "../src/data/statusEffects";
import { getSummonCast } from "../src/data/summons";
import { pinData } from "./helpers";

pinData(
  [getSkill("shuriken-storm"), { ranks: { 0: { effects: { 0: { onHitStatus: { chance: 0.6 } } } }, 1: { effects: { 0: { onHitStatus: { chance: 0.7 } } } }, 2: { effects: { 0: { onHitStatus: { chance: 0.8, durationTurns: 3 } } } } } }],
  [getSkill("reel-of-stamping-boots"), { ranks: { 0: { effects: { 0: { durationTurns: 2 } } } } }],
  [getSkill("rending-frenzy"), { ranks: { 0: { effects: { 0: { onHitStatus: { chance: 0.4, durationTurns: 3 } }, 1: { onHitStatus: { chance: 0.4 } } } } } }],
  [getSkill("stalkers-poise"), { ranks: { 0: { effects: { 0: { durationTurns: 2 } } } } }],
  [getStatusEffect("shredded-iii"), { maxStacks: 3 }],
  [getStatusEffect("quickstep"), { perTurnEffects: { 0: { amount: 5 } } }],
  [getSummonCast("summon-spirit"), { healTriage: { criticalHpPercent: 35, groupMinAllies: 2, groupMissingHpPercent: 15 } }],
);

function scene(classId: string, level: number) {
  const game = new Game(19, [classId, ...["knight", "acolyte", "archer", "viking"].filter((id) => id !== classId).slice(0, 3)]);
  const { ctx } = game;
  ctx.party[0] = createCharacter(ctx.party[0]!.id, ctx.party[0]!.name, getClass(classId), level);
  const actor = ctx.party[0]!;
  const rat = spawnMonster("dungeon-rat", 1);
  rat.hp = rat.maxHp = 10000;
  rat.defense = 0;
  ctx.monsters.push(rat);
  const combat = startCombat("rank-review", [rat.id], ctx, false);
  game.state.combat = combat;
  const ref = { kind: "character" as const, id: actor.id };
  return { game, ctx, actor, rat, combat, ref };
}

test.each([false, true])("on-hit rider only triggers when the damage requirement is met: %s", (hasBleeding) => {
  const { actor, rat, combat, ctx } = scene("rogue", 10);
  applyStatusEffectToActor(actor, "poison-coated", 3, { log: [] });
  if (hasBleeding) applyStatusEffectToActor(rat, "bleeding", 3, { log: [] });
  const skill = getEffectiveSkill(getSkill("flurry-assault"), 10);
  const effect = { kind: "damage" as const, amount: 20, requiresTargetStatusId: "bleeding" };
  applySkillEffects({ ...skill, alwaysHits: true, effects: [effect] }, actor, [rat], combat, ctx, combat.log);
  expect(rat.hp < rat.maxHp).toBe(hasBleeding);
  expect(rat.activeStatusEffects.some((status) => status.statusEffectId === "poisoned")).toBe(hasBleeding);
});

test("Arcane Shred applies once for every landed hit in a random hit range", () => {
  const { actor, rat, combat, ctx } = scene("mage", 35);
  const skill = getEffectiveSkill(getSkill("fireball"), 35);
  const effect = { kind: "damage" as const, amount: 20, offenseMultiplierPercent: 0, hitCountRange: { min: 3, max: 3 } };
  applySkillEffects({ ...skill, alwaysHits: true, effects: [effect] }, actor, [rat], combat, ctx, combat.log);
  expect(combat.log.filter((entry) => entry.hit?.targetId === rat.id)).toHaveLength(3);
  expect(rat.activeStatusEffects.find((status) => status.statusEffectId === "shredded-iii")?.stacks).toBe(3);
});

test("Shuriken Storm rolls Bleeding for every hit on each enemy", () => {
  const { game, actor, rat, combat, ctx, ref } = scene("ninja", 75);
  const other = spawnMonster("dungeon-rat", 1);
  other.hp = other.maxHp = 10000;
  other.defense = 0;
  ctx.monsters.push(other);
  combat.combatants.push({ ref: { kind: "monster", id: other.id }, speed: other.speed });
  const skill = getEffectiveSkill(getSkill("shuriken-storm"), 75);
  for (const [level, chance] of [[15, 0.6], [40, 0.7], [65, 0.8]] as const) {
    expect(getEffectiveSkill(getSkill("shuriken-storm"), level).effects?.[0]?.onHitStatus?.chance).toBe(chance);
  }
  const detail = renderMain(game, { kind: "skillDetail", actorRef: ref, skill });
  expect(detail).toContain("80%");
  expect(detail).toContain("per hit");
  expect(skill.effects).toHaveLength(1);
  expect(skill.effects![0]!.onHitStatus).toMatchObject({ statusEffectId: "bleeding", chance: 0.8, durationTurns: 3 });
  const effect = { ...skill.effects![0]!, hitCountRange: { min: 2, max: 2 }, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
  applySkillEffects({ ...skill, alwaysHits: true, effects: [effect] }, actor, [rat, other], combat, ctx, combat.log);
  for (const target of [rat, other]) {
    expect(combat.log.filter((entry) => entry.hit?.targetId === target.id)).toHaveLength(2);
    expect(target.activeStatusEffects.find((status) => status.statusEffectId === "bleeding")?.stacks).toBe(2);
  }
});

test("Clockmaker uses authored rank 4 with a Gear at the highest normal rank", () => {
  const { actor, combat, ctx } = scene("clockmaker", 100);
  for (const [id, status] of [["limpet-charge", "limpet-iiii"], ["underfoot-mines", "underfoot-mine-iiii"], ["riveted-line", "riveted-iiii"], ["walking-engine", "brass-shell-iiii"]]) {
    const skill = getSkill(id!);
    const upgraded = upgradedSkill(actor, skill);
    expect(upgraded.rank).toBe(4);
    expect(upgraded.overchargePercent).toBe(0);
    expect(upgraded.skill.effects?.[0]?.statusEffectId ?? upgraded.skill.effects?.[0]?.formId).toBe(status);
  }
  expect(upgradedSkill(actor, getSkill("key-wound-automaton")).rank).toBe(4);
  const effect = { kind: "summon" as const, summonCastId: "cog-brawler" };
  const rank3 = spawnAdditionalSummon(effect, actor, combat, ctx, combat.log, { rank: 3 })!;
  const rank4 = spawnAdditionalSummon(effect, actor, combat, ctx, combat.log, { rank: 4 })!;
  expect(rank4.maxHp).toBeGreaterThan(rank3.maxHp);
  expect(rank4.attack).toBeGreaterThan(rank3.attack);
  expect(rank4.deathBurst!.amount).toBeGreaterThan(rank3.deathBurst!.amount);
});

describe("Druid rank choices", () => {
  test("random hit range rolls the damage face once per effect", () => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, hitCount: undefined, hitCountRange: { min: 2, max: 2 }, damageRollFaces: [100], onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(combat.log.filter((entry) => entry.text.includes(" rolls a "))).toHaveLength(1);
  });
  test("random hit count keeps overkill hits visible without applying their status", () => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    rat.hp = 1;
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, hitCount: undefined, hitCountRange: { min: 2, max: 2 }, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(combat.log.filter((entry) => entry.hit?.targetId === rat.id)).toHaveLength(2);
    expect(rat.activeStatusEffects.some((status) => status.statusEffectId === "bleeding")).toBe(false);
  });
  test.each([[0, 2], [1, 4]])("random hit count applies status to each hit with extra chance %s", (chance, hits) => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, hitCount: undefined, hitCountRange: { min: 2, max: 2 }, extraHitChance: chance, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(combat.log.filter((entry) => entry.hit?.targetId === rat.id)).toHaveLength(hits);
    expect(rat.activeStatusEffects.find((status) => status.statusEffectId === "bleeding")?.stacks).toBe(hits);
  });
  test.each([[0, 1], [1, 2]])("on-hit status defaults to one hit with extra-hit chance %s", (chance, stacks) => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, hitCount: undefined, extraHitChance: chance, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(combat.log.filter((entry) => entry.hit?.targetId === rat.id)).toHaveLength(stacks);
    expect(rat.activeStatusEffects.find((status) => status.statusEffectId === "bleeding")?.stacks).toBe(stacks);
  });
  test.each([[0, 1], [1, 2]])("each landed hit gets a status roll with extra-hit chance %s", (chance, stacks) => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, hitCount: 1, extraHitChance: chance, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(combat.log.filter((entry) => entry.hit?.targetId === rat.id)).toHaveLength(stacks);
    expect(rat.activeStatusEffects.find((status) => status.statusEffectId === "bleeding")?.stacks).toBe(stacks);
  });
  test("an extra hit after a killing hit remains visible without applying a status", () => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    rat.hp = 1;
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, hitCount: 1, extraHitChance: 1, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(combat.log.filter((entry) => entry.hit?.targetId === rat.id)).toHaveLength(2);
    expect(rat.activeStatusEffects.some((status) => status.statusEffectId === "bleeding")).toBe(false);
  });
  test("an on-hit status does not land when its damage effect fails", () => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, chance: 0, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(rat.hp).toBe(rat.maxHp);
    expect(rat.activeStatusEffects.some((status) => status.statusEffectId === "bleeding")).toBe(false);
  });
  test("an on-hit status respects the damage effect's target relation", () => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, appliesToRelation: "enemy" as const, onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, target: "allAlliesAndEnemies", alwaysHits: true, effects: [hit] }, actor, [actor, rat], combat, ctx, combat.log);
    expect(actor.activeStatusEffects.some((status) => status.statusEffectId === "bleeding")).toBe(false);
    expect(rat.activeStatusEffects.some((status) => status.statusEffectId === "bleeding")).toBe(true);
  });
  test("an on-hit status waits for the required target status", () => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const hit = { ...skill.effects![0]!, requiresTargetStatusId: "poisoned", onHitStatus: { ...skill.effects![0]!.onHitStatus!, chance: 1 } };
    applySkillEffects({ ...skill, alwaysHits: true, effects: [hit] }, actor, [rat], combat, ctx, combat.log);
    expect(rat.hp).toBe(rat.maxHp);
    expect(rat.activeStatusEffects.some((status) => status.statusEffectId === "bleeding")).toBe(false);
  });
  test("Rending Frenzy's secondary hit and Bleed land on the same enemy", () => {
    const { actor, rat, combat, ctx } = scene("druid", 10);
    const others = [spawnMonster("dungeon-rat", 1), spawnMonster("dungeon-rat", 1)];
    for (const enemy of others) {
      enemy.hp = enemy.maxHp = 10000;
      enemy.defense = 0;
      ctx.monsters.push(enemy);
      combat.combatants.push({ ref: { kind: "monster", id: enemy.id }, speed: enemy.speed });
    }
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const secondary = skill.effects!.find((effect) => effect.target === "randomOtherEnemy")!;
    expect(secondary.hitCount).toBe(1);
    expect(secondary.onHitStatus?.chance).toBe(0.4);
    const effects = skill.effects!.map((effect) => effect.target === "randomOtherEnemy" ? { ...effect, onHitStatus: { ...effect.onHitStatus!, chance: 1 } } : effect);
    applySkillEffects({ ...skill, effects, alwaysHits: true }, actor, [rat], combat, ctx, combat.log);
    const hit = others.filter((enemy) => enemy.hp < enemy.maxHp);
    const bleeding = others.filter((enemy) => enemy.activeStatusEffects.some((status) => status.statusEffectId === "bleeding"));
    expect(hit).toHaveLength(1);
    expect(bleeding).toEqual(hit);
  });
  test("Rending Frenzy keeps each hit and Bleed roll in the original order", () => {
    const original = getEffectiveSkill(getSkill("rending-frenzy"), 10);
    const effects = original.effects!;
    const damage = effects[0]!;
    expect(damage.hitCount).toBe(2);
    expect(damage.onHitStatus).toMatchObject({ statusEffectId: "bleeding", chance: 0.4, durationTurns: 3 });
    const expanded = effects.flatMap(({ hitCount, onHitStatus, ...hit }) => Array.from({ length: hitCount ?? 1 }, () => [hit, ...(onHitStatus ? [{ kind: "applyStatusEffect" as const, ...onHitStatus, target: hit.target }] : [])]).flat());
    for (const seed of [1, 19, 42, 70]) {
      const run = (expandedEffects: boolean) => {
        const { actor, rat, combat, ctx } = scene("druid", 10);
        const other = spawnMonster("dungeon-rat", 1);
        other.hp = other.maxHp = 10000;
        other.defense = 0;
        ctx.monsters.push(other);
        combat.combatants.push({ ref: { kind: "monster", id: other.id }, speed: other.speed });
        ctx.rng = new (ctx.rng.constructor as typeof import("../src/engine/rng").Rng)(seed);
        applySkillEffects({ ...original, alwaysHits: true, effects: expandedEffects ? expanded : effects }, actor, [rat], combat, ctx, combat.log);
        return JSON.stringify({ hp: [rat.hp, other.hp], statuses: [rat.activeStatusEffects, other.activeStatusEffects], log: combat.log.map(({ text, kind, hit }) => ({ text, kind, amount: hit?.amount })), rng: ctx.rng.getState() });
      };
      expect(run(false)).toBe(run(true));
    }
  });

  test("Rending Frenzy displays its hit count and Bleed chance per hit", () => {
    const { game, actor, ref } = scene("druid", 10);
    const skill = getEffectiveSkill(getSkill("rending-frenzy"), actor.level);
    const detail = renderMain(game, { kind: "skillDetail", actorRef: ref, skill });
    expect(detail).toContain("(2 hits)");
    expect(detail).toContain("40%");
    expect(detail).toContain("per hit");
  });

  test("Poise applies its defensive stance to the Lynx", () => {
    const { actor, ref, combat, ctx } = scene("druid", 15);
    wearShape(actor, "lynx", []);
    const skill = getEffectiveSkill(getSkill("stalkers-poise"), actor.level);
    expect(queueAction(combat, ref, skill.id, [ref], ctx)).toBeNull();
    applySkillEffects(skill, actor, [actor], combat, ctx, combat.log);
    expect(actor.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "stalkers-poise", turnsRemaining: 2 }));
  });
});

describe("Healer Spirit triage", () => {
  test("Rank I keeps its weighted choice; the rank on the cast freezes whether triage is active", () => {
    const { actor, combat, ctx, game, ref } = scene("summoner", 7);
    const skill = getEffectiveSkill(getSkill("summon-spirit"), 7);
    const effect = skill.effects!.find((entry) => entry.kind === "summon")!;
    expect(spawnAdditionalSummon(effect, actor, combat, ctx, combat.log, { rank: 1 })?.healTriage).toBeUndefined();
    expect(spawnAdditionalSummon(effect, actor, combat, ctx, combat.log, { rank: 2 })?.healTriage).toMatchObject({ criticalHpPercent: 35, groupMissingHpPercent: 15, groupMinAllies: 2 });
    expect(renderMain(game, { kind: "skillDetail", actorRef: ref, skill })).toContain("Prioritizes critical allies");
  });

  for (const [hp, name] of [
    [[50, 100, 100, 100], "Spirit Heal"],
    [[60, 65, 100, 100], "Spirit Blessing"],
    [[35, 60, 100, 100], "Spirit Heal"],
    [[60, 95, 100, 100], "Spirit Heal"],
  ] as const) {
    test(`Rank II at HP ${hp.join("/")} chooses ${name}`, () => {
      const { actor, rat, combat, ctx } = scene("summoner", 7);
      ctx.party.forEach((ally, i) => { ally.hp = hp[i]!; ally.maxHp = 100; });
      applyStatusEffectToActor(rat, "stunned", 10, { log: [] });
      const spirit = spawnAdditionalSummon({ kind: "summon", summonCastId: "summon-spirit" }, actor, combat, ctx, combat.log)!;
      resolveRound(combat, ctx);
      expect(combat.log.some(({ text }) => text.includes(`uses ${name} on`))).toBe(true);
      expect(spirit.actionsTaken).toBe(1);
      expect(ctx.party[0]!.hp).toBeGreaterThan(hp[0]!);
      if (name === "Spirit Blessing") expect(ctx.party[1]!.hp).toBeGreaterThan(hp[1]!);
      else expect(ctx.party[1]!.hp).toBe(hp[1]!);
    });
  }
});

test("Reel forecasts a conditional speed crossover without changing the battle", () => {
  const { game, actor, rat, combat, ctx, ref } = scene("bard", 10);
  const knight = ctx.party[1]!;
  knight.speed = 8;
  rat.speed = 13;
  const skill = getEffectiveSkill(getSkill("reel-of-stamping-boots"), 10);
  const before = JSON.stringify({ ctx: { party: ctx.party, monsters: ctx.monsters }, combat, rng: ctx.rng.getState() });
  expect(previewTempoCrossings(skill, actor, combat, ctx)).toContain(knight);
  expect(renderMain(game, { kind: "skillDetail", actorRef: ref, skill })).toContain(`May pass foes if it lands: ${knight.name}`);
  expect(JSON.stringify({ ctx: { party: ctx.party, monsters: ctx.monsters }, combat, rng: ctx.rng.getState() })).toBe(before);
});

test("Salvo shows live device counts for only the caster", () => {
  const { game, actor, rat, combat, ctx, ref } = scene("clockmaker", 35);
  const skill = getEffectiveSkill(getSkill("midnight-salvo"), 35);
  const detail = () => renderMain(game, { kind: "skillDetail", actorRef: ref, skill });
  expect(detail()).toContain("Bombs 0 · Mines 0 · Automata 0");
  applyStatusEffectToActor(rat, "limpet", 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, actor.id);
  applyStatusEffectToActor(rat, "limpet", 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, ctx.party[1]!.id);
  applySkillEffects(getEffectiveSkill(getSkill("underfoot-mines"), 35), actor, [actor], combat, ctx, combat.log);
  const cast = { kind: "summon" as const, summonCastId: "skitterer" };
  const live = spawnAdditionalSummon(cast, actor, combat, ctx, combat.log)!;
  spawnAdditionalSummon(cast, actor, combat, ctx, combat.log)!.hp = 0;
  expect(deployedDeviceCounts(actor.id, combat, ctx)).toEqual({ bombs: 1, mines: 1, automata: 1 });
  expect(detail()).toContain("Bombs 1 · Mines 1 · Automata 1");
  live.hp = 0;
  expect(detail()).toContain("Bombs 1 · Mines 1 · Automata 0");
});
