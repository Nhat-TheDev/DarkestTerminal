import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ABILITIES, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { t } from "../src/data/strings";
import {
  addCopy, changeCost, changeError, copiesHeld, emptyMemory, finishedAbilityIds, heldAbilityIds, isFull,
  letGo, letGoError, letGoReturn, merge, mergeCost, mergeError, settleWaitingByMerge, waitingMergeError,
} from "../src/engine/memory";
import type { AbilityMemory, ArtifactRarity, HeldAbility, Id } from "../src/types";

const RARITIES: ArtifactRarity[] = ["common", "rare", "unique", "epic"];
const rare = ABILITIES.find((a) => a.rarity === "rare")!.id;
const others = ABILITIES.map((a) => a.id).filter((id) => id !== rare);

function memory(held: Record<Id, HeldAbility>, stardust = 0): AbilityMemory {
  return { ...emptyMemory(), held, stardust };
}

/** `rare` as given, among enough other abilities that one may be let go. */
function crowded(entry: HeldAbility): AbilityMemory {
  const fillers = others.slice(0, BALANCE.party.size).map((id) => [id, { level: 0, spares: 0 }]);
  return memory({ ...Object.fromEntries(fillers), [rare]: entry });
}

describe("holding", () => {
  test("a new memory holds nothing", () => {
    expect(emptyMemory()).toEqual({ held: {}, stardust: 0, waitingId: null, lastPaid: null, paidChests: null, startersChosen: false });
  });

  test("the first copy is the main copy and later ones are spares", () => {
    const m = emptyMemory();
    expect(addCopy(m, rare)).toBe("new");
    expect(m.held[rare]).toEqual({ level: 0, spares: 0 });
    expect(addCopy(m, rare)).toBe("spare");
    expect(m.held[rare]).toEqual({ level: 0, spares: 1 });
  });

  test("every copy takes room", () => {
    expect(copiesHeld(memory({ [rare]: { level: 3, spares: 2 }, [others[0]!]: { level: 0, spares: 0 } }))).toBe(4);
  });

  test("memory is full at capacity", () => {
    const m = memory({ [rare]: { level: 0, spares: BALANCE.abilities.capacity - 2 } });
    expect(isFull(m)).toBe(false);
    addCopy(m, rare);
    expect(isFull(m)).toBe(true);
  });

  test("held abilities are listed in catalog order", () => {
    const [first, second] = ABILITIES.map((a) => a.id);
    expect(heldAbilityIds(memory({ [second!]: { level: 0, spares: 0 }, [first!]: { level: 0, spares: 0 } }))).toEqual([first!, second!]);
  });

  test("an ability is finished once its level and spares reach the top", () => {
    const m = memory({ [rare]: { level: 1, spares: MAX_ABILITY_LEVEL - 1 }, [others[0]!]: { level: 1, spares: MAX_ABILITY_LEVEL - 2 } });
    expect(finishedAbilityIds(m)).toEqual([rare]);
  });
});

describe("merging", () => {
  const costs = BALANCE.abilities.mergeCost.rare;

  test("a merge takes one spare and Stardust", () => {
    const m = memory({ [rare]: { level: 1, spares: 2 } }, costs[1]! + 1);
    expect(mergeCost(m, rare)).toBe(costs[1]!);
    expect(merge(m, rare)).toBeNull();
    expect(m.held[rare]).toEqual({ level: 2, spares: 1 });
    expect(m.stardust).toBe(1);
  });

  test("a merge can spend the last Stardust", () => {
    const m = memory({ [rare]: { level: 1, spares: 1 } }, costs[1]!);
    expect(merge(m, rare)).toBeNull();
    expect(m.stardust).toBe(0);
  });

  test("a refused merge changes nothing", () => {
    const rich = Math.max(...costs);
    const cases: [AbilityMemory, string][] = [
      [memory({ [rare]: { level: 1, spares: 0 } }, rich), t("errors.noSpareToMerge")],
      [memory({ [rare]: { level: 1, spares: 1 } }, costs[1]! - 1), t("errors.notEnoughStardust")],
      [memory({ [rare]: { level: MAX_ABILITY_LEVEL, spares: 1 } }, rich), t("errors.abilityFullyUpgraded")],
    ];
    for (const [m, error] of cases) {
      const before = structuredClone(m);
      expect(mergeError(m, rare)).toBe(error);
      expect(merge(m, rare)).toBe(error);
      expect(m).toEqual(before);
    }
  });

  test("a fully upgraded ability has no merge cost", () => {
    expect(mergeCost(memory({ [rare]: { level: MAX_ABILITY_LEVEL, spares: 0 } }), rare)).toBeNull();
  });
});

