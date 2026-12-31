import type { Character, DroppedJournal, EventDefinition, GameState, Id, JournalCondition, JournalDirection, JournalEcho, JournalFace, JournalFragmentSource, JournalLine, JournalLineState, JournalMergeStep, JournalRequires, JournalVoiceAssignment, PersonalityCondition, PersonalityLines, Room, SlotJournal } from "../types";
import { BALANCE } from "../data/balanceConfig";
import { getClass } from "../data/classes";
import { JOURNAL_ECHOES, JOURNAL_FRAGMENTS, JOURNAL_LINES, JOURNAL_PAGES, getJournalFragment, getJournalLine, isMirroredLine } from "../data/journal";
import { getPersonality } from "../data/personalities";
import { getArtifact } from "../data/artifacts";
import { adjustFear, resistedFearGain } from "./survival";
import { pickEventText } from "./dungeon";

/** Pure journal rules. Never import `./game`, `./save` or `./profile` here; the caller loads and saves the slot journal. */

export type JournalTrigger = { kind: "eventResolved"; eventId: Id; outcome: string | undefined; baseTextShown: boolean } | { kind: "omen"; omenId: Id };

export type JournalOption =
  | { kind: "write"; direction: JournalDirection }
  | { kind: "leaveBlank" }
  | { kind: "keep" }
  | { kind: "strikeAndWrite"; direction: JournalDirection }
  | { kind: "strikeLeaveBlank" };

export function emptySlotJournal(): SlotJournal {
  return { fragments: [], lines: {}, echoes: [] };
}

function holdsFragment(journal: SlotJournal, id: Id): boolean {
  return journal.fragments.some((f) => f.id === id);
}

export function conditionMet(c: JournalCondition, journal: SlotJournal, state: GameState): boolean {
  if ("fragmentId" in c) return holdsFragment(journal, c.fragmentId);
  if ("lineId" in c) return journal.lines[c.lineId]?.directionId === c.directionId;
  return state.eventOutcomes[c.eventId] === c.outcome;
}

export function requiresMet(requires: JournalRequires | undefined, journal: SlotJournal, state: GameState): boolean {
  if (!requires) return true;
  const met = (c: JournalCondition) => conditionMet(c, journal, state);
  return requires.match === "all" ? requires.when.every(met) : requires.when.some(met);
}

export function availableDirections(line: JournalLine, journal: SlotJournal, state: GameState): JournalDirection[] {
  const struck = journal.lines[line.id]?.struck ?? [];
  return line.directions.filter((d) => !struck.includes(d.id) && requiresMet(d.requires, journal, state));
}

/** A depth gate only holds a line back from its first offer; a written line stays open. */
function lineOpen(line: JournalLine, journal: SlotJournal, state: GameState): boolean {
  if (journal.lines[line.id]?.split) return true;
  if (!requiresMet(line.requires, journal, state)) return false;
  if (journal.lines[line.id]?.directionId) return true;
  if (line.minDepth !== undefined) return state.floor.depth >= (BALANCE.journal as unknown as Record<string, number>)[line.minDepth]!;
  return true;
}

/** The available readings this run hasn't offered yet. */
function freshDirections(line: JournalLine, journal: SlotJournal, state: GameState): JournalDirection[] {
  const offered = state.journalOffered[line.id] ?? [];
  return availableDirections(line, journal, state).filter((d) => !offered.includes(d.id));
}

/**
 * A blank line needs two readings to choose between, or one new one once this run has offered it before; a written one needs one
 * new reading other than its own.
 */
export function isChoosable(lineId: Id, journal: SlotJournal, state: GameState): boolean {
  const line = getJournalLine(lineId);
  if (!line || !lineOpen(line, journal, state)) return false;
  if (journal.lines[lineId]?.split) return true;
  const current = journal.lines[lineId]?.directionId;
  const fresh = freshDirections(line, journal, state);
  if (current) return fresh.some((d) => d.id !== current);
  return fresh.length >= (state.journalOffered[lineId] ? 1 : 2);
}

