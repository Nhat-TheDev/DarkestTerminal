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
