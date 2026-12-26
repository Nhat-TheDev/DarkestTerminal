import { expect, test } from "bun:test";
import { SATIETY_DRAIN_EVENT, SATIETY_DRAIN_COMBAT } from "../src/engine/survival";
import { grantArtifactShield, totalArtifactShield } from "../src/engine/artifactEffects";
import { advanceArtifactOwnerTurn, advanceArtifactRoomRound, applyArtifactFearGain, artifactSummonMultiplier, artifactRoomCompletionDrain, beginArtifactEvent, dispatchArtifactEvent, expireArtifactRallies, prepareArtifactOffense, prepareArtifactRecovery, previewArtifactPayment, takeArtifactRally } from "../src/engine/artifactRuntime";
import { getEffectiveSkill, getSkill } from "../src/data/classes";
import { formatEquippedArtifactEffect, getArtifact, getArtifactAtGrade } from "../src/data/artifacts";
import { applySkillEffects, itemManaIsBlocked, queueAction, startCombat } from "../src/engine/combat";
import { Game } from "../src/engine/game";
import { resolveSkillEffect } from "../src/engine/resolver";
import { enterRoom, getRoom } from "../src/engine/dungeon";
import { closeEvent } from "../src/engine/events/shared";
import { characterBaseStats, recomputeCharacterStats } from "../src/engine/party";
import { isSaveStateValid, saveBody } from "../src/engine/save";
import type { ArtifactEvent, Summon } from "../src/types";
import { artifactFixtures, spawnInto, pinData } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [getArtifact("charm-of-life"), { rules: { 0: { conditions: { 0: { threshold: 40 } }, operations: { 0: { durationTurns: 3 } } } } }],
  [getArtifact("sharp-claw"), { rules: { 0: { operations: { 0: { turns: 2 } } } } }],
  [getArtifact("travelers-ration"), { rules: { 0: { operations: { 0: { drainReductionPercent: 20, healPercent: 10, satietyThreshold: 50 } } } } }],
  [getArtifact("heart-of-stone"), { rules: { 0: { operations: { 0: { durationTurns: 3, percent: 12 } } } } }],
  [getArtifact("vampiric-fang"), { rules: { 0: { operations: { 0: { percent: 18 } } } } }],
  [getArtifact("featherweight-boots"), { rules: { 0: { operations: { 0: { gapPercent: 1, percent: 20, slowerPenalty: 25 } } } } }],
  [getArtifact("quickcharge-rune"), { rules: { 0: { conditions: { 0: { turns: 3 } } } } }],
  [getArtifact("serpent-ring"), { rules: { 0: { operations: { 0: { percent: 20 } } } } }],
  [getArtifact("reapers-covenant"), { rules: { 0: { operations: { 0: { maxPercent: 10, percent: 12 } } } } }],
  [getArtifact("unstable-core"), { rules: { 0: { operations: { 0: { damageBonus: 40 } } } }, skillCostIncreasePercent: 25 }],
  [getArtifact("heavy-guilt"), { rules: { 0: { conditions: { 1: { threshold: 80 } } } } }],
  [getArtifact("worn-wedding-band"), { rules: { 0: { operations: { 0: { percent: 15 } } } } }],
  [getArtifact("childs-whittled-horse"), { rules: { 0: { operations: { 0: { percent: 8 } } } } }],
  [getArtifact("half-a-chalice"), { rules: { 0: { operations: { 0: { percent: 35 } } } } }],
  [getArtifact("cracked-spiral-stone"), { rules: { 0: { operations: { 0: { percent: 35, threshold: 70 } } } } }],
  [getArtifact("waystone-shard"), { rules: { 0: { operations: { 0: { percent: 15 } } }, 1: { operations: { 0: { amount: 15 } } } } }],
  [getArtifact("cracked-scrying-glass"), { rules: { 0: { operations: { 0: { percent: 35 } } } } }],
  [getArtifact("knotted-red-thread"), { rules: { 0: { limit: { turns: 3 } } } }],
  [getArtifact("unbroken-seal"), { upgradeProfile: { rules: { "fear-seal": { amount: 31.2 } } } }],
  [getArtifact("binding-spool"), { rules: { 0: { operations: { 0: { percent: 10 } } } } }],
  [getArtifact("mirrored-buckle"), { rules: { 0: { conditions: { 0: { threshold: 100 } }, operations: { 0: { damagePercent: 120 } } } } }],
  [getArtifact("wardens-key"), { rules: { 0: { operations: { 0: { percent: 25 } } } } }],
  [getArtifact("pallbearers-chain"), { rules: { 0: { operations: { 0: { percent: 12 } } } } }],
  [getArtifact("dead-kings-standard"), { rules: { 0: { operations: { 0: { percent: 20 } } } } }],
  [getArtifact("tethered-needle"), { rules: { 0: { operations: { 0: { percent: 35 } } } } }],
  [getArtifact("executioners-whetstone"), { rules: { 0: { operations: { 0: { percent: 30 } } } } }],
  [getArtifact("cracked-bloodstone"), { rules: { 0: { operations: { 0: { shieldPerMp: 2 } } } } }],
  [getArtifact("clock-without-hands"), { rules: { 0: { operations: { 0: { percent: 30, turns: 2 } } } } }],
  [getArtifact("second-hand-dial"), { rules: { 0: { operations: { 0: { fasterBonus: 10, percent: 15, priorAttackerBonus: 15 } } } } }],
  [getArtifact("famine-cup"), { rules: { 0: { operations: { 0: { percent: 40, threshold: 40 } } } } }],
  [getArtifact("hourkeepers-eye"), { rules: { 0: { limit: { turns: 2 } } } }],
  [getArtifact("red-glass-ampoule"), { rules: { 0: { operations: { 0: { percent: 40, stacksToConsume: 1 } } } } }],
  [getArtifact("festering-reliquary"), { rules: { 0: { limit: { turns: 1 }, operations: { 0: { turns: 2 } } } } }],
  [getArtifact("alchemists-stopcock"), { rules: { 0: { operations: { 0: { percent: 40 } } } } }],
  [getArtifact("surgeons-ledger"), { rules: { 0: { operations: { 0: { percent: 40 } } } } }],
  [getArtifact("choirmasters-baton"), { rules: { 0: { limit: { turns: 3 }, operations: { 0: { perSummon: 5, percent: 25 } } } } }],
  [BALANCE.artifacts, { mitigationCapPercent: 40, shieldCeilingCurrentMaxHpPercent: 50 }],
  [getSkill("fire-pillar"), { cooldownTurns: 2 }],
  [getStatusEffect("bleeding"), { maxStacks: 5 }],
);

const PARTY = ["knight", "mage", "rogue", "acolyte"];

test.each([0, 1] as const)("Charm of Life +%i increases max HP and shields at 40% HP or less", (grade) => {
  const game = new Game(1, PARTY);
  const wearer = game.state.party[0]!;
  wearer.equippedArtifacts = artifactFixtures("charm-of-life");
  wearer.equippedArtifacts[0]!.grade = grade;
  recomputeCharacterStats(wearer, game.state.satiety, game.state.boon);
  const baseHp = characterBaseStats(wearer).maxHp;
  const charm = getArtifactAtGrade("charm-of-life", grade);
  const scale = charm.statPackage!.maxHp!;
  const shield = charm.rules![0]!.operations[0]!;
  if (shield.kind !== "shieldBeforeHostileAction") throw new Error(shield.kind);
  expect(wearer.maxHp).toBe(baseHp + Math.max(scale.flat, Math.round(baseHp * scale.percent / 100)));
  const fire = () => dispatchArtifactEvent(game.state, { kind: "hostileHit", ownerId: wearer.id, singleTarget: true,
    damage: 10, blocked: 0, used: new Set(), token: beginArtifactEvent(game.state) });
  wearer.hp = Math.floor(wearer.maxHp * 0.4) + 1;
  fire();
  expect(totalArtifactShield(wearer)).toBe(0);
  wearer.hp = Math.floor(wearer.maxHp * 0.4);
  fire();
  expect(totalArtifactShield(wearer)).toBe(Math.round(baseHp * shield.percent / 100));
  expect(wearer.artifactShields?.[0]?.turnsRemaining).toBe(3);
});

