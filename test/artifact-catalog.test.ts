import { expect, test } from "bun:test";
import { validateArtifactCatalog } from "../src/data/artifactRules";
import { ARTIFACTS, formatArtifactEffect, getArtifact, getArtifactAtGrade } from "../src/data/artifacts";
import { findLongDecimals } from "../tools/random-play/checks";
import type { ArtifactDefinition } from "../src/types";

const pendant: ArtifactDefinition = {
  id: "test-pendant", name: "Pendant", description: "", rarity: "common", effects: [],
  statPackage: { maxHp: { flat: 18, percent: 10 } },
  rules: [{
    key: "calm", event: "roundEnded", limit: { kind: "room", uses: 3 },
    conditions: [{ kind: "fearAbove", threshold: 70 }], operations: [{ kind: "reduceFear", amount: 5 }],
  }],
};

test("the catalog validates authored stat packages and round-end rules", () => {
  expect(() => validateArtifactCatalog([pendant])).not.toThrow();
});

test("the catalog rejects an invalid limiter and empty mechanics", () => {
  const badLimit = structuredClone(pendant);
  Object.assign(badLimit.rules![0]!.limit, { uses: 4 });
  expect(() => validateArtifactCatalog([badLimit])).toThrow(/calm.*limit/i);
  const empty = { ...pendant, statPackage: {}, rules: [] };
  expect(() => validateArtifactCatalog([empty])).toThrow(/mechanic/i);
});

test("grade 1 requires an authored profile and overrides only named existing parameters", () => {
  const original = getArtifact("pendant-of-calm");
  const approved = original.upgradeProfile;
  delete original.upgradeProfile;
  expect(() => getArtifactAtGrade(original.id, 1)).toThrow(/profile/i);
  original.upgradeProfile = {
    statPackage: { maxHp: { flat: 22, percent: 12.5 } },
    rules: { calm: { amount: 6 } },
  };
  try {
    expect(() => validateArtifactCatalog([original])).not.toThrow();
    const upgrade = getArtifactAtGrade(original.id, 1);
    expect(upgrade.statPackage?.maxHp).toEqual({ flat: 22, percent: 12.5 });
    expect(upgrade.rules![0]!.operations).toEqual([{ kind: "reduceFear", amount: 6 }]);
    expect(upgrade.rules![0]!.conditions).toEqual(original.rules![0]!.conditions);
    expect(original.rules![0]!.operations).toEqual([{ kind: "reduceFear", amount: 5 }]);
    original.upgradeProfile.rules = { missing: { amount: 6 } };
    expect(() => validateArtifactCatalog([original])).toThrow(/unknown rule/i);
    original.upgradeProfile.rules = { calm: { percent: 20 } };
    expect(() => validateArtifactCatalog([original])).toThrow(/parameter/i);
  } finally {
    original.upgradeProfile = approved;
  }
});

test("upgrade overrides cannot change operation identity or target gate", () => {
  const artifact = structuredClone(getArtifact("cracked-scrying-glass"));
  const key = artifact.rules![0]!.key;
  artifact.upgradeProfile = { rules: { [key]: JSON.parse('{"kind":"actionOffense"}') } };
  expect(() => validateArtifactCatalog([artifact])).toThrow(/incompatible upgrade parameter/i);
  artifact.upgradeProfile.rules![key] = JSON.parse('{"gate":"poison"}');
  expect(() => validateArtifactCatalog([artifact])).toThrow(/incompatible upgrade parameter/i);
});

test("reviewed retaliation uses base Attack and never falls back to HP-loss scaling", () => {
  for (const grade of [0, 1] as const) {
    const artifact = getArtifactAtGrade("spiked-cloak", grade);
    expect(artifact.rules![0]!.operations[0]).toMatchObject({ kind: "retaliate", percent: grade ? 60 : 50 });
    expect(artifact.rules![0]!.operations[0]).not.toHaveProperty("capPercent");
    expect(formatArtifactEffect(artifact)).toContain(`${grade ? 60 : 50}% of base Attack`);
  }
});

test("reviewed effect summaries describe the changed mechanics", () => {
  expect(formatArtifactEffect(getArtifact("quickcharge-rune"))).toContain("reset that skill’s cooldown so it is ready");
  expect(formatArtifactEffect(getArtifact("bloodthirsty-blade"))).toContain("consume the stack with the fewest remaining ticks");
  expect(formatArtifactEffect(getArtifactAtGrade("red-glass-ampoule", 1))).toContain("Spend 2 Bleeding stacks");
  expect(formatArtifactEffect(getArtifact("unstable-core"))).toContain("HP equal to the max MP it granted");
  expect(formatArtifactEffect(getArtifact("clock-without-hands"))).toContain("If another ordinary skill is on cooldown");
});

