import type { GameState, Id, ArtifactRarity } from "../types";
import type { PartyActionError } from "./party";
import { getAbility } from "../data/abilities";
import { loadProfile, saveProfile, unlockAbility, lockAbility } from "./profile";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";

/** With nothing lost, `abilityDeathResults` is `[]` rather than null so the results screen renders at once. */
export function runAbilityDeathFlow(state: GameState, saveSlot: Id | null): void {
  const profile = loadProfile(saveSlot);
  const lostSet: { characterId: Id; lostAbilityId: Id; rarity: Exclude<ArtifactRarity, "common"> }[] = [];
  for (const character of state.party) {
    const abilityId = character.equippedAbilityId;
    if (!abilityId) continue;
    const ability = getAbility(abilityId);
    if (ability.rarity === "common") continue;
    lockAbility(profile, abilityId);
    lostSet.push({ characterId: character.id, lostAbilityId: abilityId, rarity: ability.rarity });
  }
  saveProfile(saveSlot, profile);
  state.pendingAbilityBuyback = lostSet.length > 0 ? { entries: lostSet, resolvedIndex: 0 } : null;
  state.abilityDeathResults = lostSet.length > 0 ? null : [];
}

export function resolveAbilityBuyback(state: GameState, saveSlot: Id | null, action: "reclaim" | "skip"): PartyActionError | null {
  const pending = state.pendingAbilityBuyback;
  const entry = pending?.entries[pending.resolvedIndex];
  if (!pending || !entry) return { reason: t("errors.noPendingAbilityBuyback") };

  if (action === "reclaim") {
    const cost = BALANCE.abilities.stardustCostByRarity[entry.rarity];
    if (state.runStardust < cost) return { reason: t("errors.notEnoughStardust") };
    state.runStardust -= cost;
    const profile = loadProfile(saveSlot);
    unlockAbility(profile, entry.lostAbilityId);
    saveProfile(saveSlot, profile);
    pushAbilityDeathResult(state, entry.characterId, entry.lostAbilityId, "reclaimed");
  } else {
    pushAbilityDeathResult(state, entry.characterId, entry.lostAbilityId, "lost");
  }

  pending.resolvedIndex += 1;
  if (pending.resolvedIndex >= pending.entries.length) state.pendingAbilityBuyback = null;
  return null;
}

function pushAbilityDeathResult(state: GameState, characterId: Id, lostAbilityId: Id, outcome: "reclaimed" | "lost"): void {
  if (!state.abilityDeathResults) state.abilityDeathResults = [];
  state.abilityDeathResults.push({ characterId, lostAbilityId, outcome });
}
