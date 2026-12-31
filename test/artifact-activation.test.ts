import { expect, test } from "bun:test";
import { getArtifact, getArtifactAtGrade } from "../src/data/artifacts";
import { getSkill, getClass } from "../src/data/classes";
import { grantArtifactShield, totalArtifactShield } from "../src/engine/artifactEffects";
import { advanceArtifactOwnerTurn, applyArtifactFearGain, expirePreparedArtifacts, initializeArtifactRoom, splitHostileDamage, beginArtifactEvent, dispatchArtifactEvent, prepareArtifactOffense } from "../src/engine/artifactRuntime";
import { applySkillEffects, spawnAdditionalSummon, startCombat, queueItemAction } from "../src/engine/combat";
import { Game } from "../src/engine/game";
import { characterBaseStats, recomputeCharacterStats } from "../src/engine/party";
import { resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import type { ArtifactAttackProfile, ArtifactEvent, Character, Id, LogEntry, Monster } from "../src/types";
import { artifactFixtures, spawnInto, pinData, pinAbility, AUTO_STRIKE } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";

pinAbility("lodestone", AUTO_STRIKE);

pinData(
  [getArtifact("warriors-necklace"), { rules: { 0: { conditions: { 0: { turns: 2 } }, operations: { 0: { flatDamage: 10 } } } } }],
  [getArtifact("ancient-sword"), { rules: { 0: { operations: { 0: { percent: 20, threshold: 75 } } } } }],
  [getArtifact("eternal-vial"), { rules: { 0: { conditions: { 0: { threshold: 35 } }, operations: { 0: { percent: 15 } } } } }],
  [getArtifact("spiked-cloak"), { rules: { 0: { operations: { 0: { percent: 50 } } } } }],
  [getArtifact("thunder-totem"), { rules: { 0: { operations: { 0: { percent: 60 } } } } }],
  [getArtifact("armor-of-wholeness"), { rules: { 0: { operations: { 0: { percent: 25 } } } } }],
  [getArtifact("bloodthirsty-blade"), { rules: { 0: { operations: { 0: { percent: 10 } } } } }],
  [getArtifact("phantom-step"), { rules: { 0: { operations: { 0: { turns: 2 } } } } }],
  [getArtifact("immortal-heart"), { rules: { 0: { conditions: { 0: { threshold: 40 } }, operations: { 0: { shieldPercent: 25 } } }, 1: { operations: { 0: { percent: 25 } } } } }],
  [getArtifact("blackened-locket"), { rules: { 0: { operations: { 0: { percent: 40, threshold: 40 } } } } }],
  [getArtifact("shackle-of-hunger"), { rules: { 0: { operations: { 0: { paidPenalty: 15, percent: 50 } } } } }],
  [getArtifact("bundle-of-undelivered-letters"), { rules: { 0: { operations: { 0: { percent: 30 } } } } }],
  [getArtifact("snapped-ritual-blade"), { rules: { 1: { operations: { 0: { percent: 40 } } } } }],
  [getArtifact("fused-twin-coins"), { rules: { 0: { operations: { 0: { percent: 50 } } } } }],
  [getArtifact("torn-lock-plate"), { rules: { 0: { operations: { 0: { basePercent: 1 } } } } }],
  [getArtifact("resonant-tuning-fork"), { rules: { 0: { operations: { 0: { percent: 25 } } } } }],
  [getArtifact("bitter-root-charm"), { rules: { 0: { operations: { 0: { percent: 6 } } } } }],
  [getArtifact("hunters-tally-stick"), { rules: { 0: { operations: { 0: { percent: 30, threshold: 35 } } } } }],
  [getArtifact("censer-of-ash"), { rules: { 0: { operations: { 0: { percent: 15 } } } } }],
  [getArtifact("oathkeepers-buckle"), { rules: { 0: { operations: { 0: { percent: 20 } } } } }],
  [getArtifact("linen-wrist-wrap"), { rules: { 0: { operations: { 0: { maxPercent: 5 } } } } }],
  [getArtifact("hollow-reed"), { rules: { 0: { operations: { 0: { percent: 6 } } } } }],
  [getArtifact("mourners-bell"), { rules: { 0: { operations: { 0: { amount: 10 } } } } }],
  [getArtifact("padded-bracer"), { rules: { 0: { operations: { 0: { percent: 30 } } } } }],
  [getArtifact("iron-heel"), { rules: { 0: { operations: { 0: { percent: 25 } } } } }],
  [getArtifact("copper-prayer-bead"), { rules: { 0: { operations: { 0: { amount: 12 } } } } }],
  [getArtifact("soot-stained-lens"), { rules: { 0: { operations: { 0: { percent: 25 } } } } }],
  [getArtifact("covenant-of-ashes"), { rules: { 0: { operations: { 0: { healingPercent: 35, percent: 35, threshold: 40 } } } } }],
  [getArtifact("ashbound-brooch"), { rules: { 0: { operations: { 0: { percent: 35 } } } } }],
  [getArtifact("heart-of-the-furnace"), { rules: { 0: { operations: { 0: { threshold: 15 } } } } }],
  [getArtifact("loom-of-last-breaths"), { rules: { 0: { operations: { 0: { percent: 12, shieldPercent: 10 } } } } }],
  [getArtifact("ember-wick"), { rules: { 0: { operations: { 0: { faithCost: 1, turns: 2 } } } } }],
  [getArtifact("sealed-retort"), { rules: { 0: { operations: { 0: { maxPercent: 8 } } } } }],
  [getArtifact("leaden-mantle"), { rules: { 0: { operations: { 0: { percent: 35 } } } } }],
  [getArtifact("crown-of-the-unburied"), { rules: { 0: { operations: { 0: { percent: 90, shieldPercent: 12 } } } } }],
  [BALANCE.artifacts, { shieldCeilingBaseHpPercent: 30 }],
  [getClass("knight"), { baseMaxMp: 30 }],
  [getClass("mage"), { baseAttack: 3, baseMagicPower: 16, baseMaxHp: 75, baseMaxMp: 60 }],
);

type EventInput = { [K in ArtifactEvent["kind"]]: Omit<Extract<ArtifactEvent, { kind: K }>, "token"> }[ArtifactEvent["kind"]];
type EventFields<K extends ArtifactEvent["kind"]> = Partial<Omit<Extract<ArtifactEvent, { kind: K }>, "kind" | "token">>;
const basic: ArtifactAttackProfile = { basic: true, mpPaid: 0, magic: false, damaging: true, healing: false };
const spell: ArtifactAttackProfile = { ...basic, basic: false, mpPaid: 20, magic: true };

function equipped(artifact: Id, classId = "mage") {
  const game = new Game(1, [classId, "knight", "rogue", "acolyte"]);
  const { state } = game;
  const [owner, ally, other] = state.party as [Character, Character, Character, Character];
  const enemies = [spawnInto(game.ctx, "dungeon-rat"), spawnInto(game.ctx, "dungeon-rat")];
  const [enemy, second] = enemies as [Monster, Monster];
  for (const target of enemies) Object.assign(target, { hp: 1000, maxHp: 1000, defense: 0 });
  owner.equippedArtifacts = artifactFixtures(artifact);
  const token = () => beginArtifactEvent(state);
  const emit = <E extends EventInput>(input: E): E => {
    const event = { ...input, token: token() };
    dispatchArtifactEvent(state, event);
    return event;
  };
  const direct = (overrides: EventFields<"directActionResolved"> = {}) => emit({
    kind: "directActionResolved", ownerId: owner.id, enemies: [enemy, second], affected: [enemy.id],
    hpLost: 30, mpPaid: 0, magic: false, basic: true, killed: false, ...overrides,
  });
  const hostile = (overrides: EventFields<"hostileDamage"> = {}) => emit({
    kind: "hostileDamage", direct: true, attacker: enemy, enemies,
    targets: [{ target: owner, hpLost: 30, shieldAbsorbed: 0 }], ...overrides,
  });
  const turn = (overrides: EventFields<"ownerTurnStarted"> = {}) => emit({ kind: "ownerTurnStarted", ownerId: owner.id, ...overrides });
  const offense = (profile = basic, actor = owner) => prepareArtifactOffense(state, actor, new Set(), token(), profile);
  const inflict = (target: Character | Monster, statusEffectId: Id, durationTurns = 3) =>
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns }, owner, target, { log: [] });
  return { game, state, owner, ally, other, enemy, second, enemies, token, emit, direct, hostile, turn, offense, inflict };
}