test("reviewed grade values preserve the explicitly approved limits and ranks", () => {
  const base = (id: string) => getArtifact(id).rules![0]!;
  const grade = (id: string) => getArtifactAtGrade(id, 1).rules![0]!;
  expect(base("worn-wedding-band").operations[0]).toMatchObject({ durationTurns: 2 });
  expect(getArtifact("worn-wedding-band").statPackage?.maxMp).toEqual({ flat: 15, percent: 20 });
  expect(getArtifactAtGrade("worn-wedding-band", 1).statPackage?.maxMp).toEqual({ flat: 18, percent: 24 });
  expect(base("heavy-guilt").limit).toEqual({ kind: "room", uses: 3, oncePerRound: true });
  expect(base("sleepless-watch").operations[0]).toMatchObject({ freezeFearGainTurns: 1 });
  expect(grade("sleepless-watch").operations[0]).toMatchObject({ freezeFearGainTurns: 2 });
  expect(grade("thunder-totem").operations[0]).toMatchObject({ percent: 75, stunChance: 12 });
  expect(grade("red-glass-ampoule").operations[0]).toMatchObject({ percent: 55, stacksToConsume: 2 });
  expect(grade("venomous-dagger-relic").operations[0]).toMatchObject({ statusEffectId: "magic-poison-ii", turns: 3 });
  expect(grade("eternal-scholars-tome").operations[0]).toMatchObject({ teamMpPercent: 2.5, wearerMpPercent: 3.75 });
  expect(base("reapers-covenant").operations[0]).toMatchObject({ storeExcessHeal: true });
  expect(getArtifact("unstable-core").skillCostIncreasePercent).toBe(25);
  expect(base("unstable-core").operations[0]).toMatchObject({ percent: 0, damageBonus: 40 });
});

test("a continuous MP surcharge must be positive and a rule surcharge cannot be negative", () => {
  const artifact = structuredClone(getArtifact("unstable-core"));
  artifact.skillCostIncreasePercent = 0;
  expect(() => validateArtifactCatalog([artifact])).toThrow(/continuous percentage/i);
  artifact.skillCostIncreasePercent = 25;
  Object.assign(artifact.rules![0]!.operations[0]!, { percent: -1 });
  expect(() => validateArtifactCatalog([artifact])).toThrow(/MP surcharge/i);
});

test("the complete base catalog matches the tier, stat, curse and Forge eligibility contract", () => {
  expect(ARTIFACTS.map((artifact) => artifact.rarity).reduce((counts, tier) => {
    counts[tier] = (counts[tier] ?? 0) + 1;
    return counts;
  }, {} as Record<string, number>)).toEqual({ common: 18, rare: 34, unique: 35, epic: 14 });
  expect(ARTIFACTS.filter((artifact) => artifact.statPackage)).toHaveLength(74);
  expect(ARTIFACTS.filter((artifact) => artifact.isCursed)).toHaveLength(8);
  expect(ARTIFACTS.filter((artifact) => artifact.forgeExclusion)).toHaveLength(31);
  expect(ARTIFACTS.filter((artifact) => artifact.forgeExclusion === "specialist")).toHaveLength(9);
  expect(ARTIFACTS.every((artifact) => artifact.rules?.length && artifact.effects.length === 0)).toBe(true);
  expect(ARTIFACTS.some((artifact) => artifact.forgeExclusion && artifact.upgradeProfile)).toBe(false);
  for (const artifact of ARTIFACTS) {
    if (artifact.upgradeProfile) expect(getArtifactAtGrade(artifact.id, 1)).not.toEqual(artifact);
  }
});

test("the confirmed Forge mechanics are displayable without long decimals", () => {
  for (const artifact of ARTIFACTS) {
    if (artifact.upgradeProfile) expect(findLongDecimals(formatArtifactEffect(getArtifactAtGrade(artifact.id, 1)))).toEqual([]);
  }
});

test("Guardian's tempered recovery retains its activation rule and Fear relief", () => {
  const base = getArtifact("guardians-unburnt-ember").rules![0]!;
  const tempered = getArtifactAtGrade("guardians-unburnt-ember", 1).rules![0]!;
  expect(tempered.limit).toEqual(base.limit);
  expect(tempered.event).toBe(base.event);
  expect(tempered.operations[0]).toMatchObject({ ...base.operations[0], basePercent: 2.75 });
});

test.each([
  ["quickcharge-rune", { turns: 1.5 }, /debuff-cooldown.*integer/i],
  ["ember-wick", { turns: 2.5 }, /holy-burning.*integer/i],
  ["ember-wick", { statusEffectId: undefined }, /holy-burning.*status/i],
  ["ember-wick", { statusEffectId: "unknown-forge-test-status" }, /unknown status/i],
] as const)("the catalog rejects malformed %s rule parameters (%j)", (id, override, error) => {
  const artifact = structuredClone(getArtifact(id));
  Object.assign(artifact.rules![0]!.operations[0]!, override);
  expect(() => validateArtifactCatalog([artifact])).toThrow(error);
});

