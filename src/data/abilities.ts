import type { AbilityDefinition, AbilityEffect, AbilityEffectOverride, AbilityLevelEntry, ArtifactEffect, ArtifactRarity, CounterId, CounterTrigger, DamageType, DrillStep, Id } from "../types";
import abilitiesJson from "../../data/abilities.json";
import type { Rng } from "../engine/rng";
import { BALANCE, type BalanceConfig } from "./balanceConfig";
import { STRINGS, t } from "./strings";
import { signed } from "./items";
import { getStatusEffect, STATUS_EFFECTS, statusDisplayName } from "./statusEffects";
import { isHelpfulStatusEffect } from "../engine/statusRoles";
import { getArchetype, MONSTER_ARCHETYPES } from "./monsters";
import { ALL_DAMAGE_TYPES } from "./monsterRaces";

export const MAX_ABILITY_LEVEL = 5;

const UNLOCK_LEVELS = [3, 5] as const;

function changesBehavior(override: AbilityEffectOverride): boolean {
  return "every" in override || "durationTurns" in override;
}

/** A level that adds behavior, as opposed to one that only raises numbers. */
function isUnlock(entry: AbilityLevelEntry): boolean {
  return !!entry.adds?.length || Object.values(entry.effects ?? {}).some(changesBehavior);
}

/** `every` counts down to a better ability; every other number grows away from zero on its own side. */
function isBetter(field: string, from: number, to: number): boolean {
  if (field === "every") return to < from;
  return Math.abs(to) > Math.abs(from) && from * to >= 0;
}

interface FieldRule {
  accepts: (value: unknown) => boolean;
  expected: string;
}

const NUMBER: FieldRule = { accepts: (value) => Number.isFinite(value), expected: "a number" };
const PERCENT: FieldRule = { accepts: (value) => Number.isFinite(value) && (value as number) > 0 && (value as number) <= 100, expected: "a number above 0 and at most 100" };
const WHOLE_NUMBER: FieldRule = { accepts: (value) => Number.isInteger(value) && (value as number) >= 1, expected: "a whole number of at least 1" };
const FLAG: FieldRule = { accepts: (value) => typeof value === "boolean", expected: "true or false" };
const ANIMATION: FieldRule = { accepts: (value) => value === null || typeof value === "string", expected: "a name or null" };
const STATUS_ID: FieldRule = { accepts: (value) => STATUS_EFFECTS.some((status) => status.id === value), expected: "a status effect" };
const STATS: unknown[] = ["attack", "defense", "maxHp", "maxMp", "magicPower", "speed", "aggro"];
const STAT: FieldRule = { accepts: (value) => STATS.includes(value), expected: `one of ${STATS.join(", ")}` };

const ONLY_TRUE: FieldRule = { accepts: (value) => value === true, expected: "true or left out" };
const HELPFUL_STATUS_ID: FieldRule = { accepts: (value) => STATUS_EFFECTS.some((status) => status.id === value && isHelpfulStatusEffect(status)), expected: "a helpful status effect" };
const TICKING_STATUS_ID: FieldRule = { accepts: (value) => STATUS_EFFECTS.some((status) => status.id === value && status.perTurnEffects.some((tick) => tick.kind === "damage")), expected: "a status effect that drains HP over time" };
const DAMAGE_TYPE: FieldRule = { accepts: (value) => ALL_DAMAGE_TYPES.includes(value as DamageType), expected: `one of ${ALL_DAMAGE_TYPES.join(", ")}` };
const BENEFITS: unknown[] = ["mitigation", "output", "debuffResist"];
const BENEFIT: FieldRule = { accepts: (value) => BENEFITS.includes(value), expected: `one of ${BENEFITS.join(", ")}` };
const AFTERS: unknown[] = ["basicAttack", "dodge"];
const AFTER: FieldRule = { accepts: (value) => AFTERS.includes(value), expected: `one of ${AFTERS.join(", ")}` };

export const COUNTER_IDS: readonly CounterId[] = ["stance", "footing", "strikes", "wellspring", "marrow", "blood", "insight", "charge", "thorns", "souls", "heat", "font"];
const COUNTER: FieldRule = { accepts: (value) => COUNTER_IDS.includes(value as CounterId), expected: `one of ${COUNTER_IDS.join(", ")}` };
const TRIGGERS: CounterTrigger[] = ["hitTaken", "allyHitTaken", "skillUsed", "mpPaid", "partyHitOrAfflicted", "overheal", "newAction", "partyAction", "heroStruck", "action", "partyMpPaid"];
const TRIGGER: FieldRule = { accepts: (value) => TRIGGERS.includes(value as CounterTrigger), expected: `one of ${TRIGGERS.join(", ")}` };
const REACHES: unknown[] = ["target", "all"];
const REACH: FieldRule = { accepts: (value) => REACHES.includes(value), expected: `one of ${REACHES.join(", ")}` };
const LIMIT_OF: FieldRule = { accepts: (value) => value === "maxMp" || value === "maxHp", expected: "maxMp, maxHp or left out" };

const HOLD_ONS: unknown[] = ["thrownOff", "landed", "allyThrownOff"];
const HOLD_ON: FieldRule = { accepts: (value) => HOLD_ONS.includes(value), expected: `one of ${HOLD_ONS.join(", ")}` };

const ONLY_NO_DAMAGE: FieldRule = { accepts: (value) => value === "dealtNoDamage", expected: "dealtNoDamage or left out" };
const ONLY_WATCHED: FieldRule = { accepts: (value) => value === "watched", expected: "watched or left out" };
const HARMFUL_STATUS_ID: FieldRule = { accepts: (value) => STATUS_EFFECTS.some((status) => status.id === value && !isHelpfulStatusEffect(status)), expected: "a harmful status effect" };
const HARMFUL_STATUS_IDS: FieldRule = { accepts: (value) => Array.isArray(value) && value.length > 0 && value.every(HARMFUL_STATUS_ID.accepts), expected: "a list of harmful status effects" };
const FULL_STRENGTH: FieldRule = { accepts: (value) => Number.isFinite(value) && (value as number) >= 100, expected: "a number of at least 100" };
const DRILL_STEPS: DrillStep[] = ["strike", "guard", "mend"];
const DRILL_STEP: FieldRule = { accepts: (value) => DRILL_STEPS.includes(value as DrillStep), expected: `one of ${DRILL_STEPS.join(", ")}` };
const ONLY_DODGE: FieldRule = { accepts: (value) => value === "dodge", expected: "dodge" };

interface EffectShape {
  required: Record<string, FieldRule>;
  optional?: Record<string, FieldRule>;
}