test("Charm of Life ignores damage over time and cannot shield a dead wearer", () => {
  const { state } = new Game(1, PARTY);
  const wearer = state.party[0]!;
  wearer.equippedArtifacts = artifactFixtures("charm-of-life");
  wearer.hp = Math.floor(wearer.maxHp * 0.4);
  dispatchArtifactEvent(state, { kind: "hostileDamage", direct: false, sourceKind: "dot", token: beginArtifactEvent(state),
    targets: [{ target: wearer, hpLost: 10, shieldAbsorbed: 0 }] });
  expect(totalArtifactShield(wearer)).toBe(0);
  wearer.isAlive = false;
  wearer.hp = 0;
  dispatchArtifactEvent(state, { kind: "hostileHit", ownerId: wearer.id, singleTarget: true,
    damage: 10, blocked: 0, used: new Set(), token: beginArtifactEvent(state) });
  expect(totalArtifactShield(wearer)).toBe(0);
});

test("Mirrored Buckle shields once from a single enemy hit only while unshielded", () => {
  const { state } = new Game(1, PARTY);
  const wearer = state.party[0]!;
  wearer.equippedArtifacts = artifactFixtures("mirrored-buckle");
  const hit = (sourceKind: "enemy" | "dot", hpLost: number, shieldBefore = 0) => dispatchArtifactEvent(state, {
    kind: "hostileDamage", direct: sourceKind === "enemy", sourceKind, enemyHit: sourceKind === "enemy", token: beginArtifactEvent(state),
    targets: [{ target: wearer, hpLost, shieldAbsorbed: 0, shieldBefore }],
  });
  hit("dot", 10);
  expect(totalArtifactShield(wearer)).toBe(0);
  grantArtifactShield(wearer, { artifactInstanceId: "existing", amount: 1 }, wearer.maxHp);
  hit("enemy", 10, 1);
  expect(totalArtifactShield(wearer)).toBe(1);
  delete wearer.artifactShields;
  hit("enemy", 10);
  expect(totalArtifactShield(wearer)).toBe(12);
  delete wearer.artifactShields;
  hit("enemy", 20);
  expect(totalArtifactShield(wearer)).toBe(0);
});

test("Binding Spool heals its summoner only when an enemy attack kills their summon", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("binding-spool");
  owner.hp = 1;
  const ended = (cause: "enemyAttack" | "expired" | "manualDismiss" | "selfCost") => dispatchArtifactEvent(state, {
    kind: "summonEnded", ownerId: owner.id, enemies: [], cause, token: beginArtifactEvent(state),
  });
  ended("expired"); ended("manualDismiss"); ended("selfCost");
  expect(owner.hp).toBe(1);
  ended("enemyAttack");
  expect(owner.hp).toBe(1 + Math.round(characterBaseStats(owner).maxHp * 0.1));
  ended("enemyAttack");
  expect(owner.hp).toBe(1 + Math.round(characterBaseStats(owner).maxHp * 0.1));
});

test("Heart of Stone creates a timed ward and Mirrored Buckle ignores an already-shielded hit", () => {
  const game = new Game(1, PARTY);
  const wearer = game.state.party[0]!;
  wearer.equippedArtifacts = artifactFixtures("heart-of-stone", "mirrored-buckle");
  dispatchArtifactEvent(game.state, { kind: "hostileHit", ownerId: wearer.id, singleTarget: true,
    damage: 20, blocked: 0, used: new Set(), token: beginArtifactEvent(game.state) });
  const amount = Math.round(characterBaseStats(wearer).maxHp * 0.12);
  expect(totalArtifactShield(wearer)).toBe(amount);
  expect(wearer.artifactShields?.[0]?.turnsRemaining).toBe(3);
  delete wearer.artifactShields;
  dispatchArtifactEvent(game.state, { kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
    targets: [{ target: wearer, hpLost: 5, shieldBefore: amount, shieldAbsorbed: amount }], token: beginArtifactEvent(game.state) });
  expect(totalArtifactShield(wearer)).toBe(0);
});

test("Warden's Key reduces an actual interception and Pallbearer's Chain heals the bearer", () => {
  function intercepted(equipped: boolean, fullyShielded = false) {
    const game = new Game(1, PARTY);
    const [guardian, ally] = game.state.party;
    for (const other of game.state.party.slice(2)) other.isAlive = false;
    guardian!.aggro = 1;
    ally!.aggro = 1000;
    ally!.hp = 1;
    if (equipped) guardian!.equippedArtifacts = artifactFixtures("wardens-key", "pallbearers-chain");
    if (fullyShielded) grantArtifactShield(guardian!, { artifactInstanceId: "existing", amount: 1000 }, 1000);
    const monster = spawnInto(game.ctx, "dungeon-rat");
    monster.attack = 45;
    const combat = game.state.combat = startCombat(game.state.currentRoomId, [monster.id], game.ctx, false);
    const directHit = { kind: "hostileActionStarted" as const, token: beginArtifactEvent(game.state),
      targets: [{ target: guardian! }], mitigation: new Map() };
    dispatchArtifactEvent(game.state, directHit);
    expect(directHit.mitigation.size).toBe(0);
    applySkillEffects(getSkill("interpose"), guardian!, [ally!], combat, game.ctx, combat.log);
    game.ctx.rng.next = () => 0.5;
    const before = guardian!.hp;
    game.resolve();
    return { loss: before - guardian!.hp, ally, guardian };
  }
  const baseline = intercepted(false);
  const protectedHit = intercepted(true);
  expect(baseline.loss).toBeGreaterThan(0);
  expect(protectedHit.loss).toBe(Math.round(baseline.loss * 0.75) - Math.round(characterBaseStats(protectedHit.guardian!).maxHp * 0.12));
  expect(protectedHit.ally!.hp).toBe(1);
  const fullyShielded = intercepted(true, true);
  expect(fullyShielded.loss).toBe(0);
  expect(fullyShielded.ally!.hp).toBe(1);
});

test("Dead King's Standard marks a forced interceptor's attacker for direct party damage", () => {
  const game = new Game(1, PARTY);
  const [wearer, ally] = game.state.party;
  wearer!.equippedArtifacts = artifactFixtures("dead-kings-standard");
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000; enemy.defense = 0;
  const hit = (intercepted: boolean) => dispatchArtifactEvent(game.state, { kind: "hostileDamage", direct: true,
    token: beginArtifactEvent(game.state), attacker: enemy,
    targets: [{ target: wearer!, hpLost: 10, shieldAbsorbed: 0, ...(intercepted ? { interceptedAlly: ally! } : {}) }] });
  hit(false);
  expect(enemy.activeStatusEffects).toHaveLength(0);
  hit(true);
  expect(enemy.activeStatusEffects).toContainEqual(expect.objectContaining({ artifactDirectExposurePercent: 20 }));
  resolveSkillEffect({ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }, ally!, enemy,
    { log: [], effectSource: { kind: "basicAttack", actorId: ally!.id } });
  expect(enemy.hp).toBe(880);
});