test("the catalog rejects an empty named upgrade instead of leaving the base rule active", () => {
  const artifact = structuredClone(pendant);
  artifact.upgradeProfile = { rules: { calm: { amount: 6 } } };
  artifact.upgradeProfile.rules!.calm = JSON.parse("{}");
  expect(() => validateArtifactCatalog([artifact])).toThrow(/parameter.*calm/i);
});

test("grade-specific cadence overrides preserve the base limiter and appear in the effect text", () => {
  const original = getArtifact("signal-whistle");
  const base = structuredClone(original);
  const upgraded = getArtifactAtGrade(original.id, 1);
  expect(original).toEqual(base);
  expect(upgraded.rules![0]!.limit).toEqual({ kind: "ownerTurn", turns: 4 });
  expect(original.rules![0]!.limit).toEqual({ kind: "ownerTurn", turns: 3 });
  expect(upgraded.rules![0]!.operations[0]).toMatchObject({ kind: "inspireQueuedAttacker", percent: 37.9, turns: 1 });
  expect(formatArtifactEffect(upgraded)).not.toEqual(formatArtifactEffect(original));
  Object.assign(upgraded.rules![0]!.limit, { turns: 1 });
  expect(original.upgradeProfile!.limits!["inspire-attacker"]).toEqual({ kind: "ownerTurn", turns: 4 });
  expect(getArtifactAtGrade(original.id, 1).rules![0]!.limit).toEqual({ kind: "ownerTurn", turns: 4 });
  const operationOnly = getArtifactAtGrade("sharp-claw", 1);
  Object.assign(operationOnly.rules![0]!.limit, { uses: 1 });
  expect(getArtifact("sharp-claw").rules![0]!.limit).toEqual({ kind: "continuous" });
  expect(getArtifactAtGrade("sharp-claw", 1).rules![0]!.limit).toEqual({ kind: "continuous" });
});

test("grade-specific conditions replace the base rule gate in the authored profile", () => {
  const artifact = getArtifact("quickcharge-rune");
  expect(getArtifactAtGrade(artifact.id, 1).rules![0]!.conditions).toEqual([
    { kind: "ownerTurnAtLeast", turns: 2 },
  ]);
  expect(artifact.rules![0]!.conditions).toEqual([{ kind: "ownerTurnAtLeast", turns: 3 }]);
  expect(formatArtifactEffect(getArtifactAtGrade(artifact.id, 1))).toContain("available from owner turn 2");
});

test("reviewed profiles preserve limits and remove superseded grade overrides", () => {
  const sleepless = getArtifactAtGrade("sleepless-watch", 1).rules![0]!;
  expect(sleepless.operations[0]).toEqual({ kind: "preventFearLoss", freezeFearGainTurns: 2 });
  expect(getArtifact("sleepless-watch").rules![0]!.operations[0]).toEqual({ kind: "preventFearLoss", freezeFearGainTurns: 1 });
  expect(getArtifact("choirmasters-baton").upgradeProfile).toBeUndefined();
  expect(getArtifact("choirmasters-baton").forgeExclusion).toBe("specialist");
  expect(getArtifact("fused-twin-coins").upgradeProfile?.rules).toBeUndefined();
  expect(getArtifact("snapped-ritual-blade").upgradeProfile?.rules).toEqual({ "marked-strike": { percent: 50 } });
  expect(getArtifactAtGrade("sharp-claw", 1).rules![0]!.limit).toEqual({ kind: "continuous" });
});

test("the formatter shows new cooldowns, gates, statuses and DEF base-stat semantics", () => {
  const quickcharge = formatArtifactEffect(getArtifactAtGrade("quickcharge-rune", 1));
  expect(quickcharge).toContain("available from owner turn 2");
  expect(quickcharge).toContain("4-turn cooldown");
  expect(formatArtifactEffect(getArtifact("torn-lock-plate"))).toContain("no cooldown");
  expect(formatArtifactEffect(getArtifact("crown-of-destruction"))).toContain("fire damage");
  expect(formatArtifactEffect(getArtifact("heart-of-stone"))).toContain("base defense");
});

test("grade-specific limiter validation rejects unknown rules, changed limiter kinds and invalid counts", () => {
  const artifact = structuredClone(pendant);
  artifact.upgradeProfile = { limits: { missing: { kind: "room", uses: 2 } } };
  expect(() => validateArtifactCatalog([artifact])).toThrow(/upgrade limit/i);
  artifact.upgradeProfile.limits = { calm: { kind: "ownerTurn", turns: 2 } };
  expect(() => validateArtifactCatalog([artifact])).toThrow(/upgrade limit/i);
  artifact.upgradeProfile.limits = { calm: { kind: "room", uses: 2 } };
  Object.assign(artifact.upgradeProfile.limits.calm!, { uses: 0 });
  expect(() => validateArtifactCatalog([artifact])).toThrow(/limit/i);
  artifact.upgradeProfile.limits = { calm: { kind: "room", uses: 2 } };
  expect(() => validateArtifactCatalog([artifact])).not.toThrow();
});
