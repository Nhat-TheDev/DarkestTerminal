import { describe, test, expect } from "bun:test";
import { Rng } from "../src/engine/rng";
import { startCombat, queueItemAction, checkItemUsable, resolveRound, autoResolveTargets } from "../src/engine/combat";
import { resolveSkillEffect, tickDotEffects, expireStatusEffect } from "../src/engine/resolver";
import { recomputeCharacterStats } from "../src/engine/party";
import { Game } from "../src/engine/game";
import { saveRun, loadSave, gameFromSave, deleteSlot } from "../src/engine/save";
import { spawnAdditionalSummon } from "../src/engine/combat";
import { rollItemDrop, getItem, ITEMS, formatItemEffect, describeItemEffects } from "../src/data/items";
import { t } from "../src/data/strings";
import { BALANCE } from "../src/data/balanceConfig";
import { getArchetype } from "../src/data/monsters";
import type { CombatantRef, ItemDefinition, StatusEffectDefinition } from "../src/types";
import { makeCtx, pickAnyAction, pinCombatBalance, spawnInto, pinData } from "./helpers";
import { STATUS_EFFECTS, getStatusEffect, COMBAT_STAT_LABEL, formatStatusEffectMechanics, statusMechanicsParts } from "../src/data/statusEffects";
import { getClass } from "../src/data/classes";

pinData(
  [getClass("knight"), { baseMaxHp: 130 }],
  [getItem("spark-salt"), { effects: { 0: { durationTurns: 2 } } }],
  [getStatusEffect("poisoned"), { perTurnEffects: { 0: { amount: 4, maxHpPercent: 2.5 } } }],
  [getStatusEffect("regeneration"), { perTurnEffects: { 0: { amount: 10 } } }],
  [getStatusEffect("poison-vulnerable"), { damageTakenByTypePercent: { poison: 30 }, resistReductionPercent: { poison: 20 } }],
);

