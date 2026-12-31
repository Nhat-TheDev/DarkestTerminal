import { describe, test, expect } from "bun:test";
import { Rng } from "../src/engine/rng";
import {
  applySkillEffects,
  getActorByRef,
  initiativeBonus,
  startCombat,
  queueAction,
  resolveRound,
  autoResolveTargets,
  livingMonsterRefs,
  livingCharacterRefs,
  livingSummonRefs,
  livingPlayerSideEnemyFacingRefs,
  isCombatOver,
} from "../src/engine/combat";
import type { CombatantRef, CombatState, Summon } from "../src/types";
import { makeCtx, spawnInto, pickAnyAction, pinData } from "./helpers";
import { rollDodge } from "../src/engine/artifacts";
import { resolveSkillEffect, expireStatusEffect } from "../src/engine/resolver";
import { recomputeCharacterStats } from "../src/engine/party";
import { Game } from "../src/engine/game";
import { getRoom } from "../src/engine/dungeon";
import { spawnMonster } from "../src/data/monsters";
import { getSummonCast } from "../src/data/summons";
import { effectiveSkillRank, getSkill, getClass } from "../src/data/classes";
import { BALANCE } from "../src/data/balanceConfig";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [BALANCE.combat, { basicAttackMpPercent: 1, magicBasicAttackMpPercent: 2 }],
  [getSkill("interpose"), { cooldownTurns: 3 }],
  [getClass("mage"), { baseMagicPower: 16 }],
  [getSkill("fireball"), { ranks: { 0: { mpCost: 8 } } }],
  [getSkill("smoke-bomb"), { ranks: { 0: { effects: { 1: { durationTurns: 2 } } } } }],
  [getClass("summoner"), { baseMagicPower: 16 }],
  [getClass("summoner").passiveSkill, { ranks: { 3: { minionAttackPercent: 17, minionMaxHpPercent: 30 } } }],
  [getSkill("summon-goblin"), { ranks: { 0: { effects: { 1: { durationTurns: 2 } } }, 2: { mpCost: 21 } } }],
  [getSkill("summon-spirit"), { ranks: { 0: { effects: { 1: { durationTurns: 2 } } } } }],
  [getSkill("summon-golem"), { ranks: { 0: { effects: { 2: { durationTurns: 2 } } } } }],
  [getSkill("summon-hellfire-imp"), { ranks: { 0: { effects: { 2: { durationTurns: 2 } } } } }],
  [getStatusEffect("smoke-cover-iii"), { dodgePercent: 45 }],
  [getStatusEffect("spirit-bound"), { perTurnEffects: { 0: { amount: 15 } } }],
  [getSummonCast("shadow-clone"), { aggro: 20, maxActions: 2 }],
  [getSummonCast("summon-goblin"), { maxActions: 3 }],
  [getSummonCast("summon-spirit"), { maxActions: 3 }],
);

test("a landed basic restores MP once per cast using the original class attack", () => {
  const { ctx } = makeCtx();
  const target = spawnInto(ctx, "dungeon-rat");
  target.hp = target.maxHp = 100000;
  const combat = startCombat("mp", [target.id], ctx, false);
  for (const id of ["knight", "mage"]) {
    const actor = ctx.party.find(c => c.classId === id)!;
    const basic = getSkill(actor.unlockedSkillIds[0]!);
    const attack = { ...basic, isMagic: !basic.isMagic, alwaysHits: true, effects: [{ kind: "damage" as const, amount: 1, hitCount: 3 }] };
    actor.mp = 0;
    actor.maxMp = 200;
    applySkillEffects(attack, actor, [], combat, ctx, combat.log);
    expect(actor.mp).toBe(0);
    applySkillEffects(attack, actor, [target], combat, ctx, combat.log);
    expect(actor.mp).toBe(id === "mage" ? 4 : 2);
    actor.mp = 199;
    applySkillEffects(attack, actor, [target], combat, ctx, combat.log);
    expect(actor.mp).toBe(200);
  }
});

