import type { AbilityEffect, AbilityFightState, Character, CombatState, Id, Monster } from "../types";
import { getReactionVisual } from "../data/combatFx";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { fightStateOf } from "./abilityFight";
import { strikeWith } from "./abilityStrikes";
import { legacyCombatEffects, legacyCombatEntries } from "./artifacts";
import type { EngineContext } from "./combatRefs";
import { noteAffected } from "./logSession";
import { isActorAlive, resolveSkillEffect } from "./resolver";

type Web = Extract<AbilityEffect, { kind: "web" }>;

function webOf(hero: Character): Web | undefined {
  return legacyCombatEffects(hero).find((effect): effect is Web => effect.kind === "web");
}

function webBound(enemy: Monster, web: Web): boolean {
  return enemy.activeStatusEffects.some((status) => status.statusEffectId === web.statusEffectId || status.statusEffectId === web.guardStatusEffectId);
}

/** Call once an action of `hitter`'s own has hit, with the enemies it hit. */
export function layThreads(hitter: Character, struck: readonly Monster[], combat: CombatState, ctx: EngineContext): void {
  for (const bearer of ctx.party) {
    const web = webOf(bearer);
    if (!web || !bearer.isAlive || isInert(bearer)) continue;
    const own = bearer === hitter;
    if (!own && !legacyCombatEffects(bearer).some((effect) => effect.kind === "webFromAllies")) continue;
    for (const enemy of new Set(struck)) {
      if (!isActorAlive(enemy) || webBound(enemy, web)) continue;
      const threads = (fightStateOf(bearer.id, combat).threads ??= {});
      const entry = (threads[enemy.id] ??= { held: 0, closed: 0 });
      if (!own) {
        if (entry.allyRound === combat.roundNumber) continue;
        entry.allyRound = combat.roundNumber;
      }
      if (++entry.held < web.count + entry.closed) continue;
      entry.held = 0;
      entry.closed++;
      closeWeb(bearer, enemy, web, combat, ctx);
    }
  }
}

function closeWeb(bearer: Character, enemy: Monster, web: Web, combat: CombatState, ctx: EngineContext): void {
  const name = legacyCombatEntries(bearer).find((entry) => entry.effect.kind === "web")!.sourceName;
  combat.log.push({ text: t("combat.webCloses", { actor: bearer.name, target: enemy.name }), kind: "attack" });
  noteAffected(combat, enemy);
  strikeWith(bearer, enemy, { percent: web.percent, animation: getReactionVisual("counterAttack"), name }, combat, ctx);
  if (!isActorAlive(enemy)) return;
  // An Elite or Boss keeps its turns.
  const [statusEffectId, durationTurns] = enemy.tier === "normal" ? [web.statusEffectId, web.durationTurns] : [web.guardStatusEffectId, web.guardDurationTurns];
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns }, bearer, enemy, { log: combat.log });
}

/** How many Threads an enemy holds and how many close the web on it, while a standing hero lays them. */
export function threadsOn(enemy: Monster, party: readonly Character[], combat: CombatState): { held: number; needed: number } | null {
  for (const bearer of party) {
    const web = webOf(bearer);
    if (!web || !bearer.isAlive || isInert(bearer)) continue;
    const entry = combat.abilityFight?.[bearer.id]?.threads?.[enemy.id];
    return { held: entry?.held ?? 0, needed: web.count + (entry?.closed ?? 0) };
  }
  return null;
}

/** Whether saved Threads are ones the hero's web can hold, on enemies of the fight. */
export function areThreadsValid(threads: NonNullable<AbilityFightState["threads"]>, hero: Character, enemyIds: ReadonlySet<Id>): boolean {
  const count = webOf(hero)?.count ?? 0;
  return Object.entries(threads).every(([id, entry]) => enemyIds.has(id) && !!entry && [entry.held, entry.closed, entry.allyRound ?? 0].every((n) => Number.isInteger(n) && n >= 0)
    && entry.held < count + entry.closed);
}
