import type { KeyEvent, StyledText } from "@opentui/core";
import type { Id } from "../../types";
import { t } from "../../data/strings";
import { abilityName, formatAbilityEffect, getAbility, getAbilityAtLevel, MAX_ABILITY_LEVEL, nextUnlock, unlockEffects } from "../../data/abilities";
import type { Game } from "../../engine/game";
import { changeCost, changeError, heldAbilityIds, letGoError, letGoReturn, mergeCost, mergeError } from "../../engine/memory";
import { digitHint } from "../keyHints";
import { sidebarRows } from "../appLayout";
import { MIN_TERMINAL_HEIGHT, wrapText } from "../layout";
import { clampPage, paginate, paginateByRows, PAGE_SIZE } from "../pagination";
import { colorChunk, joinLines, PALETTE, plainChunk } from "../theme";
import type { UiState } from "../state";
import type { ScreenContext } from "./context";
import { EFFECT_INDENT, entryName, MEMORY_LIST_WIDTH, titleLine } from "./memory";

type AbilityStoreUiState = Extract<UiState, { kind: "abilityStore" | "abilityDetail" | "abilityHero" }>;

/** One ability's screen around its effect text: the name, two blank rows and three choices. */
const DETAIL_FRAME_ROWS = 6;
/** The prompt a second press puts above the screen, and its blank row. */
const CONFIRM_ROWS = 2;

const livingHeroes = (game: Game) => game.state.party.filter((hero) => hero.isAlive);
const carrierOf = (game: Game, id: Id) => game.state.party.find((hero) => hero.equippedAbilityId === id);

export function listCount(game: Game, ui: AbilityStoreUiState): number | null {
  if (ui.kind === "abilityStore") return heldAbilityIds(game.memory).length;
  return ui.kind === "abilityDetail" ? detailPages(game, ui.abilityId).length : null;
}

export function handleKey(ctx: ScreenContext, ui: AbilityStoreUiState, key: KeyEvent, digit: number | null): void {
  const game = ctx.game;
  if (key.name === "return") {
    if (ui.kind === "abilityHero") ctx.setUi({ kind: "abilityDetail", abilityId: ui.abilityId });
    else ctx.setUi({ kind: ui.kind === "abilityDetail" ? "abilityStore" : "restStop" });
    return;
  }
  if (digit === null) return;
  if (ui.kind === "abilityStore") {
    const id = paginate(heldAbilityIds(game.memory), ctx.getListPage()).pageItems[digit - 1];
    if (id) ctx.setUi({ kind: "abilityDetail", abilityId: id });
  } else if (ui.kind === "abilityHero") {
    const hero = livingHeroes(game)[digit - 1];
    if (!hero) return;
    const error = game.changeAbility(hero.id, ui.abilityId);
    if (error) ctx.reportUnusable(error.reason);
    else ctx.setUi({ kind: "abilityStore" });
  } else if (digit === 1) {
    const error = game.mergeAbility(ui.abilityId);
    if (error) ctx.reportUnusable(error.reason);
  } else if (digit === 2) {
    letGoOf(ctx, ui.abilityId, key.name);
  } else if (digit === 3) {
    const reason = changeError(game.memory, ui.abilityId, game.carriedAbilityIds());
    if (reason) ctx.reportUnusable(reason);
    else ctx.setUi({ kind: "abilityHero", abilityId: ui.abilityId });
  }
}

/** A spare goes on one press; the main copy, which takes the ability out of Memory, asks for a second. */
function letGoOf(ctx: ScreenContext, id: Id, keyName: string): void {
  const { memory } = ctx.game;
  const mainCopy = memory.held[id]!.spares === 0;
  const refusal = letGoError(memory, id, ctx.game.carriedAbilityIds());
  if (!refusal && mainCopy && !ctx.confirm(keyName)) return;
  const error = ctx.game.letGoAbility(id);
  if (error) ctx.reportUnusable(error.reason);
  else if (mainCopy) ctx.setUi({ kind: "abilityStore" });
}

function mergeLine(game: Game, id: Id): string {
  const { memory } = game;
  const reason = mergeError(memory, id);
  const cost = mergeCost(memory, id);
  if (!reason) return t("ui.mergeOption", { cost: cost! });
  if (cost !== null && memory.held[id]!.spares > 0) return t("ui.mergeShort", { cost, stardust: memory.stardust });
  return t("ui.mergeBlocked", { reason });
}

function letGoLine(game: Game, id: Id): string {
  const { memory } = game;
  const reason = letGoError(memory, id, game.carriedAbilityIds());
  if (reason) return t("ui.letGoBlocked", { reason });
  const stardust = letGoReturn(memory, id);
  return t(memory.held[id]!.spares > 0 ? "ui.letGoSpare" : "ui.letGoCopy", { stardust });
}