test.each([
  ["iron-gauntlet", "gauntlet-momentum"],
  ["venomous-dagger-relic", "magic-poison"],
] as const)("%s requires its qualifying direct damage result", (artifact, statusId) => {
  const { owner, enemy, direct } = equipped(artifact);
  const target = artifact === "iron-gauntlet" ? owner : enemy;
  const rejected = artifact === "iron-gauntlet" ? { magic: true, physicalDamage: false } : { affected: [], hpLost: 0 };
  direct(rejected);
  expect(target.activeStatusEffects).toEqual([]);
  direct();
  expect(target.activeStatusEffects).toContainEqual(expect.objectContaining({ statusEffectId: statusId }));
});

test("Warrior's Necklace arms the next basic attack after a qualifying hit", () => {
  const { state, owner, enemy, hostile, offense } = equipped("warriors-necklace");
  hostile({ direct: false });
  expect(offense()?.modifierFor(enemy).bonus ?? 0).toBe(0);
  advanceArtifactOwnerTurn(state, owner.id);
  advanceArtifactOwnerTurn(state, owner.id);
  hostile({ enemyHit: true });
  const attack = offense()!;
  expect(attack.modifierFor(enemy).offensiveStatBonus).toBe(10 + Math.round(characterBaseStats(owner).attack * 0.25));
  attack.recordHpDamage(enemy.id);
  expect(offense()?.modifierFor(enemy).bonus ?? 0).toBe(0);
});

test("Eternal Vial heals the wearer at 35% HP after a hostile tick", () => {
  const { owner, hostile } = equipped("eternal-vial");
  owner.hp = Math.floor(owner.maxHp * 0.35) + 1;
  const above = owner.hp;
  hostile();
  expect(owner.hp).toBe(above);
  owner.hp--;
  const injured = owner.hp;
  hostile({ direct: false });
  expect(owner.hp - injured).toBe(Math.round(characterBaseStats(owner).maxHp * 0.15));
});

test.each([
  ["spiked-cloak", 40, false],
  ["ashbound-brooch", 35, true],
] as const)("%s counters an eligible attacker and ignores its near miss", (artifact, percent, requiresAffliction) => {
  const { owner, enemy, second, hostile } = equipped(artifact);
  const targets = [{ target: owner, hpLost: 30, shieldAbsorbed: 0, afflicted: false }];
  hostile({ direct: requiresAffliction, targets });
  expect(enemy.hp).toBe(enemy.maxHp);
  targets[0]!.afflicted = true;
  hostile({ targets });
  const base = characterBaseStats(owner);
  const expected = artifact === "spiked-cloak" ? Math.min(Math.round(30 * percent / 100), Math.round(base.attack * 0.6))
    : Math.round(Math.max(base.attack, base.magicPower) * percent / 100);
  expect(enemy.maxHp - enemy.hp).toBe(expected);
  expect(second.hp).toBe(second.maxHp);
});

