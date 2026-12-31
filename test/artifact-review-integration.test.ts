import { afterAll, beforeAll, expect, test } from "bun:test";
import { getArtifact } from "../src/data/artifacts";
import { BALANCE } from "../src/data/balanceConfig";
import { createArtifactInstance } from "../src/engine/artifactInstances";
import { migrateGameState } from "../src/engine/migration";
import { clearSlot, gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { Game } from "../src/engine/game";
import { applyStatusEffectToActor, mitigatedOffense, removeStatusStacks, resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import { getMonsterSkill, spawnMonster } from "../src/data/monsters";
import { autoResolveTargets, startCombat } from "../src/engine/combat";
import { getClass, getSkill } from "../src/data/classes";
import { characterBaseStats, recomputeAllPartyStats } from "../src/engine/party";
import { fearGainForRound, roundFear } from "../src/engine/survival";
import type { Character, Monster, Summon } from "../src/types";
import { getStatusEffect } from "../src/data/statusEffects";
import { getSummonCast } from "../src/data/summons";
import { pinData } from "./helpers";

pinData(
  [getArtifact("charm-of-life"), { rules: { 0: { conditions: { 0: { threshold: 40 } }, operations: { 0: { percent: 15 } } } } }],
  [getArtifact("armor-of-wholeness"), { rules: { 0: { operations: { 0: { durationTurns: 1, percent: 25 } } } } }],
  [getArtifact("immortal-heart"), { rules: { 0: { operations: { 0: { shieldPercent: 25 } } }, 1: { operations: { 0: { percent: 25 } } } } }],
  [getArtifact("unstable-core"), { rules: { 1: { operations: { 0: { totalDamageBonusPercent: 80 } } } }, statPackage: { maxMp: { flat: 30 } } }],
  [getArtifact("bundle-of-undelivered-letters"), { partyFaithLossReductionPercent: 20 }],
  [getArtifact("fused-twin-coins"), { rules: { 0: { operations: { 0: { percent: 50 } } } } }],
  [getArtifact("waystone-shard"), { rules: { 0: { operations: { 0: { percent: 15 } } } } }],
  [getArtifact("torn-lock-plate"), { rules: { 0: { operations: { 0: { basePercent: 1 } } } } }],
  [getArtifact("worn-chalk-stub"), { rules: { 0: { operations: { 0: { expiresAfterRounds: 1 } } } } }],
  [getArtifact("binding-spool"), { rules: { 0: { operations: { 0: { percent: 10 } } } }, summonActionBonus: 1 }],
  [getArtifact("oathkeepers-buckle"), { rules: { 0: { operations: { 0: { percent: 20 } } } } }],
  [getArtifact("ember-wick"), { rules: { 0: { operations: { 0: { faithCost: 1, refundFaith: 2, turns: 2 } } } } }],
  [BALANCE.combat, { damageVariancePercent: 3, ultimateMultiplierByFearTier: { 3: 0.6 } }],
  [BALANCE.faith, { decayFlatPerRoom: 1, decayPercentPerRoom: 0.03 }],
  [getClass("knight"), { baseMaxHp: 130 }],
  [getSkill("breach"), { ranks: { 0: { effects: { 0: { amount: 6, offenseMultiplierPercent: 70 } }, mpCost: 5 } } }],
  [getSkill("heavy-charge"), { ranks: { 0: { effects: { 0: { amount: 21, offenseMultiplierPercent: 75 } } } } }],
  [getSkill("sword-judgment"), { ranks: { 0: { effects: { 0: { amount: 40, offenseMultiplierPercent: 115 } } } } }],
  [getClass("mage").passiveSkill, { ranks: { 0: { durationTurns: 2 } } }],
  [getSkill("prayer"), { ranks: { 0: { effects: { 0: { amount: -14 } } } } }],
  [getStatusEffect("riposte"), { reflectDamagePercent: 40 }],
  [getStatusEffect("sanctified"), { perTurnEffects: { 0: { amount: 7, offenseMultiplierPercent: 40 } } }],
  [getSummonCast("summon-goblin"), { maxActions: 3 }],
);

// Exercise per-swing artifact triggers with a two-swing fixture.
const rake = getMonsterSkill("claw-rake");
const originalEffects = rake.effects;
beforeAll(() => {
  rake.effects = [{ kind: "damage", amount: 14, offenseMultiplierPercent: 65, hitCountRange: { min: 1, max: 2 }, animation: "claw" }];
});
afterAll(() => { rake.effects = originalEffects; });

const PARTY = ["knight", "mage", "rogue", "acolyte"];

function enterDragonFight(game: Game, count = 1): Monster[] {
  const room = game.connectedRoomChoices()[0]!;
  const dragons = Array.from({ length: count }, (_, index) => {
    const dragon = spawnMonster("dragon", 1, { tier: "elite" });
    dragon.attack = 40;
    dragon.speed = 100 - index;
    return dragon;
  });
  room.type = "combat";
  room.cleared = false;
  room.monsterIds = dragons.map(({ id }) => id);
  game.ctx.monsters.push(...dragons);
  game.ctx.rng.next = () => 0;
  game.move(room.id);
  return dragons;
}

function aimClawRake(game: Game, target: Character | Summon): void {
  game.ctx.rng.next = () => 0.5;
  game.ctx.rng.int = (_minimum, maximum) => maximum;
  game.ctx.rng.chance = () => false;
  game.ctx.rng.weightedPick = (items) => items.find((item) =>
    item === target || (Array.isArray(item) && item[0] === "claw-rake")) ?? items[0]!;
}

test("Fused Twin Coins splits both hits of the first action before Defense without a guard or Mirrored Buckle proc", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const [wearer, ally] = game.state.party as [Character, Character, ...Character[]];
  wearer.equippedArtifacts = ["fused-twin-coins", "mirrored-buckle", "wardens-key"]
    .map((id) => createArtifactInstance(game.state, id));
  recomputeAllPartyStats(game.state);
  const dragons = enterDragonFight(game, 2);
  wearer.hp = wearer.maxHp = ally.hp = ally.maxHp = 300;
  wearer.defense = 40;
  ally.defense = 0;
  aimClawRake(game, ally);
  const claw = getMonsterSkill("claw-rake").effects!.find((effect) => effect.kind === "damage")!;
  const split = getArtifact("fused-twin-coins").rules![0]!.operations[0]!;
  if (split.kind !== "splitDamageWithLinkedAlly") throw new Error(split.kind);
  const hits = claw.hitCountRange!.max;
  const raw = (claw.amount ?? 0) + dragons[0]!.attack * (claw.offenseMultiplierPercent ?? 100) / 100;
  const transferred = raw * split.percent / 100;
  const sharedHit = Math.round(raw - transferred);
  const fullHit = Math.round(raw);
  const wearerHit = Math.max(1, Math.round(mitigatedOffense(transferred, wearer.defense)));
  game.resolve();

  expect(ally.hp).toBe(ally.maxHp - hits * (sharedHit + fullHit));
  expect(wearer.hp).toBe(wearer.maxHp - hits * wearerHit);
  expect(wearer.artifactShields).toBeUndefined();
});

test("Fused Twin Coins keeps a link ended by death absent through save and load", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const [wearer, linked] = game.state.party as [Character, Character, ...Character[]];
  wearer.equippedArtifacts = [createArtifactInstance(game.state, "fused-twin-coins")];
  recomputeAllPartyStats(game.state);
  enterDragonFight(game);
  wearer.hp = wearer.maxHp = 300;
  wearer.defense = linked.defense = 0;
  linked.hp = 1;
  aimClawRake(game, linked);
  game.resolve();
  expect(linked.isAlive).toBe(false);
  expect(wearer.hp).toBe(280);

  game.currentSaveSlot = "slot2";
  try {
    expect(saveRun(game)).not.toBeNull();
    const resumed = gameFromSave(loadSave("slot2"), "slot2");
    const [newWearer, , other] = resumed.state.party as [Character, Character, Character, ...Character[]];
    newWearer.hp = newWearer.maxHp = other.hp = other.maxHp = 300;
    newWearer.defense = other.defense = 0;
    aimClawRake(resumed, other);
    resumed.resolve();
    expect(newWearer.hp).toBe(300);
    expect(other.hp).toBe(220);
  } finally {
    clearSlot("slot2");
  }
});

