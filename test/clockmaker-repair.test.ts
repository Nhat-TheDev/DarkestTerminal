import { describe, expect, test } from "bun:test";
import { getClass, rankTokenCost, upgradedSkill, getSkill, validateClass } from "../src/data/classes";
import { applySkillEffects, queueAction, resolveRound, startCombat, summonCoreUsage } from "../src/engine/combat";
import { runEmergencyRepairs } from "../src/engine/emergencyRepair";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import { createCharacter } from "../src/engine/party";
import { applyDyingDamage } from "../src/engine/survival";
import { Game } from "../src/engine/game";
import { getRoom } from "../src/engine/dungeon";
import { APP_VERSION, gameFromSave, isSaveStateValid, saveBody, type SaveFile } from "../src/engine/save";
import { ENDING_CHECKPOINT_FLOOR_DEPTH } from "../src/data/endings";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import { makeCtx, spawnInto, withoutDamageRolls, pinData } from "./helpers";
import type { Character, Monster } from "../src/types";
import { getForm } from "../src/data/forms";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [getClass("clockmaker").passiveSkill, { rankTokens: { gainOnBasicAttackHit: 1, overchargePercent: 35, upgradeCostsBySlot: { 1: 3, 5: 5 } }, ranks: { 1: { emergencyRepair: { belowHpPercent: 20, perRoom: 1, restorePercent: 30, tokenCost: 2 }, rankTokensOnKill: 1 }, 2: { emergencyRepair: { belowHpPercent: 20, perRoom: 2, restorePercent: 30, tokenCost: 2 } }, 3: { emergencyRepair: { belowHpPercent: 20, perRoom: 2, restorePercent: 30, tokenCost: 2 } } } }],
  [getForm("on-foot"), { statPercent: { maxHp: 100 } }],
  [getStatusEffect("riposte"), { reflectDamagePercent: 40, debuffsAttackerOnHit: undefined }],
  [getStatusEffect("gear"), { maxStacks: 10 }],
);

const CLASS_ID = "clockmaker";
const GEAR = "gear";
const HP = 100000;
const held = (c: Character) => c.activeStatusEffects.find((s) => s.statusEffectId === GEAR)?.stacks ?? 0;
const give = (c: Character, n: number) => {
  for (let i = 0; i < n; i++) applyStatusEffectToActor(c, GEAR, null, { log: [] });
};

function scene(level = 20, monsterCount = 1) {
  const { ctx } = makeCtx();
  const cls = getClass(CLASS_ID);
  const clock = createCharacter("clock", cls.name, cls, level);
  const index = ctx.party.findIndex((c) => c.classId === CLASS_ID);
  if (index >= 0) ctx.party[index] = clock;
  else ctx.party.push(clock);
  clock.mp = clock.maxMp = 500;
  clock.maxHp = clock.hp = 100;
  clock.defense = 0;
  clock.attack = 100;
  clock.speed = 1;
  const monsters: Monster[] = Array.from({ length: monsterCount }, () => {
    const m = spawnInto(ctx, "dungeon-rat");
    m.maxHp = m.hp = HP;
    m.defense = 0;
    m.attack = 0;
    applyStatusEffectToActor(m, "stunned", 99, { log: [] });
    return m;
  });
  const combat = startCombat("r1", monsters.map((m) => m.id), ctx, false);
  const ref = { kind: "character" as const, id: clock.id };
  const monsterRefs = monsters.map((m) => ({ kind: "monster" as const, id: m.id }));
  const hit = (amount: number) =>
    resolveSkillEffect({ kind: "damage", amount, offenseMultiplierPercent: 0 }, monsters[0]!, clock, { log: combat.log, party: ctx.party });
  const settle = () => runEmergencyRepairs(ctx.party, combat);
  const attack = (amount: number) => {
    hit(amount);
    settle();
  };
  const queueUpgrade = () => expect(queueAction(combat, ref, "limpet-charge", monsterRefs, ctx, { upgraded: true })).toBeNull();
  return { ctx, clock, monsters, combat, ref, monsterRefs, hit, settle, attack, queueUpgrade };
}

