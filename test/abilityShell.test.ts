import { describe, expect, test } from "bun:test";
import { getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { sk, makeCtx, pinData, spawnInto, withAbility, withFixture, withoutDamageRolls } from "./helpers";
import { basicAttackRelease, shownCounter } from "../src/engine/abilityCounters";
import { castPower } from "../src/engine/abilityFight";
import { releaseShell, shellLeft } from "../src/engine/abilityShell";
import { totalArtifactShield } from "../src/engine/artifactEffects";
import { beginArtifactEvent, dispatchArtifactEvent } from "../src/engine/artifactRuntime";
import { ARTIFACTS } from "../src/data/artifacts";
import { clearCombatResources, resolveRound, startCombat } from "../src/engine/combat";
import { queueAction } from "../src/engine/combatQueue";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { Game } from "../src/engine/game";
import { gameFromSave, isSaveStateValid, loadSave, saveRun } from "../src/engine/save";
import { spawnMonster } from "../src/data/monsters";
import { getSkill } from "../src/data/classes";
import { BALANCE } from "../src/data/balanceConfig";
import { t } from "../src/data/strings";
import type { AbilityEffect, Character, Monster, SkillDefinition } from "../src/types";

withoutDamageRolls();
pinData([BALANCE.artifacts, { shieldCeilingBaseHpPercent: 30 }], [getStatusEffect("poisoned"), { perTurnEffects: { 0: { amount: 500, maxHpPercent: 0 } } }]);

const SHELL: AbilityEffect = { kind: "stoneShell", percent: 10, regrowRounds: 2, outputPercent: 20 };
const SHARDS: AbilityEffect = { kind: "shellShards", percent: 50 };
const RELEASE: AbilityEffect = { kind: "shellRelease", percent: 50 };
const PLENTY = 1_000_000;
const REFLECTS = STATUS_EFFECTS.find((status) => status.reflectDamagePercent)!;

const blow = sk("fx-blow", { alwaysHits: true, effects: [{ kind: "damage", amount: 0, offenseMultiplierPercent: 100 }] }) as SkillDefinition;

interface Options {
  effects?: AbilityEffect[];
  /** Given to the knight before the fight begins. */
  artifactShield?: number;
}

/** A knight in a shell of 10% of base max HP, and a guard whose blow of 1000 breaks it. */
function scene({ effects = [SHELL, SHARDS], artifactShield }: Options, body: (s: ReturnType<typeof build>) => void): void {
  withFixture([blow], { actionWeights: { boss: { [blow.id]: 1 } }, roles: ["boss"], bossTelegraph: undefined }, () => {
    withAbility(effects, (id) => body(build(id, artifactShield)));
  });
}

function build(abilityId: string, artifactShield?: number) {
  const { ctx } = makeCtx(1);
  ctx.monsters.length = 0;
  const foe = spawnMonster("fixture-boss", 1, { tier: "boss" });
  const goblin = spawnInto(ctx, "goblin");
  for (const m of [foe, goblin]) Object.assign(m, { attack: 1000, defense: 0, accuracy: 1e6, maxHp: PLENTY, hp: PLENTY });
  ctx.monsters.push(foe);
  for (const c of ctx.party) Object.assign(c, { maxHp: 1e4, hp: 1e4, defense: 0, speed: 0, attack: 200, magicPower: 0 });
  const hero = ctx.party.find((c) => c.classId === "knight")!;
  hero.equippedAbilityId = abilityId;
  ctx.initializeCombatArtifacts = () => {
    if (artifactShield) hero.artifactShields = [{ artifactInstanceId: "made", amount: artifactShield }];
  };
  const combat = startCombat("r1", [foe.id, goblin.id], ctx, false);
  const max = combat.abilityFight?.[hero.id]?.shell?.max ?? 0;
  const only = () => {
    for (const c of ctx.party) if (c !== hero) applyStatusEffectToActor(c, "airborne", 99, { log: [] });
  };
  const turn = () => runMonsterTurn({ kind: "monster", id: foe.id }, combat, ctx);
  /** The guard and the goblin stand idle for the round. */
  const idle = () => {
    for (const m of [foe, goblin]) applyStatusEffectToActor(m, STATUS_EFFECTS.find((s) => s.stuns)!.id, 1, { log: [] });
    resolveRound(combat, ctx);
  };
  const logged = (key: "combat.stoneShellBreaks" | "combat.stoneShellCloses") => combat.log.filter((e) => e.text === t(key, { actor: hero.name })).length;
  const lost = (m: Monster = foe) => PLENTY - m.hp;
  const output = () => castPower(hero, getSkill(hero.unlockedSkillIds[0]!), combat, false, [hero]).outputPercent;
  const broken = () => combat.abilityFight![hero.id]!.shell!.brokenRound;
  const bash = () => expect(queueAction(combat, { kind: "character", id: hero.id }, hero.unlockedSkillIds[0]!, [{ kind: "monster", id: foe.id }], ctx)).toBeNull();
  return { ctx, combat, hero, foe, goblin, max, only, turn, idle, logged, lost, output, broken, bash };
}

describe("a stone shell", () => {
  test("the fight begins with a shell, one no Artifact sees", () => {
    scene({}, (s) => {
      const base = s.max;
      expect(base).toBeGreaterThan(0);
      expect(shellLeft(s.hero)).toBe(base);
      expect(totalArtifactShield(s.hero)).toBe(0);
      expect(shownCounter(s.hero, s.combat)).toEqual({ name: t("ui.shell"), value: base, max: base });
      expect(s.ctx.party.filter((c) => shellLeft(c) > 0)).toEqual([s.hero]);
    });
  });

  test("the shared shield ceiling caps it", () => {
    let whole = 0;
    scene({ effects: [{ ...SHELL, percent: 30 }] }, (s) => (whole = s.max));
    scene({ effects: [{ ...SHELL, percent: 30 }], artifactShield: 5 }, (s) => {
      expect(s.max).toBe(whole - 5);
      expect(shellLeft(s.hero)).toBe(whole - 5);
    });
  });

  test("broken in round 2, whole again as round 4 begins, and not doubled in round 5", () => {
    scene({ effects: [SHELL] }, (s) => {
      s.idle();
      s.only();
      s.turn();
      expect(s.broken()).toBe(2);
      s.idle();
      expect(shellLeft(s.hero)).toBe(0);
      expect(s.logged("combat.stoneShellCloses")).toBe(0);
      s.idle();
      expect(s.combat.roundNumber).toBe(4);
      expect(shellLeft(s.hero)).toBe(s.max);
      expect(s.broken()).toBeUndefined();
      expect(s.logged("combat.stoneShellCloses")).toBe(1);
      s.idle();
      expect(shellLeft(s.hero)).toBe(s.max);
      expect(s.logged("combat.stoneShellCloses")).toBe(1);
    });
  });

  test("a fallen bearer grows nothing", () => {
    scene({ effects: [SHELL] }, (s) => {
      s.only();
      s.turn();
      s.hero.hp = 0;
      s.hero.isAlive = false;
      s.idle();
      s.idle();
      expect(shellLeft(s.hero)).toBe(0);
      expect(s.logged("combat.stoneShellCloses")).toBe(0);
    });
  });

  test("an inert bearer grows nothing until they are back", () => {
    scene({ effects: [SHELL] }, (s) => {
      s.only();
      s.turn();
      applyStatusEffectToActor(s.hero, STATUS_EFFECTS.find((status) => status.inert)!.id, 3, { log: [] });
      s.idle();
      s.idle();
      expect(shellLeft(s.hero)).toBe(0);
      s.hero.activeStatusEffects = [];
      s.idle();
      expect(shellLeft(s.hero)).toBe(s.max);
    });
  });

  test("output is higher only while it is broken", () => {
    scene({ effects: [SHELL] }, (s) => {
      expect(s.output()).toBe(0);
      s.only();
      s.turn();
      expect(s.output()).toBe(20);
      s.idle();
      s.idle();
      expect(s.output()).toBe(0);
    });
  });

  describe("breaking", () => {
    /** Half of the knight's offense, on each enemy. */
    const shards = (s: ReturnType<typeof build>) => [s.lost(s.foe), s.lost(s.goblin)];

    test("to a hit, once, the shards after the enemy's action", () => {
      scene({}, (s) => {
        s.only();
        s.turn();
        expect(shards(s)).toEqual([100, 100]);
        const lines = s.combat.log.map((e) => e.text);
        const hit = lines.findIndex((text) => text.includes(blow.name));
        expect(lines.indexOf(t("combat.stoneShellBreaks", { actor: s.hero.name }))).toBeGreaterThan(hit + 1);
        s.turn();
        expect(shards(s)).toEqual([100, 100]);
        expect(s.logged("combat.stoneShellBreaks")).toBe(1);
      });
    });

    test("to damage over time, once", () => {
      scene({}, (s) => {
        applyStatusEffectToActor(s.hero, "poisoned", 3, { log: [] });
        s.hero.speed = 1e4;
        s.bash();
        s.idle();
        const lines = s.combat.log.map((e) => e.text);
        expect(lines.indexOf(t("combat.stoneShellBreaks", { actor: s.hero.name }))).toBeLessThan(lines.findIndex((text) => text.includes("uses")));
        const taken = s.lost(s.goblin);
        expect(taken).toBe(100);
        s.idle();
        expect(s.lost(s.goblin)).toBe(taken);
        expect(s.logged("combat.stoneShellBreaks")).toBe(1);
      });
    });

    test("to a hit moved over from an ally, once", () => {
      scene({}, (s) => {
        s.only();
        const ally = s.ctx.party.find((c) => c !== s.hero)!;
        ally.activeStatusEffects = [];
        s.hero.aggro = 0;
        s.ctx.monsterArtifactObservation = { splitIncomingHit: (target, rawDamage) => (target.id === ally.id ? [{ recipient: s.hero, rawDamage }] : undefined) };
        s.turn();
        expect(ally.hp).toBe(ally.maxHp);
        expect(shards(s)).toEqual([100, 100]);
        expect(s.logged("combat.stoneShellBreaks")).toBe(1);
      });
    });

    test("to damage turned back on the bearer's own turn", () => {
      scene({}, (s) => {
        applyStatusEffectToActor(s.foe, REFLECTS.id, 3, { log: [] });
        s.hero.artifactShields![0]!.amount = 1;
        s.bash();
        s.idle();
        expect(shellLeft(s.hero)).toBe(0);
        expect(s.broken()).toBe(1);
        expect(s.lost(s.goblin)).toBe(100);
      });
    });

    test("with a hit that fells the bearer throws nothing", () => {
      scene({}, (s) => {
        s.only();
        s.hero.hp = 1;
        s.turn();
        expect(s.hero.isAlive).toBe(false);
        expect(shards(s)).toEqual([0, 0]);
      });
    });

    test("without shards only marks it broken", () => {
      scene({ effects: [SHELL] }, (s) => {
        s.only();
        s.turn();
        expect(shards(s)).toEqual([0, 0]);
        expect(s.logged("combat.stoneShellBreaks")).toBe(1);
      });
    });

    test("the last enemy to its shards ends the fight", () => {
      scene({}, (s) => {
        s.goblin.hp = 0;
        s.foe.hp = 1;
        applyStatusEffectToActor(s.hero, "poisoned", 3, { log: [] });
        resolveRound(s.combat, s.ctx);
        expect(s.combat.outcome).toBe("victory");
      });
    });
  });

  describe("broken by a basic attack", () => {
    test("adds the declared share of what was left to each shard", () => {
      scene({ effects: [SHELL, SHARDS, RELEASE] }, (s) => {
        const left = s.max;
        expect(basicAttackRelease(s.hero, s.ctx.party, s.combat)).toBe(t("ui.releaseShell"));
        s.bash();
        s.idle();
        expect(shellLeft(s.hero)).toBe(0);
        expect(s.broken()).toBe(1);
        expect(s.lost(s.goblin)).toBe(100 + Math.round(left / 2));
        expect(s.logged("combat.stoneShellBreaks")).toBe(1);
        expect(basicAttackRelease(s.hero, s.ctx.party, s.combat)).toBeNull();
      });
    });

    test("its shards take the attack's output", () => {
      scene({ effects: [SHELL, SHARDS, RELEASE] }, (s) => {
        const plain = 100 + Math.round(s.max / 2);
        s.combat.abilityFight![s.hero.id]!.readyOutput = 30;
        s.bash();
        s.idle();
        expect(Math.abs(s.lost(s.goblin) - plain * 1.3)).toBeLessThanOrEqual(1);
      });
    });

    test("with nobody left to strike it is kept", () => {
      scene({ effects: [SHELL, SHARDS, RELEASE] }, (s) => {
        s.goblin.hp = 0;
        s.foe.hp = 1;
        s.bash();
        resolveRound(s.combat, s.ctx);
        expect(s.combat.outcome).toBe("victory");
        expect(shellLeft(s.hero)).toBe(s.max);
        expect(s.logged("combat.stoneShellBreaks")).toBe(0);
      });
    });

    test("a miss keeps it", () => {
      scene({ effects: [SHELL, SHARDS, RELEASE] }, (s) => {
        applyStatusEffectToActor(s.hero, STATUS_EFFECTS.find((status) => status.accuracyPenaltyPercent)!.id, 3, { log: [] });
        s.ctx.rng.next = () => 0;
        s.bash();
        s.idle();
        expect(s.foe.hp).toBe(PLENTY);
        expect(shellLeft(s.hero)).toBe(s.max);
        expect(s.logged("combat.stoneShellBreaks")).toBe(0);
      });
    });

    test("a broken shell does nothing", () => {
      scene({ effects: [SHELL, SHARDS, RELEASE] }, (s) => {
        s.only();
        s.turn();
        const taken = s.lost(s.goblin);
        releaseShell(s.hero, 0, s.combat, s.ctx);
        expect(s.lost(s.goblin)).toBe(taken);
        expect(s.logged("combat.stoneShellBreaks")).toBe(1);
      });
    });

    test("without that effect keeps it", () => {
      scene({}, (s) => {
        s.bash();
        s.idle();
        expect(shellLeft(s.hero)).toBe(s.max);
      });
    });
  });

  test("nothing of it stays after the fight", () => {
    scene({}, (s) => {
      clearCombatResources(s.ctx);
      expect(s.hero.artifactShields).toBeUndefined();
    });
  });

  test("the fight after one that left it broken begins with it whole", () => {
    scene({}, (s) => {
      s.only();
      s.turn();
      expect(s.broken()).toBe(1);
      clearCombatResources(s.ctx);
      const next = startCombat("r2", [s.goblin.id], s.ctx, false);
      expect(shellLeft(s.hero)).toBe(s.max);
      expect(next.abilityFight![s.hero.id]!.shell).toEqual({ max: s.max });
    });
  });
});

function shelledGame(body: (game: Game, hero: Character) => void): void {
  withAbility([SHELL, SHARDS], (id) => {
    const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
    const hero = game.state.party[1]!;
    hero.equippedAbilityId = id;
    body(game, hero);
  });
}

describe("a room entered", () => {
  test("keeps the shell that formed there, and the first round breaks nothing", () => {
    shelledGame((game, hero) => {
      const room = game.connectedRoomChoices()[0]!;
      const foe = spawnInto(game.ctx, "goblin");
      Object.assign(room, { type: "combat", cleared: false, monsterIds: [foe.id] });
      game.state.combat = null;
      game.move(room.id);
      const combat = game.state.combat!;
      const max = combat.abilityFight![hero.id]!.shell!.max;
      expect(shellLeft(hero)).toBe(max);
      applyStatusEffectToActor(foe, STATUS_EFFECTS.find((s) => s.stuns)!.id, 1, { log: [] });
      resolveRound(combat, game.ctx);
      expect(shellLeft(hero)).toBe(max);
      expect(combat.log.filter((e) => e.text === t("combat.stoneShellBreaks", { actor: hero.name }))).toEqual([]);
    });
  });
});

describe("an Artifact's repair", () => {
  test("refills its own kind of shield, never the shell", () => {
    shelledGame((game, hero) => {
      const repairs = ARTIFACTS.find((a) => a.rules?.some((rule) => rule.operations.some((o) => o.kind === "repairPartialShield")))!;
      hero.equippedArtifacts = [{ instanceId: "made", artifactId: repairs.id, grade: 0 }];
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      const hit = () => dispatchArtifactEvent(game.state, {
        kind: "hostileDamage", targets: [{ target: hero, hpLost: 1, shieldAbsorbed: 1 }], direct: true, enemyHit: true, sourceKind: "enemy", draw: () => 0,
        token: beginArtifactEvent(game.state),
      }, []);
      hero.artifactShields![0]!.amount -= 5;
      const left = shellLeft(hero);
      // A shield behind the shell that can be repaired shows the Artifact did act.
      hero.artifactShields!.push({ artifactInstanceId: "other", amount: 1, originalAmount: 9 });
      hit();
      expect(hero.artifactShields!.map((shield) => shield.amount)).toEqual([left, 9]);
    });
  });
});

describe("a mid-fight save", () => {
  test("keeps a broken shell broken", () => {
    withAbility([SHELL], (id) => {
      const game = new Game(11, ["paladin", "knight", "mage", "acolyte"]);
      const hero = game.state.party[1]!;
      hero.equippedAbilityId = id;
      const foe = spawnInto(game.ctx, "goblin");
      game.state.combat = startCombat(game.state.currentRoomId, [foe.id], game.ctx, false);
      game.currentSaveSlot = "slot1";
      const max = game.state.combat.abilityFight![hero.id]!.shell!.max;
      expect(shellLeft(hero)).toBe(max);
      delete hero.artifactShields;
      game.state.combat.abilityFight![hero.id]!.shell!.brokenRound = 1;
      expect(saveRun(game)).not.toBeNull();
      const loaded = gameFromSave(loadSave("slot1"), "slot1");
      expect(loaded.state.combat!.abilityFight![hero.id]!.shell).toEqual({ max, brokenRound: 1 });
      expect(shellLeft(loaded.state.party[1]!)).toBe(0);
      game.state.combat.abilityFight![hero.id]!.shell!.max = 0;
      expect(isSaveStateValid(game.state)).toBe(false);
    });
  });
});
