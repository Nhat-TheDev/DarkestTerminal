import { describe, expect, test } from "bun:test";
import type { StyledText } from "@opentui/core";
import { CLASSES, getClass, getEffectiveSkill, getSkill, ownPassiveRank, passiveFormBonus } from "../src/data/classes";
import { expCostForLevel } from "../src/data/levelGrowth";
import { spawnMonster } from "../src/data/monsters";
import { getSummonCast } from "../src/data/summons";
import { applySkillEffects, queueAction, resolveRound, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { getRoom } from "../src/engine/dungeon";
import { leaveForm, wearShape } from "../src/engine/forms";
import { Game } from "../src/engine/game";
import { interceptTarget } from "../src/engine/interception";
import { applyPartyExp, createCharacter, recomputeCharacterStats } from "../src/engine/party";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { gameFromSave, loadSave, saveRun } from "../src/engine/save";
import { renderMain as renderProfile } from "../src/ui/screens/characterInfo";
import type { Character, Monster } from "../src/types";
import { sk, withFixture, withoutDamageRolls, pinData } from "./helpers";
import { cast, flat, foe, MONSTER_HP, perform, ref, rig, scene, stacksOf, statusOf, withoutPassive, type Scene } from "./acceptanceScene";
import { getForm } from "../src/data/forms";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [getClass("knight").passiveSkill, { ranks: { 0: { interceptWeakestChancePercent: 15 }, 1: { interceptWeakestChancePercent: 25, maxHpPercent: 5 } } }],
  [getClass("mage").passiveSkill, { ranks: { 0: { durationTurns: 2 }, 1: { durationTurns: 3 } } }],
  [getClass("rogue").passiveSkill, { ranks: { 0: { swiftVenomChancePercent: 50 }, 1: { swiftVenomChancePercent: 60 } } }],
  [getSkill("stab"), { effects: { 0: { offenseMultiplierPercent: 90 } } }],
  [getClass("acolyte").passiveSkill, { ranks: { 0: { woundGrace: { restorePercent: 15 } }, 1: { debuffResistPercent: 20, healBoostPercent: 5, woundGrace: { restorePercent: 25 } } } }],
  [getClass("viking").passiveSkill, { ranks: { 0: { hpThresholdPercent: 30, selfDamagePerHitMaxHPPercent: 1 }, 1: { hpThresholdPercent: 40, selfDamagePerHitMaxHPPercent: 3 } } }],
  [getClass("plague-doctor").passiveSkill, { ranks: { 0: { procChancePercent: 20 }, 1: { procChancePercent: 25 } } }],
  [getSkill("vial-toss"), { toxicity: { build: 1 } }],
  [getClass("archer").passiveSkill, { ranks: { 0: { focusMax: 1 }, 1: { focusMax: 2, focusPerOverwatchCast: 1 } } }],
  [getClass("ninja").passiveSkill, { ranks: { 1: { dodgePercent: 5, maxClones: 2, substitutionSelfPercent: 20 } } }],
  [getSkill("kunai-strike"), { effects: { 0: { offenseMultiplierPercent: 80 } } }],
  [getClass("summoner").passiveSkill, { ranks: { 0: { minionMaxHpPercent: 10 }, 1: { minionAttackPercent: 10, minionMaxHpPercent: 20 } } }],
  [getClass("jester"), { dice: { startCount: 3 } }],
  [getClass("paladin").passiveSkill, { ranks: { 0: { shareLowHpPercent: 10 }, 1: { fearReductionPercent: 10, shareLowHpPercent: 30 } } }],
  [getClass("warlock").passiveSkill, { ranks: { 0: { stackBurstPowerPercent: 40 }, 1: { deathSpreadChancePercentPerStack: 12, stackBurstPowerPercent: 70 } }, stackBurst: { removeStacks: 3 } }],
  [getClass("bard").passiveSkill, { partyResource: { drainPerHit: 1 }, ranks: { 0: { partyResourcePowerPercentPerPoint: 0.5 }, 1: { partyResourcePowerPercentPerPoint: 1 }, 2: { partyResourcePowerPercentPerPoint: 1.5 }, 3: { partyResourcePowerPercentPerPoint: 2 } } }],
  [getClass("clockmaker").passiveSkill, { rankTokens: { gainOnBasicAttackHit: 1 }, ranks: { 1: { emergencyRepair: { belowHpPercent: 20 }, rankTokensOnKill: 1 } } }],
  [getClass("druid").passiveSkill, { ranks: { 0: { formBonuses: { 0: { healBoostPercent: 5 }, 1: { maxHpPercent: 7 } } }, 1: { formBonuses: { 0: { healBoostPercent: 10 }, 1: { maxHpPercent: 15 }, 2: { critChancePercent: 4 } } } } }],
  [getForm("own-shape"), { statPercent: { maxHp: 100 } }],
  [getForm("bear"), { statPercent: { maxHp: 130 } }],
  [getForm("lynx"), { statPercent: { maxHp: 90 } }],
  [getStatusEffect("bloodrage-0"), { perTurnEffects: { 0: { minPercent: 15 } } }],
  [getStatusEffect("bloodrage"), { perTurnEffects: { 0: { minPercent: 20 } } }],
  [getStatusEffect("shredded-0"), { perTurnEffects: { 0: { amount: -2, minPercent: -3 } } }],
  [getStatusEffect("shredded"), { perTurnEffects: { 0: { amount: -5, minPercent: -5 } } }],
  [getStatusEffect("hexed"), { maxStacks: 4 }],
  [getSummonCast("shadow-clone"), { maxActions: 2 }],
);