/** The fields each effect kind may carry; anything else fails the load. */
const EFFECT_SHAPES: Record<AbilityEffect["kind"], EffectShape> = {
  statBoost: { required: { stat: STAT, amount: NUMBER }, optional: { minPercent: NUMBER } },
  reflectDamage: { required: { percent: NUMBER } },
  poisonOnHit: { required: { chance: NUMBER, statusEffectId: STATUS_ID, durationTurns: WHOLE_NUMBER } },
  lifesteal: { required: { percent: NUMBER } },
  statusLifesteal: { required: { percent: NUMBER }, optional: { statusEffectId: TICKING_STATUS_ID } },
  summonLifesteal: { required: { percent: NUMBER } },
  overhealShield: { required: { percent: NUMBER, capPercent: NUMBER } },
  dodgeChance: { required: { chance: NUMBER } },
  healOnKill: { required: { amount: NUMBER }, optional: { minPercent: NUMBER } },
  autoDamage: { required: { amount: NUMBER }, optional: { offenseMultiplierPercent: NUMBER, isMagic: FLAG, animation: ANIMATION } },
  expBoost: { required: { percent: NUMBER } },
  fearResist: { required: { percent: NUMBER } },
  cooldownReduction: { required: { turns: WHOLE_NUMBER } },
  partyFearResist: { required: { percent: NUMBER } },
  easeFear: { required: { amount: NUMBER } },
  helpedOutput: { required: { percent: NUMBER } },
  alwaysHit: { required: { chance: NUMBER }, optional: { on: ONLY_WATCHED } },
  debuffResist: { required: { percent: NUMBER } },
  directDamage: { required: { percent: NUMBER } },
  countedStrike: { required: { percent: NUMBER }, optional: { every: WHOLE_NUMBER } },
  output: { required: { percent: NUMBER }, optional: { paidSkillOnly: ONLY_TRUE, after: AFTER } },
  statusTurns: { required: { turns: WHOLE_NUMBER }, optional: { after: AFTER, on: ONLY_WATCHED } },
  watchedExposure: { required: { statusEffectId: HARMFUL_STATUS_ID, percent: PERCENT, limit: PERCENT, durationTurns: WHOLE_NUMBER } },
  basicAttackMp: { required: { percent: NUMBER } },
  skillDiscount: { required: { percent: NUMBER, after: AFTER } },
  statusOnHitTaken: { required: { statusEffectId: HELPFUL_STATUS_ID, durationTurns: WHOLE_NUMBER } },
  turnStartHeal: { required: { percent: NUMBER } },
  healingBonus: { required: { percent: NUMBER } },
  missingHp: { required: { benefit: BENEFIT, percent: NUMBER } },
  counter: { required: { counter: COUNTER, on: TRIGGER, amount: WHOLE_NUMBER }, optional: { limit: WHOLE_NUMBER, limitOf: LIMIT_OF } },
  counterOutput: { required: { counter: COUNTER, percent: NUMBER }, optional: { atFull: ONLY_TRUE } },
  seenSkillMitigation: { required: { percent: NUMBER } },
  shareCounterOutput: { required: { counter: COUNTER, percent: NUMBER } },
  counterImmunity: { required: { counter: COUNTER } },
  counterHeal: { required: { counter: COUNTER } },
  counterBlast: { required: { counter: COUNTER, percent: NUMBER, reach: REACH, animation: ANIMATION }, optional: { needsFull: ONLY_TRUE, spends: WHOLE_NUMBER, damageType: DAMAGE_TYPE } },
  counterBlastToAll: { required: { counter: COUNTER } },
  blastStatus: { required: { statusEffectId: HARMFUL_STATUS_ID, durationTurns: WHOLE_NUMBER, guardStatusEffectId: HARMFUL_STATUS_ID, guardDurationTurns: WHOLE_NUMBER } },
  counterDamage: { required: { counter: COUNTER, percent: NUMBER } },
  counterShieldAllies: { required: { counter: COUNTER, percent: NUMBER } },
  counterReflect: { required: { counter: COUNTER, percent: NUMBER } },
  reflectForAllies: { required: { percent: NUMBER } },
  blastShield: { required: { percent: NUMBER } },
  blastKeeps: { required: { percent: PERCENT } },
  blastHeal: { required: { percent: NUMBER } },
  blastHealShare: { required: { percent: NUMBER } },
  blastCleanse: { required: { count: WHOLE_NUMBER } },
  blastAllyStatus: { required: { statusEffectId: HELPFUL_STATUS_ID, durationTurns: WHOLE_NUMBER } },
  blastBurst: { required: { statusEffectId: TICKING_STATUS_ID } },
  ignoreFearPenalty: { required: {} },
  drag: { required: { percent: NUMBER, statusEffectId: HARMFUL_STATUS_ID } },
  dragMitigation: { required: { percent: NUMBER } },
  dragMore: { required: { count: WHOLE_NUMBER, percent: NUMBER } },
  bearStatuses: { required: {} },
  dragPerHarm: { required: { percent: NUMBER } },
  seal: { required: { percent: NUMBER } },
  sealWard: { required: {} },
  sealBreakStatus: { required: { statusEffectId: HARMFUL_STATUS_ID, durationTurns: WHOLE_NUMBER } },
  sealCarries: { required: { percent: NUMBER } },
  web: { required: { count: WHOLE_NUMBER, percent: NUMBER, statusEffectId: HARMFUL_STATUS_ID, durationTurns: WHOLE_NUMBER, guardStatusEffectId: HARMFUL_STATUS_ID, guardDurationTurns: WHOLE_NUMBER } },
  webFromAllies: { required: {} },
  webExposure: { required: { percent: NUMBER } },
  opponent: { required: { limit: WHOLE_NUMBER } },
  opponentDamage: { required: { percent: NUMBER } },
  opponentMitigation: { required: { percent: NUMBER } },
  opponentCooldown: { required: { turns: WHOLE_NUMBER } },
  opponentKeeps: { required: { cost: WHOLE_NUMBER } },
  opponentShare: { required: { percent: NUMBER } },
  drillStep: { required: { step: DRILL_STEP, percent: NUMBER } },
  drillShare: { required: { percent: NUMBER } },
  drillFinale: { required: {} },
  order: { required: { percent: NUMBER } },
  orderEasesFear: { required: { amount: WHOLE_NUMBER } },
  orderToAll: { required: { every: WHOLE_NUMBER } },
  fullCounterFree: { required: { counter: COUNTER, percent: NUMBER } },
  freeNextAlly: { required: {} },
  counterFills: { required: { counter: COUNTER, count: WHOLE_NUMBER } },
  counterSave: { required: { counter: COUNTER, amount: WHOLE_NUMBER, step: WHOLE_NUMBER } },
  counterMitigation: { required: { counter: COUNTER, percent: NUMBER } },
  counterMp: { required: { counter: COUNTER } },
  counterMpShare: { required: { percent: NUMBER } },
  fullCounterOutput: { required: { counter: COUNTER, percent: NUMBER } },
  counterDodge: { required: { counter: COUNTER, chance: NUMBER } },
  actFirst: { required: { after: ONLY_DODGE } },
  sureCrit: { required: { after: ONLY_DODGE } },
  extraStrike: { required: { percent: NUMBER } },
  repeatAction: { required: { every: WHOLE_NUMBER, percent: NUMBER } },
  repeatKeepsReady: { required: {} },
  afterimage: { required: { chance: NUMBER } },
  afterimageRepeat: { required: { percent: NUMBER } },
  afterimageForAllies: { required: { chance: NUMBER } },
  stoneShell: { required: { percent: NUMBER, regrowRounds: WHOLE_NUMBER, outputPercent: NUMBER } },
  shellShards: { required: { percent: NUMBER } },
  shellRelease: { required: { percent: NUMBER } },
  counterStrikes: { required: { counter: COUNTER } },
  strikeStatus: { required: { statusEffectId: STATUS_ID, durationTurns: WHOLE_NUMBER } },
  statusOnStrike: { required: { statusEffectId: TICKING_STATUS_ID, durationTurns: WHOLE_NUMBER, percent: NUMBER } },
  tearStatus: { required: { statusEffectId: TICKING_STATUS_ID } },
  holdStatus: { required: { on: HOLD_ON }, optional: { limit: WHOLE_NUMBER } },
  shareDebuffResist: { required: { percent: NUMBER } },
  roundHeal: { required: { percent: NUMBER }, optional: { when: ONLY_NO_DAMAGE } },
  roundHealShare: { required: { percent: NUMBER } },
  packHunt: { required: { percent: NUMBER }, optional: { summonsToo: ONLY_TRUE } },
  packHuntEach: { required: { percent: NUMBER } },
  packCall: { required: { percent: NUMBER } },
  spread: { required: { percent: PERCENT, durationTurns: WHOLE_NUMBER } },
  spreadToAll: { required: {} },
  spreadHarmful: { required: { durationTurns: WHOLE_NUMBER } },
  answer: { required: { percent: NUMBER } },
  answerAimed: { required: { percent: NUMBER } },
  answerStatus: { required: { statusEffectId: HARMFUL_STATUS_ID, durationTurns: WHOLE_NUMBER } },
  afflict: { required: { statusEffectIds: HARMFUL_STATUS_IDS, durationTurns: WHOLE_NUMBER, percent: FULL_STRENGTH } },
  afflictedDamage: { required: { percent: NUMBER } },
  afflictedExposure: { required: { count: WHOLE_NUMBER, percent: NUMBER } },
  targetMissingHp: { required: { percent: NUMBER } },
  brokenEnemyMp: { required: { percent: NUMBER } },
  brokenEnemyStatus: { required: { statusEffectId: HELPFUL_STATUS_ID, durationTurns: WHOLE_NUMBER } },
};

