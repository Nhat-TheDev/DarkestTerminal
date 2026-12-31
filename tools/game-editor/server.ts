import { readFile, writeFile } from "fs/promises";
import path from "path";
import { getCatalog, computeCharacter, computeMonster, computeDamage, computeSkillPreview, computeMatchup, simulateLevelByDepth } from "./calc";
import type { ArtifactAnimations, FormDefinition, GrowthWeights, MonsterArchetype, MonsterTier, SkillDefinition, SkillEffect, StatusEffectDefinition, CharacterClass, ArtifactDefinition, AbilityDefinition } from "../../src/types";
import { validateClass } from "../../src/data/classes";
import { validateGrowthWeights } from "../../src/data/growthWeights";
import { validateStatusEffect } from "../../src/data/statusEffects";
import { MONSTER_ARCHETYPES, MONSTER_SKILLS, assertMonsterDataConsistent, assertMonsterKitConsistent } from "../../src/data/monsters";
import { validateArtifactCatalog } from "../../src/data/artifactRules";
import type { FearTier } from "../../src/engine/resolver";
import { parseBackdrops, type BackdropsFile } from "../../src/data/backdrops";
import { parseRoomNames, type RoomNameEntry } from "../../src/data/roomNames";
import { propBoundsError } from "../../src/ui/backdrop";
import { DIVIDER_WIDTH } from "../../src/ui/layout";
import type { EventDefinition } from "../../src/types";
import { previewScene, type PreviewOptions } from "./backdropPreview";
import { defenseConfigError, targetingConfigError, type TargetingConfig } from "../../src/data/balanceConfig";
import { NESTED_BALANCE_SECTIONS, nestedBalanceError } from "./balanceCheck";
import { ARTIFACT_ANIMATION_KINDS, validateAnimationReferences, validateReactionReferences, validateReactionAnimation, type CombatFxConfig } from "../../src/data/combatFx";
import { editSkillEffectAnimation, editCombatFxPreset, isCombatFxEffect, mergeCombatFxDraft, mergeCombatFxEffect, previewCombatFx, type CombatFxPlayback } from "./combatFxPreview";
import { SKILL_RULES } from "./skillRules";
import { IMPACT_TICKS, REVEAL_TICK_MS, SESSION_MIN_TICKS } from "../../src/ui/revealQueue";

const HTML_PATH = path.resolve(import.meta.dir, "index.html");
const DATA_DIR = path.resolve(import.meta.dir, "../../data");
const SPRITES_PATH = path.join(DATA_DIR, "sprites.json");
const MONSTERS_PATH = path.join(DATA_DIR, "monsters.json");
const BACKDROPS_PATH = path.join(DATA_DIR, "backdrops.json");
const ROOM_NAMES_PATH = path.join(DATA_DIR, "room-names.json");
const PORT = 4592;
let combatFxWrites: Promise<void> = Promise.resolve();

function queueCombatFxWrite<T>(operation: () => Promise<T>): Promise<T> {
  const write = combatFxWrites.then(operation);
  combatFxWrites = write.then(() => {}, () => {});
  return write;
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function badRequest(message: string): Response {
  return json({ error: message }, 400);
}

function matchesOriginal(current: unknown, original: unknown): boolean {
  if (original !== null && typeof original === "object" && !Array.isArray(original)) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return false;
    return Object.entries(original).every(([key, value]) => matchesOriginal((current as Record<string, unknown>)[key], value));
  }
  return JSON.stringify(current) === JSON.stringify(original);
}

function staleEdit(): Response {
  return json({ error: "Data changed on disk. Your draft was kept; reload before saving." }, 409);
}

function toFearTier(value: unknown): FearTier {
  const n = Number(value);
  return (n === 1 || n === 2 || n === 3 || n === 4 ? n : 1) as FearTier;
}

/** The loader's message for data it would refuse; the check gets copies because loaders fill in defaults. */
function loaderError(check: () => void): string | null {
  try {
    check();
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function readJsonFile(name: string): Promise<unknown> {
  const raw = await readFile(path.join(DATA_DIR, name), "utf8");
  return JSON.parse(raw);
}

async function roomEntriesOnDisk(): Promise<RoomNameEntry[]> {
  return Object.values(parseRoomNames(await readJsonFile("room-names.json"))).flat();
}

async function eventsOnDisk(): Promise<EventDefinition[]> {
  return (await readJsonFile("events.json")) as EventDefinition[];
}

async function writeJsonFile(name: string, data: unknown): Promise<void> {
  await writeFile(path.join(DATA_DIR, name), JSON.stringify(data, null, 2) + "\n", "utf8");
}

function applyNumericPatch(target: Record<string, unknown>, patch: Record<string, unknown>, allowedKeys: readonly string[]): string | null {
  for (const [key, value] of Object.entries(patch)) {
    if (!allowedKeys.includes(key)) return `Field "${key}" is not editable.`;
    if (typeof value !== "number" || !Number.isFinite(value)) return `Field "${key}" must be a finite number.`;
    target[key] = value;
  }
  return null;
}

/** Sets the numbers `patch` names, each of which must already exist in `target` as a number; nested objects are followed, arrays and new keys are refused. */
function applyNestedNumericPatch(target: Record<string, unknown>, patch: Record<string, unknown>, trail = ""): string | null {
  for (const [key, value] of Object.entries(patch)) {
    const path = trail + key;
    const current = target[key];
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      if (typeof current !== "object" || current === null || Array.isArray(current)) return `Field "${path}" is not editable.`;
      const err = applyNestedNumericPatch(current as Record<string, unknown>, value as Record<string, unknown>, `${path}.`);
      if (err) return err;
    } else if (typeof current !== "number") {
      return `Field "${path}" is not editable.`;
    } else if (typeof value !== "number" || !Number.isFinite(value)) {
      return `Field "${path}" must be a finite number.`;
    } else {
      target[key] = value;
    }
  }
  return null;
}

const CLASS_BASE_FIELDS = ["baseAttack", "baseDefense", "baseMaxHp", "baseMaxMp", "baseMagicPower", "baseAggro", "baseSpeed", "baseAccuracy"] as const;
const CLASS_GROWTH_FIELDS = ["attack", "defense", "maxHp", "maxMp", "magicPower", "speed", "accuracy"] as const;
const MONSTER_BASE_FIELDS = ["baseHp", "baseAttack", "baseDefense", "baseSpeed", "baseAccuracy", "expReward"] as const;
const BALANCE_COMBAT_FIELDS = ["defenseGroundBase", "maxDefenseReductionPercent", "defenseMitigationY", "defensiveLowHpSkillChance"] as const;
const BALANCE_SURVIVAL_FIELDS = [
  "initialFear", "initialSatiety", "satietyDrainCombat", "satietyDrainEvent", "exhaustedThreshold",
  "exhaustedStatMultiplier", "dyingThreshold", "dyingDamagePerRound", "dyingDamageMaxHpFraction", "campSatietyRestore",
  "eatDrinkRestoreFraction", "eatDrinkSatietyRestore", "chatRestoreFraction", "chatFearRelief",
  "campReflectionTier1Threshold", "campReflectionTier2Threshold", "campReflectionTier3Threshold", "campReflectionTier4Threshold",
  "fearPerRoundBase", "fearPerRoundLowHp", "fearPerRoundBaseCap", "fearPerRoundLowHpCap",
  "fearPerRoundDepthGrowth", "fearLowHpThresholdFraction", "fearPerHitTaken", "fearPerHitTakenCap", "fearVictoryRelief", "fearVictoryReliefQuick",
  "fearQuickVictoryRoundThreshold", "fearEliteOrBossVictoryRelief", "fearEliteOrBossVictoryReliefQuick",
  "fearEliteOrBossQuickVictoryRoundThreshold",
] as const;
const BALANCE_PARTY_FIELDS = ["maxEquippedArtifacts", "startingExplorationKits", "maxExplorationKits", "startingCoins"] as const;
const BALANCE_ITEMS_FIELDS = ["itemDropChance", "trophyDropShare", "groupDropMultiplier"] as const;
const BALANCE_FLOOR_GENERATION_FIELDS = ["minRouteRooms", "maxRouteRooms", "minRestRoomsPerRoute", "maxRestRoomsPerRoute", "minEventRoomsPerRoute", "commonMaxEventRoomsPerRoute", "maxEventRoomsPerRoute", "manyEventsFloorChance", "maxParallelLanes", "maxLanesPerSplit", "crossMergeChance", "maxCrossBranchRooms", "minLaneRooms", "splitChance", "nestedSplitChance", "eventRoomWeight", "restRoomWeight", "generationAttempts", "typeAttemptsPerShape", "unknownRoomsMeanAtFirstFloor", "unknownRoomsMeanGrowthPerFloor", "unknownRoomsMeanCapDepth", "unknownRoomsSpread"] as const;
const BALANCE_EVENTS_FIELDS = ["commonTierWeight", "rareTierWeight", "merchantOfferCount", "merchantRefreshCostCoins", "merchantMaxRefreshes", "bloodAltarHpPercent", "collapsedFloorHpPercent", "collapsedFloorSuccessChance", "eventGuardianStatMultiplier", "wanderingHermitExchangeCostCoins"] as const;
const LEVEL_GROWTH_MULTIPLIER_FIELDS = ["maxHp", "attack", "defense", "exp"] as const;
const LEVEL_GROWTH_TOP_FIELDS = ["expRewardDepthRate", "bossFloorInterval"] as const;

function applyTierRangePatch(target: Record<string, unknown>, patch: Record<string, unknown>): string | null {
  for (const [tier, value] of Object.entries(patch)) {
    if (!Object.hasOwn(target, tier)) return `Tier "${tier}" is not editable.`;
    if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => typeof n === "number" && Number.isFinite(n))) {
      return `coinDropByTier.${tier} must be a [min, max] pair of finite numbers.`;
    }
    const [min, max] = value as [number, number];
    if (min > max) return `coinDropByTier.${tier}: min (${min}) must be <= max (${max}).`;
    target[tier] = [min, max];
  }
  return null;
}

