import type { TextChunk } from "@opentui/core";
import type { ActiveStatusEffect } from "../types";
import { getStatusEffect } from "../data/statusEffects";
import { t } from "../data/strings";
import { PALETTE, colorChunk, plainChunk } from "./theme";

const GLYPH = "▲";

/**
 * The mines laid on the battlefield, drawn in the gap above the monsters' labels: one glyph for each, then the turns each has left.
 * The roomier layouts are tried first; null when no mine is out.
 */
export function fieldMineRow(field: readonly ActiveStatusEffect[], width: number): TextChunk[] | null {
  const mines = field
    .filter((status): status is ActiveStatusEffect & { turnsRemaining: number } =>
      status.turnsRemaining !== undefined && getStatusEffect(status.statusEffectId).stepTrigger !== undefined
    )
    .sort((a, b) => b.turnsRemaining - a.turnsRemaining);
  if (mines.length === 0) return null;
  const legend = t("ui.fieldMines", { turns: mines.map((m) => `${m.turnsRemaining}t`).join(" · ") });
  const glyphs = (separator: string) => mines.map(() => GLYPH).join(separator);
  const layouts = [
    { marks: glyphs("   "), legend },
    { marks: glyphs(" "), legend },
    { marks: `${GLYPH}×${mines.length}`, legend },
    { marks: "", legend: t("ui.fieldMinesCount", { count: mines.length }) },
  ];
  const layout = layouts.find((l) => l.marks.length + (l.marks ? 3 : 0) + l.legend.length <= width) ?? layouts[layouts.length - 1]!;
  const used = layout.marks.length + (layout.marks ? 3 : 0) + layout.legend.length;
  const row = layout.marks ? [colorChunk(layout.marks, PALETTE.fearPanic), plainChunk("   ")] : [];
  row.push(colorChunk(layout.legend, PALETTE.dim), plainChunk(" ".repeat(Math.max(0, width - used))));
  return row;
}
