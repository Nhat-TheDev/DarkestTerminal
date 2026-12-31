import { expect, test } from "bun:test";
import { getClass } from "../src/data/classes";
import { spawnMonster } from "../src/data/monsters";
import { absorbArtifactShield, artifactWearerDirectDamageBonus, grantArtifactShield, totalArtifactShield } from "../src/engine/artifactEffects";
import { createArtifactInstance } from "../src/engine/artifactInstances";
import {
  advanceArtifactOwnerTurn, advanceArtifactRoomRound, applyArtifactFearGain, artifactFearFrozen, artifactRoomCompletionDrain, beginArtifactEvent, dispatchArtifactEvent,
  expirePreparedArtifacts, initializeArtifactRoom, prepareArtifactOffense, previewArtifactPayment,
} from "../src/engine/artifactRuntime";
import { Game } from "../src/engine/game";
import { characterBaseStats, recomputeAllPartyStats } from "../src/engine/party";
import { applyStatusEffectToActor, tickDotEffects } from "../src/engine/resolver";
import { adjustFaith, adjustFear } from "../src/engine/survival";
import type { ArtifactAttackProfile, ArtifactEvent, ArtifactEventToken, Character } from "../src/types";
import { getArtifact } from "../src/data/artifacts";
import { pinData, withAbility } from "./helpers";

pinData(
  [getArtifact("sharp-claw"), { rules: { 0: { operations: { 0: { chanceByExistingStacks: { 1: 90 }, turns: 2 } } }, 1: { limit: { turns: 3 } } }, upgradeProfile: { rules: { "bleeding-bonus": { percent: 12.5 } } } }],
  [getArtifact("warriors-necklace"), { rules: { 0: { conditions: { 0: { turns: 2 } }, operations: { 0: { turns: 2 } } } }, upgradeProfile: { rules: { "injury-answer": { attackPercent: 30, flatDamage: 12 } } } }],
  [getArtifact("arcane-core"), { rules: { 0: { limit: { turns: 3 } } }, upgradeProfile: { rules: { "kill-refund": { percent: 13 } } } }],
  [getArtifact("spiked-cloak"), { rules: { 0: { operations: { 0: { statusTurns: 2 } } } }, upgradeProfile: { rules: { "spike-reflection": { percent: 60 } } } }],
  [getArtifact("serpent-ring"), { upgradeProfile: { rules: { "poison-bonus": { percent: 30 } } } }],
  [getArtifact("reapers-covenant"), { rules: { 0: { operations: { 0: { maxPercent: 10, percent: 12 } } } } }],
  [getArtifact("eternal-scholars-tome"), { rules: { 0: { operations: { 0: { turns: 1 } } } }, upgradeProfile: { rules: { "paid-mp-transfer": { teamMpPercent: 2.5, wearerMpPercent: 3.75 } } } }],
  [getArtifact("unstable-core"), { rules: { 0: { operations: { 0: { damageBonus: 40 } } }, 1: { operations: { 0: { totalDamageBonusPercent: 80 } } } }, skillCostIncreasePercent: 25 }],
  [getArtifact("heavy-guilt"), { rules: { 0: { conditions: { 1: { threshold: 80 } } } } }],
  [getArtifact("bundle-of-undelivered-letters"), { partyFaithLossReductionPercent: 20, rules: { 0: { operations: { 0: { turns: 1 } } } }, upgradeProfile: { rules: { "share-composure": { maxPercent: 70 } } } }],
  [getArtifact("snapped-ritual-blade"), { upgradeProfile: { rules: { "marked-strike": { percent: 50 } } } }],
  [getArtifact("torn-lock-plate"), { rules: { 0: { operations: { 0: { basePercent: 1 } } } }, upgradeProfile: { rules: { "follow-cleanse": { growthPercent: 22.5 } } } }],
  [getArtifact("worn-chalk-stub"), { rules: { 0: { operations: { 0: { cooldownTurns: 1, expiresAfterRounds: 1, outputPercent: 20 } } } } }],
  [getArtifact("cracked-scrying-glass"), { rules: { 0: { operations: { 0: { percent: 35 } } } } }],
  [getArtifact("knotted-red-thread"), { rules: { 0: { limit: { turns: 3 } } } }],
  [getArtifact("pallbearers-chain"), { rules: { 0: { operations: { 0: { percent: 12 } } } } }],
  [getArtifact("dead-kings-standard"), { rules: { 0: { operations: { 0: { percent: 20, turns: 1 } } } } }],
  [getArtifact("executioners-whetstone"), { upgradeProfile: { rules: { "killing-cooldown": { maxPercent: 54, percent: 36 } } } }],
  [getArtifact("oathkeepers-buckle"), { rules: { 0: { operations: { 0: { durationTurns: 2, percent: 20 } } } } }],
  [getArtifact("clock-without-hands"), { rules: { 0: { operations: { 0: { percent: 30, turns: 2 } } } } }],
  [getArtifact("red-glass-ampoule"), { upgradeProfile: { rules: { "finishing-bleed": { percent: 55, stacksToConsume: 2 } } } }],
  [getArtifact("vessel-of-the-black-tide"), { rules: { 0: { operations: { 0: { turns: 2 } } } } }],
  [getArtifact("ember-wick"), { rules: { 0: { operations: { 0: { faithCost: 1, refundFaith: 2, turns: 2 } } } }, upgradeProfile: { rules: { "holy-burning": { wearerDamageBonusPercent: 30 } } } }],
  [getClass("knight"), { baseAttack: 12 }],
);