describe("combat round structure", () => {
  test("higher speed acts before lower speed in the resolution phase", () => {
    const { ctx } = makeCtx();

    // Outlasts the round, so both characters act.
    const tanky = spawnInto(ctx, "lesser-golem");
    tanky.maxHp = tanky.hp = 100000;
    tanky.attack = 0;
    for (const c of ctx.party) c.speed = c.classId === "rogue" ? 20 : 10;
    const combat = startCombat("r1", [tanky.id], ctx, false);
    for (const ref of livingCharacterRefs(combat, ctx)) {
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      const err = queueAction(combat, ref, skillId, targets, ctx);
      expect(err).toBeNull();
    }
    resolveRound(combat, ctx);
    const rogueLine = combat.log.findIndex((l) => l.text.includes("Rogue") && l.text.includes("uses"));
    const knightLine = combat.log.findIndex((l) => l.text.includes("Knight") && l.text.includes("uses"));
    expect(rogueLine).toBeGreaterThanOrEqual(0);
    expect(knightLine).toBeGreaterThanOrEqual(0);
    expect(rogueLine).toBeLessThan(knightLine);
  });

  test("a queued buff skill raises Initiative for this round, not speed", () => {
    const { ctx } = makeCtx();
    const tanky = spawnInto(ctx, "skeleton-guard");
    tanky.maxHp = tanky.hp = 100000;
    for (const c of ctx.party) c.speed = c.classId === "knight" ? 8 : 12;
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const self: CombatantRef = { kind: "character", id: knight.id };
    const mageRef: CombatantRef = { kind: "character", id: ctx.party.find((p) => p.classId === "mage")!.id };
    queueAction(combat, self, "interpose", [mageRef], ctx);
    for (const ref of livingCharacterRefs(combat, ctx)) {
      if (ref.id === knight.id) continue;
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      queueAction(combat, ref, skillId, targets, ctx);
    }
    resolveRound(combat, ctx);
    const knightLine = combat.log.findIndex((l) => l.text.includes("Knight") && l.text.includes("uses"));
    const rogueLine = combat.log.findIndex((l) => l.text.includes("Rogue") && l.text.includes("uses"));
    expect(knightLine).toBeGreaterThanOrEqual(0);
    expect(rogueLine).toBeGreaterThanOrEqual(0);
    expect(knightLine).toBeLessThan(rogueLine);
    expect(knight.speed).toBe(8);
  });

  test("a summon skill (isBuff: true, but has a summon effect) gets no Initiative — normal speed order applies", () => {
    const { ctx } = makeCtx();
    const tanky = spawnInto(ctx, "skeleton-guard");
    tanky.hp = tanky.maxHp = 10_000;
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    const self: CombatantRef = { kind: "character", id: summoner.id };
    queueAction(combat, self, "summon-goblin", [self], ctx);
    for (const ref of livingCharacterRefs(combat, ctx)) {
      if (ref.id === summoner.id) continue;
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      queueAction(combat, ref, skillId, targets, ctx);
    }
    resolveRound(combat, ctx);
    const summonerLine = combat.log.findIndex((l) => l.text.includes("Summoner") && l.text.includes("uses"));
    const rogueLine = combat.log.findIndex((l) => l.text.includes("Rogue") && l.text.includes("uses"));
    expect(summonerLine).toBeGreaterThanOrEqual(0);
    expect(rogueLine).toBeGreaterThanOrEqual(0);
    expect(rogueLine).toBeLessThan(summonerLine);
    expect(summoner.speed).toBeLessThan(rogue.speed);
  });

  test("Initiative adds the caster's own bonus and what an ally's skill gives, until the round is over", () => {
    const { ctx } = makeCtx();
    const foe = spawnInto(ctx, "skeleton-guard");
    foe.hp = foe.maxHp = 10_000;
    const refs = Object.fromEntries(ctx.party.map((c) => [c.classId, { kind: "character" as const, id: c.id }]));
    const jester = ctx.party.find((c) => c.classId === "jester")!;
    jester.level = getSkill("battle-ballad").ranks![0]!.unlockLevel;
    jester.unlockedSkillIds.push("battle-ballad");
    jester.mp = jester.maxMp = 100;
    const combat = startCombat("r1", [foe.id], ctx, false);
    const enemy: CombatantRef = { kind: "monster", id: foe.id };
    const bonuses = () => ["knight", "jester", "mage"].map((id) => initiativeBonus(refs[id]!, combat));
    expect(bonuses()).toEqual([0, 0, 0]);

    expect(queueAction(combat, refs.knight!, "breach", [enemy], ctx)).toBeNull();
    expect(queueAction(combat, refs.jester!, "battle-ballad", ctx.party.map((c) => refs[c.classId]!), ctx)).toBeNull();
    const ally = getSkill("battle-ballad").allyInitiativeBonus!;
    expect(bonuses()).toEqual([getSkill("breach").initiativeBonus! + ally, BALANCE.combat.buffInitiativeBonus, ally]);
    expect(initiativeBonus(enemy, combat)).toBe(0);

    resolveRound(combat, ctx);
    expect(bonuses()).toEqual([0, 0, 0]);
  });

  test("MP is deducted at resolution, not at queue time", () => {
    const { ctx } = makeCtx();
    const combat = startCombat("r1", [ctx.monsters[0]!.id], ctx, false);
    const mage = ctx.party.find((p) => p.classId === "mage")!;
    const mpBefore = mage.mp;
    const enemy = livingMonsterRefs(combat, ctx)[0]!;
    queueAction(combat, { kind: "character", id: mage.id }, "fireball", [enemy], ctx);
    expect(mage.mp).toBe(mpBefore);
    resolveRound(combat, ctx);
    expect(mage.mp).toBe(mpBefore - 8);
  });

  test("cooldown decrements each round and re-allows the skill once it hits 0", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.mp = 999;
    const tanky = spawnInto(ctx, "skeleton-guard");
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };

    const mageRef: CombatantRef = { kind: "character", id: ctx.party.find((p) => p.classId === "mage")!.id };

    queueAction(combat, self, "interpose", [mageRef], ctx);
    resolveRound(combat, ctx);
    expect(knight.cooldownsRemaining["interpose"]).toBe(2);
    expect(queueAction(combat, self, "interpose", [mageRef], ctx)).not.toBeNull();

    resolveRound(combat, ctx);
    resolveRound(combat, ctx);
    expect(knight.cooldownsRemaining["interpose"]).toBe(0);
    expect(queueAction(combat, self, "interpose", [mageRef], ctx)).toBeNull();
  });

  test("dead singleEnemy target redirects to another living enemy instead of fizzling", () => {
    const { ctx } = makeCtx();
    const rats = [spawnInto(ctx, "dungeon-rat"), spawnInto(ctx, "dungeon-rat")];
    const combat = startCombat("r1", rats.map((m) => m.id), ctx, false);
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    const [enemyA, enemyB] = livingMonsterRefs(combat, ctx);

    const targetA = getActorByRef(enemyA!, ctx);
    targetA.hp = 0;
    queueAction(combat, { kind: "character", id: rogue.id }, "stab", [enemyA!], ctx);
    for (const ref of livingCharacterRefs(combat, ctx)) {
      if (ref.id === rogue.id) continue;
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      queueAction(combat, ref, skillId, targets, ctx);
    }
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("the target is gone"))).toBe(false);
    const enemyBActor = getActorByRef(enemyB!, ctx);
    expect(enemyBActor.hp).toBeLessThan(enemyBActor.maxHp);
  });

  test("combat resolves to victory once the last monster dies, even across multiple rounds", () => {
    const { ctx } = makeCtx();
    const oneRat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [oneRat.id], ctx, false);

    for (let round = 0; round < 10 && !isCombatOver(combat, ctx); round++) {
      for (const ref of livingCharacterRefs(combat, ctx)) {
        const { skillId, targets } = pickAnyAction(ctx, combat, ref);
        queueAction(combat, ref, skillId, targets, ctx);
      }
      resolveRound(combat, ctx);
    }
    expect(isCombatOver(combat, ctx)).toBe(true);
    expect(combat.outcome).toBe("victory");
  });
});


