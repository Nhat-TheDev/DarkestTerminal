import type { Id, SurvivalStats, CoinFlip } from "./base";
import type { FaceStat } from "./characters";
import type { MonsterAiPredicate, MonsterAiRule, AttackRange } from "./monsters";

export type SkillEffectKind =
  | "damage"
  | "heal"
  | "restoreMp"
  | "applyStatusEffect"
  | "removeStatusEffect"
  | "modifyStat"
  | "modifyCombatStat"
  | "summon"
  | "summonMonster"
  | "commandSummons"
  | "throwDice"
  | "detonateDevices"
  | "shiftForm"
  | "overlayForm"
  | "placeFieldStatus";

export type DamageType = "physical" | "magic" | "fire" | "ice" | "lightning" | "poison" | "bleed" | "holy";

export type CombatStat = "attack" | "defense" | "aggro" | "speed" | "accuracy" | "magicPower" | "maxHp";

export type CombatRole = "attack" | "magic" | "guard";

export interface PartyResourceDefinition {
  name: string;
  start: number;
  max: number;
  /** Share of each fear gain the resource soaks. */
  absorbedFearPercent: number;
  /** Fear soaked per point spent. */
  fearPerPoint: number;
  /** Lost per monster direct hit on a party character. */
  drainPerHit: number;
  /** Gained per own-class skill cast in slots 1-6 and per channel pulse. */
  gainPerCast: number;
}

