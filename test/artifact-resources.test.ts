import { expect, test } from "bun:test";
import { getArtifact } from "../src/data/artifacts";
import { artifactStatBoostSum } from "../src/engine/artifacts";
import { characterBaseStats, recomputeCharacterStats } from "../src/engine/party";
import type { ArtifactStatPackage } from "../src/types";
import { artifactFixtures, makeCtx, pinData } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";

pinData(
  [BALANCE.artifacts, { permanentSpeedBonusCap: 6 }],
);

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