function effectError(effect: Record<string, unknown>): string | null {
  const kind = String(effect.kind);
  if (!Object.hasOwn(EFFECT_SHAPES, kind)) return `unknown kind "${kind}"`;
  const { required, optional = {} } = EFFECT_SHAPES[kind as AbilityEffect["kind"]];
  const unknown = Object.keys(effect).find((field) => field !== "kind" && !Object.hasOwn(required, field) && !Object.hasOwn(optional, field));
  if (unknown) return `${kind} has no field "${unknown}"`;
  const present = Object.entries(optional).filter(([field]) => Object.hasOwn(effect, field));
  const bad = [...Object.entries(required), ...present].find(([field, rule]) => !rule.accepts(effect[field]));
  if (bad) return `${kind} needs "${bad[0]}" to be ${bad[1].expected}`;
  if (effect.on === "watched" && kind === "alwaysHit" && effect.chance !== 100) return "alwaysHit on watched needs a chance of 100";
  if (effect.on === "watched" && effect.after !== undefined) return `${kind} on watched cannot wait for "after"`;
  return null;
}

/** Every counter the effects name needs exactly one of them to give its limit. */
function counterError(effects: readonly Record<string, unknown>[]): string | null {
  if (effects.some((effect) => effect.kind === "counterDodge") && !effects.some((effect) => effect.kind === "dodgeChance")) return "counterDodge needs a dodgeChance beside it";
  const unitless = effects.find((effect) => effect.limitOf !== undefined && effect.limit === undefined);
  if (unitless) return `counter "${unitless.counter}" has a limitOf and no limit`;
  for (const counter of new Set(effects.flatMap((effect) => (effect.counter === undefined ? [] : [effect.counter])))) {
    const limits = effects.filter((effect) => effect.counter === counter && effect.limit !== undefined).length;
    if (limits !== 1) return `counter "${counter}" needs exactly one limit, not ${limits}`;
  }
  const blasts = effects.filter((effect) => effect.kind === "counterBlast");
  const orphan = effects.find((effect) => String(effect.kind).startsWith("blast"));
  if (orphan && blasts.length === 0) return `${orphan.kind} needs a counterBlast beside it`;
  const widens = new Set(effects.flatMap((effect) => (effect.kind === "counterBlastToAll" ? [effect.counter] : [])));
  if ([...widens].some((counter) => !blasts.some((blast) => blast.counter === counter))) return "counterBlastToAll needs a counterBlast of its counter beside it";
  if (blasts.some((blast) => blast.needsFull !== undefined && blast.spends !== undefined)) return "counterBlast takes needsFull or spends, not both";
  const unspent = effects.find((effect) => effect.kind === "counterShieldAllies" && !effects.some((other) => other.kind === "counterDamage" && other.counter === effect.counter));
  if (unspent) return "counterShieldAllies needs a counterDamage of its counter beside it";
  const frees = effects.filter((effect) => effect.kind === "fullCounterFree");
  if (frees.length === 0 && effects.some((effect) => effect.kind === "freeNextAlly")) return "freeNextAlly needs a fullCounterFree beside it";
  const unsaid = frees.flatMap(({ counter }) => [`combat.freeCast.${counter}`, `combat.freeCastGiven.${counter}`]).find((key) => !Object.hasOwn(STRINGS, key));
  if (unsaid) return `fullCounterFree needs the string "${unsaid}"`;
  const unordered = effects.find((effect) => effect.kind === "orderEasesFear" || effect.kind === "orderToAll");
  if (unordered && !effects.some((effect) => effect.kind === "order")) return `${unordered.kind} needs an order beside it`;
  const steps = effects.flatMap((effect) => (effect.kind === "drillStep" ? [effect.step as DrillStep] : []));
  if (steps.length > 0 && (steps.length !== DRILL_STEPS.length || !DRILL_STEPS.every((step) => steps.includes(step)))) return `a drill needs one drillStep for each of ${DRILL_STEPS.join(", ")}`;
  const drillless = effects.find((effect) => effect.kind === "drillShare" || effect.kind === "drillFinale");
  if (drillless && steps.length === 0) return `${drillless.kind} needs a drillStep beside it`;
  const undragged = effects.find((effect) => effect.kind === "dragMitigation" || effect.kind === "dragMore" || effect.kind === "dragPerHarm");
  if (undragged && !effects.some((effect) => effect.kind === "drag")) return `${undragged.kind} needs a drag beside it`;
  const unsealed = effects.find((effect) => String(effect.kind).startsWith("seal"));
  if (unsealed && !effects.some((effect) => effect.kind === "seal")) return `${unsealed.kind} needs a seal beside it`;
  const unwebbed = effects.find((effect) => effect.kind === "webFromAllies" || effect.kind === "webExposure");
  if (unwebbed && !effects.some((effect) => effect.kind === "web")) return `${unwebbed.kind} needs a web beside it`;
  const unopposed = effects.find((effect) => String(effect.kind).startsWith("opponent"));
  if (unopposed && !effects.some((effect) => effect.kind === "opponent")) return `${unopposed.kind} needs an opponent beside it`;
  const saves = effects.filter((effect) => effect.kind === "counterSave").map((effect) => `combat.save.${effect.counter}`);
  const unwritten = saves.find((key) => !Object.hasOwn(STRINGS, key));
  if (unwritten) return `counterSave needs the string "${unwritten}"`;
  const untold = effects.filter((effect) => effect.kind === "counterReflect").map((effect) => `ability.effectCounterReflect.${effect.counter}`).find((key) => !Object.hasOwn(STRINGS, key));
  if (untold) return `counterReflect needs the string "${untold}"`;
  const texts = blasts.flatMap(({ counter }) => [`combat.blast.${counter}`, `ui.releaseBlast.${counter}`, ...(widens.has(counter) ? [`ui.releaseBlastWidened.${counter}`] : [])]);
  const missing = texts.find((key) => !Object.hasOwn(STRINGS, key));
  if (missing) return `counterBlast needs the string "${missing}"`;
  const holds = effects.filter((effect) => effect.kind === "holdStatus");
  const holdLimits = holds.filter((effect) => effect.limit !== undefined).length;
  if (holds.length > 0 && holdLimits !== 1) return `holdStatus needs exactly one limit, not ${holdLimits}`;
  return null;
}