describe("Rank 0", () => {
  withoutDamageRolls();

  test("a Flung Cog hit grants 1 Gear, a miss none", () => {
    const s = scene(4);
    expect(queueAction(s.combat, s.ref, "flung-cog", s.monsterRefs, s.ctx)).toBeNull();
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
    applyStatusEffectToActor(s.clock, "blinded", 3, { log: [] });
    s.ctx.rng.next = () => 0;
    expect(queueAction(s.combat, s.ref, "flung-cog", s.monsterRefs, s.ctx)).toBeNull();
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
  });

  test.each([
    [4, 1],
    [5, 2],
  ])("a killing Flung Cog at level %s grants %s Gear", (level, gear) => {
    const s = scene(level, 2);
    s.monsters[0]!.hp = 1;
    expect(queueAction(s.combat, s.ref, "flung-cog", [s.monsterRefs[0]!], s.ctx)).toBeNull();
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(gear);
  });

  test("Cores open at Rank I", () => {
    expect(summonCoreUsage(scene(4).clock, scene(4).ctx).max).toBe(0);
    const s = scene(5);
    expect(summonCoreUsage(s.clock, s.ctx).max).toBe(5);
  });

  test("a top-rank upgrade is overcharged by 35% and costs the undiscounted Gear", () => {
    const { clock } = scene(4);
    const skill = getSkill("flung-cog");
    expect(getClass(CLASS_ID).passiveSkill.rankTokens!.overchargePercent).toBe(35);
    expect(rankTokenCost(clock, getSkill("limpet-charge"))).toBe(3);
    expect(upgradedSkill(clock, skill).overchargePercent).toBe(35);
  });

  test("Rank 0 has no repair and Gear is kept", () => {
    const s = scene(4);
    give(s.clock, 4);
    s.attack(85);
    expect(s.clock.hp).toBe(15);
    expect(held(s.clock)).toBe(4);
  });

  test("the passive text names neither kill Gear, Cores nor the repair", () => {
    const passive = getClass(CLASS_ID).passiveSkill;
    const text = formatPassiveEffect(passive, passive.ranks[0]!);
    expect(text).not.toContain("per enemy killed");
    expect(text).not.toContain("Cores");
    expect(text).not.toContain("Emergency Repair");
    expect(formatPassiveEffect(passive, passive.ranks[1]!)).toContain("Emergency Repair");
  });
});

describe("Emergency Repair", () => {
  withoutDamageRolls();

  test.each([
    [80, 2, 20, 2],
    [81, 2, 49, 0],
    [81, 1, 19, 1],
    [100, 2, 0, 2],
  ])("after %s damage with %s Gear: HP %s, Gear %s", (damage, gear, hp, left) => {
    const s = scene(5);
    give(s.clock, gear);
    s.attack(damage);
    expect(s.clock.hp).toBe(hp);
    expect(held(s.clock)).toBe(left);
  });

  test("the repair is a flat share of Max HP, and the line names the cost and uses left", () => {
    const s = scene(20);
    give(s.clock, 4);
    s.attack(81);
    expect(s.clock.hp).toBe(49);
    expect(s.combat.log.at(-1)!.text).toBe("Clockmaker's gears catch: 30 HP restored (2 Gear, 1 left this room).");
  });

  test("odd Max HP rounds the restore down", () => {
    const s = scene(5);
    s.clock.maxHp = s.clock.hp = 99;
    give(s.clock, 2);
    s.attack(89);
    expect(s.clock.hp).toBe(39);
  });

  test("the repair ignores healing reduction", () => {
    const s = scene(20);
    applyStatusEffectToActor(s.clock, "systemic-collapse", 3, { log: [] });
    give(s.clock, 2);
    s.attack(81);
    expect(s.clock.hp).toBe(49);
  });

  test("a lethal hit neither revives nor triggers Reassembly", () => {
    const s = scene(35);
    give(s.clock, 4);
    s.attack(500);
    expect(s.clock.isAlive).toBe(false);
    expect(s.clock.hp).toBe(0);
    expect(s.clock.activeStatusEffects.some((a) => a.statusEffectId === "reassembly")).toBe(false);
  });

  test("another revival still works", () => {
    const s = scene(35);
    applyStatusEffectToActor(s.clock, "guardian-angel", 10, { log: [] });
    s.attack(500);
    expect(s.clock.isAlive).toBe(true);
    expect(s.clock.hp).toBeGreaterThan(0);
  });

  test("dying damage does not revive", () => {
    const s = scene(35);
    s.clock.hp = 1;
    applyDyingDamage(s.ctx.party, s.combat.log);
    expect(s.clock.isAlive).toBe(false);
  });
});