export function deductionOptions(lineId: Id, journal: SlotJournal, state: GameState): JournalOption[] {
  const line = getJournalLine(lineId);
  if (!line) return [];
  const split = journal.lines[lineId]?.split;
  if (split) {
    const still = availableDirections(line, journal, state).filter((d) => split.includes(d.id));
    // Both readings still following: the choice is forced. Otherwise the one left, or neither, may be left unwritten.
    return [...still.map((direction) => ({ kind: "write" as const, direction })), ...(still.length === 2 ? [] : [{ kind: "leaveBlank" as const }])];
  }
  const current = journal.lines[lineId]?.directionId;
  const others = freshDirections(line, journal, state).filter((d) => d.id !== current);
  if (!current) return [...others.map((direction) => ({ kind: "write" as const, direction })), { kind: "leaveBlank" }];
  return [{ kind: "keep" }, ...others.map((direction) => ({ kind: "strikeAndWrite" as const, direction })), { kind: "strikeLeaveBlank" }];
}

function personalityIdOf(c: Character): Id {
  return getClass(c.classId).personalityId;
}

function conditionHolds(c: PersonalityCondition, who: Character, state: GameState): boolean {
  const others = state.party.filter((x) => x.isAlive && x.id !== who.id);
  switch (c.kind) {
    case "ownFearAtLeast":
      return who.survival.fear >= c.value;
    case "allyFearAtLeast":
      return others.some((x) => x.survival.fear >= c.value);
    case "ownHpBelow":
      return who.hp < who.maxHp * c.fraction;
    case "allyHpBelow":
      return others.some((x) => x.hp < x.maxHp * c.fraction);
    case "partyMemberDied":
      return state.party.some((x) => !x.isAlive);
    case "lowestFearAndFullHp":
      return who.hp >= who.maxHp && others.every((x) => x.survival.fear > who.survival.fear);
    case "highestFear":
      return who.survival.fear > 0 && others.every((x) => x.survival.fear < who.survival.fear);
    case "coinsAtLeast":
      return state.coins >= c.value;
    case "satietyBelow":
      return state.satiety < c.value;
    case "depthAtLeast":
      return state.floor.depth >= c.value;
    case "mostArtifacts":
      return who.equippedArtifacts.length > 0 && others.every((x) => x.equippedArtifacts.length < who.equippedArtifacts.length);
    case "wearsCursedArtifact":
      return who.equippedArtifacts.some(({ artifactId }) => getArtifact(artifactId).isCursed === true);
  }
}

/** The bad side shows while the character's personality's `badWhen` holds for them right now. */
export function faceOf(who: Character, state: GameState): JournalFace {
  const { badWhen } = getPersonality(personalityIdOf(who));
  const holds = (c: PersonalityCondition) => conditionHolds(c, who, state);
  return (badWhen.match === "all" ? badWhen.when.every(holds) : badWhen.when.some(holds)) ? "bad" : "good";
}

/**
 * Who says each line of a scene: the remark first (a reopened line), then each reading on offer. Each goes to the first living member,
 * in party order, whose personality has a line there and who hasn't spoken yet; with no such member it is an unvoiced margin note.
 */
export function assignVoices(lineId: Id, fragmentId: Id | null, journal: SlotJournal, state: GameState): JournalVoiceAssignment[] {
  const remark = journal.lines[lineId]?.directionId && fragmentId ? getJournalFragment(fragmentId)?.remark : undefined;
  const slots: { directionId: Id | null; lines: PersonalityLines | undefined }[] = [
    ...(remark ? [{ directionId: null, lines: remark.personalities }] : []),
    ...deductionOptions(lineId, journal, state).flatMap((o) => ("direction" in o ? [{ directionId: o.direction.id, lines: o.direction.personalities }] : [])),
  ];
  const used = new Set<Id>();
  return slots.map(({ directionId, lines }) => {
    const speaker = state.party.find((c) => c.isAlive && !used.has(c.id) && lines?.[personalityIdOf(c)] !== undefined);
    if (!speaker) return { directionId, characterId: null, classId: null, face: null };
    used.add(speaker.id);
    return { directionId, characterId: speaker.id, classId: speaker.classId, face: faceOf(speaker, state) };
  });
}