withoutDamageRolls();

const LEVELS = [1, 4, 5, 19, 20, 34, 35] as const;
const rankAt = (level: number) => (level >= 35 ? 3 : level >= 20 ? 2 : level >= 5 ? 1 : 0);
const plain = (text: StyledText | string) => (typeof text === "string" ? text : text.chunks.map((c) => c.text).join(""));

const heroView = (c: Character) => ({
  level: c.level,
  rank: ownPassiveRank(c)!.rank,
  stats: [c.maxHp, c.maxMp, c.attack, c.defense, c.magicPower, c.speed, c.aggro],
  skills: [...c.unlockedSkillIds].sort(),
});
const resources = (c: Character) => ({ hp: c.hp, mp: c.mp, dice: c.dice, statuses: c.activeStatusEffects, repair: c.emergencyRepair, diceBreak: c.diceBreak, cooldowns: c.cooldownsRemaining });

/** The character as it stands outside a fight's shape. */
const unshaped = (c: Character) => {
  const copy = structuredClone(c);
  leaveForm(copy, []);
  return copy;
};

/** A run whose first character is `classId`, carried to `level` on EXP the way play does it. */
function leveledRun(classId: string, level: number) {
  const filler = ["knight", "mage", "rogue", "acolyte"].filter((id) => id !== classId).slice(0, 3);
  const game = new Game(5, [classId, ...filler]);
  game.currentSaveSlot = "slot1";
  applyPartyExp(game.state, expCostForLevel(level) - game.state.partyExp);
  return game;
}

function startRoomFight(game: Game) {
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const rat = spawnMonster("dungeon-rat", 1);
  rat.hp = rat.maxHp = MONSTER_HP;
  game.ctx.monsters.push(rat);
  room.monsterIds = [rat.id];
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  return game.state.combat;
}

describe("one rank and one set of stats, however the level was reached", () => {
  test.each(CLASSES.map((c) => c.id))("%s: new, levelled and loaded characters agree at every level", (classId) => {
    for (const level of LEVELS) {
      const fresh = createCharacter("p1", getClass(classId).name, getClass(classId), level);
      recomputeCharacterStats(fresh, 100, null);
      const game = leveledRun(classId, level);
      const levelled = game.state.party[0]!;
      expect(heroView(unshaped(levelled)), `levelled at ${level}`).toEqual(heroView(fresh));
      expect(ownPassiveRank(levelled)!.rank).toBe(rankAt(level));

      for (const older of [false, true]) {
        const before = game.state.party.map((c) => structuredClone({ ...heroView(c), ...resources(c) }));
        saveRun(game);
        const save = loadSave("slot1");
        if (older) {
          save.meta.saveVersion = "1.3.0";
          for (const c of save.state.party) {
            delete c.dice;
            delete c.diceBreak;
            delete c.emergencyRepair;
          }
        }
        const loaded = gameFromSave(save, "slot1", 5);
        expect(loaded.state.party.map((c) => ({ ...heroView(c), ...resources(c) })), `loaded ${older ? "old " : ""}at ${level}`).toEqual(before);
        expect([loaded.state.inventory, loaded.state.combat]).toEqual([game.state.inventory, game.state.combat]);
        const profile = plain(renderProfile(loaded, { kind: "characterInfo", characterIndex: 0 } as never));
        expect(profile).toContain(`(Rank ${rankAt(level)}/3)`);

        // Entering a fight grants one action each and no line beyond the opening one.
        const combat = startRoomFight(loaded);
        expect(combat.log).toHaveLength(1);
        expect(combat.combatants.filter((c) => c.ref.kind === "character")).toHaveLength(4);
      }
    }
  });

  test.each(CLASSES.map((c) => c.id))("%s: crossing a threshold grants no action, log line or retroactive trigger", (classId) => {
    for (const next of [5, 20, 35]) {
      const game = leveledRun(classId, next - 1);
      startRoomFight(game);
      const combat = game.state.combat!;
      const hero = game.state.party[0]!;
      const held = () => structuredClone({ statuses: hero.activeStatusEffects, dice: hero.dice, queued: combat.queuedActions, order: combat.turnQueue, log: combat.log, resource: combat.partyResource, summons: game.ctx.summons });
      const before = held();
      applyPartyExp(game.state, expCostForLevel(next) - game.state.partyExp);
      expect(ownPassiveRank(hero)!.rank).toBe(rankAt(next));
      expect(held()).toEqual(before);
    }
  });
});

