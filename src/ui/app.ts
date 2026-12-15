import { BoxRenderable, ScrollBoxRenderable, TextRenderable, StyledText, type CliRenderer, type KeyEvent, type TextChunk } from "@opentui/core";
import { BALANCE } from "../data/balanceConfig";
import type { Character, Monster, Id, LogEntry, LogSession, CombatantSnapshot, CombatState, PartyStateSnapshot, Floor } from "../types";
import { Game } from "../engine/game";
import { COMBAT_FX } from "../data/combatFx";
import { paintCombatFx, sideCombatFxAnchors, type CombatFxAnchor } from "./combatFx";
import { getActorByRef, FIELD_SNAPSHOT_ID } from "../engine/combat";
import { fieldMineRow } from "./fieldRow";
import { partyResourceOwner } from "../engine/partyResource";
import { getArtifact } from "../data/artifacts";
import { getAbility } from "../data/abilities";
import { getClass, getSkill, getEffectiveSkill } from "../data/classes";
import { getEvent } from "../data/events";
import { getSummonArchetype } from "../data/summons";
import { getReligion } from "../data/religions";
import { getRoom } from "../engine/dungeon";
import { getFearTier, isHelpfulStatusEffect } from "../engine/resolver";
import { activeSpriteId, getForm } from "../data/forms";
import { getStatusEffect } from "../data/statusEffects";
import { isPartyExhausted, isPartyDying } from "../engine/survival";
import { expCostForLevel, MAX_LEVEL } from "../data/levelGrowth";
import { t } from "../data/strings";
import { getArchetype, getBossTelegraph } from "../data/monsters";
import { saveRun, saveBody, deleteSlot } from "../engine/save";
import { recordRunEnd } from "../engine/profile";
import {
  PALETTE,
  chip,
  plainChunk,
  colorChunk,
  boldColorChunk,
  hpColorFor,
  fearColorFor,
  joinLines,
  progressBar,
  highlightKeyHints,
} from "./theme";
import {
  spriteForClass,
  spriteForForm,
  spriteForMonster,
  spriteForSummon,
  spriteForEvent,
  renderSpriteInSlot,
  MAX_BOSS_HEIGHT,
  TOMBSTONE_SPRITE,
  torchFrameForFaith,
  TORCH_SPRITES,
  spriteHeight,
  CAMPFIRE_SPRITE,
  TREASURE_CHEST_SPRITE,
  spriteForTemple,
} from "./sprites";
import { SLOT_WIDTH, DIVIDER_WIDTH, EMPTY_ENEMY_WIDTH, UNIT_BLOCK_HEIGHT, ICON_BAND_ROWS, BATTLEFIELD_CONTENT_WIDTH, PARTY_PANEL_WIDTH, SIDE_PANEL_WIDTH, battlefieldSlotGap, battlefieldInnerWidth, centerText, monsterStyle, mergeBlocksHorizontally, torchDividerBlock } from "./layout";
import { sceneById, type UnitShadow } from "../data/backdrops";
import { backdropIdForRoomName } from "../data/roomNames";
import { paintBackdrop, paintTorchGlow, composeBattlefield, sameContent } from "./backdrop";
import { renderFloorMap } from "./floorMap";
import { RevealQueue, REVEAL_TICK_MS } from "./revealQueue";
import { unitFocus, focusedUnit, buildSideSpriteArea, blankIconBand, tierFrameHeight, hpDeltas, fearDeltas, markerReading, FOCUS_GLYPH, type BattlefieldUnit, type MarkerReading } from "./battlefieldFocus";
import { logLines } from "./screens/log";
import { type UiState, inventoryEntries, combatInventoryEntries, ownedArtifactEntries, eventUiState, ARTIFACT_ICON, ABILITY_ICON, SUMMON_ICON } from "./state";
import { PAGE_SIZE, ITEM_PAGE_SIZE, pageCount, clampPage } from "./pagination";
import { GROUP_SEP, canOpenJournal, canOpenMap, canOpenMemory, canOpenMonsters, composeFooter } from "./keyHints";
import { proceedAfterVictory, type ScreenContext } from "./screens/context";
import * as eventsScreen from "./screens/events";
import * as choiceNarrationScreen from "./screens/choiceNarration";
import * as roomScreen from "./screens/room";
import * as combatScreen from "./screens/combat";
import * as inventoryScreen from "./screens/inventory";
import * as artifactsScreen from "./screens/artifacts";
import * as artifactDecisionScreen from "./screens/artifactDecision";
import * as rewardsScreen from "./screens/rewards";
import * as campScreen from "./screens/camp";
import * as campReflectionScreen from "./screens/campReflection";
import * as floorMilestoneScreen from "./screens/floorMilestone";
import * as memoryScreen from "./screens/memory";
import * as journalScreen from "./screens/journal";
import * as endingScreen from "./screens/ending";
import * as founderDialogueScreen from "./screens/founderDialogue";
import * as gatekeeperScreen from "./screens/gatekeeper";
import * as templeScreen from "./screens/temple";
import { GATEKEEPER_EVENT_ID } from "../engine/events/gatekeeper";
import * as saveScreen from "./screens/save";
import * as gameoverScreen from "./screens/gameover";
import * as abilityBuybackScreen from "./screens/abilityBuyback";
import * as characterInfoScreen from "./screens/characterInfo";
import * as floorMapViewScreen from "./screens/floorMapView";
import * as monsterInfoScreen from "./screens/monsterInfo";
import * as runnerScreen from "./screens/runner";

const ROOM_LOG_SIZE = 50;
const RUN_LOG_SIZE = 500;

/** "eventArtifactSacrifice" reserves digit 9 on every page for the trailing "Leave" option. */
function pageSizeFor(kind: UiState["kind"]): number {
  // Memory pages are built by row budget when the screen opens, so each list "entry" is a whole page.
  if (kind === "memory" || kind === "journal") return 1;
  if (kind === "pickItemOutOfCombat" || kind === "pickItemInCombat") return ITEM_PAGE_SIZE;
  return kind === "eventArtifactSacrifice" ? PAGE_SIZE - 1 : PAGE_SIZE;
}

const FEAR_TIER_LABEL: Record<number, string> = {
  1: t("ui.fearTier1"),
  2: t("ui.fearTier2"),
  3: t("ui.fearTier3"),
  4: t("ui.fearTier4"),
};

const STAT_BAR_WIDTH = 14;
const EXP_BAR_WIDTH = 24;
const HEADER_HEIGHT = 4;
const ARENA_HEIGHT = UNIT_BLOCK_HEIGHT + 2;
const FOOTER_HEIGHT = 1;

type SidebarGroup = { core: TextChunk[][]; notes: TextChunk[][] };

function sidebarLines(groups: SidebarGroup[], height: number, separateGroups = false): TextChunk[][] {
  let spareRows = height - groups.reduce((rows, group) => rows + group.core.length, 0);
  const shownNotes = groups.map((): TextChunk[][] => []);
  const maxNotes = Math.max(0, ...groups.map(({ notes }) => notes.length));
  for (let noteIndex = 0; noteIndex < maxNotes && spareRows > 0; noteIndex++) {
    for (const [index, group] of groups.entries()) {
      const note = group.notes[noteIndex];
      if (!note) continue;
      shownNotes[index]!.push(note);
      if (--spareRows === 0) break;
    }
  }
  const gap = separateGroups && spareRows >= groups.length - 1;
  return groups.flatMap(({ core }, index) => [...(gap && index > 0 ? [[]] : []), ...core, ...shownNotes[index]!]);
}

/** Columns a Log line can use: the panel minus its border and the scrollbar. */
const LOG_TEXT_WIDTH = SIDE_PANEL_WIDTH - 3;

const FLOOR_MAP_BACKDROP_KEY = "floor-map";

export type RunExit = "newRun" | "menu";

const CONFIRM_KEY_LABELS: Record<string, string> = { return: "Enter", escape: "Esc" };

function withConfirmPrompt(main: string | StyledText, keys: string[]): { content: StyledText; selectedLine: number } {
  const chunks = typeof main === "string" ? [plainChunk(main)] : main.chunks;
  const lines: TextChunk[][] = [[]];
  for (const chunk of chunks) {
    chunk.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text) lines.at(-1)!.push({ ...chunk, text });
    });
  }
  let selectedLine = -1;
  const highlighted = lines.map((line, index) => {
    const key = /^\s*\[([^\]]+)\]/.exec(line.map(chunk => chunk.text).join(""))?.[1];
    if (!key || !keys.includes(key.toLowerCase())) return line;
    if (selectedLine < 0) selectedLine = index + 2;
    return line.map(chunk => boldColorChunk(chunk.text, PALETTE.title));
  });
  return { content: new StyledText([colorChunk(t("ui.confirmPending"), PALETTE.title), plainChunk("\n\n"), ...joinLines(highlighted).chunks]), selectedLine };
}