describe("aggro-weighted targeting", () => {
  test("weightedPick favors higher-weight items over many draws", () => {
    const rng = new Rng(42);
    const items = [
      { name: "low", weight: 1 },
      { name: "high", weight: 99 },
    ];
    let highCount = 0;
    for (let i = 0; i < 1000; i++) {
      const picked = rng.weightedPick(items, (x) => x.weight);
      if (picked.name === "high") highCount++;
    }
    expect(highCount).toBeGreaterThan(900);
  });
});

describe("Archer Overwatch (interrupt)", () => {
  test("casting Overwatch this round interrupts the next monster's turn in the same round", () => {
    const { ctx } = makeCtx();
    ctx.rng.chance = () => true; // the interrupt roll succeeds
    const archer = ctx.party.find((p) => p.classId === "archer")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 999;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: archer.id };
    queueAction(combat, self, "overwatch", [self], ctx);
    const hpBefore = rat.hp;

    resolveRound(combat, ctx);

    // Archer's fear is 0 at combat start, so the shot always lands.
    expect(rat.hp).toBeLessThan(hpBefore);
    expect(archer.activeStatusEffects.some((s) => s.statusEffectId === "overwatched")).toBe(false);
    expect(combat.log.some((l) => l.text.includes("Overwatch"))).toBe(true);
    expect(combat.log.some((l) => l.text.startsWith(`${rat.name} attacks`) || l.text.startsWith(`${rat.name} uses`))).toBe(false);
  });

  test("a landed Overwatch shot that fails its interrupt roll still deals damage, and the monster still acts", () => {
    const { ctx } = makeCtx();
    ctx.rng.chance = () => false; // the interrupt roll fails
    const archer = ctx.party.find((p) => p.classId === "archer")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 999;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: archer.id };
    queueAction(combat, self, "overwatch", [self], ctx);

    resolveRound(combat, ctx);

    expect(rat.hp).toBeLessThan(999);
    expect(archer.activeStatusEffects.some((s) => s.statusEffectId === "overwatched")).toBe(false);
    expect(combat.log.some((l) => l.text.includes("but its turn proceeds"))).toBe(true);
    expect(combat.log.some((l) => l.text.startsWith(`${rat.name} attacks`) || l.text.startsWith(`${rat.name} uses`))).toBe(true);
  });
});

