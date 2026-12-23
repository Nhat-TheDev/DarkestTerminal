import { describe, expect, test } from "bun:test";
import { getClass, getSkill } from "../src/data/classes";
import { expCostForLevel } from "../src/data/levelGrowth";
import { spawnMonster } from "../src/data/monsters";
import { getStatusEffect } from "../src/data/statusEffects";
import {
  applySkillEffects, autoResolveTargets, isCombatOver, livingCharacterRefs, livingMonsterRefs, queueAction, resolveRound, spawnAdditionalSummon, startCombat,
} from "../src/engine/combat";
import { diceCap } from "../src/engine/dice";
import { getRoom, moveToRoom } from "../src/engine/dungeon";
import { leaveForm } from "../src/engine/forms";
import { Game } from "../src/engine/game";
import { applyPartyExp } from "../src/engine/party";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { gameFromSave, loadSave, saveRun } from "../src/engine/save";
import type { Character, CombatantRef, Monster } from "../src/types";
import { flat, foe, MONSTER_HP, ref, rig, scene, stacksOf, statusOf, type Scene } from "./acceptanceScene";
import { withoutDamageRolls, pinData } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";
import { GROWTH_WEIGHTS } from "../src/data/growthWeights";
import { getForm } from "../src/data/forms";

pinData(
  [BALANCE.floorGeneration, { eventRoomWeight: 0.25 }],
  [getClass("plague-doctor"), { baseMaxHp: 85 }],
  [getClass("plague-doctor").passiveSkill, { ranks: { 1: { toxicityMax: 5 }, 2: { toxicityMax: 5 }, 3: { toxicityMax: 5 } } }],
  [getForm("on-foot"), { statPercent: { aggro: 100, attack: 100, defense: 100, maxHp: 100, speed: 100 } }],
  [GROWTH_WEIGHTS, { classGrowthWeights: { "plague-doctor": { maxHp: 1.3 } } }],
);

describe("a clone dying under a per-target hit quota", () => {
  withoutDamageRolls();

  test("only the Clone's own hits are lost", () => {
    const s = scene(["ninja", "mage"], 35);
    const clone = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, s.get("ninja"), s.combat, s.ctx, [])!;
    clone.hp = 1;
    const mage = s.get("mage");
    const before = mage.hp;
    const volley = flat(10, { target: "allEnemies", alwaysHits: true, effects: [{ kind: "damage", amount: 10, offenseMultiplierPercent: 0, hitCount: 3 }] });
    applySkillEffects(volley, s.rats[0]!, [clone, mage], s.combat, s.ctx, s.combat.log);
    expect(clone.hp).toBe(0);
    const lines = s.combat.log.map((l) => l.text);
    expect(lines.filter((l) => l.startsWith(`${mage.name} takes`))).toHaveLength(3);
    expect(lines.filter((l) => l.startsWith(`${clone.name} takes`))).toHaveLength(1);
    expect(mage.hp).toBeLessThan(before);
  });
});

const PARTY = ["clockmaker", "archer", "jester", "plague-doctor"];
const stats = (c: Character) => [c.maxHp, c.maxMp, c.attack, c.defense, c.magicPower, c.speed, c.aggro];
const kept = (game: Game) => game.state.party.map((c) => ({
  gear: stacksOf(c, "gear"), focus: stacksOf(c, "archer-focus"), dice: c.dice, repair: c.emergencyRepair, diceBreak: c.diceBreak, stats: stats(c),
}));

/** Ends whatever fight the run opened on, so stats are read outside any form. */
function atRest(game: Game) {
  for (const c of game.state.party) leaveForm(c, []);
  game.state.combat = null;
  return game.state.party.map(stats);
}

function fightHere(game: Game) {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const rat = spawnMonster("dungeon-rat", 1);
  rat.hp = rat.maxHp = MONSTER_HP;
  rat.defense = 0;
  rat.attack = 0;
  applyStatusEffectToActor(rat, "stunned", 99, { log: [] });
  game.ctx.monsters.push(rat);
  room.monsterIds = [rat.id];
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  return { combat: game.state.combat, rat };
}

