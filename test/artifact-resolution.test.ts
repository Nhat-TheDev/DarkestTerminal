import { expect, test } from "bun:test";
import { grantArtifactShield, totalArtifactShield, type ArtifactObservation } from "../src/engine/artifactEffects";
import { resolveSkillEffect, removeStatusStacks, tickDotEffects } from "../src/engine/resolver";
import { makeCtx, spawnInto, pinData } from "./helpers";
import { startCombat } from "../src/engine/combat";
import { createArtifactInstance } from "../src/engine/artifactInstances";
import { Game } from "../src/engine/game";
import { clearSlot, loadSave, saveRun } from "../src/engine/save";
import { spawnMonster } from "../src/data/monsters";
import { BALANCE } from "../src/data/balanceConfig";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [BALANCE.artifacts, { shieldCeilingBaseHpPercent: 30, shieldCeilingCurrentMaxHpPercent: 50 }],
  [getStatusEffect("bleeding"), { perStackBonusPercent: 100 }],
);

const hit = { kind: "damage", amount: 20, offenseMultiplierPercent: 0 } as const;

test("a fully absorbed hit loses no HP and reports the absorbed amount", () => {
  const { ctx } = makeCtx();
  const target = ctx.party[0]!;
  const source = spawnInto(ctx, "dungeon-rat");
  const unshielded = resolveSkillEffect(hit, source, target, { log: [] });
  target.hp = target.maxHp;
  const observations: ArtifactObservation[] = [];
  const before = target.hp;
  grantArtifactShield(target, { artifactInstanceId: "first", amount: 7 }, 100);
  grantArtifactShield(target, { artifactInstanceId: "second", amount: 23 }, 100);

  expect(resolveSkillEffect(hit, source, target, {
    log: [],
    effectSource: { kind: "skill", actorId: source.id, skillId: "sample", mpPaid: 0 },
    onArtifactObservation: (result) => observations.push(result),
  })).toBe(0);
  expect(target.hp).toBe(before);
  expect(target.artifactShields).toEqual([{ artifactInstanceId: "second", amount: 30 - unshielded, originalAmount: 23 }]);
  expect(observations).toEqual([expect.objectContaining({ kind: "damage", targetId: target.id, hpLost: 0, shieldAbsorbed: unshielded,
    brokenArtifactShieldInstanceIds: ["first"], outcome: "absorbed" })]);
});

test("the current-max-HP grant ceiling includes existing shields and applies only to that grant", () => {
  const { ctx } = makeCtx();
  const target = ctx.party[0]!;
  target.maxHp = 200;
  expect(grantArtifactShield(target, { artifactInstanceId: "normal", amount: 100 }, 100)).toBe(30);
  expect(grantArtifactShield(target, { artifactInstanceId: "exception", amount: 100 }, 100, "currentMaxHp")).toBe(70);
  expect(grantArtifactShield(target, { artifactInstanceId: "normal", amount: 100 }, 100)).toBe(0);
  expect(totalArtifactShield(target)).toBe(100);
});

test("healing reports both effective actual healing and effective healing before a critical multiplier", () => {
  const { ctx } = makeCtx();
  const caster = ctx.party[0]!;
  const target = ctx.party[1]!;
  target.hp = target.maxHp - 15;
  const observations: ArtifactObservation[] = [];
  expect(resolveSkillEffect({ kind: "heal", amount: 10, critMultiplierPercent: 200 }, caster, target, {
    log: [], isCrit: true,
    effectSource: { kind: "skill", actorId: caster.id, skillId: "sample", mpPaid: 7 },
    onArtifactObservation: (result) => observations.push(result),
  })).toBe(15);
  expect(observations).toEqual([expect.objectContaining({ kind: "heal", effectiveHp: 15, effectiveNoncriticalHp: 10 })]);
});