type EventInput = ArtifactEvent extends infer Event
  ? Event extends { token: ArtifactEventToken } ? Omit<Event, "token"> : never
  : never;

const party = ["knight", "mage", "rogue", "acolyte"];
const [, fireball, lightningBolt, firePillar] = getClass("mage").skills;
const basic = getClass("knight").skills[0]!;

function setup() {
  const game = new Game(42, party);
  const { state } = game;
  delete state.artifactRuntime;
  const [knight, mage, rogue, acolyte] = state.party as [Character, Character, Character, Character];
  function equip(owner: Character, artifactId: string, grade: 0 | 1 = 0) {
    const instance = { ...createArtifactInstance(state, artifactId), grade };
    owner.equippedArtifacts.push(instance);
    recomputeAllPartyStats(state);
    return instance;
  }
  function emit(event: EventInput, token = beginArtifactEvent(state)) {
    dispatchArtifactEvent(state, { ...event, token }, []);
  }
  function offense(owner: Character, profile: Partial<ArtifactAttackProfile> = {}, token = beginArtifactEvent(state)) {
    return prepareArtifactOffense(state, owner, new Set(), token, {
      basic: false, magic: false, mpPaid: 0, damaging: true, healing: false, ...profile,
    });
  }
  return { game, state, knight, mage, rogue, acolyte, equip, emit, offense };
}

function enemy() {
  const target = spawnMonster("goblin", 1);
  target.hp = target.maxHp = 1_000;
  target.defense = 0;
  return target;
}

test("Sharp Claw rolls Bleeding by stack count and starts its three-turn cooldown on the bonus hit", () => {
  const { state, knight, equip, offense, emit } = setup();
  equip(knight, "sharp-claw", 1);
  const target = enemy();
  const profile = { skillId: basic.id, basic: true };
  const attack = (draw: () => number) => emit({
    kind: "directActionResolved", ownerId: knight.id, basic: true, mpPaid: 0, magic: false, killed: false,
    hpLost: 10, affected: [target.id], enemies: [target], draw,
  });

  expect(offense(knight, profile)?.modifierFor(target).bonus).toBe(0);
  attack(() => { throw new Error("zero stacks should apply Bleeding without rolling"); });
  const bleed = () => target.activeStatusEffects.find(({ statusEffectId }) => statusEffectId === "bleeding");
  expect(bleed()?.stackRemainingTurns).toEqual([2]);
  const bonus = offense(knight, profile)!;
  expect(bonus.modifierFor(target).bonus).toBe(12.5);
  bonus.recordHpDamage(target.id);
  attack(() => 0.91);
  expect(bleed()?.stacks).toBe(1);
  attack(() => 0.89);
  expect(bleed()?.stackRemainingTurns).toEqual([2, 2]);

  for (let turn = 1; turn <= 3; turn++) {
    advanceArtifactOwnerTurn(state, knight.id);
    expect(offense(knight, profile)?.modifierFor(target).bonus).toBe(turn === 3 ? 12.5 : 0);
  }
});

test("Warrior's Necklace requires a real hit, skips turn one, and consumes one base-Attack basic bonus", () => {
  const { state, knight, equip, offense, emit } = setup();
  equip(knight, "warriors-necklace", 1);
  const target = enemy();
  const profile = { skillId: basic.id, basic: true };
  const hit = () => emit({
    kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
    targets: [{ target: knight, hpLost: 1, shieldAbsorbed: 0 }],
  });
  advanceArtifactOwnerTurn(state, knight.id);
  hit();
  expect(offense(knight, profile)).toBeUndefined();
  advanceArtifactOwnerTurn(state, knight.id);
  expect(offense(knight, profile)).toBeUndefined();
  hit();
  knight.attack *= 3;
  expect(offense(knight, { basic: false })).toBeUndefined();
  const boosted = offense(knight, profile)!;
  expect(boosted.modifierFor(target).offensiveStatBonus).toBe(12 + Math.round(characterBaseStats(knight).attack * 0.3));
  boosted.recordHpDamage(target.id);
  expect(offense(knight, profile)).toBeUndefined();
  for (let turn = 0; turn < 4; turn++) advanceArtifactOwnerTurn(state, knight.id);
  expect(offense(knight, profile)).toBeUndefined();
  hit();
  expect(offense(knight, profile)?.modifierFor(target).offensiveStatBonus).toBeGreaterThan(0);
  for (let turn = 0; turn < 2; turn++) {
    advanceArtifactOwnerTurn(state, knight.id);
    expirePreparedArtifacts(state, knight.id);
  }
  expect(offense(knight, profile)).toBeUndefined();
  hit();
  expect(offense(knight, profile)).toBeUndefined();
  for (let turn = 0; turn < 2; turn++) advanceArtifactOwnerTurn(state, knight.id);
  hit();
  expect(offense(knight, profile)?.modifierFor(target).offensiveStatBonus).toBeGreaterThan(0);
});

