import type { TextChunk } from "@opentui/core";
import type { Floor, Id } from "../types";
import type { Game } from "../engine/game";
import { FIELD_SNAPSHOT_ID } from "../engine/combat";
import { getRoom } from "../engine/dungeon";
import { GATEKEEPER_EVENT_ID } from "../engine/events/gatekeeper";
import { sceneById, type UnitShadow } from "../data/backdrops";
import { getClass } from "../data/classes";
import { COMBAT_FX } from "../data/combatFx";
import { getEvent } from "../data/events";
import { activeSpriteId } from "../data/forms";
import { backdropIdForRoomName } from "../data/roomNames";
import { t } from "../data/strings";
import { getSummonArchetype } from "../data/summons";
import { composeBattlefield, paintBackdrop, paintTorchGlow, sameContent } from "./backdrop";
import { blankIconBand, buildSideSpriteArea, FOCUS_GLYPH, focusedUnit, tierFrameHeight, unitFocus, type BattlefieldUnit } from "./battlefieldFocus";
import { paintCombatFx, sideCombatFxAnchors, type CombatFxAnchor } from "./combatFx";
import { shownMonstersOf, type CombatReveal, type ShownFight } from "./combatReveal";
import { fieldMineRow } from "./fieldRow";
import { renderFloorMap } from "./floorMap";
import { BATTLEFIELD_CONTENT_WIDTH, battlefieldSlotGap, centerText, DIVIDER_WIDTH, EMPTY_ENEMY_WIDTH, ICON_BAND_ROWS, mergeBlocksHorizontally, monsterStyle, SLOT_WIDTH, torchDividerBlock, UNIT_BLOCK_HEIGHT } from "./layout";
import {
  CAMPFIRE_SPRITE,
  MAX_BOSS_HEIGHT,
  renderSpriteInSlot,
  spriteForClass,
  spriteForEvent,
  spriteForForm,
  spriteForMonster,
  spriteForSummon,
  spriteForTemple,
  spriteHeight,
  TOMBSTONE_SPRITE,
  TORCH_SPRITES,
  torchFrameForFaith,
  TREASURE_CHEST_SPRITE,
  type Sprite,
} from "./sprites";
import type { UiState } from "./state";
import { colorChunk, hpColorFor, PALETTE, plainChunk } from "./theme";

const FLOOR_MAP_BACKDROP_KEY = "floor-map";

function buildUnitMeta(label: string, labelColor: string, statusText: string, statusColor: string): TextChunk[][] {
  return [
    [plainChunk(" ".repeat(SLOT_WIDTH))],
    [colorChunk(centerText(label, SLOT_WIDTH), labelColor)],
    [colorChunk(centerText(statusText, SLOT_WIDTH), statusColor)],
  ];
}

function buildSideBlock(units: BattlefieldUnit[], gap: number): TextChunk[][] {
  const spritePart = buildSideSpriteArea(units, SLOT_WIDTH, gap);
  const metaPart = mergeBlocksHorizontally(
    units.map((u) => buildUnitMeta(u.label, u.labelColor, u.statusText, u.statusColor)),
    gap
  );
  return [...spritePart, ...metaPart];
}

/** The enemy side outside a fight: a sprite, or an empty slot, over its label. */
function buildSceneBlock(sprite: Sprite | null, label: string): TextChunk[][] {
  const blank = () => [plainChunk(" ".repeat(EMPTY_ENEMY_WIDTH))];
  return [
    ...blankIconBand(EMPTY_ENEMY_WIDTH),
    ...(sprite ? renderSpriteInSlot(sprite, MAX_BOSS_HEIGHT, EMPTY_ENEMY_WIDTH) : Array.from({ length: MAX_BOSS_HEIGHT }, blank)),
    blank(),
    label ? [colorChunk(centerText(label, EMPTY_ENEMY_WIDTH), PALETTE.dim)] : blank(),
    blank(),
  ];
}

const eventBlock = (eventId: Id) => buildSceneBlock(spriteForEvent(eventId), getEvent(eventId).name);

/** Draws the Battlefield panel: the units over their backdrop with the combat effects on top, or the floor map. */
export class BattlefieldView {
  private backdropCache: { key: string; backdrop: string[][] | null; shadow: UnitShadow | null } | null = null;
  private composed: { backdropKey: string; content: TextChunk[][]; rows: TextChunk[][] } | null = null;
  /** The map only changes when the party moves or reaches a new floor. */
  private floorMapCache: { floor: Floor; pathLength: number; currentRoomId: Id; exitKeys: boolean; map: ReturnType<typeof renderFloorMap> } | null = null;