test("Guardian's Scale ignores shield-only damage before raising Defense on real HP loss", () => {
  const { owner, hostile } = equipped("guardians-scale");
  hostile({ targets: [{ target: owner, hpLost: 0, shieldAbsorbed: 30 }] });
  expect(owner.activeStatusEffects).toEqual([]);
  hostile();
  expect(owner.activeStatusEffects).toContainEqual(expect.objectContaining({
    statusEffectId: "scale-guard", appliedAmounts: { defense: Math.round(characterBaseStats(owner).defense * 0.35) },
  }));
});

test("Oathkeeper's Buckle needs the highest-aggro bearer and an injured ally", () => {
  const { owner, ally, hostile } = equipped("oathkeepers-buckle");
  ally.hp = Math.floor(ally.maxHp / 2) - 1;
  const hit = (highestAggro: boolean) => hostile({ enemyHit: true, targets: [{ target: owner, hpLost: 30, shieldAbsorbed: 0, highestAggro }] });
  hit(false);
  expect(totalArtifactShield(owner)).toBe(0);
  hit(true);
  expect(totalArtifactShield(owner)).toBe(Math.round(owner.hp * 0.2));
  expect(totalArtifactShield(ally)).toBe(0);
});

test("Hollow Reed restores MP only while the struck wearer is calm", () => {
  const { owner, hostile } = equipped("hollow-reed");
  owner.mp = 0;
  owner.survival.fear = 80;
  hostile();
  expect(owner.mp).toBe(0);
  owner.survival.fear = 0;
  hostile();
  expect(owner.mp).toBe(Math.round(characterBaseStats(owner).maxMp * 0.06));
});

test("Heart of the Furnace ignores indirect damage and bursts on accumulated direct loss", () => {
  const { owner, enemies, hostile } = equipped("heart-of-the-furnace");
  const threshold = Math.ceil(characterBaseStats(owner).maxHp * 0.15);
  const lost = (hpLost: number) => [{ target: owner, hpLost, shieldAbsorbed: 0 }];
  hostile({ direct: false, targets: lost(threshold) });
  hostile({ targets: lost(threshold - 1) });
  expect(enemies.map((enemy) => enemy.maxHp - enemy.hp)).toEqual([0, 0]);
  hostile({ targets: lost(1) });
  const burst = Math.round(characterBaseStats(owner).attack * 0.65);
  expect(enemies.map((enemy) => enemy.maxHp - enemy.hp)).toEqual([burst, burst]);
});

test("Thunder Totem strikes a selected enemy when the owner starts a turn with targets", () => {
  const { owner, enemy, second, enemies, turn } = equipped("thunder-totem");
  turn({ enemies: [], chooseEnemy: () => second });
  expect(second.hp).toBe(second.maxHp);
  turn({ enemies, chooseEnemy: () => second });
  expect(second.maxHp - second.hp).toBe(Math.round(characterBaseStats(owner).magicPower * 0.6));
  expect(enemy.hp).toBe(enemy.maxHp);
});

test("Armor of Wholeness reduces the first two direct hits during its turn", () => {
  const { owner, turn, emit } = equipped("armor-of-wholeness");
  const hit = () => emit({ kind: "hostileHit", ownerId: owner.id, damage: 100, singleTarget: false, blocked: 0, used: new Set<string>() }).blocked;
  expect(hit()).toBe(0);
  turn();
  expect([hit(), hit(), hit()]).toEqual([25, 25, 0]);
});

test.each([
  ["leaden-mantle", 40, 39, 0.65, 0],
  ["iron-heel", 100, 100, 0.75, 0],
] as const)("%s mitigates only its qualifying incoming action", (artifact, rejectedHp, acceptedHp, multiplier, shield) => {
  const { owner, emit } = equipped(artifact);
  owner.maxHp = 100;
  const hit = (hp: number, attackerSpeed: number) => {
    owner.hp = hp;
    return emit({ kind: "hostileActionStarted", targets: [{ target: owner }], mitigation: new Map(), attackerSpeed }).mitigation.get(owner.id);
  };
  expect(hit(rejectedHp, owner.speed)).toBeUndefined();
  expect(totalArtifactShield(owner)).toBe(0);
  expect(hit(acceptedHp, owner.speed + 1)).toBe(multiplier);
  expect(totalArtifactShield(owner)).toBe(Math.round(characterBaseStats(owner).maxHp * shield / 100));
});

test("Immortal Heart shields on crossing and mitigates only while shielded", () => {
  const { owner, emit, hostile } = equipped("immortal-heart");
  owner.maxHp = 100; owner.hp = 39;
  const hit = () => emit({ kind: "hostileHit", ownerId: owner.id, damage: 100, singleTarget: true, blocked: 0, used: new Set<string>() }).blocked;
  expect(hit()).toBe(0);
  hostile({ enemyHit: true, targets: [{ target: owner, hpBefore: 41, hpAfter: 39, hpLost: 2, shieldAbsorbed: 0 }] });
  expect(totalArtifactShield(owner)).toBe(Math.round(characterBaseStats(owner).maxHp * 0.25));
  expect(hit()).toBe(25);
});

test("Padded Bracer blocks an actual heavy hit at the base-HP threshold", () => {
  const { owner, emit } = equipped("padded-bracer");
  const threshold = Math.ceil(characterBaseStats(owner).maxHp * 0.15);
  const hit = (damage: number) => emit({ kind: "hostileHit", ownerId: owner.id, damage, singleTarget: false, blocked: 0, used: new Set<string>() }).blocked;
  expect(hit(threshold - 1)).toBe(0);
  expect(hit(threshold)).toBe(Math.round(threshold * 0.3));
});

