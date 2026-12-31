import { describe, expect, test } from "bun:test";
import { formatAbilityEffect, getAbility, getAbilityAtLevel } from "../src/data/abilities";
import { t } from "../src/data/strings";
import { getClass } from "../src/data/classes";
import { getArchetype } from "../src/data/monsters";
import { castOwnAction } from "../src/engine/combatTurns";
import { statusDisplayName, getStatusEffect } from "../src/data/statusEffects";
import { shownCounter } from "../src/engine/abilityCounters";
import { shellLeft } from "../src/engine/abilityShell";
import { artifactShieldCapacity, totalArtifactShield } from "../src/engine/artifactEffects";
import { startCombat } from "../src/engine/combat";
import { Game } from "../src/engine/game";
import { characterBaseStats } from "../src/engine/party";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { isSaveStateValid } from "../src/engine/save";
import type { AbilityEffect, Character, SkillDefinition } from "../src/types";
import { sk, spawnInto, withoutDamageRolls } from "./helpers";
import { arena, type Arena } from "./epicArena";

withoutDamageRolls();

const SEAL: AbilityEffect = { kind: "seal", percent: 10 };
const WARD: AbilityEffect = { kind: "sealWard" };
const BREAK: AbilityEffect = { kind: "sealBreakStatus", statusEffectId: "faltering", durationTurns: 2 };
const CARRIES: AbilityEffect = { kind: "sealCarries", percent: 25 };

const bash = (damage: number, extra: object[] = []) => sk("made-bash", { alwaysHits: true, effects: [{ kind: "damage", amount: damage, offenseMultiplierPercent: 0 }, ...extra] }) as SkillDefinition;
const HEX = sk("made-hex", { alwaysHits: true, effects: [{ kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns: 3 }] }) as SkillDefinition;

const sealed = (effects: AbilityEffect[], body: (f: Arena) => void, skill: SkillDefinition = bash(1), classId = "knight") => arena(effects, skill, (f) => {
  for (const c of f.ctx.party) c.hp = c.maxHp = 100_000;
  body(f);
}, classId);

const SEAL_ID = "ability-seal";
const left = (hero: Character) => (hero.artifactShields ?? []).reduce((sum, s) => (s.artifactInstanceId === SEAL_ID ? sum + s.amount : sum), 0);
const size = (hero: Character, percent = 10) => Math.round((characterBaseStats(hero).maxHp * percent) / 100);
const holders = (f: Arena) => f.ctx.party.filter((c) => left(c) > 0);
const logged = (f: Arena) => f.combat.log.map((entry) => entry.text);
const has = (actor: { activeStatusEffects: { statusEffectId: string }[] }, id: string) => actor.activeStatusEffects.some((s) => s.statusEffectId === id);

describe("a Seal", () => {
  test("is on the bearer and the most wounded other hero from the first round, and follows the wounds", () => {
    sealed([SEAL], (f) => {
      expect(holders(f)).toEqual([f.hero, f.ally]);
      expect([left(f.hero), left(f.ally)]).toEqual([size(f.hero), size(f.hero)]);
      expect(totalArtifactShield(f.hero)).toBe(0);
      expect(shownCounter(f.hero, f.combat)).toEqual({ name: t("ui.seal"), value: size(f.hero), max: size(f.hero) });
      f.other.hp = 10;
      f.round(f.hero);
      expect(holders(f)).toEqual([f.hero, f.other]);
      expect(logged(f)).toContain(t("combat.seals", { actor: f.hero.name, target: f.other.name }));
    });
  });

  test("takes a tick of damage over time", () => {
    sealed([SEAL], (f) => {
      f.hero.hp = f.hero.maxHp = 200;
      applyStatusEffectToActor(f.hero, "burning", 3, { log: [] });
      f.round(f.ally);
      expect(f.hero.hp).toBe(f.hero.maxHp);
    });
  });

  test("shares the shield ceiling with what is already there", () => {
    sealed([{ kind: "seal", percent: 1_000 }], (f) => {
      const base = characterBaseStats(f.hero).maxHp;
      expect(artifactShieldCapacity(f.hero, base)).toBe(0);
      expect(left(f.hero)).toBeLessThan(size(f.hero, 1_000));
    });
  });

  test("is replaced, not added to, when unbroken", () => {
    sealed([SEAL], (f) => {
      f.round(f.ally);
      f.round(f.ally);
      expect(left(f.hero)).toBe(size(f.hero));
    });
  });

  test("with what carries it, what is left joins the next, up to the limit", () => {
    sealed([SEAL, CARRIES], (f) => {
      f.round(f.other);
      expect(left(f.hero)).toBe(size(f.hero) * 2);
      f.round(f.other);
      f.round(f.other);
      expect(left(f.hero)).toBe(size(f.hero, 25));
    });
  });

  test("leaves a hero who is no longer chosen", () => {
    sealed([SEAL, CARRIES], (f) => {
      f.other.hp = 10;
      f.round(f.hero);
      expect(left(f.ally)).toBe(0);
    });
  });
});