describe("Ninja Shadow Clone (summon combatant)", () => {
  test("Shadow Clone spawns as a real, targetable combatant with aggro, acts right away, and expires after 2 of its own actions", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    const summonRefs = livingSummonRefs(combat, ctx);
    expect(summonRefs).toHaveLength(1);
    const clone = getActorByRef(summonRefs[0]!, ctx) as Summon;
    expect(clone.ownerId).toBe(ninja.id);
    expect(clone.aggro).toBeGreaterThan(ninja.aggro);
    // Its 1st action comes right after the cast, still in round 1.
    expect(clone.actionsTaken).toBe(1);

    resolveRound(combat, ctx);
    expect(clone.actionsTaken).toBe(2);
    expect(livingSummonRefs(combat, ctx)).toHaveLength(0);
  });

  test("Shadow Clone's maxHp is flat (doesn't scale with the Ninja's own maxHp), and its aggro is a flat 20", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    ninja.maxHp = 999; // the clone's maxHp must not follow this
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    const clone = getActorByRef(livingSummonRefs(combat, ctx)[0]!, ctx) as Summon;
    expect(clone.maxHp).toBe(20);
    expect(clone.aggro).toBe(20);
  });

  test("Shadow Strike damages its target and still leaves a clone behind", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 999;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    expect(rat.hp).toBeLessThan(999);
    expect(livingSummonRefs(combat, ctx)).toHaveLength(1);
  });

  test("Shadow Clone detonates for AoE damage against every enemy when it expires", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx); // cast, then the clone's 1st action
    const hpBeforeExpiry = rat.hp;

    resolveRound(combat, ctx); // clone's 2nd action — expires and detonates
    expect(livingSummonRefs(combat, ctx)).toHaveLength(0);
    expect(rat.hp).toBeLessThan(hpBeforeExpiry);
    expect(combat.log.some((l) => l.text.includes("detonates"))).toBe(true);
  });

  test("Shadow Clone detonates when it dies mid-combat, not just when it runs out of actions", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    const clone = getActorByRef(livingSummonRefs(combat, ctx)[0]!, ctx) as Summon;
    clone.hp = 0; // killed before its 2nd action
    const hpBeforeDeath = rat.hp;

    resolveRound(combat, ctx);
    expect(clone.actionsTaken).toBe(1);
    expect(livingSummonRefs(combat, ctx)).toHaveLength(0);
    expect(rat.hp).toBeLessThan(hpBeforeDeath);
    expect(combat.log.some((l) => l.text.includes("detonates"))).toBe(true);
  });

  test("recasting Shadow Clone (dismissing the old one) does not trigger the detonation burst", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);
    ninja.mp = ninja.maxMp;
    ninja.cooldownsRemaining["shadow-strike"] = 0;

    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    expect(combat.log.some((l) => l.text.includes("detonates"))).toBe(false);
    expect(combat.log.some((l) => l.text.includes("dismissed"))).toBe(true);
  });

  test("a clone cast after a reload never takes the id of a dead clone left over from the saved run", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 999;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    // Saved summons keep dead entries while the id counter restarts per process: this leftover holds the id a fresh process would hand out next.
    const first = ctx.summons[0]!;
    const nextId = first.id.replace(/\d+$/, (n) => String(Number(n) + 1));
    ctx.summons.push({ ...first, id: nextId, hp: 0, actionsTaken: first.maxActions });

    ninja.mp = ninja.maxMp;
    ninja.cooldownsRemaining["shadow-strike"] = 0;
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    const before = combat.log.length;
    resolveRound(combat, ctx);

    expect(new Set(ctx.summons.map((s) => s.id)).size).toBe(ctx.summons.length);
    expect(combat.log.slice(before).some((l) => l.text.includes("detonates"))).toBe(false);
    expect(livingSummonRefs(combat, ctx)).toHaveLength(1);
    expect(ctx.summons.filter((s) => s.hp > 0)).toHaveLength(1);
  });

  test("a summon still alive from an earlier combat does not carry over into the next one", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 999;
    const combat = startCombat("r1", [rat.id], ctx, false);
    queueAction(combat, { kind: "character", id: ninja.id }, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);
    expect(ctx.summons.some((s) => s.hp > 0)).toBe(true); // as after a mid-fight save resumed in a later room

    const next = spawnInto(ctx, "dungeon-rat");
    const nextCombat = startCombat("r2", [next.id], ctx, false);

    expect(ctx.summons.every((s) => s.hp <= 0)).toBe(true);
    expect(nextCombat.combatants.some((c) => c.ref.kind === "summon")).toBe(false);
  });

  test("a Shadow Clone still alive when the room's combat ends is dismissed instead of lingering in ctx.summons", () => {
    const game = new Game(1);
    const ninja = game.state.party.find((p) => p.classId === "ninja")!;
    ninja.mp = ninja.maxMp;
    ninja.cooldownsRemaining["shadow-strike"] = 0;
    // Summon casts resolve in plain speed order, so the cast must be fastest for the clone to exist before the 1-hp rat dies.
    ninja.speed = 999;
    const rat = spawnMonster("dungeon-rat", 1);
    rat.hp = 1;
    rat.attack = 0;
    game.ctx.monsters.push(rat);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.monsterIds = [rat.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);

    const ninjaRef: CombatantRef = { kind: "character", id: ninja.id };
    expect(game.queue(ninjaRef, "shadow-strike", [{ kind: "monster", id: rat.id }])).toBeNull();
    for (const ref of game.livingCharactersNeedingAction()) {
      if (ref.id === ninja.id) continue;
      const { skillId, targets } = pickAnyAction(game.ctx, game.state.combat!, ref);
      game.queue(ref, skillId, targets);
    }
    game.resolve();

    expect(game.state.combat?.phase).toBe("over");
    expect(game.state.combat?.outcome).toBe("victory");
    const clone = game.ctx.summons.find((s) => s.ownerId === ninja.id)!;
    expect(clone).toBeDefined();
    expect(clone.hp).toBeGreaterThan(0);

    game.clearFinishedCombat();
    expect(clone.hp).toBe(0);
  });

  test("a Shadow Clone still alive when the party is wiped is dismissed too, same as on victory", () => {
    const game = new Game(2);
    const ninja = game.state.party.find((p) => p.classId === "ninja")!;
    ninja.mp = ninja.maxMp;
    ninja.cooldownsRemaining["shadow-strike"] = 0;
    const rat = spawnMonster("dungeon-rat", 1);
    rat.hp = 99999;
    rat.attack = 0; // the wipe below is simulated directly
    game.ctx.monsters.push(rat);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.monsterIds = [rat.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);

    const ninjaRef: CombatantRef = { kind: "character", id: ninja.id };
    expect(game.queue(ninjaRef, "shadow-strike", [{ kind: "monster", id: rat.id }])).toBeNull();
    for (const ref of game.livingCharactersNeedingAction()) {
      if (ref.id === ninja.id) continue;
      const { skillId, targets } = pickAnyAction(game.ctx, game.state.combat!, ref);
      game.queue(ref, skillId, targets);
    }
    game.resolve();
    expect(game.state.combat?.phase).not.toBe("over");

    const clone = game.ctx.summons.find((s) => s.ownerId === ninja.id)!;
    expect(clone).toBeDefined();
    expect(clone.hp).toBeGreaterThan(0);

    // What the defeat branch of `postMoveCheck`/`resolve()` does on a real wipe.
    for (const c of game.state.party) {
      c.hp = 0;
      c.isAlive = false;
    }
    (game as unknown as { triggerDefeat: () => void }).triggerDefeat();

    expect(game.state.gameOver).toBe("defeat");
    expect(game.state.combat).toBeNull();
    expect(clone.hp).toBe(0);
  });
});