/** A mid-fight run with every combat resource built and a 3 Gear upgrade held. */
function loadedRun() {
  const game = new Game(5, PARTY);
  game.currentSaveSlot = "slot1";
  applyPartyExp(game.state, expCostForLevel(20) - game.state.partyExp);
  const resting = atRest(game);
  const { combat, rat } = fightHere(game);
  const [clock, archer, jester] = game.state.party as [Character, Character, Character, Character];
  for (let i = 0; i < 4; i++) applyStatusEffectToActor(clock, "gear", null, { log: [] });
  for (let i = 0; i < 2; i++) applyStatusEffectToActor(archer, "archer-focus", 99, { log: [] });
  clock.emergencyRepair = { roomUses: 1, round: 1, roundUses: 1 };
  jester.diceBreak = { capLoss: 4, roomUses: 1 };
  jester.dice = 7;
  rat.toxicity = { value: 3, idleTurns: 1 };
  expect(game.queue(ref(clock), "limpet-charge", [foe(rat)], { upgraded: true })).toBeNull();
  return { game, combat, rat, clock, resting };
}

const reload = (older = false) => {
  const save = loadSave("slot1");
  if (older) save.meta.saveVersion = "1.3.0";
  return gameFromSave(save, "slot1", 5);
};

describe("load, win, next fight, room and floor", () => {
  withoutDamageRolls();

  test.each([false, true])("loading mid-fight (old version: %p) duplicates nothing and keeps the hold", (older) => {
    const { game, clock } = loadedRun();
    const free = stacksOf(clock, "gear");
    expect(free).toBeLessThan(4);
    saveRun(game);
    let loaded = reload(older);
    loaded.currentSaveSlot = "slot1";
    saveRun(loaded);
    loaded = reload(older);
    expect(kept(loaded)).toEqual(kept(game));
    expect(loaded.state.combat!.queuedActions).toEqual(game.state.combat!.queuedActions);
    expect(loaded.ctx.monsters.find((m) => m.toxicity)!.toxicity).toEqual({ value: 3, idleTurns: 1 });
  });

  test("winning before the held action refunds it once, then each class resets by its own rule", () => {
    const { game, rat, clock, resting } = loadedRun();
    const free = stacksOf(clock, "gear");
    const hold = game.state.combat!.queuedActions[0]!.reservedTokens!;
    expect(hold).toBeGreaterThan(0);
    saveRun(game);
    const run = reload();
    const combat = run.state.combat!;
    const [c, archer, jester, doctor] = run.state.party as [Character, Character, Character, Character];
    const target = run.ctx.monsters.find((m) => m.id === rat.id)!;
    target.hp = 1;
    doctor.speed = 999;
    expect(run.queue(ref(doctor), "vial-toss", [foe(target)])).toBeNull();
    run.ctx.rng.next = () => 0.999;
    run.resolve();
    expect(combat.outcome).toBe("victory");
    expect(stacksOf(c, "gear")).toBe(free + hold);
    run.clearFinishedCombat();

    // The room is cleared: fight-only resources go, the floor and room ones stay.
    const gear = stacksOf(c, "gear");
    const next = fightHere(run);
    expect(stacksOf(c, "gear")).toBe(gear);
    expect(c.emergencyRepair).toEqual({ roomUses: 1, round: 1, roundUses: 0 });
    expect(statusOf(archer, "archer-focus")).toBeUndefined();
    expect(jester.dice).toBe(Math.min(getClass("jester").dice!.startCount, diceCap(jester)));
    expect(jester.diceBreak).toEqual({ capLoss: 4, roomUses: 1 });
    expect(next.rat.toxicity).toBeUndefined();
    expect(run.ctx.monsters.find((m) => m.id === rat.id)!.toxicity).toBeUndefined();

    run.state.combat = null;
    const room = getRoom(run.state.floor, run.state.currentRoomId);
    room.cleared = true;
    moveToRoom(run.state, room.connectedRoomIds[0]!, run.ctx);
    expect(c.emergencyRepair).toBeUndefined();
    expect(jester.diceBreak).toEqual({ capLoss: 4, roomUses: 0 });
    expect(stacksOf(c, "gear")).toBe(gear);

    run.state.combat = null;
    c.emergencyRepair = { roomUses: 2, round: 1, roundUses: 1 };
    run.advanceToNextFloor();
    expect(c.emergencyRepair).toBeUndefined();
    expect(jester.diceBreak).toBeUndefined();
    expect(stacksOf(c, "gear")).toBe(gear);
    // A level gained from the win would move the stats; nothing else may.
    if (c.level === 20) expect(run.state.party.map(stats)).toEqual(resting);
  });

  test("four fights in forms and buffs leave no stat drift", () => {
    const game = new Game(5, ["druid", "knight", "summoner", "bard"]);
    applyPartyExp(game.state, expCostForLevel(20) - game.state.partyExp);
    const resting = atRest(game);
    for (let i = 0; i < 4; i++) {
      const { rat } = fightHere(game);
      const [druid, knight, summoner] = game.state.party as [Character, Character, Character, Character];
      expect(game.queue(ref(druid), "change-of-skin", [ref(druid)], { formId: "bear" })).toBeNull();
      expect(game.queue(ref(summoner), "summon-goblin", [ref(summoner)])).toBeNull();
      expect(game.queue(ref(knight), "slash", [foe(rat)])).toBeNull();
      rat.hp = 1;
      knight.speed = 1;
      game.resolve();
      expect(game.state.combat!.outcome).toBe("victory");
      game.clearFinishedCombat();
    }
    if (game.state.party[0]!.level === 20) expect(game.state.party.map(stats)).toEqual(resting);
  });
});

