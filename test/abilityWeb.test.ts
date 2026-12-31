import { describe, expect, test } from "bun:test";
import { formatAbilityEffect, getAbility, getAbilityAtLevel } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { getClass } from "../src/data/classes";
import { getArchetype, getBossTelegraph, spawnMonster } from "../src/data/monsters";
import { ITEMS } from "../src/data/items";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { threadsOn } from "../src/engine/abilityWeb";
import { webExposurePercent } from "../src/engine/damageMath";
import { spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { queueItemAction } from "../src/engine/combatQueue";
import { snapshotCombatants } from "../src/engine/combatRefs";
import { runCharacterTurn, runSummonTurn } from "../src/engine/combatTurns";
import { Game } from "../src/engine/game";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { isSaveStateValid } from "../src/engine/save";
import type { AbilityEffect, Character, Monster, SkillDefinition } from "../src/types";
import { sk, spawnInto, withoutDamageRolls } from "./helpers";
import { arena, HAMMER, type Arena } from "./epicArena";

withoutDamageRolls();

const WEB: AbilityEffect = { kind: "web", count: 3, percent: 50, statusEffectId: "bound", durationTurns: 1, guardStatusEffectId: "tangled", guardDurationTurns: 2 };
const ALLIES: AbilityEffect = { kind: "webFromAllies" };
const EXPOSED: AbilityEffect = { kind: "webExposure", percent: 20 };

const hit = (id: string, over: object = {}) => sk(id, { slot: 1, mpCost: 0, alwaysHits: true, effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }], ...over }) as SkillDefinition;
const TRIPLE = hit("made-triple", { effects: Array.from({ length: 3 }, () => ({ kind: "damage", amount: 10, offenseMultiplierPercent: 0 })) });
const SWEEP = hit("made-sweep", { target: "allEnemies" });
const HEX = hit("made-hex", { effects: [{ kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns: 2 }] });
const blind = { id: "made-blind", name: "Made Blind", description: "x", perTurnEffects: [], accuracyPenaltyPercent: 100 };

const webbed = (effects: AbilityEffect[], body: (f: Arena) => void) => arena(effects, HAMMER(1), (f) => {
  const list = getClass(f.hero.classId).skills;
  const made = [TRIPLE, SWEEP, HEX];
  list.push(...made);
  f.hero.unlockedSkillIds.push(...made.map((skill) => skill.id));
  STATUS_EFFECTS.push(blind);
  try {
    body(f);
  } finally {
    list.splice(list.indexOf(TRIPLE), made.length);
    STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(blind), 1);
  }
});

const threads = (f: Arena, enemy: Monster = f.foe) => threadsOn(enemy, f.ctx.party, f.combat);
const has = (enemy: Monster, id: string) => enemy.activeStatusEffects.some((status) => status.statusEffectId === id);
const logged = (f: Arena) => f.combat.log.map((entry) => entry.text);
const closes = (f: Arena, enemy: Monster = f.foe) => t("combat.webCloses", { actor: f.hero.name, target: enemy.name });
const close = (f: Arena) => {
  for (let i = 0; i < 3; i++) f.act();
};
const stunSkips = (f: Arena) => t("combat.stunnedSkipTurn", { actor: f.foe.name });