test("Dead King's Standard does not mark on partial transfers", () => {
  const game = new Game(1, PARTY);
  const [wearer, ally] = game.state.party;
  wearer!.equippedArtifacts = artifactFixtures("dead-kings-standard");
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  dispatchArtifactEvent(game.state, { kind: "hostileDamage", direct: true, attacker: enemy, token: beginArtifactEvent(game.state),
    targets: [{ target: wearer!, transferred: true, hpLost: 10, shieldAbsorbed: 0 }] });
  expect(enemy.activeStatusEffects).toHaveLength(0);
  expect(takeArtifactRally(game.state, ally!.id)).toBe(0);
});

test("a hostile poison tick does not trigger Charm of Life", () => {
  const game = new Game(1, PARTY);
  const wearer = game.state.party[0]!;
  wearer.equippedArtifacts = artifactFixtures("charm-of-life");
  wearer.hp = Math.floor(wearer.maxHp * 0.4);
  const deadMonster = spawnInto(game.ctx, "dungeon-rat");
  deadMonster.hp = 0;
  wearer.activeStatusEffects.push({ statusEffectId: "poisoned", turnsRemaining: 2, sourceId: deadMonster.id });
  dispatchArtifactEvent(game.state, { kind: "hostileDamage", direct: false, sourceKind: "dot", token: beginArtifactEvent(game.state),
    targets: [{ target: wearer, hpLost: 1, shieldAbsorbed: 0 }] });
  expect(totalArtifactShield(wearer)).toBe(0);
});

test("Mirrored Buckle's effect is available without a separate shield source", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  expect(formatEquippedArtifactEffect(getArtifact("mirrored-buckle"), owner, state.party)).not.toContain("Signature inactive");
});

test("healing artifacts use the resolved cast, count full targets in the average, and shield the first healed ally", () => {
  const { state } = new Game(1, PARTY);
  const [healer, first, weakest, full] = state.party;
  healer!.equippedArtifacts = artifactFixtures("half-a-chalice", "tethered-needle");
  first!.hp = 45;
  weakest!.hp = 25;
  dispatchArtifactEvent(state, { kind: "skillHealed", ownerId: healer!.id, ordinary: true, token: beginArtifactEvent(state), recipients: [
    { targetId: full!.id, effectiveHp: 0, effectiveNoncriticalHp: 0 },
  ] });
  expect(state.party.every((member) => totalArtifactShield(member) === 0)).toBe(true);
  expect(weakest!.hp).toBe(25);
  dispatchArtifactEvent(state, { kind: "skillHealed", ownerId: healer!.id, ordinary: true, token: beginArtifactEvent(state), recipients: [
    { targetId: healer!.id, effectiveHp: 0, effectiveNoncriticalHp: 0 },
    { targetId: first!.id, effectiveHp: 40, effectiveNoncriticalHp: 20 },
    { targetId: weakest!.id, effectiveHp: 25, effectiveNoncriticalHp: 20 },
    { targetId: full!.id, effectiveHp: 0, effectiveNoncriticalHp: 0 },
  ] });
  expect(totalArtifactShield(first!)).toBe(14);
  expect(totalArtifactShield(weakest!)).toBe(0);
  expect(weakest!.hp).toBe(28);
});

test("Whetstone boosts the next use of the killing skill and a different skill consumes it", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[1]!;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  owner.equippedArtifacts = artifactFixtures("executioners-whetstone");
  const kill = () => dispatchArtifactEvent(game.state, { kind: "skillKilled", ownerId: owner.id, skillId: "fireball", token: beginArtifactEvent(game.state) });
  const cast = (skillId: string, basic = false) => prepareArtifactOffense(game.state, owner, new Set(), beginArtifactEvent(game.state),
    { skillId, basic, magic: true, damaging: true, healing: false, mpPaid: 5 });
  kill();
  expect(cast("slash", true)?.modifierFor(enemy).bonus ?? 0).toBe(0);
  expect(cast("fireball")?.modifierFor(enemy).bonus).toBe(30);
  advanceArtifactOwnerTurn(game.state, owner.id); advanceArtifactOwnerTurn(game.state, owner.id);
  kill();
  expect(cast("lightning-bolt")?.modifierFor(enemy).bonus ?? 0).toBe(0);
  expect(cast("fireball")?.modifierFor(enemy).bonus ?? 0).toBe(0);
});

test("Traveler's Ration samples the first room completion before the drain and only one wearer benefits", () => {
  const { state } = new Game(1, PARTY);
  const [first, second] = state.party;
  first!.equippedArtifacts = artifactFixtures("travelers-ration");
  second!.equippedArtifacts = artifactFixtures("travelers-ration");
  first!.hp = second!.hp = 1;
  state.satiety = 49;
  expect(artifactRoomCompletionDrain(state, 10)).toBe(8);
  expect(first!.hp).toBe(1);
  state.satiety = 50;
  expect(artifactRoomCompletionDrain(state, 10)).toBe(10);
  expect(first!.hp).toBe(1);

  const newRoom = state.floor.rooms.find((room) => room.id !== state.currentRoomId)!;
  state.currentRoomId = newRoom.id;
  expect(artifactRoomCompletionDrain(state, 5)).toBe(5);
  expect(first!.hp).toBe(1 + Math.round(characterBaseStats(first!).maxHp * 0.1));
  expect(second!.hp).toBe(1);
});

test.each([0, 1] as const)("Arcane Core and Small Mana Gem +%i refund kill and paid MP independently", (grade) => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[1]!;
  owner.equippedArtifacts = artifactFixtures("small-mana-gem", "arcane-core");
  for (const item of owner.equippedArtifacts) item.grade = grade;
  const gem = getArtifactAtGrade("small-mana-gem", grade).rules![0]!.operations[0]!;
  const core = getArtifactAtGrade("arcane-core", grade).rules![0]!.operations[0]!;
  if (gem.kind !== "refundPaidMpPercent" || core.kind !== "refundMpOnKill") throw new Error("Unexpected MP refund rule");
  const refund = Math.ceil(20 * gem.percent / 100);
  owner.mp = 0;
  dispatchArtifactEvent(state, { kind: "paidSkillExecuted", ownerId: owner.id, mpPaid: 20, killedEnemy: true, token: beginArtifactEvent(state) });
  expect(owner.mp).toBe(refund);
  dispatchArtifactEvent(state, { kind: "directActionResolved", ownerId: owner.id, mpPaid: 0, magic: false, basic: true,
    killed: true, killedEnemyIds: ["target"], hpLost: 10, affected: [], enemies: [], token: beginArtifactEvent(state) });
  expect(owner.mp).toBe(refund + Math.round(characterBaseStats(owner).maxMp * core.percent / 100));
});

test("Eternal Scholar's Tome does not refund MP for an ordinary paid action without a seal", () => {
  const { state } = new Game(1, PARTY);
  const [ally, owner] = state.party;
  owner!.equippedArtifacts = artifactFixtures("eternal-scholars-tome");
  owner!.mp = 0; ally!.mp = 0;
  dispatchArtifactEvent(state, { kind: "paidSkillExecuted", ownerId: owner!.id, mpPaid: 20,
    killedEnemy: true, ordinary: true, token: beginArtifactEvent(state) });
  expect([owner!.mp, ally!.mp]).toEqual([0, 0]);
});

