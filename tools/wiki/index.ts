import { readdirSync, unlinkSync } from "node:fs";
import { CLASSES, getEffectiveSkill } from "../../src/data/classes";
import { MAX_LEVEL } from "../../src/data/levelGrowth";
import { statsForLevel } from "../../src/engine/party";
import { formatPassiveEffect } from "../../src/ui/screens/characterInfo";
import { describeEffects } from "../docs-sync/effects";
import { modifiers } from "../docs-sync/generators/classSkills";
import { formatAbilityEffect, getAbility } from "../../src/data/abilities";
import { renderBigTextStacked } from "../../src/ui/bigText";
import { PALETTE } from "../../src/ui/theme";
import { MONSTER_ARCHETYPES } from "../../src/data/monsters";
import { SUMMON_ARCHETYPES } from "../../src/data/summons";
import { RELIGIONS } from "../../src/data/religions";
import { spriteForClass } from "../../src/ui/sprites";
import type { CharacterClass } from "../../src/types";
import { version } from "../../package.json";
import { growth, label, literal, spriteSvg } from "./format";
import { effectLinks } from "./links";
import { database, sections } from "./database";
import { listing, type SearchEntry } from "./catalog";
export { spriteSvg };

function skillSection(skill: CharacterClass["skills"][number]): string {
  const tags = [label(skill.target), skill.slot === 0 && "Basic attack", skill.isUltimate && "Ultimate",
    skill.isMagic && "Magic", skill.isBuff && "Buff", skill.cooldownTurns && `Cooldown · ${skill.cooldownTurns} turns`];
  const ranks = skill.ranks?.length ? skill.ranks : [{ rank: 1, unlockLevel: skill.unlockLevel }];
  const rows = ranks.map(({ rank, unlockLevel }) => {
    const effective = getEffectiveSkill(skill, unlockLevel);
    if (!effective.effects?.length) throw new Error("Missing skill effects: " + skill.id);
    const effects = describeEffects([effective.effects], skill.isMagic ? "MAG" : "ATK");
    return `| ${rank} | ${unlockLevel} | ${effective.mpCost} | ${literal(effects.join("; ").replaceAll("damage 0 + ", "damage "))} |`;
  });
  return `### ${literal(skill.name)} {#skill-${skill.id}}

**${tags.filter(Boolean).join(" · ")}**

${literal(skill.shortDescription || skill.description)}

${modifiers(skill).map(text => "- " + literal(text)).join("\n")}

| Rank | Level | MP | Effects |
| --- | --- | --- | --- |
${rows.join("\n")}

${effectLinks(skill.ranks?.flatMap(r => r.effects ?? []) ?? skill.effects ?? [], skill).replaceAll("](./", "](../database/")}`;
}