interface SpriteData {
  rows: string[];
  palette: Record<string, string>;
}

interface SpritesFile {
  classes: Record<string, SpriteData>;
  forms: Record<string, SpriteData>;
  summons: Record<string, SpriteData>;
  monsters: Record<string, SpriteData>;
  elites: Record<string, SpriteData>;
  bosses: Record<string, SpriteData>;
  events: Record<string, SpriteData>;
  rest: Record<string, SpriteData>;
  treasure: Record<string, SpriteData>;
  temple: Record<string, SpriteData>;
  torch: Record<string, SpriteData>;
}

type Category = "classes" | "forms" | "monsters" | "elites" | "bosses" | "summons" | "events" | "rest" | "treasure" | "temple" | "torch";
const CATEGORIES: Category[] = ["classes", "forms", "monsters", "elites", "bosses", "summons", "events", "rest", "treasure", "temple", "torch"];

function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as string[]).includes(value);
}

const MAX_HEIGHT: Record<Category, number> = { classes: 10, forms: 10, monsters: 10, elites: 11, bosses: 15, summons: 10, events: 15, rest: 15, treasure: 15, temple: 15, torch: 15 };
const MAX_WIDTH: Partial<Record<Category, number>> = { summons: 13, events: 30, rest: 30, treasure: 30, temple: 30, torch: DIVIDER_WIDTH };

function validateSprite(sprite: unknown, category: Category): string | null {
  if (typeof sprite !== "object" || sprite === null) return "Missing sprite data.";
  const { rows, palette } = sprite as Record<string, unknown>;
  if (!Array.isArray(rows) || rows.length === 0) return "Sprite needs at least 1 row.";
  if (rows.length > MAX_HEIGHT[category]) return `Sprite height must be at most ${MAX_HEIGHT[category]} rows for this category.`;
  const width = typeof rows[0] === "string" ? rows[0].length : 0;
  if (width === 0) return "Sprite width must be greater than 0.";
  const maxWidth = MAX_WIDTH[category];
  if (maxWidth !== undefined && width > maxWidth) return `Sprite width must be at most ${maxWidth} columns for this category.`;
  for (const row of rows) {
    if (typeof row !== "string" || row.length !== width) return "All rows must have the same width.";
  }
  if (typeof palette !== "object" || palette === null) return "Missing palette.";
  const paletteEntries = Object.entries(palette as Record<string, unknown>);
  for (const [key, value] of paletteEntries) {
    if (key === ".") return `Can't use "." as a color character (reserved for empty cells).`;
    if (key.length !== 1) return `Palette character "${key}" must be exactly 1 character.`;
    if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) return `Invalid color for "${key}": ${String(value)}`;
  }
  const used = new Set((rows as string[]).join("").split("").filter((c) => c !== "."));
  const paletteKeys = new Set(paletteEntries.map(([key]) => key));
  for (const c of used) {
    if (!paletteKeys.has(c)) return `Character "${c}" is used in the sprite but has no color in the palette.`;
  }
  return null;
}

const ROLE_TO_SPRITE_CATEGORY: Record<MonsterTier, Category> = { normal: "monsters", elite: "elites", boss: "bosses" };

function emptySprite(category: Category): SpriteData {
  const width = 9;
  const height = Math.min(9, MAX_HEIGHT[category]);
  return { rows: Array.from({ length: height }, () => ".".repeat(width)), palette: {} };
}

// A role with no sprite fails assertMonsterSpritesConsistent() and crashes the game and tests,
// so a new archetype gets a blank placeholder per role.
async function ensureMonsterSprites(entry: { id: string; roles?: MonsterTier[] }): Promise<void> {
  const categories = [...new Set((entry.roles ?? []).map((r) => ROLE_TO_SPRITE_CATEGORY[r]))];
  if (categories.length === 0) return;
  const raw = await readFile(SPRITES_PATH, "utf8");
  const data = JSON.parse(raw) as SpritesFile;
  let changed = false;
  for (const category of categories) {
    if (!data[category][entry.id]) {
      data[category][entry.id] = emptySprite(category);
      changed = true;
    }
  }
  if (changed) await writeFile(SPRITES_PATH, JSON.stringify(data, null, 2) + "\n", "utf8");
}

const ENTITY_TYPES = ["monster", "artifact", "item", "status", "monster-skill"] as const;
type EntityType = (typeof ENTITY_TYPES)[number];

function isEntityType(value: string): value is EntityType {
  return (ENTITY_TYPES as readonly string[]).includes(value);
}

const ENTITY_FILES: Record<EntityType, string> = {
  monster: "monsters.json",
  artifact: "artifacts.json",
  item: "items.json",
  status: "status-effects.json",
  "monster-skill": "monster-skills.json",
};

const COMBAT_FX_CATALOG_MAPPINGS: Partial<Record<EntityType, (file: CombatFxConfig) => [string, Record<string, string | null>]>> = {
  item: (file) => ["items", file.items],
  status: (file) => ["statuses", file.statuses],
  monster: (file) => ["basicAttacks.monsters", file.basicAttacks.monsters],
};

async function assertNewCombatFxMappingsOnDisk(current: CombatFxConfig, next: CombatFxConfig): Promise<void> {
  for (const type of ENTITY_TYPES) {
    const mapping = COMBAT_FX_CATALOG_MAPPINGS[type];
    if (!mapping) continue;
    const [section, table] = mapping(next);
    const [, before] = mapping(current);
    const ids = Object.keys(table).filter((id) => !Object.hasOwn(before, id));
    if (ids.length === 0) continue;
    const entries = await readJsonFile(ENTITY_FILES[type]) as { id: string }[];
    const missing = ids.find((id) => !entries.some((entry) => entry.id === id));
    if (missing) throw new Error(`Catalog entry for ${section}.${missing} no longer exists. Reload to refresh the catalogs.`);
  }
}

/** `pending` holds catalog files (by name) as they would be after the write being checked. */
async function assertEffectAnimationsOnDisk(file: CombatFxConfig, pending: Record<string, unknown> = {}): Promise<void> {
  const read = (name: string) => Object.hasOwn(pending, name) ? Promise.resolve(pending[name]) : readJsonFile(name);
  const [classes, monsters, summons, items, statuses, artifacts, abilities, forms] = await Promise.all(["classes.json", "monster-skills.json", "summons.json", "items.json", "status-effects.json", "artifacts.json", "abilities.json", "forms.json"].map(read)) as [
    CharacterClass[], SkillDefinition[], { skills: SkillDefinition[] }, { effects?: SkillEffect[] }[], StatusEffectDefinition[], ArtifactDefinition[], AbilityDefinition[], FormDefinition[],
  ];
  validateAnimationReferences([...classes.flatMap((entry) => entry.skills), ...monsters, ...summons.skills], items, statuses, file, forms);
  validateReactionReferences(file, statuses, classes, [...artifacts, ...abilities]);
}

