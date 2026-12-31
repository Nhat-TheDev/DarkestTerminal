import type { Id } from "./base";
import type { GameState } from "./state";

export type EventTier = "common" | "rare";

export type EventKind =
  | "instantReward"
  | "combatReward"
  /** Two elites drawn from every guard stand by a chest of Stardust: fought together for the chest, or left for free. */
  | "guardPair"
  /** Artifacts offered for coins, with paid refreshes. */
  | "artifactShop"
  | "hpGamble"
  /** One pre-rolled offer that may be Cursed, taken or declined. */
  | "cursedOffer"
  /** Two pre-rolled offers; the party takes one. */
  | "pairedOffer"
  /** An equipped artifact is given up for a roll of at least its rarity, for free. */
  | "artifactSacrifice"
  /** An equipped artifact, Cursed included, is traded for a roll of at least its rarity, for coins. */
  | "fortuneExchange"
  | "rescueGamble"
  | "coinGamble"
  /** Shown at a fixed point (the-gatekeeper), never rolled into a room. */
  | "scripted";

/** `outcome` is compared against `GameState.eventOutcomes[eventId]`. */
export interface EventOutcomeCondition {
  eventId: Id;
  outcome: string;
}

/** First match wins, so a more specific condition must come before a general one on the same event. */
export interface CrossEventVariant {
  when: EventOutcomeCondition[];
  match: "all" | "any";
  description: string;
}

export interface EventDefinition {
  id: Id;
  name: string;
  description: string;
  kind: EventKind;
  tier: EventTier;
  narration?: Record<string, string>;
  forceEquip?: boolean;
  minFloorDepth?: number;
  onceLifetime?: boolean;
  /** Grants an Artifact at no cost with no decline; every resolution counts toward `freeRewardsTakenCount`. */
  freeTake?: boolean;
  /** Never counts toward `loreExposureCount`. */
  noLoreExposure?: boolean;
  /** Rolls only once a retired character is recorded; `{{class}}` in its description names that character's class. */
  retiredCharacterEvent?: boolean;
  /** Its text and reflection escalate as `narrativeCounters[counter]` crosses the `events.*` balance values `thresholds` names (tier 1, 2, 3). */
  escalation?: { counter: keyof GameState["narrativeCounters"]; thresholds: [string, string, string] };
  /** The reflection shows only when `GameState.eventOutcomes[id]` holds this tag. */
  reflectionRequiresOutcome?: string;
  /** Leaves the roll pool for good once the founder falls. */
  removedOnFounderVictory?: boolean;
  noArtifactReward?: boolean;
  /** `instantReward` only: grant this artifact instead of rolling; ignored with `noArtifactReward`. */
  guaranteedArtifactId?: Id;
  guaranteedItems?: { itemId: Id; count: number }[];
  /** Replaces "Open the chest" on `eventInstantReward` for a scene that isn't a chest. */
  instantRewardActionLabel?: string;
  /** Scene in `data/backdrops.json` the Battlefield shows while this event stands outside any room (the Gatekeeper). */
  backdrop?: string;
  /** Replaces `description` from the 2nd encounter on; the object form branches on the last visit's outcome. */
  returnDescription?: string | Record<"won" | "lost" | "declined", string>;
  /** Appended to `returnDescription` by the party's dominant reflection stance; flavor only. */
  stanceEcho?: Partial<Record<ReflectionStance, string>>;
  /** Appended to a `returnDescription` visit once `eventOutcomes["camp-reflection"]` is "unaware"; `crossEventVariants` only cover the first meeting. */
  campReflectionUnawareEcho?: string;
  /** Replaces `description` once `narrativeCounters.guardianFightsSkipped` reaches 2. */
  chainBuildupDescription?: string;
  /** Replaces `description` at the forced threshold, where Skip is rejected. */
  chainForcedDescription?: string;
  /** Replaces `chainForcedDescription` once `guardianGrudgeFiredCount >= 1` and past `events.chainTier2MinFloorDepth`. */
  chainForced2Description?: string;
  /** Replaces `chainForced2Description` once `guardianGrudgeFiredCount >= 2` and past `events.chainTier3MinFloorDepth`. */
  chainForced3Description?: string;
  /** Replaces `description` once the event's `narrativeCounters` threshold is crossed; permanent. */
  chainEscalatedDescription?: string;
  /** Replaces `chainEscalatedDescription` past the tier-2 threshold and `events.chainTier2MinFloorDepth`; permanent. */
  chainEscalated2Description?: string;
  /** Replaces `chainEscalated2Description` past the tier-3 threshold and `events.chainTier3MinFloorDepth`; permanent. */
  chainEscalated3Description?: string;
  /** Checked after all chain states, before `descriptionVariants`. */
  crossEventVariants?: CrossEventVariant[];
  /** Picked uniformly with `description` as option 0, pinned per room via `Room.descriptionVariantIndex`. */
  descriptionVariants?: string[];
  /** `escalated*Prompt` shows when that escalation tier is what just resolved. */
  reflection?: {
    prompt: string;
    escalatedPrompt?: string;
    escalated2Prompt?: string;
    escalated3Prompt?: string;
    options: ReflectionOption[];
  };
}

export type ReflectionStance = "curious" | "wary" | "dismissive" | "devout" | "defiant";

export type ReflectionCondition =
  | { religionInParty: Id }
  | { counterAtLeast: { counter: keyof GameState["narrativeCounters"]; threshold: string } }
  | { lastGambleOutcome: "won" | "lost" | "declined" };

export type ReflectionEffectStat = "faith" | "fear" | "satiety" | "hp" | "mp";

export type ReflectionEffectSize = "small" | "medium" | "large";

export interface ReflectionEffect {
  stat: ReflectionEffectStat;
  size: ReflectionEffectSize;
  sign: 1 | -1;
  /** Defaults to the whole party; Faith and Satiety are always party-wide. */
  target?: "party" | "mostAfraid" | "mostHurt" | { religion: Id };
  /** The phrase of the answer text that shows this effect. */
  readFrom: string;
}

export interface ReflectionOutcome {
  /** Share of the roll; the plain outcomes of one answer sum to 1. */
  chance?: number;
  /** The first outcome whose conditions all hold is used; the plain ones are rolled otherwise. */
  when?: ReflectionCondition[];
  effects: ReflectionEffect[];
}

export interface ReflectionAnswer {
  text: string;
  /** All must hold for the answer to be shown. */
  requires?: ReflectionCondition[];
  /** The gesture eats or drinks; only then may an effect raise Satiety. */
  feeds?: boolean;
  outcomes: ReflectionOutcome[];
}

export interface ReflectionOption extends ReflectionAnswer {
  stance: ReflectionStance;
}

export interface ChoiceNarrationResult {
  coinsDelta?: number;
  faithDelta?: number;
  hpChanges?: { characterId: Id; name: string; before: number; after: number }[];
  offeredArtifacts?: { artifactId: Id; name: string }[];
  removedArtifacts?: { artifactId: Id; name: string }[];
  receivedItems?: { itemId: Id; name: string; count: number }[];
  gamble?: { round: number; potBefore: number; potAfter: number; outcome: "win" | "loss" | "banked" | "jackpot" };
  boon?: { religionId: Id; name: string; depth: number };
}

export interface PendingChoiceNarration {
  source: "event" | "temple";
  sourceId: Id;
  roomId: Id;
  floorDepth: number;
  caseKey: string;
  title: string;
  text: string;
  result: ChoiceNarrationResult;
}
