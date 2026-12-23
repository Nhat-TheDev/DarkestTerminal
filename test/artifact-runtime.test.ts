import { expect, test } from "bun:test";
import {
  advanceArtifactRoomRound,
  advanceArtifactOwnerTurn,
  artifactOwnerTurn,
  artifactRuleAvailable,
  beginArtifactEvent,
  dispatchArtifactEvent,
  prepareArtifactOffense,
  reserveArtifactActivation,
} from "../src/engine/artifactRuntime";
import { Game } from "../src/engine/game";
import { migrateGameState } from "../src/engine/migration";
import { queueAction, startCombat } from "../src/engine/combat";
import { grantArtifactShield } from "../src/engine/artifactEffects";
import { recomputeCharacterStats } from "../src/engine/party";
import { BALANCE } from "../src/data/balanceConfig";
import { getSkill } from "../src/data/classes";
import { ARTIFACTS, formatArtifactEffect, getArtifactAtGrade, getArtifact } from "../src/data/artifacts";
import { isSaveMonstersValid } from "../src/engine/save";
import { artifactFixtures, spawnInto, pinData } from "./helpers";
import { resolveSkillEffect } from "../src/engine/resolver";

pinData(
  [getArtifact("small-mana-gem"), { rules: { 0: { limit: { turns: 2 }, operations: { 0: { percent: 25 } } } } }],
  [getArtifact("stone-of-endurance"), { rules: { 0: { conditions: { 1: { turns: 2 } } } } }],
  [getArtifact("pendant-of-calm"), { rules: { 0: { conditions: { 0: { threshold: 70 } }, operations: { 0: { amount: 5 } } } } }],
  [getArtifact("torn-ritual-page"), { rules: { 0: { operations: { 0: { percentPerTurn: 2 } } } } }],
  [getArtifact("worn-chalk-stub"), { rules: { 0: { operations: { 0: { cooldownTurns: 1, expiresAfterRounds: 1, outputPercent: 20 } } } } }],
  [getArtifact("threshold-salt-pouch"), { rules: { 0: { operations: { 0: { percent: 15 } } } } }],
  [getArtifact("hourkeepers-eye"), { upgradeProfile: { rules: { "after-turn-opening": { percent: 31.25 } } } }],
  [BALANCE.artifacts, { damageBonusCapPercent: 100, shieldCeilingBaseHpPercent: 30 }],
);

const PARTY = ["knight", "mage", "rogue", "acolyte"];

test("Hourkeeper's Eye stores the equipped grade's exposure on the victim", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  const striker = game.state.party[1]!;
  owner.equippedArtifacts = artifactFixtures("hourkeepers-eye");
  owner.equippedArtifacts[0]!.grade = 1;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000;
  enemy.defense = 0;
  dispatchArtifactEvent(game.state, { kind: "directActionResolved", ownerId: owner.id, token: beginArtifactEvent(game.state),
    mpPaid: 0, magic: false, basic: true, killed: false, hpLost: 10, affected: [enemy.id], enemies: [enemy], enemiesAlreadyActing: new Set([enemy.id]),
  });
  expect(enemy.activeStatusEffects[0]).toMatchObject({ statusEffectId: "hourkeepers-opening", artifactDirectExposurePercent: 31.25 });
  const loadedEnemy = JSON.parse(JSON.stringify(enemy)) as typeof enemy;
  expect(isSaveMonstersValid([loadedEnemy])).toBe(true);
  const effect = { kind: "damage", amount: 100, offenseMultiplierPercent: 0 } as const;
  resolveSkillEffect(effect, striker, loadedEnemy, { log: [], effectSource: { kind: "basicAttack", actorId: striker.id } });
  expect(loadedEnemy.hp).toBe(869);
  resolveSkillEffect(effect, striker, loadedEnemy, { log: [], artifactDirectDamageBonusPercent: 90,
    effectSource: { kind: "basicAttack", actorId: striker.id } });
  expect(loadedEnemy.hp).toBe(669);
  resolveSkillEffect(effect, striker, loadedEnemy, { log: [],
    effectSource: { kind: "artifact", actorId: striker.id, artifactInstanceId: "terminal-strike" } });
  expect(loadedEnemy.hp).toBe(569);
  expect(formatArtifactEffect(getArtifactAtGrade("hourkeepers-eye", 1))).toContain("31.25%");
  loadedEnemy.activeStatusEffects[0]!.artifactDirectExposurePercent = 101;
  expect(isSaveMonstersValid([loadedEnemy])).toBe(false);
});

