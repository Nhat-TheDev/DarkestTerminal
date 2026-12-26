import { describe, expect, test } from "bun:test";
import levelGrowthJson from "../data/level-growth.json";
import { monsterDepthBuffPercent } from "../src/data/levelGrowth";

describe("monsterDepthBuffPercent", () => {
  const bracketFloors = levelGrowthJson.monsterDepthBuffBracketFloors;
  const increments = levelGrowthJson.monsterDepthBuffBracketIncrements;

  test("matches configured bracket boundaries and repeats the final increment past the last bracket", () => {
    expect(monsterDepthBuffPercent(1)).toBe(0);
    let cumulative = 0;
    for (let i = 0; i < increments.length; i++) {
      const fromFloor = (i + 1) * bracketFloors + 1;
      expect(monsterDepthBuffPercent(fromFloor - 1)).toBe(cumulative);
      cumulative += increments[i]!;
      expect(monsterDepthBuffPercent(fromFloor)).toBe(cumulative);
    }
    const lastFromFloor = increments.length * bracketFloors + 1;
    const lastInc = increments.at(-1)!;
    expect(monsterDepthBuffPercent(lastFromFloor + bracketFloors)).toBe(cumulative + lastInc);
    expect(monsterDepthBuffPercent(lastFromFloor + 2 * bracketFloors)).toBe(cumulative + 2 * lastInc);
  });
});