/**
 * Run the game loaders' checks against the proposed catalog before writing it to disk.
 */
async function catalogErrorOnDisk(entityType: EntityType, entries: { id: string }[]): Promise<string | null> {
  try {
    if (entityType === "artifact") validateArtifactCatalog(entries as ArtifactDefinition[]);
    if (entityType === "monster" || entityType === "monster-skill") {
      const archetypes = entityType === "monster" ? (entries as unknown as MonsterArchetype[]) : MONSTER_ARCHETYPES;
      const skills = entityType === "monster-skill" ? (entries as unknown as SkillDefinition[]) : MONSTER_SKILLS;
      assertMonsterDataConsistent(archetypes);
      assertMonsterKitConsistent(archetypes, skills);
    }
    if (entityType === "monster") {
      const abilities = await readJsonFile("abilities.json") as AbilityDefinition[];
      const guards = new Set((entries as unknown as MonsterArchetype[])
        .filter((a) => a.roles.some((role) => role === "elite" || role === "boss")).map((a) => a.id));
      const missing = abilities.flatMap((a) => a.archetypeIds ?? []).find((id) => !guards.has(id));
      if (missing) return `Monster "${missing}" is still used by an ability.`;
    }
    if (entityType === "status") {
      const classes = await readJsonFile("classes.json") as CharacterClass[];
      const statuses = entries as StatusEffectDefinition[];
      for (const status of statuses) validateStatusEffect(status);
      for (const cls of classes) validateClass(cls, statuses);
      const ids = new Set(entries.map((e) => e.id));
      const named = [
        ...MONSTER_SKILLS.flatMap((s) => [...(s.effects ?? []), ...(s.chargeEffects ?? [])].flatMap((e) => [e.statusEffectId, ...(e.alsoApplyStatusEffectIds ?? [])])),
        ...MONSTER_ARCHETYPES.flatMap((a) => (a.shell ? [a.shell.breakStatusId] : [])),
      ].filter((id): id is string => id !== undefined);
      const missing = named.find((id) => !ids.has(id));
      if (missing) return `Status "${missing}" is still used by a monster skill or shell.`;
    }
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  return null;
}

function validateEntry(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null) return "Entry must be an object.";
  const { id, name, description } = entry as Record<string, unknown>;
  if (typeof id !== "string" || !/^[a-z][a-z0-9-]*$/.test(id)) {
    return "id must start with a lowercase letter and contain only lowercase letters/digits/hyphens.";
  }
  if (typeof name !== "string" || name.length === 0) return "name is required.";
  if (typeof description !== "string" || description.length === 0) return "description is required.";
  return null;
}

function leafError(key: string, base: unknown, entry: unknown, statuses: Set<string>, damageTypes: Set<string>): string | null {
  if (/damageType$/i.test(key) && typeof entry === "string" && !damageTypes.has(entry)) return `Unknown damage type "${entry}".`;
  if (SKILL_RULES.probabilityFields.includes(key) && typeof entry === "number" && (entry < 0 || entry > 1)) return `Field "${key}" must be between 0 and 1.`;
  if (SKILL_RULES.percentChanceFields.includes(key) && typeof entry === "number" && (entry < 0 || entry > 100)) return `Field "${key}" must be between 0 and 100.`;
  if (["id", "name", "slot", "rank", "kind"].includes(key) && base !== entry) return `Field "${key}" cannot be changed.`;
  if (key === "target" && base !== entry && (typeof entry !== "string" || !SKILL_RULES.targets.includes(entry))) return `Invalid target.`;
  const minimum = SKILL_RULES.integerFieldMinimums[key];
  if (typeof entry === "number" && minimum !== undefined && (!Number.isInteger(entry) || entry < minimum)) return `Invalid value for "${key}".`;
  if (typeof entry === "string" && base !== entry && /status(?:effect)?ids?$/i.test(key) && !statuses.has(entry)) return `Unknown status "${entry}".`;
  if (typeof entry === "string" && base !== entry && /ids?$/i.test(key) && !/status(?:effect)?ids?$/i.test(key)) return `Reference "${key}" cannot be changed.`;
  return null;
}

function effectError(base: Record<string, unknown> | undefined, effect: unknown, statuses: Set<string>, damageTypes: Set<string>): string | null {
  if (effect === null || typeof effect !== "object" || Array.isArray(effect)) return "Every effect must be an object.";
  const entry = effect as Record<string, unknown>;
  const kind = entry.kind;
  if (typeof kind !== "string" || !Object.hasOwn(SKILL_RULES.effectFields, kind)) return `Unknown effect kind "${String(kind)}".`;
  if (!base && !SKILL_RULES.addableEffectKinds.includes(kind)) return `A "${kind}" effect cannot be added.`;
  const allowed = new Set(["kind", "animation", ...SKILL_RULES.effectFields[kind]!]);
  for (const key of Object.keys(entry)) {
    if (key === "kind") continue;
    if (key === "animation") {
      if (entry[key] !== null && typeof entry[key] !== "string") return `Invalid value for "animation".`;
      continue;
    }
    if (base && Object.hasOwn(base, key)) {
      const error = skillEditError(base[key], entry[key], statuses, damageTypes, key);
      if (error) return error;
      continue;
    }
    if (!allowed.has(key)) return `Field "${key}" does not belong to a "${kind}" effect.`;
    const value = entry[key];
    if (value !== null && typeof value === "object") return `Field "${key}" cannot be added.`;
    if (typeof value === "number" && !Number.isFinite(value)) return `Invalid value for "${key}".`;
    const error = leafError(key, undefined, value, statuses, damageTypes);
    if (error) return error;
  }
  if (base) for (const key of Object.keys(base)) {
    if (!Object.hasOwn(entry, key) && (!allowed.has(key) || key === "kind")) return `Field "${key}" cannot be removed.`;
  }
  for (const key of SKILL_RULES.effectRequiredFields[kind] ?? []) {
    if (entry[key] === undefined && !SKILL_RULES.requiredFieldAlternatives[key]?.some((alternative) => entry[alternative] !== undefined)) return `A "${kind}" effect needs "${key}".`;
  }
  if (entry.target !== undefined && (typeof entry.target !== "string" || !SKILL_RULES.effectTargets.includes(entry.target))) return "An effect target must be self, an all-targets option or randomOtherEnemy.";
  if (kind === "modifyStat" && entry.stat !== undefined && !SKILL_RULES.effectSelectFields.stat!.includes(String(entry.stat)) && base?.stat !== entry.stat) return `Unknown stat "${String(entry.stat)}".`;
  if (kind === "modifyCombatStat" && entry.combatStat !== undefined && !SKILL_RULES.effectSelectFields.combatStat!.includes(String(entry.combatStat)) && base?.combatStat !== entry.combatStat) return `Unknown combat stat "${String(entry.combatStat)}".`;
  return null;
}

function effectListError(base: unknown[], entry: unknown, statuses: Set<string>, damageTypes: Set<string>): string | null {
  if (!Array.isArray(entry)) return `Field "effects" must be a list.`;
  if (base.length > 0 && entry.length === 0) return "A skill needs at least one effect.";
  const seen = new Map<string, number>();
  for (const effect of entry) {
    const kind = (effect as { kind?: unknown } | null)?.kind;
    const occurrence = seen.get(String(kind)) ?? 0;
    seen.set(String(kind), occurrence + 1);
    const matches = base.filter((candidate) => (candidate as { kind?: unknown }).kind === kind);
    const error = effectError(matches[occurrence] as Record<string, unknown> | undefined, effect, statuses, damageTypes);
    if (error) return error;
  }
  return null;
}

