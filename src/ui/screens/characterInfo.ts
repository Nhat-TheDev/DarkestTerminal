import { BALANCE } from "../../data/balanceConfig";
import type { KeyEvent, StyledText, TextChunk } from "@opentui/core";
import type { Game } from "../../engine/game";
import type { UiState } from "../state";
import { PALETTE, colorChunk, boldColorChunk, plainChunk, joinLines, hpColorFor } from "../theme";
import type { ScreenContext } from "./context";
import { digitHint } from "../keyHints";
import { getReligion } from "../../data/religions";
import { CLASSES, getClass, getSkill, passiveRankDef, rankTokenCostAtRank, passivePartyResource } from "../../data/classes";
import type { ActiveStatusEffect, Character, CharacterForm, CombatStat, Id, PassiveRankDefinition, PassiveSkillDefinition, Summon } from "../../types";
import { artifactInstanceName, getArtifactAtGrade, formatEquippedArtifactEffect } from "../../data/artifacts";
import { getStatusEffect, statusDisplayName, formatStatusEffectMechanics, COMBAT_STAT_LABEL } from "../../data/statusEffects";
import { abilityName, getAbilityAtLevel, formatAbilityEffect } from "../../data/abilities";
import { wrapText } from "../layout";
import { formatFormMechanics, getForm } from "../../data/forms";
import { initiativeBonus } from "../../engine/combat";
import { activeStatusCombatStatSum, characterStatBreakdown, type StatBreakdown } from "../../engine/party";
import { getSummonArchetype, getSummonSkill } from "../../data/summons";
import { t } from "../../data/strings";
import { lastsWholeFight, statusLabel } from "./combat";
import { skillLines, speedInitiativeRows, statRows } from "./monsterInfo";

export type CharacterInfoUiState = Extract<UiState, { kind: "characterInfo" }>;

/** Digit keys stop at 9. */
const MAX_PICKS = 9;

/** Living minions in party order, numbered after the party on the picker. */
export function livingMinions(game: Game): Summon[] {
  const party = game.state.party;
  return party.flatMap((c) => game.ctx.summons.filter((s) => s.ownerId === c.id && s.hp > 0)).slice(0, Math.max(0, MAX_PICKS - party.length));
}

export function handleKey(ctx: ScreenContext, ui: CharacterInfoUiState, key: KeyEvent, digit: number | null): void {
  if (key.name === "escape" || key.name === "b") {
    ctx.setUi(ui.previousUi);
    return;
  }

  if (digit !== null && digit >= 1 && digit <= ctx.game.state.party.length + livingMinions(ctx.game).length) {
    ui.characterIndex = digit - 1;
  }
}

const signed = (amount: number): string => (amount > 0 ? "+" : "");

const statTag = (amount: number, color: string): TextChunk =>
  colorChunk(t("ui.characterInfoStatTag", { sign: signed(amount), amount }), color);

/** Fixed, not measured: the middle panel is 32 columns on a 100-column terminal, less the detail indent. */
const DETAIL_INDENT = 5;
const DETAIL_WIDTH = 32 - DETAIL_INDENT;
const MINION_STATS: { stat: CombatStat & keyof Summon; key: string }[] = [
  { stat: "attack", key: "ui.characterInfoStatAttack" },
  { stat: "defense", key: "ui.characterInfoStatDefense" },
  { stat: "magicPower", key: "ui.characterInfoStatMagicPower" },
  { stat: "speed", key: "ui.characterInfoStatSpeed" },
];

const detailLines = (text: string): TextChunk[][] =>
  wrapText(text, DETAIL_WIDTH).map((line) => [colorChunk(t("ui.characterInfoDetailLine", { text: line }), PALETTE.dim)]);