export interface SkillEffect {
  kind: SkillEffectKind;
  /** For `applyStatusEffect`, in place of `statusEffectId`: the status a character target gets for its class `combatRole`. */
  statusByTargetRole?: Record<CombatRole, Id>;
  /** For `shiftForm`: the shapes the caster may take, one chosen when the cast is queued; `buffStatusId` lands with the new form for `buffDurationTurns`. */
  formChoices?: { formId: Id; buffStatusId: Id; buffDurationTurns: number }[];
  /** For `overlayForm`: the overlay the caster takes over its shape for `durationTurns` of its own turns. */
  formId?: Id;
  scalesWithEnemyCount?: { percentPerExtraEnemy: number; maxPercent: number };
  /** Damage multiplier percent against a monster with a `summonerId`. */
  summonedMonsterDamagePercent?: number;
  animation?: string | null;
  amount?: number;
  /** "satiety" is party-wide, so resolving it needs the GameState. */
  stat?: keyof SurvivalStats | "satiety";
  /** For a `modifyStat` effect: also moves the stat this percent of its current value, in `amount`'s direction. */
  percentOfCurrent?: number;
  combatStat?: CombatStat;
  statusEffectId?: Id;
  /** Applied with `statusEffectId` under the same roll, so a multi-status proc lands or misses together. */
  alsoApplyStatusEffectIds?: Id[];
  /** For `applyStatusEffect`: heal immediately for one tick of the primary status, without spending a turn of its duration. */
  healOnApply?: boolean;
  /** Once the status lands, picks the level of its `rankOf` family by these weights; index 0 is `statusEffectId` itself, index 1 its `rankLevel` 2, and so on. */
  rankWeights?: number[];
  chance?: number;
  /** What this effect takes on against a target its skill's `toxicity` reaction fires on. */
  onReaction?: {
    chance?: number;
    rankWeights?: number[];
    /** A status the target gets right before the effect. */
    precededBy?: { statusEffectId: Id; durationTurns: number };
    /** Added to both ends of `hitCountRange`. */
    extraHits?: number;
  };
  /** Skips this effect unless the target carries this status when it resolves. */
  requiresTargetStatusId?: Id;
  requiresTargetControl?: boolean;
  ignoreDefensePercent?: number;
  lifestealPercent?: number;
  /** For a `damage` effect with `lifestealPercent`: every other living party member also heals this percent of the lifesteal the hit drew (before the caster's own missing-HP cap). */
  lifestealPartySharePercent?: number;
  /** For a `damage` effect: `offenseMultiplierPercent` scales the caster's attack plus magic power, not just one of them. */
  scalesWithAttackAndMagic?: boolean;
  /** Repeated by each pulse of a channel of this skill, alongside its heal and damage effects. */
  repeatsOnChannelPulse?: boolean;
  /** Percent of the caster's attack/magicPower used before mitigation; absent = 100. */
  offenseMultiplierPercent?: number;
  /** On a `damage` tick, adds `target.maxHp * maxHpPercent / 100` to `amount`; on a `heal`, floors `amount` at that value. */
  maxHpPercent?: number;
  critChance?: number;
  /** Absent = `BALANCE.combat.defaultCritMultiplierPercent`. */
  critMultiplierPercent?: number;
  /** On success the effect resolves a second time against the same target. */
  extraHitChance?: number;
  /** Sequential hits, each followed by its own status roll. */
  hitCount?: number;
  onHitStatus?: { statusEffectId: Id; chance: number; durationTurns: number; animation?: string | null };
  /** For an `allEnemies` damage effect: hits per enemy, rolled per enemy, inclusive. Absent = 1. */
  hitCountRange?: { min: number; max: number };
  /** Damage multiplier `1 + stacks * percentPerStack / 100`, counting the target's stacks of `statusEffectId`. */
  scalesWithStatusStacks?: { statusEffectId: Id; percentPerStack: number };
  /** Recasting the same archetype replaces the owner's summon; another archetype is added up to the minion cap (default 1), evicting the oldest. */
  summonCastId?: Id;
  /** Turns this application lasts (also for `alsoApplyStatusEffectIds`); absent = 1. */
  durationTurns?: number;
  /** Turns the status an on-hit rider applies lasts on each hit target; absent = 1. */
  independentOfDirectHit?: true;
  onHitDurationTurns?: number;
  /** Per-effect target override; only `self`/`all*` kinds resolve, a `single*` override is skipped. `randomOtherEnemy` lands on one random living, targetable enemy other than the skill's first target, or on that target when it is the only one. */
  target?: SkillTarget | "randomOtherEnemy";
  /** Filters the skill's already-resolved targets by side, relative to `isPlayerSide`, not the caster. */
  appliesToRelation?: "ally" | "enemy";
  /** For `modifyCombatStat`: delta is the larger magnitude of `amount` or `actorStat * minPercent / 100`, sign kept. */
  minPercent?: number;
  /** Absent = "physical". */
  damageType?: DamageType;
  /** The status expires with the summon this skill casts; the `summon` effect must resolve first. */
  linksToCasterSummon?: boolean;
  excludesSummonTargets?: boolean;
  /** For `summonMonster`: the normal-role archetype spawned into the running combat. */
  monsterArchetypeId?: Id;
  /** For `summonMonster`: how many to spawn, before the per-summoner cap. */
  count?: number;
  /** Monster skills only, on a `damage` effect: raises its damage by `percentPerAlly` for each other living monster beside the caster. */
  scalesWithAllyCount?: { percentPerAlly: number };
  /** For a `damage` effect: adds `percentPerDebuff` to its offense multiplier for each harmful status the target carries when the hit lands (a stackable status counts once). */
  scalesWithDebuffCount?: { percentPerDebuff: number };
  /** One die's faces, as percents of the effect's damage. On a `damage` effect one face is rolled per cast; on a `throwDice` effect one face is rolled per die thrown. */
  damageRollFaces?: number[];
  /** For `throwDice`: every second die scales off magic power (`damageType: "magic"`) instead of attack. */
  alternatesWithMagic?: boolean;
  /** For `applyStatusEffect`: how many stacks one application adds, rolled within the range (a stackable status). */
  stackCount?: { min: number; max: number };
  /** For `applyStatusEffect` with `stackCount`: each stack past the status's `maxStacks` strikes another random enemy instead, at most `maxHitsPerTarget` times each. */
  overflowDamage?: { amount: number; offenseMultiplierPercent: number; maxHitsPerTarget: number };
  /** For `removeStatusEffect`: takes off this many stacks of `statusEffectId` rather than the whole status. */
  stacks?: number;
  /** For `removeStatusEffect`: takes off every harmful damage-over-time status the target carries. */
  removesHarmfulDots?: boolean;
  /** For `heal`: adds this percent of the caster's own max HP. */
  casterMaxHpPercent?: number;
  /** For `heal`: raises the heal by up to `maxBonusPercent`, growing evenly as the recipient's HP falls from full to `fullBonusBelowHpPercent` of its max. */
  lowHpHealBonus?: { maxBonusPercent: number; fullBonusBelowHpPercent: number };
  /** For `heal`: raises the heal by up to `maxBonusPercent`, growing evenly as the recipient's fear rises from 0 to `fullBonusAtFear`. */
  highFearHealBonus?: { maxBonusPercent: number; fullBonusAtFear: number };
  /** Leaves the caster out of this effect when the skill's own target includes it (Battle Ballad's "the rest of the party"). */
  excludesCaster?: boolean;
  /** For `commandSummons`: the commanded minion skill's damage and healing, both flat and scaled, at this percent. */
  powerPercent?: number;
  /** For `summon`: the pool of `SummonCast` ids this round's variant is rolled from. */
  summonCastIds?: Id[];
}

