import { describe, expect, test } from "bun:test";
import { getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { sk, makeCtx, pinData, spawnInto, withAbility, withFixture, withoutDamageRolls } from "./helpers";
import { answerEnemyAction } from "../src/engine/abilityAnswers";
import { resolveRound, startCombat } from "../src/engine/combat";
import { queueAction, queueCommand, queueItemAction } from "../src/engine/combatQueue";
import { spawnSummon } from "../src/engine/combatSummons";
import { runCharacterTurn } from "../src/engine/combatTurns";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { Game } from "../src/engine/game";
import { gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { spawnMonster } from "../src/data/monsters";
import { getClass, getSkill } from "../src/data/classes";
import { applySkillEffects } from "../src/engine/combatCast";
import { shownCounter } from "../src/engine/abilityCounters";
import { takeStruckAfterimages } from "../src/engine/abilityFight";
import { ITEMS } from "../src/data/items";
import { MAX_ABILITY_LEVEL, validateAbilities } from "../src/data/abilities";
import { t } from "../src/data/strings";
import type { AbilityEffect, Character, CombatantRef, Monster, SkillDefinition, Summon } from "../src/types";

withoutDamageRolls();
pinData([getStatusEffect("faltering"), { perTurnEffects: { 0: { minPercent: -50 } } }]);

const ANSWER: AbilityEffect = { kind: "answer", percent: 50 };
const AIMED: AbilityEffect = { kind: "answerAimed", percent: 30 };
const FALTER: AbilityEffect = { kind: "answerStatus", statusEffectId: "faltering", durationTurns: 2 };
const PLENTY = 1_000_000;

/** A blow that never misses. Without `undodgeable` it can still be dodged: it is certain through the hero's accuracy instead. */
const blow = ({ target = "singleEnemy", hits = 1, undodgeable = true, escorted }: Options): SkillDefinition =>
  sk("fx-blow", { target, alwaysHits: undodgeable, ...(escorted ? { alliesStrikeFirst: { offenseMultiplierPercent: 100 } } : {}), effects: [{ kind: "damage", amount: 0, offenseMultiplierPercent: 100, ...(hits > 1 ? { hitCount: hits } : {}) }] }) as SkillDefinition;

interface Options {
  effects?: AbilityEffect[];
  target?: SkillDefinition["target"];
  tier?: Monster["tier"];
  hits?: number;
  undodgeable?: boolean;
  escorted?: boolean;
}

/** A guard whose only action is one blow that always lands, and a knight who answers it. */
function scene(options: Options, body: (s: ReturnType<typeof build>) => void): void {
  const { effects = [ANSWER], tier = "boss" } = options;
  const skill = blow(options);
  withFixture([skill], { actionWeights: { [tier]: { [skill.id]: 1 } }, roles: [tier], bossTelegraph: undefined }, () => {
    withAbility(effects, (id) => body(build(id, tier)));
  });
}

function build(abilityId: string, tier: Monster["tier"]) {
  const { ctx } = makeCtx(1);
  ctx.monsters.length = 0;
  const foe = spawnMonster("fixture-boss", 1, { tier });
  const goblin = spawnInto(ctx, "goblin");
  for (const m of [foe, goblin]) Object.assign(m, { attack: 100, defense: 0, accuracy: 1e6, maxHp: PLENTY, hp: PLENTY });
  ctx.monsters.push(foe);
  for (const c of ctx.party) Object.assign(c, { maxHp: 1e4, hp: 1e4, defense: 0, speed: 0, attack: 200, magicPower: 0 });
  const hero = ctx.party.find((c) => c.classId === "knight")!;
  hero.equippedAbilityId = abilityId;
  const combat = startCombat("r1", [foe.id, goblin.id], ctx, false);
  const ref: CombatantRef = { kind: "character", id: hero.id };
  const turn = () => runMonsterTurn({ kind: "monster", id: foe.id }, combat, ctx);
  const answers = () => combat.log.filter((e) => e.text === t("combat.abilityAnswer", { actor: hero.name })).length;
  const answered = (attacker: Monster = foe, hit: Character[] = [hero]) => {
    const hp = attacker.hp;
    answerEnemyAction({ attacker, hit }, combat, ctx);
    return hp - attacker.hp;
  };
  return { ctx, combat, hero, foe, goblin, ref, turn, answers, answered };
}

describe("an answered blow", () => {
  test("the first enemy action that hits a hero is answered, the second is not", () => {
    scene({}, (s) => {
      // The blow is aimed by weight; whoever it lands on, the knight answers.
      s.hero.aggro = 0;
      s.turn();
      expect(s.hero.hp).toBe(s.hero.maxHp);
      expect(s.foe.hp).toBe(PLENTY - 100);
      s.turn();
      expect(s.foe.hp).toBe(PLENTY - 100);
      expect(s.answers()).toBe(1);
      s.combat.roundNumber += 1;
      s.turn();
      expect(s.foe.hp).toBe(PLENTY - 200);
      expect(s.answers()).toBe(2);
    });
  });

  test("an area attack is answered once", () => {
    scene({ target: "allEnemies" }, (s) => {
      s.turn();
      expect(s.ctx.party.every((c) => c.hp < c.maxHp)).toBe(true);
      expect(s.answers()).toBe(1);
      expect(s.foe.hp).toBe(PLENTY - 100);
    });
  });

  test("a hit on a summon alone is not answered", () => {
    scene({}, (s) => {
      const summoner = s.ctx.party.find((c) => c.classId === "summoner")!;
      const minion = spawnSummon({ kind: "summon", summonCastId: "summon-golem" }, summoner, s.combat, s.ctx, [])!;
      minion.hp = minion.maxHp = 1e4;
      for (const c of s.ctx.party) applyStatusEffectToActor(c, "airborne", 3, { log: [] });
      s.turn();
      expect(minion.hp).toBeLessThan(minion.maxHp);
      expect(s.answers()).toBe(0);
      expect(s.combat.abilityFight?.[s.hero.id]?.answeredRound).toBeUndefined();
    });
  });

  test("an attacker that cannot be struck leaves the answer ready", () => {
    scene({}, (s) => {
      applyStatusEffectToActor(s.foe, "airborne", 3, { log: [] });
      expect(s.answered()).toBe(0);
      s.goblin.hp = 0;
      expect(s.answered(s.goblin)).toBe(0);
      expect(s.answers()).toBe(0);
      s.foe.activeStatusEffects = [];
      expect(s.answered()).toBe(100);
    });
  });

  test("a stun does not stop it", () => {
    scene({}, (s) => {
      applyStatusEffectToActor(s.hero, STATUS_EFFECTS.find((status) => status.stuns)!.id, 3, { log: [] });
      expect(s.answered()).toBe(100);
    });
  });

  test("a shield taking all of the hit still counts", () => {
    scene({}, (s) => {
      for (const c of s.ctx.party) c.artifactShields = [{ artifactInstanceId: "made", amount: 1e6, repairable: false }];
      s.turn();
      expect(s.ctx.party.every((c) => c.hp === c.maxHp)).toBe(true);
      expect(s.answers()).toBe(1);
    });
  });

  test("a fallen bearer answers nothing", () => {
    scene({}, (s) => {
      for (const c of s.ctx.party) if (c !== s.hero) applyStatusEffectToActor(c, "airborne", 3, { log: [] });
      s.hero.hp = 1;
      s.turn();
      expect(s.hero.isAlive).toBe(false);
      expect(s.answers()).toBe(0);
    });
  });
});

describe("aiming at the answered enemy", () => {
  const order = (s: ReturnType<typeof build>, skill: string, targets: CombatantRef[]) => expect(queueAction(s.combat, s.ref, skill, targets, s.ctx)).toBeNull();
  const aimedAt = (m: Monster): CombatantRef[] => [{ kind: "monster", id: m.id }];
  const basic = (s: ReturnType<typeof build>) => getSkill(s.hero.unlockedSkillIds[0]!).id;

  test.each([["before", 0], ["after", 10_000]])("adds the declared share %s the hero's own turn", (_, speed) => {
    scene({ effects: [ANSWER, AIMED] }, (s) => {
      s.hero.speed = speed;
      s.combat.combatants.find((c) => c.ref.id === s.hero.id)!.speed = speed;
      s.goblin.hp = 0;
      order(s, basic(s), aimedAt(s.foe));
      resolveRound(s.combat, s.ctx);
      const line = t("resolver.damageWithSkill", { target: s.foe.name, amount: 160, source: s.hero.name, skill: "Fixture Ability" });
      expect(s.combat.log.map((e) => e.text)).toContain(line);
    });
  });

  test("an area skill aims at every enemy, one that arrived after the order too", () => {
    scene({ effects: [ANSWER, AIMED] }, (s) => {
      s.hero.unlockedSkillIds.push("heavy-charge");
      s.hero.level = getSkill("heavy-charge").unlockLevel;
      order(s, "heavy-charge", [...aimedAt(s.foe), ...aimedAt(s.goblin)]);
      s.combat.queuedActions[0]!.targets = aimedAt(s.goblin);
      expect(s.answered()).toBe(160);
    });
  });

  test("an item, a heal or an order at another enemy does not", () => {
    scene({ effects: [ANSWER, AIMED] }, (s) => {
      const item = ITEMS[0]!.id;
      s.ctx.inventory[item] = 1;
      expect(queueItemAction(s.combat, s.ref, item, [s.ref], s.ctx)).toBeNull();
      expect(s.answered()).toBe(100);

      s.combat.roundNumber += 1;
      const ally = s.ctx.party.find((c) => c !== s.hero)!;
      s.combat.queuedActions = [];
      s.hero.unlockedSkillIds.push("interpose");
      order(s, "interpose", [{ kind: "character", id: ally.id }]);
      expect(s.answered()).toBe(100);

      s.combat.roundNumber += 1;
      s.combat.queuedActions = [];
      order(s, basic(s), aimedAt(s.goblin));
      expect(s.answered()).toBe(100);
    });
  });
});

describe("a Command that is not carried out", () => {
  test.each([
    ["its minion is stunned", (minion: Summon) => applyStatusEffectToActor(minion, STATUS_EFFECTS.find((status) => status.stuns)!.id, 3, { log: [] })],
    ["its minion is gone", (minion: Summon) => (minion.hp = 0)],
  ])("is not an order aimed at the enemy: %s", (_, stop) => {
    scene({ effects: [ANSWER, AIMED] }, (s) => {
      const summoner = s.ctx.party.find((c) => c.classId === "summoner")!;
      summoner.equippedAbilityId = s.hero.equippedAbilityId;
      s.hero.equippedAbilityId = undefined;
      summoner.level = getSkill("command").unlockLevel;
      summoner.unlockedSkillIds.push("command");
      const minion = spawnSummon({ kind: "summon", summonCastId: "summon-goblin" }, summoner, s.combat, s.ctx, [])!;
      const ref: CombatantRef = { kind: "character", id: summoner.id };
      expect(queueCommand(s.combat, ref, "command", { summonId: minion.id, skillId: "rock-throw" }, [{ kind: "monster", id: s.foe.id }], s.ctx)).toBeNull();
      stop(minion);
      runCharacterTurn(ref, s.combat, s.ctx);
      expect(s.answered(s.foe, [summoner])).toBe(100);
    });
  });
});

describe("the answered enemy", () => {
  test("shows the debuff it is left with as landed", () => {
    scene({ effects: [ANSWER, FALTER] }, (s) => {
      s.answered();
      const line = s.combat.log.find((e) => e.statusLandedOf === s.foe.id)!;
      expect(line.statusLanded).toBe("debuff");
      expect(line.session!.debuffLandedIds).toContain(s.foe.id);
    });
  });

  test.each(["elite", "boss"] as const)("deals less until the next round ends: %s", (tier) => {
    scene({ effects: [ANSWER, FALTER], tier }, (s) => {
      s.goblin.hp = 0;
      const attack = s.foe.attack;
      resolveRound(s.combat, s.ctx);
      expect(s.foe.attack).toBe(attack / 2);
      s.hero.equippedAbilityId = undefined;
      resolveRound(s.combat, s.ctx);
      expect(s.foe.attack).toBe(attack);
    });
  });
});

describe("an answer that ends the fight", () => {
  function killingAnswer(body: (s: ReturnType<typeof build>, ally: Character, item: string) => void): void {
    scene({}, (s) => {
      s.goblin.hp = 0;
      s.foe.hp = 1;
      const ally = s.ctx.party.find((c) => c !== s.hero)!;
      s.combat.combatants.find((c) => c.ref.id === s.foe.id)!.speed = 10;
      s.combat.combatants.find((c) => c.ref.id === ally.id)!.speed = -10;
      const item = ITEMS[0]!.id;
      s.ctx.inventory[item] = 1;
      expect(queueItemAction(s.combat, { kind: "character", id: ally.id }, item, [{ kind: "character", id: ally.id }], s.ctx)).toBeNull();
      expect(s.ctx.inventory[item] ?? 0).toBe(0);
      resolveRound(s.combat, s.ctx);
      body(s, ally, item);
    });
  }

  test("is a victory, cleared once, with the item not yet used given back", () => {
    killingAnswer((s, _, item) => {
      expect(s.combat.outcome).toBe("victory");
      expect(s.combat.log.filter((e) => e.text === t("combat.roomCleared"))).toHaveLength(1);
      expect(s.ctx.inventory[item]).toBe(1);
    });
  });

  test("its line is played as the hero's own, apart from the enemy's", () => {
    killingAnswer((s) => {
      const line = s.combat.log.find((e) => e.text === t("combat.abilityAnswer", { actor: s.hero.name }))!;
      const enemy = s.combat.log.find((e) => e.session?.actorId === s.foe.id)!;
      expect(line.session!.actorId).toBe(s.hero.id);
      expect(line.session!.id).not.toBe(enemy.session!.id);
    });
  });
});

describe("the round a blow was answered", () => {
  function savedFight(body: (game: Game, hero: Character) => void): void {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    game.currentSaveSlot = "slot1";
    body(game, game.state.party[1]!);
  }

  test("comes back from a save", () => {
    savedFight((game, hero) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, answeredRound: 1 } };
      expect(saveRun(game)).not.toBeNull();
      expect(gameFromSave(loadSave("slot1"), "slot1").state.combat!.abilityFight![hero.id]!.answeredRound).toBe(1);
      game.state.combat!.abilityFight[hero.id]!.answeredRound = -1;
      expect(isSaveStateValid(game.state)).toBe(false);
    });
  });
});