function skillEditError(base: unknown, entry: unknown, statuses: Set<string>, damageTypes: Set<string>, key = ""): string | null {
  if (SKILL_RULES.lockedGroups.includes(key) && JSON.stringify(base) !== JSON.stringify(entry)) return `Field "${key}" cannot be changed.`;
  if (base === null || entry === null) return base === entry ? null : `Field "${key}" cannot be changed.`;
  if (key === "effects" && Array.isArray(base)) return effectListError(base, entry, statuses, damageTypes);
  if (Array.isArray(base)) {
    if (!Array.isArray(entry) || base.length !== entry.length) return `Field "${key}" cannot change length.`;
    for (let i = 0; i < base.length; i++) {
      const error = skillEditError(base[i], entry[i], statuses, damageTypes, key);
      if (error) return error;
    }
    return null;
  }
  if (typeof base === "object") {
    if (typeof entry !== "object" || Array.isArray(entry)) return `Invalid field "${key}".`;
    const before = base as Record<string, unknown>, after = entry as Record<string, unknown>;
    if (Object.keys(before).length !== Object.keys(after).length || Object.keys(before).some((field) => !Object.hasOwn(after, field))) return `Fields in "${key}" cannot be added or removed.`;
    for (const field of Object.keys(before)) {
      const error = skillEditError(before[field], after[field], statuses, damageTypes, field);
      if (error) return error;
    }
    return null;
  }
  if (typeof base !== typeof entry || typeof entry === "number" && !Number.isFinite(entry)) return `Invalid value for "${key}".`;
  return leafError(key, base, entry, statuses, damageTypes);
}

type ItemEntry = { id: string; tier?: string; archetypeIds?: string[]; effects?: unknown[] };

const isTrophy = (item: ItemEntry | undefined): boolean => !!item?.archetypeIds?.length;