test("Phantom Step marks the attacker after a dodge", () => {
  const { owner, enemy, second, emit } = equipped("phantom-step");
  emit({ kind: "evadableHit", ownerId: owner.id, evaded: true });
  expect(enemy.activeStatusEffects).toEqual([]);
  const event = emit({ kind: "evadableHit", ownerId: owner.id, evaded: false as boolean, attacker: enemy });
  expect(event.evaded).toBe(true);
  expect(enemy.activeStatusEffects[0]).toMatchObject({ statusEffectId: "phantom-mark", turnsRemaining: 2 });
  expect(second.activeStatusEffects).toEqual([]);
});

test.each([
  ["crown-of-destruction", { ultimate: false }, { ultimate: true }, true],
  ["chipped-cleaver", { killed: true, basic: false }, { killed: true, basic: true }, false],
  ["stormglass-orb", { magic: true, mpPaid: 0 }, { magic: true, mpPaid: 20 }, false],
] as const)("%s strikes only after its qualifying action", (artifact, rejected, accepted, hitsBoth) => {
  const { enemy, second, direct } = equipped(artifact);
  if (artifact === "chipped-cleaver") enemy.hp = 0;
  const hp = enemy.hp;
  const targets = { affected: [enemy.id, second.id], magicDamagedEnemies: [second.id] };
  direct({ ...targets, ...rejected });
  expect([enemy.hp, second.hp]).toEqual([hp, second.maxHp]);
  direct({ ...targets, ...accepted });
  expect(second.hp).toBeLessThan(second.maxHp);
  if (hitsBoth) expect(enemy.hp).toBeLessThan(hp);
  else expect(enemy.hp).toBe(hp);
});

test("Bloodthirsty Blade trades one Bleeding stack for HP after a physical hit", () => {
  const { owner, enemy, direct, inflict } = equipped("bloodthirsty-blade");
  owner.hp = 1;
  inflict(enemy, "bleeding", 2);
  direct({ magic: true });
  expect(owner.hp).toBe(1);
  expect(enemy.activeStatusEffects[0]?.turnsRemaining).toBe(2);
  direct();
  expect(owner.hp - 1).toBe(Math.round(characterBaseStats(owner).maxHp * 0.1));
  expect(enemy.activeStatusEffects).toEqual([]);
});

test.each([0, 1] as const)("Runner's Ankle Cord +%i grants momentum only for a slower victim", (grade) => {
  const { state, owner, direct } = equipped("runners-ankle-cord", "viking");
  owner.equippedArtifacts[0]!.grade = grade;
  const momentum = getArtifactAtGrade("runners-ankle-cord", grade).rules![0]!.operations[0]!;
  if (momentum.kind !== "speedKillMomentum") throw new Error(momentum.kind);
  owner.level = 100;
  recomputeCharacterStats(owner, state.satiety, state.boon);
  const { attack, speed } = owner;
  direct({ killed: true, killedSlowerEnemy: false });
  expect(owner.activeStatusEffects).toEqual([]);
  direct({ killed: true, killedSlowerEnemy: true });
  expect(owner.activeStatusEffects.map(({ statusEffectId }) => statusEffectId).sort())
    .toEqual(["runner-momentum-attack", "runner-momentum-speed"]);
  expect(owner.attack).toBe(attack + Math.round(characterBaseStats(owner).attack * momentum.percent / 100));
  expect(owner.speed).toBe(speed + 1);
});

test("Fused Twin Coins splits linked ally enemy damage before Defense once per round", () => {
  const { state, owner, ally, other, enemies } = equipped("fused-twin-coins");
  other.isAlive = false; state.party[3]!.isAlive = false;
  state.currentRoomId = state.floor.rooms.find((room) => room.id !== state.currentRoomId)!.id;
  initializeArtifactRoom(state, enemies, () => 0);
  const hit = [{ targetId: ally.id, damageBeforeDefense: 100 }];
  expect(splitHostileDamage(state, 1, hit, false, "dot")).toEqual(hit);
  expect(splitHostileDamage(state, 1, hit, true, "enemy")).toEqual([
    { targetId: ally.id, damageBeforeDefense: 50 }, { targetId: owner.id, damageBeforeDefense: 50 },
  ]);
  expect(splitHostileDamage(state, 2, hit, true, "enemy")).toEqual(hit);
});

test("Resonant Tuning Fork marks two actual magic hits from a single paid action", () => {
  const { owner, ally, enemy, second, direct, offense } = equipped("resonant-tuning-fork");
  direct({ magic: true, mpPaid: 20, magicDamagedEnemies: [enemy.id] });
  expect(enemy.activeStatusEffects).toEqual([]);
  direct({ magic: true, mpPaid: 20, magicDamagedEnemies: [enemy.id, second.id] });
  for (const target of [enemy, second]) {
    expect(target.activeStatusEffects[0]?.resonance).toMatchObject({ ownerId: owner.id, percent: 25 });
  }
  const spellFollowUp = offense(spell, ally)!;
  expect(spellFollowUp.modifierFor(enemy).bonus).toBe(25);
  spellFollowUp.recordHpDamage(enemy.id);
  spellFollowUp.finish([]);
  expect(enemy.activeStatusEffects).toEqual([]);
  expect(second.activeStatusEffects).toHaveLength(1);
});