test("Arcane Core refunds base max MP once for a multi-kill and also works on a basic kill", () => {
  const { state, knight, equip, emit } = setup();
  equip(knight, "arcane-core", 1);
  knight.mp = 0;
  const refund = Math.round(characterBaseStats(knight).maxMp * 0.13);
  const kills = (killedEnemyIds: string[]) => emit({
    kind: "directActionResolved", ownerId: knight.id, basic: true, mpPaid: 0, magic: false, killed: killedEnemyIds.length > 0,
    hpLost: 10, affected: killedEnemyIds, enemies: [], killedEnemyIds,
  });
  kills(["first", "second"]);
  expect(knight.mp).toBe(refund);
  for (let turn = 1; turn <= 3; turn++) {
    advanceArtifactOwnerTurn(state, knight.id);
    kills(["third"]);
    expect(knight.mp).toBe(refund * (turn === 3 ? 2 : 1));
  }
});

test("Cracked Scrying Glass covers every initially full-HP target reached by one AoE cast", () => {
  const { mage, equip, offense } = setup();
  equip(mage, "cracked-scrying-glass");
  const first = enemy(), second = enemy(), wounded = enemy();
  first.id = "first";
  second.id = "second";
  wounded.id = "wounded";
  wounded.hp--;
  const cast = offense(mage, { skillId: firePillar!.id, mpPaid: 20, magic: true })!;
  expect(cast.modifierFor(first).bonus).toBe(35);
  cast.recordHpDamage(first.id);
  expect(cast.modifierFor(second).bonus).toBe(35);
  expect(cast.modifierFor(wounded).bonus).toBe(0);
});

test("Snapped Ritual Blade rerolls only on its marked enemy's death and halves paid damage bonus against elites", () => {
  const { state, knight, equip, emit, offense } = setup();
  equip(knight, "snapped-ritual-blade", 1);
  const first = enemy(), elite = enemy();
  first.id = "first";
  elite.id = "elite";
  elite.tier = "elite";
  initializeArtifactRoom(state, [first, elite], () => 0);
  expect(offense(knight, { mpPaid: 0 })?.modifierFor(first).bonus).toBe(0);
  expect(offense(knight, { mpPaid: 20 })?.modifierFor(first).bonus).toBe(50);
  expect(offense(knight, { mpPaid: 20 })?.modifierFor(elite).bonus).toBe(0);
  first.hp = 0;
  emit({ kind: "enemyDied", enemy: first, enemies: [elite], artifactTerminalDeath: true, draw: () => 0 });
  expect(offense(knight, { mpPaid: 20 })?.modifierFor(elite).bonus).toBe(25);
});

test("Red Glass Ampoule +1 spends two Bleeding stacks only when the rolled hit finishes the bar", () => {
  const { knight, equip, offense } = setup();
  equip(knight, "red-glass-ampoule", 1);
  const target = enemy();
  target.hp = 100;
  const finish = (damage: number) => offense(knight)!.finishHit!(target, damage, (bonus) => damage + bonus, []);
  applyStatusEffectToActor(target, "bleeding", 3, { log: [] });
  expect(finish(70)).toBe(70);
  applyStatusEffectToActor(target, "bleeding", 2, { log: [] });
  expect(finish(100)).toBe(100);
  expect(target.activeStatusEffects[0]?.stacks).toBe(2);
  expect(finish(70)).toBe(125);
  expect(target.activeStatusEffects).toHaveLength(0);
});

test("Unstable Core's destructive cast uses 80% total Core damage and destroys exactly one instance", () => {
  const { state, mage, equip, offense } = setup();
  const destroyed = equip(mage, "unstable-core"), spare = equip(mage, "unstable-core");
  const skill = fireball!;
  const payment = previewArtifactPayment(state, mage, skill);
  expect(payment.mp).toBe(Math.ceil(skill.mpCost * 1.25));
  expect(payment.bonus).toBe(40);
  const token = beginArtifactEvent(state);
  payment.commit(token);
  mage.hp = 2;
  const cast = offense(mage, { skillId: skill.id, magic: true, mpPaid: payment.mp, draw: () => 0 }, token)!;
  expect(payment.bonus + cast.modifierFor(enemy()).bonus).toBe(80);
  expect(mage.equippedArtifacts).toContainEqual(destroyed);
  cast.finish([]);
  expect(mage.equippedArtifacts).toEqual([spare]);
  expect(mage.hp).toBe(1);
});

