import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { ABILITIES, formatAbilityEffect, getAbility, getAbilityAtLevel, MAX_ABILITY_LEVEL, unlockEffects } from "../src/data/abilities";
import { characterBaseStats } from "../src/engine/party";
import { BALANCE } from "../src/data/balanceConfig";
import { CLASSES, getClass, getEffectiveSkill } from "../src/data/classes";
import { MAX_LEVEL } from "../src/data/levelGrowth";
import { getSummonArchetype } from "../src/data/summons";
import { basicAttackRelease, counterLimit, shownCounter } from "../src/engine/abilityCounters";
import { freeCastOutput } from "../src/engine/abilityFight";
import { App } from "../src/ui/app";
import { isRepeatable, releaseBlast, repeatAction, repeatDue } from "../src/engine/abilityStrikes";
import type { ArtifactRoundHooks } from "../src/engine/combat";
import { queueAction, queueCommand } from "../src/engine/combatQueue";
import { runCharacterTurn } from "../src/engine/combatTurns";
import { Game } from "../src/engine/game";
import { renderMain } from "../src/ui/screens/combat";
import { getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { strikeAll, strikeWith, type AbilityHit } from "../src/engine/abilityStrikes";
import { isCombatOver, resolveRound, startCombat } from "../src/engine/combat";
import { queueItemAction } from "../src/engine/combatQueue";
import { applyStatusEffectToActor, mitigatedOffense } from "../src/engine/resolver";
import { raceMultiplierFor } from "../src/engine/damageMath";
import { gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { t } from "../src/data/strings";
import { ITEMS } from "../src/data/items";
import type { AbilityEffect, Character, CombatantRef, Id, Monster, SkillDefinition } from "../src/types";
import { arena, HAMMER } from "./epicArena";
import { artifactFixtures, makeCtx, pinCombatBalance, sk, spawnInto, withAbility, withFixture, withoutDamageRolls } from "./helpers";

withoutDamageRolls();

const HIT: AbilityHit = { percent: 50, animation: null, name: "Made Blow" };
const PLENTY = 1_000_000;
const NO_POWER = { outputPercent: 0, directDamagePercent: 0, statusTurns: 0 };

function setUp(classId: Id = "knight") {
  const { ctx } = makeCtx();
  ctx.monsters.length = 0;
  const foe = spawnInto(ctx, "goblin");
  foe.maxHp = foe.hp = PLENTY;
  foe.defense = 0;
  const hero = ctx.party.find((c) => c.classId === classId)!;
  hero.hp = hero.maxHp = 10_000;
  hero.attack = 200;
  hero.magicPower = 100;
  const combat = startCombat("r1", [foe.id], ctx, false);
  const another = (): Monster => {
    const extra = spawnInto(ctx, "goblin");
    extra.maxHp = extra.hp = PLENTY;
    extra.defense = 0;
    combat.combatants.push({ ref: { kind: "monster", id: extra.id }, speed: extra.speed });
    return extra;
  };
  return { ctx, combat, hero, foe, another };
}

const strike = (f: ReturnType<typeof setUp>, hit: AbilityHit = HIT, target = f.foe): number => {
  const before = target.hp;
  strikeWith(f.hero, target, hit, f.combat, f.ctx);
  return before - target.hp;
};

function carrying(f: ReturnType<typeof setUp>, effects: AbilityEffect[], body: () => void): void {
  withAbility(effects, (id) => {
    f.hero.equippedAbilityId = id;
    body();
  });
}

describe("a hit an ability deals", () => {
  test("takes the higher offense", () => {
    const physical = setUp();
    physical.foe.defense = 40;
    expect(strike(physical)).toBe(Math.round(mitigatedOffense(100, 40)));

    const magic = setUp("mage");
    magic.hero.attack = 60;
    magic.hero.magicPower = 300;
    magic.foe.defense = 40;
    STATUS_EFFECTS.push({ id: "made-weak", name: "Made Weak", description: "x", perTurnEffects: [], weakPercent: { magic: 50 } });
    try {
      applyStatusEffectToActor(magic.foe, "made-weak", 3, { log: [] });
      expect(raceMultiplierFor(magic.foe, "magic")).toBeGreaterThan(raceMultiplierFor(magic.foe, "physical"));
      expect(strike(magic)).toBe(Math.round(mitigatedOffense(150, 40) * raceMultiplierFor(magic.foe, "magic")));
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(getStatusEffect("made-weak")), 1);
    }
  });

  test("meets the defense of the floor it is dealt on", () => {
    const f = setUp();
    f.foe.defense = 40;
    f.ctx.floorDepth = 60;
    const deep = Math.round(mitigatedOffense(100, 40, 60));
    expect(deep).not.toBe(Math.round(mitigatedOffense(100, 40)));
    expect(strike(f)).toBe(deep);
  });

  test("adds its flat part and takes the output it is given", () => {
    expect(strike(setUp(), { ...HIT, flat: 30 })).toBe(130);
    expect(strike(setUp(), { ...HIT, flat: 30, outputPercent: 20 })).toBe(156);
  });

  test("sets off nothing", () => {
    const f = setUp();
    f.foe.speed = 10_000;
    f.ctx.rng.next = () => 0;
    f.ctx.rng.chance = () => {
      throw new Error("rolled");
    };
    applyStatusEffectToActor(f.foe, "riposte", 3, { log: [] });
    applyStatusEffectToActor(f.foe, "deep-wound", 3, { log: [] });
    applyStatusEffectToActor(f.foe, "asleep", 3, { log: [] });
    carrying(f, [{ kind: "lifesteal", percent: 50 }, { kind: "statusOnStrike", statusEffectId: "chipped-guard", durationTurns: 2, percent: 100 }, { kind: "counter", counter: "strikes", on: "skillUsed", amount: 1, limit: 2 }, { kind: "counterDamage", counter: "strikes", percent: 10 }, { kind: "countedStrike", percent: 10 }], () => {
      // Its rule restores MP when a basic attack hits.
      f.hero.equippedArtifacts = artifactFixtures("ring-of-focus");
      f.hero.hp = 500;
      f.hero.mp = 0;
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 1, counters: { strikes: 1 } } };
      const held = structuredClone([f.foe.activeStatusEffects, f.combat.abilityFight]);
      const from = f.combat.log.length;
      expect(strike(f)).toBe(100);
      expect([f.hero.hp, f.hero.mp]).toEqual([500, 0]);
      expect([f.foe.activeStatusEffects, f.combat.abilityFight]).toEqual(held);
      expect(f.combat.log.slice(from).map((entry) => entry.text)).toEqual([
        t("resolver.damageWithSkill", { target: f.foe.name, amount: 100, source: f.hero.name, skill: HIT.name }),
      ]);
    });
  });

  describe("when every roll would be a critical hit", () => {
    pinCombatBalance({ baseCritChancePercent: 100 });

    test("is not one", () => {
      const f = setUp();
      f.ctx.rng.next = () => 0;
      expect(strike(f)).toBe(100);
    });
  });

  test("takes no direct damage bonus, and does take a damage-taken status", () => {
    const f = setUp();
    carrying(f, [{ kind: "directDamage", percent: 50 }], () => {
      applyStatusEffectToActor(f.foe, "singled-out", 3, { log: [] });
      const taken = getStatusEffect("singled-out").damageTakenPercent!;
      expect(strike(f)).toBe(Math.round(100 * (1 + taken / 100)));
    });
  });

  test("a kill is the hero's", () => {
    const f = setUp();
    const deaths: unknown[] = [];
    f.ctx.recordArtifactDeathSource = (...args) => void deaths.push(args);
    carrying(f, [{ kind: "healOnKill", amount: 50 }], () => {
      f.hero.hp = 500;
      f.foe.hp = 10;
      expect(strike(f)).toBe(10);
      expect(f.hero.hp).toBe(550);
      expect(deaths).toEqual([[f.foe.id, "direct"]]);
    });
  });

  test("a hit that empties a bar leaves the next one full", () => {
    const f = setUp();
    f.foe.archetypeId = "fixture-boss";
    f.foe.tier = "boss";
    withFixture([], { bars: [{ hpMultiplier: 1 }, { hpMultiplier: 2 }] }, () => {
      f.foe.barBaseHp = 1000;
      f.foe.maxHp = 1000;
      f.foe.hp = 40;
      const bar = f.foe.barIndex ?? 0;
      strike(f);
      expect([f.foe.barIndex, f.foe.hp]).toEqual([bar + 1, 2000]);
    });
  });

  test("striking all skips an enemy that cannot be targeted", () => {
    const f = setUp();
    const hidden = f.another();
    const open = f.another();
    applyStatusEffectToActor(hidden, "airborne", 2, { log: [] });
    strikeAll(f.hero, HIT, f.combat, f.ctx);
    expect([f.foe.hp, hidden.hp, open.hp]).toEqual([PLENTY - 100, PLENTY, PLENTY - 100]);
  });

  test("the last enemy falling to it ends the fight once", () => {
    const f = setUp();
    const other = f.another();
    f.foe.hp = other.hp = 10;
    const item = ITEMS[0]!.id;
    f.ctx.inventory[item] = 1;
    expect(queueItemAction(f.combat, { kind: "character", id: f.hero.id }, item, [{ kind: "character", id: f.hero.id }], f.ctx)).toBeNull();
    expect(f.ctx.inventory[item]).toBe(0);
    strikeAll(f.hero, HIT, f.combat, f.ctx);
    expect(isCombatOver(f.combat, f.ctx)).toBe(true);
    resolveRound(f.combat, f.ctx);
    expect(f.combat.outcome).toBe("victory");
    expect(f.combat.log.filter((entry) => entry.text === t("combat.roomCleared")).length).toBe(1);
    expect(f.ctx.inventory[item]).toBe(1);
  });
});