/** What one rank's passive visibly does, read off real casts. */
const probes: Record<string, (level: number) => Record<string, unknown>> = {
  knight(level) {
    const s = scene(["knight", "mage"], level);
    const mage = s.get("mage");
    mage.hp = 1;
    const asked = rig(s, false);
    interceptTarget(s.rats[0]!, mage, [], s.combat, s.ctx, true);
    const knight = s.get("knight");
    const bare = withoutPassive("knight", () => createCharacter("k", "Knight", getClass("knight"), level));
    return { intercept: asked, maxHp: Math.round((knight.maxHp / bare.maxHp - 1) * 100), defense: knight.defense > bare.defense };
  },
  mage(level) {
    const s = scene(["mage"], level);
    s.rats[0]!.defense = 200;
    cast(s, "mage", "arcane-bolt", [s.rats[0]!]);
    const shred = s.rats[0]!.activeStatusEffects.find((e) => e.statusEffectId.startsWith("shredded"));
    return { shred: shred?.statusEffectId ?? null, turns: shred?.turnsRemaining ?? null, lost: 200 - s.rats[0]!.defense };
  },
  rogue(level) {
    const s = scene(["rogue"], level);
    const rat = s.rats[0]!;
    s.get("rogue").speed = 999;
    const asked = rig(s, true);
    cast(s, "rogue", "stab", [rat]);
    const before = rat.hp;
    cast(s, "rogue", "stab", [rat]);
    return { rolls: asked.filter((p) => p >= 0.5), exposure: !!rat.activeStatusEffects.find((e) => e.statusEffectId.startsWith("venom-exposure")), bonus: before - rat.hp > Math.round((s.get("rogue").attack * 90) / 100) };
  },
  acolyte(level) {
    const s = scene(["acolyte", "mage"], level);
    cast(s, "acolyte", "heal", [s.get("mage")]);
    const grace = statusOf(s.get("mage"), "grace");
    const rank = ownPassiveRank(s.get("acolyte"))!;
    return { restores: grace?.woundGrace?.restorePercent ?? null, heal: rank?.healBoostPercent ?? 0, resist: rank?.debuffResistPercent ?? 0 };
  },
  viking(level) {
    const s = scene(["viking"], level);
    const viking = s.get("viking");
    viking.maxHp = 100;
    viking.hp = 25;
    cast(s, "viking", "axe-slash", [s.rats[0]!]);
    return { rage: viking.activeStatusEffects[0]?.statusEffectId ?? null, hp: viking.hp };
  },
  "plague-doctor"(level) {
    const s = scene(["plague-doctor"], level);
    const asked = rig(s, false);
    cast(s, "plague-doctor", "vial-toss", [s.rats[0]!]);
    return { rolls: asked, toxicity: s.rats[0]!.toxicity?.value ?? null };
  },
  archer(level) {
    const s = scene(["archer"], level);
    for (let i = 0; i < 3; i++) cast(s, "archer", "quick-shot", [s.rats[0]!]);
    const shots = stacksOf(s.get("archer"), "archer-focus");
    s.get("archer").activeStatusEffects = [];
    cast(s, "archer", "overwatch", [s.get("archer")], 35);
    return { focus: shots, overwatch: stacksOf(s.get("archer"), "archer-focus") };
  },
  ninja(level) {
    const s = scene(["ninja"], level);
    const ninja = s.get("ninja");
    spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ninja, s.combat, s.ctx, []);
    let asked = rig(s, false);
    interceptTarget(s.rats[0]!, ninja, [], s.combat, s.ctx, true);
    const substitution = asked;
    rig(s, true);
    ninja.attack = 1000;
    const before = s.rats[0]!.hp;
    cast(s, "ninja", "kunai-strike", [s.rats[0]!]);
    const own = Math.round((ninja.attack * 80) / 100);
    return { substitution, clones: s.ctx.summons.length, dodge: ownPassiveRank(ninja)?.dodgePercent ?? 0, echo: Math.round(((before - s.rats[0]!.hp - own) / own) * 100) };
  },
  summoner(level) {
    const s = scene(["summoner"], level);
    const owner = s.get("summoner");
    const bare = scene(["summoner"], level);
    // Large enough that rounding cannot hide a percentage.
    for (const hero of [owner, bare.get("summoner")]) hero.maxHp = hero.magicPower = 10000;
    cast(s, "summoner", "summon-goblin", [owner]);
    cast(s, "summoner", "summon-goblin", [owner]);
    withoutPassive("summoner", () => cast(bare, "summoner", "summon-goblin", [bare.get("summoner")]));
    const [mine, plainOne] = [s.ctx.summons.filter((m) => m.hp > 0), bare.ctx.summons[0]!];
    const { stat } = getSummonCast("summon-goblin");
    const boost = (key: "maxHp" | "attack") => Math.round(((mine.at(-1)![key] - stat[key].base) / (plainOne[key] - stat[key].base) - 1) * 20) * 5;
    return { count: mine.length, hp: boost("maxHp"), attack: boost("attack") };
  },
  jester(level) {
    const s = scene(["jester"], level);
    const log = cast(s, "jester", "knife-flick", [s.rats[0]!]);
    return { face: log.some((l) => l.text.includes("turns the mask")), dice: s.get("jester").dice ?? null };
  },
  paladin(level) {
    const s = scene(["paladin", "mage"], level);
    const mage = s.get("mage");
    mage.maxHp = 100;
    mage.hp = 20;
    s.get("paladin").hp = s.get("paladin").maxHp = 1000;
    applySkillEffects(flat(20, { alwaysHits: true }), s.rats[0]!, [mage], s.combat, s.ctx, s.combat.log);
    return { allyHp: mage.hp, flame: s.rats[0]!.activeStatusEffects.find((e) => e.statusEffectId.startsWith("sacred-flame"))?.statusEffectId ?? null, fear: ownPassiveRank(s.get("paladin"))?.fearReductionPercent ?? 0 };
  },
  warlock(level) {
    const s = scene(["warlock"], level, 2);
    const [first, second] = s.rats as [Monster, Monster];
    applyStatusEffectToActor(first, "hexed", 3, { log: [] });
    first.hp = 1;
    const asked = rig(s, false);
    perform(s, "warlock", "eldritch-bolt", [foe(first)]);
    applyStatusEffectToActor(second, "hexed", 3, { log: [] });
    for (let i = 0; i < 2; i++) applyStatusEffectToActor(second, "hexed", 3, { log: [] });
    const before = second.hp;
    cast(s, "warlock", "hex", [second]);
    return { spread: asked.filter((p) => p === 0.12), stacks: stacksOf(second, "hexed"), burst: before > second.hp };
  },
  bard(level) {
    const s = scene(["bard", "mage"], level);
    const start = s.combat.partyResource?.value ?? null;
    perform(s, "bard", "ode-to-the-unbroken", [ref(s.get("mage"))]);
    // The fear of the round takes a fraction of a point off what the song gave.
    return { start, after: Math.ceil(s.combat.partyResource?.value ?? 0) || null, power: ownPassiveRank(s.get("bard"))?.partyResourcePowerPercentPerPoint };
  },
  clockmaker(level) {
    const s = scene(["clockmaker"], level, 2);
    s.rats[0]!.hp = 1;
    perform(s, "clockmaker", "flung-cog", [foe(s.rats[0]!)]);
    const clock = s.get("clockmaker");
    const gear = stacksOf(clock, "gear");
    applyStatusEffectToActor(clock, "gear", null, { log: [] });
    applyStatusEffectToActor(clock, "gear", null, { log: [] });
    clock.maxHp = 100;
    clock.hp = 30;
    s.rats[1]!.activeStatusEffects = [];
    s.rats[1]!.attack = 0;
    withFixture([sk("fx-poke", { alwaysHits: true, effects: [{ kind: "damage", amount: 11 + clock.defense, offenseMultiplierPercent: 0 }] })], { actionWeights: { boss: { "fx-poke": 100 } } }, () => {
      const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
      s.ctx.monsters.push(boss);
      s.combat.combatants.push({ ref: { kind: "monster", id: boss.id }, speed: boss.speed });
      s.ctx.rng.next = () => 0.999;
      resolveRound(s.combat, s.ctx);
    });
    return { gear, repaired: s.combat.log.some((l) => l.text.includes("gears catch")) };
  },
  druid(level) {
    const s = scene(["druid"], level);
    const druid = s.get("druid");
    const bonus = (form: string) => {
      wearShape(druid, form, []);
      return passiveFormBonus(druid);
    };
    return { own: bonus("own-shape")?.healBoostPercent, bear: bonus("bear")?.maxHpPercent, lynx: bonus("lynx")?.critChancePercent };
  },
};

