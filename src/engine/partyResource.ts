import { getClass, ownPassiveRank, passiveRankDef } from "../data/classes";
import type { Character, CombatState, PartyResourceDefinition, SkillDefinition } from "../types";
import type { EngineContext } from "./combat";
import { isCharacter, isMonster, type Actor } from "./resolver";

function definitionOf(character: Character): PartyResourceDefinition | undefined {
  const passive = getClass(character.classId).passiveSkill;
  return passiveRankDef(passive, character.level) ? passive.partyResource : undefined;
}

function livingOwner(combat: CombatState, ctx: EngineContext): { owner: Character; definition: PartyResourceDefinition } | undefined {
  const state = combat.partyResource;
  const owner = state && ctx.party.find((c) => c.id === state.ownerId);
  const definition = owner && owner.isAlive ? definitionOf(owner) : undefined;
  return owner && definition ? { owner, definition } : undefined;
}

export function initPartyResource(combat: CombatState, ctx: EngineContext): void {
  for (const character of ctx.party) {
    if (!character.isAlive) continue;
    const definition = definitionOf(character);
    if (definition) {
      combat.partyResource = { ownerId: character.id, value: definition.start };
      return;
    }
  }
}

export function partyResourceOwner(combat: CombatState, ctx: EngineContext): Character | undefined {
  return livingOwner(combat, ctx)?.owner;
}

/** Returns the fear that lands: the resource pays `absorbedFearPercent` of the gain at `fearPerPoint`, as far as its value reaches. */
export function absorbFearGain(character: Character, gain: number, combat: CombatState, ctx: EngineContext): number {
  const live = gain > 0 ? livingOwner(combat, ctx) : undefined;
  if (!live) return gain;
  const state = combat.partyResource!;
  const eligibleGain = Math.min(gain, Math.max(0, 100 - character.survival.fear));
  const soak = (eligibleGain * live.definition.absorbedFearPercent) / 100;
  const paid = Math.min(soak / live.definition.fearPerPoint, state.value);
  state.value -= paid;
  return eligibleGain - paid * live.definition.fearPerPoint;
}

export function drainPartyResourceOnHit(target: Actor, source: Actor, combat: CombatState, ctx: EngineContext): void {
  if (!isCharacter(target) || !isMonster(source)) return;
  const live = livingOwner(combat, ctx);
  if (live) combat.partyResource!.value = Math.max(0, combat.partyResource!.value - live.definition.drainPerHit);
}

function isOwnClassSkill(owner: Character, skill: SkillDefinition): boolean {
  return getClass(owner.classId).skills.some((s) => s.id === skill.id);
}

export function gainPartyResourceOnCast(source: Actor, skill: SkillDefinition, combat: CombatState, ctx: EngineContext): void {
  const live = livingOwner(combat, ctx);
  if (!live || source.id !== live.owner.id || skill.slot < 1 || !isOwnClassSkill(live.owner, skill)) return;
  combat.partyResource!.value = Math.min(live.definition.max, combat.partyResource!.value + live.definition.gainPerCast);
}

export function partyResourcePowerPercent(source: Actor, skill: SkillDefinition, combat: CombatState, ctx: EngineContext): number {
  const live = livingOwner(combat, ctx);
  if (!live || source.id !== live.owner.id || !isOwnClassSkill(live.owner, skill)) return 0;
  return combat.partyResource!.value * (ownPassiveRank(live.owner)?.partyResourcePowerPercentPerPoint ?? 0);
}