describe("Quickened Pulse", () => {
  const PULSE = (every = 2, percent = 50): AbilityEffect[] => [{ kind: "repeatAction", every, percent }];

  function pulse(classId: Id, effects: AbilityEffect[], body: (f: ReturnType<typeof setUp> & ReturnType<typeof turns>) => void): void {
    const f = setUp(classId);
    for (const member of f.ctx.party) {
      member.level = MAX_LEVEL;
      member.unlockedSkillIds = getClass(member.classId).skills.map((skill) => skill.id);
      member.mp = member.maxMp = 10_000;
      member.hp = member.maxHp = 10_000;
    }
    f.ctx.rng.next = () => 0.5;
    f.ctx.rng.chance = () => false;
    carrying(f, effects, () => body({ ...f, ...turns(f) }));
  }

  function turns(f: ReturnType<typeof setUp>) {
    const ref: CombatantRef = { kind: "character", id: f.hero.id };
    const at = (actor: Character | Monster): CombatantRef => ({ kind: "maxMp" in actor ? "character" : "monster", id: actor.id });
    const skill = (slot: number) => getClass(f.hero.classId).skills.find((s) => s.slot === slot)!;
    const named = (name: string) => getClass(f.hero.classId).skills.find((s) => s.name === name)!;
    /** One turn of the hero's, with every cooldown of the turns before it over. */
    const turn = (skillId: Id, targets: (Character | Monster)[] = [f.foe], hooks?: ArtifactRoundHooks) => {
      f.combat.queuedActions = [];
      f.hero.cooldownsRemaining = {};
      expect(queueAction(f.combat, ref, skillId, targets.map(at), f.ctx)).toBeNull();
      runCharacterTurn(ref, f.combat, f.ctx, hooks);
    };
    /** How much `target` lost to one turn. */
    const lost = (skillId: Id, target: Monster = f.foe) => {
      const before = target.hp;
      turn(skillId, [target]);
      return before - target.hp;
    };
    const moved = () => f.combat.log.filter((entry) => entry.text.startsWith(t("combat.repeat", { actor: f.hero.name, skill: "" }).slice(0, -1))).length;
    return { ref, turn, lost, skill, named, moved };
  }

  const twice = (first: number, total: number, percent = 50) => expect(Math.abs(total - first * (1 + percent / 100))).toBeLessThanOrEqual(1);

  test("every nth action happens twice", () => {
    pulse("knight", PULSE(3), (f) => {
      const basic = f.skill(0).id;
      const one = f.lost(basic);
      expect(f.lost(basic)).toBe(one);
      twice(one, f.lost(basic));
      expect(f.lost(basic)).toBe(one);
      expect(f.moved()).toBe(1);
    });
  });

  test("a lost turn and an item do not count", () => {
    pulse("knight", PULSE(), (f) => {
      const basic = f.skill(0).id;
      const one = f.lost(basic);
      applyStatusEffectToActor(f.hero, "stunned", 1, { log: [] });
      expect(f.lost(basic)).toBe(0);
      f.hero.activeStatusEffects = [];
      const item = ITEMS[0]!.id;
      f.ctx.inventory[item] = 1;
      f.combat.queuedActions = [];
      expect(queueItemAction(f.combat, f.ref, item, [f.ref], f.ctx)).toBeNull();
      runCharacterTurn(f.ref, f.combat, f.ctx);
      expect(f.moved()).toBe(0);
      twice(one, f.lost(basic));
    });
  });

  test("a heal and a buff count and happen twice, a shield at the declared share", () => {
    pulse("acolyte", PULSE(1), (f) => {
      const heal = f.named("Heal");
      const ally = f.ctx.party.find((c) => c.classId === "knight")!;
      ally.hp = 1;
      f.hero.equippedAbilityId = undefined;
      f.turn(heal.id, [ally]);
      const one = ally.hp - 1;
      ally.hp = 1;
      f.hero.equippedAbilityId = ABILITIES.at(-1)!.id;
      f.turn(heal.id, [ally]);
      twice(one, ally.hp - 1);
    });
    pulse("clockmaker", PULSE(1), (f) => {
      const plating = getEffectiveSkill(f.named("Reactive Plating"), MAX_LEVEL);
      const held = () => f.hero.activeStatusEffects.find((s) => s.shieldRemaining !== undefined)!.shieldRemaining!;
      const cast = (percent: number) => repeatAction(f.hero, { skill: plating, targets: [f.hero], percent, power: NO_POWER, line: "" }, f.combat, f.ctx);
      cast(100);
      const full = held();
      f.hero.activeStatusEffects = [];
      cast(50);
      expect(Math.abs(held() - full / 2)).toBeLessThanOrEqual(1);
    });
  });

  test("the second one is free: MP, HP, uses and cooldown are charged once", () => {
    pulse("warlock", PULSE(1), (f) => {
      const pact = getEffectiveSkill(f.named("Blood Pact"), MAX_LEVEL);
      const ally = f.ctx.party.find((c) => c.classId === "knight")!;
      ally.mp = 0;
      f.turn(pact.id, [ally]);
      expect(f.moved()).toBe(1);
      expect(f.hero.mp).toBe(f.hero.maxMp - pact.mpCost);
      const paid = f.ctx.party.find((c) => c.classId === "warlock")!;
      const hpOnce = paid.maxHp - paid.hp;
      paid.hp = paid.maxHp;
      f.hero.equippedAbilityId = undefined;
      f.turn(pact.id, [ally]);
      expect(paid.maxHp - paid.hp).toBe(hpOnce);
    });
    pulse("knight", PULSE(1), (f) => {
      const ultimate = getEffectiveSkill(f.named("Sword Judgment"), MAX_LEVEL);
      f.turn(ultimate.id);
      expect(f.moved()).toBe(1);
      expect(f.hero.cooldownsRemaining[ultimate.id]).toBe(ultimate.cooldownTurns!);
      expect(f.hero.mp).toBe(f.hero.maxMp - ultimate.mpCost);
    });
  });

  test("it rolls its own critical hit and takes the output of the first", () => {
    pulse("knight", [...PULSE(1), { kind: "output", percent: 40 }], (f) => {
      const basic = f.skill(0).id;
      f.hero.equippedAbilityId = undefined;
      const plain = f.lost(basic);
      f.hero.equippedAbilityId = ABILITIES.at(-1)!.id;
      expect(Math.abs(f.lost(basic) - plain * 1.4 * 1.5)).toBeLessThanOrEqual(2);
      // The first cast's roll misses the critical, the second one's takes it.
      const edged = sk("made-edged", { effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0, critChance: 0.5 }] }) as SkillDefinition;
      const rolls = [false, true];
      f.ctx.rng.chance = (chance) => chance === 0.5 && rolls.shift()!;
      const before = f.foe.hp;
      for (let cast = 0; cast < 2; cast++) repeatAction(f.hero, { skill: edged, targets: [f.foe], percent: 50, power: NO_POWER, line: "" }, f.combat, f.ctx);
      expect(rolls).toEqual([]);
      expect(before - f.foe.hp).toBe(50 + (50 * BALANCE.combat.defaultCritMultiplierPercent) / 100);
    });
  });

  test("a stun is not repeated, a slow is", () => {
    pulse("knight", PULSE(), (f) => {
      const both = sk("made-both", { effects: [{ kind: "applyStatusEffect", statusEffectId: "stunned", durationTurns: 1 }, { kind: "applyStatusEffect", statusEffectId: "slowed", durationTurns: 2 }] }) as SkillDefinition;
      repeatAction(f.hero, { skill: both, targets: [f.foe], percent: 50, power: NO_POWER, line: "" }, f.combat, f.ctx);
      expect(f.foe.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["slowed"]);
    });
  });

  test("one that cannot be repeated is followed by a basic attack", () => {
    const once = ["summon", "commandSummons", "shiftForm", "overlayForm", "throwDice", "placeFieldStatus", "detonateDevices"];
    let found = 0;
    for (const cls of CLASSES) {
      for (const base of cls.skills) {
        const skill = getEffectiveSkill(base, MAX_LEVEL);
        const statuses = (skill.effects ?? []).flatMap((e) => (e.statusEffectId ? [getStatusEffect(e.statusEffectId)] : []));
        const expected = !(skill.effects ?? []).some((e) => once.includes(e.kind))
          && !statuses.some((s) => s.channelSkillId || s.detonation || s.stepTrigger || s.triggersOverwatch || s.standsForOne);
        expect(isRepeatable(skill), skill.id).toBe(expected);
        if (!expected) found++;
      }
    }
    expect(found).toBeGreaterThan(8);
    const repeats = (classId: Id, name: string) => isRepeatable(getEffectiveSkill(getClass(classId).skills.find((s) => s.name === name)!, MAX_LEVEL));
    expect([repeats("knight", "Sword Judgment"), repeats("acolyte", "Heal"), repeats("mage", "Frost Lance"), repeats("archer", "Aimed Shot")]).toEqual([true, true, true, true]);
    expect([repeats("summoner", "Summon Goblin"), repeats("summoner", "Command"), repeats("clockmaker", "Underfoot Mines"), repeats("clockmaker", "Midnight Salvo"), repeats("druid", "Change of Skin"), repeats("archer", "Overwatch")]).toEqual([false, false, false, false, false, false]);
    pulse("archer", PULSE(1), (f) => {
      const basic = f.skill(0);
      f.hero.equippedAbilityId = undefined;
      const one = f.lost(basic.id);
      f.hero.equippedAbilityId = ABILITIES.at(-1)!.id;
      const before = f.foe.hp;
      f.turn(f.named("Overwatch").id, [f.hero]);
      expect(Math.abs(before - f.foe.hp - one / 2)).toBeLessThanOrEqual(1);
      expect(f.combat.log.some((entry) => entry.text === t("combat.repeat", { actor: f.hero.name, skill: basic.name }))).toBe(true);
    });
  });

  test("a Bard's second one keeps the Fervor strength of the first", () => {
    pulse("bard", PULSE(1), (f) => {
      f.hero.magicPower = 10_000;
      const cast = (abilityId: Character["equippedAbilityId"], name: string) => {
        f.hero.equippedAbilityId = abilityId;
        f.combat.partyResource!.value = 20;
        f.foe.activeStatusEffects = [];
        const before = f.foe.hp;
        f.turn(f.named(name).id);
        return { lost: before - f.foe.hp, potencies: f.foe.activeStatusEffects.map((s) => s.potencyPercent) };
      };
      const equipped = f.hero.equippedAbilityId;
      const one = cast(undefined, "Last Encore");
      twice(one.lost, cast(equipped, "Last Encore").lost);
      const reel = cast(undefined, "Reel of Stamping Boots");
      const again = cast(equipped, "Reel of Stamping Boots");
      expect(reel.potencies.length).toBeGreaterThan(0);
      expect(reel.potencies[0]).toBeGreaterThan(100);
      expect(again.potencies).toEqual(reel.potencies);
    });
  });

  test("a stack from the second one never completes a status that costs a turn", () => {
    pulse("mage", PULSE(1), (f) => {
      const lance = f.named("Frost Lance").id;
      const chilled = getStatusEffect("chilled");
      const stacks = () => f.foe.activeStatusEffects.filter((s) => s.statusEffectId === "chilled" || s.statusEffectId === chilled.onMaxStacks!.statusEffectId).map((s) => [s.statusEffectId, s.stacks]);
      f.turn(lance);
      expect(f.moved()).toBe(1);
      expect(stacks()).toEqual([["chilled", chilled.maxStacks! - 1]]);
      // The first one's own stack still completes it.
      f.turn(lance);
      expect(f.foe.activeStatusEffects.map((s) => s.statusEffectId)).toContain(chilled.onMaxStacks!.statusEffectId);
    });
  });

  test("a second one with nobody left to target leaves the cooldown running", () => {
    pulse("mage", [...PULSE(1), { kind: "repeatKeepsReady" }], (f) => {
      const lance = f.named("Frost Lance");
      applyStatusEffectToActor(f.another(), "airborne", 2, { log: [] });
      f.foe.hp = 1;
      f.turn(lance.id);
      expect(f.moved()).toBe(0);
      expect(f.hero.cooldownsRemaining[lance.id]).toBe(lance.cooldownTurns!);
    });
  });

  test("the second one comes after what follows the first, and before a new summon's turn", () => {
    pulse("knight", [...PULSE(1), { kind: "spread", percent: 50, durationTurns: 1 }], (f) => {
      const other = f.another();
      other.name = "Made Bystander";
      const from = f.combat.log.length;
      f.turn(f.skill(0).id);
      const texts = f.combat.log.slice(from).map((entry) => entry.text);
      const carried = texts.findIndex((text) => text.includes(other.name));
      expect(carried).toBeGreaterThanOrEqual(0);
      expect(carried).toBeLessThan(texts.indexOf(t("combat.repeat", { actor: f.hero.name, skill: f.skill(0).name })));
    });
    pulse("summoner", PULSE(1), (f) => {
      const from = f.combat.log.length;
      f.turn(f.named("Summon Goblin").id);
      const minion = f.ctx.summons[0]!;
      const texts = f.combat.log.slice(from).map((entry) => entry.text);
      const repeated = texts.indexOf(t("combat.repeat", { actor: f.hero.name, skill: f.skill(0).name }));
      const firstTurn = texts.findIndex((text, index) => index > 0 && text.startsWith(minion.name));
      expect(repeated).toBeGreaterThanOrEqual(0);
      expect(firstTurn).toBeGreaterThan(repeated);
    });
  });

  test("a caster felled by the first one does nothing more", () => {
    pulse("knight", PULSE(1), (f) => {
      applyStatusEffectToActor(f.foe, "riposte", 3, { log: [] });
      f.hero.hp = 1;
      f.turn(f.skill(0).id);
      expect(f.hero.hp).toBeLessThanOrEqual(0);
      expect(f.moved()).toBe(0);
    });
  });

  test("a Command counts, and a basic attack follows it", () => {
    pulse("summoner", PULSE(), (f) => {
      f.turn(f.named("Summon Golem").id);
      const minion = f.ctx.summons[0]!;
      f.combat.queuedActions = [];
      const summonSkillId = Object.keys(getSummonArchetype(minion.archetypeId).actionWeights!).find((id) => id !== "basicAttack")!;
      expect(queueCommand(f.combat, f.ref, f.named("Command").id, { summonId: minion.id, skillId: summonSkillId }, [{ kind: "monster", id: f.foe.id }], f.ctx)).toBeNull();
      runCharacterTurn(f.ref, f.combat, f.ctx);
      expect(f.combat.log.some((entry) => entry.text === t("combat.repeat", { actor: f.hero.name, skill: f.skill(0).name }))).toBe(true);
    });
  });

  test("its target fell: a random living enemy", () => {
    pulse("knight", PULSE(1), (f) => {
      const other = f.another();
      f.foe.hp = 1;
      f.turn(f.skill(0).id);
      expect(other.hp).toBeLessThan(PLENTY);
    });
  });

  test("the healed ally died or no enemy can be targeted: skipped in silence", () => {
    pulse("acolyte", PULSE(1), (f) => {
      const ally = f.ctx.party.find((c) => c.classId === "knight")!;
      ally.isAlive = false;
      ally.hp = 0;
      const from = f.combat.log.length;
      repeatAction(f.hero, { skill: getEffectiveSkill(f.named("Heal"), MAX_LEVEL), targets: [ally], percent: 50, power: NO_POWER, line: "again" }, f.combat, f.ctx);
      f.another();
      applyStatusEffectToActor(f.ctx.monsters[1]!, "airborne", 2, { log: [] });
      f.foe.hp = 0;
      repeatAction(f.hero, { skill: f.skill(0), targets: [f.foe], percent: 50, power: NO_POWER, line: "again" }, f.combat, f.ctx);
      expect(f.combat.log.slice(from).map((entry) => entry.text).filter((text) => text !== t("resolver.statusImmune"))).toEqual([]);
    });
  });

  test("a repeat that kills the last enemy ends the fight cleanly", () => {
    pulse("knight", PULSE(1), (f) => {
      const basic = f.skill(0).id;
      f.hero.equippedAbilityId = undefined;
      const one = f.lost(basic);
      f.hero.equippedAbilityId = ABILITIES.at(-1)!.id;
      f.foe.hp = one + 1;
      f.turn(basic);
      expect(isCombatOver(f.combat, f.ctx)).toBe(true);
    });
  });

  test("an area skill repeats on everyone still standing", () => {
    pulse("knight", PULSE(1), (f) => {
      const other = f.another();
      f.foe.hp = 1;
      const sweep = f.named("Heavy Charge").id;
      f.turn(sweep, [f.foe, other]);
      f.hero.equippedAbilityId = undefined;
      const lost = PLENTY - other.hp;
      other.hp = PLENTY;
      f.turn(sweep, [other]);
      twice(PLENTY - other.hp, lost);
    });
  });

  test("with repeatKeepsReady the skill can be used again at once, a shared cooldown included", () => {
    pulse("clockmaker", [...PULSE(1), { kind: "repeatKeepsReady" }], (f) => {
      const plating = f.named("Riveted Line");
      f.turn(plating.id, f.ctx.party);
      expect([f.hero.cooldownsRemaining[plating.id], f.hero.cooldownsRemaining[plating.sharedCooldownWith!]]).toEqual([undefined, undefined]);
    });
    pulse("clockmaker", [...PULSE(2), { kind: "repeatKeepsReady" }], (f) => {
      const plating = f.named("Riveted Line");
      f.turn(plating.id, f.ctx.party);
      expect(f.hero.cooldownsRemaining[plating.sharedCooldownWith!]).toBe(plating.cooldownTurns);
    });
    pulse("archer", [...PULSE(1), { kind: "repeatKeepsReady" }], (f) => {
      const overwatch = f.named("Overwatch");
      f.turn(overwatch.id, [f.hero]);
      expect(f.hero.cooldownsRemaining[overwatch.id]).toBe(overwatch.cooldownTurns!);
    });
  });

  describe("the second one sets off nothing", () => {
    const again = (f: ReturnType<typeof setUp>, skill: SkillDefinition, targets: (Character | Monster)[] = [f.foe]) =>
      repeatAction(f.hero, { skill: getEffectiveSkill(skill, MAX_LEVEL), targets, percent: 50, power: NO_POWER, line: "again" }, f.combat, f.ctx);

    test("on-hit riders, lifesteal and attacker buffs", () => {
      pulse("rogue", [...PULSE(), { kind: "lifesteal", percent: 50 }, { kind: "poisonOnHit", chance: 1, statusEffectId: "poisoned", durationTurns: 2 }], (f) => {
        f.ctx.rng.chance = () => true;
        f.ctx.rng.next = () => 0;
        applyStatusEffectToActor(f.hero, "poison-coated", 3, { log: [] });
        applyStatusEffectToActor(f.foe, "breached", 3, { log: [] });
        f.hero.hp = 500;
        const drinking = sk("made-drink", { effects: [{ kind: "damage", amount: 100, lifestealPercent: 50 }] }) as SkillDefinition;
        const statuses = () => [f.hero.activeStatusEffects.map((s) => s.statusEffectId), f.foe.activeStatusEffects.map((s) => s.statusEffectId)];
        const before = statuses();
        again(f, drinking);
        expect(f.foe.hp).toBeLessThan(PLENTY);
        expect(statuses()).toEqual(before);
        expect(f.hero.hp).toBe(500);
      });
    });

    test("MP recovery and the storm", () => {
      pulse("viking", PULSE(), (f) => {
        const storm = f.named("Lightning Axe");
        f.turn(storm.id, [f.hero]);
        const other = f.another();
        f.hero.mp = 0;
        again(f, f.skill(0));
        expect(f.hero.mp).toBe(0);
        expect(other.hp).toBe(PLENTY);
        expect(f.foe.hp).toBeLessThan(PLENTY);
      });
    });

    test("tokens", () => {
      pulse("clockmaker", PULSE(), (f) => {
        const { statusEffectId } = getClass("clockmaker").passiveSkill.rankTokens!;
        again(f, f.skill(0));
        expect(f.hero.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)).toBeUndefined();
      });
    });

    test("Focus", () => {
      pulse("archer", PULSE(), (f) => {
        const { statusEffectId } = getClass("archer").passiveSkill.focus!;
        applyStatusEffectToActor(f.hero, statusEffectId, 99, { log: [] });
        const before = structuredClone(f.hero.activeStatusEffects);
        const lost = () => {
          const hp = f.foe.hp;
          again(f, f.named("Aimed Shot"));
          return hp - f.foe.hp;
        };
        const focused = lost();
        f.hero.activeStatusEffects = [];
        expect(lost()).toBe(focused);
        f.hero.activeStatusEffects = structuredClone(before);
        again(f, f.skill(0));
        expect(f.hero.activeStatusEffects).toEqual(before);
      });
    });

    test("echo and clone", () => {
      pulse("ninja", PULSE(), (f) => {
        f.turn(f.named("Shadow Strike").id);
        f.ctx.rng.chance = () => true;
        f.ctx.rng.next = () => 0;
        const clones = () => structuredClone(f.ctx.summons);
        const before = clones();
        const from = f.combat.log.length;
        again(f, f.named("Throwing Knives"));
        expect(clones()).toEqual(before);
        expect(f.combat.log.slice(from).filter((entry) => entry.hit && entry.hit.sourceId !== f.hero.id)).toEqual([]);
      });
    });

    test("passive follow-ups and party resource", () => {
      pulse("bard", PULSE(1), (f) => {
        f.combat.partyResource = { ownerId: f.hero.id, value: 3 };
        again(f, f.named("Hearthside Refrain"), f.ctx.party);
        expect(f.combat.partyResource.value).toBe(3);
      });
      pulse("plague-doctor", PULSE(1), (f) => {
        const vial = f.skill(0);
        again(f, vial);
        expect(f.foe.toxicity?.value ?? 0).toBe(0);
        f.foe.toxicity = { value: 1_000, idleTurns: 0 };
        again(f, vial);
        const reaction = t("combat.reaction", { target: f.foe.name, reaction: vial.toxicity!.reaction.name });
        expect(f.combat.log.some((entry) => entry.text === reaction)).toBe(false);
        expect(f.foe.toxicity.value).toBe(1_000);
      });
    });

    test("stack burst", () => {
      pulse("warlock", PULSE(), (f) => {
        const { statusEffectId, atStacks } = getClass("warlock").passiveSkill.stackBurst!;
        for (let i = 0; i < atStacks; i++) applyStatusEffectToActor(f.foe, statusEffectId, 9, { log: [] });
        again(f, f.named("Hex"));
        expect(f.combat.log.some((entry) => entry.text === t("combat.stackBurst", { actor: f.hero.name, target: f.foe.name }))).toBe(false);
        expect(f.foe.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)!.stacks).toBeGreaterThanOrEqual(atStacks);
      });
    });

    test("Artifact events and what follows a settled action", () => {
      pulse("knight", [...PULSE(1), { kind: "counter", counter: "stance", on: "skillUsed", amount: 1, limit: 9 }], (f) => {
        const calls: string[] = [];
        const hooks = new Proxy({} as Record<string, unknown>, {
          get: (_, name: string) => (name === "takeDirectDamageBonus" ? () => (calls.push(name), 0) : (...args: unknown[]) => (calls.push(name), name === "beginAction" ? {} : void args)),
        }) as unknown as ArtifactRoundHooks;
        f.turn(f.skill(1).id, [f.foe], hooks);
        expect(f.moved()).toBe(1);
        expect(calls.filter((name) => name === "beginAction").length).toBe(1);
        expect(f.combat.abilityFight?.[f.hero.id]?.counters?.stance).toBe(1);
      });
    });
  });

  const everyAt = (level: number) => getAbilityAtLevel("quickened-pulse", level).effects.flatMap((e) => (e.kind === "repeatAction" ? [e.every!] : []))[0]!;

  test("the count shows on the hero, and a level that shortens it is followed", () => {
    expect(everyAt(MAX_ABILITY_LEVEL)).toBeLessThan(everyAt(0));
    const f = setUp();
    f.hero.equippedAbilityId = "quickened-pulse";
    const show = () => shownCounter(f.hero, f.combat);
    for (const level of [0, MAX_ABILITY_LEVEL]) {
      f.hero.equippedAbilityLevel = level;
      const every = everyAt(level);
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, actionsTaken: every - 1 } };
      expect(show()).toEqual({ name: t("ui.pulse"), value: every - 1, max: every });
      expect(repeatDue(f.hero, f.combat)).toBe(true);
      f.combat.abilityFight[f.hero.id]!.actionsTaken = every;
      expect(show()!.value).toBe(0);
      expect(repeatDue(f.hero, f.combat)).toBe(false);
    }
  });

  test("the rows say what a due action will do", async () => {
    const { renderer } = await createTestRenderer({ width: 150, height: 45 });
    const game = new Game(11, ["archer", "knight", "mage", "acolyte"]);
    const hero = game.state.party[0]!;
    hero.level = MAX_LEVEL;
    hero.unlockedSkillIds = getClass("archer").skills.map((skill) => skill.id);
    hero.mp = hero.maxMp = 10_000;
    hero.equippedAbilityId = "quickened-pulse";
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat("r1", [foe.id], game.ctx, false);
    const text = () => (renderMain(game, { kind: "pickSkill", actorRef: { kind: "character", id: hero.id } }) as { chunks: { text: string }[] }).chunks.map((chunk) => chunk.text).join("");
    expect(text()).not.toContain(t("ui.releaseTwice"));
    game.state.combat.abilityFight = { [hero.id]: { damagingActions: 0, actionsTaken: everyAt(0) - 1 } };
    const due = text().split("\n  [");
    const row = (name: string) => due.find((line) => line.includes(name))!;
    expect(row("Aimed Shot")).toContain(t("ui.skillRelease", { release: t("ui.releaseTwice") }).trim());
    expect(row("Overwatch")).toContain(t("ui.releaseThenBasic"));
    renderer.destroy();
  });
});

