import { t } from "../data/strings";
import type { UiState } from "./state";

export const HINT_GAP = "   ";
export const GROUP_SEP = "   │   ";

/** `App.handleKey` reads the same lists through the `canOpen…` guards, so a hint and its key cannot drift apart. */
const PARTY_INFO_KINDS: readonly UiState["kind"][] = [
  "room",
  "rest",
  "temple",
  "pickAction",
  "pickSkill",
  "skillDetail",
  "pickForm",
  "pickCommandMinion",
  "pickCommandSkill",
  "pickItemInCombat",
  "pickTarget",
  "roundResolved",
  "combatOver",
  "pickItemOutOfCombat",
  "itemDetail",
  "artifactMenu",
  "artifactDetail",
  "roomReward",
  "campPrompt",
  "restStop",
];
const COMBAT_KINDS: readonly UiState["kind"][] = [
  "pickAction",
  "pickSkill",
  "skillDetail",
  "pickForm",
  "pickCommandMinion",
  "pickCommandSkill",
  "pickItemInCombat",
  "pickTarget",
  "roundResolved",
  "combatOver",
];
/**
 * Left off any screen whose fullest footer would no longer fit the smallest terminal: `roomReward` for both, and `room` and the
 * paged `pickItemInCombat` for `[v]` (the bestiary is one step away through the map, the fight's monsters through `[Esc]`).
 */
const MAP_KINDS: readonly UiState["kind"][] = ["room", "rest", "temple", "campPrompt", "forgeTarget", "forgePayment", "forgePreview", "forgeResult", ...COMBAT_KINDS, "monsterInfo", "bestiary"];
const MONSTER_KINDS: readonly UiState["kind"][] = ["rest", "temple", "campPrompt", ...COMBAT_KINDS.filter((k) => k !== "pickItemInCombat"), "floorMap"];

export function canOpenPartyInfo(kind: UiState["kind"]): boolean {
  return PARTY_INFO_KINDS.includes(kind);
}

export function canOpenMap(kind: UiState["kind"]): boolean {
  return MAP_KINDS.includes(kind);
}

export function canOpenMonsters(kind: UiState["kind"]): boolean {
  return MONSTER_KINDS.includes(kind);
}

const NO_SAVE_KINDS: readonly UiState["kind"][] = ["gameover", "journalLastPage", "saveMenu", "fullLog", "gatekeeper"];
const NO_QUICKSAVE_KINDS: readonly UiState["kind"][] = ["gameover", "journalLastPage", "fullLog", "gatekeeper"];
const NO_LOG_KINDS: readonly UiState["kind"][] = ["fullLog"];
/** The screens that offer neither `[m]` nor `[j]`. */
const NO_RECORD_KINDS: readonly UiState["kind"][] = ["fullLog", "gameover", "gatekeeper", "memoryIntro", "memory", "abilityStore", "abilityDetail", "abilityHero"];
/** `skillDetail`'s fullest footer has no room for `[m]` on the smallest terminal. */
const NO_MEMORY_KINDS: readonly UiState["kind"][] = [...NO_RECORD_KINDS, "skillDetail"];

export function canOpenSaveMenu(kind: UiState["kind"]): boolean {
  return !NO_SAVE_KINDS.includes(kind);
}

export function canQuicksave(kind: UiState["kind"]): boolean {
  return !NO_QUICKSAVE_KINDS.includes(kind);
}

export function canOpenMemory(kind: UiState["kind"]): boolean {
  return !NO_MEMORY_KINDS.includes(kind);
}

const NO_JOURNAL_KINDS: readonly UiState["kind"][] = [
  ...NO_RECORD_KINDS,
  "journal",
  "journalDeduction",
  "journalPickup",
  "journalLastPage",
];

export function canOpenJournal(kind: UiState["kind"]): boolean {
  return !NO_JOURNAL_KINDS.includes(kind);
}

export function joinHints(...parts: (string | null | false | undefined)[]): string {
  return parts.filter((p): p is string => typeof p === "string" && p.length > 0).join(HINT_GAP);
}

/** `allowPartyInfo` is false while the combat reveal swallows keys, which also covers `[m]`, `[p]` and `[v]`; `allowMonsters` says there is a fight or a bestiary entry to show. */
export function globalHints(
  kind: UiState["kind"],
  allowPartyInfo: boolean = true,
  allowJournal: boolean = false,
  allowMonsters: boolean = false
): string {
  return joinHints(
    allowPartyInfo && canOpenPartyInfo(kind) ? t("ui.hintParty") : null,
    allowPartyInfo && canOpenMemory(kind) ? t("ui.hintMemory") : null,
    allowJournal && canOpenJournal(kind) ? t("ui.hintJournal") : null,
    allowPartyInfo && canOpenMap(kind) ? t("ui.hintMap") : null,
    allowPartyInfo && allowMonsters && canOpenMonsters(kind) ? t("ui.hintMonsters") : null,
    NO_LOG_KINDS.includes(kind) ? null : t("ui.hintLog"),
    canOpenSaveMenu(kind) ? t("ui.hintSave") : null,
    canQuicksave(kind) ? t("ui.hintQuicksave") : null,
    t("ui.hintQuit")
  );
}

/** Paging goes before the back hint, so it is spliced in ahead of a trailing `[…] Back`/`[…] Cancel`. */
const TRAILING_BACK = /(?:^|\s{3})(\[[^\]]+\] (?:Back|Cancel))$/;

export function withPageHint(contextual: string, paginated: boolean): string {
  if (!paginated) return contextual;
  const page = t("ui.hintPage");
  const match = TRAILING_BACK.exec(contextual);
  if (!match) return joinHints(contextual, page);
  return joinHints(contextual.slice(0, match.index), page, match[1]);
}

export function digitRange(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "1" : `1-${count}`;
}

export function digitHint(key: string, count: number, fallbackKey: string = "ui.footerBackOnly"): string {
  const range = digitRange(count);
  return range === null ? t(fallbackKey) : t(key, { keys: range });
}

export function composeFooter(
  contextual: string,
  kind: UiState["kind"],
  paginated: boolean,
  allowPartyInfo: boolean = true,
  allowJournal: boolean = false,
  allowMonsters: boolean = false
): string {
  const left = withPageHint(contextual, paginated);
  const right = globalHints(kind, allowPartyInfo, allowJournal, allowMonsters);
  return left.length > 0 ? left + GROUP_SEP + right : right;
}
