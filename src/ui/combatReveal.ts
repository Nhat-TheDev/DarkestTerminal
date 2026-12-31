import type { CombatState, CombatantSnapshot, Id, LogEntry, LogSession, Monster, PartyStateSnapshot } from "../types";
import { getActorByRef } from "../engine/combat";
import type { Game } from "../engine/game";
import { fearDeltas, hpDeltas, markerReading, type MarkerReading } from "./battlefieldFocus";
import { REVEAL_TICK_MS, RevealQueue } from "./revealQueue";

interface RevealListener {
  /** Lines that just came on screen, to add to the log. */
  onRevealed(entries: LogEntry[]): void;
  /** The playback moved on and the screen must be redrawn. */
  onAdvance(): void;
}

/** The fight as the panels draw it. During a playback `snapshots` holds each unit as last narrated, and wins over its live values. */
export interface ShownFight {
  combat: CombatState | null;
  snapshots: Map<Id, CombatantSnapshot> | null;
  focus: LogSession | null;
}

/** The monsters a fight shows. A summoned add that has died stays as a tombstone only while the session it died in is on screen. */
export function shownMonstersOf(game: Game, fight: ShownFight): Monster[] {
  const { snapshots, focus } = fight;
  if (!fight.combat) return [];
  const inFocus = (id: Id) => focus !== null && Object.values(focus).some((ids) => Array.isArray(ids) && ids.includes(id));
  return fight.combat.combatants
    .filter((c) => c.ref.kind === "monster")
    .map((c) => getActorByRef(c.ref, game.ctx) as Monster)
    .filter((m) => m.summonerId === undefined || (snapshots?.get(m.id)?.hp ?? m.hp) > 0 || inFocus(m.id));
}

/** Replays a fight's new log lines one beat at a time, with the HP, statuses and party stats each beat shows. */
export class CombatReveal {
  readonly queue = new RevealQueue();
  focusDeltas = new Map<Id, number>();
  focusFearDeltas = new Map<Id, number>();
  displaySnapshot: CombatantSnapshot[] | null = null;
  displayPartySnapshot: PartyStateSnapshot | null = null;
  /** A combat that ended before its last round was narrated; the enemy side is drawn from it until that reveal drains. */
  narratedCombat: CombatState | null = null;
  private observedCombat: CombatState | null = null;
  private lastLogLength = 0;
  /** Toasts written while a finished combat is still being narrated; they join the reveal after its lines. */
  private deferredToasts: LogEntry[] = [];
  private deltasFor: LogSession | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Without `autoTick` nothing advances until `tick` is called. */
  constructor(private readonly autoTick: boolean, private readonly listener: RevealListener) {}

  /** Queues what the fight logged since the last call, and starts the playback if it was idle. */
  observe(game: Game): void {
    const combat = game.state.combat;
    const fresh: LogEntry[] = [];
    // Not always the current combat: a party-wiping round ends the combat before this runs.
    let source = combat;
    if (combat !== this.observedCombat) {
      const finished = this.observedCombat;
      if (finished && finished.log.length > this.lastLogLength) {
        fresh.push(...finished.log.slice(this.lastLogLength));
        source = finished;
      }
      this.observedCombat = combat;
      this.lastLogLength = 0;
      this.displaySnapshot = null;
      this.displayPartySnapshot = null;
      // A loaded save's resolved rounds were seen before saving, so they are not replayed.
      if (combat && combat.log.some((e) => e.snapshot !== undefined)) this.lastLogLength = combat.log.length;
    }
    if (combat && combat.log.length > this.lastLogLength) {
      fresh.push(...combat.log.slice(this.lastLogLength));
      this.lastLogLength = combat.log.length;
    }
    fresh.push(...this.deferredToasts.splice(0));
    if (fresh.length === 0) return;
    // Lines queued behind a running reveal neither rewind HP/MP/coins nor add a tick.
    const wasIdle = !this.queue.active;
    if (wasIdle) {
      const fromRound = fresh.some((e) => e.snapshot !== undefined);
      this.displaySnapshot = fromRound ? (source?.roundStartSnapshot ?? null) : null;
      this.displayPartySnapshot = fromRound ? (source?.roundStartPartySnapshot ?? null) : null;
      this.narratedCombat = source !== combat ? source : null;
    }
    const partyIds = new Set(game.state.party.map((character) => character.id));
    const summonSlots = new Map(game.ctx.summons.filter((summon) => partyIds.has(summon.ownerId)).map((summon) => [summon.id, summon.ownerId]));
    this.queue.enqueue(fresh, summonSlots, this.displaySnapshot);
    if (wasIdle) this.advance();
  }

  /** True when the toast will join the running or coming reveal; false when the caller should show it at once. */
  deferToast(entry: LogEntry): boolean {
    const linesWaiting = this.observedCombat !== null && this.observedCombat.log.length > this.lastLogLength;
    if (!this.queue.active && !linesWaiting) return false;
    this.deferredToasts.push(entry);
    return true;
  }

  tick(): void {
    this.advance();
    this.listener.onAdvance();
  }

  /** Shows everything still queued at once. */
  flush(): void {
    if (!this.queue.active) return;
    this.stop();
    this.apply(this.queue.flush());
    this.listener.onAdvance();
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Its hits one by one when it took several, else the net. */
  markerFor(id: Id): MarkerReading | undefined {
    const hits = this.queue.focusHits.get(id), step = this.queue.hitStepFor(id);
    const net = this.focusDeltas.get(id) ?? (hits ? 0 : undefined);
    if (net === undefined) return undefined;
    return hits && step < 0 ? { amount: 0, crit: false } : markerReading(hits, net, step, this.queue.focusHealCrits.has(id));
  }

  partyHpAtCue(id: Id, hp: number): number {
    const net = this.focusDeltas.get(id);
    if (net === undefined || this.queue.holding) return hp;
    const before = hp - net;
    if (!this.queue.hasImpacted(id)) return before;
    const hits = this.queue.focusHits.get(id);
    if (!hits || hits.reduce((sum, hit) => sum + hit.amount - (hit.overkill ?? 0), 0) !== -net) return hp;
    const step = this.queue.hitStepFor(id);
    return hits.slice(0, step + 1).reduce((remaining, hit) => remaining - hit.amount + (hit.overkill ?? 0), before);
  }

  private advance(): void {
    this.apply(this.queue.tick());
    if (!this.autoTick || this.timer !== null || !this.queue.active) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.tick();
    }, REVEAL_TICK_MS);
  }

  private apply(entries: LogEntry[]): void {
    if (entries.length > 0) this.listener.onRevealed(entries);
    const focus = this.queue.focus;
    if (focus !== this.deltasFor) {
      this.deltasFor = focus;
      this.focusDeltas = focus ? hpDeltas(this.displaySnapshot, this.queue.focusSnapshot) : new Map();
      this.focusFearDeltas = focus ? fearDeltas(this.displaySnapshot, this.queue.focusSnapshot) : new Map();
    }
    // A session's HP/status change waits for its impact; lines with no session apply theirs at once.
    if (this.queue.holding) return;
    if (focus) {
      this.displaySnapshot = this.queue.focusSnapshot ?? this.displaySnapshot;
      return;
    }
    for (const entry of entries) {
      if (entry.snapshot) this.displaySnapshot = entry.snapshot;
      if (entry.partySnapshot) this.displayPartySnapshot = entry.partySnapshot;
    }
  }
}