test("Ossuary Lantern reacts to non-Hex DoT deaths", () => {
  const { enemy, second, emit } = equipped("ossuary-lantern");
  enemy.hp = 0;
  emit({ kind: "enemyDied", enemy, enemies: [enemy, second], deathBy: "dot", deathStatusEffectId: "hexed" });
  expect(second.hp).toBe(second.maxHp);
  emit({ kind: "enemyDied", enemy, enemies: [enemy, second], deathBy: "dot", deathStatusEffectId: "burning" });
  expect(second.hp).toBeLessThan(second.maxHp);
});

test("Vessel of the Black Tide bursts on an owner turn and preserves poison rank", () => {
  const { owner, enemies, enemy, turn, inflict, emit } = equipped("vessel-of-the-black-tide");
  inflict(owner, "poisoned-ii");
  emit({ kind: "enemyDied", enemy, enemies, deathBy: "dot", deathStatusEffectId: "poisoned" });
  expect(enemy.hp).toBe(enemy.maxHp);
  turn({ enemies });
  expect(enemy.hp).toBeLessThan(enemy.maxHp);
  expect(enemy.activeStatusEffects[0]?.statusEffectId).toBe("poisoned-ii");
});

test.each(["dismissal", "expiry", "hostile death"] as const)("Crown of the Unburied handles clone %s", (cause) => {
  function depart(withCrown: boolean) {
    const game = new Game(1, ["ninja", "knight", "rogue", "acolyte"]);
    const owner = game.state.party[0]!;
    if (withCrown) owner.equippedArtifacts = artifactFixtures("crown-of-the-unburied");
    const enemy = spawnInto(game.ctx, "dungeon-rat");
    Object.assign(enemy, { hp: 1000, maxHp: 1000, defense: 0, attack: 0, speed: 1000 });
    const combat = game.state.combat = startCombat(game.state.currentRoomId, [enemy.id], game.ctx, false);
    const effect = { kind: "summon", summonCastId: "shadow-clone" } as const;
    const summon = spawnAdditionalSummon(effect, owner, combat, game.ctx, [])!;
    game.ctx.rng.next = () => 0.5;
    if (cause === "dismissal") {
      const recast = { ...getSkill("shadow-strike"), effects: [effect] };
      applySkillEffects(recast, owner, [], combat, game.ctx, combat.log);
    } else {
      if (cause === "expiry") summon.actionsTaken = summon.maxActions - 1;
      else {
        summon.hp = 1;
        enemy.attack = 100;
        enemy.activeStatusEffects.push({ statusEffectId: "provoked", sourceId: summon.id, turnsRemaining: 2 });
      }
      game.resolve();
      if (cause === "hostile death") expect(summon.hostileDeath).toBe(true);
    }
    expect(combat.combatants.some(({ ref }) => ref.id === summon.id)).toBe(false);
    return { damage: enemy.maxHp - enemy.hp, shield: totalArtifactShield(owner), base: characterBaseStats(owner) };
  }
  const baseline = depart(false);
  const equipped = depart(true);
  expect(equipped.damage - baseline.damage).toBe(cause === "dismissal" ? 0 : Math.round(equipped.base.attack * 0.9));
  expect(equipped.shield).toBe(cause === "dismissal" ? 0 : Math.round(equipped.base.maxHp * 0.12));
});

test.each([
  ["ancient-sword", 75, 76, 20, undefined],
  ["hunters-tally-stick", 36, 35, 0, 30],
] as const)("%s respects its exact target HP boundary", (artifact, rejected, accepted, bonus, armorBypass) => {
  const { enemy, offense } = equipped(artifact);
  enemy.maxHp = 100;
  enemy.hp = rejected;
  expect(offense()!.modifierFor(enemy)).toEqual({ bonus: 0, penalty: 0 });
  enemy.hp = accepted;
  const action = offense()!;
  expect(action.modifierFor(enemy)).toMatchObject({ bonus, penalty: 0 });
  expect(action.modifierFor(enemy).armorBypass).toBe(armorBypass);
  action.recordHpDamage(enemy.id);
});

test("Snapped Ritual Blade boosts paid attacks against its marked enemy", () => {
  const { state, owner, enemy, second, enemies, offense } = equipped("snapped-ritual-blade");
  state.currentRoomId = state.floor.rooms.find((room) => room.id !== state.currentRoomId)!.id;
  initializeArtifactRoom(state, enemies, () => 0);
  expect(offense(basic)!.modifierFor(enemy).bonus).toBe(0);
  const paid = { ...basic, basic: false, mpPaid: 20, skillId: "slash" };
  expect(offense(paid)!.modifierFor(second).bonus).toBe(0);
  expect(offense(paid)!.modifierFor(enemy).bonus).toBe(40);
});

test("Censer of Ash counts harmful status families on a paid spell", () => {
  const { enemy, offense, inflict } = equipped("censer-of-ash");
  inflict(enemy, "fortify");
  expect(offense(spell)!.modifierFor(enemy).bonus).toBe(0);
  inflict(enemy, "poisoned");
  inflict(enemy, "bleeding");
  const action = offense(spell)!;
  expect(action.modifierFor(enemy).bonus).toBe(30);
  action.recordHpDamage(enemy.id);
});

test("Blackened Locket uses the wearer's HP when the action starts", () => {
  const { owner, enemy, offense } = equipped("blackened-locket");
  owner.maxHp = 100;
  expect(offense({ ...basic, startingHp: 41 })!.modifierFor(enemy).bonus).toBe(0);
  expect(offense({ ...basic, startingHp: 40 })!.modifierFor(enemy).bonus).toBe(40);
});

