import { describe, expect, spyOn, test } from "bun:test";
import { shownCounter } from "../src/engine/abilityCounters";
import { ownDamagePercentOn } from "../src/engine/abilityFight";
import { mitigationPercent } from "../src/engine/abilityFight";
import { packDamagePercent } from "../src/engine/abilityFight";
import { totalCooldownReduction } from "../src/engine/artifacts";
import { arena, HAMMER, type Arena } from "./epicArena";
import { formatAbilityEffect, getAbility, getAbilityAtLevel, unlockEffects, validateAbilities } from "../src/data/abilities";
import { ARTIFACTS, formatArtifactEffect, getArtifact } from "../src/data/artifacts";
import { BALANCE } from "../src/data/balanceConfig";
import { activeFormId, CLASSES, getClass, getEffectiveSkill, getSkill, skillInForm } from "../src/data/classes";
import { formatStatusEffectMechanics, getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { applySkillEffects, clearCombatResources, previewTempoCrossings, resolveRound, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { shareLifesteal } from "../src/engine/combatHits";
import { afterDeaths } from "../src/engine/combatCast";
import { applyArtifactHealOnKill, applyArtifactLifesteal } from "../src/engine/combatHooks";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { onStruckByMonster } from "../src/engine/combatHits";
import { debuffResistPercent } from "../src/engine/artifacts";
import { characterBaseStats } from "../src/engine/party";
import { noteDirectHit, runEmergencyRepairs } from "../src/engine/emergencyRepair";
import { resolveWoundGrace } from "../src/engine/protection";
import type { Actor } from "../src/engine/resolver";
import type { EngineContext } from "../src/engine/combatRefs";
import { detonateMine, detonateStatus, placeFieldStatus, rollMineStep } from "../src/engine/combatDevices";
import { expireSummonIfDone, spawnSummon } from "../src/engine/combatSummons";
import { castOwnAction, runCharacterTurn, runSummonTurn } from "../src/engine/combatTurns";
import { noteDodge, skillDiscountPercent } from "../src/engine/abilityFight";
import { strikeWith } from "../src/engine/abilityStrikes";
import { counterValue } from "../src/engine/abilityCounters";
import { castPower } from "../src/engine/abilityFight";
import { totalExpBoostPercent } from "../src/engine/artifacts";
import * as followUp from "../src/engine/abilityFollowUp";
import type { ArtifactRoundHooks } from "../src/engine/combat";
import { checkSkillUsable, queueAction } from "../src/engine/combatQueue";
import { wearShape } from "../src/engine/forms";
import { renderMain } from "../src/ui/screens/combat";
import { getSummonArchetype } from "../src/data/summons";
import { Game } from "../src/engine/game";
import { planTurn } from "../tools/random-play/team";
import { beginArtifactEvent, dispatchArtifactEvent, resolveArtifactAttack } from "../src/engine/artifactRuntime";
import { artifactShieldCapacity, type ArtifactObservation } from "../src/engine/artifactEffects";
import { COMBAT_FX } from "../src/data/combatFx";
import { getItem } from "../src/data/items";
import { t } from "../src/data/strings";
import { gameFromSave, isSaveMonstersValid, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { isHelpfulStatusEffect, missText, applyReflectedDamage, applyStatusEffectToActor, applyTransferredDamage, openWounds, burstStatuses, forecastDamage, resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import { interceptTarget } from "../src/engine/interception";
import { FINAL_BOSS_ARCHETYPE, MONSTER_SKILLS, spawnMonster } from "../src/data/monsters";
import { noteQuartersLost, QUARTERS } from "../src/engine/monsterBars";
import { applyReflectionEffects } from "../src/engine/reflection";
import { grantFragments } from "../src/engine/journal";
import { applyHitFear, applyRoundFear, resistedFearGain, roundFear } from "../src/engine/survival";
import type { ActiveStatusEffect, AbilityEffect, ArtifactEventToken, Character, CombatantRef, CombatState, Id, Monster, SkillDefinition, SkillEffect, StatusEffectDefinition, Summon } from "../src/types";
import { artifactFixtures, makeCtx, mockAll, NEUTRAL_FAITH, sk, spawnInto, withAbility, withFixture, withoutDamageRolls } from "./helpers";

withoutDamageRolls();

const HIT: SkillEffect = { kind: "damage", amount: 100, offenseMultiplierPercent: 0 };

const strike = sk("made-strike", { slot: 1, mpCost: 5, effects: [HIT] }) as SkillDefinition;
const basic = sk("made-basic", { slot: 0, effects: [HIT] }) as SkillDefinition;

function made(id: string, over: Partial<SkillDefinition>): SkillDefinition {
  return sk(id, { slot: 1, mpCost: 5, ...over }) as SkillDefinition;
}

const pulse = made("made-pulse", { target: "allEnemies", effects: [HIT] });

function madeStatus(id: string, over: Partial<StatusEffectDefinition> = {}): StatusEffectDefinition {
  return { id, name: id, description: "x", perTurnEffects: [], ...over } as StatusEffectDefinition;
}

const burn = madeStatus("made-burn", { perTurnEffects: [{ kind: "damage", amount: 100, damageType: "physical" }] });
const stackedBurn = madeStatus("made-stacked-burn", { stackable: true, maxStacks: 3, trackStackSources: true, perStackBonusPercent: 100, perTurnEffects: [{ kind: "damage", amount: 100 }] });
const might = madeStatus("made-might", { perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: 100 }] });
const ward = madeStatus("made-ward", { shield: { amount: 100, percent: 0, stat: "defense" } });
const daze = madeStatus("made-daze", { stuns: true });
const fuse = madeStatus("made-fuse", { detonation: { amount: 1, offenseMultiplierPercent: 0, splashPercent: 100, statusEffectId: burn.id, statusDurationTurns: 2 } });
const hold = madeStatus("made-hold", { channelSkillId: pulse.id });
const chant = madeStatus("made-chant", { channelSkillId: "made-song" });
const song = made("made-song", {
  target: "allEnemies",
  effects: [
    HIT,
    { kind: "heal", amount: 100, offenseMultiplierPercent: 0, target: "allAllies" },
    { kind: "applyStatusEffect", statusEffectId: might.id, durationTurns: 2, target: "allAllies", repeatsOnChannelPulse: true },
    { kind: "applyStatusEffect", statusEffectId: chant.id, durationTurns: 3, target: "self" },
  ],
});
const watch = madeStatus("made-watch", { triggersOverwatch: true, overwatchShot: { amount: 100, offenseMultiplierPercent: 0 } });
const answer = madeStatus("made-answer", { counterAttack: { amount: 100, offenseMultiplierPercent: 0, target: "attacker", maxCounters: 1 } });
const splash = madeStatus("made-splash", { onHitAoeDamage: { amount: 100, ignoreDefensePercent: 0, offenseMultiplierPercent: 0, damageType: "physical" } });
const blast = { amount: 100, offenseMultiplierPercent: 0 };
const charge = madeStatus("made-charge", { detonation: { ...blast, splashPercent: 100 } });
const trap = madeStatus("made-trap", { stepTrigger: { chance: 1, primary: blast, splashPercent: 100 } });
const mirror = madeStatus("made-mirror", { reflectDamagePercent: 100 });
const mark = madeStatus("made-mark", { stackable: true, maxStacks: 3, harmful: true });
const frenzy = madeStatus("made-frenzy", { selfHarmOnAct: { chance: 1, amount: 1, maxHpPercent: 0 } });
const exposed = madeStatus("made-exposed", { artifactDirectExposurePercent: BALANCE.artifacts.damageBonusCapPercent - 5, harmful: true });

/** Runs `body` with the made-up statuses and `skills` (given to `hero`) in the catalog. */
function withMade(hero: Character, skills: SkillDefinition[], body: () => void): void {
  const statuses = [burn, stackedBurn, might, ward, daze, fuse, hold, chant, watch, answer, splash, mark, exposed, frenzy, charge, trap, mirror];
  const classSkills = getClass(hero.classId).skills;
  STATUS_EFFECTS.push(...statuses);
  classSkills.push(...skills);
  try {
    body();
  } finally {
    for (const skill of skills) classSkills.splice(classSkills.indexOf(skill), 1);
    for (const status of statuses) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(status), 1);
  }
}

function fight(classId = "knight") {
  const { ctx } = makeCtx();
  ctx.monsters.length = 0;
  const foe = spawnInto(ctx, "goblin");
  foe.maxHp = foe.hp = 1_000_000;
  foe.defense = 0;
  const hero = ctx.party.find((c) => c.classId === classId)!;
  hero.hp = hero.maxHp = 10_000;
  const combat = startCombat("r1", [foe.id], ctx, false);
  ctx.rng.next = () => 0.5;
  ctx.rng.chance = () => false;
  const ref: CombatantRef = { kind: "character", id: hero.id };
  const lost = (body: () => void): number => {
    const before = foe.hp;
    body();
    return before - foe.hp;
  };
  /** Casts as the hero's own action and returns the damage the foe took. */
  const act = (skill: SkillDefinition, target: Monster | Character = foe): number =>
    lost(() => castOwnAction(skill, hero, [target], combat, ctx, combat.log));
  /** A queued action run through the hero's turn. */
  const turn = (source: (typeof combat.queuedActions)[number]["source"], targets: CombatantRef[]): number =>
    lost(() => {
      hero.mp = hero.maxMp = 1000;
      combat.queuedActions = [{ actor: ref, source, targets }];
      runCharacterTurn(ref, combat, ctx);
    });
  const use = (skill: SkillDefinition): number => turn({ kind: "skill", skillId: skill.id }, [{ kind: "monster", id: foe.id }]);
  return { ctx, combat, hero, foe, ref, act, turn, use, lost };
}

function carrying(effects: AbilityEffect[], body: (give: (hero: Character) => void) => void): void {
  withAbility(effects, (id: Id) => body((hero) => (hero.equippedAbilityId = id)));
}

const percentMore = (percent: number, of = 100) => Math.round((of * (100 + percent)) / 100);

const onShot = (f: ReturnType<typeof fight>) => {
  applyStatusEffectToActor(f.hero, watch.id, 3, { log: [] });
  return f.lost(() => resolveRound(f.combat, f.ctx));
};

const onCounter = (f: ReturnType<typeof fight>) => {
  applyStatusEffectToActor(f.hero, answer.id, 3, { log: [] });
  return f.lost(() => onStruckByMonster(f.hero, f.foe, f.combat, f.ctx));
};

/** A second foe, as open to hits as the first. */
function another(f: ReturnType<typeof fight>): Monster {
  const foe = spawnInto(f.ctx, "goblin");
  foe.maxHp = foe.hp = 1_000_000;
  foe.defense = 0;
  f.combat.combatants.push({ ref: { kind: "monster", id: foe.id }, speed: foe.speed });
  return foe;
}

/** Every accuracy roll fails while `body` runs. */
function blinded(f: ReturnType<typeof fight>, body: () => void): void {
  const restore = mockAll([[BALANCE.combat.accuracy, { baseHitPercent: 50, floorHitPercent: 50, certainHitGap: 1_000_000 }]]);
  f.ctx.rng.next = () => 0;
  try {
    body();
  } finally {
    f.ctx.rng.next = () => 0.5;
    restore();
  }
}

const throwing = made("made-throw", { target: "allEnemies", effects: [{ kind: "throwDice", amount: 100, offenseMultiplierPercent: 0 }] });

/** Stacks past the cap of `mark`, which strike the other foe. */
const overfill = made("made-overfill", {
  effects: [{ kind: "applyStatusEffect", statusEffectId: mark.id, durationTurns: 3, stackCount: { min: 4, max: 4 }, overflowDamage: { amount: 100, offenseMultiplierPercent: 0, maxHitsPerTarget: 1 } }],
});

describe("a counted strike", () => {
  const counted: AbilityEffect[] = [
    { kind: "countedStrike", percent: 40 },
    { kind: "countedStrike", percent: 25, every: 4 },
  ];

  test("hits harder on the first damaging action, and every 4th after it", () => {
    carrying(counted, (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [strike], () => {
        f.foe.speed = 1000;
        f.ctx.rng.next = () => 0;
        const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
        try {
          expect(f.use(strike)).toBe(0);
        } finally {
          restore();
        }
        f.ctx.rng.next = () => 0.5;
        const dealt = Array.from({ length: 9 }, () => f.use(strike));
        const fourth = percentMore(25);
        expect(dealt).toEqual([percentMore(40), 100, 100, 100, fourth, 100, 100, 100, fourth]);
      });
    });
  });

  test("counts an area skill as one action", () => {
    carrying(counted, (give) => {
      const f = fight();
      give(f.hero);
      const second = spawnInto(f.ctx, "goblin");
      second.maxHp = second.hp = 1_000_000;
      second.defense = 0;
      const sweep = made("made-sweep", { target: "allEnemies", effects: [HIT] });
      castOwnAction(sweep, f.hero, [f.foe, second], f.combat, f.ctx, f.combat.log);
      expect(f.foe.maxHp - f.foe.hp).toBe(percentMore(40));
      expect(second.maxHp - second.hp).toBe(percentMore(40));
      expect(f.combat.abilityFight![f.hero.id]!.damagingActions).toBe(1);
    });
  });

  test("leaves a channel pulse out of the count", () => {
    carrying(counted, (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [pulse], () => {
        applyStatusEffectToActor(f.hero, hold.id, 3, { log: [] });
        expect(f.lost(() => runCharacterTurn(f.ref, f.combat, f.ctx))).toBe(100);
        expect(f.combat.abilityFight).toBeUndefined();
      });
    });
  });

  test("counts an action once, whatever its echo", () => {
    carrying(counted, (give) => {
      const f = fight("ninja");
      give(f.hero);
      f.hero.level = 100;
      const passive = getClass("ninja").passiveSkill;
      const restore = mockAll([[passive, { echo: { skillIds: { 0: strike.id } } }]]);
      try {
        spawnAdditionalSummon({ kind: "summon", summonCastId: passive.cloneSummonCastId }, f.hero, f.combat, f.ctx, [], { fromPassive: true });
        withMade(f.hero, [strike], () => {
          f.use(strike);
          expect(f.combat.log.some((line) => line.text.includes(strike.name) && f.ctx.summons.some((s) => line.text.includes(s.name)))).toBe(true);
          expect(f.combat.abilityFight![f.hero.id]!.damagingActions).toBe(1);
        });
      } finally {
        restore();
      }
    });
  });

  test("gives a commanded minion output, spends what was waiting, and neither counts it nor adds direct damage", () => {
    const f = fight("summoner");
    f.hero.level = 100;
    const summonSkill = getClass("summoner").skills.find((s) => s.id === "summon-golem")!;
    applySkillEffects(summonSkill, f.hero, [f.hero], f.combat, f.ctx, f.combat.log);
    const minion = f.ctx.summons[0]!;
    const order = { kind: "skill" as const, skillId: "command", command: { summonId: minion.id, skillId: getSummonArchetype(minion.archetypeId).signatureSkillIds![0]! } };
    const targets: CombatantRef[] = [{ kind: "monster", id: f.foe.id }];
    const command = () => {
      minion.actionsTaken = 0;
      return f.turn(order, targets);
    };
    const plain = command();
    expect(plain).toBeGreaterThan(0);
    const output: AbilityEffect = { kind: "output", percent: 50, paidSkillOnly: true };
    let aided = 0;
    carrying([output], (give) => {
      give(f.hero);
      aided = command();
      expect(aided).toBeGreaterThan(plain);
    });
    carrying([output, { kind: "countedStrike", percent: 40 }, { kind: "directDamage", percent: 30 }], (give) => {
      give(f.hero);
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, afterBasic: true, afterDodge: true, readyOutput: 1 } };
      expect(command()).toBeGreaterThanOrEqual(aided);
      expect(f.combat.abilityFight![f.hero.id]).toEqual({ damagingActions: 0 });
      expect(command()).toBe(aided);
    });
  });

  test("an item neither counts as a strike nor uses up what waits on one", () => {
    carrying([...counted, { kind: "output", percent: 20, after: "basicAttack" }], (give) => {
      const f = fight();
      give(f.hero);
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 2, afterBasic: true } };
      f.ctx.inventory["cracker-string"] = 1;
      expect(f.turn({ kind: "item", itemId: "cracker-string" }, [{ kind: "monster", id: f.foe.id }])).toBeGreaterThan(0);
      expect(f.combat.abilityFight[f.hero.id]).toEqual({ damagingActions: 2, afterBasic: true });
    });
  });

  test("writes nothing for a hero whose ability does not count", () => {
    carrying([{ kind: "directDamage", percent: 10 }], (give) => {
      const f = fight();
      give(f.hero);
      expect(f.act(strike)).toBe(percentMore(10));
      expect(f.combat.abilityFight).toBeUndefined();
    });
  });
});

describe("output", () => {
  const output: AbilityEffect[] = [{ kind: "output", percent: 20 }];

  function cast(effects: SkillEffect[], on: "foe" | "self", setup: (f: ReturnType<typeof fight>) => void) {
    const f = fight();
    setup(f);
    const skill = made("made-cast", { target: on === "foe" ? "singleEnemy" : "self", effects });
    const dealt = f.act(skill, on === "foe" ? f.foe : f.hero);
    return { ...f, dealt };
  }

  test("raises damage, healing, a shield, a damage-over-time tick and a buff alike", () => {
    carrying(output, (give) => {
      const f = fight();
      withMade(f.hero, [], () => {
        const equip = (g: ReturnType<typeof fight>) => give(g.hero);
        expect(cast([HIT], "foe", equip).dealt).toBe(percentMore(20));

        const healed = cast([{ kind: "heal", amount: 100 }], "self", (g) => { equip(g); g.hero.hp = 1; });
        expect(healed.hero.hp).toBe(1 + percentMore(20));

        const shielded = cast([{ kind: "applyStatusEffect", statusEffectId: ward.id, durationTurns: 2 }], "self", equip);
        expect(shielded.hero.activeStatusEffects.find((s) => s.statusEffectId === ward.id)!.shieldRemaining).toBe(percentMore(20));

        const tick = (setup: (g: ReturnType<typeof fight>) => void, statusEffectId: string) => {
          const g = cast([{ kind: "applyStatusEffect", statusEffectId, durationTurns: 2 }], "foe", setup);
          g.foe.defense = 0;
          const before = g.foe.hp;
          tickDotEffects(g.foe, { log: [] });
          return before - g.foe.hp;
        };
        for (const id of [burn.id, stackedBurn.id]) {
          const plain = tick(() => {}, id);
          expect(plain).toBeGreaterThan(0);
          expect(tick(equip, id)).toBe(Math.round((plain * 120) / 100));
        }

        const buff = [{ kind: "applyStatusEffect", statusEffectId: might.id, durationTurns: 2 } as SkillEffect];
        const plainAttack = cast(buff, "self", () => {}).hero.attack;
        expect(cast(buff, "self", equip).hero.attack - plainAttack).toBe(20);
      });
    });
  });

  test("raises the parts of a heal that scale with magic power and the caster's max HP", () => {
    const heal: SkillEffect[] = [{ kind: "heal", amount: 0, casterMaxHpPercent: 1 }];
    const healed = (setup: (g: ReturnType<typeof fight>) => void) => cast(heal, "self", (g) => { setup(g); g.hero.hp = 1; }).hero.hp - 1;
    const plain = healed(() => {});
    carrying(output, (give) => expect(healed((g) => give(g.hero))).toBe(Math.round((plain * 120) / 100)));
    const magic = made("made-mend", { target: "self", isMagic: true, effects: [{ kind: "heal", amount: 0 }] });
    const mended = (setup: (g: ReturnType<typeof fight>) => void) => {
      const g = fight();
      setup(g);
      g.hero.magicPower = 100;
      g.hero.hp = 1;
      g.act(magic, g.hero);
      return g.hero.hp - 1;
    };
    const unaided = mended(() => {});
    carrying(output, (give) => expect(mended((g) => give(g.hero))).toBe(Math.round((unaided * 120) / 100)));
  });

  test("reaches thrown dice and a device laid on the field", () => {
    const thrown = (setup: (g: ReturnType<typeof fight>) => void) => {
      const g = fight("jester");
      setup(g);
      g.hero.dice = 1;
      g.ctx.rng.int = (min) => min;
      return g.act(throwing);
    };
    const plain = thrown(() => {});
    expect(plain).toBeGreaterThan(0);
    carrying(output, (give) => {
      expect(thrown((g) => give(g.hero))).toBe(Math.round((plain * 120) / 100));
      const f = fight("clockmaker");
      give(f.hero);
      const lay = made("made-lay", { target: "self", effects: [{ kind: "placeFieldStatus", statusEffectId: "ember-mine", durationTurns: 2 }] });
      f.act(lay, f.hero);
      expect(f.combat.field![0]!.potencyPercent).toBe(120);
      expect(f.combat.field![0]!.artifactStatusDamageBonus).toBe(20);
    });
  });

  test("leaves what an unaided skill applies afterwards unraised", () => {
    carrying(output, (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        const skill = made("made-scorch", { effects: [{ kind: "applyStatusEffect", statusEffectId: burn.id, durationTurns: 2 }] });
        f.act(skill);
        expect(f.foe.activeStatusEffects[0]!.artifactStatusDamageBonus).toBe(20);
        f.hero.equippedAbilityId = undefined;
        f.act(skill);
        expect(f.foe.activeStatusEffects[0]!.artifactStatusDamageBonus).toBeUndefined();
      });
    });
  });

  test("stays with a summon for its whole life", () => {
    const summonSkill = getClass("summoner").skills.find((s) => s.id === "summon-golem")!;
    const summoned = (setup: (g: ReturnType<typeof fight>) => void) => {
      const g = fight("summoner");
      g.hero.level = 100;
      setup(g);
      g.act(summonSkill, g.hero);
      return g;
    };
    const plain = summoned(() => {}).ctx.summons[0]!;
    carrying(output, (give) => {
      const f = summoned((g) => give(g.hero));
      f.hero.equippedAbilityId = undefined;
      const minion = f.ctx.summons[0]!;
      expect(minion.maxHp).toBeGreaterThan(plain.maxHp);
      expect(minion.attack).toBeGreaterThan(plain.attack);
    });
  });

  test("for paid skills leaves a basic attack alone", () => {
    carrying([{ kind: "output", percent: 20, paidSkillOnly: true }], (give) => {
      const f = fight();
      give(f.hero);
      expect(f.act(basic)).toBe(100);
      expect(f.act(strike)).toBe(percentMore(20));
    });
  });

  test("after a basic attack reaches the next skill, through an item used between them", () => {
    carrying([{ kind: "output", percent: 20, paidSkillOnly: true, after: "basicAttack" }], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [strike, basic], () => {
        expect(f.use(strike)).toBe(100);
        expect(f.use(basic)).toBe(100);
        f.ctx.inventory["small-health-potion"] = 1;
        f.turn({ kind: "item", itemId: "small-health-potion" }, [f.ref]);
        expect(f.use(strike)).toBe(percentMore(20));
        expect(f.use(strike)).toBe(100);
      });
    });
  });

  test("banked for an action or waiting on a dodge is spent by the next one", () => {
    const f = fight();
    f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, readyOutput: 30 } };
    expect(f.act(basic)).toBe(percentMore(30));
    expect(f.act(basic)).toBe(100);
    carrying([{ kind: "output", percent: 20, after: "dodge" }], (give) => {
      give(f.hero);
      expect(f.act(strike)).toBe(100);
      f.combat.abilityFight![f.hero.id]!.afterDodge = true;
      expect(f.act(strike)).toBe(percentMore(20));
      expect(f.act(strike)).toBe(100);
    });
  });

  test.each<[string, (f: ReturnType<typeof fight>) => number]>([
    ["an Overwatch shot", onShot],
    ["a counter", onCounter],
    ["the storm on a hit", (f) => {
      const other = another(f);
      applyStatusEffectToActor(f.hero, splash.id, 3, { log: [] });
      f.act(strike);
      return other.maxHp - other.hp;
    }],
  ])("stays off %s", (_, hit) => {
    const dealt = (effects: AbilityEffect[]) => {
      let damage = 0;
      carrying(effects, (give) => {
        const f = fight();
        give(f.hero);
        withMade(f.hero, [strike], () => (damage = hit(f)));
      });
      return damage;
    };
    const plain = dealt([{ kind: "output", percent: 0 }]);
    expect(plain).toBeGreaterThan(0);
    expect(dealt([{ kind: "output", percent: 100 }])).toBe(plain);
  });

  test("is not spent by a turn lost to a stun", () => {
    const f = fight();
    f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, readyOutput: 30 } };
    withMade(f.hero, [strike], () => {
      applyStatusEffectToActor(f.hero, daze.id, 1, { log: [] });
      f.use(strike);
      expect(f.combat.abilityFight![f.hero.id]!.readyOutput).toBe(30);
    });
  });
});

describe("status turns", () => {
  test("lengthen a paid skill's statuses, but not a stun, a bomb's fuse or a channel", () => {
    carrying([{ kind: "statusTurns", turns: 1 }], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        const statuses = [burn, might, daze, fuse, hold];
        const effects: SkillEffect[] = statuses.map((s) => ({ kind: "applyStatusEffect", statusEffectId: s.id, durationTurns: 2 }));
        f.act(made("made-all", { effects }));
        const turns = (g: typeof f) => statuses.map((s) => g.foe.activeStatusEffects.find((a) => a.statusEffectId === s.id)?.turnsRemaining);
        expect(turns(f)).toEqual([3, 3, 2, 2, 2]);

        const own = fight();
        give(own.hero);
        own.act(made("made-own", { effects: [{ kind: "applyStatusEffect", statusEffectId: might.id, durationTurns: 2, target: "self" }] }));
        expect(own.hero.activeStatusEffects[0]!.turnsRemaining).toBe(3);

        const free = fight();
        give(free.hero);
        free.act(made("made-free", { mpCost: 0, effects }));
        expect(turns(free)).toEqual([2, 2, 2, 2, 2]);
      });
    });
  });
});

describe("status turns that wait", () => {
  const longer = (after: "basicAttack" | "dodge"): AbilityEffect[] => [{ kind: "statusTurns", turns: 1, after }];
  const mark = made("made-mark", { effects: [{ kind: "applyStatusEffect", statusEffectId: might.id, durationTurns: 2 }] });
  const left = (f: ReturnType<typeof fight>) => f.foe.activeStatusEffects.find((s) => s.statusEffectId === might.id)?.turnsRemaining;

  /** The turns the mark is left with when the hero's turn casts it, from an empty slate. */
  function cast(f: ReturnType<typeof fight>): number | undefined {
    f.foe.activeStatusEffects = [];
    f.use(mark);
    return left(f);
  }

  test("after a basic attack reach only the skill right after it", () => {
    carrying(longer("basicAttack"), (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [mark, basic], () => {
        const plain = cast(f)!;
        f.use(basic);
        expect(cast(f)).toBe(plain + 1);
        expect(cast(f)).toBe(plain);
      });
    });
  });

  test("after a dodge reach only the action right after it", () => {
    carrying(longer("dodge"), (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [mark], () => {
        const plain = cast(f)!;
        noteDodge(f.hero, f.combat);
        expect(cast(f)).toBe(plain + 1);
        expect(cast(f)).toBe(plain);
      });
    });
  });
});

describe("direct damage", () => {
  test("shares the Artifacts' cap", () => {
    const cap = BALANCE.artifacts.damageBonusCapPercent;
    carrying([{ kind: "directDamage", percent: 10 }], (give) => {
      const f = fight();
      give(f.hero);
      const dealt = f.lost(() => castOwnAction(strike, f.hero, [f.foe], f.combat, f.ctx, f.combat.log, { observation: { artifactDirectDamageBonusPercent: cap - 5 } }));
      expect(dealt).toBe(percentMore(cap));
    });
  });

  test.each<[string, string, (f: ReturnType<typeof fight>) => number]>([
    ["thrown dice", "jester", (f) => {
      f.hero.dice = 1;
      f.ctx.rng.int = (min) => min;
      return f.act(throwing);
    }],
    ["the strikes past a stack cap", "knight", (f) => {
      const other = another(f);
      f.act(overfill);
      return other.maxHp - other.hp;
    }],
  ])("reaches %s", (_, classId, hit) => {
    const dealt = (effects: AbilityEffect[]) => {
      let damage = 0;
      const restore = mockAll([[BALANCE.artifacts, { damageBonusCapPercent: 100 }]]);
      try {
        carrying(effects, (give) => {
          const f = fight(classId);
          give(f.hero);
          withMade(f.hero, [], () => (damage = hit(f)));
        });
      } finally {
        restore();
      }
      return damage;
    };
    const plain = dealt([{ kind: "directDamage", percent: 0 }]);
    expect(plain).toBeGreaterThan(0);
    expect(dealt([{ kind: "directDamage", percent: 100 }])).toBe(2 * plain);
  });

  test("reaches a hero's turn", () => {
    carrying([{ kind: "directDamage", percent: 10 }], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [strike], () => expect(f.use(strike)).toBe(percentMore(10)));
    });
  });
});

describe("direct damage and output", () => {
  const plate = madeStatus("made-plate", { shield: { amount: 1000, percent: 0, stat: "defense", onAbsorb: { amount: 100, offenseMultiplierPercent: 0, damageType: "fire" } } });

  test.each<[string, (f: ReturnType<typeof fight>) => number]>([
    ["an item", (f) => {
      f.ctx.inventory["cracker-string"] = 1;
      return f.turn({ kind: "item", itemId: "cracker-string" }, [{ kind: "monster", id: f.foe.id }]);
    }],
    ["a shield's blast", (f) => {
      applyStatusEffectToActor(f.hero, plate.id, 3, { log: [] });
      return f.lost(() => resolveSkillEffect({ kind: "damage", amount: 10, offenseMultiplierPercent: 0 }, f.foe, f.hero, { log: f.combat.log }));
    }],
  ])("neither reaches %s", (_, hit) => {
    const dealt = (effects: AbilityEffect[]) => {
      let damage = 0;
      STATUS_EFFECTS.push(plate);
      try {
        carrying(effects, (give) => {
          const f = fight();
          give(f.hero);
          damage = hit(f);
        });
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(plate), 1);
      }
      return damage;
    };
    const plain = dealt([{ kind: "output", percent: 0 }]);
    expect(plain).toBeGreaterThan(0);
    expect(dealt([{ kind: "directDamage", percent: 100 }])).toBe(plain);
    expect(dealt([{ kind: "output", percent: 100 }])).toBe(plain);
  });
});

/** A turn with nothing queued, which a channeling hero spends on a beat. */
function beat(combat: CombatState, ctx: EngineContext, ref: CombatantRef): void {
  combat.queuedActions = [];
  runCharacterTurn(ref, combat, ctx);
}

/** What one go at the song did: damage to the foe, HP the hero got back, and what Might adds to their attack. */
function sung(f: ReturnType<typeof fight>, body: () => void) {
  f.hero.hp = 1000;
  const damage = f.lost(body);
  const entry = f.hero.activeStatusEffects.find((s) => s.statusEffectId === might.id)!;
  return { damage, healed: f.hero.hp - 1000, might: entry.appliedAmounts!.attack, turns: entry.turnsRemaining };
}

