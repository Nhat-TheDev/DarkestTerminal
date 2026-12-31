import { BOSS_FLOOR_INTERVAL } from "../src/data/levelGrowth";
import { validate } from "../tools/wiki/validate";
import { ITEMS } from "../src/data/items";
import { ARTIFACTS } from "../src/data/artifacts";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { EVENTS } from "../src/data/events";
import { MONSTER_ARCHETYPES, MONSTER_SKILLS, spawnMonster } from "../src/data/monsters";
import { SUMMON_ARCHETYPES, SUMMON_CASTS } from "../src/data/summons";
import { FORMS } from "../src/data/forms";
import { FOUNDER_FLOOR_DEPTH } from "../src/data/endings";
import { expect, test } from "bun:test";
import { CLASSES, getClass } from "../src/data/classes";
import { spriteForClass } from "../src/ui/sprites";
import { catalog, classPage, spriteSvg } from "../tools/wiki";
import { ABILITIES, abilityPool, deeperRares, formatAbilityEffect, getAbilityAtLevel, MAX_ABILITY_LEVEL, unlockEffects } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { growth, ROW_NAMES } from "../tools/wiki/abilities";
import { literal } from "../tools/wiki/format";
import { withAbility } from "./helpers";
import type { AbilityLevelEntry } from "../src/types";

const hero = getClass("knight");

test("wiki shows each hero's base Accuracy", () => {
  for (const cls of CLASSES) expect(classPage(cls)).toContain(`<dt>Accuracy</dt><dd>${cls.baseAccuracy}</dd>`);
  expect(classPage({ ...hero, baseAccuracy: hero.baseAccuracy + 1 })).toContain(`<dt>Accuracy</dt><dd>${hero.baseAccuracy + 1}</dd>`);
});

test("wiki follows class stats and skill changes", () => {
  const page = classPage(hero);
  expect(page).toBe(classPage(hero));
  for (const skill of hero.skills) expect(page).toContain(skill.name);
  const changed = classPage({ ...hero, baseMaxHp: hero.baseMaxHp + 1 });
  expect(changed).toContain(`<dt>HP</dt><dd>${hero.baseMaxHp + 1}</dd>`);
  expect(changed).not.toBe(page);
  expect(() => classPage({ ...hero, baseAttack: NaN })).toThrow();
  expect(() => classPage({ ...hero, recommendedAbilityIds: ["missing"] })).toThrow();
});

test("wiki pixels use a terminal cell with twice the height of its width", () => {
  const svg = spriteSvg({ rows: ["..", ".X"], palette: { X: "#abcdef" } });
  expect(svg).toContain('viewBox="0 0 2 4"');
  expect(svg).toContain('<rect x="1" y="2" width="1" height="2"');
});

test("sprite preserves all opaque pixels and rejects unknown colors", () => {
  const sprite = spriteForClass(hero.id);
  expect(spriteSvg(sprite).match(/<rect /g)?.length).toBe(sprite.rows.join("").replaceAll(".", "").length);
  expect(() => spriteSvg({ ...sprite, palette: {} })).toThrow();
});

test("every hero, skill and passive has a working catalog target", () => {
  const files = catalog(CLASSES);
  const index = files.get("skills.md")!;
  for (const cls of CLASSES) {
    const page = files.get(`heroes/${cls.id}.md`)!;
    expect(files.get("index.md")).toContain(`./heroes/${cls.id}.html`);
    expect(files.get(`heroes/${cls.id}.svg`)).toContain("<svg");
    expect(index).toContain(`./heroes/${cls.id}.md#passive-skill`);
    expect(page).toContain("{#passive-skill}");
    for (const skill of cls.skills) {
      expect(index).toContain(`./heroes/${cls.id}.md#skill-${skill.id}`);
      const section = page.split(`{#skill-${skill.id}}`)[1]?.split("##")[0];
      expect(section).toBeDefined();
      for (const rank of skill.ranks ?? []) {
        expect(section).toContain(`| ${rank.rank} | ${rank.unlockLevel} | ${rank.mpCost} |`);
      }
    }
  }
  expect(() => catalog([hero, hero])).toThrow("duplicate");
});