export type SummonSourceStat = "maxHp" | "attack" | "defense" | "magicPower";

/** Value = `base + percent / 100 * owner[sourceStat]`; a tuple `percent` is indexed by the casting skill's rank. */
export interface SummonStatFormula {
  base: number;
  percent: number | [number, number, number] | [number, number, number, number];
  sourceStat: SummonSourceStat;
}

/** Replaces the normal weighted choice with HP-based healing priorities. */
export interface SummonHealTriage {
  singleSkillId: Id;
  partySkillId: Id;
  criticalHpPercent: number;
  groupMissingHpPercent: number;
  groupMinAllies: number;
}

/** Shared by a skill's ranks; the effective rank picks from any per-rank tuple. */
export interface SummonCast {
  durationGroup?: Id;
  id: Id;
  skillId: Id;
  archetypeId: Id;
  maxActions: number;
  coreCost?: number;
  maxActivePerType?: number;
  /** Rounds the summon lasts; it ends, with its burst, at the end of the round that uses the last one. */
  lifeTurns?: number;
  /** A second cast of this archetype stays beside the first instead of replacing it. */
  stacksWithSameType?: boolean;
  /** The burst also fires when the summon is replaced by a newer one. */
  burstsWhenEvicted?: boolean;
  /** Frozen onto the summon only when its cast rank reaches `fromRank`. */
  healTriage?: SummonHealTriage & { fromRank: 1 | 2 | 3 };
  stat: Record<SummonSourceStat, SummonStatFormula>;
  aggro: number;
  /** AoE burst when the summon dies or runs out of `maxActions`, never on dismiss/replace (unless `burstsWhenEvicted`); tuples resolve by rank and are frozen onto `Summon.deathBurst` at spawn. */
  onDeath?: {
    offenseMultiplierPercent: number | [number, number, number] | [number, number, number, number];
    amount: number | [number, number, number] | [number, number, number, number];
    sourceStat: SummonSourceStat;
    statusEffectId?: Id;
    statusEffectChance: number | [number, number, number] | [number, number, number, number];
    durationTurns?: number;
    /** Who the burst hits: every enemy or one random enemy. */
    target?: "all" | "random";
  };
}

export type SkillTarget =
  | "self"
  | "singleAlly"
  | "allAllies"
  | "singleEnemy"
  | "allEnemies"
  | "singleAllyOrEnemy"
  | "allAlliesAndEnemies";

export interface SkillRankDefinition {
  rank: 1 | 2 | 3;
  unlockLevel: number;
  mpCost: number;
  effects?: SkillEffect[];
}

