import { describe, expect, test } from "bun:test";
import { formatAbilityEffect, getAbility, getAbilityAtLevel, unlockEffects } from "../src/data/abilities";
import { getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { forgetFalls, watchFalls } from "../src/engine/abilitySaves";
import { Game } from "../src/engine/game";
import { applyReflectedDamage, applyStatusEffectToActor } from "../src/engine/resolver";
import { isSaveStateValid } from "../src/engine/save";
import { startCombat } from "../src/engine/combat";
import type { AbilityEffect, SkillDefinition } from "../src/types";
import { sk, spawnInto, withoutDamageRolls } from "./helpers";
import { arena, HAMMER, PLENTY, type Arena } from "./epicArena";

withoutDamageRolls();

const SOULS: AbilityEffect[] = [
  { kind: "counter", counter: "souls", on: "heroStruck", amount: 1, limit: 12 },
  { kind: "counterBlast", counter: "souls", percent: 10, reach: "all", spends: 5, animation: null },
  { kind: "blastHeal", percent: 25 },
];
const SHARE: AbilityEffect = { kind: "blastHealShare", percent: 50 };
const SAVE: AbilityEffect = { kind: "counterSave", counter: "souls", amount: 5, step: 3 };

const revival = () => STATUS_EFFECTS.find((s) => s.reviveHpPercent)!;

describe("Souls", () => {
  test("each hero gathers one Soul a round, the bearer included", () => {
    arena(SOULS, HAMMER(1), (f) => {
      f.turn(f.hero);
      expect(f.held("souls")).toBe(1);
      f.turn(f.hero);
      expect(f.held("souls")).toBe(1);
      const second = f.another();
      f.turn(f.ally);
      f.turn(f.ally, f.basic(f.ally), [second]);
      expect(f.held("souls")).toBe(2);
      f.combat.roundNumber += 1;
      f.turn(f.ally);
      expect(f.held("souls")).toBe(3);
    });
  });

  test("a miss gathers none", () => {
    arena(SOULS, HAMMER(1), (f) => {
      const blind = { id: "made-blind", name: "Made Blind", description: "x", perTurnEffects: [], accuracyPenaltyPercent: 100 };
      STATUS_EFFECTS.push(blind);
      try {
        applyStatusEffectToActor(f.ally, blind.id, 3, { log: [] });
        f.turn(f.ally);
        expect(f.held("souls")).toBe(0);
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(blind), 1);
      }
    });
  });

  test("a basic attack spends five and keeps the rest, and with four it is a plain attack", () => {
    arena(SOULS, HAMMER(1), (f) => {
      const second = f.another();
      f.hold("souls", 4);
      f.act();
      expect(second.hp).toBe(PLENTY);
      f.combat.roundNumber += 1;
      f.hold("souls", 7);
      f.act();
      expect(PLENTY - second.hp).toBe((200 * 5 * 10) / 100);
      // Two were kept, and the attack then gathers its own.
      expect(f.held("souls")).toBe(3);
      expect(f.combat.log.map((entry) => entry.text)).toContain(t("combat.blast.souls", { actor: f.hero.name, points: 5 }));
    });
  });

  test("what a shield absorbs heals nobody", () => {
    arena(SOULS, HAMMER(1), (f) => {
      const second = f.another();
      second.activeStatusEffects.push({ statusEffectId: STATUS_EFFECTS.find((s) => s.shield)!.id, turnsRemaining: 3, shieldRemaining: 1_000 });
      f.hero.hp = 100;
      f.hold("souls", 5);
      f.act();
      expect(second.hp).toBe(PLENTY);
      expect(f.hero.hp).toBe(100 + Math.round((100 * 25) / 100));
    });
  });

  test("the heal is a share of the HP taken, overkill left out, and allies get their part", () => {
    arena([...SOULS, SHARE], HAMMER(1), (f) => {
      const second = f.another();
      second.hp = 30;
      for (const c of [f.hero, f.ally, f.other]) c.hp = 100;
      f.hold("souls", 5);
      f.act();
      // 100 off the foe and the 30 the other had left.
      const healed = Math.round((130 * 25) / 100);
      expect([f.hero.hp, f.ally.hp, f.other.hp]).toEqual([100 + healed, 100 + Math.round(healed / 2), 100 + Math.round(healed / 2)]);
    });
  });
});

const saving = (body: (f: Arena) => void, skill: SkillDefinition = HAMMER(1)) => arena([...SOULS, SAVE], skill, (f) => {
  f.hold("souls", 10);
  f.ally.hp = 50;
  body(f);
});

const watched = (f: Arena, hit: () => void) => {
  watchFalls(f.ctx.party, f.combat);
  try {
    hit();
  } finally {
    forgetFalls(f.ctx.party);
  }
};

