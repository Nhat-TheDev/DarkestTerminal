import { drillTurns } from "./abilityDrill";
import { areThreadsValid } from "./abilityWeb";
import { opponentLimit } from "./abilityFight";
import { existsSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { AbilityFightState, ActiveStatusEffect, ArtifactInstance, ArtifactRarity, ArtifactShieldContribution, Character, CharacterClass, CharacterForm, CombatantRef, CombatStat, FormDefinition, GameState, Id, Monster, Summon, WornForm } from "../types";
import { Game } from "./game";
import { compareVersions, isVersion, migrateGameState, migrateMonsters, migrateSummons } from "./migration";
import { recomputeAllPartyStats, MAX_EQUIPPED_ARTIFACTS } from "./party";
import { ARTIFACT_INVENTORY_REVISION } from "./artifactInstances";
import { CLASSES } from "../data/classes";
import { ARTIFACTS } from "../data/artifacts";
import { ABILITIES, COUNTER_IDS, MAX_ABILITY_LEVEL } from "../data/abilities";
import { GUARD_ROOM_ARCHETYPES, MONSTER_ARCHETYPES, MONSTER_SKILLS } from "../data/monsters";
import { SUMMON_CASTS } from "../data/summons";
import { FORMS } from "../data/forms";
import { MAX_LEVEL } from "../data/levelGrowth";
import { BALANCE } from "../data/balanceConfig";
import { getStatusEffect, STATUS_EFFECTS } from "../data/statusEffects";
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
const ARTIFACT_RARITIES: ArtifactRarity[] = ["common", "rare", "unique", "epic"];
const areCounts = (record: Record<Id, number> | undefined): boolean => record === undefined || (isRecord(record) && Object.values(record).every(isCount));
const isId = (id: unknown): id is Id => typeof id === "string" && id.length > 0;
const isPositive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const isPercent = (n: unknown): boolean => isPositive(n) && n <= 100;
const areIds = (record: Record<Id, Id> | undefined): boolean => record === undefined || (isRecord(record) && Object.values(record).every(isId));

function areArtifactShieldsValid(shields: ArtifactShieldContribution[] | undefined): boolean {
  return shields === undefined || (Array.isArray(shields) && shields.every((shield) =>
    shield && typeof shield.artifactInstanceId === "string" && shield.artifactInstanceId.length > 0
      && Number.isSafeInteger(shield.amount) && shield.amount > 0
      && (shield.originalAmount === undefined || Number.isSafeInteger(shield.originalAmount) && shield.originalAmount > 0)
      && (shield.turnsRemaining === undefined || Number.isSafeInteger(shield.turnsRemaining) && shield.turnsRemaining > 0)
      && (shield.originalTurnsRemaining === undefined || Number.isSafeInteger(shield.originalTurnsRemaining) && shield.originalTurnsRemaining > 0)
      && (shield.originalAmount === undefined || shield.amount <= shield.originalAmount)
      && (shield.turnsRemaining === undefined || shield.originalTurnsRemaining === undefined || shield.turnsRemaining <= shield.originalTurnsRemaining)
      && (shield.capacityPercent === undefined || Number.isFinite(shield.capacityPercent) && shield.capacityPercent > 0)
      && (shield.repairable === undefined || shield.repairable === false)
      && (shield.ofAbility === undefined || shield.ofAbility === true)));
}

function areArtifactStatusesValid(statuses: ActiveStatusEffect[] | undefined): boolean {
  return statuses === undefined || statuses.every((status) => {
    const firstTick = status.artifactFirstTickBonus;
    if (firstTick !== undefined && (!isRecord(firstTick)
      || (firstTick.damage === undefined && firstTick.heal === undefined)
      || (firstTick.damage !== undefined && !isPositive(firstTick.damage))
      || (firstTick.heal !== undefined && !isPositive(firstTick.heal)))) return false;
    if (status.stackRemainingTurns === undefined) return !getStatusEffect(status.statusEffectId).trackStackSources;
    const stackCount = status.stacks ?? 1;
    return Array.isArray(status.stackRemainingTurns) && status.stackRemainingTurns.length === stackCount
      && status.stackRemainingTurns.every((turns) => Number.isSafeInteger(turns) && turns > 0);
  });
}

function isArtifactContinuationValid(state: GameState): boolean {
  const runtime = state.artifactRuntime;
  if (runtime !== undefined) {
    if (!isRecord(runtime) || runtime.floorDepth !== state.floor.depth || !isRecord(runtime.rooms)) return false;
    for (const room of Object.values(runtime.rooms)) {
      if (!isRecord(room) || !isCount(room.round) || !isCount(room.eventSequence)
        || !isRecord(room.ownerTurns) || !areCounts(room.ownerTurns) || !isRecord(room.rules)) return false;
      if (room.prepared !== undefined && (!isRecord(room.prepared) || Object.values(room.prepared).some((entry) =>
        !isRecord(entry) || typeof entry.ownerId !== "string" || typeof entry.artifactId !== "string" || typeof entry.instanceId !== "string"
        || !["damage", "ward", "strike", "basicStrike", "cancelStatus", "conducting"].includes(entry.kind) || !Number.isFinite(entry.percent)
        || entry.percent < 0 || entry.percent > 100 || (entry.expiry !== undefined && !isCount(entry.expiry))
        || (entry.targetId !== undefined && !isId(entry.targetId))
        || (entry.consumeOnHpDamage !== undefined && entry.consumeOnHpDamage !== true)
        || (entry.perSummon !== undefined && (entry.kind !== "conducting" || !Number.isFinite(entry.perSummon) || entry.perSummon < 0 || entry.perSummon > 100))))) return false;
      if (room.heat !== undefined && (!isRecord(room.heat) || !areCounts(room.heat))) return false;
      if (room.completionSampled !== undefined && room.completionSampled !== true) return false;
      if ((room.roomStarted !== undefined && room.roomStarted !== true)
        || (room.enemiesInitialized !== undefined && room.enemiesInitialized !== true)) return false;
      if (!areIds(room.linkedCharacters) || !areIds(room.markedEnemies) || !areCounts(room.canceledDebuffAction)) return false;
      if (room.linkedTransfer !== undefined && (!isRecord(room.linkedTransfer) || Object.values(room.linkedTransfer).some((entry) =>
        !isRecord(entry) || !isCount(entry.round) || entry.round > room.round || !isCount(entry.attackId) || entry.attackId > room.eventSequence))) return false;
      if (room.shieldGrowth !== undefined && (!isRecord(room.shieldGrowth) || Object.values(room.shieldGrowth).some((entry) =>
        !isRecord(entry) || !isPositive(entry.initial) || !isCount(entry.breaks)))) return false;
      if (room.skillOutput !== undefined && (!isRecord(room.skillOutput) || Object.values(room.skillOutput).some((entry) =>
        !isRecord(entry) || !isId(entry.ownerId) || !isId(entry.skillId) || !isPercent(entry.percent)
        || (entry.round !== undefined && !isCount(entry.round)) || (entry.expiry !== undefined && !isCount(entry.expiry))
        || (entry.consumedAt !== undefined && (!isCount(entry.consumedAt) || entry.consumedAt > room.eventSequence))))) return false;
      if (room.firstHitWards !== undefined && (!isRecord(room.firstHitWards) || Object.values(room.firstHitWards).some((entry) =>
        !isRecord(entry) || !isPercent(entry.percent) || !isCount(entry.hits) || !isCount(entry.expiresAt)))) return false;
      if (room.fearShields !== undefined && (!isRecord(room.fearShields) || Object.values(room.fearShields).some((entry) =>
        !isRecord(entry) || !isPositive(entry.amount) || !isCount(entry.expiresAt)))) return false;
      if (room.fearReduction !== undefined && (!isRecord(room.fearReduction) || Object.values(room.fearReduction).some((entry) =>
        !isRecord(entry) || !isPercent(entry.percent) || !isCount(entry.expiresAt)))) return false;
      if (room.rallies !== undefined && (!isRecord(room.rallies) || Object.values(room.rallies).some((rally) =>
        !isRecord(rally) || !Number.isFinite(rally.percent) || rally.percent <= 0 || rally.percent > 100
        || !isCount(rally.expiresAfterRound) || rally.expiresAfterRound > room.round + 1))) return false;
      if (!areCounts(room.overhealBank) || !areCounts(room.fearFreezeUntilOwnerTurn)) return false;
      for (const rule of Object.values(room.rules)) {
        if (!isRecord(rule) || !isCount(rule.uses) || !isCount(rule.readyAtOwnerTurn) || !isCount(rule.lastEvent)
          || rule.lastEvent > room.eventSequence || (rule.lastRound !== -1 && !isCount(rule.lastRound)) || rule.lastRound > room.round) return false;
      }
    }
  }
  const postBoss = state.postBoss;
  if (postBoss == null) return true;
  if (!isRecord(postBoss) || postBoss.floorDepth !== state.floor.depth || !state.floor.rooms.some((room) => room.id === postBoss.roomId && room.type === "boss")
    || typeof postBoss.forgeEligible !== "boolean"
    || !["rewards", "narrative", "camp", "forge", "rest", "advance", "complete"].includes(postBoss.stage)
    || (postBoss.stage === "forge" && !postBoss.forgeEligible)) return false;
  const receipt = postBoss.forgeReceipt;
  if (receipt === undefined) return true;
  if (!postBoss.forgeEligible || !isRecord(receipt) || typeof receipt.attemptId !== "string" || typeof receipt.targetInstanceId !== "string"
    || !existsInCatalog(ARTIFACTS, receipt.targetArtifactId) || !["success", "failure", "destroyed"].includes(receipt.outcome)
    || typeof receipt.acknowledged !== "boolean" || !isRecord(receipt.payment)) return false;
  const payment = receipt.payment;
  if (payment.rarity !== undefined && !ARTIFACT_RARITIES.includes(payment.rarity)) return false;
  if (payment.kind === "coins") return isCount(payment.amount);
  const material = ARTIFACTS.find((artifact) => artifact.id === payment.artifactId);
  return payment.kind === "artifact" && typeof payment.instanceId === "string" && !!material
    && (payment.grade === undefined || payment.grade === 0 || payment.grade === 1)
    && (payment.ownerId === undefined || state.party.some((member) => member.id === payment.ownerId));
}

function areStatusNumbersValid(statuses: ActiveStatusEffect[], cls?: CharacterClass, untimedIds: readonly (Id | undefined)[] = []): boolean {
  return Array.isArray(statuses) && statuses.every((status) => {
    if (!isRecord(status) || typeof status.statusEffectId !== "string") return false;
    const { durationTurns, turnsRemaining, stacks, onHitDurationTurns, countersStruck, potencyPercent, healingGivenPercent, shieldRemaining, shieldMax, castOutputPercent } = status;
    if (turnsRemaining === undefined) {
      const tokens = cls?.passiveSkill.rankTokens;
      const persistentToken = tokens?.persistsBetweenCombats === true && tokens.statusEffectId === status.statusEffectId;
      if (durationTurns !== undefined || (!persistentToken && !untimedIds.includes(status.statusEffectId))) return false;
    } else if (!isCount(turnsRemaining)) return false;
    if ([durationTurns, stacks, onHitDurationTurns, countersStruck].some((value) => value !== undefined && !isCount(value))) return false;
    if ([status.sourceOffense, status.sourceMagicPower].some((value) => value !== undefined && !Number.isFinite(value))) return false;
    if ([potencyPercent, healingGivenPercent, shieldRemaining, shieldMax, castOutputPercent].some((value) => value !== undefined && (!Number.isFinite(value) || value < 0))) return false;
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
      (burst.outputPercent === undefined || Number.isFinite(burst.outputPercent)) &&
      (burst.durationTurns === undefined || isCount(burst.durationTurns)));
  });
}