test("Shackle of Hunger boosts a basic attack and penalizes paid damage", () => {
  const { enemy, offense } = equipped("shackle-of-hunger");
  expect(offense(spell)!.modifierFor(enemy)).toEqual({ bonus: 0, penalty: 15 });
  expect(offense()!.modifierFor(enemy)).toEqual({ bonus: 50, penalty: 0 });
});

test("Soot-Stained Lens requires an unafflicted wearer using paid magic", () => {
  const { owner, enemy, offense, inflict } = equipped("soot-stained-lens");
  inflict(owner, "poisoned");
  expect(offense(spell)!.modifierFor(enemy).bonus).toBe(0);
  owner.activeStatusEffects = [];
  expect(offense({ ...spell, mpPaid: 0 })!.modifierFor(enemy).bonus).toBe(0);
  expect(offense(spell)!.modifierFor(enemy).bonus).toBe(25);
});

test("Covenant of Ashes grants damage and healing below 40 Faith", () => {
  const { state, enemy, offense } = equipped("covenant-of-ashes");
  state.faith = 40;
  const supportSpell = { ...spell, healing: true };
  expect(offense(supportSpell)!.modifierFor(enemy).bonus).toBe(0);
  expect(offense(supportSpell)!.healingBonus).toBe(0);
  state.faith = 39;
  const action = offense(supportSpell)!;
  expect(action.modifierFor(enemy).bonus).toBe(35);
  expect(action.healingBonus).toBe(35);
});

test("Scholar's Insight restores MP to a single-target skill recipient", () => {
  const { owner, ally, other, emit } = equipped("scholars-insight");
  owner.mp = ally.mp = other.mp = 0;
  const use = (skillTargetType: "singleAlly" | "allAllies", allyTargetIds: Id[]) => emit({ kind: "ownSkillExecuted", ownerId: owner.id,
    skillId: "heal", mpPaid: 0, targets: [], skillTargetType, allyTargetIds });
  use("allAllies", [ally.id, other.id]);
  expect([ally.mp, other.mp]).toEqual([0, 0]);
  use("singleAlly", [ally.id]);
  expect([ally.mp, other.mp]).toEqual([Math.round(characterBaseStats(ally).maxMp * 0.06), 0]);
});

test("Sealed Retort refunds only a paid cast that inflicted Poison", () => {
  const { owner, emit } = equipped("sealed-retort");
  owner.mp = 0;
  const paid = (id: Id) => emit({ kind: "paidSkillExecuted", ownerId: owner.id, mpPaid: 20, ordinary: true, inflictedStatuses: [id] });
  paid("bleeding");
  expect(owner.mp).toBe(0);
  paid("poisoned");
  expect(owner.mp).toBe(Math.round(characterBaseStats(owner).maxMp * 0.08));
});

test("Bundle of Undelivered Letters reduces Fear gained by a buffed ally", () => {
  const { state, owner, ally, other, emit } = equipped("bundle-of-undelivered-letters");
  ally.survival.fear = other.survival.fear = 40;
  emit({ kind: "ownSkillExecuted", ownerId: owner.id, skillId: "heal", mpPaid: 0, targets: [], skillTargetType: "singleAlly", buffedAllyIds: [ally.id] });
  applyArtifactFearGain(state, ally, 10, true, []);
  applyArtifactFearGain(state, other, 10, true, []);
  expect([ally.survival.fear, other.survival.fear]).toEqual([47, 50]);
});

test.each([0, 1] as const)("Signal Whistle +%i favors an unspent attacker and respects expiry and cooldown", (grade) => {
  const { state, owner, ally, other, enemy, emit, offense } = equipped("signal-whistle");
  owner.equippedArtifacts[0]!.grade = grade;
  const { operations, limit } = getArtifactAtGrade("signal-whistle", grade).rules![0]!;
  const inspire = operations[0]!;
  if (inspire.kind !== "inspireQueuedAttacker" || limit.kind !== "ownerTurn") throw new Error("Unexpected Signal Whistle rule");
  const relieve = (recipients: Id[]) => emit({ kind: "skillRelievedFear", ownerId: owner.id, recipients, attackers: [
    { id: ally.id, acted: true, offense: 100 }, { id: other.id, acted: false, offense: 20 },
  ] });
  relieve([owner.id]);
  expect(offense(basic, other)?.modifierFor(enemy).bonus ?? 0).toBe(0);
  relieve([ally.id, other.id]);
  expect(offense(basic, ally)?.modifierFor(enemy).bonus ?? 0).toBe(0);
  const currentBonus = () => offense(basic, other)?.modifierFor(enemy).bonus ?? 0;
  for (let turn = 0; turn < inspire.turns; turn++) {
    expect(currentBonus()).toBe(inspire.percent);
    advanceArtifactOwnerTurn(state, other.id);
    expirePreparedArtifacts(state, other.id);
  }
  expect(currentBonus()).toBe(0);
  for (let turn = 1; turn < limit.turns; turn++) advanceArtifactOwnerTurn(state, owner.id);
  relieve([other.id]);
  expect(currentBonus()).toBe(0);
  advanceArtifactOwnerTurn(state, owner.id);
  relieve([other.id]);
  expect(currentBonus()).toBe(inspire.percent);
});

test("Mourner's Bell reduces Fear for allies on the wearer's killing skill", () => {
  const { owner, ally, other, emit } = equipped("mourners-bell");
  owner.survival.fear = ally.survival.fear = other.survival.fear = 50;
  const killingSkill = (ownerId: Id) => emit({ kind: "skillKilled", ownerId, skillId: "fireball" });
  killingSkill(ally.id);
  expect([owner.survival.fear, ally.survival.fear, other.survival.fear]).toEqual([50, 50, 50]);
  killingSkill(owner.id);
  expect([owner.survival.fear, ally.survival.fear, other.survival.fear]).toEqual([50, 40, 40]);
});