test("Worn Wedding Band shields the lowest injured ally from a hostile action", () => {
  const { state } = new Game(1, PARTY);
  const [owner, first, second] = state.party;
  owner!.equippedArtifacts = artifactFixtures("worn-wedding-band");
  first!.hp = Math.floor(first!.maxHp * 0.3);
  second!.hp = Math.floor(second!.maxHp * 0.2);
  dispatchArtifactEvent(state, { kind: "hostileDamage", direct: true, token: beginArtifactEvent(state), targets: [
    { target: second!, hpLost: 0, shieldAbsorbed: 8 },
  ] });
  expect(totalArtifactShield(second!)).toBe(0);
  dispatchArtifactEvent(state, { kind: "hostileDamage", direct: true, token: beginArtifactEvent(state), targets: [
    { target: first!, hpLost: 5, shieldAbsorbed: 0 },
    { target: second!, hpLost: 8, shieldAbsorbed: 0 },
  ] });
  expect(totalArtifactShield(first!)).toBe(0);
  expect(totalArtifactShield(second!)).toBe(Math.round(characterBaseStats(second!).maxHp * 0.15));
});

test("the wooden shield uses only remaining mitigation headroom and blocks only once in a single-target action", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("worn-wooden-shield");
  const used = new Set<string>();
  const hit = (singleTarget: boolean, damage: number, blocked: number) => {
    const event = { kind: "hostileHit" as const, ownerId: owner.id, singleTarget, damage, blocked, used, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, event);
    return event.blocked;
  };
  expect(hit(false, 100, 25)).toBe(25);
  expect(hit(true, 100, 40)).toBe(40);
  expect(hit(true, 100, 39)).toBe(40);
  expect(hit(true, 100, 25)).toBe(25);
});

test.each([0, 1] as const)("Guardian's Ember +%i heals from intercepted HP loss once per round for three rounds", (grade) => {
  const { state } = new Game(1, PARTY);
  const [guardian, ally] = state.party;
  guardian!.equippedArtifacts = artifactFixtures("guardians-unburnt-ember");
  guardian!.equippedArtifacts[0]!.grade = grade;
  ally!.hp = 1;
  const propose = () => {
    const event: Extract<ArtifactEvent, { kind: "interceptionProposed" }> = {
      kind: "interceptionProposed", ally: ally!, candidates: [guardian!], token: beginArtifactEvent(state),
    };
    dispatchArtifactEvent(state, event);
    return event.selection;
  };
  const baseHp = characterBaseStats(guardian!).maxHp;
  const recovery = getArtifactAtGrade("guardians-unburnt-ember", grade).rules![0]!.operations[0]!;
  if (recovery.kind !== "guardInjuredAlly") throw new Error(recovery.kind);
  for (const hpLost of [10, 20, 30]) {
    advanceArtifactRoomRound(state);
    const selection = propose();
    expect(selection?.guardian).toBe(guardian!);
    guardian!.hp = 1;
    dispatchArtifactEvent(state, { kind: "hostileDamage", direct: true, token: beginArtifactEvent(state),
      targets: [{ target: guardian!, hpLost, shieldAbsorbed: 0, guardRecovery: selection!.recovery }] });
    expect(guardian!.hp).toBe(1 + Math.round((baseHp * recovery.basePercent + hpLost * recovery.lossPercent) / 100));
    expect(propose()).toBeUndefined();
  }
  advanceArtifactRoomRound(state);
  expect(propose()).toBeUndefined();
});

test("Guardian's Ember automatically protects a wounded ally and recovers from the actual intercepted damage", () => {
  const game = new Game(1, PARTY);
  const [guardian, ally] = game.state.party;
  for (const other of game.state.party.slice(2)) other.isAlive = false;
  guardian!.equippedArtifacts = artifactFixtures("guardians-unburnt-ember");
  guardian!.aggro = 1;
  ally!.aggro = 1000;
  const healthyAlly = { kind: "interceptionProposed" as const, ally: ally!, candidates: [guardian!],
    token: beginArtifactEvent(game.state), selection: undefined };
  dispatchArtifactEvent(game.state, healthyAlly);
  expect(healthyAlly.selection).toBeUndefined();
  ally!.hp = 5;
  guardian!.hp = 70;
  const monster = spawnInto(game.ctx, "dungeon-rat");
  monster.attack = 45;
  game.state.combat = startCombat(game.state.currentRoomId, [monster.id], game.ctx, false);
  game.ctx.rng.next = () => 0.5;
  game.resolve();
  expect(ally!.hp).toBe(5);
  expect(guardian!.hp).toBeLessThan(70);
  expect(game.state.combat?.log.some((line) => line.kind === "heal")).toBe(true);
});

test("Sleepless Watch preserves a Fear-lost action before the Horse can trigger", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("sleepless-watch", "childs-whittled-horse");
  owner.speed = 100;
  owner.survival.fear = 100;
  const monster = spawnInto(game.ctx, "dungeon-rat");
  monster.hp = monster.maxHp = 1000;
  const combat = game.state.combat = startCombat(game.state.currentRoomId, [monster.id], game.ctx, false);
  let draws = 0;
  game.ctx.rng.next = () => ++draws === 1 ? 0 : 0.5;
  expect(queueAction(combat, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: monster.id }], game.ctx)).toBeNull();
  game.resolve();
  expect(monster.hp).toBeLessThan(1000);
  expect(totalArtifactShield(owner)).toBe(0);
  game.ctx.rng.next = () => 0;
  monster.speed = 1000;
  owner.survival.fear = 100;
  expect(queueAction(combat, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: monster.id }], game.ctx)).toBeNull();
  const afterProtectedTurn = monster.hp;
  game.resolve();
  expect(monster.hp).toBe(afterProtectedTurn);
  expect(totalArtifactShield(owner)).toBe(Math.round(characterBaseStats(owner).maxHp * 0.08));
});

test("Vampiric Fang budgets healing against actual lost enemy HP and Reaper converts only spare recovery", () => {
  const { state } = new Game(1, PARTY);
  const wearer = state.party[0]!;
  wearer.equippedArtifacts = artifactFixtures("vampiric-fang");
  wearer.hp = 50;
  dispatchArtifactEvent(state, { kind: "directActionResolved", ownerId: wearer.id, mpPaid: 0, magic: false, basic: true, killed: false,
    hpLost: 0, affected: [], enemies: [], token: beginArtifactEvent(state) });
  expect(wearer.hp).toBe(50);
  dispatchArtifactEvent(state, { kind: "directActionResolved", ownerId: wearer.id, mpPaid: 0, magic: false, basic: true, killed: true,
    hpLost: 20, affected: [], enemies: [], token: beginArtifactEvent(state) });
  expect(wearer.hp).toBe(54);
  wearer.equippedArtifacts = artifactFixtures("reapers-covenant");
  wearer.hp = wearer.maxHp - 2;
  dispatchArtifactEvent(state, { kind: "directActionResolved", ownerId: wearer.id, mpPaid: 0, magic: false, basic: true, killed: false,
    hpLost: 20, affected: [], enemies: [], token: beginArtifactEvent(state) });
  expect(wearer.hp).toBe(wearer.maxHp - 2);
  expect(totalArtifactShield(wearer)).toBe(0);
  dispatchArtifactEvent(state, { kind: "directActionResolved", ownerId: wearer.id, mpPaid: 0, magic: false, basic: true, killed: true,
    hpLost: 20, affected: [], enemies: [], token: beginArtifactEvent(state) });
  expect(wearer.hp).toBe(wearer.maxHp);
  expect(totalArtifactShield(wearer)).toBe(Math.min(Math.round(characterBaseStats(wearer).maxHp * 0.1),
    Math.round(characterBaseStats(wearer).maxHp * 0.12) - 2));
});

