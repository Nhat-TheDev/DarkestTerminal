import type { KeyEvent } from "@opentui/core";
import { findEquippedArtifact } from "../../engine/artifactInstances";
import type { Game } from "../../engine/game";
import { artifactInstanceName, getArtifactAtGrade, formatEquippedArtifactEffect } from "../../data/artifacts";
import { t } from "../../data/strings";
import type { UiState } from "../state";
import { ownedArtifactEntries, ARTIFACT_ICON } from "../state";
import { paginate } from "../pagination";
import { digitHint } from "../keyHints";
import type { ScreenContext } from "./context";

export type ArtifactsUiState = Extract<UiState, { kind: "artifactMenu" } | { kind: "artifactDetail" }>;

export function handleKey(ctx: ScreenContext, ui: ArtifactsUiState, _key: KeyEvent, digit: number | null): void {
  switch (ui.kind) {
    case "artifactDetail": {
      if (digit === 1) ctx.setUi({ kind: "artifactMenu" });
      break;
    }
    case "artifactMenu": {
      if (digit === null) break;
      const { pageItems } = paginate(ownedArtifactEntries(ctx.game.state.party), ctx.getListPage());
      const entry = pageItems[digit - 1];
      if (!entry) break;
      ctx.setUi({ kind: "artifactDetail", instanceId: entry.instance.instanceId });
      break;
    }
  }
}

export function renderMain(game: Game, ui: ArtifactsUiState, page = 0): string {
  const s = game.state;
  switch (ui.kind) {
    case "artifactMenu": {
      const entries = ownedArtifactEntries(s.party);
      if (entries.length === 0) return t("ui.noArtifactsYet");
      const { pageItems, page: p, pages } = paginate(entries, page);
      const lines = [t("ui.artifactsListTitle")];
      pageItems.forEach((entry, i) => {
        const a = getArtifactAtGrade(entry.instance.artifactId, entry.instance.grade);
        lines.push(`  [${i + 1}] ${ARTIFACT_ICON} ${artifactInstanceName(entry.instance)} (${a.rarity})${a.isCursed ? t("ui.cursedTag") : ""} — ${entry.character.name} — ${formatEquippedArtifactEffect(a, entry.character, s.party)}`);
      });
      if (pages > 1) lines.push(t("ui.pageIndicator", { page: p + 1, pages }));
      return lines.join("\n");
    }

    case "artifactDetail": {
      const entry = findEquippedArtifact(s, ui.instanceId);
      if (!entry) return t("errors.artifactNotOwned");
      const artifact = getArtifactAtGrade(entry.instance.artifactId, entry.instance.grade);
      const lines = [
        `${ARTIFACT_ICON} ${artifactInstanceName(entry.instance)} (${artifact.rarity})${artifact.isCursed ? t("ui.cursedTag") : ""}`,
        "",
        t("ui.effectLabel"),
        formatEquippedArtifactEffect(artifact, entry.owner, s.party),
        "",
        t("ui.descriptionLabel"),
        artifact.description,
        "",
        t("ui.artifactDetailBackOnlyOption"),
      ];
      return lines.join("\n");
    }
  }
}

export function renderFooter(ui: ArtifactsUiState, game: Game, page = 0): string {
  switch (ui.kind) {
    case "artifactMenu": {
      const { pageItems } = paginate(ownedArtifactEntries(game.state.party), page);
      return digitHint("ui.footerChooseArtifactEsc", pageItems.length);
    }
    case "artifactDetail":
      return digitHint("ui.detailFooter", 1);
  }
}