describe("Ninja Smoke Bomb (stealth / untargetable)", () => {
  test("a stealthed character is excluded from monster-facing target pools but still selectable by allies", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "smoke-bomb", [self], ctx);
    resolveRound(combat, ctx);

    expect(ninja.activeStatusEffects.some((s) => s.statusEffectId === "stealthed")).toBe(true);
    const enemyFacingRefs = livingPlayerSideEnemyFacingRefs(combat, ctx);
    expect(enemyFacingRefs.some((r) => r.kind === "character" && r.id === ninja.id)).toBe(false);
    const allyRefs = livingCharacterRefs(combat, ctx);
    expect(allyRefs.some((r) => r.id === ninja.id)).toBe(true);
  });

  test("Smoke Bomb covers every living party member in smoke, but not the summons", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 999;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);
    expect(ctx.summons.some((s) => s.hp > 0)).toBe(true);

    queueAction(combat, self, "smoke-bomb", [self], ctx);
    resolveRound(combat, ctx);

    const covered = (a: { activeStatusEffects: { statusEffectId: string }[] }) => a.activeStatusEffects.some((s) => s.statusEffectId === "smoke-cover");
    expect(ctx.party.filter((p) => p.isAlive).every(covered)).toBe(true);
    expect(ctx.summons.some(covered)).toBe(false);
  });

  test("Smoke Cover makes enemy attacks miss at roughly its dodge chance", () => {
    const { ctx } = makeCtx();
    const c = ctx.party.find((p) => p.classId !== "ninja")!;
    c.activeStatusEffects.push({ statusEffectId: "smoke-cover-iii", turnsRemaining: 2 });
    const combat = startCombat("r1", [ctx.monsters[0]!.id], ctx, false);
    const rng = new Rng(9);
    let dodges = 0;
    const total = 6000;
    for (let i = 0; i < total; i++) if (rollDodge(c, rng, combat)) dodges++;
    expect(dodges / total).toBeGreaterThan(0.41);
    expect(dodges / total).toBeLessThan(0.49);
  });
});

