import type { StyledText, TextChunk } from "@opentui/core";
import type { ActiveStatusEffect, Character, Id, PartyStateSnapshot } from "../types";
import { shownCounter } from "../engine/abilityCounters";
import { drillPositionName } from "../engine/abilityDrill";
import type { Game } from "../engine/game";
import { diceCap } from "../engine/dice";
import { getRoom } from "../engine/dungeon";
import { GATEKEEPER_EVENT_ID } from "../engine/events/gatekeeper";
import { toxicityCap } from "../engine/formula";
import { threadsOn } from "../engine/abilityWeb";
import { partyResourceOwner } from "../engine/partyResource";
import { getFearTier, isHelpfulStatusEffect } from "../engine/resolver";
import { isPartyDying, isPartyExhausted } from "../engine/survival";
import { abilityName, getAbility } from "../data/abilities";
import { artifactInstanceName } from "../data/artifacts";
import { BALANCE } from "../data/balanceConfig";
import { getClass, ownPassiveRank, passivePartyResource } from "../data/classes";
import { getEvent } from "../data/events";
import { getForm } from "../data/forms";
import { expCostForLevel, MAX_LEVEL } from "../data/levelGrowth";
import { getArchetype, getBossTelegraph } from "../data/monsters";
import { getStatusEffect, statusDisplayName } from "../data/statusEffects";
import { getSummonArchetype } from "../data/summons";
import { t } from "../data/strings";
import { shownMonstersOf, type ShownFight } from "./combatReveal";
import { monsterStyle, PARTY_PANEL_WIDTH } from "./layout";
import { statusLabel, statusTurnsSuffix } from "./screens/combat";
import { ABILITY_ICON, ARTIFACT_ICON, SUMMON_ICON } from "./state";
import { boldColorChunk, chip, colorChunk, fearColorFor, hpColorFor, joinLines, PALETTE, plainChunk, progressBar } from "./theme";

const FEAR_TIER_LABEL: Record<number, string> = {
  1: t("ui.fearTier1"),
  2: t("ui.fearTier2"),
  3: t("ui.fearTier3"),
  4: t("ui.fearTier4"),
};

const STAT_BAR_WIDTH = 14;
const EXP_BAR_WIDTH = 24;

/** `roomy` replaces one of the notes with more rows, where rows are left once everything else is shown. */
type SidebarGroup = { core: TextChunk[][]; notes: TextChunk[][]; roomy?: { note: TextChunk[]; rows: TextChunk[][] } };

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
  if (gap) spareRows -= groups.length - 1;
  for (const [index, { roomy }] of groups.entries()) {
    const at = roomy ? shownNotes[index]!.indexOf(roomy.note) : -1;
    if (at < 0 || roomy!.rows.length - 1 > spareRows) continue;
    shownNotes[index]!.splice(at, 1, ...roomy!.rows);
    spareRows -= roomy!.rows.length - 1;
  }
  return groups.flatMap(({ core }, index) => [...(gap && index > 0 ? [[]] : []), ...core, ...shownNotes[index]!]);
}

function statusLine(eff: ActiveStatusEffect): TextChunk[] {
  const def = getStatusEffect(eff.statusEffectId);
  const color = isHelpfulStatusEffect(def) ? PALETTE.mp : PALETTE.fearPanic;
  return [
    plainChunk("  "),
    colorChunk(statusLabel(def, eff), color),
    colorChunk(statusTurnsSuffix(eff.turnsRemaining), color),
    ...(eff.stacks && eff.stacks > 1 ? [colorChunk(t("ui.statusStacksSuffix", { stacks: eff.stacks }), color)] : []),
  ];
}

