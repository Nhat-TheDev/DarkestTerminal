import { describe, test, expect } from "bun:test";
import { Game } from "../src/engine/game";
import { isSaveStateValid } from "../src/engine/save";
import { applyDump, setAbilityLevels } from "../tools/dev-save-dump/applyDump";
import { ABILITIES, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { loadProfile, saveProfile } from "../src/engine/profile";
import { recomputeAllPartyStats } from "../src/engine/party";
import { clearSlot, gameFromSave, loadSave, writeDevDumpSave } from "../src/engine/save";
import { BALANCE } from "../src/data/balanceConfig";
import { ENDING_CHECKPOINT_FLOOR_DEPTH, FOUNDER_FLOOR_DEPTH } from "../src/data/endings";

const PARTY = ["knight", "mage", "rogue", "acolyte"];

describe("dev-save-dump applyDump", () => {
  test("refuses to force a scripted event into a room", () => {
    const game = new Game(4, PARTY);
    expect(() => applyDump(game, { level: 1, floorDepth: 1, roomArg: "entry", forceEventId: "the-gatekeeper" })).toThrow("scripted");
  });

  test("sets the requested level, refilling hp/mp to the new max", () => {
    const game = new Game(1, PARTY);
    applyDump(game, { level: 50, floorDepth: 50, roomArg: "entry" });
    for (const c of game.state.party) {
      expect(c.level).toBe(50);
      expect(c.hp).toBe(c.maxHp);
      expect(c.mp).toBe(c.maxMp);
    }
  });

  test("an ability level goes to the hero and to the slot's Memory, so it survives loading", () => {
    const slot = "slot2";
    clearSlot(slot);
    const ids = ABILITIES.slice(0, 2).map((a) => a.id);
    const game = new Game(5, PARTY, undefined, ids);
    setAbilityLevels(game, slot, [MAX_ABILITY_LEVEL, null]);
    writeDevDumpSave(game, slot);
    expect(Object.keys(loadProfile(slot).memory.held)).toEqual([ids[0]!]);
    const loaded = gameFromSave(loadSave(slot), slot);
    expect(loaded.state.party[0]!.equippedAbilityLevel).toBe(MAX_ABILITY_LEVEL);
    expect(loaded.memory.held[ids[0]!]).toEqual({ level: MAX_ABILITY_LEVEL, spares: 0 });
    clearSlot(slot);
  });

  test("a level left to Memory takes the slot's level without writing to it, and +0 for an ability it does not hold", () => {
    const slot = "slot2";
    clearSlot(slot);
    const held = ABILITIES.find((a) => a.effects.some((e) => e.kind === "statBoost" && e.stat === "maxHp"))!.id;
    const unheld = ABILITIES.find((a) => a.id !== held)!.id;
    const profile = loadProfile(slot);
    profile.memory.held[held] = { level: MAX_ABILITY_LEVEL, spares: 1 };
    saveProfile(slot, profile);
    const game = new Game(5, PARTY, undefined, [held, unheld]);

    setAbilityLevels(game, slot, [null, null]);
    // As the server does before writing: a full heal at the final stats.
    recomputeAllPartyStats(game.state);
    for (const c of game.state.party) c.hp = c.maxHp;
    writeDevDumpSave(game, slot);
    expect(loadProfile(slot).memory.held).toEqual(profile.memory.held);
    const loaded = gameFromSave(loadSave(slot), slot);

    const [first, second] = loaded.state.party;
    expect(first!.equippedAbilityLevel).toBe(MAX_ABILITY_LEVEL);
    expect(first!.hp).toBe(first!.maxHp);
    expect(second!.equippedAbilityLevel).toBe(0);
    expect(loaded.memory.held).toEqual({ ...profile.memory.held, [unheld]: { level: 0, spares: 0 } });
    clearSlot(slot);
  });

  test("jumps straight to the requested floor depth", () => {
    const game = new Game(2, PARTY);
    applyDump(game, { level: 1, floorDepth: 77, roomArg: "entry" });
    expect(game.state.floor.depth).toBe(77);
  });

  test("a temple dump discards the previous floor's artifact runtime and remains saveable", () => {
    const game = new Game(14, PARTY);
    game.state.artifactRuntime = { floorDepth: 1, rooms: {} };
    applyDump(game, { level: 5, floorDepth: 5, roomArg: "temple" });
    expect(game.state.artifactRuntime).toBeUndefined();
    expect(isSaveStateValid(game.state)).toBe(true);
  });

  // Regression: the constructor's entry-room ambush check runs against floor 1 before applyDump swaps the floor; that stale combat must not survive.
  test("landing in a non-combat room leaves no stale combat state from the original floor-1 entry", () => {
    const game = new Game(3, PARTY);
    const room = applyDump(game, { level: 10, floorDepth: 20, roomArg: "rest" });
    expect(room.type).toBe("rest");
    expect(game.state.combat).toBeNull();
  });

  test("landing in an uncleared combat/boss room with living monsters starts a fresh, consistent combat", () => {
    const game = new Game(4, PARTY);
    const room = applyDump(game, { level: 10, floorDepth: 20, roomArg: "boss" });
    expect(room.type).toBe("boss");
    expect(game.state.combat).not.toBeNull();
    expect(game.state.combat!.roomId).toBe(room.id);
    const monsterIds = new Set(game.ctx.monsters.map((m) => m.id));
    for (const combatant of game.state.combat!.combatants) {
      if (combatant.ref.kind === "monster") expect(monsterIds.has(combatant.ref.id)).toBe(true);
    }
  });

  test("the walked route is the new floor's entry followed by the dumped room, or just the entry", () => {
    const game = new Game(11, PARTY);
    const room = applyDump(game, { level: 10, floorDepth: 20, roomArg: "rest" });
    expect(game.state.roomPath).toEqual([game.state.floor.entryRoomId, room.id]);
    const atEntry = new Game(12, PARTY);
    applyDump(atEntry, { level: 10, floorDepth: 20, roomArg: "entry" });
    expect(atEntry.state.roomPath).toEqual([atEntry.state.floor.entryRoomId]);
  });

  test("out-of-range level/floor are clamped instead of producing an invalid state", () => {
    const game = new Game(5, PARTY);
    applyDump(game, { level: 999, floorDepth: -5, roomArg: "entry" });
    expect(game.state.party[0]!.level).toBe(100);
    expect(game.state.floor.depth).toBeGreaterThanOrEqual(1);
  });

  test("landing in a rest room arms Camp Reflection the same way a real arrival there would", () => {
    const game = new Game(6, PARTY);
    game.state.loreExposureCount = BALANCE.survival.campReflectionTier1Threshold;
    const room = applyDump(game, { level: 10, floorDepth: 20, roomArg: "rest" });
    expect(room.type).toBe("rest");
    expect(game.state.pendingCampReflectionTier).toBe(1);
  });

  test("landing in an event room resolves a real event and drains satiety, instead of doing nothing", () => {
    const game = new Game(7, PARTY);
    const satietyBefore = game.state.satiety;
    const room = applyDump(game, { level: 10, floorDepth: 20, roomArg: "event", forceEventId: "merchant" });
    expect(room.type).toBe("event");
    expect(room.rolledEventId).toBe("merchant");
    expect(game.state.activeEvent?.eventId).toBe("merchant");
    expect(game.state.satiety).toBeLessThan(satietyBefore);
  });

  test("landing on the ending-checkpoint floor resolves the requested room normally — the checkpoint only fires after that floor's own boss is defeated, not on arrival", () => {
    const game = new Game(8, PARTY);
    const room = applyDump(game, { level: 50, floorDepth: ENDING_CHECKPOINT_FLOOR_DEPTH, roomArg: "boss" });
    expect(game.state.pendingEndingCheckpoint).toBe(false);
    expect(room.type).toBe("boss");
    expect(game.state.combat).not.toBeNull();
  });

  test("reaching the founder floor after continuing past the checkpoint arms the founder dialogue", () => {
    const game = new Game(9, PARTY);
    game.state.continuedPastCheckpoint = true;
    applyDump(game, { level: 100, floorDepth: FOUNDER_FLOOR_DEPTH, roomArg: "boss" });
    expect(game.state.pendingFounderDialogue).toBe(true);
    expect(game.state.combat).toBeNull();
  });

  test("reaching the founder floor without having continued past the checkpoint resolves the room normally", () => {
    const game = new Game(10, PARTY);
    const room = applyDump(game, { level: 100, floorDepth: FOUNDER_FLOOR_DEPTH, roomArg: "boss" });
    expect(game.state.pendingFounderDialogue).toBe(false);
    expect(room.type).toBe("boss");
    expect(game.state.combat).not.toBeNull();
  });

  test("landing in a temple puts the party in an uncleared temple entry, even when the floor rolled none", () => {
    const game = new Game(13, PARTY);
    const room = applyDump(game, { level: 10, floorDepth: 20, roomArg: "temple" });
    expect(room.type).toBe("temple");
    expect(room.cleared).toBe(false);
    expect(game.state.floor.entryRoomId).toBe(room.id);
    expect(game.state.currentRoomId).toBe(room.id);
    expect(game.state.roomPath).toEqual([room.id]);
    expect(game.state.combat).toBeNull();
  });

  test("a requested Faith is set, clamped to 0-100; without one Faith stays as it was", () => {
    const set = (faith?: number) => {
      const game = new Game(14, PARTY);
      applyDump(game, { level: 10, floorDepth: 20, roomArg: "entry", faith });
      return game.state.faith;
    };
    expect(set(35)).toBe(35);
    expect(set(250)).toBe(100);
    expect(set(-4)).toBe(0);
    expect(set()).toBe(BALANCE.faith.initial);
  });

  test("a temple at a given Faith: the dump keeps the configured temple chance", () => {
    const before = BALANCE.temple.chance;
    const game = new Game(15, PARTY);
    const room = applyDump(game, { level: 10, floorDepth: 20, roomArg: "temple", faith: 35 });
    expect(room.type).toBe("temple");
    expect(game.state.faith).toBe(35);
    expect(BALANCE.temple.chance).toBe(before);
  });
});