describe("a channel's beats", () => {
  const output: AbilityEffect[] = [{ kind: "output", percent: 20 }];
  const raised = { damage: percentMore(20), healed: percentMore(20), might: percentMore(20), turns: 2 };

  test("each have the output of the cast, on damage, healing and the status they repeat", () => {
    carrying(output, (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [song], () => {
        expect(sung(f, () => f.use(song))).toEqual(raised);
        for (let i = 0; i < 2; i++) expect(sung(f, () => beat(f.combat, f.ctx, f.ref))).toEqual(raised);
      });
    });
  });

  test("keep an output that waited for a basic attack, which the cast spent", () => {
    carrying([{ kind: "output", percent: 20, after: "basicAttack" }], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [basic, song], () => {
        f.use(basic);
        expect(sung(f, () => f.use(song))).toEqual(raised);
        expect(f.combat.abilityFight![f.hero.id]!.afterBasic).toBeUndefined();
        expect(sung(f, () => beat(f.combat, f.ctx, f.ref))).toEqual(raised);
      });
    });
  });

  test("keep their output through a save, which refuses a broken one and reads a missing one as none", () => {
    carrying(output, (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      const hero = game.state.party[0]!;
      give(hero);
      const foe = spawnInto(game.ctx, "goblin");
      foe.maxHp = foe.hp = 1_000_000;
      foe.defense = 0;
      const combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      game.state.combat = combat;
      game.ctx.rng.next = () => 0.5;
      game.ctx.rng.chance = () => false;
      const ref: CombatantRef = { kind: "character", id: hero.id };
      withMade(hero, [song], () => {
        hero.mp = hero.maxMp = 1000;
        combat.queuedActions = [{ actor: ref, source: { kind: "skill", skillId: song.id }, targets: [{ kind: "monster", id: foe.id }] }];
        runCharacterTurn(ref, combat, game.ctx);
        game.currentSaveSlot = "slot1";
        expect(saveRun(game)).not.toBeNull();
        const loaded = gameFromSave(loadSave("slot1"), "slot1");
        loaded.ctx.rng.next = () => 0.5;
        loaded.ctx.rng.chance = () => false;
        const target = loaded.ctx.monsters.find((m) => m.id === foe.id)!;
        const next = () => {
          const before = target.hp;
          beat(loaded.state.combat!, loaded.ctx, ref);
          return before - target.hp;
        };
        expect(next()).toBe(percentMore(20));
        const channel = loaded.state.party[0]!.activeStatusEffects.find((s) => s.statusEffectId === chant.id)!;
        for (const broken of [-1, "20"]) {
          channel.castOutputPercent = broken as never;
          expect(isSaveStateValid(loaded.state), JSON.stringify(broken)).toBe(false);
        }
        delete channel.castOutputPercent;
        expect(isSaveStateValid(loaded.state)).toBe(true);
        expect(next()).toBe(100);
      });
    });
  });

  test("count, settle, help and lengthen nothing", () => {
    carrying([{ kind: "countedStrike", percent: 40 }, { kind: "easeFear", amount: 3 }, { kind: "helpedOutput", percent: 10 }, { kind: "statusTurns", turns: 1 }, { kind: "output", percent: 20, after: "basicAttack" }], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [song], () => {
        applyStatusEffectToActor(f.hero, chant.id, 3, { log: [] });
        const ally = f.ctx.party.find((c) => c !== f.hero)!;
        ally.survival.fear = 50;
        const memory = { [f.hero.id]: { damagingActions: 0, afterBasic: true as const, afterDodge: true as const, readyOutput: 5 } };
        f.combat.abilityFight = structuredClone(memory);
        expect(sung(f, () => beat(f.combat, f.ctx, f.ref))).toMatchObject({ damage: 100, turns: 2 });
        expect(f.combat.abilityFight).toEqual(memory);
        expect(ally.survival.fear).toBe(50);
      });
    });
  });
});

describe("direct damage on every hit of the hero", () => {
  const direct: AbilityEffect[] = [{ kind: "directDamage", percent: 10 }];

  function armed(body: (f: ReturnType<typeof fight>) => void, classId?: string): void {
    carrying(direct, (give) => {
      const f = fight(classId);
      give(f.hero);
      withMade(f.hero, [strike, song], () => body(f));
    });
  }

  function expose(f: ReturnType<typeof fight>): void {
    applyStatusEffectToActor(f.foe, exposed.id, 9, { log: [] });
    f.foe.activeStatusEffects.find((s) => s.statusEffectId === exposed.id)!.artifactMark = { ownerId: f.hero.id, expiry: 99 };
  }

  const onBeat = (f: ReturnType<typeof fight>) => {
    applyStatusEffectToActor(f.hero, chant.id, 3, { log: [] });
    return f.lost(() => beat(f.combat, f.ctx, f.ref));
  };
  const hits: [string, (f: ReturnType<typeof fight>) => number][] = [["a channel's beat", onBeat], ["the Overwatch shot", onShot], ["a counter", onCounter]];

  test.each(hits)("reaches %s once", (_, hit) => {
    armed((f) => expect(hit(f)).toBe(percentMore(10)));
  });

  test.each(hits)("stops %s at the shared cap", (_, hit) => {
    armed((f) => {
      expose(f);
      expect(hit(f)).toBe(percentMore(BALANCE.artifacts.damageBonusCapPercent));
    });
  });

  test("reaches the splash a status adds to a hit", () => {
    armed((f) => {
      applyStatusEffectToActor(f.hero, splash.id, 3, { log: [] });
      expect(f.act(strike)).toBe(2 * percentMore(10));
    });
  });

  test("reaches a free burst once", () => {
    armed((f) => {
      f.hero.level = 100;
      const passive = getClass("warlock").passiveSkill;
      const burst = made("made-burst", { effects: [HIT] });
      const power = Math.max(...passive.ranks.map((r) => r.stackBurstPowerPercent ?? 0));
      const restore = mockAll([[passive, { stackBurst: { statusEffectId: mark.id, atStacks: 1, removeStacks: 1, skillId: burst.id } }]]);
      try {
        withMade(f.hero, [burst], () => {
          const curse = made("made-curse", { effects: [{ kind: "applyStatusEffect", statusEffectId: mark.id, durationTurns: 3 }] });
          expect(f.act(curse)).toBe(Math.round((Math.round(power) * 110) / 100));
        });
      } finally {
        restore();
      }
    }, "warlock");
  });

  test("is in the forecast of a hero's hit", () => {
    armed((f) => {
      const forecast = (ownStrike?: true) => forecastDamage(HIT, f.hero, f.foe, { isCrit: false, ownStrike });
      expect(forecast(true)).toBe(percentMore(10));
      expect(forecast()).toBe(100);
    });
  });

  test("is in the bot's forecast of a finishing blow", () => {
    const swing = { slot: 0 as const, mpCost: 0, alwaysHits: true, target: "singleEnemy" as const, effects: [HIT], ranks: undefined };
    const heavy = made("made-heavy", { alwaysHits: true, effects: [{ ...HIT, amount: 1000 }] });
    const planned = (effects: AbilityEffect[]) => {
      let id: Id | undefined;
      carrying(effects, (give) => {
        const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
        const hero = game.state.party[0]!;
        give(hero);
        const foe = spawnInto(game.ctx, "goblin");
        foe.maxHp = foe.hp = 150;
        foe.defense = 0;
        game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
        hero.mp = hero.maxMp = 1000;
        const classSkills = getClass(hero.classId).skills;
        const basicSkill = classSkills.find((s) => s.slot === 0)!;
        const own = [...classSkills];
        hero.unlockedSkillIds = [basicSkill.id, heavy.id];
        classSkills.splice(classSkills.indexOf(basicSkill), 1, { ...basicSkill, ...swing });
        classSkills.push(heavy);
        try {
          const plan = planTurn(game, hero, ["striker"]);
          if (plan.kind === "skill") id = plan.skill.id;
        } finally {
          classSkills.splice(0, classSkills.length, ...own);
        }
      });
      return id;
    };
    expect(planned([{ kind: "output", percent: 0 }])).toBe(heavy.id);
    expect(planned([{ kind: "directDamage", percent: 100 }])).toBe(getClass("knight").skills.find((s) => s.slot === 0)!.id);
  });

  test("is not on damage over time, a reflection or an Artifact's strike", () => {
    armed((f) => {
      applyStatusEffectToActor(f.foe, burn.id, 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, f.hero.id);
      expect(f.lost(() => tickDotEffects(f.foe, { log: [] }))).toBe(100);
      expect(f.lost(() => applyReflectedDamage(f.hero, f.foe, 100, 50, { log: [] }, "combat.reflectDamage"))).toBe(50);
      const [instance] = artifactFixtures(ARTIFACTS[0]!.id);
      expect(f.lost(() => resolveArtifactAttack(f.ctx.party, f.hero, f.foe, instance!, 100, 100, "physical"))).toBe(100);
    });
  });

  test.each<[string, number | undefined]>([["its offense", 0], ["a flat amount", undefined]])("is not on a strike an ability makes by %s", (_, offenseMultiplierPercent) => {
    carrying([...direct, { kind: "autoDamage", amount: 100, offenseMultiplierPercent }], (give) => {
      const f = fight();
      give(f.hero);
      expect(f.lost(() => resolveRound(f.combat, f.ctx))).toBe(100);
    });
  });

  test("is not on a minion's hit or a bomb", () => {
    const dealt = (effects: AbilityEffect[]) => {
      let result: number[] = [];
      carrying(effects, (give) => {
        const f = fight("summoner");
        give(f.hero);
        f.hero.level = 100;
        applySkillEffects(getClass("summoner").skills.find((s) => s.id === "summon-golem")!, f.hero, [f.hero], f.combat, f.ctx, f.combat.log);
        withMade(f.hero, [], () => {
          applyStatusEffectToActor(f.foe, fuse.id, 3, { log: [] }, undefined, undefined, undefined, undefined, undefined, f.hero.id, 0);
          const bomb = f.foe.activeStatusEffects.find((s) => s.statusEffectId === fuse.id)!;
          const restore = mockAll([[getStatusEffect(fuse.id).detonation!, { amount: 100, statusEffectId: undefined }]]);
          try {
            result = [
              f.lost(() => applySkillEffects(basic, f.ctx.summons[0]!, [f.foe], f.combat, f.ctx, f.combat.log)),
              f.lost(() => detonateStatus(f.foe, bomb, f.combat, f.ctx, f.combat.log)),
            ];
          } finally {
            restore();
          }
        });
      });
      return result;
    };
    const plain = dealt([{ kind: "output", percent: 0 }]);
    expect(plain.every((amount) => amount > 0)).toBe(true);
    expect(dealt(direct)).toEqual(plain);
  });
});

describe("a fight's memory", () => {
  test("is read with a default by a fight saved without it", () => {
    carrying([{ kind: "countedStrike", percent: 40 }], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      const hero = game.state.party[0]!;
      give(hero);
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      game.currentSaveSlot = "slot1";
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      expect(loaded.state.combat!.abilityFight).toBeUndefined();
      const target = loaded.ctx.monsters.find((m) => m.id === foe.id)!;
      castOwnAction(strike, loaded.state.party[0]!, [target], loaded.state.combat!, loaded.ctx, []);
      expect(loaded.state.combat!.abilityFight![hero.id]!.damagingActions).toBe(1);
    });
  });
});

describe("on screen", () => {
  const text = (effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("battle-instinct"), effects });

  test("counts in ordinals and names what an output waits for", () => {
    expect(text([{ kind: "countedStrike", percent: 25, every: 4 }])).toBe("Every 4th damaging action after the first deals 25% more.");
    expect(text([{ kind: "countedStrike", percent: 25, every: 2 }])).toContain("Every 2nd damaging action");
    expect(text([{ kind: "countedStrike", percent: 25, every: 3 }])).toContain("Every 3rd damaging action");
    expect(text([{ kind: "countedStrike", percent: 25, every: 11 }])).toContain("Every 11th damaging action");
    expect(text([{ kind: "statusTurns", turns: 2 }])).toBe("Statuses left by skills that cost MP last 2 turns longer, unless they cost a turn.");
    expect(text([{ kind: "statusTurns", turns: 1, after: "basicAttack" }])).toBe("Right after a basic attack, statuses left by skills that cost MP last 1 turn longer, unless they cost a turn.");
    expect(text([{ kind: "statusTurns", turns: 2, after: "dodge" }])).toBe("After a dodge, statuses left by skills that cost MP last 2 turns longer, unless they cost a turn.");
    expect(text([{ kind: "output", percent: 20, after: "dodge" }])).toBe("After a dodge, your next action is 20% stronger.");
  });

  test("names what the party and a helped ally get", () => {
    const effects = [{ kind: "partyFearResist", percent: 7 }, { kind: "easeFear", amount: 2 }, { kind: "helpedOutput", percent: 8 }] satisfies AbilityEffect[];
    expect(text(effects)).toBe("The whole party gains 7% less Fear. Your skills on allies ease their Fear by 2. The next action of an ally you help is 8% stronger.");
    expect(formatArtifactEffect({ ...ARTIFACTS[0]!, effects, rules: undefined, statPackage: undefined })).toContain(text(effects).slice(0, -1));
  });

  test("names what recovers MP and what a skill costs less after", () => {
    expect(text([{ kind: "basicAttackMp", percent: 60 }, { kind: "skillDiscount", percent: 15, after: "basicAttack" }])).toBe(
      "Basic attacks recover 60% more MP. A skill used right after a basic attack costs 15% less MP.",
    );
    expect(text([{ kind: "output", percent: 20, after: "dodge" }, { kind: "skillDiscount", percent: 30, after: "dodge" }])).toBe(
      "After a dodge, your next action is 20% stronger. After a dodge, a skill used next costs 30% less MP.",
    );
  });

  test("names the lifesteal an overheal shield comes from", () => {
    expect(text([{ kind: "overhealShield", percent: 40, capPercent: 6 }])).toBe("40% of lifesteal past full HP becomes a shield, up to 6% of base max HP.");
  });

  test("reads the same on an Artifact as on an ability", () => {
    const effects = [
      { kind: "directDamage", percent: 7 }, { kind: "countedStrike", percent: 8 }, { kind: "output", percent: 9 }, { kind: "statusTurns", turns: 1 },
      { kind: "basicAttackMp", percent: 60 }, { kind: "skillDiscount", percent: 15, after: "basicAttack" },
    ] satisfies AbilityEffect[];
    expect(formatArtifactEffect({ ...ARTIFACTS[0]!, effects, rules: undefined, statPackage: undefined })).toContain(text(effects).slice(0, -1));
  });

  test("reads the sentences of both abilities in the order of their effects", () => {
    expect(text([{ kind: "directDamage", percent: 7 }, { kind: "countedStrike", percent: 8 }, { kind: "countedStrike", percent: 9, every: 6 }])).toBe(
      "7% more direct damage. The first damaging action of each fight deals 8% more. Every 6th damaging action after the first deals 9% more.",
    );
    expect(text([{ kind: "output", percent: 11, paidSkillOnly: true }, { kind: "statusTurns", turns: 3, after: "basicAttack" }, { kind: "output", percent: 12, paidSkillOnly: true, after: "basicAttack" }])).toBe(
      "Skills that cost MP, and whatever they leave or summon, are 11% stronger. Right after a basic attack, statuses left by skills that cost MP last 3 turns longer, unless they cost a turn. A skill that costs MP is 12% stronger still right after a basic attack.",
    );
  });

  test("names what a blow leaves, how long it stays, and what missing HP and healing raise", () => {
    const status = getStatusEffect("regeneration").name;
    const blow = (durationTurns: number): AbilityEffect[] => [{ kind: "statusOnHitTaken", statusEffectId: "regeneration", durationTurns }];
    expect(text(blow(1))).toBe(`Each enemy action that hits you adds a stack of ${status} until your next turn ends.`);
    expect(text(blow(3))).toBe(`Each enemy action that hits you adds a stack of ${status} for your next 3 turns.`);
    expect(text(blow(BALANCE.combat.statusLastsFightFromTurns))).toBe(`Each enemy action that hits you adds a stack of ${status} for the whole fight.`);
    expect(text([{ kind: "turnStartHeal", percent: 7 }, { kind: "healingBonus", percent: 8 }])).toBe(
      "Heals 7% of base max HP at the start of your turn. Healing you give or receive is 8% stronger.",
    );
    expect(text([missing("mitigation", 7), missing("output", 8), missing("debuffResist", 9)])).toBe(
      "Up to 7% less direct damage taken, more the less HP you have. The less HP you have, the stronger your damage, healing and shields, up to 8%. The less HP you have, the fewer harmful statuses land on you, up to 9%.",
    );
  });
});

describe("loading these effects", () => {
  test.each<[string, AbilityEffect]>([
    ["a harmful status", { kind: "statusOnHitTaken", statusEffectId: "poisoned", durationTurns: 1 }],
    ["no such status", { kind: "statusOnHitTaken", statusEffectId: "nothing", durationTurns: 1 }],
    ["no such benefit", { kind: "missingHp", benefit: "speed" as "output", percent: 5 }],
    ["a counterDodge with no dodge to raise", { kind: "counterDodge", counter: "footing", chance: 3 }],
  ])("refuses %s", (_, effect) => {
    withAbility([effect], (id) => expect(() => validateAbilities([getAbility(id)])).toThrow(effect.kind));
  });
});

const discountArtifact = ARTIFACTS.find((a) => a.rules?.some((r) => r.operations.some((o) => o.kind === "discountSkillMp" && !o.low)))!.id;

const OUTPUT: AbilityEffect[] = [{ kind: "output", percent: 20 }];
const OUTPUT_AND_TURNS: AbilityEffect[] = [...OUTPUT, { kind: "statusTurns", turns: 1 }];

/** A fight whose hero carries `effects`, with the made-up statuses and whatever `skills` it names in the catalog. */
function aidedFight(effects: AbilityEffect[], body: (f: ReturnType<typeof fight>) => void, classId?: string, extra: StatusEffectDefinition[] = []): void {
  carrying(effects, (give) => {
    const f = fight(classId);
    give(f.hero);
    STATUS_EFFECTS.push(...extra);
    try {
      withMade(f.hero, [], () => body(f));
    } finally {
      for (const status of extra) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(status), 1);
    }
  });
}

const found = (actor: Monster | Character, statusEffectId: Id) => actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)!;
const apply = (statusEffectId: Id, over: Partial<SkillEffect> = {}): SkillEffect => ({ kind: "applyStatusEffect", statusEffectId, durationTurns: 2, ...over });

describe("output and a die", () => {
  const percents = [75, 85, 95, 105, 115, 125];

  test("multiplies what each face gives", () => {
    const skill = made("made-die", { target: "self", die: { potencyPercents: percents }, effects: [apply(might.id)] });
    percents.forEach((percent, i) => {
      aidedFight(OUTPUT, (f) => {
        f.ctx.rng.int = () => i + 1;
        const before = f.hero.attack;
        f.act(skill, f.hero);
        expect(f.hero.attack - before).toBe(Math.round((percent * 120) / 100));
      });
    });
  });
});

describe("output reaches every part of a hit", () => {
  const scored = (effect: Partial<SkillEffect>, over: Partial<SkillDefinition>, effects: AbilityEffect[] | null) => {
    let dealt = 0;
    const run = (f: ReturnType<typeof fight>) => {
      f.hero.attack = 100;
      for (const id of [stackedBurn.id, burn.id]) f.foe.activeStatusEffects.push({ statusEffectId: id, stacks: 2, turnsRemaining: 5, appliedAmounts: {} });
      dealt = f.act(made("made-scored", { effects: [{ kind: "damage", amount: 0, ...effect }], ...over }));
    };
    if (effects) aidedFight(effects, run);
    else withMade(fight().hero, [], () => run(fight()));
    return dealt;
  };

  test.each([
    ["per stack", { scalesWithStatusStacks: { statusEffectId: stackedBurn.id, percentPerStack: 100 } }, {}],
    ["per harmful status", { scalesWithDebuffCount: { percentPerDebuff: 100 } }, {}],
    ["as a flat execute bonus", {}, { executeBonus: { hpPercentThreshold: 101, bonusDamageFlat: 100 } }],
  ] as const)("%s", (_, effect, over) => {
    const plain = scored(effect, over, null);
    expect(plain).toBeGreaterThan(100);
    expect(scored(effect, over, OUTPUT)).toBe(Math.round((plain * 120) / 100));
  });
});

describe("output on every path that leaves something", () => {
  const stackedMight = madeStatus("made-stacked-might", { stackable: true, maxStacks: 3, perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: 100 }] });
  const mark = madeStatus("made-mark", { stackable: true, maxStacks: 1 });

  test("overflow strikes", () => {
    aidedFight(OUTPUT, (f) => {
      const second = spawnInto(f.ctx, "goblin");
      second.maxHp = second.hp = 1_000_000;
      second.defense = 0;
      f.combat.combatants.push({ ref: { kind: "monster", id: second.id }, speed: second.speed });
      f.ctx.rng.int = (min) => min;
      f.act(made("made-overflow", { effects: [apply(mark.id, { damageType: "physical", stackCount: { min: 3, max: 3 }, overflowDamage: { amount: 100, offenseMultiplierPercent: 0, maxHitsPerTarget: 2 } })] }));
      expect(second.maxHp - second.hp).toBe(2 * percentMore(20));
    }, undefined, [mark]);
  });

  test("the stat change of a stacked status", () => {
    aidedFight(OUTPUT, (f) => {
      f.ctx.rng.int = (min) => min;
      const before = f.hero.attack;
      f.act(made("made-stacking", { target: "self", effects: [apply(stackedMight.id, { stackCount: { min: 1, max: 1 } })] }), f.hero);
      expect(f.hero.attack - before).toBe(120);
    }, undefined, [stackedMight]);
  });

  test("a skill's poison merged with a Swiftvenom rider", () => {
    aidedFight(OUTPUT_AND_TURNS, (f) => {
      f.hero.level = 100;
      f.hero.speed = 1000;
      f.ctx.rng.chance = () => true;
      f.act(made("made-venom", { effects: [HIT, apply("poisoned")] }));
      const poison = f.foe.activeStatusEffects.find((s) => s.statusEffectId.startsWith("poisoned"))!;
      expect(poison.artifactStatusDamageBonus ?? poison.artifactStackDamageBonuses?.[0]).toBe(20);
      expect(poison.turnsRemaining).toBe(3);
    }, "rogue");
  });

  test("the buff of a shape", () => {
    aidedFight(OUTPUT_AND_TURNS, (f) => {
      f.hero.level = 100;
      const formId = getClass("druid").skills.find((s) => s.id === "change-of-skin")!.effects![0]!.formChoices![0]!.formId;
      const shift = made("made-shift", { target: "self", effects: [{ kind: "shiftForm", formChoices: [{ formId, buffStatusId: might.id, buffDurationTurns: 2 }] }] });
      castOwnAction(shift, f.hero, [f.hero], f.combat, f.ctx, f.combat.log, { formId });
      expect(found(f.hero, might.id).appliedAmounts!.attack).toBe(120);
      expect(found(f.hero, might.id).turnsRemaining).toBe(3);
    }, "druid");
  });

  test.each([
    ["a hit", {}],
    ["a run of hits", { hitCountRange: { min: 1, max: 1 }, onHitStatus: { statusEffectId: "poisoned", durationTurns: 2 } }],
  ])("the status a reaction places before %s", (_, over) => {
    aidedFight(OUTPUT_AND_TURNS, (f) => {
      f.hero.level = 100;
      f.foe.toxicity = { value: 1000, idleTurns: 0 };
      f.ctx.rng.int = (min) => min;
      const skill = made("made-reaction", {
        toxicity: { build: 0, spend: 0, reaction: { name: "Made" } },
        effects: [{ ...HIT, ...over, onReaction: { precededBy: { statusEffectId: burn.id, durationTurns: 2 } } } as SkillEffect],
      });
      f.act(skill);
      expect(found(f.foe, burn.id)).toMatchObject({ artifactStatusDamageBonus: 20, turnsRemaining: 3 });
    }, "plague-doctor");
  });

  test("what a bomb leaves when it goes off", () => {
    aidedFight(OUTPUT, (f) => {
      f.act(made("made-bomb", { effects: [apply(fuse.id)] }));
      detonateStatus(f.foe, found(f.foe, fuse.id), f.combat, f.ctx, []);
      expect(found(f.foe, burn.id).artifactStatusDamageBonus).toBe(20);
    });
  });

  test("what a mine leaves when it is stepped on", () => {
    aidedFight(OUTPUT, (f) => {
      f.act(made("made-lay", { target: "self", effects: [{ kind: "placeFieldStatus", statusEffectId: "ember-mine", durationTurns: 2 }] }), f.hero);
      rollMineStep(f.foe, f.combat, f.ctx, []);
      expect(found(f.foe, "burning").artifactStatusDamageBonus).toBe(20);
    }, "clockmaker");
  });

  test("what a summon's death burst leaves", () => {
    aidedFight(OUTPUT, (f) => {
      f.hero.level = 100;
      f.act(made("made-call", { target: "self", effects: [{ kind: "summon", summonCastId: "shadow-clone" }] }), f.hero);
      f.hero.equippedAbilityId = undefined;
      f.ctx.rng.chance = () => true;
      const minion = f.ctx.summons[0]!;
      minion.actionsTaken = minion.maxActions;
      expireSummonIfDone(minion, f.combat, f.ctx, []);
      expect(found(f.foe, "bleeding").artifactStatusDamageBonus ?? found(f.foe, "bleeding").artifactStackDamageBonuses?.[0]).toBe(20);
    }, "ninja");
  });

  test("a second stack, without touching the first", () => {
    aidedFight(OUTPUT, (f) => {
      const skill = made("made-second", { effects: [apply(stackedBurn.id)] });
      const carried = f.hero.equippedAbilityId;
      f.hero.equippedAbilityId = undefined;
      f.act(skill);
      f.hero.equippedAbilityId = carried;
      f.act(skill);
      expect(found(f.foe, stackedBurn.id).artifactStackDamageBonuses).toEqual([0, 20]);
    });
  });
});

describe("a price paid, and a lost turn", () => {
  const price = madeStatus("made-price", { perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: -20 }] });
  const rage = madeStatus("made-rage", { harmful: true, selfHarmOnAct: { chance: 0.5, amount: 1, maxHpPercent: 1 } });

  test("a harmful status on the caster's side is neither stronger nor longer", () => {
    aidedFight(OUTPUT_AND_TURNS, (f) => {
      f.hero.attack = 500;
      const own = made("made-own-price", { target: "self", effects: [apply(price.id)] });
      f.act(own, f.hero);
      expect(f.hero.attack).toBe(480);
      expect(found(f.hero, price.id).turnsRemaining).toBe(2);

      const ally = f.ctx.party.find((c) => c.id !== f.hero.id)!;
      ally.attack = 500;
      f.act(made("made-ally-price", { target: "singleAlly", effects: [apply(price.id)] }), ally);
      expect(ally.attack).toBe(480);
      expect(found(ally, price.id).turnsRemaining).toBe(2);

      const before = f.foe.attack;
      f.act(made("made-curse", { effects: [apply(price.id)] }));
      expect(before - f.foe.attack).toBe(24);
      expect(found(f.foe, price.id).turnsRemaining).toBe(3);
    }, undefined, [price]);
  });

  test("an upgraded cast keeps its own share on that price", () => {
    aidedFight(OUTPUT, (f) => {
      f.hero.attack = 500;
      castOwnAction(made("made-upgraded", { target: "self", effects: [apply(price.id)] }), f.hero, [f.hero], f.combat, f.ctx, [], { upgrade: { rank: 1, overchargePercent: 50 } });
      expect(f.hero.attack).toBe(470);
    }, undefined, [price]);
  });

  test("a status that can cost its bearer the action is not longer", () => {
    aidedFight(OUTPUT_AND_TURNS, (f) => {
      f.act(made("made-enrage", { effects: [apply(rage.id)] }));
      expect(found(f.foe, rage.id).turnsRemaining).toBe(2);
    }, undefined, [rage]);
  });
});

describe("an Artifact with these effects", () => {
  test("works like an ability's", () => {
    const id = "fixture-fight-artifact";
    ARTIFACTS.push({
      id, name: "Fixture", description: "", rarity: "common",
      effects: [{ kind: "directDamage", percent: 10 }, { kind: "countedStrike", percent: 40 }, { kind: "output", percent: 20 }, { kind: "statusTurns", turns: 1 }],
    });
    try {
      const f = fight();
      f.hero.equippedArtifacts = artifactFixtures(id);
      withMade(f.hero, [], () => {
        expect(f.act(strike)).toBe(Math.round(percentMore(20) * 1.5));
        expect(f.combat.abilityFight![f.hero.id]!.damagingActions).toBe(1);
        f.act(made("made-long", { effects: [apply(might.id)] }));
        expect(found(f.foe, might.id).turnsRemaining).toBe(3);
      });
    } finally {
      ARTIFACTS.splice(ARTIFACTS.findIndex((a) => a.id === id), 1);
    }
  });
});

describe("the tempo forecast", () => {
  const haste = (amount: number) => madeStatus("made-haste", { perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "speed", amount }] });

  test.each([
    ["output", OUTPUT, 5, 2],
    ["longer statuses", [{ kind: "statusTurns", turns: 1 }] as AbilityEffect[], 6, 1],
  ])("counts %s", (_, effects, amount, durationTurns) => {
    const status = haste(amount);
    const skill = made("made-reel", { target: "allAlliesAndEnemies", effects: [apply(status.id, { durationTurns, appliesToRelation: "ally" })] });
    aidedFight(effects, (f) => {
      const ally = f.ctx.party.find((c) => c.id !== f.hero.id)!;
      ally.speed = 8;
      f.foe.speed = 14;
      const carried = f.hero.equippedAbilityId;
      f.hero.equippedAbilityId = undefined;
      expect(previewTempoCrossings(skill, f.hero, f.combat, f.ctx) ?? []).not.toContain(ally);
      f.hero.equippedAbilityId = carried;
      expect(previewTempoCrossings(skill, f.hero, f.combat, f.ctx)).toContain(ally);
    }, undefined, [status]);
  });
});

describe("a saved fight's memory", () => {
  test("comes back as it was, and a broken one is refused", () => {
    const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
    const hero = game.state.party[0]!;
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const memory = { [hero.id]: { damagingActions: 3, afterBasic: true as const, afterDodge: true as const, actsFirst: true as const, critReady: true as const, readyOutput: 10 } };
    game.state.combat.abilityFight = structuredClone(memory);
    game.currentSaveSlot = "slot1";
    expect(saveRun(game)).not.toBeNull();
    const loaded = gameFromSave(loadSave("slot1"), "slot1");
    expect(loaded.state.combat!.abilityFight).toEqual(memory);
    for (const broken of [{ damagingActions: -1 }, { damagingActions: "1" }, { damagingActions: 0, afterBasic: false }, { damagingActions: 0, actsFirst: false }, { damagingActions: 0, critReady: 1 }, { damagingActions: 0, readyOutput: -1 }]) {
      loaded.state.combat!.abilityFight = { [hero.id]: broken } as never;
      expect(isSaveStateValid(loaded.state), JSON.stringify(broken)).toBe(false);
    }
    loaded.state.combat!.abilityFight = { nobody: { damagingActions: 0 } };
    expect(isSaveStateValid(loaded.state)).toBe(false);
  });
});