describe("a mid-fight save", () => {
  test("keeps the action count, and refuses one below zero", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    game.currentSaveSlot = "slot1";
    const hero = game.state.party[1]!;
    game.state.combat.abilityFight = { [hero.id]: { damagingActions: 0, actionsTaken: 2 } };
    expect(saveRun(game)).not.toBeNull();
    expect(gameFromSave(loadSave("slot1"), "slot1").state.combat!.abilityFight![hero.id]!.actionsTaken).toBe(2);
    game.state.combat.abilityFight[hero.id]!.actionsTaken = -1;
    expect(isSaveStateValid(game.state)).toBe(false);
  });
});

describe("a full counter's longest row endings", () => {
  test.each(["thornhide", "reapers-instinct", "banked-fire", "arcane-font"])("%s: every class's skill list is whole at 150x45", async (id) => {
    for (const cls of CLASSES) {
      const others = CLASSES.filter((c) => c !== cls).slice(0, BALANCE.party.size - 1);
      const game = new Game(11, [cls.id, ...others.map((c) => c.id)]);
      const hero = game.state.party[0]!;
      for (const c of game.state.party) c.level = MAX_LEVEL;
      hero.unlockedSkillIds = cls.skills.map((skill) => skill.id);
      hero.mp = hero.maxMp = 10_000;
      hero.equippedAbilityId = id;
      hero.equippedAbilityLevel = MAX_ABILITY_LEVEL;
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      const counter = getAbility(id).effects.flatMap((e) => (e.kind === "counter" ? [e.counter] : []))[0]!;
      ((game.state.combat.abilityFight ??= {})[hero.id] ??= { damagingActions: 0 }).counters = { [counter]: counterLimit(hero, counter) };
      const ui = { kind: "pickSkill" as const, actorRef: { kind: "character" as const, id: hero.id } };
      const lines = (renderMain(game, ui) as { chunks: { text: string }[] }).chunks.map((c) => c.text).join("").split("\n");
      const endings = [basicAttackRelease(hero, game.state.party, game.state.combat), id === "arcane-font" ? freeCastOutput(hero) : null].filter((e) => e !== null);
      expect(endings.length, cls.id).toBeGreaterThan(0);
      const setup = await createTestRenderer({ width: 150, height: 45 });
      try {
        new App(setup.renderer, game);
        setup.mockInput.pressKey("1");
        await setup.renderOnce();
        const frame = setup.captureCharFrame();
        for (const ending of endings) expect(frame, cls.id).toContain(`· ${ending}`);
        for (const line of lines.filter((line) => line !== "")) expect(frame.replace(/[│\s]+/g, " "), cls.id).toContain(line.trim().replace(/\s+/g, " ").slice(0, 60));
        expect(frame, cls.id).not.toContain(t("ui.panelMainMoreBelow"));
      } finally {
        setup.renderer.destroy();
      }
    }
  }, 30_000);
});