export function validateAbilities(abilities: AbilityDefinition[]): void {
  for (const ability of abilities) {
    const fail = (reason: string): never => {
      throw new Error(`Ability ${ability.id}: ${reason}`);
    };
    if (ability.rarity === "common") {
      if (ability.archetypeIds !== undefined) fail("is common and must not set archetypeIds");
    } else if (!ability.archetypeIds?.length) fail("needs archetypeIds");
    for (const id of ability.archetypeIds ?? []) {
      const isGuard = MONSTER_ARCHETYPES.find((a) => a.id === id)?.roles.some((role) => role === "elite" || role === "boss");
      if (!isGuard) fail(`names "${id}", which is not an elite or boss monster`);
    }
    if (ability.levels?.length !== MAX_ABILITY_LEVEL) fail(`needs ${MAX_ABILITY_LEVEL} level entries`);
    const checkEffect = (effect: Record<string, unknown>, where: string) => {
      const error = effectError(effect);
      if (error) fail(`${where}: ${error}`);
    };
    const effects = ability.effects.map((effect) => ({ ...effect }) as Record<string, unknown>);
    effects.forEach((effect, index) => checkEffect(effect, `effect ${index}`));
    const checkCounters = () => {
      const error = counterError(effects);
      if (error) fail(error);
    };
    checkCounters();
    ability.levels.forEach((entry, i) => {
      let changed = false;
      for (const [index, override] of Object.entries(entry.effects ?? {})) {
        const effect = effects[Number(index)] ?? fail(`level ${i + 1} names effect ${index}, which does not exist`);
        for (const [field, value] of Object.entries(override)) {
          if (typeof effect[field] !== "number") fail(`level ${i + 1} sets "${field}", which effect ${index} does not have`);
          if (!Number.isFinite(value)) fail(`level ${i + 1} sets "${field}" to a non-number`);
          if (effect[field] === value) fail(`level ${i + 1} repeats "${field}" of effect ${index}`);
          if (!isBetter(field, effect[field] as number, value)) fail(`level ${i + 1} makes "${field}" of effect ${index} worse`);
          changed = true;
          effect[field] = value;
        }
        checkEffect(effect, `level ${i + 1}, effect ${index}`);
      }
      if (!changed && !entry.adds?.length) fail(`level ${i + 1} changes nothing`);
      for (const added of entry.adds ?? []) {
        const effect = { ...added } as Record<string, unknown>;
        checkEffect(effect, `level ${i + 1} adds`);
        effects.push(effect);
      }
      checkCounters();
      if (isUnlock(entry) && !UNLOCK_LEVELS.some((level) => level === i + 1)) fail(`level ${i + 1} adds behavior, which only levels 3 and 5 may`);
    });
    const unlocks = UNLOCK_LEVELS.filter((level) => isUnlock(ability.levels[level - 1]!));
    if (unlocks.length === 1) fail("adds behavior at only one of levels 3 and 5");
  }
}

export const ABILITIES = abilitiesJson as unknown as AbilityDefinition[];
validateAbilities(ABILITIES);

export function getAbility(id: Id): AbilityDefinition {
  const found = ABILITIES.find((a) => a.id === id);
  if (!found) throw new Error(`Unknown ability: ${id}`);
  return found;
}

export function getAbilityAtLevel(id: Id, level: number): AbilityDefinition {
  const base = getAbility(id);
  if (level === 0) return base;
  const effects = base.effects.map((effect): AbilityEffect => ({ ...effect }));
  for (const entry of base.levels.slice(0, level)) {
    for (const [index, override] of Object.entries(entry.effects ?? {})) Object.assign(effects[Number(index)]!, override);
    effects.push(...(entry.adds ?? []).map((effect) => ({ ...effect })));
  }
  return { ...base, effects };
}

/** The next level above `level` that adds or changes behavior, or null. */
export function nextUnlock(id: Id, level: number): 3 | 5 | null {
  const { levels } = getAbility(id);
  return UNLOCK_LEVELS.find((unlock) => unlock > level && isUnlock(levels[unlock - 1]!)) ?? null;
}

/** What reaching `level` brings, at its numbers there: the effects it changes in behavior, then those it adds. */
export function unlockEffects(id: Id, level: 3 | 5): AbilityEffect[] {
  const entry = getAbility(id).levels[level - 1]!;
  const { effects } = getAbilityAtLevel(id, level);
  const changed = Object.entries(entry.effects ?? {}).filter(([, override]) => changesBehavior(override)).map(([index]) => effects[Number(index)]!);
  return [...changed, ...effects.slice(effects.length - (entry.adds?.length ?? 0))];
}

export function abilityName(id: Id, level: number): string {
  const { name } = getAbility(id);
  return level > 0 ? t("ability.nameAtLevel", { name, level }) : name;
}

const STAT_LABEL: Record<string, string> = {
  attack: t("resolver.statLabelAttack"),
  defense: t("resolver.statLabelDefense"),
  maxHp: t("artifact.statLabelMaxHp"),
  maxMp: t("artifact.statLabelMaxMp"),
  aggro: t("resolver.statLabelAggro"),
  speed: t("resolver.statLabelSpeed"),
  accuracy: t("resolver.statLabelAccuracy"),
  magicPower: t("ability.statLabelMagicPower"),
};

const ORDINALS = new Intl.PluralRules("en", { type: "ordinal" });

function ordinal(count: number): string {
  return t(`ability.ordinal.${ORDINALS.select(count)}`, { count });
}

export function autoDamageSummary(effect: Extract<ArtifactEffect, { kind: "autoDamage" }>): string {
  if (effect.offenseMultiplierPercent === undefined) return t("artifact.effectAutoDamage", { amount: effect.amount });
  const stat = effect.isMagic ? "magicPower" : "attack";
  return t("ability.effectAutoDamageScaled", { amount: effect.amount, percent: effect.offenseMultiplierPercent, stat: STAT_LABEL[stat] ?? stat });
}

export function poisonOnHitSummary(effect: Extract<ArtifactEffect, { kind: "poisonOnHit" }>): string {
  return t("artifact.effectPoisonOnHit", { chance: effect.chance, status: getStatusEffect(effect.statusEffectId).name });
}

function statusOnHitSummary(effect: Extract<ArtifactEffect, { kind: "statusOnHitTaken" }>): string {
  const status = getStatusEffect(effect.statusEffectId).name;
  if (effect.durationTurns >= BALANCE.combat.statusLastsFightFromTurns) return t("ability.effectStatusOnHitForFight", { status });
  return effect.durationTurns === 1
    ? t("ability.effectStatusOnHitNextTurn", { status })
    : t("ability.effectStatusOnHitTurns", { status, turns: effect.durationTurns });
}