export interface SkillDefinition {
  id: Id;
  name: string;
  description: string;
  shortDescription?: string;
  mpCost: number;
  target: SkillTarget;
  effects?: SkillEffect[];
  slot: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  unlockLevel: number;
  /** The forms in which the skill shows and can be queued; absent = every form. */
  forms?: Id[];
  /** Set only on the stand-in skill for a used item: item damage and heals never crit. */
  fromItem?: true;
  usesPerCombat?: number;
  cooldownTurns?: number;
  sharedCooldownWith?: Id;
  isUltimate?: boolean;
  fieldAfterCast?: { statusEffectId: Id; durationTurns: number; count: number };
  isBuff?: boolean;
  isMagic?: boolean;
  ranks?: SkillRankDefinition[];
  upgradeEffects?: SkillEffect[];
  /** Toxicity each cast builds on a monster it hits, or spends on one that was full, with the reaction that goes with it. */
  toxicity?: { build: number; spend: number; reaction: { name: string; procChanceBonusPercent?: number } };
  conditionalBonus?: { requiresStatusId: Id; ignoreDefensePercentBonus: number; consumesStatus?: boolean };
  /** Bonus damage while the target's HP is below `hpPercentThreshold` of its maxHp; unrelated to the Boss execute charge. */
  executeBonus?: { hpPercentThreshold: number; bonusDamagePercent?: number; bonusDamageFlat?: number };
  /** While the caster's HP is below `hpPercentThreshold` (of its own maxHp) when the skill resolves, every `damage` effect gains `offenseMultiplierPercentBonus` and heals the caster for `lifestealPercent` of what it deals. */
  casterHpBelowBonus?: { hpPercentThreshold: number; offenseMultiplierPercentBonus: number; lifestealPercent?: number };
  /** The cast rolls one die: `winFromFace` or higher resolves the skill; lower deals no damage and applies `loseSelfStatuses`. */
  coinFlip?: CoinFlip;
  /** The face Switch Faces forces and the die's face bonus reads; absent = either face. */
  preferredFace?: FaceStat;
  /** What the cast's one die does besides scaling damage (`damageRollFaces`), one entry per face. */
  die?: {
    /** Percentage points added to that status's chance, kept within 0-100%. */
    chanceShift?: { statusEffectId: Id; points: number[] };
    /** Percent of each applied status's strength. */
    potencyPercents?: number[];
    /** Points added to either of the above when the cast's face is `preferredFace`. */
    preferredFaceBonus?: number;
  };
  /** Dice added to the caster's hand once the skill is cast (`CharacterClass.dice`), up to the hand's limit. */
  grantsDice?: number;
  /** Initiative every other character of the party has while this skill is queued. */
  allyInitiativeBonus?: number;
  /** Initiative the caster has while this skill is queued. */
  initiativeBonus?: number;
  /** HP the cast costs on top of its MP, as a percent of max HP: `atFullHpPercent` at full HP, falling evenly to `atLowHpPercent` at `lowHpBelowPercent` of max HP and below. It never drops the caster below 1 HP. */
  hpCost?: { atFullHpPercent: number; atLowHpPercent: number; lowHpBelowPercent: number };
  /** Lands on enemies with no accuracy roll and cannot be dodged, without being an ultimate. */
  alwaysHits?: boolean;
  /** A `singleAlly` skill that cannot be cast on the caster. */
  targetsOtherAlliesOnly?: boolean;
  /** Monster skills only: the skill is a candidate only while this holds (`monsterAiRules.ts`). */
  aiCondition?: MonsterAiPredicate;
  /** Monster skills only: each matching rule multiplies a candidate target's weight. */
  targetRules?: MonsterAiRule[];
  /** Monster skills only: how this skill reaches its target for the `range` targeting factor, in place of the archetype's own `attackRange`. Absent = the archetype's. */
  attackRange?: AttackRange;
  /** Monster skills only: a charge turn that locks its target(s), then releases on the monster's next unstunned turn. */
  telegraph?: boolean;
  /** Attack percentage points added to a telegraph for each living summon it consumes. */
  sacrificeSummonsAttackPercent?: number;
  /** Monster skills only: before the skill lands, each living, unstunned ally of the caster strikes one of its targets for this share of its own attack. */
  alliesStrikeFirst?: { offenseMultiplierPercent: number };
  /** Monster skills only, on a `singleEnemy` skill: each living ally of the caster adds one more distinct target. */
  extraTargetPerAlly?: boolean;
  /** Monster skills only: nobody can step in front of the target. */
  cannotBeIntercepted?: boolean;
  /** Monster skills only: effects resolved on the caster when its boss meter fills the icon before the last. */
  chargeEffects?: SkillEffect[];
  /** Monster skills only, on a `singleEnemy` skill: hits this many distinct enemies. */
  targetCount?: { min: number; max: number };
  /** Monster skills only: the cooldown the skill starts the fight on, so it cannot open the fight. */
  initialCooldownTurns?: number;
}