const THORNS: AbilityEffect[] = [
  { kind: "reflectDamage", percent: 10 },
  { kind: "counter", counter: "thorns", on: "hitTaken", amount: 1, limit: 4 },
  { kind: "counterReflect", counter: "thorns", percent: 5 },
];
const BURST: AbilityEffect[] = [
  { kind: "counterBlast", counter: "thorns", percent: 10, reach: "all", needsFull: true, animation: null },
  { kind: "blastShield", percent: 7 },
  { kind: "blastKeeps", percent: 50 },
];

describe("Thorns", () => {
  test("a Thorn raises what the next action meets, not the one that grew it", () => {
    arena(THORNS, HAMMER(1), (f) => {
      const sent = () => {
        const before = f.foe.hp;
        f.enemyActs();
        return before - f.foe.hp;
      };
      expect(sent()).toBe(10);
      expect(f.held("thorns")).toBe(1);
      expect(sent()).toBe(15);
    });
  });

  test("one enemy action grows one Thorn, three hits and a shielded hit included", () => {
    arena(THORNS, HAMMER(3), (f) => {
      f.enemyActs();
      expect(f.held("thorns")).toBe(1);
      f.hero.artifactShields = [{ artifactInstanceId: "made-shield", amount: 100_000, repairable: false }];
      f.enemyActs();
      expect(f.held("thorns")).toBe(2);
    });
    arena(THORNS, sk("made-miss", { effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }] }) as SkillDefinition, (f) => {
      const blind = { id: "made-blind", name: "Made Blind", description: "x", perTurnEffects: [], accuracyPenaltyPercent: 100 };
      STATUS_EFFECTS.push(blind);
      try {
        applyStatusEffectToActor(f.foe, blind.id, 3, { log: [] });
        f.enemyActs();
        expect(f.hero.hp).toBe(f.hero.maxHp);
        expect(f.held("thorns")).toBe(0);
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(blind), 1);
      }
    });
  });

  test("a hit on an ally sends back half of the bearer's share, credited to the bearer", () => {
    arena([...THORNS, { kind: "reflectForAllies", percent: 50 }], HAMMER(1), (f) => {
      f.hold("thorns", 2);
      const before = f.foe.hp;
      f.enemyActs(f.ally);
      expect(before - f.foe.hp).toBe(10);
      expect(f.foe.damageTakenFrom?.[f.hero.id]).toBeGreaterThan(0);
      expect(f.foe.damageTakenFrom?.[f.ally.id]).toBeUndefined();
    });
  });

  test("the ally's own reflection applies too, and a fallen bearer sends nothing", () => {
    arena([...THORNS, { kind: "reflectForAllies", percent: 50 }], HAMMER(1), (f) => {
      withAbility([{ kind: "reflectDamage", percent: 30 }], (own) => {
        f.ally.equippedAbilityId = own;
        let before = f.foe.hp;
        f.enemyActs(f.ally);
        expect(before - f.foe.hp).toBe(30 + 5);
        f.hero.isAlive = false;
        f.hero.hp = 0;
        before = f.foe.hp;
        f.enemyActs(f.ally);
        expect(before - f.foe.hp).toBe(30);
      });
    });
  });

  test("the burst needs full Thorns and a landed basic attack, strikes every enemy, shields and keeps half", () => {
    arena([...THORNS, ...BURST], HAMMER(1), (f) => {
      const second = spawnInto(f.ctx, "goblin");
      second.maxHp = second.hp = PLENTY;
      second.defense = 0;
      f.combat.combatants.push({ ref: { kind: "monster", id: second.id }, speed: 1 });
      f.hold("thorns", 3);
      f.act();
      expect([second.hp, f.held("thorns")]).toEqual([PLENTY, 3]);
      f.hold("thorns", 4);
      f.act();
      expect(PLENTY - second.hp).toBe(Math.round((200 * 4 * 10) / 100));
      expect(f.held("thorns")).toBe(2);
      const shield = Math.round((characterBaseStats(f.hero).maxHp * 7) / 100);
      expect(f.hero.artifactShields?.map((s) => s.amount)).toEqual([shield]);
      expect(f.combat.log.map((entry) => entry.text)).toContain(t("combat.blast.thorns", { actor: f.hero.name }));
    });
  });

  test("with no enemy that can be targeted the Thorns stay", () => {
    arena([...THORNS, ...BURST], HAMMER(1), (f) => {
      f.hold("thorns", 4);
      applyStatusEffectToActor(f.foe, "airborne", 2, { log: [] });
      releaseBlast(f.hero, { targets: [f.foe], power: NO_POWER }, f.combat, f.ctx);
      expect(f.held("thorns")).toBe(4);
      expect(f.hero.artifactShields).toBeUndefined();
    });
  });

  test("reads as written", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("thornhide", level));
    const added = (level: 3 | 5) => formatAbilityEffect({ ...getAbility("thornhide"), effects: unlockEffects("thornhide", level) });
    const effect = <K extends AbilityEffect["kind"]>(level: number, kind: K) => getAbilityAtLevel("thornhide", level).effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: K }>;
    const hp = effect(0, "statBoost");
    const share = effect(0, "reflectDamage").percent;
    const thorn = effect(0, "counter");
    expect(at(0)).toBe(`+${hp.amount} max HP (at least ${hp.minPercent}%). ${share}% of each hit you take goes back to the attacker. Each enemy action that hits you grows 1 Thorn, up to ${thorn.limit}. Each Thorn sends back ${effect(0, "counterReflect").percent}% more.`);
    expect(added(3)).toBe(`Hits on allies send back ${effect(3, "reflectForAllies").percent}% of your share.`);
    expect(added(5)).toBe(`At full Thorns, a basic attack that lands bursts them: every enemy takes ${effect(5, "counterBlast").percent}% of your higher offense for each, you gain a shield of ${effect(5, "blastShield").percent}% of base max HP, and ${effect(5, "blastKeeps").percent}% of the Thorns remain.`);
  });
});