describe("the ward of a Seal", () => {
  test("throws off one harmful status a round for each sealed hero", () => {
    sealed([SEAL, WARD], (f) => {
      f.enemyActs(f.hero);
      f.enemyActs(f.ally);
      expect([has(f.hero, "poisoned"), has(f.ally, "poisoned")]).toEqual([false, false]);
      expect(logged(f)).toContain(t("combat.debuffResisted", { target: f.hero.name, status: statusDisplayName(getStatusEffect("poisoned")) }));
      f.enemyActs(f.hero);
      expect(has(f.hero, "poisoned")).toBe(true);
      f.enemyActs(f.other);
      expect(has(f.other, "poisoned")).toBe(true);
    }, HEX);
  });

  test("is gone once the Seal is broken, and with the bearer", () => {
    sealed([SEAL, WARD], (f) => {
      f.hero.artifactShields = [];
      f.enemyActs(f.hero);
      expect(has(f.hero, "poisoned")).toBe(true);
    }, HEX);
    sealed([SEAL, WARD], (f) => {
      f.hero.hp = 0;
      f.hero.isAlive = false;
      f.enemyActs(f.ally);
      expect(has(f.ally, "poisoned")).toBe(true);
    }, HEX);
  });
});

describe("a status an enemy's touch leaves", () => {
  const CONTACT = { statusEffectId: "poisoned", durationTurns: 3 };
  const touched = (effects: AbilityEffect[], body: (f: Arena) => void, classId?: string) => sealed(effects, (f) => {
    getArchetype(f.foe.archetypeId).contactStatus = CONTACT;
    body(f);
  }, bash(50_000), classId);

  test("lands from its blow and from the hero's own", () => {
    touched([SEAL], (f) => {
      f.enemyActs(f.ally);
      expect(has(f.ally, "poisoned")).toBe(true);
      f.act();
      expect(has(f.hero, "poisoned")).toBe(true);
    });
  });

  test("is thrown off by the ward of a Seal that still stands, once a round", () => {
    touched([SEAL, WARD], (f) => {
      f.act();
      expect(has(f.hero, "poisoned")).toBe(false);
      expect(logged(f)).toContain(t("combat.debuffResisted", { target: f.hero.name, status: statusDisplayName(getStatusEffect("poisoned")) }));
      f.act();
      expect(has(f.hero, "poisoned")).toBe(true);
    });
  });

  test("is not left by the bonus hit that follows a warded one", () => {
    touched([SEAL, WARD], (f) => {
      const level = getClass("rogue").passiveSkill.ranks.at(-1)!.unlockLevel;
      for (const c of f.ctx.party) c.level = level;
      applyStatusEffectToActor(f.foe, "poisoned", 9, { log: [] });
      const from = f.combat.log.length;
      f.act();
      expect(f.combat.log.slice(from).filter((entry) => entry.hit?.targetId === f.foe.id)).toHaveLength(2);
      expect(has(f.hero, "poisoned")).toBe(false);
    }, "rogue");
  });

  test("is thrown off by the ward when dice are thrown", () => {
    touched([SEAL, WARD], (f) => {
      f.hero.dice = 1;
      const thrown = sk("made-throw", { alwaysHits: true, effects: [{ kind: "throwDice", amount: 100, offenseMultiplierPercent: 0 }] }) as SkillDefinition;
      const before = f.foe.hp;
      castOwnAction(thrown, f.hero, [f.foe], f.combat, f.ctx, f.combat.log);
      expect(f.foe.hp).toBeLessThan(before);
      expect(has(f.hero, "poisoned")).toBe(false);
    }, "jester");
  });

  test("a status whose condition is not met uses up no ward", () => {
    sealed([SEAL, WARD], (f) => {
      f.enemyActs(f.ally);
      expect(logged(f)).not.toContain(t("combat.debuffResisted", { target: f.ally.name, status: statusDisplayName(getStatusEffect("weakened")) }));
      applyStatusEffectToActor(f.ally, "bleeding", 9, { log: [] });
      f.enemyActs(f.ally);
      expect(has(f.ally, "weakened")).toBe(false);
    }, sk("made-opening", { alwaysHits: true, effects: [{ kind: "applyStatusEffect", statusEffectId: "weakened", durationTurns: 3, requiresTargetStatusId: "bleeding" }] }) as SkillDefinition);
  });

  test("meets a full immunity and the resistance another hero shares", () => {
    const FULL: AbilityEffect[] = [{ kind: "counter", counter: "marrow", on: "hitTaken", amount: 1, limit: 1 }, { kind: "counterImmunity", counter: "marrow" }];
    touched(FULL, (f) => {
      f.hold("marrow", 1);
      f.enemyActs(f.hero);
      getArchetype(f.foe.archetypeId).actionWeights = { normal: { basicAttack: 1 } };
      f.foe.attack = 1_000;
      const before = f.hero.hp;
      f.enemyActs(f.hero);
      expect(f.hero.hp).toBeLessThan(before);
      f.act();
      expect(has(f.hero, "poisoned")).toBe(false);
    });
    touched([{ kind: "debuffResist", percent: 100 }, { kind: "shareDebuffResist", percent: 100 }], (f) => {
      f.enemyActs(f.ally);
      expect(has(f.ally, "poisoned")).toBe(false);
    });
  });
});

