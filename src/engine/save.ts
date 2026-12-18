import { existsSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { ActiveStatusEffect, CharacterClass, CharacterForm, CombatantRef, CombatStat, FormDefinition, GameState, Id, Monster, Summon, WornForm } from "../types";
import { Game } from "./game";
import { compareVersions, isVersion, migrateGameState, migrateMonsters, migrateSummons } from "./migration";
import { recomputeAllPartyStats, MAX_EQUIPPED_ARTIFACTS } from "./party";
import { CLASSES } from "../data/classes";
import { ARTIFACTS } from "../data/artifacts";
import { ABILITIES } from "../data/abilities";
import { MONSTER_ARCHETYPES } from "../data/monsters";
import { SUMMON_CASTS } from "../data/summons";
import { FORMS } from "../data/forms";
import { MAX_LEVEL } from "../data/levelGrowth";
import { BALANCE } from "../data/balanceConfig";
import { SAVE_DIR, writeFileAtomic } from "./paths";
import { DEV_MODE } from "./devMode";
import { LEGACY_PROFILE_FILENAME, deleteProfile, hasProfile, loadProfile, parseProfile, saveProfile } from "./profile";
import pkg from "../../package.json";

export const APP_VERSION: string = pkg.version;

export const UNVERSIONED = "unversioned";

/** Saves outside this..APP_VERSION are hidden from Continue but left on disk. Raise only to drop support for older saves. */
export const OLDEST_LOADABLE_SAVE_VERSION = "1.1.0";

export function isSaveVersionAllowed(version: string | undefined): boolean {
  if (version === undefined || !isVersion(version)) return false;
  return compareVersions(version, OLDEST_LOADABLE_SAVE_VERSION) >= 0 && compareVersions(version, APP_VERSION) <= 0;
}

export const NUM_SAVE_SLOTS = 5;
export const SLOT_IDS: readonly Id[] = Array.from({ length: NUM_SAVE_SLOTS }, (_, i) => `slot${i + 1}`);

export interface SaveMeta {
  id: Id;
  timestamp: number;
  floorDepth: number;
  partyLevel: number;
  partyClassIds: Id[];
  saveVersion?: string;
  runId?: string;
  /** Set only by `writeDevDumpSave`; see `isDevDumpAllowed`. */
  devDump?: true;
  /** Seconds, across every session of the run. */
  playTime: number;
}

/** `devMode` is a parameter only so tests can exercise the blocked branch. */
export function isDevDumpAllowed(meta: Pick<SaveMeta, "devDump">, devMode: boolean = DEV_MODE): boolean {
  return !meta.devDump || devMode;
}

export interface SaveFile {
  meta: SaveMeta;
  state: GameState;
  monsters: Monster[];
  rngState: number;
  /** Absent means `[]`. */
  summons?: Summon[];
}

export interface SlotEntry {
  id: Id;
  meta: SaveMeta | null;
  /** From the slot's profile; 0 for a slot that has never held a run. */
  runCount: number;
  /** A save file is there but can't be loaded, so `meta` is null without the slot being free. */
  unreadable: boolean;
}

// `id` goes straight into a filename and can be user input (dev save dump): block path traversal.
const SAFE_SAVE_ID = /^[A-Za-z0-9_-]+$/;

function savePath(id: Id): string {
  if (!SAFE_SAVE_ID.test(id)) throw new Error(`Invalid save id: ${id}`);
  return join(SAVE_DIR, `${id}.json`);
}

/**
 * The run as it is written to disk, without `meta`. A log entry's combatant snapshot is only read while its
 * round is revealed, and a loaded save never replays one, so each is written empty: still present, which is
 * how the UI tells a resolved round from a fresh fight.
 */
export function saveBody(game: Game): string {
  const body: Omit<SaveFile, "meta"> = { state: game.state, monsters: game.ctx.monsters, summons: game.ctx.summons, rngState: game.ctx.rng.getState() };
  return JSON.stringify(body, (key, value) => (key === "snapshot" ? [] : value));
}

function writeSave(game: Game, id: Id, body: string, devDump?: true): SaveMeta {
  const meta: SaveMeta = {
    id,
    timestamp: Date.now(),
    floorDepth: game.state.floor.depth,
    partyLevel: game.state.party[0]?.level ?? 1,
    partyClassIds: game.state.party.map((c) => c.classId),
    saveVersion: APP_VERSION,
    runId: game.state.runId,
    playTime: game.playTimeSec(),
    ...(devDump ? { devDump } : {}),
  };
  writeFileAtomic(savePath(id), `{"meta":${JSON.stringify(meta)},${body.slice(1)}`);
  return meta;
}

/** `body` lets a caller that already built it (to see whether the run changed) skip a second pass. */
export function saveRun(game: Game, body = saveBody(game)): SaveMeta | null {
  if (!game.currentSaveSlot) return null;
  return writeSave(game, game.currentSaveSlot, body);
}

export function writeDevDumpSave(game: Game, id: Id): SaveMeta {
  if (!DEV_MODE) throw new Error("writeDevDumpSave is only available in dev mode");
  return writeSave(game, id, saveBody(game), true);
}

/** Clears the run only; the slot's profile survives permadeath. */
export function deleteSlot(id: Id): void {
  const path = savePath(id);
  if (!existsSync(path)) return;
  try {
    unlinkSync(path);
  } catch (err) {
    console.error(`Failed to delete save file ${path}:`, err);
  }
}

/** The run and the slot's profile both: the slot starts over from nothing. */
export function clearSlot(id: Id): void {
  deleteSlot(id);
  deleteProfile(id);
}

/**
 * Copies the legacy `profile.json`, shared by every slot, into each slot that holds a loadable run and has no profile
 * of its own yet, then renames it aside. A slot that already has a profile is never overwritten, so running this again
 * after an older build recreated `profile.json` changes nothing.
 */
export function migrateLegacyProfile(): void {
  const legacyPath = join(SAVE_DIR, LEGACY_PROFILE_FILENAME);
  if (!existsSync(legacyPath)) return;
  try {
    const legacy = parseProfile(readFileSync(legacyPath, "utf8"));
    for (const slot of listSlots()) {
      if (slot.meta && !hasProfile(slot.id)) saveProfile(slot.id, { ...legacy, runCount: 1 });
    }
  } catch {
    // An unreadable legacy file has nothing to carry over.
  }
  try {
    renameSync(legacyPath, join(SAVE_DIR, "profile.legacy.json"));
  } catch (err) {
    console.error(`Failed to rename legacy profile ${legacyPath}:`, err);
  }
}

function existsInCatalog<T extends { id: Id }>(catalog: T[], id: Id): boolean {
  return catalog.some((entry) => entry.id === id);
}

const isCount = (n: unknown): boolean => Number.isInteger(n) && (n as number) >= 0;
const isRecord = (v: unknown): boolean => typeof v === "object" && v !== null;
const areCounts = (record: Record<Id, number> | undefined): boolean => record === undefined || (isRecord(record) && Object.values(record).every(isCount));

function areStatusNumbersValid(statuses: ActiveStatusEffect[], cls?: CharacterClass, shellStatusId?: Id): boolean {
  return Array.isArray(statuses) && statuses.every((status) => {
    if (!isRecord(status) || typeof status.statusEffectId !== "string") return false;
    const { durationTurns, turnsRemaining, stacks, onHitDurationTurns, countersStruck, potencyPercent, shieldRemaining, shieldMax } = status;
    if (turnsRemaining === undefined) {
      const tokens = cls?.passiveSkill.rankTokens;
      const persistentToken = tokens?.persistsBetweenCombats === true && tokens.statusEffectId === status.statusEffectId;
      if (durationTurns !== undefined || (!persistentToken && status.statusEffectId !== shellStatusId)) return false;
    } else if (!isCount(turnsRemaining)) return false;
    if ([durationTurns, stacks, onHitDurationTurns, countersStruck].some((value) => value !== undefined && !isCount(value))) return false;
    if ([status.sourceOffense, status.sourceMagicPower].some((value) => value !== undefined && !Number.isFinite(value))) return false;
    if ([potencyPercent, shieldRemaining, shieldMax].some((value) => value !== undefined && (!Number.isFinite(value) || value < 0))) return false;
    if (shieldRemaining !== undefined && shieldMax !== undefined && shieldRemaining > shieldMax) return false;
    return status.appliedAmounts === undefined || areStatAmountsValid(status.appliedAmounts);
  });
}

function areStatAmountsValid(amounts: Partial<Record<CombatStat, number>>): boolean {
  return isRecord(amounts) && !Array.isArray(amounts) && Object.values(amounts).every(Number.isFinite);
}

function isFormValid(form: CharacterForm): boolean {
  const isWornValid = (worn: WornForm, kind: FormDefinition["kind"]) =>
    isRecord(worn) && FORMS.some((f) => f.id === worn.formId && f.kind === kind) && areStatAmountsValid(worn.statAmounts) &&
    (worn.hpRemainder === undefined || Number.isFinite(worn.hpRemainder)) && (worn.hpAtShift === undefined || isCount(worn.hpAtShift));
  return isRecord(form) && isWornValid(form.shape, "shape") && (form.overlay === undefined || (isWornValid(form.overlay, "overlay") && isCount(form.overlay.turnsRemaining)));
}

function areSaveSummonsValid(summons: Summon[]): boolean {
  return Array.isArray(summons) && summons.every((summon) => {
    if (!isRecord(summon) || !areStatusNumbersValid(summon.activeStatusEffects)) return false;
    if (summon.lockedTargetId !== undefined && typeof summon.lockedTargetId !== "string") return false;
    if (summon.lifeTurnsLeft !== undefined && !isCount(summon.lifeTurnsLeft)) return false;
    if (summon.coreCost !== undefined && (!isCount(summon.coreCost) || summon.coreCost < 1)) return false;
    const burst = summon.deathBurst;
    return burst === undefined || (isRecord(burst) &&
      [burst.amount, burst.offenseMultiplierPercent, burst.offensiveStatOverride, burst.statusEffectChance].every(Number.isFinite) &&
      (burst.durationTurns === undefined || isCount(burst.durationTurns)));
  });
}


/** Refuses a hand-edited or truncated guard-room monster state here rather than on some later turn. */
export function isSaveMonstersValid(monsters: Monster[]): boolean {
  const ids = new Set(monsters.map((m) => m.id));
  return monsters.every((m) => {
    const shell = m.shell && MONSTER_ARCHETYPES.find((a) => a.id === m.archetypeId)?.shell;
    const shellId = m.shell?.state === "intact" ? shell?.shieldStatusId : shell?.brokenStatusId;
    if (!areStatusNumbersValid(m.activeStatusEffects, undefined, shellId)) return false;
    if (m.pendingKillSourceId !== undefined && typeof m.pendingKillSourceId !== "string") return false;
    if (!areCounts(m.skillCooldowns) || !areCounts(m.skillUses)) return false;
    if (m.enteredPhaseIndexes !== undefined && !(Array.isArray(m.enteredPhaseIndexes) && m.enteredPhaseIndexes.every(isCount))) return false;
    if (m.telegraphMeter !== undefined && !isCount(m.telegraphMeter)) return false;
    if (m.barIndex !== undefined || m.barBaseHp !== undefined || m.barEntryPending !== undefined) {
      const bars = m.tier === "boss" ? MONSTER_ARCHETYPES.find((a) => a.id === m.archetypeId)?.bars : undefined;
      if (!bars || !isCount(m.barBaseHp) || m.barBaseHp! < 1) return false;
      if (!isCount(m.barIndex ?? 0) || (m.barIndex ?? 0) >= bars.length) return false;
      if (m.barEntryPending !== undefined && typeof m.barEntryPending !== "boolean") return false;
    }
    if (m.shell !== undefined) {
      // A shell only means anything on a guard-room monster whose archetype declares one.
      if (!isRecord(m.shell) || m.tier === "normal" || !shell) return false;
      if (m.shell.state !== "intact" && m.shell.state !== "broken") return false;
      if (!isCount(m.shell.ownTurnsSinceBreak)) return false;
      if ("hitsLeft" in m.shell) {
        if (!isCount(m.shell.hitsLeft)) return false;
      } else {
        const active = m.activeStatusEffects.find(s => s.statusEffectId === shellId);
        if (!active || active.turnsRemaining !== undefined) return false;
        if (m.shell.state === "intact" && (!active.shieldRemaining || !active.shieldMax)) return false;
      }
    }
    return m.summonerId === undefined || ids.has(m.summonerId);
  });
}

// Inventory item ids aren't checked: migrateGameState prunes unknown ones.
export function isSaveStateValid(state: GameState): boolean {
  if (state.party.length !== BALANCE.party.size) return false;
  for (const c of state.party) {
    if (c.deathSaveUsed !== undefined && typeof c.deathSaveUsed !== "boolean") return false;
    const cls = CLASSES.find((entry) => entry.id === c.classId);
    if (!cls || !areStatusNumbersValid(c.activeStatusEffects, cls)) return false;
    if (c.form !== undefined && (!cls.defaultFormId || !isFormValid(c.form))) return false;
    if (!Number.isInteger(c.level) || c.level < 1 || c.level > MAX_LEVEL) return false;
    if (!Number.isFinite(c.hp) || c.hp < 0 || c.hp > c.maxHp) return false;
    if (!Number.isFinite(c.maxHp) || c.maxHp <= 0) return false;
    if (!Number.isFinite(c.mp) || c.mp < 0 || c.mp > c.maxMp) return false;
    if (!Number.isFinite(c.maxMp) || c.maxMp < 0) return false;
    // Debuffs can push these negative; only non-finite is invalid.
    if (!Number.isFinite(c.attack) || !Number.isFinite(c.defense) || !Number.isFinite(c.magicPower) || !Number.isFinite(c.aggro) || !Number.isFinite(c.speed)) {
      return false;
    }
    if (c.equippedArtifactIds.length > MAX_EQUIPPED_ARTIFACTS) return false;
    for (const artifactId of c.equippedArtifactIds) {
      if (!existsInCatalog(ARTIFACTS, artifactId)) return false;
    }
    if (c.equippedAbilityId != null && !existsInCatalog(ABILITIES, c.equippedAbilityId)) return false;
  }
  if (state.gameOver !== "victory" && state.gameOver !== "defeat" && state.gameOver !== null) return false;
  if (!Number.isInteger(state.floor.depth) || state.floor.depth < 1) return false;
  if (!Number.isInteger(state.coins) || state.coins < 0) return false;
  if (!Number.isInteger(state.runStardust) || state.runStardust < 0) return false;
  if (!Number.isFinite(state.satiety) || state.satiety < 0 || state.satiety > 100) return false;
  for (const count of Object.values(state.inventory)) {
    if (!Number.isInteger(count) || count < 0) return false;
  }
  if (state.combat !== null) {
    const combat = state.combat;
    if (combat.phase !== "command" && combat.phase !== "resolution" && combat.phase !== "over") return false;
    if (!Number.isInteger(combat.roundNumber) || combat.roundNumber < 1) return false;
    if (!Number.isInteger(combat.activeTurnIndex) || combat.activeTurnIndex < 0) return false;
    if (combat.partyResource !== undefined) {
      if (!isRecord(combat.partyResource)) return false;
      const { ownerId, value } = combat.partyResource;
      if (!Number.isFinite(value) || value < 0 || !state.party.some((c) => c.id === ownerId)) return false;
    }
    if (combat.field !== undefined && !areStatusNumbersValid(combat.field)) return false;
    if (combat.rolledSummonCasts !== undefined) {
      if (!isRecord(combat.rolledSummonCasts)) return false;
      for (const [ownerId, castId] of Object.entries(combat.rolledSummonCasts)) {
        if (!state.party.some((c) => c.id === ownerId) || !existsInCatalog(SUMMON_CASTS, castId)) return false;
      }
    }
    if (!combat.queuedActions.every((a) => a.upgraded === undefined || typeof a.upgraded === "boolean")) return false;
    for (const action of combat.queuedActions) {
      if (action.summonCastId === undefined) continue;
      const actor = state.party.find((c) => action.actor.kind === "character" && c.id === action.actor.id);
      const skill = actor && action.source.kind === "skill" ? CLASSES.find((c) => c.id === actor.classId)?.skills.find((s) => action.source.kind === "skill" && s.id === action.source.skillId) : undefined;
      const effects = [...(skill?.effects ?? []), ...(skill?.ranks ?? []).flatMap((r) => r.effects ?? []), ...(skill?.upgradeEffects ?? [])];
      if (!action.upgraded || !effects.some((e) => e.kind === "summon" && e.summonCastIds?.includes(action.summonCastId!))) return false;
    }
    if (!combat.queuedActions.every((a) => a.formId === undefined || FORMS.some((form) => form.id === a.formId && form.kind === "shape"))) return false;
  }
  return true;
}

/** A slot that can't be loaded has no `meta`; its file stays on disk. */
export function listSlots(): SlotEntry[] {
  return SLOT_IDS.map((id) => {
    const runCount = loadProfile(id).runCount;
    const unloaded = { id, meta: null, runCount, unreadable: existsSync(savePath(id)) };
    try {
      const save = JSON.parse(readFileSync(savePath(id), "utf8")) as SaveFile;
      if (!isSaveVersionAllowed(save.meta.saveVersion) || !isDevDumpAllowed(save.meta)) return unloaded;
      const state = migrateGameState(save.state, save.meta.saveVersion);
      if (!isSaveStateValid(state) || !isSaveMonstersValid(save.monsters ?? []) || !areSaveSummonsValid(save.summons ?? [])) return unloaded;
      // Read from the migrated party, not the stored meta, so every VERSION_MIGRATIONS step reaches the slot list too.
      return { id, meta: { ...save.meta, partyClassIds: state.party.map((c) => c.classId) }, runCount, unreadable: false };
    } catch {
      return unloaded;
    }
  });
}

/** The slots Continue offers. A slot whose save can't be loaded isn't one that ended: a new run there would overwrite the file. */
export function continuableSlots(): SlotEntry[] {
  return listSlots().filter((slot) => slot.meta !== null || (slot.runCount > 0 && !slot.unreadable));
}

export function firstFreeSlotId(): Id | null {
  return listSlots().find((slot) => slot.meta === null)?.id ?? null;
}

export function loadSave(id: Id): SaveFile {
  return JSON.parse(readFileSync(savePath(id), "utf8")) as SaveFile;
}

// A ref to a summon that wasn't saved (or that `migrateSummons` dropped) would make `getActorByRef`
// throw. Drop it as if the summon had expired, along with the buffs linked to it.
function pruneOrphanedSummonRefs(state: GameState, summons: Summon[]): void {
  const validIds = new Set(summons.map((s) => s.id));
  for (const character of state.party) {
    character.activeStatusEffects = character.activeStatusEffects.filter((s) => s.linkedSummonId === undefined || validIds.has(s.linkedSummonId));
  }
  const combat = state.combat;
  if (!combat) return;
  const isOrphaned = (ref: CombatantRef) => ref.kind === "summon" && !validIds.has(ref.id);
  combat.combatants = combat.combatants.filter((c) => !isOrphaned(c.ref));
  combat.turnQueue = combat.turnQueue.filter((ref) => !isOrphaned(ref));
  combat.queuedActions = combat.queuedActions.filter((a) => !isOrphaned(a.actor)).map((a) => ({ ...a, targets: a.targets.filter((t) => !isOrphaned(t)) }));
}

// Re-validates rather than trusting the caller pre-filtered.
export function gameFromSave(save: SaveFile, id: Id, seed = Date.now()): Game {
  if (!isSaveVersionAllowed(save.meta.saveVersion)) throw new Error(`Save version not allowed: ${save.meta.saveVersion ?? UNVERSIONED}`);
  if (!isDevDumpAllowed(save.meta)) throw new Error("Dev-dump saves can only be loaded in dev mode");
  const state = migrateGameState(save.state, save.meta.saveVersion);
  if (!isSaveStateValid(state)) throw new Error("Save state failed validation");
  const monsters = migrateMonsters(save.monsters);
  if (!isSaveMonstersValid(monsters)) throw new Error("Save state failed validation");
  if (!areSaveSummonsValid(save.summons ?? [])) throw new Error("Save state failed validation");
  const summons = migrateSummons(save.summons ?? []);
  pruneOrphanedSummonRefs(state, summons);
  const game = new Game(seed, undefined, { state, monsters, summons, rngState: save.rngState, playTimeSec: save.meta.playTime }, undefined, false, id);
  recomputeAllPartyStats(game.state);
  // A run saved before its slot had a profile still counts as the slot's first run.
  const profile = loadProfile(id);
  if (profile.runCount === 0) saveProfile(id, { ...profile, runCount: 1 });
  return game;
}