describe("items", () => {
  test("rollItemDrop fires close to the configured rate", () => {
    const rng = new Rng(42);
    let drops = 0;
    const total = 4000;
    for (let i = 0; i < total; i++) {
      if (rollItemDrop("dungeon-rat", rng)) drops++;
    }
    expect(Math.abs(drops / total - BALANCE.items.itemDropChance)).toBeLessThan(0.04);
  });

  test("every item has a known tier, and a trophy (an item with archetypeIds) has no effects", () => {
    for (const item of ITEMS) {
      expect(Object.keys(BALANCE.items.tierWeights)).toContain(item.tier);
      if (item.archetypeIds?.length) expect(item.effects).toEqual([]);
      if (item.groupItem) expect(item.archetypeIds?.length ?? 0).toBeGreaterThan(1);
      for (const archetypeId of item.archetypeIds ?? []) expect(() => getArchetype(archetypeId)).not.toThrow();
    }
  });

  test("a trophy monster spends about trophyDropShare of its drops on its trophies", () => {
    const rng = new Rng(7);
    let trophyDrops = 0;
    let totalDrops = 0;
    for (let i = 0; i < 8000; i++) {
      const id = rollItemDrop("dungeon-rat", rng);
      if (!id) continue;
      totalDrops++;
      if (getItem(id).archetypeIds?.length) trophyDrops++;
    }
    expect(trophyDrops / totalDrops).toBeGreaterThan(BALANCE.items.trophyDropShare - 0.04);
    expect(trophyDrops / totalDrops).toBeLessThan(BALANCE.items.trophyDropShare + 0.04);
  });

  test("within a monster's trophies the drop weight follows the tier, and a group trophy is scaled down", () => {
    // Dungeon Rat: rat-tail (uncommon, 0.8) vs the vermin-hide group trophy (uncommon, 0.8 x 0.6 = 0.48).
    const rng = new Rng(3);
    const counts: Record<string, number> = {};
    for (let i = 0; i < 20000; i++) {
      const id = rollItemDrop("dungeon-rat", rng);
      if (id === "rat-tail" || id === "vermin-hide") counts[id] = (counts[id] ?? 0) + 1;
    }
    const ratTailShare = (counts["rat-tail"] ?? 0) / ((counts["rat-tail"] ?? 0) + (counts["vermin-hide"] ?? 0));
    expect(ratTailShare).toBeGreaterThan(0.58);
    expect(ratTailShare).toBeLessThan(0.67);
  });

  test("an archetype with 3 trophies (Zombie Knight) splits its trophy share by tier weight, not evenly", () => {
    const { tierWeights, trophyDropShare } = BALANCE.items;
    const weights = { "rotten-flesh": tierWeights.common, "broken-blade-fragment": tierWeights.uncommon, "warped-vambrace": tierWeights.epic };
    const totalWeight = Object.values(weights).reduce((sum, w) => sum + w, 0);
    const rng = new Rng(11);
    const counts: Record<string, number> = {};
    let totalDrops = 0;
    for (let i = 0; i < 12000; i++) {
      const id = rollItemDrop("zombie-knight", rng);
      if (!id) continue;
      totalDrops++;
      counts[id] = (counts[id] ?? 0) + 1;
    }
    for (const [id, weight] of Object.entries(weights)) {
      expect(Math.abs((counts[id] ?? 0) / totalDrops - (trophyDropShare * weight) / totalWeight), id).toBeLessThan(0.03);
    }
  });

  test("the general pool rolls a tier by generalTierShare, then splits it evenly among that tier's items", () => {
    const rng = new Rng(9);
    const byTier: Record<string, number> = {};
    const byItem: Record<string, number> = {};
    const total = 30000;
    let drops = 0;
    for (let i = 0; i < total; i++) {
      const id = rollItemDrop("lesser-vampire", rng);
      if (!id) continue;
      drops++;
      byTier[getItem(id).tier] = (byTier[getItem(id).tier] ?? 0) + 1;
      byItem[id] = (byItem[id] ?? 0) + 1;
    }
    const share = BALANCE.items.generalTierShare;
    const shareTotal = Object.values(share).reduce((sum, n) => sum + n, 0);
    for (const [tier, weight] of Object.entries(share)) {
      expect(byTier[tier]! / drops).toBeGreaterThan(weight / shareTotal - 0.02);
      expect(byTier[tier]! / drops).toBeLessThan(weight / shareTotal + 0.02);
    }
    const commons = ITEMS.filter((i) => !i.archetypeIds?.length && i.tier === "common");
    for (const item of commons) {
      const expected = share.common! / shareTotal / commons.length;
      expect(byItem[item.id]! / drops).toBeGreaterThan(expected * 0.75);
      expect(byItem[item.id]! / drops).toBeLessThan(expected * 1.25);
    }
  });

  test("a monster with no trophy (Lesser Vampire) only drops general-pool items, Exploration Kit included", () => {
    const rng = new Rng(5);
    let sawKit = false;
    for (let i = 0; i < 4000; i++) {
      const id = rollItemDrop("lesser-vampire", rng);
      if (!id) continue;
      expect(getItem(id).archetypeIds?.length ?? 0).toBe(0);
      if (id === "exploration-kit") sawKit = true;
    }
    expect(sawKit).toBe(true);
  });

  test("queueItemAction deducts inventory at queue time and applies the item's effect on resolve", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party[0]!;
    knight.hp = knight.maxHp - 30;
    ctx.inventory["small-health-potion"] = 1;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };
    const err = queueItemAction(combat, self, "small-health-potion", [self], ctx);
    expect(err).toBeNull();
    expect(ctx.inventory["small-health-potion"]).toBe(0);
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("recovers 30 HP"))).toBe(true);
  });

  test("a trophy's item text hints that it is worth something to someone else", () => {
    expect(formatItemEffect(getItem("rat-tail"))).toBe(t("item.trophyHint"));
    expect(describeItemEffects(getItem("rat-tail"))).toBe(t("item.trophyHint"));
    expect(formatItemEffect(getItem("small-health-potion"))).not.toBe(t("item.trophyHint"));
  });

  test("using a trophy in combat spends it and logs that it has no effect", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party[0]!;
    ctx.inventory["rat-tail"] = 1;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };
    expect(queueItemAction(combat, self, "rat-tail", [self], ctx)).toBeNull();
    expect(ctx.inventory["rat-tail"]).toBe(0);
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text === "It has no effect.")).toBe(true);
  });

  test("checkItemUsable rejects when inventory has 0 of the item", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party[0]!;
    expect(checkItemUsable(knight, "small-health-potion", ctx.inventory)).not.toBeNull();
  });

  test("Regeneration heals 10 HP/turn and refreshes (doesn't stack a 2nd instance) when reapplied while active", () => {
    const { ctx } = makeCtx();
    const target = ctx.party[0]!;
    target.hp = 1;
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "regeneration" }, target, target, { log: [] });
    expect(target.activeStatusEffects.filter((s) => s.statusEffectId === "regeneration")).toHaveLength(1);
    tickDotEffects(target, { log: [] });
    expect(target.hp).toBe(11);
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "regeneration" }, target, target, { log: [] });
    expect(target.activeStatusEffects.filter((s) => s.statusEffectId === "regeneration")).toHaveLength(1);
  });

  test("poison-vulnerable deepens a character's Poisoned DoT tick by its resistance cut and damage share", () => {
    const { ctx } = makeCtx();
    const target = ctx.party[0]!;
    target.activeStatusEffects.push({ statusEffectId: "poisoned", turnsRemaining: 3 });
    target.activeStatusEffects.push({ statusEffectId: "poison-vulnerable", turnsRemaining: 2 });
    const before = target.hp;
    tickDotEffects(target, { log: [] });
    const expectedTick = Math.max(1, Math.round((4 + target.maxHp * 0.025) * 1.2 * 1.3));
    expect(before - target.hp).toBe(expectedTick);
  });

  test("a magic power status raises magicPower, survives a stat recompute and is undone on expiry", () => {
    const { ctx } = makeCtx();
    const mage = ctx.party.find((c) => c.classId === "mage")!;
    recomputeCharacterStats(mage, 100, null);
    const base = mage.magicPower;
    const focus: StatusEffectDefinition = {
      id: "test-focus",
      name: "Test Focus",
      description: "",
      perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "magicPower", amount: 7 }],
    };
    STATUS_EFFECTS.push(focus);
    try {
      const log: never[] = [];
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: focus.id, durationTurns: 2 }, mage, mage, { log });
      expect(mage.magicPower).toBe(base + 7);
      recomputeCharacterStats(mage, 100, null);
      expect(mage.magicPower).toBe(base + 7);
      expireStatusEffect(mage, mage.activeStatusEffects[0]!, { log });
      expect(mage.magicPower).toBe(base);
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(focus), 1);
    }
  });

  test("a magic power effect leaves a Monster untouched", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    resolveSkillEffect({ kind: "modifyCombatStat", combatStat: "magicPower", amount: 5 }, ctx.party[0]!, rat, { log: [] });
    expect("magicPower" in rat).toBe(false);
  });

  test("item text names a damage amount and type, a named cure, and the allEnemies note", () => {
    const base = { name: "Test", description: "", tier: "common" } as const;
    const bomb: ItemDefinition = { ...base, id: "test-bomb", target: "allEnemies", effects: [{ kind: "damage", amount: 68, damageType: "fire", offenseMultiplierPercent: 0 }] };
    const cure: ItemDefinition = { ...base, id: "test-cure", target: "singleAlly", effects: [{ kind: "removeStatusEffect", statusEffectId: "poisoned" }] };
    expect(formatItemEffect(bomb)).toBe("Deals 68 fire damage. (all enemies — combat only)");
    expect(formatItemEffect(cure)).toBe("Removes Poisoned. (choose 1 ally)");
  });

  test("an allEnemies item damages every enemy in combat", () => {
    const bomb: ItemDefinition = {
      id: "test-bomb",
      name: "Test Bomb",
      description: "",
      target: "allEnemies",
      effects: [{ kind: "damage", amount: 30, damageType: "fire", offenseMultiplierPercent: 0 }],
      tier: "common",
    };
    ITEMS.push(bomb);
    try {
      const { ctx } = makeCtx();
      const ratA = spawnInto(ctx, "dungeon-rat");
      const ratB = spawnInto(ctx, "dungeon-rat");
      ratA.attack = 0;
      ratB.attack = 0;
      ctx.inventory[bomb.id] = 1;
      const combat = startCombat("r1", [ratA.id, ratB.id], ctx, false);
      const self: CombatantRef = { kind: "character", id: ctx.party[0]!.id };
      const targets = autoResolveTargets("allEnemies", self, combat, ctx)!;
      expect(queueItemAction(combat, self, bomb.id, targets, ctx)).toBeNull();
      resolveRound(combat, ctx);
      expect(ratA.hp).toBeLessThan(ratA.maxHp);
      expect(ratB.hp).toBeLessThan(ratB.maxHp);
    } finally {
      ITEMS.splice(ITEMS.indexOf(bomb), 1);
    }
  });
});