describe("a broken Seal", () => {
  test("is said once, and leaves the enemy that broke it Faltering", () => {
    sealed([SEAL, BREAK], (f) => {
      f.enemyActs(f.ally);
      expect(logged(f)).toContain(t("combat.sealBreaks", { actor: f.ally.name }));
      expect(has(f.foe, "faltering")).toBe(true);
      f.enemyActs(f.ally);
      expect(logged(f).filter((line) => line === t("combat.sealBreaks", { actor: f.ally.name }))).toHaveLength(1);
    }, bash(50_000));
  });

  test("by an ally striking first weakens that ally, not the enemy whose turn it is", () => {
    sealed([SEAL, BREAK], (f) => {
      const escort = f.another();
      escort.attack = 50_000;
      f.enemyActs(f.ally);
      expect(logged(f)).toContain(t("combat.sealBreaks", { actor: f.ally.name }));
      expect([has(escort, "faltering"), has(f.foe, "faltering")]).toEqual([true, false]);
    }, sk("made-bash", { alwaysHits: true, alliesStrikeFirst: { offenseMultiplierPercent: 100 }, effects: [{ kind: "damage", amount: 1, offenseMultiplierPercent: 0 }] }) as SkillDefinition);
  });

  test("by damage over time weakens nobody", () => {
    sealed([SEAL, BREAK], (f) => {
      f.hero.artifactShields![0]!.amount = 1;
      applyStatusEffectToActor(f.hero, "burning", 3, { log: [] });
      f.foe.activeStatusEffects = [];
      f.combat.log.length = 0;
      applyStatusEffectToActor(f.foe, "stunned", 1, { log: [] });
      f.round(f.ally);
      expect(logged(f)).toContain(t("combat.sealBreaks", { actor: f.hero.name }));
      expect(has(f.foe, "faltering")).toBe(false);
    });
  });

  test("does not cut a longer Faltering short", () => {
    sealed([SEAL, BREAK], (f) => {
      applyStatusEffectToActor(f.foe, "faltering", 9, { log: [] });
      f.enemyActs(f.ally);
      expect(f.foe.activeStatusEffects.find((s) => s.statusEffectId === "faltering")!.turnsRemaining).toBe(9);
    }, bash(50_000));
  });
});