test("Waystone Shard heals once on room entry, including when the path later returns to that room", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const wearer = game.state.party[0]!;
  const first = game.state.floor.rooms.find((room) => room.id === game.state.currentRoomId)!;
  const next = game.connectedRoomChoices()[0]!;
  wearer.equippedArtifacts = [createArtifactInstance(game.state, "waystone-shard")];
  recomputeAllPartyStats(game.state);
  for (const room of [first, next]) {
    room.type = "rest";
    room.cleared = true;
    room.monsterIds = [];
  }
  next.connectedRoomIds.push(first.id);
  const injuredHp = wearer.maxHp - 40;
  wearer.hp = injuredHp;
  game.move(next.id);
  expect(wearer.hp).toBe(injuredHp + 6);

  game.move(first.id);
  wearer.hp = injuredHp;
  game.move(next.id);
  expect(wearer.hp).toBe(injuredHp);
});

test("Immortal Heart grants its shield on the crossing swing and absorbs the later swing", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const wearer = game.state.party[0]!;
  wearer.equippedArtifacts = [createArtifactInstance(game.state, "immortal-heart")];
  recomputeAllPartyStats(game.state);
  enterDragonFight(game);
  wearer.hp = 90;
  wearer.maxHp = 200;
  wearer.defense = 0;
  aimClawRake(game, wearer);
  game.resolve();

  expect(wearer.hp).toBe(50);
  expect(wearer.artifactShields?.[0]?.amount).toBe(3);
});

