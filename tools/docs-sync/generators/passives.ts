import { joinRanks } from "../effects";
import { showValue } from "../format";
import type { GeneratorSpec } from "../types";

type FormBonus = { formId: string; name: string } & Record<string, unknown>;

/** One entry per form, each bonus across the ranks: `Bear maxHpPercent 15 / 20 / 25`. */
function formBonuses(ranks: Record<string, unknown>[]): string {
  const at = (rank: Record<string, unknown>) => (rank.formBonuses ?? []) as FormBonus[];
  return at(ranks[0]!)
    .map((first) => {
      const per = ranks.map((rank) => at(rank).find((bonus) => bonus.formId === first.formId));
      const stats = [...new Set(per.flatMap((bonus) => Object.keys(bonus ?? {})))].filter((key) => key !== "formId" && key !== "name");
      return `${first.name} ${stats.map((stat) => `${stat} ${joinRanks(per.map((bonus) => (bonus?.[stat] === undefined ? "—" : showValue(bonus[stat]))))}`).join(", ")}`;
    })
    .join("; ");
}

export const passives: GeneratorSpec = {
  source: "`data/classes.json`",
  args: [],
  generate: ({ classes }) => ({
    columns: ["Class", "Passive", "Unlock level (R1/R2/R3)", "Parameters (R1/R2/R3)"],
    rows: classes.map((found) => {
      const ranks = found.passiveSkill.ranks as unknown as Record<string, unknown>[];
      const keys = [...new Set(ranks.flatMap((rank) => Object.keys(rank)))].filter((key) => key !== "rank" && key !== "unlockLevel");
      const parameters = keys.map((key) => (key === "formBonuses" ? formBonuses(ranks) : `${key} ${joinRanks(ranks.map((rank) => (rank[key] === undefined ? "—" : showValue(rank[key]))))}`));
      return [found.name, found.passiveSkill.name, joinRanks(ranks.map((rank) => showValue(rank.unlockLevel))), parameters.join(", ")];
    }),
  }),
};