  constructor(private readonly playback: CombatReveal) {}

  /** The same array as the last call while nothing on the panel changed. */
  rows(game: Game, ui: UiState, fight: ShownFight, width: number): TextChunk[][] {
    const { battlefieldRows, contentLeft, backdropKey, backdrop, shadow, anchors } = this.scene(game, ui, fight, width);
    if (this.composed?.backdropKey !== backdropKey || !sameContent(this.composed.content, battlefieldRows)) {
      this.composed = { backdropKey, content: battlefieldRows, rows: composeBattlefield(battlefieldRows, backdrop, width, contentLeft, shadow) };
    }
    return paintCombatFx(this.composed.rows, anchors, this.playback.queue.attackFrames, contentLeft, COMBAT_FX, this.playback.queue.supportFrames);
  }

  /** While the party picks its next room, or the `[p]` map is open, the floor map replaces the sprites, on the plain panel with no backdrop. Exit digits only show where they move the party. */
  private scene(game: Game, ui: UiState, fight: ShownFight, width: number) {
    const s = game.state;
    const choosingPath = ui.kind === "room" && !fight.combat && !s.pendingGatekeeper;
    if (choosingPath || ui.kind === "floorMap") {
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
    const { rows, dimmed, torchLight, anchors } = this.units(game, fight);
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

  private units(game: Game, fight: ShownFight) {
    const { combat, snapshots, focus } = fight;
    const reveal = this.playback.queue;
    const s = game.state;
    let dimmed = false;
    const impact = focus !== null && !reveal.holding;
    const receivingHits = reveal.receivingDamageIds;

    const summons = new Map(game.ctx.summons.map((summon) => [summon.id, summon]));
    const partyUnits = s.party.map((c) => {
      const fearChange = reveal.fearBeat && focus?.fearChangedIds.includes(c.id) ? (this.playback.focusFearDeltas.get(c.id) ?? 0) : 0;
      const summon = fearChange === 0 ? summons.get(reveal.slotOccupant(c.id)) : undefined;
      const id = summon?.id ?? c.id;
      const view = snapshots?.get(id);
      const slotReplay = reveal.hasSlotReplay(c.id);
      const shownHp = view?.hp ?? summon?.hp ?? c.hp;
      const hp = slotReplay ? this.playback.partyHpAtCue(id, shownHp) : shownHp;
      const maxHp = view?.maxHp ?? summon?.maxHp ?? c.maxHp;
      const style = getClass(c.classId).style;
      const mark = this.playback.markerFor(id);
      const lens = unitFocus(c.id, "party", focus, mark?.amount, slotReplay ? reveal.hasImpacted(id) : impact, fearChange, mark?.crit);
      const frameHeight = tierFrameHeight("party");
      if (summon) {
        return { id, ...focusedUnit({ sprite: spriteForSummon(summon.archetypeId), label: getSummonArchetype(summon.archetypeId).abbr, labelColor: style.color, statusText: `${hp}/${maxHp}`, statusColor: hpColorFor(hp, maxHp), frameHeight }, { ...lens, dim: false }) };
      }
      dimmed ||= lens.dim;
      if (!(view?.isAlive ?? c.isAlive) && !receivingHits.has(c.id)) {
        return { id, ...focusedUnit({ sprite: TOMBSTONE_SPRITE, label: style.abbr, labelColor: PALETTE.dead, statusText: t("ui.fallen"), statusColor: PALETTE.dead, frameHeight }, lens) };
      }
      // Read from the replayed snapshot so a clone spawned later in the round isn't shown early.
      const summonCount = game.ctx.summons.filter((m) => m.ownerId === c.id && (snapshots ? snapshots.get(m.id)?.isAlive === true : m.hp > 0)).length;
      const formId = activeSpriteId({ form: view ? view.form : c.form });
      const label = summonCount > 0 ? `${style.abbr} ${FOCUS_GLYPH.summon.repeat(summonCount)}` : style.abbr;
      return { id, ...focusedUnit({ sprite: formId ? spriteForForm(formId) : spriteForClass(c.classId), label, labelColor: style.color, statusText: `${hp}/${maxHp}`, statusColor: hpColorFor(hp, maxHp), frameHeight }, lens) };
    });
    const shownMonsters = combat && !s.pendingGatekeeper ? shownMonstersOf(game, fight) : [];
    const enemyUnits = shownMonsters.map((m) => {
      const view = snapshots?.get(m.id);
      const hp = view?.hp ?? m.hp;
      const style = monsterStyle(m);
      const mark = this.playback.markerFor(m.id);
      const lens = unitFocus(m.id, "monster", focus, mark?.amount, impact, 0, mark?.crit);
      dimmed ||= lens.dim;
      const frameHeight = tierFrameHeight(m.tier);
      if (hp <= 0 && !receivingHits.has(m.id)) return focusedUnit({ sprite: TOMBSTONE_SPRITE, label: style.abbr, labelColor: PALETTE.dead, statusText: t("ui.defeated"), statusColor: PALETTE.dead, frameHeight }, lens);
      return focusedUnit({ sprite: spriteForMonster(m.archetypeId, m.tier), label: style.abbr, labelColor: style.color, statusText: `${hp}/${m.maxHp}`, statusColor: hpColorFor(hp, m.maxHp), frameHeight }, lens);
    });
    const gap = battlefieldSlotGap(partyUnits.map((u) => u.sprite), enemyUnits.map((u) => u.sprite));

    const partyBlock = buildSideBlock(partyUnits, gap);
    const partyWidth = Math.max(...partyBlock.map((row) => row.reduce((sum, chunk) => sum + chunk.text.length, 0)));
    const anchors = sideCombatFxAnchors(partyUnits, "party", 0, gap);

    const room = getRoom(s.floor, s.currentRoomId);
    const isRestRoom = !combat && room.type === "rest";
    const isTempleRoom = !combat && room.type === "temple" && (!room.cleared || s.pendingChoiceNarration?.source === "temple");
    const isEventRoom = !combat && room.type === "event" && !!room.rolledEventId && (!room.cleared || s.pendingChoiceNarration?.source === "event");
    const isTreasureRoom = isEventRoom && getEvent(room.rolledEventId!).kind === "instantReward";

    let enemyBlock: TextChunk[][];
    if (s.pendingGatekeeper) {
      enemyBlock = eventBlock(GATEKEEPER_EVENT_ID);
    } else if (combat) {
      if (shownMonsters.length === 0) {
        enemyBlock = buildSceneBlock(null, t("ui.cleared"));
      } else {
        enemyBlock = buildSideBlock(enemyUnits, gap);
        const mineRow = ICON_BAND_ROWS + MAX_BOSS_HEIGHT;
        const enemyWidth = enemyBlock[mineRow]!.reduce((sum, chunk) => sum + chunk.text.length, 0);
        const mines = fieldMineRow(snapshots?.get(FIELD_SNAPSHOT_ID)?.activeStatusEffects ?? combat.field ?? [], enemyWidth);
        if (mines) enemyBlock[mineRow] = mines;
        for (const [id, anchor] of sideCombatFxAnchors(enemyUnits.map((unit, i) => ({ id: shownMonsters[i]!.id, sprite: unit.sprite })), "monster", partyWidth + DIVIDER_WIDTH, gap)) anchors.set(id, anchor);
      }
    } else if (isRestRoom) {
      enemyBlock = buildSceneBlock(CAMPFIRE_SPRITE, t("ui.campfireWarm"));
    } else if (isTempleRoom) {
      enemyBlock = buildSceneBlock(spriteForTemple(room.templeReligionId!), t("ui.templeLabel"));
    } else if (isTreasureRoom) {
      enemyBlock = buildSceneBlock(TREASURE_CHEST_SPRITE, t("ui.treasureChestLabel"));
    } else if (isEventRoom) {
      enemyBlock = eventBlock(room.rolledEventId!);
    } else {
      const message = room.type !== "combat" && room.type !== "boss" ? "" : room.cleared ? t("ui.safe") : t("ui.notEncountered");
      enemyBlock = buildSceneBlock(null, message);
    }

    const torch = s.pendingGatekeeper ? null : torchFrameForFaith(s.faith);
    const divider = torchDividerBlock(torch);
    const torchLight = torch ? {
      x: partyWidth + Math.floor(DIVIDER_WIDTH / 2),
      y: ICON_BAND_ROWS + Math.floor((UNIT_BLOCK_HEIGHT - ICON_BAND_ROWS - spriteHeight(torch)) / 2) + 3,
    } : null;

    return { rows: mergeBlocksHorizontally([partyBlock, divider, enemyBlock], 0), dimmed, torchLight, anchors };
  }
}