test("Charm of Life checks current HP before each direct swing", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const wearer = game.state.party[0]!;
  wearer.equippedArtifacts = [createArtifactInstance(game.state, "charm-of-life")];
  recomputeAllPartyStats(game.state);
  enterDragonFight(game);
  wearer.hp = 90;
  wearer.maxHp = 200;
  wearer.defense = 0;
  aimClawRake(game, wearer);
  game.resolve();

  const hits = game.state.combat!.log.flatMap(({ hit }) => hit?.targetId === wearer.id ? [hit.amount] : []);
  expect(hits).toEqual([40, 20]);
});

test("Armor of Wholeness reduces the first two enemy ripostes during its wearer's turn", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const [wearer, ally] = game.state.party as [Character, Character, ...Character[]];
  wearer.equippedArtifacts = ["armor-of-wholeness", "mirrored-buckle", "oathkeepers-buckle"]
    .map((id) => createArtifactInstance(game.state, id));
  wearer.level = 15;
  recomputeAllPartyStats(game.state);
  wearer.unlockedSkillIds.push("heavy-charge");
  const enemies = enterDragonFight(game, 3);
  for (const enemy of enemies) {
    enemy.defense = 0;
    enemy.hp = enemy.maxHp = 1000;
    applyStatusEffectToActor(enemy, "riposte", 2, { log: [] });
  }
  wearer.attack = 100;
  wearer.hp = wearer.maxHp = 300;
  wearer.mp = wearer.maxMp;
  wearer.speed = 1000;
  wearer.aggro = 999;
  ally.hp = 300;
  ally.maxHp = 500;
  aimClawRake(game, ally);
  expect(game.queue({ kind: "character", id: wearer.id }, "heavy-charge", enemies.map(({ id }) => ({ kind: "monster", id })))).toBeNull();
  game.resolve();
  expect(wearer.hp, game.state.combat!.log.map(({ text }) => text).join("\n")).toBe(300 - 28 - 28 - 38);
  expect(wearer.artifactShields).toBeUndefined();
});

test("Armor of Wholeness expires at the end of the wearer's turn even with a ward hit unused", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const wearer = game.state.party[0]!;
  wearer.equippedArtifacts = [createArtifactInstance(game.state, "armor-of-wholeness")];
  wearer.level = 15;
  recomputeAllPartyStats(game.state);
  wearer.unlockedSkillIds.push("heavy-charge");
  const [enemy] = enterDragonFight(game) as [Monster];
  enemy.defense = 0;
  enemy.hp = enemy.maxHp = 1000;
  applyStatusEffectToActor(enemy, "riposte", 2, { log: [] });
  wearer.attack = 100;
  wearer.defense = 0;
  wearer.hp = wearer.maxHp = 300;
  wearer.mp = wearer.maxMp;
  wearer.speed = 1000;
  aimClawRake(game, wearer);
  expect(game.queue({ kind: "character", id: wearer.id }, "heavy-charge", [{ kind: "monster", id: enemy.id }])).toBeNull();
  game.resolve();
  expect(wearer.hp).toBe(300 - 28 - 40 - 40);
});

test("Oathkeeper's Buckle sizes its shield from the first qualifying hit's remaining HP", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const [wearer, ally] = game.state.party as [Character, Character, ...Character[]];
  wearer.equippedArtifacts = [createArtifactInstance(game.state, "oathkeepers-buckle")];
  recomputeAllPartyStats(game.state);
  enterDragonFight(game);
  wearer.hp = wearer.maxHp = 200;
  wearer.defense = 0;
  wearer.aggro = 999;
  ally.hp = 1;
  aimClawRake(game, wearer);
  game.resolve();
  expect(wearer.hp).toBe(152);
});

test.each([[50, 200, 10, 2], [40, 160, undefined, undefined]] as const)(
  "Vigil Cloth restores a surviving contribution and leaves fully broken shields gone (starting capacity %i)",
  (capacity, hp, shield, turns) => {
    const game = new Game(4, PARTY, undefined, undefined, true);
    const wearer = game.state.party[0]!;
    wearer.equippedArtifacts = [createArtifactInstance(game.state, "vigil-cloth")];
    recomputeAllPartyStats(game.state);
    enterDragonFight(game);
    wearer.artifactShields = [{ artifactInstanceId: "ordinary-shield", amount: capacity, originalAmount: capacity, turnsRemaining: 1, originalTurnsRemaining: 3 }];
    wearer.hp = wearer.maxHp = 200;
    wearer.defense = 0;
    aimClawRake(game, wearer);
    game.resolve();
    expect(wearer.hp).toBe(hp);
    expect(wearer.artifactShields?.[0]?.amount).toBe(shield);
    expect(wearer.artifactShields?.[0]?.turnsRemaining).toBe(turns);
  },
);