/** Its turns are counted at round ends, the one of the answered round first. */
function answerStatusSummary(effect: Extract<AbilityEffect, { kind: "answerStatus" }>): string {
  const status = getStatusEffect(effect.statusEffectId).name;
  if (effect.durationTurns === 1) return t("ability.effectAnswerStatusThisRound", { status });
  if (effect.durationTurns === 2) return t("ability.effectAnswerStatus", { status });
  return t("ability.effectAnswerStatusRounds", { status, turns: effect.durationTurns });
}

function sealBreakSummary(effect: Extract<AbilityEffect, { kind: "sealBreakStatus" }>): string {
  const status = getStatusEffect(effect.statusEffectId).name;
  return effect.durationTurns === 2 ? t("ability.effectSealBreak", { status }) : t("ability.effectSealBreakRounds", { status, turns: effect.durationTurns });
}

function brokenEnemyStatusSummary(effect: Extract<AbilityEffect, { kind: "brokenEnemyStatus" }>): string {
  const status = getStatusEffect(effect.statusEffectId).name;
  if (effect.durationTurns === 1) return t("ability.effectBrokenEnemyStatusThisRound", { status });
  if (effect.durationTurns === 2) return t("ability.effectBrokenEnemyStatus", { status });
  return t("ability.effectBrokenEnemyStatusRounds", { status, turns: effect.durationTurns });
}

/** The status's tick as the ability's strength leaves it. */
function statusOnStrikeSummary(effect: Extract<AbilityEffect, { kind: "statusOnStrike" }>): string {
  const status = getStatusEffect(effect.statusEffectId);
  const tick = status.perTurnEffects.find((e) => e.kind === "damage")!;
  const scaled = (value: number) => Math.round(value * effect.percent) / 100;
  const sentence = t("ability.effectStatusOnStrike", { status: status.name, amount: scaled(tick.amount ?? 0), percent: scaled(tick.maxHpPercent ?? 0), turns: effect.durationTurns });
  return status.ignoreStatusResistance ? t("ability.effectUnstoppable", { sentence }) : sentence;
}

function afflictSummary(effect: Extract<AbilityEffect, { kind: "afflict" }>): string {
  const statuses = effect.statusEffectIds.map((id) => statusDisplayName(getStatusEffect(id))).join(", ");
  const sentence = t("ability.effectAfflict", { statuses, turns: effect.durationTurns });
  return effect.percent > 100 ? t("ability.effectStronger", { sentence, percent: effect.percent - 100 }) : sentence;
}

function counterName(counter: CounterId): string {
  return t(`ability.counter.${counter}`);
}

function holdStatusSummary(effect: Extract<AbilityEffect, { kind: "holdStatus" }>): string {
  if (effect.on === "landed") return t("ability.effectHoldLanded");
  if (effect.on === "allyThrownOff") return t("ability.effectHoldAllies");
  return t("ability.effectHoldThrownOff", { limit: effect.limit === undefined ? "" : t("ability.effectCounterLimit", { limit: effect.limit }) });
}

function blastStatusSummary(effect: Extract<AbilityEffect, { kind: "blastStatus" }>): string {
  const status = getStatusEffect(effect.statusEffectId);
  const guard = statusDisplayName(getStatusEffect(effect.guardStatusEffectId));
  const struck = status.silences && effect.durationTurns === 1
    ? t("ability.effectBlastSilence")
    : t("ability.effectBlastStatus", { status: statusDisplayName(status), turns: effect.durationTurns });
  const key = effect.guardDurationTurns === 2 ? "ability.effectBlastGuardStatus" : "ability.effectBlastGuardStatusRounds";
  return `${struck}. ${t(key, { status: guard, turns: effect.guardDurationTurns })}`;
}

function counterSummary(effect: Extract<AbilityEffect, { kind: "counter" }>): string {
  const key = {
    hitTaken: "ability.effectCounterHitTaken",
    allyHitTaken: "ability.effectCounterAllyHitTaken",
    skillUsed: "ability.effectCounterSkillUsed",
    mpPaid: "ability.effectCounterMpPaid",
    partyHitOrAfflicted: "ability.effectCounterPartyHitOrAfflicted",
    newAction: "ability.effectCounterNewAction",
    partyAction: "ability.effectCounterPartyAction",
    heroStruck: "ability.effectCounterHeroStruck",
    action: "ability.effectCounterAction",
    partyMpPaid: "ability.effectCounterPartyMpPaid",
    overheal: effect.amount === 100 ? "ability.effectCounterOverheal" : "ability.effectCounterOverhealAtPercent",
  } as const;
  const limit = effect.limit === undefined ? "" : t(`ability.effectCounterLimit${effect.limitOf === "maxMp" ? "MaxMp" : effect.limitOf === "maxHp" ? "MaxHp" : ""}`, { limit: effect.limit });
  // A counter whose filling has words of its own.
  const own = `ability.effectCounter.${effect.counter}.${effect.on}`;
  if (Object.hasOwn(STRINGS, own)) return t(own, { amount: effect.amount, limit, points: effect.limit ?? 0 });
  return t(key[effect.on], { amount: effect.amount, counter: counterName(effect.counter), limit });
}