/** What each class casts, round by round; an unusable cast falls back to the basic attack. A `certain` combo leaves nothing to chance once crits are off. */
const COMBOS: { name: string; party: Record<string, string[]>; monsters: string[]; certain?: true }[] = [
  { name: "Flurry without Coat", party: { rogue: ["flurry-assault"] }, monsters: ["dungeon-rat"] },
  { name: "Flurry with Coat", party: { rogue: ["poison-coat", "flurry-assault", "flurry-assault"] }, monsters: ["dungeon-rat"], certain: true },
  { name: "Fog, Total Plague, Flask", party: { "plague-doctor": ["spreading-toxic-fog", "total-plague", "volatile-flask"] }, monsters: ["dungeon-rat", "dungeon-rat"] },
  { name: "high Fire and Poison RES", party: { "plague-doctor": ["fire-vial", "spreading-toxic-fog"], rogue: ["poison-coat", "stab"] }, monsters: ["fire-elemental", "swamp-slime", "lava-slime"] },
  { name: "Ninja Echo against high DEF", party: { ninja: ["shadow-strike", "kunai-strike", "throwing-knives"] }, monsters: ["armored-beetle"] },
  { name: "overlapping protection", party: { knight: ["interpose", "slash"], paladin: ["mace-strike"], ninja: ["shadow-strike", "kunai-strike"], acolyte: ["heal", "mass-heal"] }, monsters: ["dungeon-rat", "dungeon-rat", "dungeon-rat"] },
  { name: "Jester odds", party: { jester: ["loaded-dice", "double-or-nothing", "rigged-game", "finale"] }, monsters: ["dungeon-rat", "dungeon-rat"] },
];

function targetsFor(s: Scene, hero: Character, skillId: string): CombatantRef[] {
  const target = getSkill(skillId).target;
  if (target === "singleEnemy") return livingMonsterRefs(s.combat, s.ctx).slice(0, 1);
  if (target === "singleAlly") {
    const allies = livingCharacterRefs(s.combat, s.ctx).map((r) => s.ctx.party.find((c) => c.id === r.id)!);
    return [ref(allies.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0]!)];
  }
  return autoResolveTargets(target, ref(hero), s.combat, s.ctx) ?? [ref(hero)];
}