/** `level` limits the skills the text names to those learned by then. */
export function formatPassiveEffect(passive: PassiveSkillDefinition, rankDef: PassiveRankDefinition, level = rankDef.unlockLevel): string {
  const parts: string[] = [];
  if (rankDef.maxHpPercent !== undefined) {
    parts.push(t("passive.knightBuff", { maxHp: rankDef.maxHpPercent, defense: rankDef.defensePercent ?? 0, chance: rankDef.interceptWeakestChancePercent ?? 0 }));
  } else if (rankDef.interceptWeakestChancePercent !== undefined) {
    parts.push(t("passive.knightIntercept", { chance: rankDef.interceptWeakestChancePercent }));
  }
  if (rankDef.onHitStatusEffectId !== undefined) {
    const shredStat = getStatusEffect(rankDef.onHitStatusEffectId).perTurnEffects.find((e) => e.kind === "modifyCombatStat" && e.combatStat === "defense");
    const max = getStatusEffect(rankDef.onHitStatusEffectId).maxStacks ?? 1;
    parts.push(t("passive.mageShred", { flat: Math.abs(shredStat?.amount ?? 0), percent: Math.abs(shredStat?.minPercent ?? 0), max }));
  }
  if (rankDef.swiftVenomChancePercent !== undefined) {
    parts.push(t("passive.rogueSwiftVenom", { chance: rankDef.swiftVenomChancePercent }));
  }
  if (rankDef.exposureStatusEffectId !== undefined) {
    const resist = getStatusEffect(rankDef.exposureStatusEffectId).resistReductionPercent?.poison ?? 0;
    parts.push(t("passive.rogueExposure", { resist, turns: passive.swiftVenom!.exposureDurationTurns }));
  }
  if (rankDef.bonusPercent !== undefined) {
    parts.push(t("passive.roguePoisonBonus", { percent: rankDef.bonusPercent, flat: rankDef.bonusFlat ?? 0 }));
  }
  if (rankDef.healBoostPercent !== undefined) {
    parts.push(t("passive.acolyteHealBoost", { percent: rankDef.healBoostPercent }));
  }
  if (rankDef.formBonuses !== undefined) {
    parts.push(
      rankDef.formBonuses
        .map((b) => {
          const bits = [
            ...(b.maxHpPercent !== undefined ? [t("passive.formMaxHp", { percent: b.maxHpPercent })] : []),
            ...(b.healBoostPercent !== undefined ? [t("passive.formHealShield", { percent: b.healBoostPercent })] : []),
            ...(b.critChancePercent !== undefined ? [t("passive.formCrit", { percent: b.critChancePercent })] : []),
          ];
          return t("passive.formBonus", { name: b.name, bonuses: bits.join(", ") });
        })
        .join(" ")
    );
  }
  if (rankDef.debuffResistPercent !== undefined) {
    parts.push(t("passive.acolyteDebuffResist", { percent: rankDef.debuffResistPercent }));
  }
  parts.push(...woundGraceText(passive, rankDef, level), ...protectionText(passive, rankDef));
  if (rankDef.hpThresholdPercent !== undefined) {
    parts.push(
      t("passive.vikingBloodFury", {
        threshold: rankDef.hpThresholdPercent,
        effect: rankDef.thresholdStatusEffectId ? formatStatusEffectMechanics(getStatusEffect(rankDef.thresholdStatusEffectId)) : "",
        selfDamage: rankDef.selfDamagePerHitMaxHPPercent ?? 0,
      })
    );
  }
  if (rankDef.procChancePercent !== undefined) {
    parts.push(t("passive.formula", { rolls: rankDef.procRolls ?? 1, percent: rankDef.procChancePercent, turns: rankDef.durationTurns ?? 1 }));
  }
  if (rankDef.toxicityMax !== undefined && passive.toxicity) {
    parts.push(t("passive.toxicity", { max: rankDef.toxicityMax, hold: passive.toxicity.holdTurns, decay: passive.toxicity.decayPerTurn }));
  }
  if (passive.focus && rankDef.focusMax !== undefined) {
    const status = getStatusEffect(passive.focus.statusEffectId).name;
    const aoe = t("passive.focusAoe", { percent: passive.focus.aoeDamageScalePercent });
    parts.push(t("passive.focus", { gain: passive.focus.gainOnBasicAttackHit, status, max: rankDef.focusMax, damage: rankDef.focusDamagePercent ?? 0, aoe }));
    if (rankDef.focusCritChancePercent) parts.push(t("passive.focusCrit", { chance: rankDef.focusCritChancePercent, status, multiplier: rankDef.focusCritMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent }));
    if (rankDef.focusPerOverwatchCast) parts.push(t("passive.focusOverwatch", { gain: rankDef.focusPerOverwatchCast, status }));
    parts.push(t("passive.focusSpend", { lost: passive.focus.lostOnTotalMiss }));
    if (rankDef.focusKeptOnKill) parts.push(t("passive.focusKept", { count: rankDef.focusKeptOnKill, status }));
  }
  if (rankDef.dodgePercent !== undefined) {
    parts.push(t("passive.ninjaDodge", { percent: rankDef.dodgePercent }));
  }
  parts.push(...cloneText(passive, rankDef, level));
  if (rankDef.minionMaxHpPercent !== undefined) {
    const attack = rankDef.minionAttackPercent;
    parts.push(attack ? t("passive.summonerMinionBuff", { hp: rankDef.minionMaxHpPercent, attack }) : t("passive.summonerMinionHp", { hp: rankDef.minionMaxHpPercent }));
  }
  if (rankDef.maxActiveMinions !== undefined) {
    parts.push(t("passive.summonerMinionCap", { count: rankDef.maxActiveMinions }));
  }
  if (rankDef.faceWeights !== undefined && passive.faceStats) {
    const [first, second] = passive.faceStats.map((stat) => COMBAT_STAT_LABEL[stat]) as [string, string];
    parts.push(t("passive.jesterFace", { first, second, low: rankDef.faceWeights.low, high: rankDef.faceWeights.high }));
  }
  const hand = rankDef.unlocksDice ? CLASSES.find((cls) => cls.passiveSkill.id === passive.id)?.dice : undefined;
  if (hand) parts.push(t("passive.jesterDice", { start: hand.startCount, max: hand.maxCount }));
  const resource = passivePartyResource(passive, rankDef.unlockLevel);
  if (resource) {
    const absorb = resource.absorbedFearPercent > 0 ? t("passive.partyResourceAbsorb", { name: resource.name, share: resource.absorbedFearPercent, fear: resource.fearPerPoint }) : "";
    parts.push(
      t("passive.partyResource", {
        name: resource.name,
        start: resource.start,
        max: resource.max,
        absorb,
        drain: resource.drainPerHit,
        gain: resource.gainPerCast,
        power: rankDef.partyResourcePowerPercentPerPoint ?? 0,
      })
    );
  }
  if (rankDef.stackBurstPowerPercent !== undefined && passive.stackBurst) {
    const burst = passive.stackBurst;
    parts.push(
      t("passive.warlockStackBurst", {
        status: getStatusEffect(burst.statusEffectId).name,
        stacks: burst.atStacks,
        skill: getSkill(burst.skillId).name,
        percent: rankDef.stackBurstPowerPercent,
        removed: burst.removeStacks,
      })
    );
  }
  if (rankDef.deathSpreadChancePercentPerStack !== undefined && passive.deathSpread) {
    const spread = passive.deathSpread;
    parts.push(
      t("passive.warlockDeathSpread", { status: getStatusEffect(spread.statusEffectId).name, percent: rankDef.deathSpreadChancePercentPerStack, stacks: spread.stacks })
    );
  }
  if (passive.rankTokens) {
    const tokens = passive.rankTokens;
    const status = getStatusEffect(tokens.statusEffectId);
    if (rankDef.bonusRankTokenChancePercent) parts.push(t("passive.tokenBonus", { chance: rankDef.bonusRankTokenChancePercent, token: status.name }));
    if (rankDef.rankTokensOnKill) parts.push(t("passive.tokenKills", { gain: rankDef.rankTokensOnKill, token: status.name }));
    if (tokens.persistsBetweenCombats) parts.push(t("passive.tokenPersistent", { token: status.name }));
    if (tokens.upgradeCostsBySlot) parts.push(t("passive.tokenCosts", { costs: tokens.upgradeCostsBySlot.map((_, slot) => rankTokenCostAtRank(passive, rankDef, slot)).join(" / "), token: status.name }));
    parts.push(
      t("passive.rankTokens", { status: status.name, hit: tokens.gainOnBasicAttackHit, round: tokens.gainPerRound, max: status.maxStacks ?? 1, percent: tokens.overchargePercent })
    );
  }
  if (rankDef.maxSummonCores) parts.push(t("passive.coreCapacity", { max: rankDef.maxSummonCores }));
  if (rankDef.emergencyRepair && passive.rankTokens) {
    const repair = rankDef.emergencyRepair;
    parts.push(t("passive.emergencyRepair", { hp: repair.belowHpPercent, restore: repair.restorePercent, cost: repair.tokenCost, token: getStatusEffect(passive.rankTokens.statusEffectId).name, perRound: repair.perRound, perRoom: repair.perRoom }));
  }
  return parts.join(" ");
}

