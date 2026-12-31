import { ABILITIES, getAbility, MAX_ABILITY_LEVEL, rollAbility, type AbilitySource } from "../data/abilities";
import { BALANCE } from "../data/balanceConfig";
import { t } from "../data/strings";
import type { AbilityMemory, Id } from "../types";
import type { Rng } from "./rng";

export function emptyMemory(): AbilityMemory {
  return { held: {}, stardust: 0, waitingId: null, lastPaid: null, paidChests: null, startersChosen: false };
}

export function copiesHeld(m: AbilityMemory): number {
  return Object.values(m.held).reduce((total, { spares }) => total + 1 + spares, 0);
}

export function isFull(m: AbilityMemory): boolean {
  return copiesHeld(m) >= BALANCE.abilities.capacity;
}

export function heldAbilityIds(m: AbilityMemory): Id[] {
  return ABILITIES.filter((a) => m.held[a.id]).map((a) => a.id);
}

export function finishedAbilityIds(m: AbilityMemory): Id[] {
  return heldAbilityIds(m).filter((id) => m.held[id]!.level + m.held[id]!.spares >= MAX_ABILITY_LEVEL);
}

export function addCopy(m: AbilityMemory, id: Id): "new" | "spare" {
  const held = m.held[id];
  if (held) {
    held.spares += 1;
    return "spare";
  }
  m.held[id] = { level: 0, spares: 0 };
  return "new";
}

/** Null when this run was already paid at this depth or deeper. */
export function payGuard(
  m: AbilityMemory,
  guard: { archetypeId: Id; tier: AbilitySource },
  run: { runId: Id; depth: number },
  rng: Rng,
): { stardust: number; abilityId: Id | null; isNew: boolean } | null {
  if (m.lastPaid?.runId === run.runId && m.lastPaid.depth >= run.depth) return null;
  m.lastPaid = { ...run };
  const { min, max } = BALANCE.abilities.stardustPerGuard[guard.tier];
  const stardust = rng.int(min, max);
  m.stardust += stardust;
  const abilityId = rollAbility(guard, run.depth, rng, finishedAbilityIds(m));
  const isNew = abilityId !== null && !m.held[abilityId];
  if (abilityId) {
    if (isFull(m)) m.waitingId = abilityId;
    else addCopy(m, abilityId);
  }
  return { stardust, abilityId, isNew };
}

/** Null when this room of this run has already paid its chest. */
export function payChest(m: AbilityMemory, stardust: number, at: { runId: Id; depth: number; roomId: Id }): number | null {
  const room = `${at.depth}:${at.roomId}`;
  if (m.paidChests?.runId !== at.runId) m.paidChests = { runId: at.runId, rooms: [] };
  if (m.paidChests.rooms.includes(room)) return null;
  m.paidChests.rooms.push(room);
  m.stardust += stardust;
  return stardust;
}

export function mergeCost(m: AbilityMemory, id: Id): number | null {
  const { level } = m.held[id]!;
  return level >= MAX_ABILITY_LEVEL ? null : BALANCE.abilities.mergeCost[getAbility(id).rarity][level]!;
}

function mergeRefusal(m: AbilityMemory, id: Id, spares: number): string | null {
  const cost = mergeCost(m, id);
  if (cost === null) return t("errors.abilityFullyUpgraded");
  if (spares === 0) return t("errors.noSpareToMerge");
  return m.stardust < cost ? t("errors.notEnoughStardust") : null;
}

export function mergeError(m: AbilityMemory, id: Id): string | null {
  return mergeRefusal(m, id, m.held[id]!.spares);
}

/** As `mergeError`, with a waiting copy of this ability counted as a spare. */
export function waitingMergeError(m: AbilityMemory, id: Id): string | null {
  return mergeRefusal(m, id, m.held[id]!.spares + (m.waitingId === id ? 1 : 0));
}

export function merge(m: AbilityMemory, id: Id): string | null {
  const error = mergeError(m, id);
  if (error) return error;
  const held = m.held[id]!;
  m.stardust -= mergeCost(m, id)!;
  held.spares -= 1;
  held.level += 1;
  return null;
}

export function changeCost(m: AbilityMemory, id: Id): number {
  const { level } = m.held[id]!;
  return BALANCE.abilities.changeCost[getAbility(id).rarity].filter((step) => step.fromLevel <= level).pop()!.cost;
}

export function changeError(m: AbilityMemory, id: Id, carriedIds: readonly Id[]): string | null {
  if (carriedIds.includes(id)) return t("errors.abilityCarried");
  return m.stardust < changeCost(m, id) ? t("errors.notEnoughStardust") : null;
}

export function letGoReturn(m: AbilityMemory, id: Id): number {
  const { level, spares } = m.held[id]!;
  const { copy, perLevel } = BALANCE.abilities.letGoStardust[getAbility(id).rarity];
  return spares > 0 ? copy : copy + level * perLevel;
}

export function letGoError(m: AbilityMemory, id: Id, carriedIds: readonly Id[]): string | null {
  if (m.held[id]!.spares > 0) return null;
  if (carriedIds.includes(id)) return t("errors.abilityCarried");
  return heldAbilityIds(m).length <= BALANCE.party.size ? t("errors.tooFewAbilities", { count: BALANCE.party.size }) : null;
}

export function waitingReturn(m: AbilityMemory): number {
  return BALANCE.abilities.letGoStardust[getAbility(m.waitingId!).rarity].copy;
}

/** Lets go of `letGoId`, or of the waiting ability itself when null, and empties the waiting place. */
export function settleWaiting(m: AbilityMemory, letGoId: Id | null, carriedIds: readonly Id[]): string | null {
  if (!m.waitingId) return t("errors.nothingToDecide");
  if (letGoId === null) m.stardust += waitingReturn(m);
  else {
    const error = letGo(m, letGoId, carriedIds);
    if (error) return error;
    addCopy(m, m.waitingId);
  }
  m.waitingId = null;
  return null;
}

/** Merges `id` to free the room the waiting ability then takes; the waiting copy may be the one merged. */
export function settleWaitingByMerge(m: AbilityMemory, id: Id): string | null {
  if (!m.waitingId) return t("errors.nothingToDecide");
  const error = waitingMergeError(m, id);
  if (error) return error;
  addCopy(m, m.waitingId);
  m.waitingId = null;
  return merge(m, id);
}

export function letGo(m: AbilityMemory, id: Id, carriedIds: readonly Id[]): string | null {
  const error = letGoError(m, id, carriedIds);
  if (error) return error;
  const held = m.held[id]!;
  m.stardust += letGoReturn(m, id);
  if (held.spares > 0) held.spares -= 1;
  else delete m.held[id];
  return null;
}