/** `partySnapshot` holds the coins, EXP and satiety as last narrated; null outside a playback. */
export function headerContent(game: Game, fight: ShownFight, partySnapshot: PartyStateSnapshot | null): StyledText {
  const s = game.state;
  const room = getRoom(s.floor, s.currentRoomId);
  const coins = partySnapshot?.coins ?? s.coins;
  const partyExp = partySnapshot?.partyExp ?? s.partyExp;
  const satiety = partySnapshot?.satiety ?? s.satiety;
  const resourceOwner = fight.combat?.partyResource ? partyResourceOwner(fight.combat, game.ctx) : undefined;
  const resource = resourceOwner ? passivePartyResource(getClass(resourceOwner.classId).passiveSkill, resourceOwner.level) : undefined;
  const resourceValue = partySnapshot?.partyResource ?? fight.combat?.partyResource?.value ?? 0;
  const p0 = s.party[0];
  const level = (p0 && fight.snapshots?.get(p0.id)?.level) ?? p0?.level ?? 1;

  const expLine: TextChunk[] =
    level >= MAX_LEVEL
      ? [...progressBar(1, 1, EXP_BAR_WIDTH, PALETTE.title), plainChunk(" "), colorChunk(t("ui.expMaxStat"), PALETTE.title)]
      : [
          ...progressBar(partyExp - expCostForLevel(level), expCostForLevel(level + 1) - expCostForLevel(level), EXP_BAR_WIDTH, PALETTE.title),
          plainChunk(" "),
          colorChunk(t("ui.expStat", { cur: partyExp - expCostForLevel(level), need: expCostForLevel(level + 1) - expCostForLevel(level) }), PALETTE.title),
        ];
  return joinLines([
    [
      boldColorChunk(s.pendingGatekeeper ? getEvent(GATEKEEPER_EVENT_ID).name : room.name, PALETTE.title),
      plainChunk(t("ui.headerFloor", { depth: s.floor.depth })),
      colorChunk(fight.combat ? t("ui.roundHeader", { round: fight.combat.roundNumber }) : t("ui.exploring"), PALETTE.dim),
      plainChunk("  "),
      colorChunk(t("ui.coinsStat", { coins }), PALETTE.title),
      plainChunk("  "),
      colorChunk(t("ui.satietyStat", { satiety }), PALETTE.title),
      plainChunk("  "),
      colorChunk(`${t("ui.faithLabel")} ${Math.floor(s.faith)}`, PALETTE.title),
      ...(resource ? [plainChunk("  "), colorChunk(t("ui.partyResourceStat", { name: resource.name, value: Math.floor(resourceValue), max: resource.max }), PALETTE.title)] : []),
      ...(game.memory.stardust > 0 ? [plainChunk("  "), colorChunk(t("ui.stardustStat", { stardust: game.memory.stardust }), PALETTE.title)] : []),
    ],
    expLine,
  ]);
}

/** The statuses the class counts as resources; shown beside Fear instead of in the status list. */
function countedStatusIds(c: Character): Id[] {
  const { rankTokens, focus } = getClass(c.classId).passiveSkill;
  return [rankTokens?.statusEffectId, focus?.statusEffectId].filter((id): id is Id => id !== undefined);
}

export function counterText(c: Character, statusEffectId: Id): string {
  const def = getStatusEffect(statusEffectId);
  const held = c.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId);
  const max = statusEffectId === getClass(c.classId).passiveSkill.focus?.statusEffectId ? ownPassiveRank(c)?.focusMax : def.maxStacks;
  return t("ui.partyResourceStat", { name: statusDisplayName(def), value: held ? held.stacks ?? 1 : 0, max: max ?? 1 });
}

/** The ability's name and count on one row, the name cut short to keep the count whole; the full name over the count where there is room. */
function abilityNote(id: Id, level: number, count: string): { note: TextChunk[]; roomy?: SidebarGroup["roomy"] } {
  const row = (indent: string, text: string) => [plainChunk(indent), colorChunk(text, PALETTE.title)];
  const full = `${ABILITY_ICON} ${abilityName(id, level)}`;
  const over = 2 + full.length + count.length - (PARTY_PANEL_WIDTH - 2);
  if (over <= 0 || !count) return { note: row("  ", full + count) };
  const name = `${ABILITY_ICON} ${getAbility(id).name}`;
  const suffix = full.slice(name.length);
  const note = row("  ", `${name.slice(0, name.length - over - 1).trimEnd()}…${suffix}${count}`);
  return { note, roomy: { note, rows: [row("  ", full), row("    ", count.trimStart())] } };
}

