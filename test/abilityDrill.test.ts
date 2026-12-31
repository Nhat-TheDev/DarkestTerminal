import { describe, expect, test } from "bun:test";
import { formatAbilityEffect, getAbility, getAbilityAtLevel } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { ITEMS } from "../src/data/items";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { shownCounter } from "../src/engine/abilityCounters";
import { mitigationPercent } from "../src/engine/abilityFight";
import { startCombat } from "../src/engine/combat";
import { spawnSummon } from "../src/engine/combatSummons";
import { getSkill } from "../src/data/classes";
import { queueCommand, queueItemAction } from "../src/engine/combatQueue";
import { runCharacterTurn } from "../src/engine/combatTurns";
import { Game } from "../src/engine/game";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { isSaveStateValid } from "../src/engine/save";
import { partyPanelLines } from "../src/ui/panels";
import type { AbilityEffect, Character } from "../src/types";
import { spawnInto, withoutDamageRolls } from "./helpers";
import { arena, HAMMER, PLENTY, type Arena } from "./epicArena";

withoutDamageRolls();

const DRILL: AbilityEffect[] = [
  { kind: "drillStep", step: "strike", percent: 50 },
  { kind: "drillStep", step: "guard", percent: 40 },
  { kind: "drillStep", step: "mend", percent: 10 },
];
const SHARE: AbilityEffect = { kind: "drillShare", percent: 50 };
const FINALE: AbilityEffect = { kind: "drillFinale" };

const blind = { id: "made-blind", name: "Made Blind", description: "x", perTurnEffects: [], accuracyPenaltyPercent: 100 };
const stun = { id: "made-stun", name: "Made Stun", description: "x", perTurnEffects: [], stuns: true, harmful: true };

const drilled = (effects: AbilityEffect[], body: (f: Arena) => void) => arena(effects, HAMMER(1), (f) => {
  STATUS_EFFECTS.push(stun, blind);
  try {
    body(f);
  } finally {
    STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(stun), 2);
  }
});

const lost = (f: Arena, body: () => void) => {
  const before = f.foe.hp;
  body();
  return before - f.foe.hp;
};
const shown = (f: Arena) => shownCounter(f.hero, f.combat);
const at = (name: "strike" | "guard" | "mend" | "full", value: number, max = 3) => ({ name: t(`ui.drill.${name}`), value, max });
const logged = (f: Arena) => f.combat.log.map((entry) => entry.text);
const holds = (f: Arena, ally?: Character) => ally
  ? t("combat.drillGuardShared", { actor: f.hero.name, target: ally.name })
  : t("combat.drillGuard", { actor: f.hero.name });