export function abilityEffectSummary(effect: AbilityEffect): string {
  switch (effect.kind) {
    case "statBoost": {
      const stat = STAT_LABEL[effect.stat] ?? effect.stat;
      const flat = t("effect.signedStat", { amount: signed(effect.amount), stat });
      return effect.minPercent === undefined ? flat : t("ability.effectMinPercentStat", { flat, percent: effect.minPercent, stat });
    }
    case "reflectDamage":
      return t("artifact.effectReflectDamage", { percent: effect.percent });
    case "poisonOnHit":
      return poisonOnHitSummary(effect);
    case "lifesteal":
      return t("ability.effectLifesteal", { percent: effect.percent });
    case "statusLifesteal":
      return effect.statusEffectId
        ? t("ability.effectOneStatusLifesteal", { percent: effect.percent, status: getStatusEffect(effect.statusEffectId).name })
        : t("ability.effectStatusLifesteal", { percent: effect.percent });
    case "summonLifesteal":
      return t("ability.effectSummonLifesteal", { percent: effect.percent });
    case "overhealShield":
      return t("ability.effectOverhealShield", { percent: effect.percent, cap: effect.capPercent });
    case "dodgeChance":
      return t("ability.effectDodgeChance", { chance: effect.chance });
    case "healOnKill":
      return effect.minPercent === undefined
        ? t("artifact.effectHealOnKill", { amount: effect.amount })
        : t("ability.effectHealOnKillMin", { amount: effect.amount, percent: effect.minPercent });
    case "autoDamage":
      return autoDamageSummary(effect);
    case "expBoost":
      return t("artifact.effectExpBoost", { percent: effect.percent });
    case "fearResist":
      return t("artifact.effectFearResist", { percent: effect.percent });
    case "partyFearResist":
      return t("ability.effectPartyFearResist", { percent: effect.percent });
    case "easeFear":
      return t("ability.effectEaseFear", { amount: effect.amount });
    case "helpedOutput":
      return t("ability.effectHelpedOutput", { percent: effect.percent });
    case "cooldownReduction":
      return t("artifact.effectCooldownReduction", { turns: effect.turns });
    case "alwaysHit":
      return effect.on ? t("ability.effectWatchedAlwaysHit") : t("ability.effectAlwaysHit", { chance: effect.chance });
    case "debuffResist":
      return t("ability.effectDebuffResist", { percent: effect.percent });
    case "directDamage":
      return t("ability.effectDirectDamage", { percent: effect.percent });
    case "countedStrike":
      return effect.every === undefined
        ? t("ability.effectFirstStrike", { percent: effect.percent })
        : t("ability.effectCountedStrike", { nth: ordinal(effect.every), percent: effect.percent });
    case "output": {
      const audience = effect.paidSkillOnly ? "Paid" : "Any";
      const after = { basicAttack: "AfterBasic", dodge: "AfterDodge" };
      return t(`ability.effectOutput${audience}${effect.after ? after[effect.after] : ""}`, { percent: effect.percent });
    }
    case "statusTurns": {
      if (effect.on) return t("ability.effectWatchedStatusTurns", { turns: effect.turns });
      const key = { basicAttack: "ability.effectStatusTurnsAfterBasic", dodge: "ability.effectStatusTurnsAfterDodge" } as const;
      return t(effect.after ? key[effect.after] : "ability.effectStatusTurns", { turns: effect.turns });
    }
    case "watchedExposure":
      return t("ability.effectWatchedExposure", { percent: effect.percent, limit: effect.limit });
    case "basicAttackMp":
      return t("ability.effectBasicAttackMp", { percent: effect.percent });
    case "skillDiscount":
      return t(effect.after === "dodge" ? "ability.effectSkillDiscountAfterDodge" : "ability.effectSkillDiscountAfterBasic", { percent: effect.percent });
    case "statusOnHitTaken":
      return statusOnHitSummary(effect);
    case "turnStartHeal":
      return t("ability.effectTurnStartHeal", { percent: effect.percent });
    case "healingBonus":
      return t("ability.effectHealingBonus", { percent: effect.percent });
    case "missingHp": {
      const key = { mitigation: "ability.effectMissingHpMitigation", output: "ability.effectMissingHpOutput", debuffResist: "ability.effectMissingHpDebuffResist" } as const;
      return t(key[effect.benefit], { percent: effect.percent });
    }
    case "counter":
      return counterSummary(effect);
    case "counterOutput":
      return t(effect.atFull ? "ability.effectCounterOutputAtFull" : "ability.effectCounterOutput", { percent: effect.percent, counter: counterName(effect.counter) });
    case "seenSkillMitigation":
      return t("ability.effectSeenSkillMitigation", { percent: effect.percent });
    case "shareCounterOutput":
      return t("ability.effectShareCounterOutput", { percent: effect.percent, counter: counterName(effect.counter) });
    case "counterHeal":
      return t("ability.effectCounterHeal", { counter: counterName(effect.counter) });
    case "counterImmunity":
      return t("ability.effectCounterImmunity", { counter: counterName(effect.counter) });
    case "counterBlastToAll":
      return t("ability.effectCounterBlastToAll", { counter: counterName(effect.counter) });
    case "blastStatus":
      return blastStatusSummary(effect);
    case "counterBlast":
      if (effect.reach === "target" && !effect.needsFull) return t("ability.effectCounterBlastTarget", { percent: effect.percent });
      return t(effect.needsFull ? "ability.effectCounterBlastAtFull" : "ability.effectCounterBlast", { percent: effect.percent, counter: counterName(effect.counter), reached: t(`ability.blastReach.${effect.reach}`) });
    case "blastHeal":
      return t("ability.effectBlastHeal", { percent: effect.percent });
    case "blastHealShare":
      return t("ability.effectBlastHealShare", { percent: effect.percent });
    case "blastCleanse":
      return t("ability.effectBlastCleanse", { count: effect.count });
    case "blastAllyStatus":
      return t("ability.effectBlastAllyStatus", { status: statusDisplayName(getStatusEffect(effect.statusEffectId)) });
    case "blastBurst":
      return t("ability.effectBlastBurst", { status: statusDisplayName(getStatusEffect(effect.statusEffectId)) });
    case "fullCounterFree":
      return t("ability.effectFullCounterFree", { percent: effect.percent });
    case "freeNextAlly":
      return t("ability.effectFreeNextAlly");
    case "counterFills":
      return t("ability.effectCounterFills", { counter: counterName(effect.counter), times: effect.count === 2 ? t("ability.twice") : t("ability.times", { count: effect.count }) });
    case "drag":
      return t("ability.effectDrag", { percent: effect.percent });
    case "dragMitigation":
      return t("ability.effectDragMitigation", { percent: effect.percent });
    case "dragMore":
      return t("ability.effectDragMore", { count: effect.count, percent: effect.percent });
    case "bearStatuses":
      return t("ability.effectBearStatuses");
    case "dragPerHarm":
      return t("ability.effectDragPerHarm", { percent: effect.percent });
    case "seal":
      return t("ability.effectSeal", { percent: effect.percent });
    case "sealWard":
      return t("ability.effectSealWard");
    case "sealBreakStatus":
      return sealBreakSummary(effect);
    case "sealCarries":
      return t("ability.effectSealCarries", { percent: effect.percent });
    case "web":
      return t("ability.effectWeb", {
        count: effect.count, percent: effect.percent, guard: statusDisplayName(getStatusEffect(effect.guardStatusEffectId)),
        lost: effect.durationTurns === 1 ? t("ability.nextTurn") : t("ability.nextTurns", { turns: effect.durationTurns }),
      });
    case "webFromAllies":
      return t("ability.effectWebFromAllies");
    case "webExposure":
      return t("ability.effectWebExposure", { percent: effect.percent });
    case "opponent":
      return t("ability.effectOpponent", { limit: effect.limit });
    case "opponentDamage":
      return t("ability.effectOpponentDamage", { percent: effect.percent });
    case "opponentMitigation":
      return t("ability.effectOpponentMitigation", { percent: effect.percent });
    case "opponentCooldown":
      return t("ability.effectOpponentCooldown", { turns: effect.turns });
    case "opponentKeeps":
      return t("ability.effectOpponentKeeps", { cost: effect.cost });
    case "opponentShare":
      return t("ability.effectOpponentShare", { percent: effect.percent });
    case "drillStep":
      return t(`ability.effectDrill.${effect.step}`, { percent: effect.percent });
    case "drillShare":
      return t("ability.effectDrillShare", { percent: effect.percent });
    case "drillFinale":
      return t("ability.effectDrillFinale");
    case "ignoreFearPenalty":
      return t("ability.effectIgnoreFearPenalty");
    case "order":
      return t("ability.effectOrder", { percent: effect.percent });
    case "orderEasesFear":
      return t("ability.effectOrderEasesFear", { amount: effect.amount });
    case "orderToAll":
      return t("ability.effectOrderToAll", { every: effect.every });
    case "counterSave":
      return t("ability.effectCounterSave", { amount: effect.amount, step: effect.step, counter: counterName(effect.counter) });
    case "counterReflect":
      return t(`ability.effectCounterReflect.${effect.counter}`, { percent: effect.percent });
    case "reflectForAllies":
      return t("ability.effectReflectForAllies", { percent: effect.percent });
    case "blastShield":
      return t("ability.effectBlastShield", { percent: effect.percent });
    case "blastKeeps":
      return t("ability.effectBlastKeeps", { percent: effect.percent });
    case "counterDamage":
      return t("ability.effectCounterDamage", { percent: effect.percent });
    case "counterShieldAllies":
      return t("ability.effectCounterShieldAllies", { percent: effect.percent, counter: counterName(effect.counter) });
    case "counterMitigation":
      return t("ability.effectCounterMitigation", { percent: effect.percent, counter: counterName(effect.counter) });
    case "counterMp":
      return t("ability.effectCounterMp");
    case "counterMpShare":
      return effect.percent === 100 ? t("ability.effectCounterMpShare") : t("ability.effectCounterMpShareAtPercent", { percent: effect.percent });
    case "fullCounterOutput":
      return t("ability.effectFullCounterOutput", { percent: effect.percent });
    case "counterDodge":
      return t("ability.effectCounterDodge", { chance: effect.chance, counter: counterName(effect.counter) });
    case "actFirst":
      return t("ability.effectActFirst");
    case "sureCrit":
      return t("ability.effectSureCrit");
    case "extraStrike":
      return t("ability.effectExtraStrike", { percent: effect.percent });
    case "repeatAction":
      return t("ability.effectRepeatAction", { nth: ordinal(effect.every), percent: effect.percent });
    case "repeatKeepsReady":
      return t("ability.effectRepeatKeepsReady");
    case "afterimage":
      return t("ability.effectAfterimage", { chance: effect.chance });
    case "afterimageRepeat":
      return t("ability.effectAfterimageRepeat", { percent: effect.percent });
    case "afterimageForAllies":
      return t("ability.effectAfterimageForAllies", { chance: effect.chance });
    case "stoneShell":
      return t("ability.effectStoneShell", { percent: effect.percent, rounds: effect.regrowRounds, output: effect.outputPercent });
    case "shellShards":
      return t("ability.effectShellShards", { percent: effect.percent });
    case "shellRelease":
      return effect.percent === 50 ? t("ability.effectShellRelease") : t("ability.effectShellReleaseAtPercent", { percent: effect.percent });
    case "counterStrikes":
      return t("ability.effectCounterStrikes");
    case "strikeStatus":
      return t("ability.effectStrikeStatus", { status: getStatusEffect(effect.statusEffectId).name, turns: effect.durationTurns });
    case "statusOnStrike":
      return statusOnStrikeSummary(effect);
    case "tearStatus":
      return t("ability.effectTearStatus", { status: getStatusEffect(effect.statusEffectId).name });
    case "holdStatus":
      return holdStatusSummary(effect);
    case "shareDebuffResist":
      return t("ability.effectShareDebuffResist", { percent: effect.percent });
    case "roundHeal":
      return t(effect.when ? "ability.effectRoundHealNoDamage" : "ability.effectRoundHeal", { percent: effect.percent });
    case "roundHealShare":
      return t("ability.effectRoundHealShare", { percent: effect.percent });
    case "packHunt":
      return t(effect.summonsToo ? "ability.effectPackHuntSummons" : "ability.effectPackHunt", { percent: effect.percent });
    case "packHuntEach":
      return t("ability.effectPackHuntEach", { percent: effect.percent });
    case "packCall":
      return t("ability.effectPackCall", { percent: effect.percent });
    case "spread":
      return t("ability.effectSpread", { percent: effect.percent, turns: effect.durationTurns });
    case "spreadToAll":
      return t("ability.effectSpreadToAll");
    case "spreadHarmful":
      return t("ability.effectSpreadHarmful", { turns: effect.durationTurns });
    case "answer":
      return t("ability.effectAnswer", { percent: effect.percent });
    case "answerAimed":
      return t("ability.effectAnswerAimed", { percent: effect.percent });
    case "answerStatus":
      return answerStatusSummary(effect);
    case "afflict":
      return afflictSummary(effect);
    case "afflictedDamage":
      return t("ability.effectAfflictedDamage", { percent: effect.percent });
    case "targetMissingHp":
      return t("ability.effectTargetMissingHp", { percent: effect.percent });
    case "brokenEnemyMp":
      return t("ability.effectBrokenEnemyMp", { percent: effect.percent });
    case "brokenEnemyStatus":
      return brokenEnemyStatusSummary(effect);
    case "afflictedExposure":
      return t("ability.effectAfflictedExposure", { count: effect.count, percent: effect.percent });
    default:
      return t("effect.default");
  }
}