function changeLine(game: Game, id: Id): string {
  const carrier = carrierOf(game, id);
  if (carrier) return t("ui.changeCarried", { hero: carrier.name });
  const { memory } = game;
  const key = changeError(memory, id, game.carriedAbilityIds()) ? "ui.changeShort" : "ui.changeOption";
  return t(key, { cost: changeCost(memory, id), stardust: memory.stardust });
}

function effectLines(key: "ui.mergeNow" | "ui.mergeNext", id: Id, level: number): string[] {
  const [first, ...rest] = wrapText(formatAbilityEffect(getAbilityAtLevel(id, level)), MEMORY_LIST_WIDTH - EFFECT_INDENT.length);
  return [t(key, { level, effect: first! }), ...rest.map((line) => EFFECT_INDENT + line)];
}

/** The next unlock, unless the coming level is that unlock. Wrapped lines sit under the sentence, past its label. */
function unlockLines(id: Id, level: number): string[] {
  const unlock = nextUnlock(id, level);
  if (unlock === null || unlock === level + 1) return [];
  const effect = formatAbilityEffect({ ...getAbility(id), effects: unlockEffects(id, unlock) });
  const label = t("ui.mergeUnlock", { level: unlock, effect: "" });
  const indent = " ".repeat(label.length);
  const [first, ...rest] = wrapText(effect, MEMORY_LIST_WIDTH - indent.length);
  return [label + first!, ...rest.map((line) => indent + line)];
}

/**
 * What an ability does now, after a merge and at its next unlock, split into pages where it would push a
 * choice off the smallest terminal. Letting the only copy go asks twice, so its screen keeps room for the prompt.
 */
function detailPages(game: Game, id: Id): { lines: string[]; dim?: boolean }[][] {
  const { level, spares } = game.memory.held[id]!;
  const blocks = [
    { lines: effectLines("ui.mergeNow", id, level) },
    { lines: level < MAX_ABILITY_LEVEL ? effectLines("ui.mergeNext", id, level + 1) : [] },
    { lines: unlockLines(id, level), dim: true },
  ];
  const room = sidebarRows(MIN_TERMINAL_HEIGHT) - DETAIL_FRAME_ROWS - (spares > 0 ? 0 : CONFIRM_ROWS);
  const rows = blocks.reduce((sum, block) => sum + block.lines.length, 0);
  // A paged screen gives one row to the page line.
  return rows <= room ? [blocks] : paginateByRows(blocks, (block) => block.lines.length, blocks.length, room - 1);
}

function listRow(game: Game, id: Id, index: number): string {
  const carrier = carrierOf(game, id);
  const ready = mergeError(game.memory, id) ? "" : t("ui.mergeReady");
  return `  [${index + 1}] ${entryName(game.memory, id)}${carrier ? `   ${carrier.name}` : ""}${ready}`;
}

export function renderMain(game: Game, ui: AbilityStoreUiState, page: number): string | StyledText {
  const { memory } = game;
  if (ui.kind === "abilityStore") {
    const { pageItems, pages, page: displayedPage } = paginate(heldAbilityIds(memory), page);
    const lines = pageItems.map((id, index) => listRow(game, id, index));
    if (pages > 1) lines.push(t("ui.pageIndicator", { page: displayedPage + 1, pages }));
    return [titleLine(memory), "", ...lines].join("\n");
  }
  const id = ui.abilityId;
  const { level } = memory.held[id]!;
  if (ui.kind === "abilityHero") {
    const rows = livingHeroes(game).map((hero, index) => hero.equippedAbilityId
      ? t("ui.changeHeroRow", { i: index + 1, hero: hero.name, ability: abilityName(hero.equippedAbilityId, hero.equippedAbilityLevel ?? 0) })
      : t("ui.changeHeroEmptyRow", { i: index + 1, hero: hero.name }));
    return [t("ui.changeHeroTitle", { ability: abilityName(id, level), cost: changeCost(memory, id) }), ...rows].join("\n");
  }
  const pages = detailPages(game, id);
  const shown = clampPage(page, pages.length, 1);
  const options = [mergeLine(game, id), letGoLine(game, id), changeLine(game, id)];
  const plain = (lines: string[]) => lines.map((line) => [plainChunk(line)]);
  return joinLines([
    ...plain([entryName(memory, id), ""]),
    ...pages[shown]!.flatMap(({ lines, dim }) => (dim ? lines.map((line) => [colorChunk(line, PALETTE.dim)]) : plain(lines))),
    ...plain(pages.length > 1 ? [t("ui.pageIndicator", { page: shown + 1, pages: pages.length })] : []),
    ...plain(["", ...options]),
  ]);
}

export function renderFooter(game: Game, ui: AbilityStoreUiState, page: number): string {
  let count = 3;
  if (ui.kind === "abilityHero") count = livingHeroes(game).length;
  else if (ui.kind === "abilityStore") {
    const total = heldAbilityIds(game.memory).length;
    count = Math.min(PAGE_SIZE, total - clampPage(page, total) * PAGE_SIZE);
  }
  return digitHint("ui.footerRestPick", count, "ui.footerRestBack");
}