/** Trophies pair with data/barter.json, which this editor doesn't write, so edits that would desync the two are refused. */
function trophyPairingError(before: ItemEntry | undefined, after: ItemEntry | undefined): string | null {
  if (!isTrophy(before) && !isTrophy(after)) return null;
  if (isTrophy(after) && after!.effects?.length) return "A trophy must have no effects.";
  const samePairing = isTrophy(before) && isTrophy(after) && before!.id === after!.id && before!.tier === after!.tier;
  return samePairing ? null : "Creating, deleting, renaming, re-tiering or converting a trophy needs a matching change in data/barter.json — edit items.json and barter.json together by hand.";
}

Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/") {
      const html = await readFile(HTML_PATH, "utf8");
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    if (req.method === "GET" && url.pathname === "/api/meta") {
      return json(getCatalog());
    }

    if (req.method === "GET" && url.pathname === "/api/sprites") {
      const data = await readFile(SPRITES_PATH, "utf8");
      return new Response(data, { headers: { "content-type": "application/json" } });
    }

    if (req.method === "GET" && url.pathname === "/api/combat-fx") {
      return json(await readJsonFile("combat-fx.json"));
    }

    if (req.method === "GET" && url.pathname === "/api/combat-fx-catalogs") {
      const files = { forms: "forms.json", classes: "classes.json", monsters: "monsters.json", summons: "summons.json", items: "items.json", statuses: "status-effects.json", monsterSkills: "monster-skills.json", artifacts: "artifacts.json", abilities: "abilities.json" };
      const catalogs = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, name]) => [key, await readJsonFile(name)])));
      return json({ ...catalogs, artifactAnimations: ARTIFACT_ANIMATION_KINDS });
    }

    if (req.method === "POST" && url.pathname === "/api/reaction-animation") {
      try {
        const body = await req.json() as { catalog: string; id: string; path: (string | number)[]; base: unknown; animation: string | null };
        if (!["classes", "status-effects", "artifacts", "abilities", "forms"].includes(body.catalog) || !Array.isArray(body.path)) return badRequest("Choose a reaction catalog and field.");
        return await queueCombatFxWrite(async () => {
          const filename = body.catalog + ".json";
          const entries = await readJsonFile(filename) as { id: string; [key: string]: unknown }[];
          const entry = entries.find((record) => record.id === body.id);
          if (!entry) return badRequest("Choose an existing catalog entry.");
          const [section, key, leaf] = body.path;
          const nested = entry[section as string];
          let target: object | undefined;
          let field = "animation";
          let attack = false;
          if (body.catalog === "classes" && section === "passiveSkill" && body.path.length === 2 && ["bonusDamageAnimation", "secondCloneAnimation"].includes(String(key))) {
            target = nested as typeof target;
            field = key as string;
          } else if (body.path.length === 2 && key === "animation" &&
            ((body.catalog === "forms" && section === "basicAttack") ||
              (body.catalog === "status-effects" && ["detonation", "stepTrigger", "basicAttackOverride"].includes(String(section))))) {
            target = nested as typeof target;
            attack = true;
          } else if (body.catalog === "status-effects" && section === "shield" && key === "onAbsorb" && leaf === "animation" && body.path.length === 3) {
            target = (nested as StatusEffectDefinition["shield"])?.onAbsorb;
            attack = true;
          } else if (body.catalog === "artifacts" && section === "rules" && Number.isSafeInteger(key)
            && leaf === "operations" && body.path[3] === 0 && body.path.length === 5) {
            const operation = (nested as ArtifactDefinition["rules"])?.[key as number]?.operations[0];
            const name = body.path[4] as keyof ArtifactAnimations;
            if (!operation || typeof name !== "string" || !Object.hasOwn(ARTIFACT_ANIMATION_KINDS, name)
              || !ARTIFACT_ANIMATION_KINDS[name].includes(operation.kind)) return badRequest("Choose an existing artifact effect.");
            target = operation;
            field = name;
            attack = field === "animation";
          } else if (body.catalog === "status-effects" && body.path.length === 2 && ["woundOnHit", "counterAttack", "onHitAoeDamage"].includes(String(section)) && key === "animation") {
            target = nested as typeof target;
          } else if (body.path.length === 3 && leaf === "animation" && Number.isSafeInteger(key) && (key as number) >= 0 && Array.isArray(nested)) {
            const candidate = nested[key as number] as { [key: string]: unknown } | undefined;
            if (body.catalog === "status-effects" && section === "perTurnEffects" && candidate?.kind === "damage"
              || ["artifacts", "abilities"].includes(body.catalog) && section === "effects" && candidate?.kind === "autoDamage") target = candidate;
          }
          if (!target || typeof target !== "object") return badRequest("Choose an existing reaction field.");
          if (JSON.stringify(entry) !== JSON.stringify(body.base)) return json({ error: "This catalog entry changed on disk. Reload before saving." }, 409);
          const animation = body.animation === "__default__" ? undefined : body.animation;
          if (animation !== undefined && animation !== null && typeof animation !== "string") return badRequest("Choose an animation, Game default or No effect.");
          const config = await readJsonFile("combat-fx.json") as CombatFxConfig;
          if (!attack) validateReactionAnimation(animation, config, `${body.catalog}.${body.id}.${body.path.join(".")}`);
          if (animation === undefined) Reflect.deleteProperty(target, field);
          else Reflect.set(target, field, animation);
          await assertEffectAnimationsOnDisk(config, { [filename]: entries });
          await writeJsonFile(filename, entries);
          return json({ entry });
        });
      } catch (error) {
        return badRequest(error instanceof Error ? error.message : "Invalid reaction animation.");
      }
    }

    if (req.method === "POST" && url.pathname === "/api/skill-animation") {
      try {
        const body = await req.json() as { catalog: string; skillId: string; rank?: number; section: string; index: unknown; onHitStatus?: boolean; base: unknown; animation: unknown };
        if (!["classes", "monster-skills", "summons"].includes(body.catalog) || !["effects", "chargeEffects"].includes(body.section)) return badRequest("Choose a skill catalog and effect section.");
        return await queueCombatFxWrite(async () => {
          const filename = body.catalog + ".json";
          const data = await readJsonFile(filename);
          const skills: SkillDefinition[] = body.catalog === "classes" ? (data as { skills: SkillDefinition[] }[]).flatMap((entry) => entry.skills) : body.catalog === "summons" ? (data as { skills: SkillDefinition[] }).skills : data as SkillDefinition[];
          const skill = skills.find((entry) => entry.id === body.skillId);
          const owner = body.rank === undefined ? skill : skill?.ranks?.find((rank) => rank.rank === body.rank);
          const section = body.section as "effects" | "chargeEffects";
          if (!owner || section === "chargeEffects" && body.rank !== undefined) return badRequest("Choose an existing skill or rank.");
          const record = owner as Pick<SkillDefinition, "effects" | "chargeEffects">;
          const config = await readJsonFile("combat-fx.json") as CombatFxConfig;
          if (body.onHitStatus) {
            const effect = record[section]?.[body.index as number];
            if (!Number.isSafeInteger(body.index) || !effect?.onHitStatus) return badRequest("Choose an existing on-hit status.");
            if (JSON.stringify(effect) !== JSON.stringify(body.base)) return json({ error: "Skill effect changed. Reload before saving." }, 409);
            const visual = body.animation === "__default__" ? undefined : body.animation;
            if (visual != null && typeof visual !== "string") return badRequest("Choose an animation.");
            validateReactionAnimation(visual, config, "onHitStatus");
            if (visual === undefined) delete effect.onHitStatus.animation;
            else effect.onHitStatus.animation = visual;
          } else {
            record[section] = editSkillEffectAnimation(record[section] ?? [], body.index, body.base, body.animation, config);
          }
          await writeJsonFile(filename, data);
          return json({ effect: record[section]![body.index as number] });
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid skill animation.";
        return json({ error: message }, message.startsWith("Conflict at ") ? 409 : 400);
      }
    }

    if (req.method === "POST" && url.pathname === "/api/combat-fx") {
      try {
        const body = await req.json() as { base?: unknown; draft?: unknown; effect?: unknown; animation?: unknown };
        const write = queueCombatFxWrite(async () => {
          const current = await readJsonFile("combat-fx.json") as CombatFxConfig;
          const next = Object.hasOwn(body, "draft") ? mergeCombatFxDraft(current, body.base, body.draft) : mergeCombatFxEffect(current, body.effect, body.animation);
          await assertNewCombatFxMappingsOnDisk(current, next);
          await assertEffectAnimationsOnDisk(next);
          await writeJsonFile("combat-fx.json", next);
          return next;
        });
        return json({ ok: true, file: await write });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid combat animation.";
        return json({ error: message }, message.startsWith("Conflict at ") ? 409 : 400);
      }
    }

    if (req.method === "POST" && url.pathname === "/api/combat-fx-preset") {
      try {
        const body = await req.json() as { file: CombatFxConfig; action?: unknown; id?: unknown; newId?: unknown };
        const next = editCombatFxPreset(body.file, body.action, body.id, body.newId);
        await assertEffectAnimationsOnDisk(next);
        return json(next);
      } catch (error) {
        return badRequest(error instanceof Error ? error.message : "Invalid preset action.");
      }
    }

    if (req.method === "POST" && url.pathname === "/api/combat-fx-preview") {
      try {
        const body = await req.json() as { file: CombatFxConfig; effect?: unknown; frameIndex?: number; playback?: CombatFxPlayback; reaction?: boolean; reverse?: unknown; classId?: unknown; monsterId?: unknown };
        if (!isCombatFxEffect(body.effect, body.file) || typeof body.reverse !== "boolean" || typeof body.classId !== "string" || typeof body.monsterId !== "string") return badRequest("Invalid preview options.");
        return json({ cells: previewCombatFx(body.file, { effect: body.effect, frameIndex: body.frameIndex, playback: body.playback, reaction: body.reaction, reverse: body.reverse, classId: body.classId, monsterId: body.monsterId }), timing: { tickMs: REVEAL_TICK_MS, impactTicks: IMPACT_TICKS, minTicks: SESSION_MIN_TICKS } });
      } catch (error) {
        return badRequest(error instanceof Error ? error.message : "Invalid combat preview.");
      }
    }

    if (req.method === "GET" && url.pathname === "/api/monsters") {
      const data = await readFile(MONSTERS_PATH, "utf8");
      return new Response(data, { headers: { "content-type": "application/json" } });
    }

    if (req.method === "POST" && url.pathname === "/api/sprites") {
      let body: { category?: unknown; id?: unknown; sprite?: unknown; base?: unknown };
      try {
        body = (await req.json()) as typeof body;
      } catch {
        return badRequest("Body is not valid JSON.");
      }

      const { category, id, sprite } = body;
      if (!Object.hasOwn(body, "base")) return badRequest("Sprite base is required.");
      if (!isCategory(category)) return badRequest(`category must be one of: ${CATEGORIES.join(", ")}.`);
      if (typeof id !== "string" || !/^[a-z][a-z0-9-]*$/.test(id)) {
        return badRequest("id must start with a lowercase letter and contain only lowercase letters/digits/hyphens.");
      }
      const validationError = validateSprite(sprite, category);
      if (validationError) return badRequest(validationError);
      
      return queueCombatFxWrite(async () => {
        const data = JSON.parse(await readFile(SPRITES_PATH, "utf8")) as SpritesFile;
        if (JSON.stringify(data[category][id] ?? null) !== JSON.stringify(body.base)) return json({ error: "Sprite changed on disk. Your draft was kept; reload before saving." }, 409);
        data[category][id] = sprite as SpriteData;
        await writeFile(SPRITES_PATH, JSON.stringify(data, null, 2) + "\n", "utf8");
        return json({ ok: true });
      });
    }

    if (req.method === "GET" && url.pathname === "/api/backdrops") {
      const data = await readFile(BACKDROPS_PATH, "utf8");
      return new Response(data, { headers: { "content-type": "application/json" } });
    }

    if (req.method === "GET" && url.pathname === "/api/room-names") {
      const data = await readFile(ROOM_NAMES_PATH, "utf8");
      return new Response(data, { headers: { "content-type": "application/json" } });
    }

    if (req.method === "POST" && (url.pathname === "/api/backdrops" || url.pathname === "/api/room-names")) {
      let body: { base?: unknown; data?: unknown };
      try {
        body = await req.json() as typeof body;
      } catch {
        return badRequest("Body is not valid JSON.");
      }
      if (!body || !Object.hasOwn(body, "base") || !Object.hasOwn(body, "data")) return badRequest("The original and edited data are required.");
      const isBackdrops = url.pathname === "/api/backdrops";
      const filename = isBackdrops ? "backdrops.json" : "room-names.json";
      return queueCombatFxWrite(async () => {
        if (JSON.stringify(await readJsonFile(filename)) !== JSON.stringify(body.base)) return json({ error: "File changed on disk. Your draft was kept; reload before saving." }, 409);
        try {
          if (isBackdrops) {
            const file = parseBackdrops(body.data, await roomEntriesOnDisk(), await eventsOnDisk());
            const outOfBounds = propBoundsError(file);
            if (outOfBounds) return badRequest(outOfBounds);
          } else {
            const entries = Object.values(parseRoomNames(body.data)).flat();
            parseBackdrops(await readJsonFile("backdrops.json"), entries, await eventsOnDisk());
          }
        } catch (e) { return badRequest((e as Error).message); }
        await writeJsonFile(filename, body.data);
        return json({ ok: true });
      });
    }

    if (req.method === "POST" && url.pathname === "/api/backdrop-preview") {
      let body: { file?: unknown; sceneId?: unknown } & Partial<PreviewOptions>;
      try {
        body = (await req.json()) as typeof body;
      } catch {
        return badRequest("Body is not valid JSON.");
      }
      try {
        const file = parseBackdrops(body.file, []) as BackdropsFile;
        if (typeof body.sceneId !== "string") return badRequest("sceneId must be a string.");
        return json(
          previewScene(file, body.sceneId, {
            dimmed: body.dimmed === true,
            shadow: typeof body.shadow === "boolean" ? body.shadow : undefined,
            party: Array.isArray(body.party) ? body.party : [],
            monsters: Array.isArray(body.monsters) ? body.monsters : [],
          }),
        );
      } catch (e) {
        return badRequest((e as Error).message);
      }
    }

    if (req.method === "GET" && url.pathname === "/api/character") {
      const classId = url.searchParams.get("classId") ?? "";
      const level = Number(url.searchParams.get("level") ?? "1");
      const result = computeCharacter(classId, level);
      if ("error" in result) return badRequest(result.error);
      return json(result);
    }

    if (req.method === "GET" && url.pathname === "/api/monster") {
      const archetypeId = url.searchParams.get("archetypeId") ?? "";
      const depth = Number(url.searchParams.get("depth") ?? "1");
      const tier = (url.searchParams.get("tier") ?? "normal") as MonsterTier;
      const result = computeMonster(archetypeId, depth, tier);
      if ("error" in result) return badRequest(result.error);
      return json(result);
    }

    if (req.method === "GET" && url.pathname === "/api/matchup") {
      const classId = url.searchParams.get("classId") ?? "";
      const level = Number(url.searchParams.get("level") ?? "1");
      const archetypeId = url.searchParams.get("archetypeId") ?? "";
      const depth = Number(url.searchParams.get("depth") ?? "1");
      const tier = (url.searchParams.get("tier") ?? "normal") as MonsterTier;
      const fearTier = toFearTier(url.searchParams.get("fearTier"));
      const result = computeMatchup({ classId, level, archetypeId, depth, tier, fearTier });
      if ("error" in result) return badRequest(result.error);
      return json(result);
    }

    if (req.method === "GET" && url.pathname === "/api/skill-preview") {
      const skillId = url.searchParams.get("skillId") ?? "";
      const sourceAttack = Number(url.searchParams.get("sourceAttack") ?? "0");
      const sourceMagicPowerRaw = url.searchParams.get("sourceMagicPower");
      const sourceMaxHpRaw = url.searchParams.get("sourceMaxHp");
      const sourceAccuracyRaw = url.searchParams.get("sourceAccuracy");
      const targetDefense = Number(url.searchParams.get("targetDefense") ?? "0");
      const targetSpeedRaw = url.searchParams.get("targetSpeed");
      const targetMaxHpRaw = url.searchParams.get("targetMaxHp");
      const fearTier = toFearTier(url.searchParams.get("fearTier"));
      const sourceIsCharacter = url.searchParams.get("sourceIsCharacter") !== "false";
      const characterLevelRaw = url.searchParams.get("characterLevel");
      const result = computeSkillPreview({
        skillId,
        sourceAttack,
        sourceMagicPower: sourceMagicPowerRaw !== null ? Number(sourceMagicPowerRaw) : undefined,
        sourceMaxHp: sourceMaxHpRaw !== null && sourceMaxHpRaw !== "" ? Number(sourceMaxHpRaw) : undefined,
        sourceAccuracy: sourceAccuracyRaw !== null && sourceAccuracyRaw !== "" ? Number(sourceAccuracyRaw) : undefined,
        targetDefense,
        floorDepth: Number(url.searchParams.get("floorDepth") ?? 1),
        targetSpeed: targetSpeedRaw !== null && targetSpeedRaw !== "" ? Number(targetSpeedRaw) : undefined,
        targetMaxHp: targetMaxHpRaw !== null && targetMaxHpRaw !== "" ? Number(targetMaxHpRaw) : undefined,
        fearTier,
        sourceIsCharacter,
        characterLevel: characterLevelRaw !== null && characterLevelRaw !== "" ? Number(characterLevelRaw) : undefined,
      });
      if ("error" in result) return badRequest(result.error);
      return json(result);
    }

    if (req.method === "POST" && url.pathname === "/api/damage") {
      let body: Record<string, unknown>;
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return badRequest("Body is not valid JSON.");
      }
      const result = computeDamage({
        floorDepth: Number(body.floorDepth ?? 1),
        offense: Number(body.offense),
        defense: Number(body.defense),
        amount: Number(body.amount),
        ignoreDefensePercent: body.ignoreDefensePercent !== undefined ? Number(body.ignoreDefensePercent) : undefined,
        fearTier: toFearTier(body.fearTier),
        sourceIsCharacter: body.sourceIsCharacter !== undefined ? Boolean(body.sourceIsCharacter) : undefined,
        targetMaxHp: body.targetMaxHp !== undefined && body.targetMaxHp !== null && body.targetMaxHp !== "" ? Number(body.targetMaxHp) : undefined,
      });
      if ("error" in result) return badRequest(result.error);
      return json(result);
    }

    if (req.method === "POST" && url.pathname === "/api/edit/skill") {
      let body: { catalog?: string; classId?: string; skillId?: string; base?: unknown; entry?: unknown };
      try { body = await req.json() as typeof body; } catch { return badRequest("Body is not valid JSON."); }
      if (!["classes", "passive", "summons"].includes(body.catalog ?? "") || !body.base || !body.entry || typeof body.entry !== "object") return badRequest("Choose an existing skill and provide its original and edited values.");
      return queueCombatFxWrite(async () => {
        const filename = body.catalog === "summons" ? "summons.json" : "classes.json";
        const data = await readJsonFile(filename) as CharacterClass[] | { skills: SkillDefinition[] };
        const cls = Array.isArray(data) ? data.find((entry) => entry.id === body.classId) : undefined;
        const skills = Array.isArray(data) ? cls?.skills : data.skills;
        const index = body.catalog === "passive" ? -1 : (skills?.findIndex((entry) => entry.id === body.skillId) ?? -1);
        const current = body.catalog === "passive" ? cls?.passiveSkill : index >= 0 ? skills?.[index] : undefined;
        if (!current) return badRequest("Skill no longer exists.");
        if (JSON.stringify(current) !== JSON.stringify(body.base)) return json({ error: "Skill changed on disk. Reload before saving." }, 409);
        const statuses = await readJsonFile("status-effects.json") as StatusEffectDefinition[];
        const combatFx = await readJsonFile("combat-fx.json") as CombatFxConfig;
        const error = skillEditError(current, body.entry, new Set(statuses.map((status) => status.id)), new Set(Object.keys(combatFx.damageTypes)));
        if (error) return badRequest(error);
        if (body.catalog !== "passive") {
          const skill = body.entry as SkillDefinition;
          const currentSkill = current as SkillDefinition;
          const rankSignatures = (source: SkillDefinition) => (source.ranks ?? []).map((rank) => (rank.effects ?? []).map((effect) => effect.kind).join());
          const baseSignatures = rankSignatures(currentSkill), entrySignatures = rankSignatures(skill);
          if (baseSignatures.every((signature) => signature === baseSignatures[0])) {
            if (entrySignatures.some((signature) => signature !== entrySignatures[0])) return badRequest("Every rank needs the same effects in the same order.");
          } else if (entrySignatures.join("|") !== baseSignatures.join("|")) return badRequest("The ranks of this skill have different effects, so effects cannot be added or deleted.");
          if (currentSkill.slot === 0 && currentSkill.effects?.some((effect) => effect.kind === "damage") && !skill.effects?.some((effect) => effect.kind === "damage")) return badRequest("The basic attack must keep a damage effect.");
          for (const effect of [...(skill.effects ?? []), ...(skill.ranks ?? []).flatMap((rank) => rank.effects ?? [])]) {
            if (!effect.rankWeights) continue;
            if (!effect.rankWeights.some((weight) => weight > 0)) return badRequest(`Every rank weight for "${effect.statusEffectId}" is zero.`);
            for (const [index, weight] of effect.rankWeights.entries()) {
              if (weight > 0 && !statuses.some((status) => (status.rankOf ?? status.id) === effect.statusEffectId && (status.rankLevel ?? 1) === index + 1)) return badRequest(`Status "${effect.statusEffectId}" has no rank ${index + 1}.`);
            }
          }
        }
        if (body.catalog === "passive" && cls) cls.passiveSkill = body.entry as CharacterClass["passiveSkill"];
        else if (skills) skills[index] = body.entry as SkillDefinition;
        try { await assertEffectAnimationsOnDisk(combatFx, { [filename]: data }); }
        catch (error) { return badRequest(error instanceof Error ? error.message : "Invalid animation reference."); }
        await writeJsonFile(filename, data);
        return json({ ok: true });
      });
    }

    if (req.method === "POST" && url.pathname === "/api/edit/class") {
      let body: { classId?: unknown; base?: unknown; growthWeights?: unknown; religionId?: unknown; original?: { base?: unknown; growthWeights?: unknown; religionId?: unknown } };
      try { body = (await req.json()) as typeof body; } catch { return badRequest("Body is not valid JSON."); }
      if (typeof body.classId !== "string") return badRequest("classId is required.");
      return queueCombatFxWrite(async () => {
        const classes = (await readJsonFile("classes.json")) as Record<string, unknown>[];
        const cls = classes.find((c) => c.id === body.classId);
        if (!cls) return badRequest(`Unknown class id "${body.classId}".`);
        if (body.original?.base !== undefined && !matchesOriginal(cls, body.original.base) || body.original?.religionId !== undefined && !matchesOriginal(cls.religionId, body.original.religionId)) return staleEdit();
        if (body.original?.growthWeights !== undefined) {
          const growth = await readJsonFile("growth-weights.json") as { classGrowthWeights: Record<string, unknown> };
          if (!matchesOriginal(growth.classGrowthWeights[body.classId as string], body.original.growthWeights)) return staleEdit();
        }
        if (body.base !== undefined) {
          if (typeof body.base !== "object" || body.base === null) return badRequest("base must be an object.");
          const err = applyNumericPatch(cls, body.base as Record<string, unknown>, CLASS_BASE_FIELDS);
          if (err) return badRequest(err);
          const statuses = (await readJsonFile("status-effects.json")) as StatusEffectDefinition[];
          const refused = loaderError(() => validateClass(structuredClone(cls) as unknown as CharacterClass, statuses));
          if (refused) return badRequest(refused);
        }
        if (body.religionId !== undefined) {
          const religions = (await readJsonFile("religions.json")) as { id: string }[];
          if (typeof body.religionId !== "string" || !religions.some((r) => r.id === body.religionId)) return badRequest(`Unknown religion id "${String(body.religionId)}".`);
          cls.religionId = body.religionId;
        }
        if (body.growthWeights !== undefined) {
          if (typeof body.growthWeights !== "object" || body.growthWeights === null) return badRequest("growthWeights must be an object.");
          const gwData = (await readJsonFile("growth-weights.json")) as Record<string, unknown>;
          const classGws = gwData.classGrowthWeights as Record<string, unknown>;
          const clsGw = classGws[body.classId as string] as Record<string, unknown>;
          const err = applyNumericPatch(clsGw, body.growthWeights as Record<string, unknown>, CLASS_GROWTH_FIELDS);
          if (err) return badRequest(err);
          const refused = loaderError(() => validateGrowthWeights(body.classId as string, clsGw as unknown as GrowthWeights));
          if (refused) return badRequest(refused);
          await writeJsonFile("growth-weights.json", gwData);
        }
        await writeJsonFile("classes.json", classes);
        return json({ ok: true });
      });
    }
    
    if (req.method === "POST" && url.pathname === "/api/edit/monster") {
      let body: { archetypeId?: unknown; base?: unknown; actionWeights?: unknown; original?: { base?: unknown; actionWeights?: unknown } };
      try { body = (await req.json()) as typeof body; } catch { return badRequest("Body is not valid JSON."); }
      if (typeof body.archetypeId !== "string") return badRequest("archetypeId is required.");
      return queueCombatFxWrite(async () => {
        const monsters = (await readJsonFile("monsters.json")) as Record<string, unknown>[];
        const monster = monsters.find((m) => m.id === body.archetypeId);
        if (!monster) return badRequest(`Unknown monster archetype id "${body.archetypeId}".`);
        if (body.original?.base !== undefined && !matchesOriginal(monster, body.original.base) || body.original?.actionWeights !== undefined && !matchesOriginal(monster.actionWeights, body.original.actionWeights)) return staleEdit();
        if (body.base !== undefined) {
          if (typeof body.base !== "object" || body.base === null) return badRequest("base must be an object.");
          const err = applyNumericPatch(monster, body.base as Record<string, unknown>, MONSTER_BASE_FIELDS);
          if (err) return badRequest(err);
          const refused = loaderError(() => assertMonsterDataConsistent(structuredClone(monsters) as unknown as MonsterArchetype[]));
          if (refused) return badRequest(refused);
        }
        if (body.actionWeights !== undefined) {
          if (typeof body.actionWeights !== "object" || body.actionWeights === null) return badRequest("actionWeights must be an object.");
          const existingWeights = (monster.actionWeights ?? {}) as Record<string, unknown>;
          for (const [tier, tierPatch] of Object.entries(body.actionWeights as Record<string, unknown>)) {
            if (typeof tierPatch !== "object" || tierPatch === null) return badRequest(`actionWeights.${tier} must be an object.`);
            const existingTier = (existingWeights[tier] ?? {}) as Record<string, unknown>;
            const allowedActionKeys = Object.keys(existingTier);
            const err = applyNumericPatch(existingTier, tierPatch as Record<string, unknown>, allowedActionKeys);
            if (err) return badRequest(err);
            existingWeights[tier] = existingTier;
          }
          monster.actionWeights = existingWeights;
        }
        await writeJsonFile("monsters.json", monsters);
        return json({ ok: true });
      });
    }

    if (req.method === "POST" && url.pathname === "/api/edit/balance") {
      let body: { combat?: unknown; survival?: unknown; party?: unknown; items?: unknown; floorGeneration?: unknown; events?: unknown; currency?: unknown; targeting?: unknown; faith?: unknown; temple?: unknown; rest?: unknown; reflection?: unknown; original?: unknown };
      try { body = (await req.json()) as typeof body; } catch { return badRequest("Body is not valid JSON."); }
      return queueCombatFxWrite(async () => {
        const balance = (await readJsonFile("balance-config.json")) as Record<string, unknown>;
        if (body.original !== undefined && !matchesOriginal(balance, body.original)) return staleEdit();
        const flatSections: [string, readonly string[]][] = [
          ["combat", BALANCE_COMBAT_FIELDS],
          ["survival", BALANCE_SURVIVAL_FIELDS],
          ["party", BALANCE_PARTY_FIELDS],
          ["items", BALANCE_ITEMS_FIELDS],
          ["floorGeneration", BALANCE_FLOOR_GENERATION_FIELDS],
          ["events", BALANCE_EVENTS_FIELDS],
        ];
        for (const [key, allowed] of flatSections) {
          const patch = (body as Record<string, unknown>)[key];
          if (patch === undefined) continue;
          if (typeof patch !== "object" || patch === null) return badRequest(`${key} must be an object.`);
          const err = applyNumericPatch(balance[key] as Record<string, unknown>, patch as Record<string, unknown>, allowed);
          if (err) return badRequest(err);
        }
        if (body.combat !== undefined) {
          const error = defenseConfigError(balance.combat as Parameters<typeof defenseConfigError>[0]);
          if (error) return badRequest(error);
        }
        if (body.survival !== undefined) {
          const survival = balance.survival as Record<string, number>;
          const thresholds = [1, 2, 3, 4].map((tier) => survival[`campReflectionTier${tier}Threshold`]!);
          if (thresholds.some((value, index) => !Number.isInteger(value) || value < 0 || index > 0 && value <= thresholds[index - 1]!)) return badRequest("Camp reflection thresholds must be non-negative integers in increasing order.");
        }
        if (body.party !== undefined) {
          const party = balance.party as Record<string, number>;
          if (!Number.isInteger(party.startingCoins) || party.startingCoins! < 0) return badRequest("startingCoins must be a non-negative integer.");
        }
        for (const key of NESTED_BALANCE_SECTIONS) {
          const patch = body[key];
          if (patch === undefined) continue;
          if (typeof patch !== "object" || patch === null) return badRequest(`${key} must be an object.`);
          const err = applyNestedNumericPatch(balance[key] as Record<string, unknown>, patch as Record<string, unknown>, `${key}.`);
          if (err) return badRequest(err);
        }
        if (NESTED_BALANCE_SECTIONS.some((key) => body[key] !== undefined)) {
          const err = nestedBalanceError(balance);
          if (err) return badRequest(err);
        }
        if (body.currency !== undefined) {
          if (typeof body.currency !== "object" || body.currency === null) return badRequest("currency must be an object.");
          const currencyPatch = body.currency as { coinDropByTier?: unknown };
          if (currencyPatch.coinDropByTier !== undefined) {
            if (typeof currencyPatch.coinDropByTier !== "object" || currencyPatch.coinDropByTier === null) return badRequest("currency.coinDropByTier must be an object.");
            const currency = balance.currency as Record<string, unknown>;
            const err = applyTierRangePatch(currency.coinDropByTier as Record<string, unknown>, currencyPatch.coinDropByTier as Record<string, unknown>);
            if (err) return badRequest(err);
          }
        }
        if (body.targeting !== undefined) {
          if (typeof body.targeting !== "object" || body.targeting === null) return badRequest("targeting must be an object.");
          const targeting = body.targeting as TargetingConfig;
          const err = targetingConfigError(targeting);
          if (err) return badRequest(err);
          const orphan = MONSTER_ARCHETYPES.find((m) => !(m.aiPattern in targeting.profiles));
          if (orphan) return badRequest(`${orphan.id} uses aiPattern "${orphan.aiPattern}", which this config drops.`);
          balance.targeting = {
            lowHpRankScores: targeting.lowHpRankScores,
            fearRankScores: targeting.fearRankScores,
            damageRankScores: targeting.damageRankScores,
            damageMemoryDecay: targeting.damageMemoryDecay,
            rangeScores: targeting.rangeScores,
            profiles: targeting.profiles,
          };
        }
        await writeJsonFile("balance-config.json", balance);
        return json({ ok: true });
      });
    }

    if (req.method === "POST" && url.pathname === "/api/edit/level-growth") {
      let body: { eliteMultiplier?: unknown; bossMultiplier?: unknown; top?: unknown; original?: { eliteMultiplier?: unknown; bossMultiplier?: unknown; top?: unknown } };
      try { body = (await req.json()) as typeof body; } catch { return badRequest("Body is not valid JSON."); }
      return queueCombatFxWrite(async () => {
        const levelGrowth = (await readJsonFile("level-growth.json")) as Record<string, unknown>;
        if (body.original?.eliteMultiplier !== undefined && !matchesOriginal(levelGrowth.eliteMultiplier, body.original.eliteMultiplier) || body.original?.bossMultiplier !== undefined && !matchesOriginal(levelGrowth.bossMultiplier, body.original.bossMultiplier) || body.original?.top !== undefined && !matchesOriginal(levelGrowth, body.original.top)) return staleEdit();
        for (const [field, key] of [["eliteMultiplier", body.eliteMultiplier], ["bossMultiplier", body.bossMultiplier]] as const) {
          if (key === undefined) continue;
          if (typeof key !== "object" || key === null) return badRequest(`${field} must be an object.`);
          const err = applyNumericPatch(levelGrowth[field] as Record<string, unknown>, key as Record<string, unknown>, LEVEL_GROWTH_MULTIPLIER_FIELDS);
          if (err) return badRequest(err);
        }
        if (body.top !== undefined) {
          if (typeof body.top !== "object" || body.top === null) return badRequest("top must be an object.");
          const err = applyNumericPatch(levelGrowth, body.top as Record<string, unknown>, LEVEL_GROWTH_TOP_FIELDS);
          if (err) return badRequest(err);
        }
        await writeJsonFile("level-growth.json", levelGrowth);
        return json({ ok: true });
      });
    }

    if (req.method === "GET" && url.pathname === "/api/level-by-depth") {
      const seeds = Number(url.searchParams.get("seeds") ?? "20");
      const maxDepth = Number(url.searchParams.get("maxDepth") ?? "60");
      try {
        const rows = simulateLevelByDepth(seeds, maxDepth);
        return json({ seeds, maxDepth, rows });
      } catch (err) {
        return badRequest(err instanceof Error ? err.message : String(err));
      }
    }

    if (req.method === "GET" && url.pathname === "/api/monster-races") {
      return new Response(await readFile(path.join(DATA_DIR, "monster-races.json"), "utf8"), { headers: { "content-type": "application/json" } });
    }

    if (req.method === "GET" && url.pathname === "/api/classes") {
      return new Response(await readFile(path.join(DATA_DIR, "classes.json"), "utf8"), { headers: { "content-type": "application/json" } });
    }

    if (req.method === "GET" && url.pathname === "/api/forms") return json(await readJsonFile("forms.json"));

    if (req.method === "GET" && url.pathname === "/api/religions") {
      return new Response(await readFile(path.join(DATA_DIR, "religions.json"), "utf8"), { headers: { "content-type": "application/json" } });
    }

    if (req.method === "GET" && url.pathname === "/api/summons") {
      return new Response(await readFile(path.join(DATA_DIR, "summons.json"), "utf8"), { headers: { "content-type": "application/json" } });
    }

    if (req.method === "GET" && url.pathname === "/api/events") {
      return new Response(await readFile(path.join(DATA_DIR, "events.json"), "utf8"), { headers: { "content-type": "application/json" } });
    }

    if (req.method === "GET" && url.pathname === "/api/monster-traits") {
      return new Response(await readFile(path.join(DATA_DIR, "monster-traits.json"), "utf8"), { headers: { "content-type": "application/json" } });
    }

    const dataMatch = url.pathname.match(/^\/api\/data\/([a-z-]+)(?:\/([a-z0-9-]+))?$/);
    if (dataMatch) {
      const [, type, id] = dataMatch;
      const entityType = type !== undefined && isEntityType(type) ? type : null;
      if (!entityType) return badRequest(`Unknown data type "${type}". Must be one of: ${ENTITY_TYPES.join(", ")}.`);
      const file = ENTITY_FILES[entityType];

      if (req.method === "GET" && !id) {
        return json(await readJsonFile(file));
      }

      if (req.method === "POST" && !id) {
        let body: unknown;
        try { body = await req.json(); } catch { return badRequest("Body is not valid JSON."); }
        const entryError = validateEntry(body);
        if (entryError) return badRequest(entryError);
        return queueCombatFxWrite(async () => {
          const entry = body as { id: string };
          const entries = (await readJsonFile(file)) as { id: string }[];
          if (entries.some((e) => e.id === entry.id)) return badRequest(`"${entry.id}" already exists.`);
          const pairingError = entityType === "item" ? trophyPairingError(undefined, entry) : null;
          if (pairingError) return badRequest(pairingError);
          entries.push(entry);
          if (entityType === "monster-skill" || entityType === "item" || entityType === "status" || entityType === "artifact") {
            try { await assertEffectAnimationsOnDisk(await readJsonFile("combat-fx.json") as CombatFxConfig, { [file]: entries }); }
            catch (error) { return badRequest(error instanceof Error ? error.message : "Invalid skill animation."); }
          }
          const catalogError = await catalogErrorOnDisk(entityType, entries);
          if (catalogError) return badRequest(catalogError);
          // Must run before writing monsters.json: that write makes `bun --watch` restart this process,
          // cutting off any await after it. sprites.json isn't imported, so writing it doesn't restart.
          if (entityType === "monster") await ensureMonsterSprites(entry as { id: string; roles?: MonsterTier[] });
          await writeJsonFile(file, entries);
          return json({ ok: true });
        });
      }

      if ((req.method === "PUT" || req.method === "DELETE") && id) {
        let entry: { id: string } | undefined;
        let base: unknown;
        if (req.method === "PUT") {
          let body: { entry?: unknown; base?: unknown };
          try { body = (await req.json()) as typeof body; } catch { return badRequest("Body is not valid JSON."); }
          if (typeof body !== "object" || body === null || !Object.hasOwn(body, "entry") || !Object.hasOwn(body, "base")) return badRequest("Body must be { entry, base }: the edited entry and the entry as it was loaded.");
          const entryError = validateEntry(body.entry);
          if (entryError) return badRequest(entryError);
          entry = body.entry as { id: string };
          base = body.base;
        } else {
          let body: { base?: unknown };
          try { body = await req.json() as typeof body; } catch { return badRequest("Body is not valid JSON."); }
          if (!body || !Object.hasOwn(body, "base")) return badRequest("The original entry is required.");
          base = body.base;
        }
        return queueCombatFxWrite(async () => {
          const entries = (await readJsonFile(file)) as { id: string }[];
          const index = entries.findIndex((e) => e.id === id);
          if (index === -1) return badRequest(`"${id}" does not exist.`);
          if (JSON.stringify(entries[index]) !== JSON.stringify(base)) return json({ error: `"${id}" changed on disk since it was loaded. Reload it before saving.` }, 409);
          if (entry && entry.id !== id && entries.some((e) => e.id === entry.id)) return badRequest(`"${entry.id}" already exists.`);
          const pairingError = entityType === "item" ? trophyPairingError(entries[index], entry) : null;
          if (pairingError) return badRequest(pairingError);
          const mapping = COMBAT_FX_CATALOG_MAPPINGS[entityType];
          if (mapping && entry?.id !== id) {
            const [section, table] = mapping(await readJsonFile("combat-fx.json") as CombatFxConfig);
            if (Object.hasOwn(table, id)) return badRequest(`Saved Combat Effects mapping ${section}.${id} references this ID. Select Unmapped (game default) and save Combat Effects first.`);
          }
          if (entry) entries[index] = entry;
          else entries.splice(index, 1);
          if (entityType === "monster-skill" || entityType === "item" || entityType === "status" || entityType === "artifact") {
            try { await assertEffectAnimationsOnDisk(await readJsonFile("combat-fx.json") as CombatFxConfig, { [file]: entries }); }
            catch (error) { return badRequest(error instanceof Error ? error.message : "Invalid skill animation."); }
          }
          const catalogError = await catalogErrorOnDisk(entityType, entries);
          if (catalogError) return badRequest(catalogError);
          await writeJsonFile(file, entries);
          return json({ ok: true });
        });
      }
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`Game editor running at http://localhost:${PORT}`);