/** Two effects of one thing as one sentence, null when these are not such a pair. */
function pairSentence(effect: AbilityEffect, next: AbilityEffect | undefined): string | null {
  if (effect.kind === "counter" && next?.kind === "counter" && next.counter === effect.counter) {
    const key = `ability.effectCounter.${effect.counter}.${effect.on}.${next.on}`;
    if (Object.hasOwn(STRINGS, key)) return t(key, { amount: effect.amount, limit: effect.limit === undefined ? "" : t("ability.effectCounterLimit", { limit: effect.limit }) });
  }
  if (effect.kind === "drag" && next?.kind === "dragMitigation") return t("ability.effectDragAndMitigation", { percent: effect.percent, mitigation: next.percent });
  if (effect.kind === "opponentDamage" && next?.kind === "opponentMitigation") return t("ability.effectOpponentForm", { damage: effect.percent, mitigation: next.percent });
  if (effect.kind === "blastCleanse" && next?.kind === "blastAllyStatus") {
    return t("ability.effectCleanseAndStatus", { cleanse: abilityEffectSummary(effect), status: statusDisplayName(getStatusEffect(next.statusEffectId)) });
  }
  return null;
}

/** What a blast's sentence says of the effects listed right after it. */
function blastPart(effect: AbilityEffect): Record<string, string | number> | null {
  switch (effect.kind) {
    case "blastShield":
      return { shield: effect.percent };
    case "blastKeeps":
      return { keeps: effect.percent };
    case "blastHeal":
      return { heal: effect.percent };
    case "blastStatus":
      return { status: statusDisplayName(getStatusEffect(effect.statusEffectId)), turns: effect.durationTurns };
    default:
      return null;
  }
}

