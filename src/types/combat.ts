import type { ArtifactShieldContribution } from "./items";
import type { Id } from "./base";
import type { Character, CharacterForm, DiceCommand } from "./characters";
import type { MonsterShellState, AttackRange } from "./monsters";
import type { SummonHealTriage, ActiveStatusEffect } from "./skills";

/** Player-side combatant from a skill; gone once `actionsTaken` reaches `maxActions` (a stunned turn doesn't count) or `hp` hits 0. */
export interface Summon {
  hostileDeath?: true;
  id: Id;
  ownerId: Id;
  archetypeId: Id;
  lockedTargetId?: Id;
  name: string;
  hp: number;
  maxHp: number;
  spawnMaxHp?: number;
  attack: number;
  defense: number;
  magicPower: number;
  aggro: number;
  speed: number;
  activeStatusEffects: ActiveStatusEffect[];
  artifactShields?: ArtifactShieldContribution[];
  actionsTaken: number;
  maxActions: number;
  coreCost?: number;
  /** Rounds left before the summon ends, from `SummonCast.lifeTurns`. */
  lifeTurnsLeft?: number;
  /** Spawned by the owner's passive: it doesn't count toward the minion cap, and a recast replaces it only at the clone cap. */
  fromPassive?: boolean;
  /** The round it last attacked on its own turn; it cannot echo afterwards. */
  attackedRound?: number;
  /** The round it last echoed; its own turn then passes without an attack. */
  echoedRound?: number;
  /** Frozen from `SummonCast.onDeath` at spawn; `offensiveStatOverride` is the owner's stat at cast time. */
  deathBurst?: {
    amount: number;
    offenseMultiplierPercent: number;
    offensiveStatOverride: number;
    statusEffectId?: Id;
    statusEffectChance: number;
    durationTurns?: number;
    target?: "all" | "random";
  };
  /** Frozen from the casting skill's rank. Older summoned units use their normal weighted choice. */
  healTriage?: SummonHealTriage;
  /** Frozen from `SummonCast.burstsWhenEvicted` at spawn. */
  burstsWhenEvicted?: boolean;
}

export interface SummonArchetype {
  amplifyLinkedAura?: true;
  id: Id;
  name: string;
  /** The battlefield label while the summon holds its owner's slot. */
  abbr: string;
  /** Independent of the owner's speed; its first action, right after the cast, ignores speed. */
  speed: number;
  /** Whether a monster sees it as a melee or a ranged fighter (the `range` targeting factor). */
  attackRange: AttackRange;
  /** Same as `MonsterArchetype.actionWeights`, without the tier level. */
  actionWeights?: Record<string, number>;
  signatureSkillIds?: Id[];
  targetLowestHp?: boolean;
  targetPull?: number;
  /** Never acts and `actionsTaken` never increments, so it only leaves by dying. */
  passive?: boolean;
  /** `chance` is 0-1. */
  basicAttackOnHit?: { statusEffectId: Id; chance: number; durationTurns: number };
}

export type CombatantRef = { kind: "character"; id: Id } | { kind: "monster"; id: Id } | { kind: "summon"; id: Id };

export interface Combatant {
  ref: CombatantRef;
  speed: number;
}

/** A Command cast (`commandSummons`): which of the caster's minions it orders, and which of that minion's signature skills it casts. */
export interface CommandOrder {
  summonId: Id;
  skillId: Id;
}

export type ActionSource = { kind: "skill"; skillId: Id; command?: CommandOrder } | { kind: "item"; itemId: Id };

export interface QueuedAction {
  actor: CombatantRef;
  source: ActionSource;
  targets: CombatantRef[];
  /** Spends a rank token: the skill resolves one rank higher. */
  upgraded?: boolean;
  /** Rank tokens taken out of the pool for this upgrade, spent when it is performed. */
  reservedTokens?: number;
  summonCastId?: Id;
  /** The shape picked for a `shiftForm` cast. */
  formId?: Id;
  /** The Dice command switched on for this cast, paid when it is performed. */
  diceCommand?: DiceCommand;
}

export type LogEntryKind = "attack" | "heal" | "buff" | "debuff" | "item" | "death" | "info";

export interface CombatantSnapshot {
  id: Id;
  hp: number;
  maxHp: number;
  isAlive: boolean;
  level?: number;
  mp?: number;
  maxMp?: number;
  /** Characters only. */
  fear?: number;
  activeStatusEffects?: ActiveStatusEffect[];
  /** Characters only. */
  form?: CharacterForm;
  /** Monsters only: the state of a shell bearer's shell. */
  shell?: MonsterShellState;
  /** Monsters only: filled icons of a boss's telegraph meter. */
  telegraphMeter?: number;
  /** Monsters only: the bar a boss with `bars` is on. */
  barIndex?: number;
  /** Monsters only. */
  toxicity?: number;
  /** Summons only. */
  actionsLeft?: number;
}