const learnedSkillNames = (ids: Id[], level: number): string =>
  ids.map(getSkill).filter((skill) => (skill.unlockLevel ?? 1) <= level).map((skill) => skill.name).join(", ");

function woundGraceText(passive: PassiveSkillDefinition, rankDef: PassiveRankDefinition, level: number): string[] {
  const sources = passive.woundGraceSources;
  const grace = rankDef.woundGrace;
  if (!sources || !grace) return [];
  const status = getStatusEffect(sources.statusEffectId).name;
  const keys = { target: "passive.graceTarget", weakest: "passive.graceWeakest", party: "passive.graceParty" } as const;
  const parts = (["target", "weakest", "party"] as const).flatMap((recipient) => {
    const skills = learnedSkillNames(sources.grants.filter((g) => g.recipient === recipient && g.fromRank <= rankDef.rank).map((g) => g.skillId), level);
    return skills ? [t(keys[recipient], { skills, status })] : [];
  });
  parts.push(t("passive.grace", { status, turns: grace.durationTurns, percent: grace.restorePercent, cap: grace.capMaxHpPercent }));
  if (grace.fearRelief) parts.push(t("passive.graceFear", { fear: grace.fearRelief }));
  return parts;
}

function cloneText(passive: PassiveSkillDefinition, rankDef: PassiveRankDefinition, level: number): string[] {
  const parts: string[] = [];
  if (rankDef.maxClones !== undefined) parts.push(t("passive.ninjaCloneCap", { max: rankDef.maxClones }));
  if (passive.echo && rankDef.echoPercent !== undefined) {
    const skills = learnedSkillNames(passive.echo.skillIds, level);
    parts.push(t("passive.ninjaEcho", { skills, percent: rankDef.echoPercent, ignore: passive.echo.ignoreDefensePercent }));
  }
  if (rankDef.secondCloneChancePercent !== undefined) parts.push(t("passive.ninjaBonusClone", { chance: rankDef.secondCloneChancePercent }));
  if (rankDef.cloneOnStealthBreak) parts.push(t("passive.ninjaStealthClone"));
  if (passive.substitution && rankDef.substitutionSelfPercent !== undefined) {
    parts.push(t("passive.ninjaSubstitution", { self: rankDef.substitutionSelfPercent, ally: rankDef.substitutionAllyPercent ?? 0, perRound: passive.substitution.perRound }));
  }
  return parts;
}

