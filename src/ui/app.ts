import { activePostBoss } from "../engine/postBoss";
import type { CliRenderer, KeyEvent, TextChunk, TextRenderable } from "@opentui/core";
import type { CombatantSnapshot, Floor, Id, LogEntry, LogSession } from "../types";
import { Game } from "../engine/game";
import { recordRunEnd } from "../engine/profile";
import { deleteSlot, saveBody, saveRun } from "../engine/save";
import { getReligion } from "../data/religions";
import { t } from "../data/strings";
import { buildAppLayout, sidebarRows, type AppLayout } from "./appLayout";
import { BattlefieldView } from "./battlefieldView";
import { CombatReveal, type ShownFight } from "./combatReveal";
import { confirmKeyLabel, confirmPrompt } from "./confirmPrompt";
import { GROUP_SEP, canOpenJournal, canOpenMap, canOpenMemory, canOpenMonsters, canOpenPartyInfo, canOpenSaveMenu, canQuicksave, composeFooter } from "./keyHints";
import { battlefieldInnerWidth, PARTY_PANEL_WIDTH, SIDE_PANEL_WIDTH } from "./layout";
import { clampPage, pageCount } from "./pagination";
import { headerContent, monsterPanelLines, partyPanelLines, partyPanelTitle } from "./panels";
import type { RevealQueue } from "./revealQueue";
import { type ScreenContext } from "./screens/context";
import * as journalScreen from "./screens/journal";
import { logLines } from "./screens/log";
import * as memoryScreen from "./screens/memory";
import * as monsterInfoScreen from "./screens/monsterInfo";
import { listOf, screenFor } from "./screens/registry";
import type { UiState } from "./state";
import { highlightKeyHints, joinLines } from "./theme";
import { nextUiState } from "./uiSync";

const ROOM_LOG_SIZE = 50;
const RUN_LOG_SIZE = 500;

/** Columns a Log line can use: the panel minus its border and the scrollbar. */
const LOG_TEXT_WIDTH = SIDE_PANEL_WIDTH - 3;

export type RunExit = "newRun" | "menu";

const isRunOverScreen = (ui: UiState) => ui.kind === "gameover" || ui.kind === "abilityBuyback";

export class App implements ScreenContext {
  game: Game;
  private ui: UiState = { kind: "room" };
  private readonly layout: AppLayout;
  private fullLogJustOpened = false;
  private fullLogBuiltFrom = -1;
  private fullLogBuiltWidth = -1;
  private renderedBattlefieldRows: TextChunk[][] | null = null;
  private mainUi: UiState | null = null;
  private narrationPassage: Game["state"]["pendingChoiceNarration"] = null;
  private narrationScroll = 0;
  private roomLog: LogEntry[] = [];
  private roomLogFloor: Floor | null = null;
  private roomLogRoomId: Id | null = null;
  private runLog: LogEntry[] = [];
  /** Bumped on every append: runLog's length stops changing once it is full. */
  private runLogVersion = 0;
  private readonly playback: CombatReveal;
  private readonly reveal: RevealQueue;
  private readonly battlefieldView: BattlefieldView;
  private lastRender = { revealing: false, focusId: null as number | null, logTailSessionId: null as number | null };
  private pendingCampOffer = false;
  private listPage = 0;
  /** The key a screen asked to have pressed again, and the screen it was pressed on. */
  private armedConfirm: { key: string; ui: UiState } | null = null;
  private confirmedKey: string | null = null;
  private onExit: ((next: RunExit) => void) | undefined;
  private exited = false;
  /** The run as last written to its slot; a key that leaves it unchanged writes nothing. */
  private savedBody: string;
  private readonly onKeypress = (key: KeyEvent) => {
    this.handleKey(key);
    this.autosave();
  };
  // A resize changes how panel text wraps, which only render() settles. OpenTUI shields keypress handlers from a throw but not resize listeners, so catch draw errors here.
  private readonly onResize = () => {
    try {
      this.render();
    } catch (error) {
      console.error("[App] Error redrawing after a resize:", error);
    }
  };

  constructor(private renderer: CliRenderer, game?: Game, options: { autoReveal?: boolean; onExit?: (next: RunExit) => void } = {}) {
    this.playback = new CombatReveal(options.autoReveal ?? true, {
      onRevealed: (entries) => this.appendLog(entries),
      onAdvance: () => this.render(),
    });
    this.reveal = this.playback.queue;
    this.battlefieldView = new BattlefieldView(this.playback);
    this.onExit = options.onExit;
    this.game = game ?? new Game();
    this.savedBody = saveBody(this.game);

    this.layout = buildAppLayout(renderer, RUN_LOG_SIZE);
    this.layout.mainBox.onMouseScroll = () => this.showMainScroll();
    this.layout.main.on("line-info-change", () => this.showMainScroll());

    renderer.keyInput.on("keypress", this.onKeypress);
    renderer.on("resize", this.onResize);
    this.syncUiToGameState();
    this.render();
  }

