import { afterEach, describe, test, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createTestRenderer } from "@opentui/core/testing";
import { showPartySelect } from "../src/ui/partySelect";
import { CLASSES } from "../src/data/classes";
import { getReligion } from "../src/data/religions";
import { ABILITIES, abilityName, formatAbilityEffect, getAbility, getAbilityAtLevel, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { STRINGS, t } from "../src/data/strings";
import { BALANCE } from "../src/data/balanceConfig";
import { loadProfile, profileFilename, saveProfile } from "../src/engine/profile";
import { addCopy, emptyMemory } from "../src/engine/memory";
import { clearSlot } from "../src/engine/save";
import type { AbilityMemory, Id } from "../src/types";

const COMMONS = ABILITIES.filter((a) => a.rarity === "common");

function holding(ids: Id[], startersChosen = true): AbilityMemory {
  return { ...emptyMemory(), startersChosen, held: Object.fromEntries(ids.map((id) => [id, { level: 0, spares: 0 }])) };
}

function setMemory(memory: AbilityMemory, slotId = "slot1") {
  saveProfile(slotId, { ...loadProfile(slotId), memory });
}

async function openScreen(exitHint?: string, classes = CLASSES, slotId: Id | null = "slot1") {
  const harness = await createTestRenderer({ width: 150, height: 45 });
  const picked = showPartySelect(harness.renderer, classes, slotId, exitHint);
  await harness.renderOnce();
  const press = async (key: string) => {
    if (key === "LEFT" || key === "RIGHT") harness.mockInput.pressArrow(key === "LEFT" ? "left" : "right");
    else if (key === "ESCAPE") {
      harness.mockInput.pressEscape();
      // A lone Esc reaches the handler only once the parser stops waiting for an escape sequence.
      await new Promise((resolve) => setTimeout(resolve, 50));
    } else harness.mockInput.pressKey(key);
    await harness.renderOnce();
  };
  return { ...harness, picked, press, frame: () => harness.captureCharFrame() };
}

const corners = (shown: string) => {
  const rows = shown.split("\n");
  const top = rows.findIndex((r) => r.includes("┌"));
  const bottom = rows.findIndex((r) => r.includes("└"));
  return { top, bottom, left: rows[top]!.indexOf("┌"), right: rows[top]!.indexOf("┐") };
};

describe("party select", () => {
  beforeEach(() => setMemory(holding(COMMONS.map((a) => a.id))));
  afterEach(() => clearSlot("slot1"));

  test("every party of four classes can give each hero a different recommended Common", () => {
    const common = new Set(COMMONS.map((a) => a.id));
    const canSeat = (classes: typeof CLASSES, taken: Id[]): boolean => {
      const [next, ...rest] = classes;
      return !next || next.recommendedAbilityIds.some((id) => common.has(id) && !taken.includes(id) && canSeat(rest, [...taken, id]));
    };
    const parties = (from: number, size: number): (typeof CLASSES)[] =>
      size === 0 ? [[]] : CLASSES.slice(from).flatMap((cls, i) => parties(from + i + 1, size - 1).map((rest) => [cls, ...rest]));
    const stuck = parties(0, BALANCE.party.size).filter((party) => !canSeat(party, []));
    expect(stuck.map((party) => party.map((cls) => cls.id).join(" "))).toEqual([]);
  });

  test("every class recommends a Rare after its Commons, and any Unique and Epic after that", () => {
    const order = ["common", "rare", "unique", "epic"];
    for (const cls of CLASSES) {
      const rarities = cls.recommendedAbilityIds.map((id) => getAbility(id).rarity);
      expect(rarities, cls.id).toContain("rare");
      expect(rarities, cls.id).toEqual([...rarities].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    }
  });

  test.each([
    ["unique", ["acolyte", "paladin", "summoner"]],
    ["epic", ["druid", "jester", "rogue", "viking", "warlock"]],
  ] as const)("every %s ability is some class's pick, and only some classes have none", (rarity, expected) => {
    const picks = new Set(CLASSES.flatMap((cls) => cls.recommendedAbilityIds));
    expect(ABILITIES.filter((a) => a.rarity === rarity && !picks.has(a.id)).map((a) => a.id)).toEqual([]);
    const without = CLASSES.filter((cls) => !cls.recommendedAbilityIds.some((id) => getAbility(id).rarity === rarity));
    expect(without.map((cls) => cls.id).sort()).toEqual([...expected]);
  });

  test("every page shows each held ability whole at 150x45, at +0 and at the top level", async () => {
    for (const level of [0, MAX_ABILITY_LEVEL]) {
      setMemory({ ...holding([]), held: Object.fromEntries(ABILITIES.map((a) => [a.id, { level, spares: 0 }])) });
      for (const cls of CLASSES) {
        const { frame, press, renderer } = await openScreen(undefined, [cls]);
        try {
          await press("RETURN");
          const seen = new Set<string>();
          while (!seen.has(frame())) {
            seen.add(frame());
            await press("RIGHT");
          }
          const words = [...seen].map((page) => page.replace(/[│\s]+/g, " ")).join(" ");
          for (const a of ABILITIES) {
            const effect = formatAbilityEffect(getAbilityAtLevel(a.id, level)).replace(/\s+/g, " ");
            expect(words, `${cls.id} +${level} ${a.id}`).toContain(effect);
          }
          for (const page of seen) {
            expect(page, cls.id).toContain("└");
            expect(page, cls.id).toContain("[Esc] Back");
          }
        } finally {
          renderer.destroy();
        }
      }
    }
  }, 30_000);

  test("all nine commons are on page 1 at +0", async () => {
    for (const cls of CLASSES) {
      const { frame, press, renderer } = await openScreen(undefined, [cls]);
      try {
        await press("RETURN");
        for (const a of COMMONS) expect(frame(), `${cls.id} ${a.id}`).toContain(`${a.name} (${a.rarity})`);
      } finally {
        renderer.destroy();
      }
    }
  });

  test("labels each class religion while browsing and choosing an ability", async () => {
    for (const cls of CLASSES) {
      const { frame, press, renderer } = await openScreen(undefined, [cls]);
      try {
        const label = `Religion: ${getReligion(cls.religionId).name}`;
        expect(frame(), cls.id).toContain(label);
        await press("RETURN");
        expect(frame(), cls.id).toContain(label);
      } finally {
        renderer.destroy();
      }
    }
  });

  test("shows one class at a time with its stats, passive and first two skills", async () => {
    const { frame, press, renderer } = await openScreen();
    const first = CLASSES[0]!;
    expect(frame()).toContain(first.name.toUpperCase());
    expect(frame()).toContain(first.passiveSkill.name);
    for (const slot of [1, 2]) expect(frame()).toContain(first.skills.find((s) => s.slot === slot)!.name);
    expect(frame()).not.toContain(first.skills.find((s) => s.slot === 3)!.name);
    expect(frame()).not.toContain("[Esc] Undo");

    await press("RIGHT");
    expect(frame()).toContain(CLASSES[1]!.name.toUpperCase());
    await press("LEFT");
    await press("LEFT");
    expect(frame()).toContain(CLASSES[CLASSES.length - 1]!.name.toUpperCase());
    renderer.destroy();
  });

  test("shows each class's accuracy on the speed row", async () => {
    const { frame, press, renderer } = await openScreen();
    const pad = (value: number) => String(value).padStart(3);
    for (const cls of CLASSES) {
      const row = frame().split("\n").find((r) => r.includes("SPD"));
      expect(row, cls.id).toContain(`SPD ${pad(cls.baseSpeed)}   ACC ${pad(cls.baseAccuracy)}`);
      await press("RIGHT");
    }
    renderer.destroy();
  });

  test("every class's page fits at the minimum supported size", async () => {
    const { frame, press, renderer } = await openScreen();
    for (const cls of CLASSES) {
      const shown = frame();
      expect(shown, cls.id).toContain("Choose your party (0/4)");
      expect(shown, cls.id).toContain(cls.skills.find((s) => s.slot === 2)!.name);
      expect(shown, cls.id).toContain("[Enter] Pick");
      await press("RIGHT");
    }
    renderer.destroy();
  });

  test("the class block keeps the same size and place for every class", async () => {
    const { frame, press, renderer } = await openScreen();
    const first = corners(frame());
    expect(first.top).toBeGreaterThanOrEqual(0);
    for (const cls of CLASSES) {
      expect(corners(frame()), cls.id).toEqual(first);
      await press("RIGHT");
    }
    renderer.destroy();
  });

  test("the ability block keeps its size on every page, with every ability unlocked", async () => {
    const profile = loadProfile("slot1");
    const before = structuredClone(profile.memory);
    for (const a of ABILITIES) addCopy(profile.memory, a.id);
    saveProfile("slot1", profile);
    try {
      const { frame, press, renderer } = await openScreen();
      await press("RETURN");
      const first = corners(frame());
      const seen = new Set<string>();
      let page = 1;
      while (!seen.has(frame())) {
        seen.add(frame());
        expect(corners(frame()), `page ${page}`).toEqual(first);
        expect(frame(), `page ${page}`).toContain("[Esc] Back");
        await press("RIGHT");
        page++;
      }
      for (const a of ABILITIES) expect([...seen].some((shown) => shown.includes(a.name)), a.id).toBe(true);
      renderer.destroy();
    } finally {
      profile.memory = before;
      saveProfile("slot1", profile);
    }
  });

  test("a pick goes to the ability list, then the class leaves the browse list", async () => {
    const { frame, press, renderer } = await openScreen();
    await press("RETURN");
    expect(frame()).toContain("[0] Skip");
    expect(frame()).toContain("[Esc] Back");
    await press("1");
    expect(frame()).toContain("Choose your party (1/4)");
    expect(frame()).toContain("[Esc] Undo");
    expect(frame()).toContain(`of ${CLASSES.length - 1}`);
    for (let i = 0; i < CLASSES.length; i++) {
      expect(frame()).not.toContain(` ${CLASSES[0]!.name.toUpperCase()}`);
      await press("RIGHT");
    }
    renderer.destroy();
  });

  test("four picks return four different classes, each with a distinct ability or none", async () => {
    const { press, picked } = await openScreen();
    await press("RETURN");
    await press("1");
    await press("RETURN");
    await press("2");
    await press("RIGHT");
    await press("RETURN");
    await press("0");
    await press("RETURN");
    await press("3");
    const party = (await picked)!;
    expect(party.length).toBe(BALANCE.party.size);
    expect(new Set(party.map((p) => p.classId)).size).toBe(party.length);
    const abilities = party.map((p) => p.abilityId).filter((id) => id !== null);
    expect(new Set(abilities).size).toBe(abilities.length);
    expect(party[2]!.abilityId).toBeNull();
    for (const id of abilities) expect(ABILITIES.some((a) => a.id === id)).toBe(true);
  });

  test("a taken ability stays in place, dimmed and marked taken, and its digit does nothing", async () => {
    const { frame, press, renderer } = await openScreen();
    await press("RETURN");
    const first = frame().match(/\[1\] ([^(]+) \(/)![1]!.trim();
    await press("1");
    await press("RETURN");
    expect(frame()).toContain(`[1] ${first} (common) (taken)`);
    await press("1");
    expect(frame()).toContain("Choose an ability for the");
    expect(frame()).toContain("Party:");
    expect(frame()).toContain(`(${first})`);
    renderer.destroy();
  });

  test("each class marks its recommended abilities with * and explains the mark", async () => {
    const cls = CLASSES[0]!;
    setMemory(holding([...COMMONS.map((a) => a.id), ...cls.recommendedAbilityIds.filter((id) => getAbility(id).rarity !== "common")]));
    const { frame, press, renderer } = await openScreen();
    await press("RETURN");
    const seen = new Set<string>();
    while (!seen.has(frame())) {
      seen.add(frame());
      await press("RIGHT");
    }
    const shown = [...seen].join("\n");
    for (const id of cls.recommendedAbilityIds) {
      const ability = ABILITIES.find((a) => a.id === id)!;
      expect(shown).toContain(`${ability.name} (${ability.rarity}) *`);
    }
    const other = ABILITIES.find((a) => a.rarity === "common" && !cls.recommendedAbilityIds.includes(a.id))!;
    expect(shown).toContain(`${other.name} (${other.rarity})`);
    expect(shown).not.toContain(`${other.name} (${other.rarity}) *`);
    expect(shown).toContain(STRINGS["partySelect.recommendedLegend"]!);
    renderer.destroy();
  });

  test("a list without a marked ability shows no legend", async () => {
    const cls = CLASSES[0]!;
    setMemory(holding(COMMONS.filter((a) => !cls.recommendedAbilityIds.includes(a.id)).map((a) => a.id)));
    const { frame, press, renderer } = await openScreen();
    await press("RETURN");
    expect(frame()).toContain("Choose an ability for the");
    expect(frame()).not.toContain(STRINGS["partySelect.recommendedLegend"]!);
    renderer.destroy();
  });

  test("a class that recommends nothing shows no * and no legend", async () => {
    const classes = CLASSES.map((c, i) => (i === 0 ? { ...c, recommendedAbilityIds: [] } : c));
    const harness = await createTestRenderer({ width: 150, height: 45 });
    showPartySelect(harness.renderer, classes, "slot1");
    await harness.renderOnce();
    harness.mockInput.pressKey("RETURN");
    await harness.renderOnce();
    const shown = harness.captureCharFrame();
    expect(shown).toContain("Choose an ability for the");
    expect(shown).not.toContain(") *");
    expect(shown).not.toContain(STRINGS["partySelect.recommendedLegend"]!);
    harness.renderer.destroy();
  });

  test("Esc backs out of the ability list, and from browsing undoes the last pick", async () => {
    const { press, frame, picked } = await openScreen();
    await press("RETURN");
    await press("ESCAPE");
    expect(frame()).toContain("Choose your party (0/4)");
    expect(frame()).toContain(CLASSES[0]!.name.toUpperCase());

    await press("RETURN");
    await press("1");
    await press("ESCAPE");
    expect(frame()).toContain("Choose your party (0/4)");
    expect(frame()).toContain(CLASSES[0]!.name.toUpperCase());

    for (let i = 0; i < 4; i++) {
      await press("RETURN");
      await press("0");
    }
    const party = (await picked)!;
    expect(party.map((p) => p.classId)).toEqual(CLASSES.slice(0, 4).map((c) => c.id));
  });

  test("Esc with an empty party leaves the screen", async () => {
    const { press, frame, picked } = await openScreen();
    expect(frame()).toContain("[Esc] Back");
    await press("ESCAPE");
    expect(await picked).toBeNull();
  });

  test("the exit hint replaces [Esc] Back until a recruit is in the party", async () => {
    const { press, frame, picked } = await openScreen("partySelect.mainMenuHint");
    expect(frame()).toContain("[Esc] Main Menu");
    expect(frame()).not.toContain("[Esc] Back");

    await press("RETURN");
    await press("0");
    expect(frame()).toContain("[Esc] Undo");
    expect(frame()).not.toContain("[Esc] Main Menu");

    await press("ESCAPE");
    await press("ESCAPE");
    expect(await picked).toBeNull();
  });

  const starterFooter = (shown: string) => {
    const rows = shown.match(/│ +\[\d\] /g)!.length;
    return t("partySelect.starterHint", { keys: rows > 1 ? `1-${rows}` : "1" });
  };

  async function pages({ frame, press }: Awaited<ReturnType<typeof openScreen>>): Promise<string[]> {
    const seen = new Set<string>();
    while (!seen.has(frame())) {
      seen.add(frame());
      await press("RIGHT");
    }
    return [...seen];
  }

  test("run 1 lists every common and no Skip", async () => {
    setMemory(emptyMemory());
    const screen = await openScreen();
    const { frame, press, renderer } = screen;
    await press("RETURN");
    const shown = await pages(screen);
    for (const a of COMMONS) expect(shown.some((page) => page.includes(`${a.name} (${a.rarity})`)), a.id).toBe(true);
    for (const page of shown) {
      for (const a of ABILITIES.filter((a) => a.rarity !== "common")) expect(page, a.id).not.toContain(`${a.name} (`);
      expect(page).not.toContain("[0]");
      expect(page).not.toContain("Skip");
      expect(page).toContain(starterFooter(page));
    }

    const before = frame();
    await press("0");
    expect(frame()).toBe(before);
    renderer.destroy();
  });

  test("the run 1 ability block is the same size as a later run's", async () => {
    const later = await openScreen();
    await later.press("RETURN");
    const expected = corners(later.frame());
    later.renderer.destroy();

    setMemory(emptyMemory());
    const first = await openScreen();
    await first.press("RETURN");
    expect(corners(first.frame())).toEqual(expected);
    first.renderer.destroy();
  });

  test("run 2 lists only what Memory holds, with levels", async () => {
    const [kept, ...notHeld] = COMMONS;
    const memory = holding(["bloodletting", kept!.id]);
    memory.held["bloodletting"] = { level: 2, spares: 1 };
    setMemory(memory);
    const { frame, press, renderer } = await openScreen();
    await press("RETURN");

    const shown = frame();
    const upgraded = getAbility("bloodletting");
    const effect = formatAbilityEffect(getAbilityAtLevel(upgraded.id, 2));
    expect(effect).not.toBe(formatAbilityEffect(upgraded));
    const row = new RegExp(`\\[(\\d)\\] ${upgraded.name} \\+2 \\(${upgraded.rarity}\\)`).exec(shown);
    expect(row).not.toBeNull();
    // The list wraps inside its box.
    expect(shown.replace(/[│\s]+/g, " ")).toContain(effect);
    expect(shown).toContain(`${kept!.name} (${kept!.rarity})`);
    expect(shown).not.toContain(`${kept!.name} +`);
    for (const a of notHeld) expect(shown, a.id).not.toContain(a.name);
    expect(shown).toContain("[0] Skip");

    await press(row![1]!);
    expect(frame()).toContain(`(${abilityName(upgraded.id, 2)})`);
    renderer.destroy();
  });

  test("an old slot gets the choice once: commons and what it holds, with no Skip", async () => {
    setMemory(holding(["bloodletting"], false));
    const { frame, press, renderer } = await openScreen();
    await press("RETURN");
    const rows = frame().match(/\[\d\] /g)!.length;
    expect(frame()).toContain(`${t("partySelect.starterHint", { keys: `1-${rows}` })}   ${t("ui.hintPage")}   ${t("partySelect.abilityBackHint")}`);
    const seen = new Set<string>();
    while (!seen.has(frame())) {
      seen.add(frame());
      expect(frame()).not.toContain("Skip");
      await press("RIGHT");
    }
    for (const a of [...COMMONS, getAbility("bloodletting")]) expect([...seen].some((shown) => shown.includes(`${a.name} (`)), a.id).toBe(true);
    renderer.destroy();
  });

  test("a drop waiting for room is not offered", async () => {
    const waiting = getAbility("bloodletting");
    setMemory({ ...holding(COMMONS.map((a) => a.id)), waitingId: waiting.id });
    const { frame, press, renderer } = await openScreen();
    await press("RETURN");
    const seen = new Set<string>();
    while (!seen.has(frame())) {
      seen.add(frame());
      expect(frame()).not.toContain(waiting.name);
      await press("RIGHT");
    }
    renderer.destroy();
  });

  test("overwriting a slot offers the run 1 list", async () => {
    setMemory(holding(["bloodletting"]));
    const { frame, press, renderer } = await openScreen(undefined, CLASSES, null);
    await press("RETURN");
    expect(frame()).toContain(starterFooter(frame()));
    expect(frame()).not.toContain(getAbility("bloodletting").name);
    renderer.destroy();
  });

  test("leaving party select stores nothing", async () => {
    setMemory(holding(["bloodletting"], false));
    const profilePath = join(process.env.DARKEST_TERMINAL_SAVE_DIR!, profileFilename("slot1"));
    const before = readFileSync(profilePath);
    for (const slotId of ["slot1", null]) {
      const { press, picked } = await openScreen(undefined, CLASSES, slotId);
      await press("RETURN");
      await press("1");
      await press("ESCAPE");
      await press("ESCAPE");
      expect(await picked).toBeNull();
      expect(readFileSync(profilePath).equals(before)).toBe(true);
    }
  });
});
