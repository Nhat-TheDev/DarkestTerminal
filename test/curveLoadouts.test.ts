import { expect, test } from "bun:test";
import { getAbility } from "../src/data/abilities";
import { ARTIFACTS, getArtifact } from "../src/data/artifacts";
import { guardCases } from "../tools/curve/bench";
import { drawLoadout, progression } from "../tools/curve/loadouts";
import { TEAMS } from "../tools/random-play/team";

test.each([
  [1, 4, 3, 0, 0],
  [5, 10, 4, 1, 0],
  [11, 20, 5, 2, 0],
  [21, 40, 5, 3, 1],
  [41, 60, 6, 4, 3],
  [61, 80, 6, 4, 4],
  [81, 120, 6, 4, 6],
] as const)("equipment from floor %i through %i", (start, end, size, abilities, tempered) => {
  for (const team of TEAMS) {
    const plan = progression(team, start);
    expect(progression(team, end)).toEqual(plan);
    const ids = plan.members.flatMap(m => m.ability ? [getAbility(m.ability).id] : []);
    expect(ids).toHaveLength(abilities);
    expect(new Set(ids).size).toBe(abilities);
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