test("an emptied boss bar is reported separately from a kill", () => {
  const { ctx } = makeCtx();
  const source = ctx.party[0]!;
  const boss = spawnMonster("the-founder", 1, { tier: "boss" });
  const observations: ArtifactObservation[] = [];
  const context = {
    log: [],
    effectSource: { kind: "skill", actorId: source.id, skillId: "sample", mpPaid: 0 } as const,
    onArtifactObservation: (result: ArtifactObservation) => observations.push(result),
  };
  boss.hp = 1;
  resolveSkillEffect(hit, source, boss, context);
  expect(observations[0]).toMatchObject({ kind: "damage", hpLost: 1, outcome: "barTransition" });
  expect(boss.hp).toBeGreaterThan(0);
});

test("self-payment leaves shield contributions intact", () => {
  const { ctx } = makeCtx();
  const actor = ctx.party[0]!;
  const before = actor.hp;
  grantArtifactShield(actor, { artifactInstanceId: "ward", amount: 30 }, 100);
  expect(resolveSkillEffect(hit, actor, actor, { log: [], effectSource: { kind: "selfCost", actorId: actor.id } })).toBeGreaterThan(0);
  expect(actor.hp).toBeLessThan(before);
  expect(totalArtifactShield(actor)).toBe(30);
});

test("a cleanse reports each whole harmful status actually removed and its remaining duration", () => {
  const { ctx } = makeCtx();
  const [caster, target] = ctx.party;
  target!.activeStatusEffects.push({ statusEffectId: "poisoned", turnsRemaining: 4 });
  const observed: ArtifactObservation[] = [];
  const context = {
    log: [], effectSource: { kind: "skill", actorId: caster!.id, skillId: "sample", mpPaid: 0 } as const,
    onArtifactObservation: (result: ArtifactObservation) => observed.push(result),
  };
  resolveSkillEffect({ kind: "removeStatusEffect" }, caster!, target!, context);
  resolveSkillEffect({ kind: "removeStatusEffect" }, caster!, target!, context);
  expect(observed).toEqual([expect.objectContaining({ kind: "statusRemoved", statusEffectId: "poisoned", remainingTurns: 4, harmful: true })]);
});

test.each([false, true])("mixed Bleeding credits each contributing source after reload (Artifact first: %s)", (artifactFirst) => {
  const slot = "slot5";
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, slot);
  const { ctx } = game;
  const [wearer, caster] = ctx.party;
  const enemy = spawnInto(ctx, "dungeon-rat");
  const bleed = { kind: "applyStatusEffect", statusEffectId: "bleeding", durationTurns: 2 } as const;
  const artifact = () => resolveSkillEffect(bleed, wearer!, enemy, {
    log: [], effectSource: { kind: "artifact", actorId: wearer!.id, artifactInstanceId: "claw" },
  });
  const ordinary = () => resolveSkillEffect(bleed, caster!, enemy, {
    log: [], effectSource: { kind: "skill", actorId: caster!.id, skillId: "sample", mpPaid: 0 },
  });
  if (artifactFirst) { artifact(); ordinary(); }
  else { ordinary(); artifact(); }
  try {
    expect(saveRun(game)).not.toBeNull();
    const restored = loadSave(slot).monsters.find((monster) => monster.id === enemy.id)!;
    const oneHp = structuredClone(restored);
    restored.hp = 3;
    const observations: ArtifactObservation[] = [];
    tickDotEffects(restored, { log: [], onArtifactObservation: (effect) => observations.push(effect) });
    expect(restored.hp).toBe(0);
    expect(restored.artifactTerminalDeath).not.toBe(true);
    expect(restored.damageTakenFrom).toEqual({
      [artifactFirst ? wearer!.id : caster!.id]: 2,
      [artifactFirst ? caster!.id : wearer!.id]: 1,
    });
    const firstShare = artifactFirst ? 2 : 1;
    expect(observations).toEqual([expect.objectContaining({
      kind: "damage", hpLost: 3, outcome: "killed",
      periodicContributions: expect.arrayContaining([
        { actorId: wearer!.id, artifactInstanceId: "claw", hpLost: firstShare },
        { actorId: caster!.id, artifactInstanceId: undefined, hpLost: 3 - firstShare },
      ]),
    })]);
    oneHp.hp = 1;
    tickDotEffects(oneHp, { log: [] });
    expect(oneHp.artifactTerminalDeath === true).toBe(artifactFirst);
  } finally {
    clearSlot(slot);
  }

  removeStatusStacks(enemy, "bleeding", 1, { log: [] });
  enemy.hp = 1;
  tickDotEffects(enemy, { log: [] });
  expect(enemy.damageTakenFrom).toEqual({ [artifactFirst ? wearer!.id : caster!.id]: 1 });
  expect(enemy.artifactTerminalDeath === true).toBe(artifactFirst);
});