/** A blast and what comes of it, as one sentence; null when its counter has no such sentence or a part of it is missing. */
function blastSentence(effects: readonly AbilityEffect[], index: number): { text: string; used: number } | null {
  const blast = effects[index]!;
  if (blast.kind !== "counterBlast") return null;
  const key = `ability.effectBurst.${blast.counter}`;
  if (!Object.hasOwn(STRINGS, key)) return null;
  const { percent, spends } = blast;
  let parts: Record<string, string | number> = { percent, ...(spends ? { spends, total: percent * spends } : {}) };
  let used = 1;
  for (let next = effects[index + used]; next; next = effects[index + ++used]) {
    const part = blastPart(next);
    if (!part) break;
    parts = { ...parts, ...part };
  }
  const missing = [...STRINGS[key]!.matchAll(/\{\{(\w+)/g)].some((match) => !(match[1]! in parts));
  return missing ? null : { text: t(key, parts), used };
}

export function formatAbilityEffect(ability: AbilityDefinition): string {
  const { effects } = ability;
  // What is sent back grows with a counter: the reflection and the HP beside it are told in short.
  const grows = effects.some((effect) => effect.kind === "counterReflect");
  const sentences: string[] = [];
  for (let index = 0; index < effects.length; index++) {
    const effect = effects[index]!;
    const blast = blastSentence(effects, index);
    const pair = pairSentence(effect, effects[index + 1]);
    if (pair) {
      sentences.push(pair);
      index += 1;
    } else if (blast) {
      sentences.push(blast.text);
      index += blast.used - 1;
    } else if (grows && effect.kind === "statBoost" && effect.minPercent !== undefined) {
      const flat = t("effect.signedStat", { amount: signed(effect.amount), stat: STAT_LABEL[effect.stat] ?? effect.stat });
      sentences.push(t("ability.effectStatAtLeast", { flat, percent: effect.minPercent }));
    } else if (grows && effect.kind === "reflectDamage") {
      sentences.push(t("ability.effectReflectShare", { percent: effect.percent }));
    } else if (effect.kind === "holdStatus" && effect.on === "allyThrownOff" && effects[index - 1]?.kind === "shareDebuffResist") {
      // The two sides of one bond read as one sentence.
      sentences.push(t("ability.effectShareAndHold", { share: sentences.pop()! }));
    } else sentences.push(abilityEffectSummary(effect));
  }
  return sentences.join(". ") + ".";
}

export type AbilitySource = "elite" | "boss";

const RARITIES: ArtifactRarity[] = ["common", "rare", "unique", "epic"];

/** Why `config` is not a usable `abilities` section, or `null` when it is. */
export function abilityConfigError(config: BalanceConfig["abilities"]): string | null {
  const sources = ["elite", "boss"] as const;
  const amounts: [string, number | undefined][] = [["capacity", config.capacity]];
  for (const source of sources) {
    amounts.push([`stardustPerGuard.${source}.min`, config.stardustPerGuard?.[source]?.min]);
    amounts.push([`stardustPerGuard.${source}.max`, config.stardustPerGuard?.[source]?.max]);
  }
  for (const rarity of RARITIES) {
    amounts.push([`letGoStardust.${rarity}.copy`, config.letGoStardust?.[rarity]?.copy]);
    amounts.push([`letGoStardust.${rarity}.perLevel`, config.letGoStardust?.[rarity]?.perLevel]);
    const costs = config.mergeCost?.[rarity];
    if (costs?.length !== MAX_ABILITY_LEVEL) return `abilities.mergeCost.${rarity} must list ${MAX_ABILITY_LEVEL} numbers`;
    costs.forEach((cost, level) => amounts.push([`mergeCost.${rarity}[${level}]`, cost]));
  }
  const bad = amounts.find(([, amount]) => !(Number.isInteger(amount) && amount! > 0));
  if (bad) return `abilities.${bad[0]} must be a whole number above 0`;
  const share = config.ownRareShare;
  if (!(typeof share === "number" && share >= 0 && share <= 1)) return "abilities.ownRareShare must be a number from 0 to 1";
  const inverted = sources.find((source) => config.stardustPerGuard[source].min > config.stardustPerGuard[source].max);
  if (inverted) return `abilities.stardustPerGuard.${inverted}.min must not be above its max`;
  for (const rarity of RARITIES) {
    const steps = config.changeCost?.[rarity];
    const valid =
      steps?.[0]?.fromLevel === 0 &&
      steps.every(({ fromLevel, cost }, i) => {
        const before = steps[i - 1];
        const rises = !before || (fromLevel > before.fromLevel && cost >= before.cost);
        return rises && Number.isInteger(fromLevel) && fromLevel <= MAX_ABILITY_LEVEL && Number.isInteger(cost) && cost > 0;
      });
    if (!valid) {
      return `abilities.changeCost.${rarity} must rise from level 0 to at most ${MAX_ABILITY_LEVEL}, each cost a whole number above 0 and no lower than the one before`;
    }
  }
  if (!(Number.isInteger(config.depthCap) && config.depthCap > 1)) return "abilities.depthCap must be a whole number above 1";
  for (const source of sources) {
    const chance = config.dropChance?.[source];
    if (!(typeof chance === "number" && chance >= 0 && chance <= 1)) return `abilities.dropChance.${source} must be a number from 0 to 1`;
    for (const end of ["atDepth1", "atDepthCap"] as const) {
      const weights = RARITIES.map((rarity) => config.rarityWeightsByDepth?.[source]?.[end]?.[rarity]);
      if (!weights.every((weight) => Number.isFinite(weight) && weight! >= 0) || !weights.some((weight) => weight! > 0)) {
        return `abilities.rarityWeightsByDepth.${source}.${end} must give every rarity 0 or more, and at least one above 0`;
      }
    }
  }
  return null;
}

const configError = abilityConfigError(BALANCE.abilities);
if (configError) throw new Error(`balance-config ${configError}`);

function interpolateWeight(atDepth1: number, atDepthCap: number, depth: number, depthCap: number): number {
  const clampedDepth = Math.max(1, Math.min(depthCap, depth));
  return atDepth1 + (atDepthCap - atDepth1) * ((clampedDepth - 1) / (depthCap - 1));
}

function weightsAtDepth(source: AbilitySource, depth: number): Record<ArtifactRarity, number> {
  const cfg = BALANCE.abilities.rarityWeightsByDepth[source];
  const depthCap = BALANCE.abilities.depthCap;
  const weights = {} as Record<ArtifactRarity, number>;
  for (const rarity of RARITIES) {
    weights[rarity] = interpolateWeight(cfg.atDepth1[rarity], cfg.atDepthCap[rarity], depth, depthCap);
  }
  return weights;
}

function isNamedGuard(archetypeId: Id): boolean {
  return ABILITIES.some((a) => a.archetypeIds?.includes(archetypeId));
}

/** The commons and the guard's own; a guard that no ability names drops from the whole catalog. */
export function abilityPool(archetypeId: Id): AbilityDefinition[] {
  return isNamedGuard(archetypeId) ? ABILITIES.filter((a) => !a.archetypeIds || a.archetypeIds.includes(archetypeId)) : ABILITIES;
}

/** The Rares of guards that have not appeared yet at `depth`. */
export function deeperRares(depth: number): AbilityDefinition[] {
  return ABILITIES.filter((a) => a.rarity === "rare" && a.archetypeIds?.every((id) => (getArchetype(id).minFloor ?? 0) > depth));
}

export function rollAbility(guard: { archetypeId: Id; tier: AbilitySource }, depth: number, rng: Rng, finishedIds: readonly Id[]): Id | null {
  if (!rng.chance(BALANCE.abilities.dropChance[guard.tier])) return null;
  const unfinished = (abilities: AbilityDefinition[]) => abilities.filter((a) => !finishedIds.includes(a.id));
  const pool = unfinished(abilityPool(guard.archetypeId));
  const deeper = isNamedGuard(guard.archetypeId) ? unfinished(deeperRares(depth)) : [];
  const weights = weightsAtDepth(guard.tier, depth);
  const entries = RARITIES.filter((rarity) => pool.some((a) => a.rarity === rarity) || (rarity === "rare" && deeper.length > 0))
    .map((rarity) => [rarity, weights[rarity]] as const)
    .filter(([, weight]) => weight > 0);
  if (entries.length === 0) return null;
  const rarity = rng.weightedPick(entries, ([, weight]) => weight)[0];
  const own = pool.filter((a) => a.rarity === rarity);
  if (rarity !== "rare" || deeper.length === 0) return rng.pick(own).id;
  if (own.length > 0 && rng.chance(BALANCE.abilities.ownRareShare)) return rng.pick(own).id;
  return rng.pick(deeper).id;
}
