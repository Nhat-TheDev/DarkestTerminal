import { describe, expect, test } from "bun:test";
import { formatAbilityEffect, getAbility, getAbilityAtLevel, unlockEffects } from "../src/data/abilities";
import { getClass } from "../src/data/classes";
import { ITEMS } from "../src/data/items";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { shownCounter } from "../src/engine/abilityCounters";
import { waitingOrder } from "../src/engine/abilityOrders";
import { spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { scaleEffectForUltimate } from "../src/engine/combatHits";
import { queueItemAction } from "../src/engine/combatQueue";
import { castOwnAction, runCharacterTurn } from "../src/engine/combatTurns";
import { damageMultiplierFor, missText } from "../src/engine/damageMath";
import { Game } from "../src/engine/game";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { isSaveStateValid } from "../src/engine/save";
import type { AbilityEffect, Character, SkillDefinition } from "../src/types";
import { sk, spawnInto, withoutDamageRolls } from "./helpers";
import { arena, HAMMER, PLENTY, type Arena } from "./epicArena";

withoutDamageRolls();

const ORDER: AbilityEffect[] = [{ kind: "ignoreFearPenalty" }, { kind: "order", percent: 50 }];
const EASE: AbilityEffect = { kind: "orderEasesFear", amount: 7 };
const ALL: AbilityEffect = { kind: "orderToAll", every: 2 };

const FEARFUL = 100;
const blind = { id: "made-blind", name: "Made Blind", description: "x", perTurnEffects: [], accuracyPenaltyPercent: 100 };

const ordered = (effects: AbilityEffect[], body: (f: Arena) => void) => arena(effects, HAMMER(1), (f) => {
  STATUS_EFFECTS.push(blind);
  try {
    body(f);
  } finally {
    STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(blind), 1);
  }
});

const lost = (f: Arena, body: () => void) => {
  const before = f.foe.hp;
  body();
  return before - f.foe.hp;
};

const logged = (f: Arena) => f.combat.log.map((entry) => entry.text);
const gives = (f: Arena) => t("combat.orderGiven", { actor: f.hero.name });
const carries = (who: Character) => t("combat.orderCarried", { actor: who.name });
const waits = (f: Arena, who: Character) => waitingOrder(who, f.ctx.party, f.combat) !== null;

/** Lets `actor` run `skill` for the length of the body. */
function teach(actor: Character, skill: SkillDefinition, body: () => void): void {
  const list = getClass(actor.classId).skills;
  list.push(skill);
  actor.unlockedSkillIds.push(skill.id);
  try {
    body();
  } finally {
    list.splice(list.indexOf(skill), 1);
  }
}

describe("Unerring Will and Fear", () => {
  test("leaves the bearer's accuracy, damage and ultimate alone", () => {
    ordered(ORDER, (f) => {
      f.hero.survival.fear = f.ally.survival.fear = FEARFUL;
      expect(damageMultiplierFor(f.hero)).toBe(1);
      expect(damageMultiplierFor(f.ally)).toBeLessThan(1);
      expect(scaleEffectForUltimate({ kind: "damage", amount: 100 }, f.hero)).toMatchObject({ amount: 100 });
      expect(scaleEffectForUltimate({ kind: "damage", amount: 100 }, f.ally)).not.toMatchObject({ amount: 100 });
      expect(missText(f.hero, f.foe)).toBe(t("combat.missed", { source: f.hero.name, target: f.foe.name }));
    });
  });

  test("full Fear still takes a turn", () => {
    ordered(ORDER, (f) => {
      f.hero.survival.fear = FEARFUL;
      f.ctx.rng.next = () => 0;
      expect(lost(f, () => f.act())).toBe(0);
      expect(logged(f)).toContain(t("combat.fearLoseControl", { actor: f.hero.name }));
    });
  });
});