test("Unstable Core charges 25% on consecutive paid casts, including when the ordinary damage bonus is unavailable", () => {
  const { state, mage, equip, offense } = setup();
  equip(mage, "unstable-core");
  const skill = fireball!;
  const first = previewArtifactPayment(state, mage, skill);
  const firstToken = beginArtifactEvent(state);
  first.commit(firstToken);
  const firstCast = offense(mage, { skillId: skill.id, magic: true, mpPaid: first.mp, draw: () => 0.5 }, firstToken)!;
  expect(first.bonus + firstCast.modifierFor(enemy()).bonus).toBe(40);
  firstCast.finish([]);

  advanceArtifactOwnerTurn(state, mage.id);
  const second = previewArtifactPayment(state, mage, skill);
  expect(second.mp).toBe(Math.ceil(skill.mpCost * 1.25));
  expect(second.bonus).toBe(0);
  const secondToken = beginArtifactEvent(state);
  second.commit(secondToken);
  const secondCast = offense(mage, { skillId: skill.id, magic: true, mpPaid: second.mp, draw: () => 0 }, secondToken)!;
  expect(second.bonus + secondCast.modifierFor(enemy()).bonus).toBe(80);
  secondCast.finish([]);
  expect(mage.equippedArtifacts).toHaveLength(0);
});

test("Executioner's Whetstone remembers the killing skill, stacks once, then consumes on a different skill", () => {
  const { state, mage, equip, emit, offense } = setup();
  equip(mage, "executioners-whetstone", 1);
  const skillId = fireball!.id;
  advanceArtifactOwnerTurn(state, mage.id);
  emit({ kind: "skillKilled", ownerId: mage.id, skillId });
  advanceArtifactOwnerTurn(state, mage.id);
  offense(mage, { skillId: basic.id, basic: true });
  const token = beginArtifactEvent(state);
  expect(offense(mage, { skillId, magic: true }, token)?.modifierFor(enemy()).bonus).toBe(36);
  emit({ kind: "skillKilled", ownerId: mage.id, skillId }, token);
  advanceArtifactOwnerTurn(state, mage.id);
  expect(offense(mage, { skillId: lightningBolt!.id, magic: true })?.modifierFor(enemy()).bonus).toBe(0);
  expect(offense(mage, { skillId, magic: true })?.modifierFor(enemy()).bonus).toBe(0);
  advanceArtifactOwnerTurn(state, mage.id);
  emit({ kind: "skillKilled", ownerId: mage.id, skillId });
  advanceArtifactOwnerTurn(state, mage.id);
  const repeat = beginArtifactEvent(state);
  expect(offense(mage, { skillId, magic: true }, repeat)?.modifierFor(enemy()).bonus).toBe(36);
  emit({ kind: "skillKilled", ownerId: mage.id, skillId }, repeat);
  advanceArtifactOwnerTurn(state, mage.id);
  expect(offense(mage, { skillId, magic: true })?.modifierFor(enemy()).bonus).toBe(54);
});

test("Worn Chalk Stub shortens the longest regular cooldown and boosts only that skill in the next round", () => {
  const { state, mage, acolyte, equip, emit, offense } = setup();
  equip(acolyte, "worn-chalk-stub");
  mage.cooldownsRemaining = { [fireball!.id]: 3, [lightningBolt!.id]: 2, [getClass("mage").skills.at(-1)!.id]: 5 };
  advanceArtifactRoomRound(state);
  emit({ kind: "skillHealed", ownerId: acolyte.id, ordinary: true,
    recipients: [{ targetId: mage.id, effectiveHp: 10, effectiveNoncriticalHp: 10 }] });
  expect(mage.cooldownsRemaining[fireball!.id]).toBe(2);
  const cast = (skillId: string) => offense(mage, { skillId, magic: true })?.modifierFor(enemy()).bonus;
  expect(cast(fireball!.id)).toBe(0);
  advanceArtifactRoomRound(state);
  expect(cast(lightningBolt!.id)).toBe(0);
  const boosted = offense(mage, { skillId: fireball!.id, magic: true });
  expect(boosted?.modifierFor(enemy()).bonus).toBe(20);
  expect(boosted?.healingBonus).toBe(20);
  expect(boosted?.skillOutputBonus).toBe(20);
  expect(cast(fireball!.id)).toBe(0);
});

