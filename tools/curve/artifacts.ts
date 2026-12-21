import { getArtifact } from "../../src/data/artifacts";
import { BALANCE } from "../../src/data/balanceConfig";
import type { Id } from "../../src/types";
import { TEAMS } from "../random-play/team";
import { guardCases, guardFight, levelFor, mean } from "./bench";

const REFERENCES = ["pendant-of-calm", "stone-of-endurance", "charm-of-life", "heart-of-stone", "eternal-vial"] as const;
const ROLE_LOADOUTS: Record<string, Id[]> = {
  Bulwark: ["iron-gauntlet", "tethered-needle", "cracked-scrying-glass", "chipped-cleaver"],
  Oath: ["worn-wooden-shield", "vigil-cloth", "ancient-sword", "eternal-scholars-tome"],
  Conjurers: ["guardians-scale", "half-a-chalice", "choirmasters-baton", "crown-of-the-unburied"],
  Blight: ["ashbound-brooch", "loom-of-last-breaths", "vampiric-fang", "censer-of-ash"],
  Tempo: ["fused-twin-coins", "worn-wedding-band", "stormglass-orb", "mourners-bell"],
  Chorus: ["armor-of-wholeness", "signal-whistle", "runners-ankle-cord", "stormglass-orb"],
  Workshop: ["guardians-scale", "surgeons-ledger", "ancient-sword", "serpent-ring"],
  Grove: ["loom-of-last-breaths", "guardians-unburnt-ember", "hourkeepers-eye", "censer-of-ash"],
};

export function compareArtifactEncounters(seeds: readonly number[] = [17, 41, 73]) {
  const guards = guardCases();
  const scenarios = [5, 30, 65, 100].map((depth) => guards.find((guard) => guard.depth === depth && guard.tier === "boss")!);
  return scenarios.flatMap((guard) => TEAMS.flatMap((team) => {
    const defense = REFERENCES.slice(0, 4).map((artifactId, member) => ({ member, artifactId }));
    defense.push({ member: 0, artifactId: "eternal-vial" });
    const role = ROLE_LOADOUTS[team.name]!.map((artifactId, member) => ({ member, artifactId }));
    const configurations = [
      { loadoutName: "none", loadout: [] },
      { loadoutName: "defense", loadout: defense.map((entry) => ({ ...entry, grade: 0 as const })) },
      { loadoutName: "defense+1", loadout: defense.map((entry) => ({ ...entry, grade: 1 as const })) },
      { loadoutName: "role", loadout: role.map((entry) => ({ ...entry, grade: 0 as const })) },
      { loadoutName: "role+1", loadout: role.map((entry) => ({ ...entry, grade: getArtifact(entry.artifactId).upgradeProfile ? 1 as const : 0 as const })) },
    ];
    return configurations.map(({ loadoutName, loadout }) => {
      const results = seeds.map((seed) => guardFight(guard, team, seed, levelFor(guard.depth, "avg"), BALANCE.faith.typicalLevel, {
        loadout, startingHpShare: 0.7, startingMpShare: 0.75,
      }));
      return {
        floor: guard.depth, enemy: guard.id, team: team.name, loadout: loadoutName, fights: results.length,
        wins: results.filter((result) => result.won).length,
        timeouts: results.filter((result) => result.timedOut).length,
        averageRounds: mean(results.map((result) => result.rounds)),
        averageDeaths: mean(results.map((result) => result.deaths)),
        averageFear: mean(results.map((result) => result.fear)),
      };
    });
  }));
}

export function compareArtifactTierPairs(seeds: readonly number[] = [17, 41, 73, 101, 137]) {
  const guards = guardCases();
  const scenarios = [5, 30, 65, 100].map((depth) => guards.find((guard) => guard.depth === depth && guard.tier === "boss")!);
  const pairs = [
    { lower: "iron-gauntlet", upper: "ancient-sword", team: TEAMS[0]!, member: 0 },
    { lower: "charm-of-life", upper: "eternal-vial", team: TEAMS[1]!, member: 0 },
    { lower: "heart-of-stone", upper: "armor-of-wholeness", team: TEAMS[0]!, member: 0 },
    { lower: "thunder-totem", upper: "stormglass-orb", team: TEAMS[3]!, member: 3 },
  ];
  return pairs.map(({ lower, upper, team, member }) => {
    const outcomes = ([{ artifactId: lower, grade: 1 }, { artifactId: upper, grade: 0 }] as const).map(({ artifactId, grade }) => {
      const fights = scenarios.flatMap((guard) => seeds.map((seed) => guardFight(guard, team, seed, levelFor(guard.depth, "avg"),
        BALANCE.faith.typicalLevel, { loadout: [{ artifactId, grade, member }], startingHpShare: 0.7, startingMpShare: 0.75 })));
      return { wins: fights.filter((fight) => fight.won).length, timeouts: fights.filter((fight) => fight.timedOut).length,
        hpLost: mean(fights.map((fight) => fight.hpLost)), rounds: mean(fights.map((fight) => fight.rounds)) };
    });
    const [tempered, base] = outcomes as [typeof outcomes[number], typeof outcomes[number]];
    return { tempered: lower, base: upper, fightsPerGrade: scenarios.length * seeds.length,
      temperedWins: tempered.wins, baseWins: base.wins, temperedHpLost: tempered.hpLost, baseHpLost: base.hpLost,
      temperedRounds: tempered.rounds, baseRounds: base.rounds, timeouts: tempered.timeouts + base.timeouts };
  });
}

if (import.meta.main && process.argv.includes("--encounters")) {
  console.table(compareArtifactEncounters());
  console.table(compareArtifactTierPairs());
}