  get debugUiState(): UiState {
    return this.ui;
  }

  get debugGame(): Game {
    return this.game;
  }

  get debugRoomLog(): LogEntry[] {
    return this.roomLog;
  }

  get debugRunLog(): LogEntry[] {
    return this.runLog;
  }

  get debugFocus(): LogSession | null {
    return this.reveal.focus;
  }

  get debugRevealActive(): boolean {
    return this.reveal.active;
  }

  get debugDisplaySnapshot(): CombatantSnapshot[] | null {
    return this.playback.displaySnapshot;
  }

  get debugRevealHolding(): boolean {
    return this.reveal.holding;
  }

  get debugFocusDeltas(): Map<Id, number> {
    return this.playback.focusDeltas;
  }

  get debugFocusFearDeltas(): Map<Id, number> {
    return this.playback.focusFearDeltas;
  }

  get debugFearBeat(): boolean {
    return this.reveal.fearBeat;
  }

  get debugLastRender() {
    return this.lastRender;
  }

  /** True on the second press of `keyName` in a row on the same screen; the first press only asks for confirmation. */
  confirm(keyName: string): boolean {
    if (this.confirmedKey === keyName) {
      this.confirmedKey = null;
      return true;
    }
    this.armedConfirm = { key: keyName, ui: this.ui };
    this.layout.main.scrollY = 0;
    return false;
  }

  private confirmPending(): string | null {
    return this.armedConfirm && this.armedConfirm.ui === this.ui ? this.armedConfirm.key : null;
  }

  setUi(next: UiState): void {
    if (next.kind !== this.ui.kind) this.listPage = 0;
    this.ui = next;
  }

  getListPage(): number {
    return this.listPage;
  }

  setListPage(value: number): void {
    this.listPage = value;
  }

  logInfo(text: string): void {
    this.appendLog([{ text, kind: "info" }]);
  }

  syncUiToGameState(): void {
    const s = this.game.state;
    const next = nextUiState(this.game, this.ui);
    if (next === null) {
      const postBoss = activePostBoss(this.game.state);
      if (postBoss) {
        this.game.nextPostBossStage();
        if (postBoss.stage === "camp") {
          this.ui = { kind: "campPrompt" };
          return;
        }
        if (postBoss.stage === "forge") {
          this.setUi({ kind: postBoss.forgeReceipt ? "forgeResult" : "forgeTarget" });
          return;
        }
        if (postBoss.stage === "advance") {
          const depthBefore = this.game.state.floor.depth;
          this.game.advancePostBoss();
          if (this.game.state.floor.depth > depthBefore) saveRun(this.game);
          this.syncUiToGameState();
          return;
        }
      }
      this.setUi({ kind: "room" });
      return;
    }
    // Cleared once, on the first transition into either post-death screen: this re-runs throughout the buyback.
    if (isRunOverScreen(next) && !isRunOverScreen(this.ui) && s.gameOver !== "victory" && this.game.currentSaveSlot) {
      recordRunEnd(this.game.currentSaveSlot, this.game.playTimeSec());
      deleteSlot(this.game.currentSaveSlot);
      this.pushToast(t("ui.saveDeletedMsg"));
    }
    this.ui = next;
    if (next.kind === "roundResolved" && s.combat?.phase === "command" && this.game.readyToResolve()) {
      this.game.resolve();
      this.syncUiToGameState();
    }
  }