describe("Threads", () => {
  test("one action leaves one on each enemy hit, however many hits", () => {
    webbed([WEB], (f) => {
      const second = f.another();
      f.act(TRIPLE.id);
      expect([threads(f)!.held, threads(f, second)!.held]).toEqual([1, 0]);
      f.act(SWEEP.id, [f.foe, second]);
      expect([threads(f)!.held, threads(f, second)!.held]).toEqual([2, 1]);
    });
  });

  test("a miss, a status alone and an item leave none", () => {
    webbed([WEB], (f) => {
      f.act(HEX.id);
      applyStatusEffectToActor(f.hero, blind.id, 1, { log: [] });
      f.act();
      f.hero.activeStatusEffects = [];
      const item = ITEMS[0]!.id;
      f.ctx.inventory[item] = 1;
      f.combat.queuedActions = [];
      expect(queueItemAction(f.combat, { kind: "character", id: f.hero.id }, item, [{ kind: "character", id: f.hero.id }], f.ctx)).toBeNull();
      runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
      expect(threads(f)!.held).toBe(0);
    });
  });

  test("the third closes the web: a hit, one lost turn, and one more needed next time", () => {
    webbed([WEB], (f) => {
      f.act();
      f.act();
      const before = f.foe.hp;
      f.act(HEX.id);
      expect(f.foe.hp).toBe(before);
      f.act();
      expect(logged(f)).toContain(closes(f));
      expect(before - f.foe.hp).toBeGreaterThan(100);
      expect(threads(f)).toEqual({ held: 0, needed: 4 });
      f.round();
      expect(logged(f).filter((line) => line === stunSkips(f))).toHaveLength(1);
      expect(has(f.foe, "bound")).toBe(false);
      f.round();
      expect(logged(f).filter((line) => line === stunSkips(f))).toHaveLength(1);
    });
  });

  test("costs the next turn also to an enemy that has acted this round", () => {
    webbed([WEB], (f) => {
      f.foe.speed = 10_000;
      f.act();
      f.act();
      f.enemyActs();
      f.act();
      f.combat.log.length = 0;
      f.round();
      expect(logged(f)).toContain(stunSkips(f));
    });
  });

  test("a bound enemy gathers nothing until it is free", () => {
    webbed([WEB], (f) => {
      close(f);
      f.act();
      expect(threads(f)!.held).toBe(0);
      f.round();
      f.act();
      expect(threads(f)!.held).toBe(1);
    });
  });

  test.each(["elite", "boss"] as const)("an %s keeps its turn: Tangled, weaker, and last in the next round", (tier) => {
    webbed([WEB], (f) => {
      f.foe.tier = tier;
      f.foe.speed = 10_000;
      const open = f.struck();
      f.hero.hp = f.hero.maxHp;
      close(f);
      expect(has(f.foe, "tangled")).toBe(true);
      expect(has(f.foe, "bound")).toBe(false);
      f.round();
      expect(f.combat.turnQueue.at(-1)).toEqual({ kind: "monster", id: f.foe.id });
      f.combat.log.length = 0;
      expect(f.struck()).toBeLessThan(open);
      expect(logged(f)).not.toContain(stunSkips(f));
    });
  });

  test("a Boss about to release its telegraph keeps its place", () => {
    webbed([WEB], (f) => {
      const dragon = spawnMonster("dragon", 1, { tier: "boss" });
      f.ctx.monsters.push(dragon);
      dragon.speed = 10_000;
      dragon.hp = dragon.maxHp = 1_000_000;
      f.combat.combatants.push({ ref: { kind: "monster", id: dragon.id }, speed: dragon.speed });
      applyStatusEffectToActor(dragon, "tangled", 5, { log: [] });
      const { meterLength } = getBossTelegraph(getArchetype("dragon"), 0)!;
      dragon.telegraphMeter = meterLength - 1;
      f.round();
      expect(f.combat.turnQueue[0]).toEqual({ kind: "monster", id: dragon.id });
      dragon.telegraphMeter = meterLength - 2;
      f.round();
      expect(f.combat.turnQueue.at(-1)).toEqual({ kind: "monster", id: dragon.id });
    });
  });
});