describe("qualifying attacks", () => {
  withoutDamageRolls();

  test("two hits of one attack are judged once, at the end", () => {
    const s = scene(5);
    s.clock.hp = 25;
    give(s.clock, 2);
    s.hit(10);
    s.hit(7);
    expect(s.clock.hp).toBe(8);
    s.settle();
    expect(s.clock.hp).toBe(38);
  });

  test("a later hit that kills leaves no repair", () => {
    const s = scene(5);
    s.clock.hp = 25;
    give(s.clock, 2);
    s.hit(10);
    s.hit(15);
    s.settle();
    expect(s.clock.isAlive).toBe(false);
    expect(held(s.clock)).toBe(2);
  });

  test("a monster's turn repairs at its end", () => {
    const s = scene(5);
    give(s.clock, 2);
    for (const ally of s.ctx.party) if (ally !== s.clock) Object.assign(ally, { hp: 0, isAlive: false });
    s.clock.hp = 25;
    const rat = s.monsters[0]!;
    rat.activeStatusEffects = [];
    rat.attack = 17;
    applyStatusEffectToActor(rat, "silenced", 9, { log: [] });
    s.ctx.rng.next = () => 0.5;
    resolveRound(s.combat, s.ctx);
    expect(s.clock.hp).toBe(38);
    expect(held(s.clock)).toBe(0);
  });

  test("ripostes on a multi-hit cast repair once, after the last hit", () => {
    const s = scene(5);
    applyStatusEffectToActor(s.monsters[0]!, "riposte", 10, { log: [] });
    give(s.clock, 2);
    s.clock.hp = 25;
    const skill = { ...getSkill("flung-cog"), alwaysHits: true, effects: [{ kind: "damage" as const, amount: 20, offenseMultiplierPercent: 0, hitCount: 3 }] };
    applySkillEffects(skill, s.clock, s.monsters, s.combat, s.ctx, s.combat.log);
    expect(s.clock.hp).toBeLessThan(20);
    expect(s.clock.hp).toBeGreaterThan(0);
    const before = s.clock.hp;
    s.settle();
    expect(s.clock.hp).toBe(before + 30);
  });

  test.each(["dot", "selfCost", "hazard", "fullShield"] as const)("%s spends nothing", (cause) => {
    const s = scene(5);
    give(s.clock, 2);
    s.clock.hp = 10;
    if (cause === "dot") {
      applyStatusEffectToActor(s.clock, "burning", 3, { log: [] });
      resolveRound(s.combat, s.ctx);
    } else if (cause === "selfCost") {
      resolveSkillEffect({ kind: "damage", amount: 3 }, s.clock, s.clock, { log: s.combat.log, party: s.ctx.party });
      s.settle();
    } else if (cause === "hazard") {
      applyDyingDamage([s.clock], s.combat.log);
      s.settle();
    } else {
      s.clock.artifactShields = [{ artifactInstanceId: "x", amount: 999 }] as Character["artifactShields"];
      s.attack(5);
    }
    expect(s.clock.hp).toBeLessThanOrEqual(10);
    expect(held(s.clock)).toBe(2);
  });
});