function play(combo: (typeof COMBOS)[number], level: number, procs: boolean) {
  const s = scene(Object.keys(combo.party), level, 0);
  const monsters: Monster[] = combo.monsters.map((id) => {
    const monster = spawnMonster(id, 1);
    monster.id = `${monster.archetypeId}-${s.ctx.monsters.length}`;
    monster.hp = monster.maxHp = MONSTER_HP;
    monster.attack = 30;
    s.ctx.monsters.push(monster);
    return monster;
  });
  s.combat = startCombat("r1", monsters.map((m) => m.id), s.ctx, false);
  const asked = rig(s, (p) => procs && p > 0);
  const resting = s.ctx.party.map((c) => c.maxHp);
  for (let round = 0; round < 6 && !isCombatOver(s.combat, s.ctx); round++) {
    for (const actorRef of livingCharacterRefs(s.combat, s.ctx)) {
      const hero = s.ctx.party.find((c) => c.id === actorRef.id)!;
      const script = combo.party[hero.classId]!;
      const basic = hero.unlockedSkillIds[0]!;
      const wanted = script[round % script.length]!;
      hero.cooldownsRemaining = {};
      if (hero.unlockedSkillIds.includes(wanted) && !queueAction(s.combat, actorRef, wanted, targetsFor(s, hero, wanted), s.ctx)) continue;
      queueAction(s.combat, actorRef, basic, targetsFor(s, hero, basic), s.ctx);
    }
    resolveRound(s.combat, s.ctx);
    s.ctx.party.forEach((c, i) => {
      for (const value of [c.hp, c.mp, c.survival.fear, c.maxHp, ...stats(c)]) expect(Number.isFinite(value)).toBe(true);
      expect(c.hp).toBeGreaterThanOrEqual(0);
      expect(c.hp).toBeLessThanOrEqual(c.maxHp);
      expect(c.mp).toBeGreaterThanOrEqual(0);
      expect(c.maxHp).toBe(resting[i]!);
      if (c.dice !== undefined) expect(c.dice).toBeLessThanOrEqual(diceCap(c));
    });
    for (const actor of [...s.ctx.party, ...monsters]) {
      for (const status of actor.activeStatusEffects) {
        const max = getStatusEffect(status.statusEffectId).maxStacks;
        if (max !== undefined) expect(status.stacks ?? 1).toBeLessThanOrEqual(max);
      }
    }
    for (const monster of monsters) {
      expect(monster.hp).toBeGreaterThanOrEqual(0);
      expect(monster.toxicity?.value ?? 0).toBeLessThanOrEqual(5);
    }
  }
  return {
    log: s.combat.log.map((l) => l.text),
    rolls: asked,
    end: JSON.stringify([s.ctx.party.map((c) => [c.hp, c.mp, c.survival.fear, c.activeStatusEffects]), monsters.map((m) => [m.hp, m.toxicity, m.activeStatusEffects]), s.ctx.rng.getState()]),
  };
}

describe("class combos repeat exactly and stay in range", () => {
  withoutDamageRolls();

  test.each(COMBOS.flatMap((combo) => [1, 5, 20, 35, 60].map((level) => [combo.name, level, combo] as const)))("%s at Lv.%s repeats exactly and stays in range", (_name, level, combo) => {
    const [without, withProcs] = [false, true].map((procs) => {
      const first = play(combo, level, procs);
      expect(play(combo, level, procs)).toEqual(first);
      return first;
    }) as [ReturnType<typeof play>, ReturnType<typeof play>];
    if (combo.certain) expect(withProcs.log).toEqual(without.log);
    else expect(withProcs.log).not.toEqual(without.log);
  });
});