describe("consumable catalog data", () => {
  test("every status an item applies or removes exists", () => {
    const known = new Set(STATUS_EFFECTS.map((s) => s.id));
    for (const item of ITEMS) {
      for (const effect of item.effects) {
        if ((effect.kind === "applyStatusEffect" || effect.kind === "removeStatusEffect") && effect.statusEffectId) {
          expect(known.has(effect.statusEffectId)).toBe(true);
        }
      }
    }
  });

  test("a damage item ignores the thrower's offense, so every class deals the same damage", () => {
    const damageItems = ITEMS.filter((i) => i.effects.some((e) => e.kind === "damage"));
    expect(damageItems.length).toBeGreaterThan(0);
    for (const item of damageItems) {
      for (const effect of item.effects) expect(effect.offenseMultiplierPercent).toBe(0);
    }
    const hpLost = (classId: string) => {
      const { ctx } = makeCtx(1);
      const thrower = ctx.party.find((c) => c.classId === classId)!;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.attack = 0;
      const before = rat.hp;
      ctx.inventory["pitch-bomb"] = 1;
      const combat = startCombat("r1", [rat.id], ctx, false);
      const self: CombatantRef = { kind: "character", id: thrower.id };
      const target: CombatantRef = { kind: "monster", id: rat.id };
      expect(queueItemAction(combat, self, "pitch-bomb", [target], ctx)).toBeNull();
      resolveRound(combat, ctx);
      return before - rat.hp;
    };
    expect(hpLost("mage")).toBe(hpLost("knight"));
    expect(hpLost("knight")).toBeGreaterThan(0);
  });

  test("Antidote removes Poisoned only", () => {
    const { ctx } = makeCtx();
    const target = ctx.party[0]!;
    target.activeStatusEffects.push({ statusEffectId: "poisoned", turnsRemaining: 3 }, { statusEffectId: "burning", turnsRemaining: 3 });
    for (const effect of getItem("antidote").effects) resolveSkillEffect(effect, target, target, { log: [] });
    expect(target.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["burning"]);
  });

  test("every harmful status a monster can inflict has an item that removes it", () => {
    const removable = new Set<string>();
    for (const item of ITEMS) {
      for (const effect of item.effects) if (effect.kind === "removeStatusEffect" && effect.statusEffectId) removable.add(effect.statusEffectId);
    }
    for (const id of ["poisoned", "burning", "bleeding", "acid-burn", "stunned", "blinded", "webbed", "weakened", "corroded"]) {
      expect(removable.has(id)).toBe(true);
    }
  });

  test("a magic power item raises the user's magicPower in combat", () => {
    const { ctx } = makeCtx();
    const mage = ctx.party.find((c) => c.classId === "mage")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    ctx.inventory["spark-salt"] = 1;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: mage.id };
    const before = mage.magicPower;
    expect(queueItemAction(combat, self, "spark-salt", [self], ctx)).toBeNull();
    resolveRound(combat, ctx);
    const buffStatus = getStatusEffect(getItem("spark-salt").effects[0]!.statusEffectId!);
    const expectedBonus = buffStatus.perTurnEffects?.find((e) => e.kind === "modifyCombatStat" && e.combatStat === "magicPower")?.amount ?? 0;
    expect(expectedBonus).toBeGreaterThan(0);
    expect(mage.magicPower).toBe(before + expectedBonus);
  });
});