const AFTERIMAGE: Extract<AbilityEffect, { kind: "afterimage" }> = { kind: "afterimage", chance: 40 };
const REPEATS: AbilityEffect = { kind: "afterimageRepeat", percent: 50 };
const FOR_ALLIES: Extract<AbilityEffect, { kind: "afterimageForAllies" }> = { kind: "afterimageForAllies", chance: 15 };

describe("an afterimage", () => {
  type Scene = ReturnType<typeof build>;

  function mirrored(options: Options, body: (s: Scene & { rolls: number[]; force(result: boolean): void; leave(): void; bash(): void; left(): boolean | undefined; line(): string }) => void): void {
    scene({ effects: [AFTERIMAGE], undodgeable: false, ...options }, (s) => {
      const rolls: number[] = [];
      let result = true;
      s.ctx.rng.chance = (p) => (p === AFTERIMAGE.chance / 100 || p === FOR_ALLIES.chance / 100 ? (rolls.push(p), result) : false);
      for (const c of s.ctx.party) if (c !== s.hero) c.aggro = 0;
      s.hero.speed = 100;
      s.combat.combatants.find((c) => c.ref.id === s.hero.id)!.speed = 100;
      body({
        ...s,
        rolls,
        force: (value) => (result = value),
        leave: () => (s.combat.abilityFight = { ...s.combat.abilityFight, [s.hero.id]: { damagingActions: 0, afterimage: true } }),
        bash: () => expect(queueAction(s.combat, s.ref, s.hero.unlockedSkillIds[0]!, [{ kind: "monster", id: s.foe.id }], s.ctx)).toBeNull(),
        left: () => s.combat.abilityFight?.[s.hero.id]?.afterimage,
        line: () => t("combat.afterimageStruck", { actor: s.foe.name, target: s.hero.name }),
      });
    });
  }

  const aimAtHero = (s: Scene) => {
    for (const c of s.ctx.party) if (c !== s.hero) applyStatusEffectToActor(c, "airborne", 3, { log: [] });
  };
  const logged = (s: Scene, text: string) => s.combat.log.filter((e) => e.text === text).length;

  test("an action leaves one, a second action leaves no second", () => {
    mirrored({}, (s) => {
      s.goblin.hp = 0;
      s.foe.attack = 0;
      s.force(false);
      expect(shownCounter(s.hero, s.combat)).toEqual({ name: t("ui.afterimage"), value: 0, max: 1 });
      for (let round = 0; round < 2; round++) {
        s.bash();
        resolveRound(s.combat, s.ctx);
        expect(s.left()).toBe(true);
        expect(shownCounter(s.hero, s.combat)!.value).toBe(1);
      }
    });
  });

  test("an item and a lost turn leave none", () => {
    mirrored({}, (s) => {
      s.goblin.hp = 0;
      s.force(false);
      const item = ITEMS[0]!.id;
      s.ctx.inventory[item] = 1;
      expect(queueItemAction(s.combat, s.ref, item, [s.ref], s.ctx)).toBeNull();
      resolveRound(s.combat, s.ctx);
      expect(s.left()).toBeUndefined();
      s.bash();
      applyStatusEffectToActor(s.hero, STATUS_EFFECTS.find((status) => status.stuns)!.id, 3, { log: [] });
      resolveRound(s.combat, s.ctx);
      expect(s.left()).toBeUndefined();
    });
  });

  test("takes the blow at the declared chance, and is spent", () => {
    mirrored({}, (s) => {
      aimAtHero(s);
      s.leave();
      s.turn();
      expect(s.rolls).toEqual([0.4]);
      expect(s.hero.hp).toBe(s.hero.maxHp);
      expect(logged(s, s.line())).toBe(1);
      expect(s.left()).toBeUndefined();
      s.turn();
      expect(s.rolls).toEqual([0.4]);
      expect(s.hero.hp).toBeLessThan(s.hero.maxHp);
    });
  });

  test("rolls once against a skill of several hits, and a failed roll keeps it", () => {
    mirrored({ hits: 3 }, (s) => {
      aimAtHero(s);
      s.force(false);
      s.leave();
      s.turn();
      expect(s.rolls).toHaveLength(1);
      expect(s.hero.maxHp - s.hero.hp).toBe(300);
      expect(s.left()).toBe(true);
    });
  });

  test("rolls once when an ally's blow comes before the skill's", () => {
    mirrored({ escorted: true }, (s) => {
      aimAtHero(s);
      s.force(false);
      s.leave();
      s.turn();
      expect(s.hero.maxHp - s.hero.hp).toBe(200);
      expect(s.rolls).toHaveLength(1);
    });
  });

  test("the hero's own dodge rolls first and keeps it", () => {
    mirrored({}, (s) => {
      aimAtHero(s);
      s.leave();
      applyStatusEffectToActor(s.hero, STATUS_EFFECTS.find((status) => status.dodgePercent)!.id, 3, { log: [] });
      s.ctx.rng.chance = () => true;
      s.turn();
      expect(s.hero.hp).toBe(s.hero.maxHp);
      expect(s.left()).toBe(true);
    });
  });

  test("an attack that cannot be dodged ignores it", () => {
    mirrored({ undodgeable: true }, (s) => {
      aimAtHero(s);
      s.leave();
      s.turn();
      expect(s.rolls).toEqual([]);
      expect(s.hero.hp).toBeLessThan(s.hero.maxHp);
      expect(s.left()).toBe(true);
    });
  });

  test("takes a basic attack too", () => {
    mirrored({}, (s) => {
      aimAtHero(s);
      s.leave();
      s.foe.activeStatusEffects.push({ statusEffectId: STATUS_EFFECTS.find((status) => status.silences)!.id, turnsRemaining: 3 });
      s.turn();
      expect(logged(s, s.line())).toBe(1);
      expect(s.hero.hp).toBe(s.hero.maxHp);
    });
  });

  test("a struck one counts as a dodge", () => {
    mirrored({ effects: [AFTERIMAGE, { kind: "actFirst", after: "dodge" }] }, (s) => {
      aimAtHero(s);
      s.leave();
      const dodged: string[] = [];
      s.ctx.artifactNaturalDodge = (id) => dodged.push(id);
      s.turn();
      expect(dodged).toEqual([s.hero.id]);
      expect(s.combat.abilityFight![s.hero.id]!.actsFirst).toBe(true);
    });
  });

  describe("that was struck", () => {
    const repeated = (s: Scene, skill: string) => logged(s, t("combat.afterimageRepeat", { skill }));
    const struckAfter = (s: Parameters<Parameters<typeof mirrored>[1]>[0], skillId: string) => {
      aimAtHero(s);
      s.leave();
      s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId = skillId;
      const hp = s.foe.hp;
      s.turn();
      return hp - s.foe.hp;
    };

    test("repeats the last damaging action on the attacker alone, after the enemy's action", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS] }, (s) => {
        s.hero.unlockedSkillIds.push("heavy-charge");
        s.hero.level = getSkill("heavy-charge").unlockLevel;
        s.foe.attack = 0;
        s.force(false);
        expect(queueAction(s.combat, s.ref, "heavy-charge", [{ kind: "monster", id: s.foe.id }, { kind: "monster", id: s.goblin.id }], s.ctx)).toBeNull();
        resolveRound(s.combat, s.ctx);
        expect(s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId).toBe("heavy-charge");

        const dealt = PLENTY - s.foe.hp;
        const goblin = s.goblin.hp;
        s.force(true);
        s.foe.attack = 100;
        aimAtHero(s);
        s.leave();
        s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId = "heavy-charge";
        s.turn();
        expect(PLENTY - dealt - s.foe.hp).toBe(Math.round(dealt / 2));
        expect(s.goblin.hp).toBe(goblin);
        const lines = s.combat.log.map((e) => e.text);
        expect(lines.indexOf(t("combat.afterimageRepeat", { skill: getSkill("heavy-charge").name }))).toBeGreaterThan(lines.indexOf(s.line()));
      });
    });

    test("goes to the ally that struck it first, not to the skill's user", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS], escorted: true }, (s) => {
        s.goblin.aiPattern = s.foe.aiPattern;
        aimAtHero(s);
        s.leave();
        s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId = s.hero.unlockedSkillIds[0]!;
        const goblin = s.goblin.hp;
        s.turn();
        expect(logged(s, t("combat.afterimageStruck", { actor: s.goblin.name, target: s.hero.name }))).toBe(1);
        expect(s.goblin.hp).toBeLessThan(goblin);
        expect(s.foe.hp).toBe(PLENTY);
      });
    });

    test("repeats the damage of a skill that also plants a bomb, and plants none", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS] }, (s) => {
        const trap = sk("fx-trap", { effects: [{ kind: "damage", amount: 0, offenseMultiplierPercent: 100 }, { kind: "applyStatusEffect", statusEffectId: STATUS_EFFECTS.find((status) => status.detonation)!.id, durationTurns: 2 }] }) as SkillDefinition;
        const own = getClass("knight").skills;
        own.push(trap);
        try {
          expect(struckAfter(s, trap.id)).toBeGreaterThan(0);
          expect(repeated(s, trap.name)).toBe(1);
          expect(s.foe.activeStatusEffects.filter((status) => getStatusEffect(status.statusEffectId).detonation)).toEqual([]);
        } finally {
          own.pop();
        }
      });
    });

    test("repeats once the whole enemy action is over, an ally it also hits included", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS, FOR_ALLIES], target: "allEnemies" }, (s) => {
        s.leave();
        s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId = s.hero.unlockedSkillIds[0]!;
        const from = s.combat.log.length;
        s.turn();
        const lines = s.combat.log.slice(from).map((e) => e.text);
        const repeat = lines.indexOf(t("combat.afterimageRepeat", { skill: getSkill(s.hero.unlockedSkillIds[0]!).name }));
        const hurt = s.ctx.party.filter((c) => c.hp < c.maxHp);
        expect(hurt.length).toBeGreaterThan(0);
        expect(repeat).toBeGreaterThan(Math.max(...hurt.map((c) => lines.reduce((last, text, i) => (text.includes(c.name) && !text.includes("afterimage") ? i : last), -1))));
      });
    });

    test("an inert bearer repeats nothing", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS] }, (s) => {
        applyStatusEffectToActor(s.hero, STATUS_EFFECTS.find((status) => status.inert)!.id, 3, { log: [] });
        s.combat.abilityFight = { [s.hero.id]: { damagingActions: 0, lastDamagingSkillId: s.hero.unlockedSkillIds[0]! } };
        answerEnemyAction({ attacker: s.foe, hit: [], afterimages: [{ hero: s.hero, attacker: s.foe }] }, s.combat, s.ctx);
        expect(repeated(s, getSkill(s.hero.unlockedSkillIds[0]!).name)).toBe(0);
        expect(s.foe.hp).toBe(PLENTY);
      });
    });

    test("a turn that throws after it was struck leaves nothing to repeat", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS], hits: 2 }, (s) => {
        aimAtHero(s);
        s.leave();
        s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId = s.hero.unlockedSkillIds[0]!;
        s.ctx.artifactNaturalDodge = () => {
          throw new Error("thrown");
        };
        expect(() => s.turn()).toThrow("thrown");
        expect(takeStruckAfterimages(s.combat)).toEqual([]);
        s.turn();
        expect(s.foe.hp).toBe(PLENTY);
      });
    });

    test("with no damaging action yet, repeats nothing", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS] }, (s) => {
        aimAtHero(s);
        s.leave();
        s.turn();
        expect(s.foe.hp).toBe(PLENTY);
        expect(s.combat.log.map((e) => e.text).some((text) => text.startsWith("The afterimage"))).toBe(false);
      });
    });

    test("repeats nothing without the effect", () => {
      mirrored({}, (s) => expect(struckAfter(s, s.hero.unlockedSkillIds[0]!)).toBe(0));
    });

    test("makes a basic attack where no damage is left to repeat", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS] }, (s) => {
        const basic = getSkill(s.hero.unlockedSkillIds[0]!);
        const thrown = sk("fx-thrown", { effects: [{ kind: "placeFieldStatus", statusEffectId: "mine", durationTurns: 1 }] }) as SkillDefinition;
        const own = getClass("knight").skills;
        own.push(thrown);
        try {
          expect(struckAfter(s, thrown.id)).toBeGreaterThan(0);
          expect(repeated(s, basic.name)).toBe(1);
        } finally {
          own.pop();
        }
      });
    });

    test("an attacker that died or cannot be targeted is not answered", () => {
      mirrored({ effects: [AFTERIMAGE, REPEATS] }, (s) => {
        applyStatusEffectToActor(s.foe, "airborne", 3, { log: [] });
        s.leave();
        s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId = s.hero.unlockedSkillIds[0]!;
        const written = s.combat.log.length;
        answerEnemyAction({ attacker: s.foe, hit: [], afterimages: [{ hero: s.hero, attacker: s.foe }] }, s.combat, s.ctx);
        s.goblin.hp = 0;
        answerEnemyAction({ attacker: s.goblin, hit: [], afterimages: [{ hero: s.hero, attacker: s.goblin }] }, s.combat, s.ctx);
        expect([s.foe.hp, s.goblin.hp]).toEqual([PLENTY, 0]);
        expect(s.combat.log).toHaveLength(written);
      });
    });

    test("an action it took whole hit nobody, so the answer stays ready", () => {
      mirrored({ effects: [AFTERIMAGE, ANSWER] }, (s) => {
        aimAtHero(s);
        s.leave();
        s.turn();
        expect(s.answers()).toBe(0);
      });
    });
  });

  test("an ally's blow is taken with that effect only, after the ally's own dodge", () => {
    for (const effects of [[AFTERIMAGE], [AFTERIMAGE, FOR_ALLIES]]) {
      mirrored({ effects }, (s) => {
        const ally = s.ctx.party.find((c) => c !== s.hero)!;
        const dodged: string[] = [];
        s.ctx.artifactNaturalDodge = (id) => dodged.push(id);
        const strike = () => applySkillEffects(blow({ undodgeable: false }), s.foe, [ally], s.combat, s.ctx, s.combat.log);
        s.leave();
        strike();
        const taken = effects.includes(FOR_ALLIES);
        expect(ally.hp === ally.maxHp).toBe(taken);
        expect(dodged).toEqual(taken ? [ally.id] : []);
        expect(logged(s, t("combat.afterimageStruck", { actor: s.foe.name, target: s.hero.name }))).toBe(taken ? 1 : 0);
        expect(s.left()).toBe(taken ? undefined : true);
      });
    }
    mirrored({ effects: [AFTERIMAGE, FOR_ALLIES] }, (s) => {
      const ally = s.ctx.party.find((c) => c !== s.hero)!;
      applyStatusEffectToActor(ally, STATUS_EFFECTS.find((status) => status.dodgePercent)!.id, 3, { log: [] });
      s.ctx.rng.chance = () => true;
      s.leave();
      applySkillEffects(blow({ undodgeable: false }), s.foe, [ally], s.combat, s.ctx, s.combat.log);
      expect(ally.hp).toBe(ally.maxHp);
      expect(s.left()).toBe(true);
    });
  });

  test("a blow at an ally rolls the chance for allies, one at the bearer the bearer's own", () => {
    mirrored({ effects: [AFTERIMAGE, FOR_ALLIES] }, (s) => {
      const ally = s.ctx.party.find((c) => c !== s.hero)!;
      s.force(false);
      s.leave();
      applySkillEffects(blow({ undodgeable: false }), s.foe, [ally], s.combat, s.ctx, s.combat.log);
      expect(s.rolls).toEqual([FOR_ALLIES.chance / 100]);
      applySkillEffects(blow({ undodgeable: false }), s.foe, [s.hero], s.combat, s.ctx, s.combat.log);
      expect(s.rolls).toEqual([FOR_ALLIES.chance / 100, AFTERIMAGE.chance / 100]);
    });
  });

  test("the chance for allies is required, and checked at load", () => {
    const load = (effect: object) => () => validateAbilities([{ id: "made", name: "Made", description: "", rarity: "common", effects: [AFTERIMAGE, effect as AbilityEffect], levels: Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => ({ effects: { "0": { chance: AFTERIMAGE.chance + i + 1 } } })) }]);
    expect(load(FOR_ALLIES)).not.toThrow();
    for (const chance of [undefined, "15"]) expect(load({ kind: "afterimageForAllies", chance })).toThrow("chance");
  });

  test("an area attack rolls once for each hero until it is struck", () => {
    mirrored({ effects: [AFTERIMAGE, FOR_ALLIES], target: "allEnemies" }, (s) => {
      s.force(false);
      s.leave();
      s.turn();
      expect(s.rolls).toHaveLength(s.ctx.party.length);
      s.force(true);
      s.turn();
      expect(s.rolls).toHaveLength(s.ctx.party.length + 1);
      expect(logged(s, t("combat.afterimageStruck", { actor: s.foe.name, target: s.hero.name }))).toBe(1);
    });
  });

  test("a fallen bearer's afterimage is gone", () => {
    mirrored({ effects: [AFTERIMAGE, REPEATS, FOR_ALLIES], target: "allEnemies" }, (s) => {
      s.leave();
      s.combat.abilityFight![s.hero.id]!.lastDamagingSkillId = s.hero.unlockedSkillIds[0]!;
      s.hero.hp = 0;
      s.hero.isAlive = false;
      s.turn();
      expect(s.rolls).toEqual([]);
      expect(s.foe.hp).toBe(PLENTY);
    });
  });
});