describe("a footwork ability", () => {
  const sure: AbilityEffect = { kind: "dodgeChance", chance: 100 };
  const stores: AbilityEffect = { kind: "counter", counter: "footing", on: "hitTaken", amount: 1, limit: 4 };
  const feeds: AbilityEffect = { kind: "counterDodge", counter: "footing", chance: 3 };
  const first: AbilityEffect = { kind: "actFirst", after: "dodge" };
  const keen: AbilityEffect = { kind: "sureCrit", after: "dodge" };
  const footwork: AbilityEffect[] = [{ kind: "dodgeChance", chance: 10 }, stores, feeds];
  const critted = BALANCE.combat.defaultCritMultiplierPercent;

  function wearing(effects: AbilityEffect[], body: (f: ReturnType<typeof fight>) => void, classId = "knight"): void {
    carrying(effects, (give) => {
      const f = fight(classId);
      give(f.hero);
      f.foe.speed = 0;
      body(f);
    });
  }

  const store = (f: ReturnType<typeof fight>, footing: number) => (f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { footing } } });
  const footing = (f: ReturnType<typeof fight>) => counterValue(f.hero, "footing", f.combat);
  const ready = (f: ReturnType<typeof fight>) => f.combat.abilityFight?.[f.hero.id]?.critReady;

  /** The foe's plain attack, aimed at the hero; returns the chances it rolled. */
  function struck(f: ReturnType<typeof fight>, succeeds: boolean): number[] {
    const rolled: number[] = [];
    f.hero.aggro = 1_000_000;
    f.ctx.rng.next = () => 0;
    f.ctx.rng.chance = (chance) => (rolled.push(chance), succeeds);
    f.ctx.rng.weightedPick = <T>(items: readonly T[], weight: (item: T) => number) => items.reduce((best, item) => (weight(item) > weight(best) ? item : best));
    runMonsterTurn({ kind: "monster", id: f.foe.id }, f.combat, f.ctx);
    f.ctx.rng.chance = () => false;
    f.ctx.rng.next = () => 0.5;
    return rolled;
  }

  test("the chance rolled is the base plus each Footing, and other dodges roll their own", () => {
    wearing(footwork, (f) => {
      const smoke = madeStatus("made-smoke", { dodgePercent: 20 });
      STATUS_EFFECTS.push(smoke);
      try {
        applyStatusEffectToActor(f.hero, smoke.id, 3, { log: [] });
        store(f, 3);
        expect(struck(f, false).slice(0, 2)).toEqual([(10 + 3 * 3) / 100, 20 / 100]);
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(smoke), 1);
      }
    });
  });

  test("Footing raises only the dodge declared beside it", () => {
    const nimble = { ...ARTIFACTS[0]!, id: "made-nimble", statPackage: undefined, rules: undefined, effects: [{ kind: "dodgeChance" as const, chance: 20 }] };
    ARTIFACTS.push(nimble);
    try {
      wearing(footwork, (f) => {
        f.hero.equippedArtifacts = artifactFixtures(nimble.id);
        store(f, 3);
        expect(struck(f, false).slice(0, 2)).toEqual([20 / 100, (10 + 3 * 3) / 100]);
      });
    } finally {
      ARTIFACTS.splice(ARTIFACTS.indexOf(nimble), 1);
    }
  });

  test("a dodge spends every Footing", () => {
    wearing(footwork, (f) => {
      store(f, 3);
      struck(f, true);
      expect(footing(f)).toBe(0);
    });
  });

  test("an evasion spends it too", () => {
    wearing(footwork, (f) => {
      store(f, 3);
      f.hero.aggro = 1_000_000;
      f.ctx.rng.next = () => 0;
      f.ctx.rng.weightedPick = <T>(items: readonly T[], weight: (item: T) => number) => items.reduce((best, item) => (weight(item) > weight(best) ? item : best));
      let sequence = 0;
      runMonsterTurn({ kind: "monster", id: f.foe.id }, f.combat, f.ctx, {
        beginAction: () => ({ sequence: ++sequence }) as ArtifactEventToken,
        onHostileStatus: () => false,
        onOrdinaryFear: () => 0,
        onInterceptionProposed: () => undefined,
        onHostileActionStarted: () => new Map(),
        onHostileDamage: () => {},
        onHostileHit: (_owner, _single, _damage, blocked) => blocked,
        onEvadableHit: () => true,
      });
      expect(footing(f)).toBe(0);
    });
  });

  test("so does a clone's blow", () => {
    wearing(footwork, (f) => {
      f.hero.level = 100;
      spawnAdditionalSummon({ kind: "summon", summonCastId: getClass("ninja").passiveSkill.cloneSummonCastId }, f.hero, f.combat, f.ctx, [], { fromPassive: true });
      store(f, 3);
      f.ctx.rng.chance = () => true;
      expect(interceptTarget(f.foe, f.hero, [], f.combat, f.ctx)).toBe(f.ctx.summons[0]!);
      expect(footing(f)).toBe(0);
    }, "ninja");
  });

  test("a miss of the attacker's own spends none", () => {
    wearing(footwork, (f) => {
      const restore = mockAll([[BALANCE.combat.accuracy, { baseHitPercent: 50, floorHitPercent: 50, certainHitGap: 1_000_000 }]]);
      try {
        store(f, 3);
        struck(f, true);
        expect(footing(f)).toBe(3);
      } finally {
        restore();
      }
    });
  });

  test("after a dodge the log promises the first turn, once, after the dodge itself", () => {
    wearing([sure, first], (f) => {
      struck(f, true);
      struck(f, true);
      const lines = f.combat.log.map((entry) => entry.text);
      const promise = t("combat.actsFirstNextRound", { actor: f.hero.name });
      expect(lines.filter((line) => line === promise)).toHaveLength(1);
      expect(lines.indexOf(promise)).toBe(lines.indexOf(t("combat.dodge", { target: f.hero.name, actor: f.foe.name })) + 1);
    });
  });

  test("the hero acts first in the next round alone, past every speed and Battle Ballad, also after a save", () => {
    const rouse = made("made-rouse", { target: "allAllies", isBuff: true, allyInitiativeBonus: 5000, effects: [] });
    carrying([sure, first], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      const [hero, ally, singer] = game.state.party as [Character, Character, Character];
      give(hero);
      const foe = spawnInto(game.ctx, "goblin");
      foe.maxHp = foe.hp = 1_000_000;
      const combat = (game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false));
      noteDodge(hero, combat);
      game.currentSaveSlot = "slot1";
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      const classSkills = getClass(singer.classId).skills;
      classSkills.push(rouse);
      try {
        const fought = loaded.state.combat!;
        loaded.ctx.rng.next = () => 0.5;
        loaded.ctx.rng.chance = () => false;
        for (const member of loaded.state.party) {
          member.speed = member.id === hero.id ? 1 : 500;
          member.hp = member.maxHp = 100_000;
        }
        loaded.ctx.monsters.find((m) => m.id === foe.id)!.speed = 1000;
        const order = () => {
          fought.queuedActions = [{ actor: { kind: "character", id: singer.id }, source: { kind: "skill", skillId: rouse.id }, targets: [{ kind: "character", id: ally.id }] }];
          resolveRound(fought, loaded.ctx);
          return fought.turnQueue.map((ref) => ref.id);
        };
        expect(order()[0]).toBe(hero.id);
        const next = order();
        expect(next[0]).not.toBe(hero.id);
        expect(next.indexOf(hero.id)).toBeGreaterThan(next.indexOf(ally.id));
      } finally {
        classSkills.splice(classSkills.indexOf(rouse), 1);
      }
    });
  });

  test("the forecast judges a hero who acts first this round by speed, like anyone else", () => {
    const haste = madeStatus("made-haste", { perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "speed", amount: 10 }] });
    const reel = made("made-reel", { target: "allAlliesAndEnemies", effects: [{ kind: "applyStatusEffect", statusEffectId: haste.id, durationTurns: 2, appliesToRelation: "ally" }] });
    STATUS_EFFECTS.push(haste);
    try {
      wearing([sure, first], (f) => {
        const singer = f.ctx.party.find((c) => c.id !== f.hero.id)!;
        f.hero.speed = 8;
        f.foe.speed = 14;
        expect(previewTempoCrossings(reel, singer, f.combat, f.ctx)).toContain(f.hero);
        noteDodge(f.hero, f.combat);
        expect(previewTempoCrossings(reel, singer, f.combat, f.ctx)).toContain(f.hero);
      });
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(haste), 1);
    }
  });

  test("the next direct hit is critical, and only that one of two", () => {
    const twice = made("made-twice", { effects: [HIT, HIT] });
    wearing([sure, keen], (f) => {
      struck(f, true);
      expect(f.act(twice)).toBe(critted + 100);
      expect(f.act(twice)).toBe(200);
    });
  });

  test("a heal, a miss, an item, a Command, a free cast and a channel pulse leave it waiting", () => {
    const mend = made("made-mend", { target: "self", effects: [{ kind: "heal", amount: 10, offenseMultiplierPercent: 0 }] });
    wearing([sure, keen], (f) => {
      struck(f, true);
      f.act(mend, f.hero);
      const restore = mockAll([[BALANCE.combat.accuracy, { baseHitPercent: 50, floorHitPercent: 50, certainHitGap: 1_000_000 }]]);
      try {
        f.ctx.rng.next = () => 0;
        expect(f.act(strike)).toBe(0);
        f.ctx.rng.next = () => 0.5;
      } finally {
        restore();
      }
      const plain = (skill: SkillDefinition) => f.lost(() => applySkillEffects(skill, f.hero, [f.foe], f.combat, f.ctx, f.combat.log));
      expect(plain(made("made-flask", { fromItem: true, effects: [HIT] }))).toBe(100);
      expect(plain(strike)).toBe(100);
      expect(f.lost(() => castOwnAction(strike, f.hero, [f.foe], f.combat, f.ctx, f.combat.log, { commandedOwnerId: f.hero.id }))).toBe(100);
      withMade(f.hero, [pulse], () => {
        applyStatusEffectToActor(f.hero, hold.id, 3, { log: [] });
        expect(f.lost(() => runCharacterTurn(f.ref, f.combat, f.ctx))).toBe(100);
        f.hero.activeStatusEffects = [];
      });
      expect(ready(f)).toBe(true);
      expect(f.act(strike)).toBe(critted);
      expect(ready(f)).toBeUndefined();
    });
  });

  test("a hit on a target picked by the effect takes it", () => {
    const rake = made("made-rake", { target: "self", effects: [{ ...HIT, target: "allEnemies" }] });
    wearing([sure, keen], (f) => {
      struck(f, true);
      expect(f.act(rake, f.hero)).toBe(critted);
      expect(ready(f)).toBeUndefined();
    });
  });

  test("the first thrown die takes it", () => {
    wearing([sure, keen], (f) => {
      withMade(f.hero, [throwing], () => {
        noteDodge(f.hero, f.combat);
        f.hero.dice = 2;
        expect(f.act(throwing)).toBe(critted + 100);
      });
    }, "jester");
  });

  test("a strike past a stack cap takes it", () => {
    wearing([sure, keen], (f) => {
      withMade(f.hero, [overfill], () => {
        const other = another(f);
        const lost = () => {
          const before = other.hp;
          f.act(overfill);
          return before - other.hp;
        };
        const plain = lost();
        noteDodge(f.hero, f.combat);
        expect(lost()).toBe(Math.round((plain * critted) / 100));
      });
    });
  });

  test("the lines it shows", () => {
    const line = (...effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("featherstep-training"), effects });
    expect(line({ kind: "dodgeChance", chance: 8 }, stores, feeds)).toBe("8% chance to dodge a direct hit. Each enemy action that hits you stores 1 Footing, up to 4. Each Footing adds 3%. A dodge spends it all.");
    expect(line(first)).toBe("After a dodge, you act first in the next round.");
    expect(line(keen)).toBe("After a dodge, your next direct hit is critical.");
  });
});

/** A real run, where skills are priced as the game prices them. */
function pricedFight(effects: AbilityEffect[], body: (f: ReturnType<typeof priced>) => void): void {
  carrying(effects, (give) => {
    const f = priced();
    give(f.hero);
    body(f);
  });
}

function priced() {
  const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
  const hero = game.state.party.find((c) => c.classId === "mage")!;
  const foe = spawnInto(game.ctx, "goblin");
  foe.maxHp = foe.hp = 1_000_000;
  const combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
  game.state.combat = combat;
  game.ctx.rng.next = () => 0.5;
  game.ctx.rng.chance = () => false;
  const known = hero.unlockedSkillIds.map((id) => getEffectiveSkill(getSkill(id), hero.level));
  const spell = known.find((s) => s.slot !== 0 && s.mpCost > 1 && s.target === "singleEnemy")!;
  const attack = known.find((s) => s.slot === 0)!;
  const ref: CombatantRef = { kind: "character", id: hero.id };
  hero.maxMp = 1000;
  /** Runs the skill as the hero's turn and returns the MP it took. */
  const spend = (skill: SkillDefinition, on = game): number => {
    const actor = on.state.party.find((c) => c.id === hero.id)!;
    actor.mp = 500;
    delete actor.cooldownsRemaining[skill.id];
    on.state.combat!.queuedActions = [{ actor: ref, source: { kind: "skill", skillId: skill.id }, targets: [{ kind: "monster", id: foe.id }] }];
    runCharacterTurn(ref, on.state.combat!, on.ctx);
    return 500 - actor.mp;
  };
  return { game, hero, foe, combat, ref, spell, attack, spend };
}

const off = (cost: number, percent: number) => Math.max(1, Math.ceil((cost * (100 - percent)) / 100));
const discount = (percent: number, after: "basicAttack" | "dodge" = "basicAttack"): AbilityEffect[] => [{ kind: "skillDiscount", percent, after }];

describe("a skill discount", () => {
  test("a basic attack makes the next skill cheaper, once", () => {
    pricedFight(discount(50), (f) => {
      const full = f.spell.mpCost;
      expect(f.spend(f.spell)).toBe(full);
      f.spend(f.attack);
      f.game.ctx.inventory["small-health-potion"] = 1;
      f.combat.queuedActions = [{ actor: f.ref, source: { kind: "item", itemId: "small-health-potion" }, targets: [f.ref] }];
      runCharacterTurn(f.ref, f.combat, f.game.ctx);
      for (let read = 0; read < 2; read++) expect(f.game.ctx.artifactPayment!(f.hero, f.spell, true).mp).toBe(off(full, 50));
      expect(f.spend(f.spell)).toBe(off(full, 50));
      expect(f.spend(f.spell)).toBe(full);
    });
  });

  test("lets a skill be queued with only the discounted price, and leaves a free one free", () => {
    pricedFight(discount(50), (f) => {
      f.spend(f.attack);
      expect(f.game.ctx.artifactPayment!(f.hero, f.attack, true).mp).toBe(0);
      f.hero.mp = off(f.spell.mpCost, 50) - 1;
      expect(checkSkillUsable(f.hero, f.spell, f.game.ctx)).not.toBeNull();
      f.hero.mp++;
      f.combat.queuedActions = [];
      expect(f.game.queue(f.ref, f.spell.id, [{ kind: "monster", id: f.foe.id }])).toBeNull();
    });
  });

  test("after a dodge is spent by the next action", () => {
    pricedFight(discount(50, "dodge"), (f) => {
      f.spend(f.attack);
      expect(skillDiscountPercent(f.hero, f.spell, f.combat)).toBe(0);
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, afterDodge: true } };
      expect(f.spend(f.spell)).toBe(off(f.spell.mpCost, 50));
      expect(f.spend(f.spell)).toBe(f.spell.mpCost);
    });
  });

  test("the cost in the skill list is the cost paid, also after a save and reload", () => {
    pricedFight(discount(50), (f) => {
      const price = off(f.spell.mpCost, 50);
      f.spend(f.attack);
      f.game.currentSaveSlot = "slot1";
      expect(saveRun(f.game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      loaded.ctx.rng.next = () => 0.5;
      loaded.ctx.rng.chance = () => false;
      const actor = loaded.state.party.find((c) => c.id === f.hero.id)!;
      actor.equippedAbilityId = f.hero.equippedAbilityId;
      const list = renderMain(loaded, { kind: "pickSkill", actorRef: f.ref });
      const text = typeof list === "string" ? list : list.chunks.map((chunk) => chunk.text).join("");
      expect(text).toContain(`${f.spell.name} (MP ${price}`);
      expect(renderMain(loaded, { kind: "skillDetail", actorRef: f.ref, skill: f.spell })).toContain(t("ui.skillMpCostLine", { mp: price }));
      expect(f.spend(f.spell, loaded)).toBe(price);
    });
  });

  test("stacks past the Artifact discount cap", () => {
    pricedFight(discount(50), (f) => {
      f.hero.equippedArtifacts = artifactFixtures(discountArtifact);
      const operation = getArtifact(discountArtifact).rules!.flatMap((r) => r.operations).find((o) => o.kind === "discountSkillMp")!;
      if (operation.kind !== "discountSkillMp") throw new Error("test setup: no discount");
      const cap = Math.floor(operation.percent / 2);
      const restore = mockAll([[BALANCE.artifacts, { mpDiscountCapPercent: cap }]]);
      try {
        const pricey = made("made-pricey", { mpCost: 100 });
        f.spend(f.attack);
        f.hero.mp = f.hero.maxMp;
        expect(f.game.ctx.artifactPayment!(f.hero, pricey, true).mp).toBe(off(off(pricey.mpCost, cap), 50));
      } finally {
        restore();
      }
    });
  });

  test("rounds a discounted price up", () => {
    pricedFight(discount(50), (f) => {
      f.spend(f.attack);
      expect(f.game.ctx.artifactPayment!(f.hero, made("made-odd", { mpCost: 5 }), true).mp).toBe(3);
    });
  });

  test("the bot plans a skill its MP covers only at the discounted price", () => {
    pricedFight(discount(50), (f) => {
      f.spend(f.attack);
      // One ally down puts the party in danger, so the bot spends on its dearest skill too.
      f.game.state.party.find((c) => c !== f.hero)!.isAlive = false;
      f.hero.unlockedSkillIds = [f.attack.id, f.spell.id];
      f.hero.mp = f.hero.maxMp = off(f.spell.mpCost, 50);
      const plan = planTurn(f.game, f.hero, ["striker"]);
      expect(plan.kind === "skill" && plan.skill.id).toBe(f.spell.id);
    });
  });

  test("leaves an Artifact discount that lowered nothing unused", () => {
    pricedFight(discount(50), (f) => {
      f.hero.equippedArtifacts = artifactFixtures(discountArtifact);
      const restore = mockAll([[BALANCE.artifacts, { mpDiscountCapPercent: 0 }]]);
      try {
        f.spend(f.attack);
        const full = f.spell.mpCost;
        f.hero.mp = f.hero.maxMp;
        const payment = f.game.ctx.artifactPayment!(f.hero, f.spell, false);
        expect(payment.mp).toBe(off(full, 50));
        payment.commit(beginArtifactEvent(f.game.state));
        expect(f.game.state.artifactRuntime!.rooms[JSON.stringify(f.game.state.currentRoomId)]!.rules).toEqual({});
      } finally {
        restore();
      }
    });
  });
});

describe("basic attack MP", () => {
  function recovered(effects: AbilityEffect[] | null, maxMp: number): number {
    let gained = 0;
    const run = (f: ReturnType<typeof priced>) => {
      f.hero.maxMp = maxMp;
      f.hero.mp = 0;
      f.combat.queuedActions = [{ actor: f.ref, source: { kind: "skill", skillId: f.attack.id }, targets: [{ kind: "monster", id: f.foe.id }] }];
      runCharacterTurn(f.ref, f.combat, f.game.ctx);
      gained = f.hero.mp;
    };
    if (effects) pricedFight(effects, run);
    else run(priced());
    return gained;
  }

  test("a basic attack recovers more MP", () => {
    const plain = recovered(null, 1000);
    expect(plain).toBeGreaterThan(1);
    expect(recovered([{ kind: "basicAttackMp", percent: 50 }], 1000)).toBe(Math.round(plain * 1.5));
  });

  test("never by less than 1 point", () => {
    expect(recovered([{ kind: "basicAttackMp", percent: 10 }], 10)).toBe(recovered(null, 10) + 1);
  });
});

test("a harmful price on the caster's side keeps a fractional potency", () => {
  const sap = madeStatus("made-sap", { perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "attack", amount: -1000 }] });
  STATUS_EFFECTS.push(sap);
  try {
    const f = fight();
    const before = (f.hero.attack = 5000);
    applyStatusEffectToActor(f.hero, sap.id, 2, { log: [], potencyPercent: 112.5, abilityOutputPercent: 0, abilityPotencyShare: 1 });
    expect(before - f.hero.attack).toBe(1125);
  } finally {
    STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(sap), 1);
  }
});

test("a save with a death burst whose output is not a number is refused", () => {
  const f = priced();
  spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, f.hero, f.combat, f.game.ctx, []);
  const burst = f.game.ctx.summons[0]!.deathBurst!;
  f.game.currentSaveSlot = "slot1";
  expect(saveRun(f.game)).not.toBeNull();
  expect(() => gameFromSave(loadSave("slot1"), "slot1")).not.toThrow();
  burst.outputPercent = "a lot" as unknown as number;
  expect(saveRun(f.game)).not.toBeNull();
  expect(() => gameFromSave(loadSave("slot1"), "slot1")).toThrow();
});

const brace = madeStatus("made-brace", { endsWithCombat: true, stackable: true, maxStacks: 5, tickCategory: "special", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "defense", amount: 10 }] });
const monsterHit = sk("made-monster-hit", { effects: [HIT] }) as SkillDefinition;
const monsterFlurry = sk("made-monster-flurry", { effects: [HIT, HIT, HIT] }) as SkillDefinition;

/**
 * A real run against one monster that only uses `skill`, with `hero` the lone survivor unless the body revives others.
 * `foeTurn` runs the monster's turn alone; `round` runs a whole round with the game's own Artifact hooks.
 */
function besieged(body: (f: ReturnType<typeof siege>) => void, skill: SkillDefinition = monsterHit, classId = "knight", allyId?: string): void {
  STATUS_EFFECTS.push(brace, burn, ward, daze);
  try {
    withFixture([skill], { roles: ["normal"], actionWeights: { normal: { [skill.id]: 1 } } }, () => body(siege(classId, allyId)));
  } finally {
    for (const status of [brace, burn, ward, daze]) STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(status), 1);
  }
}

function siege(classId: string, allyId?: string) {
  const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
  const hero = game.state.party.find((c) => c.classId === classId)!;
  for (const other of game.state.party) if (other !== hero && other.classId !== allyId) other.isAlive = false;
  const foe = spawnInto(game.ctx, "fixture-boss");
  foe.maxHp = foe.hp = 1_000_000;
  const combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
  game.state.combat = combat;
  game.ctx.rng.next = () => 0.5;
  game.ctx.rng.chance = () => false;
  hero.hp = hero.maxHp = 10_000;
  hero.defense = 0;
  const ref: CombatantRef = { kind: "monster", id: foe.id };
  const lost = (body: () => void): number => {
    hero.defense = 0;
    const before = hero.hp;
    body();
    return before - hero.hp;
  };
  const foeTurn = () => lost(() => runMonsterTurn(ref, combat, game.ctx));
  const round = () => lost(() => game.resolve());
  return { game, combat, hero, foe, ref, foeTurn, round, lost };
}

/** An ability's shield no blow in these tests can empty. */
const cover = (hero: Character) => (hero.artifactShields = [{ artifactInstanceId: "made", amount: 100_000, ofAbility: true }]);

const stacksOf = (hero: Character, id: string) => hero.activeStatusEffects.find((s) => s.statusEffectId === id)?.stacks ?? 0;
const braced = (durationTurns: number): AbilityEffect[] => [{ kind: "statusOnHitTaken", statusEffectId: brace.id, durationTurns }];

describe("a status for every blow taken", () => {
  test("each enemy action that hits adds one stack, a three-hit skill included", () => {
    carrying(braced(1), (give) => besieged((f) => {
      give(f.hero);
      f.foeTurn();
      expect(stacksOf(f.hero, brace.id)).toBe(1);
      expect(f.hero.maxHp - f.hero.hp).toBe(300);
      f.foeTurn();
      expect(stacksOf(f.hero, brace.id)).toBe(2);
    }, monsterFlurry));
  });

  test("a miss adds none, a hit a shield takes whole adds one", () => {
    carrying(braced(1), (give) => besieged((f) => {
      give(f.hero);
      f.game.ctx.rng.next = () => 0;
      const restore = mockAll([[BALANCE.combat.accuracy, { floorHitPercent: 90 }]]);
      try {
        f.hero.speed = 1000;
        expect(f.foeTurn()).toBe(0);
      } finally {
        restore();
      }
      expect(stacksOf(f.hero, brace.id)).toBe(0);
      f.game.ctx.rng.next = () => 0.5;
      f.hero.speed = 1;
      applyStatusEffectToActor(f.hero, ward.id, 3, { log: [] });
      f.hero.activeStatusEffects.find((s) => s.statusEffectId === ward.id)!.shieldRemaining = 1000;
      expect(f.foeTurn()).toBe(0);
      expect(stacksOf(f.hero, brace.id)).toBe(1);
      f.hero.activeStatusEffects = [];
      cover(f.hero);
      expect(f.foeTurn()).toBe(0);
      expect(stacksOf(f.hero, brace.id)).toBe(1);
    }));
  });

  test("damage over time adds none, and a bearer who falls gets nothing", () => {
    carrying(braced(1), (give) => besieged((f) => {
      give(f.hero);
      applyStatusEffectToActor(f.hero, burn.id, 3, { log: [] });
      applyStatusEffectToActor(f.foe, daze.id, 3, { log: [] });
      expect(f.round()).toBeGreaterThan(0);
      expect(stacksOf(f.hero, brace.id)).toBe(0);
      f.foe.activeStatusEffects = [];
      f.hero.hp = 1;
      f.foeTurn();
      expect(f.hero.hp).toBe(0);
      expect(stacksOf(f.hero, brace.id)).toBe(0);
    }));
  });

  test("a blow taken for an ally counts", () => {
    carrying(braced(1), (give) => besieged((f) => {
      const ally = f.game.state.party.find((c) => c.classId === "mage")!;
      ally.maxHp = 10_000;
      ally.hp = 1000;
      // The monster goes for the highest aggro.
      ally.aggro = 1_000_000;
      f.hero.aggro = 0;
      give(f.hero);
      f.hero.level = 100;
      expect(f.foeTurn()).toBeGreaterThan(0);
      expect(ally.hp).toBeLessThan(1000);
      expect(f.combat.damageShares?.[f.hero.id]?.uses).toBe(1);
      expect(stacksOf(f.hero, brace.id)).toBe(1);
      expect(stacksOf(ally, brace.id)).toBe(0);
    }, monsterHit, "paladin", "mage"));
  });

  test.each([["until the next turn ends", 1, false], ["for the whole fight", BALANCE.combat.statusLastsFightFromTurns, true]])("a stack held %s lasts that long", (_, turns, lasting) => {
    const held = (heroFirst: boolean): number[] => {
      const counts: number[] = [];
      carrying(braced(turns), (give) => besieged((f) => {
        give(f.hero);
        f.hero.speed = heroFirst ? 1000 : 1;
        f.round();
        counts.push(stacksOf(f.hero, brace.id));
        applyStatusEffectToActor(f.foe, daze.id, 9, { log: [] });
        for (let i = 0; i < 2; i++) {
          f.round();
          counts.push(stacksOf(f.hero, brace.id));
        }
        clearCombatResources(f.game.ctx);
        counts.push(stacksOf(f.hero, brace.id));
      }));
      return counts;
    };
    expect(held(false)).toEqual(lasting ? [1, 1, 1, 0] : [0, 0, 0, 0]);
    expect(held(true)).toEqual(lasting ? [1, 1, 1, 0] : [1, 0, 0, 0]);
  });
});

const missing = (benefit: "mitigation" | "output" | "debuffResist", percent: number): AbilityEffect => ({ kind: "missingHp", benefit, percent });

describe("missing HP", () => {
  test.each([["a skill", monsterHit], ["a basic attack", undefined]])("the less HP, the less damage from %s, in a straight line", (_, skill) => {
    carrying([missing("mitigation", 40)], (give) => besieged((f) => {
      const at = (share: number) => {
        f.hero.hp = f.hero.maxHp * share;
        return f.round();
      };
      if (!skill) f.foe.skillCooldowns = { [monsterHit.id]: 99 };
      const plain = at(1);
      give(f.hero);
      expect(at(1)).toBe(plain);
      expect(at(0.5)).toBe(Math.round(plain * 0.8));
      expect(at(0.25)).toBe(Math.round(plain * 0.7));
    }, skill ?? { ...monsterHit, cooldownTurns: 99 }));
  });

  test("is read again for every hit of a flurry", () => {
    carrying([missing("mitigation", 40)], (give) => besieged((f) => {
      give(f.hero);
      f.hero.maxHp = 400;
      f.hero.hp = 300;
      let hp = f.hero.hp;
      const hits = [1, 2, 3].map(() => {
        const dealt = 100 - Math.round(100 * 0.4 * (1 - hp / f.hero.maxHp));
        hp -= dealt;
        return dealt;
      });
      expect(hits[0]!).toBeGreaterThan(hits[1]!);
      expect(hits[1]!).toBeGreaterThan(hits[2]!);
      expect(f.round()).toBe(hits[0]! + hits[1]! + hits[2]!);
    }, monsterFlurry));
  });

  test("leaves reflected damage alone", () => {
    const thorns = madeStatus("made-thorns", { reflectDamagePercent: 100 });
    STATUS_EFFECTS.push(thorns);
    try {
      const reflected = (effects: AbilityEffect[]): number => {
        let taken = 0;
        carrying(effects, (give) => besieged((f) => {
          give(f.hero);
          applyStatusEffectToActor(f.foe, daze.id, 9, { log: [] });
          applyStatusEffectToActor(f.foe, thorns.id, 9, { log: [] });
          f.hero.hp = 1000;
          const attack = f.hero.unlockedSkillIds.find((id) => getSkill(id).slot === 0)!;
          expect(f.game.queue({ kind: "character", id: f.hero.id }, attack, [f.ref])).toBeNull();
          taken = f.round();
        }));
        return taken;
      };
      const plain = reflected([]);
      expect(plain).toBeGreaterThan(1);
      expect(reflected([missing("mitigation", 40)])).toBe(plain);
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(thorns), 1);
    }
  });

  test("leaves damage over time alone", () => {
    carrying([missing("mitigation", 40)], (give) => besieged((f) => {
      applyStatusEffectToActor(f.hero, burn.id, 9, { log: [] });
      applyStatusEffectToActor(f.foe, daze.id, 9, { log: [] });
      f.hero.hp = 1000;
      const plain = f.round();
      give(f.hero);
      expect(f.round()).toBe(plain);
    }));
  });

  test("with an Artifact it stops at the shared cap", () => {
    const mantle = getArtifact("leaden-mantle");
    const operation = mantle.rules![0]!.operations[0]!;
    if (operation.kind !== "mitigateAtLowHp") throw new Error("test setup: no low HP mitigation");
    const cap = operation.percent + 5;
    const restore = mockAll([[BALANCE.artifacts, { mitigationCapPercent: cap }]]);
    try {
      carrying([missing("mitigation", 60)], (give) => besieged((f) => {
        f.hero.equippedArtifacts = artifactFixtures(mantle.id);
        const low = () => {
          f.hero.hp = 1000;
          return f.round();
        };
        expect(low()).toBe(Math.round(100 * (1 - operation.percent / 100)));
        give(f.hero);
        expect(low()).toBe(100 - cap);
      }));
    } finally {
      restore();
    }
  });

  test("output and resistance follow it too", () => {
    carrying([missing("output", 40), missing("debuffResist", 30)], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [strike], () => {
        expect(f.act(strike)).toBe(100);
        expect(debuffResistPercent(f.hero)).toBe(0);
        f.hero.hp = f.hero.maxHp / 2;
        expect(f.act(strike)).toBe(percentMore(20));
        expect(debuffResistPercent(f.hero)).toBe(15);
      });
    });
  });
});