export interface PartyStateSnapshot {
  coins: number;
  partyExp: number;
  satiety: number;
  /** The party resource's value; absent when the fight has none. */
  partyResource?: number;
}

/**
 * One actor's action (or one actor-less tick block); every `LogEntry` it produces shares this object.
 * The actor and role ids represent a summon by its owner.
 */
export interface LogSession {
  /** Index in `CombatState.log` of its first entry; stable across a save round trip. */
  id: number;
  actorId: Id | null;
  /** Opposing-side targets of a damaging skill, hit or missed. */
  attackedIds: Id[];
  /** Opposing-side targets of a skill with no damage. */
  debuffedIds: Id[];
  buffedIds: Id[];
  healedIds: Id[];
  /** Opposing-side targets whose attack or debuff missed or was dodged. */
  missedIds: Id[];
  /** Healed by lifesteal, not by any other self-heal. */
  lifestealIds: Id[];
  /** DoT sessions only: units a damage tick actually lowered. */
  tickDamageIds: Id[];
  buffLostIds: Id[];
  /** Stunned, too afraid to act, or interrupted by an Overwatch shot. */
  lostTurnIds: Id[];
  /** Owners whose summon took part; not set for the session that summons it. */
  summonIds: Id[];
  /** The acting summon's instance id. */
  summonActorId?: Id;
  /** Instance ids of summons that took part in the session. */
  summonParticipantIds?: Id[];
  /** Lit without a role: DoT ticks, dying damage, an artifact's bearer, an expiring summon's owner. */
  affectedIds: Id[];
  /** Shown a beat after the character's other changes. */
  fearChangedIds: Id[];
  debuffLandedIds: Id[];
  dotLandedIds: Id[];
  /** Fully resisted a DoT by race; filled from the entries' `statusImmuneOf`. */
  immuneIds: Id[];
  /** What an actor-less session was, so its lit units get the matching icon. */
  cause?: "dot" | "dying" | "artifact" | "fear";
}

export type PhysicalAttackVisual = "thrust" | "slash" | "blunt";

export interface CombatEffectCue {
  damage?: number;
  targetId: Id;
  sourceId?: Id;
  visual: string;
}

export interface HitMark {
  amount: number;
  /** Absent = the target took all of `amount`; a hit after the target has fallen, or one a shield took whole, is all overkill. */
  overkill?: number;
  crit?: true;
}

export interface LogEntry {
  text: string;
  kind: LogEntryKind;
  snapshot?: CombatantSnapshot[];
  partySnapshot?: PartyStateSnapshot;
  session?: LogSession;
  /** On the first entry of each interrupted run, the summon participants in that run. */
  summonParticipantIds?: Id[];
  /** Carries a session that has no line to show; never rendered. */
  hidden?: true;
  /** Direct hits only, not damage-over-time ticks. */
  hit?: HitMark & { targetId: Id; sourceId?: Id; visual?: string };
  effect?: CombatEffectCue;
  healCritOf?: Id;
  /** Unit (a summon's owner) that lost a status whose `statusRole` is "buff". */
  buffLostOf?: Id;
  buffLostOfSummon?: true;
  /** Opposing-side unit (a summon's owner) a debuff or DoT landed on. */
  statusLandedOf?: Id;
  statusLanded?: "debuff" | "dot";
  /** Opposing-side unit immune to the DoT aimed at it. */
  statusImmuneOf?: Id;
}

export interface CombatState {
  roomId: Id;
  partyResource?: { ownerId: Id; value: number };
  /** Per character, the `SummonCast` id rolled for this round's variant of a `summonCastIds` skill. */
  rolledSummonCasts?: Record<Id, Id>;
  combatants: Combatant[];
  roundNumber: number;
  /** Statuses laid on the battlefield itself rather than on an actor (a mine); each placement is its own entry, in the order placed. */
  field?: ActiveStatusEffect[];
  /** The round each Watchful bearer last took a hit for an ally; it fires at most once per round. */
  watchfulRound?: Record<Id, number>;
  /** Hits each owner's clones took in its latest substituting round. */
  substitutions?: Record<Id, { round: number; uses: number }>;
  /** Blows shared by each sharer in its latest sharing round. */
  damageShares?: Record<Id, { round: number; uses: number }>;
  phase: "command" | "resolution" | "over";
  queuedActions: QueuedAction[];
  turnQueue: CombatantRef[];
  activeTurnIndex: number;
  isBossFight: boolean;
  log: LogEntry[];
  roundStartSnapshot?: CombatantSnapshot[];
  roundStartPartySnapshot?: PartyStateSnapshot;
  /** Snapshots keep showing departed summons: HP unchanged for a fade-away, 0 for a death. */
  departedSummons?: { id: Id; hp: number; maxHp: number }[];
  /** Transient: built while an actor's turn runs (`runInSession`). */
  activeSession?: LogSession;
  /** Characters whose player chose, this round, to keep channeling rather than break the channel. */
  heldChannelIds?: Id[];
  outcome?: "victory" | "defeat";
}
