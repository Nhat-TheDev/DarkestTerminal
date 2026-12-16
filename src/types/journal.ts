import type { Id } from "./base";
import type { EventOutcomeCondition } from "./events";
import type { GameState } from "./state";

export type PersonalityCondition =
  | { kind: "ownFearAtLeast"; value: number }
  | { kind: "allyFearAtLeast"; value: number }
  | { kind: "ownHpBelow"; fraction: number }
  | { kind: "allyHpBelow"; fraction: number }
  | { kind: "partyMemberDied" }
  | { kind: "lowestFearAndFullHp" }
  | { kind: "highestFear" }
  | { kind: "coinsAtLeast"; value: number }
  | { kind: "satietyBelow"; value: number }
  | { kind: "depthAtLeast"; value: number }
  | { kind: "mostArtifacts" }
  | { kind: "wearsCursedArtifact" };

/** A virtue and the same virtue pushed too far; the bad side speaks while `badWhen` holds for that character. */
export interface Personality {
  id: Id;
  /** What this person always notices; a writing note, never shown. */
  lens: string;
  badWhen: { match: "all" | "any"; when: PersonalityCondition[] };
}

export type JournalFace = "good" | "bad";

/** One line per side, keyed by personality id. */
export type PersonalityLines = Record<Id, { good: string; bad: string }>;

/** Who says a journal line and in which face; `classId: null` is an unvoiced margin note with the default line. */
export interface JournalVoiceAssignment {
  directionId: Id | null;
  characterId: Id | null;
  classId: Id | null;
  face: JournalFace | null;
}

/** An event outcome this run, a fragment the slot's journal holds, or a reading a journal line currently holds. */
export type JournalCondition = EventOutcomeCondition | { fragmentId: Id } | { lineId: Id; directionId: Id };

export interface JournalRequires {
  when: JournalCondition[];
  match: "all" | "any";
}

export interface JournalDirection {
  id: Id;
  /** Written into the journal when chosen, and the option text. */
  label: string;
  /** The line when no living party member's personality has one here. */
  speech: string;
  personalities?: PersonalityLines;
  requires?: JournalRequires;
}

export interface JournalLine {
  id: Id;
  subject: string;
  requires?: JournalRequires;
  /** A `journal` balance key: the floor depth the line is first offered at. Never strikes a reading. */
  minDepth?: string;
  directions: JournalDirection[];
}

export interface JournalPage {
  id: Id;
  title: string;
  lines: JournalLine[];
}

export type JournalFragmentSource =
  | { kind: "eventResolved"; eventId: Id; outcome?: string; repeatInRun?: boolean; requiresBaseText?: boolean }
  | { kind: "omen"; omenId: Id };

export interface JournalFragment {
  id: Id;
  text: string;
  lineIds: Id[];
  sources: JournalFragmentSource[];
  /** Spoken when this fragment reopens a line that already holds a reading. */
  remark?: { text: string; personalities?: PersonalityLines };
}

export interface JournalEcho {
  id: Id;
  /** An event visit (with an optional `journal` balance-key depth gate), or one of the endings. */
  on: { kind: "eventVisit"; eventId: Id; minDepth?: string } | { kind: "ending"; endings: NonNullable<GameState["gameOver"]>[] };
  /** Shown only while the journal holds one of these readings. */
  echoes: { lineId: Id; directionId: Id }[];
  text: string;
}

/** One line of the slot's journal. */
export interface JournalLineState {
  directionId?: Id;
  /** Two readings kept side by side after a merge; neither counts for any condition until one is chosen. */
  split?: [Id, Id];
  struck: Id[];
  writerClassId?: Id;
  run?: number;
}

/** The slot's journal: survives permadeath; a wiped party's readings move to `DroppedJournal`. */
export interface SlotJournal {
  fragments: { id: Id; run: number; depth: number }[];
  lines: Record<Id, JournalLineState>;
  /** Echoes the slot has seen, shown under the reading they agree with. */
  echoes: { id: Id; run: number; depth: number }[];
}

/** One screen of a dropped-journal merge. */
export type JournalMergeStep =
  | { kind: "intro" }
  | { kind: "copyPage"; pageId: Id; lineIds: Id[] }
  | { kind: "conflict"; lineId: Id }
  | { kind: "cannotTake"; lineId: Id };

export interface DroppedJournal {
  depth: number;
  hands: { run: number; classIds: Id[]; lines: Record<Id, JournalLineState> }[];
}