function protectionText(passive: PassiveSkillDefinition, rankDef: PassiveRankDefinition): string[] {
  const parts: string[] = [];
  const share = passive.damageShare;
  if (share && rankDef.sharePercent !== undefined) {
    const values = { percent: rankDef.sharePercent, below: share.allyBelowHpPercent, low: rankDef.shareLowHpPercent ?? rankDef.sharePercent, full: share.fullAtHpPercent, cap: rankDef.shareCapMaxHpPercent ?? 0, perRound: share.perRound };
    parts.push(t(values.low === values.percent ? "passive.shareFlat" : "passive.share", values));
  }
  if (rankDef.shareAttackerStatusId) {
    const def = getStatusEffect(rankDef.shareAttackerStatusId);
    parts.push(t("passive.shareAttacker", { status: statusDisplayName(def), turns: rankDef.shareAttackerStatusTurns ?? 0, effect: formatStatusEffectMechanics(def) }));
  }
  if (passive.fearReduction && rankDef.fearReductionPercent !== undefined) {
    parts.push(t("passive.fearReduction", { percent: rankDef.fearReductionPercent, low: rankDef.fearReductionLowHpPercent ?? rankDef.fearReductionPercent, full: passive.fearReduction.fullAtHpPercent }));
  }
  return parts;
}

