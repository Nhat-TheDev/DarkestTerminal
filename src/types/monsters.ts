import type { ArtifactShieldContribution } from "./items";
import type { Id } from "./base";
import type { UnitStyle } from "./characters";
import type { DamageType, ActiveStatusEffect } from "./skills";

/** Conditions a monster skill's `aiCondition` / `targetRules[].if` and a weight table's `weightRules[].if` can test; every field present must hold (`monsterAiRules.ts`). */
export interface MonsterAiPredicate {
  selfHpBelowPercent?: number;
  selfHasStatusId?: Id;
  selfLacksStatusId?: Id;
  targetHasStatusId?: Id;
  targetLacksStatusId?: Id;
  targetHpBelowPercent?: number;
  targetsBelowHpPercent?: number;
  atLeast?: number;
  alliesFewerThan?: number;
  alliesAtLeast?: number;
}

/** Multiplies a candidate target's weight by `weightMultiplier` while `if` holds. */
export interface MonsterAiRule {
  if: MonsterAiPredicate;
  weightMultiplier: number;
}

/** While `if` holds, `weights` replace the entries of the same name in the table the rule belongs to. The first rule that holds is the only one used. */
export interface MonsterWeightRule {
  if: MonsterAiPredicate;
  weights: Record<string, number>;
}

/** From `hpBelowPercent` of max HP down, `weights` replace the tier's action table; `onEnterSkillId` is cast on the turn the phase is entered. */
export interface MonsterPhase {
  fillMeterOnEntry?: boolean;
  tier: MonsterTier;
  hpBelowPercent: number;
  weights: Record<string, number>;
  /** Rules over this phase's own `weights`; the tier's rules no longer apply. */
  weightRules?: MonsterWeightRule[];
  onEnterSkillId?: Id;
}

/**
 * One HP bar of a boss that fights in bars: it holds `hpMultiplier` of the boss's scaled max HP, and emptying it starts the next bar
 * with that bar's own `weights`, entry cast and telegraph. Emptying the last bar kills. A bar without `bossTelegraph` uses the archetype's.
 */
export interface MonsterBar {
  /** Charge at spawn or immediately after this bar's entry action. */
  startingMeter?: number;
  /** Permanent increase on entering the last bar, relative to unmodified attack. */
  attackBonusPercent?: number;
  /** Hold at 1 HP until the entry turn. A buff takes effect at the break, an action on that turn. */
  protectedEntry?: "buff" | "action";
  expireOnExitStatusId?: Id;
  hpMultiplier: number;
  /** Replaces the boss tier's `actionWeights`; absent means the tier's own. */
  weights?: Record<string, number>;
  /** Rules over this bar's own `weights`; the tier's rules apply only on a bar without `weights`. */
  weightRules?: MonsterWeightRule[];
  onEnterSkillId?: Id;
  bossTelegraph?: BossTelegraph;
}

export interface BossTelegraph {
  skillId: Id;
  meterLength: number;
}

export interface MonsterShellDefinition {
  shieldStatusId: Id;
  brokenStatusId: Id;
  breakStatusId: Id;
  breakDurationTurns: number;
  reformAfterOwnTurns: number;
}

/** The runtime state of a monster's shell. */
export interface MonsterShellState {
  state: "intact" | "broken";
  ownTurnsSinceBreak: number;
}

/** Whether a fighter strikes from close or from afar — the `range` targeting factor matches a monster's attack against its target's. */
export type AttackRange = "melee" | "ranged";

/** A key of `targeting.profiles` in `data/balance-config.json`. `"defensive"` also turns on the normal-tier low-HP self-skill branch (`runMonsterTurn`). */
export type MonsterAiPattern = string;

/** Its `monsterGrowthWeights` sum to 3 and split what a monster's speed and accuracy leave of `monsterGrowthTotal`. */
export type MonsterType = "balanced" | "tanky" | "armored" | "striker" | "glass" | "bruiser" | "sentinel";

export interface RaceProfile {
  // Recommended 10-100 per entry; the merged race+subRace+traits value is clamped to 0-100.
  resistPercent?: Partial<Record<DamageType, number>>;
  // Recommended 10-50 per entry; the merged value is clamped to 0-100.
  weakPercent?: Partial<Record<DamageType, number>>;
  statBuff?: {
    maxHpPercent?: number;
    attackPercent?: number;
    defensePercent?: number;
    speedFlat?: number;
  };
}

export interface SubRaceDefinition {
  id: Id;
  name: string;
  /** resistPercent/weakPercent keys override the parent race's; statBuff fields add to it. */
  profile: RaceProfile;
}

export interface RaceDefinition {
  id: Id;
  name: string;
  profile: RaceProfile;
  subRaces: SubRaceDefinition[]; // 1-3 entries
}