test.each([false, true])("same-rank Poison refresh retains its original source (Artifact first: %s)", (artifactFirst) => {
  const { ctx } = makeCtx();
  const [wearer, caster] = ctx.party;
  const enemy = spawnInto(ctx, "dungeon-rat");
  const poison = { kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns: 2 } as const;
  const artifact = () => resolveSkillEffect(poison, wearer!, enemy, {
    log: [], effectSource: { kind: "artifact", actorId: wearer!.id, artifactInstanceId: "dagger" },
  });
  const ordinary = () => resolveSkillEffect(poison, caster!, enemy, {
    log: [], effectSource: { kind: "skill", actorId: caster!.id, skillId: "sample", mpPaid: 0 },
  });
  if (artifactFirst) { artifact(); ordinary(); }
  else { ordinary(); artifact(); }
  enemy.hp = 1;
  tickDotEffects(enemy, { log: [] });
  expect(enemy.damageTakenFrom).toEqual({ [artifactFirst ? wearer!.id : caster!.id]: 1 });
  expect(enemy.artifactTerminalDeath === true).toBe(artifactFirst);
});

test.each([false, true])("Ossuary Lantern admits mixed lethal ticks while isolating Artifact-only kills (mixed: %s)", (mixed) => {
  const game = new Game(1, ["mage", "ninja", "rogue", "acolyte"]);
  const [wearer, caster] = game.state.party;
  wearer!.equippedArtifacts = [createArtifactInstance(game.state, "ossuary-lantern")];
  const victim = spawnInto(game.ctx, "dungeon-rat");
  const bystander = spawnInto(game.ctx, "dungeon-rat");
  game.state.combat = startCombat(game.state.currentRoomId, [victim.id, bystander.id], game.ctx, false);
  const bleed = { kind: "applyStatusEffect", statusEffectId: "bleeding", durationTurns: 2 } as const;
  resolveSkillEffect(bleed, wearer!, victim, {
    log: [], effectSource: { kind: "artifact", actorId: wearer!.id, artifactInstanceId: "claw" },
  });
  if (mixed) resolveSkillEffect(bleed, caster!, victim, {
    log: [], effectSource: { kind: "skill", actorId: caster!.id, skillId: "sample", mpPaid: 0 },
  });
  victim.hp = 3;
  bystander.hp = 1;
  game.resolve();
  expect(victim.hp).toBe(0);
  expect(victim.artifactTerminalDeath === true).toBe(!mixed);
  expect(bystander.hp).toBe(mixed ? 0 : 1);
  expect(bystander.artifactTerminalDeath === true).toBe(mixed);
});

test("an older Bleeding save without per-stack origins retains its recorded terminal attribution", () => {
  const { ctx } = makeCtx();
  const enemy = spawnInto(ctx, "dungeon-rat");
  const sourceId = ctx.party[0]!.id;
  enemy.activeStatusEffects = [{
    statusEffectId: "bleeding", turnsRemaining: 2, stacks: 2,
    sourceId, stackSources: [sourceId, sourceId], artifactOriginInstanceId: "old-claw",
  }];
  enemy.hp = 3;
  tickDotEffects(enemy, { log: [] });
  expect(enemy.damageTakenFrom).toEqual({ [sourceId]: 3 });
  expect(enemy.artifactTerminalDeath).toBe(true);
});