export function classPage(hero: CharacterClass): string {
  const stats = {
    HP: hero.baseMaxHp, MP: hero.baseMaxMp, Attack: hero.baseAttack, Defense: hero.baseDefense,
    Speed: hero.baseSpeed, Accuracy: hero.baseAccuracy, Magic: hero.baseMagicPower, Aggro: hero.baseAggro, Range: hero.attackRange,
  };
  const passive = hero.passiveSkill;
  const levels = [...new Set([1, ...hero.skills.map(s => s.unlockLevel), ...passive.ranks.map(r => r.unlockLevel), MAX_LEVEL])].sort((a, b) => a - b);
  const page = `---
title: ${JSON.stringify(hero.name)}
---

<div class="portrait">

![${literal(hero.name)}](./${hero.id}.svg)

</div>

<div class="edition">Hero class · v${version}</div>

# ${literal(hero.name)}

**${hero.roleTags.map(literal).join(" · ")}**

${literal(hero.description)}

[Base stats](#base-stats) / [Skills](#skills) / [Passive](#passive) / [Stat growth](#stat-growth) / [Abilities](#recommended-abilities)

## Base stats {#base-stats}

<dl class="stats">
${Object.entries(stats).map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("\n")}
</dl>

## Skills {#skills}

${hero.skills.map(s => `[${literal(s.name)}](#skill-${s.id})`).join(" · ")}

${hero.skills.map(skillSection).join("\n\n")}

## Passive {#passive}

### ${literal(passive.name)} {#passive-skill}

${literal(passive.description)}

| Rank | Level | Effect |
| --- | --- | --- |
${passive.ranks.map(r => `| ${r.rank} | ${r.unlockLevel} | ${literal(formatPassiveEffect(passive, r))} |`).join("\n")}

## Stat growth {#stat-growth}

Choose a level to see base values before equipment and passive bonuses. The table marks skill unlocks and passive upgrades.

${growth("Level", ["HP", "MP", "Attack", "Defense", "Magic"], Array.from({ length: MAX_LEVEL }, (_, i) => {
    const s = statsForLevel(hero, i + 1);
    return [i + 1, s.maxHp, s.maxMp, s.attack, s.defense, s.magicPower];
  }))}

::: details View all milestones

| Level | HP | MP | Attack | Defense | Magic |
| --- | --- | --- | --- | --- | --- |
${levels.map(level => {
    const s = statsForLevel(hero, level);
    return `| ${level} | ${s.maxHp} | ${s.maxMp} | ${s.attack} | ${s.defense} | ${s.magicPower} |`;
  }).join("\n")}

:::

## Recommended abilities {#recommended-abilities}

${hero.recommendedAbilityIds.map(getAbility).map(ability => `### [${literal(ability.name)}](../database/abilities.md#entry-${ability.id})

${literal(formatAbilityEffect(ability))}`).join("\n\n")}

::: details Personality
[${label(hero.personalityId)}](../database/personalities.md#entry-${hero.personalityId})
:::
`;
  if (/\b(undefined|null|NaN|Infinity)\b|\[object Object\]/.test(page)) throw new Error("Invalid class data: " + hero.id);
  return page;
}

export function catalog(heroes: CharacterClass[], index: SearchEntry[] = []): Map<string, string> {
  const files = new Map<string, string>();
  const lettering = (words: string[]) => spriteSvg({
    rows: renderBigTextStacked(words).map(row => row.replaceAll(" ", ".")),
    palette: { "█": PALETTE.title },
  });
  files.set("public/logo.svg", lettering(["Darkest", "Terminal"]));
  files.set("public/favicon.svg", lettering(["D"]));
  for (const hero of heroes) {
    const ids = hero.skills.map(s => s.id);
    if (![hero.id, ...ids].every(id => /^[a-z0-9-]+$/.test(id)) || new Set(ids).size !== ids.length || files.has("heroes/" + hero.id + ".md")) {
      throw new Error("Invalid or duplicate wiki route: " + hero.id);
    }
    files.set("heroes/" + hero.id + ".md", classPage(hero));
    files.set("heroes/" + hero.id + ".svg", spriteSvg(spriteForClass(hero.id)));
  }
  const cards = heroes.map(h => ({
    id: h.id, name: h.name, url: "/heroes/" + h.id + ".html",
    attributes: { HP: h.baseMaxHp, MP: h.baseMaxMp, Attack: h.baseAttack, Defense: h.baseDefense,
      Magic: h.baseMagicPower, Speed: h.baseSpeed, Accuracy: h.baseAccuracy, Aggro: h.baseAggro,
      Role: h.roleTags.join(", "), Range: label(h.attackRange), Passive: h.passiveSkill.name + ". " + h.passiveSkill.description },
    tags: [h.roleTags[0] ?? h.attackRange, label(h.attackRange), ...h.roleTags.slice(1)],
    summary: `HP ${h.baseMaxHp} / MP ${h.baseMaxMp} / Attack ${h.baseAttack} / Defense ${h.baseDefense} / Magic ${h.baseMagicPower} / Speed ${h.baseSpeed}. ${h.description}`,
    body: `<a href="./heroes/${h.id}.html"><img src="./heroes/${h.id}.svg" alt=""><strong>${literal(h.name)}</strong><span>${literal(h.roleTags[0] ?? h.attackRange)}</span></a>`,
  }));
  const shortNames: Record<string, string> = {
    combat: "Combat", dungeon: "Dungeon", economy: "Economy", items: "Items", artifacts: "Artifacts",
    monsters: "Monsters", abilities: "Abilities", temples: "Temples", lore: "Journal",
  };
  const normal = MONSTER_ARCHETYPES.find(m => !m.finalBoss && m.roles.includes("normal"))!;
  const artwork: Record<string, string> = {
    Bestiary: `monster-${normal.id}-normal`,
    "Party and effects": `summon-${SUMMON_ARCHETYPES[0]!.id}`,
    Exploration: `temple-${RELIGIONS[0]!.id}`,
  };
  const directory = sections.map(section => `<section>\n\n### ${section.text}${artwork[section.text] ? ` <img src="./database/${artwork[section.text]}.svg" alt="">` : ""}\n\n` +
    section.items.map(item => `- [${shortNames[item.link.split("/").at(-1)!] ?? item.text}](.${item.link}.md)`).join("\n") + "\n\n</section>");
  files.set("index.md", `---
aside: false
sidebar: false
---

<div class="masthead">

# Darkest Terminal Wiki

<div class="party" aria-hidden="true">
${heroes.slice(0, 4).map(h => `<img src="./heroes/${h.id}.svg" alt="">`).join("\n")}
</div>
</div>

<WikiSearch home />

<nav class="start">

[Start your first run](./database/guide.md) [Heroes](#heroes) [Skills and passives](./skills.md)

</nav>

<div class="directory">

${directory.join("\n\n")}

</div>

## Heroes {#heroes}

${listing(index, "Heroes", "/", cards, ["Role", "Range"])}

Game version ${version}
`);
  const skills = heroes.flatMap(h => [
    ...h.skills.map(s => ({
      id: h.id + "-" + s.id, name: s.name, url: `/heroes/${h.id}.html#skill-${s.id}`,
      tags: [h.name, label(s.target), "Level " + s.unlockLevel, s.isUltimate ? "Ultimate" : s.slot === 0 ? "Basic attack" : "Active"],
      attributes: { Hero: h.name, Target: label(s.target), Unlock: s.unlockLevel, MP: s.mpCost,
        Cooldown: s.cooldownTurns ? s.cooldownTurns + " turns" : "None",
        Effect: describeEffects([getEffectiveSkill(s, s.unlockLevel).effects ?? []], s.isMagic ? "MAG" : "ATK").join("; ") || s.description },
      summary: `${s.mpCost} MP. ${s.shortDescription || s.description}`,
      body: skillSection(s).replace("{#skill-" + s.id + "}", "{#entry-" + h.id + "-" + s.id + "}")
        .replaceAll("](../database/", "](./database/") + `\n\n[View ${literal(h.name)}](./heroes/${h.id}.md#skill-${s.id})`,
    })),
    {
      id: h.id + "-passive", name: h.passiveSkill.name, url: `/heroes/${h.id}.html#passive-skill`,
      tags: [h.name, "Passive", "Level " + h.passiveSkill.ranks[0]!.unlockLevel, "Passive"],
      attributes: { Hero: h.name, Target: "Passive", Unlock: h.passiveSkill.ranks[0]!.unlockLevel,
        MP: "—", Cooldown: "—", Effect: formatPassiveEffect(h.passiveSkill, h.passiveSkill.ranks[0]!) },
      summary: h.passiveSkill.description,
      body: `### ${literal(h.passiveSkill.name)} {#entry-${h.id}-passive}\n\n` +
        h.passiveSkill.ranks.map(r => `- Level ${r.unlockLevel} / ${literal(formatPassiveEffect(h.passiveSkill, r))}`).join("\n") +
        `\n\n[View ${literal(h.name)}](./heroes/${h.id}.md#passive-skill)`,
    },
  ]);
  files.set("skills.md", "# Skills and passives\n\n" + listing(index, "Skills", "/skills.html", skills, ["Hero", "Target", "Unlock", "Type"]));
  database(files, heroes, index);
  return files;
}

if (import.meta.main) {
  const index: SearchEntry[] = [];
  const files = catalog(CLASSES, index);
  await Bun.write("wiki/public/lookup.json", JSON.stringify(index));
  console.log(`Wiki · ${CLASSES.length} heroes · ${[...files.keys()].filter(p => p.endsWith(".md")).length} pages · links verified`);
  for (const [path, body] of files) {
    const count = body.match(/\{#entry-/g)?.length;
    if (count) console.log(`${path} · ${count} entries`);
  }

  for (const [name, content] of files) await Bun.write("wiki/" + name, content);
  for (const dir of ["heroes", "database"]) {
    for (const name of readdirSync("wiki/" + dir)) {
      if (/^[a-z0-9-]+\.(md|svg)$/.test(name) && !files.has(dir + "/" + name)) unlinkSync("wiki/" + dir + "/" + name);
    }
  }
  await Bun.write("wiki/sidebar.json", JSON.stringify([...sections, { text: "Heroes", collapsed: true, items: CLASSES.map(h => ({ text: h.name, link: "/heroes/" + h.id })) }]));
}