/** Sources are told apart by colour alone; the base turns red while Exhausted scales it down. */
function statLines(name: string, stat: StatBreakdown, total: number): TextChunk[][] {
  const sources: TextChunk[] = [colorChunk(t("ui.characterInfoBaseTag", { base: stat.base }), stat.isExhausted ? PALETTE.hpLow : PALETTE.dim)];
  const push = (chunk: TextChunk) => {
    sources.push(plainChunk(" "));
    sources.push(chunk);
  };
  if (stat.artifact !== 0) push(statTag(stat.artifact, PALETTE.title));
  if (stat.ability !== 0) push(statTag(stat.ability, PALETTE.mp));
  if (stat.passive !== 0) push(statTag(stat.passive, PALETTE.passive));
  if (stat.boon !== 0) push(statTag(stat.boon, PALETTE.markerHealParty));
  if (stat.status !== 0) push(statTag(stat.status, stat.status > 0 ? PALETTE.hpHigh : PALETTE.hpLow));

  return [
    [boldColorChunk(t("ui.characterInfoStatLine", { stat: name.padEnd(12), total }), PALETTE.text)],
    [plainChunk("   "), ...sources],
  ];
}

function formLines({ shape, overlay }: CharacterForm): TextChunk[][] {
  const item = (id: Id, text: string): TextChunk[][] => {
    const mechanics = formatFormMechanics(getForm(id));
    return [[colorChunk(text, PALETTE.text)], ...(mechanics ? detailLines(mechanics) : [])];
  };
  return [
    [colorChunk(t("ui.characterInfoShapeLabel"), PALETTE.text)],
    ...item(shape.formId, t("ui.characterInfoListItem", { name: getForm(shape.formId).name })),
    ...(overlay ? item(overlay.formId, t("ui.characterInfoStatusItem", { name: getForm(overlay.formId).name, turns: overlay.turnsRemaining })) : []),
    [],
  ];
}

function statusLines(effects: ActiveStatusEffect[]): TextChunk[][] {
  const lines: TextChunk[][] = [[colorChunk(t("ui.characterInfoStatusLabel"), PALETTE.text)]];
  if (effects.length === 0) {
    lines.push([colorChunk(t("ui.characterInfoNone"), PALETTE.dim)]);
    return lines;
  }
  for (const active of effects) {
    const def = getStatusEffect(active.statusEffectId);
    // Ranked variants share `def.name`.
    const name = statusLabel(def, active);
    lines.push([
      colorChunk(
        active.turnsRemaining === undefined
          ? t("ui.characterInfoListItem", { name })
          : lastsWholeFight(active.turnsRemaining)
            ? `${t("ui.characterInfoListItem", { name })}${t("ui.statusLastsFightSuffix")}`
            : t("ui.characterInfoStatusItem", { name, turns: active.turnsRemaining }),
        PALETTE.text
      ),
    ]);
    // `appliedAmounts` carries a stat delta or floor resolved at cast time.
    lines.push(...detailLines(formatStatusEffectMechanics(def, { applied: active.appliedAmounts })));
  }
  return lines;
}

