import type { ResolveContext } from "./actors";
import type { ArtifactResolution } from "./combatHits";
import type { ArtifactSkillPayment, LogEntry, SkillDefinition, Character, CombatantRef, CombatantSnapshot, CombatState, Id, Monster, PartyStateSnapshot, SkillTarget, Summon } from "../types";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { Rng } from "./rng";
import { isActorAlive, type Actor } from "./resolver";
import { shownCounter } from "./abilityCounters";
import { threadsOn } from "./abilityWeb";

export interface EngineContext {
  initializeCombatArtifacts?: (enemies: Monster[]) => void;
  ignoreArtifactFearPenalty?: (owner: Character) => boolean;
  monsterArtifactObservation?: ArtifactResolution;
  artifactSummonMultiplier?: (ownerId: Id, departingId?: Id) => number;
  reportSummonEnd?: (ownerId: Id, enemies: Monster[], log: LogEntry[], cause?: "enemyAttack" | "dot" | "expired" | "manualDismiss" | "selfCost" | "summonerDeath") => void;
  summonEndCauses?: Map<Id, "enemyAttack" | "dot" | "expired" | "manualDismiss" | "selfCost" | "summonerDeath">;
  artifactPayment?: (owner: Character, skill: SkillDefinition, pendingOwnerTurn: boolean, hasHostileTarget?: boolean) => ArtifactSkillPayment;
  artifactNaturalDodge?: (ownerId: Id, attacker: Monster) => void;
  artifactIncomingReaction?: ResolveContext["artifactIncomingReaction"];
  recordArtifactDeathSource?: (targetId: Id, deathBy: "dot" | "direct" | "other", statusEffectId?: Id) => void;
  hostileDamageByOwner?: Map<Id, Set<Id>>;
  monstersThatBeganTurn?: Set<Id>;
  directDamageHistory?: Map<Id, Id[]>;
  allowArtifactDispel?: boolean;
  reportArtifactEnemyDeaths?: (combat: CombatState) => void;
  charactersThatActed?: Set<Id>;
  ordinaryFear?: (target: Character, amount: number, hostile: boolean, log: LogEntry[]) => number;
  cancelHostileStatus?: (wearer: Character, log: LogEntry[]) => boolean;
  monsterActionStarted?: (targets: Actor[], singleTarget: boolean) => void;
  monsterIntercepted?: (target: Character, guardian: Character) => void;
  /** A monster's skill is about to take effect, after any allies it sends in first. */
  monsterSkillStarted?: (skillId: Id) => void;
  /** Whose blows the hits that follow are, where an ally strikes inside another enemy's turn. */
  monsterStrikes?: (striker: Monster) => void;
  monsterArtifactGuard?: (ally: Character, candidates: Character[]) => Character | undefined;
  party: Character[];
  monsters: Monster[];
  summons: Summon[];
  rng: Rng;
  inventory: Record<Id, number>;
  /** Set for the length of one `resolveRound`, so fear gained mid-round scales with the floor. */
  floorDepth?: number;
  /** Set beside `floorDepth`, so fear gained mid-round scales with the party's Faith. */
  faith?: number;
}

export function getActorByRef(ref: CombatantRef, ctx: EngineContext): Actor {
  if (ref.kind === "character") {
    const c = ctx.party.find((p) => p.id === ref.id);
    if (!c) throw new Error(`Unknown character: ${ref.id}`);
    return c;
  }
  if (ref.kind === "summon") {
    const s = ctx.summons.find((su) => su.id === ref.id);
    if (!s) throw new Error(`Unknown summon: ${ref.id}`);
    return s;
  }
  const m = ctx.monsters.find((mo) => mo.id === ref.id);
  if (!m) throw new Error(`Unknown monster: ${ref.id}`);
  return m;
}

export function refEquals(a: CombatantRef, b: CombatantRef): boolean {
  return a.kind === b.kind && a.id === b.id;
}

export function livingCharacterRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return combat.combatants
    .filter((c) => c.ref.kind === "character")
    .map((c) => c.ref)
    .filter((ref) => isActorAlive(getActorByRef(ref, ctx)));
}

export function livingSummonRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return combat.combatants
    .filter((c) => c.ref.kind === "summon")
    .map((c) => c.ref)
    .filter((ref) => isActorAlive(getActorByRef(ref, ctx)));
}

export function livingPlayerSideRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return [...livingCharacterRefs(combat, ctx), ...livingSummonRefs(combat, ctx)];
}

export function livingPlayerCastTargetRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return livingPlayerSideRefs(combat, ctx).filter((ref) => !isInert(getActorByRef(ref, ctx)));
}

export function livingMonsterRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return combat.combatants
    .filter((c) => c.ref.kind === "monster")
    .map((c) => c.ref)
    .filter((ref) => isActorAlive(getActorByRef(ref, ctx)));
}

/** The pool monsters target from: minus anyone `untargetable`. Player-side casts use `livingPlayerCastTargetRefs`. */
export function livingPlayerSideEnemyFacingRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return livingPlayerSideRefs(combat, ctx).filter((ref) => !isUntargetable(getActorByRef(ref, ctx)));
}

/** Whether the actor currently carries a status that excludes it from the opposing side's target picking (a stealthed Ninja, an airborne Dragon). */
export function isUntargetable(actor: Actor): boolean {
  return actor.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).untargetable);
}