describe("the drill", () => {
  test("goes Strike, Guard, Mend, then Strike again", () => {
    drilled(DRILL, (f) => {
      f.hero.hp = 5_000;
      expect(shown(f)).toEqual(at("strike", 1));
      const struck = lost(f, () => f.act());
      expect(shown(f)).toEqual(at("guard", 2));
      expect(mitigationPercent(f.hero, f.combat)).toBe(0);
      const plain = lost(f, () => f.act());
      expect(struck).toBe(Math.round(plain * 1.5));
      expect(shown(f)).toEqual(at("mend", 3));
      expect(logged(f)).toContain(holds(f));
      expect(mitigationPercent(f.hero, f.combat, { party: f.ctx.party })).toBe(40);
      expect(f.hero.hp).toBe(5_000);
      expect(lost(f, () => f.act())).toBe(plain);
      const recovered = f.hero.hp - 5_000;
      expect(recovered).toBeGreaterThan(0);
      expect(shown(f)).toEqual(at("strike", 1));
      expect(lost(f, () => f.act())).toBe(struck);
      expect(f.hero.hp - 5_000).toBe(recovered);
    });
  });

  test("with a finale, a fourth action holds every step", () => {
    drilled([...DRILL, FINALE], (f) => {
      const struck = lost(f, () => f.act());
      f.act();
      f.act();
      expect(shown(f)).toEqual(at("full", 4, 4));
      f.hero.hp = 5_000;
      expect(lost(f, () => f.act())).toBe(struck);
      expect(mitigationPercent(f.hero, f.combat, { party: f.ctx.party })).toBe(40);
      expect(f.hero.hp).toBeGreaterThan(5_000);
      expect(shown(f)).toEqual(at("strike", 1, 4));
    });
  });

  test("stands still on an item and on a lost turn", () => {
    drilled(DRILL, (f) => {
      f.act();
      applyStatusEffectToActor(f.hero, stun.id, 1, { log: [] });
      f.act();
      f.hero.activeStatusEffects = [];
      const item = ITEMS[0]!.id;
      f.ctx.inventory[item] = 1;
      f.combat.queuedActions = [];
      expect(queueItemAction(f.combat, { kind: "character", id: f.hero.id }, item, [{ kind: "character", id: f.hero.id }], f.ctx)).toBeNull();
      runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
      expect(shown(f)).toEqual(at("guard", 2));
    });
  });

  test("moves on with a miss", () => {
    drilled(DRILL, (f) => {
      applyStatusEffectToActor(f.hero, blind.id, 9, { log: [] });
      expect(lost(f, () => f.act())).toBe(0);
      expect(shown(f)).toEqual(at("guard", 2));
    });
  });

  test("moves on with a Command", () => {
    arena(DRILL, HAMMER(1), (f) => {
      f.hero.level = getSkill("command").unlockLevel;
      f.hero.unlockedSkillIds.push("command");
      const minion = spawnSummon({ kind: "summon", summonCastId: "summon-goblin" }, f.hero, f.combat, f.ctx, [])!;
      expect(queueCommand(f.combat, { kind: "character", id: f.hero.id }, "command", { summonId: minion.id, skillId: "rock-throw" }, [{ kind: "monster", id: f.foe.id }], f.ctx)).toBeNull();
      runCharacterTurn({ kind: "character", id: f.hero.id }, f.combat, f.ctx);
      expect(shown(f)).toEqual(at("guard", 2));
    }, "summoner");
  });

  test("Strike shares the direct damage cap", () => {
    drilled([{ kind: "drillStep", step: "strike", percent: 1_000 }, ...DRILL.slice(1)], (f) => {
      const struck = lost(f, () => f.act());
      const plain = lost(f, () => f.act());
      expect(struck).toBe(Math.round(plain * (1 + BALANCE.artifacts.damageBonusCapPercent / 100)));
    });
  });

  test("Guard shares the mitigation cap", () => {
    drilled([DRILL[0]!, { kind: "drillStep", step: "guard", percent: 1_000 }, DRILL[2]!], (f) => {
      const open = f.struck();
      f.act();
      f.act();
      expect(f.struck()).toBe(open - Math.floor((open * BALANCE.artifacts.mitigationCapPercent) / 100));
    });
  });
});

describe("Guard", () => {
  const guarding = (f: Arena) => {
    f.act();
    f.act();
  };

  test("lasts until the bearer's next turn", () => {
    drilled(DRILL, (f) => {
      const open = f.struck();
      guarding(f);
      expect(f.struck()).toBe(Math.round(open * 0.6));
      applyStatusEffectToActor(f.hero, stun.id, 1, { log: [] });
      f.act();
      expect(f.struck()).toBe(open);
    });
  });

  test("covers the most wounded other hero at half, hurt or not", () => {
    drilled([...DRILL, SHARE], (f) => {
      const open = f.struck(f.ally);
      guarding(f);
      f.ally.hp = f.other.hp = f.ally.maxHp;
      expect(logged(f)).toContain(holds(f, f.ally));
      expect(f.struck(f.ally)).toBe(Math.round(open * 0.8));
      expect(f.struck(f.other)).toBe(open);
    });
    drilled([...DRILL, SHARE], (f) => {
      f.other.hp = 100;
      guarding(f);
      expect(logged(f)).toContain(holds(f, f.other));
    });
  });

  test("ends for both when the bearer falls", () => {
    drilled([...DRILL, SHARE], (f) => {
      guarding(f);
      f.hero.hp = 0;
      f.hero.isAlive = false;
      expect(mitigationPercent(f.ally, f.combat, { party: f.ctx.party })).toBe(0);
      expect(mitigationPercent(f.hero, f.combat, { party: f.ctx.party })).toBe(0);
    });
  });
});