test("Torn Lock-Plate replaces a broken shield after the hit that broke it", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const wearer = game.state.party[0]!;
  const plate = createArtifactInstance(game.state, "torn-lock-plate");
  wearer.equippedArtifacts = [plate];
  recomputeAllPartyStats(game.state);
  enterDragonFight(game);
  wearer.hp = wearer.maxHp = 500;
  wearer.defense = 0;
  aimClawRake(game, wearer);
  game.resolve();

  expect(wearer.hp).toBe(425);
  expect(wearer.artifactShields).toEqual([expect.objectContaining({ artifactInstanceId: plate.instanceId, amount: 6, repairable: false })]);
});

test("Ember Wick pays one Faith on a missed own cast while the Tome requires a landed skill", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const [knight, mage, rogue] = game.state.party as [Character, Character, Character, ...Character[]];
  for (const ally of [knight, rogue]) ally.equippedArtifacts = [createArtifactInstance(game.state, "bundle-of-undelivered-letters")];
  mage.equippedArtifacts = ["ember-wick", "eternal-scholars-tome"].map((id) => createArtifactInstance(game.state, id));
  recomputeAllPartyStats(game.state);
  const [enemy] = enterDragonFight(game) as [Monster];
  expect(game.state.faith).toBe(96.8);
  enemy.hp = enemy.maxHp = 10_000;
  enemy.attack = 0;
  aimClawRake(game, knight);
  const cast = (skillId: string): void => {
    expect(game.queue({ kind: "character", id: mage.id }, skillId, [{ kind: "monster", id: enemy.id }])).toBeNull();
    game.resolve();
  };
  cast("arcane-bolt");
  expect(game.state.faith).toBe(96.8);
  expect(enemy.activeStatusEffects.map(({ statusEffectId }) => statusEffectId)).toEqual(["shredded-0"]);

  mage.survival.fear = 50;
  game.ctx.rng.next = () => 0.01;
  const enemyHp = enemy.hp;
  cast("fireball");
  expect(enemy.hp).toBe(enemyHp);
  expect(game.state.faith).toBe(95.8);
  expect(enemy.activeStatusEffects.map(({ statusEffectId }) => statusEffectId)).toEqual(["holy-burn"]);

  game.ctx.rng.next = () => 0.5;
  cast("lightning-bolt");
  expect(enemy.activeStatusEffects.map(({ statusEffectId }) => statusEffectId)).toContain("artifact-skill-seal");
  enemy.hp = 1;
  game.resolve();
  expect(game.state.faith).toBe(97.8);
});

test("Snapped Ritual Blade marks freshly spawned event enemies and replaces a saved mark after its target dies", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const wearer = game.state.party[0]!;
  wearer.equippedArtifacts = [createArtifactInstance(game.state, "snapped-ritual-blade")];
  recomputeAllPartyStats(game.state);
  const room = game.connectedRoomChoices()[0]!;
  room.type = "event";
  room.cleared = false;
  room.rolledEventId = "guardian-fight";
  room.monsterIds = [];
  game.move(room.id);
  expect(game.state.combat).toBeNull();

  game.ctx.rng.next = () => 0;
  game.ctx.rng.int = (_minimum, maximum) => maximum;
  expect(game.enterGuardianFight()).toBeNull();
  game.acknowledgeChoiceNarration();
  const marked = game.ctx.monsters.find((enemy) => room.monsterIds.includes(enemy.id) &&
    enemy.activeStatusEffects.some((status) => status.statusEffectId === "snapped-mark"))!;
  expect(marked.id).toBe(room.monsterIds[0]!);
  expect(room.monsterIds.length).toBeGreaterThan(1);

  game.currentSaveSlot = "slot2";
  try {
    expect(saveRun(game)).not.toBeNull();
    const resumed = gameFromSave(loadSave("slot2"), "slot2");
    const sameEnemy = resumed.ctx.monsters.find((enemy) => enemy.id === marked.id)!;
    expect(sameEnemy.activeStatusEffects.some((status) => status.statusEffectId === "snapped-mark")).toBe(true);
    sameEnemy.hp = 1;
    const bearer = resumed.state.party[0]!;
    bearer.speed = 1000;
    resumed.ctx.rng.next = () => 0.5;
    expect(resumed.queue({ kind: "character", id: bearer.id }, "slash", [{ kind: "monster", id: marked.id }])).toBeNull();
    resumed.resolve();
    const markedSurvivors = resumed.ctx.monsters.filter((enemy) => room.monsterIds.includes(enemy.id) && enemy.hp > 0 &&
      enemy.activeStatusEffects.some((status) => status.statusEffectId === "snapped-mark"));
    expect(markedSurvivors).toHaveLength(1);
    expect(markedSurvivors[0]!.id).not.toBe(marked.id);
  } finally {
    clearSlot("slot2");
  }
});