/** `livingMonsterRefs` minus any monster currently `untargetable` — what the party can aim at. `isCombatOver` keeps using `livingMonsterRefs`: an airborne monster is still in the fight. */
export function livingTargetableMonsterRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return livingMonsterRefs(combat, ctx).filter((ref) => !isUntargetable(getActorByRef(ref, ctx)) && !isInert(getActorByRef(ref, ctx)));
}

export function autoResolveTargets(target: SkillTarget, actor: CombatantRef, combat: CombatState, ctx: EngineContext): CombatantRef[] | null {
  const actorIsPlayerSide = actor.kind !== "monster";
  switch (target) {
    case "self":
      return actorIsPlayerSide && isInert(getActorByRef(actor, ctx)) ? [] : [actor];
    case "allAllies":
      return actorIsPlayerSide ? livingPlayerCastTargetRefs(combat, ctx) : livingMonsterRefs(combat, ctx);
    case "allEnemies":
      return actorIsPlayerSide ? livingTargetableMonsterRefs(combat, ctx) : livingPlayerSideEnemyFacingRefs(combat, ctx);
    case "allAlliesAndEnemies": {
      const allies = actorIsPlayerSide ? livingPlayerCastTargetRefs(combat, ctx) : livingMonsterRefs(combat, ctx);
      const enemies = actorIsPlayerSide ? livingTargetableMonsterRefs(combat, ctx) : livingPlayerSideEnemyFacingRefs(combat, ctx);
      return [...allies, ...enemies];
    }
    default:
      return null;
  }
}

function shownThreads(enemy: Monster, combat: CombatState, ctx: EngineContext): { held: number; needed: number } | undefined {
  const threads = threadsOn(enemy, ctx.party, combat);
  return threads?.held ? threads : undefined;
}

export function snapshotCombatants(combat: CombatState, ctx: EngineContext): CombatantSnapshot[] {
  const departed: CombatantSnapshot[] = (combat.departedSummons ?? []).map((d) => ({ id: d.id, hp: d.hp, maxHp: d.maxHp, isAlive: false, activeStatusEffects: [] }));
  const present = combat.combatants.map((c): CombatantSnapshot => {
    const actor = getActorByRef(c.ref, ctx);
    const isCharacter = c.ref.kind === "character";
    return {
      id: actor.id,
      hp: actor.hp,
      maxHp: actor.maxHp,
      isAlive: isActorAlive(actor),
      level: isCharacter ? (actor as Character).level : undefined,
      mp: isCharacter ? (actor as Character).mp : undefined,
      maxMp: isCharacter ? (actor as Character).maxMp : undefined,
      fear: isCharacter ? (actor as Character).survival.fear : undefined,
      activeStatusEffects: actor.activeStatusEffects.map((s) => ({ ...s })),
      form: isCharacter ? structuredClone((actor as Character).form) : undefined,
      counter: isCharacter ? shownCounter(actor as Character, combat)?.value : undefined,
      threads: c.ref.kind === "monster" ? shownThreads(actor as Monster, combat, ctx) : undefined,
      shell: c.ref.kind === "monster" && (actor as Monster).shell ? { ...(actor as Monster).shell! } : undefined,
      telegraphMeter: c.ref.kind === "monster" ? (actor as Monster).telegraphMeter : undefined,
      barIndex: c.ref.kind === "monster" ? (actor as Monster).barIndex : undefined,
      toxicity: c.ref.kind === "monster" ? (actor as Monster).toxicity?.value ?? 0 : undefined,
      actionsLeft: c.ref.kind === "summon" ? (actor as Summon).maxActions - (actor as Summon).actionsTaken : undefined,
    };
  });
  const field: CombatantSnapshot = { id: FIELD_SNAPSHOT_ID, hp: 0, maxHp: 0, isAlive: true, activeStatusEffects: (combat.field ?? []).map((s) => ({ ...s })) };
  return [...present, ...departed, field];
}

/** The id of the entry every combat snapshot carries for the statuses laid on the battlefield. */
export const FIELD_SNAPSHOT_ID = "field";

/** Skips entries a session already tagged with its own snapshot. */
export function tagLogRange(combat: CombatState, fromIndex: number, snapshot: CombatantSnapshot[]): void {
  for (let i = fromIndex; i < combat.log.length; i++) {
    const entry = combat.log[i];
    if (entry && !entry.snapshot) entry.snapshot = snapshot;
  }
}

export function sessionSnapshot(combat: CombatState, ctx: EngineContext): () => CombatantSnapshot[] {
  return () => snapshotCombatants(combat, ctx);
}

export function tagPartySnapshotRange(combat: CombatState, fromIndex: number, partySnapshot: PartyStateSnapshot): void {
  for (let i = fromIndex; i < combat.log.length; i++) {
    const entry = combat.log[i];
    if (entry) entry.partySnapshot = partySnapshot;
  }
}

export function findActor(id: Id | undefined, ctx: EngineContext): Actor | undefined {
  return id === undefined ? undefined : [...ctx.party, ...ctx.summons, ...ctx.monsters].find((a) => a.id === id);
}

export function hasStunningStatus(actor: Actor): boolean {
  return actor.activeStatusEffects.some((a) => getStatusEffect(a.statusEffectId).stuns === true);
}

export function sourceName(source: Actor): string {
  return source.name;
}

export function isCombatOver(combat: CombatState, ctx: EngineContext): boolean {
  return livingCharacterRefs(combat, ctx).length === 0 || livingMonsterRefs(combat, ctx).length === 0;
}