/** The words of an assigned line: the speaker's personality line in its face, or the default for a margin note. */
export function voicedText(voice: JournalVoiceAssignment, lines: PersonalityLines | undefined, fallback: string): string {
  if (!voice.classId || !voice.face) return fallback;
  return lines?.[getClass(voice.classId).personalityId]?.[voice.face] ?? fallback;
}

/** Opens a scene: who speaks and in which face is fixed now, and each bad-side line costs every other living member a little fear. */
function openScene(state: GameState, journal: SlotJournal, item: { lineId: Id; fragmentId: Id | null; showFragment?: boolean }): void {
  const voices = assignVoices(item.lineId, item.fragmentId, journal, state);
  state.pendingJournal = { ...item, voices };
  for (const voice of voices) {
    if (voice.face !== "bad") continue;
    for (const other of state.party) {
      if (other.isAlive && other.id !== voice.characterId) adjustFear(other, resistedFearGain(other, BALANCE.journal.badFaceFearCost, state.faith, state.party));
    }
  }
}

/** True when the event shows its own description or a variant of it, not a chain text that replaces it. */
export function showsBaseText(state: GameState, room: Room, event: EventDefinition): boolean {
  const shown = pickEventText(state, room, event);
  const chainTexts = [
    event.chainEscalatedDescription,
    event.chainEscalated2Description,
    event.chainEscalated3Description,
    event.chainBuildupDescription,
    event.chainForcedDescription,
    event.chainForced2Description,
    event.chainForced3Description,
  ];
  return !chainTexts.includes(shown);
}

function sourceMatches(source: JournalFragmentSource, trigger: JournalTrigger, state: GameState): boolean {
  if (source.kind === "omen") return trigger.kind === "omen" && trigger.omenId === source.omenId;
  if (trigger.kind !== "eventResolved" || trigger.eventId !== source.eventId) return false;
  if (source.outcome !== undefined && source.outcome !== trigger.outcome) return false;
  if (source.requiresBaseText && !trigger.baseTextShown) return false;
  return source.repeatInRun ? (state.journalEventVisits[source.eventId] ?? 0) >= 2 : true;
}

/** Queues the line's scene; `false` when it is already on screen or queued. */
function enqueue(state: GameState, journal: SlotJournal, lineId: Id, fragmentId: Id | null, showFragment = false): boolean {
  if (state.pendingJournal?.lineId === lineId || state.journalQueue.some((q) => q.lineId === lineId)) return false;
  const item = { lineId, fragmentId, ...(showFragment ? { showFragment } : {}) };
  if (!state.pendingJournal) openScene(state, journal, item);
  else state.journalQueue.push(item);
  return true;
}

/** Whoever would argue the fragment's readings notices it: the first living member, in party order, with a line on one of them. */
function noticer(fragmentIds: Id[], state: GameState): Id | null {
  const directions = fragmentIds.flatMap((id) => getJournalFragment(id)?.lineIds ?? []).flatMap((lineId) => getJournalLine(lineId)?.directions ?? []);
  const living = state.party.filter((c) => c.isAlive);
  const speaker = living.find((c) => directions.some((d) => d.personalities?.[personalityIdOf(c)] !== undefined));
  return speaker?.id ?? null;
}

/** Finds the fragments the trigger turns up (in authoring order, no RNG), each once per run, and holds them for the party to look at. */
export function grantFragments(trigger: JournalTrigger, state: GameState): Id[] {
  if (trigger.kind === "eventResolved") state.journalEventVisits[trigger.eventId] = (state.journalEventVisits[trigger.eventId] ?? 0) + 1;
  const granted = JOURNAL_FRAGMENTS.filter((f) => !state.journalFragmentsSeen.includes(f.id) && f.sources.some((s) => sourceMatches(s, trigger, state)))
    .slice(0, BALANCE.journal.maxFragmentsPerRoom)
    .map((f) => f.id);
  if (granted.length === 0) return [];
  state.journalFragmentsSeen.push(...granted);
  const fragmentIds = [...(state.pendingJournalFind?.fragmentIds ?? []), ...granted];
  state.pendingJournalFind = { fragmentIds, characterId: state.pendingJournalFind?.characterId ?? noticer(fragmentIds, state) };
  return granted;
}