describe("a Seal over a stone shell", () => {
  test("leaves a broken shell its room to grow back", () => {
    const shell: AbilityEffect = { kind: "stoneShell", percent: 10, regrowRounds: 2, outputPercent: 20 };
    sealed([shell, { kind: "seal", percent: 1_000 }, { kind: "sealCarries", percent: 1_000 }], (f) => {
      const state = f.combat.abilityFight![f.hero.id]!.shell!;
      const full = shellLeft(f.hero);
      const ceiling = f.hero.artifactShields!.reduce((sum, shield) => sum + shield.amount, 0);
      f.hero.artifactShields = f.hero.artifactShields!.filter((shield) => shield.artifactInstanceId === SEAL_ID);
      f.hero.artifactShields[0]!.amount = ceiling;
      state.brokenRound = f.combat.roundNumber;
      f.round(f.ally);
      f.round(f.ally);
      expect(shellLeft(f.hero)).toBe(full);
      expect(logged(f)).toContain(t("combat.stoneShellCloses", { actor: f.hero.name }));
    });
  });
});

describe("Sealed Bulwark's record", () => {
  test("says what it does at +0, +3 and +5", () => {
    const at = (level: number) => formatAbilityEffect(getAbilityAtLevel("sealed-bulwark", level));
    const percent = (getAbilityAtLevel("sealed-bulwark", 0).effects[0] as Extract<AbilityEffect, { kind: "seal" }>).percent;
    expect(at(0)).toBe(`Each round sets a Seal on you and the most wounded ally: a shield of ${percent}% of your base max HP.`);
    expect(at(3).endsWith(" A sealed hero throws off the first harmful status of each round.")).toBe(true);
    expect(at(5).endsWith(" An enemy that breaks a Seal is left Faltering until the next round ends. What is left of an unbroken Seal is added to the next, up to 20% of your base max HP.")).toBe(true);
    expect(getAbility("sealed-bulwark").archetypeIds).toEqual(["ancient-golem"]);
  });
});

describe("saved Seals", () => {
  test("load only on heroes of the party, the shield with them", () => {
    const game = new Game(11, ["paladin", "knight", "mage", "ninja"]);
    const foe = spawnInto(game.ctx, "goblin");
    const hero = game.state.party[0]!;
    hero.equippedAbilityId = "sealed-bulwark";
    game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
    expect(left(hero)).toBeGreaterThan(0);
    expect(isSaveStateValid(game.state)).toBe(true);
    const saved = JSON.parse(JSON.stringify(game.state));
    expect(left(saved.party[0])).toBe(left(hero));
    expect(isSaveStateValid(saved)).toBe(true);
    game.state.combat.abilityFight![hero.id]!.seals = { nobody: { max: 5 } };
    expect(isSaveStateValid(game.state)).toBe(false);
    game.state.combat.abilityFight![hero.id]!.seals = { [hero.id]: { max: 0 } };
    expect(isSaveStateValid(game.state)).toBe(false);
  });
});