const bareProbe = (classId: string, level: number) => withoutPassive(classId, () => probes[classId]!(level));

describe("Lv.4 has only column 0, Lv.5 all of column I, against a no-passive control", () => {
  const expected: Record<string, [Record<string, unknown>, Record<string, unknown>]> = {
    knight: [{ intercept: [0.15], maxHp: 0, defense: false }, { intercept: [0.25], maxHp: 5, defense: true }],
    mage: [{ shred: "shredded-0", turns: 2, lost: 6 }, { shred: "shredded", turns: 3, lost: 10 }],
    rogue: [{ rolls: [0.5, 0.5], exposure: false }, { rolls: [0.6, 0.6], exposure: true }],
    acolyte: [{ restores: 15, heal: 0, resist: 0 }, { restores: 25, heal: 5, resist: 20 }],
    viking: [{ rage: "bloodrage-0", hp: 24 }, { rage: "bloodrage", hp: 22 }],
    "plague-doctor": [{ rolls: [0.2], toxicity: null }, { rolls: [0.25, 0.25], toxicity: 1 }],
    archer: [{ focus: 1, overwatch: 0 }, { focus: 2, overwatch: 1 }],
    ninja: [{ substitution: [], clones: 1, dodge: 0, echo: 10 }, { substitution: [0.2], clones: 2, dodge: 5, echo: 12 }],
    summoner: [{ count: 1, hp: 10, attack: 0 }, { count: 1, hp: 20, attack: 10 }],
    jester: [{ face: true, dice: null }, { face: true, dice: 3 }],
    paladin: [{ allyHp: 2, flame: null, fear: 0 }, { allyHp: 6, flame: "sacred-flame", fear: 10 }],
    warlock: [{ spread: [], burst: true }, { spread: [0.12], burst: true }],
    bard: [{ start: 5, after: 7, power: 0.5 }, { start: 10, after: 13, power: 1 }],
    clockmaker: [{ gear: 1, repaired: false }, { gear: 2, repaired: true }],
    druid: [{ own: 5, bear: 7, lynx: 2 }, { own: 10, bear: 15, lynx: 4 }],
  };

  test.each(CLASSES.map((c) => c.id))("%s", (classId) => {
    const [four, five] = expected[classId]!;
    expect(probes[classId]!(4)).toMatchObject(four);
    expect(probes[classId]!(5)).toMatchObject(five);
  });

  test.each(CLASSES.map((c) => c.id).filter((id) => id !== "druid"))("%s with no passive differs from Rank 0", (classId) => {
    expect(bareProbe(classId, 4)).not.toEqual(probes[classId]!(4));
  });

  test("druid with no passive gives no form bonus", () => {
    expect(bareProbe("druid", 4)).toEqual({ own: undefined, bear: undefined, lynx: undefined });
  });

  test.each(CLASSES.map((c) => c.id))("%s: the passive changes no skill, and a locked skill is refused", (classId) => {
    const cls = getClass(classId);
    for (const skill of cls.skills) {
      const shape = (level: number) => {
        const { cooldownTurns, mpCost, target } = getEffectiveSkill(skill, level);
        return { cooldownTurns, mpCost, target };
      };
      expect(shape(5), skill.id).toEqual(shape(4));
      expect(withoutPassive(classId, () => shape(5))).toEqual(shape(5));
    }
    const s = scene([classId], 4);
    const locked = cls.skills.find((skill) => skill.unlockLevel > 4);
    expect(locked).toBeDefined();
    expect(queueAction(s.combat, ref(s.get(classId)), locked!.id, [foe(s.rats[0]!)], s.ctx)).not.toBeNull();
    expect(s.combat.queuedActions).toEqual([]);
  });
});