  private handleKey(key: KeyEvent): void {
    if (key.name === "c" && key.ctrl) {
      this.quit();
      return;
    }
    const pending = this.confirmPending();
    this.armedConfirm = null;
    this.confirmedKey = null;
    if (pending !== null) {
      if (key.name !== pending) {
        this.render();
        return;
      }
      this.confirmedKey = pending;
    }
    if (this.ui.kind === "fullLog") {
      if (key.name === "escape") {
        this.ui = this.ui.previous;
        this.render();
      } else if (this.layout.fullLogScroll.handleKeyPress(key)) {
        this.render();
      }
      return;
    }
    if (key.name === "q" && canOpenSaveMenu(this.ui.kind)) {
      this.ui = { kind: "saveMenu", previous: this.ui };
      this.render();
      return;
    }
    if (key.name === "s" && canQuicksave(this.ui.kind)) {
      saveRun(this.game);
      this.pushToast(t("ui.quickSavedMsg"));
      this.render();
      return;
    }
    if (key.name === "l") {
      this.ui = { kind: "fullLog", previous: this.ui };
      this.fullLogJustOpened = true;
      this.render();
      return;
    }
    if (this.reveal.active && this.ui.kind !== "choiceNarration") {
      this.playback.flush();
      return;
    }
    if (key.name === "m" && this.memoryAvailable() && canOpenMemory(this.ui.kind)) {
      this.ui = { kind: "memory", previous: this.ui, previousPage: this.listPage, pages: memoryScreen.memoryPages(this.game.memoryAbilityIds()) };
      this.listPage = 0;
      this.render();
      return;
    }
    if (key.name === "j" && this.game.hasJournalEntries() && canOpenJournal(this.ui.kind)) {
      this.ui = { kind: "journal", previous: this.ui, previousPage: this.listPage, pages: journalScreen.journalPages(this.game.journal, this.game.runNumber) };
      this.listPage = 0;
      this.render();
      return;
    }
    if (key.name === "left" || key.name === "right") {
      const list = listOf(this.ui, this.game);
      if (list !== null) {
        if (this.isPaginated()) this.listPage = clampPage(this.listPage + (key.name === "right" ? 1 : -1), list.count, list.pageSize);
        this.render();
        return;
      }
    }
    if (key.shift && (key.name === "up" || key.name === "down") && this.layout.main.maxScrollY > 0) {
      this.layout.main.scrollY += key.name === "down" ? 1 : -1;
      this.render();
      return;
    }
    // The log panel claims left/right, up/down, h/k, pageup/pagedown and home/end, so any of those a screen needs must be handled above this. `j` and `l` are taken above.
    if (this.layout.logScroll.handleKeyPress(key)) {
      this.render();
      return;
    }
    if (key.name === "escape" && this.goBack()) {
      this.render();
      return;
    }
    if (key.name === "b" && canOpenPartyInfo(this.ui.kind)) {
      this.setUi({ kind: "characterInfo", characterIndex: 0, previousUi: this.ui });
      this.render();
      return;
    }
    if (key.name === "p" && canOpenMap(this.ui.kind)) {
      this.openViewer((previous, previousPage) => ({ kind: "floorMap", previous, previousPage }));
      return;
    }
    if (key.name === "v" && canOpenMonsters(this.ui.kind) && this.monstersAvailable()) {
      const monsters = monsterInfoScreen.fightMonsters(this.game);
      this.openViewer((previous, previousPage) =>
        monsters.length > 0
          ? { kind: "monsterInfo", previous, previousPage, monsterIndex: Math.max(0, monsters.findIndex((m) => m.hp > 0)) }
          : { kind: "bestiary", previous, previousPage, viewingId: null }
      );
      return;
    }
    const digit = /^[1-9]$/.test(key.name) ? Number(key.name) : null;

    screenFor(this.ui).handleKey?.(this, this.ui, key, digit);
    this.confirmedKey = null;
    this.render();
  }

  private goBack(): boolean {
    const target = screenFor(this.ui).back?.(this.ui, this.game);
    if (!target) return false;
    if (target.page !== undefined) this.listPage = target.page;
    this.ui = target.ui;
    return true;
  }

  /** A viewer opened from another viewer replaces it, so `[Esc]` always returns to the screen the first one was opened from. */
  private openViewer(build: (previous: UiState, previousPage: number) => UiState): void {
    const from = this.ui;
    const next =
      from.kind === "floorMap" || from.kind === "monsterInfo" || from.kind === "bestiary" ? build(from.previous, from.previousPage) : build(from, this.listPage);
    this.listPage = 0;
    this.ui = next;
    this.render();
  }

  private mainInnerWidth(): number {
    return this.renderer.width - PARTY_PANEL_WIDTH - SIDE_PANEL_WIDTH - 2;
  }

  /** A fight to inspect, or a bestiary entry to read. */
  private monstersAvailable(): boolean {
    return monsterInfoScreen.fightMonsters(this.game).length > 0 || this.game.seenMonsterIds.length > 0;
  }

  /** Unlocked, and the intro that introduces it has been read. */
  private memoryAvailable(): boolean {
    return this.game.memoryUnlocked && this.game.memoryIntroShown;
  }

