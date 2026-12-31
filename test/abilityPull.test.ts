import { describe, expect, test } from "bun:test";
import { formatAbilityEffect, getAbilityAtLevel } from "../src/data/abilities";
import { getStatusEffect, statusDisplayName } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { ITEMS } from "../src/data/items";
import { queueItemAction } from "../src/engine/combatQueue";
import { pullEnemies } from "../src/engine/abilityPull";
import { resolveRound, startCombat } from "../src/engine/combat";
import { Game } from "../src/engine/game";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import { isSaveStateValid } from "../src/engine/save";
import type { AbilityEffect, Character, Monster, SkillDefinition } from "../src/types";
import { sk, spawnInto, withoutDamageRolls } from "./helpers";
import { arena, type Arena } from "./epicArena";

withoutDamageRolls();

const DRAG: AbilityEffect = { kind: "drag", percent: 40, statusEffectId: "dragged-in" };
const HELD: AbilityEffect = { kind: "dragMitigation", percent: 25 };
const MORE: AbilityEffect = { kind: "dragMore", count: 1, percent: 100 };
const BEARS: AbilityEffect = { kind: "bearStatuses" };
const PER_HARM: AbilityEffect = { kind: "dragPerHarm", percent: 50 };

const strike = (over: object = {}) => sk("made-strike", { alwaysHits: true, effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }], ...over }) as SkillDefinition;
const curse = (statusEffectId: string, over: object = {}) => sk("made-curse", { alwaysHits: true, effects: [{ kind: "applyStatusEffect", statusEffectId, durationTurns: 3 }], ...over }) as SkillDefinition;

const pulled = (effects: AbilityEffect[], body: (f: Arena) => void, skill: SkillDefinition = strike()) => arena(effects, skill, (f) => {
  for (const c of f.ctx.party) c.hp = c.maxHp = 100_000;
  body(f);
});

const logged = (f: Arena) => f.combat.log.map((entry) => entry.text);
const name = (f: Arena) => f.combat.log.find((entry) => entry.text.includes(" drags in "))!.text.split(" drags in ")[0]!;
const drags = (f: Arena, enemy: Monster) => logged(f).filter((line) => line.endsWith(` drags in ${enemy.name}.`)).length;
const has = (actor: { activeStatusEffects: { statusEffectId: string }[] }, id: string) => actor.activeStatusEffects.some((s) => s.statusEffectId === id);
const lost = (enemy: Monster) => enemy.maxHp - enemy.hp;
const pulledOf = (f: Arena) => f.combat.abilityFight?.[f.hero.id]?.dragged ?? {};

/** Runs a round and reports the enemies it pulled. */
const roundPulls = (f: Arena, enemies: Monster[]) => {
  const round = f.combat.roundNumber;
  f.round(f.ally);
  return enemies.filter((enemy) => pulledOf(f)[enemy.id] === round);
};