describe("a failed roll keeps the round's use", () => {
  test.each([
    [4, 0.15],
    [5, 0.25],
  ])("level %s rolls %s until it succeeds, once a round", (level, chance) => {
    const bite = sk("fx-bite", { alwaysHits: true, effects: [{ kind: "damage", amount: 40, offenseMultiplierPercent: 0 }] });
    withFixture([bite], { actionWeights: { boss: { "fx-bite": 100 } } }, () => {
      const s = scene(["knight", "mage", "rogue"], level);
      const [knight, mage, rogue] = [s.get("knight"), s.get("mage"), s.get("rogue")];
      const bosses = [0, 1].map(() => {
        const boss = spawnMonster("fixture-boss", 1, { tier: "boss" });
        boss.hp = boss.maxHp = MONSTER_HP;
        s.ctx.monsters.push(boss);
        return boss;
      });
      s.combat = startCombat("r1", bosses.map((b) => b.id), s.ctx, true);
      s.ctx.rng.weightedPick = ((items: { id?: string }[]) => items.find((i) => i.id === mage.id) ?? items[0]) as never;
      for (const c of [knight, mage, rogue]) c.maxHp = c.hp = 10_000;
      mage.hp = 5000;
      rogue.hp = 9000;
      const answers = [false, false, true, true];
      const asked = rig(s, (p) => (p === chance ? answers.shift()! : false));
      const hp = () => [knight.hp, mage.hp];

      let before = hp();
      resolveRound(s.combat, s.ctx);
      expect(asked.filter((p) => p === chance)).toHaveLength(2);
      expect(hp()[0]).toBe(before[0]);
      expect(before[1]! - hp()[1]!).toBeGreaterThan(0);

      before = hp();
      asked.length = 0;
      resolveRound(s.combat, s.ctx);
      // One redirect spends the round, so the second attack rolls nothing.
      expect(asked.filter((p) => p === chance)).toHaveLength(1);
      expect(before[0]! - hp()[0]!).toBeGreaterThan(0);
      expect(before[1]! - hp()[1]!).toBeGreaterThan(0);

      asked.length = 0;
      resolveRound(s.combat, s.ctx);
      expect(asked.filter((p) => p === chance)).toHaveLength(1);
    });
  });
});