describe("repair limits", () => {
  withoutDamageRolls();

  test.each([
    [5, 1],
    [20, 2],
    [35, 2],
  ])("level %s repairs %s times a room, once a round", (level, perRoom) => {
    const s = scene(level);
    give(s.clock, 10);
    s.attack(81);
    s.attack(39);
    expect(s.clock.hp).toBe(10);
    let repairs = 1;
    for (let round = 2; round <= 3; round++) {
      s.combat.roundNumber = round;
      s.clock.hp = 100;
      s.attack(90);
      if (s.clock.hp === 40) repairs++;
    }
    expect(repairs).toBe(perRoom);
    expect(held(s.clock)).toBe(10 - 2 * perRoom);
  });

  test("Gear gained while low does not repair until the next attack", () => {
    const s = scene(5);
    s.attack(90);
    give(s.clock, 2);
    s.settle();
    expect(s.clock.hp).toBe(10);
    s.attack(1);
    expect(s.clock.hp).toBe(39);
  });

  test("a new fight in the same room resets the round limit only", () => {
    const s = scene(20);
    give(s.clock, 6);
    s.attack(81);
    startCombat("r1", [s.monsters[0]!.id], s.ctx, false);
    s.clock.hp = 100;
    s.attack(81);
    expect(s.clock.hp).toBe(49);
    s.combat.roundNumber = 2;
    s.clock.hp = 100;
    s.attack(81);
    expect(s.clock.hp).toBe(19);
  });

  test("uses survive save and load; a new room or floor resets them without touching Gear", () => {
    const game = new Game(81, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.emergencyRepair = { roomUses: 2, round: 3, roundUses: 1 };
    give(clock, 4);
    const load = (g: Game) => {
      const save: SaveFile = { ...JSON.parse(saveBody(g)), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: 35, partyClassIds: g.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
      return gameFromSave(save, "slot5", 81);
    };
    const restored = load(game);
    expect(restored.state.party[0]!.emergencyRepair).toEqual({ roomUses: 2, round: 3, roundUses: 1 });
    const room = getRoom(restored.state.floor, restored.state.currentRoomId);
    room.cleared = true;
    restored.state.combat = null;
    restored.move(room.connectedRoomIds[0]!);
    expect(restored.state.party[0]!.emergencyRepair).toBeUndefined();
    expect(held(restored.state.party[0]!)).toBe(4);
    restored.state.party[0]!.emergencyRepair = { roomUses: 1, round: 1, roundUses: 1 };
    restored.state.floor.depth = ENDING_CHECKPOINT_FLOOR_DEPTH;
    restored.state.continuedPastCheckpoint = true;
    restored.state.combat = null;
    restored.advanceToNextFloor();
    expect(restored.state.party[0]!.emergencyRepair).toBeUndefined();
    Object.assign(restored.state.party[0]!, { emergencyRepair: { roomUses: -1 } });
    expect(isSaveStateValid(restored.state)).toBe(false);
  });

  test("an old save with a spent Death Save still loads", () => {
    const game = new Game(81, [CLASS_ID, "knight", "mage", "acolyte"]);
    Object.assign(game.state.party[0]!, { deathSaveUsed: true });
    expect(isSaveStateValid(game.state)).toBe(true);
  });

  test("loaders reject invalid repair and kill-Gear values", () => {
    const cls = structuredClone(getClass(CLASS_ID));
    cls.passiveSkill.ranks[1]!.emergencyRepair!.restorePercent = 101;
    expect(() => validateClass(cls)).toThrow(/emergencyRepair/);
    const other = structuredClone(getClass(CLASS_ID));
    other.passiveSkill.ranks[1]!.rankTokensOnKill = -1;
    expect(() => validateClass(other)).toThrow(/rankTokensOnKill/);
  });
});

describe("reserved Gear", () => {
  withoutDamageRolls();

  test("queuing holds the cost; 1 free Gear cannot repair; acting spends it once", () => {
    const s = scene(5);
    give(s.clock, 4);
    s.queueUpgrade();
    expect(held(s.clock)).toBe(1);
    s.attack(90);
    expect(s.clock.hp).toBe(10);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
    expect(s.monsters[0]!.activeStatusEffects.some((a) => a.statusEffectId === "limpet-ii")).toBe(true);
  });

  test("a miss still spends the hold", () => {
    const s = scene(35);
    give(s.clock, 4);
    expect(queueAction(s.combat, s.ref, "walking-engine", s.monsterRefs, s.ctx, { upgraded: true })).toBeNull();
    applyStatusEffectToActor(s.clock, "blinded", 3, { log: [] });
    s.ctx.rng.next = () => 0;
    s.ctx.rng.chance = () => false;
    resolveRound(s.combat, s.ctx);
    expect(s.monsters[0]!.hp).toBe(HP);
    expect(held(s.clock)).toBe(1);
  });

  test("a cancelled action refunds the hold once", () => {
    const s = scene(5);
    give(s.clock, 4);
    s.queueUpgrade();
    applyStatusEffectToActor(s.clock, "stunned", 2, { log: [] });
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(4);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(4);
  });

  test("winning before acting refunds once", () => {
    const s = scene(5);
    give(s.clock, 4);
    s.queueUpgrade();
    applyStatusEffectToActor(s.monsters[0]!, "burning", 3, { log: [] });
    s.monsters[0]!.hp = 1;
    resolveRound(s.combat, s.ctx);
    expect(s.combat.outcome).toBe("victory");
    expect(held(s.clock)).toBe(4);
  });

  test("a lost room refunds nothing", () => {
    const s = scene(5);
    give(s.clock, 4);
    s.queueUpgrade();
    for (const c of s.ctx.party) Object.assign(c, { hp: 0, isAlive: false });
    resolveRound(s.combat, s.ctx);
    expect(s.combat.outcome).toBe("defeat");
    expect(held(s.clock)).toBe(1);
  });

  test("the hold is saved with the action, and a save without one is reserved on load", () => {
    const game = new Game(81, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.level = 5;
    clock.mp = clock.maxMp = 500;
    give(clock, 4);
    const rat = spawnInto(game.ctx, "dungeon-rat");
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.monsterIds = [rat.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);
    expect(game.queue({ kind: "character", id: clock.id }, "limpet-charge", [{ kind: "monster", id: rat.id }], { upgraded: true })).toBeNull();
    const load = (body: string) => {
      const save: SaveFile = { ...JSON.parse(body), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: 5, partyClassIds: game.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
      return gameFromSave(save, "slot5", 81);
    };
    const restored = load(saveBody(game));
    expect(held(restored.state.party[0]!)).toBe(1);
    expect(restored.state.combat!.queuedActions[0]!.reservedTokens).toBe(3);

    delete game.state.combat.queuedActions[0]!.reservedTokens;
    give(clock, 3);
    const legacy = load(saveBody(game));
    expect(held(legacy.state.party[0]!)).toBe(1);
    expect(legacy.state.combat!.queuedActions[0]!.reservedTokens).toBe(3);

    Object.assign(restored.state.combat!.queuedActions[0]!, { reservedTokens: "3" });
    expect(isSaveStateValid(restored.state)).toBe(false);
  });
});