describe("letting go", () => {
  const { copy, perLevel } = BALANCE.abilities.letGoStardust.rare;

  test("letting go takes a spare first", () => {
    const spare = crowded({ level: 2, spares: 1 });
    expect(letGoReturn(spare, rare)).toBe(copy);
    expect(letGo(spare, rare, [])).toBeNull();
    expect(spare.held[rare]).toEqual({ level: 2, spares: 0 });
    expect(spare.stardust).toBe(copy);

    const main = crowded({ level: 2, spares: 0 });
    expect(letGoReturn(main, rare)).toBe(copy + 2 * perLevel);
    expect(letGo(main, rare, [])).toBeNull();
    expect(main.held[rare]).toBeUndefined();
    expect(main.stardust).toBe(copy + 2 * perLevel);
  });

  test("letting go is refused for the main copy of a carried ability", () => {
    const m = crowded({ level: 0, spares: 0 });
    const before = structuredClone(m);
    expect(letGoError(m, rare, [rare])).toBe(t("errors.abilityCarried"));
    expect(letGo(m, rare, [rare])).toBe(t("errors.abilityCarried"));
    expect(m).toEqual(before);
  });

  test("letting go is refused when too few abilities would stay", () => {
    const m = memory(Object.fromEntries([rare, ...others.slice(0, BALANCE.party.size - 1)].map((id) => [id, { level: 0, spares: 0 }])));
    const before = structuredClone(m);
    const error = t("errors.tooFewAbilities", { count: BALANCE.party.size });
    expect(letGoError(m, rare, [])).toBe(error);
    expect(letGo(m, rare, [])).toBe(error);
    expect(m).toEqual(before);
  });

  test("a spare of a carried ability may go", () => {
    const m = memory({ [rare]: { level: 0, spares: 1 } });
    expect(letGo(m, rare, [rare])).toBeNull();
    expect(m.held[rare]).toEqual({ level: 0, spares: 0 });
  });

  test("merging then letting go never gains Stardust", () => {
    for (const rarity of RARITIES) {
      for (let level = 0; level < MAX_ABILITY_LEVEL; level++) {
        expect(BALANCE.abilities.mergeCost[rarity][level]!).toBeGreaterThan(BALANCE.abilities.letGoStardust[rarity].perLevel);
      }
    }
  });
});

describe("changing", () => {
  const common = ABILITIES.find((a) => a.rarity === "common")!.id;
  const steps = (first: number, second: number, third: number) => [
    { fromLevel: 0, cost: first },
    { fromLevel: 3, cost: second },
    { fromLevel: 5, cost: third },
  ];
  // The whole record is replaced: `pinData` merges arrays by index, so it cannot add a step the data lacks.
  const real = BALANCE.abilities.changeCost;
  beforeAll(() => {
    BALANCE.abilities.changeCost = { ...real, common: steps(2, 4, 7), rare: steps(3, 6, 10) };
  });
  afterAll(() => {
    BALANCE.abilities.changeCost = real;
  });

  test("the cost of a change follows rarity and the level steps", () => {
    const costs = (id: Id) => [0, 1, 2, 3, 4, 5].map((level) => changeCost(memory({ [id]: { level, spares: 0 } }), id));
    expect(costs(common)).toEqual([2, 2, 2, 4, 4, 7]);
    expect(costs(rare)).toEqual([3, 3, 3, 6, 6, 10]);
  });

  test("a change is refused when the ability is carried or Stardust is short", () => {
    const m = memory({ [rare]: { level: 0, spares: 0 } }, 3);
    expect(changeError(m, rare, [rare])).toBe(t("errors.abilityCarried"));
    expect(changeError(m, rare, [common])).toBeNull();
    m.stardust = 2;
    expect(changeError(m, rare, [])).toBe(t("errors.notEnoughStardust"));
  });
});

describe("merging to make room", () => {
  const costs = BALANCE.abilities.mergeCost.rare;
  const [waiting, filler] = others as [Id, Id];

  /** `rare` as given and `waitingId` waiting, with `filler` taking up the rest of Memory. */
  function full(entry: HeldAbility, waitingId: Id, stardust: number): AbilityMemory {
    const spares = BALANCE.abilities.capacity - 2 - entry.spares;
    return { ...memory({ [rare]: entry, [filler]: { level: 0, spares } }, stardust), waitingId };
  }

  test("merging makes room for the waiting ability", () => {
    const m = full({ level: 1, spares: 1 }, waiting, costs[1]!);
    expect(waitingMergeError(m, rare)).toBeNull();
    expect(settleWaitingByMerge(m, rare)).toBeNull();
    expect(m.held[rare]).toEqual({ level: 2, spares: 0 });
    expect(m.held[waiting]).toEqual({ level: 0, spares: 0 });
    expect(m.waitingId).toBeNull();
    expect(copiesHeld(m)).toBe(BALANCE.abilities.capacity);
    expect(m.stardust).toBe(0);
  });

  test("the waiting copy can be the one merged", () => {
    const m = full({ level: 1, spares: 0 }, rare, costs[1]!);
    const copies = copiesHeld(m);
    expect(waitingMergeError(m, rare)).toBeNull();
    expect(settleWaitingByMerge(m, rare)).toBeNull();
    expect(m.held[rare]).toEqual({ level: 2, spares: 0 });
    expect(m.waitingId).toBeNull();
    expect(copiesHeld(m)).toBe(copies);
    expect(m.stardust).toBe(0);
  });

  test("a refused merge leaves the ability waiting", () => {
    const rich = Math.max(...costs);
    const cases: [AbilityMemory, string][] = [
      [full({ level: 1, spares: 0 }, waiting, rich), t("errors.noSpareToMerge")],
      [full({ level: MAX_ABILITY_LEVEL, spares: 1 }, waiting, rich), t("errors.abilityFullyUpgraded")],
      [full({ level: 1, spares: 1 }, waiting, costs[1]! - 1), t("errors.notEnoughStardust")],
      [full({ level: 1, spares: 0 }, rare, costs[1]! - 1), t("errors.notEnoughStardust")],
    ];
    for (const [m, error] of cases) {
      const before = structuredClone(m);
      expect(waitingMergeError(m, rare)).toBe(error);
      expect(settleWaitingByMerge(m, rare)).toBe(error);
      expect(m).toEqual(before);
    }
  });
});
