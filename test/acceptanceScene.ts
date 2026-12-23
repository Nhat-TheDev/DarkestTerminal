import { getClass, getEffectiveSkill, getSkill } from "../src/data/classes";
import { applySkillEffects, queueAction, resolveRound, startCombat, type EngineContext } from "../src/engine/combat";
import { createCharacter, recomputeCharacterStats } from "../src/engine/party";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { makeCtx, sk, spawnInto } from "./helpers";
import type { Character, CombatantRef, CombatState, LogEntry, Monster, SkillDefinition } from "../src/types";

export const MONSTER_HP = 1_000_000;

/** The named classes at `level` against `monsters` rats that stay stunned, everyone else down. */
export function scene(classIds: string[], level: number, monsters = 1) {
  const { ctx } = makeCtx(1);
  ctx.party.forEach((c, i) => {
    const hero = createCharacter(c.id, c.name, getClass(c.classId), level);
    recomputeCharacterStats(hero, 100, null);
    hero.hp = hero.maxHp;
    hero.mp = hero.maxMp = 9999;
    if (!classIds.includes(c.classId)) {
      hero.hp = 0;
      hero.isAlive = false;
    }
    ctx.party[i] = hero;
  });
  const rats: Monster[] = Array.from({ length: monsters }, () => {
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = MONSTER_HP;
    rat.defense = 0;
    applyStatusEffectToActor(rat, "stunned", 99, { log: [] });
    return rat;
  });
  const combat: CombatState = startCombat("r1", rats.map((r) => r.id), ctx, false);
  const get = (classId: string): Character => ctx.party.find((c) => c.classId === classId)!;
  return { ctx: ctx as EngineContext, combat, rats, get };
}

export type Scene = ReturnType<typeof scene>;

export const ref = (c: Character): CombatantRef => ({ kind: "character", id: c.id });
export const foe = (m: Monster): CombatantRef => ({ kind: "monster", id: m.id });
export const statusOf = (actor: Character | Monster, id: string) => actor.activeStatusEffects.find((s) => s.statusEffectId === id);
export const stacksOf = (actor: Character | Monster, id: string) => statusOf(actor, id)?.stacks ?? (statusOf(actor, id) ? 1 : 0);

/** Queues one class skill and resolves a whole round. */
export function perform(s: Scene, classId: string, skillId: string, targets: CombatantRef[], options: Parameters<typeof queueAction>[5] = {}): LogEntry[] {
  const hero = s.get(classId);
  const from = s.combat.log.length;
  hero.cooldownsRemaining = {};
  const error = queueAction(s.combat, ref(hero), skillId, targets, s.ctx, options);
  if (error) throw new Error(error.reason);
  resolveRound(s.combat, s.ctx);
  return s.combat.log.slice(from);
}

/** A class skill resolved on its own, never missing. */
export function cast(s: Scene, classId: string, skillId: string, targets: (Character | Monster)[], level = s.get(classId).level): LogEntry[] {
  const from = s.combat.log.length;
  applySkillEffects({ ...getEffectiveSkill(getSkill(skillId), level), alwaysHits: true }, s.get(classId), targets, s.combat, s.ctx, s.combat.log);
  return s.combat.log.slice(from);
}

/** A skill of `amount` flat damage per hit. */
export const flat = (amount: number, over: object = {}): SkillDefinition =>
  sk("fx-flat", { effects: [{ kind: "damage", amount, offenseMultiplierPercent: 0 }], ...over }) as SkillDefinition;

/** Runs `body` with the class's passive gone, as if the class had none. */
export function withoutPassive<T>(classId: string, body: () => T): T {
  const cls = getClass(classId);
  const saved = cls.passiveSkill;
  cls.passiveSkill = { id: saved.id, name: saved.name, description: saved.description, ranks: [] };
  try {
    return body();
  } finally {
    cls.passiveSkill = saved;
  }
}

/** Every roll answers `pass`; the probabilities asked for are recorded. */
export function rig(s: Scene, pass: boolean | ((p: number) => boolean)): number[] {
  const asked: number[] = [];
  s.ctx.rng.chance = (p: number) => {
    asked.push(Math.round(p * 1000) / 1000);
    return typeof pass === "function" ? pass(p) : pass;
  };
  return asked;
}