test("Heavy Guilt transfers all ally gains for up to three rounds and stops once its bearer exceeds 80", () => {
  const { state, knight, mage, rogue, equip } = setup();
  equip(knight, "heavy-guilt");
  for (const member of state.party) member.survival.fear = 0;
  for (let round = 1; round <= 4; round++) {
    advanceArtifactRoomRound(state);
    for (const ally of [mage, rogue]) {
      applyArtifactFearGain(state, ally, 4, true, []);
      applyArtifactFearGain(state, ally, 3, false, []);
    }
  }
  expect([knight.survival.fear, mage.survival.fear, rogue.survival.fear]).toEqual([42, 7, 7]);

  const fresh = setup();
  fresh.equip(fresh.knight, "heavy-guilt");
  fresh.knight.survival.fear = 80;
  fresh.mage.survival.fear = 0;
  advanceArtifactRoomRound(fresh.state);
  applyArtifactFearGain(fresh.state, fresh.mage, 5, true, []);
  applyArtifactFearGain(fresh.state, fresh.mage, 5, true, []);
  expect([fresh.knight.survival.fear, fresh.mage.survival.fear]).toEqual([85, 5]);
});

test("Holy Burn costs exactly one Faith despite Letters and refunds once on a terminal death", () => {
  const { state, mage, rogue, equip, emit } = setup();
  equip(mage, "ember-wick", 1);
  equip(rogue, "bundle-of-undelivered-letters");
  state.faith = 10;
  const target = enemy();
  const cast = (targets = [target]) => emit({
    kind: "ownSkillExecuted", ownerId: mage.id, skillId: fireball!.id, mpPaid: 0,
    targets: [], targetedEnemies: targets, skillTargetType: "singleEnemy", draw: () => 0.99,
  });
  cast();
  expect(state.faith).toBe(9);
  expect(target.activeStatusEffects.find(({ statusEffectId }) => statusEffectId === "holy-burn")?.turnsRemaining).toBe(2);
  expect(artifactWearerDirectDamageBonus(mage, target)).toBe(30);
  expect(artifactWearerDirectDamageBonus(rogue, target)).toBe(0);
  advanceArtifactOwnerTurn(state, mage.id);
  advanceArtifactOwnerTurn(state, mage.id);
  cast();
  expect(state.faith).toBe(9);
  mage.isAlive = false;
  target.hp = 1;
  tickDotEffects(target, { log: [] });
  expect(target.artifactTerminalDeath).toBe(true);
  emit({ kind: "enemyDied", enemy: target, enemies: [], deathBy: "dot", artifactTerminalDeath: true });
  emit({ kind: "enemyDied", enemy: target, enemies: [], deathBy: "dot", artifactTerminalDeath: true });
  expect(state.faith).toBe(11);
});

test("Tome seals living non-boss targets from the same own skill and refunds based on each member's base MP", () => {
  const { state, mage, knight, rogue, acolyte, equip, emit } = setup();
  equip(mage, "eternal-scholars-tome", 1);
  for (const member of state.party) {
    member.level = 30;
    member.mp = 0;
  }
  recomputeAllPartyStats(state);
  mage.maxMp += 500;
  const first = enemy(), second = enemy(), boss = enemy();
  boss.tier = "boss";
  emit({ kind: "ownSkillExecuted", ownerId: mage.id, skillId: getClass("mage").skills[0]!.id, mpPaid: 0,
    targets: [first], skillTargetType: "singleEnemy", draw: () => 0 });
  expect(first.activeStatusEffects).toHaveLength(0);
  emit({ kind: "ownSkillExecuted", ownerId: mage.id, skillId: firePillar!.id, mpPaid: 0,
    targets: [first, second, boss], skillTargetType: "allEnemies", draw: () => 0 });
  for (const target of [first, second]) {
    expect(target.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "artifact-skill-seal", turnsRemaining: 1 }));
  }
  expect(boss.activeStatusEffects).toHaveLength(0);
  for (const ally of [knight, rogue, acolyte]) expect(ally.mp).toBe(2 * Math.round(characterBaseStats(ally).maxMp * 0.025));
  expect(mage.mp).toBe(2 * Math.round(characterBaseStats(mage).maxMp * 0.0375));
});

test("Torn Lock-Plate grows from the unrounded initial shield and cannot be repaired by Vigil Cloth", () => {
  const { game, state, knight, equip, emit } = setup();
  const plate = equip(knight, "torn-lock-plate", 1);
  equip(knight, "vigil-cloth");
  knight.maxHp = 225;
  const hit = (hpLost: number, shieldAbsorbed = 0, broken = false) => emit({
    kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
    targets: [{ target: knight, hpLost, shieldAbsorbed, brokenArtifactShieldInstanceIds: broken ? [plate.instanceId] : undefined }],
  });
  hit(5);
  expect(totalArtifactShield(knight)).toBe(2);
  expect(absorbArtifactShield(knight, 1)).toBe(1);
  hit(0, 1);
  expect(totalArtifactShield(knight)).toBe(1);
  for (let breaks = 1; breaks <= 4; breaks++) {
    const absorbed = absorbArtifactShield(knight, 50);
    hit(50 - absorbed, absorbed, true);
    expect(totalArtifactShield(knight)).toBe(Math.round(2.25 * 1.225 ** breaks));
  }
  state.currentRoomId = state.floor.rooms.find(({ id }) => id !== state.currentRoomId)!.id;
  initializeArtifactRoom(game.state, [], () => 0);
  expect(totalArtifactShield(knight)).toBe(0);
  hit(1);
  expect(totalArtifactShield(knight)).toBe(2);
});