test("Copper Prayer Bead starts calming the wearer at 60 Faith", () => {
  const { state, owner, turn } = equipped("copper-prayer-bead");
  owner.survival.fear = 80;
  state.faith = 59;
  turn();
  expect(owner.survival.fear).toBe(80);
  state.faith = 60;
  turn();
  expect(owner.survival.fear).toBe(68);
});

test("Bitter Root Charm removes the oldest affliction and heals the wearer", () => {
  const { owner, turn, inflict } = equipped("bitter-root-charm");
  owner.hp = 1;
  inflict(owner, "fortify");
  turn();
  expect(owner.hp).toBe(1);
  inflict(owner, "poisoned");
  inflict(owner, "bleeding");
  turn();
  expect(owner.hp - 1).toBe(Math.round(characterBaseStats(owner).maxHp * 0.06));
  expect(owner.activeStatusEffects.map(({ statusEffectId }) => statusEffectId)).toEqual(["fortify", "bleeding"]);
});

test("Torn Lock-Plate creates a growing shield on damage, not cleansing", () => {
  const { owner, ally, hostile, emit } = equipped("torn-lock-plate");
  emit({ kind: "statusesCleansed", ownerId: ally.id, ordinary: true,
    removed: [{ targetId: owner.id, statusEffectId: "poisoned", remainingTurns: 3 }] });
  expect(totalArtifactShield(owner)).toBe(0);
  hostile({ enemyHit: true, sourceKind: "enemy" });
  expect(totalArtifactShield(owner)).toBe(Math.max(1, Math.round(owner.maxHp * 0.01)));
});

test("Torn Lock-Plate ignores self-cost damage", () => {
  const { owner, hostile } = equipped("torn-lock-plate");
  hostile({ sourceKind: "selfCost" });
  expect(totalArtifactShield(owner)).toBe(0);
});

test("Ember Wick spends one Faith on an eligible enemy skill", () => {
  const { state, owner, enemy, emit } = equipped("ember-wick");
  state.faith = 59;
  emit({ kind: "ownSkillExecuted", ownerId: owner.id, skillId: "fireball", mpPaid: 20, targets: [enemy], skillTargetType: "singleEnemy", draw: () => 0 });
  expect(state.faith).toBe(58);
  expect(enemy.activeStatusEffects[0]).toMatchObject({ statusEffectId: "holy-burn", turnsRemaining: 2 });
});

test.each(["linen-wrist-wrap", "loom-of-last-breaths"] as const)(
  "%s requires effective skill recovery and applies its particular follow-up",
  (artifact) => {
    const { owner, ally, emit } = equipped(artifact);
    owner.hp = ally.hp = 1;
    ally.survival.fear = 50;
    const recovered = (effectiveHp: number) => emit({ kind: "skillHealed", ownerId: owner.id, ordinary: true,
      recipients: [{ targetId: ally.id, preHealHpShare: 0.3, effectiveHp, effectiveNoncriticalHp: effectiveHp }] });
    const result = () => [owner.hp, ally.hp, ally.survival.fear, totalArtifactShield(ally)];
    const ownerBaseHp = characterBaseStats(owner).maxHp;
    const allyBaseHp = characterBaseStats(ally).maxHp;
    const expected = {
      "linen-wrist-wrap": [1 + Math.round(ownerBaseHp * 0.05), 1, 50, 0],
      "loom-of-last-breaths": [1, 1 + Math.round(allyBaseHp * 0.12), 50, Math.round(allyBaseHp * 0.1)],
    };
    recovered(0);
    expect(result()).toEqual([1, 1, 50, 0]);
    recovered(30);
    expect(result()).toEqual(expected[artifact]);
  },
);


test("Vigil Cloth restores one partially damaged shield, not a fully broken shield", () => {
  const { owner, hostile } = equipped("vigil-cloth");
  hostile({ enemyHit: true, targets: [{ target: owner, hpLost: 1, shieldAbsorbed: 0 }] });
  expect(totalArtifactShield(owner)).toBe(0);
  grantArtifactShield(owner, { artifactInstanceId: "fixture", amount: 20, turnsRemaining: 1, originalTurnsRemaining: 3 }, owner.maxHp);
  owner.artifactShields![0]!.amount = 10;
  hostile({ enemyHit: true, targets: [{ target: owner, hpLost: 0, shieldAbsorbed: 5 }] });
  expect(totalArtifactShield(owner)).toBe(20);
  expect(owner.artifactShields?.[0]?.turnsRemaining).toBe(3);
});

