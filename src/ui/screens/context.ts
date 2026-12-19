import type { Game } from "../../engine/game";
import { activePostBoss } from "../../engine/postBoss";
import type { UiState } from "../state";
import { CAMP_KIT_ITEM_ID } from "../../data/items";

export interface ScreenContext {
  game: Game;
  setUi(next: UiState): void;
  /** False on the first press of `keyName` (it asks the player to press it again), true on the second. */
  confirm(keyName: string): boolean;
  reportUnusable(reason: string): void;
  logInfo(text: string): void;
  syncUiToGameState(): void;
  pushToast(text: string): void;
  quit(): void;
  exitRun(next: "newRun" | "menu"): void;
  getPendingCampOffer(): boolean;
  setPendingCampOffer(value: boolean): void;
  getListPage(): number;
  setListPage(value: number): void;
}

export function proceedAfterVictory(ctx: ScreenContext): void {
  if (activePostBoss(ctx.game.state) || ctx.game.state.pendingArtifactDecision || ctx.game.state.pendingJournalFind || ctx.game.state.pendingJournal || ctx.game.journalNoticeView() || ctx.game.memoryIntroPending) {
    ctx.syncUiToGameState();
    return;
  }
  if (ctx.getPendingCampOffer()) {
    ctx.setPendingCampOffer(false);
    if ((ctx.game.state.inventory[CAMP_KIT_ITEM_ID] ?? 0) > 0) {
      ctx.setUi({ kind: "campPrompt" });
      return;
    }
  }
  ctx.syncUiToGameState();
}
