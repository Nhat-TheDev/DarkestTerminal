import type { SkillEffect } from "../../src/types";
import { formatNumber, showValue } from "./format";
import { rankNumeral, STATUS_EFFECTS } from "../../src/data/statusEffects";

export function joinRanks(values: readonly string[]): string {
  return values.every((value) => value === values[0]) ? values[0]! : values.join(" / ");
}

export type OffenseStat = "ATK" | "MAG";

const percent = (rate: number) => formatNumber(rate * 100);

/** A field with no wording is printed as `name value`, never dropped, so new data still shows up in the docs. */
export function describeEffect(ranks: readonly SkillEffect[], offenseStat: OffenseStat): string {
  const first = ranks[0]!;
  if (ranks.some((effect) => effect.kind !== first.kind)) {
    throw new Error(`an effect changes kind between ranks (${ranks.map((effect) => effect.kind).join(", ")})`);
  }
  const used = new Set<string>(["kind", "animation"]);
  const across = (pick: (effect: SkillEffect) => string | undefined): string | undefined => {
    const values = ranks.map(pick);
    return values.every((value) => value === undefined) ? undefined : joinRanks(values.map((value) => value ?? "—"));
  };
  const field = <K extends keyof SkillEffect>(key: K, format: (value: NonNullable<SkillEffect[K]>) => string): string | undefined => {
    used.add(key);
    return across((effect) => (effect[key] === undefined ? undefined : format(effect[key] as NonNullable<SkillEffect[K]>)));
  };

  const rate = (key: "chance" | "critChance" | "extraHitChance", label: (joined: string) => string): string | undefined => {
    used.add(key);
    const joined = across((effect) => (effect[key] === undefined ? undefined : percent(effect[key])));
    return joined === undefined ? undefined : label(joined);
  };

  const rankOdds = (): string | undefined => {
    const joined = field("rankWeights", (weights) => weights.map(formatNumber).join("/"));
    const levels = Math.max(0, ...ranks.map((effect) => effect.rankWeights?.length ?? 0));
    const numerals = Array.from({ length: levels }, (_, index) => rankNumeral(index + 1)).join("/");
    return joined === undefined ? undefined : `level ${numerals} odds ${joined}%`;
  };

  const amountOf = (key: "critMultiplierPercent" | "ignoreDefensePercent" | "lifestealPercent" | "maxHpPercent" | "minPercent" | "percentOfCurrent", label: (joined: string) => string): string | undefined => {
    used.add(key);
    const joined = across((effect) => (effect[key] === undefined ? undefined : formatNumber(effect[key])));
    return joined === undefined ? undefined : label(joined);
  };

  const amount = () => field("amount", formatNumber) ?? "0";
  const multiplier = () => field("offenseMultiplierPercent", formatNumber) ?? "100";
  let head: string;
  switch (first.kind) {
    case "damage":
      used.add("scalesWithAttackAndMagic");
      head = `damage ${amount()} + ${multiplier()}% ${ranks.some((effect) => effect.scalesWithAttackAndMagic) ? "ATK+MAG" : offenseStat}`;
      break;
    case "heal": {
      // Only a heal that names its offense multiplier scales off magic power; one without (or at 0) is a flat or max-HP heal.
      const scales = ranks.some((effect) => (effect.offenseMultiplierPercent ?? 0) > 0);
      head = scales ? `heal ${amount()} + ${multiplier()}% MAG` : `heal ${amount()}`;
      if (!scales) used.add("offenseMultiplierPercent");
      break;
    }
    case "applyStatusEffect": {
      used.add("statusEffectId").add("alsoApplyStatusEffectIds").add("statusByTargetRole");
      const byRole = field("statusByTargetRole", ({ attack, magic, guard }) => `attack ${attack} / magic ${magic} / guard ${guard}`);
      const ids = across((effect) => [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].join(" + "));
      head = byRole === undefined ? `status ${ids}` : `status by role: ${byRole}`;
      break;
    }
    case "modifyStat":
      head = `${field("stat", String)} ${field("amount", formatNumber)}`;
      break;
    case "modifyCombatStat":
      head = `${field("combatStat", String)} ${field("amount", formatNumber)}`;
      break;
    case "removeStatusEffect":
      used.add("removesHarmfulDots");
      head = ranks.some((effect) => effect.removesHarmfulDots) ? "remove every harmful damage-over-time status" : `remove ${field("statusEffectId", String) ?? "one harmful status"}`;
      break;
    case "summon": {
      const cast = field("summonCastId", String);
      const pool = field("summonCastIds", (ids) => `one of ${ids.join(" / ")}`);
      head = `summon ${cast ?? pool}`;
      break;
    }
    case "shiftForm": {
      used.add("formChoices");
      const choices = (first.formChoices ?? []).map((choice, index) => {
        const buffs = joinRanks(ranks.map((effect) => effect.formChoices?.[index]?.buffStatusId ?? "—"));
        return `${choice.formId} (${buffs})`;
      });
      const lasts = joinRanks(ranks.map((effect) => formatNumber(effect.formChoices?.[0]?.buffDurationTurns ?? 1)));
      head = `shape of the caster's choice, buff for ${lasts} turns: ${choices.join(", ")}`;
      break;
    }
    case "overlayForm":
      used.add("formId");
      head = `overlay ${across((effect) => effect.formId ?? "")} on the shape worn`;
      break;
    case "placeFieldStatus":
      used.add("statusEffectId");
      head = `lay on the field: status ${across((effect) => effect.statusEffectId ?? "")}`;
      break;
    case "detonateDevices":
      head = "set off your bombs, mines and summoned automata";
      break;
    case "commandSummons":
      head = `cast one minion's signature skill as your own, off MAG, at ${field("powerPercent", formatNumber) ?? "100"}% of its damage and healing`;
      break;
    case "throwDice":
      head = `every die in hand: ${amount()} + ${multiplier()}% ${offenseStat} each`;
      break;
    case "restoreMp":
    case "summonMonster":
      head = `${first.kind}${first.amount === undefined ? "" : ` ${amount()}`}`;
      break;
    default:
      throw new Error(`Unsupported effect: ${first.kind satisfies never}`);
  }

  const duration = first.kind === "applyStatusEffect" || first.kind === "placeFieldStatus" || first.kind === "overlayForm" ? (field("durationTurns", formatNumber) ?? "1") : undefined;
  const endsWithOverlay = first.kind === "applyStatusEffect" && STATUS_EFFECTS.find((s) => s.id === first.statusEffectId)?.shield?.endsWithOverlay;
  const qualifiers: (string | undefined)[] = [
    endsWithOverlay ? "until Brass Shell ends" : duration === undefined ? undefined : duration === "1" ? "1 turn" : `${duration} turns`,
    field("appliesToRelation", (relation) => (relation === "ally" ? "on allies" : "on enemies")),
    field("target", (target) => (target === "randomOtherEnemy" ? "on a random other enemy" : `target ${target}`)),
    field("damageType", String),
    rate("chance", (joined) => `${joined}% chance`),
    rate("critChance", (joined) => `crit ${joined}%`),
    amountOf("critMultiplierPercent", (joined) => `crit x${joined}%`),
    rate("extraHitChance", (joined) => `${joined}% extra hit`),
    field("hitCountRange", ({ min, max }) => `${min}–${max} hits`),
    field("hitCount", (count) => `${count} hits`),
    field("onHitStatus", ({ statusEffectId, chance, durationTurns }) => `${percent(chance)}% ${statusEffectId} per hit (${durationTurns} turns)`),
    field("scalesWithStatusStacks", ({ statusEffectId, percentPerStack }) => `+${formatNumber(percentPerStack)}% per ${statusEffectId} stack`),
    field("scalesWithDebuffCount", ({ percentPerDebuff }) => `+${formatNumber(percentPerDebuff)}% per debuff on the target`),
    field("scalesWithAllyCount", ({ percentPerAlly }) => `+${formatNumber(percentPerAlly)}% per living ally`),
    field("scalesWithEnemyCount", ({ percentPerExtraEnemy, maxPercent }) => `+${formatNumber(percentPerExtraEnemy)}% per extra enemy, up to +${formatNumber(maxPercent)}%`),
    field("summonedMonsterDamagePercent", (value) => `${formatNumber(value)}% damage to summoned monsters`),
    field("damageRollFaces", (faces) => `die faces ${faces.map((face) => `${formatNumber(face)}%`).join("/")}`),
    rankOdds(),
    field("onReaction", ({ chance, rankWeights, precededBy, extraHits }) => `on reaction: ${[
      chance === undefined ? "" : `${percent(chance)}% chance`,
      rankWeights ? `level odds ${rankWeights.map(formatNumber).join("/")}%` : "",
      precededBy ? `${precededBy.statusEffectId} goes on first (${formatNumber(precededBy.durationTurns)} turns)` : "",
      extraHits ? `${formatNumber(extraHits)} more hits` : "",
    ].filter(Boolean).join(", ")}`),
    field("excludesCaster", (value) => (value ? "not on the caster" : "")),
    field("stackCount", ({ min, max }) => (min === max ? `${formatNumber(min)} stacks` : `${formatNumber(min)}–${formatNumber(max)} stacks`)),
    field("overflowDamage", ({ amount, offenseMultiplierPercent, maxHitsPerTarget }) => `each stack past the cap strikes another enemy for ${formatNumber(amount)} + ${formatNumber(offenseMultiplierPercent)}% ${offenseStat}, at most ${formatNumber(maxHitsPerTarget)}× each`),
    field("stacks", (value) => `${formatNumber(value)} stack`),
    field("casterMaxHpPercent", (value) => `+${formatNumber(value)}% of the caster's max HP`),
    field("lowHpHealBonus", ({ maxBonusPercent, fullBonusBelowHpPercent }) => `up to +${formatNumber(maxBonusPercent)}% as the target's HP falls to ${formatNumber(fullBonusBelowHpPercent)}%`),
    field("highFearHealBonus", ({ maxBonusPercent, fullBonusAtFear }) => `up to +${formatNumber(maxBonusPercent)}% as the target's fear rises to ${formatNumber(fullBonusAtFear)}`),
    amountOf("ignoreDefensePercent", (joined) => `ignores ${joined}% defense`),
    amountOf("lifestealPercent", (joined) => `${joined}% lifesteal`),
    field("lifestealPartySharePercent", (value) => `the rest of the party heals ${formatNumber(value)}% of the lifesteal`),
    field("repeatsOnChannelPulse", (value) => (value ? "repeats on each channel pulse" : "")),
    amountOf("maxHpPercent", (joined) => `${joined}% max HP`),
    amountOf("minPercent", (joined) => `min ${joined}%`),
    amountOf("percentOfCurrent", (joined) => `${joined}% of current`),
    field("excludesSummonTargets", (value) => (value ? "not on summons" : "")),
    field("healOnApply", (value) => (value ? "also heals for one tick immediately" : "")),
    field("linksToCasterSummon", (value) => (value ? "lasts while the summon lives" : "")),
  ];
  const unknown = new Set(ranks.flatMap((effect) => Object.keys(effect)).filter((key) => !used.has(key)));
  for (const key of unknown) {
    const value = across((effect) => {
      const raw = (effect as unknown as Record<string, unknown>)[key];
      return raw === undefined ? undefined : showValue(raw);
    });
    qualifiers.push(`${key} ${value}`);
  }

  const shown = qualifiers.filter((part): part is string => part !== undefined && part !== "");
  return shown.length === 0 ? head : `${head} (${shown.join(", ")})`;
}

export function describeEffects(byRank: readonly (readonly SkillEffect[])[], offenseStat: OffenseStat): string[] {
  const count = Math.max(0, ...byRank.map((effects) => effects.length));
  const each = Array.from({ length: count }, (_, index) =>
    describeEffect(
      byRank.map((effects) => effects[index]).filter((effect): effect is SkillEffect => effect !== undefined),
      offenseStat,
    ),
  );
  const out: string[] = [];
  for (let i = 0; i < each.length; ) {
    let run = 1;
    while (each[i + run] === each[i]) run++;
    out.push(run === 1 ? each[i]! : `${each[i]!} ×${run}`);
    i += run;
  }
  return out;
}