test("Sharp Claw puts Bleeding only on the first surviving enemy actually damaged by a basic attack", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("sharp-claw");
  owner.speed = 100;
  const monster = spawnInto(game.ctx, "dungeon-rat");
  monster.hp = monster.maxHp = 1000;
  const combat = game.state.combat = startCombat(game.state.currentRoomId, [monster.id], game.ctx, false);
  game.ctx.rng.next = () => 0.5;
  dispatchArtifactEvent(game.state, { kind: "directActionResolved", ownerId: owner.id, mpPaid: 10, magic: false, basic: false,
    killed: false, hpLost: 10, affected: [monster.id], enemies: [monster], token: beginArtifactEvent(game.state) });
  expect(monster.activeStatusEffects).toEqual([]);
  expect(queueAction(combat, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: monster.id }], game.ctx)).toBeNull();
  game.resolve();
  expect(monster.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: "bleeding", turnsRemaining: 2, stacks: 1 }));
});

test("Stitched Purse grants at least one coin on a positive victory, once for the party", () => {
  const { state } = new Game(1, PARTY);
  state.party[0]!.equippedArtifacts = artifactFixtures("stitched-purse");
  state.party[1]!.equippedArtifacts = artifactFixtures("stitched-purse");
  const reward = (baseCoins: number) => {
    const event = { kind: "combatVictory" as const, baseCoins, bonusCoins: 0, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, event);
    return event.bonusCoins;
  };
  expect(reward(0)).toBe(0);
  expect(reward(4)).toBe(1);
  expect(reward(30)).toBe(0);
});

test("Cracked Bloodstone spends only whole MP that fits within its current-max-HP shield ceiling", () => {
  const { state } = new Game(1, PARTY);
  const wearer = state.party[1]!;
  wearer.equippedArtifacts = artifactFixtures("cracked-bloodstone");
  wearer.maxHp = 101;
  wearer.hp = 20;
  wearer.maxMp = 100;
  wearer.mp = 60;
  grantArtifactShield(wearer, { artifactInstanceId: "other", amount: 47 }, wearer.maxHp, "currentMaxHp");
  const damage = (hpLost = 5) => dispatchArtifactEvent(state, { kind: "hostileDamage", direct: false, token: beginArtifactEvent(state),
    targets: [{ target: wearer, hpLost, shieldAbsorbed: 0 }] });
  damage(0);
  expect(wearer.mp).toBe(60);
  expect(totalArtifactShield(wearer)).toBe(47);
  damage();
  expect(wearer.mp).toBe(59);
  expect(totalArtifactShield(wearer)).toBe(49);
  damage();
  expect(wearer.mp).toBe(59);
});


test("Traveler's Ration applies through an event exit and a different room's combat victory", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("travelers-ration");
  owner.speed = 100;
  game.state.satiety = 49;
  const event = getRoom(game.state.floor, game.state.currentRoomId);
  Object.assign(event, { type: "event", rolledEventId: "merchant", cleared: false });
  game.state.combat = null;
  enterRoom(game.state, event, game.ctx);
  expect(game.state.satiety).toBe(49);
  closeEvent(game.state);
  const afterEvent = 49 - Math.round(SATIETY_DRAIN_EVENT * 0.8);
  expect(game.state.satiety).toBe(afterEvent);
  closeEvent(game.state);
  expect(game.state.satiety).toBe(afterEvent);

  const room = game.state.floor.rooms.find((candidate) => candidate.id !== event.id)!;
  Object.assign(room, { type: "combat", cleared: false });
  game.state.currentRoomId = room.id;
  const monster = spawnInto(game.ctx, "dungeon-rat");
  monster.hp = 1;
  room.monsterIds = [monster.id];
  enterRoom(game.state, room, game.ctx);
  game.ctx.rng.next = () => 0.5;
  expect(queueAction(game.state.combat!, { kind: "character", id: owner.id }, "slash", [{ kind: "monster", id: monster.id }], game.ctx)).toBeNull();
  game.resolve();
  expect(game.state.satiety).toBe(afterEvent - Math.round(SATIETY_DRAIN_COMBAT * 0.8));
});

test.each([[0.1, 0], [0.9, 1]])("Quickcharge uses the actual skill debuff result at roll %f", (roll, remaining) => {
  const game = new Game(1, PARTY);
  const mage = game.state.party[1]!;
  mage.equippedArtifacts = artifactFixtures("quickcharge-rune");
  mage.level = 10;
  mage.unlockedSkillIds.push("fire-pillar");
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000;
  const combat = game.state.combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
  advanceArtifactOwnerTurn(game.state, mage.id);
  advanceArtifactOwnerTurn(game.state, mage.id);
  game.ctx.rng.next = () => roll;
  expect(queueAction(combat, { kind: "character", id: mage.id }, "fire-pillar", [{ kind: "monster", id: enemy.id }], game.ctx)).toBeNull();
  game.resolve();
  expect(mage.cooldownsRemaining["fire-pillar"]).toBe(remaining);
});

test("Clock refunds independently of Tome and advances only other ordinary skills", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[1]!;
  owner.equippedArtifacts = artifactFixtures("clock-without-hands", "eternal-scholars-tome");
  owner.cooldownsRemaining = { fireball: 3, "fire-pillar": 3, "ice-age": 3, "lightning-bolt": 1 };
  owner.mp = 0;
  const needy = state.party[0]!;
  needy.mp = 0;
  dispatchArtifactEvent(state, { kind: "paidSkillExecuted", ownerId: owner.id, skillId: "fireball", ordinary: false, mpPaid: 10, token: beginArtifactEvent(state) });
  expect([owner.mp, needy.mp, owner.cooldownsRemaining["fire-pillar"]]).toEqual([0, 0, 3]);
  owner.equippedArtifacts.push(...artifactFixtures("small-mana-gem"));
  dispatchArtifactEvent(state, { kind: "paidSkillExecuted", ownerId: owner.id, skillId: "fireball", ordinary: true, mpPaid: 10, token: beginArtifactEvent(state) });
  expect(owner.mp).toBe(6);
  expect(needy.mp).toBe(0);
  expect(owner.cooldownsRemaining).toEqual({ fireball: 3, "fire-pillar": 1, "ice-age": 3, "lightning-bolt": 0 });
});

test("speed bonuses spend uses only on real HP damage while the Boots penalty and Dial baseline stay active", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("featherweight-boots", "second-hand-dial");
  owner.speed = 15;
  const slow = spawnInto(game.ctx, "dungeon-rat");
  const fast = spawnInto(game.ctx, "dungeon-rat");
  slow.speed = 10;
  fast.speed = 20;
  const attack = () => prepareArtifactOffense(game.state, owner, new Set([fast.id]), beginArtifactEvent(game.state))!;
  const first = attack();
  expect(first.modifierFor(slow)).toEqual({ bonus: 40, penalty: 0 });
  expect(first.modifierFor(fast)).toEqual({ bonus: 40, penalty: 25 });
  first.recordHpDamage(slow.id);
  const second = attack();
  second.modifierFor(slow);
  second.recordHpDamage(slow.id);
  second.modifierFor(fast);
  second.recordHpDamage(fast.id);
  const third = attack();
  expect(third.modifierFor(slow)).toEqual({ bonus: 15, penalty: 0 });
  expect(third.modifierFor(fast)).toEqual({ bonus: 15, penalty: 25 });
});

