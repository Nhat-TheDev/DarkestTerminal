import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { startCombat } from "../src/engine/combat";
import { getRoom } from "../src/engine/dungeon";
import { deleteSlot, gameFromSave, listSlots, loadSave, saveRun, SLOT_IDS, type SaveFile } from "../src/engine/save";
import { spawnMonster } from "../src/data/monsters";
import { getClass } from "../src/data/classes";
import { characterStatBreakdown } from "../src/engine/party";
import type { CombatantRef, LogSession, Summon } from "../src/types";
import { pickAnyAction } from "./helpers";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SAVE_DIR } from "../src/engine/paths";

const PARTY = ["knight", "mage", "ninja", "summoner"];
/** Ids an older build used that are no longer in data/*.json. */
const OLD_SKILL = "knight-slash";
const OLD_STATUS = "mage-shred";
const OLD_SUMMON = "ninja-clone";

function summon(id: string, ownerId: string, archetypeId: string, extra: Partial<Summon> = {}): Summon {
  return { id, ownerId, archetypeId, name: archetypeId, hp: 20, maxHp: 20, attack: 4, defense: 2, magicPower: 0, aggro: 5, speed: 1, activeStatusEffects: [], actionsTaken: 0, maxActions: 3, ...extra };
}

/** A real mid-fight save rewritten with an older build's ids, its log sessions missing their newer id lists. */
function oldMidFightSave(): { save: SaveFile; goblinRef: CombatantRef } {
  const game = new Game(7, PARTY);
  game.currentSaveSlot = "slot1";
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const goblins = [spawnMonster("goblin", 1), spawnMonster("goblin", 1)];
  for (const g of goblins) {
    g.hp = g.maxHp = 500;
    g.attack = 0;
    game.ctx.monsters.push(g);
  }
  room.monsterIds = goblins.map((g) => g.id);
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  for (const ref of game.livingCharactersNeedingAction()) {
    const { skillId, targets } = pickAnyAction(game.ctx, game.state.combat, ref);
    expect(game.queue(ref, skillId, targets)).toBeNull();
  }
  game.resolve();
  saveRun(game);

  const save = loadSave("slot1");
  const combat = save.state.combat!;
  expect(combat.phase).toBe("command");
  const [knight, mage, ninja, summoner] = save.state.party.map((c) => c!);
  const goblinRef: CombatantRef = { kind: "monster", id: goblins[0]!.id };

  const clone = summon(`${ninja!.id}-${OLD_SUMMON}-1`, ninja!.id, OLD_SUMMON);
  const thrower = summon(`${summoner!.id}-goblin-thrower-1`, summoner!.id, "goblin-thrower", {
    defense: 2,
    activeStatusEffects: [{ statusEffectId: OLD_STATUS, turnsRemaining: 2, appliedAmounts: { defense: -3 } }],
  });
  save.summons = [clone, thrower];
  for (const s of save.summons) {
    combat.combatants.push({ ref: { kind: "summon", id: s.id }, speed: s.speed });
    combat.turnQueue.push({ kind: "summon", id: s.id });
  }
  knight!.activeStatusEffects.push({ statusEffectId: "guard", turnsRemaining: 5, linkedSummonId: clone.id });

  combat.queuedActions = [
    { actor: { kind: "character", id: knight!.id }, source: { kind: "skill", skillId: OLD_SKILL }, targets: [goblinRef] },
    { actor: { kind: "character", id: mage!.id }, source: { kind: "skill", skillId: getClass("mage").skills[0]!.id }, targets: [goblinRef] },
  ];
  mage!.cooldownsRemaining = { "mage-fireball": 2, fireball: 1 };
  knight!.usesRemainingThisCombat = { "knight-sword-judgment": 0 };

  for (const snapshot of [combat.roundStartSnapshot!, ...combat.log.flatMap((e) => (e.snapshot ? [e.snapshot] : []))]) {
    for (const unit of snapshot) unit.activeStatusEffects = [...(unit.activeStatusEffects ?? []), { statusEffectId: OLD_STATUS, turnsRemaining: 2 }];
  }
  const sessions = combat.log.flatMap((e) => (e.session ? [e.session as Partial<LogSession>] : []));
  expect(sessions.length).toBeGreaterThan(0);
  for (const session of sessions) {
    delete session.summonIds;
    delete session.lostTurnIds;
    delete session.buffLostIds;
    delete session.tickDamageIds;
    delete session.lifestealIds;
  }
  return { save, goblinRef };
}