function accuracyItems(target: ItemDefinition["target"]) {
  return ITEMS.flatMap((item) => {
    if (item.target !== target) return [];
    for (const effect of item.effects) {
      if (effect.kind !== "applyStatusEffect") continue;
      const status = getStatusEffect(effect.statusEffectId!);
      const amount = status.perTurnEffects.find((e) => e.kind === "modifyCombatStat" && e.combatStat === "accuracy")?.amount;
      if (amount) return [{ item, status, amount, turns: effect.durationTurns! }];
    }
    return [];
  });
}

describe("accuracy items", () => {
  test.each(["singleAlly", "allAllies"] as const)("an accuracy item raises the user's accuracy and ends with its status (%s, a minion on the field)", (targeting) => {
    const found = accuracyItems(targeting);
    expect(found.length).toBeGreaterThan(0);
    for (const { item, status, amount } of found) {
      const { ctx } = makeCtx();
      const ninja = ctx.party.find((c) => c.classId === "ninja")!;
      ninja.level = 100;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.attack = 0;
      const combat = startCombat("r1", [rat.id], ctx, false);
      const clone = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ninja, combat, ctx, [])!;
      const before = ninja.accuracy;
      ctx.inventory[item.id] = 1;
      const self: CombatantRef = { kind: "character", id: ninja.id };
      const targets = targeting === "allAllies" ? autoResolveTargets("allAllies", self, combat, ctx)! : [self];
      expect(queueItemAction(combat, self, item.id, targets, ctx)).toBeNull();
      resolveRound(combat, ctx);
      expect(ninja.accuracy, item.id).toBe(before + amount);
      expect("accuracy" in clone).toBe(false);
      expireStatusEffect(ninja, ninja.activeStatusEffects.find((s) => s.statusEffectId === status.id)!, { log: [] });
      expect(ninja.accuracy, item.id).toBe(before);
    }
  });

  test("a save made with an accuracy item active keeps the total and still expires", () => {
    const [{ item, status, amount, turns }] = accuracyItems("singleAlly") as [ReturnType<typeof accuracyItems>[number]];
    let game = new Game(7, ["archer", "knight", "mage", "rogue"]);
    const rat = spawnInto(game.ctx, "dungeon-rat");
    rat.attack = 0;
    rat.hp = rat.maxHp = 100000;
    game.state.combat = startCombat(game.state.currentRoomId, [rat.id], game.ctx, false);
    const userId = game.state.party[0]!.id;
    const user = () => game.state.party.find((c) => c.id === userId)!;
    const active = () => user().activeStatusEffects.some((s) => s.statusEffectId === status.id);
    const playRound = () => {
      for (const ref of game.livingCharactersNeedingAction()) {
        if (game.state.combat!.queuedActions.some((a) => a.actor.id === ref.id)) continue;
        const { skillId, targets } = pickAnyAction(game.ctx, game.state.combat!, ref);
        expect(game.queue(ref, skillId, targets.length > 0 ? targets : [{ kind: "monster", id: rat.id }])).toBeNull();
      }
      game.resolve();
    };
    const before = user().accuracy;
    game.ctx.inventory[item.id] = 1;
    const self: CombatantRef = { kind: "character", id: userId };
    expect(queueItemAction(game.state.combat, self, item.id, [self], game.ctx)).toBeNull();
    playRound();
    expect(active()).toBe(true);
    expect(user().accuracy).toBe(before + amount);

    game.currentSaveSlot = "slot1";
    try {
      saveRun(game);
      game = gameFromSave(loadSave("slot1"), "slot1");
      expect(user().accuracy).toBe(before + amount);
      for (let round = 0; active() && round <= turns; round++) playRound();
      expect(active()).toBe(false);
      expect(user().accuracy).toBe(before);
    } finally {
      deleteSlot("slot1");
    }
  });
});