test.each(ARTIFACTS)("$name preserves each authored limiter on duplicate event delivery and reload", (artifact) => {
  const original = new Game(1, PARTY).state;
  for (const { key, limit } of artifact.rules ?? []) {
    const ownerId = original.party[0]!.id;
    const rule = { ownerId, artifactId: artifact.id, ruleKey: key, limit };
    const token = beginArtifactEvent(original);
    expect(reserveArtifactActivation(original, rule, token)).toBe(true);
    expect(reserveArtifactActivation(original, rule, token)).toBe(false);
    const loaded = migrateGameState(JSON.parse(JSON.stringify(original)));
    if (limit.kind === "continuous") {
      expect(artifactRuleAvailable(loaded, rule)).toBe(true);
      const nextEvent = beginArtifactEvent(loaded);
      expect(reserveArtifactActivation(loaded, rule, nextEvent)).toBe(true);
      expect(reserveArtifactActivation(loaded, rule, nextEvent)).toBe(false);
    } else if (limit.kind === "room") {
      if (limit.oncePerRound) expect(reserveArtifactActivation(loaded, rule, beginArtifactEvent(loaded))).toBe(false);
      for (let use = 1; use < limit.uses; use++) {
        advanceArtifactRoomRound(loaded);
        expect(reserveArtifactActivation(loaded, rule, beginArtifactEvent(loaded))).toBe(true);
      }
      advanceArtifactRoomRound(loaded);
      expect(artifactRuleAvailable(loaded, rule)).toBe(false);
    } else if (limit.kind === "ownerTurn") {
      for (let elapsed = 0; elapsed < limit.turns; elapsed++) {
        expect(artifactRuleAvailable(loaded, rule)).toBe(false);
        advanceArtifactOwnerTurn(loaded, ownerId);
      }
      expect(artifactRuleAvailable(loaded, rule)).toBe(true);
    } else expect(artifactRuleAvailable(loaded, rule)).toBe(true);
  }
});

test.each([1, 2, 3] as const)("a room limit of %i survives reload and room revisits", (uses) => {
  const state = new Game(1, PARTY).state;
  const originalRoom = state.currentRoomId;
  const rule = { ownerId: "p1", artifactId: "iron-gauntlet", ruleKey: "ward", limit: { kind: "room", uses } } as const;
  for (let expected = 0; expected < uses; expected++) {
    const token = beginArtifactEvent(state);
    expect(reserveArtifactActivation(state, rule, token)).toBe(true);
    expect(reserveArtifactActivation(state, rule, token)).toBe(false);
  }
  const resumed = migrateGameState(JSON.parse(JSON.stringify(state)));
  advanceArtifactRoomRound(resumed);
  expect(artifactRuleAvailable(resumed, rule)).toBe(false);
  resumed.currentRoomId = "other-room";
  expect(artifactRuleAvailable(resumed, rule)).toBe(true);
  resumed.currentRoomId = originalRoom;
  expect(artifactRuleAvailable(resumed, rule)).toBe(false);
  resumed.floor.depth++;
  expect(artifactRuleAvailable(resumed, rule)).toBe(true);
});

test.each([1, 2, 3, 4] as const)("a cooldown of %i waits for the owner's scheduled turns", (turns) => {
  const state = new Game(1, PARTY).state;
  const rule = { ownerId: "p1", artifactId: "iron-gauntlet", ruleKey: "ward", limit: { kind: "ownerTurn", turns } } as const;
  advanceArtifactOwnerTurn(state, "p1");
  expect(artifactOwnerTurn(state, "p1")).toBe(1);
  expect(reserveArtifactActivation(state, rule, beginArtifactEvent(state))).toBe(true);
  advanceArtifactOwnerTurn(state, "p2");
  expect(artifactRuleAvailable(state, rule)).toBe(false);
  for (let elapsed = 1; elapsed <= turns; elapsed++) {
    advanceArtifactOwnerTurn(state, "p1");
    expect(artifactRuleAvailable(state, rule)).toBe(elapsed === turns);
  }
  expect(reserveArtifactActivation(state, rule, beginArtifactEvent(state))).toBe(true);
});