describe("Mend", () => {
  const mends = (f: Arena) => {
    f.act();
    f.act();
    f.act();
  };
  const share = (hero: Character, percent: number) => Math.round((hero.maxHp * percent) / 100);

  test("shares half with the most wounded hero, and nobody when nobody is hurt", () => {
    drilled([...DRILL, SHARE], (f) => {
      f.act();
      f.act();
      f.act();
      expect([f.ally.hp, f.other.hp]).toEqual([f.ally.maxHp, f.other.maxHp]);
    });
    drilled([...DRILL, SHARE], (f) => {
      f.other.hp = 100;
      mends(f);
      expect(f.ally.hp).toBe(f.ally.maxHp);
      expect(f.other.hp).toBeGreaterThan(100);
      expect(f.other.hp - 100).toBeLessThan(share(f.other, 10));
    });
  });

  test("takes healing bonuses once", () => {
    const healed = (extra: AbilityEffect[]) => {
      let gained: number[] = [];
      drilled([...DRILL, SHARE, ...extra], (f) => {
        f.hero.hp = f.other.hp = 100;
        mends(f);
        gained = [f.hero.hp - 100, f.other.hp - 100];
      });
      return gained as [number, number];
    };
    const plain = healed([]);
    const raised = healed([{ kind: "healingBonus", percent: 100 }]);
    expect(raised).toEqual([plain[0] * 2, plain[1]]);
  });
});

describe("Unbroken Drill's record", () => {
  test("says what it does at +0, +3 and +5", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("unbroken-drill", level));
    expect(at(0)).toBe(`Your actions move through three positions. Strike: ${percent(0, "strike")}% more direct damage. Guard: ${percent(0, "guard")}% less direct damage taken until your next turn. Mend: recover ${percent(0, "mend")}% of base max HP.`);
    expect(at(3).endsWith(" The most wounded ally shares Guard and Mend at 50% strength.")).toBe(true);
    expect(at(5).endsWith(" After every full drill, your next action holds all three positions.")).toBe(true);
    expect(getAbility("unbroken-drill").archetypeIds).toEqual(["zombie-knight"]);
  });
});

function percent(level: number, step: string): number {
  const found = getAbilityAtLevel("unbroken-drill", level).effects.find((effect) => effect.kind === "drillStep" && effect.step === step);
  return (found as Extract<AbilityEffect, { kind: "drillStep" }>).percent;
}

describe("the party panel", () => {
  test("names the position, the one on screen while a round plays out", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    const hero = game.state.party[0]!;
    hero.equippedAbilityId = "unbroken-drill";
    const combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    game.state.combat = combat;
    const panel = (drillTurn: number, snapshot?: number) => {
      combat.abilityFight = { [hero.id]: { damagingActions: 0, drillTurn } };
      const snapshots = snapshot === undefined ? null : new Map([[hero.id, { hp: hero.hp, isAlive: true, counter: snapshot }]]);
      return partyPanelLines(game, { combat, snapshots, focus: null } as never, 100, 200).map((line) => line.map((chunk) => chunk.text).join("")).join("\n");
    };
    expect(panel(0)).toContain(`${t("ui.drill.strike")} 1/3`);
    expect(panel(1)).toContain(`${t("ui.drill.guard")} 2/3`);
    expect(panel(2, 1)).toContain(`${t("ui.drill.strike")} 1/3`);
    hero.equippedAbilityLevel = 5;
    expect(panel(3)).toContain(`${t("ui.drill.full")} 4/4`);
  });
});

describe("a saved drill", () => {
  test("loads only with a turn the drill has and names of the party", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    foe.maxHp = foe.hp = PLENTY;
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    const hero = game.state.party[1]!;
    hero.equippedAbilityId = "unbroken-drill";
    const loads = (drillTurn: number, guarding?: string[]) => {
      game.state.combat!.abilityFight = { [hero.id]: { damagingActions: 0, drillTurn, ...(guarding ? { guarding } : {}) } };
      return isSaveStateValid(game.state);
    };
    expect(loads(2, [hero.id, game.state.party[0]!.id])).toBe(true);
    expect(loads(3)).toBe(false);
    expect(loads(-1)).toBe(false);
    expect(loads(0, ["nobody"])).toBe(false);
    hero.equippedAbilityLevel = 5;
    expect(loads(3)).toBe(true);
    expect(loads(4)).toBe(false);
  });
});
