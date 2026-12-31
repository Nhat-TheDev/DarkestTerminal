import type { KeyEvent } from "@opentui/core";
import type { Id } from "../../types";
import { t } from "../../data/strings";
import { abilityName, getAbility } from "../../data/abilities";
import { BALANCE } from "../../data/balanceConfig";
import type { Game } from "../../engine/game";
import { copiesHeld, heldAbilityIds, letGoError, letGoReturn, mergeCost, waitingMergeError, waitingReturn } from "../../engine/memory";
import { digitHint } from "../keyHints";
import { MEMORY_FULL_PAGE_SIZE, paginate } from "../pagination";
import { proceedAfterVictory, type ScreenContext } from "./context";
import { effectLines, entryName } from "./memory";

/** A letting go of a null id is of the waiting ability itself. */
type Choice = { kind: "letGo"; id: Id | null } | { kind: "merge"; id: Id };

/** The waiting ability, then what can be merged, then every held one with a copy that may go. */
function choices(game: Game): Choice[] {
  const carried = game.carriedAbilityIds();
  const held = heldAbilityIds(game.memory);
  return [
    { kind: "letGo", id: null },
    ...held.filter((id) => !waitingMergeError(game.memory, id)).map((id): Choice => ({ kind: "merge", id })),
    ...held.filter((id) => !letGoError(game.memory, id, carried)).map((id): Choice => ({ kind: "letGo", id })),
  ];
}

function waitingName(game: Game): string {
  const id = game.memory.waitingId!;
  return t("ui.memoryEntry", { name: abilityName(id, 0), rarity: getAbility(id).rarity });
}

export function listCount(game: Game): number {
  return choices(game).length;
}

export function handleKey(ctx: ScreenContext, key: KeyEvent, digit: number | null): void {
  if (digit === null) return;
  const { game } = ctx;
  const choice = paginate(choices(game), ctx.getListPage(), MEMORY_FULL_PAGE_SIZE).pageItems[digit - 1];
  if (!choice) return;
  const { id } = choice;
  // Only a merge or a spare goes on one press: anything else takes an ability, or a new one's only copy, for good.
  const { held, waitingId } = game.memory;
  const onePress = choice.kind === "merge" || (id === null ? !!held[waitingId!] : held[id]!.spares > 0);
  if (!onePress && !ctx.confirm(key.name)) return;
  const error = choice.kind === "merge" ? game.mergeForWaiting(choice.id) : game.settleWaitingAbility(choice.id);
  if (error) ctx.reportUnusable(error.reason);
  else proceedAfterVictory(ctx);
}

export function renderMain(game: Game, page: number): string {
  const { memory } = game;
  const all = choices(game);
  const { pageItems, pages, page: displayedPage } = paginate(all, page, MEMORY_FULL_PAGE_SIZE);
  const lines = pageItems.map(({ kind, id }, index) => {
    const i = index + 1;
    if (kind === "merge") return t("ui.memoryFullMergeRow", { i, entry: entryName(memory, id), level: memory.held[id]!.level + 1, cost: mergeCost(memory, id)! });
    if (id === null) return t("ui.memoryFullLetGoRow", { i, entry: waitingName(game), stardust: waitingReturn(memory) });
    return t("ui.memoryFullLetGoRow", { i, entry: entryName(memory, id), stardust: letGoReturn(memory, id) });
  });
  if (pages > 1) lines.push(t("ui.pageIndicator", { page: displayedPage + 1, pages }));
  const title = t("ui.memoryFullTitle", { held: copiesHeld(memory), capacity: BALANCE.abilities.capacity, stardust: memory.stardust });
  const effect = memory.held[memory.waitingId!] ? [] : effectLines(memory.waitingId!, 0);
  const prompt = all.some(({ kind }) => kind === "merge") ? "ui.memoryFullMergePrompt" : "ui.memoryFullPrompt";
  return [title, "", t(prompt, { entry: waitingName(game) }), ...effect, "", ...lines].join("\n");
}

export function renderFooter(game: Game, page: number): string {
  return digitHint("ui.footerMemoryFull", paginate(choices(game), page, MEMORY_FULL_PAGE_SIZE).pageItems.length);
}
