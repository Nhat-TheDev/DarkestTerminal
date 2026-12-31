import { formatAbilityEffect, getAbilityAtLevel, MAX_ABILITY_LEVEL } from "../../../src/data/abilities";
import { required } from "./args";
import type { GeneratorSpec } from "../types";

export const abilities: GeneratorSpec = {
  source: "`data/abilities.json`",
  args: ["rarity"],
  generate: ({ abilities: all, monsters }, args) => {
    const rarity = required(args, "rarity");
    const ofRarity = all.filter((ability) => ability.rarity === rarity);
    if (ofRarity.length === 0) throw new Error(`no ability has the rarity "${rarity}"`);
    const guardName = (id: string) => monsters.archetypes.find((a) => a.id === id)!.name;
    return {
      columns: ["id", "Name", "Description", "Effect", "Dropped by", `At +${MAX_ABILITY_LEVEL}`],
      rows: ofRarity.map((ability) => [
        `\`${ability.id}\``,
        ability.name,
        ability.description,
        formatAbilityEffect(ability),
        ability.archetypeIds?.map(guardName).join(", ") ?? "Any guard",
        formatAbilityEffect(getAbilityAtLevel(ability.id, MAX_ABILITY_LEVEL)),
      ]),
    };
  },
};
