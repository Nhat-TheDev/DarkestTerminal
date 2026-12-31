import type { ArtifactInstance, ForgeRequest, Character, CombatantRef, SkillDefinition, ItemDefinition, Id, CommandOrder, DiceCommand, GameState } from "../types";
import { getSkill, getEffectiveSkill, getClass, activeFormId, skillInForm, basicAttackUpgrade, rankTokenCost } from "../data/classes";
import { getStatusEffect, statusDisplayName } from "../data/statusEffects";
import { getItem } from "../data/items";
import { withBasicAttackOverride } from "../engine/combat";
import { getEvent } from "../data/events";

export type PickTargetSource =
  | { kind: "skill"; skill: SkillDefinition; upgraded?: boolean; summonCastId?: Id; diceCommand?: DiceCommand }
  | { kind: "item"; item: ItemDefinition }
  /** A Command cast: `skill` is the minion skill as the caster casts it (`commandedSkill`), `commandSkillId` the Command itself. */
  | { kind: "command"; skill: SkillDefinition; commandSkillId: Id; order: CommandOrder };

export type ItemDetailOrigin = { kind: "combat"; actorRef: CombatantRef } | { kind: "outOfCombat" };


export type RewardEntry = { kind: "item"; id: Id; qty: number } | { kind: "artifact"; id: Id } | { kind: "ability"; id: Id; isNew?: boolean };

/** The two HP-paid event kinds share one screen. */
export type HpGambleKind = "hpGamble" | "rescueGamble";

export type UiState =
  | { kind: "room" }
  | { kind: "rest" }
  | { kind: "temple" }
  | { kind: "templeDonors"; selectedIds: Id[] }
  | { kind: "runnerNotice" }
  | { kind: "runnerShop" }
  | { kind: "runnerSell" }
  | { kind: "runnerBarter" }
  | { kind: "pickAction"; actorRef: CombatantRef }
  | { kind: "pickSkill"; actorRef: CombatantRef }
  | { kind: "pickItemInCombat"; actorRef: CombatantRef }
  | { kind: "pickTarget"; actorRef: CombatantRef; source: PickTargetSource; candidates: CombatantRef[] }
  | { kind: "skillDetail"; actorRef: CombatantRef; skill: SkillDefinition; upgraded?: boolean; summonCastId?: Id; diceCommand?: DiceCommand }
  | { kind: "pickForm"; actorRef: CombatantRef; skill: SkillDefinition }
  | { kind: "pickCommandMinion"; actorRef: CombatantRef; skill: SkillDefinition }
  | { kind: "pickCommandSkill"; actorRef: CombatantRef; skill: SkillDefinition; summonId: Id }
  | { kind: "roundResolved" }
  | { kind: "combatOver" }
  | { kind: "pickItemOutOfCombat" }
  | { kind: "itemDetail"; item: ItemDefinition; origin: ItemDetailOrigin }
  | { kind: "artifactMenu" }
  | { kind: "artifactDetail"; instanceId: string }
  | { kind: "artifactDecision" }
  | { kind: "artifactDecisionPickCharacter" }
  | { kind: "artifactDecisionPickReplace"; characterId: Id }
  | { kind: "saveMenu"; previous: UiState }
  | { kind: "fullLog"; previous: UiState }
  | { kind: "roomReward"; entries: RewardEntry[]; stardust: number; viewing: RewardEntry | null }
  | { kind: "campPrompt" }
  | { kind: "forgeTarget" }
  | { kind: "forgePayment"; targetInstanceId: string }
  | { kind: "forgePreview"; request: ForgeRequest }
  | { kind: "forgeResult" }
  | { kind: "memoryFull" }
  | { kind: "restStop" }
  | { kind: "exchangeArtifact" }
  | { kind: "exchangeHero"; instanceId: string }
  | { kind: "exchangeReturn"; instanceId: string; characterId: Id }
  | { kind: "abilityStore" }
  | { kind: "abilityDetail"; abilityId: Id }
  | { kind: "abilityHero"; abilityId: Id }
  | { kind: "eventInstantReward" }
  | { kind: "eventArtifactShop"; viewingOfferIndex: number | null }
  | { kind: "eventCursedOffer" }
  | { kind: "eventPairedOffer" }
  | { kind: "eventHpGamble"; gamble: HpGambleKind }
  | { kind: "eventHpGamblePickPayer"; gamble: HpGambleKind }
  | { kind: "eventArtifactSacrifice" }
  | { kind: "eventCoinGamble" }
  | { kind: "eventFortuneExchange" }
  | { kind: "eventFortuneExchangePickArtifact" }
  | { kind: "eventCombatReward" }
  | { kind: "eventGuardPair" }
  | { kind: "eventExit" }
  | { kind: "choiceNarration" }
  | { kind: "campReflection" }
  | { kind: "floorMilestone" }
  | { kind: "memoryIntro" }
  | { kind: "memory"; previous: UiState; previousPage: number; pages: string[][] }
  | { kind: "journalDeduction" }
  | { kind: "journal"; previous: UiState; previousPage: number; pages: string[][] }
  | { kind: "journalPickup" }
  | { kind: "journalLastPage" }
  | { kind: "endingCheckpoint" }
  | { kind: "founderDialogue" }
  | { kind: "gatekeeper"; mapTaken?: boolean }
  | { kind: "characterInfo"; characterIndex: number; previousUi: UiState }
  | { kind: "floorMap"; previous: UiState; previousPage: number }
  | { kind: "monsterInfo"; previous: UiState; previousPage: number; monsterIndex: number }
  | { kind: "bestiary"; previous: UiState; previousPage: number; viewingId: Id | null }
  | { kind: "gameover" };

