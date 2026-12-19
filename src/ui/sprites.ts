import { bg, type TextChunk } from "@opentui/core";
import { plainChunk } from "./theme";
import type { MonsterArchetype, MonsterTier } from "../types";
import { MONSTER_ARCHETYPES } from "../data/monsters";
import { BALANCE } from "../data/balanceConfig";
import { getReligion } from "../data/religions";
import spritesJson from "../../data/sprites.json";

export interface Sprite {
  rows: string[];
  palette: Record<string, string>;
}

interface SpritesFile {
  classes: Record<string, Sprite>;
  forms: Record<string, Sprite>;
  summons: Record<string, Sprite>;
  monsters: Record<string, Sprite>;
  elites: Record<string, Sprite>;
  bosses: Record<string, Sprite>;
  events: Record<string, Sprite>;
  rest: Record<string, Sprite>;
  treasure: Record<string, Sprite>;
  temple: Record<string, Sprite>;
  torch: Record<string, Sprite>;
}

const SPRITES = spritesJson as unknown as SpritesFile;

export const MAX_UNIT_HEIGHT = 12;
export const MAX_ELITE_HEIGHT = 11;
export const MAX_BOSS_HEIGHT = 15;

export const CLASS_SPRITES: Record<string, Sprite> = SPRITES.classes;
export const FORM_SPRITES: Record<string, Sprite> = SPRITES.forms;
export const SUMMON_SPRITES: Record<string, Sprite> = SPRITES.summons;
export const MONSTER_SPRITES: Record<string, Sprite> = SPRITES.monsters;
export const ELITE_SPRITES: Record<string, Sprite> = SPRITES.elites;
export const BOSS_SPRITES: Record<string, Sprite> = SPRITES.bosses;
export const EVENT_SPRITES: Record<string, Sprite> = SPRITES.events;
export const REST_SPRITES: Record<string, Sprite> = SPRITES.rest;
export const TREASURE_SPRITES: Record<string, Sprite> = SPRITES.treasure;
export const TEMPLE_SPRITES: Record<string, Sprite> = SPRITES.temple;
export const TORCH_SPRITES: Record<string, Sprite> = SPRITES.torch;

const TORCH_FRAME_ORDER = ["full", "strong", "low", "embers"];

/** Why `thresholds` cannot drive the torch frames, or `null` when they can. */
export function torchThresholdsError(thresholds: unknown, frames: Record<string, Sprite> = TORCH_SPRITES): string | null {
  if (!Array.isArray(thresholds) || thresholds.length !== TORCH_FRAME_ORDER.length || !thresholds.every((v) => typeof v === "number")) {
    return `balance-config faith.torchFrameThresholds must list ${TORCH_FRAME_ORDER.length} numbers, one per frame (${TORCH_FRAME_ORDER.join(", ")})`;
  }
  if (thresholds.some((v, i) => i > 0 && v >= thresholds[i - 1]!)) return "balance-config faith.torchFrameThresholds must be strictly descending";
  const missing = TORCH_FRAME_ORDER.find((name) => !frames[name]);
  return missing ? `data/sprites.json torch has no "${missing}" frame` : null;
}

const torchError = torchThresholdsError(BALANCE.faith.torchFrameThresholds);
if (torchError) throw new Error(torchError);

export const TOMBSTONE_SPRITE: Sprite = {
  rows: [
    ".............",
    "....GGG......",
    "....GIIG.....",
    "...GICCIG....",
    "...GIIIIG....",
    "...GIIIIG....",
    "...GGGGGG....",
    "..MMMMMMMMM..",
    ".MMMMMMMMMMM.",
  ],
  palette: {
    G: "#5a5248",
    I: "#8a8074",
    C: "#332e28",
    M: "#3a4a2a",
  },
};

export const CAMPFIRE_SPRITE: Sprite = REST_SPRITES["campfire"]!;
export const TREASURE_CHEST_SPRITE: Sprite = TREASURE_SPRITES["chest"]!;
export function spriteForTemple(religionId: string): Sprite {
  const spriteId = getReligion(religionId).templeSpriteId;
  const sprite = TEMPLE_SPRITES[spriteId];
  if (!sprite) throw new Error(`No temple sprite: ${spriteId}`);
  return sprite;
}