  /** Hands the renderer back to `main`, which starts the next run or shows the menu. */
  exitRun(next: RunExit): void {
    this.playback.stop();
    this.exited = true;
    this.renderer.keyInput.off("keypress", this.onKeypress);
    this.renderer.off("resize", this.onResize);
    this.renderer.root.remove(this.layout.root);
    this.layout.root.destroyRecursively();
    // OpenTUI drops a render request while the remove's frame settles, so the next screen mounts a tick later.
    setTimeout(() => this.onExit?.(next), 0);
  }

  /** A run that just ended is not written back: its slot was cleared. */
  private autosave(): void {
    if (this.exited || !this.game.currentSaveSlot || this.game.state.gameOver) return;
    const body = saveBody(this.game);
    if (body === this.savedBody) return;
    this.savedBody = body;
    saveRun(this.game, body);
  }

  quit(): void {
    this.playback.stop();
    this.renderer.destroy();
    process.exit(0);
  }

  reportUnusable(reason: string): void {
    if (this.game.state.combat) this.game.state.combat.log.push({ text: reason, kind: "info" });
    else this.appendLog([{ text: reason, kind: "info" }]);
  }

  pushToast(text: string): void {
    const entry: LogEntry = { text, kind: "info" };
    if (this.game.state.combat) this.game.state.combat.log.push(entry);
    else if (!this.playback.deferToast(entry)) this.appendLog([entry]);
  }


  getPendingCampOffer(): boolean {
    return this.pendingCampOffer;
  }

  setPendingCampOffer(value: boolean): void {
    this.pendingCampOffer = value;
  }

  private render(): void {
    if (this.exited) return;
    const s = this.game.state;
    this.syncRoomLog();

    const combat = s.combat;
    if (this.mainUi?.kind === "choiceNarration" && this.ui !== this.mainUi) this.narrationScroll = this.layout.main.scrollY;
    if (s.pendingChoiceNarration !== this.narrationPassage) {
      this.narrationPassage = s.pendingChoiceNarration;
      this.narrationScroll = 0;
    }
    // Runs before the header/party/monster panels so they all read the same last-revealed snapshot.
    if (!s.pendingChoiceNarration) this.playback.observe(this.game);
    const revealing = this.reveal.active && !s.pendingChoiceNarration;
    if (!revealing) this.playback.narratedCombat = null;
    const shownCombat = s.pendingChoiceNarration ? null : (this.playback.narratedCombat ?? combat);
    const focus = this.reveal.focus;
    const inFullLog = this.ui.kind === "fullLog";
    for (const box of this.layout.chrome) box.visible = !inFullLog;
    this.layout.monstersBox.visible = !inFullLog && !this.ui.kind.startsWith("forge");
    this.layout.fullLogBox.visible = inFullLog;
    if (inFullLog) {
      const fullLogWidth = this.renderer.width - 3;
      if (this.fullLogBuiltFrom !== this.runLogVersion || this.fullLogBuiltWidth !== fullLogWidth) {
        this.fullLogBuiltFrom = this.runLogVersion;
        this.fullLogBuiltWidth = fullLogWidth;
        this.layout.fullLogText.content = this.runLog.length === 0 ? t("ui.fullLogEmpty") : joinLines(logLines(this.runLog, fullLogWidth));
      }
      if (this.fullLogJustOpened) {
        this.fullLogJustOpened = false;
        this.layout.fullLogScroll.scrollTop = this.layout.fullLogScroll.scrollHeight;
      }
      this.layout.footer.content = joinLines([highlightKeyHints(composeFooter(this.renderFooter(), this.ui.kind, false))]);
      return;
    }
    const snapshots = revealing && this.playback.displaySnapshot ? new Map(this.playback.displaySnapshot.map((snap) => [snap.id, snap])) : null;
    const partySnapshot = revealing ? this.playback.displayPartySnapshot : null;
    const fight: ShownFight = { combat: shownCombat, snapshots, focus };

    this.layout.header.content = headerContent(this.game, fight, partySnapshot);
    const rows = this.battlefieldView.rows(this.game, this.ui, fight, battlefieldInnerWidth(this.renderer.width));
    if (rows !== this.renderedBattlefieldRows) {
      this.layout.battlefield.content = joinLines(rows);
      this.renderedBattlefieldRows = rows;
    }
    this.keepScrollInRange(this.layout.battlefield);

    const sidebarHeight = sidebarRows(this.renderer.height);
    this.layout.party.content = joinLines(partyPanelLines(this.game, fight, partySnapshot?.satiety ?? s.satiety, sidebarHeight));
    this.layout.partyBox.title = partyPanelTitle(this.game, fight);
    this.layout.partyBox.bottomTitle = s.boon ? t("ui.activeTempleBoon", { religion: getReligion(s.boon.religionId).name }) : undefined;
    this.layout.monsters.content = joinLines(monsterPanelLines(this.game, fight, sidebarHeight));
    this.keepScrollInRange(this.layout.party);
    this.keepScrollInRange(this.layout.monsters);
    if (revealing) {
      this.layout.main.content = t("ui.revealingCombat");
      // The reveal swallows `[b]`, so the party hint is suppressed.
      this.layout.footer.content = joinLines([highlightKeyHints(composeFooter(t("ui.footerSkipReveal"), this.ui.kind, false, false))]);
    } else {
      const pending = this.confirmPending();
      const main = screenFor(this.ui).renderMain(this.game, this.ui, this.listPage, this.mainInnerWidth());
      const confirmation = pending === null ? null : confirmPrompt(main, this.ui, this.game, pending);
      this.layout.main.content = confirmation?.content ?? main;
      this.keepScrollInRange(this.layout.main, this.ui !== this.mainUi);
      if (confirmation) {
        const rows = this.layout.main.lineInfo.lineSources;
        const first = rows.indexOf(confirmation.selectedLine);
        const last = rows.lastIndexOf(confirmation.selectedLine);
        if (first >= 0) this.layout.main.scrollY = Math.min(first, Math.max(this.layout.main.scrollY, last - this.layout.main.height + 1));
      }
      if (this.ui.kind === "choiceNarration" && this.ui !== this.mainUi) this.layout.main.scrollY = this.narrationScroll;
      this.showMainScroll();
      this.layout.footer.content = joinLines([
        highlightKeyHints(
          pending !== null
            ? t("ui.footerConfirm", { key: confirmKeyLabel(pending) }) + GROUP_SEP + t("ui.hintQuit")
            : composeFooter(this.renderFooter(), this.ui.kind, this.isPaginated(), true, this.memoryAvailable(), this.game.hasJournalEntries(), this.monstersAvailable())
        ),
      ]);
    }
    if (revealing) this.keepScrollInRange(this.layout.main, this.ui !== this.mainUi);
    this.mainUi = this.ui;
    this.renderLogContent();
    this.lastRender = { revealing, focusId: focus?.id ?? null, logTailSessionId: this.roomLog.at(-1)?.session?.id ?? null };
  }

