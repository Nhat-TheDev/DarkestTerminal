import { expect, test } from "bun:test";
import { ABILITIES, getAbility, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { ARTIFACTS, getArtifact } from "../src/data/artifacts";
import { getClass } from "../src/data/classes";
import { guardCases, guardFight } from "../tools/curve/bench";
import { drawLoadout, progression, VETERAN_UNIQUE_FROM } from "../tools/curve/loadouts";
import { VETERAN_MAX_DEPTH } from "../tools/curve/bench";
import { TEAMS } from "../tools/random-play/team";
import { withAbility } from "./helpers";

test.each([
  [1, 4, 3, 0],
  [5, 10, 4, 0],
  [11, 20, 5, 0],
  [21, 40, 5, 1],
  [41, 60, 6, 3],
  [61, 80, 6, 4],
  [81, 120, 6, 6],
] as const)("equipment from floor %i through %i", (start, end, size, tempered) => {
  for (const team of TEAMS) {
    const plan = progression(team, start);
    expect(progression(team, end)).toEqual(plan);
    for (const { pool, core } of plan.members) {
      expect(Boolean(core)).toBe(start >= 21);
      expect(pool).toHaveLength(size);
      expect(new Set(pool).size).toBe(size);
      expect(pool).not.toContain(core);
      for (const id of core ? [core, ...pool] : pool) {
        const item = getArtifact(id);
        expect(item.isCursed || item.escapesLeaveAmbush || item.restrictedDropSources).toBeFalsy();
        if (start < 11) expect(item.rarity).toBe("common");
      }
    }
    for (let seed = 1; seed <= 20; seed++) {
      const items = drawLoadout(plan, team.name, start, seed);
      expect(items.filter(i => i.grade)).toHaveLength(tempered);
      for (const item of items) if (item.grade) expect(getArtifact(item.artifactId).upgradeProfile).toBeDefined();
      for (const [index, member] of plan.members.entries()) {
        const equipped = items.filter(i => i.member === index).map(i => i.artifactId);
        expect(new Set(equipped).size).toBe(equipped.length);
        if (member.core) expect(equipped).toContain(member.core);
        const random = equipped.filter(id => id !== member.core);
        expect(random).toHaveLength(start >= 61 ? 2 : 1);
        expect(random.every(id => member.pool.includes(id))).toBe(true);
      }
    }
  }
});

test.each([
  [1, 0], [10, 0], [11, 1], [40, 1], [41, 2], [60, 2], [61, 3], [120, 3],
] as const)("a first-run party on floor %i carries four different commons at level %i", (depth, level) => {
  for (const team of TEAMS) {
    const { members } = progression(team, depth);
    const taken = new Set<string>();
    for (const { classId, ability, abilityLevel } of members) {
      const free = [...getClass(classId).recommendedAbilityIds.map(getAbility), ...ABILITIES]
        .find(a => a.rarity === "common" && !taken.has(a.id))!;
      expect(ability).toBe(free.id);
      expect(abilityLevel).toBe(level);
      taken.add(ability);
    }
    expect(taken.size).toBe(members.length);
  }
});

test("a veteran party carries its class's Epic or else its Unique once likely held, else its Rare or a Common, each at +5 and none twice", () => {
  // The veteran party is only measured up to this floor, so the Uniques have to arrive by then.
  expect(VETERAN_UNIQUE_FROM).toBeLessThanOrEqual(VETERAN_MAX_DEPTH);
  for (const team of TEAMS) for (const depth of [1, VETERAN_UNIQUE_FROM - 1, VETERAN_UNIQUE_FROM, 45, 100]) {
    const taken = new Set<string>();
    const rarities = depth < VETERAN_UNIQUE_FROM ? ["rare", "common"] : ["epic", "unique", "rare", "common"];
    for (const { classId, ability, abilityLevel } of progression(team, depth, "veteran").members) {
      const recommended = getClass(classId).recommendedAbilityIds.map(getAbility);
      const free = rarities.flatMap(rarity => recommended.filter(a => a.rarity === rarity)).find(a => !taken.has(a.id))!;
      expect(ability, `${team.name} ${classId}`).toBe(free.id);
      expect(abilityLevel).toBe(MAX_ABILITY_LEVEL);
      taken.add(ability);
    }
  }
});

test("a guard fight plays each ability at the level the party carries it", () => {
  const guard = guardCases()[0]!;
  const team = TEAMS[0]!;
  const levels = Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => ({ effects: { 0: { amount: 10000 + i } } }));
  withAbility([{ kind: "statBoost", stat: "attack", amount: 1 }], (id) => {
    const fight = (level: number) => guardFight(guard, team, 1, 1, undefined, {
      loadout: [], abilities: team.members.map((_, i) => i === 3 ? id : null), abilityLevels: team.members.map(() => level),
      startingHpShare: 1, startingMpShare: 1,
    });
    expect(fight(MAX_ABILITY_LEVEL).rounds).toBeLessThan(fight(0).rounds);
  }, levels);
});

test("guard encounters cover every eligible artifact across progression bands", () => {
  const eligible = ARTIFACTS.filter(a => !a.isCursed && !a.escapesLeaveAmbush && !a.restrictedDropSources);
  const depths = new Set(guardCases().map(guard => guard.depth));
  const covered = new Set<string>();
  for (const depth of depths) for (const team of TEAMS) {
    for (const { core, pool } of progression(team, depth).members) {
      if (core) covered.add(core);
      for (const id of pool) covered.add(id);
    }
  }
  expect([...covered].sort()).toEqual(eligible.map(a => a.id).sort());
});

test("two late draws replay per seed and sample the whole pool evenly", () => {
  const team = TEAMS[0]!;
  const plan = progression(team, 90);
  const draw = (seed: number) => drawLoadout(plan, team.name, 90, seed);
  const first = draw(1);
  expect(draw(2)).not.toEqual(first);
  expect(draw(1)).toEqual(first);
  const counts = plan.members.map(m => new Map(m.pool.map(id => [id, 0])));
  const runs = 2000;
  for (let seed = 1; seed <= runs; seed++) {
    for (const { member, artifactId } of draw(seed)) {
      const pool = counts[member]!;
      if (pool.has(artifactId)) pool.set(artifactId, pool.get(artifactId)! + 1);
    }
  }
  for (const pool of counts) for (const count of pool.values()) {
    const expected = 2 * runs / pool.size;
    expect(count).toBeGreaterThan(expected * 0.8);
    expect(count).toBeLessThan(expected * 1.2);
  }
});
