import type { KeyEvent, StyledText } from "@opentui/core";
import type { Character } from "../../types";
import type { Game } from "../../engine/game";
import { getActorByRef } from "../../engine/combat";
import { getEffectiveSkill, getSkill } from "../../data/classes";
import { t } from "../../data/strings";
import { combatInventoryEntries, inventoryEntries, ownedArtifactEntries, type UiState } from "../state";
import { ITEM_PAGE_SIZE, MEMORY_FULL_PAGE_SIZE, PAGE_SIZE } from "../pagination";
import type { ScreenContext } from "./context";
import * as abilityStore from "./abilityStore";
import * as artifactDecision from "./artifactDecision";
import * as artifacts from "./artifacts";
import * as camp from "./camp";
import * as campReflection from "./campReflection";
import * as characterInfo from "./characterInfo";
import * as choiceNarration from "./choiceNarration";
import * as combat from "./combat";
import * as ending from "./ending";
import * as events from "./events";
import * as floorMapView from "./floorMapView";
import * as floorMilestone from "./floorMilestone";
import * as founderDialogue from "./founderDialogue";
import * as forge from "./forge";
import * as gameover from "./gameover";
import * as gatekeeper from "./gatekeeper";
import * as inventory from "./inventory";
import * as journal from "./journal";
import * as memory from "./memory";
import * as memoryFull from "./memoryFull";
import * as monsterInfo from "./monsterInfo";
import * as restStop from "./restStop";
import * as rewards from "./rewards";
import * as room from "./room";
import * as runner from "./runner";
import * as save from "./save";
import * as temple from "./temple";

/** Where `[Esc]` leads. `page` is the list page to show there; without it the current page number stays. */
interface BackTarget {
  ui: UiState;
  page?: number;
}

interface Screen<U> {
  /** Left out by screens that only answer the keys `App` handles itself. */
  handleKey?(ctx: ScreenContext, ui: U, key: KeyEvent, digit: number | null): void;
  /** `width` is the Dungeon panel's inner width. */
  renderMain(game: Game, ui: U, page: number, width: number): string | StyledText;
  renderFooter(ui: U, game: Game, page: number): string;
  /** Left out, or null, when `[Esc]` is the screen's own key or does nothing. */
  back?(ui: U, game: Game): BackTarget | null;
  /** Entries of the list `←`/`→` page through; null while the screen shows no list. */
  listCount?(ui: U, game: Game): number | null;
  /** Entries per page, `PAGE_SIZE` when left out. */
  pageSize?: number;
}

type Screens = { [K in UiState["kind"]]: Screen<Extract<UiState, { kind: K }>> };

const roomScreen: Screen<room.RoomUiState> = room;
const runnerScreen: Screen<runner.RunnerUiState> = runner;
const combatScreen: Screen<combat.CombatUiState> = combat;
const inventoryScreen: Screen<inventory.InventoryUiState> = inventory;
const artifactsScreen: Screen<artifacts.ArtifactsUiState> = artifacts;
const artifactDecisionScreen: Screen<artifactDecision.ArtifactDecisionUiState> = artifactDecision;
const eventScreen: Screen<events.EventUiState> = events;

const ownedArtifactCount = (_ui: unknown, game: Game) => ownedArtifactEntries(game.state.party).length;
const toPrevious = (ui: { previous: UiState; previousPage: number }): BackTarget => ({ ui: ui.previous, page: ui.previousPage });