/**
 * Looking copies the found fragments and queues the lines they open or reopen; each fragment's text shows with the first scene it
 * opens. Returns the fragments that opened no scene.
 */
export function lookAtFind(journal: SlotJournal, state: GameState, run: number): Id[] {
  const unshown: Id[] = [];
  for (const id of state.pendingJournalFind?.fragmentIds ?? []) {
    const fragment = getJournalFragment(id);
    if (!fragment) continue;
    if (!holdsFragment(journal, id)) journal.fragments.push({ id, run, depth: state.floor.depth });
    let shown = false;
    for (const lineId of fragment.lineIds) {
      state.journalLeftBlank = state.journalLeftBlank.filter((l) => l !== lineId);
      if (isChoosable(lineId, journal, state) && enqueue(state, journal, lineId, id, !shown)) shown = true;
    }
    if (!shown) unshown.push(id);
  }
  state.pendingJournalFind = null;
  return unshown;
}

/** Whether looking at the pending find would open a scene, which is what replaces the room's event reflection. */
export function findOpensScene(journal: SlotJournal, state: GameState): boolean {
  const ids = state.pendingJournalFind?.fragmentIds ?? [];
  const held: SlotJournal = { ...journal, fragments: [...journal.fragments, ...ids.map((id) => ({ id, run: 0, depth: 0 }))] };
  return ids.some((id) => getJournalFragment(id)?.lineIds.some((lineId) => isChoosable(lineId, held, state)));
}

/** Moving on leaves the find out of the journal; it was already counted as seen this run. */
export function passFind(state: GameState): void {
  state.pendingJournalFind = null;
}

/** The most recently copied fragment that names the line, shown with a scene the floor clear opened. */
function latestFragmentFor(lineId: Id, journal: SlotJournal): Id | null {
  for (let i = journal.fragments.length - 1; i >= 0; i--) {
    const id = journal.fragments[i]!.id;
    if (JOURNAL_FRAGMENTS.find((f) => f.id === id)?.lineIds.includes(lineId)) return id;
  }
  return null;
}

/** At a floor clear: queue every blank line that has become choosable and wasn't left blank this run, then open one scene. */
export function drainAtFloorClear(journal: SlotJournal, state: GameState): void {
  for (const line of JOURNAL_LINES) {
    if (journal.lines[line.id]?.directionId || state.journalLeftBlank.includes(line.id)) continue;
    if (isChoosable(line.id, journal, state)) enqueue(state, journal, line.id, latestFragmentFor(line.id, journal));
  }
  if (!state.pendingJournal && state.journalQueue.length > 0) openScene(state, journal, state.journalQueue.shift()!);
}

/** Strikes any written reading whose own gate no longer holds, until nothing changes. */
export function applyAutoStrikes(journal: SlotJournal, state: GameState): void {
  for (let changed = true; changed; ) {
    changed = false;
    for (const [lineId, entry] of Object.entries(journal.lines)) {
      if (!entry.directionId) continue;
      const direction = getJournalLine(lineId)?.directions.find((d) => d.id === entry.directionId);
      if (direction && !requiresMet(direction.requires, journal, state)) {
        entry.struck.push(entry.directionId);
        entry.directionId = undefined;
        changed = true;
      }
    }
  }
}