describe("the pull", () => {
  test("goes round the enemies and never takes one twice in a row", () => {
    pulled([DRAG], (f) => {
      const enemies = [f.foe, f.another(), f.another()];
      for (const enemy of enemies) enemy.hp = enemy.maxHp = 1_000_000;
      const order = [1, 2, 3, 4].map(() => roundPulls(f, enemies)[0]!);
      expect(order).toEqual([enemies[0], enemies[1], enemies[2], enemies[0]] as Monster[]);
    });
  });

  test("takes a lone enemy every other round", () => {
    pulled([DRAG], (f) => {
      expect([1, 2, 3, 4].map(() => roundPulls(f, [f.foe]).length)).toEqual([1, 0, 1, 0]);
    });
  });

  test("strikes with the bearer's higher offense and says so", () => {
    pulled([DRAG], (f) => {
      f.round(f.ally);
      expect(lost(f.foe)).toBe(80);
      expect(logged(f)).toContain(t("combat.drags", { source: name(f), target: f.foe.name }));
    });
  });

  test("at +3 takes two, and a lone one twice as hard", () => {
    pulled([DRAG, MORE], (f) => {
      f.round(f.ally);
      expect(lost(f.foe)).toBe(160);
    });
    pulled([DRAG, MORE], (f) => {
      const enemies = [f.foe, f.another(), f.another()];
      for (const enemy of enemies) enemy.hp = enemy.maxHp = 1_000_000;
      expect(roundPulls(f, enemies)).toEqual([enemies[0], enemies[1]] as Monster[]);
      expect(lost(f.foe)).toBe(80);
    });
  });

  test("grows with each harmful status on the bearer, once each", () => {
    pulled([DRAG, PER_HARM], (f) => {
      applyStatusEffectToActor(f.hero, "poisoned", 3, { log: [] });
      applyStatusEffectToActor(f.hero, "poisoned", 3, { log: [] });
      applyStatusEffectToActor(f.hero, "weakened", 3, { log: [] });
      applyStatusEffectToActor(f.hero, "regeneration", 3, { log: [] });
      f.hero.attack = 200;
      f.round(f.ally);
      expect(lost(f.foe)).toBe(160);
    });
  });

  test("passes over an enemy that cannot be targeted, and leaves no mark when it finds nobody", () => {
    pulled([DRAG], (f) => {
      applyStatusEffectToActor(f.foe, "airborne", 3, { log: [] });
      f.round(f.ally);
      expect(lost(f.foe)).toBe(0);
      expect(pulledOf(f)).toEqual({});
    });
  });

  test("that fells the last enemy ends the fight once, with unused items given back", () => {
    pulled([DRAG], (f) => {
      const item = ITEMS.find((i) => i.target === "self")!.id;
      f.ctx.inventory[item] = 1;
      f.combat.queuedActions = [];
      expect(queueItemAction(f.combat, { kind: "character", id: f.ally.id }, item, [{ kind: "character", id: f.ally.id }], f.ctx)).toBeNull();
      expect(f.ctx.inventory[item]).toBe(0);
      f.foe.hp = 1;
      resolveRound(f.combat, f.ctx, 1);
      expect([f.combat.phase, f.combat.outcome]).toEqual(["over", "victory"]);
      expect(logged(f).filter((line) => line === t("combat.roomCleared"))).toHaveLength(1);
      expect(f.ctx.inventory[item]).toBe(1);
    });
  });
});

