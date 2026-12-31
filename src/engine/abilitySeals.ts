import type { AbilityFightState, Character, CombatState, Id, Monster } from "../types";
import { getStatusEffect } from "../data/statusEffects";
import { t } from "../data/strings";
import { effectOf, fightStateOf, mostWounded, standing } from "./abilityFight";
import { grantArtifactShield } from "./artifactEffects";
import type { EngineContext } from "./combatRefs";
import { noteAffected } from "./logSession";
import { characterBaseStats } from "./party";
import { isActorAlive, resolveSkillEffect } from "./resolver";
import { longerHeld } from "./statusRoles";

// Not an instance id, so no Artifact takes this shield for its own.
const SEAL_ID = "ability-seal";

export function sealLeft(hero: Character): number {
  return (hero.artifactShields ?? []).reduce((total, shield) => (shield.artifactInstanceId === SEAL_ID ? total + shield.amount : total), 0);
}

function takeSeal(hero: Character): number {
  const left = sealLeft(hero);
  hero.artifactShields = hero.artifactShields?.filter((shield) => shield.artifactInstanceId !== SEAL_ID);
  if (!hero.artifactShields?.length) delete hero.artifactShields;
  return left;
}

/** Takes the last round's Seals off and says what was left of each. */
export function takeSeals(party: readonly Character[]): Map<Character, number> {
  return new Map(party.map((hero) => [hero, takeSeal(hero)]));
}

/** Call as a round begins, with what `takeSeals` found left. */
export function setSeals(party: readonly Character[], combat: CombatState, unused = takeSeals(party)): void {
  for (const state of Object.values(combat.abilityFight ?? {})) delete state.seals;
  for (const bearer of party) {
    const seal = effectOf(bearer, "seal");
    if (!seal || !standing(bearer)) continue;
    const base = characterBaseStats(bearer).maxHp;
    const carries = effectOf(bearer, "sealCarries");
    const ally = mostWounded(party.filter((member) => member !== bearer && standing(member)));
    const seals: NonNullable<AbilityFightState["seals"]> = {};
    for (const hero of ally ? [bearer, ally] : [bearer]) {
      const fresh = Math.round((base * seal.percent) / 100);
      const amount = carries ? Math.min(fresh + unused.get(hero)!, Math.max(fresh, Math.round((base * carries.percent) / 100))) : fresh;
      // Not repairable: a repaired one would outlast its round.
      const max = grantArtifactShield(hero, { artifactInstanceId: SEAL_ID, amount, repairable: false, ofAbility: true }, characterBaseStats(hero).maxHp);
      if (max > 0) seals[hero.id] = { max };
    }
    if (Object.keys(seals).length === 0) continue;
    fightStateOf(bearer.id, combat).seals = seals;
    const line = ally ? t("combat.seals", { actor: bearer.name, target: ally.name }) : t("combat.sealsAlone", { actor: bearer.name });
    combat.log.push({ text: line, kind: "buff" });
  }
}

/** True when the hero's Seal throws a harmful status off, which it does once a round. */
export function sealWards(hero: Character, party: readonly Character[], combat: CombatState): boolean {
  for (const bearer of party) {
    const seal = combat.abilityFight?.[bearer.id]?.seals?.[hero.id];
    if (!seal || seal.warded || sealLeft(hero) === 0 || !standing(bearer) || !effectOf(bearer, "sealWard")) continue;
    seal.warded = true;
    return true;
  }
  return false;
}

/** Call once damage may have reached a hero, with the enemy whose action it was. */
export function settleBrokenSeals(attacker: Monster | null, combat: CombatState, ctx: EngineContext): void {
  for (const bearer of ctx.party) {
    for (const [heroId, seal] of Object.entries(combat.abilityFight?.[bearer.id]?.seals ?? {})) {
      const hero = ctx.party.find((member) => member.id === heroId)!;
      if (seal.broken || sealLeft(hero) > 0) continue;
      seal.broken = true;
      combat.log.push({ text: t("combat.sealBreaks", { actor: hero.name }), kind: "info" });
      noteAffected(combat, hero);
      const effect = standing(bearer) && effectOf(bearer, "sealBreakStatus");
      if (!effect || !attacker || !isActorAlive(attacker)) continue;
      const { statusEffectId, durationTurns } = effect;
      if (longerHeld(getStatusEffect(statusEffectId), attacker.activeStatusEffects, durationTurns)) continue;
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns }, bearer, attacker, { log: combat.log });
    }
  }
}
