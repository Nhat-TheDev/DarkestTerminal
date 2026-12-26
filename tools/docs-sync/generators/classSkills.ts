import type { SkillDefinition } from "../../../src/types";
import { describeEffects, joinRanks } from "../effects";
import { formatNumber } from "../format";
import type { GeneratorSpec } from "../types";

function modifiers(skill: SkillDefinition): string[] {
  const out: string[] = [];
  const conditional = skill.conditionalBonus;
  if (conditional) {
    const consumes = conditional.consumesStatus ? ", consumes it" : "";
    out.push(`with status ${conditional.requiresStatusId}: ignores ${formatNumber(conditional.ignoreDefensePercentBonus)}% defense${consumes}`);
  }
  const execute = skill.executeBonus;
  if (execute) {
    const bonus: string[] = [];
    if (execute.bonusDamageFlat !== undefined) bonus.push(`+${formatNumber(execute.bonusDamageFlat)} damage`);
    if (execute.bonusDamagePercent !== undefined) bonus.push(`+${formatNumber(execute.bonusDamagePercent)}% damage`);
    out.push(`below ${formatNumber(execute.hpPercentThreshold)}% HP: ${bonus.join(", ")}`);
  }
  const lowHp = skill.casterHpBelowBonus;
  if (lowHp) {
    const lifesteal = lowHp.lifestealPercent ? `, ${formatNumber(lowHp.lifestealPercent)}% lifesteal` : "";
    out.push(`caster below ${formatNumber(lowHp.hpPercentThreshold)}% HP: +${formatNumber(lowHp.offenseMultiplierPercentBonus)}% offense${lifesteal}`);
  }
  const coin = skill.coinFlip;
  if (coin) {
    const statuses = (coin.loseSelfStatuses ?? []).map((s) => `status ${s.statusEffectId} on the caster (${formatNumber(s.durationTurns)} turns)`);
    const lose = ["no damage", ...statuses, ...(coin.resetCooldownOnLose ? ["cooldown reset"] : [])].join(", ");
    out.push(`die gamble: ${formatNumber(coin.winFromFace)}–${formatNumber(coin.sides)} on a d${formatNumber(coin.sides)} resolves, on a loss ${lose}`);
  }
  const toxicity = skill.toxicity;
  if (toxicity) {
    const bonus = toxicity.reaction.procChanceBonusPercent ? ` (+${formatNumber(toxicity.reaction.procChanceBonusPercent)} points on each Formula roll)` : "";
    out.push(`Toxicity +${formatNumber(toxicity.build)}, or −${formatNumber(toxicity.spend)} on the reaction ${toxicity.reaction.name}${bonus}`);
  }
  const die = skill.die;
  const bonus = die?.preferredFaceBonus ? `, +${formatNumber(die.preferredFaceBonus)} points on the preferred face` : "";
  if (die?.chanceShift) out.push(`die shifts ${die.chanceShift.statusEffectId} chance by ${die.chanceShift.points.map(formatNumber).join("/")} points${bonus}`);
  if (die?.potencyPercents) out.push(`die sets the status at ${die.potencyPercents.map((p) => `${formatNumber(p)}%`).join("/")} strength${bonus}`);
  if (skill.preferredFace) out.push(`preferred face ${skill.preferredFace}`);
  if (skill.grantsDice) out.push(`+${formatNumber(skill.grantsDice)} dice`);
  if (skill.alwaysHits) out.push("cannot miss or be dodged");
  if (skill.hpCost) out.push(`HP cost ${formatNumber(skill.hpCost.atFullHpPercent)}% max HP at full health, down to ${formatNumber(skill.hpCost.atLowHpPercent)}% below ${formatNumber(skill.hpCost.lowHpBelowPercent)}%`);
  if (skill.targetsOtherAlliesOnly) out.push("not on the caster");
  if (skill.allyTurnOrderBonus) out.push(`the rest of the party +${formatNumber(skill.allyTurnOrderBonus)} speed for turn order this round`);
  if (skill.turnOrderSpeedBonus) out.push(`+${formatNumber(skill.turnOrderSpeedBonus)} speed for turn order this round`);
  return out;
}

function flags(skill: SkillDefinition): string {
  const set = [skill.isBuff ? "buff" : "", skill.isUltimate ? "ultimate" : "", skill.isMagic ? "magic" : ""].filter(Boolean);
  return set.length === 0 ? "—" : set.join(" · ");
}

export const classSkills: GeneratorSpec = {
  source: "`data/classes.json`",
  args: ["class"],
  generate: ({ classes }, args) => {
    const id = args.class;
    if (!id) throw new Error('"class" is required');
    const found = classes.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`no class "${id}" in data/classes.json`);
    const skills = found.skills.filter((skill) => skill.ranks !== undefined).sort((a, b) => a.slot - b.slot);
    const legend = Array.from({ length: Math.max(0, ...skills.map((skill) => skill.ranks!.length)) }, (_, index) => `R${index + 1}`).join("/");
    const withForms = found.skills.some((skill) => skill.forms !== undefined);
    return {
      columns: ["Slot", "Skill id", "Name", "Target", ...(withForms ? ["Forms"] : []), "Cooldown", `MP cost (${legend})`, `Unlock level (${legend})`, `Effects (${legend})`, "Flags"],
      rows: skills.map((skill) => {
        const ranks = skill.ranks!;
        const effects = [...describeEffects(ranks.map((rank) => rank.effects ?? []), skill.isMagic ? "MAG" : "ATK"), ...modifiers(skill)];
        return [
          skill.slot,
          `\`${skill.id}\``,
          skill.name,
          skill.target,
          ...(withForms ? [skill.forms ? skill.forms.map((form) => `\`${form}\``).join(", ") : "all"] : []),
          skill.cooldownTurns === undefined ? "—" : formatNumber(skill.cooldownTurns),
          joinRanks(ranks.map((rank) => formatNumber(rank.mpCost))),
          joinRanks(ranks.map((rank) => formatNumber(rank.unlockLevel))),
          effects.length === 0 ? "—" : effects.join("; "),
          flags(skill),
        ];
      }),
    };
  },
};