const HEAT: AbilityEffect[] = [
  { kind: "counter", counter: "heat", on: "action", amount: 1, limit: 3 },
  { kind: "counter", counter: "heat", on: "hitTaken", amount: 1 },
  { kind: "counterBlast", counter: "heat", percent: 10, reach: "all", needsFull: true, damageType: "fire", animation: null },
  { kind: "blastStatus", statusEffectId: "burning", durationTurns: 3, guardStatusEffectId: "burning", guardDurationTurns: 3 },
];
const WARMTH: AbilityEffect[] = [
  { kind: "blastCleanse", count: 1 },
  { kind: "blastAllyStatus", statusEffectId: "kindled", durationTurns: 1 },
];

const statusIds = (actor: Character | Monster) => actor.activeStatusEffects.map((s) => s.statusEffectId);

describe("Heat", () => {
  test("an action and an enemy action that hits store one each", () => {
    arena(HEAT, HAMMER(3), (f) => {
      f.act();
      expect(f.held("heat")).toBe(1);
      f.enemyActs();
      expect(f.held("heat")).toBe(2);
      f.enemyActs(f.ally);
      expect(f.held("heat")).toBe(2);
    });
  });

  test("an item and a lost turn store none", () => {
    arena(HEAT, HAMMER(1), (f) => {
      const item = ITEMS[0]!.id;
      f.ctx.inventory[item] = 1;
      f.combat.queuedActions = [];
      expect(queueItemAction(f.combat, { kind: "character", id: f.hero.id }, item, [{ kind: "character", id: f.hero.id }], f.ctx)).toBeNull();
      runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
      applyStatusEffectToActor(f.hero, "stunned", 1, { log: [] });
      f.act();
      expect(f.held("heat")).toBe(0);
    });
  });

  test("the breath strikes with what was held, then stores its own action", () => {
    arena(HEAT, HAMMER(1), (f) => {
      const second = f.another();
      f.hold("heat", 3);
      f.act();
      expect(PLENTY - second.hp).toBe((200 * 3 * 10) / 100);
      expect(f.held("heat")).toBe(1);
      expect([statusIds(f.foe), statusIds(second)]).toEqual([["burning"], ["burning"]]);
    });
  });

  test("it is fire", () => {
    arena(HEAT, HAMMER(1), (f) => {
      const dry = { id: "made-dry", name: "Made Dry", description: "x", perTurnEffects: [], damageTakenByTypePercent: { fire: 50 } };
      STATUS_EFFECTS.push(dry);
      try {
        const second = f.another();
        const third = f.another();
        applyStatusEffectToActor(third, dry.id, 3, { log: [] });
        f.hold("heat", 3);
        f.act();
        expect(PLENTY - third.hp).toBe(Math.round((PLENTY - second.hp) * 1.5));
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(dry), 1);
      }
    });
  });

  test("a longer Burning is left as it is", () => {
    arena(HEAT, HAMMER(1), (f) => {
      applyStatusEffectToActor(f.foe, "burning", 9, { log: [] });
      f.hold("heat", 3);
      f.act();
      expect(f.foe.activeStatusEffects[0]!.turnsRemaining).toBe(9);
    });
  });

  test("each ally loses one harmful status, one that costs a turn first", () => {
    arena([...HEAT, ...WARMTH], HAMMER(1), (f) => {
      applyStatusEffectToActor(f.ally, "burning", 5, { log: [] });
      applyStatusEffectToActor(f.ally, "stunned", 1, { log: [] });
      applyStatusEffectToActor(f.other, "weakened", 2, { log: [] });
      applyStatusEffectToActor(f.other, "burning", 5, { log: [] });
      applyStatusEffectToActor(f.hero, "weakened", 5, { log: [] });
      f.hold("heat", 3);
      f.act();
      expect(statusIds(f.ally)).toEqual(["burning", "kindled"]);
      expect(statusIds(f.other)).toEqual(["weakened", "kindled"]);
      expect(statusIds(f.hero)).toEqual(["weakened"]);
    });
  });

  test("Kindled lasts through the ally's next turn", () => {
    arena([...HEAT, ...WARMTH], HAMMER(1), (f) => {
      f.turn(f.ally);
      f.hold("heat", 3);
      f.act();
      expect(statusIds(f.ally)).toEqual(["kindled"]);
      f.round(f.hero);
      expect(statusIds(f.ally)).toEqual([]);
    });
  });

  test("old Burning is drained first, an enemy it fells is not struck, and the kill is the bearer's", () => {
    arena([...HEAT, { kind: "blastBurst", statusEffectId: "burning" }, { kind: "healOnKill", amount: 50 }], HAMMER(1), (f) => {
      const second = f.another();
      second.hp = 10;
      applyStatusEffectToActor(second, "burning", 3, { log: [] });
      applyStatusEffectToActor(f.foe, "burning", 9, { log: [] });
      f.hero.hp = 500;
      f.hold("heat", 3);
      f.act();
      expect(second.hp).toBe(0);
      expect(f.hero.hp).toBe(550);
      // Nine turns of the old one at once, then the new one.
      expect(PLENTY - f.foe.hp).toBeGreaterThan((200 * 3 * 10) / 100 + 9 * 3);
      expect(f.foe.activeStatusEffects.map((s) => [s.statusEffectId, s.turnsRemaining])).toEqual([["burning", 3]]);
    });
  });

  test("old Burning is drained against the defense of the floor", () => {
    const drained = (floorDepth: number) => {
      let taken = 0;
      arena([...HEAT, { kind: "blastBurst", statusEffectId: "burning" }], HAMMER(1), (f) => {
        f.foe.defense = 200;
        f.ctx.floorDepth = floorDepth;
        applyStatusEffectToActor(f.foe, "burning", 9, { log: [] });
        f.hold("heat", 3);
        f.act();
        taken = f.combat.log.find((entry) => entry.text.includes("burns off"))!.effect!.damage!;
      });
      return taken;
    };
    expect(drained(60)).toBeGreaterThan(drained(1));
  });

  test("with only an airborne enemy the Heat stays", () => {
    arena(HEAT, HAMMER(1), (f) => {
      f.hold("heat", 3);
      applyStatusEffectToActor(f.foe, "airborne", 2, { log: [] });
      releaseBlast(f.hero, { targets: [f.foe], power: NO_POWER }, f.combat, f.ctx);
      expect(f.held("heat")).toBe(3);
    });
  });

  test("reads as written", () => {
    const effect = <K extends AbilityEffect["kind"]>(level: number, kind: K) => getAbilityAtLevel("banked-fire", level).effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: K }>;
    const added = (level: 3 | 5) => formatAbilityEffect({ ...getAbility("banked-fire"), effects: unlockEffects("banked-fire", level) });
    expect(formatAbilityEffect(getAbility("banked-fire"))).toBe(
      `Each action you take and each enemy action that hits you stores 1 Heat, up to ${effect(0, "counter").limit}. At full Heat, a basic attack that lands breathes fire: every enemy takes ${effect(0, "counterBlast").percent}% of your higher offense for each and is Burning for ${effect(0, "blastStatus").durationTurns} turns.`,
    );
    expect(added(3)).toBe("The breath takes 1 harmful status off each ally and leaves them Kindled through their next turn.");
    expect(added(5)).toBe("An enemy already Burning takes everything its Burning had left at once.");
    const epic = getAbility("banked-fire");
    expect([epic.name, epic.rarity, epic.archetypeIds]).toEqual(["Banked Fire", "epic", ["dragon"]]);
  });
});