const forgeScreen: Screen<Parameters<typeof forge.handleKey>[1]> = {
  ...forge,
  renderFooter: (ui, game, page) => forge.renderFooter(game, ui, page),
  listCount: (ui, game) => forge.listCount(game, ui),
};
const restStopScreen: Screen<Parameters<typeof restStop.handleKey>[1]> = {
  ...restStop,
  renderFooter: (ui, game, page) => restStop.renderFooter(game, ui, page),
  listCount: (ui, game) => restStop.listCount(game, ui),
};
const abilityStoreScreen: Screen<Parameters<typeof abilityStore.handleKey>[1]> = {
  ...abilityStore,
  renderFooter: (ui, game, page) => abilityStore.renderFooter(game, ui, page),
  listCount: (ui, game) => abilityStore.listCount(game, ui),
};
/** One entry per `UiState` kind; leaving one out is a type error. */
const SCREENS: Screens = {
  forgeTarget: forgeScreen,
  forgePayment: forgeScreen,
  forgePreview: forgeScreen,
  forgeResult: forgeScreen,
  memoryFull: {
    handleKey: (ctx, _ui, key, digit) => memoryFull.handleKey(ctx, key, digit),
    renderMain: (game, _ui, page) => memoryFull.renderMain(game, page),
    renderFooter: (_ui, game, page) => memoryFull.renderFooter(game, page),
    listCount: (_ui, game) => memoryFull.listCount(game),
    pageSize: MEMORY_FULL_PAGE_SIZE,
  },
  restStop: restStopScreen,
  exchangeArtifact: restStopScreen,
  exchangeHero: restStopScreen,
  exchangeReturn: restStopScreen,
  abilityStore: abilityStoreScreen,
  abilityDetail: { ...abilityStoreScreen, pageSize: 1 },
  abilityHero: abilityStoreScreen,
  room: roomScreen,
  rest: roomScreen,
  temple: {
    handleKey: (ctx, _ui, key, digit) => temple.handleKey(ctx, key, digit),
    renderMain: (game) => temple.renderMain(game),
    renderFooter: (_ui, game) => temple.renderFooter(game),
  },
  templeDonors: {
    handleKey: temple.handleDonorKey,
    renderMain: temple.renderDonors,
    renderFooter: (_ui, game) => temple.renderDonorsFooter(game),
    back: () => ({ ui: { kind: "temple" } }),
  },

  runnerNotice: runnerScreen,
  runnerShop: runnerScreen,
  runnerSell: { ...runnerScreen, back: () => ({ ui: { kind: "runnerShop" } }), listCount: (_ui, game) => runner.sellableEntries(game).length },
  runnerBarter: { ...runnerScreen, back: () => ({ ui: { kind: "runnerShop" } }) },

  pickAction: combatScreen,
  pickSkill: { ...combatScreen, back: (ui) => ({ ui: { kind: "pickAction", actorRef: ui.actorRef } }) },
  pickItemInCombat: {
    ...combatScreen,
    back: (ui) => ({ ui: { kind: "pickAction", actorRef: ui.actorRef } }),
    listCount: (_ui, game) => combatInventoryEntries(game.state.inventory).length,
    pageSize: ITEM_PAGE_SIZE,
  },
  pickTarget: {
    ...combatScreen,
    back: ({ actorRef, source }, game) => {
      if (source.kind === "skill") return { ui: { kind: "pickSkill", actorRef } };
      if (source.kind === "item") return { ui: { kind: "pickItemInCombat", actorRef } };
      const skill = getEffectiveSkill(getSkill(source.commandSkillId), (getActorByRef(actorRef, game.ctx) as Character).level);
      return { ui: { kind: "pickCommandSkill", actorRef, skill, summonId: source.order.summonId } };
    },
  },
  skillDetail: { ...combatScreen, back: (ui) => ({ ui: { kind: "pickSkill", actorRef: ui.actorRef } }) },
  pickForm: { ...combatScreen, back: (ui) => ({ ui: { kind: "skillDetail", actorRef: ui.actorRef, skill: ui.skill } }) },
  pickCommandMinion: { ...combatScreen, back: (ui) => ({ ui: { kind: "skillDetail", actorRef: ui.actorRef, skill: ui.skill } }) },
  pickCommandSkill: { ...combatScreen, back: (ui) => ({ ui: { kind: "pickCommandMinion", actorRef: ui.actorRef, skill: ui.skill } }) },
  roundResolved: combatScreen,
  combatOver: combatScreen,

  pickItemOutOfCombat: {
    ...inventoryScreen,
    back: () => ({ ui: { kind: "room" } }),
    listCount: (_ui, game) => inventoryEntries(game.state.inventory).length,
    pageSize: ITEM_PAGE_SIZE,
  },
  itemDetail: {
    ...inventoryScreen,
    back: ({ origin }) => ({ ui: origin.kind === "combat" ? { kind: "pickItemInCombat", actorRef: origin.actorRef } : { kind: "pickItemOutOfCombat" } }),
  },
  artifactMenu: { ...artifactsScreen, back: () => ({ ui: { kind: "room" } }), listCount: ownedArtifactCount },
  artifactDetail: { ...artifactsScreen, back: () => ({ ui: { kind: "artifactMenu" } }) },
  artifactDecision: artifactDecisionScreen,
  artifactDecisionPickCharacter: { ...artifactDecisionScreen, back: () => ({ ui: { kind: "artifactDecision" } }) },
  artifactDecisionPickReplace: { ...artifactDecisionScreen, back: () => ({ ui: { kind: "artifactDecisionPickCharacter" } }) },
  roomReward: {
    handleKey: rewards.handleKey,
    renderMain: rewards.renderMain,
    renderFooter: (ui, _game, page) => rewards.renderFooter(ui, page),
    back: (ui) => (ui.viewing ? { ui: { ...ui, viewing: null } } : null),
    listCount: (ui) => (ui.viewing ? null : ui.entries.length),
  },
  campPrompt: camp,

  eventInstantReward: eventScreen,
  eventArtifactShop: eventScreen,
  eventCursedOffer: eventScreen,
  eventPairedOffer: eventScreen,
  eventHpGamble: eventScreen,
  eventHpGamblePickPayer: eventScreen,
  eventArtifactSacrifice: { ...eventScreen, listCount: ownedArtifactCount, pageSize: events.SACRIFICE_PAGE_SIZE },
  eventCoinGamble: eventScreen,
  eventFortuneExchange: eventScreen,
  eventFortuneExchangePickArtifact: { ...eventScreen, listCount: ownedArtifactCount },
  eventCombatReward: eventScreen,
  eventGuardPair: eventScreen,
  eventExit: eventScreen,
  choiceNarration: {
    handleKey: (ctx, _ui, key) => choiceNarration.handleKey(ctx, key),
    renderMain: (game) => choiceNarration.renderMain(game),
    renderFooter: () => choiceNarration.renderFooter(),
  },

  campReflection: { handleKey: campReflection.handleKey, renderMain: campReflection.renderMain, renderFooter: (_ui, game) => campReflection.renderFooter(game) },
  floorMilestone,
  founderDialogue,
  gatekeeper,
  endingCheckpoint: ending,
  gameover: {
    handleKey: (ctx, _ui, key) => gameover.handleKey(ctx, key),
    renderMain: (game) => gameover.renderMain(game),
    renderFooter: (_ui, game) => gameover.renderFooter(game),
  },

  memoryIntro: { handleKey: (ctx, _ui, key) => memory.handleIntroKey(ctx, key), renderMain: () => memory.renderIntro(), renderFooter: () => memory.renderIntroFooter() },
  // A memory or journal page is built by row budget when the screen opens, so each list "entry" is a whole page.
  memory: {
    renderMain: (game, ui, page) => memory.renderMain(game.memory, ui, page),
    renderFooter: () => memory.renderFooter(),
    back: toPrevious,
    listCount: (ui) => ui.pages.length,
    pageSize: 1,
  },
  journal: {
    renderMain: (_game, ui, page) => journal.renderMain(ui, page),
    renderFooter: () => journal.renderFooter(),
    back: toPrevious,
    listCount: (ui) => ui.pages.length,
    pageSize: 1,
  },
  journalDeduction: {
    handleKey: (ctx, _ui, key, digit) => journal.handleDeductionKey(ctx, key, digit),
    renderMain: (game) => journal.renderDeduction(game),
    renderFooter: (_ui, game) => journal.renderDeductionFooter(game),
  },
  journalPickup: {
    handleKey: (ctx, _ui, key, digit) => journal.handlePickupKey(ctx, key, digit),
    renderMain: (game) => journal.renderPickup(game),
    renderFooter: (_ui, game) => journal.renderPickupFooter(game),
  },
  journalLastPage: {
    renderMain: (game) => journal.renderLastPage(game),
    renderFooter: () => journal.renderLastPageFooter(),
    back: () => ({ ui: { kind: "gameover" } }),
  },

  characterInfo,
  floorMap: { renderMain: (game) => floorMapView.renderMain(game), renderFooter: () => floorMapView.renderFooter(), back: toPrevious },
  monsterInfo: {
    handleKey: (ctx, ui, _key, digit) => monsterInfo.handleKey(ctx, ui, digit),
    renderMain: (game, ui, _page, width) => monsterInfo.renderMain(game, ui, width),
    renderFooter: (_ui, game) => monsterInfo.renderFooter(game),
    back: toPrevious,
  },
  bestiary: {
    handleKey: (ctx, ui, _key, digit) => monsterInfo.handleBestiaryKey(ctx, ui, digit),
    renderMain: monsterInfo.renderBestiary,
    renderFooter: (ui, game, page) => monsterInfo.renderBestiaryFooter(game, ui, page),
    back: (ui) => (ui.viewingId !== null ? { ui: { ...ui, viewingId: null } } : toPrevious(ui)),
    listCount: (ui, game) => (ui.viewingId === null ? monsterInfo.bestiaryEntries(game).length : null),
  },
  saveMenu: {
    handleKey: save.handleKey,
    renderMain: () => save.renderMain(),
    renderFooter: () => save.renderFooter(),
    back: (ui) => ({ ui: ui.previous }),
  },
  // `App` draws the full log in its own panel and handles its keys.
  fullLog: { renderMain: () => "", renderFooter: () => t("ui.footerBackOnly") },
};

export function screenFor(ui: UiState): Screen<UiState> {
  return SCREENS[ui.kind] as Screen<UiState>;
}

/** The paged list on screen, or null when `←`/`→` have nothing to turn. */
export function listOf(ui: UiState, game: Game): { count: number; pageSize: number } | null {
  const screen = screenFor(ui);
  const count = screen.listCount?.(ui, game) ?? null;
  return count === null ? null : { count, pageSize: screen.pageSize ?? PAGE_SIZE };
}
