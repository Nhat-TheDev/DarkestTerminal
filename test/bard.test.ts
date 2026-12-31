import { describe, expect, test } from "bun:test";
import { getClass, getEffectiveSkill, getSkill, getUnlockedPassiveRank, validateClass } from "../src/data/classes";
import { getStatusEffect } from "../src/data/statusEffects";
import { applySkillEffects, breakChannel, queueAction, skillExcludesSummons, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { Game } from "../src/engine/game";
import { getRoom } from "../src/engine/dungeon";
import { spawnMonster } from "../src/data/monsters";
import { skillEffectLine, trySelectSkill } from "../src/ui/screens/combat";
import type { ScreenContext } from "../src/ui/screens/context";
import type { UiState } from "../src/ui/state";
import { absorbFearGain, initPartyResource } from "../src/engine/partyResource";
import { tickDotEffects } from "../src/engine/resolver";
import { createCharacter } from "../src/engine/party";
import type { Character, CombatantRef } from "../src/types";
import { makeCtx, spawnInto, withoutDamageRolls, pinData } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";

pinData(
  [BALANCE.combat, { ultimateMultiplierByFearTier: { 0: 1 } }],
  [getClass("bard").passiveSkill, { ranks: { 3: { partyResourcePowerPercentPerPoint: 2 } } }],
  [getSkill("last-encore"), { ranks: { 0: { effects: { 0: { amount: 12, summonedMonsterDamagePercent: 200 } } } } }],
);

function setup(level: number) {
  const { ctx } = makeCtx();
  const index = ctx.party.findIndex((c) => c.classId === "bard");
  const old = ctx.party[index]!;
  const bard = createCharacter(old.id, old.name, getClass("bard"), level);
  ctx.party[index] = bard;
  const knight = ctx.party.find((c) => c.classId === "knight")!;
  const rat = spawnInto(ctx, "dungeon-rat");
  rat.maxHp = rat.hp = 100000;
  rat.attack = 0;
  const combat = startCombat("r1", [rat.id], ctx, false);
  return { ctx, bard, knight, rat, combat };
}

const statusIds = (c: { activeStatusEffects: { statusEffectId: string }[] }) => c.activeStatusEffects.map((s) => s.statusEffectId);
const ref = (c: Character): CombatantRef => ({ kind: "character", id: c.id });
const cast = (id: string, level: number) => getEffectiveSkill(getSkill(id), level);

describe("Ode to the Unbroken keeps off summons", () => {
  test("the target picker lists the party's characters but not its summons", () => {
    const game = new Game(3, ["bard", "summoner", "knight", "mage"]);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const rat = spawnMonster("dungeon-rat", 1);
    game.ctx.monsters.push(rat);
    room.monsterIds = [rat.id];
    room.cleared = false;
    const bard = game.state.party[0]!;
    bard.level = 15;
    const combat = startCombat(room.id, [rat.id], game.ctx, false);
    game.state.combat = combat;
    const summonEffect = getSkill("summon-goblin").ranks![0]!.effects!.find((e) => e.kind === "summon")!;
    const goblin = spawnAdditionalSummon(summonEffect, game.state.party[1]!, combat, game.ctx, [])!;
    expect(game.livingAllyRefs()).toContainEqual({ kind: "summon", id: goblin.id });
    let next: UiState | undefined;
    const screen = { game, setUi: (ui: UiState) => (next = ui), reportUnusable: () => {}, syncUiToGameState: () => {} } as unknown as ScreenContext;
    trySelectSkill(screen, ref(bard), getEffectiveSkill(getSkill("ode-to-the-unbroken"), 15));
    expect(next?.kind).toBe("pickTarget");
    const candidates = (next as Extract<UiState, { kind: "pickTarget" }>).candidates;
    expect(candidates.map((c) => c.kind)).not.toContain("summon");
    expect(candidates).toContainEqual(ref(game.state.party[2]!));
  });

  test("only skills whose every effect skips summons exclude them as targets", () => {
    expect(skillExcludesSummons(getSkill("ode-to-the-unbroken"))).toBe(true);
    expect(skillExcludesSummons(getSkill("hearthside-refrain"))).toBe(false);
    expect(skillExcludesSummons(getSkill("battle-ballad"))).toBe(false);
    expect(skillExcludesSummons(getSkill("snapped-string"))).toBe(false);
  });

  test("queuing it on a summon is refused, on a character it is accepted", () => {
    const { ctx, bard, knight, combat } = setup(15);
    const onSummon = queueAction(combat, ref(bard), "ode-to-the-unbroken", [{ kind: "summon", id: "some-summon" }], ctx);
    expect(onSummon).not.toBeNull();
    expect(combat.queuedActions).toHaveLength(0);
    expect(queueAction(combat, ref(bard), "ode-to-the-unbroken", [ref(knight)], ctx)).toBeNull();
    expect(combat.queuedActions).toHaveLength(1);
  });
});

describe("Hearthside Refrain", () => {
  const refrain = getSkill("hearthside-refrain");
  const levels = [refrain.unlockLevel, ...(refrain.ranks ?? []).map((r) => r.unlockLevel)];

  function expectedTickHeal(level: number, magicPower: number, fervor: number): number {
    const skill = cast("hearthside-refrain", level);
    const status = getStatusEffect(skill.effects![0]!.statusEffectId!);
    const hot = status.perTurnEffects!.find((e) => e.kind === "heal")!;
    const passive = getClass("bard").passiveSkill;
    const rank = getUnlockedPassiveRank(passive, level);
    const fervorPerPoint = passive.ranks.find((r) => r.rank === rank)?.partyResourcePowerPercentPerPoint ?? 0;
    return Math.round(((hot.amount ?? 0) + magicPower * (hot.offenseMultiplierPercent ?? 0) / 100) * (1 + fervor * fervorPerPoint / 100));
  }

  for (const level of levels) {
    test(`at level ${level}, heals immediately and then at the same strength per tick`, () => {
      const { bard, knight, combat, ctx } = setup(level);
      const fervor = combat.partyResource ? 11 : 0;
      if (combat.partyResource) combat.partyResource.value = fervor;
      knight.maxHp = 10000;
      knight.hp = 1;
      const skill = cast("hearthside-refrain", level);
      const duration = skill.effects![0]!.durationTurns!;
      const expected = expectedTickHeal(level, bard.magicPower, fervor);
      applySkillEffects(skill, bard, [knight], combat, ctx, combat.log);
      expect(knight.hp).toBe(1 + expected);
      expect(knight.activeStatusEffects.find((effect) => effect.statusEffectId.startsWith("hearth-warmed"))?.turnsRemaining).toBe(duration);

      // The later ticks keep the stats at cast time, even if MAG and Fervor move.
      bard.magicPower = 0;
      if (combat.partyResource) combat.partyResource.value = 0;
      for (let tick = 1; tick <= duration; tick++) {
        tickDotEffects(knight, { log: [] });
        expect(knight.hp).toBe(1 + (tick + 1) * expected);
      }
      expect(knight.activeStatusEffects.some((effect) => effect.statusEffectId.startsWith("hearth-warmed"))).toBe(false);
      tickDotEffects(knight, { log: [] });
      expect(knight.hp).toBe(1 + (duration + 1) * expected);
    });
  }

  test("the skill JSON enables the immediate heal; the status alone does not", () => {
    const { bard, knight, combat, ctx } = setup(1);
    const skill = cast("hearthside-refrain", 1);
    const effect = skill.effects![0]!;
    expect(effect.healOnApply).toBe(true);
    const delayedOnly = { ...effect, healOnApply: false };
    expect(skillEffectLine(effect, skill)).toContain("Also heals once on application");
    expect(skillEffectLine(delayedOnly, skill)).not.toContain("Also heals once on application");

    knight.hp = 1;
    applySkillEffects({ ...skill, effects: [delayedOnly] }, bard, [knight], combat, ctx, combat.log);
    expect(knight.hp).toBe(1);
    tickDotEffects(knight, { log: [] });
    expect(knight.hp).toBe(1 + expectedTickHeal(1, bard.magicPower, 0));
  });

  test("class data rejects healOnApply without a heal-over-time status", () => {
    const bard = structuredClone(getClass("bard"));
    const skill = bard.skills.find(({ id }) => id === "hearthside-refrain")!;
    skill.ranks![0]!.effects![0]!.statusEffectId = "quickstep";
    expect(() => validateClass(bard)).toThrow("healOnApply must be a boolean on applyStatusEffect with an explicit heal-over-time status");
  });

  test("the immediate heal targets every living ally and caps at max HP", () => {
    const { bard, knight, combat, ctx } = setup(1);
    const mage = ctx.party.find((ally) => ally.classId === "mage")!;
    knight.hp = knight.maxHp - 1;
    mage.hp = 1;
    bard.hp = bard.maxHp;
    applySkillEffects(cast("hearthside-refrain", 1), bard, [bard, knight, mage], combat, ctx, combat.log);
    expect(knight.hp).toBe(knight.maxHp);
    expect(mage.hp).toBe(1 + expectedTickHeal(1, bard.magicPower, 0));
    expect(bard.hp).toBe(bard.maxHp);
  });
});

describe("Fervor", () => {
  test("a Bard with Kindled Hearts starts a fight with its authored Fervor", () => {
    const passive = getClass("bard").passiveSkill;
    const { bard, combat } = setup(passive.ranks[1]!.unlockLevel);
    expect(combat.partyResource).toEqual({ ownerId: bard.id, value: passive.partyResource!.start });
  });

  test("fear that cannot fit under the cap does not cost Fervor", () => {
    const { ctx, knight, combat } = setup(5);
    const start = combat.partyResource!.value;
    knight.survival.fear = 100;
    absorbFearGain(knight, 2, combat, ctx);
    expect(combat.partyResource!.value).toBe(start);
  });

  test("a Bard already down at the start of combat does not open a Fervor pool", () => {
    const { bard, combat, ctx } = setup(5);
    bard.hp = 0;
    bard.isAlive = false;
    delete combat.partyResource;
    initPartyResource(combat, ctx);
    expect(combat.partyResource).toBeUndefined();
  });

  test("a Hearthside Refrain refreshed at zero Fervor heals at its unscaled strength", () => {
    const heal = (refresh: boolean) => {
      const { bard, knight, combat, ctx } = setup(35);
      if (refresh) applySkillEffects(cast("hearthside-refrain", 35), bard, [knight], combat, ctx, combat.log);
      combat.partyResource!.value = 0;
      applySkillEffects(cast("hearthside-refrain", 35), bard, [knight], combat, ctx, combat.log);
      knight.maxHp = 10000;
      knight.hp = 1;
      tickDotEffects(knight, { log: [] });
      return knight.hp - 1;
    };
    const base = heal(false);
    expect(base).toBeGreaterThan(0);
    expect(heal(true)).toBe(base);
  });

  test("refreshing Ode's Ward replaces the bonus instead of leaving the old delta applied", () => {
    const currentDefense = (refresh: boolean) => {
      const { bard, knight, combat, ctx } = setup(35);
      if (refresh) applySkillEffects(cast("ode-to-the-unbroken", 35), bard, [knight], combat, ctx, combat.log);
      combat.partyResource!.value = 0;
      applySkillEffects(cast("ode-to-the-unbroken", 35), bard, [knight], combat, ctx, combat.log);
      return knight.defense;
    };
    expect(currentDefense(true)).toBe(currentDefense(false));
  });

  test("a Bard below level 5 starts a fight with Rank 0 Fervor", () => {
    expect(setup(1).combat.partyResource!.value).toBe(5);
  });
});

describe("Ode to the Unbroken", () => {
  test("lands Ode's Ward and Unbroken on a Knight", () => {
    const { ctx, bard, knight, combat } = setup(5);
    applySkillEffects(cast("ode-to-the-unbroken", 5), bard, [knight], combat, ctx, combat.log);
    expect(statusIds(knight)).toContain("odes-ward");
    expect(statusIds(knight)).toContain("unbroken");
  });

  test("cannot be aimed at the Bard itself, but can at another ally", () => {
    const { ctx, bard, knight, combat } = setup(5);
    bard.mp = bard.maxMp = 100;
    expect(queueAction(combat, ref(bard), "ode-to-the-unbroken", [ref(bard)], ctx)).not.toBeNull();
    expect(queueAction(combat, ref(bard), "ode-to-the-unbroken", [ref(knight)], ctx)).toBeNull();
  });
});

describe("Lullaby for the Restless", () => {
  test("the sleep it lands is removed by a party hit", () => {
    const { ctx, bard, knight, rat, combat } = setup(15);
    ctx.rng.chance = () => true;
    applySkillEffects(cast("lullaby-for-the-restless", 15), bard, [rat], combat, ctx, combat.log);
    expect(statusIds(rat)).toContain("asleep");
    applySkillEffects(getSkill("slash"), knight, [rat], combat, ctx, combat.log);
    expect(statusIds(rat)).not.toContain("asleep");
  });
});

describe("Ballad of the Long March", () => {
  test("breaking the channel keeps Keeping Time and Frenzied on allies and ends the Long March", () => {
    const { ctx, bard, knight, rat, combat } = setup(25);
    ctx.rng.chance = () => true;
    const targets = [...ctx.party, rat];
    applySkillEffects(cast("ballad-of-the-long-march", 25), bard, targets, combat, ctx, combat.log);
    expect(statusIds(bard)).toContain("long-march");
    expect(statusIds(knight)).toContain("keeping-time");
    expect(statusIds(knight)).toContain("frenzied");
    expect(statusIds(bard)).not.toContain("frenzied");
    breakChannel(bard, combat, ctx, combat.log);
    expect(statusIds(bard)).not.toContain("long-march");
    expect(statusIds(knight)).toContain("keeping-time");
    expect(statusIds(knight)).toContain("frenzied");
  });
});

describe("Last Encore", () => {
  withoutDamageRolls();

  test("keeps the starting enemy-count bonus when its first hit kills", () => {
    const damageToSecond = (firstHp: number) => {
      const { ctx, bard, rat, combat } = setup(35);
      const second = spawnInto(ctx, "dungeon-rat");
      combat.combatants.push({ ref: { kind: "monster", id: second.id }, speed: second.speed });
      rat.hp = firstHp;
      second.maxHp = second.hp = 100000;
      ctx.rng.chance = () => false;
      applySkillEffects(cast("last-encore", 35), bard, [rat, second], combat, ctx, combat.log);
      return second.maxHp - second.hp;
    };
    const damage = damageToSecond(100000);
    expect(damage).toBeGreaterThan(0);
    expect(damageToSecond(1)).toBe(damage);
  });

  test("deals double to a summoned monster compared with an identical one", () => {
    const { ctx, bard, rat, combat } = setup(35);
    const summoned = spawnInto(ctx, "dungeon-rat");
    summoned.summonerId = "someone";
    for (const m of [rat, summoned]) {
      m.maxHp = m.hp = 100000;
      m.defense = 0;
    }
    ctx.rng.chance = () => false;
    applySkillEffects(cast("last-encore", 35), bard, [rat, summoned], combat, ctx, combat.log);
    const normal = 100000 - rat.hp;
    const doubled = 100000 - summoned.hp;
    expect(normal).toBeGreaterThan(0);
    // Each hit is rounded up or down at random, and doubling the first counts its rounding twice.
    expect(Math.abs(doubled - normal * 2)).toBeLessThanOrEqual(3);
  });
});