/** Refuses a hand-edited or truncated guard-room monster state here rather than on some later turn. */
export function isSaveMonstersValid(monsters: Monster[]): boolean {
  const ids = new Set(monsters.map((m) => m.id));
  return monsters.every((m) => {
    const shell = m.shell && MONSTER_ARCHETYPES.find((a) => a.id === m.archetypeId)?.shell;
    const shellId = m.shell?.state === "intact" ? shell?.shieldStatusId : shell?.brokenStatusId;
    if (!areStatusNumbersValid(m.activeStatusEffects, undefined, [shellId, m.tier === "boss" ? BALANCE.combat.bossRage.statusEffectId : undefined])) return false;
    if (m.pendingKillSourceId !== undefined && typeof m.pendingKillSourceId !== "string") return false;
    if (!areArtifactShieldsValid(m.artifactShields)) return false;
    if (m.activeStatusEffects?.some(({ artifactDirectExposurePercent, exposesToAll, artifactFaithRefund }) =>
      (artifactDirectExposurePercent !== undefined && !isPercent(artifactDirectExposurePercent))
      || (exposesToAll !== undefined && exposesToAll !== true)
      || (artifactFaithRefund !== undefined && !isPositive(artifactFaithRefund)))) return false;
    if (!areArtifactStatusesValid(m.activeStatusEffects)) return false;
    if (!areCounts(m.skillCooldowns) || !areCounts(m.skillUses)) return false;
    if (m.enteredPhaseIndexes !== undefined && !(Array.isArray(m.enteredPhaseIndexes) && m.enteredPhaseIndexes.every(isCount))) return false;
    if (m.telegraphMeter !== undefined && !isCount(m.telegraphMeter)) return false;
    if (m.quartersLost !== undefined && !isCount(m.quartersLost)) return false;
    if (m.toxicity !== undefined && !(isRecord(m.toxicity) && isCount(m.toxicity.value) && isCount(m.toxicity.idleTurns))) return false;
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

function isGuardPairValid(pair: unknown): boolean {
  return pair === undefined || (Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1]
    && pair.every((id) => GUARD_ROOM_ARCHETYPES.some((a) => a.id === id)));
}

// Inventory item ids aren't checked: migrateGameState prunes unknown ones.
export function isSaveStateValid(state: GameState): boolean {
  if (state.party.length !== BALANCE.party.size || state.floor.rooms.some((room) =>
    room.pendingCompletionSatietyDrain !== undefined && !isCount(room.pendingCompletionSatietyDrain))) return false;
  if (!state.floor.rooms.every((room) => isGuardPairValid(room.guardPair))) return false;
  if (state.artifactInventoryRevision !== ARTIFACT_INVENTORY_REVISION
    || !Number.isSafeInteger(state.artifactInstanceSequence) || state.artifactInstanceSequence < 0) return false;
  const instanceIds = new Set<string>();
  const issuedPrefix = `${state.runId}:artifact:`;
  function checkArtifact(artifact: ArtifactInstance): boolean {
    if (!artifact || typeof artifact.instanceId !== "string" || !artifact.instanceId
      || instanceIds.has(artifact.instanceId) || (artifact.grade !== 0 && artifact.grade !== 1)
      || !ARTIFACTS.some((definition) => definition.id === artifact.artifactId && (artifact.grade === 0 || definition.upgradeProfile !== undefined))) return false;
    if (artifact.instanceId.startsWith(issuedPrefix)) {
      const sequence = Number(artifact.instanceId.slice(issuedPrefix.length));
      if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > state.artifactInstanceSequence) return false;
    }
    instanceIds.add(artifact.instanceId);
    return true;
  }
  const pending = state.pendingArtifactDecision;
  if (pending != null && (typeof pending.forceEquip !== "boolean" || !checkArtifact(pending.artifact))) return false;
  if (state.secondJackpotArtifact != null && !checkArtifact(state.secondJackpotArtifact)) return false;
  for (const c of state.party) {
    const repairs = c.emergencyRepair;
    if (repairs !== undefined && (!isRecord(repairs) || ![repairs.roomUses, repairs.round, repairs.roundUses].every(isCount))) return false;
    if (c.dice !== undefined && !isCount(c.dice)) return false;
    const broken = c.diceBreak;
    if (broken !== undefined && (!isRecord(broken) || ![broken.capLoss, broken.roomUses].every(isCount))) return false;
    const cls = CLASSES.find((entry) => entry.id === c.classId);
    if (!cls || !areStatusNumbersValid(c.activeStatusEffects, cls)) return false;
    if (c.form !== undefined && (!cls.defaultFormId || !isFormValid(c.form))) return false;
    if (!Number.isInteger(c.level) || c.level < 1 || c.level > MAX_LEVEL) return false;
    if (!Number.isFinite(c.hp) || c.hp < 0 || c.hp > c.maxHp) return false;
    if (!Number.isFinite(c.maxHp) || c.maxHp <= 0) return false;
    if (!Number.isFinite(c.mp) || c.mp < 0 || c.mp > c.maxMp) return false;
    if (!Number.isFinite(c.maxMp) || c.maxMp < 0) return false;
    // Debuffs can push these negative; only non-finite is invalid.
    if (!Number.isFinite(c.attack) || !Number.isFinite(c.defense) || !Number.isFinite(c.magicPower) || !Number.isFinite(c.aggro) || !Number.isFinite(c.speed) || !Number.isFinite(c.accuracy)) {
      return false;
    }
    if (!Array.isArray(c.equippedArtifacts) || c.equippedArtifacts.length > MAX_EQUIPPED_ARTIFACTS || !c.equippedArtifacts.every(checkArtifact)) return false;
    if (!areArtifactShieldsValid(c.artifactShields)) return false;
    if (!areArtifactStatusesValid(c.activeStatusEffects)) return false;
    if (c.equippedAbilityId != null && !existsInCatalog(ABILITIES, c.equippedAbilityId)) return false;
    const abilityLevel = c.equippedAbilityLevel;
    if (abilityLevel !== undefined && (!isCount(abilityLevel) || abilityLevel > MAX_ABILITY_LEVEL)) return false;
  }
  if (state.gameOver !== "victory" && state.gameOver !== "defeat" && state.gameOver !== null) return false;
  if (!Number.isInteger(state.floor.depth) || state.floor.depth < 1) return false;
  if (!isArtifactContinuationValid(state)) return false;
  if (!Number.isInteger(state.coins) || state.coins < 0) return false;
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
    if (combat.abilityFight !== undefined && !isAbilityFightValid(combat.abilityFight, state.party, new Set(combat.combatants.filter((c) => c.ref.kind === "monster").map((c) => c.ref.id)))) return false;
    if (combat.brokenQuarters !== undefined && !areBrokenQuartersValid(combat)) return false;
    if (combat.field !== undefined && !areStatusNumbersValid(combat.field)) return false;
    if (combat.rolledSummonCasts !== undefined) {
      if (!isRecord(combat.rolledSummonCasts)) return false;
      for (const [ownerId, castId] of Object.entries(combat.rolledSummonCasts)) {
        if (!state.party.some((c) => c.id === ownerId) || !existsInCatalog(SUMMON_CASTS, castId)) return false;
      }
    }
    if (!combat.queuedActions.every((a) => a.upgraded === undefined || typeof a.upgraded === "boolean")) return false;
    if (!combat.queuedActions.every((a) => a.reservedTokens === undefined || (a.upgraded === true && isCount(a.reservedTokens) && a.reservedTokens > 0))) return false;
    for (const action of combat.queuedActions) {
      if (action.summonCastId === undefined) continue;
      const actor = state.party.find((c) => action.actor.kind === "character" && c.id === action.actor.id);
      const skill = actor && action.source.kind === "skill" ? CLASSES.find((c) => c.id === actor.classId)?.skills.find((s) => action.source.kind === "skill" && s.id === action.source.skillId) : undefined;
      const effects = [...(skill?.effects ?? []), ...(skill?.ranks ?? []).flatMap((r) => r.effects ?? []), ...(skill?.upgradeEffects ?? [])];
      if (!action.upgraded || !effects.some((e) => e.kind === "summon" && e.summonCastIds?.includes(action.summonCastId!))) return false;
    }
    if (!combat.queuedActions.every((a) => a.diceCommand === undefined || ["press", "switch", "break"].includes(a.diceCommand))) return false;
    if (!combat.queuedActions.every((a) => a.formId === undefined || FORMS.some((form) => form.id === a.formId && form.kind === "shape"))) return false;
  }
  return true;
}

