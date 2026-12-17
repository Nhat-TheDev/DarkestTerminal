import { skillEffectLine } from "../src/ui/screens/combat";
import { tickSummonLife } from "../src/engine/combatSummons";
import { tickField } from "../src/engine/combatDevices";
import { removeOverlay, wearOverlay } from "../src/engine/forms";
import { describe, expect, test } from "bun:test";
import { getClass, getEffectiveSkill, getSkill, upgradedSkill, validateClass, rankTokenCost } from "../src/data/classes";
import { activeSpriteId, getForm, validateForm } from "../src/data/forms";
import { STATUS_EFFECTS, isInert, getStatusEffect, validateStatusEffect } from "../src/data/statusEffects";
import { FIELD_SNAPSHOT_ID, applySkillEffects, clearCombatResources, detonateMine, getActorByRef, livingTargetableMonsterRefs, queueAction, resolveRound, rollMineStep, startCombat, checkSkillUsable, withBasicAttackOverride, summonCoreUsage, queueItemAction, livingPlayerCastTargetRefs, livingPlayerSideEnemyFacingRefs, autoResolveTargets } from "../src/engine/combat";
import { effectiveAttackRange, targetingWeight } from "../src/engine/monsterAI";
import { createCharacter, applyPartyExp, resolveArtifactEquip } from "../src/engine/party";
import { applyStatusEffectToActor, resolveSkillEffect, tickDotEffects, tickSpecialEffects, specialStatusSnapshot } from "../src/engine/resolver";
import { spriteForForm } from "../src/ui/sprites";
import { Game } from "../src/engine/game";
import { isSaveStateValid, isSaveMonstersValid, saveBody, gameFromSave, APP_VERSION, type SaveFile } from "../src/engine/save";
import { MONSTER_ARCHETYPES, spawnMonster } from "../src/data/monsters";
import { applyArtifactReflectDamage, applyArtifactLifesteal, applyArtifactHealOnKill } from "../src/engine/combatHooks";
import { applyDyingDamage, restEatDrink, restChat } from "../src/engine/survival";
import { ENDING_CHECKPOINT_FLOOR_DEPTH } from "../src/data/endings";
import { getSummonArchetype, getSummonCast, validateSummonCast } from "../src/data/summons";
import { runSummonTurn } from "../src/engine/combatTurns";
import { EVENTS } from "../src/data/events";
import { eventParticipants, findArtifactOwner, findPartyMemberOrError } from "../src/engine/events/shared";
import { shownOptions, applyReflectionEffects } from "../src/engine/reflection";
import { religionOf } from "../src/data/religions";
import { bloodGift } from "../src/engine/temple";
import { getRoom, moveToRoom } from "../src/engine/dungeon";
import { ARTIFACTS, getArtifact } from "../src/data/artifacts";
import type { Character, CombatantRef, Monster } from "../src/types";
import { makeCtx, spawnInto, withoutDamageRolls } from "./helpers";

import { nextUiState } from "../src/ui/uiSync";
import { canUpgradeSkill, skillEntries } from "../src/ui/state";

const CLASS_ID = "clockmaker";
const HP = 100000;

function scene(level = 50, monsterCount = 3) {
  const { ctx } = makeCtx();
  const cls = getClass(CLASS_ID);
  const index = ctx.party.findIndex((c) => c.classId === CLASS_ID);
  const clock = createCharacter("clock", cls.name, cls, level);
  clock.mp = clock.maxMp = 500;
  clock.attack = 100;
  if (index >= 0) ctx.party[index] = clock;
  else ctx.party.push(clock);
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
  const lost = (m: Monster) => HP - m.hp;
  const has = (m: Monster, id: string) => m.activeStatusEffects.some((s) => s.statusEffectId === id);
  const cast = (skillId: string, targets: CombatantRef[] = monsterRefs, options?: { upgraded?: boolean; summonCastId?: string }) => {
    expect(queueAction(combat, ref, skillId, targets, ctx, options)).toBeNull();
    resolveRound(combat, ctx);
  };
  const fire = (skillId: string, from: Character = clock) => {
    const skill = getEffectiveSkill(getSkill(skillId), from.level);
    const targets = (skill.target === "allEnemies" ? livingTargetableMonsterRefs(combat, ctx) : [monsterRefs[0]!]).map((r) => getActorByRef(r, ctx));
    return applySkillEffects(skill, from, targets, combat, ctx, combat.log);
  };
  return { ctx, clock, monsters, combat, ref, monsterRefs, lost, has, cast, fire };
}

const GEAR = "gear";
const device = (skillId: string, level = 5) =>
  getEffectiveSkill(getSkill(skillId), level).effects!.find((effect) => effect.statusEffectId)!;
const bombTurns = device("limpet-charge").durationTurns!;
const mineTurns = device("underfoot-mines").durationTurns!;
const falloff = (statusId: string) => 1 - (getStatusEffect(statusId).volleyFalloffPercent ?? 0) / 100;

