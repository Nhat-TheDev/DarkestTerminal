import { describe, test, expect } from "bun:test";
import { ABILITIES, getAbilityAtLevel, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { CLASSES, SKILLS_PER_CLASS, getEffectiveSkill } from "../src/data/classes";
import { MAX_LEVEL } from "../src/data/levelGrowth";
import { t } from "../src/data/strings";
import { createCharacter } from "../src/engine/party";
import { MAIN_TEXT_WIDTH } from "../src/ui/layout";
import { skillMenuHead, skillRowLines } from "../src/ui/screens/combat";

/** Columns inside the Dungeon panel at the smallest supported terminal: past them a menu row wraps and pushes the last option towards the panel's edge. */

describe("skill menu rows", () => {
  test("every skill's row fits one line at the smallest terminal, at its dearest rank", () => {
    for (const cls of CLASSES) {
      for (const skill of cls.skills) {
        const levels = skill.ranks?.map((r) => r.unlockLevel) ?? [1];
        const heads = levels.map((level) => skillMenuHead(SKILLS_PER_CLASS, getEffectiveSkill(skill, level)));
        const longestHead = Math.max(...heads.map((head) => head.length));
        const text = skill.shortDescription ?? skill.description;
        const budget = MAIN_TEXT_WIDTH - longestHead - " — ".length;
        expect(text.length, `${skill.id}: "${text}" has ${text.length} characters, its menu row leaves ${budget}`).toBeLessThanOrEqual(budget);
      }
    }
  });

  test("a basic attack's row keeps every word of what it releases, wrapping only when it has to", () => {
    const effects = ABILITIES.flatMap((ability) => getAbilityAtLevel(ability.id, MAX_ABILITY_LEVEL).effects);
    // Strikes: the basic attack, the one added and each stored one. A draw: a full counter, a share of max MP.
    const strikes = 2 + Math.max(0, ...effects.flatMap((e) => (e.kind === "counter" && e.on === "skillUsed" ? [e.limit!] : [])));
    const gathered = Math.max(...effects.flatMap((e) => (e.kind === "counter" && e.limitOf === "maxMp" ? [e.limit!] : [])));
    for (const cls of CLASSES) {
      const { maxMp } = createCharacter("p1", "Hero", cls, MAX_LEVEL);
      const releases = [t("ui.releaseStrikes", { count: strikes }), t("ui.releaseDraw", { amount: Math.round((maxMp * gathered) / 100) })];
      for (const skill of cls.skills.filter((s) => s.slot === 0)) {
        const head = skillMenuHead(1, getEffectiveSkill(skill, MAX_LEVEL));
        const text = skill.shortDescription ?? skill.description;
        for (const release of releases) {
          const lines = skillRowLines(head, text, release);
          const whole = `${head} — ${text}${t("ui.skillRelease", { release })}`;
          for (const line of lines) expect(line.length, `${cls.id}: "${line}"`).toBeLessThanOrEqual(MAIN_TEXT_WIDTH);
          expect(lines.map((line) => line.trim()).join(" ")).toBe(whole.trim());
          expect(lines.length, cls.id).toBe(whole.length <= MAIN_TEXT_WIDTH ? 1 : 2);
        }
      }
    }
  });
});
