import { describe, test, expect } from "bun:test";
import { clearCombatResources } from "../src/engine/combat";
import { Game } from "../src/engine/game";
import { enterRoom, getRoom } from "../src/engine/dungeon";
import { spawnMonster } from "../src/data/monsters";
import { resolveSkillEffect, tickDotEffects } from "../src/engine/resolver";
import { barterBuffFor, barterCost, statBonus } from "../src/engine/events/barter";
import { rollRestRunner } from "../src/engine/events/runner";
import { rollBarterOffers } from "../src/data/shopStock";
import { getArchetype } from "../src/data/monsters";
import { BARTER_ENTRIES, validateBarterStatusIds } from "../src/data/barter";
import { getItem } from "../src/data/items";
import { Rng } from "../src/engine/rng";
import { BALANCE } from "../src/data/balanceConfig";
import { ITEMS } from "../src/data/items";
import { getStatusEffect } from "../src/data/statusEffects";
import { statusRole } from "../src/engine/resolver";
import type { ItemTier } from "../src/types";
import { makeCtx, pinData } from "./helpers";
import { getForm } from "../src/data/forms";

pinData(
  [BALANCE.barter, { inventoryHalfSaturation: 5, inventoryMaxWeight: 5 }],
  [getForm("own-shape"), { statPercent: { defense: 100 } }],
  [getForm("on-foot"), { statPercent: { defense: 100 } }],
);

const TIERS: ItemTier[] = ["common", "uncommon", "rare", "unique", "epic", "legendary"];
const BARTER_STATUS_IDS = [...Object.values(BALANCE.barter.statStatusIds), ...Object.values(BALANCE.barter.regenStatusIdByTier)];

function bossRoomGame(seed: number, type: "boss" | "combat" = "boss") {
  const game = new Game(seed);
  game.state.combat = null;
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  room.type = type;
  const monster = spawnMonster("dungeon-rat", 1);
  monster.hp = 1;
  game.ctx.monsters.push(monster);
  room.monsterIds = [monster.id];
  room.cleared = false;
  return { game, room, monster };
}

/** Total percent the given trophies' buffs give a stat, read from `data/barter.json` so the tests follow the data. */
function percentOf(itemIds: string[], stat: "attack" | "defense" | "speed" | "regen"): number {
  let total = 0;
  for (const effect of itemIds.flatMap((id) => barterBuffFor(id))) {
    if (effect.kind === "healOverTime") {
      if (stat === "regen") total += effect.maxHpPercentPerTurn;
    } else if (effect.stat === stat) total += effect.percent;
  }
  return total;
}

describe("the statuses that carry a barter buff (data/balance-config.json)", () => {
  test("each stat names a buff that raises exactly that stat", () => {
    for (const [stat, id] of Object.entries(BALANCE.barter.statStatusIds)) {
      const def = getStatusEffect(id);
      expect(statusRole(def)).toBe("buff");
      expect(def.perTurnEffects).toHaveLength(1);
      expect(String(def.perTurnEffects[0]!.combatStat)).toBe(stat);
    }
  });

  test("every tier names a heal-over-time, and the tiers heal more as they get rarer", () => {
    expect(Object.keys(BALANCE.barter.regenStatusIdByTier).sort()).toEqual([...TIERS].sort());
    const healed = TIERS.map((tier) => {
      const def = getStatusEffect(BALANCE.barter.regenStatusIdByTier[tier]);
      expect(statusRole(def)).toBe("heal");
      return def.perTurnEffects[0]!.maxHpPercent!;
    });
    for (let i = 1; i < healed.length; i++) expect(healed[i]!).toBeGreaterThan(healed[i - 1]!);
  });

  test("the regeneration tiers are one ranked family, so the party panel reads Knitting, II, III...", () => {
    const [root, ...rest] = TIERS.map((tier) => getStatusEffect(BALANCE.barter.regenStatusIdByTier[tier]));
    expect(root!.rankOf).toBeUndefined();
    rest.forEach((def, i) => {
      expect(def.rankOf).toBe(root!.id);
      expect(Number(def.rankLevel)).toBe(i + 2);
    });
  });

  test("regeneration from trophies of different tiers stacks on one character", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party[0]!;
    for (const tier of ["common", "epic"] as const) {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: BALANCE.barter.regenStatusIdByTier[tier], durationTurns: 5 }, knight, knight, { log: [] });
    }
    expect(knight.activeStatusEffects.map((s) => s.statusEffectId).sort()).toEqual([BALANCE.barter.regenStatusIdByTier.common, BALANCE.barter.regenStatusIdByTier.epic].sort());
  });

  test("no barter status id carries the name of its source", () => {
    for (const id of BARTER_STATUS_IDS) expect(id).not.toMatch(/barter|runner/);
  });

  test("the load check refuses a missing stat or tier and an unknown status", () => {
    const config = BALANCE.barter;
    expect(() => validateBarterStatusIds(config)).not.toThrow();
    const { speed: _speed, ...noSpeed } = config.statStatusIds;
    expect(() => validateBarterStatusIds({ ...config, statStatusIds: noSpeed as typeof config.statStatusIds })).toThrow(/statStatusIds.*speed/);
    const { legendary: _legendary, ...noLegendary } = config.regenStatusIdByTier;
    expect(() => validateBarterStatusIds({ ...config, regenStatusIdByTier: noLegendary as typeof config.regenStatusIdByTier })).toThrow(/regenStatusIdByTier.*legendary/);
    expect(() => validateBarterStatusIds({ ...config, statStatusIds: { ...config.statStatusIds, attack: "no-such-status" } })).toThrow(/no-such-status/);
  });
});