  /** Marks the Dungeon panel's bottom border while some of its text is out of view. */
  private showMainScroll(): void {
    const { scrollY, maxScrollY } = this.layout.main;
    this.layout.mainBox.bottomTitle = scrollY < maxScrollY ? t("ui.panelMainMoreBelow") : scrollY > 0 ? t("ui.panelMainMoreAbove") : undefined;
  }

  /** Reassigning scrollY clamps it to `maxScrollY` (wrapped rows); the wheel offset otherwise outlives a longer text. */
  private keepScrollInRange(panel: TextRenderable, reset = false): void {
    panel.scrollY = reset ? 0 : panel.scrollY;
  }

  private syncRoomLog(): void {
    const s = this.game.state;
    if (s.floor !== this.roomLogFloor || s.currentRoomId !== this.roomLogRoomId) {
      this.roomLogFloor = s.floor;
      this.roomLogRoomId = s.currentRoomId;
      this.roomLog = [];
    }
  }

  private appendLog(entries: LogEntry[]): void {
    this.syncRoomLog();
    this.roomLog.push(...entries);
    this.runLog.push(...entries);
    this.runLogVersion++;
    if (this.roomLog.length > ROOM_LOG_SIZE) this.roomLog.splice(0, this.roomLog.length - ROOM_LOG_SIZE);
    if (this.runLog.length > RUN_LOG_SIZE) this.runLog.splice(0, this.runLog.length - RUN_LOG_SIZE);
  }

  private renderLogContent(): void {
    if (this.roomLog.length === 0) {
      this.layout.log.content = this.game.state.message;
      return;
    }
    this.layout.log.content = joinLines(logLines(this.roomLog, LOG_TEXT_WIDTH));
  }

  tickReveal(): void {
    this.playback.tick();
  }

  private isPaginated(): boolean {
    const list = listOf(this.ui, this.game);
    return list !== null && pageCount(list.count, list.pageSize) > 1;
  }

  private renderFooter(): string {
    return screenFor(this.ui).renderFooter(this.ui, this.game, this.listPage);
  }
}