describe("shred floor, expiry and a stronger stack", () => {
  const bolt = (s: Scene) => perform(s, "mage", "arcane-bolt", [foe(s.rats[0]!)]);

  test.each([
    [1, 10, 2],
    [1, 200, 6],
    [5, 10, 5],
    [5, 200, 10],
  ])("level %s against %s DEF removes %s", (level, defense, removed) => {
    const s = scene(["mage"], level);
    s.rats[0]!.defense = defense;
    bolt(s);
    expect(defense - s.rats[0]!.defense).toBe(removed);
  });

  test.each([
    [1, "shredded-0", 2],
    [5, "shredded", 3],
  ])("level %s %s runs out after %s turns and gives the DEF back", (level, id, turns) => {
    const s = scene(["mage"], level);
    s.rats[0]!.defense = 100;
    bolt(s);
    for (let i = 1; i < turns; i++) {
      expect(statusOf(s.rats[0]!, id)).toBeDefined();
      resolveRound(s.combat, s.ctx);
    }
    expect(statusOf(s.rats[0]!, id)).toBeUndefined();
    expect(s.rats[0]!.defense).toBe(100);
  });

  test("a weaker shred does not replace a stronger one", () => {
    const s = scene(["mage"], 1);
    s.rats[0]!.defense = 100;
    applyStatusEffectToActor(s.rats[0]!, "shredded", 3, { log: [] });
    const held = s.rats[0]!.defense;
    bolt(s);
    expect(statusOf(s.rats[0]!, "shredded")).toBeDefined();
    expect(statusOf(s.rats[0]!, "shredded-0")).toBeUndefined();
    expect(s.rats[0]!.defense).toBe(held);
  });
});

describe("thresholds and cost", () => {
  const swing = flat(5, { effects: [{ kind: "damage", amount: 5, offenseMultiplierPercent: 0, hitCount: 3 }] });

  function viking(level: number, hp: number) {
    const s = scene(["viking"], level);
    const v = s.get("viking");
    v.maxHp = 100;
    v.hp = hp;
    v.attack = 100;
    return { s, v, act: (skill = swing) => applySkillEffects(skill, v, [s.rats[0]!], s.combat, s.ctx, s.combat.log) };
  }

  test.each([
    [1, 30, 30, 100],
    [1, 29, 28, 115],
    [1, 1, 1, 115],
    [5, 40, 40, 100],
    [5, 39, 36, 120],
    [5, 2, 1, 120],
  ])("level %s at %s HP ends a three-hit cast at %s HP and %s ATK", (level, hp, after, attack) => {
    const { v, act } = viking(level, hp);
    act();
    expect([v.hp, v.attack]).toEqual([after, attack]);
  });

  test("a total miss costs nothing", () => {
    const { s, v, act } = viking(5, 20);
    applyStatusEffectToActor(v, "blinded", 3, { log: [] });
    s.ctx.rng.next = () => 0;
    const before = s.rats[0]!.hp;
    act();
    expect(s.rats[0]!.hp).toBe(before);
    expect(v.hp).toBe(20);
  });
});