describe("data/barter.json", () => {
  test("every trophy has exactly one entry, with a whole cost and a buff", () => {
    const trophyIds = ITEMS.filter((i) => i.archetypeIds?.length).map((i) => i.id);
    expect(BARTER_ENTRIES.map((e) => e.itemId).sort()).toEqual(trophyIds.sort());
    for (const entry of BARTER_ENTRIES) {
      expect(Number.isInteger(entry.cost) && entry.cost >= 1).toBe(true);
      expect(entry.effects.length).toBeGreaterThan(0);
    }
  });

  test("an item that isn't a trophy has no buff", () => {
    expect(() => barterBuffFor("small-health-potion")).toThrow();
  });

  test("a trade costs what the entry says", () => {
    for (const entry of BARTER_ENTRIES) expect(barterCost(entry.itemId)).toBe(entry.cost);
  });
});

describe("applying pending barter buffs", () => {
  test("entering the elite/boss room applies them to the living party and empties the list", () => {
    const { game, room } = bossRoomGame(1);
    game.state.pendingBarterBuffs = ["chitin-shard"];
    const before = game.state.party.map((c) => ({ defense: c.defense, speed: c.speed, attack: c.attack }));
    enterRoom(game.state, room, game.ctx);
    game.state.party.forEach((c, i) => {
      const defensePercent = percentOf(["chitin-shard"], "defense");
      const speedPercent = percentOf(["chitin-shard"], "speed");
      expect(c.defense).toBe(before[i]!.defense + statBonus(defensePercent, BALANCE.combat.defenseMitigationX + before[i]!.defense));
      expect(c.speed).toBe(before[i]!.speed + statBonus(speedPercent, before[i]!.speed));
      expect(c.attack).toBe(before[i]!.attack + statBonus(percentOf(["chitin-shard"], "attack"), before[i]!.attack));
    });
    expect(game.state.pendingBarterBuffs).toEqual([]);
    expect(game.state.combat?.log.some((l) => l.text === "The runner's goods take hold: Chitin Shard.")).toBe(true);
  });

  test("an ordinary combat room leaves them waiting", () => {
    const { game, room } = bossRoomGame(2, "combat");
    game.state.pendingBarterBuffs = ["chitin-shard"];
    const defense = game.state.party[0]!.defense;
    enterRoom(game.state, room, game.ctx);
    expect(game.state.party[0]!.defense).toBe(defense);
    expect(game.state.pendingBarterBuffs).toEqual(["chitin-shard"]);
  });

  test("buffs raising the same stat add up", () => {
    const { game, room } = bossRoomGame(3);
    const picked = ["warband-trophy", "rat-tail"];
    game.state.pendingBarterBuffs = picked;
    const attacks = game.state.party.map((c) => c.attack);
    enterRoom(game.state, room, game.ctx);
    const percent = percentOf(picked, "attack");
    expect(percent).toBeGreaterThan(percentOf(["warband-trophy"], "attack")); // both buffs raise attack
    game.state.party.forEach((c, i) => expect(c.attack).toBe(attacks[i]! + statBonus(percent, attacks[i]!)));
  });

  test("an attack buff also raises a caster's magic power", () => {
    const { game, room } = bossRoomGame(4);
    const mage = game.state.party.find((c) => c.classId === "mage")!;
    game.state.pendingBarterBuffs = ["warband-trophy"];
    const magic = mage.magicPower;
    enterRoom(game.state, room, game.ctx);
    expect(mage.magicPower).toBe(magic + statBonus(percentOf(["warband-trophy"], "attack"), magic));
  });

  test("a small percent still gives at least +1, and a stat the buff doesn't raise gets nothing", () => {
    expect(statBonus(4, 3)).toBe(1);
    expect(statBonus(4, 100)).toBe(4);
    expect(statBonus(4, 0)).toBe(0);
    expect(statBonus(0, 100)).toBe(0);
  });

  test("a 4% buff raises every stat of a low-level party by at least 1", () => {
    const { game, room } = bossRoomGame(8);
    game.state.pendingBarterBuffs = ["vermin-hide"];
    const before = game.state.party.map((c) => ({ attack: c.attack, speed: c.speed, defense: c.defense }));
    enterRoom(game.state, room, game.ctx);
    game.state.party.forEach((c, i) => {
      if (before[i]!.attack > 0) expect(c.attack).toBeGreaterThan(before[i]!.attack);
      else expect(c.attack).toBe(0);
      expect(c.speed).toBeGreaterThan(before[i]!.speed);
      expect(c.defense).toBeGreaterThan(before[i]!.defense);
    });
  });

  test("a regeneration buff heals its share of max HP each turn", () => {
    const { game, room } = bossRoomGame(5);
    game.state.pendingBarterBuffs = ["slime-solution"];
    enterRoom(game.state, room, game.ctx);
    const c = game.state.party[0]!;
    c.hp = 1;
    tickDotEffects(c, { log: [] });
    expect(c.hp).toBe(1 + Math.round((c.maxHp * percentOf(["slime-solution"], "regen")) / 100));
  });

  test("the buffs end with the fight", () => {
    const { game, room, monster } = bossRoomGame(6);
    game.state.pendingBarterBuffs = ["chitin-shard"];
    const defenses = game.state.party.map((c) => c.defense);
    enterRoom(game.state, room, game.ctx);
    const attacker = game.state.party[0]!;
    game.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: monster.id }]);
    game.resolve();
    expect(game.state.combat?.outcome).toBe("victory");
    game.state.party.forEach((c, i) => {
      expect(c.defense).toBe(defenses[i]!);
      expect(c.activeStatusEffects.some((s) => BARTER_STATUS_IDS.includes(s.statusEffectId))).toBe(false);
    });
  });

  test("regeneration and magic power buffs end with the fight too", () => {
    const { game, room, monster } = bossRoomGame(9);
    clearCombatResources(game.ctx);
    game.state.pendingBarterBuffs = ["slime-solution", "warband-trophy"];
    const magic = game.state.party.map((c) => c.magicPower);
    enterRoom(game.state, room, game.ctx);
    expect(game.state.party[0]!.activeStatusEffects.some((s) => Object.values(BALANCE.barter.regenStatusIdByTier).includes(s.statusEffectId))).toBe(true);
    const attacker = game.state.party[0]!;
    game.queue({ kind: "character", id: attacker.id }, attacker.unlockedSkillIds[0]!, [{ kind: "monster", id: monster.id }]);
    game.resolve();
    expect(game.state.combat?.outcome).toBe("victory");
    game.state.party.forEach((c, i) => {
      expect(c.activeStatusEffects).toEqual([]);
      expect(c.magicPower).toBe(magic[i]!);
    });
  });

  test("a buff not used by the end of the floor is lost", () => {
    const game = new Game(7);
    game.state.pendingBarterBuffs = ["chitin-shard"];
    game.advanceToNextFloor();
    expect(game.state.pendingBarterBuffs).toEqual([]);
  });
});