describe("a pulled enemy", () => {
  test("aims at the bearer this round only", () => {
    pulled([DRAG], (f) => {
      f.round(f.ally);
      expect([f.hero.maxHp - f.hero.hp, f.ally.maxHp - f.ally.hp]).toEqual([100, 0]);
      expect(has(f.foe, "dragged-in")).toBe(false);
      f.round(f.ally);
      expect(f.ally.maxHp - f.ally.hp).toBe(100);
    });
  });

  test("aims only the first target of a skill with several, and an area attack as before", () => {
    pulled([DRAG], (f) => {
      f.round(f.ally);
      expect([f.hero.maxHp - f.hero.hp, f.ally.maxHp - f.ally.hp, f.other.maxHp - f.other.hp]).toEqual([100, 100, 0]);
    }, strike({ targetCount: { min: 2, max: 2 } }));
    pulled([DRAG], (f) => {
      f.round(f.ally);
      expect(f.ctx.party.map((c) => c.maxHp - c.hp)).toEqual([100, 100, 100]);
    }, strike({ target: "allEnemies" }));
  });

  test("answers Provoked first, and a guardian still steps in", () => {
    pulled([DRAG], (f) => {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "dragged-in", durationTurns: 1 }, f.hero, f.foe, { log: [] });
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "provoked", durationTurns: 3 }, f.ally, f.foe, { log: [] });
      f.enemyActs(f.other);
      expect([f.hero.maxHp - f.hero.hp, f.ally.maxHp - f.ally.hp]).toEqual([0, 100]);
    });
    pulled([DRAG], (f) => {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "interposed", durationTurns: 3 }, f.other, f.hero, { log: [] });
      f.round(f.ally);
      expect([f.hero.maxHp - f.hero.hp, f.ally.maxHp - f.ally.hp]).toEqual([0, 0]);
      expect(f.other.hp).toBeLessThan(f.other.maxHp);
    });
  });

  test("chooses as usual for a telegraphed attack and in a duel", () => {
    pulled([DRAG], (f) => {
      f.round(f.ally);
      expect(f.hero.hp).toBe(f.hero.maxHp);
    }, strike({ telegraph: true }));
    pulled([DRAG], (f) => {
      applyStatusEffectToActor(f.foe, "duel", 3, { log: [] });
      f.round(f.ally);
      expect(f.hero.hp).toBe(f.hero.maxHp);
    });
  });

  test("deals less to the bearer alone, under the mitigation cap", () => {
    const after = (effects: AbilityEffect[], skill: SkillDefinition) => {
      let taken: number[] = [];
      pulled(effects, (f) => {
        pullEnemies(f.combat, f.ctx);
        f.struck();
        taken = f.ctx.party.map((c) => c.maxHp - c.hp);
      }, skill);
      return taken;
    };
    expect(after([DRAG, HELD], strike())).toEqual([75, 0, 0]);
    expect(after([DRAG, HELD], strike({ target: "allEnemies" }))).toEqual([75, 100, 100]);
    expect(after([DRAG, { kind: "dragMitigation", percent: 99 }], strike())[0]).toBeGreaterThan(1);
  });

  test("deals less to the bearer only for its own blow, when an ally strikes first", () => {
    pulled([DRAG, HELD], (f) => {
      const escort = f.another();
      escort.attack = 400;
      const open = f.struck();
      const escorts = open - 100;
      expect(escorts).toBeGreaterThan(0);
      const pull = (enemy: Monster) => (((f.combat.abilityFight ??= {})[f.hero.id] ??= { damagingActions: 0 }).dragged = { [enemy.id]: f.combat.roundNumber });
      pull(f.foe);
      expect(f.struck()).toBe(escorts + 75);
      pull(escort);
      expect(f.struck()).toBe(Math.round(escorts * 0.75) + 100);
    }, strike({ alliesStrikeFirst: { offenseMultiplierPercent: 100 } }));
  });

  test("is freed by the bearer's fall", () => {
    pulled([DRAG], (f) => {
      applyStatusEffectToActor(f.foe, "stunned", 1, { log: [] });
      f.round(f.ally);
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "dragged-in", durationTurns: 1 }, f.hero, f.foe, { log: [] });
      f.hero.hp = 0;
      f.hero.isAlive = false;
      f.enemyActs(f.ally);
      expect(f.ally.maxHp - f.ally.hp).toBe(100);
    });
  });
});

