import type { TextChunk } from "@opentui/core";
import type { Monster } from "../types";
import { BOSS_COLOR, ELITE_COLOR, plainChunk } from "./theme";
import { getArchetype } from "../data/monsters";
import { MAX_BOSS_HEIGHT, renderSpriteInSlot, spriteHeight, spriteSlotLayout, spriteWidth, type Sprite } from "./sprites";

/** The smallest supported terminal width; panels are sized so their content fits at this width. */
export const MIN_TERMINAL_WIDTH = 150;
export const MIN_TERMINAL_HEIGHT = 45;
/** Width of the Expedition Party panel, border included. */
export const PARTY_PANEL_WIDTH = 34;
/** Width of the Log and the Monsters panel below it, border included, so their edges line up. */
export const SIDE_PANEL_WIDTH = 35;
/** Columns of text the main panel holds at the smallest supported width. */
export const MAIN_TEXT_WIDTH = MIN_TERMINAL_WIDTH - PARTY_PANEL_WIDTH - SIDE_PANEL_WIDTH - 2;

/** Columns inside the Battlefield's border: what is left of the terminal after the Log column. */
export function battlefieldInnerWidth(terminalWidth: number): number {
  return terminalWidth - SIDE_PANEL_WIDTH - 2;
}

export const SLOT_WIDTH = 15;
/** The preferred gap between units; a wide row drops it to 0 so the battlefield still fits. */
export const SLOT_GAP = 2;
/** Includes the gutters beside the torch; unit-to-unit gaps stay separate. */
export const DIVIDER_WIDTH = 7;
export const EMPTY_ENEMY_WIDTH = 30;
/** The enemy side of the Battlefield at the preferred gap: three monsters, the most a room holds. */
export const ENEMY_SIDE_WIDTH = 3 * SLOT_WIDTH + 2 * SLOT_GAP;
/** One icon row plus one blank row, so an icon never touches a sprite. */
export const ICON_BAND_ROWS = 2;
/** Width of the Battlefield's content: the party, the divider and a side of three monsters, the most a room
    holds. It is also what the panel has at the smallest supported terminal; any extra columns centre it. */
export const BATTLEFIELD_CONTENT_WIDTH = 113;
export const UNIT_BLOCK_HEIGHT = ICON_BAND_ROWS + MAX_BOSS_HEIGHT + 3;

/**
 * The gap between units. It stays SLOT_GAP when the party, the divider and the enemy side fit at that
 * width, and drops to 0 when a full battlefield only fits without it. Each side is measured widest
 * sprite first, so the choice holds whatever order the units stand in.
 */
export function battlefieldSlotGap(partySprites: Sprite[], enemySprites: Sprite[]): number {
  const side = (sprites: Sprite[], gap: number): number => {
    if (sprites.length === 0) return 0;
    const widestFirst = [...sprites].sort((a, b) => spriteWidth(b) - spriteWidth(a));
    return spriteSlotLayout(widestFirst, SLOT_WIDTH, gap).canvasWidth;
  };
  const total = (gap: number): number =>
    side(partySprites, gap) + DIVIDER_WIDTH + (enemySprites.length === 0 ? EMPTY_ENEMY_WIDTH : side(enemySprites, gap));
  return total(SLOT_GAP) <= BATTLEFIELD_CONTENT_WIDTH ? SLOT_GAP : 0;
}

/** The divider between the two sides: the torch sprite, centred in the unit block below the icon band. */
export function torchDividerBlock(torch: Sprite | null): TextChunk[][] {
  if (!torch) return Array.from({ length: UNIT_BLOCK_HEIGHT }, () => [plainChunk(" ".repeat(DIVIDER_WIDTH))]);
  const top = ICON_BAND_ROWS + Math.floor((UNIT_BLOCK_HEIGHT - ICON_BAND_ROWS - spriteHeight(torch)) / 2);
  const bottom = UNIT_BLOCK_HEIGHT - top - spriteHeight(torch);
  const blank = (): TextChunk[] => [plainChunk(" ".repeat(DIVIDER_WIDTH))];
  return [...Array.from({ length: top }, blank), ...renderSpriteInSlot(torch, spriteHeight(torch), DIVIDER_WIDTH), ...Array.from({ length: bottom }, blank)];
}

export function centerText(text: string, width: number): string {
  if (text.length >= width) return text.slice(0, width);
  const pad = width - text.length;
  const left = Math.floor(pad / 2);
  return " ".repeat(left) + text + " ".repeat(pad - left);
}

export function monsterStyle(m: Monster): { abbr: string; color: string } {
  if (m.tier === "boss") return { abbr: "BOSS", color: BOSS_COLOR };
  if (m.tier === "elite") return { abbr: "ELITE", color: ELITE_COLOR };
  return getArchetype(m.archetypeId).style;
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1).trimEnd() + "…";
}

/** Greedy; a word longer than `width` gets its own line rather than being cut. */
export function wrapText(text: string, width: number): string[] {
  if (width <= 0) return [text];
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter((w) => w.length > 0)) {
    if (current.length === 0) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

export function mergeBlocksHorizontally(blocks: TextChunk[][][], gapWidth: number): TextChunk[][] {
  const lineCount = blocks[0]?.length ?? 0;
  const merged: TextChunk[][] = [];
  for (let i = 0; i < lineCount; i++) {
    const line: TextChunk[] = [];
    blocks.forEach((block, idx) => {
      if (idx > 0) line.push(plainChunk(" ".repeat(gapWidth)));
      line.push(...(block[i] ?? []));
    });
    merged.push(line);
  }
  return merged;
}
