import { StyledText, type TextChunk } from "@opentui/core";
import type { Game } from "../engine/game";
import { t } from "../data/strings";
import type { UiState } from "./state";
import { boldColorChunk, colorChunk, joinLines, PALETTE, plainChunk } from "./theme";

const KEY_LABELS: Record<string, string> = { return: "Enter", escape: "Esc" };

export const confirmKeyLabel = (key: string): string => KEY_LABELS[key] ?? key;

/** The `[n]` labels of the choices waiting for a second press of `key`. */
function pendingOptions(ui: UiState, game: Game, key: string): string[] {
  const s = game.state;
  if (key === "return" && ui.kind === "templeDonors") return s.party.flatMap((member, index) => (ui.selectedIds.includes(member.id) ? [String(index + 1)] : []));
  if (key === "escape" && (ui.kind === "eventCombatReward" || ui.kind === "eventGuardPair")) return ["2"];
  if (key === "escape" && ui.kind === "eventArtifactShop") return [String((s.activeEvent?.offerArtifactIds.length ?? 0) + 1)];
  return [confirmKeyLabel(key).toLowerCase()];
}

/** The screen's content with the pending choice highlighted under a prompt; `selectedLine` is its line, or -1. */
export function confirmPrompt(main: string | StyledText, ui: UiState, game: Game, key: string): { content: StyledText; selectedLine: number } {
  const options = pendingOptions(ui, game, key);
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
    const label = /^\s*\[([^\]]+)\]/.exec(line.map(chunk => chunk.text).join(""))?.[1];
    if (!label || !options.includes(label.toLowerCase())) return line;
    if (selectedLine < 0) selectedLine = index + 2;
    return line.map(chunk => boldColorChunk(chunk.text, PALETTE.title));
  });
  return { content: new StyledText([colorChunk(t("ui.confirmPending"), PALETTE.title), plainChunk("\n\n"), ...joinLines(highlighted).chunks]), selectedLine };
}
