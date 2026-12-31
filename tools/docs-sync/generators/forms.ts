import type { FormDefinition } from "../../../src/types";
import { list } from "./args";
import type { GeneratorSpec } from "../types";

const basicAttack = ({ basicAttack: basic }: FormDefinition): string => {
  if (!basic) return "—";
  const stat = basic.isMagic ? "MAG" : "ATK";
  const upgrade = basic.upgrade ? `; upgrade ${basic.upgrade.amount} + ${basic.upgrade.offenseMultiplierPercent}% ${stat}, cooldown ${basic.upgrade.cooldownTurns}` : "";
  return `${basic.name}: ${basic.amount} + ${basic.offenseMultiplierPercent}% ${stat}, ${basic.damageType}${upgrade}${basic.grantsRankTokens ? "" : "; no guaranteed rank tokens"}`;
};

export const forms: GeneratorSpec = {
  source: "`data/forms.json`",
  args: ["ids"],
  generate: ({ forms: all }, args) => ({
    columns: ["id", "Name", "Kind", "Max HP %", "ATK %", "DEF %", "MAG %", "Speed %", "Aggro %", "Role", "Range", "Target pull", "Counts down", "Basic attack"],
    rows: list(args, "ids").map((id) => {
      const form = all.find((candidate) => candidate.id === id);
      if (!form) throw new Error(`no form "${id}" in data/forms.json`);
      const { maxHp, attack, defense, magicPower, speed, aggro } = form.statPercent;
      return [`\`${form.id}\``, form.name, form.kind, maxHp, attack, defense, magicPower, speed, aggro, form.combatRole ?? "—", form.attackRange ?? "—", form.targetPull, form.countdown ?? "—", basicAttack(form)];
    }),
  }),
};