describe("status effect mechanics text", () => {
  // What formatStatusEffectMechanics reads, and the fields that are only bookkeeping. A status that
  // gains a field in neither list fails the first test until someone decides which it is.
  const SHOWN = ["inert", "perTurnEffects", "volleyFalloffPercent", "uncleansable", "onHitStatusEffectId", "onHitAoeDamage", "accuracyPenaltyPercent", "vulnerableTo", "stuns", "untargetable", "breakBonus", "dodgePercent", "critChancePercent", "triggersOverwatch", "interruptChance", "overwatchShot", "stackable", "maxStacks", "perStackBonusPercent", "reflectDamagePercent", "counterAttack", "fearResistPercent", "debuffResistPercent", "onActStatus", "silences", "eliteBossMaxTurns", "forcesTargetOnSource", "interceptsForSource", "onLandedHitSourceStatus", "redirectToAlliesChance", "targetPull", "coinFlipAlwaysWins", "endsWithCombat", "debuffsAttackerOnHit", "damageTakenPercent", "resistsOutsiders", "artifactDirectExposurePercent", "woundOnHit", "buffsAttackerOnHit", "reviveHpPercent", "healOnHitPercent", "channelSkillId", "basicAttackOverride", "onMaxStacks", "onTimeout", "onEnd", "blocksStatusId", "weakPercent", "resistReductionPercent", "damageTakenByTypePercent", "endsWithChannel", "removeOnDirectHit", "selfHarmOnAct", "outlastsChannelBreak", "detonation", "stepTrigger", "shield", "restoresAfterAttack", "burstsOnSourceHit", "healingReceivedReductionPercent", "directDamagePercent", "actsLast"];
  // `harmful` only decides whether the status reads as a debuff and is cleansable; it carries no number or rule of its own.
  const BOOKKEEPING = ["id", "name", "description", "durationGroup", "rankOf", "rankLevel", "levelsStack", "separateInstances", "tickCategory", "dotCategory", "trackStackSources", "harmful", "countsAs", "standsForOne",
    // Narrows `forcesTargetOnSource`; the record that applies the status says what goes first.
    "forcesLoosely"];
  const IN_DESCRIPTION = ["ignoreStatusResistance"];
  const PER_TURN_SHOWN = ["kind", "amount", "combatStat", "minPercent", "maxHpPercent", "offenseMultiplierPercent"];
  const PER_TURN_BOOKKEEPING = ["damageType", "animation"];
  const AOE_SHOWN = ["amount", "isMagic", "offenseMultiplierPercent", "ignoreDefensePercent"];
  const AOE_BOOKKEEPING = ["damageType", "animation"];
  const BREAK_SHOWN = ["basicAttackGuaranteedCrit", "skillDamageBonusPercent"];

  test("every field a status carries is either shown in its text or known to be bookkeeping", () => {
    const known = (keys: string[], ...lists: string[][]) => keys.every((k) => lists.some((l) => l.includes(k)));
    for (const def of STATUS_EFFECTS) {
      expect(known(Object.keys(def), SHOWN, BOOKKEEPING, IN_DESCRIPTION), `${def.id}: ${Object.keys(def).join(",")}`).toBe(true);
      if (def.ignoreStatusResistance) expect(def.description).toMatch(/immunity and resistance do not|no immunity or resistance stops it/i);
      for (const e of def.perTurnEffects) expect(known(Object.keys(e), PER_TURN_SHOWN, PER_TURN_BOOKKEEPING), `${def.id}.perTurnEffects`).toBe(true);
      if (def.onHitAoeDamage) expect(known(Object.keys(def.onHitAoeDamage), AOE_SHOWN, AOE_BOOKKEEPING), `${def.id}.onHitAoeDamage`).toBe(true);
      if (def.breakBonus) expect(known(Object.keys(def.breakBonus), BREAK_SHOWN), `${def.id}.breakBonus`).toBe(true);
    }
  });

  test("every number and rule a status carries appears in its text", () => {
    for (const def of STATUS_EFFECTS) {
      const text = formatStatusEffectMechanics(def);
      // Not preceded by a digit, so "5 " cannot be satisfied by "15 ".
      const has = (needle: string) => expect(text, `${def.id}: ${needle}`).toMatch(new RegExp(`(?<!\\d)${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      // A pure tag (Marked) is read by other mechanics and has no effect of its own to show.
      if (!(def.harmful && def.perTurnEffects.length === 0)) expect(text, def.id).not.toBe("no per-turn effect");
      for (const e of def.perTurnEffects) {
        if (e.kind === "modifyCombatStat" && e.minPercent) has(`${Math.abs(e.minPercent)}%`);
        if ((e.kind === "damage" || e.kind === "heal") && e.maxHpPercent) has(`${e.maxHpPercent}% of max HP`);
        if (e.kind === "damage") has("blunted by a monster's defense");
        if (e.amount) has(`${Math.abs(e.amount)} `);
        if (e.kind === "heal" && e.offenseMultiplierPercent !== undefined) has(`${e.offenseMultiplierPercent}% of the caster's magic power`);
      }
      if (def.onHitAoeDamage) has(`${def.onHitAoeDamage.amount} damage plus ${def.onHitAoeDamage.offenseMultiplierPercent ?? 100}%`);
      if (def.onHitAoeDamage?.ignoreDefensePercent) has(`ignoring ${def.onHitAoeDamage.ignoreDefensePercent}%`);
      if (def.accuracyPenaltyPercent) has(`${def.accuracyPenaltyPercent}%`);
      if (def.critChancePercent) has(`${def.critChancePercent}% critical chance`);
      if (def.vulnerableTo) has(`${Math.round((def.vulnerableTo.multiplier - 1) * 100)}% more damage`);
      if (def.resistsOutsiders) has(`${def.resistsOutsiders.percent}% less direct damage from anyone not ${getStatusEffect(def.resistsOutsiders.statusEffectId).name}`);
      if (def.volleyFalloffPercent) has(`${def.volleyFalloffPercent}% weaker`);
      if (def.uncleansable) has("cannot be cleansed");
      if (def.stuns) has("skips the turn");
      if (def.untargetable) has("untargetable");
      if (def.actsLast) has("Acts last");
      if (def.reflectDamagePercent) has(`${def.reflectDamagePercent}% of direct damage`);
      if (def.triggersOverwatch) has("next monster");
      if (def.interruptChance !== undefined) has(`${Math.round(def.interruptChance * 100)}% chance to cancel`);
      if (def.overwatchShot) has(`${def.overwatchShot.amount} damage plus ${def.overwatchShot.offenseMultiplierPercent}%`);
      if (def.stackable && (def.maxStacks ?? 1) > 1) has(`stacks up to ${def.maxStacks} times`);
      if (def.stackable && def.perStackBonusPercent) has(`adds ${def.perStackBonusPercent}% to its damage`);
    }
  });

  test("a stat modifier is held until the status ends, so its text has no per-turn rate", () => {
    for (const def of STATUS_EFFECTS) {
      if (!def.perTurnEffects.some((e) => e.kind === "modifyCombatStat")) continue;
      for (const part of statusMechanicsParts(def)) for (const label of Object.values(COMBAT_STAT_LABEL)) expect(part, def.id).not.toContain(`${label}/turn`);
    }
  });

  test("an active status shows the stat delta it actually applied, not the status's own value", () => {
    const totem = STATUS_EFFECTS.find((d) => d.id === "totems-strength")!;
    expect(formatStatusEffectMechanics(totem, { applied: { attack: 8 } })).toBe("+8 attack");
    expect(formatStatusEffectMechanics(totem)).toBe("+0 attack");
  });
});

describe("items never crit", () => {
  pinCombatBalance({ baseCritChancePercent: 100, damageVariancePercent: 0 });

  test("a health potion heals its exact amount and a bomb deals its exact damage, with every crit chance at 100%", () => {
    const bomb: ItemDefinition = {
      id: "test-bomb",
      name: "Test Bomb",
      description: "",
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 30, damageType: "fire", offenseMultiplierPercent: 0 }],
      tier: "common",
    };
    ITEMS.push(bomb);
    try {
      const { ctx } = makeCtx();
      const knight = ctx.party[0]!;
      knight.hp = knight.maxHp - 30;
      ctx.inventory["small-health-potion"] = 1;
      ctx.inventory[bomb.id] = 1;
      const rat = spawnInto(ctx, "dungeon-rat");
      rat.attack = 0;
      rat.defense = 0;
      rat.hp = rat.maxHp = 500;
      const combat = startCombat("r1", [rat.id], ctx, false);
      const self: CombatantRef = { kind: "character", id: knight.id };
      const target: CombatantRef = { kind: "monster", id: rat.id };
      expect(queueItemAction(combat, self, "small-health-potion", [self], ctx)).toBeNull();
      expect(queueItemAction(combat, { kind: "character", id: ctx.party[1]!.id }, bomb.id, [target], ctx)).toBeNull();
      resolveRound(combat, ctx);
      expect(combat.log.some((l) => l.text.includes("recovers 30 HP"))).toBe(true);
      expect(rat.hp).toBe(500 - 30);
      const bombLines = combat.log.filter((l) => l.kind === "attack" && l.text.includes("Test Bomb"));
      expect(bombLines).toHaveLength(1);
      expect(bombLines[0]!.text.startsWith("Critical")).toBe(false);
      // The rat's own attack is a direct hit and does crit at 100%: only the items are exempt.
      expect(combat.log.some((l) => l.text.startsWith("Critical hit:"))).toBe(true);
    } finally {
      ITEMS.splice(ITEMS.indexOf(bomb), 1);
    }
  });
});