export interface StatusEffectDefinition {
  artifactDirectExposurePercent?: number;
  /** More direct damage of the hero who carries it. */
  directDamagePercent?: number;
  dotCategory?: "hex";
  ignoreStatusResistance?: true;
  /** Also satisfies a call for this status, and counts as one stack of it. */
  countsAs?: Id;
  trackStackSources?: true;
  durationGroup?: Id;
  id: Id;
  removeOnDirectHit?: boolean;
  outlastsChannelBreak?: boolean;
  /** Each time the bearer uses a skill it may lose the action and hurt itself for `amount` plus `maxHpPercent` of its max HP. */
  selfHarmOnAct?: { chance: number; amount: number; maxHpPercent: number };
  /**
   * Blows up on the bearer's side when the status expires, its bearer dies or it is set off; strength is frozen when placed.
   * The bearer takes the full blast, every other enemy `splashPercent` of it.
   */
  detonation?: { animation?: string | null; amount: number; offenseMultiplierPercent: number; splashPercent: number; damageType?: DamageType; isMagic?: boolean; statusEffectId?: Id; statusChance?: number; statusDurationTurns?: number };
  /**
   * Laid on the battlefield by `placeFieldStatus` (a mine). After each damaging monster action every such entry rolls `chance`;
   * on a hit the monster that acted takes all the caster's mines as one volley, each `primary`, every other enemy
   * `splashPercent` of each, and those mines leave the field.
   */
  stepTrigger?: { animation?: string | null; chance: number; primary: { amount: number; offenseMultiplierPercent: number }; splashPercent: number; damageType?: DamageType; isMagic?: boolean; singleOnAnyAction?: boolean; statusEffectId?: Id; statusDurationTurns?: number };
  /** A cleanse (a `removeStatusEffect` that names no status) passes over this one. */
  uncleansable?: boolean;
  /** Every application adds its own entry, with its own turns, instead of refreshing or replacing the one already on the bearer. */
  separateInstances?: boolean;
  /** When several entries of a `detonation` or `stepTrigger` status go off together, each one after the first deals this percent less than the one before it. */
  volleyFalloffPercent?: number;
  /** Makes the status a shield: it absorbs direct damage up to `amount` plus `percent` of the source's current `stat`, fixed when it lands, then ends. Never stackable. */
  shield?: {
    amount: number;
    percent: number;
    stat: CombatStat;
    endsWithOverlay?: boolean;
    onAbsorb?: { amount: number; offenseMultiplierPercent: number; damageType: DamageType; animation?: string | null };
  };
  name: string;
  description: string;
  perTurnEffects: SkillEffect[];
  onHitStatusEffectId?: Id;
  onHitAoeDamage?: { animation?: string | null; amount: number; isMagic?: boolean; ignoreDefensePercent?: number; offenseMultiplierPercent?: number; damageType?: DamageType };
  accuracyPenaltyPercent?: number;
  stuns?: boolean;
  /** No actions, incoming statuses, HP recovery or player-side targeting; rank tokens are lost on entry. */
  inert?: boolean;
  vulnerableTo?: { statusEffectId: Id; multiplier: number };
  rankOf?: Id;
  rankLevel?: 0 | 2 | 3 | 4 | 5 | 6; // 0 is weaker than the family's base
  /** On a family's base status: its levels sit side by side on one target instead of the higher replacing the lower. */
  levelsStack?: boolean;
  /** Overrides the countdown schedule inferred from `perTurnEffects`' shape. */
  tickCategory?: "dot" | "statMod" | "special";
  stackable?: boolean;
  maxStacks?: number;
  /** Each stack beyond the first multiplies `damage` ticks by `1 + perStackBonusPercent / 100`. */
  perStackBonusPercent?: number;
  /** The bearer attacks the next monster to act first, and a hit cancels that monster's turn; spent after one shot, hit or miss. */
  triggersOverwatch?: boolean;
  /** Absent = a plain basic-attack-strength shot. */
  overwatchShot?: { amount: number; offenseMultiplierPercent: number };
  /** 0-1 chance a landed Overwatch shot cancels the turn; absent = always. */
  interruptChance?: number;
  untargetable?: boolean;
  /** The status is removed the instant the bearer lands an attack, and that attack gets this bonus. */
  breakBonus?: { basicAttackGuaranteedCrit?: boolean; skillDamageBonusPercent?: number };
  dodgePercent?: number;
  /** Added to the bearer's crit chance on its direct hits while the status is on; any finite number, negative lowers it. */
  critChancePercent?: number;
  /** Shown as a debuff and cleansable even when the status changes no stat, ticks or stuns (a tag such as `marked`). */
  harmful?: boolean;
  /** When the bearer takes direct damage, it deals this percentage of that damage back to the attacker. Status ticks are never reflected. */
  reflectDamagePercent?: number;
  /**
   * When a monster's direct hit lands on the bearer, the bearer strikes back; after `maxCounters` counters the status ends.
   * `"attacker"` answers only the monster whose hit triggered it; absent or `"allEnemies"` answers every targetable enemy.
   */
  counterAttack?: { animation?: string | null; maxCounters: number; amount: number; offenseMultiplierPercent: number; target?: "allEnemies" | "attacker" };
  /** Applies only when the timer runs out, never on cleanse. */
  onTimeout?: { statusEffectId: Id; durationTurns: number };
  /** Applies on both expiry and cleanse. */
  onEnd?: { statusEffectId: Id; durationTurns: number };
  blocksStatusId?: Id;
  /** For a stackable status: the moment it reaches `maxStacks`, every stack goes and the bearer gets this status instead. */
  onMaxStacks?: { statusEffectId: Id; durationTurns: number };
  /** While the bearer carries this status, its basic attack (slot 0) becomes this strike instead. */
  basicAttackOverride?: {
    animation?: string | null;
    name: string;
    description?: string;
    shortDescription?: string;
    amount: number;
    offenseMultiplierPercent: number;
    damageType?: DamageType;
    isMagic?: boolean;
  };
  /** Reduces every fear gain on the bearer by this percent, combined with its fearResist. */
  fearResistPercent?: number;
  /** Lowers the land chance of every harmful status an enemy skill applies to the bearer, combined with its `debuffResist`. */
  debuffResistPercent?: number;
  /** Each time the bearer acts (not when it loses the turn), rolls `chance` to apply `statusEffectId` to itself for `durationTurns`. */
  onActStatus?: { statusEffectId: Id; chance: number; durationTurns: number };
  /** The bearer can only use its basic attack. A boss with a full telegraph meter cannot release it while silenced. */
  silences?: boolean;
  /** On an elite or boss, no application of this status lasts longer than this many turns. */
  eliteBossMaxTurns?: number;
  /** The bearer acts after everyone else in a round. A boss whose telegraph comes due keeps its place. */
  actsLast?: true;
  /** The bearer's single-target attacks all go to whoever applied the status, while that one can be targeted. */
  forcesTargetOnSource?: boolean;
  /** The forced target yields to a telegraphed attack and to a duel. */
  forcesLoosely?: true;
  /** A monster's single-target damaging attack aimed at the bearer goes to the actor that applied the status, while that actor is alive and not stunned. */
  interceptsForSource?: boolean;
  /** Answers for one hero alone, so no ability carries it to another. */
  standsForOne?: true;
  /** When the bearer's own action lands a damaging hit, the actor that applied this status gets `statusEffectId`. */
  onLandedHitSourceStatus?: { statusEffectId: Id; durationTurns: number };
  /** Each attack the bearer makes has this chance (0–1) to go to its own side instead: another monster, or itself when it stands alone. */
  redirectToAlliesChance?: number;
  /** This share (0–1) of every monster's targeting chance goes to the bearer before the monster's `aiPattern` profile splits the rest. */
  targetPull?: number;
  /** When a direct hit from the other side lands on the bearer, the attacker gets each of these statuses. */
  debuffsAttackerOnHit?: { statusEffectIds: Id[]; durationTurns: number };
  /** Direct damage the bearer takes is raised by this percent. */
  damageTakenPercent?: number;
  /** Direct damage from an attacker who does not carry `statusEffectId` is cut by `percent`, for as long as someone alive in the party carries it. */
  resistsOutsiders?: { statusEffectId: Id; percent: number };
  /**
   * Each direct hit the bearer survives deals `amount` + a percent of its max HP more, of `damageType`, blunted by a monster's tier share of its defense.
   * The percent climbs from `minMaxHpPercent` at full HP to `maxMaxHpPercent` once the bearer is at `fullAtHpPercent` HP or below.
   */
  woundOnHit?: { animation?: string | null; amount: number; minMaxHpPercent: number; maxMaxHpPercent: number; fullAtHpPercent: number; damageType: DamageType };
  /** When a character other than the one who applied it lands a damaging hit on the bearer, that character has `chance` (0–1) to get `statusEffectId`. */
  buffsAttackerOnHit?: { statusEffectId: Id; chance: number; durationTurns: number };
  /** Should the bearer fall while it lasts, it gets back up at this percent of its max HP, and the status is spent. */
  reviveHpPercent?: number;
  /** Each direct hit the bearer survives heals it for this percent of the HP the hit took. */
  healOnHitPercent?: number;
  /** The bearer is channeling this skill: each of its own turns repeats the skill's heal and damage effects instead of acting, until the status ends or the channel is broken. */
  channelSkillId?: Id;
  /** Taken off the bearer when its fight ends, whatever turns it has left (a status that only means something inside a fight). */
  endsWithCombat?: boolean;
  /** The bearer's `coinFlip` cannot lose. */
  coinFlipAlwaysWins?: boolean;
  /** Added to a monster bearer's race `weakPercent` for these damage types, the same way a trait's is. */
  weakPercent?: Partial<Record<DamageType, number>>;
  /** Points taken off the bearer's resistance to these damage types; reductions from every status add up. */
  resistReductionPercent?: Partial<Record<DamageType, number>>;
  /** Share of all healing the bearer loses. */
  healingReceivedReductionPercent?: number;
  /** Percent more damage the bearer takes from these damage types, whatever the source. */
  damageTakenByTypePercent?: Partial<Record<DamageType, number>>;
  /** Taken off the bearer as soon as whoever applied it is no longer channeling. */
  endsWithChannel?: boolean;
  /** The first monster attack that costs the bearer HP and leaves them alive is partly restored, ending the status. */
  restoresAfterAttack?: boolean;
  /** A hit by whoever applied it sets off every tick left, ending the status. */
  burstsOnSourceHit?: boolean;
}