/** Applies the chosen option to the pending line and closes the scene. `false` for no scene or an out-of-range choice. */
export function resolveDeduction(optionIndex: number, journal: SlotJournal, state: GameState, run: number): boolean {
  const pending = state.pendingJournal;
  if (!pending) return false;
  const options = deductionOptions(pending.lineId, journal, state);
  const option = options[optionIndex];
  if (!option) return false;
  const offered = options.flatMap((o) => ("direction" in o ? [o.direction.id] : []));
  state.journalOffered[pending.lineId] = [...new Set([...(state.journalOffered[pending.lineId] ?? []), ...offered])];
  const entry: JournalLineState = journal.lines[pending.lineId] ?? { struck: [] };
  const writer = (direction: { id: Id }) => pending.voices?.find((v) => v.directionId === direction.id)?.classId ?? undefined;
  switch (option.kind) {
    case "write":
      Object.assign(entry, { directionId: option.direction.id, writerClassId: writer(option.direction), run });
      delete entry.split;
      break;
    case "strikeAndWrite":
      entry.struck.push(entry.directionId!);
      Object.assign(entry, { directionId: option.direction.id, writerClassId: writer(option.direction), run });
      break;
    case "strikeLeaveBlank":
      entry.struck.push(entry.directionId!);
      entry.directionId = undefined;
      state.journalLeftBlank.push(pending.lineId);
      break;
    case "leaveBlank":
      delete entry.split;
      state.journalLeftBlank.push(pending.lineId);
      break;
    case "keep":
      break;
  }
  journal.lines[pending.lineId] = entry;
  applyAutoStrikes(journal, state);
  state.pendingJournal = null;
  return true;
}

/** A wiped party's readings leave the slot's journal and lie at its death depth; its fragments stay. */
export function tearOut(journal: SlotJournal, dropped: DroppedJournal | null, party: Character[], run: number, depth: number): DroppedJournal | null {
  const lines = Object.fromEntries(Object.entries(journal.lines).filter(([, e]) => e.directionId || e.split || e.struck.length > 0));
  journal.lines = {};
  if (Object.keys(lines).length === 0) return dropped;
  const hand = { run, classIds: party.map((c) => c.classId), lines };
  return dropped ? { depth: Math.min(dropped.depth, depth), hands: [...dropped.hands, hand] } : { depth, hands: [hand] };
}

/** A run that died without reaching the dropped journal moves it up, never above `driftMinDepth`. */
export function driftDropped(dropped: DroppedJournal | null): DroppedJournal | null {
  if (!dropped) return null;
  return { ...dropped, depth: Math.max(BALANCE.journal.driftMinDepth, dropped.depth - BALANCE.journal.driftFloorsPerMissedRun) };
}

/** The bundle's readings as one hand: the newest hand wins each line, and every hand's struck readings are kept. */
export function mergedHands(dropped: DroppedJournal): Record<Id, JournalLineState> {
  const merged: Record<Id, JournalLineState> = {};
  for (const hand of [...dropped.hands].sort((a, b) => a.run - b.run)) {
    for (const [lineId, entry] of Object.entries(hand.lines)) {
      const struck = [...new Set([...(merged[lineId]?.struck ?? []), ...entry.struck])];
      merged[lineId] = entry.directionId || entry.split ? { ...entry, struck } : { ...merged[lineId], struck };
    }
  }
  return merged;
}

function takeable(lineId: Id, directionId: Id, journal: SlotJournal, state: GameState): boolean {
  const direction = getJournalLine(lineId)?.directions.find((d) => d.id === directionId);
  return !!direction && requiresMet(direction.requires, journal, state);
}

/**
 * The merge screens for a found journal, page by page: their readings on lines we left blank, then each line we read differently.
 * Past `maxMergeScreensPerFind`, blank lines take their reading and differing lines keep ours, silently.
 */
export function buildMergeSteps(merged: Record<Id, JournalLineState>, journal: SlotJournal, state: GameState): JournalMergeStep[] {
  const steps: JournalMergeStep[] = [];
  for (const page of JOURNAL_PAGES) {
    const blank: Id[] = [];
    const differing: JournalMergeStep[] = [];
    for (const line of page.lines) {
      const theirs = merged[line.id]?.directionId;
      if (!theirs) continue;
      const ours = journal.lines[line.id];
      if (ours?.directionId === theirs) continue;
      if (!takeable(line.id, theirs, journal, state)) differing.push({ kind: "cannotTake", lineId: line.id });
      else if (!ours?.directionId && !ours?.split) blank.push(line.id);
      else if (ours.directionId) differing.push({ kind: "conflict", lineId: line.id });
    }
    if (blank.length > 0) steps.push({ kind: "copyPage", pageId: page.id, lineIds: blank });
    steps.push(...differing);
  }
  for (const overflow of steps.splice(BALANCE.journal.maxMergeScreensPerFind)) {
    if (overflow.kind === "copyPage") applyMergeChoice(overflow, 0, merged, journal, state);
  }
  return [{ kind: "intro" }, ...steps];
}