test("a team rule shares uses and a round cap across owners, duplicate gear and fights", () => {
  const state = new Game(1, PARTY).state;
  const rule = { ownerId: "p1", scope: "team", artifactId: "iron-gauntlet", ruleKey: "ward",
    limit: { kind: "room", uses: 2, oncePerRound: true } } as const;
  const secondOwner = { ...rule, ownerId: "p2" };
  advanceArtifactRoomRound(state);
  expect(reserveArtifactActivation(state, rule, beginArtifactEvent(state))).toBe(true);
  expect(reserveArtifactActivation(state, secondOwner, beginArtifactEvent(state))).toBe(false);
  advanceArtifactRoomRound(state);
  expect(reserveArtifactActivation(state, secondOwner, beginArtifactEvent(state))).toBe(true);
  advanceArtifactRoomRound(state);
  expect(artifactRuleAvailable(state, rule)).toBe(false);
});

test("normal game resolution counts a scheduled turn lost to stun", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  const combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
  game.state.combat = combat;
  owner.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 1 });
  queueAction(combat, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: enemy.id }], game.ctx);
  game.resolve();
  expect(combat.log.some((entry) => entry.text.includes("stunned"))).toBe(true);
  expect(artifactOwnerTurn(game.state, owner.id)).toBe(1);
});

test("Pendant of Calm uses a strict Fear threshold and shares a room limit across duplicate copies", () => {
  const state = new Game(1, PARTY).state;
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("pendant-of-calm", "pendant-of-calm");
  const roundEnded = () => dispatchArtifactEvent(state, { kind: "roundEnded", token: beginArtifactEvent(state) });
  advanceArtifactRoomRound(state);
  owner.survival.fear = 70;
  expect(roundEnded()).toEqual([]);
  for (let used = 0; used < 2; used++) {
    owner.survival.fear = 70.1;
    expect(roundEnded()).toEqual([owner]);
    expect(owner.survival.fear).toBe(65.1);
    advanceArtifactRoomRound(state);
  }
  owner.survival.fear = 90;
  expect(roundEnded()).toEqual([]);
  expect(owner.survival.fear).toBe(90);
});

test("Stone of Endurance is locked on the first owner turn and heals after a later turn lost to stun", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000;
  owner.equippedArtifacts = artifactFixtures("stone-of-endurance");
  owner.hp = Math.floor(owner.maxHp * 0.6) + 1;
  const aboveThreshold = owner.hp;
  dispatchArtifactEvent(game.state, { kind: "ownerTurnEnded", ownerId: owner.id, token: beginArtifactEvent(game.state) });
  expect(owner.hp).toBe(aboveThreshold);
  owner.hp = Math.floor(owner.maxHp / 2);
  owner.speed = 1000;
  game.state.combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
  owner.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 1 });
  queueAction(game.state.combat, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: enemy.id }], game.ctx);
  game.resolve();
  expect(game.state.combat.log.some((entry) => entry.kind === "heal" && entry.text.includes(owner.name))).toBe(false);
  owner.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 1 });
  queueAction(game.state.combat, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: enemy.id }], game.ctx);
  game.resolve();
  const stun = game.state.combat.log.findIndex((entry) => entry.text.includes("stunned"));
  const heal = game.state.combat.log.findIndex((entry, index) => index > stun && entry.kind === "heal" && entry.text.includes(owner.name));
  expect(stun).toBeGreaterThanOrEqual(0);
  expect(heal).toBeGreaterThan(stun);
});

test("Small Mana Gem uses the real paid MP, respects the refund cap, and does not consume cooldown at zero recovery", () => {
  const state = new Game(1, PARTY).state;
  const owner = state.party[1]!;
  owner.equippedArtifacts = artifactFixtures("small-mana-gem", "small-mana-gem");
  advanceArtifactOwnerTurn(state, owner.id);
  const executed = (mpPaid: number) => dispatchArtifactEvent(state, {
    kind: "paidSkillExecuted", ownerId: owner.id, mpPaid, token: beginArtifactEvent(state),
  });
  owner.mp = 0;
  expect(executed(1)).toEqual([]);
  expect(executed(0)).toEqual([]);
  expect(executed(11)).toEqual([owner]);
  expect(owner.mp).toBe(3);
  expect(executed(11)).toEqual([]);
  advanceArtifactOwnerTurn(state, owner.id);
  expect(executed(11)).toEqual([]);
  advanceArtifactOwnerTurn(state, owner.id);
  expect(executed(11)).toEqual([owner]);
  expect(owner.mp).toBe(6);
});