test("Vigil Cloth restores partial HP shield durability and original duration", () => {
  const { knight, equip, emit } = setup();
  equip(knight, "vigil-cloth");
  const baseHp = characterBaseStats(knight).maxHp;
  grantArtifactShield(knight, { artifactInstanceId: "ordinary-shield", amount: 10, turnsRemaining: 1, originalTurnsRemaining: 3 }, baseHp);
  absorbArtifactShield(knight, 4);
  emit({ kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
    targets: [{ target: knight, hpLost: 0, shieldAbsorbed: 4 }] });
  expect(knight.artifactShields?.[0]).toMatchObject({ amount: 10, turnsRemaining: 3 });
});

test("Phantom Step's forced dodge retaliates only against the actual attacker on the next wearer turn", () => {
  const { state, knight, equip, emit, offense } = setup();
  equip(knight, "phantom-step");
  const attacker = enemy(), other = enemy();
  attacker.id = "attacker";
  other.id = "other";
  const event = { kind: "evadableHit" as const, ownerId: knight.id, evaded: false, attacker, token: beginArtifactEvent(state) };
  dispatchArtifactEvent(state, event, []);
  expect(event.evaded).toBe(true);
  expect(attacker.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "phantom-mark" }));
  expect(offense(knight)).toBeUndefined();
  advanceArtifactOwnerTurn(state, knight.id);
  const wrong = offense(knight)!;
  wrong.modifierFor(other);
  wrong.recordHpDamage(other.id);
  wrong.finish([]);
  expect(other.hp).toBe(1_000);
  const right = offense(knight)!;
  right.modifierFor(attacker);
  right.recordHpDamage(attacker.id);
  right.finish([]);
  expect(attacker.hp).toBeLessThan(1_000);
  expirePreparedArtifacts(state, knight.id, [attacker]);
  expect(attacker.activeStatusEffects).toHaveLength(0);
});

test.each([0, 1] as const)("Sleepless Watch grade %i ends its Fear freeze at the specified wearer turn", (grade) => {
  const { state, knight, equip, emit } = setup();
  equip(knight, "sleepless-watch", grade);
  knight.survival.fear = 85;
  advanceArtifactRoomRound(state);
  advanceArtifactOwnerTurn(state, knight.id);
  const attempt = { kind: "fearLossRolled" as const, ownerId: knight.id, prevented: false, token: beginArtifactEvent(state) };
  dispatchArtifactEvent(state, attempt, []);
  expect(attempt.prevented).toBe(true);
  expect(applyArtifactFearGain(state, knight, 6, true, [])).toBe(0);
  expect(adjustFear(knight, -10)).toBe(-10);
  emit({ kind: "ownerTurnEnded", ownerId: knight.id });
  expect(artifactFearFrozen(state, knight)).toBe(grade === 1);
  advanceArtifactRoomRound(state);
  advanceArtifactOwnerTurn(state, knight.id);
  expect(artifactFearFrozen(state, knight)).toBe(grade === 1);
  emit({ kind: "ownerTurnEnded", ownerId: knight.id });
  expect(applyArtifactFearGain(state, knight, 6, true, [])).toBe(6);
});

test("Oathkeeper's Buckle samples immediate post-hit HP and does not react to a transferred hit", () => {
  const { knight, mage, equip, emit } = setup();
  equip(knight, "oathkeepers-buckle");
  mage.hp = Math.floor(mage.maxHp / 3);
  const hit = (transferred?: true) => emit({
    kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
    targets: [{ target: knight, highestAggro: true, hpLost: 40, hpAfter: 35, shieldAbsorbed: 0, transferred }],
  });
  hit(true);
  expect(totalArtifactShield(knight)).toBe(0);
  hit();
  expect(knight.artifactShields?.[0]).toMatchObject({ amount: 7, turnsRemaining: 2 });
  hit();
  expect(totalArtifactShield(knight)).toBe(7);
});