describe("Threads from allies", () => {
  test("the first other hero to hit each enemy in a round adds one", () => {
    webbed([WEB, ALLIES], (f) => {
      f.turn(f.ally);
      expect(threads(f)!.held).toBe(1);
      f.turn(f.other);
      f.turn(f.ally);
      expect(threads(f)!.held).toBe(1);
      f.combat.roundNumber += 1;
      f.turn(f.other);
      expect(threads(f)!.held).toBe(2);
    });
  });

  test("none without what lets them, and none from a summon", () => {
    webbed([WEB], (f) => {
      f.turn(f.ally);
      expect(threads(f)!.held).toBe(0);
    });
    webbed([WEB, ALLIES], (f) => {
      spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, f.ally, f.combat, f.ctx, [], { fromPassive: true });
      const summon = f.ctx.summons.at(-1)!;
      const before = f.foe.hp;
      runSummonTurn({ kind: "summon", id: summon.id }, f.combat, f.ctx);
      expect(f.foe.hp).toBeLessThan(before);
      expect(threads(f)!.held).toBe(0);
    });
  });
});

describe("a bound or Tangled enemy", () => {
  const dealt = (f: Arena, who: Character) => {
    const before = f.foe.hp;
    f.turn(who);
    return before - f.foe.hp;
  };

  test.each(["bound", "tangled"])("when %s takes more from everyone, under the shared cap", (status) => {
    webbed([WEB, EXPOSED], (f) => {
      const plain = dealt(f, f.other);
      applyStatusEffectToActor(f.foe, status, 5, { log: [] });
      expect(dealt(f, f.other)).toBe(Math.round(plain * 1.2));
    });
    webbed([WEB, { kind: "webExposure", percent: 1_000 }], (f) => {
      const plain = dealt(f, f.other);
      applyStatusEffectToActor(f.foe, status, 5, { log: [] });
      expect(dealt(f, f.other)).toBe(Math.round(plain * (1 + BALANCE.artifacts.damageBonusCapPercent / 100)));
    });
  });

  test("not once the bearer has fallen", () => {
    webbed([WEB, EXPOSED], (f) => {
      applyStatusEffectToActor(f.foe, "bound", 5, { log: [] });
      f.hero.hp = 0;
      f.hero.isAlive = false;
      expect(webExposurePercent(f.foe, f.ctx.party)).toBe(0);
    });
  });
});

describe("showing Threads", () => {
  test("a snapshot carries what each enemy holds", () => {
    webbed([WEB], (f) => {
      const shown = () => snapshotCombatants(f.combat, f.ctx).find((s) => s.id === f.foe.id)!.threads;
      expect(shown()).toBeUndefined();
      f.act();
      expect(shown()).toEqual({ held: 1, needed: 3 });
    });
  });

  test("says what it does at +0, +3 and +5", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("patient-web", level));
    const percent = (getAbilityAtLevel("patient-web", 0).effects[0] as Extract<AbilityEffect, { kind: "web" }>).percent;
    expect(at(0)).toBe(`Your damaging actions leave 1 Thread on each enemy they hit. At 3 the web closes: the enemy takes ${percent}% of your higher offense and loses its next turn. An Elite or Boss is left Tangled instead. Each time, that enemy needs 1 more.`);
    expect(at(3).endsWith(" The first ally to hit an enemy each round leaves a Thread too.")).toBe(true);
    expect(at(5).endsWith(" A bound or Tangled enemy takes 25% more direct damage from everyone.")).toBe(true);
    expect(getAbility("patient-web").archetypeIds).toEqual(["giant-spider"]);
  });
});

describe("saved Threads", () => {
  test("load only on an enemy of the fight, fewer than it takes to close", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const hero = game.state.party[1]!;
    hero.equippedAbilityId = "patient-web";
    const loads = (id: string, entry: { held: number; closed: number; allyRound?: number }) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, threads: { [id]: entry } } };
      return isSaveStateValid(game.state);
    };
    expect(loads(foe.id, { held: 2, closed: 0, allyRound: 1 })).toBe(true);
    expect(loads(foe.id, { held: 3, closed: 1 })).toBe(true);
    expect(loads(foe.id, { held: 3, closed: 0 })).toBe(false);
    expect(loads("nobody", { held: 0, closed: 0 })).toBe(false);
  });
});