test.each([false, true])("Ring of Focus ignores shield-only damage (shielded: %s)", (shielded) => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000;
  owner.equippedArtifacts = artifactFixtures("ring-of-focus");
  owner.mp = 0;
  owner.speed = 1000;
  const combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
  game.state.combat = combat;
  if (shielded) grantArtifactShield(enemy, { artifactInstanceId: "test-shield", amount: 300 }, enemy.maxHp);
  const before = enemy.hp;
  queueAction(combat, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: enemy.id }], game.ctx);
  game.resolve();
  const basicMp = Math.max(1, Math.round(owner.maxMp * BALANCE.combat.basicAttackMpPercent / 100));
  if (shielded) {
    expect(enemy.hp).toBe(before);
    expect(owner.mp).toBe(basicMp);
  } else {
    expect(enemy.hp).toBeLessThan(before);
    expect(owner.mp).toBeGreaterThan(basicMp);
  }
});

test("artifact healing excludes inert recipients including Half a Chalice and direct HP recovery", () => {
  const game = new Game(1, PARTY);
  const [owner, healed, inertAlly, otherAlly] = game.state.party;
  owner!.equippedArtifacts = artifactFixtures("half-a-chalice", "charm-of-life");
  healed!.hp = Math.floor(healed!.maxHp * 0.6);
  inertAlly!.hp = 1;
  inertAlly!.activeStatusEffects.push({ statusEffectId: "reassembly", turnsRemaining: 2, durationTurns: 2 });
  otherAlly!.hp = Math.floor(otherAlly!.maxHp * 0.8);
  const inertBefore = inertAlly!.hp;
  const otherBefore = otherAlly!.hp;
  dispatchArtifactEvent(game.state, {
    kind: "skillHealed",
    token: beginArtifactEvent(game.state),
    ownerId: owner!.id,
    ordinary: true,
    recipients: [{ targetId: healed!.id, effectiveHp: 20, effectiveNoncriticalHp: 20, preHealHpShare: 0.6 }],
  });
  expect(inertAlly!.hp).toBe(inertBefore);
  expect(otherAlly!.hp).toBeGreaterThan(otherBefore);

  owner!.hp = 1;
  owner!.activeStatusEffects.push({ statusEffectId: "reassembly", turnsRemaining: 2, durationTurns: 2 });
  dispatchArtifactEvent(game.state, {
    kind: "roomStarted",
    token: beginArtifactEvent(game.state),
    ownerId: owner!.id,
  });
  expect(owner!.hp).toBe(1);
});

test("Surgeon's Hook extends tracked Bleeding stackRemainingTurns so the extension survives ticking", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("surgeons-hook");
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000;
  enemy.activeStatusEffects.push({
    statusEffectId: "bleeding",
    stacks: 1,
    turnsRemaining: 2,
    durationTurns: 2,
    stackRemainingTurns: [2],
  });
  dispatchArtifactEvent(game.state, {
    kind: "directActionResolved",
    token: beginArtifactEvent(game.state),
    ownerId: owner.id,
    enemies: [enemy],
    affected: [enemy.id],
    basic: true,
    ultimate: false,
    magic: false,
    hpLost: 10,
    mpPaid: 0,
    killed: false,
  });
  const bleed = enemy.activeStatusEffects.find((s) => s.statusEffectId === "bleeding")!;
  expect(bleed.turnsRemaining).toBe(3);
  expect(bleed.stackRemainingTurns).toEqual([3]);
});

test("cleanse artifacts refund the caster and shield the party from the bearer's max HP", () => {
  const state = new Game(1, PARTY).state;
  const [owner, target] = state.party;
  owner!.equippedArtifacts = artifactFixtures("torn-ritual-page", "threshold-salt-pouch");
  owner!.mp = 0;
  target!.cooldownsRemaining = { fireball: 3, "lightning-bolt": 1 };
  advanceArtifactOwnerTurn(state, owner!.id);
  dispatchArtifactEvent(state, { kind: "statusesCleansed", ownerId: owner!.id, ordinary: true, token: beginArtifactEvent(state),
    removed: [] });
  expect(owner!.mp).toBe(0);
  expect(target!.cooldownsRemaining.fireball).toBe(3);
  expect(state.party.every((member) => !member.artifactShields?.length)).toBe(true);
  dispatchArtifactEvent(state, { kind: "statusesCleansed", ownerId: owner!.id, ordinary: true, token: beginArtifactEvent(state),
    removed: [{ targetId: target!.id, statusEffectId: "poisoned", remainingTurns: 3 }] });
  expect(owner!.mp).toBe(2);
  expect(target!.cooldownsRemaining).toEqual({ fireball: 3, "lightning-bolt": 1 });
  expect(state.party.every((member) => (member.artifactShields?.[0]?.amount ?? 0) > 0)).toBe(true);
  expect(target!.artifactShields?.[0]?.amount).toBe(Math.round(owner!.maxHp * 0.15));
});