function isAbilityFightValid(fight: Record<Id, AbilityFightState>, party: Character[], enemies: ReadonlySet<Id>): boolean {
  return isRecord(fight) && Object.entries(fight).every(([heroId, state]) => party.some((c) => c.id === heroId) && isRecord(state)
    && (state.lastDamagingSkillId === undefined || CLASSES.find((def) => def.id === party.find((c) => c.id === heroId)!.classId)!.skills.some((skill) => skill.id === state.lastDamagingSkillId))
    && (state.usedActions === undefined || (Array.isArray(state.usedActions) && state.usedActions.every((id) => CLASSES.find((def) => def.id === party.find((c) => c.id === heroId)!.classId)!.skills.some((skill) => skill.id === id))))
    && (state.seenSkills === undefined || (Array.isArray(state.seenSkills) && state.seenSkills.every((id) => existsInCatalog(MONSTER_SKILLS, id))))
    && isCount(state.damagingActions)
    && [state.afterBasic, state.afterDodge, state.actsFirst, state.critReady, state.afterimage].every((flag) => flag === undefined || flag === true)
    && (state.shell === undefined || (isRecord(state.shell) && isCount(state.shell.max) && state.shell.max > 0 && (state.shell.brokenRound === undefined || isCount(state.shell.brokenRound))))
    && (state.answeredRound === undefined || isCount(state.answeredRound))
    && (state.saves === undefined || isCount(state.saves))
    && (state.ordersCarried === undefined || isCount(state.ordersCarried))
    && (state.dragged === undefined || (isRecord(state.dragged) && Object.entries(state.dragged).every(([id, round]) => enemies.has(id) && isCount(round) && round > 0)))
    && (state.seals === undefined || (isRecord(state.seals) && Object.entries(state.seals).every(([id, seal]) => party.some((c) => c.id === id) && isRecord(seal) && isCount(seal.max) && seal.max > 0
      && [seal.warded, seal.broken].every((flag) => flag === undefined || flag === true))))
    && (state.threads === undefined || (isRecord(state.threads) && areThreadsValid(state.threads, party.find((c) => c.id === heroId)!, enemies)))
    && (state.opponent === undefined || (isRecord(state.opponent) && isCount(state.opponent.form) && state.opponent.form <= opponentLimit(party.find((c) => c.id === heroId)!)
      && (state.opponent.targetId === undefined || typeof state.opponent.targetId === "string")))
    && (state.drillTurn === undefined || (isCount(state.drillTurn) && state.drillTurn < drillTurns(party.find((c) => c.id === heroId)!)))
    && (state.guarding === undefined || (Array.isArray(state.guarding) && state.guarding.every((id) => party.some((c) => c.id === id))))
    && (state.order === undefined || state.order === "nextAlly" || (Array.isArray(state.order) && state.order.every((id) => party.some((c) => c.id === id))))
    && (state.freeSkills === undefined || state.freeSkills === "nextAlly" || (Array.isArray(state.freeSkills) && state.freeSkills.every((id) => party.some((c) => c.id === id))))
    && (state.struckBy === undefined || (isRecord(state.struckBy) && isCount(state.struckBy.round) && Array.isArray(state.struckBy.heroIds) && state.struckBy.heroIds.every((id) => party.some((c) => c.id === id))))
    && (state.actionsTaken === undefined || isCount(state.actionsTaken))
    && [state.readyOutput, state.readySkillOutput].every((output) => output === undefined || (Number.isFinite(output) && output >= 0))
    && (state.watched === undefined || (isRecord(state.watched) && typeof state.watched.targetId === "string" && isCount(state.watched.streak) && state.watched.streak > 0))
    && (state.hitByOthers === undefined || isMarks(state.hitByOthers, (ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string")))
    && (state.called === undefined || isMarks(state.called, (reach) => reach === "allyAndSummons" || reach === "summons"))
    && (state.counters === undefined || (isRecord(state.counters) && !Array.isArray(state.counters)
      && Object.entries(state.counters).every(([counter, value]) => (COUNTER_IDS as readonly string[]).includes(counter) && isCount(value))))
    && (state.heldStatuses === undefined || (Array.isArray(state.heldStatuses)
      && state.heldStatuses.every((entry) => isRecord(entry) && existsInCatalog(STATUS_EFFECTS, entry.statusEffectId) && Number.isInteger(entry.durationTurns) && entry.durationTurns > 0)
      && new Set(state.heldStatuses.map((entry) => entry.statusEffectId)).size === state.heldStatuses.length)));
}

function areBrokenQuartersValid(combat: NonNullable<GameState["combat"]>): boolean {
  const enemies = new Set(combat.combatants.filter((c) => c.ref.kind === "monster").map((c) => c.ref.id));
  return isMarks(combat.brokenQuarters, isQuarterMark)
    && Object.keys(combat.brokenQuarters!).every((id) => enemies.has(id));
}

function isQuarterMark(mark: unknown): boolean {
  if (!isRecord(mark)) return false;
  const { bar, quarters } = mark as { bar?: unknown; quarters?: unknown };
  return isCount(bar) && isCount(quarters) && (quarters as number) <= 4;
}

/** What a fight holds against enemy ids, which may name one that is gone. */
function isMarks(marks: unknown, isMark: (mark: unknown) => boolean): boolean {
  return isRecord(marks) && !Array.isArray(marks) && Object.values(marks as Record<string, unknown>).every(isMark);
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
  if (summons.some((summon) => !areArtifactShieldsValid(summon.artifactShields) || !areArtifactStatusesValid(summon.activeStatusEffects)
    || (summon.spawnMaxHp !== undefined && (!Number.isSafeInteger(summon.spawnMaxHp) || summon.spawnMaxHp <= 0)))) {
    throw new Error("Save state failed validation");
  }
  pruneOrphanedSummonRefs(state, summons);
  const game = new Game(seed, undefined, { state, monsters, summons, rngState: save.rngState, playTimeSec: save.meta.playTime }, undefined, false, id);
  recomputeAllPartyStats(game.state);
  // A run saved before its slot had a profile still counts as the slot's first run.
  const profile = loadProfile(id);
  if (profile.runCount === 0) saveProfile(id, { ...profile, runCount: 1 });
  return game;
}