export class App implements ScreenContext {
  game: Game;
  private ui: UiState = { kind: "room" };
  private root: BoxRenderable;
  private header: TextRenderable;
  private battlefield: TextRenderable;
  private party: TextRenderable;
  private partyBox: BoxRenderable;
  private main: TextRenderable;
  private mainBox: BoxRenderable;
  private monsters: TextRenderable;
  private log: TextRenderable;
  private logScroll: ScrollBoxRenderable;
  private footer: TextRenderable;
  private chrome: BoxRenderable[];
  private fullLogBox: BoxRenderable;
  private fullLogText: TextRenderable;
  private fullLogScroll: ScrollBoxRenderable;
  private fullLogJustOpened = false;
  private fullLogBuiltFrom = -1;
  private fullLogBuiltWidth = -1;
  private lastLogLength = 0;
  private observedCombat: CombatState | null = null;
  /** A combat that ended before its last round was narrated; the enemy side is drawn from it until that reveal drains. */
  private narratedCombat: CombatState | null = null;
  private backdropCache: { key: string; backdrop: string[][] | null; shadow: UnitShadow | null } | null = null;
  private composedBattlefield: { backdropKey: string; content: TextChunk[][]; rows: TextChunk[][] } | null = null;
  private renderedBattlefieldRows: TextChunk[][] | null = null;
  /** The map only changes when the party moves or reaches a new floor. */
  private floorMapCache: { floor: Floor; pathLength: number; currentRoomId: Id; exitKeys: boolean; map: ReturnType<typeof renderFloorMap> } | null = null;
  /** Toasts written while a finished combat is still being narrated; they join the reveal after its lines. */
  private deferredToasts: LogEntry[] = [];
  private mainUi: UiState | null = null;
  private narrationPassage: Game["state"]["pendingChoiceNarration"] = null;
  private narrationScroll = 0;
  private roomLog: LogEntry[] = [];
  private roomLogFloor: Floor | null = null;
  private roomLogRoomId: Id | null = null;
  private runLog: LogEntry[] = [];
  /** Bumped on every append: runLog's length stops changing once it is full. */
  private runLogVersion = 0;
  private reveal = new RevealQueue();
  private focusDeltas = new Map<Id, number>();
  private focusFearDeltas = new Map<Id, number>();
  private deltasFor: LogSession | null = null;
  private autoReveal: boolean;
  private lastRender = { revealing: false, focusId: null as number | null, logTailSessionId: null as number | null };
  private revealTimer: ReturnType<typeof setTimeout> | null = null;
  private displaySnapshot: CombatantSnapshot[] | null = null;
  private displayPartySnapshot: PartyStateSnapshot | null = null;
  private pendingFloorAdvance = false;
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
    this.autoReveal = options.autoReveal ?? true;
    this.onExit = options.onExit;
    this.game = game ?? new Game();
    this.savedBody = saveBody(this.game);

    const panel = {
      border: true as const,
      backgroundColor: PALETTE.panelBg,
      borderColor: PALETTE.border,
      titleColor: PALETTE.title,
    };

    this.root = new BoxRenderable(renderer, {
      id: "root",
      width: "100%",
      height: "100%",
      flexDirection: "column",
      backgroundColor: PALETTE.bg,
    });
    renderer.root.add(this.root);

    this.header = new TextRenderable(renderer, { id: "header", content: "", fg: PALETTE.text });
    const headerBox = new BoxRenderable(renderer, {
      id: "header-box",
      ...panel,
      borderColor: PALETTE.borderAccent,
      height: HEADER_HEIGHT,
      title: t("ui.headerTitle"),
    });
    headerBox.add(this.header);
    this.root.add(headerBox);

    const arena = new BoxRenderable(renderer, { id: "arena", flexDirection: "row", height: ARENA_HEIGHT, flexShrink: 0, backgroundColor: PALETTE.bg });
    this.root.add(arena);

    const battlefieldBox = new BoxRenderable(renderer, {
      id: "battlefield-box",
      ...panel,
      flexGrow: 1,
      title: t("ui.panelBattlefield"),
    });
    this.battlefield = new TextRenderable(renderer, { id: "battlefield", content: "", fg: PALETTE.text, bg: PALETTE.panelBg });
    battlefieldBox.add(this.battlefield);
    arena.add(battlefieldBox);

    const body = new BoxRenderable(renderer, { id: "body", flexDirection: "row", flexGrow: 1, backgroundColor: PALETTE.bg });
    this.root.add(body);

    const partyBox = new BoxRenderable(renderer, { id: "party-box", ...panel, width: PARTY_PANEL_WIDTH, title: t("ui.panelParty") });
    this.partyBox = partyBox;
    this.party = new TextRenderable(renderer, { id: "party", content: "", fg: PALETTE.text, wrapMode: "none", truncate: true });
    partyBox.add(this.party);
    body.add(partyBox);

    const mainBox = new BoxRenderable(renderer, { id: "main-box", ...panel, flexGrow: 1, title: t("ui.panelMain") });
    this.mainBox = mainBox;
    mainBox.onMouseScroll = () => this.showMainScroll();
    this.main = new TextRenderable(renderer, { id: "main", content: "", fg: PALETTE.text });
    this.main.on("line-info-change", () => this.showMainScroll());
    mainBox.add(this.main);
    body.add(mainBox);

    const monstersBox = new BoxRenderable(renderer, { id: "monsters-box", ...panel, width: SIDE_PANEL_WIDTH, flexShrink: 0, title: t("ui.panelMonsters") });
    this.monsters = new TextRenderable(renderer, { id: "monsters", content: "", fg: PALETTE.text, wrapMode: "none", truncate: true });
    monstersBox.add(this.monsters);
    body.add(monstersBox);

    const logBox = new BoxRenderable(renderer, { id: "log-box", ...panel, width: SIDE_PANEL_WIDTH, flexShrink: 0, title: t("ui.panelLog") });
    this.logScroll = new ScrollBoxRenderable(renderer, {
      id: "log-scroll",
      width: "100%",
      height: "100%",
      scrollX: false,
      scrollY: true,
      stickyScroll: true,
      stickyStart: "bottom",
    });
    this.log = new TextRenderable(renderer, { id: "log", content: "", fg: PALETTE.dim });
    this.logScroll.add(this.log);
    logBox.add(this.logScroll);
    arena.add(logBox);

    this.chrome = [headerBox, arena, body];

    this.fullLogBox = new BoxRenderable(renderer, { id: "full-log-box", ...panel, flexGrow: 1, title: t("ui.panelFullLog", { count: RUN_LOG_SIZE }), visible: false });
    this.fullLogScroll = new ScrollBoxRenderable(renderer, {
      id: "full-log-scroll",
      width: "100%",
      height: "100%",
      scrollX: false,
      scrollY: true,
      stickyScroll: true,
      stickyStart: "bottom",
    });
    this.fullLogText = new TextRenderable(renderer, { id: "full-log", content: "", fg: PALETTE.dim });
    this.fullLogScroll.add(this.fullLogText);
    this.fullLogBox.add(this.fullLogScroll);
    this.root.add(this.fullLogBox);

