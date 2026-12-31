import type { KeyEvent } from "@opentui/core";
import type { Game } from "../../engine/game";
import { t } from "../../data/strings";
import { CAMP_KIT_ITEM_ID } from "../../data/items";
import { BALANCE } from "../../data/balanceConfig";
import type { UiState } from "../state";
import { activePostBoss } from "../../engine/postBoss";
import type { ScreenContext } from "./context";

export type CampUiState = Extract<UiState, { kind: "campPrompt" }>;

export function handleKey(ctx: ScreenContext, _ui: CampUiState, key: KeyEvent, digit: number | null): void {
  const skip = key.name === "return";
  if (activePostBoss(ctx.game.state)?.stage === "camp" && (digit === 1 || skip)) {
    const error = ctx.game.completePostBossCamp(digit === 1);
    if (error) ctx.reportUnusable(error.reason);
    else {
      if (digit === 1) ctx.logInfo(ctx.game.state.message);
      ctx.syncUiToGameState();
    }
    return;
  }
  if (digit === 1) {
    const err = ctx.game.camp();
    if (err) ctx.reportUnusable(err.reason);
    else ctx.logInfo(ctx.game.state.message);
  }
  if (digit === 1 || skip) ctx.syncUiToGameState();
}

export function renderMain(game: Game, _ui: CampUiState): string {
  const remaining = game.state.inventory[CAMP_KIT_ITEM_ID] ?? 0;
  return [t("ui.campOption", { i: 1, amount: BALANCE.survival.campSatietyRestore, remaining }), t("ui.campSkipOption")].join("\n");
}

export function renderFooter(_ui: CampUiState): string {
  return t("ui.footerCampPrompt");
}