test.each([[99, 69], [20, 1]])("Unstable Core adds exactly 80%% on destruction and changes HP from %i to %i", (hp, remaining) => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const [wearer, ally] = game.state.party as [Character, Character, ...Character[]];
  const core = createArtifactInstance(game.state, "unstable-core");
  const spare = createArtifactInstance(game.state, "unstable-core");
  wearer.equippedArtifacts = [core, spare];
  recomputeAllPartyStats(game.state);
  const [enemy] = enterDragonFight(game) as [Monster];
  enemy.hp = enemy.maxHp = 1000;
  enemy.defense = 0;
  enemy.attack = 0;
  wearer.attack = 100;
  wearer.hp = hp;
  wearer.mp = 20;
  aimClawRake(game, ally);
  game.ctx.rng.next = () => 0;
  expect(game.queue({ kind: "character", id: wearer.id }, "breach", [{ kind: "monster", id: enemy.id }])).toBeNull();
  game.resolve();

  expect(enemy.hp).toBe(868);
  expect(wearer.hp).toBe(remaining);
  expect(wearer.mp).toBe(13);
  expect(wearer.equippedArtifacts).toEqual([spare]);
});

test("Arcane Core refunds the upgraded base-MP share when its wearer's basic attack kills", () => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const [wearer, ally] = game.state.party as [Character, Character, ...Character[]];
  const core = createArtifactInstance(game.state, "arcane-core");
  core.grade = 1;
  wearer.equippedArtifacts = [core];
  recomputeAllPartyStats(game.state);
  const [enemy] = enterDragonFight(game, 2) as [Monster, Monster];
  enemy.hp = 1;
  wearer.mp = 0;
  aimClawRake(game, ally);
  expect(game.queue({ kind: "character", id: wearer.id }, "slash", [{ kind: "monster", id: enemy.id }])).toBeNull();
  game.resolve();
  expect(enemy.hp).toBe(0);
  const percent = getArtifact(core.artifactId).upgradeProfile!.rules!["kill-refund"]!.percent!;
  const killRefund = Math.round(characterBaseStats(wearer).maxMp * percent / 100);
  const basicRecovery = Math.max(1, Math.round(wearer.maxMp * BALANCE.combat.basicAttackMpPercent / 100));
  expect(wearer.mp).toBe(killRefund + basicRecovery);
});

test.each(["attack", "bleed", "expiry"] as const)("Binding Spool adds an action and only heals after an enemy attack (%s)", (cause) => {
  const game = new Game(4, ["summoner", "knight", "mage", "acolyte"], undefined, undefined, true);
  const [owner, ally] = game.state.party as [Character, Character, ...Character[]];
  owner.equippedArtifacts = [createArtifactInstance(game.state, "binding-spool")];
  recomputeAllPartyStats(game.state);
  const [enemy] = enterDragonFight(game) as [Monster];
  enemy.hp = enemy.maxHp = 1000;
  aimClawRake(game, ally);
  expect(game.queue({ kind: "character", id: owner.id }, "summon-goblin", [{ kind: "character", id: owner.id }])).toBeNull();
  game.resolve();
  const minion = game.ctx.summons[0]!;
  expect(minion.maxActions).toBe(4);
  expect(minion.actionsTaken).toBe(1);

  owner.hp = owner.maxHp - 30;
  const before = owner.hp;
  if (cause !== "expiry") minion.hp = 1;
  if (cause === "attack") aimClawRake(game, minion);
  else if (cause === "bleed") applyStatusEffectToActor(minion, "bleeding", 2, { log: [] }, undefined, undefined, undefined, undefined, undefined, enemy.id);
  else minion.actionsTaken = minion.maxActions - 1;
  game.resolve();

  expect(minion.hp).toBe(0);
  expect(owner.hp).toBe(before + (cause === "attack" ? Math.round(owner.maxHp * 0.1) : 0));
});

