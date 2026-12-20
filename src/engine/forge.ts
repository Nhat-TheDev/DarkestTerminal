import { getArtifact, getArtifactAtGrade } from "../data/artifacts";
import { BALANCE } from "../data/balanceConfig";
import { t } from "../data/strings";
import type { ArtifactDefinition, ForgeOutcome, ForgePaid, ForgeRequest, GameState } from "../types";
import { findEquippedArtifact } from "./artifactInstances";
import { recomputeCharacterStats, type PartyActionError } from "./party";
import { activePostBoss } from "./postBoss";
import { derivedRng } from "./rng";

export interface ForgeQuote {
  targetInstanceId: string;
  targetOwnerId: string;
  targetSlot: number;
  before: ArtifactDefinition;
  after: ArtifactDefinition;
  payment: ForgePaid;
  probabilities: Record<ForgeOutcome, number>;
}

function isProtected(artifact: ArtifactDefinition): boolean {
  return artifact.isCursed === true || artifact.escapesLeaveAmbush === true;
}

export function forgeTargetError(state: GameState, instanceId: string): string | null {
  const entry = findEquippedArtifact(state, instanceId);
  if (!entry) return t("errors.artifactNotOwned");
  if (!entry.owner.isAlive) return t("errors.needLivingCharacter");
  if (entry.instance.grade !== 0) return t("errors.forgeAlreadyTempered");
  const artifact = getArtifact(entry.instance.artifactId);
  if (isProtected(artifact)) return t("errors.forgeTargetInvalid");
  if (artifact.forgeExclusion) return t(artifact.forgeExclusion === "specialist" ? "errors.forgeSpecialistExcluded" : "errors.forgeDesignExcluded");
  return artifact.upgradeProfile ? null : t("errors.forgeNoProfile");
}

export function forgeOutcomeForRoll(roll: number): ForgeOutcome {
  if (roll < BALANCE.artifacts.forgeSuccessPercent) return "success";
  return roll >= 100 - BALANCE.artifacts.forgeDestructionPercent ? "destroyed" : "failure";
}

export function quoteForge(state: GameState, request: ForgeRequest): ForgeQuote | PartyActionError {
  const forge = activePostBoss(state);
  if (forge?.stage !== "forge" || !forge.forgeEligible || forge.forgeReceipt || state.pendingArtifactDecision) {
    return { reason: t("errors.nothingToDecide") };
  }
  const invalidTarget = forgeTargetError(state, request.targetInstanceId);
  if (invalidTarget) return { reason: invalidTarget };
  const entry = findEquippedArtifact(state, request.targetInstanceId)!;
  const before = getArtifact(entry.instance.artifactId);

  let payment: ForgePaid;
  if (request.payment.kind === "coins") {
    const amount = BALANCE.artifacts.forgeCoinFees[before.rarity];
    if (state.coins < amount) return { reason: t("errors.notEnoughCoins") };
    payment = { kind: "coins", amount, rarity: before.rarity };
  } else {
    const ingredient = findEquippedArtifact(state, request.payment.instanceId);
    if (!ingredient?.owner.isAlive || ingredient.instance.instanceId === entry.instance.instanceId) return { reason: t("errors.forgeIngredientInvalid") };
    const material = getArtifact(ingredient.instance.artifactId);
    if (isProtected(material) || material.rarity !== before.rarity) return { reason: t("errors.forgeIngredientInvalid") };
    payment = { kind: "artifact", ...ingredient.instance, rarity: material.rarity, ownerId: ingredient.owner.id };
  }
  const success = BALANCE.artifacts.forgeSuccessPercent;
  const destroyed = BALANCE.artifacts.forgeDestructionPercent;
  return {
    targetInstanceId: request.targetInstanceId, targetOwnerId: entry.owner.id,
    targetSlot: entry.owner.equippedArtifacts.indexOf(entry.instance) + 1,
    before, after: getArtifactAtGrade(before.id, 1), payment,
    probabilities: { success, failure: 100 - success - destroyed, destroyed },
  };
}

export function commitForge(state: GameState, request: ForgeRequest, persist: () => void): PartyActionError | null {
  const quote = quoteForge(state, request);
  if ("reason" in quote) return quote;

  const forge = activePostBoss(state)!;
  const target = findEquippedArtifact(state, quote.targetInstanceId)!;
  const material = quote.payment.kind === "artifact" ? findEquippedArtifact(state, quote.payment.instanceId)! : null;
  const owners = [...new Set([target.owner, ...(material ? [material.owner] : [])])];
  const snapshots = owners.map((owner) => structuredClone(owner));
  const oldCoins = state.coins;
  const attemptId = `${state.runId}:forge:${forge.floorDepth}:${forge.roomId}`;
  const roll = derivedRng(state.runSeed, attemptId).int(0, 99);
  const outcome = forgeOutcomeForRoll(roll);

  try {
    if (quote.payment.kind === "coins") state.coins -= quote.payment.amount;
    if (material) material.owner.equippedArtifacts = material.owner.equippedArtifacts.filter((item) => item !== material.instance);
    if (outcome === "destroyed") target.owner.equippedArtifacts = target.owner.equippedArtifacts.filter((item) => item !== target.instance);
    if (outcome === "success") target.owner.equippedArtifacts = target.owner.equippedArtifacts.map((item) => item === target.instance ? { ...item, grade: 1 } : item);
    for (const owner of owners) recomputeCharacterStats(owner, state.satiety, state.boon);
    forge.forgeReceipt = {
      attemptId, targetInstanceId: quote.targetInstanceId, targetArtifactId: quote.before.id, outcome,
      payment: quote.payment, acknowledged: false,
    };
    persist();
    return null;
  } catch {
    owners.forEach((owner, index) => Object.assign(owner, snapshots[index]));
    state.coins = oldCoins;
    delete forge.forgeReceipt;
    return { reason: t("errors.forgeSaveFailed") };
  }
}