/** Choice indexes: copyPage 0 copy / 1 leave out; conflict 0 keep ours / 1 take theirs / 2 keep both as a split line. */
export function applyMergeChoice(step: JournalMergeStep, choice: number, merged: Record<Id, JournalLineState>, journal: SlotJournal, state: GameState): void {
  const copy = (lineId: Id) => {
    const theirs = merged[lineId]!;
    const ours = journal.lines[lineId];
    journal.lines[lineId] = { directionId: theirs.directionId, struck: [...new Set([...(ours?.struck ?? []), ...theirs.struck])], writerClassId: theirs.writerClassId, run: theirs.run };
  };
  if (step.kind === "copyPage" && choice === 0) step.lineIds.forEach(copy);
  if (step.kind === "conflict") {
    const ours = journal.lines[step.lineId]!;
    const theirs = merged[step.lineId]!.directionId!;
    if (choice === 1) {
      const struckOurs = ours.directionId!;
      copy(step.lineId);
      journal.lines[step.lineId]!.struck.push(struckOurs);
    } else if (choice === 2) {
      journal.lines[step.lineId] = { ...ours, split: [ours.directionId!, theirs], directionId: undefined };
    }
  }
  applyAutoStrikes(journal, state);
}

/** After the last screen: their struck readings join ours on every line they touched. */
export function finishMerge(merged: Record<Id, JournalLineState>, journal: SlotJournal, state: GameState): void {
  for (const [lineId, theirs] of Object.entries(merged)) {
    const ours = journal.lines[lineId];
    if (!ours || theirs.struck.length === 0) continue;
    ours.struck = [...new Set([...ours.struck, ...theirs.struck])].filter((id) => id !== ours.directionId);
  }
  applyAutoStrikes(journal, state);
}

function holdsReading(echo: JournalEcho, journal: SlotJournal): boolean {
  return echo.echoes.some(({ lineId, directionId }) => journal.lines[lineId]?.directionId === directionId);
}

function depthReached(key: string | undefined, state: GameState): boolean {
  return key === undefined || state.floor.depth >= (BALANCE.journal as unknown as Record<string, number>)[key]!;
}

/** The first echo, in authoring order, an event visit can show: once per run, and only while the journal holds its reading. */
export function eventEcho(eventId: Id, journal: SlotJournal, state: GameState): JournalEcho | undefined {
  return JOURNAL_ECHOES.find(
    (e) => e.on.kind === "eventVisit" && e.on.eventId === eventId && depthReached(e.on.minDepth, state) && !state.journalEchoesFired.includes(e.id) && holdsReading(e, journal)
  );
}

/** An ending's echoes: one-sided lines first, then at most one mirrored line, up to `maxEndingEchoes`. */
export function endingEchoes(ending: NonNullable<GameState["gameOver"]>, journal: SlotJournal): JournalEcho[] {
  const held = JOURNAL_ECHOES.filter((e) => e.on.kind === "ending" && e.on.endings.includes(ending) && holdsReading(e, journal));
  const mirrored = (e: JournalEcho) => e.echoes.some((x) => isMirroredLine(x.lineId));
  return [...held.filter((e) => !mirrored(e)), ...held.filter(mirrored).slice(0, 1)].slice(0, BALANCE.journal.maxEndingEchoes);
}

export function recordEcho(echo: JournalEcho, journal: SlotJournal, state: GameState, run: number): void {
  if (!state.journalEchoesFired.includes(echo.id)) state.journalEchoesFired.push(echo.id);
  if (!journal.echoes.some((e) => e.id === echo.id)) journal.echoes.push({ id: echo.id, run, depth: state.floor.depth });
}