test.each([0, 1] as const)("grade +%i plays separate artifact effects only for applied results", (grade) => {
  const { state, owner, ally, enemy, token } = equipped("loom-of-last-breaths");
  owner.equippedArtifacts.push(...artifactFixtures("small-mana-gem", "thunder-totem"));
  for (const item of owner.equippedArtifacts) item.grade = grade;
  const operations = owner.equippedArtifacts.map((item) => getArtifact(item.artifactId).rules![0]!.operations);
  const originals = operations.map((ops) => ops[0]!);
  const [loom, gem, totem] = operations.map((ops) => (ops[0] = { ...ops[0]! }));
  const log: LogEntry[] = [];
  const paid = () => dispatchArtifactEvent(state, { kind: "paidSkillExecuted", ownerId: owner.id, mpPaid: 20, token: token() }, log);
  try {
    loom!.healAnimation = "mana";
    loom!.shieldAnimation = "heal";
    gem!.manaAnimation = null;
    totem!.animation = "explosion";
    ally.hp = 1;
    dispatchArtifactEvent(state, { kind: "skillHealed", ownerId: owner.id, ordinary: true, token: token(),
      recipients: [{ targetId: ally.id, preHealHpShare: 0.1, effectiveHp: 20, effectiveNoncriticalHp: 20 }] }, log);
    expect(log.map((entry) => entry.effect?.visual)).toEqual(["mana", "heal"]);
    expect(log.every((entry) => entry.effect?.targetId === ally.id)).toBe(true);
    log.length = 0;
    owner.mp = owner.maxMp;
    paid();
    expect(log).toHaveLength(0);
    owner.mp = 0;
    paid();
    expect(owner.mp).toBeGreaterThan(0);
    expect(log).toHaveLength(1);
    expect(log[0]!.effect).toBeUndefined();
    dispatchArtifactEvent(state, { kind: "ownerTurnStarted", ownerId: owner.id, enemies: [enemy],
      chooseEnemy: () => enemy, draw: () => 1, token: token() }, log);
    expect(log.find((entry) => entry.hit)?.hit).toMatchObject({ targetId: enemy.id, visual: "explosion" });
  } finally {
    operations.forEach((ops, index) => { ops[0] = originals[index]!; });
  }
});

test.each([
  ["lodestone", false],
  ["thunder-totem", false],
  ["thunder-totem", true],
] as const)("%s refunds the first actor's item only if combat ends (survivor: %s)", (source, survivor) => {
  const { game, state, owner, enemy, second } = equipped("thunder-totem");
  if (source === "lodestone") {
    owner.equippedArtifacts = [];
    owner.equippedAbilityId = source;
  }
  owner.speed = 999;
  owner.hp = enemy.hp = 1;
  game.ctx.rng.pick = values => values[0]!;
  const combat = state.combat = startCombat(state.currentRoomId, survivor ? [enemy.id, second.id] : [enemy.id], game.ctx, false);
  const self = { kind: "character" as const, id: owner.id };
  const item = "small-health-potion";
  state.inventory[item] = 1;
  expect(queueItemAction(combat, self, item, [self], game.ctx)).toBeNull();
  expect(state.inventory[item]).toBe(0);
  game.resolve();
  expect(enemy.hp).toBe(0);
  expect(combat.phase).toBe(survivor ? "command" : "over");
  expect(state.inventory[item]).toBe(survivor ? 0 : 1);
});

test.each(["eternal-vial", "cracked-bloodstone"])("%s ignores Festering Reliquary poison but reacts to enemy poison", (artifact) => {
  const { game, state, owner, enemy, turn } = equipped(artifact);
  owner.equippedArtifacts = artifactFixtures(artifact, "festering-reliquary");
  state.combat = startCombat(state.currentRoomId, [enemy.id], game.ctx, false);
  owner.hp = Math.floor(owner.maxHp * 0.3);
  const mp = owner.mp;
  advanceArtifactOwnerTurn(state, owner.id);
  turn({ draw: () => 0, enemies: [enemy] });
  expect(owner.activeStatusEffects.some(s => s.statusEffectId === "poisoned")).toBe(true);
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "stunned", durationTurns: 3 }, owner, enemy, { log: [] });
  const control = structuredClone(owner);
  tickDotEffects(control, { log: [] });
  game.ctx.rng.next = () => 0.99;
  game.resolve();
  expect(owner.hp).toBe(control.hp);
  expect(owner.mp).toBe(mp);
  owner.activeStatusEffects = [];
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns: 2 }, enemy, owner, { log: [] });
  const poisoned = structuredClone(owner);
  tickDotEffects(poisoned, { log: [] });
  game.resolve();
  if (artifact === "eternal-vial") expect(owner.hp).toBe(poisoned.hp + Math.round(characterBaseStats(owner).maxHp * 0.15));
  else expect(owner.mp).toBeLessThan(mp);
});

test.each(["self", "enemy", "mixed"])("Vigil Cloth checks fully absorbed damage from %s", (source) => {
  const { game, state, owner, enemy } = equipped("vigil-cloth");
  state.combat = startCombat(state.currentRoomId, [enemy.id], game.ctx, false);
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "stunned", durationTurns: 2 }, owner, enemy, { log: [] });
  if (source === "mixed") {
    for (const caster of [enemy, owner]) {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "bleeding", durationTurns: 2 }, caster, owner, { log: [] });
    }
  } else {
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns: 2 }, source === "enemy" ? enemy : owner, owner, { log: [] });
  }
  const hp = owner.hp;
  owner.artifactShields = [{ artifactInstanceId: "fixture", amount: hp, originalAmount: hp }];
  game.resolve();
  expect(owner.hp).toBe(hp);
  if (source === "self") expect(totalArtifactShield(owner)).toBeLessThan(hp);
  else expect(totalArtifactShield(owner)).toBe(hp);
});

test("mixed Bleeding stacks trigger Eternal Vial once", () => {
  const { game, state, owner, enemy } = equipped("eternal-vial");
  state.combat = startCombat(state.currentRoomId, [enemy.id], game.ctx, false);
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "stunned", durationTurns: 2 }, owner, enemy, { log: [] });
  owner.hp = Math.floor(owner.maxHp * 0.35);
  for (const source of [enemy, owner]) {
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "bleeding", durationTurns: 2 }, source, owner, { log: [] });
  }
  expect(owner.activeStatusEffects.find(s => s.statusEffectId === "bleeding")?.stacks).toBe(2);
  const control = structuredClone(owner);
  tickDotEffects(control, { log: [] });
  game.resolve();
  expect(owner.hp).toBe(control.hp + Math.round(characterBaseStats(owner).maxHp * 0.15));
});