describe("a status meant for an ally", () => {
  test("lands on the bearer", () => {
    pulled([DRAG, BEARS], (f) => {
      f.enemyActs(f.ally);
      expect([has(f.hero, "weakened"), has(f.ally, "weakened")]).toEqual([true, false]);
      expect(logged(f)).toContain(t("combat.takesStatus", { actor: f.hero.name, status: statusDisplayName(getStatusEffect("weakened")), target: f.ally.name }));
    }, curse("weakened"));
  });

  test("meets the bearer's own resistance", () => {
    pulled([DRAG, BEARS, { kind: "debuffResist", percent: 100 }], (f) => {
      f.enemyActs(f.ally);
      expect([has(f.hero, "weakened"), has(f.ally, "weakened")]).toEqual([false, false]);
    }, curse("weakened"));
  });

  test("is taken once from one action, however many it was meant for", () => {
    pulled([DRAG, BEARS], (f) => {
      f.enemyActs(f.ally);
      expect(f.ctx.party.map((c) => has(c, "poisoned"))).toEqual([true, false, false]);
      expect(f.hero.activeStatusEffects.find((s) => s.statusEffectId === "poisoned")!.stacks ?? 1).toBe(1);
      expect(logged(f).filter((line) => line.startsWith(`${f.hero.name} takes `))).toHaveLength(0);
    }, curse("poisoned", { target: "allEnemies" }));
  });

  test("follows the bearer's role when the status depends on it", () => {
    const statusByTargetRole = { attack: "weakened", magic: "silenced", guard: "blinded" };
    pulled([DRAG, BEARS], (f) => {
      f.enemyActs(f.ally);
      expect([has(f.hero, "blinded"), has(f.hero, "silenced")]).toEqual([true, false]);
      expect(f.ally.activeStatusEffects).toEqual([]);
    }, sk("made-verdict", { alwaysHits: true, effects: [{ kind: "applyStatusEffect", statusByTargetRole, durationTurns: 3 }] }) as SkillDefinition);
  });

  test("that needs another on its target asks the hero aimed at, not the bearer", () => {
    const opened = sk("made-opening", { alwaysHits: true, effects: [{ kind: "applyStatusEffect", statusEffectId: "weakened", durationTurns: 3, requiresTargetStatusId: "bleeding" }] }) as SkillDefinition;
    pulled([DRAG, BEARS], (f) => {
      applyStatusEffectToActor(f.ally, "bleeding", 9, { log: [] });
      f.enemyActs(f.ally);
      expect(has(f.hero, "weakened")).toBe(true);
    }, opened);
    pulled([DRAG, BEARS], (f) => {
      applyStatusEffectToActor(f.hero, "bleeding", 9, { log: [] });
      f.enemyActs(f.ally);
      expect([has(f.hero, "weakened"), has(f.ally, "weakened")]).toEqual([false, false]);
    }, opened);
  });

  test("moves when the effect names its own targets", () => {
    pulled([DRAG, BEARS], (f) => {
      f.enemyActs(f.ally);
      expect(f.ctx.party.map((c) => has(c, "weakened"))).toEqual([true, false, false]);
    }, sk("made-wail", { target: "self", alwaysHits: true, effects: [{ kind: "applyStatusEffect", statusEffectId: "weakened", durationTurns: 3, target: "allEnemies" }] }) as SkillDefinition);
  });

  test("stays put when the bearer has fallen or cannot be targeted", () => {
    const down = (hero: Character) => {
      hero.hp = 0;
      hero.isAlive = false;
    };
    const aloft = (hero: Character) => applyStatusEffectToActor(hero, "airborne", 9, { log: [] });
    for (const leave of [down, aloft]) {
      pulled([DRAG, BEARS], (f) => {
        leave(f.hero);
        f.enemyActs(f.ally);
        expect([has(f.hero, "weakened"), has(f.ally, "weakened")]).toEqual([false, true]);
      }, curse("weakened"));
    }
  });

  test("stays put when it is the duel's mark or comes with a telegraph", () => {
    for (const skill of [curse("challenged"), curse("weakened", { telegraph: true })]) {
      pulled([DRAG, BEARS], (f) => {
        f.enemyActs(f.ally);
        expect(f.hero.activeStatusEffects).toEqual([]);
        expect(f.ally.activeStatusEffects).toHaveLength(1);
      }, skill);
    }
  });
});

describe("Lodestone's record", () => {
  test("says what it does at +0, +3 and +5", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("lodestone", level));
    const drag = getAbilityAtLevel("lodestone", 0).effects;
    const [boost, pull, held] = drag as [Extract<AbilityEffect, { kind: "statBoost" }>, Extract<AbilityEffect, { kind: "drag" }>, Extract<AbilityEffect, { kind: "dragMitigation" }>];
    expect(at(0)).toBe(`+${boost.amount} aggro. Each round pulls in an enemy, never the same one twice in a row: it takes ${pull.percent}% of your higher offense, aims single-target actions at you this round, and deals ${held.percent}% less direct damage to you.`);
    expect(at(3)).toContain(" It pulls in 1 more enemy. A lone one takes 100% more damage from the pull.");
    expect(at(5).endsWith(" Harmful statuses enemies aim at allies come to you. Each harmful status on you makes the pull 15% stronger.")).toBe(true);
  });
});

describe("saved pulls", () => {
  test("load only on enemies of the fight", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    const hero = game.state.party[0]!;
    hero.equippedAbilityId = "lodestone";
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const state = (((game.state.combat.abilityFight ??= {})[hero.id]) ??= { damagingActions: 0 });
    state.dragged = { [foe.id]: 1 };
    expect(isSaveStateValid(game.state)).toBe(true);
    state.dragged = { nobody: 1 };
    expect(isSaveStateValid(game.state)).toBe(false);
    state.dragged = { [foe.id]: 0 };
    expect(isSaveStateValid(game.state)).toBe(false);
  });
});