export interface ActiveStatusEffect {
  statusEffectId: Id;
  /** 100 = unchanged. */
  potencyPercent?: number;
  /** The caster's healing bonus, for the heals of a status put on another. */
  healingGivenPercent?: number;
  /** Absent for a persistent rank token. */
  turnsRemaining?: number;
  /** The caster's attack or magic power when a detonating or stepping status was placed. */
  sourceOffense?: number;
  /** For a `restoresAfterAttack` status: the strongest rank that has placed it. */
  woundGrace?: { restorePercent: number; capMaxHpPercent: number; fearRelief: number };
  /** For a shield status: the damage it can still absorb. */
  shieldRemaining?: number;
  /** For a shield status: the size it had when it landed, the most `shieldRemaining` has been. */
  shieldMax?: number;
  /** The duration this level was applied with: how far a lower level of its family may extend it. */
  durationTurns?: number;
  stacks?: number;
  stackSources?: (Id | null)[];
  stackRemainingTurns?: number[];
  artifactStackOrigins?: (Id | null)[];
  /** Percent added to each stack's damage ticks, by the Artifact or ability that applied it. */
  artifactStackDamageBonuses?: number[];
  /** Deltas actually applied by `modifyCombatStat`, undone exactly on expiry since the stat may have moved in between. */
  appliedAmounts?: Partial<Record<CombatStat, number>>;
  /** Force-expired the instant this summon leaves combat. */
  linkedSummonId?: Id;
  ordinaryAuraAmounts?: Partial<Record<CombatStat, number>>;
  /** Caster's magicPower at application, so `heal` ticks scale off the caster rather than the bearer. */
  sourceMagicPower?: number;
  fromConsumable?: true;
  fromSkillRecovery?: true;
  artifactOriginInstanceId?: string;
  /** Percent added to damage ticks, by the Artifact or ability that applied it. */
  artifactStatusDamageBonus?: number;
  artifactDirectExposurePercent?: number;
  /** A summon's direct hits take that exposure too. */
  exposesToAll?: true;
  artifactFaithRefund?: number;
  artifactFirstTickBonus?: { damage?: number; heal?: number };
  requiresArtifactId?: Id;
  protectedFromArtifactDispel?: boolean;
  artifactMark?: { ownerId: Id; expiry: number };
  resonance?: { ownerId: Id; expiry: number; percent: number };
  onHitDurationTurns?: number;
  /** For a status with `counterAttack`: how many counters it has struck so far. */
  countersStruck?: number;
  /** For a channel status: the output the channel was cast with, which every pulse of it keeps. */
  castOutputPercent?: number;
  /** The id of the actor that applied it, kept for any status `statusKeepsSource` (`src/engine/statuses.ts`) accepts: a forced target, an intercept, a landed-hit or channel status, or a damage-over-time tick. */
  sourceId?: Id;
}