describe("barter offers and trade", () => {
  function runnerGame(seed: number) {
    const game = new Game(seed);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.type = "rest";
    room.cleared = false;
    game.state.restRunner = {
      roomId: room.id,
      noticeShown: true,
      noticeVariant: 0,
      offers: [],
      refreshCount: 0,
      barterOffers: [{ itemId: "rat-tail" }, { itemId: "warped-vambrace" }],
    };
    return { game, room };
  }

  test("2 different trophy kinds that can drop at this depth are offered", () => {
    for (let seed = 1; seed <= 300; seed++) {
      for (const depth of [1, 40, 120]) {
        const offers = rollBarterOffers(new Rng(seed), depth);
        expect(offers.length).toBe(BALANCE.barter.offerCount);
        expect(new Set(offers.map((o) => o.itemId)).size).toBe(offers.length);
        for (const { itemId } of offers) {
          const item = getItem(itemId);
          expect(item.archetypeIds?.length).toBeGreaterThan(0);
          expect(item.archetypeIds!.some((id) => (getArchetype(id).minFloor ?? 0) <= depth)).toBe(true);
        }
      }
    }
  });

  test("Legendary trophies are offered once their monsters can appear", () => {
    let sawLegendary = false;
    for (let seed = 1; seed <= 400; seed++) {
      if (rollBarterOffers(new Rng(seed), 120).some((o) => getItem(o.itemId).tier === "legendary")) sawLegendary = true;
      for (const o of rollBarterOffers(new Rng(seed), 1)) expect(getItem(o.itemId).tier).not.toBe("legendary");
    }
    expect(sawLegendary).toBe(true);
  });

  describe("inventory-weighted bargain generation", () => {
    class RecordingRng extends Rng {
      draws: Map<unknown, number>[] = [];

      override weightedPick<T>(items: T[], weight: (item: T) => number): T {
        this.draws.push(new Map(items.map((item) => [item, weight(item)])));
        return super.weightedPick(items, weight);
      }
    }

    test("missing and empty inventory give every eligible trophy equal positive weight", () => {
      const missing = new RecordingRng(19);
      const empty = new RecordingRng(19);
      expect(rollBarterOffers(missing, 120)).toEqual(rollBarterOffers(empty, 120, {}));
      expect(missing.draws).toHaveLength(BALANCE.barter.offerCount);
      expect(empty.draws).toEqual(missing.draws);
      for (const draw of missing.draws) expect([...draw.values()]).toEqual(Array(draw.size).fill(1));
    });

    test("owned quantities increase weight with diminishing gains toward a finite cap", () => {
      const weightAt = (quantity: number) => {
        const rng = new RecordingRng(23);
        rollBarterOffers(rng, 1, { "rat-tail": quantity });
        expect(rng.draws).toHaveLength(BALANCE.barter.offerCount);
        const first = rng.draws[0]!;
        expect(first.get(getItem("chitin-shard"))).toBe(1);
        return first.get(getItem("rat-tail"))!;
      };
      const weights = [0, 1, 5, 10, 15, 1_000_000].map(weightAt);
      expect(weights[0]).toBe(1);
      expect(weights[1]).toBeCloseTo(1.6666666667);
      expect(weights[2]).toBe(3);
      expect(weights[3]).toBeCloseTo(3.6666666667);
      expect(weights[4]).toBe(4);
      expect(weights[5]).toBeGreaterThan(4.99);
      expect(weights[5]).toBeLessThan(5);
      expect(weights[4]! - weights[3]!).toBeLessThan(weights[3]! - weights[2]!);
    });

    test("unowned trophies remain possible and owned locked trophies never enter the pool", () => {
      const eligible = BARTER_ENTRIES.map((entry) => getItem(entry.itemId)).filter((item) => item.archetypeIds!.some((id) => (getArchetype(id).minFloor ?? 0) <= 1));
      const locked = BARTER_ENTRIES.map((entry) => getItem(entry.itemId)).find((item) => !eligible.includes(item))!;
      expect(locked).toBeDefined();
      const inventory = { "rat-tail": 1_000_000, [locked.id]: 1_000_000 };
      let sawUnowned = false;
      for (let seed = 1; seed <= 30; seed++) {
        const rng = new RecordingRng(seed);
        const offers = rollBarterOffers(rng, 1, inventory);
        expect(rng.draws).toHaveLength(BALANCE.barter.offerCount);
        expect([...rng.draws[0]!.keys()]).toEqual(eligible);
        expect(new Set(offers.map((offer) => offer.itemId)).size).toBe(offers.length);
        offers.forEach((offer) => {
          expect(eligible.some((item) => item.id === offer.itemId)).toBe(true);
          if (offer.itemId !== "rat-tail") sawUnowned = true;
        });
        offers.forEach((offer, index) => {
          for (const laterDraw of rng.draws.slice(index + 1)) expect(laterDraw.has(getItem(offer.itemId))).toBe(false);
        });
      }
      expect(sawUnowned).toBe(true);
    });

    test("a fixed seed and inventory reproduce offers without changing inventory", () => {
      const inventory = Object.freeze({ "rat-tail": 8, "chitin-shard": 0, "small-health-potion": 12 });
      for (let seed = 1; seed <= 12; seed++) {
        const first = new Rng(seed);
        const second = new Rng(seed);
        expect(rollBarterOffers(first, 40, inventory)).toEqual(rollBarterOffers(second, 40, inventory));
        expect(first.getState()).toBe(second.getState());
      }
      expect(inventory).toEqual({ "rat-tail": 8, "chitin-shard": 0, "small-health-potion": 12 });
    });

    test("creating a Rest runner weights its bargains using the current game inventory", () => {
      const game = new Game(29);
      const room = getRoom(game.state.floor, game.state.currentRoomId);
      room.type = "rest";
      game.state.inventory = { "rat-tail": 5 };
      game.state.restRunner = null;
      const rng = new RecordingRng(29);
      game.ctx.rng = rng;
      const runnerNow = () => game.state.restRunner;
      for (let attempt = 0; attempt < 30 && !runnerNow(); attempt++) rollRestRunner(game.state, room, game.ctx);
      expect(runnerNow()?.barterOffers).toHaveLength(BALANCE.barter.offerCount);
      const bargainDraws = rng.draws.slice(-BALANCE.barter.offerCount);
      expect(bargainDraws[0]!.get(getItem("rat-tail"))).toBe(3);
      expect(bargainDraws[0]!.get(getItem("chitin-shard"))).toBe(1);
      expect(game.state.inventory).toEqual({ "rat-tail": 5 });
    });
  });

  test("trading takes the trophies, queues the buff and marks the floor's barter as used", () => {
    const { game } = runnerGame(1);
    const cost = barterCost("rat-tail");
    game.state.inventory["rat-tail"] = cost + 1;
    expect(game.runnerBarter(0)).toBeNull();
    expect(game.state.inventory["rat-tail"]).toBe(1);
    expect(game.state.pendingBarterBuffs).toEqual(["rat-tail"]);
    expect(game.state.barterUsedDepth).toBe(game.state.floor.depth);
    expect(game.state.restRunner?.barterOffers?.[0]?.done).toBe(true);
    expect(game.state.message).toBe(`The runner takes ${cost} Rat Tail and bows.`);
    expect(game.runnerBarter(0)).not.toBeNull(); // each offer is made once
  });

  test("too few trophies is refused and nothing changes", () => {
    const { game } = runnerGame(2);
    const short = barterCost("rat-tail") - 1;
    game.state.inventory["rat-tail"] = short;
    expect(game.runnerBarter(0)).not.toBeNull();
    expect(game.state.inventory["rat-tail"]).toBe(short);
    expect(game.state.pendingBarterBuffs).toEqual([]);
    expect(game.state.barterUsedDepth).toBeNull();
  });

  test("both offers can be traded in one visit, and the buffs queue in order", () => {
    const { game } = runnerGame(3);
    game.state.inventory["rat-tail"] = barterCost("rat-tail");
    game.state.inventory["warped-vambrace"] = barterCost("warped-vambrace");
    expect(game.runnerBarter(0)).toBeNull();
    expect(game.runnerBarter(1)).toBeNull();
    expect(game.state.pendingBarterBuffs).toEqual(["rat-tail", "warped-vambrace"]);
    expect(game.state.inventory["warped-vambrace"]).toBe(0);
  });

  test("with no runner there is nothing to trade", () => {
    const game = new Game(4);
    game.state.restRunner = null;
    expect(game.runnerBarter(0)).not.toBeNull();
  });

  test("later Rest rooms on the same floor have no barter, and the next floor has it again", () => {
    const { game } = runnerGame(5);
    game.state.barterUsedDepth = game.state.floor.depth;
    const secondRoom = getRoom(game.state.floor, game.state.currentRoomId);
    const runnerNow = () => game.state.restRunner; // read through a function so the assignments below don't narrow it to null
    let withRunner = 0;
    for (let i = 0; i < 200 && withRunner < 5; i++) {
      game.state.restRunner = null;
      rollRestRunner(game.state, secondRoom, game.ctx);
      const runner = runnerNow();
      if (runner) {
        withRunner++;
        expect(runner.barterOffers).toEqual([]);
      }
    }
    expect(withRunner).toBeGreaterThan(0);

    game.state.barterUsedDepth = game.state.floor.depth - 1; // used on an earlier floor
    let sawOffers = false;
    for (let i = 0; i < 200 && !sawOffers; i++) {
      game.state.restRunner = null;
      rollRestRunner(game.state, secondRoom, game.ctx);
      if (runnerNow()?.barterOffers?.length) sawOffers = true;
    }
    expect(sawOffers).toBe(true);
  });
});