describe("the Clockmaker's data", () => {
  test("the class loads with seven slots and passive ranks 1 to 3", () => {
    const cls = getClass(CLASS_ID);
    expect(cls.name).toBe("Clockmaker");
    expect(cls.combatRole).toBe("attack");
    expect(cls.attackRange).toBe("ranged");
    expect(cls.skills.map((s) => s.id)).toEqual(["flung-cog", "limpet-charge", "underfoot-mines", "key-wound-automaton", "riveted-line", "reactive-plating", "walking-engine", "midnight-salvo"]);
    expect(cls.skills.map((s) => s.slot)).toEqual([0, 1, 2, 3, 4, 4, 5, 6]);
    expect(cls.skills[7]!.isUltimate).toBe(true);
    expect(cls.passiveSkill.ranks.map((r) => r.rank)).toEqual([1, 2, 3]);
    for (const skill of cls.skills.slice(1)) expect(skill.ranks!.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  test("the passive spends a stackable Gear status with a cap", () => {
    const tokens = getClass(CLASS_ID).passiveSkill.rankTokens!;
    const gear = getStatusEffect(tokens.statusEffectId);
    expect(tokens.statusEffectId).toBe(GEAR);
    expect(gear.stackable).toBe(true);
    expect(gear.endsWithCombat).toBeFalsy();
    expect(gear.maxStacks).toBe(10);
    expect(gear.harmful).toBeFalsy();
    expect(gear.perTurnEffects).toEqual([]);
    expect(tokens.overchargePercent).toBeGreaterThan(0);
    expect(tokens).toMatchObject({ gainOnBasicAttackHit: 1, gainPerRound: 0, gainOnKill: 1, persistsBetweenCombats: true });
    expect(getClass(CLASS_ID).passiveSkill.ranks.map((r) => r.bonusRankTokenChancePercent)).toEqual([0, 20, 40]);
  });
});

describe("Gear income and persistence", () => {
  withoutDamageRolls();
  const held = (clock: Character) => clock.activeStatusEffects.find((a) => a.statusEffectId === GEAR)?.stacks ?? 0;
  const kill = (source: Character, target: Monster) => resolveSkillEffect({ kind: "damage", amount: HP * 10, offenseMultiplierPercent: 0 }, source, target, { log: [] });

  test.each([[1, 0], [5, 1], [20, 1], [35, 1]] as const)("basic hits at level %s gain %s without the bonus", (level, expected) => {
    const s = scene(level, 1);
    s.ctx.rng.chance = () => false;
    s.cast("flung-cog", s.monsterRefs);
    expect(held(s.clock)).toBe(expected);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(expected);
  });

  test.each([[5, 0.0, 1], [20, 0.19, 2], [20, 0.20, 1], [35, 0.39, 2], [35, 0.40, 1]] as const)("level %s with roll %s gains %s", (level, roll, expected) => {
    const s = scene(level, 1);
    s.ctx.rng.chance = (chance) => roll < chance;
    s.cast("flung-cog", s.monsterRefs);
    expect(held(s.clock)).toBe(expected);
  });

  test("a missed basic does not grant or roll bonus Gear", () => {
    const s = scene(35, 1);
    applyStatusEffectToActor(s.clock, "blinded", 3, { log: [] });
    s.ctx.rng.next = () => 0;
    let bonusRolled = false;
    s.ctx.rng.chance = () => { bonusRolled = true; return true; };
    const before = s.monsters[0]!.hp;
    s.cast("flung-cog", s.monsterRefs);
    expect(s.monsters[0]!.hp).toBe(before);
    expect(held(s.clock)).toBe(0);
    expect(bonusRolled).toBe(false);
  });

  test.each(["brass-shell", "brass-shell-ii", "brass-shell-iii", "brass-shell-iiii"])("%s grants only the bonus on a landed Piston Strike", (id) => {
    const s = scene(35, 1);
    wearOverlay(s.clock, id, 10, []);
    let bonusRolled = false;
    s.ctx.rng.chance = () => { bonusRolled = true; return true; };
    s.cast("flung-cog", s.monsterRefs);
    expect(held(s.clock)).toBe(1);
    expect(bonusRolled).toBe(true);
  });

  test.each(["limpet-charge", "underfoot-mines", "key-wound-automaton", "riveted-line", "reactive-plating", "walking-engine", "midnight-salvo"])("%s rolls once per cast, including upgrades", (id) => {
    for (const upgraded of [false, true]) {
      const s = scene(100);
      if (id === "reactive-plating") wearOverlay(s.clock, "brass-shell-iii", 4, []);
      const skill = getSkill(id);
      const cost = upgraded ? rankTokenCost(s.clock, skill) : 0;
      for (let i = 0; i < cost; i++) applyStatusEffectToActor(s.clock, GEAR, null, { log: [] });
      let rolls = 0;
      s.ctx.rng.chance = (chance) => {
        if (chance !== 0.4) return false;
        rolls++;
        return true;
      };
      const targets = autoResolveTargets(skill.target, s.ref, s.combat, s.ctx) ?? [s.monsterRefs[0]!];
      s.cast(id, targets, { upgraded, summonCastId: upgraded && id === "key-wound-automaton" ? "anvil" : undefined });
      expect(rolls).toBe(1);
      expect(held(s.clock)).toBe(1);
    }
  });

  test.each([false, true])("Piston Strike needs a hit to roll the bonus, upgraded = %s", (upgraded) => {
    for (const miss of [true, false]) {
      const s = scene(75, 1);
      wearOverlay(s.clock, "brass-shell-iii", 4, []);
      if (upgraded) applyStatusEffectToActor(s.clock, GEAR, null, { log: [] });
      if (miss) applyStatusEffectToActor(s.clock, "blinded", 3, { log: [] });
      s.ctx.rng.next = () => miss ? 0 : 0.5;
      let rolls = 0;
      s.ctx.rng.chance = () => { rolls++; return true; };
      s.cast("flung-cog", s.monsterRefs, { upgraded });
      expect(rolls).toBe(miss ? 0 : 1);
      expect(held(s.clock)).toBe(miss ? 0 : 1);
    }
  });

  test("Gear never exceeds ten, including a bonus and kill on the same basic", () => {
    const s = scene(35, 2);
    for (let i = 0; i < 9; i++) applyStatusEffectToActor(s.clock, GEAR, 99, { log: [] });
    s.ctx.rng.chance = () => true;
    s.monsters[0]!.hp = 1;
    s.cast("flung-cog", [s.monsterRefs[0]!]);
    expect(held(s.clock)).toBe(10);
    expect(s.clock.activeStatusEffects.find((a) => a.statusEffectId === GEAR)!.turnsRemaining).toBeUndefined();
  });

  test.each([false, true])("one kill rewards one Gear even with Brass Shell: %s", (inShell) => {
    const s = scene(5, 2);
    if (inShell) wearOverlay(s.clock, "brass-shell", 10, []);
    kill(s.clock, s.monsters[0]!);
    kill(s.clock, s.monsters[0]!);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
  });

  test("the final enemy still grants Gear before combat ends", () => {
    const s = scene(5, 1);
    s.monsters[0]!.hp = 1;
    s.cast("flung-cog", s.monsterRefs);
    expect(s.combat.outcome).toBe("victory");
    expect(held(s.clock)).toBe(2);
    clearCombatResources(s.ctx);
    expect(held(s.clock)).toBe(2);
  });

  test("a teammate's kill, an uncredited DoT and a kill before passive unlock grant no Gear", () => {
    const s = scene(5, 3);
    const teammate = s.ctx.party.find((c) => c.id !== s.clock.id)!;
    resolveSkillEffect({ kind: "damage", amount: 1, offenseMultiplierPercent: 0 }, s.clock, s.monsters[0]!, { log: [] });
    kill(teammate, s.monsters[0]!);
    resolveSkillEffect({ kind: "damage", amount: 1, offenseMultiplierPercent: 0 }, s.clock, s.monsters[1]!, { log: [] });
    s.monsters[1]!.hp = 1;
    applyStatusEffectToActor(s.monsters[1]!, "burning", 3, { log: [] });
    resolveRound(s.combat, s.ctx);
    expect(s.monsters[1]!.hp).toBe(0);
    expect(held(s.clock)).toBe(0);
    const locked = scene(1, 2);
    kill(locked.clock, locked.monsters[0]!);
    resolveRound(locked.combat, locked.ctx);
    expect(held(locked.clock)).toBe(0);
  });

  test("a summon kill is not credited as the owner's own kill", () => {
    const s = scene(5, 2);
    s.combat.rolledSummonCasts = { [s.clock.id]: "cog-brawler" };
    const bot = applySkillEffects(getEffectiveSkill(getSkill("key-wound-automaton"), s.clock.level), s.clock, [s.clock], s.combat, s.ctx, s.combat.log)!;
    resolveSkillEffect({ kind: "damage", amount: HP * 10, offenseMultiplierPercent: 0 }, bot, s.monsters[0]!, { log: [] });
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(0);
  });

  test("a DoT kill credits the status source, not the previous attacker", () => {
    const s = scene(5, 2);
    const teammate = s.ctx.party.find((c) => c.id !== s.clock.id)!;
    resolveSkillEffect({ kind: "damage", amount: 1, offenseMultiplierPercent: 0 }, teammate, s.monsters[0]!, { log: [] });
    s.monsters[0]!.hp = 1;
    applyStatusEffectToActor(s.monsters[0]!, "burning", 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, s.clock.id);
    resolveRound(s.combat, s.ctx);
    expect(s.monsters[0]!.hp).toBe(0);
    expect(held(s.clock)).toBe(1);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
  });

  test("kill credit goes to the correct Clockmaker", () => {
    const s = scene(5, 2);
    const other = createCharacter("other-clock", "Other Clockmaker", getClass(CLASS_ID), 5);
    s.ctx.party.push(other);
    kill(other, s.monsters[0]!);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(0);
    expect(held(other)).toBe(1);
  });

  test("an area attack can earn one bonus alongside three kill rewards", () => {
    const s = scene(35, 3);
    s.ctx.rng.chance = () => true;
    s.monsters.forEach((m) => { m.hp = 1; });
    s.cast("midnight-salvo", s.monsterRefs);
    expect(s.combat.outcome).toBe("victory");
    expect(held(s.clock)).toBe(4);
  });

  test("a dead caster does not collect Gear from a delayed kill", () => {
    const s = scene(5, 2);
    s.cast("limpet-charge", [s.monsterRefs[0]!]);
    s.clock.hp = 0;
    s.clock.isAlive = false;
    s.monsters[0]!.hp = 1;
    for (let i = 0; i < bombTurns + 1; i++) resolveRound(s.combat, s.ctx);
    expect(s.monsters[0]!.hp).toBe(0);
    expect(held(s.clock)).toBe(0);
  });

  test.each(["limpet-charge", "underfoot-mines"])("%s credits each victim to its caster once", (id) => {
    const s = scene(5, 3);
    s.cast(id, id === "limpet-charge" ? [s.monsterRefs[0]!] : [s.ref]);
    s.monsters.slice(0, 2).forEach((m) => { m.hp = 1; });
    if (id === "underfoot-mines") detonateMine(s.clock.id, s.monsters[0], s.combat, s.ctx, s.combat.log);
    for (let i = 0; i < bombTurns + 1; i++) resolveRound(s.combat, s.ctx);
    expect(s.monsters.slice(0, 2).every((m) => m.hp === 0)).toBe(true);
    expect(held(s.clock)).toBe(2);
  });

  test("a revived target grants nothing until it actually dies", () => {
    const s = scene(5, 2);
    applyStatusEffectToActor(s.monsters[0]!, "guardian-angel", 10, { log: [] });
    kill(s.clock, s.monsters[0]!);
    resolveRound(s.combat, s.ctx);
    expect(s.monsters[0]!.hp).toBeGreaterThan(0);
    expect(held(s.clock)).toBe(0);
    kill(s.clock, s.monsters[0]!);
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
  });

  test("boss bar transitions grant nothing; the last bar grants once", () => {
    const s = scene(5, 1);
    const archetype = MONSTER_ARCHETYPES.find((m) => m.bars)!;
    const boss = spawnMonster(archetype.id, 1, { tier: "boss" });
    s.ctx.monsters.push(boss);
    applyStatusEffectToActor(boss, "stunned", 99, { log: [] });
    const combat = startCombat("boss", [boss.id, s.monsters[0]!.id], s.ctx, true);
    for (let i = 0; i < archetype.bars!.length; i++) {
      kill(s.clock, boss);
      resolveRound(combat, s.ctx);
      expect(held(s.clock)).toBe(i === archetype.bars!.length - 1 ? 1 : 0);
    }
  });

  test("artifact reflect kills grant Gear", () => {
    const s = scene(5, 2);
    s.clock.equippedArtifactIds = ["thorned-armor"];
    s.monsters[0]!.hp = 1;
    applyArtifactReflectDamage(s.clock, s.monsters[0]!, 100, s.combat.log);
    resolveRound(s.combat, s.ctx);
    expect(s.monsters[0]!.hp).toBe(0);
    expect(held(s.clock)).toBe(1);
  });

  test.each([false, true])("artifact auto-damage grants Gear with flat damage: %s", (flat) => {
    const s = scene(5, 2);
    const artifact = getArtifact("thunder-totem");
    const effect = artifact.effects.find((e) => e.kind === "autoDamage")!;
    if (effect.kind !== "autoDamage") throw new Error("Expected an auto-damage artifact");
    const percent = effect.offenseMultiplierPercent;
    try {
      if (flat) delete effect.offenseMultiplierPercent;
      s.clock.equippedArtifactIds = [artifact.id];
      s.monsters[0]!.hp = s.monsters[1]!.hp = 1;
      resolveRound(s.combat, s.ctx);
      expect(s.monsters.filter((m) => m.hp === 0)).toHaveLength(1);
      expect(held(s.clock)).toBe(1);
    } finally {
      effect.offenseMultiplierPercent = percent;
    }
  });

  test("legacy finite Gear survives ticking, cleanup and the next combat", () => {
    const s = scene(5, 1);
    for (let i = 0; i < 3; i++) applyStatusEffectToActor(s.clock, GEAR, 1, { log: [] });
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(3);
    const active = s.clock.activeStatusEffects.find((a) => a.statusEffectId === GEAR)!;
    expect(active.turnsRemaining).toBeUndefined();
    expect(active.durationTurns).toBeUndefined();
    clearCombatResources(s.ctx);
    startCombat("next", [s.monsters[0]!.id], s.ctx, false);
    expect(held(s.clock)).toBe(3);
  });

  test("winning a fight keeps every Gear, the final kill's too, and still ends the other buffs", () => {
    const game = new Game(46, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.level = 5;
    const room = game.state.floor.rooms.find((r) => r.type === "combat")!;
    const target = spawnInto(game.ctx, "dungeon-rat");
    applyStatusEffectToActor(target, "stunned", 99, { log: [] });
    target.hp = 1;
    room.monsterIds = [target.id];
    game.state.currentRoomId = room.id;
    game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
    for (let i = 0; i < 2; i++) applyStatusEffectToActor(clock, GEAR, null, { log: [] });
    applyStatusEffectToActor(clock, "quickened", 99, { log: [] });
    expect(game.queue({ kind: "character", id: clock.id }, "flung-cog", [{ kind: "monster", id: target.id }])).toBeNull();
    game.resolve();
    expect(game.state.combat!.outcome).toBe("victory");
    expect(held(clock)).toBe(4);
    expect(clock.activeStatusEffects.map((a) => a.statusEffectId)).toEqual([GEAR]);
    game.clearFinishedCombat();
    expect(held(clock)).toBe(4);
  });

  test("persistent Gear survives the real save serialization and load path", () => {
    const game = new Game(44, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.level = 5;
    for (let i = 0; i < 3; i++) applyStatusEffectToActor(clock, GEAR, null, { log: [] });
    expect(isSaveStateValid(game.state)).toBe(true);
    const save: SaveFile = { ...JSON.parse(saveBody(game)), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: 5, partyClassIds: game.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
    const restored = gameFromSave(save, "slot5", 44);
    expect(held(restored.state.party[0]!)).toBe(3);
    clearCombatResources(restored.ctx);
    expect(held(restored.state.party[0]!)).toBe(3);
    const other = game.state.party[1]!;
    applyStatusEffectToActor(other, GEAR, null, { log: [] });
    expect(isSaveStateValid(game.state)).toBe(false);
    other.activeStatusEffects = [];
    applyStatusEffectToActor(clock, "stunned", null, { log: [] });
    expect(isSaveStateValid(game.state)).toBe(false);
  });

  test("finite Gear from an old save becomes persistent at the next combat", () => {
    const game = new Game(45, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    applyStatusEffectToActor(clock, GEAR, 1, { log: [] });
    expect(isSaveStateValid(game.state)).toBe(true);
    const save: SaveFile = { ...JSON.parse(saveBody(game)), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: 1, partyClassIds: game.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
    const restored = gameFromSave(save, "slot5", 45);
    const target = spawnInto(restored.ctx, "dungeon-rat");
    startCombat("next", [target.id], restored.ctx, false);
    const active = restored.state.party[0]!.activeStatusEffects.find((a) => a.statusEffectId === GEAR)!;
    expect(active.stacks).toBe(1);
    expect(active.turnsRemaining).toBeUndefined();
    expect(isSaveStateValid(restored.state)).toBe(true);
  });

  test.each([-1, 0.5, NaN, Infinity])("rejects invalid Gear gain %s", (gain) => {
    const cls = structuredClone(getClass(CLASS_ID));
    cls.passiveSkill.rankTokens!.gainOnKill = gain;
    expect(() => validateClass(cls)).toThrow(/gainOnKill/);
  });

  test.each([-1, 101, NaN, Infinity])("rejects invalid bonus chance %s", (chance) => {
    const cls = structuredClone(getClass(CLASS_ID));
    cls.passiveSkill.ranks[0]!.bonusRankTokenChancePercent = chance;
    expect(() => validateClass(cls)).toThrow(/bonusRankTokenChancePercent/);
  });

  test("rejects contradictory persistence and malformed pending kill metadata", () => {
    const cls = structuredClone(getClass(CLASS_ID));
    const statuses = structuredClone(STATUS_EFFECTS);
    statuses.find((s) => s.id === GEAR)!.endsWithCombat = true;
    expect(() => validateClass(cls, statuses)).toThrow(/must not end with combat/);
    Object.assign(cls.passiveSkill.rankTokens!, { persistsBetweenCombats: "yes" });
    expect(() => validateClass(cls)).toThrow(/persistsBetweenCombats/);
    const s = scene();
    Object.assign(s.monsters[0]!, { pendingKillSourceId: 3 });
    expect(isSaveMonstersValid([s.monsters[0]!])).toBe(false);
  });
});

describe("Overclock upgrade costs, Cores and death prevention", () => {
  withoutDamageRolls();
  const held = (c: Character) => c.activeStatusEffects.find((s) => s.statusEffectId === GEAR)?.stacks ?? 0;
  const give = (c: Character, n: number) => { for (let i = 0; i < n; i++) applyStatusEffectToActor(c, GEAR, null, { log: [] }); };
  const lethal = (s: ReturnType<typeof scene>) => resolveSkillEffect({ kind: "damage", amount: HP, offenseMultiplierPercent: 0 }, s.monsters[0]!, s.clock, { log: s.combat.log, party: s.ctx.party });
  const spawn = (s: ReturnType<typeof scene>, id: string) => {
    s.combat.rolledSummonCasts = { [s.clock.id]: id };
    return applySkillEffects(getEffectiveSkill(getSkill("key-wound-automaton"), s.clock.level), s.clock, [s.clock], s.combat, s.ctx, s.combat.log);
  };

  test.each([[5, [1, 3, 3, 4, 4, 5, 7]], [20, [1, 2, 2, 3, 3, 4, 6]], [35, [1, 1, 1, 2, 2, 3, 5]]] as const)("level %s uses the passive rank for every slot", (level, costs) => {
    const s = scene(level);
    for (const skill of getClass(CLASS_ID).skills) expect(rankTokenCost(s.clock, skill)).toBe(costs[skill.slot]);
    expect(getClass(CLASS_ID).passiveSkill.ranks.every((r) => r.minionAttackPercent === undefined && r.minionMaxHpPercent === undefined)).toBe(true);
  });

  test.each([[5, 3], [20, 2], [35, 1]] as const)("level %s pays exactly %s Gear at execution", (level, cost) => {
    const s = scene(level, 1);
    s.ctx.rng.chance = () => false;
    give(s.clock, 10);
    s.cast("limpet-charge", s.monsterRefs, { upgraded: true });
    expect(held(s.clock)).toBe(10 - cost);
  });

  test("insufficient Gear is rejected, and losing Gear before execution gives the normal cast", () => {
    const s = scene(5, 1);
    give(s.clock, 2);
    expect(queueAction(s.combat, s.ref, "limpet-charge", s.monsterRefs, s.ctx, { upgraded: true })).not.toBeNull();
    give(s.clock, 1);
    expect(queueAction(s.combat, s.ref, "limpet-charge", s.monsterRefs, s.ctx, { upgraded: true })).toBeNull();
    s.clock.activeStatusEffects.find((a) => a.statusEffectId === GEAR)!.stacks = 2;
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(2);
    expect(s.has(s.monsters[0]!, "limpet")).toBe(true);
  });

  test.each([[5, 5], [20, 6], [35, 7]] as const)("level %s has %s Cores and releases a dead bot's actual cost", (level, max) => {
    const s = scene(level);
    const anvil = spawn(s, "anvil")!;
    const brawler = spawn(s, "cog-brawler")!;
    expect(anvil.coreCost).toBe(3);
    expect(brawler.coreCost).toBe(2);
    expect(summonCoreUsage(s.clock, s.ctx)).toEqual({ used: 5, max });
    anvil.hp = 0;
    expect(summonCoreUsage(s.clock, s.ctx)).toEqual({ used: 2, max });
    expect(spawn(s, "anvil")).toBeDefined();
  });

  test("insufficient Cores do not evict bots or spend MP or Gear", () => {
    const s = scene(5);
    const first = spawn(s, "anvil")!;
    spawn(s, "cog-brawler");
    give(s.clock, 10);
    const mp = s.clock.mp;
    expect(queueAction(s.combat, s.ref, "key-wound-automaton", [s.ref], s.ctx, { upgraded: true, summonCastId: "skitterer" })).not.toBeNull();
    expect(first.hp).toBeGreaterThan(0);
    expect(summonCoreUsage(s.clock, s.ctx).used).toBe(5);
    expect(s.clock.mp).toBe(mp);
    expect(held(s.clock)).toBe(10);
  });

  test("each type is capped at two even with enough Cores", () => {
    const s = scene(35);
    const first = spawn(s, "cog-brawler")!;
    spawn(s, "cog-brawler");
    expect(summonCoreUsage(s.clock, s.ctx).used).toBe(4);
    expect(spawn(s, "cog-brawler")).toBeUndefined();
    expect(first.hp).toBeGreaterThan(0);
    expect(spawn(s, "skitterer")).toBeDefined();
  });

  test("Core accounting is per owner and recognizes legacy bots without a frozen cost", () => {
    const s = scene(35);
    const bot = spawn(s, "anvil")!;
    delete bot.coreCost;
    expect(summonCoreUsage(s.clock, s.ctx).used).toBe(3);
    const other = createCharacter("other-core-owner", "Other", getClass(CLASS_ID), 35);
    expect(summonCoreUsage(other, s.ctx)).toEqual({ used: 0, max: 7 });
  });

  test.each(["expiry", "detonation"])("%s releases the occupied Cores", (mode) => {
    const s = scene(35);
    const bot = spawn(s, "anvil")!;
    if (mode === "expiry") {
      bot.lifeTurnsLeft = 1;
      resolveRound(s.combat, s.ctx);
    } else s.cast("midnight-salvo", s.monsterRefs);
    expect(bot.hp).toBe(0);
    expect(summonCoreUsage(s.clock, s.ctx).used).toBe(0);
  });

  test("an upgraded summon requires a valid pick and spawns the chosen bot", () => {
    const s = scene(35);
    s.ctx.rng.chance = () => false;
    give(s.clock, 10);
    s.combat.rolledSummonCasts = { [s.clock.id]: "cog-brawler" };
    expect(queueAction(s.combat, s.ref, "key-wound-automaton", [s.ref], s.ctx, { upgraded: true })).not.toBeNull();
    expect(queueAction(s.combat, s.ref, "key-wound-automaton", [s.ref], s.ctx, { upgraded: true, summonCastId: "shadow-clone" })).not.toBeNull();
    expect(queueAction(s.combat, s.ref, "key-wound-automaton", [s.ref], s.ctx, { summonCastId: "anvil" })).not.toBeNull();
    s.cast("key-wound-automaton", [s.ref], { upgraded: true, summonCastId: "anvil" });
    expect(s.ctx.summons.find((bot) => bot.ownerId === s.clock.id)!.archetypeId).toBe("anvil");
    expect(held(s.clock)).toBe(8);
  });

  test("capacity is rechecked at execution before any payment", () => {
    const s = scene(10);
    give(s.clock, 10);
    expect(queueAction(s.combat, s.ref, "key-wound-automaton", [s.ref], s.ctx, { upgraded: true, summonCastId: "anvil" })).toBeNull();
    spawn(s, "anvil");
    spawn(s, "cog-brawler");
    const mp = s.clock.mp;
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(10);
    expect(s.clock.mp).toBe(mp);
    expect(s.clock.cooldownsRemaining["key-wound-automaton"] ?? 0).toBe(0);
  });

  test("losing upgrade Gear also loses the chosen variant", () => {
    const s = scene(10);
    give(s.clock, 4);
    s.combat.rolledSummonCasts = { [s.clock.id]: "cog-brawler" };
    expect(queueAction(s.combat, s.ref, "key-wound-automaton", [s.ref], s.ctx, { upgraded: true, summonCastId: "anvil" })).toBeNull();
    s.clock.activeStatusEffects.find((a) => a.statusEffectId === GEAR)!.stacks = 1;
    resolveRound(s.combat, s.ctx);
    expect(held(s.clock)).toBe(1);
    expect(s.ctx.summons.find((bot) => bot.ownerId === s.clock.id)!.archetypeId).toBe("cog-brawler");
  });

  test("a legacy queued upgrade without a selection keeps its stored roll", () => {
    const s = scene(10);
    give(s.clock, 4);
    s.combat.rolledSummonCasts = { [s.clock.id]: "cog-brawler" };
    expect(queueAction(s.combat, s.ref, "key-wound-automaton", [s.ref], s.ctx, { upgraded: true, summonCastId: "anvil" })).toBeNull();
    delete s.combat.queuedActions[0]!.summonCastId;
    resolveRound(s.combat, s.ctx);
    expect(s.ctx.summons.find((bot) => bot.ownerId === s.clock.id)!.archetypeId).toBe("cog-brawler");
    expect(held(s.clock)).toBe(0);
  });

  test("a cast outside the effect's pool cannot replace an existing bot", () => {
    const s = scene(35);
    const first = spawn(s, "anvil")!;
    expect(applySkillEffects(getEffectiveSkill(getSkill("key-wound-automaton"), 35), s.clock, [s.clock], s.combat, s.ctx, [], { summonCastId: "fire-imp" })).toBeUndefined();
    expect(first.hp).toBeGreaterThan(0);
    expect(summonCoreUsage(s.clock, s.ctx).used).toBe(3);
  });

  test.each([[5, 60, 2], [20, 70, 2], [35, 75, 1]] as const)("level %s revives at %s percent and skips %s turns, including queued items", (level, hp, turns) => {
    const s = scene(level, 1);
    lethal(s);
    expect(s.clock.hp).toBe(Math.round(s.clock.maxHp * hp / 100));
    expect(s.clock.isAlive).toBe(true);
    expect(s.clock.deathSaveUsed).toBe(true);
    const afterRevive = s.clock.hp;
    const mp = s.clock.mp;
    s.ctx.inventory["small-health-potion"] = turns;
    for (let i = 0; i < turns; i++) {
      expect(queueItemAction(s.combat, s.ref, "small-health-potion", [{ kind: "character", id: s.ctx.party.find((c) => c.id !== s.clock.id)!.id }], s.ctx)).toBeNull();
      resolveRound(s.combat, s.ctx);
      expect(s.clock.hp).toBe(afterRevive);
      expect(s.ctx.inventory["small-health-potion"]).toBe(turns);
      expect(s.clock.mp).toBe(mp);
    }
    expect(s.clock.activeStatusEffects.some((a) => getStatusEffect(a.statusEffectId).stuns)).toBe(false);
    lethal(s);
    expect(s.clock.isAlive).toBe(false);
  });

  test("external revival takes priority and does not consume the passive", () => {
    const s = scene(35);
    applyStatusEffectToActor(s.clock, "guardian-angel", 10, { log: [] });
    lethal(s);
    expect(s.clock.deathSaveUsed).toBeUndefined();
    lethal(s);
    expect(s.clock.deathSaveUsed).toBe(true);
  });

  test("recovery stun cancels a queued upgrade without spending MP or Gear", () => {
    const s = scene(5);
    give(s.clock, 10);
    expect(queueAction(s.combat, s.ref, "limpet-charge", s.monsterRefs, s.ctx, { upgraded: true })).toBeNull();
    lethal(s);
    const mp = s.clock.mp;
    resolveRound(s.combat, s.ctx);
    expect(s.clock.mp).toBe(mp);
    expect(held(s.clock)).toBe(0);
    expect(s.has(s.monsters[0]!, "limpet-ii")).toBe(false);
  });

  test("a locked passive does not recover and other classes retain their dying-damage behavior", () => {
    const s = scene(1);
    lethal(s);
    expect(s.clock.isAlive).toBe(false);
    expect(s.clock.deathSaveUsed).toBeUndefined();
    const knight = s.ctx.party.find((c) => c.classId === "knight")!;
    knight.hp = 1;
    applyStatusEffectToActor(knight, "guardian-angel", 5, { log: [] });
    applyDyingDamage([knight], []);
    expect(knight.isAlive).toBe(false);
  });

  test("artifact reflect and dying damage also trigger the passive", () => {
    const s = scene(35);
    const bearer = s.ctx.party.find((c) => c.id !== s.clock.id)!;
    bearer.equippedArtifactIds = ["thorned-armor"];
    s.clock.hp = 1;
    applyArtifactReflectDamage(bearer, s.clock, HP, s.combat.log, s.ctx.party);
    expect(s.clock.isAlive).toBe(true);
    expect(s.clock.deathSaveUsed).toBe(true);
    const dying = scene(35);
    dying.clock.hp = 1;
    applyDyingDamage(dying.ctx.party, dying.combat.log);
    expect(dying.clock.deathSaveUsed).toBe(true);
    expect(dying.clock.isAlive).toBe(true);
  });

  test("DoT triggers the passive and a mid-cast recovery stops subsequent hits", () => {
    const s = scene(5);
    s.clock.hp = 1;
    applyStatusEffectToActor(s.clock, "burning", 3, { log: [] });
    resolveRound(s.combat, s.ctx);
    expect(s.clock.deathSaveUsed).toBe(true);
    const riposte = scene(5, 1);
    applyStatusEffectToActor(riposte.monsters[0]!, "riposte", 10, { log: [] });
    riposte.clock.hp = 1;
    const skill = { ...getSkill("flung-cog"), effects: [{ kind: "damage" as const, amount: 10, offenseMultiplierPercent: 0, hitCount: 3 }] };
    applySkillEffects(skill, riposte.clock, riposte.monsters, riposte.combat, riposte.ctx, riposte.combat.log);
    expect(riposte.clock.deathSaveUsed).toBe(true);
    expect(riposte.lost(riposte.monsters[0]!)).toBe(10);
  });

  test("death-save use survives combat changes and save/load; only the next floor resets it", () => {
    const game = new Game(81, [CLASS_ID, "knight", "mage", "acolyte"]);
    game.state.party[0]!.level = 35;
    game.state.party[0]!.deathSaveUsed = true;
    const target = spawnInto(game.ctx, "dungeon-rat");
    startCombat("next-combat", [target.id], game.ctx, false);
    expect(game.state.party[0]!.deathSaveUsed).toBe(true);
    const save: SaveFile = { ...JSON.parse(saveBody(game)), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: 35, partyClassIds: game.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
    const restored = gameFromSave(save, "slot5", 81);
    expect(restored.state.party[0]!.deathSaveUsed).toBe(true);
    restored.state.floor.depth = ENDING_CHECKPOINT_FLOOR_DEPTH;
    restored.advanceToNextFloor();
    expect(restored.state.party[0]!.deathSaveUsed).toBe(true);
    restored.state.continuedPastCheckpoint = true;
    restored.advanceToNextFloor();
    expect(restored.state.party[0]!.deathSaveUsed).toBeUndefined();
    Object.assign(restored.state.party[0]!, { deathSaveUsed: "yes" });
    expect(isSaveStateValid(restored.state)).toBe(false);
  });

  test("loaders reject invalid cost, Core and death-save parameters", () => {
    const cls = structuredClone(getClass(CLASS_ID));
    cls.passiveSkill.rankTokens!.upgradeCostsBySlot = [1];
    expect(() => validateClass(cls)).toThrow(/upgrade cost/);
    const other = structuredClone(getClass(CLASS_ID));
    other.passiveSkill.ranks[0]!.deathSave!.hpPercent = 101;
    expect(() => validateClass(other)).toThrow(/deathSave/);
    const cast = structuredClone(getSummonCast("anvil"));
    cast.coreCost = -1;
    expect(() => validateSummonCast(cast)).toThrow(/coreCost/);
    cast.coreCost = 3;
    cast.maxActivePerType = 0;
    expect(() => validateSummonCast(cast)).toThrow(/maxActivePerType/);
  });
});

describe("Reassembly", () => {
  withoutDamageRolls();
  const held = (c: Character) => c.activeStatusEffects.find((a) => a.statusEffectId === GEAR)?.stacks ?? 0;
  const recover = (s: ReturnType<typeof scene>) => {
    resolveSkillEffect({ kind: "damage", amount: HP, offenseMultiplierPercent: 0 }, s.monsters[0]!, s.clock, { log: s.combat.log, party: s.ctx.party });
    expect(isInert(s.clock)).toBe(true);
  };

  test.each(["direct", "dot", "reflect", "dying"] as const)("the last living character cannot enter recovery from %s damage, even with a living bot", (cause) => {
    const s = scene(35);
    s.ctx.rng.chance = () => false;
    s.cast("key-wound-automaton", [s.ref]);
    expect(s.ctx.summons.some((bot) => bot.ownerId === s.clock.id && bot.hp > 0)).toBe(true);
    for (const ally of s.ctx.party) {
      if (ally === s.clock) continue;
      ally.hp = 0;
      ally.isAlive = false;
    }
    applyStatusEffectToActor(s.clock, GEAR, null, { log: [] });
    s.clock.hp = 1;
    if (cause === "dot") {
      applyStatusEffectToActor(s.clock, "burning", 2, { log: [] });
      tickDotEffects(s.clock, { log: s.combat.log, party: s.ctx.party });
    } else if (cause === "reflect") {
      applyStatusEffectToActor(s.monsters[0]!, "riposte", 3, { log: [] });
      resolveSkillEffect({ kind: "damage", amount: 10, offenseMultiplierPercent: 0 }, s.clock, s.monsters[0]!, { log: s.combat.log, party: s.ctx.party });
    } else if (cause === "dying") {
      applyDyingDamage(s.ctx.party, s.combat.log);
    } else {
      resolveSkillEffect({ kind: "damage", amount: HP, offenseMultiplierPercent: 0 }, s.monsters[0]!, s.clock, { log: s.combat.log, party: s.ctx.party });
    }
    expect(s.clock.isAlive).toBe(false);
    expect(isInert(s.clock)).toBe(false);
    expect(s.clock.deathSaveUsed).toBeUndefined();
    expect(held(s.clock)).toBe(1);
  });

  test("an ally with zero HP does not qualify before its death flag is updated", () => {
    const s = scene(5);
    for (const ally of s.ctx.party) if (ally !== s.clock) ally.hp = 0;
    resolveSkillEffect({ kind: "damage", amount: HP, offenseMultiplierPercent: 0 }, s.monsters[0]!, s.clock, { log: s.combat.log, party: s.ctx.party });
    expect(s.clock.isAlive).toBe(false);
    expect(s.clock.deathSaveUsed).toBeUndefined();
  });

  test("losing the last ally after recovery starts does not end or refresh recovery", () => {
    const s = scene(5);
    recover(s);
    const status = s.clock.activeStatusEffects.find((a) => a.statusEffectId === "reassembly")!;
    for (const ally of s.ctx.party) {
      if (ally === s.clock) continue;
      ally.hp = 0;
      ally.isAlive = false;
    }
    expect(isInert(s.clock)).toBe(true);
    expect(status.turnsRemaining).toBe(2);
    resolveRound(s.combat, s.ctx);
    expect(status.turnsRemaining).toBe(1);
    expect(s.clock.isAlive).toBe(true);
    resolveRound(s.combat, s.ctx);
    expect(isInert(s.clock)).toBe(false);
    expect(s.clock.isAlive).toBe(true);
  });

  test("the sole survivor can receive a forced artifact while recovery continues", () => {
    const game = new Game(67, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.level = 5;
    const enemy = spawnInto(game.ctx, "dungeon-rat");
    resolveSkillEffect({ kind: "damage", amount: HP, offenseMultiplierPercent: 0 }, enemy, clock, { log: [], party: game.state.party });
    expect(isInert(clock)).toBe(true);
    for (const ally of game.state.party.slice(1)) {
      ally.hp = 0;
      ally.isAlive = false;
    }
    const hp = clock.hp;
    game.state.pendingArtifactDecision = { artifactId: "thorned-armor", forceEquip: true };
    expect(resolveArtifactEquip(game.state, clock.id)).toBeNull();
    expect(game.state.pendingArtifactDecision).toBeNull();
    expect(clock.equippedArtifactIds).toContain("thorned-armor");
    expect(clock.hp).toBe(hp);
    expect(isInert(clock)).toBe(true);
    expect(eventParticipants(game.state)).toHaveLength(0);
  });

  test("entry keeps old statuses, wipes Gear and blocks every new status or stat buff", () => {
    const s = scene(5);
    applyStatusEffectToActor(s.clock, GEAR, null, { log: [] });
    applyStatusEffectToActor(s.clock, "weakened", 5, { log: [] });
    const old = s.clock.activeStatusEffects.find((a) => a.statusEffectId === "weakened")!;
    recover(s);
    expect(held(s.clock)).toBe(0);
    expect(s.clock.activeStatusEffects).toContain(old);
    const attack = s.clock.attack;
    for (const id of [GEAR, "stunned", "guardian-angel", "riposte", "weakened"]) applyStatusEffectToActor(s.clock, id, 99, { log: [] });
    expect(old.turnsRemaining).toBe(5);
    expect(s.clock.activeStatusEffects.map((a) => a.statusEffectId).sort()).toEqual(["reassembly", "weakened"]);
    resolveSkillEffect({ kind: "modifyCombatStat", combatStat: "attack", amount: 100 }, s.clock, s.clock, { log: [] });
    expect(s.clock.attack).toBe(attack);
    resolveSkillEffect({ kind: "removeStatusEffect", statusEffectId: "reassembly" }, s.monsters[0]!, s.clock, { log: [] });
    expect(isInert(s.clock)).toBe(true);
  });

  test("old DoT still damages while old HoT cannot heal, and status durations keep ticking", () => {
    const s = scene(5);
    const hot = STATUS_EFFECTS.find((d) => d.perTurnEffects.length === 1 && d.perTurnEffects[0]!.kind === "heal")!;
    applyStatusEffectToActor(s.clock, hot.id, 5, { log: [] });
    applyStatusEffectToActor(s.clock, "burning", 5, { log: [] });
    recover(s);
    const hp = s.clock.hp;
    tickDotEffects(s.clock, { log: [] });
    expect(s.clock.hp).toBeLessThan(hp);
    expect(s.clock.activeStatusEffects.find((a) => a.statusEffectId === hot.id)!.turnsRemaining).toBe(4);
    expect(s.clock.activeStatusEffects.find((a) => a.statusEffectId === "burning")!.turnsRemaining).toBe(4);
  });

  test("direct healing, artifacts, native lifesteal and shared lifesteal cannot recover HP", () => {
    const s = scene(5);
    s.clock.equippedArtifactIds = [ARTIFACTS.find((a) => a.effects.some((e) => e.kind === "lifesteal"))!.id, ARTIFACTS.find((a) => a.effects.some((e) => e.kind === "healOnKill"))!.id];
    recover(s);
    const hp = s.clock.hp;
    const caster = s.ctx.party.find((c) => c.id !== s.clock.id)!;
    expect(resolveSkillEffect({ kind: "heal", amount: HP }, caster, s.clock, { log: [] })).toBe(0);
    applyArtifactLifesteal(s.clock, HP, []);
    applyArtifactHealOnKill(s.clock, []);
    resolveSkillEffect({ kind: "damage", amount: 10, offenseMultiplierPercent: 0, lifestealPercent: 100 }, s.clock, s.monsters[0]!, { log: [] });
    const other = s.ctx.party.find((c) => c.id !== s.clock.id && c.id !== caster.id)!;
    other.hp = 1;
    applySkillEffects({ ...getSkill("flung-cog"), effects: [{ kind: "damage", amount: 20, offenseMultiplierPercent: 0, lifestealPercent: 100, lifestealPartySharePercent: 100 }] }, caster, [s.monsters[0]!], s.combat, s.ctx, []);
    expect(s.clock.hp).toBe(hp);
    expect(other.hp).toBeGreaterThan(1);
  });

  test("rest and level-up do not refill HP while inert", () => {
    const game = new Game(54, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.hp = 10;
    applyStatusEffectToActor(clock, "reassembly", 2, { log: [] });
    restEatDrink(clock);
    restChat(clock);
    expect(clock.hp).toBe(10);
    applyPartyExp(game.state, 10000);
    expect(clock.level).toBeGreaterThan(1);
    expect(clock.hp).toBe(10);
  });

  test("a max-HP debuff ending does not provide a healing bypass", () => {
    const s = scene(5);
    applyStatusEffectToActor(s.clock, "withered", 1, { log: [] });
    recover(s);
    const hp = s.clock.hp;
    tickSpecialEffects(s.clock, specialStatusSnapshot(s.clock), { log: [] });
    expect(s.clock.hp).toBe(hp);
  });

  test("player and summon casts skip inert allies, but monster attacks still deal normal damage", () => {
    const s = scene(5);
    const skill = { ...getSkill("flung-cog"), target: "allAllies" as const, effects: [{ kind: "damage" as const, amount: 7, offenseMultiplierPercent: 0 }] };
    const bot = applySkillEffects(getEffectiveSkill(getSkill("key-wound-automaton"), 10), s.clock, [s.clock], s.combat, s.ctx, [])!;
    recover(s);
    const hp = s.clock.hp;
    const ally = s.ctx.party.find((c) => c.id !== s.clock.id)!;
    applySkillEffects(skill, ally, [s.clock], s.combat, s.ctx, []);
    applySkillEffects(skill, bot, [s.clock], s.combat, s.ctx, []);
    expect(s.clock.hp).toBe(hp);
    expect(livingPlayerCastTargetRefs(s.combat, s.ctx)).not.toContainEqual(s.ref);
    expect(livingPlayerSideEnemyFacingRefs(s.combat, s.ctx)).toContainEqual(s.ref);
    expect(autoResolveTargets("allAllies", { kind: "character", id: ally.id }, s.combat, s.ctx)).not.toContainEqual(s.ref);
    expect(autoResolveTargets("allEnemies", s.monsterRefs[0]!, s.combat, s.ctx)).toContainEqual(s.ref);
    const control = structuredClone(s.clock);
    control.activeStatusEffects = control.activeStatusEffects.filter((a) => !getStatusEffect(a.statusEffectId).inert);
    const hit = { kind: "damage" as const, amount: 7, offenseMultiplierPercent: 0 };
    resolveSkillEffect(hit, s.monsters[0]!, control, { log: [] });
    resolveSkillEffect(hit, s.monsters[0]!, s.clock, { log: [] });
    expect(s.clock.hp).toBe(control.hp);
    expect(s.clock.hp).toBeLessThan(hp);
  });

  test("queued single-target spells and items fizzle/refund if recovery starts before execution", () => {
    const s = scene(5);
    const ally = s.ctx.party.find((c) => c.classId === "acolyte")!;
    const ref = { kind: "character" as const, id: ally.id };
    const heal = getClass(ally.classId).skills.find((skill) => skill.target === "singleAlly" && skill.effects?.some((e) => e.kind === "heal"))!;
    expect(queueAction(s.combat, ref, heal.id, [s.ref], s.ctx)).toBeNull();
    recover(s);
    const mp = ally.mp;
    resolveRound(s.combat, s.ctx);
    expect(ally.mp).toBe(mp);
    expect(queueAction(s.combat, ref, heal.id, [s.ref], s.ctx)).not.toBeNull();
    const item = scene(5);
    const user = item.ctx.party.find((c) => c.id !== item.clock.id)!;
    item.ctx.inventory["small-health-potion"] = 1;
    expect(queueItemAction(item.combat, { kind: "character", id: user.id }, "small-health-potion", [item.ref], item.ctx)).toBeNull();
    recover(item);
    resolveRound(item.combat, item.ctx);
    expect(item.ctx.inventory["small-health-potion"]).toBe(1);
  });

  test("device kills cannot restore Gear during Reassembly; income resumes after it ends", () => {
    const s = scene(5, 2);
    s.cast("limpet-charge", [s.monsterRefs[0]!]);
    s.monsters[0]!.activeStatusEffects.find((a) => getStatusEffect(a.statusEffectId).detonation)!.turnsRemaining = 1;
    recover(s);
    s.monsters[0]!.hp = 1;
    resolveRound(s.combat, s.ctx);
    expect(s.monsters[0]!.hp).toBe(0);
    expect(isInert(s.clock)).toBe(true);
    expect(held(s.clock)).toBe(0);
    resolveRound(s.combat, s.ctx);
    expect(isInert(s.clock)).toBe(false);
    s.cast("flung-cog", [s.monsterRefs[1]!]);
    expect(held(s.clock)).toBe(1);
    expect(resolveSkillEffect({ kind: "heal", amount: 1 }, s.clock, s.clock, { log: [] })).toBe(1);
  });

  test("room completion skips remaining recovery turns before the next event or combat", () => {
    const game = new Game(65, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.level = 5;
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const rat = spawnInto(game.ctx, "dungeon-rat");
    rat.hp = 1;
    rat.defense = 0;
    applyStatusEffectToActor(rat, "stunned", 99, { log: [] });
    room.monsterIds = [rat.id];
    room.cleared = false;
    const knight = game.state.party[1]!;
    knight.speed = 999;
    game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);
    resolveSkillEffect({ kind: "damage", amount: HP, offenseMultiplierPercent: 0 }, rat, clock, { log: [], party: game.state.party });
    const active = clock.activeStatusEffects.find((a) => a.statusEffectId === "reassembly")!;
    for (const ref of game.livingCharactersNeedingAction()) {
      const actor = game.state.party.find((c) => c.id === ref.id)!;
      expect(game.queue(ref, getClass(actor.classId).skills[0]!.id, [{ kind: "monster", id: rat.id }])).toBeNull();
    }
    game.resolve();
    expect(game.state.combat!.outcome).toBe("victory");
    expect(active.turnsRemaining).toBe(2);
    game.clearFinishedCombat();
    expect(isInert(clock)).toBe(false);
    expect(clock.activeStatusEffects).not.toContain(active);
    expect(clock.deathSaveUsed).toBe(true);
    expect(held(clock)).toBe(0);
    const next = getRoom(game.state.floor, room.connectedRoomIds[0]!);
    next.type = "event";
    next.rolledEventId = EVENTS.find((e) => e.kind === "hpGamble")!.id;
    next.monsterIds = [];
    moveToRoom(game.state, next.id, game.ctx);
    expect(eventParticipants(game.state)).toContain(clock);
    expect(findPartyMemberOrError(game.state, clock.id)).toBe(clock);
    expect(game.bloodAltarPay(clock.id)).toBeNull();
    const save: SaveFile = { ...JSON.parse(saveBody(game)), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: clock.level, partyClassIds: game.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
    const loaded = gameFromSave(save, "slot5", 65);
    expect(isInert(loaded.state.party[0]!)).toBe(false);
    expect(loaded.state.party[0]!.deathSaveUsed).toBe(true);
    expect(held(loaded.state.party[0]!)).toBe(0);
    const nextEnemy = spawnInto(loaded.ctx, "dungeon-rat");
    nextEnemy.hp = nextEnemy.maxHp = HP;
    nextEnemy.attack = 0;
    applyStatusEffectToActor(nextEnemy, "stunned", 99, { log: [] });
    loaded.state.combat = startCombat(next.id, [nextEnemy.id], loaded.ctx, false);
    const clockRef = { kind: "character" as const, id: clock.id };
    expect(loaded.livingCharactersNeedingAction()).toContainEqual(clockRef);
    expect(loaded.queue(clockRef, getClass(CLASS_ID).skills[0]!.id, [{ kind: "monster", id: nextEnemy.id }])).toBeNull();
  });

  test("events treat inert members like dead ones for choices, artifacts, conditions and effects", () => {
    const game = new Game(66, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.equippedArtifactIds = ["vampiric-fang"];
    applyStatusEffectToActor(clock, "reassembly", 2, { log: [] });
    expect(findPartyMemberOrError(game.state, clock.id)).toHaveProperty("reason");
    expect(findArtifactOwner(game.state, "vampiric-fang")).toBeUndefined();
    game.state.pendingArtifactDecision = { artifactId: "thorned-armor", forceEquip: false };
    expect(resolveArtifactEquip(game.state, clock.id)).toBeNull();
    const religion = religionOf(clock).id;
    for (const c of game.state.party.slice(1)) c.isAlive = false;
    expect(eventParticipants(game.state)).toHaveLength(0);
    expect(shownOptions(game.state, [{ requires: [{ religionInParty: religion }] }])).toHaveLength(0);
    const hp = clock.hp;
    applyReflectionEffects(game.state, [{ stat: "hp", size: "small", sign: -1, target: "party", readFrom: "x" }]);
    expect(clock.hp).toBe(hp);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "temple";
    expect(bloodGift(game.state, clock)).toBeNull();
  });

  test("ordinary stun retains its original healing and targeting rules", () => {
    const s = scene(5);
    s.clock.hp = 10;
    applyStatusEffectToActor(s.clock, "stunned", 2, { log: [] });
    expect(resolveSkillEffect({ kind: "heal", amount: 5 }, s.clock, s.clock, { log: [] })).toBe(5);
    expect(livingPlayerCastTargetRefs(s.combat, s.ctx)).toContainEqual(s.ref);
    expect(isInert(s.clock)).toBe(false);
  });

  test("inert must be boolean in status data", () => {
    const status = structuredClone(getStatusEffect("reassembly"));
    Object.assign(status, { inert: "yes" });
    expect(() => validateStatusEffect(status)).toThrow(/inert/);
  });
});

describe("Limpet Charge", () => {
  withoutDamageRolls();

  test("a bomb on one monster blows on every enemy when its fuse expires", () => {
    const s = scene(5);
    s.cast("limpet-charge", [s.monsterRefs[0]!]);
    expect(s.has(s.monsters[0]!, "limpet")).toBe(true);
    expect(s.monsters.map(s.lost)).toEqual([0, 0, 0]);
    for (let turn = 1; turn < bombTurns; turn++) {
      resolveRound(s.combat, s.ctx);
      expect(s.monsters.map(s.lost)).toEqual([0, 0, 0]);
    }
    resolveRound(s.combat, s.ctx);
    for (const m of s.monsters) expect(s.lost(m)).toBeGreaterThan(0);
    expect(s.has(s.monsters[0]!, "limpet")).toBe(false);
    const [bearer, ...others] = s.monsters.map(s.lost);
    expect(new Set(others).size).toBe(1);
    expect(bearer!).toBeGreaterThan(others[0]!);
    expect(others[0]! / bearer!).toBeCloseTo(getStatusEffect("limpet").detonation!.splashPercent / 100, 1);
  });

  test("it is a harmful status set to blow on the bearer's whole side", () => {
    const limpet = getStatusEffect("limpet");
    expect(limpet.harmful).toBe(true);
    expect(limpet.detonation).toBeDefined();
    expect(limpet.detonation!.damageType).toBe("fire");
  });

  test("an upgraded cast spends its Gear cost and freezes the next rank's bomb", () => {
    const s = scene(5);
    for (let i = 0; i < rankTokenCost(s.clock, getSkill("limpet-charge")); i++) applyStatusEffectToActor(s.clock, GEAR, 99, { log: [] });
    s.cast("limpet-charge", [s.monsterRefs[0]!], { upgraded: true });
    expect(s.combat.log.some((l) => l.text === `${s.clock.name} spends 3 ${getStatusEffect(GEAR).name}.`)).toBe(true);
    expect(s.has(s.monsters[0]!, "limpet-ii")).toBe(true);
    expect(s.has(s.monsters[0]!, "limpet")).toBe(false);
  });

  test("at the top rank an upgraded cast uses the fourth rank", () => {
    const s = scene(20);
    for (let i = 0; i < rankTokenCost(s.clock, getSkill("limpet-charge")); i++) applyStatusEffectToActor(s.clock, GEAR, 99, { log: [] });
    s.cast("limpet-charge", [s.monsterRefs[0]!], { upgraded: true });
    const bomb = s.monsters[0]!.activeStatusEffects.find((a) => a.statusEffectId === "limpet-iiii")!;
    expect(bomb).toBeDefined();
    expect(bomb.potencyPercent).toBeUndefined();
  });
});

describe("Stacked Limpet Charges", () => {
  withoutDamageRolls();

  test("mixed volley falloff compounds each later bomb's percentage", () => {
    const defs = ["limpet", "limpet-ii", "limpet-iii"].map(getStatusEffect);
    const saved = defs.map((def) => ({ falloff: def.volleyFalloffPercent, detonation: def.detonation }));
    try {
      defs.forEach((def, index) => { def.volleyFalloffPercent = [20, 50, 20][index]; def.detonation = { ...saved[0]!.detonation!, statusEffectId: undefined }; });
      const s = scene(5);
      for (const def of defs) applyStatusEffectToActor(s.monsters[0]!, def.id, 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, s.clock.id);
      for (let i = 0; i < bombTurns; i++) resolveRound(s.combat, s.ctx);
      const hits = s.combat.log.flatMap((entry) => entry.hit?.targetId === s.monsters[0]!.id ? [entry.hit.amount] : []);
      expect(hits).toHaveLength(3);
      expect(hits[1]).toBe(Math.round(hits[0]! * 0.5));
      expect(hits[2]).toBe(Math.round(hits[0]! * 0.4));
    } finally {
      defs.forEach((def, index) => { def.volleyFalloffPercent = saved[index]!.falloff; def.detonation = saved[index]!.detonation; });
    }
  });

  const bombs = (m: Monster) => m.activeStatusEffects.filter((a) => a.statusEffectId.startsWith("limpet"));
  const tick = (s: ReturnType<typeof scene>, rounds: number) => {
    for (let i = 0; i < rounds; i++) resolveRound(s.combat, s.ctx);
  };
  /** What one bomb alone does at this level: the bearer's loss and one other enemy's. */
  const single = (level = 5) => {
    const s = scene(level);
    s.fire("limpet-charge");
    tick(s, bombTurns);
    return { bearer: s.lost(s.monsters[0]!), other: s.lost(s.monsters[1]!) };
  };

  test("casting again on the same monster adds a bomb with its own turns and resets nothing", () => {
    const s = scene(5);
    s.fire("limpet-charge");
    tick(s, 1);
    s.fire("limpet-charge");
    expect(bombs(s.monsters[0]!).map((b) => b.turnsRemaining)).toEqual(bombTurns > 1 ? [bombTurns - 1, bombTurns] : [bombTurns]);
    s.fire("limpet-charge");
    expect(bombs(s.monsters[0]!).map((b) => b.turnsRemaining)).toEqual(bombTurns > 1 ? [bombTurns - 1, bombTurns, bombTurns] : [bombTurns, bombTurns]);
  });

  test("a cleanse passes over a bomb and takes the other harmful statuses instead", () => {
    const s = scene(5);
    const cleanse = () => resolveSkillEffect({ kind: "removeStatusEffect" }, s.clock, s.monsters[0]!, { log: [] });
    s.fire("limpet-charge");
    applyStatusEffectToActor(s.monsters[0]!, "poisoned", 3, { log: [] });
    cleanse();
    expect(s.has(s.monsters[0]!, "poisoned")).toBe(true);
    cleanse();
    expect(s.has(s.monsters[0]!, "poisoned")).toBe(false);
    expect(s.has(s.monsters[0]!, "stunned")).toBe(false);
    cleanse();
    expect(bombs(s.monsters[0]!)).toHaveLength(1);
    tick(s, bombTurns);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    expect(s.lost(s.monsters[1]!)).toBeGreaterThan(0);
  });

  test("the bearer takes the whole blast and every other enemy the splash share", () => {
    const { bearer, other } = single();
    expect(other).toBeGreaterThan(0);
    expect(other / bearer).toBeCloseTo(getStatusEffect("limpet").detonation!.splashPercent / 100, 1);
  });

  test("the first bomb to run out sets off every bomb on that monster with volley falloff", () => {
    const one = single();
    const s = scene(5);
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    expect(bombs(s.monsters[0]!)).toHaveLength(3);
    tick(s, bombTurns);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    const factor = falloff("limpet");
    const volley = 1 + factor + factor ** 2;
    expect(s.lost(s.monsters[0]!)).toBeCloseTo(one.bearer * volley, -1);
    expect(s.lost(s.monsters[1]!)).toBeCloseTo(one.other * volley, -1);
  });

  test("bombs on another monster stay where they are", () => {
    const s = scene(5);
    s.fire("limpet-charge");
    tick(s, 1);
    s.combat.log.length = 0;
    applySkillEffects(getEffectiveSkill(getSkill("limpet-charge"), s.clock.level), s.clock, [s.monsters[1]!], s.combat, s.ctx, s.combat.log);
    tick(s, bombTurns - 1);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    expect(bombs(s.monsters[1]!).map((bomb) => bomb.turnsRemaining)).toEqual([1]);
  });

  test("bombs on a monster that falls all go off together", () => {
    const s = scene(5);
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    const one = single();
    s.monsters[0]!.hp = 1;
    s.cast("flung-cog", [s.monsterRefs[0]!]);
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    expect(s.lost(s.monsters[1]!)).toBeCloseTo(one.other * (1 + falloff("limpet")), -1);
    expect(s.lost(s.monsters[2]!)).toBeCloseTo(one.other * (1 + falloff("limpet")), -1);
  });

  test("Midnight Salvo sets off each monster's bombs as one volley", () => {
    const rocket = scene(50);
    rocket.fire("midnight-salvo");
    const s = scene(50);
    s.fire("limpet-charge");
    s.fire("limpet-charge");
    s.fire("midnight-salvo");
    expect(bombs(s.monsters[0]!)).toHaveLength(0);
    const bombsOnly = s.lost(s.monsters[1]!) - rocket.lost(rocket.monsters[1]!);
    expect(bombsOnly).toBeCloseTo(single(50).other * (1 + falloff("limpet-iii")), -1);
  });
});

test("mixed mine falloff compounds each later mine's percentage", () => {
  const defs = ["underfoot-mine", "underfoot-mine-ii", "underfoot-mine-iii"].map(getStatusEffect);
  const saved = defs.map((def) => ({ falloff: def.volleyFalloffPercent, trigger: def.stepTrigger }));
  try {
    defs.forEach((def, index) => { def.volleyFalloffPercent = [20, 50, 20][index]; def.stepTrigger = { ...saved[0]!.trigger!, primary: { amount: 100, offenseMultiplierPercent: 0 } }; });
    const s = scene(5);
    for (let i = 0; i < 3; i++) s.fire("underfoot-mines");
    s.combat.field!.forEach((mine, i) => { mine.statusEffectId = defs[i]!.id; });
    detonateMine(s.clock.id, s.monsters[0], s.combat, s.ctx, s.combat.log);
    const hits = s.combat.log.flatMap((entry) => entry.hit?.targetId === s.monsters[0]!.id ? [entry.hit.amount] : []);
    expect(hits).toHaveLength(3);
    expect(hits[1]! / hits[0]!).toBeCloseTo(0.5, 1);
    expect(hits[2]! / hits[0]!).toBeCloseTo(0.4, 1);
  } finally {
    defs.forEach((def, index) => { def.volleyFalloffPercent = saved[index]!.falloff; def.stepTrigger = saved[index]!.trigger; });
  }
});

describe("Underfoot Mines", () => {
  test("a cast lays a mine on the field and puts nothing on the enemies", () => {
    const s = scene();
    s.cast("underfoot-mines", [s.ref]);
    expect((s.combat.field ?? []).map((m) => m.statusEffectId)).toEqual(["underfoot-mine-iii"]);
    for (const m of s.monsters) expect(m.activeStatusEffects.some((a) => a.statusEffectId.startsWith("underfoot-mine"))).toBe(false);
    expect(getStatusEffect("underfoot-mine").stepTrigger).toBeDefined();
  });
});

describe("Stacked Underfoot Mines", () => {
  withoutDamageRolls();

  const mines = (s: ReturnType<typeof scene>) => (s.combat.field ?? []).filter((a) => a.statusEffectId.startsWith("underfoot-mine"));
  const lay = (s: ReturnType<typeof scene>, sets: number) => {
    for (let i = 0; i < sets; i++) s.fire("underfoot-mines");
  };
  const step = (s: ReturnType<typeof scene>) => detonateMine(s.clock.id, s.monsters[0]!, s.combat, s.ctx, s.combat.log);

  test("each cast adds a mine to the field with its own turns and resets nothing", () => {
    const s = scene(5);
    lay(s, 1);
    resolveRound(s.combat, s.ctx);
    lay(s, 1);
    expect(mines(s).map((x) => x.turnsRemaining)).toEqual(mineTurns > 1 ? [mineTurns - 1, mineTurns] : [mineTurns]);
  });

  test("mines count down once a round and are gone when their turns run out, without going off", () => {
    const s = scene(5);
    lay(s, 1);
    for (let turn = 1; turn < mineTurns; turn++) resolveRound(s.combat, s.ctx);
    expect(mines(s).map((x) => x.turnsRemaining)).toEqual([1]);
    resolveRound(s.combat, s.ctx);
    expect(mines(s)).toEqual([]);
    expect(s.monsters.map(s.lost)).toEqual([0, 0, 0]);
  });

  test("the snapshots the reveal replays show the field as it stood: empty at the round's start, with the mine once it is laid", () => {
    const s = scene(5);
    s.cast("underfoot-mines", [s.ref]);
    const fieldIn = (snapshot: { id: string; activeStatusEffects?: unknown[] }[] | undefined) => snapshot?.find((c) => c.id === FIELD_SNAPSHOT_ID)?.activeStatusEffects?.length;
    expect(fieldIn(s.combat.roundStartSnapshot)).toBe(0);
    const laid = s.combat.log.find((l) => l.text.includes("lays"));
    expect(fieldIn(laid?.snapshot)).toBe(1);
  });

  test("a monster that joins the fight later can step on a mine already laid", () => {
    const s = scene(5, 1);
    lay(s, 1);
    const late = spawnInto(s.ctx, "dungeon-rat");
    late.maxHp = late.hp = HP;
    late.defense = 0;
    s.combat.combatants.push({ ref: { kind: "monster", id: late.id }, speed: late.speed });
    s.ctx.rng.chance = () => true;
    rollMineStep(late, s.combat, s.ctx, s.combat.log);
    expect(HP - late.hp).toBeGreaterThan(0);
    expect(mines(s)).toEqual([]);
  });

  test("the monster that steps takes the mine volley and the rest take the splash share", () => {
    const base = scene(5);
    lay(base, 1);
    step(base);
    const one = { stepper: base.lost(base.monsters[0]!), other: base.lost(base.monsters[1]!) };
    expect(one.other / one.stepper).toBeCloseTo(getStatusEffect("underfoot-mine").stepTrigger!.splashPercent / 100, 1);

    const s = scene(5);
    lay(s, 3);
    step(s);
    expect(mines(s)).toHaveLength(0);
    const factor = falloff("underfoot-mine");
    const volley = 1 + factor + factor ** 2;
    expect(s.lost(s.monsters[0]!)).toBeCloseTo(one.stepper * volley, -1);
    expect(s.lost(s.monsters[1]!)).toBeCloseTo(one.other * volley, -1);
  });

  test("every mine rolls the step chance, so more mines are likelier to go off", () => {
    const chance = getStatusEffect("underfoot-mine-iii").stepTrigger!.chance;
    const trials = 1500;
    const rate = (count: number) => {
      const s = scene(50, 1);
      let hits = 0;
      for (let i = 0; i < trials; i++) {
        s.monsters[0]!.hp = HP;
        lay(s, count);
        rollMineStep(s.monsters[0]!, s.combat, s.ctx, s.combat.log);
        if (mines(s).length === 0) hits += 1;
        s.combat.field = [];
      }
      return hits / trials;
    };
    expect(rate(1)).toBeCloseTo(chance, 1);
    expect(rate(2)).toBeCloseTo(1 - (1 - chance) ** 2, 1);
    expect(rate(3)).toBeCloseTo(1 - (1 - chance) ** 3, 1);
  });
});

describe("Brass Shell device timers", () => {
  test.each([1, 2])("new devices keep their %i-turn timer after leaving the shell", (turns) => {
    const s = scene(75, 1);
    s.fire("underfoot-mines");
    wearOverlay(s.clock, "brass-shell-iii", 4, []);
    s.ctx.rng.int = () => turns;
    s.fire("limpet-charge");
    s.fire("underfoot-mines");
    const bot = s.fire("key-wound-automaton")!;
    removeOverlay(s.clock, []);
    const bomb = s.monsters[0]!.activeStatusEffects.find((a) => getStatusEffect(a.statusEffectId).detonation);
    expect(bomb?.turnsRemaining).toBe(turns);
    expect(s.combat.field!.map((m) => m.turnsRemaining)).toEqual([mineTurns, turns]);
    expect(bot.lifeTurnsLeft).toBe(turns);
    expect(bot.maxActions).toBe(3);
    expect(summonCoreUsage(s.clock, s.ctx).used).toBeGreaterThan(0);
    for (let i = 0; i < turns; i++) {
      tickField(s.combat);
      tickSummonLife(s.combat, s.ctx, s.combat.log);
    }
    expect(s.combat.field).toHaveLength(1);
    expect(summonCoreUsage(s.clock, s.ctx).used).toBe(0);
    expect(s.lost(s.monsters[0]!)).toBeGreaterThan(0);
  });

  test("an upgraded one-turn charge explodes on the next turn of its bearer", () => {
    const s = scene(50, 1);
    wearOverlay(s.clock, "brass-shell-ii", 3, []);
    const cost = rankTokenCost(s.clock, getSkill("limpet-charge"));
    for (let i = 0; i < cost; i++) applyStatusEffectToActor(s.clock, GEAR, null, { log: [] });
    const int = s.ctx.rng.int.bind(s.ctx.rng);
    s.ctx.rng.int = (min, max) => min === 1 && max === 2 ? 1 : int(min, max);
    s.cast("limpet-charge", s.monsterRefs, { upgraded: true });
    const bomb = () => s.monsters[0]!.activeStatusEffects.find((a) => getStatusEffect(a.statusEffectId).detonation);
    expect(bomb()?.turnsRemaining).toBe(1);
    resolveRound(s.combat, s.ctx);
    expect(bomb()).toBeUndefined();
    expect(s.lost(s.monsters[0]!)).toBeGreaterThan(0);
  });

  test("each rocket mine uses the owner's form at placement", () => {
    const s = scene(50, 1);
    const skill = getEffectiveSkill(getSkill("key-wound-automaton"), s.clock.level);
    const bot = applySkillEffects(skill, s.clock, [s.clock], s.combat, s.ctx, [], { summonCastId: "skitterer" })!;
    wearOverlay(s.clock, "brass-shell", 3, []);
    const archetype = getSummonArchetype("skitterer");
    const weights = archetype.actionWeights;
    try {
      archetype.actionWeights = { "ember-rocket": 1 };
      let rolls = 0;
      const int = s.ctx.rng.int.bind(s.ctx.rng);
      s.ctx.rng.int = (min, max) => min === 1 && max === 2 ? 1 + rolls++ % 2 : int(min, max);
      runSummonTurn({ kind: "summon", id: bot.id }, s.combat, s.ctx);
      expect(s.combat.field!.map((m) => m.turnsRemaining)).toEqual([1, 2, 1, 2]);
      expect(bot.lifeTurnsLeft).toBe(3);
    } finally {
      archetype.actionWeights = weights;
    }
  });

  test.each(["brass-shell", "brass-shell-ii", "brass-shell-iii", "brass-shell-iiii"])("%s previews the range without rolling", (id) => {
    const s = scene(75);
    wearOverlay(s.clock, id, 3, []);
    const state = s.ctx.rng.getState();
    for (const name of ["limpet-charge", "underfoot-mines", "key-wound-automaton"]) {
      const skill = getEffectiveSkill(getSkill(name), 75);
      expect(skillEffectLine(skill.effects![0]!, skill, undefined, { caster: s.clock })).toContain("1–2t");
    }
    expect(s.ctx.rng.getState()).toBe(state);
  });

  test("a form rejects duplicate groups and invalid bounds", () => {
    const form = structuredClone(getForm("brass-shell"));
    const rule = form.durationOverrides![0]!;
    rule.turns = { min: 2, max: 1 };
    expect(() => validateForm(form)).toThrow("duration range");
    rule.turns.max = 2;
    validateForm(form);
    form.durationOverrides!.push(rule);
    expect(() => validateForm(form)).toThrow("duplicate duration group");
  });
});

describe("Key-Wound Automaton", () => {
  test("it spawns the variant rolled for the round", () => {
    for (const variant of ["cog-brawler", "anvil", "skitterer"]) {
      const s = scene();
      s.combat.rolledSummonCasts = { [s.clock.id]: variant };
      s.cast("key-wound-automaton", [s.ref]);
      const bots = s.ctx.summons.filter((b) => b.ownerId === s.clock.id);
      expect(bots.map((b) => b.archetypeId)).toEqual([variant]);
      expect(bots[0]!.lifeTurnsLeft).toBeGreaterThan(0);
      expect(bots[0]!.burstsWhenEvicted).toBe(true);
    }
  });

  test("a second cast adds another bot of the same type", () => {
    const s = scene();
    s.combat.rolledSummonCasts = { [s.clock.id]: "anvil" };
    s.fire("key-wound-automaton");
    s.fire("key-wound-automaton");
    expect(s.ctx.summons.filter((b) => b.ownerId === s.clock.id && b.hp > 0)).toHaveLength(2);
  });
});

describe("Walking Engine basic upgrades", () => {
  withoutDamageRolls();

  test.each([0, -1, 1.5, NaN])("rejects an upgrade cooldown of %s", (cooldownTurns) => {
    const form = structuredClone(getForm("brass-shell"));
    form.basicAttack!.upgrade!.cooldownTurns = cooldownTurns;
    expect(() => validateForm(form)).toThrow(/cooldownTurns/);
  });

  test("rejects invalid upgrade damage", () => {
    const form = structuredClone(getForm("brass-shell"));
    form.basicAttack!.upgrade!.offenseMultiplierPercent = NaN;
    expect(() => validateForm(form)).toThrow(/damage/);
  });

  test.each([["brass-shell", 10, 110], ["brass-shell-ii", 12, 120], ["brass-shell-iii", 14, 130], ["brass-shell-iiii", 16, 140]] as const)("%s keeps the old strike behind an upgrade", (formId, amount, percent) => {
    const s = scene(75, 1);
    wearOverlay(s.clock, formId, 10, []);
    const basic = withBasicAttackOverride(getSkill("flung-cog"), s.clock);
    expect(basic.effects![0]!.offenseMultiplierPercent).toBe(90);
    const upgrade = upgradedSkill(s.clock, basic);
    expect(upgrade.skill.effects![0]).toMatchObject({ amount, offenseMultiplierPercent: percent });
    expect(upgrade.skill.effects![0]!.animation).toBe(basic.effects![0]!.animation);
    expect(upgrade.skill.cooldownTurns).toBe(2);
    expect(upgrade.overchargePercent).toBe(0);
  });

  test("without a bonus the upgrade costs one Gear and leaves normal attacks and S1/S2 usable", () => {
    const s = scene(75, 1);
    wearOverlay(s.clock, "brass-shell-iii", 10, []);
    for (let i = 0; i < 2; i++) applyStatusEffectToActor(s.clock, "gear", null, { log: [] });
    const held = () => s.clock.activeStatusEffects.find((a) => a.statusEffectId === "gear")?.stacks ?? 0;
    s.ctx.rng.chance = () => false;
    const before = held();
    expect(canUpgradeSkill(s.clock, skillEntries(s.clock)[0]!)).toBe(true);
    const hpBefore = s.monsters[0]!.hp;
    s.cast("flung-cog", [s.monsterRefs[0]!], { upgraded: true });
    expect(hpBefore - s.monsters[0]!.hp).toBe(Math.round(14 + s.clock.attack * 1.3));
    expect(held()).toBe(before - 1);
    expect(s.clock.cooldownsRemaining["flung-cog"]).toBe(1);
    expect(canUpgradeSkill(s.clock, skillEntries(s.clock)[0]!)).toBe(false);
    expect(queueAction(s.combat, s.ref, "flung-cog", [s.monsterRefs[0]!], s.ctx, { upgraded: true })).not.toBeNull();
    for (const id of ["flung-cog", "limpet-charge", "underfoot-mines"]) {
      const skill = skillEntries(s.clock).find((sk) => sk.id === id)!;
      expect(checkSkillUsable(s.clock, skill)).toBeNull();
    }
    s.cast("flung-cog", [s.monsterRefs[0]!]);
    expect(canUpgradeSkill(s.clock, skillEntries(s.clock)[0]!)).toBe(true);
    expect(held()).toBe(before - 1);
    removeOverlay(s.clock, []);
    s.cast("flung-cog", [s.monsterRefs[0]!]);
    expect(held()).toBe(before);
  });

  test("a basic attack outside the shell cannot be upgraded", () => {
    const s = scene(75, 1);
    applyStatusEffectToActor(s.clock, "gear", null, { log: [] });
    expect(canUpgradeSkill(s.clock, skillEntries(s.clock)[0]!)).toBe(false);
    expect(queueAction(s.combat, s.ref, "flung-cog", [s.monsterRefs[0]!], s.ctx, { upgraded: true })).not.toBeNull();
  });

  test("without a Gear the strong strike is rejected; losing the shell before resolution keeps the Gear", () => {
    const s = scene(75, 1);
    wearOverlay(s.clock, "brass-shell-iii", 10, []);
    expect(queueAction(s.combat, s.ref, "flung-cog", [s.monsterRefs[0]!], s.ctx, { upgraded: true })).not.toBeNull();
    applyStatusEffectToActor(s.clock, "gear", null, { log: [] });
    expect(queueAction(s.combat, s.ref, "flung-cog", [s.monsterRefs[0]!], s.ctx, { upgraded: true })).toBeNull();
    removeOverlay(s.clock, []);
    s.ctx.rng.chance = () => false;
    const hpBefore = s.monsters[0]!.hp;
    resolveRound(s.combat, s.ctx);
    expect(hpBefore - s.monsters[0]!.hp).toBe(80);
    expect(s.clock.cooldownsRemaining["flung-cog"] ?? 0).toBe(0);
    expect(s.clock.activeStatusEffects.find((s) => s.statusEffectId === "gear")!.stacks).toBe(2);
  });
});

describe("Reactive Plating", () => {
  withoutDamageRolls();

  test.each(["brass-shell", "brass-shell-ii", "brass-shell-iii", "brass-shell-iiii"])("%s keeps bombs, mines and bots and swaps only slot 4", (form) => {
    const s = scene(100);
    const ids = () => skillEntries(s.clock).map((skill) => skill.id);
    const original = ids();
    wearOverlay(s.clock, form, 4, []);
    expect(ids()).toEqual(original.map((id) => id === "riveted-line" ? "reactive-plating" : id));
    for (const id of ["limpet-charge", "underfoot-mines", "key-wound-automaton"]) {
      expect(checkSkillUsable(s.clock, getEffectiveSkill(getSkill(id), 100))).toBeNull();
    }
    expect(checkSkillUsable(s.clock, getSkill("riveted-line"))).not.toBeNull();
    s.cast("reactive-plating", [s.ref]);
    expect(s.clock.activeStatusEffects.find((a) => a.shieldRemaining)?.turnsRemaining).toBe(3);
    removeOverlay(s.clock, []);
    expect(s.clock.activeStatusEffects.some((a) => a.shieldRemaining)).toBe(false);
    expect(ids()).toEqual(original);
    expect(checkSkillUsable(s.clock, getSkill("riveted-line"))).not.toBeNull();
  });

  test.each([[25, 100, 40], [40, 130, 55], [65, 160, 70], [100, 190, 85]] as const)("level %s blasts only the attacker through the breaking hit", (level, size, blast) => {
    const s = scene(level);
    wearOverlay(s.clock, "brass-shell", 4, []);
    s.clock.attack = s.clock.defense = 100;
    const upgraded = level === 100;
    if (upgraded) for (let i = 0; i < rankTokenCost(s.clock, getSkill("reactive-plating")); i++) applyStatusEffectToActor(s.clock, GEAR, null, { log: [] });
    s.cast("reactive-plating", [s.ref], { upgraded });
    const shield = s.clock.activeStatusEffects.find((a) => a.shieldRemaining)!;
    expect(shield.shieldRemaining).toBe(size);
    const hit = (source: Character | Monster, amount: number) => resolveSkillEffect({ kind: "damage", amount, offenseMultiplierPercent: 0, ignoreDefensePercent: 100 }, source, s.clock, { log: s.combat.log });
    hit(s.clock, 1);
    expect(shield.shieldRemaining).toBe(size);
    const hp = s.clock.hp;
    hit(s.monsters[0]!, 10);
    hit(s.monsters[0]!, 10);
    hit(s.monsters[1]!, size - 15);
    expect(s.clock.hp).toBe(hp - 5);
    expect(s.clock.activeStatusEffects).not.toContain(shield);
    hit(s.monsters[2]!, 10);
    expect(s.monsters.map(s.lost)).toEqual([2 * blast, blast, 0]);
  });

  test("a monster hitting the party takes one blast from the plated member", () => {
    const s = scene();
    wearOverlay(s.clock, "brass-shell", 3, []);
    s.cast("reactive-plating", [s.ref]);
    const attacker = s.monsters[0]!;
    applySkillEffects({ ...getSkill("walking-engine"), target: "allEnemies", effects: [{ kind: "damage", amount: 5, ignoreDefensePercent: 100 }] }, attacker, s.ctx.party, s.combat, s.ctx, s.combat.log);
    expect(s.monsters.map(s.lost)).toEqual([15 + Math.round(s.clock.attack * 0.4), 0, 0]);
  });

  test("plating expires with the shell even with durability left", () => {
    const s = scene();
    wearOverlay(s.clock, "brass-shell", 2, []);
    s.cast("reactive-plating", [s.ref]);
    expect(s.clock.activeStatusEffects.some((a) => a.shieldRemaining)).toBe(true);
    resolveRound(s.combat, s.ctx);
    expect(s.clock.form?.overlay).toBeUndefined();
    expect(s.clock.activeStatusEffects.some((a) => a.shieldRemaining)).toBe(false);
  });

  test("an old save unlocks plating and respects an existing Riveted Line cooldown", () => {
    const game = new Game(46, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.level = 40;
    clock.unlockedSkillIds = clock.unlockedSkillIds.filter((id) => id !== "reactive-plating");
    clock.cooldownsRemaining["riveted-line"] = 2;
    const save: SaveFile = { ...JSON.parse(saveBody(game)), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: 40, partyClassIds: game.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
    const loaded = gameFromSave(save, "slot5", 46).state.party[0]!;
    loaded.mp = loaded.maxMp;
    wearOverlay(loaded, "brass-shell", 3, []);
    const plating = skillEntries(loaded).find((skill) => skill.id === "reactive-plating")!;
    expect(checkSkillUsable(loaded, plating)).not.toBeNull();
    loaded.cooldownsRemaining["riveted-line"] = 0;
    expect(checkSkillUsable(loaded, plating)).toBeNull();
  });
});

describe("Walking Engine", () => {
  test.each([true, false])("loading a queued cast preserves only valid enemy targets (legacy self = %s)", (legacy) => {
    const game = new Game(46, [CLASS_ID, "knight", "mage", "acolyte"]);
    const clock = game.state.party[0]!;
    clock.level = 50;
    const rat = spawnInto(game.ctx, "dungeon-rat");
    const room = game.state.floor.rooms.find((r) => r.type === "combat")!;
    room.monsterIds = [rat.id];
    game.state.currentRoomId = room.id;
    const combat = game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
    const actor = { kind: "character" as const, id: clock.id };
    const enemy = { kind: "monster" as const, id: rat.id };
    const ally = game.state.party[1]!;
    const other = { actor: { kind: "character" as const, id: ally.id }, source: { kind: "skill" as const, skillId: ally.unlockedSkillIds[0]! }, targets: [enemy] };
    const cast = { actor, source: { kind: "skill" as const, skillId: "walking-engine" }, targets: [legacy ? actor : enemy], upgraded: true };
    combat.queuedActions.push(other, cast);
    for (let i = 0; i < 3; i++) applyStatusEffectToActor(clock, GEAR, null, { log: [] });
    const save: SaveFile = { ...JSON.parse(saveBody(game)), meta: { id: "slot5", timestamp: 0, floorDepth: 1, partyLevel: 50, partyClassIds: game.state.party.map((c) => c.classId), playTime: 0, saveVersion: APP_VERSION } };
    const loaded = gameFromSave(save, "slot5", 46);
    expect(loaded.state.combat!.queuedActions).toEqual(legacy ? [other] : [other, cast]);
    const next = nextUiState(loaded, { kind: "room" });
    expect(next).toEqual({ kind: "pickAction", actorRef: legacy ? actor : { kind: "character", id: loaded.state.party[2]!.id } });
    const restored = loaded.state.party[0]!;
    expect(restored.mp).toBe(clock.mp);
    expect(restored.cooldownsRemaining).toEqual(clock.cooldownsRemaining);
    expect(restored.activeStatusEffects.find((a) => a.statusEffectId === GEAR)?.stacks).toBe(3);
  });

  withoutDamageRolls();

  test.each([[25, 1, 15, 50], [50, 3, 20, 60], [75, 3, 25, 70]] as const)("level %s hits each foe with the shell's attack", (level, count, base, percent) => {
    const s = scene(level, count);
    let rolls = 0;
    s.ctx.rng.chance = (chance) => chance === 0.5 ? rolls++ % 2 === 0 : chance > 0.5;
    s.fire("walking-engine");
    expect(rolls).toBe(count);
    for (const [i, m] of s.monsters.entries()) {
      expect(s.lost(m)).toBe(base + Math.round(s.clock.attack * percent / 100));
      expect(s.has(m, "burning")).toBe(i % 2 === 0);
    }
  });

  test("upgrading rank 3 fires the rank 4 blast once per foe", () => {
    const s = scene(100);
    const cost = rankTokenCost(s.clock, getSkill("walking-engine"));
    for (let i = 0; i < cost; i++) applyStatusEffectToActor(s.clock, GEAR, null, { log: [] });
    s.ctx.rng.chance = (chance) => chance > 0.5;
    s.cast("walking-engine", s.monsterRefs, { upgraded: true });
    expect(s.clock.form!.overlay!.formId).toBe("brass-shell-iiii");
    expect(s.monsters.map(s.lost)).toEqual([128, 128, 128]);
  });

  test("the shell swaps the sprite and the attack range while it lasts", () => {
    const s = scene();
    expect(activeSpriteId(s.clock)).toBeUndefined();
    expect(effectiveAttackRange(s.clock)).toBe("ranged");
    s.cast("walking-engine");
    expect(activeSpriteId(s.clock)).toBe("brass-shell");
    expect(effectiveAttackRange(s.clock)).toBe("melee");
    expect(() => spriteForForm("brass-shell")).not.toThrow();
  });

  test("the shell turns the basic attack into a piston strike", () => {
    const s = scene();
    s.cast("walking-engine");
    expect(withBasicAttackOverride(getSkill("flung-cog"), s.clock).name).toBe("Piston Strike");
  });

  test("the shell is a form over the Clockmaker's own shape, held to the end of its last round and gone with the fight", () => {
    const s = scene(25);
    const own = [s.clock.attack, s.clock.defense, s.clock.aggro];
    expect(s.clock.form).toEqual({ shape: { formId: "on-foot", statAmounts: {} } });
    s.cast("walking-engine");
    const { attack, defense, aggro } = getForm("brass-shell").statPercent;
    expect([s.clock.attack, s.clock.defense, s.clock.aggro]).toEqual([attack, defense, aggro].map((percent, i) => Math.round((own[i]! * percent) / 100)));
    const turns = getEffectiveSkill(getSkill("walking-engine"), 25).effects![0]!.durationTurns!;
    for (let round = 1; round < turns; round++) {
      expect(s.clock.form!.overlay!.turnsRemaining).toBe(turns - round);
      resolveRound(s.combat, s.ctx);
    }
    expect(s.clock.form!.overlay).toBeUndefined();
    expect([s.clock.attack, s.clock.defense, s.clock.aggro]).toEqual(own);
    wearOverlay(s.clock, "brass-shell", 3, []);
    clearCombatResources(s.ctx);
    expect(s.clock.form).toBeUndefined();
  });

  test("the shell pulls its share of every monster's targeting", () => {
    const s = scene();
    const pool = s.ctx.party;
    const chance = () => targetingWeight(s.monsters[0]!, pool)(s.clock) / pool.reduce((sum, c) => sum + targetingWeight(s.monsters[0]!, pool)(c), 0);
    wearOverlay(s.clock, "brass-shell", 3, []);
    const pulled = chance();
    const form = getForm("brass-shell");
    const pull = form.targetPull;
    form.targetPull = 0;
    const unpulled = chance();
    form.targetPull = pull;
    expect(pulled).toBeCloseTo(pull + (1 - pull) * unpulled, 5);
  });
});

describe("Midnight Salvo", () => {
  withoutDamageRolls();

  test("the rocket sets off a placed bomb, mine and bot", () => {
    const s = scene();
    s.combat.rolledSummonCasts = { [s.clock.id]: "skitterer" };
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "limpet", durationTurns: 3 }, s.clock, s.monsters[0]!, { log: [] });
    s.fire("underfoot-mines");
    s.fire("key-wound-automaton");
    expect(s.has(s.monsters[0]!, "limpet")).toBe(true);
    expect((s.combat.field ?? []).map((m) => m.statusEffectId)).toEqual(["underfoot-mine-iii"]);
    expect(s.ctx.summons.filter((b) => b.ownerId === s.clock.id && b.hp > 0)).toHaveLength(1);

    s.fire("midnight-salvo");

    for (const m of s.monsters) expect(s.has(m, "limpet")).toBe(false);
    expect(s.combat.field).toEqual([]);
    expect(s.ctx.summons.filter((b) => b.ownerId === s.clock.id && b.hp > 0)).toHaveLength(0);
    expect(s.combat.log.some((l) => l.text.includes("goes off"))).toBe(true);
    expect(s.combat.log.some((l) => l.text.includes("detonates as it fades"))).toBe(true);
    for (const m of s.monsters) expect(s.lost(m)).toBeGreaterThan(0);
  });

  test("with nothing out the rocket still lands", () => {
    const s = scene();
    s.fire("midnight-salvo");
    for (const m of s.monsters) expect(s.lost(m)).toBeGreaterThan(0);
  });
});

describe("updated Clockmaker automata", () => {
  test("the requested Cog and Anvil stats and traits are declared", () => {
    const cog = getSummonCast("cog-brawler");
    const anvil = getSummonCast("anvil");
    expect(cog.stat.attack).toMatchObject({ base: 15, percent: [75, 100, 120, 135] });
    expect(anvil.stat.maxHp).toMatchObject({ base: 30, percent: [90, 105, 120, 130] });
    expect(anvil.aggro).toBe(20);
  });

  test("a mine volley transfers its primary hit after the first target dies", () => {
    const s = scene(5, 3);
    s.fire("underfoot-mines");
    s.fire("underfoot-mines");
    s.monsters[0]!.hp = 1;
    detonateMine(s.clock.id, s.monsters[0], s.combat, s.ctx, s.combat.log);
    const remaining = [s.lost(s.monsters[1]!), s.lost(s.monsters[2]!)];
    expect(s.monsters[0]!.hp).toBe(0);
    expect(Math.max(...remaining)).toBeGreaterThan(Math.min(...remaining));
  });

  test.each([[0, 0, false], [0.5, 0.5, false], [0.5, 0.49, true], [1, 0.99, true]] as const)("Ember Mine chance %s with roll %s", (chance, roll, explodes) => {
    const s = scene(50, 1);
    const trigger = getStatusEffect("ember-mine").stepTrigger!;
    const original = trigger.chance;
    const mine = { statusEffectId: "ember-mine", sourceId: s.clock.id, sourceOffense: 100, turnsRemaining: 3 };
    s.combat.field = [mine, { ...mine }];
    const monster = s.monsters[0]!;
    let rolls = 0;
    s.ctx.rng.chance = (p) => { rolls++; return roll < p; };
    try {
      trigger.chance = chance;
      rollMineStep(monster, s.combat, s.ctx, s.combat.log, false);
      expect(rolls).toBe(chance === 0.5 ? 1 : 0);
      expect(s.combat.field).toHaveLength(explodes ? 1 : 2);
      expect(s.lost(monster) > 0).toBe(explodes);
      expect(s.has(monster, "burning")).toBe(explodes);
    } finally {
      trigger.chance = original;
    }
  });

  test("Skitterer rockets lay four mines that trigger one per action even after it expires", () => {
    const s = scene(50, 1);
    const skill = getEffectiveSkill(getSkill("key-wound-automaton"), s.clock.level);
    const bot = applySkillEffects(skill, s.clock, [s.clock], s.combat, s.ctx, s.combat.log, { summonCastId: "skitterer" })!;
    const archetype = getSummonArchetype("skitterer");
    const weights = archetype.actionWeights;
    try {
      archetype.actionWeights = { "ember-rocket": 1 };
      runSummonTurn({ kind: "summon", id: bot.id }, s.combat, s.ctx);
      const mines = () => (s.combat.field ?? []).filter((m) => m.statusEffectId === "ember-mine");
      expect(mines()).toHaveLength(4);
      expect(mines().every((m) => m.sourceOffense === bot.attack)).toBe(true);
      bot.hp = 0;
      rollMineStep(s.monsters[0]!, s.combat, s.ctx, s.combat.log, false);
      expect(mines()).toHaveLength(3);
      expect(s.monsters[0]!.activeStatusEffects.some((status) => status.statusEffectId === "burning")).toBe(true);
    } finally {
      archetype.actionWeights = weights;
    }
  });

  test("Cog locks the lowest HP enemy, then switches when it dies", () => {
    const s = scene(50, 3);
    s.monsters[1]!.hp = 90000;
    s.monsters[2]!.hp = 95000;
    const skill = getEffectiveSkill(getSkill("key-wound-automaton"), s.clock.level);
    const bot = applySkillEffects(skill, s.clock, [s.clock], s.combat, s.ctx, s.combat.log, { summonCastId: "cog-brawler" })!;
    expect(bot.lockedTargetId).toBe(s.monsters[1]!.id);
    s.monsters[1]!.hp = 0;
    runSummonTurn({ kind: "summon", id: bot.id }, s.combat, s.ctx);
    expect(bot.lockedTargetId).toBe(s.monsters[2]!.id);
  });
});

test("Anvil pulls its share of monster targeting on top of its aggro", () => {
  const s = scene(50, 1);
  const skill = getEffectiveSkill(getSkill("key-wound-automaton"), s.clock.level);
  const bot = applySkillEffects(skill, s.clock, [s.clock], s.combat, s.ctx, s.combat.log, { summonCastId: "anvil" })!;
  const archetype = getSummonArchetype("anvil");
  const pull = archetype.targetPull;
  try {
    archetype.targetPull = 0;
    const before = targetingWeight(s.monsters[0]!, [s.clock, bot])(bot);
    archetype.targetPull = pull;
    const after = targetingWeight(s.monsters[0]!, [s.clock, bot])(bot);
    expect(after).toBeCloseTo(0.15 + before * 0.85);
  } finally {
    archetype.targetPull = pull;
  }
});