test("a shield-absorbed forced interception still heals the bearer and marks the hostile attacker", () => {
  const { state, knight, rogue, equip, emit } = setup();
  equip(knight, "pallbearers-chain");
  equip(knight, "dead-kings-standard");
  knight.hp -= 30;
  rogue.hp -= 30;
  const original = { bearer: knight.hp, ally: rogue.hp };
  const attacker = enemy();
  const interception = () => emit({
    kind: "hostileDamage", direct: true, attacker,
    targets: [{ target: knight, interceptedAlly: rogue, hpLost: 0, shieldAbsorbed: 10 }],
  });
  advanceArtifactOwnerTurn(state, knight.id);
  interception();
  expect(knight.hp).toBe(original.bearer + Math.round(characterBaseStats(knight).maxHp * 0.12));
  expect(rogue.hp).toBe(original.ally);
  expect(attacker.activeStatusEffects.find(({ statusEffectId }) => statusEffectId === "standard-mark"))
    .toMatchObject({ artifactDirectExposurePercent: 20 });
  expirePreparedArtifacts(state, knight.id, [attacker]);
  expect(attacker.activeStatusEffects).toHaveLength(1);
  advanceArtifactOwnerTurn(state, knight.id);
  expirePreparedArtifacts(state, knight.id, [attacker]);
  expect(attacker.activeStatusEffects).toHaveLength(0);
});

test("Knotted Red Thread cancels each debuff from one damage action and leaves other actions alone", () => {
  const { state, knight, equip } = setup();
  equip(knight, "knotted-red-thread");
  function cancels(attackId?: number) {
    const event = { kind: "harmfulStatusLanding" as const, ownerId: knight.id, canceled: false, attackId, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, event, []);
    return event.canceled;
  }
  expect(cancels()).toBe(false);
  expect(cancels(1)).toBe(true);
  expect(cancels(1)).toBe(true);
  expect(cancels(2)).toBe(false);
  for (let turn = 0; turn < 3; turn++) advanceArtifactOwnerTurn(state, knight.id);
  expect(cancels(3)).toBe(true);
});

test("Vessel applies self Poison before the first tick and preserves a higher temporary rank for its burst", () => {
  const { state, mage, equip, emit } = setup();
  equip(mage, "vessel-of-the-black-tide", 1);
  const target = enemy();
  initializeArtifactRoom(state, [target], () => 0);
  expect(mage.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "poisoned", turnsRemaining: 99 }));
  const before = mage.hp;
  tickDotEffects(mage, { log: [] });
  expect(mage.hp).toBeLessThan(before);
  applyStatusEffectToActor(mage, "poisoned-iii", 3, { log: [] });
  const ownerTurn = () => {
    advanceArtifactOwnerTurn(state, mage.id);
    emit({ kind: "ownerTurnStarted", ownerId: mage.id, enemies: [target] });
  };
  ownerTurn();
  expect(mage.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "poisoned-iii", turnsRemaining: 3 }));
  expect(target.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "poisoned-iii", turnsRemaining: 2 }));
  mage.activeStatusEffects = [];
  const remaining = target.hp;
  ownerTurn();
  expect(mage.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "poisoned" }));
  expect(target.hp).toBe(remaining);
});

test("Serpent Ring recognizes Magic Poison and applies one regular Poison II each owner turn", () => {
  const { state, mage, equip, emit, offense } = setup();
  equip(mage, "serpent-ring", 1);
  const first = enemy(), second = enemy();
  first.id = "first";
  second.id = "second";
  applyStatusEffectToActor(first, "magic-poison", 2, { log: [] });
  expect(offense(mage)?.modifierFor(first).bonus).toBe(30);
  expect(offense(mage)?.modifierFor(second).bonus).toBe(0);
  for (const target of [first, second]) {
    advanceArtifactOwnerTurn(state, mage.id);
    emit({ kind: "ownerTurnStarted", ownerId: mage.id, enemies: [first, second], chooseEnemy: () => target });
    expect(target.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "poisoned-ii" }));
  }
});

test("Spiked Cloak retaliation uses base Attack instead of received damage and adds two turns of Bleeding", () => {
  function retaliate(hpLost: number) {
    const { knight, equip, emit } = setup();
    equip(knight, "spiked-cloak", 1);
    knight.attack *= 3;
    const attacker = enemy();
    emit({ kind: "hostileDamage", direct: true, attacker, enemies: [attacker],
      targets: [{ target: knight, hpLost, shieldAbsorbed: 0 }] });
    expect(attacker.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "bleeding", turnsRemaining: 2 }));
    return { hpLost: 1_000 - attacker.hp, baseDamage: Math.round(characterBaseStats(knight).attack * 0.6) };
  }
  const first = retaliate(1), second = retaliate(100);
  expect(first.hpLost).toBe(first.baseDamage);
  expect(second.hpLost).toBe(first.hpLost);
});