test.each([0, 1] as const)("Sleepless Watch grade %i protects an ultimate and freezes Fear through its owner-turn window", (grade) => {
  const game = new Game(4, PARTY, undefined, undefined, true);
  const wearer = game.state.party[0]!;
  const acolyte = game.state.party[3]!;
  const watch = createArtifactInstance(game.state, "sleepless-watch");
  watch.grade = grade;
  wearer.equippedArtifacts = [watch];
  wearer.level = 35;
  recomputeAllPartyStats(game.state);
  wearer.unlockedSkillIds.push("sword-judgment");
  const [enemy] = enterDragonFight(game) as [Monster];
  enemy.hp = enemy.maxHp = 1000;
  enemy.defense = 0;
  wearer.attack = 100;
  wearer.defense = 0;
  wearer.hp = wearer.maxHp = 500;
  wearer.mp = wearer.maxMp;
  wearer.survival.fear = 100;
  wearer.speed = 1000;
  acolyte.speed = 500;
  aimClawRake(game, wearer);
  game.ctx.rng.next = () => 0.1;
  expect(game.queue({ kind: "character", id: wearer.id }, "sword-judgment", [{ kind: "monster", id: enemy.id }])).toBeNull();
  expect(game.queue({ kind: "character", id: acolyte.id }, "prayer", [{ kind: "character", id: wearer.id }])).toBeNull();
  game.resolve();

  expect(enemy.hp).toBe(1000 - 90);
  if (grade === 0) expect(wearer.survival.fear).toBeGreaterThan(86);
  else expect(wearer.survival.fear).toBe(86);

  enemy.speed = 1100;
  game.ctx.rng.next = () => 0.5;
  const before = wearer.survival.fear;
  const roundFearGain = fearGainForRound(wearer, game.state.floor.depth, game.state.faith, game.state.party);
  game.resolve();
  if (grade === 0) expect(wearer.survival.fear).toBeGreaterThan(roundFear(before + roundFearGain));
  else expect(wearer.survival.fear).toBe(roundFear(before + roundFearGain));
});

test("Worn Chalk Stub increases the first heal tick of Sanctuary and leaves later ticks at normal output", () => {
  const game = new Game(4, ["knight", "paladin", "mage", "acolyte"], undefined, undefined, true);
  const [tank, healer, recipient, acolyte] = game.state.party as [Character, Character, Character, Character];
  healer.equippedArtifacts = [createArtifactInstance(game.state, "worn-chalk-stub")];
  acolyte.level = 25;
  recomputeAllPartyStats(game.state);
  acolyte.unlockedSkillIds.push("sanctuary");
  const [enemy] = enterDragonFight(game) as [Monster];
  enemy.attack = 0;
  aimClawRake(game, tank);
  recipient.hp = 20;
  acolyte.hp = 30;
  acolyte.magicPower = 20;
  acolyte.mp = acolyte.maxMp;
  acolyte.cooldownsRemaining.sanctuary = 2;

  expect(game.queue({ kind: "character", id: healer.id }, "lay-on-hands", [{ kind: "character", id: acolyte.id }])).toBeNull();
  game.resolve();
  expect(acolyte.cooldownsRemaining.sanctuary).toBe(0);
  const acolyteRef = { kind: "character", id: acolyte.id } as const;
  const allies = autoResolveTargets("allAllies", acolyteRef, game.state.combat!, game.ctx)!;
  expect(game.queue(acolyteRef, "sanctuary", allies)).toBeNull();
  game.resolve();
  expect(recipient.hp).toBe(20);
  game.resolve();
  expect(recipient.hp).toBe(38);
  game.resolve();
  expect(recipient.hp).toBe(53);
});

test("Arcane Core refunds a direct Vigil pulse kill without repeating first-cast Ember Wick", () => {
  const game = new Game(4, ["knight", "paladin", "mage", "acolyte"], undefined, undefined, true);
  const [tank, paladin] = game.state.party as [Character, Character, ...Character[]];
  paladin.level = 25;
  paladin.equippedArtifacts = ["arcane-core", "ember-wick"].map((id) => createArtifactInstance(game.state, id));
  recomputeAllPartyStats(game.state);
  paladin.unlockedSkillIds.push("vigil");
  const dragons = enterDragonFight(game, 2);
  for (const dragon of dragons) {
    dragon.hp = dragon.maxHp = 1000;
    dragon.attack = 0;
  }
  aimClawRake(game, tank);
  paladin.mp = paladin.maxMp;
  const paladinRef = { kind: "character", id: paladin.id } as const;
  const targets = autoResolveTargets("allAlliesAndEnemies", paladinRef, game.state.combat!, game.ctx)!;
  expect(game.queue(paladinRef, "vigil", targets)).toBeNull();
  game.resolve();
  const mp = paladin.mp;
  const faith = game.state.faith;
  for (const dragon of dragons) dragon.activeStatusEffects = dragon.activeStatusEffects.filter((status) => status.statusEffectId !== "holy-burn");
  dragons[0]!.hp = 1;
  game.resolve();
  expect(dragons[0]!.hp).toBe(0);
  expect(paladin.mp).toBeGreaterThan(mp);
  expect(game.state.faith).toBe(faith);
  expect(dragons[1]!.activeStatusEffects.some((status) => status.statusEffectId === "holy-burn")).toBe(false);
});