describe("the Summoner's boost stays its own", () => {
  test("Rank 0 and I boost only the Summoner's one minion, beside a Ninja and a Clockmaker", () => {
    for (const [level, hp, attack] of [[4, 1.1, 1], [10, 1.2, 1.1]] as const) {
      const classes = ["summoner", "ninja", "clockmaker"];
      const automaton = level >= getSkill("key-wound-automaton").ranks![0]!.unlockLevel!;
      const build = () => {
        const s = scene(classes, level);
        cast(s, "summoner", "summon-goblin", [s.get("summoner")]);
        cast(s, "ninja", "shadow-strike", [s.rats[0]!]);
        spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, s.get("ninja"), s.combat, s.ctx, []);
        if (automaton) cast(s, "clockmaker", "key-wound-automaton", [s.get("clockmaker")]);
        cast(s, "summoner", "summon-goblin", [s.get("summoner")]);
        return s;
      };
      const boosted = build();
      const bare = withoutPassive("summoner", build);
      const owned = (s: Scene, classId: string) => s.ctx.summons.filter((m) => m.ownerId === s.get(classId).id && m.hp > 0);
      expect(owned(boosted, "summoner")).toHaveLength(1);
      const [mine, plainOne] = [owned(boosted, "summoner")[0]!, owned(bare, "summoner")[0]!];
      // The percent scales the part taken from the owner, not the minion's flat base.
      const { stat } = getSummonCast("summon-goblin");
      for (const [key, factor] of [["maxHp", hp], ["attack", attack]] as const) {
        expect(Math.abs(mine[key] - (stat[key].base + (plainOne[key] - stat[key].base) * factor))).toBeLessThanOrEqual(1);
      }
      for (const other of automaton ? ["ninja", "clockmaker"] : ["ninja"]) {
        expect(owned(boosted, other).length).toBeGreaterThan(0);
        expect(owned(boosted, other).map((m) => [m.maxHp, m.attack])).toEqual(owned(bare, other).map((m) => [m.maxHp, m.attack]));
      }
    }
  });

  test.each([4, 5])("loading a level %s minion adds nothing", (level) => {
    const game = new Game(5, ["summoner", "knight", "mage", "rogue"]);
    game.currentSaveSlot = "slot1";
    applyPartyExp(game.state, expCostForLevel(level) - game.state.partyExp);
    const combat = startRoomFight(game);
    const owner = game.state.party[0]!;
    applySkillEffects(getEffectiveSkill(getSkill("summon-goblin"), level), owner, [owner], combat, game.ctx, combat.log);
    const view = () => game.ctx.summons.map((m) => [m.hp, m.maxHp, m.attack]);
    const before = view();
    saveRun(game);
    let loaded = gameFromSave(loadSave("slot1"), "slot1");
    saveRun(loaded);
    loaded = gameFromSave(loadSave("slot1"), "slot1");
    expect(loaded.ctx.summons.map((m) => [m.hp, m.maxHp, m.attack])).toEqual(before);
  });
});

describe("burst at Rank 0 and I", () => {
  test.each([
    [4, 40],
    [5, 70],
  ])("level %s: the fourth stack consumes 3, casts a free Hex at %s%%, and a new stack leaves 2", (level, power) => {
    const s = scene(["warlock"], level, 2);
    const rat = s.rats[0]!;
    const hexOnce = () => {
      const before = rat.hp;
      const log = perform(s, "warlock", "hex", [foe(rat)]);
      return { bursts: log.filter((l) => l.text.includes("ripens")).length, lost: before - rat.hp };
    };
    const stacks: number[] = [];
    const bursts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const held = statusOf(rat, "hexed");
      if (held) held.turnsRemaining = 9;
      bursts.push(hexOnce().bursts);
      stacks.push(stacksOf(rat, "hexed"));
    }
    expect(bursts).toEqual([0, 0, 0, 1]);
    expect(stacks).toEqual([1, 2, 3, 2]);

    // The free cast's damage, read off a cast resolved alone.
    const lone = (noBurst: boolean) => {
      const t = scene(["warlock"], level);
      for (let i = 0; i < 3; i++) applyStatusEffectToActor(t.rats[0]!, "hexed", 9, { log: [] });
      if (noBurst) t.rats[0]!.activeStatusEffects = [];
      const before = t.rats[0]!.hp;
      cast(t, "warlock", "hex", [t.rats[0]!]);
      return before - t.rats[0]!.hp;
    };
    const plainCast = lone(true);
    expect((lone(false) - plainCast) / plainCast).toBeCloseTo(power / 100, 1);
  });

  test.each([
    [4, []],
    [5, [0.36]],
  ])("level %s: a kill at three stacks rolls %p to spread", (level: number, rolls: number[]) => {
    const s = scene(["warlock"], level, 2);
    const [first, second] = s.rats as [Monster, Monster];
    for (let i = 0; i < 3; i++) applyStatusEffectToActor(first, "hexed", 9, { log: [] });
    first.hp = 1;
    const asked = rig(s, false);
    perform(s, "warlock", "eldritch-bolt", [foe(first)]);
    expect(first.hp).toBe(0);
    expect(asked.filter((p) => p > 0.3)).toEqual(rolls);
    expect(statusOf(second, "hexed")).toBeUndefined();
  });
});