describe("healing at the start of a turn", () => {
  test("is a share of base max HP, stunned or not, and sets off no Artifact", () => {
    carrying([{ kind: "turnStartHeal", percent: 10 }], (give) => besieged((f) => {
      give(f.hero);
      f.hero.equippedArtifacts = artifactFixtures(ARTIFACTS.find((a) => a.rules?.some((r) => r.operations.some((o) => o.kind === "healAndShieldVulnerable")))!.id);
      applyStatusEffectToActor(f.foe, daze.id, 9, { log: [] });
      const heal = Math.round(characterBaseStats(f.hero).maxHp / 10);
      f.hero.hp = 1;
      f.round();
      expect(f.hero.hp).toBe(1 + heal);
      expect(f.combat.log.some((line) => line.kind === "heal" && line.text.includes(String(heal)))).toBe(true);
      applyStatusEffectToActor(f.hero, daze.id, 9, { log: [] });
      f.round();
      expect(f.hero.hp).toBe(1 + heal * 2);
      expect(f.hero.artifactShields ?? []).toEqual([]);
    }));
  });
});

describe("a healing bonus", () => {
  const bonus: AbilityEffect[] = [{ kind: "healingBonus", percent: 50 }];
  const mend = made("made-mend", { target: "singleAlly", effects: [{ kind: "heal", amount: 100 }] });
  const mending = madeStatus("made-mending", { tickCategory: "dot", perTurnEffects: [{ kind: "heal", amount: 100 }] });
  const linger = made("made-linger", { target: "singleAlly", effects: [{ kind: "applyStatusEffect", statusEffectId: mending.id, durationTurns: 3, healOnApply: true }] });

  function healers(body: (f: ReturnType<typeof fight>, ally: Character) => void): void {
    carrying(bonus, (give) => {
      const f = fight("acolyte");
      const ally = f.ctx.party.find((c) => c.classId === "knight")!;
      ally.maxHp = 10_000;
      for (const hero of [f.hero, ally]) give(hero);
      STATUS_EFFECTS.push(mending);
      try {
        withMade(f.hero, [mend, linger], () => body(f, ally));
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(mending), 1);
      }
    });
  }

  const gained = (who: Character, body: () => void): number => {
    who.hp = 1000;
    body();
    return who.hp - 1000;
  };

  test("raises what is given and what is received, once each", () => {
    healers((f, ally) => {
      expect(gained(ally, () => f.act(mend, ally))).toBe(225);
      expect(gained(f.hero, () => f.act(mend, f.hero))).toBe(150);
      ally.equippedAbilityId = null;
      expect(gained(ally, () => f.act(mend, ally))).toBe(150);
    });
  });

  test("follows healing over time, the pulse on landing included", () => {
    healers((f, ally) => {
      expect(gained(ally, () => f.act(linger, ally))).toBe(225);
      expect(gained(ally, () => tickDotEffects(ally, { log: [], party: f.ctx.party }))).toBe(225);
      expect(gained(f.hero, () => f.act(linger, f.hero))).toBe(150);
      expect(gained(f.hero, () => tickDotEffects(f.hero, { log: [], party: f.ctx.party }))).toBe(150);
    });
  });

  test("reaches lifesteal and the other heals that skip the resolver", () => {
    carrying([...bonus, { kind: "lifesteal", percent: 100 }, { kind: "healOnKill", amount: 100 }], (give) => {
      const f = fight();
      give(f.hero);
      expect(gained(f.hero, () => applyArtifactLifesteal(f.hero, 100, []))).toBe(150);
      expect(gained(f.hero, () => applyArtifactHealOnKill(f.hero, []))).toBe(150);
    });
    healers((f, ally) => {
      expect(gained(ally, () => shareLifesteal(f.hero, 200, 50, f.combat, f.ctx, []))).toBe(225);
      ally.activeStatusEffects = [{ statusEffectId: graceStatus, turnsRemaining: 1, durationTurns: 1, woundGrace: { restorePercent: 100, capMaxHpPercent: 100, fearRelief: 0 } }];
      expect(gained(ally, () => {
        noteDirectHit(ally, 100);
        resolveWoundGrace([ally], f.combat);
      })).toBe(150);
    });
  });
});

const graceStatus = STATUS_EFFECTS.find((s) => s.restoresAfterAttack)!.id;

describe("a healing bonus on the other heals", () => {
  const bonus: AbilityEffect[] = [{ kind: "healingBonus", percent: 50 }];

  test("reaches an Artifact's heal", () => {
    const artifact = ARTIFACTS.find((a) => a.rules?.some((r) => r.event === "ownerTurnEnded" && r.operations[0]!.kind === "healBaseHpPercent"))!;
    /** What two rounds heal a badly hurt wearer: the Artifact waits for the second turn. */
    const healed = (effects: AbilityEffect[]): number => {
      let gained = 0;
      carrying(effects, (give) => besieged((f) => {
        applyStatusEffectToActor(f.foe, daze.id, 9, { log: [] });
        f.hero.equippedArtifacts = artifactFixtures(artifact.id);
        give(f.hero);
        f.hero.hp = 1000;
        f.round();
        f.round();
        gained = f.hero.hp - 1000;
      }));
      return gained;
    };
    const plain = healed([]);
    expect(plain).toBeGreaterThan(0);
    expect(healed(bonus)).toBe(Math.round(plain * 1.5));
  });

  test("reaches an Artifact's turn-start heal", () => {
    const artifact = ARTIFACTS.find((a) => a.rules?.some((r) => r.operations[0]!.kind === "purgeAndHealAtTurnStart"))!;
    const healed = (effects: AbilityEffect[]): number => {
      let gained = 0;
      carrying(effects, (give) => besieged((f) => {
        applyStatusEffectToActor(f.foe, daze.id, 9, { log: [] });
        f.hero.equippedArtifacts = artifactFixtures(artifact.id);
        give(f.hero);
        applyStatusEffectToActor(f.hero, daze.id, 9, { log: [] });
        f.hero.hp = 1000;
        f.round();
        gained = f.hero.hp - 1000;
      }));
      return gained;
    };
    const plain = healed([]);
    expect(plain).toBeGreaterThan(0);
    expect(healed(bonus)).toBe(Math.round(plain * 1.5));
  });

  test("reaches Emergency Repair", () => {
    const cls = CLASSES.find((c) => c.passiveSkill.ranks.some((r) => r.emergencyRepair))!;
    carrying(bonus, (give) => {
      const f = fight(cls.id);
      f.hero.level = 100;
      const tokens = cls.passiveSkill.rankTokens!.statusEffectId;
      const gain = () => {
        f.hero.hp = 1;
        delete f.hero.emergencyRepair;
        f.hero.activeStatusEffects = [{ statusEffectId: tokens, stacks: 9 }];
        noteDirectHit(f.hero);
        runEmergencyRepairs(f.ctx.party, f.combat);
        return f.hero.hp - 1;
      };
      const plain = gain();
      expect(plain).toBeGreaterThan(0);
      give(f.hero);
      expect(gain()).toBe(Math.round(plain * 1.5));
    });
  });

  test("on a status put on an ally is saved, and a broken one is refused", () => {
    const f = priced();
    f.hero.activeStatusEffects = [{ statusEffectId: "regeneration", turnsRemaining: 2, durationTurns: 2, healingGivenPercent: 15 }];
    expect(isSaveStateValid(f.game.state)).toBe(true);
    f.hero.activeStatusEffects[0]!.healingGivenPercent = "a lot" as unknown as number;
    expect(isSaveStateValid(f.game.state)).toBe(false);
  });
});

describe("Fear resistance for the whole party", () => {
  const shelter = (percent: number): AbilityEffect => ({ kind: "partyFearResist", percent });

  test("the whole party gains less Fear while the bearer lives, and not after", () => {
    carrying([shelter(20)], (give) => {
      const f = fight();
      const ally = f.ctx.party.find((c) => c !== f.hero)!;
      const gains = () => [f.hero, ally].map((c) => resistedFearGain(c, 10, NEUTRAL_FAITH, f.ctx.party));
      expect(gains()).toEqual([10, 10]);
      give(f.hero);
      expect(gains()).toEqual([8, 8]);
      f.hero.isAlive = false;
      expect(resistedFearGain(ally, 10, NEUTRAL_FAITH, f.ctx.party)).toBe(10);
    });
  });

  test("adds to a hero's own resistance as resistances already add", () => {
    carrying([{ kind: "fearResist", percent: 10 }, shelter(20)], (give) => {
      const f = fight();
      give(f.hero);
      expect(resistedFearGain(f.hero, 10, NEUTRAL_FAITH, f.ctx.party)).toBe(7);
    });
  });

  test("covers the Fear of a blow, of a round and of a skill", () => {
    carrying([shelter(50)], (give) => {
      const f = fight();
      const ally = f.ctx.party.find((c) => c !== f.hero)!;
      const taken = () => {
        const gain = (body: () => void): number => {
          ally.survival.fear = 0;
          body();
          return ally.survival.fear;
        };
        return [
          gain(() => applyHitFear(ally, 1, NEUTRAL_FAITH, f.ctx.party)),
          gain(() => applyRoundFear(ally, 1, NEUTRAL_FAITH, f.ctx.party)),
          gain(() => resolveSkillEffect({ kind: "modifyStat", stat: "fear", amount: 10 }, f.foe, ally, { log: [], faith: NEUTRAL_FAITH, party: f.ctx.party })),
        ];
      };
      const plain = taken();
      give(f.hero);
      expect(taken()).toEqual(plain.map((amount) => roundFear(amount / 2)));
    });
  });
});

describe("helping an ally", () => {
  const ease: AbilityEffect = { kind: "easeFear", amount: 3 };
  const spur = (percent: number): AbilityEffect => ({ kind: "helpedOutput", percent });
  const mend: SkillEffect = { kind: "heal", amount: 100 };
  const cheer: SkillEffect = { kind: "applyStatusEffect", statusEffectId: might.id, durationTurns: 2 };
  const aid = made("made-aid", { target: "singleAlly", effects: [mend, cheer] });

  function helping(effects: AbilityEffect[], body: (f: ReturnType<typeof fight>, ally: Character) => void): void {
    carrying(effects, (give) => {
      const f = fight("acolyte");
      give(f.hero);
      const ally = f.ctx.party.find((c) => c.classId === "knight")!;
      for (const c of f.ctx.party) c.survival.fear = 50;
      withMade(f.hero, [aid, strike], () => body(f, ally));
    });
  }

  const strikes = (f: ReturnType<typeof fight>, who: Character) =>
    f.lost(() => castOwnAction(strike, who, [f.foe], f.combat, f.ctx, f.combat.log));

  test("a skill on an ally eases its Fear once, however many effects it has", () => {
    helping([ease], (f, ally) => {
      f.act(aid, ally);
      expect(ally.survival.fear).toBe(47);
      expect(f.combat.log.filter((line) => line.text.includes(ally.name) && line.text.includes(t("resolver.statLabelFear")))).toHaveLength(1);
      expect(f.combat.abilityFight?.[ally.id]).toBeUndefined();
    });
  });

  test.each<[string, SkillEffect]>([
    ["a heal at full HP", mend],
    ["a helpful status", cheer],
    ["a shield", { kind: "applyStatusEffect", statusEffectId: ward.id, durationTurns: 2 }],
    ["a cleanse", { kind: "removeStatusEffect" }],
    ["MP", { kind: "restoreMp", amount: 5 }],
  ])("%s is help", (_, effect) => {
    helping([ease], (f, ally) => {
      ally.hp = ally.maxHp;
      f.act(made("made-one", { target: "singleAlly", effects: [effect] }), ally);
      expect(ally.survival.fear).toBe(47);
    });
  });

  test("a skill that eases Fear itself is help too", () => {
    helping([ease], (f, ally) => {
      f.act(made("made-calm", { target: "singleAlly", effects: [{ kind: "modifyStat", stat: "fear", amount: -10 }] }), ally);
      expect(ally.survival.fear).toBe(37);
    });
  });

  test.each<[string, SkillEffect]>([
    ["an effect that failed its roll", { ...mend, chance: 0 }],
    ["a harmful status", { kind: "applyStatusEffect", statusEffectId: daze.id, durationTurns: 2 }],
  ])("%s helps nobody", (_, effect) => {
    helping([ease, spur(25)], (f, ally) => {
      f.act(made("made-none", { target: "singleAlly", effects: [effect] }), ally);
      expect(ally.survival.fear).toBe(50);
      expect(f.combat.abilityFight).toBeUndefined();
    });
  });

  test("a skill for the whole party helps each ally", () => {
    helping([ease, spur(25)], (f) => {
      const song = made("made-song", { target: "allAllies", effects: [cheer] });
      castOwnAction(song, f.hero, f.ctx.party, f.combat, f.ctx, f.combat.log);
      const others = f.ctx.party.filter((c) => c !== f.hero);
      expect(others.map((c) => c.survival.fear)).toEqual(others.map(() => 47));
      expect(f.hero.survival.fear).toBe(50);
      expect(Object.keys(f.combat.abilityFight!).sort()).toEqual(others.map((c) => c.id).sort());
    });
  });

  test("an effect aimed past the skill's targets helps too", () => {
    helping([ease], (f, ally) => {
      f.act(made("made-both", { target: "singleEnemy", effects: [HIT, { ...cheer, target: "allAllies" }] }));
      expect(ally.survival.fear).toBe(47);
      expect(f.hero.survival.fear).toBe(50);
    });
  });

  test("a share of lifesteal is help", () => {
    helping([ease], (f, ally) => {
      f.act(made("made-drink", { effects: [{ ...HIT, lifestealPercent: 100, lifestealPartySharePercent: 50 } as SkillEffect] }));
      expect(ally.survival.fear).toBe(47);
    });
  });

  test("a helped ally's next action is stronger, and the one after is not", () => {
    helping([spur(25)], (f, ally) => {
      f.act(aid, ally);
      ally.activeStatusEffects = [];
      expect(strikes(f, ally)).toBe(percentMore(25));
      expect(strikes(f, ally)).toBe(100);
    });
  });

  test("help from two heroes does not add up", () => {
    helping([spur(25)], (f, ally) => {
      carrying([spur(10)], (give) => {
        const second = f.ctx.party.find((c) => c !== f.hero && c !== ally)!;
        give(second);
        f.act(aid, ally);
        castOwnAction(aid, second, [ally], f.combat, f.ctx, f.combat.log);
        ally.activeStatusEffects = [];
        expect(strikes(f, ally)).toBe(percentMore(25));
      });
    });
  });

  test("a skill on oneself helps nobody", () => {
    helping([ease, spur(25)], (f) => {
      f.act(aid, f.hero);
      expect(f.hero.survival.fear).toBe(50);
      expect(f.combat.abilityFight).toBeUndefined();
    });
  });

  test.each<[string, Partial<SkillDefinition>, boolean]>([["a basic attack", { slot: 0, mpCost: 0 }, true], ["a cast that is not the hero's own action", {}, false]])("%s helps nobody", (_, over, ownAction) => {
    helping([ease, spur(25)], (f, ally) => {
      const skill = made("made-quiet", { target: "singleAlly", effects: [mend], ...over });
      (ownAction ? castOwnAction : applySkillEffects)(skill, f.hero, [ally], f.combat, f.ctx, f.combat.log);
      expect(ally.survival.fear).toBe(50);
      expect(f.combat.abilityFight?.[ally.id]).toBeUndefined();
    });
  });
});

describe("after a dodge", () => {
  const afterDodge: AbilityEffect[] = [
    { kind: "output", percent: 20, after: "dodge" },
    { kind: "skillDiscount", percent: 50, after: "dodge" },
  ];
  const sure: AbilityEffect = { kind: "dodgeChance", chance: 100 };

  /** A fight whose next rolls all succeed or fail, with the hero carrying `effects`. */
  function dodging(effects: AbilityEffect[], body: (f: ReturnType<typeof fight>) => void, classId = "knight"): void {
    carrying(effects, (give) => {
      const f = fight(classId);
      give(f.hero);
      f.foe.speed = 0;
      body(f);
    });
  }

  /** The foe's plain attack, aimed at the hero. */
  function struck(f: ReturnType<typeof fight>, rolls: boolean): void {
    f.hero.aggro = 1_000_000;
    f.ctx.rng.next = () => 0;
    f.ctx.rng.chance = () => rolls;
    f.ctx.rng.weightedPick = <T>(items: readonly T[], weight: (item: T) => number) => items.reduce((best, item) => (weight(item) > weight(best) ? item : best));
    runMonsterTurn({ kind: "monster", id: f.foe.id }, f.combat, f.ctx);
    f.ctx.rng.chance = () => false;
    f.ctx.rng.next = () => 0.5;
  }

  const waiting = (f: ReturnType<typeof fight>) => f.combat.abilityFight?.[f.hero.id]?.afterDodge;

  function basicStrikes(f: ReturnType<typeof fight>): number {
    return f.lost(() => castOwnAction(basic, f.hero, [f.foe], f.combat, f.ctx, f.combat.log));
  }

  test("the next action is stronger, and only that one", () => {
    dodging([sure, ...afterDodge], (f) => {
      struck(f, true);
      struck(f, true);
      expect(waiting(f)).toBe(true);
      expect(basicStrikes(f)).toBe(percentMore(20));
      expect(basicStrikes(f)).toBe(100);
    });
  });

  test("a status's dodge, as Smoke Cover gives, counts", () => {
    dodging(afterDodge, (f) => {
      const smoke = madeStatus("made-smoke", { dodgePercent: 100 });
      STATUS_EFFECTS.push(smoke);
      try {
        applyStatusEffectToActor(f.hero, smoke.id, 3, { log: [] });
        struck(f, true);
        expect(waiting(f)).toBe(true);
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(smoke), 1);
      }
    });
  });

  test("a skill that dodged is a dodge too", () => {
    dodging([sure, ...afterDodge], (f) => {
      const jab = { id: "made-jab", name: "Jab", target: "singleEnemy", effects: [HIT] };
      withFixture([jab], {}, () => {
        const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
        f.ctx.monsters.push(boss);
        f.combat.combatants.push({ ref: { kind: "monster", id: boss.id }, speed: 0 });
        f.hero.aggro = 1_000_000;
        f.ctx.rng.next = () => 0;
        f.ctx.rng.chance = () => true;
        applySkillEffects(MONSTER_SKILLS.find((skill) => skill.id === jab.id)!, boss, [f.hero], f.combat, f.ctx, f.combat.log);
        expect(waiting(f)).toBe(true);
      });
    });
  });

  test("an Artifact's evasion counts", () => {
    dodging(afterDodge, (f) => {
      f.hero.aggro = 1_000_000;
      f.ctx.rng.next = () => 0;
      f.ctx.rng.weightedPick = <T>(items: readonly T[], weight: (item: T) => number) => items.reduce((best, item) => (weight(item) > weight(best) ? item : best));
      let sequence = 0;
      runMonsterTurn({ kind: "monster", id: f.foe.id }, f.combat, f.ctx, {
        beginAction: () => ({ sequence: ++sequence }) as ArtifactEventToken,
        onHostileStatus: () => false,
        onOrdinaryFear: () => 0,
        onInterceptionProposed: () => undefined,
        onHostileActionStarted: () => new Map(),
        onHostileDamage: () => {},
        onHostileHit: (_owner, _single, _damage, blocked) => blocked,
        onEvadableHit: () => true,
      });
      expect(f.hero.hp).toBe(f.hero.maxHp);
      expect(waiting(f)).toBe(true);
    });
  });

  test("a miss of the attacker's own is no dodge", () => {
    dodging([sure, ...afterDodge], (f) => {
      const restore = mockAll([[BALANCE.combat.accuracy, { baseHitPercent: 50, floorHitPercent: 50, certainHitGap: 1_000_000 }]]);
      try {
        f.hero.aggro = 1_000_000;
        f.ctx.rng.next = () => 0;
        f.ctx.rng.weightedPick = <T>(items: readonly T[], weight: (item: T) => number) => items.reduce((best, item) => (weight(item) > weight(best) ? item : best));
        runMonsterTurn({ kind: "monster", id: f.foe.id }, f.combat, f.ctx);
        expect(f.combat.log.some((line) => line.text === t("combat.missed", { source: f.foe.name, target: f.hero.name }))).toBe(true);
        expect(waiting(f)).toBeUndefined();
      } finally {
        restore();
      }
    });
  });

  test("a hero whose ability does not wait for a dodge keeps nothing", () => {
    dodging([sure], (f) => {
      struck(f, true);
      expect(f.combat.abilityFight).toBeUndefined();
    });
  });

  test("a clone that takes the blow counts for its owner, and a blow aimed at the clone does not", () => {
    dodging(afterDodge, (f) => {
      f.hero.level = 100;
      const passive = getClass("ninja").passiveSkill;
      spawnAdditionalSummon({ kind: "summon", summonCastId: passive.cloneSummonCastId }, f.hero, f.combat, f.ctx, [], { fromPassive: true });
      const clone = f.ctx.summons[0]!;
      clone.hp = clone.maxHp = 1_000_000;
      interceptTarget(f.foe, clone, [], f.combat, f.ctx);
      expect(waiting(f)).toBeUndefined();
      f.ctx.rng.chance = () => true;
      expect(interceptTarget(f.foe, f.hero, [], f.combat, f.ctx)).toBe(clone);
      expect(waiting(f)).toBe(true);
    }, "ninja");
  });

  test("a clone standing in for an ally credits the ally, not its owner", () => {
    carrying(afterDodge, (give) => {
      const f = fight("ninja");
      f.hero.level = 100;
      const ally = f.ctx.party.find((c) => c.classId === "knight")!;
      give(ally);
      give(f.hero);
      ally.hp = 1;
      spawnAdditionalSummon({ kind: "summon", summonCastId: getClass("ninja").passiveSkill.cloneSummonCastId }, f.hero, f.combat, f.ctx, [], { fromPassive: true });
      f.ctx.rng.chance = () => true;
      expect(interceptTarget(f.foe, ally, [], f.combat, f.ctx)).toBe(f.ctx.summons[0]!);
      expect(f.combat.abilityFight?.[ally.id]?.afterDodge).toBe(true);
      expect(f.combat.abilityFight?.[f.hero.id]).toBeUndefined();
    });
  });

  test("an output that waits for a basic attack keeps nothing from a dodge", () => {
    dodging([sure, { kind: "output", percent: 20, after: "basicAttack" }], (f) => {
      struck(f, true);
      expect(f.combat.abilityFight).toBeUndefined();
    });
  });

  test("the next skill costs less, and that dodge is spent", () => {
    pricedFight(afterDodge, (f) => {
      const full = f.spell.mpCost;
      noteDodge(f.hero, f.combat);
      expect(f.spend(f.spell)).toBe(off(full, 50));
      expect(f.spend(f.spell)).toBe(full);
    });
  });
});

describe("drawing life", () => {
  const poison: AbilityEffect = { kind: "statusLifesteal", percent: 10 };
  const servant: AbilityEffect = { kind: "summonLifesteal", percent: 10 };
  const ward10: AbilityEffect = { kind: "overhealShield", percent: 50, capPercent: 10 };
  const direct: AbilityEffect = { kind: "lifesteal", percent: 10 };

  function hurt(hero: Character): () => number {
    hero.hp = 1000;
    return () => hero.hp - 1000;
  }

  const shields = (hero: Character) => (hero.artifactShields ?? []).reduce((total, shield) => total + shield.amount, 0);

  const tick = (f: ReturnType<typeof fight>) => tickDotEffects(f.foe, { log: f.combat.log, party: f.ctx.party });

  function inflict(f: ReturnType<typeof fight>, status: StatusEffectDefinition, by: Character, turns = 5): void {
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: status.id, durationTurns: turns }, by, f.foe, { log: [] });
  }

  test("a tick heals whoever applied it, and nobody once they have fallen", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        const gained = hurt(f.hero);
        inflict(f, burn, f.hero);
        tick(f);
        expect(gained()).toBe(10);
        expect(f.combat.log.at(-1)!.text).toBe(t("combat.lifesteal", { bearer: f.hero.name, amount: 10 }));
        f.hero.isAlive = false;
        tick(f);
        expect(gained()).toBe(10);
      });
    });
  });

  test("a tick heals by the HP it really took, and never on an ally", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        const gained = hurt(f.hero);
        inflict(f, burn, f.hero);
        f.foe.hp = 40;
        tick(f);
        expect(gained()).toBe(4);
        const ally = f.ctx.party.find((c) => c !== f.hero)!;
        ally.hp = ally.maxHp = 10_000;
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: burn.id, durationTurns: 2 }, f.hero, ally, { log: [] });
        tickDotEffects(ally, { log: [], party: f.ctx.party });
        expect(gained()).toBe(4);
      });
    });
  });

  test("a status an Artifact applied heals nobody", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        const gained = hurt(f.hero);
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: burn.id, durationTurns: 5 }, f.hero, f.foe, { log: [], effectSource: { kind: "artifact", actorId: f.hero.id, artifactInstanceId: "made" } });
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: stackedBurn.id, durationTurns: 5 }, f.hero, f.foe, { log: [], effectSource: { kind: "artifact", actorId: f.hero.id, artifactInstanceId: "made" } });
        tick(f);
        expect(gained()).toBe(0);
      });
    });
  });

  test("two heroes' stacks heal each by their own share", () => {
    carrying([poison], (give) => {
      const f = fight();
      const second = f.ctx.party.find((c) => c !== f.hero)!;
      second.hp = second.maxHp = 10_000;
      give(f.hero);
      give(second);
      withMade(f.hero, [], () => {
        const first = hurt(f.hero);
        const other = hurt(second);
        inflict(f, stackedBurn, f.hero);
        inflict(f, stackedBurn, second);
        inflict(f, stackedBurn, second);
        const before = f.foe.hp;
        tick(f);
        expect(before - f.foe.hp).toBe(300);
        expect([first(), other()]).toEqual([10, 20]);
      });
    });
  });

  test("a burst of what a status still holds heals once", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      const flare = madeStatus("made-flare", { burstsOnSourceHit: true, perTurnEffects: burn.perTurnEffects });
      STATUS_EFFECTS.push(flare);
      try {
        const gained = hurt(f.hero);
        inflict(f, flare, f.hero, 3);
        burstStatuses(f.foe, f.hero.id, { log: f.combat.log, party: f.ctx.party });
        expect(gained()).toBe(30);
        expect(f.combat.log.filter((line) => line.text === t("combat.lifesteal", { bearer: f.hero.name, amount: 30 }))).toHaveLength(1);
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(flare), 1);
      }
    });
  });

  test("healing past full HP becomes a shield up to the cap, renewed as it is used up", () => {
    carrying([poison, ward10], (give) => {
      const f = fight();
      give(f.hero);
      const cap = Math.floor(characterBaseStats(f.hero).maxHp * 0.1);
      const big = madeStatus("made-big-burn", { perTurnEffects: [{ kind: "damage", amount: cap * 16 }] });
      STATUS_EFFECTS.push(big);
      try {
        f.hero.hp = f.hero.maxHp;
        inflict(f, big, f.hero);
        const granted = () => f.combat.log.filter((line) => line.text.startsWith(f.hero.name)).map((line) => line.text);
        const gain = (amount: number) => t("artifact.shieldGranted", { target: f.hero.name, amount });
        tick(f);
        const first = Math.min(cap, Math.round(Math.round(cap * 16 * 0.1) * 0.5));
        expect(shields(f.hero)).toBe(first);
        tick(f);
        expect(shields(f.hero)).toBe(cap);
        expect(granted()).toEqual([gain(first), gain(cap - first)]);
        tick(f);
        expect(granted()).toHaveLength(2);
        f.hero.artifactShields![0]!.amount -= 1;
        tick(f);
        expect(shields(f.hero)).toBe(cap);
        expect(granted().at(-1)).toBe(gain(1));
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(big), 1);
      }
    });
  });

  test("only the part full HP turned away becomes a shield, and regeneration makes none", () => {
    carrying([direct, ward10], (give) => {
      const f = fight();
      give(f.hero);
      f.hero.hp = f.hero.maxHp - 4;
      applyArtifactLifesteal(f.hero, 100, []);
      expect(f.hero.hp).toBe(f.hero.maxHp);
      expect(shields(f.hero)).toBe(3);
      resolveSkillEffect({ kind: "heal", amount: 100 }, f.hero, f.hero, { log: [] });
      expect(shields(f.hero)).toBe(3);
      clearCombatResources(f.ctx);
      expect(shields(f.hero)).toBe(0);
    });
  });

  test("a lifesteal line shows the heal as a direct hit's does", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        hurt(f.hero);
        inflict(f, burn, f.hero);
        tick(f);
        expect(f.combat.log.at(-1)!.effect).toEqual({ targetId: f.hero.id, sourceId: f.hero.id, visual: COMBAT_FX.outcomes.heal });
      });
    });
  });

  test("a round's tick lights the hero it healed", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        hurt(f.hero);
        inflict(f, burn, f.hero);
        resolveRound(f.combat, f.ctx);
        const line = f.combat.log.find((entry) => entry.text === t("combat.lifesteal", { bearer: f.hero.name, amount: 10 }))!;
        expect(line.session!.cause).toBe("dot");
        expect(line.session!.affectedIds).toContain(f.hero.id);
      });
    });
  });

  test("a hero who cannot be healed draws nothing", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      const locked = madeStatus("made-locked", { inert: true });
      STATUS_EFFECTS.push(locked);
      try {
        withMade(f.hero, [], () => {
          const gained = hurt(f.hero);
          inflict(f, burn, f.hero);
          f.hero.activeStatusEffects.push({ statusEffectId: locked.id, appliedAmounts: {} });
          tick(f);
          expect(gained()).toBe(0);
        });
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(locked), 1);
      }
    });
  });

  test("a tick that empties a boss's bar heals by what the bar held", () => {
    carrying([poison], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [], () => {
        const boss = spawnMonster("orc-chieftain", 1, { tier: "boss" });
        f.ctx.monsters.push(boss);
        boss.defense = 0;
        const gained = hurt(f.hero);
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: burn.id, durationTurns: 2 }, f.hero, boss, { log: [] });
        boss.hp = 40;
        tickDotEffects(boss, { log: [], party: f.ctx.party });
        expect(boss.barIndex).toBe(1);
        expect(gained()).toBe(4);
      });
    });
  });

  test("a minion's hit heals by the HP it took, not by what was dealt", () => {
    carrying([servant], (give) => {
      const f = fight("summoner");
      give(f.hero);
      f.hero.level = 100;
      applySkillEffects(getClass("summoner").skills.find((s) => s.id === "summon-golem")!, f.hero, [f.hero], f.combat, f.ctx, f.combat.log);
      const gained = hurt(f.hero);
      f.foe.hp = 40;
      applySkillEffects(basic, f.ctx.summons[0]!, [f.foe], f.combat, f.ctx, f.combat.log);
      expect(gained()).toBe(4);
    });
  });

  test("a minion's hit, its burst and a bomb heal their owner", () => {
    carrying([servant], (give) => {
      const f = fight("summoner");
      give(f.hero);
      f.hero.level = 100;
      applySkillEffects(getClass("summoner").skills.find((s) => s.id === "summon-golem")!, f.hero, [f.hero], f.combat, f.ctx, f.combat.log);
      const minion = f.ctx.summons[0]!;
      const gained = hurt(f.hero);
      const share = (body: () => void) => {
        f.hero.hp = 1000;
        const dealt = f.lost(body);
        expect(dealt).toBeGreaterThan(0);
        expect(gained()).toBe(Math.round(dealt / 10));
      };
      share(() => applySkillEffects(basic, minion, [f.foe], f.combat, f.ctx, f.combat.log));
      minion.deathBurst = { amount: 100, offenseMultiplierPercent: 0, offensiveStatOverride: 0, statusEffectId: burn.id, statusEffectChance: 0, durationTurns: 1 };
      minion.hp = 0;
      share(() => expireSummonIfDone(minion, f.combat, f.ctx, f.combat.log));
      withMade(f.hero, [], () => {
        inflict(f, fuse, f.hero);
        const bomb = f.foe.activeStatusEffects.find((s) => s.statusEffectId === fuse.id)!;
        bomb.sourceOffense = 0;
        const volatile = getStatusEffect(fuse.id);
        const restore = mockAll([[volatile.detonation!, { amount: 100, statusEffectId: undefined }]]);
        try {
          share(() => detonateStatus(f.foe, bomb, f.combat, f.ctx, f.combat.log));
        } finally {
          restore();
        }
      });
    });
  });

  test("a minion's hit is not the hero's direct damage, nor the hero's hit a minion's", () => {
    carrying([direct], (give) => {
      const f = fight("summoner");
      give(f.hero);
      f.hero.level = 100;
      applySkillEffects(getClass("summoner").skills.find((s) => s.id === "summon-golem")!, f.hero, [f.hero], f.combat, f.ctx, f.combat.log);
      const gained = hurt(f.hero);
      applySkillEffects(basic, f.ctx.summons[0]!, [f.foe], f.combat, f.ctx, f.combat.log);
      expect(gained()).toBe(0);
    });
    carrying([servant], (give) => {
      const f = fight();
      give(f.hero);
      const gained = hurt(f.hero);
      castOwnAction(basic, f.hero, [f.foe], f.combat, f.ctx, f.combat.log);
      expect(gained()).toBe(0);
    });
  });

  test("a saved fight with such a shield loads again", () => {
    carrying([direct, ward10], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      const hero = game.state.party[0]!;
      give(hero);
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      hero.hp = hero.maxHp;
      applyArtifactLifesteal(hero, 100, []);
      expect(shields(hero)).toBeGreaterThan(0);
      game.currentSaveSlot = "slot1";
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      expect(loaded.state.combat).not.toBeNull();
      expect(loaded.state.party[0]!.artifactShields).toEqual(hero.artifactShields!);
    });
  });
});

