import { describe, test, expect } from "bun:test";
import { RGBA } from "@opentui/core";
import { SLOT_WIDTH, SLOT_GAP, DIVIDER_WIDTH, BATTLEFIELD_CONTENT_WIDTH, battlefieldSlotGap } from "../src/ui/layout";
import { ALL_SPRITES, spriteWidth, spriteHeight, spriteForClass, spriteForMonster, spriteForSummon, assertMonsterSpritesConsistent, renderSpriteInSlot, compositeSpriteRow, torchFrameForFaith, TORCH_SPRITES, CLASS_SPRITES, FORM_SPRITES, MONSTER_SPRITES, ELITE_SPRITES, SUMMON_SPRITES, MAX_UNIT_HEIGHT, spriteSlotLayout, type Sprite } from "../src/ui/sprites";
import { CLASSES } from "../src/data/classes";
import { MONSTER_ARCHETYPES, getArchetype, COMBAT_ROOM_ARCHETYPES, GUARD_ROOM_ARCHETYPES, FINAL_BOSS_ARCHETYPE } from "../src/data/monsters";
import { SUMMON_ARCHETYPES } from "../src/data/summons";

describe("sprite dimensions and palette consistency", () => {
  for (const { name, sprite, maxHeight } of ALL_SPRITES) {
    test(`${name}: every row has the same width, declared by row 0`, () => {
      const width = spriteWidth(sprite);
      expect(width).toBeGreaterThan(0);
      for (const row of sprite.rows) {
        expect(row.length).toBe(width);
      }
    });

    test(`${name}: height is within the design limit (${maxHeight})`, () => {
      expect(spriteHeight(sprite)).toBeLessThanOrEqual(maxHeight);
      expect(spriteHeight(sprite)).toBeGreaterThan(0);
    });

    test(`${name}: every non-'.' character used has a palette entry`, () => {
      const used = new Set(sprite.rows.join("").split("").filter((c) => c !== "."));
      for (const c of used) {
        expect(sprite.palette[c]).toBeDefined();
      }
    });

    test(`${name}: palette colors are valid #rrggbb hex`, () => {
      for (const color of Object.values(sprite.palette)) {
        expect(color).toMatch(/^#[0-9a-fA-F]{6}$/);
      }
    });
  }

  test("every playable class has a sprite", () => {
    for (const cls of CLASSES) {
      expect(() => spriteForClass(cls.id)).not.toThrow();
    }
  });

  test("every summon archetype has a dedicated sprite that fits a unit slot", () => {
    expect(Object.keys(SUMMON_SPRITES).sort()).toEqual(SUMMON_ARCHETYPES.map(({ id }) => id).sort());
    const summonSprites = SUMMON_ARCHETYPES.map(({ id }) => {
      const sprite = spriteForSummon(id);
      expect(sprite).toBe(SUMMON_SPRITES[id]!);
      expect(ALL_SPRITES).toContainEqual({ name: `${id}-summon`, sprite, maxHeight: MAX_UNIT_HEIGHT });
      expect(spriteWidth(sprite)).toBeLessThanOrEqual(SLOT_WIDTH);
      return sprite.rows.join("\n");
    });
    expect(new Set(summonSprites).size).toBe(SUMMON_ARCHETYPES.length);
  });

  test("every form sprite is checked against the unit limits and fits a class slot", async () => {
    const form: Sprite = { palette: { a: "#112233" }, rows: ["aaaa", "aaaa"] };
    FORM_SPRITES["fx-form"] = form;
    try {
      const specifier = "../src/ui/sprites.ts?with-form";
      const { ALL_SPRITES: fresh } = (await import(specifier)) as typeof import("../src/ui/sprites");
      expect(fresh).toContainEqual({ name: "fx-form-form", sprite: form, maxHeight: MAX_UNIT_HEIGHT });
    } finally {
      delete FORM_SPRITES["fx-form"];
    }
    for (const [id, sprite] of Object.entries(FORM_SPRITES)) {
      expect(ALL_SPRITES, id).toContainEqual({ name: `${id}-form`, sprite, maxHeight: MAX_UNIT_HEIGHT });
      expect(spriteWidth(sprite), id).toBeLessThanOrEqual(SLOT_WIDTH);
    }
  });

  test("summon sprite lookup rejects unknown ids", () => {
    expect(() => spriteForSummon("unknown-summon")).toThrow("No sprite for summon archetype: unknown-summon");
    expect(() => spriteForSummon("toString")).toThrow("No sprite for summon archetype: toString");
  });

  test("sprite coverage matches roles exactly: normal/elite/boss/final-boss", () => {
    expect(() => assertMonsterSpritesConsistent(MONSTER_ARCHETYPES)).not.toThrow();
    for (const archetype of MONSTER_ARCHETYPES) {
      for (const tier of ["normal", "elite", "boss"] as const) {
        const wants = archetype.roles.includes(tier);
        if (wants) {
          expect(() => spriteForMonster(archetype.id, tier)).not.toThrow();
        } else {
          expect(() => spriteForMonster(archetype.id, tier)).toThrow();
        }
      }
    }
  });

  test("assertMonsterSpritesConsistent rejects a declared role with no sprite and a sprite with no declared role", () => {
    const rat = getArchetype("dungeon-rat");
    expect(() => assertMonsterSpritesConsistent([{ ...rat, roles: ["normal", "elite"] }])).toThrow(/declares role "elite" but has no elite sprite/);
    const dragon = getArchetype("dragon");
    expect(() => assertMonsterSpritesConsistent([{ ...dragon, roles: ["elite"] }])).toThrow(/has no role "boss" but ships a boss sprite/);
  });

  test("every normal-role archetype has a normal sprite", () => {
    for (const archetype of COMBAT_ROOM_ARCHETYPES) {
      const normal = spriteForMonster(archetype.id, "normal");
      expect(spriteHeight(normal)).toBeLessThanOrEqual(10);
    }
  });

  test("monster style abbreviations are unique", () => {
    const abbrs = MONSTER_ARCHETYPES.map((a) => a.style.abbr);
    expect(new Set(abbrs).size).toBe(abbrs.length);
    for (const abbr of abbrs) expect(abbr).toMatch(/^[A-Z]{3}$/);
  });

  test("every guard archetype has distinct elite and boss sprites; final boss has boss only", () => {
    expect(GUARD_ROOM_ARCHETYPES.length).toBeGreaterThan(0);
    for (const archetype of GUARD_ROOM_ARCHETYPES) {
      const elite = spriteForMonster(archetype.id, "elite");
      const boss = spriteForMonster(archetype.id, "boss");
      expect(JSON.stringify(elite)).not.toBe(JSON.stringify(boss));
      if (archetype.roles.includes("normal")) {
        const normal = spriteForMonster(archetype.id, "normal");
        expect(new Set([normal, elite, boss].map((s) => JSON.stringify(s))).size).toBe(3);
      } else {
        expect(() => spriteForMonster(archetype.id, "normal")).toThrow();
      }
    }
    expect(FINAL_BOSS_ARCHETYPE.id).toBe("the-founder");
    expect(() => spriteForMonster("the-founder", "boss")).not.toThrow();
    expect(() => spriteForMonster("the-founder", "normal")).toThrow();
    expect(() => spriteForMonster("the-founder", "elite")).toThrow();
  });
});

describe("renderSpriteInSlot: bottom-aligned, centered, fixed-size output", () => {
  const dungeonRat = spriteForMonster("dungeon-rat", "normal");
  const boss = spriteForMonster("skeleton-guard", "boss");

  test("always returns exactly slotHeight lines of exactly slotWidth cells, for a short and a tall sprite", () => {
    for (const sprite of [dungeonRat, boss]) {
      const lines = renderSpriteInSlot(sprite, 13, 11);
      expect(lines).toHaveLength(13);
      for (const line of lines) {
        const totalCells = line.reduce((sum, chunk) => sum + chunk.text.length, 0);
        expect(totalCells).toBe(11);
      }
    }
  });

  test("bottom-aligns: padding rows come first, so the top rows are blank and the bottom rows carry colored pixels", () => {
    const lines = renderSpriteInSlot(dungeonRat, 13, 11);
    const hasColor = (line: (typeof lines)[number]) => line.some((c) => c.bg !== undefined);
    expect(hasColor(lines[0]!)).toBe(false);
    expect(hasColor(lines[12]!)).toBe(true);
  });
});

describe("compositeSpriteRow: overlap when a sprite is wider than its slot", () => {
  const solid = (char: string, width: number, color: string): Sprite => ({
    rows: [char.repeat(width)],
    palette: { [char]: color },
  });
  const isColor = (chunk: { bg?: RGBA }, hex: string) => chunk.bg !== undefined && chunk.bg.equals(RGBA.fromHex(hex));

  test("sprites that fit their slot behave like plain side-by-side concatenation", () => {
    const a = solid("A", 3, "#111111");
    const b = solid("B", 3, "#222222");
    const [row] = compositeSpriteRow([a, b], 3, 1, 1);
    expect(row).toHaveLength(7);
    expect(row!.slice(0, 3).every((c) => isColor(c, "#111111"))).toBe(true);
    expect(row![3]!.bg).toBeUndefined();
    expect(row!.slice(4, 7).every((c) => isColor(c, "#222222"))).toBe(true);
  });

  test("an oversized sprite alone is centered on its own slot, bleeding equally on both sides", () => {
    const wide = solid("A", 7, "#111111");
    const [row] = compositeSpriteRow([wide], 3, 1, 1);
    expect(row).toHaveLength(7);
  });

  test("where 2 sprites overlap, the later (rightmost) sprite's opaque pixels win", () => {
    const left = solid("A", 3, "#111111");
    const rightWide = solid("B", 7, "#222222");
    const [row] = compositeSpriteRow([left, rightWide], 3, 1, 0);
    expect(isColor(row![2]!, "#222222")).toBe(true);
    expect(isColor(row![0]!, "#111111")).toBe(true);
  });

  test("a transparent pixel never covers what an earlier sprite already painted", () => {
    const left = solid("A", 3, "#111111");
    const rightWide: Sprite = { rows: [".BBBB"], palette: { B: "#222222" } };
    const [row] = compositeSpriteRow([left, rightWide], 3, 1, 0);
    expect(isColor(row![2]!, "#111111")).toBe(true);
    expect(isColor(row![3]!, "#222222")).toBe(true);
  });

  test("the rightmost sprite in the row is always shown in full, even under a huge middle sprite", () => {
    const left = solid("A", 3, "#111111");
    const huge = solid("C", 30, "#333333");
    const right = solid("D", 3, "#444444");
    const [row] = compositeSpriteRow([left, huge, right], 3, 1, 1);
    const rightColumns = row!.filter((c) => isColor(c, "#444444"));
    expect(rightColumns).toHaveLength(3);
  });
});

describe("the torch", () => {
  test("torch has exactly four upright handheld frames", () => {
    expect(Object.keys(TORCH_SPRITES).sort()).toEqual(["embers", "full", "low", "strong"]);
    for (const frame of Object.values(TORCH_SPRITES)) {
      expect(spriteWidth(frame)).toBe(6);
      expect(spriteHeight(frame)).toBe(14);
      expect(frame.rows.slice(7, 13)).toEqual(Array(6).fill("..BD.."));
    }
  });

  test.each([
    [100, "full"], [75, "full"], [74.9, "strong"], [50, "strong"],
    [49.9, "low"], [25, "low"], [24.9, "embers"], [0, "embers"],
  ] as const)("Faith %s selects the %s torch", (faith, frame) => {
    expect(torchFrameForFaith(faith)).toBe(TORCH_SPRITES[frame]!);
  });
});

describe("battlefield width (normal and elite fights)", () => {
  const permutations = <T,>(items: T[]): T[][] =>
    items.length <= 1 ? [items] : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
  const widest = (sprites: Sprite[], count: number) =>
    sprites.map(spriteWidth).sort((a, b) => b - a).slice(0, count);
  const asSprites = (widths: number[]) => widths.map((width) => ({ rows: ["x".repeat(width)], palette: {} }));
  const sideWidth = (widths: number[], gap: number) =>
    Math.max(...permutations(widths).map((order) => spriteSlotLayout(asSprites(order), SLOT_WIDTH, gap).canvasWidth));

  test("the battlefield keeps the gap when it fits, and fits without it at 150 wide", () => {
    const party = widest([...Object.values(CLASS_SPRITES), ...Object.values(FORM_SPRITES)], 4);
    const monsters = widest([...Object.values(MONSTER_SPRITES), ...Object.values(ELITE_SPRITES)], 3);
    const gap = battlefieldSlotGap(asSprites(party), asSprites(monsters));
    expect([0, SLOT_GAP]).toContain(gap);
    expect(sideWidth(party, gap) + DIVIDER_WIDTH + sideWidth(monsters, gap)).toBeLessThanOrEqual(BATTLEFIELD_CONTENT_WIDTH);
  });

  test("a two-monster fight keeps the preferred gap", () => {
    const party = widest([...Object.values(CLASS_SPRITES), ...Object.values(FORM_SPRITES)], 4);
    const monsters = widest([...Object.values(MONSTER_SPRITES), ...Object.values(ELITE_SPRITES)], 2);
    expect(battlefieldSlotGap(asSprites(party), asSprites(monsters))).toBe(SLOT_GAP);
  });

  test("the torch fits the divider", () => {
    for (const frame of Object.values(TORCH_SPRITES)) expect(spriteWidth(frame)).toBeLessThanOrEqual(DIVIDER_WIDTH);
  });
});