test("reference covers the release catalogs and resolves every generated link", () => {
  const files = catalog(CLASSES);
  for (const [route, entries] of Object.entries({
    items: ITEMS, artifacts: ARTIFACTS, statuses: STATUS_EFFECTS, events: EVENTS,
    "monster-skills": MONSTER_SKILLS, summons: SUMMON_ARCHETYPES, forms: FORMS,
  })) {
    const page = files.get("database/" + route + ".md")!;
    for (const entry of entries) expect(page).toContain("{#entry-" + entry.id + "}");
  }
  for (const m of MONSTER_ARCHETYPES) {
    const page = files.get("database/" + m.id + ".md")!;
    for (const tier of m.roles) {
      const start = Math.max(1, m.minFloor ?? 1);
      const floors = Array.from({ length: FOUNDER_FLOOR_DEPTH }, (_, i) => i + 1).filter(d =>
        m.finalBoss ? d === FOUNDER_FLOOR_DEPTH : d >= start && (tier === "normal" || (d % BOSS_FLOOR_INTERVAL === 0) === (tier === "boss")));
      const section = page.split(`{#${tier}}`)[1]!.split("## ")[0]!;
      if (floors.length > 1) {
        const rows: number[][] = JSON.parse(section.match(/:rows='([^']+)'/)![1]!);
        expect(rows.map(row => row[0])).toEqual(floors);
      }
      const depth = floors[0]!;
      const stats = spawnMonster(m.id, depth, { tier });
      expect(section).toContain(`| ${depth} | ${stats.maxHp} | ${stats.attack} | ${stats.defense} |`);
    }
  }
  expect(files.get("database/lore.md")).toContain("search: false");
  expect([...files]).toEqual([...catalog(CLASSES)]);
});

test("wiki rejects stale links, duplicate anchors and missing sprites", () => {
  for (const body of ["[Missing](./missing.md)", "![Gone](./gone.svg)", "[Missing](#gone)", "## A {#a}\n## B {#a}"]) {
    expect(() => validate(new Map([["index.md", body]]))).toThrow();
  }
});

test("new skill effects link in both directions and disappear with their source", () => {
  const first = hero.skills[0]!;
  const status = STATUS_EFFECTS[0]!;
  const skill = { ...first, id: "wiki-test", name: "A | B < C", ranks: undefined,
    effects: [{ kind: "applyStatusEffect" as const, statusEffectId: status.id, durationTurns: 2 }] };
  const files = catalog([{ ...hero, skills: [skill] }]);
  const page = files.get("heroes/" + hero.id + ".md")!;
  expect(page).toContain("A &#124; B &#60; C");
  expect(page).toContain("../database/statuses.md#entry-" + status.id);
  expect(files.get("database/statuses.md")).toContain("#skill-wiki-test");
  expect(catalog([hero]).get("database/statuses.md")).not.toContain("#skill-wiki-test");
});

const visible = (page: string) => page.replace(/^::: details Spoilers[^\n]*\n[\s\S]*?^:::$/gm, "");

test("boss secrets stay out of public listings, status sources and skill descriptions", () => {
  const files = catalog(CLASSES);
  const boss = MONSTER_ARCHETYPES.find(m => m.finalBoss)!;
  expect(visible(files.get("database/statuses.md")!)).not.toContain("#entry-owed");
  for (const id of boss.skillIds) {
    for (const route of ["monster-skills", "statuses", boss.id]) {
      const page = visible(files.get("database/" + route + ".md")!);
      expect(page).not.toContain(MONSTER_SKILLS.find(s => s.id === id)!.name);
      expect(page).not.toContain("#entry-" + id);
    }
  }
});

test("each tier lists only its own actions", () => {
  const files = catalog(CLASSES);
  const page = files.get("database/skeleton-guard.md")!;
  const normal = page.split("{#normal}")[1]!.split("## Elite")[0]!;
  expect(normal).toContain("Basic attack");
  expect(normal).not.toContain("shield-bash");
  expect(page.split("{#elite}")[1]!.split("## Boss")[0]!).toContain("shield-bash");
  expect(visible(page)).not.toContain("overhead-cut");
  expect(page).toContain("overhead-cut");
});

test("hero accuracy and conditional sources follow the combat data", () => {
  const files = catalog(CLASSES);
  for (const h of CLASSES) expect(files.get("heroes/" + h.id + ".md")).toContain(`<dt>Accuracy</dt><dd>${h.baseAccuracy}</dd>`);
  const status = (id: string) => files.get("database/statuses.md")!.split("{#entry-" + id + "}")[1]!.split("\n## ")[0]!;
  expect(status("flammable")).toContain("#skill-fire-vial");
  expect(status("bleeding")).toContain("#entry-shadow-clone");
  expect(status("ember-mine")).toContain("./summons.md#entry-");
  expect(files.get("database/summons.md")).toContain("./statuses.md#entry-ember-mine");
});