export function spriteForClass(classId: string): Sprite {
  const sprite = CLASS_SPRITES[classId];
  if (!sprite) throw new Error(`No sprite for class: ${classId}`);
  return sprite;
}

export function spriteForSummon(archetypeId: string): Sprite {
  if (!Object.hasOwn(SUMMON_SPRITES, archetypeId)) throw new Error(`No sprite for summon archetype: ${archetypeId}`);
  return SUMMON_SPRITES[archetypeId]!;
}

export function spriteForForm(formId: string): Sprite {
  if (!Object.hasOwn(FORM_SPRITES, formId)) throw new Error(`No sprite for form: ${formId}`);
  return FORM_SPRITES[formId]!;
}

export function spriteForMonster(archetypeId: string, tier: MonsterTier): Sprite {
  const table = tier === "boss" ? BOSS_SPRITES : tier === "elite" ? ELITE_SPRITES : MONSTER_SPRITES;
  const sprite = table[archetypeId];
  if (!sprite) throw new Error(`No ${tier} sprite for monster archetype: ${archetypeId}`);
  return sprite;
}

export function assertMonsterSpritesConsistent(archetypes: MonsterArchetype[]): void {
  for (const archetype of archetypes) {
    const expected: MonsterTier[] = archetype.roles;
    const tables: Record<MonsterTier, Record<string, Sprite>> = {
      normal: MONSTER_SPRITES,
      elite: ELITE_SPRITES,
      boss: BOSS_SPRITES,
    };
    for (const tier of ["normal", "elite", "boss"] as MonsterTier[]) {
      const has = tables[tier][archetype.id] !== undefined;
      const wants = expected.includes(tier);
      if (wants && !has) {
        throw new Error(`data/sprites.json: "${archetype.id}" declares role "${tier}" but has no ${tier} sprite`);
      }
      if (!wants && has) {
        throw new Error(`data/sprites.json: "${archetype.id}" has no role "${tier}" but ships a ${tier} sprite`);
      }
    }
  }
}

assertMonsterSpritesConsistent(MONSTER_ARCHETYPES);

/** The first threshold Faith meets picks the frame; Faith below every threshold uses the last frame. */
export function torchFrameForFaith(faith: number): Sprite {
  const thresholds = BALANCE.faith.torchFrameThresholds;
  const index = thresholds.findIndex((threshold) => faith >= threshold);
  const name = TORCH_FRAME_ORDER[index === -1 ? TORCH_FRAME_ORDER.length - 1 : index]!;
  return TORCH_SPRITES[name]!;
}

export function spriteForEvent(eventId: string): Sprite | null {
  return EVENT_SPRITES[eventId] ?? null;
}

export function spriteWidth(sprite: Sprite): number {
  return sprite.rows[0]?.length ?? 0;
}

export function spriteHeight(sprite: Sprite): number {
  return sprite.rows.length;
}

function renderSpriteRow(sprite: Sprite, rowIndex: number): TextChunk[] {
  const row = sprite.rows[rowIndex];
  if (!row) return [];
  const chunks: TextChunk[] = [];
  for (const ch of row) {
    chunks.push(ch === "." ? plainChunk(" ") : (bg(sprite.palette[ch]!)(" ") as TextChunk));
  }
  return chunks;
}

export function renderSpriteInSlot(sprite: Sprite, slotHeight: number, slotWidth: number): TextChunk[][] {
  const h = spriteHeight(sprite);
  const w = spriteWidth(sprite);
  const topPad = Math.max(0, slotHeight - h);
  const topCrop = Math.max(0, h - slotHeight);
  const leftPad = Math.max(0, Math.floor((slotWidth - w) / 2));
  const rightPad = Math.max(0, slotWidth - w - leftPad);
  const leftCrop = Math.max(0, Math.floor((w - slotWidth) / 2));

  const lines: TextChunk[][] = [];
  for (let i = 0; i < topPad; i++) lines.push([plainChunk(" ".repeat(slotWidth))]);
  for (let r = topCrop; r < h; r++) {
    const row: TextChunk[] = [];
    if (leftPad > 0) row.push(plainChunk(" ".repeat(leftPad)));
    row.push(...renderSpriteRow(sprite, r).slice(leftCrop, leftCrop + slotWidth));
    if (rightPad > 0) row.push(plainChunk(" ".repeat(rightPad)));
    lines.push(row);
  }
  return lines;
}

