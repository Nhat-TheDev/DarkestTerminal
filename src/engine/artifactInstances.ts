import type { ArtifactInstance, Character, GameState, Id } from "../types";

export const ARTIFACT_INVENTORY_REVISION = 1;

export function createArtifactInstance(state: GameState, artifactId: Id): ArtifactInstance {
  const sequence = ++state.artifactInstanceSequence;
  return { instanceId: `${state.runId}:artifact:${sequence}`, artifactId, grade: 0 };
}

export function findEquippedArtifact(state: GameState, instanceId: string): { owner: Character; instance: ArtifactInstance } | null {
  for (const owner of state.party) {
    const instance = owner.equippedArtifacts.find((artifact) => artifact.instanceId === instanceId);
    if (instance) return { owner, instance };
  }
  return null;
}
