import { findEquippedArtifact } from "../artifactInstances";
import type { Character, EventDefinition, EventKind, GameState, Id, Room } from "../../types";
import type { PartyActionError } from "../party";
import type { EngineContext } from "../combat";
import { t } from "../../data/strings";
import { applyRoomCompletionSatiety, getRoom } from "../dungeon";
import { escalationThreshold, getEvent } from "../../data/events";
import { BALANCE } from "../../data/balanceConfig";
import { isInert } from "../../data/statusEffects";
import { LORE_EXPOSURE_EVENT_IDS } from "../../data/loreExposure";

export function eventParticipants(state: GameState): Character[] {
  return state.party.filter((c) => c.isAlive && !isInert(c));
}

export function payHpPercent(character: Character, percent: number): number | null {
  if (!character.isAlive || isInert(character)) return null;
  const cost = Math.floor((character.maxHp * percent) / 100);
  if (cost >= character.hp) return null;
  character.hp -= cost;
  return cost;
}

/** Tags the current room's event with how the party resolved it (`GameState.eventOutcomes`). */
export function recordEventOutcome(state: GameState, outcome: string): void {
  const eventId = getRoom(state.floor, state.currentRoomId).rolledEventId;
  if (eventId) state.eventOutcomes[eventId] = outcome;
}

/** Refuses an action unless the current room is an uncleared event of `kind`, so a paid choice can't be taken twice. */
export function openEventOfKindError(state: GameState, kind: EventKind): PartyActionError | null {
  const room = getRoom(state.floor, state.currentRoomId);
  return room.cleared || !room.rolledEventId || getEvent(room.rolledEventId).kind !== kind ? { reason: t("errors.nothingToDecide") } : null;
}

/** The pending offer state, only while it belongs to an event of `kind`. */
export function activeEventOfKind(state: GameState, kind: EventKind): NonNullable<GameState["activeEvent"]> | null {
  const active = state.activeEvent;
  return active && getEvent(active.eventId).kind === kind ? active : null;
}

export function closeEvent(state: GameState): void {
  const room = getRoom(state.floor, state.currentRoomId);
  if (!room.cleared && room.pendingCompletionSatietyDrain !== undefined) applyRoomCompletionSatiety(state, room);
  room.cleared = true;
  state.activeEvent = null;
  // Marked only once the visit closes: the events screen re-derives alreadyMet on every re-render, so
  // marking it earlier would switch to the return text mid-way through the first visit.
  if (room.rolledEventId) {
    const event = getEvent(room.rolledEventId);
    if (event.returnDescription && !state.metNarrativeNpcIds.includes(event.id)) {
      state.metNarrativeNpcIds.push(event.id);
    }
    if (event.onceLifetime && !state.firedOnceEventIds.includes(event.id)) {
      state.firedOnceEventIds.push(event.id);
    }
    if (state.eventOutcomes[event.id] === undefined) {
      state.eventOutcomes[event.id] = "resolved";
    }
    if (event.freeTake) {
      state.narrativeCounters.freeRewardsTakenCount += 1;
    }
    if (LORE_EXPOSURE_EVENT_IDS.has(event.id)) {
      state.loreExposureCount += 1;
    }
  }
}

/** Leaving without engaging. The run-wide outcome tag can still hold an earlier visit's engagement, so the exit skips a reflection that needs one. */
export function leaveEvent(state: GameState): void {
  const eventId = getRoom(state.floor, state.currentRoomId).rolledEventId;
  closeEvent(state);
  if (eventId && getEvent(eventId).reflectionRequiresOutcome) state.pendingEventExit = { eventId, withReflection: false };
}

/**
 * Safe to call after any event action: until the room is cleared it no-ops and draws no rng. Every cleared event room ends on the exit scene.
 * `discard` (a journal scene took the reflection's place) still draws the roll, so the run's rng stream doesn't depend on the journal.
 */
export function armEventExit(state: GameState, ctx: EngineContext, discard = false): void {
  if (state.pendingEventExit) return;
  const room = getRoom(state.floor, state.currentRoomId);
  if (!room.cleared || !room.rolledEventId) return;
  const event = getEvent(room.rolledEventId);
  let withReflection = false;
  // A reflection may describe the event's core action; `reflectionRequiresOutcome` skips it when the party merely left.
  if (event.reflection && !(event.reflectionRequiresOutcome && state.eventOutcomes[event.id] !== event.reflectionRequiresOutcome)) {
    const alreadySeen = event.id in state.eventReflectionStances;
    const chance = alreadySeen ? BALANCE.events.reflectionRepeatChance : 1;
    withReflection = ctx.rng.chance(chance) && !discard;
  }
  state.pendingEventExit = { eventId: event.id, withReflection };
}

/** How far an event's `escalation` has gone: 0 below its first threshold; tiers 2 and 3 also need their floor depth. Counters never reset, so no room-level flag is needed. */
export function escalationTier(state: GameState, event: EventDefinition): 0 | 1 | 2 | 3 {
  if (!event.escalation) return 0;
  const counter = state.narrativeCounters[event.escalation.counter];
  const [first, second, third] = event.escalation.thresholds.map(escalationThreshold) as [number, number, number];
  if (counter >= third && state.floor.depth >= BALANCE.events.chainTier3MinFloorDepth) return 3;
  if (counter >= second && state.floor.depth >= BALANCE.events.chainTier2MinFloorDepth) return 2;
  return counter >= first ? 1 : 0;
}

export function pickReflectionPrompt(state: GameState, room: Room, event: EventDefinition): string | undefined {
  if (!event.reflection) return undefined;

  const tier = escalationTier(state, event);
  const escalated3 = room.chainVariant === "forced3" || tier >= 3;
  if (escalated3 && event.reflection.escalated3Prompt) return event.reflection.escalated3Prompt;

  const escalated2 = room.chainVariant === "forced2" || room.chainVariant === "forced3" || tier >= 2;
  if (escalated2 && event.reflection.escalated2Prompt) return event.reflection.escalated2Prompt;

  const escalated = room.chainVariant === "forced" || room.chainVariant === "forced2" || room.chainVariant === "forced3" || tier >= 1;
  return (escalated && event.reflection.escalatedPrompt) || event.reflection.prompt;
}

export function findPartyMemberOrError(state: GameState, characterId: Id): Character | PartyActionError {
  const character = eventParticipants(state).find((c) => c.id === characterId);
  return character ?? { reason: t("errors.characterNotFound") };
}

export function findArtifactOwner(state: GameState, instanceId: Id) {
  const equipped = findEquippedArtifact(state, instanceId);
  return equipped && eventParticipants(state).includes(equipped.owner) ? equipped : null;
}
