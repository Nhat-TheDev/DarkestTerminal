import type { GameState } from "../../types";
import { removeArtifactFromCharacter, grantArtifact, type PartyActionError } from "../party";
import type { EngineContext } from "../combat";
import { getArtifact, rollArtifactWithMinRarity } from "../../data/artifacts";
import { t } from "../../data/strings";
import { findArtifactOwner, closeEvent, leaveEvent, openEventOfKindError, recordEventOutcome } from "./shared";

export function sacrifice(state: GameState, ctx: EngineContext, instanceId: string): PartyActionError | null {
  const closed = openEventOfKindError(state, "artifactSacrifice");
  if (closed) return closed;
  const equipped = findArtifactOwner(state, instanceId);
  if (!equipped) return { reason: t("errors.artifactNotOwned") };
  const artifact = getArtifact(equipped.instance.artifactId);
  const err = removeArtifactFromCharacter(state, equipped.owner.id, instanceId);
  if (err) return err;
  const newArtifactId = rollArtifactWithMinRarity(artifact.rarity, ctx.rng);
  state.message = t("game.sacrificeResult", { old: artifact.name, new: getArtifact(newArtifactId).name });
  grantArtifact(state, newArtifactId);
  state.narrativeCounters.artifactsSacrificed += 1;
  recordEventOutcome(state, "sacrificed");
  closeEvent(state);
  return null;
}

export function sacrificeLeave(state: GameState): void {
  state.message = t("game.leftRitual");
  leaveEvent(state);
}