test("loading clamps an owned and pending +1 Baton to grade 0 after its profile is removed", () => {
  const state = new Game(1, PARTY).state;
  const equipped = createArtifactInstance(state, "choirmasters-baton");
  const pending = createArtifactInstance(state, "choirmasters-baton");
  equipped.grade = 1;
  pending.grade = 1;
  state.party[0]!.equippedArtifacts = [equipped];
  state.pendingArtifactDecision = { artifact: pending, forceEquip: false };

  const baton = getArtifact("choirmasters-baton");
  const originalUpgrade = baton.upgradeProfile;
  baton.upgradeProfile = undefined;
  try {
    const resumed = migrateGameState(structuredClone(state));
    expect(resumed.party[0]!.equippedArtifacts[0]!.grade).toBe(0);
    expect(resumed.pendingArtifactDecision!.artifact.grade).toBe(0);
    expect(isSaveStateValid(resumed)).toBe(true);
  } finally {
    baton.upgradeProfile = originalUpgrade;
  }
});

test("a historical Forge receipt survives changed rarity and removed grade-1 profile contracts", () => {
  const state = new Game(1, PARTY).state;
  state.combat = null;
  const room = state.floor.rooms.find((candidate) => candidate.id === state.currentRoomId)!;
  room.type = "boss";
  state.postBoss = {
    floorDepth: state.floor.depth,
    roomId: room.id,
    stage: "advance",
    forgeEligible: true,
    forgeReceipt: {
      attemptId: "old-attempt",
      targetInstanceId: "old-target-instance",
      targetArtifactId: "shackle-of-hunger",
      payment: {
        kind: "artifact",
        artifactId: "choirmasters-baton",
        instanceId: "spent-baton-instance",
        grade: 1,
        rarity: "rare",
        ownerId: state.party[1]!.id,
      },
      outcome: "success",
      acknowledged: true,
    },
  };

  const target = getArtifact("shackle-of-hunger");
  const oldRarity = target.rarity;
  const baton = getArtifact("choirmasters-baton");
  const oldUpgrade = baton.upgradeProfile;
  const oldBatonRarity = baton.rarity;
  target.rarity = "unique";
  baton.rarity = "unique";
  baton.upgradeProfile = undefined;
  try {
    expect(isSaveStateValid(state)).toBe(true);
  } finally {
    target.rarity = oldRarity;
    baton.rarity = oldBatonRarity;
    baton.upgradeProfile = oldUpgrade;
  }
});

test("Magic Poison ignores poison immunity and resistance but still loses damage to Defense", () => {
  function oneTick(archetypeId: string, defense: number): number {
    const game = new Game(1, PARTY);
    const target = spawnMonster(archetypeId, 1);
    target.hp = target.maxHp = 10_000;
    target.defense = defense;
    game.ctx.monsters.push(target);
    const source = game.state.party[0]!;
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "magic-poison", durationTurns: 2 }, source, target, {
      log: [],
    });
    const before = target.hp;
    tickDotEffects(target, { log: [] });
    return before - target.hp;
  }

  expect(oneTick("skeleton", 20)).toBe(oneTick("goblin", 20));
  expect(oneTick("skeleton", 80)).toBeLessThan(oneTick("skeleton", 20));
});

test("save validation accepts and validates timed growing artifact shield metadata", () => {
  const state = new Game(1, PARTY).state;
  state.party[0]!.artifactShields = [{ artifactInstanceId: "timed-shield", amount: 8, originalAmount: 10, turnsRemaining: 2, originalTurnsRemaining: 3, capacityPercent: 80, repairable: false }];
  expect(isSaveStateValid(state)).toBe(true);
  const resumed = migrateGameState(JSON.parse(JSON.stringify(state)));
  expect(resumed.party[0]!.artifactShields![0]).toEqual({
    artifactInstanceId: "timed-shield", amount: 8, originalAmount: 10, turnsRemaining: 2, originalTurnsRemaining: 3, capacityPercent: 80, repairable: false,
  });
  expect(isSaveStateValid(resumed)).toBe(true);

  const expired = structuredClone(state);
  expired.party[0]!.artifactShields![0]!.turnsRemaining = 0;
  expect(isSaveStateValid(expired)).toBe(false);
  const invalidCapacity = structuredClone(state);
  invalidCapacity.party[0]!.artifactShields![0]!.capacityPercent = Number.NaN;
  expect(isSaveStateValid(invalidCapacity)).toBe(false);
});