export interface TraitDefinition {
  id: Id;
  name: string;
  profile: RaceProfile; // added on top of the resolved race+subRace profile
}

export interface MonsterArchetype {
  /** Inflicted on the opposing hero after direct HP loss in either direction. */
  contactStatus?: { statusEffectId: Id; durationTurns: number };
  id: Id;
  name: string;
  style: UnitStyle;
  description: string;
  baseHp: number;
  baseAttack: number;
  baseDefense: number;
  baseSpeed: number;
  baseAccuracy: number;
  monsterType: MonsterType;
  aiPattern: MonsterAiPattern;
  /** How its basic attack, and any skill without its own `attackRange`, reaches a target. */
  attackRange: AttackRange;
  /** Exactly one of `["normal"]`, `["normal","elite","boss"]`, `["elite","boss"]`, or `["boss"]` with `finalBoss`; must match `actionWeights`' keys. */
  roles: MonsterTier[];
  /** Never enters any random roll. */
  finalBoss?: boolean;
  /** A skill is usable at a tier when that tier's `actionWeights` name it. */
  skillIds: Id[];
  expReward: number;
  /** Elite/boss phases: each replaces its tier's weights once HP falls below its threshold. */
  phases?: MonsterPhase[];
  /** `"random"`: targets are picked uniformly, ignoring aggro. */
  targeting?: "random";
  /** A breakable shell the monster carries from spawn. */
  shell?: MonsterShellDefinition;
  /** Boss only: the telegraph its meter releases once `meterLength` icons have filled. Never in an action-weight tier. */
  bossTelegraph?: BossTelegraph;
  /** Boss only: its max HP at `percent` of what its tier and depth give, `percentPerTenFloors` points more (or fewer, below 0) for every ten floors past `minFloor`, up to the checkpoint. */
  bossHp?: { percent: number; percentPerTenFloors?: number };
  /** Shapes HP and attack growth between minFloor and the checkpoint. Defaults to linear. */
  bossGrowthExponent?: number;
  /** Percent of scaled attack at minFloor, then percentage points per ten floors to the checkpoint. */
  bossAttack?: { percent: number; percentPerTenFloors?: number };
  /** Boss only: fights in HP bars instead of `phases`; at least two. */
  bars?: MonsterBar[];
  powerTier?: "weak" | "medium" | "strong";
  /** Guards only: how hard it is as one of an elite pair, 1 to 10. */
  strength?: number;
  /** Per tier: "basicAttack" or a `skillIds` id mapped to its relative weight, 0 to 100 in steps of 5; validated on load. */
  actionWeights?: Partial<Record<MonsterTier, Record<string, number>>>;
  /** Per tier: rules over that tier's `actionWeights`. */
  weightRules?: Partial<Record<MonsterTier, MonsterWeightRule[]>>;
  race: Id;
  subRace?: Id;        // must belong to that race's subRaces if present
  traitIds?: Id[];      // default []
  /** Multiple of 10; never picked at random below this depth. Absent only on the final boss. */
  minFloor?: number;
}

export type MonsterTier = "normal" | "elite" | "boss";

export interface Monster {
  /** `idleTurns` counts its turns since a cast last built or spent it. */
  toxicity?: { value: number; idleTurns: number };
  /** The most `quartersGone` has read after a loss of HP. */
  quartersLost?: number;
  id: Id;
  artifactTerminalDeath?: true;
  archetypeId: Id;
  name: string;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  tier: MonsterTier;
  monsterType: MonsterType;
  aiPattern: MonsterAiPattern;
  race: Id;
  subRace?: Id;
  traitIds?: Id[];
  activeStatusEffects: ActiveStatusEffect[];
  artifactShields?: ArtifactShieldContribution[];
  expReward: number;
  /** Turns left on each skill's cooldown. */
  skillCooldowns?: Record<Id, number>;
  /** How many times each skill with `usesPerCombat` has been cast. */
  skillUses?: Record<Id, number>;
  /** Indexes into the archetype's `phases` already entered. */
  enteredPhaseIndexes?: number[];
  /** Filled icons of a boss's telegraph meter; absent means empty. */
  telegraphMeter?: number;
  /** A boss with `bars`: the bar it is on (absent means the first) and the scaled max HP every bar's size is a share of. */
  barIndex?: number;
  barBaseHp?: number;
  /** Set when a bar emptied and the next bar's entry has not happened yet. */
  barEntryPending?: boolean;
  /** The monster that summoned this one; it falls when its summoner does. */
  summonerId?: Id;
  /** Present on a shell bearer. */
  shell?: MonsterShellState;
  /** HP each attacker has taken off this monster this combat, by attacker id, fading every round (`targeting.damageMemoryDecay`). */
  damageTakenFrom?: Record<Id, number>;
  /** Consumed after deaths resolve; a restored boss bar or a revival is not a kill. */
  pendingKillSourceId?: Id;
}