describe("a clone's echo", () => {
  test("heals the owner as a summon's damage does", () => {
    carrying([{ kind: "summonLifesteal", percent: 10 }], (give) => {
      const f = fight("ninja");
      give(f.hero);
      f.hero.level = 100;
      const passive = getClass("ninja").passiveSkill;
      const restore = mockAll([[passive, { echo: { ...passive.echo!, skillIds: [strike.id] } }]]);
      try {
        spawnAdditionalSummon({ kind: "summon", summonCastId: passive.cloneSummonCastId }, f.hero, f.combat, f.ctx, [], { fromPassive: true });
        withMade(f.hero, [strike], () => {
          f.hero.hp = 1000;
          const dealt = f.use(strike);
          expect(dealt).toBeGreaterThan(100);
          expect(f.hero.hp - 1000).toBe(Math.round((dealt - 100) / 10));
        });
      } finally {
        restore();
      }
    });
  });
});

describe("who eases whose Fear", () => {
  const calm: AbilityEffect = { kind: "partyFearResist", percent: 100 };
  const fears = (party: readonly Character[]) => party.slice(1).map((c) => c.survival.fear);

  test("a round with a monster's hit, a Fear skill and the round's own Fear reads the whole party", () => {
    const howl = { id: "made-howl", name: "Howl", target: "allEnemies", effects: [HIT, { kind: "modifyStat", stat: "fear", amount: 10 }] };
    const gained = (effects: AbilityEffect[]): number[] => {
      let after: number[] = [];
      carrying(effects, (give) => withFixture([howl], {}, () => {
        const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
        give(game.state.party[0]!);
        for (const c of game.state.party) c.hp = c.maxHp = 10_000;
        const foe = spawnMonster("fixture-boss", 1, { tier: "boss" });
        foe.maxHp = foe.hp = 1_000_000;
        game.ctx.monsters.push(foe);
        game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
        game.ctx.rng.next = () => 0.5;
        game.ctx.rng.chance = () => false;
        game.resolve();
        after = fears(game.state.party);
      }));
      return after;
    };
    expect(gained([]).every((fear) => fear > 0)).toBe(true);
    expect(gained([calm])).toEqual([0, 0, 0]);
  });

  test("a reflection reads the whole party", () => {
    carrying([calm], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      give(game.state.party[0]!);
      applyReflectionEffects(game.state, [{ stat: "fear", size: "small", sign: 1, readFrom: "" }]);
      expect(fears(game.state.party)).toEqual([0, 0, 0]);
    });
  });

  test("a journal scene reads the whole party", () => {
    carrying([calm], (give) => {
      const game = new Game(1, ["knight", "mage", "rogue", "acolyte"]);
      give(game.state.party[0]!);
      const rogue = game.state.party[2]!;
      rogue.survival.fear = 60;
      grantFragments({ kind: "eventResolved", eventId: "old-count", outcome: undefined, baseTextShown: true }, game.state);
      game.resolveJournalFind(true);
      expect(game.state.pendingJournal!.voices!.some((voice) => voice.characterId === rogue.id && voice.face === "bad")).toBe(true);
      expect([game.state.party[1]!.survival.fear, game.state.party[3]!.survival.fear]).toEqual([0, 0]);
    });
  });

  test("a commanded minion's heal is not the hero's own help", () => {
    carrying([{ kind: "easeFear", amount: 3 }, { kind: "helpedOutput", percent: 25 }], (give) => {
      const f = fight("summoner");
      give(f.hero);
      f.hero.level = 100;
      applySkillEffects(getClass("summoner").skills.find((s) => s.id === "summon-spirit")!, f.hero, [f.hero], f.combat, f.ctx, f.combat.log);
      const spirit = f.ctx.summons[0]!;
      const ally = f.ctx.party.find((c) => c.classId === "knight")!;
      ally.hp = 100;
      ally.survival.fear = 50;
      f.turn({ kind: "skill", skillId: "command", command: { summonId: spirit.id, skillId: getSummonArchetype(spirit.archetypeId).signatureSkillIds![0]! } }, [{ kind: "character", id: ally.id }]);
      expect(ally.hp).toBeGreaterThan(100);
      expect(ally.survival.fear).toBe(50);
      expect(f.combat.abilityFight?.[ally.id]).toBeUndefined();
    });
  });
});

describe("Artifact rules and an ability's shield", () => {
  const overheal: AbilityEffect[] = [{ kind: "lifesteal", percent: 100 }, { kind: "overhealShield", percent: 100, capPercent: 1 }];
  const crush: SkillDefinition = { ...monsterHit, id: "made-crush", effects: [{ kind: "damage", amount: 2000, offenseMultiplierPercent: 0 }] };

  /** One round of a monster's blow at a hero with `artifactId`, with or without the ability's shield up. */
  function blow(artifactId: Id, shielded: boolean): { lost: number; shield: number; hero: Character; log: string[] } {
    let result!: ReturnType<typeof blow>;
    carrying(overheal, (give) => besieged((f) => {
      f.hero.equippedArtifacts = artifactFixtures(artifactId);
      let shield = 0;
      if (shielded) {
        give(f.hero);
        f.hero.hp = f.hero.maxHp;
        applyArtifactLifesteal(f.hero, 10_000, []);
        shield = totalShield(f.hero);
      }
      const lost = f.round();
      result = { lost, shield, hero: f.hero, log: f.combat.log.map((line) => line.text) };
    }, crush));
    return result;
  }

  const totalShield = (hero: Character) => (hero.artifactShields ?? []).reduce((total, shield) => total + shield.amount, 0);

  test.each<Id>(["heart-of-stone", "immortal-heart"])("%s behaves as without it, and the hero is better off by the shield", (artifactId) => {
    const bare = blow(artifactId, false);
    const shielded = blow(artifactId, true);
    expect(shielded.shield).toBeGreaterThan(0);
    expect(shielded.lost).toBe(bare.lost - shielded.shield);
  });

  test("Mirrored Buckle still fires on a hero who only has that shield", () => {
    const { shield, hero } = blow("mirrored-buckle", true);
    expect(shield).toBeGreaterThan(0);
    expect(hero.artifactShields?.some((entry) => entry.artifactInstanceId === hero.equippedArtifacts[0]!.instanceId)).toBe(true);
  });

  test("a blow, a shared blow and a riposte it takes whole report no shield at all", () => {
    const f = fight();
    const ally = f.ctx.party.find((c) => c !== f.hero)!;
    const seen: unknown[] = [];
    const note = ({ shieldBefore, shieldAbsorbed, brokenArtifactShieldInstanceIds }: { shieldBefore?: number; shieldAbsorbed: number; brokenArtifactShieldInstanceIds?: string[] }) =>
      seen.push({ shieldBefore, shieldAbsorbed, brokenArtifactShieldInstanceIds });
    const outcomes: unknown[] = [];
    const guard = () => (f.hero.artifactShields = [{ artifactInstanceId: "made", amount: 1, ofAbility: true }]);
    const watching = { log: [], effectSource: { kind: "basicAttack" as const, actorId: f.foe.id }, onArtifactObservation: (seen: ArtifactObservation) => { if (seen.kind === "damage") { note(seen); outcomes.push(seen.outcome); } } };
    guard();
    resolveSkillEffect({ kind: "damage", amount: 1, offenseMultiplierPercent: 0 }, f.foe, f.hero, watching);
    guard();
    applyTransferredDamage(f.hero, ally, f.foe, 1, watching);
    guard();
    applyReflectedDamage(f.foe, f.hero, 1, 100, { log: [], artifactIncomingReaction: { mitigate: (_, damage) => damage, resolved: (_, hit) => { note(hit); outcomes.push(hit.absorbedWhole); } } }, "combat.statusReflectDamage");
    const nothing = { shieldBefore: 0, shieldAbsorbed: 0, brokenArtifactShieldInstanceIds: [] };
    expect(seen).toEqual([nothing, nothing, nothing]);
    expect(outcomes).toEqual(["absorbed", "absorbed", true]);
  });

  test("a shared blow a status shield takes whole is still no hit", () => {
    const f = fight();
    const ally = f.ctx.party.find((c) => c !== f.hero)!;
    const outcomes: unknown[] = [];
    STATUS_EFFECTS.push(ward);
    try {
      applyStatusEffectToActor(f.hero, ward.id, 3, { log: [] });
      f.hero.activeStatusEffects.at(-1)!.shieldRemaining = 1000;
      applyTransferredDamage(f.hero, ally, f.foe, 1, { log: [], effectSource: { kind: "basicAttack", actorId: f.foe.id },
        onArtifactObservation: (seen) => { if (seen.kind === "damage") outcomes.push(seen.outcome); } });
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(ward), 1);
    }
    expect(outcomes).toEqual(["immune"]);
  });

  test("Pallbearer's Chain heals after an interception that shield takes whole", () => {
    function gained(equipped: boolean): number {
      const game = new Game(1, ["knight", "mage", "rogue", "acolyte"]);
      const [guardian, ally] = game.state.party;
      for (const other of game.state.party.slice(2)) other.isAlive = false;
      guardian!.aggro = 1;
      ally!.aggro = 1000;
      ally!.hp = 1;
      if (equipped) guardian!.equippedArtifacts = artifactFixtures("pallbearers-chain");
      cover(guardian!);
      const before = (guardian!.hp = Math.floor(guardian!.maxHp / 2));
      const monster = spawnInto(game.ctx, "dungeon-rat");
      const combat = game.state.combat = startCombat(game.state.currentRoomId, [monster.id], game.ctx, false);
      applySkillEffects(getSkill("interpose"), guardian!, [ally!], combat, game.ctx, combat.log);
      game.ctx.rng.next = () => 0.5;
      game.resolve();
      expect(guardian!.artifactShields![0]!.amount).toBeLessThan(100_000);
      expect(ally!.hp).toBe(1);
      return guardian!.hp - before;
    }
    expect(gained(false)).toBe(0);
    expect(gained(true)).toBeGreaterThan(0);
  });

  test("a hero whose shield takes a shared blow whole is lit", () => {
    besieged((f) => {
      const ally = f.game.state.party.find((c) => c.classId === "mage")!;
      ally.maxHp = 10_000;
      ally.hp = 1000;
      ally.aggro = 1_000_000;
      f.hero.aggro = 0;
      f.hero.level = 100;
      cover(f.hero);
      expect(f.round()).toBe(0);
      const [start] = t("combat.painShare", { bearer: f.hero.name, amount: "|", ally: ally.name }).split("|");
      expect(f.combat.log.find((line) => line.text.startsWith(start!))!.session!.affectedIds).toContain(f.hero.id);
    }, monsterHit, "paladin", "mage");
  });

  test("a tick that shield takes whole is still a hit", () => {
    besieged((f) => {
      f.hero.equippedArtifacts = artifactFixtures("torn-lock-plate");
      cover(f.hero);
      applyStatusEffectToActor(f.hero, burn.id, 3, { log: [] });
      applyStatusEffectToActor(f.foe, daze.id, 3, { log: [] });
      expect(f.round()).toBe(0);
      expect(f.hero.artifactShields!.some((shield) => shield.artifactInstanceId === f.hero.equippedArtifacts[0]!.instanceId)).toBe(true);
    });
  });

  test("it counts toward the Artifact shield ceiling", () => {
    const hero = fight().hero;
    const room = artifactShieldCapacity(hero, hero.maxHp);
    cover(hero);
    hero.artifactShields![0]!.amount = 1;
    expect(artifactShieldCapacity(hero, hero.maxHp)).toBe(room - 1);
  });

  test("Vigil Cloth does not repair it past its cap", () => {
    carrying([overheal[0]!, { kind: "overhealShield", percent: 100, capPercent: 10 }], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
      const hero = game.state.party[0]!;
      hero.equippedArtifacts = artifactFixtures("vigil-cloth");
      give(hero);
      hero.hp = hero.maxHp;
      applyArtifactLifesteal(hero, 10_000, []);
      const cap = totalShield(hero);
      expect(cap).toBeGreaterThan(1);
      hero.artifactShields![0]!.amount -= 1;
      applyArtifactLifesteal(hero, 10_000, []);
      dispatchArtifactEvent(game.state, { kind: "hostileDamage", targets: [{ target: hero, hpLost: 1, shieldAbsorbed: 0 }], direct: true, enemyHit: true, sourceKind: "enemy", token: beginArtifactEvent(game.state) }, []);
      expect(totalShield(hero)).toBe(cap);
    });
  });
});

/** Strengths a status or summon only stores; they count once a tick or a blast has turned them into numbers. */
const STORED_STRENGTHS = ["potencyPercent", "artifactStatusDamageBonus", "healingGivenPercent", "artifactStackDamageBonuses", "outputPercent"];

/** One round: the hero uses each skill it has at level 1 on fitting targets, and the round ends on a dummy that hits
    and frightens everyone. What the round leaves waiting then ticks or goes off. */
function levelOneRound(classId: Id, abilityId: Id | null, rollsFor: Id | null = abilityId): unknown {
  const quake = sk("made-quake", { target: "allEnemies", effects: [{ kind: "damage", amount: 30, offenseMultiplierPercent: 0 }, { kind: "modifyStat", stat: "fear", amount: 20 }] });
  const others = CLASSES.map((cls) => cls.id).filter((id) => id !== classId).slice(0, BALANCE.party.size - 1);
  let seen = "";
  let restoreAccuracy: (() => void) | undefined;
  try {
    withFixture([quake], { roles: ["normal"], actionWeights: { normal: { [quake.id]: 1 } } }, () => {
      const game = new Game(11, [classId, ...others], undefined, [abilityId]);
      const [hero, ally] = game.state.party as [Character, Character];
      for (const member of game.state.party) member.hp = Math.ceil(member.maxHp / 2);
      const foe = spawnMonster("fixture-boss", 1, { tier: "normal" });
      // Already failing, so what reads the target's lost HP has something to read.
      foe.maxHp = 1_000_000;
      foe.hp = foe.maxHp / 2;
      game.ctx.monsters.push(foe);
      const combat = (game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false));
      const ability = abilityId ? getAbility(abilityId) : undefined;
      // The rolls of `rollsFor` succeed and every other one fails; against a bypass, so does the plain accuracy roll.
      const rolled = rollsFor ? getAbility(rollsFor).effects : [];
      const rolls = rolled.flatMap((effect) => (effect.kind === "dodgeChance" || (effect.kind === "alwaysHit" && effect.on === undefined) ? [effect.chance / 100] : []));
      const missing = rolled.some((effect) => effect.kind === "alwaysHit");
      if (missing) restoreAccuracy = mockAll([[BALANCE.combat.accuracy, { baseHitPercent: 50, floorHitPercent: 50, certainHitGap: 1_000_000 }]]);
      game.ctx.rng.next = () => (missing ? 0 : 0.5);
      game.ctx.rng.chance = (chance) => rolls.some((roll) => Math.abs(roll - chance) < 1e-9);
      const foeRef: CombatantRef = { kind: "monster", id: foe.id };
      const self: CombatantRef = { kind: "character", id: hero.id };
      const friend: CombatantRef = { kind: "character", id: ally.id };
      const targets: Record<SkillDefinition["target"], CombatantRef[]> = {
        self: [self],
        singleAlly: [friend],
        singleAllyOrEnemy: [friend],
        allAllies: game.state.party.map((c) => ({ kind: "character", id: c.id })),
        singleEnemy: [foeRef],
        allEnemies: [foeRef],
        allAlliesAndEnemies: [...game.state.party.map((c): CombatantRef => ({ kind: "character", id: c.id })), foeRef],
      };
      const skills = hero.unlockedSkillIds.map(getSkill).filter((skill) => skillInForm(skill, activeFormId(hero)));
      // An ally's basic attack first: some abilities answer an enemy an ally has hit.
      const opener = getClass(ally.classId).skills.find((skill) => skill.slot === 0)!;
      combat.queuedActions = [{ actor: friend, source: { kind: "skill", skillId: opener.id }, targets: [foeRef] }];
      runCharacterTurn(friend, combat, game.ctx);
      skills.forEach((skill, index) => {
        combat.queuedActions = [{ actor: self, source: { kind: "skill", skillId: skill.id }, targets: targets[skill.target] }];
        if (index < skills.length - 1) runCharacterTurn(self, combat, game.ctx);
        else game.resolve();
      });
      const detonate = (bearer: Actor, active: ActiveStatusEffect) => detonateStatus(bearer, active, combat, game.ctx, combat.log);
      for (const actor of [...game.state.party, foe, ...game.ctx.summons]) {
        tickDotEffects(actor, { party: game.state.party, log: combat.log, detonate });
        for (const active of [...actor.activeStatusEffects]) detonate(actor, active);
      }
      detonateMine(hero.id, foe, combat, game.ctx, combat.log);
      const party = game.state.party.map(({ equippedAbilityId, equippedAbilityLevel, ...rest }) => rest);
      const state = { party, monsters: [foe], summons: game.ctx.summons, log: combat.log };
      seen = JSON.stringify(state, (key, value) => (STORED_STRENGTHS.includes(key) ? undefined : value)).replaceAll(foe.id, "foe");
    });
  } finally {
    restoreAccuracy?.();
  }
  return JSON.parse(seen);
}

describe("a recommended ability", () => {
  test("changes something for that class at level 1", () => {
    const idle: string[] = [];
    for (const cls of CLASSES) {
      const without = levelOneRound(cls.id, null);
      expect(levelOneRound(cls.id, null), cls.id).toEqual(without);
      for (const id of cls.recommendedAbilityIds) {
        if (Bun.deepEquals(levelOneRound(cls.id, id), levelOneRound(cls.id, null, id))) idle.push(`${cls.id}: ${id}`);
      }
    }
    expect(idle).toEqual([]);
  });
});

/** Runs `body` and returns what each follow-up in it was handed. */
function followed(body: () => void, seen?: () => void): followUp.FinishedAction[] {
  const actions: followUp.FinishedAction[] = [];
  const spy = spyOn(followUp, "followUpAction").mockImplementation((_, action) => {
    actions.push(action);
    seen?.();
  });
  try {
    body();
  } finally {
    spy.mockRestore();
  }
  return actions;
}

const ids = (actors: readonly { id: Id }[]) => actors.map((actor) => actor.id);

describe("what an action did", () => {
  test("names the enemies it reached and struck, in target order", () => {
    const restore = mockAll([[BALANCE.combat.accuracy, { baseHitPercent: 99, floorHitPercent: 90, neutralBand: 3, floorGap: 20, certainHitGap: 8 }]]);
    try {
      const f = fight();
      const foes = [f.foe, another(f), another(f)];
      for (const foe of foes) foe.speed = f.hero.accuracy;
      foes[1]!.speed += 20;
      f.ctx.rng.next = () => 0.05;
      const sweep = made("made-sweep", { target: "allEnemies", effects: [HIT] });
      withMade(f.hero, [sweep], () => {
        const [action] = followed(() => f.turn({ kind: "skill", skillId: sweep.id }, foes.map((foe) => ({ kind: "monster" as const, id: foe.id }))));
        expect(ids(action!.targets)).toEqual(ids(foes));
        expect(ids(action!.reached)).toEqual(ids([foes[0]!, foes[2]!]));
        expect(ids(action!.struck)).toEqual(ids([foes[0]!, foes[2]!]));
        expect(action!.landedDamageHit).toBe(true);
      });
    } finally {
      restore();
    }
  });

  test("counts a status-only skill as reaching and not striking", () => {
    const f = fight();
    const curse = made("made-curse", { effects: [{ kind: "applyStatusEffect", statusEffectId: mark.id, durationTurns: 3 }] });
    withMade(f.hero, [curse], () => {
      const [action] = followed(() => f.use(curse));
      expect(ids(action!.reached)).toEqual([f.foe.id]);
      expect(action!.struck).toEqual([]);
    });
  });

  test("counts an enemy a die lands on as struck", () => {
    const f = fight("jester");
    f.hero.dice = 1;
    f.ctx.rng.int = (min) => min;
    withMade(f.hero, [throwing], () => {
      const [action] = followed(() => f.use(throwing));
      expect(ids(action!.reached)).toEqual([f.foe.id]);
      expect(ids(action!.struck)).toEqual([f.foe.id]);
    });
  });

  test("counts an enemy a strike past a stack cap lands on as struck", () => {
    const f = fight();
    const other = another(f);
    withMade(f.hero, [overfill], () => {
      const [action] = followed(() => f.use(overfill));
      expect(ids(action!.reached)).toEqual([f.foe.id, other.id]);
      expect(ids(action!.struck)).toEqual([other.id]);
    });
  });

  test("carries the price, what came back of it and the power of the cast", () => {
    carrying([{ kind: "output", percent: 20 }], (give) => {
      const f = fight();
      give(f.hero);
      const sip = made("made-sip", { effects: [HIT, { kind: "restoreMp", amount: 3, target: "self" }] });
      withMade(f.hero, [sip], () => {
        const [action] = followed(() => f.use(sip));
        expect(action!.skill.id).toBe(sip.id);
        expect(action!.mpPaid).toBe(sip.mpCost);
        expect(action!.mpReturned).toBe(f.hero.mp - (f.hero.maxMp - sip.mpCost));
        expect(action!.mpReturned).toBeGreaterThan(0);
        expect(action!.power.outputPercent).toBe(20);
      });
    });
  });
});

describe("a follow-up", () => {
  const golem = getClass("summoner").skills.find((s) => s.id === "summon-golem")!;

  function summoning(): ReturnType<typeof fight> {
    const f = fight("summoner");
    f.hero.level = 100;
    f.hero.mp = f.hero.maxMp = 1000;
    f.combat.queuedActions = [{ actor: f.ref, source: { kind: "skill", skillId: golem.id }, targets: [{ kind: "monster", id: f.foe.id }] }];
    return f;
  }

  test("runs once, after the Artifact hooks and before a new summon's turn", () => {
    const f = summoning();
    const events: string[] = [];
    const hooks = new Proxy({}, { get: (_, name: string) => () => (events.push(name), name === "beginAction" ? {} : undefined) }) as ArtifactRoundHooks;
    let atFollowUp: number | undefined;
    const actions = followed(() => runCharacterTurn(f.ref, f.combat, f.ctx, hooks), () => {
      events.push("followUp");
      atFollowUp = f.foe.hp;
    });
    expect(actions).toHaveLength(1);
    expect(events).toContain("onOwnSkillExecuted");
    expect(events.at(-1)).toBe("followUp");
    expect(f.foe.hp).toBeLessThan(atFollowUp!);
  });

  test("does not run for a Command", () => {
    const f = summoning();
    runCharacterTurn(f.ref, f.combat, f.ctx);
    const minion = f.ctx.summons[0]!;
    minion.actionsTaken = 0;
    const order = { kind: "skill" as const, skillId: "command", command: { summonId: minion.id, skillId: getSummonArchetype(minion.archetypeId).signatureSkillIds![0]! } };
    let dealt = 0;
    expect(followed(() => (dealt = f.turn(order, [{ kind: "monster", id: f.foe.id }])))).toEqual([]);
    expect(dealt).toBeGreaterThan(0);
  });

  test("does not run for an item or a channel's beat", () => {
    const f = fight();
    f.ctx.inventory["cracker-string"] = 1;
    expect(followed(() => f.turn({ kind: "item", itemId: "cracker-string" }, [{ kind: "monster", id: f.foe.id }]))).toEqual([]);
    withMade(f.hero, [pulse], () => {
      applyStatusEffectToActor(f.hero, hold.id, 3, { log: [] });
      expect(followed(() => beat(f.combat, f.ctx, f.ref))).toEqual([]);
    });
  });

  test("runs once for a cast that sets off a free one", () => {
    const f = fight("warlock");
    f.hero.level = 100;
    const passive = getClass("warlock").passiveSkill;
    const burst = made("made-burst", { effects: [HIT] });
    const curse = made("made-curse", { effects: [{ kind: "applyStatusEffect", statusEffectId: mark.id, durationTurns: 3 }] });
    const restore = mockAll([[passive, { stackBurst: { statusEffectId: mark.id, atStacks: 1, removeStacks: 1, skillId: burst.id } }]]);
    try {
      withMade(f.hero, [burst, curse], () => {
        const actions = followed(() => expect(f.use(curse)).toBeGreaterThan(0));
        expect(actions.map((action) => action.skill.id)).toEqual([curse.id]);
      });
    } finally {
      restore();
    }
  });

  test.each<[string, (f: ReturnType<typeof fight>) => void]>([
    ["a stun", (f) => applyStatusEffectToActor(f.hero, daze.id, 1, { log: [] })],
    ["Fear", (f) => {
      f.hero.survival.fear = 100;
      f.ctx.rng.next = () => 0;
    }],
    ["self-harm", (f) => {
      applyStatusEffectToActor(f.hero, frenzy.id, 3, { log: [] });
      f.ctx.rng.chance = () => true;
    }],
  ])("does not run for a turn lost to %s", (_, lose) => {
    const f = fight();
    withMade(f.hero, [strike], () => {
      lose(f);
      expect(followed(() => expect(f.use(strike)).toBe(0))).toEqual([]);
    });
  });
});