test("targeted offense snapshots each target and spends a room use only after the target loses HP", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[1]!;
  owner.equippedArtifacts = artifactFixtures("cracked-scrying-glass");
  const first = spawnInto(game.ctx, "dungeon-rat");
  const second = spawnInto(game.ctx, "dungeon-rat");
  const attack = () => prepareArtifactOffense(game.state, owner, new Set(), beginArtifactEvent(game.state), {
    basic: false, mpPaid: 10, magic: true, damaging: true, healing: false,
  })!;
  const opening = attack();
  expect(opening.modifierFor(first).bonus).toBe(35);
  opening.recordHpDamage(first.id);
  first.hp -= 1;
  expect(opening.modifierFor(first).bonus).toBe(35);
  expect(opening.modifierFor(second).bonus).toBe(35);
  expect(attack().modifierFor(first).bonus).toBe(0);
  const missed = attack();
  expect(missed.modifierFor(second).bonus).toBe(35);
  const retry = attack();
  expect(retry.modifierFor(second).bonus).toBe(35);
  retry.recordHpDamage(second.id);
  expect(attack().modifierFor(second).bonus).toBe(0);
});

test("artifact payment preview agrees with the committed cast and never spends a forecast use", () => {
  const game = new Game(1, PARTY);
  const mage = game.state.party[1]!;
  mage.equippedArtifacts = artifactFixtures("cracked-spiral-stone", "unstable-core");
  const skill = getEffectiveSkill(getSkill("fireball"), mage.level);
  mage.mp = Math.ceil(mage.maxMp * 0.7) - 1;
  expect(previewArtifactPayment(game.state, mage, skill).mp).toBe(Math.ceil(skill.mpCost * 1.25));
  mage.mp = mage.maxMp;
  const price = previewArtifactPayment(game.state, mage, skill);
  expect(price.mp).toBe(Math.ceil(skill.mpCost * 1.25 * 0.65));
  expect(price.bonus).toBe(40);
  expect(previewArtifactPayment(game.state, mage, skill).mp).toBe(price.mp);
  price.commit(beginArtifactEvent(game.state));
  expect(previewArtifactPayment(game.state, mage, skill).bonus).toBe(0);
  expect(previewArtifactPayment(game.state, mage, skill).mp).toBe(Math.ceil(skill.mpCost * 1.25 * 0.65));
});

test("Purify pays damaging Artifact costs only when it targets an enemy", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[3]!;
  owner.level = 38;
  const purify = getEffectiveSkill(getSkill("purify"), owner.level);
  owner.unlockedSkillIds.push(purify.id);
  owner.equippedArtifacts = artifactFixtures("borrowed-breath", "unstable-core");
  owner.hp = 1;
  owner.mp = Math.ceil(purify.mpCost * 1.25);
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  game.state.combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
  const actorRef = { kind: "character", id: owner.id } as const;
  expect(previewArtifactPayment(game.state, owner, purify, true, false)).toMatchObject({ mp: Math.ceil(purify.mpCost * 1.25), hp: 0, bonus: 0 });
  expect(previewArtifactPayment(game.state, owner, purify, true, true).hp).toBeGreaterThan(0);
  expect(queueAction(game.state.combat, actorRef, purify.id, [{ kind: "monster", id: enemy.id }], game.ctx)).not.toBeNull();
  expect(queueAction(game.state.combat, actorRef, purify.id, [{ kind: "character", id: game.state.party[0]!.id }], game.ctx)).toBeNull();
  game.state.combat.queuedActions = [];
  owner.hp = owner.maxHp;
  owner.speed = 1000;
  const paid = previewArtifactPayment(game.state, owner, purify, true, true);
  owner.mp = paid.mp;
  enemy.hp = enemy.maxHp = 1000;
  enemy.attack = 0;
  for (const ally of game.state.party.slice(0, 3)) ally.aggro = 1000;
  owner.aggro = 0;
  game.ctx.rng.next = () => 0.5;
  expect(queueAction(game.state.combat, actorRef, purify.id, [{ kind: "monster", id: enemy.id }], game.ctx)).toBeNull();
  game.resolve();
  expect(owner.hp).toBe(owner.maxHp - paid.hp);
  expect(owner.mp).toBe(0);
  expect(enemy.hp).toBeLessThan(enemy.maxHp);
});

test("Jester's actual dice damage can trigger Vampiric Fang", () => {
  const game = new Game(1, ["jester", ...PARTY.slice(1)]);
  const owner = game.state.party[0]!;
  owner.level = 35;
  owner.unlockedSkillIds.push("finale");
  recomputeCharacterStats(owner, game.state.satiety, game.state.boon);
  owner.mp = owner.maxMp;
  owner.equippedArtifacts = artifactFixtures("vampiric-fang");
  owner.hp = Math.floor(owner.maxHp / 2);
  owner.dice = 2;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 2000;
  enemy.attack = 0;
  game.ctx.rng.next = () => 0.5;
  game.state.combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
  const hp = owner.hp;
  expect(queueAction(game.state.combat, { kind: "character", id: owner.id }, "finale", [{ kind: "monster", id: enemy.id }], game.ctx)).toBeNull();
  game.resolve();
  expect(enemy.hp).toBeLessThan(enemy.maxHp);
  expect(owner.hp).toBeGreaterThan(hp);
});

test("Thorned Armor answers one direct action with a terminal strike against its living attacker", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("thorned-armor");
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.hp = enemy.maxHp = 1000;
  const hit = (direct: boolean) => dispatchArtifactEvent(game.state, { kind: "hostileDamage", direct,
    targets: [{ target: owner, hpLost: 10, shieldAbsorbed: 0 }], attacker: enemy, enemies: [enemy], token: beginArtifactEvent(game.state) });
  hit(false);
  expect(enemy.hp).toBe(1000);
  hit(true);
  expect(enemy.hp).toBeLessThan(1000);
});

test("Surgeon's Hook permits one personal sixth Bleeding stack without changing the global cap", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  const other = game.state.party[1]!;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  const cut = (source: typeof owner) => resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "bleeding", durationTurns: 2 }, source, enemy, { log: [] });
  for (let i = 0; i < 6; i++) cut(other);
  expect(enemy.activeStatusEffects[0]?.stacks).toBe(5);
  owner.equippedArtifacts = artifactFixtures("surgeons-hook");
  cut(owner);
  cut(other);
  expect(enemy.activeStatusEffects[0]?.stacks).toBe(6);
  expect(enemy.activeStatusEffects[0]?.stackSources).toEqual([...Array(5).fill(other.id), owner.id]);
});

test("Surgeon's Hook extends Bleeding only after hitting a target that has it", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("surgeons-hook");
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  const hit = () => dispatchArtifactEvent(game.state, { kind: "directActionResolved", ownerId: owner.id, token: beginArtifactEvent(game.state),
    enemies: [enemy], affected: [enemy.id], hpLost: 10, mpPaid: 0, magic: false, basic: true, killed: false,
  });
  hit();
  expect(enemy.activeStatusEffects).toEqual([]);
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "bleeding", durationTurns: 2 }, owner, enemy, { log: [] });
  hit();
  expect(enemy.activeStatusEffects[0]?.turnsRemaining).toBe(3);
});

