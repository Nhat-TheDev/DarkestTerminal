import { ABILITIES, formatAbilityEffect, getAbilityAtLevel, MAX_ABILITY_LEVEL, nextUnlock, unlockEffects } from "../../src/data/abilities";
import { getArchetype } from "../../src/data/monsters";
import { getStatusEffect, statusDisplayName } from "../../src/data/statusEffects";
import type { AbilityDefinition, CharacterClass, Id } from "../../src/types";
import { monsterLink } from "./bestiary";
import { entry, heading, join, label, literal, spoiler } from "./format";

/** The statuses an ability puts on, each with the level it starts to. */
export function abilityStatuses({ id }: AbilityDefinition): Map<Id, number> {
  const found = new Map<Id, number>();
  for (let level = 0; level <= MAX_ABILITY_LEVEL; level++) {
    for (const effect of getAbilityAtLevel(id, level).effects) {
      // These only read a status that is already there.
      if (effect.kind === "statusLifesteal" || effect.kind === "tearStatus" || effect.kind === "blastBurst") continue;
      const ids = [
        ..."statusEffectIds" in effect ? effect.statusEffectIds : [],
        "statusEffectId" in effect ? effect.statusEffectId : undefined,
        "guardStatusEffectId" in effect ? effect.guardStatusEffectId : undefined,
      ];
      for (const status of ids) if (status && !found.has(status)) found.set(status, level);
    }
  }
  return found;
}

/** What each number a level changes stands for, in the order the ability's text gives them. */
export const ROW_NAMES: Record<Id, string[]> = {
  "battle-instinct": ["Extra damage"],
  "iron-skin": ["Defense", "% of base"],
  "hardy-constitution": ["Max HP", "% of base"],
  "deep-reserves": ["Max MP", "% of base"],
  "unshaken-resolve": ["Less Fear"],
  "sidestep": ["Dodge"],
  "leechs-thirst": ["Healing"],
  "arcane-aptitude": ["Strength"],
  "stubborn-blood": ["Less damage"],
  "predators-edge": ["Extra damage"],
  "bulwark-stance": ["Per Stance"],
  "second-wind": ["Healing"],
  "bloodletting": ["Drain", "% of max HP"],
  "featherstep-training": ["Dodge"],
  "restless-vigor": ["Second strike"],
  "deepened-channel": ["Share"],
  "wellspring": ["MP kept"],
  "fixed-gaze": ["Chance"],
  "warded-flesh": ["Resistance"],
  "executioners-instinct": ["Extra damage"],
  "thunderous-aura": ["Per Charge"],
  "vampiric-discipline": ["Healing"],
  "phantom-reflexes": ["Chance"],
  "battle-scholar": ["Per Insight"],
  "hexbinder": ["Strength"],
  "quickened-pulse": ["Repeats every", "Strength"],
  "bitter-marrow": ["Per Marrow"],
  "answered-blow": ["Damage"],
  "shed-stone": ["Shell"],
  "thornhide": ["Max HP", "At least", "Sent back"],
  "reapers-instinct": ["Damage"],
  "lodestone": ["Damage"],
  "grandmasters-focus": ["Per Form"],
  "unerring-will": ["Strength"],
  "arcane-font": ["Strength"],
  "sealed-bulwark": ["Shield"],
  "banked-fire": ["Per Heat"],
  "unbroken-drill": ["Strike", "Guard", "Mend"],
  "patient-web": ["Damage"],
};

type Growth = { text: string; rows: string[][] };

/** The effect from the start, each number a level changes given as its range, and those numbers at every level. */
export function growth(ability: AbilityDefinition): Growth {
  const texts = Array.from({ length: MAX_ABILITY_LEVEL + 1 }, (_, level) => {
    const at = getAbilityAtLevel(ability.id, level);
    return formatAbilityEffect({ ...at, effects: at.effects.slice(0, ability.effects.length) });
  });
  const words = texts.map(text => text.split(" "));
  // A level that changes the wording has no single sentence to share.
  if (words.some(list => list.length !== words[0]!.length)) return { text: literal(texts[0]!), rows: [texts] };
  const rows = new Map<string, string[]>();
  const text = words[0]!.map((word, i) => {
    const forms = words.map(list => list[i]!);
    if (forms.every(form => form === word)) return literal(word);
    const parts = forms.map(form => /^(\D*)([\d.]*\d%?)(.*)$/.exec(form));
    const [, before = "", , after = ""] = parts[0] ?? [];
    const sameAround = parts.every(part => part && part[1] === before && part[3] === after);
    const values = sameAround ? parts.map(part => part![2]!) : forms;
    rows.set(values.join("|"), values);
    return sameAround ? `${literal(before)}**${literal(values[0]!)} to ${literal(values.at(-1)!)}**${literal(after)}` : `**${literal(word)}**`;
  }).join(" ");
  return { text, rows: [...rows.values()] };
}

function levelTable(ability: AbilityDefinition, { rows }: Growth): string {
  const row = (name: string, cells: string) => `<tr><th scope="row">${name}</th>${cells}</tr>`;
  const levels = Array.from({ length: MAX_ABILITY_LEVEL + 1 }, (_, level) => `<th scope="col">+${level}</th>`).join("");
  const added: string[] = [];
  for (let level = nextUnlock(ability.id, 0); level; level = nextUnlock(ability.id, level)) {
    const effect = formatAbilityEffect({ ...getAbilityAtLevel(ability.id, level), effects: unlockEffects(ability.id, level) });
    added.push(row(`New at +${level}`, `<td colspan="${MAX_ABILITY_LEVEL + 1}">${literal(effect)}</td>`));
  }
  return `<table class="levels"><thead><tr><th scope="col">Level</th>${levels}</tr></thead><tbody>`
    + rows.map((values, i) => row(literal(ROW_NAMES[ability.id]?.[i] ?? "Effect"), values.map(value => `<td>${literal(value)}</td>`).join(""))).join("") + added.join("") + "</tbody></table>";
}

export function abilityEntries(heroes: CharacterClass[]): string[] {
  const rarities = [...new Set(ABILITIES.map(ability => ability.rarity))];
  return rarities.flatMap(rarity => [`## ${label(rarity)} abilities {#${rarity}}`,
    ...ABILITIES.filter(ability => ability.rarity === rarity).map(ability => abilityEntry(ability, heroes))]);
}

function abilityEntry(ability: AbilityDefinition, heroes: CharacterClass[]): string {
  const guards = (ability.archetypeIds ?? []).map(getArchetype);
  const drop = "Dropped by · " + (guards.length ? guards.map(m => monsterLink(m)).join(" · ") : "Every Elite and Boss");
  const suits = heroes.filter(h => h.recommendedAbilityIds.includes(ability.id))
    .map(h => `[${literal(h.name)}](../heroes/${h.id}.md)`);
  const statuses = [...abilityStatuses(ability).keys()]
    .map(id => entry("statuses", { id, name: statusDisplayName(getStatusEffect(id)) }));
  const grown = growth(ability);
  return heading(ability, 3) + join([
    literal(ability.description),
    grown.text,
    levelTable(ability, grown),
    guards.some(m => m.finalBoss) ? spoiler(drop) : drop,
    suits.length ? "Suits · " + suits.join(" · ") : "",
    statuses.length ? "Related · " + statuses.join(" · ") : "",
  ]);
}
