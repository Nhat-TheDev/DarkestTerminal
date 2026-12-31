import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BALANCE } from "../src/data/balanceConfig";
import { syncBlocks } from "../tools/docs-sync/blocks";
import { checkPairs } from "../tools/docs-sync/pairs";
import { formatFinding, runDocsSync } from "../tools/docs-sync/index";
import type { DocsData, GeneratorSpec } from "../tools/docs-sync/types";
import { loadDocsData } from "../tools/docs-sync/data";
import { abilities } from "../tools/docs-sync/generators/abilities";
import { recommendedAbilities } from "../tools/docs-sync/generators/recommendedAbilities";
import { guardStrength } from "../tools/docs-sync/generators/monsters";
import { stardustChest } from "../tools/docs-sync/generators/stardustChest";
import { ABILITIES, formatAbilityEffect, getAbilityAtLevel, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { getArchetype } from "../src/data/monsters";

const FENCE = "`".repeat(3);
const lines = (...parts: string[]) => parts.join("\n");

const demo: GeneratorSpec = {
  source: "`demo`",
  args: ["n"],
  generate: (_data, args) => ({ columns: ["N"], rows: [[args.n ?? "none"]] }),
};
const boom: GeneratorSpec = {
  source: "`boom`",
  args: [],
  generate: () => {
    throw new Error("kaput");
  },
};
const GENERATORS = { demo, boom };
const NO_DATA = { balance: BALANCE } as DocsData;

describe("syncBlocks", () => {
  const sync = (text: string) => syncBlocks("a.md", text, GENERATORS, NO_DATA);
  const notice = "*Generated from `demo` by `bun run docs:sync`. Do not edit.*";

  test("fills a block from its generator, is idempotent, and ignores fenced blocks", () => {
    const result = sync(lines("before", "", "<!-- docs:begin demo n=7 -->", "stale", "<!-- docs:end -->", "", "after"));
    expect(result.errors).toEqual([]);
    expect(result.text).toBe(
      lines("before", "", "<!-- docs:begin demo n=7 -->", notice, "", "| N |", "|---|", "| 7 |", "<!-- docs:end -->", "", "after"),
    );
    expect(sync(result.text).stale).toEqual([]);

    const fenced = lines(FENCE, "<!-- docs:begin demo n=1 -->", "<!-- docs:end -->", FENCE);
    expect(sync(fenced).text).toBe(fenced);
  });

  test("reports unknown generators, bad arguments, unclosed/nested blocks, and generator errors", () => {
    expect(sync(lines("<!-- docs:begin nope -->", "keep", "<!-- docs:end -->")).errors[0]!.message).toContain("unknown generator");
    expect(sync(lines("<!-- docs:begin demo x=1 -->", "<!-- docs:end -->")).errors[0]!.message).toContain('no argument "x"');
    expect(sync(lines("<!-- docs:begin demo n=1 -->", "text")).errors[0]!.message).toContain("never closed");
    expect(sync(lines("text", "<!-- docs:end -->")).errors[0]!.message).toContain("has no docs:begin");
    expect(sync(lines("<!-- docs:begin boom -->", "<!-- docs:end -->")).errors[0]!.message).toContain("kaput");
  });
});

describe("checkPairs", () => {
  const MADE_UP = { section: { rate: 0.3, hpPercent: 25, count: 5, span: [4, 6] } };
  const pairs = (text: string) => checkPairs("a.md", text, MADE_UP);

  test("accepts matching values and rewrites stale numbers, percentages, and ranges", () => {
    const ok = "`section.count` (5) `section.rate` (30%) `section.hpPercent` (25%) `section.span` (4–6)";
    expect(pairs(ok).findings).toEqual([]);
    expect(pairs("`section.count` (9)").text).toBe("`section.count` (5)");
    expect(pairs("`section.rate` (50%)").text).toBe("`section.rate` (30%)");
    expect(pairs("`section.hpPercent` (50%)").text).toBe("`section.hpPercent` (25%)");
    expect(pairs("`section.span` (1-3)").text).toBe("`section.span` (4-6)");
  });
});

describe("runDocsSync", () => {
  let root = "";
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function project(files: Record<string, string>): void {
    root = mkdtempSync(join(tmpdir(), "docs-sync-"));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  }

  const A = "docs/" + "a.md";
  const data = { balance: { section: { rate: 7 } } } as unknown as DocsData;
  const run = (write: boolean) => runDocsSync({ root, write, data, registry: GENERATORS });
  const DOC = lines("# Doc", "", "<!-- docs:begin demo n=7 -->", "old", "<!-- docs:end -->", "", "Rate: `section.rate` (3).");

  test("check mode reports out-of-date blocks and pairs without writing; write mode fixes both", () => {
    project({ [A]: DOC });
    const checked = run(false);
    expect(checked.findings.map(formatFinding)).toEqual([
      `${A}:3  block "demo" is out of date`,
      `${A}:7  \`section.rate\` says 3 here but is 7 in data/balance-config.json`,
    ]);
    expect(readFileSync(join(root, A), "utf8")).toBe(DOC);

    expect(run(true).findings).toEqual([]);
    expect(run(false).findings).toEqual([]);
  });
});

describe("abilities table", () => {
  test("names the guards that drop each ability and shows it at the highest level", () => {
    const rowsOf = (rarity: string) => abilities.generate(loadDocsData(), { rarity }).rows;
    for (const rarity of ["common", "epic"]) {
      for (const ability of ABILITIES.filter((a) => a.rarity === rarity)) {
        const row = rowsOf(rarity).find((r) => r[0] === `\`${ability.id}\``)!;
        const guards = ability.archetypeIds?.map((id) => getArchetype(id).name).join(", ");
        expect(row.slice(4)).toEqual([guards ?? "Any guard", formatAbilityEffect(getAbilityAtLevel(ability.id, MAX_ABILITY_LEVEL))]);
      }
    }
  });
});

describe("recommended abilities table", () => {
  test("names each class's Commons in order, its Rares, Uniques and Epics apart, a dash where it has none", () => {
    const data = {
      abilities: ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => ({ id, name: id.toUpperCase(), rarity: id > "g" ? "epic" : id > "e" ? "unique" : id > "c" ? "rare" : "common" })),
      classes: [{ name: "Full", recommendedAbilityIds: ["c", "a", "b", "d", "e", "f", "g", "h"] }, { name: "Short", recommendedAbilityIds: ["b", "d"] }],
    } as unknown as DocsData;
    expect(recommendedAbilities.generate(data, {}).rows).toEqual([["Full", "C", "A", "B", "D, E", "F, G", "H"], ["Short", "B", "—", "—", "D", "—", "—"]]);
  });
});

describe("elite pair tables", () => {
  test("lists only the archetypes with a strength, weakest first", () => {
    const archetypes = [{ name: "Heavy", strength: 9 }, { name: "Trash" }, { name: "Light", strength: 2 }];
    const data = { monsters: { archetypes } } as unknown as DocsData;
    expect(guardStrength.generate(data, {}).rows).toEqual([["Light", "2"], ["Heavy", "9"]]);
  });

  test("pairs each chest size with its weight for the weakest and the strongest pair", () => {
    const chest = { sizes: [3, 5], weightsAtWeakest: [8, 1], weightsAtStrongest: [1, 6] };
    const data = { balance: { events: { stardustChest: chest } } } as unknown as DocsData;
    expect(stardustChest.generate(data, {}).rows).toEqual([["3", "8", "1"], ["5", "1", "6"]]);
  });
});