test("Red Glass Ampoule spends a stack only when the same damage roll becomes lethal", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("red-glass-ampoule");
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  enemy.defense = 0;
  const strike = (hp: number) => {
    enemy.hp = hp;
    enemy.activeStatusEffects = [{ statusEffectId: "bleeding", turnsRemaining: 2, stacks: 2 }];
    let rolls = 0;
    const artifactOffense = prepareArtifactOffense(game.state, owner, new Set(), beginArtifactEvent(game.state));
    const damage = resolveSkillEffect({ kind: "damage", amount: 10, offenseMultiplierPercent: 0 }, owner, enemy, {
      log: [], artifactOffense, rollDamage: () => { rolls++; return 0.5; },
    });
    return { damage, rolls, stacks: enemy.activeStatusEffects[0]?.stacks };
  };
  expect(strike(9)).toEqual({ damage: 10, rolls: 3, stacks: 2 });
  expect(strike(16)).toEqual({ damage: 10, rolls: 3, stacks: 2 });
  expect(strike(14)).toEqual({ damage: 14, rolls: 3, stacks: 1 });
});

test("Heavy Guilt redirects all ally Fear during each eligible round and stops above 80 Fear", () => {
  const { state } = new Game(1, PARTY);
  const [owner, ally, other] = state.party;
  owner!.equippedArtifacts = artifactFixtures("heavy-guilt");
  owner!.survival.fear = 20; ally!.survival.fear = 99; other!.survival.fear = 68;
  advanceArtifactRoomRound(state);
  applyArtifactFearGain(state, ally!, 6, true, []);
  applyArtifactFearGain(state, other!, 6, true, []);
  expect([owner!.survival.fear, ally!.survival.fear, other!.survival.fear]).toEqual([32, 99, 68]);
  owner!.survival.fear = 81;
  applyArtifactFearGain(state, other!, 2, true, []);
  expect(other!.survival.fear).toBe(70);
  owner!.survival.fear = 20;
  advanceArtifactRoomRound(state); advanceArtifactRoomRound(state); advanceArtifactRoomRound(state);
  applyArtifactFearGain(state, other!, 2, true, []);
  expect(other!.survival.fear).toBe(72);
});

test("Baton uses the current owned-summon count until the next scheduled turn", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("choirmasters-baton");
  const pets: Summon[] = [1,2,3].map((i) => ({ id: `s${i}`, ownerId: owner.id, archetypeId: "fixture", name: "Fixture",
    hp: i === 1 ? 20 : 0, maxHp: 20, actionsTaken: 0, maxActions: 3, attack: 1, defense: 1,
    speed: 1, aggro: 1, magicPower: 1, activeStatusEffects: [],
  }));
  const multiplier = (departing?: string) => artifactSummonMultiplier(state, pets, owner.id, departing);
  const turn = () => {
    advanceArtifactOwnerTurn(state, owner.id);
    dispatchArtifactEvent(state, { kind: "ownerTurnStarted", ownerId: owner.id, summons: pets, token: beginArtifactEvent(state) });
  };
  pets[0]!.hp = 0;
  turn();
  expect(multiplier()).toBe(1);
  pets[0]!.hp = 20;
  turn();
  expect(multiplier()).toBe(1.25);
  pets[1]!.hp = 20;
  expect(multiplier()).toBe(1.3);
  expect(multiplier(pets[2]!.id)).toBe(1.35);
  turn();
  expect(multiplier()).toBe(1);
  turn();
  expect(multiplier()).toBe(1);
  turn();
  expect(multiplier()).toBe(1.3);
});

test.each([
  ["split-hourglass", "caught-by-sand"],
  ["hourkeepers-eye", "hourkeepers-opening"],
])("%s waits for an enemy turn and spends its limiter on a confirmed hit", (artifact, status) => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures(artifact);
  const enemies = [spawnInto(game.ctx, "dungeon-rat"), spawnInto(game.ctx, "dungeon-rat"), spawnInto(game.ctx, "dungeon-rat")];
  const hit = (index: number, acted: boolean) => {
    const enemy = enemies[index]!;
    dispatchArtifactEvent(game.state, { kind: "directActionResolved", ownerId: owner.id, token: beginArtifactEvent(game.state),
      enemies, affected: [enemy.id], hpLost: 10, mpPaid: 0, magic: false, basic: true, killed: false,
      enemiesAlreadyActing: new Set(acted ? [enemy.id] : []),
    });
    return enemy.activeStatusEffects.some((entry) => entry.statusEffectId === status);
  };
  expect(hit(0, false)).toBe(false);
  expect(hit(0, true)).toBe(true);
  if (artifact === "split-hourglass") {
    expect(hit(1, true)).toBe(false);
    for (let i = 0; i < 4; i++) advanceArtifactOwnerTurn(game.state, owner.id);
    expect(hit(1, true)).toBe(true);
  } else {
    expect(hit(1, true)).toBe(false);
    advanceArtifactOwnerTurn(game.state, owner.id);
    advanceArtifactOwnerTurn(game.state, owner.id);
    expect(hit(1, true)).toBe(true);
  }
});

test("Knotted Red Thread cancels all debuffs in one action and waits three wearer turns", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("knotted-red-thread");
  const attempt = (attackId: number, canceled = false) => {
    const event = { kind: "harmfulStatusLanding" as const, ownerId: owner.id, canceled, attackId, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, event); return event.canceled;
  };
  expect(attempt(1, true)).toBe(true);
  expect(attempt(2)).toBe(true);
  expect(attempt(2)).toBe(true);
  expect(attempt(3)).toBe(false);
  for (let i = 0; i < 3; i++) advanceArtifactOwnerTurn(state, owner.id);
  expect(attempt(4)).toBe(true);
});

test("Sleepless Watch saves its use when a Fear-lost action was already prevented", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("sleepless-watch");
  owner.survival.fear = 90;
  const attempt = (prevented: boolean) => {
    const event = { kind: "fearLossRolled" as const, ownerId: owner.id, prevented, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, event);
    return event.prevented;
  };
  expect(attempt(true)).toBe(true);
  expect(owner.survival.fear).toBe(90);
  expect(attempt(false)).toBe(true);
  expect(owner.survival.fear).toBe(90);
});

test("Waystone restores missing HP and grants a room-start Fear shield", () => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("waystone-shard");
  owner.hp = owner.maxHp - 100; owner.survival.fear = 20;
  state.currentRoomId = state.floor.rooms.find((room) => room.id !== state.currentRoomId)!.id;
  dispatchArtifactEvent(state, { kind: "roomStarted", token: beginArtifactEvent(state) });
  expect(owner.hp).toBe(owner.maxHp - 85);
  applyArtifactFearGain(state, owner, 10, true, []);
  expect(owner.survival.fear).toBe(20);
  applyArtifactFearGain(state, owner, 10, true, []);
  expect(owner.survival.fear).toBe(25);
  dispatchArtifactEvent(state, { kind: "roomStarted", token: beginArtifactEvent(state) });
  expect(owner.hp).toBe(owner.maxHp - 85);
});