test("a regular Purify action consumes the cleanse rules after removing a status", () => {
  const game = new Game(1, PARTY);
  const [_, target, , caster] = game.state.party;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000;
  caster!.level = 10;
  caster!.unlockedSkillIds.push("purify");
  caster!.equippedArtifacts = artifactFixtures("torn-ritual-page", "threshold-salt-pouch");
  recomputeCharacterStats(caster!, game.state.satiety, game.state.boon);
  caster!.speed = 1000;
  target!.activeStatusEffects.push({ statusEffectId: "poisoned", turnsRemaining: 4 });
  const combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
  game.state.combat = combat;
  target!.cooldownsRemaining = { fireball: 3, "lightning-bolt": 1 };
  const mp = caster!.mp;
  expect(queueAction(combat, { kind: "character", id: caster!.id }, "purify", [{ kind: "character", id: target!.id }], game.ctx)).toBeNull();
  game.resolve();
  expect(target!.activeStatusEffects.some((status) => status.statusEffectId === "poisoned")).toBe(false);
  expect(caster!.mp).toBeGreaterThan(mp - getSkill("purify").ranks![0]!.mpCost!);
  expect(target!.cooldownsRemaining).toEqual({ fireball: 2, "lightning-bolt": 0 });
  expect(combat.log.some((entry) => entry.text.includes("shield HP"))).toBe(true);
});

test("Worn Chalk Stub shortens the healed ally's longest cooldown and boosts that skill only next round", () => {
  const game = new Game(1, PARTY);
  const [healer, ally] = game.state.party;
  healer!.equippedArtifacts = artifactFixtures("worn-chalk-stub");
  ally!.cooldownsRemaining = { fireball: 3, "lightning-bolt": 1 };
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  advanceArtifactRoomRound(game.state);
  dispatchArtifactEvent(game.state, { kind: "skillHealed", ownerId: healer!.id, ordinary: true,
    recipients: [{ targetId: ally!.id, effectiveHp: 10, effectiveNoncriticalHp: 10 }], token: beginArtifactEvent(game.state) });
  expect(ally!.cooldownsRemaining).toEqual({ fireball: 2, "lightning-bolt": 1 });
  const cast = (skillId: string) => prepareArtifactOffense(game.state, ally!, new Set(), beginArtifactEvent(game.state),
    { basic: false, magic: true, damaging: true, healing: false, mpPaid: 1, skillId });
  expect(cast("fireball")?.modifierFor(enemy).bonus ?? 0).toBe(0);
  advanceArtifactRoomRound(game.state);
  expect(cast("lightning-bolt")?.modifierFor(enemy).bonus ?? 0).toBe(0);
  expect(cast("fireball")?.modifierFor(enemy).bonus).toBe(20);
  expect(cast("fireball")?.modifierFor(enemy).bonus ?? 0).toBe(0);
});

test("Worn Chalk Stub's unused output boost expires after the next round", () => {
  const game = new Game(1, PARTY);
  const [healer, ally] = game.state.party;
  healer!.equippedArtifacts = artifactFixtures("worn-chalk-stub");
  ally!.cooldownsRemaining = { fireball: 3 };
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  advanceArtifactRoomRound(game.state);
  dispatchArtifactEvent(game.state, { kind: "skillHealed", ownerId: healer!.id, ordinary: true,
    recipients: [{ targetId: ally!.id, effectiveHp: 10, effectiveNoncriticalHp: 10 }], token: beginArtifactEvent(game.state) });
  advanceArtifactRoomRound(game.state);
  advanceArtifactRoomRound(game.state);
  const offense = prepareArtifactOffense(game.state, ally!, new Set(), beginArtifactEvent(game.state),
    { basic: false, magic: true, damaging: true, healing: false, mpPaid: 1, skillId: "fireball" });
  expect(offense?.modifierFor(enemy).bonus ?? 0).toBe(0);
});