describe("healing back a round's losses", () => {
  const own: AbilityEffect = { kind: "roundHeal", percent: 20 };
  const idle: AbilityEffect = { kind: "roundHeal", percent: 30, when: "dealtNoDamage" };
  const share: AbilityEffect = { kind: "roundHealShare", percent: 50 };
  const percentOf = (amount: number, percent: number) => Math.round((amount * percent) / 100);

  /** A foe that only ever stands stunned, so a round brings no damage a test did not put there. */
  function roundFight(effects: AbilityEffect[], body: (f: ReturnType<typeof fight>) => void, classId = "knight"): void {
    carrying(effects, (give) => {
      const f = fight(classId);
      give(f.hero);
      withMade(f.hero, [strike, mend, paid], () => {
        applyStatusEffectToActor(f.foe, daze.id, 99, { log: [] });
        body(f);
      });
    });
  }
  const paid = made("made-paid", { effects: [HIT], hpCost: { atFullHpPercent: 5, atLowHpPercent: 5, lowHpBelowPercent: 50 } });
  const mend = made("made-mend", { target: "self", effects: [{ kind: "heal", amount: 1, offenseMultiplierPercent: 0 }] });

  /** A blow from the foe; returns the HP it took. */
  function hurt(f: ReturnType<typeof fight>, hero: Character, amount = 1000): number {
    const before = hero.hp;
    resolveSkillEffect({ kind: "damage", amount, offenseMultiplierPercent: 0 }, f.foe, hero, { log: [] });
    return before - hero.hp;
  }

  /** Runs the round and returns what its end gave each hero, by name. */
  function endRound(f: ReturnType<typeof fight>, skill?: SkillDefinition, satiety?: number): Record<string, number> {
    const from = f.combat.log.length;
    f.hero.mp = f.hero.maxMp = 1000;
    const target: CombatantRef = skill === mend ? f.ref : { kind: "monster", id: f.foe.id };
    f.combat.queuedActions = skill ? [{ actor: f.ref, source: { kind: "skill", skillId: skill.id }, targets: [target] }] : [];
    f.combat.phase = "command";
    resolveRound(f.combat, f.ctx, 1, satiety);
    const lines = f.combat.log.slice(from).map((entry) => entry.text);
    const given: Record<string, number> = {};
    for (const hero of f.ctx.party) {
      for (const text of lines) {
        const amount = Number(/ recovers (\d+) HP as the round ends/.exec(text)?.[1]);
        if (text === t("combat.roundHeal", { actor: hero.name, amount })) given[hero.name] = amount;
      }
    }
    return given;
  }

  test("heals the declared share of HP lost to hits and damage over time", () => {
    roundFight([own], (f) => {
      const hit = hurt(f, f.hero);
      applyStatusEffectToActor(f.hero, burn.id, 2, { log: [] });
      const before = f.hero.hp;
      const given = endRound(f)[f.hero.name]!;
      const ticked = before + given - f.hero.hp;
      expect(ticked).toBeGreaterThan(0);
      expect(given).toBe(percentOf(hit + ticked, 20));
    });
  });

  test("leaves shielded damage and HP paid as a cost out", () => {
    roundFight([own], (f) => {
      applyStatusEffectToActor(f.hero, ward.id, 2, { log: [] });
      const taken = hurt(f, f.hero);
      expect(taken).toBeGreaterThan(0);
      expect(taken).toBeLessThan(1000);
      const before = f.hero.hp;
      const given = endRound(f, paid)[f.hero.name]!;
      expect(f.hero.hp - given).toBeLessThan(before);
      expect(given).toBe(percentOf(taken, 20));
    });
  });

  test.each<[string, (f: ReturnType<typeof fight>) => SkillDefinition | undefined, number]>([
    ["a turn spent doing nothing", () => undefined, 50],
    ["a healing turn", () => mend, 50],
    ["a stunned turn", (f) => {
      applyStatusEffectToActor(f.hero, daze.id, 1, { log: [] });
      return strike;
    }, 50],
    ["a landed hit", () => strike, 20],
  ])("adds the second share for a round without damage dealt: %s", (_, turn, percent) => {
    roundFight([own, idle], (f) => {
      const taken = hurt(f, f.hero);
      expect(endRound(f, turn(f))[f.hero.name]).toBe(percentOf(taken, percent));
    });
  });

  test("counts a channel pulse that hit as damage dealt", () => {
    roundFight([own, idle], (f) => {
      withMade(f.hero, [pulse], () => {
        applyStatusEffectToActor(f.hero, hold.id, 3, { log: [] });
        const taken = hurt(f, f.hero);
        expect(endRound(f)[f.hero.name]).toBe(percentOf(taken, 20));
      });
    });
  });

  test.each<[string, (f: ReturnType<typeof fight>) => void]>([
    ["an Overwatch shot", (f) => applyStatusEffectToActor(f.hero, watch.id, 3, { log: [] })],
    ["a counter-attack", (f) => {
      applyStatusEffectToActor(f.hero, answer.id, 3, { log: [] });
      onStruckByMonster(f.hero, f.foe, f.combat, f.ctx);
    }],
  ])("counts %s that landed as damage dealt", (_, react) => {
    roundFight([own, idle], (f) => {
      const taken = hurt(f, f.hero);
      const before = f.foe.hp;
      react(f);
      const given = endRound(f)[f.hero.name];
      expect(f.foe.hp).toBeLessThan(before);
      expect(given).toBe(percentOf(taken, 20));
    });
  });

  test.each<[string, (f: ReturnType<typeof fight>, ally: Character) => void]>([
    ["a share of an ally's hit", (f, ally) => applyTransferredDamage(f.hero, ally, f.foe, 1000, { log: [] })],
    ["reflected damage", (f) => applyReflectedDamage(f.foe, f.hero, 1000, 100, { log: [] }, "combat.reflectDamage")],
    ["a wound on hit", (f) => {
      applyStatusEffectToActor(f.hero, STATUS_EFFECTS.find((s) => s.woundOnHit)!.id, 3, { log: [] });
      openWounds(f.hero, f.foe, { log: [] }, 0);
    }],
  ])("heals back HP lost to %s", (_, lose) => {
    roundFight([own], (f) => {
      const before = f.hero.hp;
      lose(f, f.ctx.party.find((member) => member !== f.hero)!);
      const taken = before - f.hero.hp;
      expect(taken).toBeGreaterThan(0);
      f.hero.activeStatusEffects = [];
      expect(endRound(f)[f.hero.name]).toBe(percentOf(taken, 20));
    });
  });

  test("heals back HP lost to starvation", () => {
    roundFight([own], (f) => {
      const before = f.hero.hp;
      const given = endRound(f, undefined, 0)[f.hero.name]!;
      const starved = before + given - f.hero.hp;
      expect(starved).toBeGreaterThan(0);
      expect(given).toBe(percentOf(starved, 20));
    });
  });

  test("heals in the round the fight is won", () => {
    roundFight([own, idle], (f) => {
      f.foe.hp = 1;
      const taken = hurt(f, f.hero);
      const given = endRound(f, strike)[f.hero.name];
      expect(f.combat.outcome).toBe("victory");
      expect(given).toBe(percentOf(taken, 20));
    });
  });

  test("gives nothing when the bearer has fallen, to them or an ally", () => {
    roundFight([own, share], (f) => {
      const ally = f.ctx.party.find((member) => member !== f.hero)!;
      ally.hp = 1;
      hurt(f, f.hero, f.hero.hp * 2);
      expect(f.hero.isAlive).toBe(false);
      expect(endRound(f)).toEqual({});
      expect([f.hero.hp, ally.hp]).toEqual([0, 1]);
    });
  });

  test.each<[string, [number, number], [number, number], number]>([
    ["the smaller share of max HP, though more HP", [1000, 4000], [4000, 20_000], 1],
    ["the first in party order on a tie", [2000, 10_000], [4000, 20_000], 0],
  ])("has the most wounded ally heal its share, also when the bearer is full: %s", (_, first, second, picked) => {
    roundFight([own, share], (f) => {
      const allies = f.ctx.party.filter((member) => member !== f.hero).slice(0, 2);
      [first, second].forEach(([hp, maxHp], i) => Object.assign(allies[i]!, { hp, maxHp }));
      const taken = hurt(f, f.hero);
      f.hero.hp = f.hero.maxHp;
      expect(endRound(f)).toEqual({ [allies[picked]!.name]: percentOf(percentOf(taken, 20), 50) });
    });
  });

  test("picks an ally for the share, never the bearer, however wounded", () => {
    roundFight([own, share], (f) => {
      const ally = f.ctx.party.find((member) => member !== f.hero)!;
      ally.maxHp = 10_000;
      ally.hp = 9000;
      const taken = hurt(f, f.hero);
      f.hero.hp = 100;
      expect(endRound(f)).toEqual({ [f.hero.name]: percentOf(taken, 20), [ally.name]: percentOf(percentOf(taken, 20), 50) });
    });
  });

  test("raises each with the recipient's healing bonus, once", () => {
    roundFight([own, share, { kind: "healingBonus", percent: 100 }], (f) => {
      const ally = f.ctx.party.find((member) => member !== f.hero)!;
      ally.maxHp = 10_000;
      ally.hp = 1;
      const taken = hurt(f, f.hero);
      const base = percentOf(taken, 20);
      expect(endRound(f)).toEqual({ [f.hero.name]: base * 2, [ally.name]: percentOf(base, 50) });
    });
  });

  test("writes no line when nothing is recovered", () => {
    roundFight([own], (f) => {
      hurt(f, f.hero);
      f.hero.hp = f.hero.maxHp;
      expect(endRound(f)).toEqual({});
    });
  });

  test("carries nothing into the next round or fight", () => {
    roundFight([own, idle], (f) => {
      const taken = hurt(f, f.hero);
      expect(endRound(f, strike)[f.hero.name]).toBe(percentOf(taken, 20));
      expect(endRound(f)).toEqual({});
      const again = hurt(f, f.hero);
      expect(endRound(f)[f.hero.name]).toBe(percentOf(again, 50));
      hurt(f, f.hero);
      f.combat = startCombat("r2", [f.foe.id], f.ctx, false);
      expect(endRound(f)).toEqual({});
    });
  });
});

describe("a watched enemy", () => {
  const sight = madeStatus("made-sight", { harmful: true });
  const hex = madeStatus("made-hex", { harmful: true });
  const capped = madeStatus("made-capped", { harmful: true, eliteBossMaxTurns: 2 });
  const sure: AbilityEffect = { kind: "alwaysHit", chance: 100, on: "watched" };
  const longer: AbilityEffect = { kind: "statusTurns", turns: 1, on: "watched" };
  const expose: AbilityEffect = { kind: "watchedExposure", statusEffectId: sight.id, percent: 10, limit: 25, durationTurns: 2 };

  const jab = made("made-jab", { effects: [HIT] });
  const sweep = made("made-sweep", { target: "allEnemies", effects: [HIT] });
  const mend = made("made-mend", { target: "self", effects: [{ kind: "heal", amount: 1, offenseMultiplierPercent: 0 }] });
  const hexing = made("made-hexing", { effects: [apply(hex.id, { chance: 0.1 })] });
  const lingering = made("made-lingering", { effects: [apply(hex.id), apply(daze.id), apply(capped.id)] });
  const tap = made("made-tap", { slot: 0, mpCost: 0, effects: [apply(hex.id)] });

  function gazing(effects: AbilityEffect[], body: (f: ReturnType<typeof fight>) => void, classId = "archer"): void {
    aidedFight(effects, (f) => withMade(f.hero, [jab, sweep, mend, hexing, lingering, tap, pulse], () => body(f)), classId, [sight, hex, capped]);
  }

  const watched = (f: ReturnType<typeof fight>) => f.combat.abilityFight?.[f.hero.id]?.watched;
  const on = (foe: Monster): CombatantRef[] => [{ kind: "monster", id: foe.id }];
  const use = (f: ReturnType<typeof fight>, skill: SkillDefinition, ...targets: Monster[]) =>
    f.turn({ kind: "skill", skillId: skill.id }, targets.length ? targets.flatMap(on) : on(f.foe));
  const hpLost = (foe: Monster, body: () => void) => {
    const before = foe.hp;
    body();
    return before - foe.hp;
  };
  test("nothing rolls against the watched enemy", () => {
    gazing([sure], (f) => {
      const other = another(f);
      use(f, jab);
      const rolled: number[] = [];
      f.ctx.rng.chance = (chance) => (rolled.push(chance), false);
      blinded(f, () => {
        expect(use(f, jab)).toBeGreaterThan(0);
        use(f, hexing);
        expect(found(f.foe, hex.id)).toBeDefined();
        expect(rolled).toEqual([]);
        expect(hpLost(other, () => use(f, jab, other))).toBe(0);
      });
    });
  });

  test("an item, a Command, a channel pulse and a free cast still roll against it", () => {
    gazing([sure], (f) => {
      use(f, jab);
      blinded(f, () => {
        const plain = (skill: SkillDefinition) => f.lost(() => applySkillEffects(skill, f.hero, [f.foe], f.combat, f.ctx, f.combat.log));
        expect(plain(made("made-flask", { fromItem: true, effects: [HIT] }))).toBe(0);
        expect(plain(jab)).toBe(0);
        expect(f.lost(() => castOwnAction(jab, f.hero, [f.foe], f.combat, f.ctx, f.combat.log, { commandedOwnerId: f.hero.id }))).toBe(0);
        applyStatusEffectToActor(f.hero, hold.id, 2, { log: [] });
        f.combat.queuedActions = [];
        expect(f.lost(() => runCharacterTurn(f.ref, f.combat, f.ctx))).toBe(0);
        expect(f.combat.log.at(-1)!.text).toBe(missText(f.hero, f.foe));
      });
    });
  });

  test("stays on the watched enemy when an area skill hits it, else takes the first enemy hit", () => {
    gazing([sure], (f) => {
      const other = another(f);
      use(f, jab, other);
      use(f, sweep, f.foe, other);
      expect(watched(f)).toEqual({ targetId: other.id, streak: 2 });
      use(f, jab);
      expect(watched(f)).toEqual({ targetId: f.foe.id, streak: 1 });
    });
  });

  test("a status alone moves it", () => {
    gazing([sure], (f) => {
      use(f, tap);
      expect(watched(f)).toEqual({ targetId: f.foe.id, streak: 1 });
    });
  });

  test("an effect with a target of its own moves it too", () => {
    gazing([sure], (f) => {
      f.act(made("made-rake", { target: "self", effects: [{ ...HIT, target: "allEnemies" }] }), f.hero);
      expect(watched(f)).toEqual({ targetId: f.foe.id, streak: 1 });
    });
  });

  test("a status from an effect with a target of its own cannot fail on it either", () => {
    gazing([sure], (f) => {
      const other = another(f);
      use(f, jab);
      f.ctx.rng.chance = () => false;
      f.act(made("made-mist", { target: "self", effects: [{ ...apply(hex.id, { chance: 0.1 }), target: "allEnemies" }] }), f.hero);
      expect(found(f.foe, hex.id)).toBeDefined();
      expect(found(other, hex.id)).toBeUndefined();
    });
  });

  test("a heal, an item, a Command and a lost turn keep it, an attack that hits nobody ends it", () => {
    gazing([sure], (f) => {
      const other = another(f);
      use(f, jab);
      f.turn({ kind: "skill", skillId: mend.id }, [f.ref]);
      f.ctx.inventory["cracker-string"] = 1;
      f.turn({ kind: "item", itemId: "cracker-string" }, on(other));
      applyStatusEffectToActor(f.hero, daze.id, 1, { log: [] });
      use(f, jab, other);
      f.hero.activeStatusEffects = [];
      castOwnAction(jab, f.hero, [other], f.combat, f.ctx, f.combat.log, { commandedOwnerId: f.hero.id });
      expect(watched(f)).toEqual({ targetId: f.foe.id, streak: 1 });
      blinded(f, () => use(f, jab, other));
      expect(watched(f)).toBeUndefined();
    });
  });

  test("a watched enemy that falls leaves no gaze behind, and the save stays valid", () => {
    gazing([sure], (f) => {
      const other = another(f);
      f.foe.hp = 1;
      use(f, jab);
      expect(watched(f)).toBeUndefined();
      use(f, jab, other);
      other.hp = 0;
      afterDeaths(f.combat, f.ctx);
      expect(watched(f)).toBeUndefined();
    });
  });

  test("passes to the next enemy the action hit that stands, with a new count", () => {
    gazing([sure], (f) => {
      const other = another(f);
      use(f, jab);
      use(f, jab);
      f.foe.hp = 1;
      use(f, sweep, f.foe, other);
      expect(watched(f)).toEqual({ targetId: other.id, streak: 1 });
      other.hp = 1;
      use(f, sweep, other);
      expect(watched(f)).toBeUndefined();
    });
  });

  test("a saved gaze comes back, on a fallen enemy too, and a broken one is refused", () => {
    const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
    const hero = game.state.party[0]!;
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    foe.hp = 0;
    game.state.combat.abilityFight = { [hero.id]: { damagingActions: 0, watched: { targetId: foe.id, streak: 2 } } };
    game.currentSaveSlot = "slot1";
    expect(saveRun(game)).not.toBeNull();
    const loaded = gameFromSave(loadSave("slot1"), "slot1");
    expect(loaded.state.combat!.abilityFight![hero.id]!.watched).toEqual({ targetId: foe.id, streak: 2 });
    for (const broken of [{ targetId: foe.id, streak: 0 }, { targetId: 1, streak: 1 }, { streak: 1 }, "x"]) {
      loaded.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, watched: broken } } as never;
      expect(isSaveStateValid(loaded.state), JSON.stringify(broken)).toBe(false);
    }
  });

  test("harmful statuses on it last longer, a stun does not, and an Elite's turn cap holds", () => {
    gazing([sure, longer], (f) => {
      const turns = (id: string) => found(f.foe, id).turnsRemaining;
      f.foe.tier = "elite";
      const restore = mockAll([[BALANCE.combat.stunResistPercentByTier, { elite: 0 }]]);
      try {
        use(f, lingering);
        expect([turns(hex.id), turns(daze.id), turns(capped.id)]).toEqual([2, 2, 2]);
        f.foe.activeStatusEffects = [];
        use(f, lingering);
        expect([turns(hex.id), turns(daze.id), turns(capped.id)]).toEqual([3, 2, 2]);
        f.foe.activeStatusEffects = [];
        use(f, tap);
        expect(turns(hex.id)).toBe(3);
      } finally {
        restore();
      }
    });
  });

  test("direct damage rises with the streak up to the limit", () => {
    gazing([expose], (f) => {
      expect([1, 2, 3, 4].map(() => use(f, jab))).toEqual([100, percentMore(10), percentMore(20), percentMore(25)]);
    });
  });

  type Fight = ReturnType<typeof fight>;
  const allyOf = (f: Fight) => f.ctx.party.find((c) => c.id !== f.hero.id && c.classId !== "ninja")!;
  const allyRef = (f: Fight): CombatantRef => ({ kind: "character", id: allyOf(f).id });
  function clone(f: Fight): Summon {
    const owner = f.ctx.party.find((c) => c.classId === "ninja")!;
    spawnAdditionalSummon({ kind: "summon", summonCastId: getClass("ninja").passiveSkill.cloneSummonCastId }, owner, f.combat, f.ctx, [], { fromPassive: true });
    return Object.assign(f.ctx.summons.at(-1)!, { attack: 100, maxActions: 100 });
  }
  const summonTurn = (f: Fight, summon: Summon) => f.lost(() => runSummonTurn({ kind: "summon", id: summon.id }, f.combat, f.ctx));
  function allyTurn(f: Fight): number {
    const ally = allyOf(f);
    ally.mp = ally.maxMp = 1000;
    f.combat.queuedActions = [{ actor: allyRef(f), source: { kind: "skill", skillId: jab.id }, targets: on(f.foe) }];
    return f.lost(() => runCharacterTurn(allyRef(f), f.combat, f.ctx));
  }

  /** The damage of one hit on an unwatched foe, then on the same foe under the watcher's 10%. */
  function plainAndExposed(act: (f: Fight) => number): [number, number] {
    const damage = (effects: AbilityEffect[]) => {
      let taken = 0;
      gazing(effects, (f) => {
        const classSkills = getClass(allyOf(f).classId).skills;
        classSkills.push(jab);
        try {
          use(f, jab);
          taken = act(f);
        } finally {
          classSkills.pop();
        }
      });
      return taken;
    };
    return [damage([]), damage([expose])];
  }

  test.each<[string, (f: Fight) => number]>([
    ["an ally's turn", allyTurn],
    ["a summon's basic attack", (f) => summonTurn(f, clone(f))],
    ["a summon's skill", (f) => {
      spawnAdditionalSummon({ kind: "summon", summonCastId: "summon-goblin" }, allyOf(f), f.combat, f.ctx, [], { fromPassive: true });
      f.ctx.rng.weightedPick = (items) => items[0]!;
      return summonTurn(f, f.ctx.summons.at(-1)!);
    }],
    ["a Command", (f) => {
      const ally = allyOf(f);
      const minion = clone(f);
      return f.lost(() => castOwnAction(jab, ally, [f.foe], f.combat, f.ctx, f.combat.log, { commandedOwnerId: ally.id, minion }));
    }],
    ["an Overwatch shot", (f) => {
      applyStatusEffectToActor(allyOf(f), watch.id, 3, { log: [] });
      applyStatusEffectToActor(f.foe, daze.id, 1, { log: [] });
      f.combat.queuedActions = [];
      return f.lost(() => resolveRound(f.combat, f.ctx));
    }],
    ["a counter-attack", (f) => {
      applyStatusEffectToActor(allyOf(f), answer.id, 3, { log: [] });
      return f.lost(() => onStruckByMonster(allyOf(f), f.foe, f.combat, f.ctx));
    }],
    ["a storm strike", (f) => {
      applyStatusEffectToActor(allyOf(f), splash.id, 3, { log: [] });
      return allyTurn(f);
    }],
    ["an ally's added strike", (f) => {
      const ally = allyOf(f);
      const swing = made("made-swing", { slot: 0, mpCost: 0, effects: [HIT] });
      const classSkills = getClass(ally.classId).skills;
      classSkills.push(swing);
      let taken = 0;
      try {
        carrying([{ kind: "extraStrike", percent: 100 }], (give) => {
          give(ally);
          f.combat.queuedActions = [{ actor: allyRef(f), source: { kind: "skill", skillId: swing.id }, targets: on(f.foe) }];
          taken = f.lost(() => runCharacterTurn(allyRef(f), f.combat, f.ctx));
        });
      } finally {
        classSkills.splice(classSkills.indexOf(swing), 1);
      }
      expect(f.combat.log.filter((entry) => entry.text.includes("damage")).length).toBeGreaterThanOrEqual(3);
      return taken;
    }],
  ])("the exposure reaches %s", (_, act) => {
    const [plain, exposed] = plainAndExposed(act);
    expect(plain).toBeGreaterThan(0);
    expect(exposed).toBe(percentMore(10, plain));
  });

  test.each<[string, (f: Fight) => number]>([
    ["a bomb", (f) => {
      applyStatusEffectToActor(f.foe, charge.id, 2, { log: [] }, undefined, undefined, undefined, undefined, undefined, allyOf(f).id);
      return f.lost(() => detonateStatus(f.foe, found(f.foe, charge.id), f.combat, f.ctx, f.combat.log));
    }],
    ["a summon's mine", (f) => {
      const summon = clone(f);
      placeFieldStatus({ kind: "placeFieldStatus", statusEffectId: trap.id, durationTurns: 2 }, summon, f.combat, f.ctx, f.combat.log, 100);
      return f.lost(() => detonateMine(summon.id, f.foe, f.combat, f.ctx, f.combat.log));
    }],
    ["a summon's death burst", (f) => {
      const summon = clone(f);
      summon.deathBurst = { ...blast, target: "all", statusEffectChance: 0, offensiveStatOverride: 0 } as Summon["deathBurst"];
      summon.actionsTaken = summon.maxActions;
      return f.lost(() => expireSummonIfDone(summon, f.combat, f.ctx, f.combat.log));
    }],
    ["an item used in a round", (f) => {
      f.ctx.inventory["pitch-bomb"] = 1;
      applyStatusEffectToActor(f.foe, daze.id, 1, { log: [] });
      f.combat.queuedActions = [{ actor: allyRef(f), source: { kind: "item", itemId: "pitch-bomb" }, targets: on(f.foe) }];
      return f.lost(() => resolveRound(f.combat, f.ctx));
    }],
    ["damage a summon reflects", (f) => {
      const summon = clone(f);
      applyStatusEffectToActor(summon, mirror.id, 2, { log: [] });
      return f.lost(() => resolveSkillEffect(HIT, f.foe, summon, { log: f.combat.log }));
    }],
  ])("the exposure leaves out %s", (_, act) => {
    const [plain, exposed] = plainAndExposed(act);
    expect(plain).toBeGreaterThan(0);
    expect(exposed).toBe(plain);
  });

  test("an Artifact mark still reaches a bomb", () => {
    const [plain, marked] = plainAndExposed((f) => {
      const sighted = found(f.foe, sight.id);
      if (sighted) sighted.artifactMark = { ownerId: allyOf(f).id, expiry: 99 };
      applyStatusEffectToActor(f.foe, charge.id, 2, { log: [] }, undefined, undefined, undefined, undefined, undefined, allyOf(f).id);
      return f.lost(() => detonateStatus(f.foe, found(f.foe, charge.id), f.combat, f.ctx, f.combat.log));
    });
    expect(marked).toBe(percentMore(10, plain));
  });

  test("the exposure shares the damage cap", () => {
    const cap = BALANCE.artifacts.damageBonusCapPercent;
    gazing([{ ...expose, percent: cap - 5, limit: 100 } as AbilityEffect, { kind: "directDamage", percent: 10 }], (f) => {
      use(f, jab);
      expect(use(f, jab)).toBe(percentMore(cap));
    });
  });

  test("only an attack on it renews the exposure, which a save keeps", () => {
    gazing([expose], (f) => {
      use(f, jab);
      found(f.foe, sight.id).turnsRemaining = 1;
      f.turn({ kind: "skill", skillId: mend.id }, [f.ref]);
      expect(found(f.foe, sight.id).turnsRemaining).toBe(1);
      use(f, jab);
      expect(found(f.foe, sight.id)).toMatchObject({ turnsRemaining: 2, artifactDirectExposurePercent: 20, exposesToAll: true });
      expect(isSaveMonstersValid([f.foe])).toBe(true);
      found(f.foe, sight.id).exposesToAll = 1 as never;
      expect(isSaveMonstersValid([f.foe])).toBe(false);
    });
  });

  test("the target row says it cannot be missed", () => {
    carrying([sure], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "archer"]);
      const hero = game.state.party[3]!;
      give(hero);
      const [first, second] = [spawnInto(game.ctx, "goblin"), spawnInto(game.ctx, "dungeon-rat")];
      const combat = (game.state.combat = startCombat(game.state.currentRoomId, [first.id, second.id], game.ctx, false));
      combat.abilityFight = { [hero.id]: { damagingActions: 0, watched: { targetId: second.id, streak: 1 } } };
      const rows = (source: SkillDefinition) => {
        const out = renderMain(game, { kind: "pickTarget", actorRef: { kind: "character", id: hero.id }, source: { kind: "skill", skill: source }, candidates: [...on(first), ...on(second)] });
        return (typeof out === "string" ? out : out.chunks.map((chunk) => chunk.text).join("")).split("\n");
      };
      const noted = (source: SkillDefinition) => rows(source).filter((line) => line.endsWith(" — cannot miss"));
      expect(noted(jab)).toEqual([rows(jab).find((line) => line.includes(second.name))!]);
      expect(noted(made("made-true", { alwaysHits: true, effects: [HIT] }))).toEqual([]);
      const gamble = made("made-gamble", { coinFlip: { sides: 6, winFromFace: 4 }, effects: [HIT] });
      expect(noted(gamble)).toEqual([]);
      const rigged = madeStatus("made-rigged", { coinFlipAlwaysWins: true });
      STATUS_EFFECTS.push(rigged);
      try {
        applyStatusEffectToActor(hero, rigged.id, 1, { log: [] });
        expect(noted(gamble)).toHaveLength(1);
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(rigged), 1);
      }
      for (const source of [
        { kind: "item", item: getItem("pitch-bomb") },
        { kind: "command", skill: jab, commandSkillId: jab.id, order: { summonId: "made", skillId: "made" } },
      ] as const) {
        const out = renderMain(game, { kind: "pickTarget", actorRef: { kind: "character", id: hero.id }, source, candidates: on(second) });
        const text = typeof out === "string" ? out : out.chunks.map((chunk) => chunk.text).join("");
        expect(text).toContain(second.name);
        expect(text).not.toContain("cannot miss");
      }
    });
  });

  test("the lines it shows", () => {
    const line = (...effects: AbilityEffect[]) => formatAbilityEffect({ ...getAbility("fixed-gaze"), effects });
    expect(line({ kind: "alwaysHit", chance: 10 }, sure)).toBe("10% chance to bypass a hit or debuff-chance roll entirely. Against the enemy your last attack hit, your hits and harmful statuses cannot fail.");
    expect(line(longer)).toBe("Harmful statuses you put on that enemy last 1 turn longer, unless they cost a turn.");
    expect(line(expose)).toBe("Each attack in a row on the same enemy makes it take 10% more direct damage from everyone, up to 25%.");
  });

  test.each<[string, AbilityEffect]>([
    ["a watched hit short of certain", { kind: "alwaysHit", chance: 50, on: "watched" }],
    ["watched turns that wait", { kind: "statusTurns", turns: 1, after: "dodge", on: "watched" }],
    ["a helpful exposure", { ...expose, statusEffectId: STATUS_EFFECTS.find(isHelpfulStatusEffect)!.id } as AbilityEffect],
    ["an exposure of nothing", { ...expose, percent: 0 } as AbilityEffect],
    ["an exposure past all of the damage", { ...expose, percent: 101 } as AbilityEffect],
    ["an exposure with no room to grow", { ...expose, limit: 0 } as AbilityEffect],
    ["an exposure limit past all of the damage", { ...expose, limit: 101 } as AbilityEffect],
  ])("refuses %s", (_, effect) => {
    withAbility([effect], (id) => expect(() => validateAbilities([getAbility(id)])).toThrow(effect.kind));
  });
});