describe("Fervor at Rank 0 and I", () => {
  test.each([
    [4, 5, 2, 15],
    [5, 10, 3, 30],
  ])("level %s starts at %s, gains %s a cast to %s and loses 1 a hit", (level, start, gain, max) => {
    const s = scene(["bard", "mage"], level);
    const value = () => s.combat.partyResource!.value;
    expect(value()).toBe(start);
    const ode = () => perform(s, "bard", "ode-to-the-unbroken", [ref(s.get("mage"))]);
    // From Rank I the round's Fear is paid out of the same Fervor.
    const within = (target: number) => {
      expect(value()).toBeLessThanOrEqual(target);
      expect(value()).toBeGreaterThan(target - (start === 10 ? 1 : 0.001));
    };
    ode();
    within(start + gain);
    for (let i = 0; i < 12; i++) ode();
    within(max);
    const before = value();
    const hits = 2;
    for (let i = 0; i < hits; i++) applySkillEffects(flat(1, { alwaysHits: true }), s.rats[0]!, [s.get("mage")], s.combat, s.ctx, s.combat.log);
    // Fear from a blow is paid from Fervor too, on top of the 1 the blow takes.
    within(before - hits);
  });
});

describe("the form cycle", () => {
  const CYCLE = ["bear", "lynx", "own-shape", "bear", "lynx", "own-shape"];

  function druid(level: number, hp: number) {
    const s = scene(["druid"], level);
    const d = s.get("druid");
    d.maxHp = 100;
    d.hp = hp;
    const run = () => CYCLE.map((form) => (wearShape(d, form, []), [d.hp, d.maxHp] as const));
    return { s, d, run };
  }

  test.each([
    [4, 137],
    [5, 145],
  ])("level %s at full HP: Bear gives %s Max HP and two cycles leave no drift", (level, bear) => {
    const { d, run } = druid(level, 100);
    expect(run()).toEqual([[bear, bear], [90, 90], [100, 100], [bear, bear], [90, 90], [100, 100]]);
    expect(d.maxHp).toBe(100);
  });

  test("entering Bear gains real HP, and leaving it keeps that HP, capped at the new Max HP", () => {
    const { d } = druid(4, 50);
    wearShape(d, "bear", []);
    expect([d.hp, d.maxHp]).toEqual([69, 137]);
    wearShape(d, "own-shape", []);
    expect([d.hp, d.maxHp]).toEqual([69, 100]);
    wearShape(d, "bear", []);
    d.hp = 130;
    wearShape(d, "own-shape", []);
    expect([d.hp, d.maxHp]).toEqual([100, 100]);
  });

  test("a lower Max HP form still keeps the share of HP both ways", () => {
    const { d } = druid(4, 50);
    wearShape(d, "lynx", []);
    expect([d.hp, d.maxHp]).toEqual([45, 90]);
    wearShape(d, "own-shape", []);
    expect([d.hp, d.maxHp]).toEqual([50, 100]);
  });

  test.each([
    [4, 5, 2],
    [15, 10, 4],
  ])("level %s: only the current form's +%s%% heal and shield and +%s pp crit act", (level, heal, crit) => {
    const warded = level >= getSkill("bark-ward").ranks![0]!.unlockLevel!;
    const act = (form: string) => {
      const run = () => {
        const { s, d } = druid(level, 100);
        wearShape(d, form, []);
        d.maxHp = 10_000;
        d.hp = 1;
        d.magicPower = 1000;
        cast(s, "druid", "sap-of-the-old-root", [d]);
        if (warded) cast(s, "druid", "bark-ward", [d]);
        // A roll just under the crit chance, which lands the hit either way.
        s.ctx.rng.next = () => crit / 100 - 0.001;
        const before = s.rats[0]!.hp;
        applySkillEffects(flat(100, { alwaysHits: true }), d, [s.rats[0]!], s.combat, s.ctx, s.combat.log);
        return { healed: d.hp - 1, shield: warded ? statusOf(d, "bark-ward")!.shieldRemaining! : 0, dealt: before - s.rats[0]!.hp };
      };
      const [mine, bare] = [run(), withoutPassive("druid", run)];
      return { heal: Math.round((mine.healed / bare.healed - 1) * 100), shield: warded ? Math.round((mine.shield / bare.shield - 1) * 100) : undefined, crit: mine.dealt > bare.dealt };
    };
    expect(act("own-shape")).toEqual({ heal, shield: warded ? heal : undefined, crit: false });
    expect(act("bear")).toEqual({ heal: 0, shield: warded ? 0 : undefined, crit: false });
    expect(act("lynx")).toEqual({ heal: 0, shield: warded ? 0 : undefined, crit: true });
  });
});