/** A sprite wider than its slot pushes the whole row right; `starts` already include that shift. */
export function spriteSlotLayout(sprites: Sprite[], slotWidth: number, gap: number): { starts: number[]; canvasWidth: number } {
  const rawStarts = sprites.map((sprite, i) => i * (slotWidth + gap) + Math.floor((slotWidth - spriteWidth(sprite)) / 2));
  const shift = -Math.min(0, ...rawStarts);
  const ends = sprites.map((sprite, i) => rawStarts[i]! + spriteWidth(sprite));
  return { starts: rawStarts.map((s) => s + shift), canvasWidth: Math.max(...ends) + shift };
}

export function compositeSpriteRow(sprites: Sprite[], slotWidth: number, slotHeight: number, gap: number): TextChunk[][] {
  if (sprites.length === 0) return Array.from({ length: slotHeight }, () => []);

  const { starts, canvasWidth } = spriteSlotLayout(sprites, slotWidth, gap);

  const buffer: (TextChunk | null)[][] = Array.from({ length: slotHeight }, () => new Array(canvasWidth).fill(null));

  sprites.forEach((sprite, i) => {
    const h = spriteHeight(sprite);
    const topPad = Math.max(0, slotHeight - h);
    const canvasStart = starts[i]!;
    for (let spriteRow = 0; spriteRow < h; spriteRow++) {
      const canvasRow = topPad + spriteRow;
      if (canvasRow >= slotHeight) continue;
      const row = sprite.rows[spriteRow]!;
      for (let c = 0; c < row.length; c++) {
        const ch = row[c]!;
        if (ch === ".") continue;
        buffer[canvasRow]![canvasStart + c] = bg(sprite.palette[ch]!)(" ") as TextChunk;
      }
    }
  });

  return buffer.map((row) => row.map((cell) => cell ?? plainChunk(" ")));
}

export const ALL_SPRITES: { name: string; sprite: Sprite; maxHeight: number }[] = [
  ...Object.entries(CLASS_SPRITES).map(([name, sprite]) => ({ name, sprite, maxHeight: MAX_UNIT_HEIGHT })),
  ...Object.entries(FORM_SPRITES).map(([name, sprite]) => ({ name: `${name}-form`, sprite, maxHeight: MAX_UNIT_HEIGHT })),
  ...Object.entries(SUMMON_SPRITES).map(([name, sprite]) => ({ name: `${name}-summon`, sprite, maxHeight: MAX_UNIT_HEIGHT })),
  ...Object.entries(MONSTER_SPRITES).map(([name, sprite]) => ({ name, sprite, maxHeight: MAX_UNIT_HEIGHT })),
  ...Object.entries(ELITE_SPRITES).map(([name, sprite]) => ({ name: `${name}-elite`, sprite, maxHeight: MAX_ELITE_HEIGHT })),
  ...Object.entries(BOSS_SPRITES).map(([name, sprite]) => ({ name: `${name}-boss`, sprite, maxHeight: MAX_BOSS_HEIGHT })),
  ...Object.entries(EVENT_SPRITES).map(([name, sprite]) => ({ name: `${name}-event`, sprite, maxHeight: MAX_BOSS_HEIGHT })),
  ...Object.entries(REST_SPRITES).map(([name, sprite]) => ({ name: `${name}-rest`, sprite, maxHeight: MAX_BOSS_HEIGHT })),
  ...Object.entries(TREASURE_SPRITES).map(([name, sprite]) => ({ name: `${name}-treasure`, sprite, maxHeight: MAX_BOSS_HEIGHT })),
  ...Object.entries(TEMPLE_SPRITES).map(([name, sprite]) => ({ name: `${name}-temple`, sprite, maxHeight: MAX_BOSS_HEIGHT })),
  ...Object.entries(TORCH_SPRITES).map(([name, sprite]) => ({ name: `${name}-torch`, sprite, maxHeight: MAX_BOSS_HEIGHT })),
  { name: "tombstone", sprite: TOMBSTONE_SPRITE, maxHeight: MAX_BOSS_HEIGHT },
];
