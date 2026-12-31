import type { GameState, Id, Room } from "../../types";
import type { PartyActionError } from "../party";
import type { EngineContext } from "../combat";
import type { Rng } from "../rng";
import { startCombat } from "../combat";
import { BALANCE } from "../../data/balanceConfig";
import { getArchetype, GUARD_ROOM_ARCHETYPES, spawnMonster } from "../../data/monsters";
import { t } from "../../data/strings";
import { getRoom } from "../dungeon";
import { applyBlessing } from "./gatekeeper";
import { closeEvent, openEventOfKindError, recordEventOutcome } from "./shared";

function pairRoomOrError(state: GameState): (Room & { guardPair: [Id, Id] }) | PartyActionError {
  const error = openEventOfKindError(state, "guardPair");
  if (error) return error;
  return getRoom(state.floor, state.currentRoomId) as Room & { guardPair: [Id, Id] };
}

export function guardPairEnter(state: GameState, ctx: EngineContext): PartyActionError | null {
  const room = pairRoomOrError(state);
  if ("reason" in room) return room;
  const monsters = room.guardPair.map((id) => spawnMonster(id, state.floor.depth, { tier: "elite" }));
  ctx.monsters.push(...monsters);
  room.monsterIds = monsters.map((m) => m.id);
  state.combat = startCombat(room.id, room.monsterIds, ctx, false);
  applyBlessing(state, ctx, room.id);
  state.message = t("dungeon.ambush", { room: room.name });
  return null;
}

export function guardPairLeave(state: GameState): PartyActionError | null {
  const room = pairRoomOrError(state);
  if ("reason" in room) return room;
  state.message = t("dungeon.skippedGuardianFight", { room: room.name });
  recordEventOutcome(state, "skipped");
  closeEvent(state);
  return null;
}

/** The chest's Stardust: its odds move in a straight line from the weakest possible pair to the strongest. */
export function rollStardustChest(pair: [Id, Id], rng: Rng): number {
  const sum = (strengths: number[]) => strengths.reduce((total, s) => total + s, 0);
  const ranked = GUARD_ROOM_ARCHETYPES.map((a) => a.strength!).sort((a, b) => a - b);
  const weakest = sum(ranked.slice(0, pair.length));
  const spread = sum(ranked.slice(-pair.length)) - weakest;
  const share = spread > 0 ? (sum(pair.map((id) => getArchetype(id).strength!)) - weakest) / spread : 0;
  const { sizes, weightsAtWeakest, weightsAtStrongest } = BALANCE.events.stardustChest;
  return rng.weightedPick(sizes, (size) => {
    const i = sizes.indexOf(size);
    return weightsAtWeakest[i]! + (weightsAtStrongest[i]! - weightsAtWeakest[i]!) * share;
  });
}
