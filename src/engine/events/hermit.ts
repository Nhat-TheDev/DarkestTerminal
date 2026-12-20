import type { GameState } from "../../types";
import { removeArtifactFromCharacter, grantArtifact, type PartyActionError } from "../party";
import type { EngineContext } from "../combat";
import { getArtifact, rollArtifactWithMinRarity } from "../../data/artifacts";
import { t } from "../../data/strings";
import { BALANCE } from "../../data/balanceConfig";
import { findArtifactOwner, closeEvent, leaveEvent, openEventOfKindError, recordEventOutcome } from "./shared";

const HERMIT_EXCHANGE_COST_COINS = BALANCE.events.wanderingHermitExchangeCostCoins;

/** The only way a Cursed artifact can leave a character. */
export function hermitExchangeFortune(state: GameState, ctx: EngineContext, instanceId: string): PartyActionError | null {
  const closed = openEventOfKindError(state, "fortuneExchange");
  if (closed) return closed;
  const equipped = findArtifactOwner(state, instanceId);
  if (!equipped) return { reason: t("errors.artifactNotOwned") };
  if (state.coins < HERMIT_EXCHANGE_COST_COINS) return { reason: t("errors.notEnoughCoins") };
  const artifact = getArtifact(equipped.instance.artifactId);
  const err = removeArtifactFromCharacter(state, equipped.owner.id, instanceId);
  if (err) return err;
  state.coins -= HERMIT_EXCHANGE_COST_COINS;
  const newArtifactId = rollArtifactWithMinRarity(artifact.rarity, ctx.rng);
  state.message = t("game.hermitExchanged", { old: artifact.name, new: getArtifact(newArtifactId).name, cost: HERMIT_EXCHANGE_COST_COINS });
  grantArtifact(state, newArtifactId);
  recordEventOutcome(state, "traded");
  closeEvent(state);
  return null;
}

export function hermitLeave(state: GameState): void {
  state.message = t("game.leftGeneric");
  leaveEvent(state);
}