test("Bloodthirsty Blade spends the shortest Bleeding stack even if the wearer is at full health", () => {
  const { knight, equip, emit } = setup();
  equip(knight, "bloodthirsty-blade");
  knight.hp = knight.maxHp;
  const target = enemy();
  applyStatusEffectToActor(target, "bleeding", 4, { log: [] });
  applyStatusEffectToActor(target, "bleeding", 1, { log: [] });
  applyStatusEffectToActor(target, "bleeding", 3, { log: [] });
  emit({ kind: "directActionResolved", ownerId: knight.id, basic: true, mpPaid: 0, magic: false,
    killed: false, hpLost: 10, affected: [target.id], enemies: [target] });
  expect(target.activeStatusEffects.find(({ statusEffectId }) => statusEffectId === "bleeding")?.stackRemainingTurns).toEqual([4, 3]);
  expect(knight.hp).toBe(knight.maxHp);
});

test("Reaper's Covenant banks excess only from its own kill payout and clears it at room completion", () => {
  const { state, knight, equip, emit } = setup();
  equip(knight, "reapers-covenant");
  knight.hp = knight.maxHp;
  const baseHp = characterBaseStats(knight).maxHp;
  const bank = Math.round(baseHp * 0.12) - Math.round(baseHp * 0.10);
  const kill = () => emit({
    kind: "directActionResolved", ownerId: knight.id, basic: true, mpPaid: 0, magic: false,
    killed: true, hpLost: 5, affected: ["fallen"], enemies: [],
  });
  kill();
  expect(totalArtifactShield(knight)).toBe(Math.round(baseHp * 0.10));
  absorbArtifactShield(knight, 999);
  knight.hp -= Math.round(baseHp * 0.12);
  kill();
  expect(totalArtifactShield(knight)).toBe(bank);
  absorbArtifactShield(knight, 999);
  kill();
  const clock = state.artifactRuntime!.rooms[JSON.stringify(state.currentRoomId)]!;
  expect(clock.overhealBank).toBeDefined();
  artifactRoomCompletionDrain(state, 10);
  expect(clock.overhealBank).toBeUndefined();
});

test("Reaper's Covenant banks what a raised heal overflows", () => {
  const { knight, equip, emit } = setup();
  equip(knight, "reapers-covenant");
  const operation = getArtifact("reapers-covenant").rules![0]!.operations[0]!;
  if (operation.kind !== "healAndShieldOnKill") throw new Error("test setup: no kill payout");
  const baseHp = characterBaseStats(knight).maxHp;
  const cap = Math.round(baseHp * operation.maxPercent / 100);
  withAbility([{ kind: "healingBonus", percent: 50 }], (id) => {
    knight.equippedAbilityId = id;
    knight.hp = knight.maxHp;
    const kill = () => emit({
      kind: "directActionResolved", ownerId: knight.id, basic: true, mpPaid: 0, magic: false,
      killed: true, hpLost: 5, affected: ["fallen"], enemies: [],
    });
    kill();
    expect(totalArtifactShield(knight)).toBe(cap);
    absorbArtifactShield(knight, 999999);
    const raised = Math.round(Math.round(baseHp * operation.percent / 100) * 1.5);
    knight.hp -= raised;
    kill();
    expect(totalArtifactShield(knight)).toBe(Math.min(cap, raised - cap));
  });
});

test("Clock Without Hands refunds actual paid MP even when no other regular cooldown can be shortened", () => {
  const { state, mage, equip, emit } = setup();
  equip(mage, "clock-without-hands");
  mage.mp = 0;
  mage.cooldownsRemaining[fireball!.id] = 3;
  const use = () => emit({ kind: "paidSkillExecuted", ownerId: mage.id, skillId: fireball!.id, mpPaid: 10, ordinary: true });
  use();
  expect(mage.mp).toBe(3);
  expect(mage.cooldownsRemaining[fireball!.id]).toBe(3);
  mage.cooldownsRemaining[lightningBolt!.id] = 4;
  use();
  expect(mage.mp).toBe(3);
  for (let turn = 0; turn < 4; turn++) advanceArtifactOwnerTurn(state, mage.id);
  use();
  expect(mage.mp).toBe(6);
  expect(mage.cooldownsRemaining[lightningBolt!.id]).toBe(2);
});

test("Letters protects the entire party from Faith loss once and applies a depth-scaled ally buff", () => {
  const { state, mage, rogue, acolyte, equip, emit } = setup();
  equip(mage, "bundle-of-undelivered-letters", 1);
  equip(rogue, "bundle-of-undelivered-letters");
  state.faith = 50;
  expect(adjustFaith(state, -10)).toBe(-8);
  state.floor.depth = 100;
  acolyte.survival.fear = 0;
  emit({ kind: "ownSkillExecuted", ownerId: mage.id, skillId: fireball!.id, mpPaid: 0,
    targets: [], skillTargetType: "allAllies", buffedAllyIds: [acolyte.id] });
  expect(applyArtifactFearGain(state, acolyte, 10, false, [])).toBe(3);
  advanceArtifactOwnerTurn(state, acolyte.id);
  emit({ kind: "ownerTurnEnded", ownerId: acolyte.id });
  expect(applyArtifactFearGain(state, acolyte, 10, false, [])).toBe(10);
});