describe("hunting with the pack", () => {
  const hunt: AbilityEffect = { kind: "packHunt", percent: 20 };
  const each: AbilityEffect = { kind: "packHuntEach", percent: 5 };
  const call: AbilityEffect = { kind: "packCall", percent: 10 };

  const jab = made("made-jab", { effects: [HIT] });
  const twice = made("made-twice", { effects: [HIT, HIT] });
  const mend = made("made-mend", { target: "self", effects: [{ kind: "heal", amount: 1, offenseMultiplierPercent: 0 }] });

  type Fight = ReturnType<typeof fight>;
  function packed(effects: AbilityEffect[], body: (f: Fight) => void, classId = "summoner"): void {
    carrying(effects, (give) => {
      const f = fight(classId);
      give(f.hero);
      withMade(f.hero, [jab, twice, mend, pulse], () => body(f));
    });
  }

  const allies = (f: Fight) => f.ctx.party.filter((c) => c !== f.hero) as [Character, Character, Character];
  const lostBy = (foe: Monster, body: () => void) => {
    const before = foe.hp;
    body();
    return before - foe.hp;
  };
  const cast = (f: Fight, hero: Character, skill: SkillDefinition = jab, foe: Monster = f.foe) =>
    lostBy(foe, () => castOwnAction(skill, hero, [foe], f.combat, f.ctx, f.combat.log));
  const mine = (f: Fight, foe: Monster = f.foe) => cast(f, f.hero, jab, foe);
  function throwDie(f: Fight, hero: Character): number {
    hero.dice = 1;
    return cast(f, hero, throwing);
  }
  function minion(f: Fight, owner: Character, summonCastId = "shadow-clone"): Summon {
    spawnAdditionalSummon({ kind: "summon", summonCastId }, owner, f.combat, f.ctx, [], { fromPassive: true });
    const summon = f.ctx.summons.at(-1)!;
    return Object.assign(summon, { attack: 100, maxActions: 100 });
  }
  const minionTurn = (f: Fight, summon: Summon, foe: Monster = f.foe) => lostBy(foe, () => {
    f.combat.queuedActions = [];
    f.ctx.rng.pick = <T>(items: readonly T[]): T => items.find((item) => (item as CombatantRef).id === foe.id) ?? items[0]!;
    runSummonTurn({ kind: "summon", id: summon.id }, f.combat, f.ctx);
  });
  const pack = (f: Fight) => f.combat.abilityFight?.[f.hero.id];

  test("an enemy an ally hit since the last action takes more, and only that one", () => {
    packed([hunt], (f) => {
      const other = another(f);
      const [ally] = allies(f);
      cast(f, ally);
      expect(mine(f, other)).toBe(100);
      expect(mine(f)).toBe(100);
      cast(f, ally);
      expect(mine(f)).toBe(percentMore(20));
      expect(mine(f)).toBe(100);
    });
  });

  test.each<[string, (f: Fight) => void]>([
    ["an ally's action", (f) => void cast(f, allies(f)[0])],
    ["an ally's thrown die", (f) => void throwDie(f, f.ctx.party.find((c) => c.classId === "jester")!)],
    ["an ally's channel pulse", (f) => {
      const [ally] = allies(f);
      f.combat.queuedActions = [];
      applyStatusEffectToActor(ally, hold.id, 2, { log: [] });
      runCharacterTurn({ kind: "character", id: ally.id }, f.combat, f.ctx);
    }],
    ["the hero's own minion", (f) => void minionTurn(f, minion(f, f.hero))],
    ["an ally's minion", (f) => void minionTurn(f, minion(f, allies(f)[0]))],
    ["a minion's skill", (f) => {
      f.ctx.rng.weightedPick = (items) => items[0]!;
      minionTurn(f, minion(f, allies(f)[0], "summon-goblin"));
    }],
    ["a commanded minion", (f) => {
      const [ally] = allies(f);
      castOwnAction(jab, ally, [f.foe], f.combat, f.ctx, f.combat.log, { commandedOwnerId: ally.id, minion: minion(f, ally) });
    }],
  ])("counts %s", (_, hit) => {
    packed([hunt], (f) => {
      hit(f);
      expect(mine(f)).toBe(percentMore(20));
    });
  });

  test.each<[string, (f: Fight, ally: Character) => void]>([
    ["a bomb", (f, ally) => {
      applyStatusEffectToActor(f.foe, fuse.id, 2, { log: [] }, undefined, undefined, undefined, undefined, undefined, ally.id);
      detonateStatus(f.foe, found(f.foe, fuse.id), f.combat, f.ctx, f.combat.log);
    }],
    ["a counter", (f, ally) => {
      applyStatusEffectToActor(ally, answer.id, 3, { log: [] });
      onStruckByMonster(ally, f.foe, f.combat, f.ctx);
    }],
    ["an Overwatch shot", (f, ally) => {
      applyStatusEffectToActor(ally, watch.id, 3, { log: [] });
      applyStatusEffectToActor(f.foe, daze.id, 1, { log: [] });
      f.combat.queuedActions = [];
      resolveRound(f.combat, f.ctx);
    }],
    ["an item", (f, ally) => void applySkillEffects(made("made-flask", { fromItem: true, effects: [HIT] }), ally, [f.foe], f.combat, f.ctx, f.combat.log)],
    ["a free cast", (f, ally) => void applySkillEffects(jab, ally, [f.foe], f.combat, f.ctx, f.combat.log)],
    ["a mine", (f, ally) => {
      placeFieldStatus({ kind: "placeFieldStatus", statusEffectId: trap.id, durationTurns: 2 }, ally, f.combat, f.ctx, f.combat.log, 100);
      detonateMine(ally.id, f.foe, f.combat, f.ctx, f.combat.log);
    }],
    ["damage over time", (f, ally) => {
      applyStatusEffectToActor(f.foe, burn.id, 2, { log: [] }, undefined, undefined, undefined, undefined, undefined, ally.id);
      tickDotEffects(f.foe, { party: f.ctx.party, log: f.combat.log });
    }],
    ["the hero's own earlier hit", (f) => void mine(f)],
  ])("does not count %s", (_, act) => {
    packed([hunt], (f) => {
      const before = f.foe.hp;
      act(f, allies(f)[0]);
      expect(f.foe.hp).toBeLessThan(before);
      expect(pack(f)?.hitByOthers).toBeUndefined();
    });
  });

  test("a clone's echo does not count", () => {
    packed([hunt], (f) => {
      const ninja = f.ctx.party.find((c) => c.classId === "ninja")!;
      ninja.level = 100;
      const passive = getClass("ninja").passiveSkill;
      const restore = mockAll([[passive, { echo: { ...passive.echo!, skillIds: [jab.id] } }]]);
      try {
        const clone = minion(f, ninja, passive.cloneSummonCastId);
        cast(f, ninja);
        expect(clone.echoedRound).toBe(f.combat.roundNumber);
        expect(pack(f)!.hitByOthers).toEqual({ [f.foe.id]: [ninja.id] });
      } finally {
        restore();
      }
    });
  });

  test("a lost turn and an item keep the memory, any action clears it", () => {
    packed([hunt], (f) => {
      const [ally] = allies(f);
      cast(f, ally);
      applyStatusEffectToActor(f.hero, daze.id, 1, { log: [] });
      f.use(jab);
      f.hero.activeStatusEffects = [];
      f.ctx.inventory["cracker-string"] = 1;
      f.turn({ kind: "item", itemId: "cracker-string" }, [{ kind: "monster", id: f.foe.id }]);
      expect(f.use(jab)).toBe(percentMore(20));
      cast(f, ally);
      f.turn({ kind: "skill", skillId: mend.id }, [f.ref]);
      expect(f.use(jab)).toBe(100);
    });
  });

  test("the bearer's summons and the next ally deal more to an enemy the bearer hit", () => {
    packed([call], (f) => {
      const other = another(f);
      const [first, second] = allies(f);
      const own = minion(f, f.hero);
      const theirs = minion(f, second);
      expect(minionTurn(f, own)).toBe(100);
      mine(f);
      expect(minionTurn(f, theirs)).toBe(100);
      expect(minionTurn(f, own)).toBe(percentMore(10));
      expect(cast(f, first, jab, other)).toBe(100);
      expect(cast(f, first, twice)).toBe(2 * percentMore(10));
      expect(cast(f, second)).toBe(100);
      f.foe.activeStatusEffects = [];
      f.foe.defense = 0;
      expect(minionTurn(f, own)).toBe(percentMore(10));
      f.turn({ kind: "skill", skillId: mend.id }, [f.ref]);
      expect(minionTurn(f, own)).toBe(100);
      expect(cast(f, first)).toBe(100);
    });
  });

  test("with summonsToo the bearer's summons hunt as well, each on what the others hit", () => {
    const together = { ...hunt, summonsToo: true } as AbilityEffect;
    packed([together, each], (f) => {
      const [ally] = allies(f);
      const own = minion(f, f.hero);
      const theirs = minion(f, ally);
      expect(minionTurn(f, own)).toBe(100);
      expect(minionTurn(f, own)).toBe(100);
      cast(f, ally);
      expect(minionTurn(f, own)).toBe(percentMore(20));
      expect(minionTurn(f, theirs)).toBe(100);
      expect(minionTurn(f, own)).toBe(percentMore(25));
      mine(f);
      expect(minionTurn(f, own)).toBe(100);
    });
    packed([hunt], (f) => {
      cast(f, allies(f)[0]);
      expect(minionTurn(f, minion(f, f.hero))).toBe(100);
    });
  });

  test("the bearer's Command carries the call, and is an action that ends it", () => {
    packed([call], (f) => {
      const own = minion(f, f.hero);
      const command = () => lostBy(f.foe, () => castOwnAction(jab, f.hero, [f.foe], f.combat, f.ctx, f.combat.log, { commandedOwnerId: f.hero.id, minion: own }));
      mine(f);
      expect(command()).toBe(percentMore(10));
      expect(command()).toBe(100);
    });
  });

  test("each further hitter adds its share, the same one twice adds once", () => {
    packed([hunt, each], (f) => {
      const [first, second] = allies(f);
      cast(f, first);
      cast(f, first);
      expect(mine(f)).toBe(percentMore(20));
      cast(f, first);
      cast(f, second);
      minionTurn(f, minion(f, f.hero));
      expect(mine(f)).toBe(percentMore(30));
    });
  });

  test("shares the damage cap, on the bearer, a called ally and a minion alike", () => {
    const cap = BALANCE.artifacts.damageBonusCapPercent;
    packed([{ ...hunt, percent: cap } as AbilityEffect, { ...call, percent: cap + 50 } as AbilityEffect, { kind: "directDamage", percent: 10 }], (f) => {
      const [ally] = allies(f);
      cast(f, ally);
      expect(mine(f)).toBe(percentMore(cap));
      expect(minionTurn(f, minion(f, f.hero))).toBe(percentMore(cap));
    });
  });

  test("a thrown die takes it too", () => {
    packed([hunt], (f) => {
      const plain = throwDie(f, f.hero);
      expect(plain).toBeGreaterThan(0);
      cast(f, allies(f)[0]);
      expect(throwDie(f, f.hero)).toBe(Math.round((plain * 120) / 100));
    }, "jester");
  });

  test("an item the bearer throws takes no bonus and keeps the memory", () => {
    packed([hunt], (f) => {
      cast(f, allies(f)[0]);
      const flask = made("made-flask", { fromItem: true, effects: [HIT] });
      expect(lostBy(f.foe, () => applySkillEffects(flask, f.hero, [f.foe], f.combat, f.ctx, f.combat.log))).toBe(100);
      expect(mine(f)).toBe(percentMore(20));
    });
  });

  test("a fallen bearer gives no ally anything", () => {
    packed([call], (f) => {
      mine(f);
      f.hero.hp = 0;
      f.hero.isAlive = false;
      expect(cast(f, allies(f)[0])).toBe(100);
    });
  });

  const unordered: [string, (f: Fight, hero: Character) => number][] = [
    ["an Overwatch shot", (f, hero) => {
      applyStatusEffectToActor(hero, watch.id, 3, { log: [] });
      applyStatusEffectToActor(f.foe, daze.id, 1, { log: [] });
      f.combat.queuedActions = [];
      return lostBy(f.foe, () => resolveRound(f.combat, f.ctx));
    }],
    ["a counter-attack", (f, hero) => {
      applyStatusEffectToActor(hero, answer.id, 3, { log: [] });
      return lostBy(f.foe, () => onStruckByMonster(hero, f.foe, f.combat, f.ctx));
    }],
    ["a channel pulse", (f, hero) => {
      applyStatusEffectToActor(hero, hold.id, 2, { log: [] });
      f.combat.queuedActions = [];
      return lostBy(f.foe, () => runCharacterTurn({ kind: "character", id: hero.id }, f.combat, f.ctx));
    }],
  ];

  test.each(unordered)("the bearer's %s takes their own bonus and clears nothing", (_, act) => {
    packed([hunt, each], (f) => {
      const [first, second] = allies(f);
      cast(f, first);
      cast(f, second);
      expect(act(f, f.hero)).toBe(percentMore(25));
      expect(mine(f)).toBe(percentMore(25));
    });
  });

  test.each(unordered)("an ally's %s neither takes nor uses up the call", (_, act) => {
    packed([call], (f) => {
      const [ally] = allies(f);
      mine(f);
      expect(act(f, ally)).toBe(100);
      expect(cast(f, ally)).toBe(percentMore(10));
    });
  });

  test("a storm strike of the bearer takes their own bonus, an ally's leaves the call out", () => {
    packed([hunt, each, call], (f) => {
      const [first, second] = allies(f);
      cast(f, first);
      cast(f, second);
      applyStatusEffectToActor(f.hero, splash.id, 3, { log: [] });
      expect(mine(f)).toBe(2 * percentMore(25));
      applyStatusEffectToActor(first, splash.id, 3, { log: [] });
      expect(cast(f, first)).toBe(percentMore(10) + 100);
    });
  });

  test("the bearer's stack burst takes their own bonus", () => {
    packed([hunt], (f) => {
      f.hero.level = 100;
      const passive = getClass("warlock").passiveSkill;
      const burst = made("made-burst", { effects: [HIT] });
      const restore = mockAll([[passive, { stackBurst: { statusEffectId: mark.id, atStacks: 1, removeStacks: 1, skillId: burst.id } }]]);
      try {
        withMade(f.hero, [burst], () => {
          const curse = made("made-curse", { effects: [{ kind: "applyStatusEffect", statusEffectId: mark.id, durationTurns: 3 }] });
          const plain = cast(f, f.hero, curse);
          expect(plain).toBeGreaterThan(0);
          cast(f, allies(f)[0], mend);
          cast(f, allies(f)[0]);
          expect(cast(f, f.hero, curse)).toBe(percentMore(20, plain));
        });
      } finally {
        restore();
      }
    }, "warlock");
  });

  test("an ally's area action takes the call on every called enemy, and uses it up", () => {
    packed([call], (f) => {
      const other = another(f);
      const [first, second] = allies(f);
      const sweep = (hero: Character) => {
        const before = other.hp;
        const onFoe = lostBy(f.foe, () => castOwnAction(pulse, hero, [f.foe, other], f.combat, f.ctx, f.combat.log));
        return [onFoe, before - other.hp];
      };
      sweep(f.hero);
      expect(sweep(first)).toEqual([percentMore(10), percentMore(10)]);
      expect(sweep(second)).toEqual([100, 100]);
    });
  });

  test("the bearer's missed action clears the memory and the call", () => {
    packed([hunt, call], (f) => {
      mine(f);
      cast(f, allies(f)[0]);
      blinded(f, () => expect(mine(f)).toBe(0));
      expect([pack(f)!.hitByOthers, pack(f)!.called]).toEqual([undefined, undefined]);
    });
  });

  test("an ally's miss leaves the call", () => {
    packed([call], (f) => {
      const [ally] = allies(f);
      mine(f);
      blinded(f, () => expect(cast(f, ally)).toBe(0));
      expect(cast(f, ally)).toBe(percentMore(10));
    });
  });

  test("nothing is remembered when nobody carries it", () => {
    packed([], (f) => {
      mine(f);
      cast(f, allies(f)[0]);
      minionTurn(f, minion(f, f.hero));
      expect(Object.values(f.combat.abilityFight ?? {}).filter((state) => state.hitByOthers || state.called)).toEqual([]);
    });
  });

  test("an enemy that falls is forgotten", () => {
    packed([hunt, call], (f) => {
      const other = another(f);
      mine(f, other);
      cast(f, allies(f)[0], jab, other);
      other.hp = 0;
      afterDeaths(f.combat, f.ctx);
      expect([pack(f)!.hitByOthers, pack(f)!.called]).toEqual([{}, {}]);
    });
  });

  test("a saved memory comes back, on a fallen or unknown enemy too, and a broken one is refused", () => {
    const game = new Game(11, ["knight", "mage", "rogue", "summoner"]);
    const hero = game.state.party[3]!;
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    foe.hp = 0;
    const memory = { damagingActions: 0, hitByOthers: { [foe.id]: [game.state.party[0]!.id], gone: ["a"] }, called: { [foe.id]: "summons" as const, gone: "allyAndSummons" as const } };
    game.state.combat.abilityFight = { [hero.id]: structuredClone(memory) };
    game.currentSaveSlot = "slot1";
    expect(saveRun(game)).not.toBeNull();
    const loaded = gameFromSave(loadSave("slot1"), "slot1");
    expect(loaded.state.combat!.abilityFight![hero.id]).toEqual(memory);
    for (const broken of [{ hitByOthers: { a: "x" } }, { hitByOthers: { a: [1] } }, { hitByOthers: [] }, { called: { a: "x" } }, { called: [] }]) {
      loaded.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, ...broken } } as never;
      expect(isSaveStateValid(loaded.state), JSON.stringify(broken)).toBe(false);
    }
  });

  test("the target row shows the bonus of the moment, to the bearer and to a called ally", () => {
    carrying([hunt, call], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "summoner"]);
      const [knight, , , hero] = game.state.party as [Character, Character, Character, Character];
      give(hero);
      const [first, second] = [spawnInto(game.ctx, "goblin"), spawnInto(game.ctx, "dungeon-rat")];
      const combat = (game.state.combat = startCombat(game.state.currentRoomId, [first.id, second.id], game.ctx, false));
      const noted = (actor: Character, skill: SkillDefinition) => {
        const out = renderMain(game, { kind: "pickTarget", actorRef: { kind: "character", id: actor.id }, source: { kind: "skill", skill }, candidates: [first, second].map((m) => ({ kind: "monster" as const, id: m.id })) });
        const rows = (typeof out === "string" ? out : out.chunks.map((chunk) => chunk.text).join("")).split("\n");
        return rows.flatMap((row) => / — \+(\d+)% damage$/.exec(row)?.map((_, i, match) => `${row.includes(first.name) ? "first" : "second"} ${match[1]}`).slice(1) ?? []);
      };
      expect(noted(hero, jab)).toEqual([]);
      combat.abilityFight = { [hero.id]: { damagingActions: 0, hitByOthers: { [second.id]: [knight.id] }, called: { [first.id]: "allyAndSummons" } } };
      expect(noted(hero, jab)).toEqual(["second 20"]);
      expect(noted(knight, jab)).toEqual(["first 10"]);
      expect(noted(hero, mend)).toEqual([]);

      combat.abilityFight = {};
      second.hp = second.maxHp = 1_000_000;
      second.defense = 0;
      game.ctx.rng.next = () => 0.5;
      game.ctx.rng.chance = () => false;
      const hit = (actor: Character) => {
        const before = second.hp;
        castOwnAction(jab, actor, [second], combat, game.ctx, combat.log);
        return before - second.hp;
      };
      const plain = hit(hero);
      hit(knight);
      const [, percent] = noted(hero, jab).find((row) => row.startsWith("second"))!.split(" ");
      expect(hit(hero)).toBe(percentMore(Number(percent), plain));
    });
  });

  test("the lines it shows", () => {
    const line = (effect: AbilityEffect) => formatAbilityEffect({ ...getAbility("predators-edge"), effects: [effect] });
    expect(line(hunt)).toBe("20% more direct damage to an enemy that an ally or summon has hit since your last action.");
    expect(line({ ...hunt, summonsToo: true } as AbilityEffect)).toBe("You and your summons deal 20% more direct damage to an enemy that another ally or summon has hit since your last action.");
    expect(line(call)).toBe("After you hit an enemy, your summons and the next ally to hit it deal 10% more to it.");
    expect(line(each)).toBe("5% more for each further ally or summon that hit it.");
  });
});

describe("a bound enemy", () => {
  const each: AbilityEffect = { kind: "afflictedDamage", percent: 5 };
  const all: AbilityEffect = { kind: "afflictedExposure", count: 2, percent: 12 };
  const jab = made("made-jab", { effects: [HIT] });
  const stacking = madeStatus("made-hex-stacks", { harmful: true, stackable: true, maxStacks: 3 });
  const other = madeStatus("made-hex-other", { harmful: true });

  type Fight = ReturnType<typeof fight>;
  function hexing(effects: AbilityEffect[], body: (f: Fight, ally: Character) => void): void {
    carrying(effects, (give) => {
      const f = fight("warlock");
      give(f.hero);
      STATUS_EFFECTS.push(stacking, other);
      try {
        withMade(f.hero, [jab, pulse], () => body(f, f.ctx.party.find((c) => c.classId === "knight")!));
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(stacking), 2);
      }
    });
  }
  const put = (f: Fight, ...ids: Id[]) => ids.forEach((id) => applyStatusEffectToActor(f.foe, id, 3, { log: [] }));
  const by = (f: Fight, hero: Character) => f.lost(() => castOwnAction(jab, hero, [f.foe], f.combat, f.ctx, f.combat.log));

  test("each harmful status adds to direct damage, an ally's included, and stacks count once", () => {
    hexing([each], (f, ally) => {
      expect(by(f, f.hero)).toBe(100);
      put(f, stacking.id, stacking.id, might.id);
      expect(by(f, f.hero)).toBe(percentMore(5));
      put(f, other.id);
      expect(by(f, f.hero)).toBe(percentMore(10));
      expect(by(f, ally)).toBe(100);
    });
  });

  test("the one this action puts on does not count yet", () => {
    hexing([each, { kind: "afflict", statusEffectIds: [other.id], durationTurns: 3, percent: 100 }], (f) => {
      expect(f.use(jab)).toBe(100);
      expect(f.use(jab)).toBe(percentMore(5));
    });
  });

  test("an enemy with enough of them takes more from every hero and summon", () => {
    hexing([all], (f, ally) => {
      spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ally, f.combat, f.ctx, [], { fromPassive: true });
      const summon = Object.assign(f.ctx.summons.at(-1)!, { attack: 100, maxActions: 100 });
      const minion = () => f.lost(() => {
        f.combat.queuedActions = [];
        runSummonTurn({ kind: "summon", id: summon.id }, f.combat, f.ctx);
      });
      put(f, stacking.id);
      const plain = minion();
      expect(plain).toBeGreaterThan(0);
      expect(by(f, ally)).toBe(100);
      put(f, other.id);
      expect(minion()).toBe(percentMore(12, plain));
      expect(by(f, ally)).toBe(percentMore(12));
      expect(by(f, f.hero)).toBe(percentMore(12));
    });
  });

  test("an ally's Overwatch shot takes the exposure too", () => {
    hexing([all], (f, ally) => {
      put(f, stacking.id, other.id);
      applyStatusEffectToActor(ally, watch.id, 3, { log: [] });
      expect(f.lost(() => resolveRound(f.combat, f.ctx))).toBe(percentMore(12));
    });
  });

  test("not from damage over time or an ability's own hit, and not once the bearer has fallen", () => {
    hexing([all], (f, ally) => {
      put(f, burn.id);
      const tick = () => f.lost(() => tickDotEffects(f.foe, { log: [], party: f.ctx.party }));
      const strike = () => f.lost(() => strikeWith(ally, f.foe, { percent: 0, flat: 100, animation: null, name: "x" }, f.combat, f.ctx));
      const before = [tick(), strike()];
      put(f, other.id);
      expect([tick(), strike()]).toEqual(before);
      expect(by(f, ally)).toBe(percentMore(12));
      f.hero.hp = 0;
      f.hero.isAlive = false;
      expect(by(f, ally)).toBe(100);
    });
  });

  test("all of it shares the damage cap", () => {
    const cap = BALANCE.artifacts.damageBonusCapPercent;
    hexing([{ ...each, percent: cap }, all], (f) => {
      put(f, stacking.id, other.id);
      expect(by(f, f.hero)).toBe(percentMore(cap));
    });
  });

  test("the target row shows the hero's own bonus", () => {
    carrying([each], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "warlock"]);
      const hero = game.state.party[3]!;
      give(hero);
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      withMade(hero, [jab], () => {
        const row = () => {
          const out = renderMain(game, { kind: "pickTarget", actorRef: { kind: "character", id: hero.id }, source: { kind: "skill", skill: jab }, candidates: [{ kind: "monster", id: foe.id }] });
          return typeof out === "string" ? out : out.chunks.map((chunk) => chunk.text).join("");
        };
        expect(row()).not.toContain("% damage");
        applyStatusEffectToActor(foe, "slowed", 3, { log: [] });
        applyStatusEffectToActor(foe, "weakened", 3, { log: [] });
        expect(row()).toContain(" — +10% damage");
      });
    });
  });
});

describe("an enemy that is failing", () => {
  const CLOSE: AbilityEffect = { kind: "targetMissingHp", percent: 40 };
  const MP: AbilityEffect = { kind: "brokenEnemyMp", percent: 10 };
  const rallied = madeStatus("made-rally", { directDamagePercent: 30, tickCategory: "statMod" });
  const GAINS: AbilityEffect = { kind: "brokenEnemyStatus", statusEffectId: rallied.id, durationTurns: 2 };
  const jab = made("made-jab", { effects: [HIT] });
  const twice = made("made-twice", { effects: [HIT, HIT] });

  type Fight = ReturnType<typeof fight>;
  function closing(effects: AbilityEffect[], body: (f: Fight, ally: Character) => void): void {
    STATUS_EFFECTS.push(rallied);
    try {
      carrying(effects, (give) => {
        const f = fight("rogue");
        give(f.hero);
        f.hero.mp = 0;
        f.hero.maxMp = 100_000;
        withMade(f.hero, [jab, twice], () => body(f, f.ctx.party.find((c) => c.classId === "knight")!));
      });
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(rallied), 1);
    }
  }
  const moment = (f: Fight) => Math.round((characterBaseStats(f.hero).maxMp * 10) / 100);
  const settle = (f: Fight) => afterDeaths(f.combat, f.ctx);
  const at = (f: Fight, hp: number, monster = f.foe) => {
    monster.hp = hp;
    settle(f);
  };
  const tiered = (f: Fight, tier: "elite" | "boss") => Object.assign(f.foe, { tier, maxHp: 1000, hp: 1000 });
  const gains = (f: Fight) => f.combat.log.filter((l) => l.text === t("resolver.restoreMp", { target: f.hero.name, amount: moment(f) })).length;

  test("the bonus follows the HP the target had when the action began", () => {
    closing([CLOSE], (f) => {
      const by = () => f.lost(() => castOwnAction(twice, f.hero, [f.foe], f.combat, f.ctx, f.combat.log));
      expect(by()).toBe(200);
      f.foe.maxHp = 1000;
      f.foe.hp = 500;
      expect(by()).toBe(2 * percentMore(20));
    });
  });

  test("the target row shows the bonus in whole percent", () => {
    carrying([CLOSE], (give) => {
      const game = new Game(11, ["knight", "mage", "rogue", "warlock"]);
      const hero = game.state.party[2]!;
      give(hero);
      const foe = spawnInto(game.ctx, "goblin");
      Object.assign(foe, { maxHp: 300, hp: 200 });
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      withMade(hero, [jab], () => {
        const out = renderMain(game, { kind: "pickTarget", actorRef: { kind: "character", id: hero.id }, source: { kind: "skill", skill: jab }, candidates: [{ kind: "monster", id: foe.id }] });
        const row = typeof out === "string" ? out : out.chunks.map((chunk) => chunk.text).join("");
        expect(row).toContain(" — +13% damage");
      });
    });
  });

  test("an enemy an ally kills gives MP once, a summoned one included", () => {
    closing([MP], (f, ally) => {
      const summoned = another(f);
      summoned.summonerId = f.foe.id;
      summoned.hp = 50;
      f.ctx.monsters.forEach((m) => (m.attack = 0));
      withMade(ally, [strike], () => {
        ally.mp = ally.maxMp = 1000;
        f.combat.queuedActions = [{ actor: { kind: "character", id: ally.id }, source: { kind: "skill", skillId: strike.id }, targets: [{ kind: "monster", id: summoned.id }] }];
        resolveRound(f.combat, f.ctx);
      });
      expect(summoned.hp).toBe(0);
      resolveRound(f.combat, f.ctx);
      expect(f.hero.mp).toBe(moment(f));
      expect(gains(f)).toBe(1);
    });
  });

  const mending = madeStatus("made-mending", { perTurnEffects: [{ kind: "heal", amount: 60 }], tickCategory: "dot" });
  function mended(body: (f: Fight) => void): void {
    STATUS_EFFECTS.push(mending);
    try {
      closing([MP], (f) => {
        f.ctx.monsters.forEach((m) => (m.attack = 0));
        body(f);
      });
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(mending), 1);
    }
  }

  test("a quarter lost to a tick and healed back in the same phase is still paid, once", () => {
    mended((f) => {
      tiered(f, "elite");
      f.foe.hp = 800;
      applyStatusEffectToActor(f.foe, burn.id, 1, { log: [] });
      applyStatusEffectToActor(f.foe, mending.id, 1, { log: [] });
      resolveRound(f.combat, f.ctx);
      expect(f.foe.hp).toBe(760);
      expect(f.hero.mp).toBe(moment(f));
      at(f, 700);
      expect(f.hero.mp).toBe(moment(f));
    });
  });

  test("a quarter of the next bar lost and healed back is paid with what was left of the last", () => {
    mended((f) => {
      tiered(f, "boss");
      at(f, 500);
      f.foe.barIndex = 1;
      tickDotEffects((applyStatusEffectToActor(f.foe, burn.id, 2, { log: [] }), Object.assign(f.foe, { hp: 800 })), { log: [], party: f.ctx.party });
      f.foe.hp = 1000;
      settle(f);
      expect(f.hero.mp).toBe(5 * moment(f));
    });
  });

  test("a bar held at its last HP has not lost its last quarter", () => {
    const boss = spawnMonster(FINAL_BOSS_ARCHETYPE.id, 100, { tier: "boss" });
    boss.barIndex = FINAL_BOSS_ARCHETYPE.bars!.findIndex((bar) => bar.protectedEntry);
    boss.hp = 0;
    boss.barEntryPending = true;
    noteQuartersLost(boss);
    expect(boss.quartersLost).toBe((boss.barIndex + 1) * QUARTERS - 1);
    delete boss.barEntryPending;
    noteQuartersLost(boss);
    expect(boss.quartersLost).toBe((boss.barIndex + 1) * QUARTERS);
  });

  test("what an enemy lost is kept through a save, which refuses a broken count", () => {
    const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
    const foe = spawnInto(game.ctx, "goblin");
    const valid = (quartersLost: unknown) => isSaveMonstersValid([{ ...foe, quartersLost: quartersLost as number }]);
    expect(valid(3)).toBe(true);
    expect(valid(-1)).toBe(false);
    expect(valid("2")).toBe(false);
  });

  test("a moment after the round's countdown gives the status to the end of the next round only", () => {
    closing([GAINS], (f, ally) => {
      tiered(f, "elite");
      f.foe.hp = 800;
      f.ctx.monsters.forEach((m) => (m.attack = 0));
      const summon = spawnSummon({ kind: "summon", summonCastId: "summon-golem" }, ally, f.combat, f.ctx, [])!;
      Object.assign(summon, { attack: 0, lifeTurnsLeft: 1, deathBurst: { amount: 100, offenseMultiplierPercent: 0, offensiveStatOverride: 0, statusEffectChance: 0 } });
      resolveRound(f.combat, f.ctx);
      expect(f.foe.hp).toBeLessThanOrEqual(750);
      expect(f.hero.activeStatusEffects).toHaveLength(1);
      resolveRound(f.combat, f.ctx);
      expect(f.hero.activeStatusEffects).toHaveLength(0);
    });
  });

  test("an enemy felled by a tick gives MP, the last one included", () => {
    closing([MP], (f) => {
      f.foe.hp = 50;
      applyStatusEffectToActor(f.foe, burn.id, 3, { log: [] });
      resolveRound(f.combat, f.ctx);
      expect(f.combat.outcome).toBe("victory");
      expect(f.hero.mp).toBe(moment(f));
    });
  });

  test("the real ability pays MP on a kill and no longer heals", () => {
    const f = fight("rogue");
    f.hero.equippedAbilityId = "executioners-instinct";
    f.hero.equippedAbilityLevel = 3;
    Object.assign(f.hero, { mp: 0, maxMp: 100_000, hp: 1 });
    at(f, 0);
    expect(f.hero.mp).toBeGreaterThan(0);
    expect(f.hero.hp).toBe(1);
  });

  test("a fallen bearer is paid nothing", () => {
    closing([MP, GAINS], (f, ally) => {
      Object.assign(f.hero, { isAlive: false, hp: 0 });
      at(f, 0);
      expect(f.hero.mp).toBe(0);
      expect(ally.activeStatusEffects).toEqual([]);
    });
  });

  test("an Elite's quarters count as they are crossed", () => {
    closing([MP, GAINS], (f) => {
      tiered(f, "elite");
      another(f);
      const paid = () => f.hero.mp / moment(f);
      at(f, 751);
      expect(paid()).toBe(0);
      at(f, 750);
      expect(paid()).toBe(1);
      at(f, 900);
      at(f, 700);
      expect(paid()).toBe(1);
      f.combat.log.length = 0;
      at(f, 250);
      expect(paid()).toBe(3);
      expect(f.combat.log.filter((l) => l.text.includes(rallied.name) && l.text.includes(f.hero.name))).toHaveLength(1);
      at(f, 0);
      expect(paid()).toBe(4);
    });
  });

  test("a normal enemy counts only when it falls", () => {
    closing([MP], (f) => {
      f.foe.maxHp = 1000;
      at(f, 1);
      expect(f.hero.mp).toBe(0);
      at(f, 0);
      expect(f.hero.mp).toBe(moment(f));
    });
  });

  test("a boss changing bars counts what was left of the old bar once and starts the new one at none", () => {
    closing([MP], (f) => {
      tiered(f, "boss");
      const paid = () => f.hero.mp / moment(f);
      at(f, 500);
      expect(paid()).toBe(2);
      f.foe.barIndex = 1;
      at(f, 1000);
      expect(paid()).toBe(4);
      at(f, 1000);
      expect(paid()).toBe(4);
      at(f, 750);
      expect(paid()).toBe(5);
    });
  });

  test("the whole party deals more direct damage until the next round ends, summons left out", () => {
    closing([GAINS], (f, ally) => {
      const summon = spawnSummon({ kind: "summon", summonCastId: "summon-golem" }, ally, f.combat, f.ctx, [])!;
      expect(summon).toBeDefined();
      another(f);
      tiered(f, "elite");
      at(f, 750);
      Object.assign(f.foe, { maxHp: 1_000_000, hp: 1_000_000 });
      for (const hero of f.ctx.party) expect(hero.activeStatusEffects.map((s) => s.statusEffectId)).toEqual([rallied.id]);
      expect(summon.activeStatusEffects).toEqual([]);
      withMade(ally, [], () => expect(f.lost(() => castOwnAction(jab, ally, [f.foe], f.combat, f.ctx, f.combat.log))).toBe(percentMore(30)));
      f.ctx.monsters.forEach((m) => (m.attack = 0));
      resolveRound(f.combat, f.ctx);
      expect(f.hero.activeStatusEffects).toHaveLength(1);
      resolveRound(f.combat, f.ctx);
      expect(f.hero.activeStatusEffects).toHaveLength(0);
    });
  });

  test("the status shares the damage cap", () => {
    const cap = BALANCE.artifacts.damageBonusCapPercent;
    closing([{ kind: "directDamage", percent: cap }, GAINS], (f) => {
      applyStatusEffectToActor(f.hero, rallied.id, 2, { log: [] });
      expect(f.lost(() => castOwnAction(jab, f.hero, [f.foe], f.combat, f.ctx, f.combat.log))).toBe(percentMore(cap));
    });
  });

  test("a save with an unknown monster id or a count above 4 is refused", () => {
    const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const valid = (marks: unknown) => {
      game.state.combat!.brokenQuarters = marks as never;
      return isSaveStateValid(game.state);
    };
    expect(valid(undefined)).toBe(true);
    expect(valid({ [foe.id]: { bar: 1, quarters: 4 } })).toBe(true);
    expect(valid({ nobody: { bar: 0, quarters: 1 } })).toBe(false);
    expect(valid({ [foe.id]: { bar: 0, quarters: 5 } })).toBe(false);
    expect(valid({ [foe.id]: { bar: -1, quarters: 1 } })).toBe(false);
    expect(valid({ [foe.id]: 1 })).toBe(false);
  });

  test("each effect says what it does", () => {
    const of = (effect: AbilityEffect) => formatAbilityEffect({ ...getAbility("executioners-instinct"), effects: [effect] });
    expect(of({ kind: "targetMissingHp", percent: 30 })).toBe("The less HP the target has, the more direct damage you deal, up to 30%.");
    expect(of({ kind: "brokenEnemyMp", percent: 6 })).toBe("Recover 6% of base max MP each time an enemy falls, or an Elite or Boss loses a quarter of its HP.");
    expect(of({ kind: "brokenEnemyStatus", statusEffectId: "closing-in", durationTurns: 2 })).toBe("At those moments the whole party gains Closing In until the next round ends.");
    expect(formatStatusEffectMechanics(getStatusEffect("closing-in"))).toContain("direct damage");
  });
});