export const ARTIFACT_ICON = "✦";
export const ABILITY_ICON = "◆";
export const SUMMON_ICON = "☾";
export const TROPHY_ICON = "⚱";

export function itemIcon(item: ItemDefinition): string {
  if (item.archetypeIds?.length) return TROPHY_ICON;
  if (item.target === "singleEnemy" || item.target === "allEnemies") return "⚔";
  if (item.effects.some((e) => e.kind === "heal" || e.kind === "restoreMp")) return "✚";
  return "↑";
}

export function inventoryEntries(inventory: Record<Id, number>): { item: ItemDefinition; qty: number }[] {
  return Object.entries(inventory)
    .filter(([, qty]) => qty > 0)
    .map(([id, qty]) => ({ item: getItem(id), qty }));
}

export function combatInventoryEntries(inventory: Record<Id, number>): { item: ItemDefinition; qty: number }[] {
  return inventoryEntries(inventory).filter(({ item }) => item.combatUsable !== false);
}

export function buildRewardEntries(drops: NonNullable<GameState["lastRoomDrops"]>): RewardEntry[] {
  const itemQty = new Map<Id, number>();
  for (const id of drops.itemIds) itemQty.set(id, (itemQty.get(id) ?? 0) + 1);
  const entries: RewardEntry[] = [];
  for (const [id, qty] of itemQty) entries.push({ kind: "item", id, qty });
  for (const id of drops.artifactIds) entries.push({ kind: "artifact", id });
  for (const id of drops.abilityIds) entries.push({ kind: "ability", id, isNew: drops.newAbilityIds?.includes(id) });
  return entries;
}

export function ownedArtifactEntries(party: Character[]): { character: Character; instance: ArtifactInstance }[] {
  return party.flatMap((character) => character.equippedArtifacts.map((instance) => ({ character, instance })));
}

export function skillEntries(actor: Character): SkillDefinition[] {
  const form = activeFormId(actor);
  return actor.unlockedSkillIds
    .map((id) => getEffectiveSkill(getSkill(id), actor.level))
    .filter((skill) => skillInForm(skill, form))
    .map((skill) => (skill.slot === 0 ? withBasicAttackOverride(skill, actor) : skill));
}

/** The actor's class `rankTokens` status: its name, the stacks held and the most it can hold; null for a class without one. */
export function rankTokenStacks(actor: Character): { name: string; held: number; max: number } | null {
  const tokens = getClass(actor.classId).passiveSkill.rankTokens;
  if (!tokens) return null;
  const active = actor.activeStatusEffects.find((s) => s.statusEffectId === tokens.statusEffectId);
  const def = getStatusEffect(tokens.statusEffectId);
  return { name: statusDisplayName(def), held: active ? active.stacks ?? 1 : 0, max: def.maxStacks ?? 1 };
}

/** A basic attack needs an authored upgrade on its active override. */
export function canUpgradeSkill(actor: Character, skill: SkillDefinition): boolean {
  return (rankTokenStacks(actor)?.held ?? 0) >= rankTokenCost(actor, skill) && (skill.slot !== 0 || (basicAttackUpgrade(actor) !== undefined && (actor.cooldownsRemaining[skill.id] ?? 0) <= 0));
}

export function eventUiState(eventId: Id): UiState {
  const event = getEvent(eventId);
  switch (event.kind) {
    case "instantReward":
      return { kind: "eventInstantReward" };
    case "artifactShop":
      return { kind: "eventArtifactShop", viewingOfferIndex: null };
    case "cursedOffer":
      return { kind: "eventCursedOffer" };
    case "pairedOffer":
      return { kind: "eventPairedOffer" };
    case "fortuneExchange":
      return { kind: "eventFortuneExchange" };
    case "artifactSacrifice":
      return { kind: "eventArtifactSacrifice" };
    case "hpGamble":
    case "rescueGamble":
      return { kind: "eventHpGamble", gamble: event.kind };
    case "coinGamble":
      return { kind: "eventCoinGamble" };
    case "combatReward":
      return { kind: "eventCombatReward" };
    case "guardPair":
      return { kind: "eventGuardPair" };
    default:
      return { kind: "room" };
  }
}
