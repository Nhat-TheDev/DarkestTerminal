import type { AbilityEffect, Character, CombatState } from "../types";
import { getReactionVisual } from "../data/combatFx";
import { isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { legacyAbilityEntries } from "./abilityEffects";
import { fightStateOf } from "./abilityFight";
import { strikeAll } from "./abilityStrikes";
import { grantArtifactShield } from "./artifactEffects";
import { legacyCombatEffects } from "./artifacts";
import { livingTargetableMonsterRefs, sessionSnapshot, type EngineContext } from "./combatRefs";
import { noteAffected, runInSession } from "./logSession";
import { characterBaseStats } from "./party";

// Not an instance id, so no Artifact takes this shield for its own.
const SHELL_ID = "ability-shell";

export function shellOf(hero: Character): Extract<AbilityEffect, { kind: "stoneShell" }> | undefined {
  return legacyCombatEffects(hero).find((effect) => effect.kind === "stoneShell");
}

export function shellLeft(hero: Character): number {
  return (hero.artifactShields ?? []).reduce((total, shield) => (shield.artifactInstanceId === SHELL_ID ? total + shield.amount : total), 0);
}

/** False when the shield ceiling has no room for any of it. */
function formShell(hero: Character, combat: CombatState): boolean {
  const effect = shellOf(hero);
  if (!effect || !hero.isAlive || isInert(hero)) return false;
  const baseMaxHp = characterBaseStats(hero).maxHp;
  // Not repairable: a repaired one would come back without growing back.
  const max = grantArtifactShield(hero, { artifactInstanceId: SHELL_ID, amount: Math.round((baseMaxHp * effect.percent) / 100), repairable: false, ofAbility: true }, baseMaxHp);
  if (max > 0) fightStateOf(hero.id, combat).shell = { max };
  return max > 0;
}

export function formShells(party: readonly Character[], combat: CombatState): void {
  for (const hero of party) formShell(hero, combat);
}

/** Call as a round begins. */
export function regrowShells(party: readonly Character[], combat: CombatState): void {
  for (const hero of party) {
    const brokenRound = combat.abilityFight?.[hero.id]?.shell?.brokenRound;
    const effect = shellOf(hero);
    if (!effect || brokenRound === undefined || combat.roundNumber < brokenRound + effect.regrowRounds) continue;
    if (formShell(hero, combat)) combat.log.push({ text: t("combat.stoneShellCloses", { actor: hero.name }), kind: "buff" });
  }
}

/** What each shard of a breaking shell deals: a share of the bearer's offense, plus `flat`. */
function shardPercent(hero: Character): number {
  return legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "shellShards" ? total + effect.percent : total), 0);
}

/** The shards a landed basic attack would throw by breaking the shell, null when it would break none. */
export function releasedShards(hero: Character): { percent: number; flat: number } | null {
  if (!releasesShell(hero)) return null;
  const share = legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "shellRelease" ? total + effect.percent : total), 0);
  return { percent: shardPercent(hero), flat: Math.round((shellLeft(hero) * share) / 100) };
}

/** `flat` is added to each shard. */
function breakShell(hero: Character, flat: number, outputPercent: number, combat: CombatState, ctx: EngineContext): void {
  combat.log.push({ text: t("combat.stoneShellBreaks", { actor: hero.name }), kind: "info" });
  noteAffected(combat, hero);
  const percent = shardPercent(hero);
  const shell = legacyAbilityEntries(hero).find(({ effect }) => effect.kind === "stoneShell");
  if (!shell || (percent === 0 && flat === 0)) return;
  strikeAll(hero, { percent, flat, outputPercent, animation: getReactionVisual("counterAttack"), name: shell.sourceName }, combat, ctx);
}

/** Call once damage may have reached a hero: throws the shards of a shell it used up. A fallen bearer throws none. */
export function settleBrokenShells(combat: CombatState, ctx: EngineContext): void {
  for (const hero of ctx.party) {
    const shell = combat.abilityFight?.[hero.id]?.shell;
    if (!shell || shell.brokenRound !== undefined || shellLeft(hero) > 0) continue;
    shell.brokenRound = combat.roundNumber;
    if (!hero.isAlive || isInert(hero)) continue;
    runInSession(combat, hero.id, () => breakShell(hero, 0, 0, combat, ctx), { snapshot: sessionSnapshot(combat, ctx) });
  }
}

/** Whether a landed basic attack would break the hero's shell. */
export function releasesShell(hero: Character): boolean {
  return shellLeft(hero) > 0 && legacyCombatEffects(hero).some((effect) => effect.kind === "shellRelease");
}

/** Call once a basic attack has landed. With nobody to strike, the shell is kept. */
export function releaseShell(hero: Character, outputPercent: number, combat: CombatState, ctx: EngineContext): void {
  const shell = combat.abilityFight?.[hero.id]?.shell;
  const shards = releasedShards(hero);
  if (!shell || !shards || livingTargetableMonsterRefs(combat, ctx).length === 0) return;
  hero.artifactShields = hero.artifactShields!.filter((shield) => shield.artifactInstanceId !== SHELL_ID);
  if (!hero.artifactShields.length) delete hero.artifactShields;
  shell.brokenRound = combat.roundNumber;
  breakShell(hero, shards.flat, outputPercent, combat, ctx);
}