describe("Shadow Clone basic attack", () => {
  test("a landed basic attack from the clone can open a bleed on its target", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 999;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: ninja.id };
    ctx.rng.next = () => 0; // every hit lands and every chance roll succeeds
    queueAction(combat, self, "shadow-strike", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    const clone = ctx.summons.find((s) => s.archetypeId === "shadow-clone")!;
    expect(clone.actionsTaken).toBe(1);
    expect(rat.activeStatusEffects.some((s) => s.statusEffectId === "bleeding")).toBe(true);
  });
});

describe("Summoner self-buff on summon", () => {
  const cases: [string, string, number][] = [
    ["summon-goblin", "skittish", 1],
    ["summon-spirit", "spirit-bound", 1],
    ["summon-golem", "stone-skin", 10],
    ["summon-hellfire-imp", "hellfire-kindled", 35],
  ];
  for (const [skillId, statusId, level] of cases) {
    test(`${skillId} buffs the Summoner alone with ${statusId}`, () => {
      const { ctx } = makeCtx();
      const summoner = ctx.party.find((p) => p.classId === "summoner")!;
      summoner.level = level;
      summoner.unlockedSkillIds.push(skillId);
      summoner.mp = summoner.maxMp = 999;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.attack = 0;
      rat.hp = rat.maxHp = 999;
      const combat = startCombat("r1", [rat.id], ctx, false);
      const self: CombatantRef = { kind: "character", id: summoner.id };
      const skill = getSkill(skillId);
      const targets: CombatantRef[] = skill.target === "self" ? [self] : [{ kind: "monster", id: rat.id }];
      expect(queueAction(combat, self, skillId, targets, ctx)).toBeNull();
      resolveRound(combat, ctx);

      const has = (a: { activeStatusEffects: { statusEffectId: string }[] }) => a.activeStatusEffects.some((s) => s.statusEffectId === statusId);
      expect(has(summoner)).toBe(true);
      expect(ctx.party.filter((p) => p !== summoner).some(has)).toBe(false);
      expect(ctx.summons.some(has)).toBe(false);
    });
  }

  test("Spirit-Bound raises max HP and HP together, and leaves HP alone when it fades", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const baseMax = summoner.maxHp;
    summoner.hp = baseMax - 20;
    const log: { text: string; kind: string }[] = [];
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "spirit-bound", durationTurns: 2 }, summoner, summoner, { log } as never);
    expect(summoner.maxHp).toBe(baseMax + 15);
    expect(summoner.maxHp - summoner.hp).toBe(20);

    recomputeCharacterStats(summoner, 100, null);
    expect(summoner.maxHp).toBe(baseMax + 15);

    expireStatusEffect(summoner, summoner.activeStatusEffects.find((s) => s.statusEffectId === "spirit-bound")!, { log } as never);
    expect(summoner.maxHp).toBe(baseMax);
    expect(summoner.hp).toBe(baseMax - 5);
  });

  test("Spirit-Bound landing on a fallen character raises max HP but leaves HP at 0", () => {
    const { ctx } = makeCtx();
    const c = ctx.party[0]!;
    c.hp = 0;
    c.isAlive = false;
    const before = c.maxHp;
    const log: { text: string; kind: string }[] = [];
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "spirit-bound", durationTurns: 2 }, c, c, { log } as never);
    expect(c.maxHp).toBe(before + 15);
    expect(c.hp).toBe(0);
  });

  test("Spirit-Bound fading at full HP only trims HP down to the restored max", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const baseMax = summoner.maxHp;
    const log: { text: string; kind: string }[] = [];
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "spirit-bound", durationTurns: 2 }, summoner, summoner, { log } as never);
    expect(summoner.hp).toBe(baseMax + 15);
    expireStatusEffect(summoner, summoner.activeStatusEffects.find((s) => s.statusEffectId === "spirit-bound")!, { log } as never);
    expect(summoner.hp).toBe(baseMax);
  });
});

