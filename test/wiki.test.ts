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
  expect(files.has("database/abilities.md")).toBeFalse();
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
