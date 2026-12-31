import type { KeyEvent } from "@opentui/core";
import type { ArtifactInstance, Character, Id } from "../../types";
import { artifactInstanceName, formatArtifactEffect, getArtifact, getArtifactAtGrade } from "../../data/artifacts";
import { t } from "../../data/strings";
import { findEquippedArtifact } from "../../engine/artifactInstances";
import type { Game } from "../../engine/game";
import { MAX_EQUIPPED_ARTIFACTS } from "../../engine/party";
import { digitHint } from "../keyHints";
import { wrapText } from "../layout";
import { clampPage, paginate, PAGE_SIZE } from "../pagination";
import { ownedArtifactEntries, type UiState } from "../state";
import type { ScreenContext } from "./context";
import { MEMORY_LIST_WIDTH } from "./memory";

type RestStopUiState = Extract<UiState, { kind: "restStop" | "exchangeArtifact" | "exchangeHero" | "exchangeReturn" }>;

const livingHeroes = (game: Game) => game.state.party.filter((hero) => hero.isAlive);
const wornArtifacts = (game: Game) => ownedArtifactEntries(livingHeroes(game));
const takers = (game: Game, instanceId: string) => livingHeroes(game).filter((hero) => hero !== findEquippedArtifact(game.state, instanceId)!.owner);
const returnable = (hero: Character) => hero.equippedArtifacts.filter(({ artifactId }) => !getArtifact(artifactId).isCursed);
const heroById = (game: Game, id: Id) => game.state.party.find((hero) => hero.id === id)!;

/** What the taker may give back, null standing for nothing. */
function returnChoices(hero: Character): (ArtifactInstance | null)[] {
  return [...returnable(hero), ...(hero.equippedArtifacts.length < MAX_EQUIPPED_ARTIFACTS ? [null] : [])];
}

export function listCount(game: Game, ui: RestStopUiState): number | null {
  return ui.kind === "exchangeArtifact" ? wornArtifacts(game).length : null;
}

export function handleKey(ctx: ScreenContext, ui: RestStopUiState, key: KeyEvent, digit: number | null): void {
  const game = ctx.game;
  if (key.name === "return") {
    if (ui.kind === "exchangeArtifact") ctx.setUi({ kind: "restStop" });
    else if (ui.kind === "exchangeHero") ctx.setUi({ kind: "exchangeArtifact" });
    else if (ui.kind === "exchangeReturn") ctx.setUi({ kind: "exchangeHero", instanceId: ui.instanceId });
    else {
      const error = game.leaveRestStop();
      if (error) ctx.reportUnusable(error.reason);
      else ctx.syncUiToGameState();
    }
    return;
  }
  if (digit === null) return;
  if (ui.kind === "restStop") {
    if (digit === 1) ctx.setUi({ kind: "exchangeArtifact" });
    else if (digit === 2) ctx.setUi({ kind: "abilityStore" });
  } else if (ui.kind === "exchangeArtifact") {
    const entry = paginate(wornArtifacts(game), ctx.getListPage()).pageItems[digit - 1];
    if (!entry) return;
    if (getArtifact(entry.instance.artifactId).isCursed) ctx.reportUnusable(t("errors.cursedStays"));
    else ctx.setUi({ kind: "exchangeHero", instanceId: entry.instance.instanceId });
  } else if (ui.kind === "exchangeHero") {
    const hero = takers(game, ui.instanceId)[digit - 1];
    if (!hero) return;
    // With nothing to give back the engine either moves it into an empty slot or says why it cannot.
    if (returnable(hero).length > 0) ctx.setUi({ kind: "exchangeReturn", instanceId: ui.instanceId, characterId: hero.id });
    else exchange(ctx, ui.instanceId, hero.id);
  } else {
    const choice = returnChoices(heroById(game, ui.characterId))[digit - 1];
    if (choice !== undefined) exchange(ctx, ui.instanceId, ui.characterId, choice?.instanceId);
  }
}

function exchange(ctx: ScreenContext, instanceId: string, toCharacterId: Id, returnInstanceId?: string): void {
  const error = ctx.game.exchangeArtifact(instanceId, toCharacterId, returnInstanceId);
  if (error) ctx.reportUnusable(error.reason);
  else ctx.setUi({ kind: "exchangeArtifact" });
}

export function renderMain(game: Game, ui: RestStopUiState, page: number): string {
  switch (ui.kind) {
    case "restStop":
      return [t("ui.restStopTitle", { stardust: game.memory.stardust }), "", t("ui.restStopMenu")].join("\n");
    case "exchangeArtifact": {
      const entries = wornArtifacts(game);
      if (entries.length === 0) return [t("ui.exchangeTitle"), t("ui.exchangeEmpty")].join("\n");
      const { pageItems, pages, page: displayedPage } = paginate(entries, page);
      const lines = pageItems.map(({ instance, character }, index) => {
        const { rarity, isCursed } = getArtifact(instance.artifactId);
        const row = t("ui.exchangeRow", { i: index + 1, name: artifactInstanceName(instance), rarity, hero: character.name });
        return isCursed ? row + t("ui.cursedTag") : row;
      });
      if (pages > 1) lines.push(t("ui.pageIndicator", { page: displayedPage + 1, pages }));
      return [t("ui.exchangeTitle"), ...lines].join("\n");
    }
    case "exchangeHero": {
      const { instance } = findEquippedArtifact(game.state, ui.instanceId)!;
      const effect = formatArtifactEffect(getArtifactAtGrade(instance.artifactId, instance.grade));
      const rows = takers(game, ui.instanceId).map((hero, index) => t("ui.exchangeHeroRow", {
        i: index + 1, hero: hero.name, class: game.className(hero.classId), count: hero.equippedArtifacts.length, max: MAX_EQUIPPED_ARTIFACTS,
      }));
      return [t("ui.exchangeHeroTitle", { artifact: artifactInstanceName(instance) }), ...wrapText(effect, MEMORY_LIST_WIDTH), ...rows].join("\n");
    }
    case "exchangeReturn": {
      const hero = heroById(game, ui.characterId);
      const rows = returnChoices(hero).map((instance, index) => instance
        ? t("ui.exchangeReturnRow", { i: index + 1, name: artifactInstanceName(instance), rarity: getArtifact(instance.artifactId).rarity })
        : t("ui.exchangeReturnNothing", { i: index + 1 }));
      return [t("ui.exchangeReturnTitle", { hero: hero.name }), ...rows].join("\n");
    }
  }
}

export function renderFooter(game: Game, ui: RestStopUiState, page: number): string {
  if (ui.kind === "restStop") return digitHint("ui.footerRestStop", 2);
  let count: number;
  if (ui.kind === "exchangeHero") count = takers(game, ui.instanceId).length;
  else if (ui.kind === "exchangeReturn") count = returnChoices(heroById(game, ui.characterId)).length;
  else {
    const total = wornArtifacts(game).length;
    count = Math.min(PAGE_SIZE, total - clampPage(page, total) * PAGE_SIZE);
  }
  return digitHint("ui.footerRestPick", count, "ui.footerRestBack");
}