function characterLines(game: Game, c: Character, satiety: number, fight: ShownFight): SidebarGroup {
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
  if (c.dice !== undefined) fearLine.push(plainChunk("  "), colorChunk(t("ui.diceStat", { count: c.dice, max: diceCap(c) }), PALETTE.title));
  const counted = countedStatusIds(c);
  for (const id of counted) fearLine.push(plainChunk("  "), colorChunk(counterText(c, id), PALETTE.title));

  const counter = shownCounter(c, fight.combat);
  let counterSuffix = "";
  if (counter) {
    const value = fight.snapshots?.get(c.id)?.counter ?? counter.value;
    // A drill's number says little without the position it stands for.
    const position = drillPositionName(c, value);
    counterSuffix = t("ui.abilityCounterSuffix", { value: position ? `${position} ${value}` : value, max: counter.max });
  }
  const ability = c.equippedAbilityId ? abilityNote(c.equippedAbilityId, c.equippedAbilityLevel ?? 0, counterSuffix) : undefined;
  const artifactLines: TextChunk[][] = c.equippedArtifacts.map((instance) => [plainChunk("  "), colorChunk(`${ARTIFACT_ICON} ${artifactInstanceName(instance)}`, PALETTE.title)]);
  const buffLines: TextChunk[][] = [];
  const debuffLines: TextChunk[][] = [];
  for (const eff of c.activeStatusEffects) {
    if (eff.statusEffectId === BALANCE.gatekeeper.blessingStatusId) continue;
    if (counted.includes(eff.statusEffectId)) continue;
    const lines = isHelpfulStatusEffect(getStatusEffect(eff.statusEffectId)) ? buffLines : debuffLines;
    lines.push(statusLine(eff));
  }
  const { shape, overlay } = c.form ?? {};
  const formLines: TextChunk[][] = shape
    ? [[plainChunk("  "), colorChunk([getForm(shape.formId).name, ...(overlay ? [`${getForm(overlay.formId).name}${statusTurnsSuffix(overlay.turnsRemaining)}`] : [])].join(", "), PALETTE.mp)]]
    : [];
  const noteLines = [...(ability ? [ability.note] : []), ...artifactLines, ...formLines, ...buffLines, ...debuffLines];

  const summonLines: TextChunk[][] = game.ctx.summons
    .filter((s) => s.ownerId === c.id && s.hp > 0)
    .flatMap((s) => [
      [
        plainChunk("  "),
        colorChunk(`${SUMMON_ICON} ${s.name}:`, PALETTE.title),
        plainChunk(" "),
        colorChunk(t("ui.statValueSuffix", { cur: s.hp, max: s.maxHp }), hpColorFor(s.hp, s.maxHp)),
      ],
      ...(getSummonArchetype(s.archetypeId).passive ? [] : [[plainChunk("    "), colorChunk(t("ui.summonActionsLeft", { left: fight.snapshots?.get(s.id)?.actionsLeft ?? s.maxActions - s.actionsTaken }), PALETTE.dim)]]),
    ]);

  return { core: [line1, hpLine, mpLine, fearLine], notes: [...noteLines, ...summonLines], roomy: ability?.roomy };
}

export function partyPanelLines(game: Game, fight: ShownFight, satiety: number, height: number): TextChunk[][] {
  const groups = game.state.party.map((c) => {
    const view = fight.snapshots?.get(c.id);
    return characterLines(
      game,
      view
        ? { ...c, hp: view.hp, maxHp: view.maxHp ?? c.maxHp, isAlive: view.isAlive, level: view.level ?? c.level, mp: view.mp ?? c.mp, maxMp: view.maxMp ?? c.maxMp, survival: { ...c.survival, fear: view.fear ?? c.survival.fear }, activeStatusEffects: view.activeStatusEffects ?? c.activeStatusEffects, form: view.form }
        : c,
      satiety,
      fight
    );
  });
  return sidebarLines(groups, height, true);
}