describe("a mid-fight save written before ids were renamed", () => {
  test("loads with every old id gone, and the summon of a removed archetype gone with its refs and linked buff", () => {
    try {
      const { save } = oldMidFightSave();
      const thrower = save.summons![1]!;
      const game = gameFromSave(save, "slot1");
      const combat = game.state.combat!;
      const [knight, mage] = game.state.party;

      expect(game.ctx.summons.map((s) => s.id)).toEqual([thrower.id]);
      expect(game.ctx.summons[0]!.activeStatusEffects).toEqual([]);
      expect(game.ctx.summons[0]!.defense).toBe(5);
      const summonRefs = [...combat.combatants.map((c) => c.ref), ...combat.turnQueue].filter((r) => r.kind === "summon").map((r) => r.id);
      expect(new Set(summonRefs)).toEqual(new Set([thrower.id]));
      expect(knight!.activeStatusEffects.some((s) => s.linkedSummonId !== undefined)).toBe(false);

      expect(combat.queuedActions.map((a) => a.actor.id)).toEqual([mage!.id]);
      expect(mage!.cooldownsRemaining).toEqual({ fireball: 1 });
      expect(knight!.usesRemainingThisCombat).toEqual({});

      const snapshots = [combat.roundStartSnapshot!, ...combat.log.flatMap((e) => (e.snapshot ? [e.snapshot] : []))];
      expect(snapshots.flat().flatMap((u) => u.activeStatusEffects ?? []).some((s) => s.statusEffectId === "mage-shred")).toBe(false);
      for (const entry of combat.log) {
        if (!entry.session) continue;
        for (const list of [entry.session.summonIds, entry.session.lostTurnIds, entry.session.buffLostIds, entry.session.tickDamageIds, entry.session.lifestealIds]) {
          expect(list).toEqual(expect.any(Array));
        }
      }
    } finally {
      SLOT_IDS.forEach(deleteSlot);
    }
  });

  test("renders, asks the character whose action was dropped for a new one, and resolves the next round", async () => {
    try {
      const { save, goblinRef } = oldMidFightSave();
      const game = gameFromSave(save, "slot1");
      const { renderer, renderOnce, captureCharFrame } = await createTestRenderer({ width: 130, height: 62 });
      const app = new App(renderer, game, { autoReveal: false });
      await renderOnce();
      for (let guard = 0; app.debugRevealActive && guard < 500; guard++) {
        app.tickReveal();
        await renderOnce();
      }
      expect(captureCharFrame()).toContain(game.state.party[0]!.name);
      const ui = app.debugUiState;
      expect(ui.kind === "pickAction" && ui.actorRef.id).toBe(game.state.party[0]!.id);

      for (const ref of game.livingCharactersNeedingAction()) {
        if (game.state.combat!.queuedActions.some((a) => a.actor.id === ref.id)) continue;
        const { skillId, targets } = pickAnyAction(game.ctx, game.state.combat!, ref);
        expect(game.queue(ref, skillId, targets.length > 0 ? targets : [goblinRef])).toBeNull();
      }
      expect(() => game.resolve()).not.toThrow();
      expect(game.state.combat!.roundNumber).toBe(3);
      renderer.destroy();
    } finally {
      SLOT_IDS.forEach(deleteSlot);
    }
  });
});

describe("a mid-fight save written before accuracy existed", () => {
  test("loads with accuracy worked out, stays on offer and resolves the next round", () => {
    try {
      const { save, goblinRef } = oldMidFightSave();
      for (const character of save.state.party) delete (character as Partial<typeof character>).accuracy;
      save.state.satiety = 0;
      writeFileSync(join(SAVE_DIR, "slot1.json"), JSON.stringify(save));

      expect(listSlots().find((slot) => slot.id === "slot1")!.meta).not.toBeNull();
      const game = gameFromSave(loadSave("slot1"), "slot1");
      for (const c of game.state.party) {
        expect(c.accuracy).toBe(characterStatBreakdown(c, game.state.satiety, game.state.boon).accuracy.total);
        expect(c.accuracy).not.toBe(getClass(c.classId).baseAccuracy);
      }
      for (const ref of game.livingCharactersNeedingAction()) {
        if (game.state.combat!.queuedActions.some((a) => a.actor.id === ref.id)) continue;
        const { skillId, targets } = pickAnyAction(game.ctx, game.state.combat!, ref);
        expect(game.queue(ref, skillId, targets.length > 0 ? targets : [goblinRef])).toBeNull();
      }
      expect(() => game.resolve()).not.toThrow();
    } finally {
      SLOT_IDS.forEach(deleteSlot);
    }
  });
});

describe("a save written before Faith existed", () => {
  test("migration gives a 1.2.1 save full faith", () => {
    const game = new Game(7, PARTY);
    game.currentSaveSlot = "slot1";
    saveRun(game);
    const save = loadSave("slot1");
    save.meta.saveVersion = "1.2.1";
    delete (save.state as Partial<typeof save.state>).faith;
    writeFileSync(join(SAVE_DIR, "slot1.json"), JSON.stringify(save));

    expect(gameFromSave(loadSave("slot1"), "slot1").state.faith).toBe(100);
    deleteSlot("slot1");
  });
});