describe("a save", () => {
  test("holds an ally at 1 HP through a blow", () => {
    saving((f) => {
      f.round(f.ally);
      expect([f.ally.hp, f.ally.isAlive, f.held("souls")]).toEqual([1, true, 5]);
      expect(f.combat.log.map((entry) => entry.text)).toContain(t("combat.save.souls", { actor: f.hero.name, target: f.ally.name }));
    });
  });

  test("through a reflected blow", () => {
    saving((f) => {
      watched(f, () => applyReflectedDamage(f.foe, f.ally, 500, 100, { log: f.combat.log }, "combat.statusReflectDamage"));
      expect([f.ally.hp, f.ally.isAlive, f.held("souls")]).toEqual([1, true, 5]);
    });
  });

  test("through a tick of damage over time", () => {
    saving((f) => {
      f.ally.hp = 1;
      applyStatusEffectToActor(f.ally, "burning", 1, { log: [] });
      applyStatusEffectToActor(f.foe, "stunned", 1, { log: [] });
      f.round(f.ally);
      expect([f.ally.hp, f.ally.isAlive, f.held("souls")]).toEqual([1, true, 5]);
    });
  });

  test("an attack of three hits costs one save, and the next one asks more", () => {
    saving((f) => {
      f.round(f.ally);
      expect([f.ally.hp, f.held("souls")]).toEqual([1, 5]);
      f.hold("souls", 10);
      f.round(f.ally);
      expect([f.ally.hp, f.held("souls")]).toEqual([1, 2]);
      expect(f.combat.abilityFight![f.hero.id]!.saves).toBe(2);
    }, HAMMER(3));
  });

  const CHEAP: AbilityEffect = { kind: "counterSave", counter: "souls", amount: 3, step: 1 };
  const twice = (body: (f: Arena) => void) => arena([...SOULS, CHEAP], HAMMER(1), (f) => {
    f.hold("souls", 10);
    f.ally.hp = 1;
    body(f);
  });

  test("lets the next enemy of the same round fell the ally again", () => {
    twice((f) => {
      f.another();
      f.round(f.ally);
      expect([f.ally.hp, f.held("souls")]).toEqual([1, 3]);
    });
  });

  test("on a tick lets an enemy of that round fell the ally again", () => {
    twice((f) => {
      applyStatusEffectToActor(f.ally, "burning", 1, { log: [] });
      f.round(f.ally);
      expect([f.ally.hp, f.held("souls")]).toEqual([1, 3]);
    });
  });

  test("not for the bearer", () => {
    saving((f) => {
      f.hero.hp = 50;
      f.round(f.hero);
      expect([f.hero.isAlive, f.held("souls")]).toEqual([false, 10]);
    });
  });

  test("not for a starving hero", () => {
    saving((f) => {
      f.ally.hp = 1;
      applyStatusEffectToActor(f.foe, "stunned", 1, { log: [] });
      f.round(f.ally, 0);
      expect([f.ally.isAlive, f.held("souls")]).toEqual([false, 10]);
    });
  });

  test("a revival status goes first and leaves the Souls", () => {
    saving((f) => {
      applyStatusEffectToActor(f.ally, revival().id, 3, { log: [] });
      f.round(f.ally);
      expect(f.ally.isAlive).toBe(true);
      expect(f.ally.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId).reviveHpPercent)).not.toContain(revival().reviveHpPercent);
      expect(f.held("souls")).toBe(10);
    });
  });

  test("too few Souls save nobody", () => {
    saving((f) => {
      f.hold("souls", 4);
      f.round(f.ally);
      expect([f.ally.isAlive, f.held("souls")]).toEqual([false, 4]);
    });
  });

  test("of two who would fall, the first is saved", () => {
    saving((f) => {
      f.hold("souls", 8);
      f.other.hp = 50;
      f.round(f.ally);
      expect([f.ally.isAlive, f.other.isAlive, f.held("souls")]).toEqual([true, false, 3]);
    }, HAMMER(1, { target: "allEnemies" }));
  });

  test("nobody is caught outside a round", () => {
    saving((f) => {
      f.enemyActs(f.ally);
      expect([f.ally.isAlive || f.ally.hp > 0, f.held("souls")]).toEqual([false, 10]);
    });
  });
});

describe("a save that was made", () => {
  test("loads only with a whole count of saves", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const hero = game.state.party[3]!;
    const state = (saves: number, heroIds: string[] = [hero.id]) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, saves, struckBy: { round: 1, heroIds } } };
      return isSaveStateValid(game.state);
    };
    expect(state(1)).toBe(true);
    expect(state(-1)).toBe(false);
    expect(state(1.5)).toBe(false);
    expect(state(1, ["nobody"])).toBe(false);
  });
});

describe("Reaper's Instinct", () => {
  test("reads as written", () => {
    const effect = <K extends AbilityEffect["kind"]>(level: number, kind: K) => getAbilityAtLevel("reapers-instinct", level).effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: K }>;
    const added = (level: 3 | 5) => formatAbilityEffect({ ...getAbility("reapers-instinct"), effects: unlockEffects("reapers-instinct", level) });
    const blast = effect(0, "counterBlast");
    expect(formatAbilityEffect(getAbility("reapers-instinct"))).toBe(
      `Each hero who hits an enemy gathers you 1 Soul per round, up to ${effect(0, "counter").limit}. A basic attack that lands spends ${blast.spends}: every enemy takes ${blast.percent * blast.spends!}% of your higher offense, and you recover ${effect(0, "blastHeal").percent}% of the damage.`,
    );
    expect(added(3)).toBe(`Every ally recovers ${effect(3, "blastHealShare").percent}% of what you do.`);
    expect(added(5)).toBe(`An ally who would fall stays at 1 HP for ${effect(5, "counterSave").amount} Souls. Each save in a fight costs ${effect(5, "counterSave").step} more.`);
  });
});
