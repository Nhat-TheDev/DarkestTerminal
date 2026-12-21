import { expect, test } from "bun:test";
import { getArtifact, getArtifactAtGrade } from "../src/data/artifacts";
import { artifactStatBoostSum } from "../src/engine/artifacts";
import { characterBaseStats, recomputeCharacterStats } from "../src/engine/party";
import type { ArtifactStatPackage } from "../src/types";
import { artifactFixtures, makeCtx } from "./helpers";

function withPackage(packageStats: ArtifactStatPackage, check: () => void): void {
  const artifact = getArtifact("iron-gauntlet");
  const original = { ...artifact };
  artifact.effects = [];
  artifact.statPackage = packageStats;
  try {
    check();
  } finally {
    Object.assign(artifact, original);
    if (!original.statPackage) delete artifact.statPackage;
  }
}

test("static Artifact packages scale against base stats and honor signed penalties and zero offense", () => {
  const { ctx } = makeCtx();
  const owner = ctx.party[0]!;
  owner.equippedArtifacts = artifactFixtures("iron-gauntlet");
  withPackage({
    attack: { flat: 8, percent: 20 },
    magicPower: { flat: 8, percent: 20 },
    defense: { flat: 10, percent: 22 },
    maxHp: { flat: 30, percent: 10, penalty: true },
  }, () => {
    const base = { attack: 150, magicPower: 0, defense: 60, maxHp: 500, maxMp: 50, speed: 3 };
    expect(artifactStatBoostSum(owner, base)).toMatchObject({
      attack: 30, magicPower: 0,
      defense: Math.max(10, Math.round(base.defense * 0.22)),
      maxHp: -50,
    });
  });
});

test("positive Artifact speed is capped before penalties and max-HP growth does not heal", () => {
  const { ctx } = makeCtx();
  const owner = ctx.party[0]!;
  const base = { ...characterBaseStats(owner), speed: owner.speed };
  const slower = getArtifact("worn-wooden-shield");
  const original = slower.statPackage;
  slower.statPackage = { speed: -1 };
  try {
    owner.equippedArtifacts = artifactFixtures("iron-gauntlet", "iron-gauntlet", "worn-wooden-shield");
    withPackage({ speed: 4, maxHp: { flat: 30, percent: 10 } }, () => {
      const before = owner.hp;
      expect(artifactStatBoostSum(owner, base).speed).toBe(5);
      recomputeCharacterStats(owner, 100, null);
      expect(owner.maxHp).toBeGreaterThan(before);
      expect(owner.hp).toBe(before);
    });
  } finally {
    if (original) slower.statPackage = original;
    else delete slower.statPackage;
  }
});

test("reviewed defensive grades retain their approved literal values", () => {
  expect(getArtifact("heart-of-stone").statPackage?.defense).toEqual({ flat: 10, percent: 22.5 });
  expect(getArtifactAtGrade("heart-of-stone", 1).statPackage?.defense).toEqual({ flat: 13, percent: 27.5 });
  expect(getArtifact("torn-lock-plate").rules![0]!.operations[0]).toMatchObject({ growthPercent: 20, capacityPercent: 50 });
  expect(getArtifactAtGrade("torn-lock-plate", 1).rules![0]!.operations[0]).toMatchObject({ growthPercent: 22.5, capacityPercent: 60 });
});