    this.footer = new TextRenderable(renderer, { id: "footer", content: "", fg: PALETTE.dim });
    const footerBox = new BoxRenderable(renderer, { id: "footer-box", height: FOOTER_HEIGHT, backgroundColor: PALETTE.bg });
    footerBox.add(this.footer);
    this.root.add(footerBox);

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
    return this.displaySnapshot;
  }

  get debugRevealHolding(): boolean {
    return this.reveal.holding;
  }

  get debugFocusDeltas(): Map<Id, number> {
    return this.focusDeltas;
  }

  get debugFocusFearDeltas(): Map<Id, number> {
    return this.focusFearDeltas;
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
    this.main.scrollY = 0;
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

  private listCountFor(ui: UiState): number | null {
    switch (ui.kind) {
      case "pickItemOutOfCombat":
        return inventoryEntries(this.game.state.inventory).length;
      case "pickItemInCombat":
        return combatInventoryEntries(this.game.state.inventory).length;
      case "artifactMenu":
      case "eventArtifactSacrifice":
      case "eventFortuneExchangePickArtifact":
        return ownedArtifactEntries(this.game.state.party).length;
      case "runnerSell":
        return runnerScreen.sellableEntries(this.game).length;
      case "roomReward":
        return ui.viewing ? null : ui.entries.length;
      case "memory":
      case "journal":
        return ui.pages.length;
      case "bestiary":
        return ui.viewingId === null ? monsterInfoScreen.bestiaryEntries(this.game).length : null;
      default:
        return null;
    }
  }

  logInfo(text: string): void {
    this.appendLog([{ text, kind: "info" }]);
  }

  syncUiToGameState(): void {
    if (this.game.state.pendingGatekeeper) {
      this.ui = { kind: "gatekeeper" };
      return;
    }
    // Checked before a pending artifact decision from the same boss kill.
    if (this.game.state.pendingEndingCheckpoint) {
      this.ui = { kind: "endingCheckpoint" };
      return;
    }
    if (this.game.state.pendingFounderDialogue) {
      this.ui = { kind: "founderDialogue" };
      return;
    }
    if (this.game.state.pendingJournalPickup) {
      this.ui = { kind: "journalPickup" };
      return;
    }
    if (this.game.state.gameOver) {
      // Cleared once, on the first transition into either post-death screen: this re-runs throughout the buyback.
      if (this.ui.kind !== "gameover" && this.ui.kind !== "abilityBuyback" && this.game.state.gameOver !== "victory" && this.game.currentSaveSlot) {
        recordRunEnd(this.game.currentSaveSlot, this.game.playTimeSec());
        deleteSlot(this.game.currentSaveSlot);
        this.pushToast(t("ui.saveDeletedMsg"));
      }
      if (this.game.state.pendingAbilityBuyback) {
        this.ui = { kind: "abilityBuyback" };
        return;
      }
      this.ui = { kind: "gameover" };
      return;
    }
    if (this.game.state.pendingChoiceNarration) {
      this.ui = { kind: "choiceNarration" };
      return;
    }
    const combat = this.game.state.combat;
    if (!combat) {
      if (this.game.state.pendingArtifactDecision) {
        this.ui = { kind: "artifactDecision" };
        return;
      }
      const exit = this.game.state.pendingEventExit;
      const journalFirst = !exit?.withReflection && (this.game.state.pendingJournalFind || this.game.state.pendingJournal || this.game.journalNoticeView());
      if (exit && !journalFirst) {
        this.ui = { kind: "eventExit" };
        return;
      }
      const room = getRoom(this.game.state.floor, this.game.state.currentRoomId);
      const restOpen = room.type === "rest" && !room.cleared;
      if (this.game.state.pendingCampReflectionTier !== null && (!restOpen || room.rested)) {
        this.ui = { kind: "campReflection" };
        return;
      }
      if (this.game.state.pendingFloorMilestoneOmenId) {
        this.ui = { kind: "floorMilestone" };
        return;
      }
      if (this.game.state.pendingJournalFind || this.game.state.pendingJournal || this.game.journalNoticeView()) {
        this.ui = { kind: "journalDeduction" };
        return;
      }
      if (this.game.memoryIntroPending) {
        this.ui = { kind: "memoryIntro" };
        return;
      }
      if (restOpen) {
        const runner = this.game.state.restRunner;
        if (runner && !runner.noticeShown) {
          this.ui = { kind: "runnerNotice" };
        } else if (!runner || (this.ui.kind !== "runnerShop" && this.ui.kind !== "runnerSell" && this.ui.kind !== "runnerBarter")) {
          this.ui = { kind: "rest" };
        }
        return;
      }
      if (room.type === "temple" && !room.cleared) {
        this.ui = { kind: "temple" };
        return;
      }
      if (room.type === "event" && !room.cleared && room.rolledEventId) {
        this.ui = eventUiState(room.rolledEventId);
        return;
      }
      // The camp offer and floor advance are not saved, so a run reloaded after the boss kill re-arms them here.
      if (room.type === "boss" && room.cleared) {
        this.pendingCampOffer = true;
        this.pendingFloorAdvance = true;
        proceedAfterVictory(this);
        return;
      }
      this.ui = { kind: "room" };
      return;
    }
    if (combat.phase === "over") {
      this.ui = { kind: "combatOver" };
      return;
    }
    if (combat.phase === "resolution") {
      this.ui = { kind: "roundResolved" };
      return;
    }
    const next = this.game
      .livingCharactersNeedingAction()
      .find((ref) => !combat.queuedActions.some((qa) => qa.actor.id === ref.id && qa.actor.kind === ref.kind) && !combat.heldChannelIds?.includes(ref.id));
    this.ui = next ? { kind: "pickAction", actorRef: next } : { kind: "roundResolved" };
    if (!next && this.game.readyToResolve()) {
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
      } else if (this.fullLogScroll.handleKeyPress(key)) {
        this.render();
      }
      return;
    }
    if (this.ui.kind !== "gameover" && this.ui.kind !== "journalLastPage" && this.ui.kind !== "abilityBuyback" && this.ui.kind !== "saveMenu" && this.ui.kind !== "gatekeeper" && key.name === "q") {
      this.ui = { kind: "saveMenu", previous: this.ui };
      this.render();
      return;
    }
    if (this.ui.kind !== "gameover" && this.ui.kind !== "journalLastPage" && this.ui.kind !== "abilityBuyback" && this.ui.kind !== "gatekeeper" && key.name === "s") {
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
      this.flushPendingReveal();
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
      const count = this.listCountFor(this.ui);
      if (count !== null) {
        const size = pageSizeFor(this.ui.kind);
        if (pageCount(count, size) > 1) {
          this.listPage = clampPage(this.listPage + (key.name === "right" ? 1 : -1), count, size);
        }
        this.render();
        return;
      }
    }
    if (key.shift && (key.name === "up" || key.name === "down") && this.main.maxScrollY > 0) {
      this.main.scrollY += key.name === "down" ? 1 : -1;
      this.render();
      return;
    }
    // The log panel claims left/right, up/down, h/k, pageup/pagedown and home/end, so any of those a screen needs must be handled above this. `j` and `l` are taken above.
    if (this.logScroll.handleKeyPress(key)) {
      this.render();
      return;
    }
    if (key.name === "escape" && this.goBack()) {
      this.render();
      return;
    }
    if (
      key.name === "b" &&
      ["room", "rest", "temple", "pickAction", "pickSkill", "skillDetail", "pickForm", "pickCommandMinion", "pickCommandSkill", "pickItemInCombat", "pickTarget", "roundResolved", "combatOver", "pickItemOutOfCombat", "itemDetail", "artifactMenu", "artifactDetail", "roomReward", "campPrompt"].includes(this.ui.kind)
    ) {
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

    switch (this.ui.kind) {
      case "choiceNarration":
        choiceNarrationScreen.handleKey(this, key);
        break;
      case "room":
      case "rest":
        roomScreen.handleKey(this, this.ui, key, digit);
        break;
      case "temple":
        templeScreen.handleKey(this, key, digit);
        break;
      case "templeDonors":
        templeScreen.handleDonorKey(this, this.ui, key, digit);
        break;
      case "runnerNotice":
      case "runnerShop":
      case "runnerSell":
      case "runnerBarter":
        runnerScreen.handleKey(this, this.ui, key, digit);
        break;
      case "pickAction":
      case "pickSkill":
      case "skillDetail":
      case "pickForm":
      case "pickCommandMinion":
      case "pickCommandSkill":
      case "pickItemInCombat":
      case "pickTarget":
      case "roundResolved":
      case "combatOver":
        combatScreen.handleKey(this, this.ui, key, digit);
        break;
      case "roomReward":
        rewardsScreen.handleKey(this, this.ui, key, digit);
        break;
      case "campPrompt":
        campScreen.handleKey(this, this.ui, key, digit);
        break;
      case "pickItemOutOfCombat":
      case "itemDetail":
        inventoryScreen.handleKey(this, this.ui, key, digit);
        break;
      case "artifactDetail":
      case "artifactMenu":
        artifactsScreen.handleKey(this, this.ui, key, digit);
        break;
      case "artifactDecision":
      case "artifactDecisionPickCharacter":
      case "artifactDecisionPickReplace":
        artifactDecisionScreen.handleKey(this, this.ui, key, digit);
        break;
      case "saveMenu":
        saveScreen.handleKey(this, this.ui, key, digit);
        break;
      case "eventInstantReward":
      case "eventArtifactShop":
      case "eventCursedOffer":
      case "eventPairedOffer":
      case "eventHpGamble":
      case "eventHpGamblePickPayer":
      case "eventArtifactSacrifice":
      case "eventCoinGamble":
      case "eventFortuneExchange":
      case "eventFortuneExchangePickArtifact":
      case "eventCombatReward":
      case "eventExit":
        eventsScreen.handleKey(this, this.ui, key, digit);
        break;
      case "campReflection":
        campReflectionScreen.handleKey(this, this.ui, key, digit);
        break;
      case "floorMilestone":
        floorMilestoneScreen.handleKey(this, this.ui, key, digit);
        break;
      case "memoryIntro":
        memoryScreen.handleIntroKey(this, key);
        break;
      case "memory":
      case "journal":
        break;
      case "journalDeduction":
        journalScreen.handleDeductionKey(this, key, digit);
        break;
      case "journalPickup":
        journalScreen.handlePickupKey(this, key, digit);
        break;
      case "journalLastPage":
        break;
      case "characterInfo":
        characterInfoScreen.handleKey(this, this.ui, key, digit);
        break;
      case "floorMap":
        break;
      case "monsterInfo":
        monsterInfoScreen.handleKey(this, this.ui, digit);
        break;
      case "bestiary":
        monsterInfoScreen.handleBestiaryKey(this, this.ui, digit);
        break;
      case "endingCheckpoint":
        endingScreen.handleKey(this, this.ui, key, digit);
        break;
      case "founderDialogue":
        founderDialogueScreen.handleKey(this, this.ui, key, digit);
        break;
      case "gatekeeper":
        gatekeeperScreen.handleKey(this, this.ui, key, digit);
        break;
      case "abilityBuyback":
        abilityBuybackScreen.handleKey(this, this.ui, key, digit);
        break;
      case "gameover":
        gameoverScreen.handleKey(this, key);
        break;
    }
    this.confirmedKey = null;
    this.render();
  }

  private goBack(): boolean {
    switch (this.ui.kind) {
      case "templeDonors":
        this.ui = { kind: "temple" };
        return true;
      case "pickSkill":
      case "pickItemInCombat":
        this.ui = { kind: "pickAction", actorRef: this.ui.actorRef };
        return true;
      case "skillDetail":
        this.ui = { kind: "pickSkill", actorRef: this.ui.actorRef };
        return true;
      case "pickForm":
      case "pickCommandMinion":
        this.ui = { kind: "skillDetail", actorRef: this.ui.actorRef, skill: this.ui.skill };
        return true;
      case "pickCommandSkill":
        this.ui = { kind: "pickCommandMinion", actorRef: this.ui.actorRef, skill: this.ui.skill };
        return true;
      case "pickTarget": {
        const { actorRef, source } = this.ui;
        if (source.kind === "command") {
          const skill = getEffectiveSkill(getSkill(source.commandSkillId), (getActorByRef(actorRef, this.game.ctx) as Character).level);
          this.ui = { kind: "pickCommandSkill", actorRef, skill, summonId: source.order.summonId };
        } else this.ui = source.kind === "skill" ? { kind: "pickSkill", actorRef } : { kind: "pickItemInCombat", actorRef };
        return true;
      }
      case "pickItemOutOfCombat":
        this.ui = { kind: "room" };
        return true;
      case "runnerSell":
      case "runnerBarter":
        this.ui = { kind: "runnerShop" };
        return true;
      case "itemDetail":
        this.ui = this.ui.origin.kind === "combat" ? { kind: "pickItemInCombat", actorRef: this.ui.origin.actorRef } : { kind: "pickItemOutOfCombat" };
        return true;
      case "artifactMenu":
        this.ui = { kind: "room" };
        return true;
      case "artifactDetail":
        this.ui = { kind: "artifactMenu" };
        return true;
      case "artifactDecisionPickCharacter":
        this.ui = { kind: "artifactDecision" };
        return true;
      case "artifactDecisionPickReplace":
        this.ui = { kind: "artifactDecisionPickCharacter" };
        return true;
      case "saveMenu":
        this.ui = this.ui.previous;
        return true;
      case "memory":
      case "journal":
      case "floorMap":
      case "monsterInfo":
        this.listPage = this.ui.previousPage;
        this.ui = this.ui.previous;
        return true;
      case "bestiary":
        if (this.ui.viewingId !== null) this.ui = { ...this.ui, viewingId: null };
        else {
          this.listPage = this.ui.previousPage;
          this.ui = this.ui.previous;
        }
        return true;
      case "journalLastPage":
        this.ui = { kind: "gameover" };
        return true;
      case "roomReward":
        if (this.ui.viewing) {
          this.ui = { kind: "roomReward", entries: this.ui.entries, viewing: null };
          return true;
        }
        return false;
      default:
        return false;
    }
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
    if (this.revealTimer !== null) clearTimeout(this.revealTimer);
    this.exited = true;
    this.renderer.keyInput.off("keypress", this.onKeypress);
    this.renderer.off("resize", this.onResize);
    this.renderer.root.remove(this.root);
    this.root.destroyRecursively();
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
    if (this.revealTimer !== null) clearTimeout(this.revealTimer);
    this.renderer.destroy();
    process.exit(0);
  }

  reportUnusable(reason: string): void {
    if (this.game.state.combat) this.game.state.combat.log.push({ text: reason, kind: "info" });
    else this.appendLog([{ text: reason, kind: "info" }]);
  }

  pushToast(text: string): void {
    if (this.game.state.combat) this.game.state.combat.log.push({ text, kind: "info" });
    else if (this.reveal.active || (this.observedCombat !== null && this.observedCombat.log.length > this.lastLogLength)) this.deferredToasts.push({ text, kind: "info" });
    else this.appendLog([{ text, kind: "info" }]);
  }

  getPendingFloorAdvance(): boolean {
    return this.pendingFloorAdvance;
  }

  setPendingFloorAdvance(value: boolean): void {
    this.pendingFloorAdvance = value;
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
    const room = getRoom(s.floor, s.currentRoomId);
    this.syncRoomLog();

    // Runs before the header/party/monster panels so they all read the same last-revealed snapshot.
    const combat = s.combat;
    const fresh: LogEntry[] = [];
    if (this.mainUi?.kind === "choiceNarration" && this.ui !== this.mainUi) this.narrationScroll = this.main.scrollY;
    if (s.pendingChoiceNarration !== this.narrationPassage) {
      this.narrationPassage = s.pendingChoiceNarration;
      this.narrationScroll = 0;
    }
    // Not always the current combat: a party-wiping round ends the combat before this render runs.
    let revealSource = combat;
    if (!s.pendingChoiceNarration && combat !== this.observedCombat) {
      const finished = this.observedCombat;
      if (finished && finished.log.length > this.lastLogLength) {
        fresh.push(...finished.log.slice(this.lastLogLength));
        revealSource = finished;
      }
      this.observedCombat = combat;
      this.lastLogLength = 0;
      this.displaySnapshot = null;
      this.displayPartySnapshot = null;
      // A loaded save's resolved rounds were seen before saving, so they are not replayed.
      if (combat && combat.log.some((e) => e.snapshot !== undefined)) this.lastLogLength = combat.log.length;
    }
    if (!s.pendingChoiceNarration && combat && combat.log.length > this.lastLogLength) {
      fresh.push(...combat.log.slice(this.lastLogLength));
      this.lastLogLength = combat.log.length;
    }
    if (!s.pendingChoiceNarration) fresh.push(...this.deferredToasts.splice(0));
    if (fresh.length > 0) {
      // Lines queued behind a running reveal neither rewind HP/MP/coins nor add a tick.
      const wasIdle = !this.reveal.active;
      if (wasIdle) {
        const fromRound = fresh.some((e) => e.snapshot !== undefined);
        this.displaySnapshot = fromRound ? (revealSource?.roundStartSnapshot ?? null) : null;
        this.displayPartySnapshot = fromRound ? (revealSource?.roundStartPartySnapshot ?? null) : null;
        this.narratedCombat = revealSource !== combat ? revealSource : null;
      }
      const partyIds = new Set(s.party.map((character) => character.id));
      const summonSlots = new Map(this.game.ctx.summons.filter((summon) => partyIds.has(summon.ownerId)).map((summon) => [summon.id, summon.ownerId]));
      this.reveal.enqueue(fresh, summonSlots, this.displaySnapshot);
      if (wasIdle) this.startReveal();
    }
    const revealing = this.reveal.active && !s.pendingChoiceNarration;
    if (!revealing) this.narratedCombat = null;
    const shownCombat = s.pendingChoiceNarration ? null : this.narratedCombat ?? combat;
    const focus = this.reveal.focus;
    const inFullLog = this.ui.kind === "fullLog";
    for (const box of this.chrome) box.visible = !inFullLog;
    this.fullLogBox.visible = inFullLog;
    if (inFullLog) {
      const fullLogWidth = this.renderer.width - 3;
      if (this.fullLogBuiltFrom !== this.runLogVersion || this.fullLogBuiltWidth !== fullLogWidth) {
        this.fullLogBuiltFrom = this.runLogVersion;
        this.fullLogBuiltWidth = fullLogWidth;
        this.fullLogText.content = this.runLog.length === 0 ? t("ui.fullLogEmpty") : joinLines(logLines(this.runLog, fullLogWidth));
      }
      if (this.fullLogJustOpened) {
        this.fullLogJustOpened = false;
        this.fullLogScroll.scrollTop = this.fullLogScroll.scrollHeight;
      }
      this.footer.content = joinLines([highlightKeyHints(composeFooter(this.renderFooter(), this.ui.kind, false))]);
      return;
    }
    const hpOverride = revealing && this.displaySnapshot ? new Map(this.displaySnapshot.map((snap) => [snap.id, snap])) : null;
    const partyOverride = revealing ? this.displayPartySnapshot : null;

    const coins = partyOverride?.coins ?? s.coins;
    const partyExp = partyOverride?.partyExp ?? s.partyExp;
    const satiety = partyOverride?.satiety ?? s.satiety;
    const resourceOwner = shownCombat?.partyResource ? partyResourceOwner(shownCombat, this.game.ctx) : undefined;
    const resource = resourceOwner ? getClass(resourceOwner.classId).passiveSkill.partyResource : undefined;
    const resourceValue = partyOverride?.partyResource ?? shownCombat?.partyResource?.value ?? 0;
    const p0 = s.party[0];
    const level = (p0 && hpOverride?.get(p0.id)?.level) ?? p0?.level ?? 1;

    const expLine: TextChunk[] =
      level >= MAX_LEVEL
        ? [...progressBar(1, 1, EXP_BAR_WIDTH, PALETTE.title), plainChunk(" "), colorChunk(t("ui.expMaxStat"), PALETTE.title)]
        : [
            ...progressBar(partyExp - expCostForLevel(level), expCostForLevel(level + 1) - expCostForLevel(level), EXP_BAR_WIDTH, PALETTE.title),
            plainChunk(" "),
            colorChunk(t("ui.expStat", { cur: partyExp - expCostForLevel(level), need: expCostForLevel(level + 1) - expCostForLevel(level) }), PALETTE.title),
          ];
    this.header.content = joinLines([
      [
        boldColorChunk(s.pendingGatekeeper ? getEvent(GATEKEEPER_EVENT_ID).name : room.name, PALETTE.title),
        plainChunk(t("ui.headerFloor", { depth: s.floor.depth })),
        colorChunk(shownCombat ? t("ui.roundHeader", { round: shownCombat.roundNumber }) : t("ui.exploring"), PALETTE.dim),
        plainChunk("  "),
        colorChunk(t("ui.coinsStat", { coins }), PALETTE.title),
        plainChunk("  "),
        colorChunk(t("ui.satietyStat", { satiety }), PALETTE.title),
        plainChunk("  "),
        colorChunk(`${t("ui.faithLabel")} ${Math.floor(s.faith)}`, PALETTE.title),
        ...(resource ? [plainChunk("  "), colorChunk(t("ui.partyResourceStat", { name: resource.name, value: Math.floor(resourceValue), max: resource.max }), PALETTE.title)] : []),
        ...(s.runStardust > 0 ? [plainChunk("  "), colorChunk(t("ui.stardustStat", { stardust: s.runStardust }), PALETTE.title)] : []),
      ],
      expLine,
    ]);

    const battlefieldWidth = battlefieldInnerWidth(this.renderer.width);
    const { battlefieldRows, contentLeft, backdropKey, backdrop, shadow, anchors } = this.battlefieldScene(shownCombat, hpOverride, focus, battlefieldWidth);
    const composed = this.composedBattlefield;
    if (composed?.backdropKey !== backdropKey || !sameContent(composed.content, battlefieldRows)) {
      this.composedBattlefield = { backdropKey, content: battlefieldRows, rows: composeBattlefield(battlefieldRows, backdrop, battlefieldWidth, contentLeft, shadow) };
    }
    const rows = paintCombatFx(this.composedBattlefield!.rows, anchors, this.reveal.attackFrames, contentLeft, COMBAT_FX, this.reveal.supportFrames);
    if (rows !== this.renderedBattlefieldRows) {
      this.battlefield.content = joinLines(rows);
      this.renderedBattlefieldRows = rows;
    }
    this.keepScrollInRange(this.battlefield);

    const sidebarHeight = this.renderer.height - HEADER_HEIGHT - ARENA_HEIGHT - FOOTER_HEIGHT - 2;
    const partyGroups = s.party.map((c) => {
      const view = hpOverride?.get(c.id);
      return this.renderCharacterLines(
        view
          ? { ...c, hp: view.hp, maxHp: view.maxHp ?? c.maxHp, isAlive: view.isAlive, level: view.level ?? c.level, mp: view.mp ?? c.mp, maxMp: view.maxMp ?? c.maxMp, survival: { ...c.survival, fear: view.fear ?? c.survival.fear }, activeStatusEffects: view.activeStatusEffects ?? c.activeStatusEffects, form: view.form }
          : c,
        satiety
      );
    });
    this.party.content = joinLines(sidebarLines(partyGroups, sidebarHeight, true));
    const blessing = s.party.flatMap((c) => hpOverride?.get(c.id)?.activeStatusEffects ?? c.activeStatusEffects)
      .find((status) => status.statusEffectId === BALANCE.gatekeeper.blessingStatusId);
    this.partyBox.title = blessing
      ? `${t("ui.panelParty")} · ${combatScreen.statusLabel(getStatusEffect(blessing.statusEffectId), blessing)}${combatScreen.statusTurnsSuffix(blessing.turnsRemaining)}`
      : t("ui.panelParty");
    this.partyBox.bottomTitle = s.boon ? t("ui.activeTempleBoon", { religion: getReligion(s.boon.religionId).name }) : undefined;
    this.monsters.content = joinLines(this.renderMonsterLines(shownCombat, hpOverride, focus, sidebarHeight));
    this.keepScrollInRange(this.party);
    this.keepScrollInRange(this.monsters);
    if (revealing) {
      this.main.content = t("ui.revealingCombat");
      // The reveal swallows `[b]`, so the party hint is suppressed.
      this.footer.content = joinLines([highlightKeyHints(composeFooter(t("ui.footerSkipReveal"), this.ui.kind, false, false))]);
    } else {
      const pending = this.confirmPending();
      const main = this.renderMain();
      let confirmKeys = [CONFIRM_KEY_LABELS[pending ?? ""]?.toLowerCase() ?? pending ?? ""];
      if (pending === "return" && this.ui.kind === "templeDonors") {
        const selectedIds = this.ui.selectedIds;
        confirmKeys = s.party.flatMap((member, index) => selectedIds.includes(member.id) ? [String(index + 1)] : []);
      } else if (pending === "escape" && this.ui.kind === "eventCombatReward") confirmKeys = ["2"];
      else if (pending === "escape" && this.ui.kind === "eventArtifactShop") confirmKeys = [String((s.activeEvent?.offerArtifactIds.length ?? 0) + 1)];
      const confirmation = pending === null ? null : withConfirmPrompt(main, confirmKeys);
      this.main.content = confirmation?.content ?? main;
      this.keepScrollInRange(this.main, this.ui !== this.mainUi);
      if (confirmation) {
        const rows = this.main.lineInfo.lineSources;
        const first = rows.indexOf(confirmation.selectedLine);
        const last = rows.lastIndexOf(confirmation.selectedLine);
        if (first >= 0) this.main.scrollY = Math.min(first, Math.max(this.main.scrollY, last - this.main.height + 1));
      }
      if (this.ui.kind === "choiceNarration" && this.ui !== this.mainUi) this.main.scrollY = this.narrationScroll;
      this.showMainScroll();
      this.footer.content = joinLines([
        highlightKeyHints(
          pending !== null
            ? t("ui.footerConfirm", { key: CONFIRM_KEY_LABELS[pending] ?? pending }) + GROUP_SEP + t("ui.hintQuit")
            : composeFooter(this.renderFooter(), this.ui.kind, this.isPaginated(), true, this.memoryAvailable(), this.game.hasJournalEntries(), this.monstersAvailable())
        ),
      ]);
    }
    if (revealing) this.keepScrollInRange(this.main, this.ui !== this.mainUi);
    this.mainUi = this.ui;
    this.renderLogContent();
    this.lastRender = { revealing, focusId: focus?.id ?? null, logTailSessionId: this.roomLog.at(-1)?.session?.id ?? null };
  }

  /** Its hits one by one when it took several, else the net. */
  private markerFor(id: Id): MarkerReading | undefined {
    const hits = this.reveal.focusHits.get(id), step = this.reveal.hitStepFor(id);
    const net = this.focusDeltas.get(id) ?? (hits ? 0 : undefined);
    if (net === undefined) return undefined;
    return hits && step < 0 ? { amount: 0, crit: false } : markerReading(hits, net, step, this.reveal.focusHealCrits.has(id));
  }

  private partyHpAtCue(id: Id, hp: number): number {
    const net = this.focusDeltas.get(id);
    if (net === undefined || this.reveal.holding) return hp;
    const before = hp - net;
    if (!this.reveal.hasImpacted(id)) return before;
    const hits = this.reveal.focusHits.get(id);
    if (!hits || hits.reduce((sum, hit) => sum + hit.amount - (hit.overkill ?? 0), 0) !== -net) return hp;
    const step = this.reveal.hitStepFor(id);
    return hits.slice(0, step + 1).reduce((remaining, hit) => remaining - hit.amount + (hit.overkill ?? 0), before);
  }

  /** Marks the Dungeon panel's bottom border while some of its text is out of view. */
  private showMainScroll(): void {
    const { scrollY, maxScrollY } = this.main;
    this.mainBox.bottomTitle = scrollY < maxScrollY ? t("ui.panelMainMoreBelow") : scrollY > 0 ? t("ui.panelMainMoreAbove") : undefined;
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
      this.log.content = this.game.state.message;
      return;
    }
    this.log.content = joinLines(logLines(this.roomLog, LOG_TEXT_WIDTH));
  }

  private applyRevealed(entries: LogEntry[]): void {
    if (entries.length > 0) this.appendLog(entries);
    const focus = this.reveal.focus;
    if (focus !== this.deltasFor) {
      this.deltasFor = focus;
      this.focusDeltas = focus ? hpDeltas(this.displaySnapshot, this.reveal.focusSnapshot) : new Map();
      this.focusFearDeltas = focus ? fearDeltas(this.displaySnapshot, this.reveal.focusSnapshot) : new Map();
    }
    // A session's HP/status change waits for its impact; lines with no session apply theirs at once.
    if (this.reveal.holding) return;
    if (focus) {
      this.displaySnapshot = this.reveal.focusSnapshot ?? this.displaySnapshot;
      return;
    }
    for (const entry of entries) {
      if (entry.snapshot) this.displaySnapshot = entry.snapshot;
      if (entry.partySnapshot) this.displayPartySnapshot = entry.partySnapshot;
    }
  }

  /** Only for lines queued on an idle queue. */
  private startReveal(): void {
    this.applyRevealed(this.reveal.tick());
    this.scheduleRevealTick();
  }

  private scheduleRevealTick(): void {
    if (!this.autoReveal || this.revealTimer !== null || !this.reveal.active) return;
    this.revealTimer = setTimeout(() => {
      this.revealTimer = null;
      this.tickReveal();
    }, REVEAL_TICK_MS);
  }

  tickReveal(): void {
    this.applyRevealed(this.reveal.tick());
    this.scheduleRevealTick();
    this.render();
  }

  private flushPendingReveal(): void {
    if (!this.reveal.active) return;
    if (this.revealTimer !== null) {
      clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    this.applyRevealed(this.reveal.flush());
    this.render();
  }

  private renderCharacterLines(c: Character, satiety: number): SidebarGroup {
    const style = getClass(c.classId).style;
    if (!c.isAlive) {
      return { core: [[chip(style.abbr, PALETTE.dead), plainChunk(t("ui.fallenSuffix", { name: c.name }))]], notes: [] };
    }

    const line1: TextChunk[] = [chip(style.abbr, style.color), plainChunk(` ${c.name} `), colorChunk(t("ui.levelTag", { level: c.level }), PALETTE.title)];
    if (isPartyDying(satiety)) line1.push(colorChunk(t("ui.dyingTag"), PALETTE.hpLow));
    else if (isPartyExhausted(satiety)) line1.push(colorChunk(t("ui.exhaustedTag"), PALETTE.hpLow));
    const tier = getFearTier(c.survival.fear);
    const hpLine: TextChunk[] = [
      plainChunk("  "),
      colorChunk(t("ui.hpLabel"), hpColorFor(c.hp, c.maxHp)),
      plainChunk(" "),
      ...progressBar(c.hp, c.maxHp, STAT_BAR_WIDTH, hpColorFor(c.hp, c.maxHp)),
      plainChunk(" "),
      colorChunk(t("ui.statValueSuffix", { cur: c.hp, max: c.maxHp }), hpColorFor(c.hp, c.maxHp)),
    ];
    const mpLine: TextChunk[] = [
      plainChunk("  "),
      colorChunk(t("ui.mpLabel"), PALETTE.mp),
      plainChunk(" "),
      ...progressBar(c.mp, c.maxMp, STAT_BAR_WIDTH, PALETTE.mp),
      plainChunk(" "),
      colorChunk(t("ui.statValueSuffix", { cur: c.mp, max: c.maxMp }), PALETTE.mp),
    ];
    const fearLine: TextChunk[] = [plainChunk("  "), colorChunk(t("ui.fearStat", { fear: Math.floor(c.survival.fear) }), fearColorFor(tier))];
    if (tier >= 2) {
      fearLine.push(plainChunk(" "), colorChunk(`(${FEAR_TIER_LABEL[tier]})`, fearColorFor(tier)));
    }
    const hand = getClass(c.classId).dice;
    if (hand && c.dice !== undefined) fearLine.push(plainChunk("  "), colorChunk(t("ui.diceStat", { count: c.dice, max: hand.maxCount }), PALETTE.title));

    const abilityLines: TextChunk[][] = c.equippedAbilityId ? [[plainChunk("  "), colorChunk(`${ABILITY_ICON} ${getAbility(c.equippedAbilityId).name}`, PALETTE.title)]] : [];
    const artifactLines: TextChunk[][] = c.equippedArtifactIds.map((artifactId) => [plainChunk("  "), colorChunk(`${ARTIFACT_ICON} ${getArtifact(artifactId).name}`, PALETTE.title)]);
    const buffLines: TextChunk[][] = [];
    const debuffLines: TextChunk[][] = [];
    for (const eff of c.activeStatusEffects) {
      if (eff.statusEffectId === BALANCE.gatekeeper.blessingStatusId) continue;
      const def = getStatusEffect(eff.statusEffectId);
      const target = isHelpfulStatusEffect(def) ? buffLines : debuffLines;
      const color = isHelpfulStatusEffect(def) ? PALETTE.mp : PALETTE.fearPanic;
      target.push([
        plainChunk("  "),
        colorChunk(combatScreen.statusLabel(def, eff), color),
        colorChunk(combatScreen.statusTurnsSuffix(eff.turnsRemaining), color),
        ...(eff.stacks && eff.stacks > 1 ? [colorChunk(t("ui.statusStacksSuffix", { stacks: eff.stacks }), color)] : []),
      ]);
    }
    const { shape, overlay } = c.form ?? {};
    const formLines: TextChunk[][] = shape
      ? [[plainChunk("  "), colorChunk([getForm(shape.formId).name, ...(overlay ? [`${getForm(overlay.formId).name}${combatScreen.statusTurnsSuffix(overlay.turnsRemaining)}`] : [])].join(", "), PALETTE.mp)]]
      : [];
    const noteLines = [...abilityLines, ...artifactLines, ...formLines, ...buffLines, ...debuffLines];

    const summonLines: TextChunk[][] = this.game.ctx.summons
      .filter((s) => s.ownerId === c.id && s.hp > 0)
      .map((s) => [
        plainChunk("  "),
        colorChunk(`${SUMMON_ICON} ${s.name}:`, PALETTE.title),
        plainChunk(" "),
        colorChunk(t("ui.statValueSuffix", { cur: s.hp, max: s.maxHp }), hpColorFor(s.hp, s.maxHp)),
      ]);

    return { core: [line1, hpLine, mpLine, fearLine], notes: [...noteLines, ...summonLines] };
  }

  private buildUnitMeta(label: string, labelColor: string, statusText: string, statusColor: string): TextChunk[][] {
    return [
      [plainChunk(" ".repeat(SLOT_WIDTH))],
      [colorChunk(centerText(label, SLOT_WIDTH), labelColor)],
      [colorChunk(centerText(statusText, SLOT_WIDTH), statusColor)],
    ];
  }

  private buildSideBlock(units: BattlefieldUnit[], gap: number): TextChunk[][] {
    const spritePart = buildSideSpriteArea(units, SLOT_WIDTH, gap);
    const metaPart = mergeBlocksHorizontally(
      units.map((u) => this.buildUnitMeta(u.label, u.labelColor, u.statusText, u.statusColor)),
      gap
    );
    return [...spritePart, ...metaPart];
  }

  private buildEmptyEnemyBlock(message: string): TextChunk[][] {
    const blank = () => [plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))];
    const lines: TextChunk[][] = [];
    for (let i = 0; i < MAX_BOSS_HEIGHT; i++) lines.push(blank());
    lines.push(blank());
    lines.push(message ? [colorChunk(centerText(message, EMPTY_ENEMY_WIDTH), PALETTE.dim)] : blank());
    lines.push(blank());
    return [...blankIconBand(EMPTY_ENEMY_WIDTH), ...lines];
  }

  private buildCampfireBlock(): TextChunk[][] {
    const lines = renderSpriteInSlot(CAMPFIRE_SPRITE, MAX_BOSS_HEIGHT, EMPTY_ENEMY_WIDTH);
    lines.push([plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))]);
    lines.push([colorChunk(centerText(t("ui.campfireWarm"), EMPTY_ENEMY_WIDTH), PALETTE.dim)]);
    lines.push([plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))]);
    return [...blankIconBand(EMPTY_ENEMY_WIDTH), ...lines];
  }

  private buildTempleBlock(religionId: Id): TextChunk[][] {
    const lines = renderSpriteInSlot(spriteForTemple(religionId), MAX_BOSS_HEIGHT, EMPTY_ENEMY_WIDTH);
    lines.push([plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))]);
    lines.push([colorChunk(centerText(t("ui.templeLabel"), EMPTY_ENEMY_WIDTH), PALETTE.dim)]);
    lines.push([plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))]);
    return [...blankIconBand(EMPTY_ENEMY_WIDTH), ...lines];
  }

  private buildTreasureBlock(): TextChunk[][] {
    const lines = renderSpriteInSlot(TREASURE_CHEST_SPRITE, MAX_BOSS_HEIGHT, EMPTY_ENEMY_WIDTH);
    lines.push([plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))]);
    lines.push([colorChunk(centerText(t("ui.treasureChestLabel"), EMPTY_ENEMY_WIDTH), PALETTE.dim)]);
    lines.push([plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))]);
    return [...blankIconBand(EMPTY_ENEMY_WIDTH), ...lines];
  }

  private buildEventBlock(eventId: Id): TextChunk[][] {
    const sprite = spriteForEvent(eventId);
    const label = getEvent(eventId).name;
    const blank = () => [plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))];
    const lines: TextChunk[][] = sprite ? renderSpriteInSlot(sprite, MAX_BOSS_HEIGHT, EMPTY_ENEMY_WIDTH) : Array.from({ length: MAX_BOSS_HEIGHT }, blank);
    lines.push(blank());
    lines.push([colorChunk(centerText(label, EMPTY_ENEMY_WIDTH), PALETTE.dim)]);
    lines.push(blank());
    return [...blankIconBand(EMPTY_ENEMY_WIDTH), ...lines];
  }

  /** While the party picks its next room, or the `[p]` map is open, the floor map replaces the sprites, on the plain panel with no backdrop. Exit digits only show where they move the party. */
  private battlefieldScene(combat: CombatState | null, hpOverride: Map<Id, CombatantSnapshot> | null, focus: LogSession | null, width: number) {
    const s = this.game.state;
    const choosingPath = this.ui.kind === "room" && !combat && !s.pendingGatekeeper;
    if (choosingPath || this.ui.kind === "floorMap") {
      const cached = this.floorMapCache;
      const map =
        cached?.floor === s.floor && cached.pathLength === s.roomPath.length && cached.currentRoomId === s.currentRoomId && cached.exitKeys === choosingPath
          ? cached.map
          : renderFloorMap(s.floor, s.roomPath, s.currentRoomId, choosingPath);
      this.floorMapCache = { floor: s.floor, pathLength: s.roomPath.length, currentRoomId: s.currentRoomId, exitKeys: choosingPath, map };
      const topPad = Math.max(0, Math.floor((UNIT_BLOCK_HEIGHT - map.rows.length) / 2));
      return {
        battlefieldRows: [...Array.from({ length: topPad }, (): TextChunk[] => []), ...map.rows],
        contentLeft: Math.max(0, Math.floor((width - map.width) / 2)),
        backdropKey: `${FLOOR_MAP_BACKDROP_KEY}|${width}`,
        backdrop: null,
        shadow: null,
        anchors: new Map<Id, CombatFxAnchor>(),
      };
    }
    const { rows, dimmed, torchLight, anchors } = this.renderBattlefield(combat, hpOverride, focus);
    const contentLeft = Math.max(0, Math.floor((width - BATTLEFIELD_CONTENT_WIDTH) / 2));
    const room = getRoom(s.floor, s.currentRoomId);
    const sceneId = s.pendingGatekeeper ? (getEvent(GATEKEEPER_EVENT_ID).backdrop ?? null) : backdropIdForRoomName(room.name);
    const { key, backdrop, shadow } = this.backdropFor(sceneId, width, contentLeft, dimmed);
    const litBackdrop = torchLight ? paintTorchGlow(backdrop, width, {
      ...torchLight,
      x: contentLeft + torchLight.x,
      faith: s.faith,
      color: TORCH_SPRITES["full"]!.palette["Y"] ?? PALETTE.title,
      dimFactor: dimmed ? (sceneById(sceneId)?.render.dimFactor ?? 1) : 1,
    }) : backdrop;
    return { battlefieldRows: rows, contentLeft, backdropKey: `${key}|torch:${torchLight ? s.faith : "hidden"}`, backdrop: litBackdrop, shadow, anchors };
  }

  private backdropFor(sceneId: string | null, width: number, contentLeft: number, dimmed: boolean): { key: string; backdrop: string[][] | null; shadow: UnitShadow | null } {
    const key = `${sceneId}|${width}|${contentLeft}|${dimmed}`;
    if (this.backdropCache?.key !== key) {
      const scene = sceneById(sceneId);
      this.backdropCache = { key, backdrop: scene && paintBackdrop(scene, width, contentLeft, dimmed), shadow: scene?.render.unitShadow ?? null };
    }
    return this.backdropCache;
  }

  private renderBattlefield(combat: CombatState | null, hpOverride: Map<Id, CombatantSnapshot> | null, focus: LogSession | null) {
    const s = this.game.state;
    let dimmed = false;
    const impact = focus !== null && !this.reveal.holding;
    const receivingHits = this.reveal.receivingDamageIds;

    const summons = new Map(this.game.ctx.summons.map((summon) => [summon.id, summon]));
    const partyUnits = s.party.map((c) => {
      const fearChange = this.reveal.fearBeat && focus?.fearChangedIds.includes(c.id) ? (this.focusFearDeltas.get(c.id) ?? 0) : 0;
      const summon = fearChange === 0 ? summons.get(this.reveal.slotOccupant(c.id)) : undefined;
      const id = summon?.id ?? c.id;
      const view = hpOverride?.get(id);
      const slotReplay = this.reveal.hasSlotReplay(c.id);
      const shownHp = view?.hp ?? summon?.hp ?? c.hp;
      const hp = slotReplay ? this.partyHpAtCue(id, shownHp) : shownHp;
      const maxHp = view?.maxHp ?? summon?.maxHp ?? c.maxHp;
      const style = getClass(c.classId).style;
      const mark = this.markerFor(id);
      const lens = unitFocus(c.id, "party", focus, mark?.amount, slotReplay ? this.reveal.hasImpacted(id) : impact, fearChange, mark?.crit);
      const frameHeight = tierFrameHeight("party");
      if (summon) {
        return { id, ...focusedUnit({ sprite: spriteForSummon(summon.archetypeId), label: getSummonArchetype(summon.archetypeId).abbr, labelColor: style.color, statusText: `${hp}/${maxHp}`, statusColor: hpColorFor(hp, maxHp), frameHeight }, { ...lens, dim: false }) };
      }
      dimmed ||= lens.dim;
      if (!(view?.isAlive ?? c.isAlive) && !receivingHits.has(c.id)) {
        return { id, ...focusedUnit({ sprite: TOMBSTONE_SPRITE, label: style.abbr, labelColor: PALETTE.dead, statusText: t("ui.fallen"), statusColor: PALETTE.dead, frameHeight }, lens) };
      }
      // Read from the replayed snapshot so a clone spawned later in the round isn't shown early.
      const summonCount = this.game.ctx.summons.filter((m) => m.ownerId === c.id && (hpOverride ? hpOverride.get(m.id)?.isAlive === true : m.hp > 0)).length;
      const formId = activeSpriteId({ form: view ? view.form : c.form });
      const label = summonCount > 0 ? `${style.abbr} ${FOCUS_GLYPH.summon.repeat(summonCount)}` : style.abbr;
      return { id, ...focusedUnit({ sprite: formId ? spriteForForm(formId) : spriteForClass(c.classId), label, labelColor: style.color, statusText: `${hp}/${maxHp}`, statusColor: hpColorFor(hp, maxHp), frameHeight }, lens) };
    });
    const shownMonsters = combat && !s.pendingGatekeeper ? this.shownMonsters(combat, hpOverride, focus) : [];
    const enemyUnits = shownMonsters.map((m) => {
      const view = hpOverride?.get(m.id);
      const hp = view?.hp ?? m.hp;
      const style = monsterStyle(m);
      const mark = this.markerFor(m.id);
      const lens = unitFocus(m.id, "monster", focus, mark?.amount, impact, 0, mark?.crit);
      dimmed ||= lens.dim;
      const frameHeight = tierFrameHeight(m.tier);
      if (hp <= 0 && !receivingHits.has(m.id)) return focusedUnit({ sprite: TOMBSTONE_SPRITE, label: style.abbr, labelColor: PALETTE.dead, statusText: t("ui.defeated"), statusColor: PALETTE.dead, frameHeight }, lens);
      return focusedUnit({ sprite: spriteForMonster(m.archetypeId, m.tier), label: style.abbr, labelColor: style.color, statusText: `${hp}/${m.maxHp}`, statusColor: hpColorFor(hp, m.maxHp), frameHeight }, lens);
    });
    const gap = battlefieldSlotGap(partyUnits.map((u) => u.sprite), enemyUnits.map((u) => u.sprite));

    const partyBlock = this.buildSideBlock(partyUnits, gap);
    const partyWidth = Math.max(...partyBlock.map((row) => row.reduce((sum, chunk) => sum + chunk.text.length, 0)));
    const anchors = sideCombatFxAnchors(partyUnits, "party", 0, gap);

    const room = getRoom(s.floor, s.currentRoomId);
    const isRestRoom = !combat && room.type === "rest";
    const isTempleRoom = !combat && room.type === "temple" && (!room.cleared || s.pendingChoiceNarration?.source === "temple");
    const isEventRoom = !combat && room.type === "event" && !!room.rolledEventId && (!room.cleared || s.pendingChoiceNarration?.source === "event");
    const isTreasureRoom = isEventRoom && getEvent(room.rolledEventId!).kind === "instantReward";

    let enemyBlock: TextChunk[][];
    if (s.pendingGatekeeper) {
      enemyBlock = this.buildEventBlock(GATEKEEPER_EVENT_ID);
    } else if (combat) {
      if (shownMonsters.length === 0) {
        enemyBlock = this.buildEmptyEnemyBlock(t("ui.cleared"));
      } else {
        enemyBlock = this.buildSideBlock(enemyUnits, gap);
        const mineRow = ICON_BAND_ROWS + MAX_BOSS_HEIGHT;
        const enemyWidth = enemyBlock[mineRow]!.reduce((sum, chunk) => sum + chunk.text.length, 0);
        const mines = fieldMineRow(hpOverride?.get(FIELD_SNAPSHOT_ID)?.activeStatusEffects ?? combat.field ?? [], enemyWidth);
        if (mines) enemyBlock[mineRow] = mines;
        for (const [id, anchor] of sideCombatFxAnchors(enemyUnits.map((unit, i) => ({ id: shownMonsters[i]!.id, sprite: unit.sprite })), "monster", partyWidth + DIVIDER_WIDTH, gap)) anchors.set(id, anchor);
      }
    } else if (isRestRoom) {
      enemyBlock = this.buildCampfireBlock();
    } else if (isTempleRoom) {
      enemyBlock = this.buildTempleBlock(room.templeReligionId!);
    } else if (isTreasureRoom) {
      enemyBlock = this.buildTreasureBlock();
    } else if (isEventRoom) {
      enemyBlock = this.buildEventBlock(room.rolledEventId!);
    } else {
      const message = room.type !== "combat" && room.type !== "boss" ? "" : room.cleared ? t("ui.safe") : t("ui.notEncountered");
      enemyBlock = this.buildEmptyEnemyBlock(message);
    }

    const torch = s.pendingGatekeeper ? null : torchFrameForFaith(s.faith);
    const divider = torchDividerBlock(torch);
    const torchLight = torch ? {
      x: partyWidth + Math.floor(DIVIDER_WIDTH / 2),
      y: ICON_BAND_ROWS + Math.floor((UNIT_BLOCK_HEIGHT - ICON_BAND_ROWS - spriteHeight(torch)) / 2) + 3,
    } : null;

    return { rows: mergeBlocksHorizontally([partyBlock, divider, enemyBlock], 0), dimmed, torchLight, anchors };
  }

  /** The monsters a fight shows. A summoned add that has died stays as a tombstone only while the session it died in is on screen. */
  private shownMonsters(combat: CombatState, hpOverride: Map<Id, CombatantSnapshot> | null, focus: LogSession | null): Monster[] {
    const inFocus = (id: Id) => focus !== null && Object.values(focus).some((ids) => Array.isArray(ids) && ids.includes(id));
    return combat.combatants
      .filter((c) => c.ref.kind === "monster")
      .map((c) => getActorByRef(c.ref, this.game.ctx) as Monster)
      .filter((m) => m.summonerId === undefined || (hpOverride?.get(m.id)?.hp ?? m.hp) > 0 || inFocus(m.id));
  }

  private renderMonsterLines(combat: CombatState | null, hpOverride: Map<Id, CombatantSnapshot> | null, focus: LogSession | null, height: number): TextChunk[][] {
    const s = this.game.state;
    if (!combat) {
      const room = getRoom(s.floor, s.currentRoomId);
      if (room.type !== "combat" && room.type !== "boss") {
        return [[colorChunk(t("ui.noMonsters"), PALETTE.dim)]];
      }
      return [[colorChunk(room.cleared ? t("ui.roomSafe") : t("ui.notEncounteredDot"), PALETTE.dim)]];
    }
    const groups = this.shownMonsters(combat, hpOverride, focus).map((m): SidebarGroup => {
      const hp = hpOverride?.get(m.id)?.hp ?? m.hp;
      const style = monsterStyle(m);
      if (hp <= 0) {
        return { core: [[chip(style.abbr, PALETTE.dead), plainChunk(t("ui.monsterDefeatedSuffix", { name: m.name }))]], notes: [] };
      }
      const maxHp = hpOverride?.get(m.id)?.maxHp ?? m.maxHp;
      const bars = m.tier === "boss" ? getArchetype(m.archetypeId).bars : undefined;
      const barIndex = hpOverride?.get(m.id)?.barIndex ?? m.barIndex ?? 0;
      const core: TextChunk[][] = [[chip(style.abbr, style.color), plainChunk(` ${m.name}`)]];
      if (bars) core.push([plainChunk("  "), colorChunk(t("ui.monsterBarPhase", { n: barIndex + 1, total: bars.length }), PALETTE.dim)]);
      core.push([
        plainChunk("  "),
        colorChunk(t("ui.hpLabel"), hpColorFor(hp, maxHp)),
        plainChunk(" "),
        ...progressBar(hp, maxHp, STAT_BAR_WIDTH, hpColorFor(hp, maxHp)),
        plainChunk(" "),
        colorChunk(t("ui.statValueSuffix", { cur: hp, max: maxHp }), hpColorFor(hp, maxHp)),
      ]);
      const activeStatusEffects = hpOverride?.get(m.id)?.activeStatusEffects ?? m.activeStatusEffects;
      const shell = hpOverride?.get(m.id)?.shell ?? m.shell;
      if (shell) {
        core.push([
          plainChunk("  "),
          shell.state === "intact"
            ? colorChunk(shell.hitsLeft === 1 ? t("ui.shellIntactOne") : t("ui.shellIntact", { hits: shell.hitsLeft }), PALETTE.mp)
            : colorChunk(t("ui.shellBroken"), PALETTE.fearPanic),
        ]);
      }
      const telegraph = m.tier === "boss" ? getBossTelegraph(getArchetype(m.archetypeId), barIndex) : undefined;
      if (telegraph) {
        const filled = Math.min(hpOverride?.get(m.id)?.telegraphMeter ?? m.telegraphMeter ?? 0, telegraph.meterLength);
        core.push([
          plainChunk("  "),
          colorChunk(t("ui.telegraphMeterFilled").repeat(filled), PALETTE.fearPanic),
          colorChunk(t("ui.telegraphMeterEmpty").repeat(telegraph.meterLength - filled), PALETTE.dim),
        ]);
      }
      const notes = activeStatusEffects.map((eff) => {
        const def = getStatusEffect(eff.statusEffectId);
        const color = isHelpfulStatusEffect(def) ? PALETTE.mp : PALETTE.fearPanic;
        return [
          plainChunk("  "),
          colorChunk(combatScreen.statusLabel(def, eff), color),
          colorChunk(combatScreen.statusTurnsSuffix(eff.turnsRemaining), color),
          ...(eff.stacks && eff.stacks > 1 ? [colorChunk(t("ui.statusStacksSuffix", { stacks: eff.stacks }), color)] : []),
        ];
      });
      return { core, notes };
    });
    return groups.length > 0 ? sidebarLines(groups, height) : [[colorChunk(t("ui.noMoreMonsters"), PALETTE.dim)]];
  }

  private renderMain(): string | StyledText {
    switch (this.ui.kind) {
      case "fullLog":
        return "";
      case "gameover":
        return gameoverScreen.renderMain(this.game);

      case "abilityBuyback":
        return abilityBuybackScreen.renderMain(this.game);

      case "room":
      case "rest":
        return roomScreen.renderMain(this.game, this.ui);

      case "runnerNotice":
      case "runnerShop":
      case "runnerSell":
      case "runnerBarter":
        return runnerScreen.renderMain(this.game, this.ui, this.listPage);

      case "artifactMenu":
      case "artifactDetail":
        return artifactsScreen.renderMain(this.game, this.ui, this.listPage);

      case "artifactDecision":
      case "artifactDecisionPickCharacter":
      case "artifactDecisionPickReplace":
        return artifactDecisionScreen.renderMain(this.game, this.ui);

      case "pickItemOutOfCombat":
      case "itemDetail":
        return inventoryScreen.renderMain(this.game, this.ui, this.listPage);

      case "saveMenu":
        return saveScreen.renderMain();

      case "roomReward":
        return rewardsScreen.renderMain(this.game, this.ui, this.listPage);

      case "campPrompt":
        return campScreen.renderMain(this.game, this.ui);

      case "combatOver":
      case "roundResolved":
      case "pickAction":
      case "pickSkill":
      case "skillDetail":
      case "pickForm":
      case "pickCommandMinion":
      case "pickCommandSkill":
      case "pickItemInCombat":
      case "pickTarget":
        return combatScreen.renderMain(this.game, this.ui, this.listPage);

      case "eventInstantReward":
      case "eventArtifactShop":
      case "eventCursedOffer":
      case "eventPairedOffer":
      case "eventHpGamble":
      case "eventHpGamblePickPayer":
      case "eventArtifactSacrifice":
      case "eventCoinGamble":
      case "eventFortuneExchange":
      case "eventFortuneExchangePickArtifact":
      case "eventCombatReward":
      case "eventExit":
        return eventsScreen.renderMain(this.game, this.ui, this.listPage);
      case "choiceNarration":
        return choiceNarrationScreen.renderMain(this.game);

      case "campReflection":
        return campReflectionScreen.renderMain(this.game, this.ui);

      case "floorMilestone":
        return floorMilestoneScreen.renderMain(this.game, this.ui);

      case "memoryIntro":
        return memoryScreen.renderIntro();

      case "memory":
        return memoryScreen.renderMain(this.ui, this.listPage);
      case "journal":
        return journalScreen.renderMain(this.ui, this.listPage);
      case "journalDeduction":
        return journalScreen.renderDeduction(this.game);
      case "journalPickup":
        return journalScreen.renderPickup(this.game);
      case "journalLastPage":
        return journalScreen.renderLastPage(this.game);

      case "characterInfo":
        return characterInfoScreen.renderMain(this.game, this.ui);

      case "floorMap":
        return floorMapViewScreen.renderMain(this.game);
      case "monsterInfo":
        return monsterInfoScreen.renderMain(this.game, this.ui, this.mainInnerWidth());
      case "bestiary":
        return monsterInfoScreen.renderBestiary(this.game, this.ui, this.listPage, this.mainInnerWidth());

      case "endingCheckpoint":
        return endingScreen.renderMain(this.game, this.ui);

      case "founderDialogue":
        return founderDialogueScreen.renderMain(this.game, this.ui);

      case "gatekeeper":
        return gatekeeperScreen.renderMain(this.game, this.ui);

      case "temple":
        return templeScreen.renderMain(this.game);
      case "templeDonors":
        return templeScreen.renderDonors(this.game, this.ui);

      default: {
        const _exhaustive: never = this.ui;
        return _exhaustive;
      }
    }
  }

  private isPaginated(): boolean {
    const count = this.listCountFor(this.ui);
    return count !== null && pageCount(count, pageSizeFor(this.ui.kind)) > 1;
  }

  private renderFooter(): string {
    switch (this.ui.kind) {
      case "room":
      case "rest":
        return roomScreen.renderFooter(this.ui, this.game);
      case "runnerNotice":
      case "runnerShop":
      case "runnerSell":
      case "runnerBarter":
        return runnerScreen.renderFooter(this.ui, this.game, this.listPage);
      case "pickAction":
      case "pickSkill":
      case "skillDetail":
      case "pickForm":
      case "pickCommandMinion":
      case "pickCommandSkill":
      case "pickItemInCombat":
      case "pickTarget":
      case "roundResolved":
      case "combatOver":
        return combatScreen.renderFooter(this.ui, this.game, this.listPage);
      case "pickItemOutOfCombat":
      case "itemDetail":
        return inventoryScreen.renderFooter(this.ui, this.game, this.listPage);
      case "artifactMenu":
      case "artifactDetail":
        return artifactsScreen.renderFooter(this.ui, this.game, this.listPage);
      case "artifactDecision":
      case "artifactDecisionPickCharacter":
      case "artifactDecisionPickReplace":
        return artifactDecisionScreen.renderFooter(this.ui, this.game);
      case "saveMenu":
        return saveScreen.renderFooter();
      case "roomReward":
        return rewardsScreen.renderFooter(this.ui, this.listPage);
      case "campPrompt":
        return campScreen.renderFooter(this.ui);
      case "eventInstantReward":
      case "eventArtifactShop":
      case "eventCursedOffer":
      case "eventPairedOffer":
      case "eventHpGamble":
      case "eventHpGamblePickPayer":
      case "eventArtifactSacrifice":
      case "eventCoinGamble":
      case "eventFortuneExchange":
      case "eventFortuneExchangePickArtifact":
      case "eventCombatReward":
      case "eventExit":
        return eventsScreen.renderFooter(this.ui, this.game, this.listPage);
      case "choiceNarration":
        return choiceNarrationScreen.renderFooter();
      case "campReflection":
        return campReflectionScreen.renderFooter(this.game);
      case "floorMilestone":
        return floorMilestoneScreen.renderFooter(this.ui);
      case "memoryIntro":
        return memoryScreen.renderIntroFooter();
      case "memory":
        return memoryScreen.renderFooter();
      case "journal":
        return journalScreen.renderFooter();
      case "journalDeduction":
        return journalScreen.renderDeductionFooter(this.game);
      case "journalPickup":
        return journalScreen.renderPickupFooter(this.game);
      case "journalLastPage":
        return journalScreen.renderLastPageFooter();
      case "characterInfo":
        return characterInfoScreen.renderFooter(this.ui, this.game);
      case "endingCheckpoint":
        return endingScreen.renderFooter(this.ui, this.game);
      case "founderDialogue":
        return founderDialogueScreen.renderFooter(this.ui);
      case "gatekeeper":
        return gatekeeperScreen.renderFooter(this.ui, this.game);
      case "temple":
        return templeScreen.renderFooter(this.game);
      case "templeDonors":
        return templeScreen.renderDonorsFooter(this.game);
      case "abilityBuyback":
        return abilityBuybackScreen.renderFooter(this.game);
      case "gameover":
        return gameoverScreen.renderFooter(this.game);
      case "fullLog":
        return t("ui.footerBackOnly");
      case "floorMap":
        return floorMapViewScreen.renderFooter();
      case "monsterInfo":
        return monsterInfoScreen.renderFooter(this.game);
      case "bestiary":
        return monsterInfoScreen.renderBestiaryFooter(this.game, this.ui, this.listPage);
    }
  }
}