test.each([0, 1] as const)("Unbroken Seal +%i reduces Fear and cancels one status per cooldown", (grade) => {
  const { state } = new Game(1, PARTY);
  const owner = state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("unbroken-seal");
  owner.equippedArtifacts[0]!.grade = grade;
  const { operations, limit } = getArtifactAtGrade("unbroken-seal", grade).rules![0]!;
  const seal = operations[0]!;
  if (seal.kind !== "fearGainRelief" || limit.kind !== "ownerTurn") throw new Error("Unexpected Unbroken Seal rule");
  owner.survival.fear = seal.threshold - 2;
  applyArtifactFearGain(state, owner, 1, true, []);
  expect(owner.survival.fear).toBe(seal.threshold - 1);
  owner.survival.fear = seal.threshold - 2;
  applyArtifactFearGain(state, owner, 3, true, []);
  expect(owner.survival.fear).toBeCloseTo(seal.threshold + 1 - seal.amount);
  const attempts = [0, 1].map(() => {
    const event = { kind: "harmfulStatusLanding" as const, ownerId: owner.id, canceled: false, token: beginArtifactEvent(state) };
    dispatchArtifactEvent(state, event);
    return event.canceled;
  });
  expect(attempts).toEqual([true, false]);
  owner.survival.fear = seal.threshold - 2;
  applyArtifactFearGain(state, owner, 3, true, []);
  expect(owner.survival.fear).toBe(seal.threshold + 1);
  for (let turn = 0; turn < limit.turns; turn++) advanceArtifactOwnerTurn(state, owner.id);
  owner.survival.fear = seal.threshold - 1;
  applyArtifactFearGain(state, owner, 1, true, []);
  expect(owner.survival.fear).toBeCloseTo(seal.threshold - seal.amount);
});

test("Festering Reliquary only spreads its rolled family after self-application", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  const enemy = spawnInto(game.ctx, "dungeon-rat");
  owner.equippedArtifacts = artifactFixtures("festering-reliquary");
  const roll = (values: number[]) => dispatchArtifactEvent(game.state, {
    kind: "ownerTurnStarted", ownerId: owner.id, enemies: [enemy], draw: () => values.shift() ?? 1,
    token: beginArtifactEvent(game.state),
  });
  roll([0.9, 0]);
  expect(enemy.activeStatusEffects).toEqual([]);
  roll([0, 0]);
  expect(owner.activeStatusEffects).toEqual([]);
  advanceArtifactOwnerTurn(game.state, owner.id);
  roll([0, 0.15]);
  expect(owner.activeStatusEffects[0]).toMatchObject({ statusEffectId: "poisoned", turnsRemaining: 2 });
  expect(enemy.activeStatusEffects[0]).toMatchObject({ statusEffectId: "poisoned", turnsRemaining: 2 });
  expect(enemy.activeStatusEffects[0]?.artifactOriginInstanceId).toBe(owner.equippedArtifacts[0]?.instanceId);
});

test("Serpent Ring poisons one random enemy each turn and boosts attacks against poison", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("serpent-ring");
  const first = spawnInto(game.ctx, "dungeon-rat");
  const second = spawnInto(game.ctx, "dungeon-rat");
  dispatchArtifactEvent(game.state, { kind: "ownerTurnStarted", ownerId: owner.id, enemies: [first, second],
    chooseEnemy: (enemies) => enemies[1]!, token: beginArtifactEvent(game.state) });
  expect(first.activeStatusEffects).toEqual([]);
  expect(second.activeStatusEffects[0]?.statusEffectId).toBe("poisoned-ii");
  const attack = prepareArtifactOffense(game.state, owner, new Set(), beginArtifactEvent(game.state),
    { basic: true, mpPaid: 0, magic: false, damaging: true, healing: false });
  expect(attack?.modifierFor(first).bonus ?? 0).toBe(0);
  expect(attack?.modifierFor(second).bonus).toBe(20);
});

test("Famine Cup discounts only below 40% MP and still blocks mana potions during cooldown", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[1]!;
  owner.equippedArtifacts = artifactFixtures("famine-cup");
  owner.maxMp = 100;
  owner.mp = 40;
  const spell = getEffectiveSkill(getSkill("fireball"), owner.level);
  expect(previewArtifactPayment(game.state, owner, spell).mp).toBe(spell.mpCost);
  owner.mp = 39;
  const discount = previewArtifactPayment(game.state, owner, spell);
  expect(discount.mp).toBe(Math.ceil(spell.mpCost * 0.6));
  discount.commit(beginArtifactEvent(game.state));
  expect(previewArtifactPayment(game.state, owner, spell).mp).toBe(spell.mpCost);
  expect(itemManaIsBlocked("small-mana-potion", owner)).toBe(true);
  resolveSkillEffect({ kind: "restoreMp", amount: 10 }, owner, owner, { log: [], fromConsumable: true });
  expect(owner.mp).toBe(39);
  resolveSkillEffect({ kind: "restoreMp", amount: 10 }, owner, owner, { log: [] });
  expect(owner.mp).toBe(49);
});

test("Grave Salt dispels a visible ordinary ward and leaves protected wards alone", () => {
  const game = new Game(1, PARTY);
  const owner = game.state.party[0]!;
  owner.equippedArtifacts = artifactFixtures("grave-salt-vial");
  const protectedEnemy = spawnInto(game.ctx, "dungeon-rat");
  const ordinaryEnemy = spawnInto(game.ctx, "dungeon-rat");
  const ward = { statusEffectId: "guard", turnsRemaining: 2 } as const;
  protectedEnemy.activeStatusEffects = [{ ...ward }];
  ordinaryEnemy.activeStatusEffects = [{ ...ward, protectedFromArtifactDispel: false }];
  const hit = (targets: typeof game.ctx.monsters) => dispatchArtifactEvent(game.state, { kind: "directActionResolved", ownerId: owner.id,
    token: beginArtifactEvent(game.state), mpPaid: 0, basic: true, magic: false, killed: false, hpLost: 10,
    affected: targets.map((enemy) => enemy.id), enemies: targets,
  });
  hit([protectedEnemy]);
  expect(protectedEnemy.activeStatusEffects).toHaveLength(1);
  hit([protectedEnemy, ordinaryEnemy]);
  expect(ordinaryEnemy.activeStatusEffects).toHaveLength(0);
  ordinaryEnemy.activeStatusEffects.push({ ...ward, protectedFromArtifactDispel: false });
  hit([ordinaryEnemy]);
  expect(ordinaryEnemy.activeStatusEffects).toHaveLength(1);
});

test("Recovery modifiers preserve the boundary between consumables and afflicted skill healing", () => {
  const game = new Game(1, PARTY);
  const [owner, ally] = game.state.party;
  owner!.equippedArtifacts = artifactFixtures("alchemists-stopcock", "surgeons-ledger");
  ally!.hp = 10;
  const fullMp = prepareArtifactRecovery(game.state, owner!, true, beginArtifactEvent(game.state))!;
  expect(fullMp.modifier(ally!, "mp", 10)).toBe(0);
  fullMp.finish([]);
  const healthy = prepareArtifactRecovery(game.state, owner!, false, beginArtifactEvent(game.state))!;
  expect(healthy.modifier(ally!, "hp", 10)).toBe(0);
  healthy.finish([]);
  ally!.mp = 0;
  ally!.activeStatusEffects.push({ statusEffectId: "poisoned", turnsRemaining: 3 });
  const item = prepareArtifactRecovery(game.state, owner!, true, beginArtifactEvent(game.state))!;
  expect(item.modifier(ally!, "mp", 10)).toBe(40);
  item.finish([]);
  expect(ally!.activeStatusEffects).toHaveLength(1);
  const skill = prepareArtifactRecovery(game.state, owner!, false, beginArtifactEvent(game.state))!;
  expect(skill.modifier(ally!, "mp", 10)).toBe(0);
  expect(skill.modifier(ally!, "hp", 10)).toBe(40);
  skill.finish([]);
  expect(ally!.activeStatusEffects).toHaveLength(0);
  expect(prepareArtifactRecovery(game.state, owner!, false, beginArtifactEvent(game.state))).toBeUndefined();
});