test("defensive low-HP actions and summon bursts remain discoverable", () => {
  const files = catalog(CLASSES);
  expect(files.get("database/zombie.md")).toContain("#entry-regeneration");
  expect(files.get("database/monster-skills.md")).not.toMatch(/Used by · *$/m);
  for (const cast of SUMMON_CASTS) {
    if (!cast.onDeath) continue;
    const section = files.get("database/summons.md")!.split("{#entry-" + cast.archetypeId + "}")[1]!.split("\n## ")[0]!;
    expect(section).toContain("On death");
    if (cast.onDeath.statusEffectId) expect(section).toContain("#entry-" + cast.onDeath.statusEffectId);
  }
});

const abilityEntry = (files: Map<string, string>, id: string) =>
  files.get("database/abilities.md")!.split(`{#entry-${id}}`)[1]!.split(/\n#{2,3} /)[0]!;
const cells = (values: string[]) => values.map(value => `<td>${literal(value)}</td>`).join("");
const finalBoss = MONSTER_ARCHETYPES.find(m => m.finalBoss)!;
const guards = MONSTER_ARCHETYPES.filter(m => m.roles.some(t => t !== "normal"));

test("every ability has an entry", () => {
  const files = catalog(CLASSES);
  for (const a of ABILITIES) expect(files.get("database/abilities.md")).toContain(`{#entry-${a.id}}`);
  expect(files.get("index.md")).toContain("./database/abilities.md");
  expect(files.get("database/guide.md")).toContain("./abilities.md");
});

test("the rules of abilities stand apart from the abilities, listed by rarity", () => {
  const page = catalog(CLASSES).get("database/abilities.md")!;
  const [intro, rules, lookup, ...groups] = page.split(/\n## /);
  expect(intro).not.toContain("<Catalog");
  expect(lookup).toContain("<Catalog");
  expect(rules).toContain("### Memory");
  expect(rules).not.toContain("{#entry-");
  const rarities = [...new Set(ABILITIES.map(a => a.rarity))];
  expect(groups).toHaveLength(rarities.length);
  rarities.forEach((rarity, i) => {
    const ids = [...groups[i]!.matchAll(/\n### [^\n]*\{#entry-([^}]+)\}/g)].map(match => match[1]!);
    expect(ids).toEqual(ABILITIES.filter(a => a.rarity === rarity).map(a => a.id));
  });
});

test("an ability entry gives every level a column and each new effect a row", () => {
  const levels: AbilityLevelEntry[] = [11, 12.5, 13, 14, 15].map(percent => ({ effects: { "0": { percent } } }));
  levels[2]!.adds = [{ kind: "healingBonus", percent: 41 }];
  levels[4]!.adds = [{ kind: "debuffResist", percent: 43 }];
  withAbility([{ kind: "lifesteal", percent: 10 }], id => {
    const section = abilityEntry(catalog(CLASSES), id);
    expect(section).toContain(`Heals **${literal("10%")} to ${literal("15%")}** of direct damage dealt.`);
    for (let level = 0; level <= MAX_ABILITY_LEVEL; level++) expect(section).toContain(`<th scope="col">+${level}</th>`);
    expect(section).toContain(`<th scope="row">Effect</th>${cells(["10%", "11%", "12.5%", "13%", "14%", "15%"])}`);
    for (const level of [3, 5] as const) {
      const added = formatAbilityEffect({ ...getAbilityAtLevel(id, 0), effects: unlockEffects(id, level) });
      expect(section).toContain(`<th scope="row">New at +${level}</th><td colspan="${MAX_ABILITY_LEVEL + 1}">${literal(added)}</td>`);
    }
  }, levels);
});

test("every number a level changes has a row name", () => {
  expect(Object.keys(ROW_NAMES).sort()).toEqual(ABILITIES.map(a => a.id).sort());
  const files = catalog(CLASSES);
  for (const a of ABILITIES) {
    expect({ id: a.id, names: ROW_NAMES[a.id]!.length }).toEqual({ id: a.id, names: growth(a).rows.length });
    for (const name of ROW_NAMES[a.id]!) expect(abilityEntry(files, a.id)).toContain(`<th scope="row">${literal(name)}</th>`);
  }
});

test("an ability whose wording changes with a level shows each level's text", () => {
  // At 100% the sentence drops its number.
  const levels: AbilityLevelEntry[] = [50, 50, 50, 50, 100].map(percent => ({ effects: { "0": { percent } } }));
  withAbility([{ kind: "counterMpShare", percent: 50 }], id => {
    const texts = Array.from({ length: MAX_ABILITY_LEVEL + 1 }, (_, level) => formatAbilityEffect(getAbilityAtLevel(id, level)));
    expect(abilityEntry(catalog(CLASSES), id)).toContain(`<th scope="row">Effect</th>${cells(texts)}`);
  }, levels);
});

test("an ability entry names who drops it and whom it suits", () => {
  const files = catalog(CLASSES);
  for (const a of ABILITIES) {
    const section = abilityEntry(files, a.id);
    if (!a.archetypeIds) expect(section).toContain("Every Elite and Boss");
    for (const id of a.archetypeIds ?? []) expect(section).toContain(`](./${id}.md)`);
    for (const c of CLASSES) {
      const link = `](../heroes/${c.id}.md)`;
      if (c.recommendedAbilityIds.includes(a.id)) expect(section).toContain(link);
      else expect(section).not.toContain(link);
    }
  }
});

test("the final boss's drops stay behind a spoiler", () => {
  withAbility([{ kind: "lifesteal", percent: 10 }], id => {
    ABILITIES.find(a => a.id === id)!.archetypeIds = [finalBoss.id];
    const files = catalog(CLASSES);
    expect(abilityEntry(files, id)).toContain(`](./${finalBoss.id}.md)`);
    expect(visible(abilityEntry(files, id))).not.toContain(finalBoss.id);
    expect(visible(files.get(`database/${finalBoss.id}.md`)!)).not.toContain("abilities.md");
  });
  expect(catalog(CLASSES).get(`database/${finalBoss.id}.md`)).toContain("abilities.md");
});

test("a guard's page lists the abilities it can drop", () => {
  const files = catalog(CLASSES);
  for (const m of guards) {
    const page = files.get(`database/${m.id}.md`)!;
    const own = ABILITIES.filter(a => a.archetypeIds?.includes(m.id));
    for (const a of own) expect(page).toContain("./abilities.md#entry-" + a.id);
    for (const a of ABILITIES) {
      if (a.archetypeIds && !abilityPool(m.id).includes(a)) expect(page).not.toContain("#entry-" + a.id + ")");
    }
    expect(page).toContain("./abilities.md");
  }
  for (const m of MONSTER_ARCHETYPES) {
    if (!guards.includes(m)) expect(files.get(`database/${m.id}.md`)).not.toContain("abilities.md");
  }
});

test("a guard's page mentions lent Rares only while a deeper one is left to lend", () => {
  const files = catalog(CLASSES);
  const lends = (m: (typeof guards)[number]) =>
    ABILITIES.some(a => a.archetypeIds?.includes(m.id)) && deeperRares(Math.max(1, m.minFloor ?? 0)).length > 0;
  expect(new Set(guards.map(lends))).toEqual(new Set([true, false]));
  for (const m of guards) {
    const page = files.get(`database/${m.id}.md`)!;
    if (lends(m)) expect(page).toContain("](./abilities.md#drops)");
    else expect(page).not.toContain("#drops");
  }
  expect(files.get("database/abilities.md")).toContain("{#drops}");
});

test("the room behind the chest of Stardust stays in a spoiler", () => {
  const page = catalog(CLASSES).get("database/abilities.md")!;
  const room = "#entry-" + EVENTS.find(e => e.kind === "guardPair")!.id;
  expect(page).toContain(room);
  expect(visible(page)).not.toContain(room);
  expect(visible(page)).not.toContain("chest");
});

test("a hero's recommended abilities link to their entries", () => {
  for (const c of CLASSES) {
    for (const id of c.recommendedAbilityIds) expect(classPage(c)).toContain(`](../database/abilities.md#entry-${id})`);
  }
});

test("a status names the abilities that put it on", () => {
  const status = STATUS_EFFECTS[0]!;
  const section = (files: Map<string, string>) => files.get("database/statuses.md")!.split(`{#entry-${status.id}}`)[1]!.split("\n## ")[0]!;
  const levels: AbilityLevelEntry[] = Array.from({ length: MAX_ABILITY_LEVEL }, () => ({}));
  levels[2] = { adds: [{ kind: "strikeStatus", statusEffectId: status.id, durationTurns: 2 }] };
  withAbility([{ kind: "lifesteal", percent: 10 }], id => {
    const files = catalog(CLASSES);
    expect(section(files)).toContain("./abilities.md#entry-" + id);
    expect(abilityEntry(files, id)).toContain("./statuses.md#entry-" + status.id);
  }, levels);
});

test("the ability guide's numbers come from the config", () => {
  const before = structuredClone(BALANCE.abilities);
  const cfg = BALANCE.abilities;
  try {
    cfg.capacity = 137;
    cfg.ownRareShare = 0.43;
    cfg.dropChance.elite = 0.37;
    cfg.stardustPerGuard.boss = { min: 141, max: 143 };
    cfg.mergeCost.common[0] = 147;
    cfg.changeCost.rare[0]!.cost = 1;
    cfg.changeCost.rare.at(-1)!.cost = 149;
    cfg.letGoStardust.epic = { copy: 151, perLevel: 153 };
    const page = catalog(CLASSES).get("database/abilities.md")!;
    for (const text of ["137 copies", "43% of the time", "37%", "141&#8211;143", "| 147 |", "| 149 |", "| 151 |", "plus 153"]) expect(page).toContain(text);
  } finally {
    Object.assign(cfg, before);
  }
});

test("all public records expose searchable summaries without revealing spoilers", () => {
  const files = catalog(CLASSES);
  for (const route of ["items", "artifacts", "statuses", "abilities", "events", "monster-skills", "forms", "summons", "personalities", "temples", "races", "monsters"]) {
    const page = files.get("database/" + route + ".md")!;
    expect(page).toContain("<Catalog ");
    for (const [, id] of visible(page).matchAll(/\{#entry-([^}]+)\}/g)) {
      expect(page).toContain("<template #row-" + id + ">");
    }
  }
  const index = files.get("database/statuses.md")!.split("<template")[0]!;
  expect(index).toContain("Non-stacking");
  expect(index).not.toContain(MONSTER_ARCHETYPES.find(m => m.finalBoss)!.name);
});

test("global search links resolve and hide boss tiers, endings and event outcomes", () => {
  const index: import("../tools/wiki/catalog").SearchEntry[] = [];
  const files = catalog(CLASSES, index);
  expect(index.some(row => row.category === "Heroes")).toBe(true);
  expect(index.some(row => row.category === "Skills")).toBe(true);
  for (const row of index) {
    const [path, hash] = row.url.split("#");
    const body = files.get(path!.slice(1).replace(/\.html$/, ".md"));
    expect(body).toBeDefined();
    if (hash) expect(body!.includes("{#" + hash + "}")).toBe(true);
    expect(row.url).not.toEndWith("#boss");
    expect(row.url).not.toInclude("/lore.html");
    expect(row.keywords).not.toContain("Guaranteed rewards");
    expect(row.keywords).not.toContain(finalBoss.name);
  }
  expect(index.some(row => row.category === "Monsters" && row.url.endsWith("#elite"))).toBe(true);
  expect(files.get("database/monsters.md")).toContain('"spoiler":true');
});

test("comparison is opt-in for party, equipment and action choices", () => {
  const files = catalog(CLASSES);
  const comparable = [...files].filter(([path, body]) =>
    path.endsWith(".md") && body.includes("<Catalog can-compare ")).map(([path]) => path).sort();
  expect(comparable).toEqual([
    "database/abilities.md", "database/artifacts.md", "database/forms.md",
    "database/items.md", "index.md", "skills.md",
  ]);
});

test("search prioritizes exact names, prefixes, names, effects and body in that order", async () => {
  const { rankSearch } = await import("../wiki/.vitepress/theme/search");
  const names = ["Shield", "Ward", "High Guard", "Guardian", "Guard"];
  const rows = names.map(name => ({ name, summary: name === "Ward" ? "Guard an ally" : "", keywords: "guard", url: name, category: "Skills" }));
  expect(rankSearch(rows, "  GUARD ").map(r => r.name)).toEqual([...names].reverse());
  expect(rankSearch(rows, "guard ally").map(r => r.name)).toEqual(["Ward"]);
});

test("comparison attributes come from game data", () => {
  const files = catalog(CLASSES);
  for (const h of CLASSES) expect(files.get("index.md")!.includes(`"HP":${h.baseMaxHp},"MP":${h.baseMaxMp}`)).toBe(true);
  for (const name of ["abilities", "artifacts", "forms", "items"]) {
    expect(files.get("database/" + name + ".md")!.includes('"attributes":')).toBe(true);
  }
});
