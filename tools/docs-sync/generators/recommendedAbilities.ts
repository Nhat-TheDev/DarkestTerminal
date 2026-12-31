import type { GeneratorSpec } from "../types";

export const recommendedAbilities: GeneratorSpec = {
  source: "`data/classes.json` and `data/abilities.json`",
  args: [],
  generate: ({ classes, abilities }) => ({
    columns: ["Class", "First pick", "Second pick", "Third pick", "Rare", "Unique", "Epic"],
    rows: classes.map((found) => {
      const picks = found.recommendedAbilityIds.map((id) => abilities.find((a) => a.id === id)!);
      const names = (rarity: string) => picks.filter((a) => a.rarity === rarity).map((a) => a.name);
      const [first, second, ...rest] = names("common");
      return [found.name, first ?? "—", second ?? "—", rest.join(", ") || "—", names("rare").join(", ") || "—", names("unique").join(", ") || "—", names("epic").join(", ") || "—"];
    }),
  }),
};
