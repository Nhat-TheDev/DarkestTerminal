import { expect } from "bun:test";
import { getClass } from "../src/data/classes";
import { resolveRound, startCombat } from "../src/engine/combat";
import { queueAction } from "../src/engine/combatQueue";
import type { EngineContext } from "../src/engine/combatRefs";
import { runCharacterTurn } from "../src/engine/combatTurns";
import { runMonsterTurn } from "../src/engine/monsterAI";
import type { AbilityEffect, ArtifactEventToken, Character, CombatantRef, CombatState, CounterId, Id, Monster, SkillDefinition } from "../src/types";
import { makeCtx, sk, spawnInto, withAbility, withFixture } from "./helpers";

export const PLENTY = 1_000_000;

export interface Arena {
  ctx: EngineContext;
  combat: CombatState;
  hero: Character;
  ally: Character;
  other: Character;
  foe: Monster;
  another: () => Monster;
  /** One enemy action, aimed at `target` when it takes one. */
  enemyActs: (target?: Character) => void;
  /** As `enemyActs`, with what a game round adds to an enemy's action; returns the HP `target` lost. */
  struck: (target?: Character) => number;
  /** A whole round with nothing queued for the heroes. */
  round: (target?: Character, satiety?: number) => void;
  /** One turn of `actor`'s, a basic attack on the foe unless told otherwise. */
  turn: (actor: Character, skillId?: Id, targets?: (Character | Monster)[]) => void;
  act: (skillId?: Id, targets?: (Character | Monster)[]) => void;
  basic: (actor: Character) => Id;
  held: (counter: CounterId) => number;
  hold: (counter: CounterId, value: number) => void;
}

function hooks(): Parameters<typeof runMonsterTurn>[3] {
  let sequence = 0;
  return {
    beginAction: () => ({ sequence: ++sequence }) as ArtifactEventToken,
    onHostileStatus: () => false,
    onOrdinaryFear: () => 0,
    onInterceptionProposed: () => undefined,
    onHostileActionStarted: () => new Map(),
    onHostileDamage: () => {},
    onHostileHit: (_owner, _single, _damage, blocked) => blocked,
    onEvadableHit: () => false,
  };
}

export const HAMMER = (hits: number, over: object = {}) => sk("made-hammer", { alwaysHits: true, effects: Array.from({ length: hits }, () => ({ kind: "damage" as const, amount: 100, offenseMultiplierPercent: 0 })), ...over }) as SkillDefinition;

/** A hero who carries `effects`, beside a mage and a paladin, against one foe whose only action is `skill`. */
export function arena(effects: AbilityEffect[], skill: SkillDefinition, body: (f: Arena) => void, classId: Id = "knight"): void {
  withAbility(effects, (id) => withFixture([skill], { roles: ["normal"], actionWeights: { normal: { [skill.id]: 1 } } }, () => {
    const { ctx } = makeCtx();
    ctx.monsters.length = 0;
    const [hero, ally, other] = [classId, "mage", "paladin"].map((name) => ctx.party.find((c) => c.classId === name)!) as [Character, Character, Character];
    ctx.party.splice(0, ctx.party.length, hero, ally, other);
    for (const c of ctx.party) {
      c.hp = c.maxHp = 10_000;
      c.mp = c.maxMp = 1_000;
      c.defense = 0;
      c.attack = 200;
      c.magicPower = 100;
    }
    hero.equippedAbilityId = id;
    const enemy = (archetypeId: Id): Monster => {
      const made = spawnInto(ctx, archetypeId);
      made.maxHp = made.hp = PLENTY;
      made.defense = 0;
      return made;
    };
    const foe = enemy("fixture-boss");
    ctx.rng.next = () => 0.5;
    ctx.rng.chance = () => false;
    const combat = startCombat("r1", [foe.id], ctx, false);
    const at = (actor: Character | Monster): CombatantRef => ({ kind: "maxMp" in actor ? "character" : "monster", id: actor.id });
    const aim = (target: Character) => {
      for (const c of ctx.party) c.aggro = c === target ? 1_000_000 : 0;
    };
    const basic = (actor: Character) => getClass(actor.classId).skills.find((s) => s.slot === 0)!.id;
    const turn = (actor: Character, skillId: Id = basic(actor), targets: (Character | Monster)[] = [foe]) => {
      combat.queuedActions = [];
      expect(queueAction(combat, at(actor), skillId, targets.map(at), ctx)).toBeNull();
      runCharacterTurn(at(actor), combat, ctx);
    };
    body({
      ctx,
      combat,
      hero,
      ally,
      other,
      foe,
      basic,
      turn,
      another: () => {
        const made = enemy("goblin");
        combat.combatants.push({ ref: { kind: "monster", id: made.id }, speed: made.speed });
        return made;
      },
      act: (skillId, targets) => turn(hero, skillId, targets),
      struck: (target = hero) => {
        aim(target);
        const before = target.hp;
        runMonsterTurn({ kind: "monster", id: foe.id }, combat, ctx, hooks());
        return before - target.hp;
      },
      enemyActs: (target = hero) => {
        aim(target);
        runMonsterTurn({ kind: "monster", id: foe.id }, combat, ctx);
      },
      round: (target = hero, satiety) => {
        aim(target);
        combat.queuedActions = [];
        resolveRound(combat, ctx, 1, satiety);
      },
      held: (counter) => combat.abilityFight?.[hero.id]?.counters?.[counter] ?? 0,
      hold: (counter, value) => {
        (((combat.abilityFight ??= {})[hero.id] ??= { damagingActions: 0 }).counters ??= {})[counter] = value;
      },
    });
  }));
}