/** Names the Gatekeeper's blessing while the party carries it. */
export function partyPanelTitle(game: Game, fight: ShownFight): string {
  const blessing = game.state.party.flatMap((c) => fight.snapshots?.get(c.id)?.activeStatusEffects ?? c.activeStatusEffects)
    .find((status) => status.statusEffectId === BALANCE.gatekeeper.blessingStatusId);
  return blessing
    ? `${t("ui.panelParty")} · ${statusLabel(getStatusEffect(blessing.statusEffectId), blessing)}${statusTurnsSuffix(blessing.turnsRemaining)}`
    : t("ui.panelParty");
}

export function toxicityChunks(value: number, max: number): TextChunk[] {
  const full = value >= max;
  return [colorChunk(t("ui.toxicityStat", { value, max }), full ? PALETTE.fearPanic : PALETTE.mp), ...(full ? [colorChunk(t("ui.toxicityReactive"), PALETTE.fearPanic)] : [])];
}

export function monsterPanelLines(game: Game, fight: ShownFight, height: number): TextChunk[][] {
  const s = game.state;
  if (!fight.combat) {
    const room = getRoom(s.floor, s.currentRoomId);
    if (room.type !== "combat" && room.type !== "boss") {
      return [[colorChunk(t("ui.noMonsters"), PALETTE.dim)]];
    }
    return [[colorChunk(room.cleared ? t("ui.roomSafe") : t("ui.notEncounteredDot"), PALETTE.dim)]];
  }
  const toxicityMax = toxicityCap(s.party);
  const groups = shownMonstersOf(game, fight).map((m): SidebarGroup => {
    const view = fight.snapshots?.get(m.id);
    const hp = view?.hp ?? m.hp;
    const style = monsterStyle(m);
    if (hp <= 0) {
      return { core: [[chip(style.abbr, PALETTE.dead), plainChunk(t("ui.monsterDefeatedSuffix", { name: m.name }))]], notes: [] };
    }
    const maxHp = view?.maxHp ?? m.maxHp;
    const bars = m.tier === "boss" ? getArchetype(m.archetypeId).bars : undefined;
    const barIndex = view?.barIndex ?? m.barIndex ?? 0;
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
    const activeStatusEffects = view?.activeStatusEffects ?? m.activeStatusEffects;
    const shell = view?.shell ?? m.shell;
    if (shell) {
      const shield = activeStatusEffects.find(s => s.shieldRemaining !== undefined);
      core.push([
        plainChunk("  "),
        shield
          ? colorChunk(t("ui.shellIntact", { hp: shield.shieldRemaining!, max: shield.shieldMax! }), PALETTE.mp)
          : colorChunk(t("ui.shellBroken"), PALETTE.fearPanic),
      ]);
    }
    const telegraph = m.tier === "boss" ? getBossTelegraph(getArchetype(m.archetypeId), barIndex) : undefined;
    if (telegraph) {
      const filled = Math.min(view?.telegraphMeter ?? m.telegraphMeter ?? 0, telegraph.meterLength);
      core.push([
        plainChunk("  "),
        colorChunk(t("ui.telegraphMeterFilled").repeat(filled), PALETTE.fearPanic),
        colorChunk(t("ui.telegraphMeterEmpty").repeat(telegraph.meterLength - filled), PALETTE.dim),
      ]);
    }
    const threads = view ? view.threads : threadsOn(m, s.party, fight.combat!);
    if (threads?.held) core.push([plainChunk("  "), colorChunk(t("ui.threadStat", threads), PALETTE.title)]);
    if (toxicityMax !== undefined) {
      const value = view ? view.toxicity ?? 0 : m.toxicity?.value ?? 0;
      core.push([plainChunk("  "), ...toxicityChunks(value, toxicityMax)]);
    }
    const notes = activeStatusEffects.map(statusLine);
    return { core, notes };
  });
  return groups.length > 0 ? sidebarLines(groups, height) : [[colorChunk(t("ui.noMoreMonsters"), PALETTE.dim)]];
}