test("room save validation accepts and validates persisted artifact banking maps", () => {
  const state = new Game(1, PARTY).state;
  const roomId = state.currentRoomId!;
  state.artifactRuntime = {
    floorDepth: state.floor.depth,
    rooms: { [roomId]: { round: 1, eventSequence: 0, ownerTurns: {}, rules: {}, overhealBank: { [state.party[0]!.id]: 2 }, fearFreezeUntilOwnerTurn: { [state.party[0]!.id]: 4 } } },
  };
  expect(isSaveStateValid(state)).toBe(true);
  const invalid = structuredClone(state);
  invalid.artifactRuntime!.rooms[roomId]!.fearFreezeUntilOwnerTurn![state.party[0]!.id] = -1;
  expect(isSaveStateValid(invalid)).toBe(false);
});

test("save validation preserves a pending first-tick skill bonus and refuses a corrupt magnitude", () => {
  const state = new Game(1, PARTY).state;
  state.party[0]!.activeStatusEffects = [
    { statusEffectId: "sanctified", turnsRemaining: 2, artifactFirstTickBonus: { heal: 20 } },
  ];
  const restored = migrateGameState(JSON.parse(JSON.stringify(state)));
  expect(isSaveStateValid(restored)).toBe(true);
  expect(restored.party[0]!.activeStatusEffects[0]!.artifactFirstTickBonus).toEqual({ heal: 20 });
  restored.party[0]!.activeStatusEffects[0]!.artifactFirstTickBonus!.heal = -50;
  expect(isSaveStateValid(restored)).toBe(false);
});

test("tracked status stacks keep their own durations and shortest-stack removal preserves attribution", () => {
  const game = new Game(1, PARTY);
  const [first, second] = game.state.party;
  const third = game.state.party[2]!;
  const target = spawnMonster("goblin", 1);
  target.hp = target.maxHp = 10_000;
  const ctx = { log: [] as never[] };
  applyStatusEffectToActor(target, "bleeding", 4, ctx, undefined, undefined, undefined, undefined, undefined, first!.id);
  applyStatusEffectToActor(target, "bleeding", 1, ctx, undefined, undefined, undefined, undefined, undefined, second!.id);
  applyStatusEffectToActor(target, "bleeding", 3, ctx, undefined, undefined, undefined, undefined, undefined, third.id);

  expect(target.activeStatusEffects[0]!.stackRemainingTurns).toEqual([4, 1, 3]);
  expect(target.activeStatusEffects[0]!.stackSources).toEqual([first!.id, second!.id, third.id]);
  expect(target.activeStatusEffects[0]!.turnsRemaining).toBe(4);
  removeStatusStacks(target, "bleeding", 2, ctx, "shortestRemaining");
  expect(target.activeStatusEffects[0]!.stackRemainingTurns).toEqual([4]);
  expect(target.activeStatusEffects[0]!.stackSources).toEqual([first!.id]);
});

test("legacy tracked status stacks migrate their aggregate duration onto every stack", () => {
  const state = new Game(1, PARTY).state;
  state.party[0]!.activeStatusEffects = [{ statusEffectId: "bleeding", turnsRemaining: 3, durationTurns: 3, stacks: 2, appliedAmounts: {} }];
  const migrated = migrateGameState(structuredClone(state));
  expect(migrated.party[0]!.activeStatusEffects[0]!.stackRemainingTurns).toEqual([3, 3]);
  expect(isSaveStateValid(migrated)).toBe(true);
});

test("Phantom Step marks the actual attacker after a natural dodge during a Game round", () => {
  const game = new Game(1, ["ninja", "mage", "rogue", "acolyte"]);
  const { state, ctx } = game;
  const bearer = state.party[0]!;
  bearer.level = 35;
  bearer.activeStatusEffects.push({ statusEffectId: "smoke-cover", turnsRemaining: 1, durationTurns: 1 });
  bearer.equippedArtifacts = [createArtifactInstance(state, "phantom-step")];
  recomputeAllPartyStats(state);
  for (const ally of state.party.slice(1)) {
    ally.hp = 0;
    ally.isAlive = false;
  }

  const attacker = spawnMonster("goblin", 1);
  attacker.hp = attacker.maxHp = 10_000;
  attacker.speed = -100;
  attacker.attack = 20;
  ctx.monsters.push(attacker);
  state.combat = startCombat("phantom-test", [attacker.id], ctx, false);
  ctx.rng.weightedPick = ((items: unknown[]) => items.find((item) => Array.isArray(item) && item[0] === null) ?? items[0]!) as typeof ctx.rng.weightedPick;
  ctx.rng.next = () => 0.5;
  ctx.rng.chance = () => true;

  expect(game.queue({ kind: "character", id: bearer.id }, getClass(bearer.classId).skills[0]!.id, [{ kind: "monster", id: attacker.id }])).toBeNull();
  game.resolve();

  expect(attacker.activeStatusEffects.some((active) => active.statusEffectId === "phantom-mark")).toBe(true);
});