function pickerLines(game: Game, minions: Summon[], selected: number): TextChunk[][] {
  const party = game.state.party;
  const entry = (i: number, name: string, color: string): TextChunk => {
    const label = t("ui.characterInfoPartyPickerEntry", { index: i + 1, name });
    return i === selected ? boldColorChunk(label, PALETTE.title) : colorChunk(label, color);
  };
  const row = (entries: TextChunk[]): TextChunk[] => entries.flatMap((chunk, i) => (i > 0 ? [plainChunk("  "), chunk] : [chunk]));
  const lines = [row(party.map((member, i) => entry(i, member.name, member.isAlive ? PALETTE.dim : PALETTE.dead)))];
  if (minions.length > 0) {
    lines.push([colorChunk(t("ui.characterInfoMinionsLabel"), PALETTE.dim), ...row(minions.map((m, i) => entry(party.length + i, m.name, PALETTE.dim)))]);
  }
  return lines;
}

/** Speed and what the actions queued this round add to it. */
function initiativeLines(game: Game, character: Character): TextChunk[][] {
  const { combat } = game.state;
  const bonus = combat ? initiativeBonus({ kind: "character", id: character.id }, combat) : 0;
  return [
    [boldColorChunk(t("ui.characterInfoStatLine", { stat: t("ui.characterInfoStatInitiative").padEnd(12), total: character.speed + bonus }), PALETTE.text)],
    [plainChunk("   "), colorChunk(t("ui.characterInfoSpeedTag", { speed: character.speed }), PALETTE.dim), ...(bonus ? [plainChunk(" "), statTag(bonus, PALETTE.hpHigh)] : [])],
  ];
}

function minionLines(game: Game, summon: Summon): TextChunk[][] {
  const owner = game.state.party.find((c) => c.id === summon.ownerId);
  const skills = (getSummonArchetype(summon.archetypeId).signatureSkillIds ?? []).map(getSummonSkill);
  return [
    [colorChunk(t("ui.characterInfoMinionHeading", { name: summon.name, owner: owner?.name ?? "" }), PALETTE.title)],
    [colorChunk(t("ui.characterInfoHp", { hp: summon.hp, maxHp: summon.maxHp }), hpColorFor(summon.hp, summon.maxHp))],
    ...(getSummonArchetype(summon.archetypeId).passive ? [] : [[colorChunk(t("ui.summonActionsLeft", { left: summon.maxActions - summon.actionsTaken }), PALETTE.text)]]),
    [],
    ...MINION_STATS.flatMap(({ stat, key }) => {
      const status = activeStatusCombatStatSum(summon, stat);
      return statRows(t(key), String(summon[stat]), summon[stat] - status, status, PALETTE.text);
    }),
    ...speedInitiativeRows(summon.speed),
    [],
    ...skillLines(skills, (skill) => t("ui.monsterSkillReady", { name: skill.name }), DETAIL_INDENT + DETAIL_WIDTH, true),
    [],
    ...statusLines(summon.activeStatusEffects),
  ];
}

