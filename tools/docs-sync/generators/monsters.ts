import { describeEffects } from "../effects";
import { formatNumber } from "../format";
import type { GeneratorSpec } from "../types";

export const monsterTypeWeights: GeneratorSpec = {
  source: "`data/growth-weights.json` (`monsterGrowthWeights`)",
  args: [],
  generate: ({ growthWeights }) => ({
    columns: ["Type", "attack", "defense", "maxHp"],
    rows: Object.entries(growthWeights.monsterGrowthWeights).map(([type, weights]) => [
      `\`${type}\``,
      formatNumber(weights.attack),
      formatNumber(weights.defense),
      formatNumber(weights.maxHp),
    ]),
  }),
};

export const monsterSkills: GeneratorSpec = {
  source: "`data/monster-skills.json` and `data/monsters.json`",
  args: [],
  generate: ({ monsters }) => ({
    columns: ["Skill id", "Name", "Target", "Effects", "Used by"],
    rows: monsters.skills.map((skill) => {
      const users = monsters.archetypes.filter((archetype) => archetype.skillIds.includes(skill.id)).map((archetype) => `${archetype.name} (${archetype.aiPattern})`);
      const effects = describeEffects([skill.effects ?? []], skill.isMagic ? "MAG" : "ATK");
      if (skill.sacrificeSummonsAttackPercent) effects.push(`+${skill.sacrificeSummonsAttackPercent}% ATK per sacrificed summon`);
      return [
        `\`${skill.id}\``,
        skill.name,
        skill.target,
        effects.join("; ") || "—",
        users.length === 0 ? "—" : users.join(", "),
      ];
    }),
  }),
};

export const guardStrength: GeneratorSpec = {
  source: "`data/monsters.json` (`strength`)",
  args: [],
  generate: ({ monsters }) => ({
    columns: ["Guard", "Strength"],
    rows: monsters.archetypes
      .filter((archetype) => archetype.strength !== undefined)
      .sort((a, b) => a.strength! - b.strength!)
      .map((archetype) => [archetype.name, formatNumber(archetype.strength!)]),
  }),
};