describe("a mid-fight save", () => {
  test("keeps the afterimage, and refuses a skill the hero's class does not have", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    game.currentSaveSlot = "slot1";
    const hero = game.state.party[1]!;
    const own = hero.unlockedSkillIds[0]!;
    game.state.combat.abilityFight = { [hero.id]: { damagingActions: 0, afterimage: true, lastDamagingSkillId: own } };
    expect(saveRun(game)).not.toBeNull();
    expect(gameFromSave(loadSave("slot1"), "slot1").state.combat!.abilityFight![hero.id]).toMatchObject({ afterimage: true, lastDamagingSkillId: own });
    game.state.combat.abilityFight[hero.id]!.lastDamagingSkillId = game.state.party[2]!.unlockedSkillIds[0]!;
    expect(isSaveStateValid(game.state)).toBe(false);
  });
});

describe("an enemy skill seen", () => {
  const STUDIED: AbilityEffect = { kind: "seenSkillMitigation", percent: 10 };
  const seen = (s: ReturnType<typeof build>) => s.combat.abilityFight?.[s.hero.id]?.seenSkills;

  test("is noted once the action is over, hits or none, and once only", () => {
    scene({ effects: [STUDIED], target: "self" }, (s) => {
      s.turn();
      s.turn();
      expect(seen(s)).toEqual(["fx-blow"]);
    });
  });

  test("a released telegraph is noted", () => {
    const skill = blow({ target: "allEnemies" });
    withFixture([skill], { actionWeights: { boss: {} }, roles: ["boss"], bossTelegraph: { skillId: skill.id, meterLength: 2 } }, () => {
      withAbility([STUDIED], (id) => {
        const s = build(id, "boss");
        s.foe.telegraphMeter = 2;
        s.turn();
        expect(seen(s)).toEqual([skill.id]);
      });
    });
  });

  test("a basic attack and a lost turn teach nothing", () => {
    scene({ effects: [STUDIED] }, (s) => {
      s.foe.skillCooldowns = { "fx-blow": 99 };
      s.turn();
      s.foe.skillCooldowns = {};
      applyStatusEffectToActor(s.foe, STATUS_EFFECTS.find((status) => status.stuns)!.id, 3, { log: [] });
      s.turn();
      expect(seen(s)).toBeUndefined();
    });
  });
});