export function renderMain(game: Game, ui: CharacterInfoUiState): StyledText | string {
  const party = game.state.party;
  const minions = livingMinions(game);
  // A minion that died or was dismissed while its page was open falls back to the first character.
  const selected = ui.characterIndex < party.length + minions.length ? ui.characterIndex : 0;
  const picker = pickerLines(game, minions, selected);
  if (selected >= party.length) return joinLines([...picker, ...minionLines(game, minions[selected - party.length]!)]);

  const character = party[selected];
  if (!character) return t("ui.characterInfoInvalidIndex");

  const cls = getClass(character.classId);
  const stats = characterStatBreakdown(character, game.state.satiety, game.state.boon);
  const boonReligion = game.state.boon ? getReligion(game.state.boon.religionId) : null;

  const lines: TextChunk[][] = [
    ...picker,
    [colorChunk(t("ui.characterInfoHeading", { name: character.name, level: character.level, cls: cls.name }), PALETTE.title)],
    [colorChunk(t("ui.characterInfoReligion", { name: getReligion(cls.religionId).name }), getReligion(cls.religionId).style.color)],
    ...(boonReligion ? [[colorChunk(t("ui.activeTempleBoon", { religion: boonReligion.name }), boonReligion.style.color)]] : []),
    [
      colorChunk(t("ui.characterInfoHp", { hp: character.hp, maxHp: character.maxHp }), hpColorFor(character.hp, character.maxHp)),
      colorChunk(t("ui.characterInfoMp", { mp: character.mp, maxMp: character.maxMp }), PALETTE.mp),
    ],
    [],
    ...statLines(t("ui.characterInfoStatMaxHp"), stats.maxHp, character.maxHp),
    ...statLines(t("ui.characterInfoStatMaxMp"), stats.maxMp, character.maxMp),
    ...statLines(t("ui.characterInfoStatAttack"), stats.attack, character.attack),
    ...statLines(t("ui.characterInfoStatDefense"), stats.defense, character.defense),
    ...statLines(t("ui.characterInfoStatMagicPower"), stats.magicPower, character.magicPower),
    ...statLines(t("ui.characterInfoStatSpeed"), stats.speed, character.speed),
    ...initiativeLines(game, character),
    ...statLines(t("ui.characterInfoStatAccuracy"), stats.accuracy, character.accuracy),
    ...statLines(t("ui.characterInfoStatAggro"), stats.aggro, character.aggro),
    [],
    [colorChunk(t("ui.characterInfoPassiveLabel"), PALETTE.title)],
  ];

  // Rank 0 opens at level 1, so every character holds a rank.
  const rankDef = passiveRankDef(cls.passiveSkill, character.level)!;
  lines.push([colorChunk(t("ui.characterInfoPassiveItemRanked", { name: cls.passiveSkill.name, rank: rankDef.rank }), PALETTE.text)]);
  lines.push(...detailLines(formatPassiveEffect(cls.passiveSkill, rankDef, character.level)));
  const nextRank = cls.passiveSkill.ranks.find((r) => r.rank === rankDef.rank + 1);
  // Rank 0 also says what the first upgrade opens.
  if (nextRank && rankDef.rank === 0) {
    lines.push(...detailLines(t("ui.characterInfoPassiveOpens", { level: nextRank.unlockLevel })));
    lines.push(...detailLines(formatPassiveEffect(cls.passiveSkill, nextRank)));
  } else if (nextRank) lines.push(...detailLines(t("ui.characterInfoPassiveNextRank", { level: nextRank.unlockLevel })));

  lines.push([]);
  lines.push([colorChunk(t("ui.characterInfoArtifactsLabel"), PALETTE.title)]);

  if (character.equippedArtifacts.length === 0) {
    lines.push([colorChunk(t("ui.characterInfoNone"), PALETTE.dim)]);
  } else {
    for (const instance of character.equippedArtifacts) {
      const artifact = getArtifactAtGrade(instance.artifactId, instance.grade);
      lines.push([colorChunk(t("ui.characterInfoListItem", { name: artifactInstanceName(instance) }), PALETTE.text)]);
      lines.push(...detailLines(formatEquippedArtifactEffect(artifact, character, game.state.party)));
    }
  }

  lines.push([]);
  lines.push([colorChunk(t("ui.characterInfoAbilityLabel"), PALETTE.mp)]);
  if (character.equippedAbilityId) {
    const level = character.equippedAbilityLevel ?? 0;
    lines.push([colorChunk(t("ui.characterInfoListItem", { name: abilityName(character.equippedAbilityId, level) }), PALETTE.text)]);
    lines.push(...detailLines(formatAbilityEffect(getAbilityAtLevel(character.equippedAbilityId, level))));
  } else {
    lines.push([colorChunk(t("ui.characterInfoNone"), PALETTE.dim)]);
  }

  lines.push([]);
  if (character.form) lines.push(...formLines(character.form));
  lines.push(...statusLines(character.activeStatusEffects));

  return joinLines(lines);
}

export function renderFooter(_ui: CharacterInfoUiState, game: Game): string {
  return digitHint("ui.characterInfoFooter", game.state.party.length + livingMinions(game).length);
}