describe("Summoner minion cap and Mastery (summon combatant)", () => {
  test("casting a different-type summon while at the default 1-minion cap replaces the active one", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };

    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx);
    expect(ctx.summons.filter((s) => s.hp > 0)).toHaveLength(1);
    expect(ctx.summons.find((s) => s.hp > 0)!.archetypeId).toBe("goblin-thrower");

    queueAction(combat, self, "summon-spirit", [self], ctx);
    resolveRound(combat, ctx);
    const active = ctx.summons.filter((s) => s.hp > 0);
    expect(active).toHaveLength(1);
    expect(active[0]!.archetypeId).toBe("healer-spirit");
  });

  test("a summon acts right after the cast whatever its speed", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 10;
    summoner.unlockedSkillIds.push("summon-golem");
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemy: CombatantRef = { kind: "monster", id: rat.id };
    const self: CombatantRef = { kind: "character", id: summoner.id };

    // stone-golem's speed (6) < the Summoner's own speed (10).
    queueAction(combat, self, "summon-golem", [enemy], ctx);
    resolveRound(combat, ctx);
    const golem = ctx.summons.find((s) => s.archetypeId === "stone-golem")!;
    expect(golem.speed).toBeLessThan(summoner.speed);
    expect(golem.actionsTaken).toBe(1);

    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx);
    const goblin = ctx.summons.find((s) => s.archetypeId === "goblin-thrower")!;
    expect(goblin.speed).toBeGreaterThan(golem.speed);
    expect(goblin.actionsTaken).toBe(1);
  });

  test("a passive summon gets no turn of its own right after the cast", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 20;
    summoner.unlockedSkillIds.push("totem-recall");
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };
    queueAction(combat, self, "totem-recall", [self], ctx);
    resolveRound(combat, ctx);
    const totem = ctx.summons.find((s) => s.archetypeId === "recall-totem")!;
    expect(combat.log.some((e) => e.session?.actorId === summoner.id && e.session.summonIds.includes(summoner.id))).toBe(false);
    expect(totem.actionsTaken).toBe(0);
  });

  test("a minion's stats ignore the Summoner's active buffs, so a self-buff is not frozen into the next minion", () => {
    const castGoblin = (buffIds: string[]) => {
      const { ctx } = makeCtx();
      const summoner = ctx.party.find((p) => p.classId === "summoner")!;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.attack = 0;
      rat.hp = rat.maxHp = 999;
      const combat = startCombat("r1", [rat.id], ctx, false);
      for (const id of buffIds) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: id, durationTurns: 2 }, summoner, summoner, { log: combat.log });
      const self: CombatantRef = { kind: "character", id: summoner.id };
      queueAction(combat, self, "summon-goblin", [self], ctx);
      resolveRound(combat, ctx);
      return { summoner, goblin: ctx.summons.find((s) => s.archetypeId === "goblin-thrower")! };
    };
    const plain = castGoblin([]);
    const buffed = castGoblin(["hellfire-kindled", "spirit-bound", "stone-skin"]);
    expect(buffed.summoner.magicPower).toBeGreaterThan(plain.summoner.magicPower);
    expect(buffed.goblin.attack).toBe(plain.goblin.attack);
    expect(buffed.goblin.maxHp).toBe(plain.goblin.maxHp);
    expect(buffed.goblin.defense).toBe(plain.goblin.defense);
  });

  test("recasting the same summon skill replaces only that minion, not a duplicate, and the surviving combatant ref resolves to the live one", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };

    const err1 = queueAction(combat, self, "summon-goblin", [self], ctx);
    expect(err1).toBeNull();
    resolveRound(combat, ctx);

    // Clear the cooldown, or the 2nd queueAction would silently no-op and the test pass for the wrong reason.
    summoner.cooldownsRemaining["summon-goblin"] = 0;
    summoner.mp = summoner.maxMp;
    const err2 = queueAction(combat, self, "summon-goblin", [self], ctx);
    expect(err2).toBeNull();
    resolveRound(combat, ctx);

    expect(ctx.summons.filter((s) => s.hp > 0 && s.archetypeId === "goblin-thrower")).toHaveLength(1);

    // The dismissed entry must not shadow the live one when resolved by ref.
    const summonRef = combat.combatants.find((c) => c.ref.kind === "summon")!.ref;
    const resolved = getActorByRef(summonRef, ctx) as Summon;
    expect(resolved.hp).toBeGreaterThan(0);
  });

  test("a minion that expires by running out of actions is zeroed out, not left as a ghost that still counts toward the owner's active-minion cap", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.maxHp = rat.hp = 100000;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };

    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx); // action 1: Goblin Thrower outspeeds the Summoner, so it acts on spawn
    resolveRound(combat, ctx); // action 2
    resolveRound(combat, ctx); // action 3 — goblin-thrower's maxActions, expires this round
    resolveRound(combat, ctx); // no-op: goblin already expired and pruned

    const goblin = ctx.summons.find((s) => s.archetypeId === "goblin-thrower")!;
    expect(goblin.actionsTaken).toBe(3);
    expect(goblin.hp).toBe(0);
    expect(combat.combatants.some((c) => c.ref.kind === "summon")).toBe(false);

    summoner.cooldownsRemaining["summon-spirit"] = 0;
    summoner.mp = summoner.maxMp;
    queueAction(combat, self, "summon-spirit", [self], ctx);
    resolveRound(combat, ctx);
    const activeMinions = combat.combatants.filter((c) => c.ref.kind === "summon");
    expect(activeMinions).toHaveLength(1);
    expect((getActorByRef(activeMinions[0]!.ref, ctx) as Summon).archetypeId).toBe("healer-spirit");
  });

  test("reaching passive rank 2 by level (without casting anything) raises the cap to 2 different-type minions", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 20; // passive rank 2: +1 cap
    recomputeCharacterStats(summoner, 100, null);
    summoner.hp = summoner.maxHp;
    summoner.mp = summoner.maxMp;
    summoner.unlockedSkillIds.push("summon-golem");
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    // Goblin Thrower acts the round it is cast; high HP keeps the rat alive for the Summoner's later turns.
    rat.hp = 500;
    rat.maxHp = 500;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };

    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx);
    queueAction(combat, self, "summon-spirit", [self], ctx);
    resolveRound(combat, ctx);

    let active = ctx.summons.filter((s) => s.hp > 0);
    expect(active.map((s) => s.archetypeId).sort()).toEqual(["goblin-thrower", "healer-spirit"]);

    queueAction(combat, self, "summon-golem", [self], ctx);
    resolveRound(combat, ctx);
    active = ctx.summons.filter((s) => s.hp > 0);
    expect(active.map((s) => s.archetypeId).sort()).toEqual(["healer-spirit", "stone-golem"]);
  });

  test("a level-35 Summoner's minions spawn with +17% attack, +30% maxHp from the passive, innately", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 35; // passive rank 3: +17% attack, +30% maxHp
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };
    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx);
    const goblin = ctx.summons.find((s) => s.archetypeId === "goblin-thrower")!;

    // From the cast formula, not a before/after ratio: the Summoner's sourceStat also grows with level.
    const cast = getSummonCast("summon-goblin");
    const skillRank = effectiveSkillRank(getSkill("summon-goblin"), summoner.level) || 1;
    const maxHpPercent = cast.stat.maxHp.percent as number;
    const attackPercent = Array.isArray(cast.stat.attack.percent) ? cast.stat.attack.percent[skillRank - 1]! : cast.stat.attack.percent;
    const expectedMaxHp = Math.round(cast.stat.maxHp.base + (maxHpPercent / 100) * summoner.maxHp * 1.3);
    const expectedAttack = Math.round(cast.stat.attack.base + (attackPercent / 100) * summoner.magicPower * 1.17);
    expect(goblin.maxHp).toBe(expectedMaxHp);
    expect(goblin.attack).toBe(expectedAttack);
  });

  test("Healer Spirit heals on its own turn regardless of which of its 2 heal skills is picked", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };

    queueAction(combat, self, "summon-spirit", [self], ctx);
    resolveRound(combat, ctx); // spirit spawns mid-round, doesn't act yet
    knight.hp = 1;

    resolveRound(combat, ctx); // spirit's own 1st turn
    expect(combat.log.some((l) => l.kind === "heal")).toBe(true);
  });

  test("Healer Spirit's heal skills only ever target party characters, never another summon or itself", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 20; // passive rank 2: +1 cap, lets Goblin Thrower and Healer Spirit coexist
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = 500; // survives the goblin/party's attacks long enough for the Spirit to get its own turn
    rat.maxHp = 500;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };

    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx);
    queueAction(combat, self, "summon-spirit", [self], ctx);
    resolveRound(combat, ctx); // spirit spawns mid-round, doesn't act yet

    const goblin = ctx.summons.find((s) => s.archetypeId === "goblin-thrower")!;
    goblin.hp = 1; // lowest HP% on the field, so it would win any heal that may target summons
    goblin.actionsTaken = 0; // keep it from expiring before the Spirit's turn
    knight.hp = Math.max(1, Math.round(knight.maxHp * 0.5));

    const logLengthBeforeSpiritTurn = combat.log.length;
    resolveRound(combat, ctx); // spirit's own turn, whichever of its 2 heal skills is rolled
    const newLogEntries = combat.log.slice(logLengthBeforeSpiritTurn);
    const healEntries = newLogEntries.filter((l) => l.kind === "heal");
    expect(healEntries.length).toBeGreaterThan(0);
    // By log name, not goblin.hp: damage floors at 1, so a hit on the goblin this round must not fail this.
    expect(healEntries.some((l) => l.text.includes(goblin.name))).toBe(false);
  });

  test("Summon Hellfire Imp spawns exactly 1 imp and damages every enemy exactly once", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 35;
    recomputeCharacterStats(summoner, 100, null);
    summoner.hp = summoner.maxHp;
    summoner.mp = summoner.maxMp;
    summoner.unlockedSkillIds.push("summon-hellfire-imp");
    const rat1 = spawnInto(ctx, "dungeon-rat");
    const rat2 = spawnInto(ctx, "dungeon-rat");
    rat1.attack = 0;
    rat2.attack = 0;
    const combat = startCombat("r1", [rat1.id, rat2.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };
    const targets = autoResolveTargets("allEnemies", self, combat, ctx) ?? [];

    const hpBefore = [rat1.hp, rat2.hp];
    queueAction(combat, self, "summon-hellfire-imp", targets, ctx);
    resolveRound(combat, ctx);

    expect(ctx.summons.filter((s) => s.archetypeId === "hellfire-imp")).toHaveLength(1);
    expect(rat1.hp).toBeLessThan(hpBefore[0]!);
    expect(rat2.hp).toBeLessThan(hpBefore[1]!);
  });
});