const INSIGHT: AbilityEffect = { kind: "counter", counter: "insight", on: "newAction", amount: 1, limit: 6 };
const LEARNED: AbilityEffect = { kind: "counterOutput", counter: "insight", percent: 10 };
const SHARED: AbilityEffect = { kind: "shareCounterOutput", counter: "insight", percent: 50 };
const STUDIED: AbilityEffect = { kind: "seenSkillMitigation", percent: 10 };

describe("Insight", () => {
  const jab = basic;
  const cut = strike;
  const insight = (f: ReturnType<typeof fight>) => counterValue(f.hero, "insight", f.combat);

  test("each different action counts once, the basic attack and a miss included", () => {
    carrying([INSIGHT], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [jab, cut], () => {
        f.act(jab);
        f.act(jab);
        expect(insight(f)).toBe(1);
        blinded(f, () => expect(f.act(cut)).toBe(0));
        expect(insight(f)).toBe(2);
      });
    });
  });

  test("a druid's strikes in two shapes count as one", () => {
    carrying([INSIGHT], (give) => {
      const f = fight("druid");
      give(f.hero);
      const strike = getClass("druid").skills.find((skill) => skill.slot === 0)!;
      const [own, other] = getClass("druid").skills.find((skill) => skill.id === "change-of-skin")!.effects![0]!.formChoices!.slice(-2);
      for (const { formId } of [own!, other!]) {
        f.hero.form = undefined;
        wearShape(f.hero, formId, []);
        f.combat.queuedActions = [];
        expect(queueAction(f.combat, f.ref, strike.id, [{ kind: "monster", id: f.foe.id }], f.ctx)).toBeNull();
        expect(f.lost(() => runCharacterTurn(f.ref, f.combat, f.ctx))).toBeGreaterThan(0);
      }
      expect(insight(f)).toBe(1);
    });
  });

  test("a Command is an action of its own", () => {
    carrying([INSIGHT], (give) => {
      const f = fight("summoner");
      give(f.hero);
      f.hero.level = 100;
      const foe: CombatantRef[] = [{ kind: "monster", id: f.foe.id }];
      const golem = getClass("summoner").skills.find((skill) => skill.id === "summon-golem")!;
      f.turn({ kind: "skill", skillId: golem.id }, foe);
      expect(insight(f)).toBe(1);
      const minion = f.ctx.summons[0]!;
      const order = { kind: "skill" as const, skillId: "command", command: { summonId: minion.id, skillId: getSummonArchetype(minion.archetypeId).signatureSkillIds![0]! } };
      // Given twice, it is one action.
      for (const count of [2, 2]) {
        minion.actionsTaken = 0;
        f.turn(order, foe);
        expect(insight(f)).toBe(count);
      }
    });
  });

  test("the first use of an action does not profit from itself", () => {
    carrying([INSIGHT, LEARNED], (give) => {
      const f = fight();
      give(f.hero);
      withMade(f.hero, [jab, cut], () => {
        expect(f.act(jab)).toBe(100);
        expect(f.act(cut)).toBe(percentMore(10));
        expect(f.act(jab)).toBe(percentMore(20));
        expect(f.act(jab)).toBe(percentMore(20));
      });
    });
  });

  test("allies get the declared share of the bearer's Insight output and nothing else, while the bearer stands", () => {
    carrying([INSIGHT, LEARNED, SHARED, { kind: "output", percent: 30 }], (give) => {
      const f = fight();
      give(f.hero);
      const ally = f.ctx.party.find((c) => c.classId === "mage")!;
      f.combat.abilityFight = { [f.hero.id]: { damagingActions: 0, counters: { insight: 2 } } };
      const output = (c: Character) => castPower(c, jab, f.combat, false, f.ctx.party).outputPercent;
      expect(output(ally)).toBe(10);
      expect(output(f.hero)).toBe(50);
      withMade(ally, [jab], () => expect(f.lost(() => castOwnAction(jab, ally, [f.foe], f.combat, f.ctx, f.combat.log))).toBe(percentMore(10)));
      withAbility([{ kind: "output", percent: 20 }], (id) => {
        ally.equippedAbilityId = id;
        expect(output(ally)).toBe(30);
      });
      f.hero.isAlive = false;
      ally.equippedAbilityId = undefined;
      expect(output(ally)).toBe(0);
    });
  });

  const skillA = sk("made-known", { alwaysHits: true, effects: [HIT] }) as SkillDefinition;
  const skillB = sk("made-unknown", { alwaysHits: true, effects: [HIT] }) as SkillDefinition;

  /** The knight carries `effects` and the mage stands beside them, against a foe that casts whichever of the two skills `only` leaves ready. */
  function studying(effects: AbilityEffect[], body: (f: ReturnType<typeof siege> & { ally: Character; aimAt: (c: Character) => void; only: (skill?: SkillDefinition) => void }) => void, skills = [skillA, skillB]): void {
    carrying(effects, (give) => withFixture(skills, { roles: ["normal"], actionWeights: { normal: Object.fromEntries(skills.map((skill) => [skill.id, 1])) } }, () => {
      const f = siege("knight", "mage");
      give(f.hero);
      const ally = f.game.state.party.find((c) => c.classId === "mage")!;
      ally.hp = ally.maxHp = 10_000;
      const aimAt = (target: Character) => {
        for (const c of [f.hero, ally]) Object.assign(c, { aggro: c === target ? 1_000_000 : 0, defense: 0 });
      };
      const only = (skill?: SkillDefinition) => (f.foe.skillCooldowns = Object.fromEntries(skills.filter((other) => other !== skill).map((other) => [other.id, 99])));
      aimAt(f.hero);
      only(skills[0]);
      body({ ...f, ally, aimAt, only });
    }));
  }

  const taken = (hero: Character, body: () => void): number => {
    const before = hero.hp;
    body();
    return before - hero.hp;
  };

  test("the second use of an enemy skill hurts every hero less, one it has not reached yet included", () => {
    studying([STUDIED], (f) => {
      expect(f.round()).toBe(100);
      f.only(skillA);
      f.aimAt(f.ally);
      expect(taken(f.ally, () => f.game.resolve())).toBe(90);
      f.only(skillA);
      f.aimAt(f.hero);
      expect(f.round()).toBe(90);
      f.only(skillB);
      expect(f.round()).toBe(100);
      f.only();
      const plain = f.round();
      f.hero.equippedAbilityId = undefined;
      f.only();
      expect(f.round()).toBe(plain);
    });
  });

  test("a telegraph's second release hurts less", () => {
    const slam = sk("made-slam", { alwaysHits: true, effects: [HIT] }) as SkillDefinition;
    carrying([STUDIED], (give) => withFixture([slam], { roles: ["normal", "boss"], actionWeights: { boss: {} }, bossTelegraph: { skillId: slam.id, meterLength: 2 } }, () => {
      const f = siege("knight");
      give(f.hero);
      f.foe.tier = "boss";
      const release = () => {
        f.foe.telegraphMeter = 2;
        return f.round();
      };
      expect(release()).toBe(100);
      expect(release()).toBe(90);
    }));
  });

  test("every hit of a flurry is full the first time and less the second", () => {
    const flurry = sk("made-known-flurry", { alwaysHits: true, effects: [HIT, HIT, HIT] }) as SkillDefinition;
    studying([STUDIED], (f) => {
      expect(f.round()).toBe(300);
      f.only(flurry);
      expect(f.round()).toBe(270);
    }, [flurry]);
  });

  test("the blows of allies who strike first are basic attacks", () => {
    const rally = sk("made-rally", { alwaysHits: true, alliesStrikeFirst: { offenseMultiplierPercent: 100 }, effects: [HIT] }) as SkillDefinition;
    studying([STUDIED], (f) => {
      const goblin = spawnInto(f.game.ctx, "goblin");
      Object.assign(goblin, { maxHp: 1_000_000, hp: 1_000_000, attack: 100, accuracy: 1e6 });
      f.game.state.combat = startCombat(f.game.state.currentRoomId, [f.foe.id, goblin.id], f.game.ctx, false);
      const first = f.round();
      expect(first).toBeGreaterThan(100);
      f.only(rally);
      expect(f.round()).toBe(first - 10);
    }, [rally]);
  });

  test("it shares the mitigation cap", () => {
    const restore = mockAll([[BALANCE.artifacts, { mitigationCapPercent: 15 }]]);
    try {
      studying([{ kind: "seenSkillMitigation", percent: 40 }], (f) => {
        f.round();
        f.only(skillA);
        expect(f.round()).toBe(85);
      });
    } finally {
      restore();
    }
  });

  test("a fallen bearer shields nobody", () => {
    studying([STUDIED], (f) => {
      f.round();
      f.hero.isAlive = false;
      f.only(skillA);
      f.aimAt(f.ally);
      expect(taken(f.ally, () => f.game.resolve())).toBe(100);
    });
  });

  test("it no longer raises EXP", () => {
    const { ctx } = makeCtx();
    ctx.party[0]!.equippedAbilityId = "battle-scholar";
    expect(totalExpBoostPercent(ctx.party)).toBe(0);
  });

  test("reads as written", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("battle-scholar", level));
    const of = <K extends AbilityEffect["kind"]>(kind: K) => getAbilityAtLevel("battle-scholar", 5).effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: K }>;
    const base = getAbilityAtLevel("battle-scholar", 0).effects;
    const output = base.find((e) => e.kind === "counterOutput") as Extract<AbilityEffect, { kind: "counterOutput" }>;
    const counter = of("counter");
    const first = `Each different action you use in a fight teaches ${counter.amount} Insight, up to ${counter.limit}. Each Insight makes your actions ${output.percent}% stronger.`;
    expect(at(0)).toBe(first);
    expect(at(5)).toBe(`${first.replace(`${output.percent}%`, `${of("counterOutput").percent}%`)} The party takes ${of("seenSkillMitigation").percent}% less direct damage from any enemy skill already seen in this fight. Allies gain ${of("shareCounterOutput").percent}% of what your Insight gives you.`);
  });

  test("comes back from a save, and an unknown skill id is refused", () => {
    const game = new Game(11, ["knight", "mage", "rogue", "acolyte"]);
    const hero = game.state.party[0]!;
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const memory = { [hero.id]: { damagingActions: 0, usedActions: [getClass("knight").skills[0]!.id], seenSkills: [MONSTER_SKILLS[0]!.id], counters: { insight: 1 } } };
    game.state.combat.abilityFight = structuredClone(memory);
    game.currentSaveSlot = "slot1";
    expect(saveRun(game)).not.toBeNull();
    expect(gameFromSave(loadSave("slot1"), "slot1").state.combat!.abilityFight).toEqual(memory);
    for (const broken of [{ usedActions: ["nothing"] }, { usedActions: [getClass("mage").skills[0]!.id] }, { usedActions: "x" }, { seenSkills: ["nothing"] }, { seenSkills: {} }]) {
      game.state.combat.abilityFight = { [hero.id]: { damagingActions: 0, ...broken } } as never;
      expect(isSaveStateValid(game.state), JSON.stringify(broken)).toBe(false);
    }
  });
});

const FONT: AbilityEffect[] = [
  { kind: "counter", counter: "font", on: "partyMpPaid", amount: 100, limit: 50, limitOf: "maxMp" },
  { kind: "fullCounterFree", counter: "font", percent: 30 },
];
const CARRY: AbilityEffect = { kind: "freeNextAlly" };
const TWICE: AbilityEffect = { kind: "counterFills", counter: "font", count: 2 };

/** A priced run in which every hero can cast a made-up spell, the mage carrying the Font. */
function fontFight(effects: AbilityEffect[], body: (f: ReturnType<typeof fontRun>) => void): void {
  const spell = made("made-bolt", { mpCost: 10, alwaysHits: true, effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }] });
  const never = made("made-nothing", { mpCost: 40, cooldownTurns: 3 });
  carrying(effects, (give) => {
    const f = priced();
    give(f.hero);
    const lists = f.game.state.party.map((c) => getClass(c.classId).skills);
    for (const list of lists) list.push(spell, never);
    for (const c of f.game.state.party) c.unlockedSkillIds.push(spell.id, never.id);
    try {
      body(fontRun(f, spell, never));
    } finally {
      for (const list of lists) list.splice(list.indexOf(spell), 2);
    }
  });
}

function fontRun(f: ReturnType<typeof priced>, spell: SkillDefinition, never: SkillDefinition) {
  const { game, hero, foe, combat } = f;
  const [mage, ally, other] = [hero, ...game.state.party.filter((c) => c !== hero)] as [Character, Character, Character];
  for (const c of game.state.party) {
    c.mp = c.maxMp = 500;
    c.hp = c.maxHp = 10_000;
    c.equippedArtifacts = [];
  }
  const full = Math.round((characterBaseStats(mage).maxMp * 50) / 100);
  const ref = (actor: Character | Monster): CombatantRef => ({ kind: "maxMp" in actor ? "character" : "monster", id: actor.id });
  /** Runs one action as the hero's turn and returns the MP it took. */
  const run = (actor: Character, source: (typeof combat.queuedActions)[number]["source"], target: Character | Monster = foe): number => {
    const before = actor.mp;
    delete actor.cooldownsRemaining[spell.id];
    combat.queuedActions = [{ actor: ref(actor), source, targets: [ref(target)] }];
    runCharacterTurn(ref(actor), combat, game.ctx);
    return before - actor.mp;
  };
  const cast = (actor: Character, skill = spell) => run(actor, { kind: "skill", skillId: skill.id });
  const state = () => combat.abilityFight?.[mage.id];
  return {
    game, combat, foe, mage, ally, other, spell, never, full, run, cast, state,
    font: () => state()?.counters?.font ?? 0,
    fill: (value: number) => {
      (((combat.abilityFight ??= {})[mage.id] ??= { damagingActions: 0 }).counters ??= {}).font = value;
    },
    lost: (body: () => void) => {
      const before = foe.hp;
      body();
      return before - foe.hp;
    },
    shown: (actor: Character, skill = spell) => game.ctx.artifactPayment!(actor, skill, true).mp,
  };
}

const texts = (combat: CombatState) => combat.log.map((entry) => entry.text);

describe("the Font", () => {
  test("counts what any hero really paid, up to its size", () => {
    fontFight(FONT, (f) => {
      f.cast(f.ally);
      expect(f.font()).toBe(f.spell.mpCost);
      f.cast(f.mage);
      expect(f.font()).toBe(Math.min(f.full, f.spell.mpCost * 2));
      for (let i = 0; i < 20; i++) f.cast(f.other);
      expect(f.font()).toBe(f.full);
    });
  });

  test("when full frees the next paid skill, makes it stronger, and a basic attack or an item leaves it", () => {
    fontFight(FONT, (f) => {
      const plain = f.lost(() => f.cast(f.ally));
      f.fill(f.full);
      const attack = f.mage.unlockedSkillIds.map((id) => getSkill(id)).find((s) => s.slot === 0)!;
      f.cast(f.mage, attack);
      f.game.ctx.inventory["small-health-potion"] = 1;
      f.run(f.mage, { kind: "item", itemId: "small-health-potion" }, f.mage);
      expect(f.font()).toBe(f.full);
      expect(f.shown(f.mage)).toBe(0);
      f.mage.mp = 0;
      expect(checkSkillUsable(f.mage, f.spell, f.game.ctx)).toBeNull();
      expect(f.lost(() => f.cast(f.mage))).toBeGreaterThan(plain);
      expect([f.mage.mp, f.font()]).toEqual([0, 0]);
      expect(texts(f.combat)).toContain(t("combat.freeCast.font", { actor: f.mage.name }));
    });
  });

  test("the skill list shows the free price and what it gains", () => {
    fontFight(FONT, (f) => {
      f.fill(f.full);
      f.game.state.combat = f.combat;
      const list = renderMain(f.game, { kind: "pickSkill", actorRef: { kind: "character", id: f.mage.id } });
      const text = typeof list === "string" ? list : list.chunks.map((chunk) => chunk.text).join("");
      expect(text).toContain(`${f.spell.name} (MP 0)`);
      expect(text).toContain(t("ui.freeCastOutput", { percent: 30 }));
    });
  });

  test("a free skill reserves no Artifact discount and still costs its HP", () => {
    fontFight(FONT, (f) => {
      f.mage.equippedArtifacts = artifactFixtures("borrowed-breath", "cracked-spiral-stone");
      f.fill(f.full);
      const free = f.game.ctx.artifactPayment!(f.mage, f.spell, false, true);
      expect(free.mp).toBe(0);
      expect(free.hp).toBeGreaterThan(0);
      const reserved = () => Object.keys(f.game.state.artifactRuntime?.rooms[JSON.stringify(f.game.state.currentRoomId)]?.rules ?? {});
      const hp = f.mage.hp;
      f.game.state.combat = f.combat;
      f.game.queue({ kind: "character", id: f.mage.id }, f.spell.id, [{ kind: "monster", id: f.foe.id }]);
      for (const c of f.game.state.party) if (c !== f.mage) f.game.queue({ kind: "character", id: c.id }, getClass(c.classId).skills.find((s) => s.slot === 0)!.id, [{ kind: "monster", id: f.foe.id }]);
      f.game.resolve();
      expect(f.mage.hp).toBeLessThanOrEqual(hp - free.hp);
      expect(reserved().filter((key) => key.includes("cracked-spiral-stone"))).toEqual([]);
      expect(reserved().filter((key) => key.includes("borrowed-breath"))).toHaveLength(1);
    });
  });

  test("the next ally is shown the normal price and refused without it", () => {
    fontFight([...FONT, CARRY], (f) => {
      f.fill(f.full);
      f.cast(f.mage);
      expect(f.shown(f.ally)).toBe(f.spell.mpCost);
      f.ally.mp = f.spell.mpCost - 1;
      expect(checkSkillUsable(f.ally, f.spell, f.game.ctx)).not.toBeNull();
      expect(f.cast(f.ally)).toBe(0);
      expect(f.state()?.freeSkills).toBeUndefined();
      expect(texts(f.combat)).toContain(t("combat.freeCastGiven.font", { actor: f.ally.name }));
    });
  });

  test("two allies, one free skill: the second pays", () => {
    fontFight([...FONT, CARRY], (f) => {
      f.fill(f.full);
      f.cast(f.mage);
      expect(f.cast(f.ally)).toBe(0);
      expect(f.cast(f.other)).toBe(f.spell.mpCost);
    });
  });

  test("used at two fills, it frees every ally's next skill", () => {
    fontFight([...FONT, CARRY, TWICE], (f) => {
      f.fill(f.full * 2);
      expect(f.cast(f.mage)).toBe(0);
      expect(f.font()).toBe(0);
      expect([f.cast(f.ally), f.cast(f.other), f.cast(f.ally)]).toEqual([0, 0, f.spell.mpCost]);
    });
  });

  test("used at two of three fills, it keeps the third", () => {
    fontFight([...FONT, CARRY, { kind: "counterFills", counter: "font", count: 3 }], (f) => {
      f.fill(f.full * 3);
      f.cast(f.mage);
      expect(f.font()).toBe(f.full);
      expect([f.cast(f.ally), f.cast(f.other)]).toEqual([0, 0]);
    });
  });

  test("a discount and a free skill add nothing for the part not paid", () => {
    fontFight([...FONT, CARRY], (f) => {
      const real = f.game.ctx.artifactPayment!;
      f.game.ctx.artifactPayment = (...args) => ({ ...real(...args), mp: 4 });
      expect(f.cast(f.ally)).toBe(4);
      expect(f.font()).toBe(4);
      f.game.ctx.artifactPayment = real;
      f.fill(f.full);
      f.cast(f.mage);
      expect(f.cast(f.other)).toBe(0);
      expect(f.font()).toBe(0);
    });
  });

  test("used between one and two fills, it frees only the next ally's", () => {
    fontFight([...FONT, CARRY, TWICE], (f) => {
      f.fill(f.full + 7);
      f.cast(f.mage);
      expect(f.font()).toBe(7);
      expect([f.cast(f.ally), f.cast(f.other)]).toEqual([0, f.spell.mpCost]);
    });
  });

  test("a skill that never goes off uses up no free skill", () => {
    fontFight([...FONT, CARRY], (f) => {
      f.fill(f.full);
      applyStatusEffectToActor(f.mage, "stunned", 1, { log: [] });
      f.cast(f.mage);
      expect(f.font()).toBe(f.full);
    });
  });

  test("a save names only heroes of the party", () => {
    fontFight(FONT, (f) => {
      const loads = (freeSkills: "nextAlly" | string[]) => {
        f.combat.abilityFight = { [f.mage.id]: { damagingActions: 0, freeSkills } };
        return isSaveStateValid(f.game.state);
      };
      expect(loads("nextAlly")).toBe(true);
      expect(loads([f.ally.id])).toBe(true);
      expect(loads(["nobody"])).toBe(false);
    });
  });

  test("reads as written", () => {
    const effect = <K extends AbilityEffect["kind"]>(level: number, kind: K) => getAbilityAtLevel("arcane-font", level).effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: K }>;
    const added = (level: 3 | 5) => formatAbilityEffect({ ...getAbility("arcane-font"), effects: unlockEffects("arcane-font", level) });
    expect(formatAbilityEffect(getAbility("arcane-font"))).toBe(
      `MP paid by any hero fills your Font, up to ${effect(0, "counter").limit}% of your base max MP. When it is full, your next skill costs no MP and is ${effect(0, "fullCounterFree").percent}% stronger.`,
    );
    expect(added(3)).toBe("The next ally to use a skill after that pays no MP either.");
    expect(added(5)).toBe("The Font can be filled twice. Used then, it frees the next skill of every ally.");
  });
});

describe("Grandmaster's Focus", () => {
  const FOCUS: AbilityEffect[] = [{ kind: "opponent", limit: 3 }, { kind: "opponentDamage", percent: 10 }, { kind: "opponentMitigation", percent: 10 }];
  const FULL: AbilityEffect = { kind: "opponentCooldown", turns: 1 };
  const KEEPS: AbilityEffect = { kind: "opponentKeeps", cost: 1 };
  const SHARE: AbilityEffect = { kind: "opponentShare", percent: 50 };

  const sweep = () => sk("made-sweep", { slot: 1, mpCost: 0, alwaysHits: true, target: "allEnemies", effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }] }) as SkillDefinition;
  const focused = (effects: AbilityEffect[], body: (f: Arena) => void) => arena(effects, HAMMER(1), (f) => {
    const list = getClass(f.hero.classId).skills;
    list.push(sweep());
    f.hero.unlockedSkillIds.push("made-sweep");
    try {
      body(f);
    } finally {
      list.splice(list.findIndex((s) => s.id === "made-sweep"), 1);
    }
  });
  const state = (f: Arena) => f.combat.abilityFight?.[f.hero.id]?.opponent;
  const lostBy = (target: Monster, body: () => void) => {
    const before = target.hp;
    body();
    return before - target.hp;
  };
  const form = (f: Arena, value: number) => (((f.combat.abilityFight ??= {})[f.hero.id] ??= { damagingActions: 0 }).opponent = { targetId: f.foe.id, form: value });

  test("the opponent is the one hit, kept when an area attack hits it among others", () => {
    focused(FOCUS, (f) => {
      const second = f.another();
      f.act(f.basic(f.hero), [second]);
      expect(state(f)).toEqual({ targetId: second.id, form: 0 });
      f.act("made-sweep", [f.foe, second]);
      expect(state(f)).toEqual({ targetId: second.id, form: 0 });
    });
  });

  test("an action that hits nobody changes nothing", () => {
    focused(FOCUS, (f) => {
      const second = f.another();
      form(f, 2);
      applyStatusEffectToActor(f.hero, "stunned", 1, { log: [] });
      f.act(f.basic(f.hero), [second]);
      expect(state(f)).toEqual({ targetId: f.foe.id, form: 2 });
    });
  });

  test("Form grows at each round's end while the opponent stands, up to the limit", () => {
    focused(FOCUS, (f) => {
      f.act();
      const grown = [1, 2, 3, 4].map(() => {
        f.round(f.ally);
        return state(f)!.form;
      });
      expect(grown).toEqual([1, 2, 3, 3]);
      expect(shownCounter(f.hero, f.combat)).toEqual({ name: t("ui.form"), value: 3, max: 3 });
    });
  });

  test("damage up and damage down hold against the opponent alone", () => {
    focused(FOCUS, (f) => {
      const second = f.another();
      f.act();
      const plain = lostBy(f.foe, () => f.act());
      const open = f.struck();
      form(f, 2);
      expect(lostBy(f.foe, () => f.act())).toBe(Math.round(plain * 1.2));
      expect(f.struck()).toBe(Math.round(open * 0.8));
      expect(ownDamagePercentOn(f.hero, second, f.combat)).toBe(0);
      expect(mitigationPercent(f.hero, f.combat, { party: f.ctx.party, attackerId: second.id })).toBe(0);
    });
  });

  test("an ally striking first is told apart from the enemy whose turn it is", () => {
    arena(FOCUS, HAMMER(1, { alliesStrikeFirst: { offenseMultiplierPercent: 100 } }), (f) => {
      const escort = f.another();
      escort.attack = 400;
      const open = f.struck();
      const escorts = open - 100;
      expect(escorts).toBeGreaterThan(0);
      form(f, 2);
      expect(f.struck()).toBe(escorts + 80);
      (f.combat.abilityFight![f.hero.id]!.opponent!).targetId = escort.id;
      expect(f.struck()).toBe(Math.round(escorts * 0.8) + 100);
    });
  });

  test("a new opponent costs all Form, or one with what keeps the rest", () => {
    focused(FOCUS, (f) => {
      const second = f.another();
      form(f, 3);
      f.act(f.basic(f.hero), [second]);
      expect(state(f)).toEqual({ targetId: second.id, form: 0 });
    });
    focused([...FOCUS, KEEPS], (f) => {
      const second = f.another();
      form(f, 3);
      f.act(f.basic(f.hero), [second]);
      expect(state(f)).toEqual({ targetId: second.id, form: 2 });
    });
  });

  test("a fallen opponent costs nothing until the next is taken", () => {
    focused([...FOCUS, KEEPS], (f) => {
      const second = f.another();
      form(f, 3);
      f.foe.hp = 1;
      f.act();
      expect(state(f)).toEqual({ form: 3 });
      f.act(f.basic(f.hero), [second]);
      expect(state(f)).toEqual({ targetId: second.id, form: 2 });
    });
  });

  test("at full Form a cooldown loses two turns a round, never below 0", () => {
    focused([...FOCUS, FULL], (f) => {
      const left = (value: number, start: number) => {
        form(f, value);
        f.hero.cooldownsRemaining["made-sweep"] = start;
        f.round(f.ally);
        return f.hero.cooldownsRemaining["made-sweep"];
      };
      expect(left(0, 5)).toBe(4);
      expect(left(3, 5)).toBe(3);
      expect(left(3, 1)).toBe(0);
    });
  });

  test("allies gain half against the opponent, summons nothing", () => {
    focused([...FOCUS, SHARE], (f) => {
      form(f, 2);
      expect(packDamagePercent(f.ally, f.foe, f.ctx.party, f.combat)).toBe(10);
      spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, f.ally, f.combat, f.ctx, [], { fromPassive: true });
      expect(packDamagePercent(f.ctx.summons.at(-1)!, f.foe, f.ctx.party, f.combat)).toBe(0);
      f.hero.hp = 0;
      f.hero.isAlive = false;
      expect(packDamagePercent(f.ally, f.foe, f.ctx.party, f.combat)).toBe(0);
    });
  });

  test("it no longer gives EXP", () => {
    const { ctx } = makeCtx();
    ctx.party[0]!.equippedAbilityId = "grandmasters-focus";
    expect(totalExpBoostPercent(ctx.party)).toBe(0);
    expect(totalCooldownReduction(ctx.party[0]!)).toBe(0);
  });

  test("says what it does at +0, +3 and +5", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("grandmasters-focus", level));
    const share = (kind: "opponentDamage" | "opponentMitigation") => (getAbilityAtLevel("grandmasters-focus", 0).effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: typeof kind }>).percent;
    expect(at(0)).toBe(`The last enemy you hit is your opponent. Each round you keep it builds 1 Form, up to 3. Each Form: ${share("opponentDamage")}% more direct damage to it, ${share("opponentMitigation")}% less from it.`);
    expect(at(3).endsWith(" At full Form, your cooldowns run 1 turn faster.")).toBe(true);
    expect(at(5).endsWith(" A new opponent costs 1 Form instead of all. Allies gain 50% of your damage bonus against yours.")).toBe(true);
  });

  test("loads only with a Form it can hold", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const hero = game.state.party[1]!;
    hero.equippedAbilityId = "grandmasters-focus";
    const loads = (opponent: unknown) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, opponent: opponent as { form: number } } };
      return isSaveStateValid(game.state);
    };
    expect(loads({ targetId: foe.id, form: 3 })).toBe(true);
    expect(loads({ form: 0 })).toBe(true);
    expect(loads({ form: 4 })).toBe(false);
    expect(loads({ form: -1 })).toBe(false);
    expect(loads({ targetId: 7, form: 0 })).toBe(false);
  });
});
