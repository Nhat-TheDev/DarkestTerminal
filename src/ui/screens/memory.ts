import type { KeyEvent } from "@opentui/core";
import type { AbilityMemory, Id } from "../../types";
import { t } from "../../data/strings";
import { abilityName, formatAbilityEffect, getAbility, getAbilityAtLevel } from "../../data/abilities";
import { BALANCE } from "../../data/balanceConfig";
import { copiesHeld, heldAbilityIds } from "../../engine/memory";
import { MAIN_TEXT_WIDTH, wrapText } from "../layout";
import { paginateByRows } from "../pagination";
import type { UiState } from "../state";
import type { ScreenContext } from "./context";

export type MemoryUiState = Extract<UiState, { kind: "memory" }>;

export const MEMORY_PAGE_SIZE = 5;
/** The Dungeon panel's inner height at the minimum terminal size, less the title and the blank line under it. */
export const MEMORY_LIST_ROWS = 11;
/** The Dungeon panel's inner width at the minimum terminal size: what the two side columns and its own border leave. */
export const MEMORY_LIST_WIDTH = MAIN_TEXT_WIDTH;
export const EFFECT_INDENT = "      ";

export function handleIntroKey(ctx: ScreenContext, key: KeyEvent): void {
  if (key.name !== "return") return;
  ctx.game.dismissMemoryIntro();
  ctx.syncUiToGameState();
}

export function renderIntro(): string {
  return t("ui.memoryIntro");
}

export function renderIntroFooter(): string {
  return t("ui.footerMemoryIntro");
}

/** One held ability as a list names it: level, rarity and spares. */
export function entryName(memory: AbilityMemory, id: Id): string {
  const { level, spares } = memory.held[id]!;
  return t("ui.memoryEntry", { name: abilityName(id, level), rarity: getAbility(id).rarity }) + (spares > 0 ? t("ui.memorySpares", { count: spares }) : "");
}

export function titleLine(memory: AbilityMemory): string {
  return t("ui.memoryTitle", { held: copiesHeld(memory), capacity: BALANCE.abilities.capacity, stardust: memory.stardust });
}

export function effectLines(id: Id, level: number): string[] {
  return wrapText(formatAbilityEffect(getAbilityAtLevel(id, level)), MEMORY_LIST_WIDTH - EFFECT_INDENT.length).map((line) => EFFECT_INDENT + line);
}

function entryLines(memory: AbilityMemory, id: Id): string[] {
  return [`  ${entryName(memory, id)}`, ...effectLines(id, memory.held[id]!.level)];
}

/** Each page's lines: at most `MEMORY_PAGE_SIZE` entries that fit `MEMORY_LIST_ROWS` rows, so long effects mean fewer per page. Empty for nothing held. */
export function memoryPages(memory: AbilityMemory): string[][] {
  const entries = heldAbilityIds(memory).map((id) => entryLines(memory, id));
  return paginateByRows(entries, (lines) => lines.length, MEMORY_PAGE_SIZE, MEMORY_LIST_ROWS).map((page) => page.flat());
}

export function renderMain(memory: AbilityMemory, ui: MemoryUiState, page: number): string {
  return [titleLine(memory), "", ...(ui.pages[page] ?? [])].join("\n");
}

export function renderFooter(): string {
  return t("ui.footerMemory");
}