describe("an order", () => {
  test("goes to the next ally who acts, and adds its output", () => {
    ordered(ORDER, (f) => {
      const plain = lost(f, () => f.turn(f.other));
      f.act();
      expect(logged(f)).toContain(gives(f));
      expect(waits(f, f.other)).toBe(true);
      expect(waits(f, f.hero)).toBe(false);
      f.combat.roundNumber += 1;
      expect(lost(f, () => f.turn(f.other))).toBe(Math.round(plain * 1.5));
      expect(logged(f)).toContain(carries(f.other));
      expect(waits(f, f.ally)).toBe(false);
      expect(lost(f, () => f.turn(f.other))).toBe(plain);
    });
  });

  test("a lost turn or an item leaves it waiting", () => {
    ordered(ORDER, (f) => {
      f.act();
      applyStatusEffectToActor(f.ally, "stunned", 1, { log: [] });
      f.turn(f.ally);
      const item = ITEMS[0]!.id;
      f.ctx.inventory[item] = 1;
      f.combat.queuedActions = [];
      expect(queueItemAction(f.combat, { kind: "character", id: f.other.id }, item, [{ kind: "character", id: f.other.id }], f.ctx)).toBeNull();
      runCharacterTurn({ kind: "character", id: f.other.id }, f.combat, f.ctx);
      expect(waits(f, f.other)).toBe(true);
      expect(logged(f)).not.toContain(carries(f.other));
    });
  });

  test("the ordered action rolls no accuracy, while a status still rolls its chance", () => {
    ordered(ORDER, (f) => {
      const hex = sk("made-hex", { slot: 1, mpCost: 0, effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }, { kind: "applyStatusEffect", statusEffectId: "burning", durationTurns: 2, chance: 0.5 }] }) as SkillDefinition;
      teach(f.ally, hex, () => {
        applyStatusEffectToActor(f.ally, blind.id, 9, { log: [] });
        expect(lost(f, () => f.turn(f.ally, hex.id))).toBe(0);
        f.act();
        expect(lost(f, () => f.turn(f.ally, hex.id))).toBeGreaterThan(0);
        expect(f.foe.activeStatusEffects.map((s) => s.statusEffectId)).not.toContain("burning");
      });
    });
  });

  test("its output is on healing too", () => {
    ordered(ORDER, (f) => {
      const mend = sk("made-mend", { slot: 1, mpCost: 0, target: "self", effects: [{ kind: "heal", amount: 100, offenseMultiplierPercent: 0 }] }) as SkillDefinition;
      teach(f.other, mend, () => {
        const healed = () => {
          f.other.hp = 100;
          f.turn(f.other, mend.id, [f.other]);
          return f.other.hp - 100;
        };
        const plain = healed();
        f.act();
        expect(healed()).toBe(Math.round(plain * 1.5));
      });
    });
  });

  test("its output and its sure hit reach a commanded minion's work", () => {
    ordered(ORDER, (f) => {
      spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, f.ally, f.combat, f.ctx, [], { fromPassive: true });
      const minion = Object.assign(f.ctx.summons.at(-1)!, { attack: 100 });
      const jab = sk("made-jab", { slot: 1, mpCost: 0, effects: [{ kind: "damage", amount: 100, offenseMultiplierPercent: 0 }] }) as SkillDefinition;
      const command = () => lost(f, () => castOwnAction(jab, f.ally, [f.foe], f.combat, f.ctx, f.combat.log, { commandedOwnerId: f.ally.id, minion }));
      const plain = command();
      applyStatusEffectToActor(f.ally, blind.id, 3, { log: [] });
      expect(command()).toBe(0);
      f.act();
      expect(command()).toBe(Math.round(plain * 1.5));
    });
  });

  test("is not given by a bearer their own action felled", () => {
    ordered(ORDER, (f) => {
      const riposte = { id: "made-riposte", name: "Made Riposte", description: "x", perTurnEffects: [], reflectDamagePercent: 100 };
      STATUS_EFFECTS.push(riposte);
      try {
        applyStatusEffectToActor(f.foe, riposte.id, 3, { log: [] });
        f.hero.hp = 1;
        f.act();
        expect(f.hero.isAlive).toBe(false);
        expect(logged(f)).not.toContain(gives(f));
      } finally {
        STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(riposte), 1);
      }
    });
  });

  test("eases the ally's Fear once it is carried out", () => {
    ordered([...ORDER, EASE], (f) => {
      f.ally.survival.fear = 40;
      f.act();
      expect(f.ally.survival.fear).toBe(40);
      f.turn(f.ally);
      expect(f.ally.survival.fear).toBe(33);
    });
  });

  test("after enough carried out, every other hero has the next one", () => {
    ordered([...ORDER, ALL], (f) => {
      const shown = () => shownCounter(f.hero, f.combat);
      expect(shown()).toEqual({ name: t("ui.orders"), value: 0, max: ALL.every });
      for (let i = 0; i < ALL.every; i++) {
        f.act();
        f.turn(f.ally);
      }
      expect(shown()!.value).toBe(ALL.every);
      f.act();
      expect([waits(f, f.ally), waits(f, f.other), waits(f, f.hero)]).toEqual([true, true, false]);
      f.turn(f.ally);
      expect([waits(f, f.ally), waits(f, f.other)]).toEqual([false, true]);
      f.turn(f.other);
      expect(waits(f, f.other)).toBe(false);
      expect(shown()!.value).toBe(0);
    });
  });

  test("shows one while it waits", () => {
    ordered(ORDER, (f) => {
      expect(shownCounter(f.hero, f.combat)).toEqual({ name: t("ui.order"), value: 0, max: 1 });
      f.act();
      expect(shownCounter(f.hero, f.combat)).toEqual({ name: t("ui.order"), value: 1, max: 1 });
    });
  });

  test("of a fallen bearer is gone", () => {
    ordered(ORDER, (f) => {
      f.act();
      f.hero.hp = 0;
      f.hero.isAlive = false;
      expect(waits(f, f.ally)).toBe(false);
    });
  });

  test("loads only with names of the party and a whole count", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    foe.maxHp = foe.hp = PLENTY;
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const hero = game.state.party[0]!;
    const loads = (order: "nextAlly" | string[], ordersCarried = 0) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, order, ordersCarried } };
      return isSaveStateValid(game.state);
    };
    expect(loads("nextAlly", 2)).toBe(true);
    expect(loads([game.state.party[1]!.id])).toBe(true);
    expect(loads(["nobody"])).toBe(false);
    expect(loads("nextAlly", -1)).toBe(false);
  });
});

describe("Unerring Will", () => {
  test("reads as written", () => {
    const effect = <K extends AbilityEffect["kind"]>(level: number, kind: K) => getAbilityAtLevel("unerring-will", level).effects.find((e) => e.kind === kind) as Extract<AbilityEffect, { kind: K }>;
    const added = (level: 3 | 5) => formatAbilityEffect({ ...getAbility("unerring-will"), effects: unlockEffects("unerring-will", level) });
    expect(formatAbilityEffect(getAbility("unerring-will"))).toBe(
      `Fear never lowers your accuracy or damage. Each of your actions gives an order: the next ally to act cannot miss, and their action is ${effect(0, "order").percent}% stronger.`,
    );
    expect(added(3)).toBe(`That ally loses ${effect(3, "orderEasesFear").amount} Fear.`);
    expect(added(5)).toBe(`After ${effect(5, "orderToAll").every} orders carried out, the next one goes to every ally.`);
  });
});
