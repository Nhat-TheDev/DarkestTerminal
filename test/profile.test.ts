import { describe, test, expect } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ABILITIES, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { BALANCE } from "../src/data/balanceConfig";
import { copiesHeld, emptyMemory } from "../src/engine/memory";
import { beginRun, loadProfile, saveProfile, addRetiredCharacter, markRetiredCharacterEventShown, profileFilename, corruptProfileFilename } from "../src/engine/profile";

const SLOT = "slot1";

function writeProfile(data: object) {
  writeFileSync(join(process.env.DARKEST_TERMINAL_SAVE_DIR!, profileFilename(SLOT)), JSON.stringify({ version: 1, ...data }));
}

function resetProfile() {
  const path = join(process.env.DARKEST_TERMINAL_SAVE_DIR!, profileFilename(SLOT));
  if (existsSync(path)) rmSync(path);
}

describe("profile.ts — Part F.2's cross-run persistence layer", () => {
  test("loadProfile returns an empty profile when no file exists yet", () => {
    resetProfile();
    const profile = loadProfile(SLOT);
    expect(profile.retiredCharacters).toEqual([]);
    expect(profile.shownRetiredCharacterEvent).toBe(false);
  });

  test("addRetiredCharacter persists across separate loadProfile calls", () => {
    resetProfile();
    addRetiredCharacter(SLOT, "knight");
    expect(loadProfile(SLOT).retiredCharacters).toEqual([{ classId: "knight" }]);
  });

  test("addRetiredCharacter appends, never overwrites — multiple retirements accumulate in order", () => {
    resetProfile();
    addRetiredCharacter(SLOT, "knight");
    addRetiredCharacter(SLOT, "rogue");
    addRetiredCharacter(SLOT, "mage");
    expect(loadProfile(SLOT).retiredCharacters).toEqual([{ classId: "knight" }, { classId: "rogue" }, { classId: "mage" }]);
  });

  test("markRetiredCharacterEventShown persists independently of retiredCharacters", () => {
    resetProfile();
    addRetiredCharacter(SLOT, "viking");
    markRetiredCharacterEventShown(SLOT);
    const profile = loadProfile(SLOT);
    expect(profile.shownRetiredCharacterEvent).toBe(true);
    expect(profile.retiredCharacters).toEqual([{ classId: "viking" }]);
  });

  test("a retired Vanguard from before 1.2.0 loads as a Knight", () => {
    resetProfile();
    const path = join(process.env.DARKEST_TERMINAL_SAVE_DIR!, profileFilename(SLOT));
    writeFileSync(path, JSON.stringify({ version: 1, unlockedAbilityIds: [], retiredCharacters: [{ classId: "vanguard" }, { classId: "mage" }], shownRetiredCharacterEvent: false }));
    expect(loadProfile(SLOT).retiredCharacters).toEqual([{ classId: "knight" }, { classId: "mage" }]);
  });

  test("a corrupt profile file is treated as empty rather than throwing", () => {
    resetProfile();
    const path = join(process.env.DARKEST_TERMINAL_SAVE_DIR!, profileFilename(SLOT));
    writeFileSync(path, "{ not valid json");
    expect(() => loadProfile(SLOT)).not.toThrow();
    expect(loadProfile(SLOT).retiredCharacters).toEqual([]);
  });

  test("a corrupt profile file is set aside, so the next write does not destroy it", () => {
    resetProfile();
    const dir = process.env.DARKEST_TERMINAL_SAVE_DIR!;
    writeFileSync(join(dir, profileFilename(SLOT)), "{ not valid json");
    addRetiredCharacter(SLOT, "knight");
    expect(readFileSync(join(dir, corruptProfileFilename(SLOT)), "utf8")).toBe("{ not valid json");
    expect(loadProfile(SLOT).retiredCharacters).toEqual([{ classId: "knight" }]);
  });

  test("a profile write leaves no temp file behind", () => {
    resetProfile();
    addRetiredCharacter(SLOT, "knight");
    expect(readdirSync(process.env.DARKEST_TERMINAL_SAVE_DIR!).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});

describe("profile.ts — ability Memory", () => {
  test("an old profile's unlocks become +0 copies", () => {
    resetProfile();
    writeProfile({ unlockedAbilityIds: ["bloodletting"] });
    expect(loadProfile(SLOT).memory).toEqual({ held: { bloodletting: { level: 0, spares: 0 } }, stardust: 0, waitingId: null, lastPaid: null, paidChests: null, startersChosen: false });
  });

  test("a stored memory round-trips, and the old unlock list no longer counts beside it", () => {
    resetProfile();
    const memory = { held: { thornhide: { level: 2, spares: 1 } }, stardust: 7, waitingId: "bloodletting", lastPaid: { runId: "run-1", depth: 4 }, paidChests: { runId: "run-1", rooms: ["4:r2"] }, startersChosen: true };
    writeProfile({ unlockedAbilityIds: ["predators-edge"], memory });
    expect(loadProfile(SLOT).memory).toEqual(memory);
    saveProfile(SLOT, loadProfile(SLOT));
    expect(loadProfile(SLOT).memory).toEqual(memory);
  });

  test("a profile without paid chests loads as null, and a malformed record too", () => {
    for (const paidChests of [undefined, null, "x", { runId: 4, rooms: [] }, { runId: "run-1" }, { runId: "run-1", rooms: [4] }]) {
      resetProfile();
      writeProfile({ memory: { held: {}, paidChests } });
      expect(loadProfile(SLOT).memory.paidChests).toBeNull();
    }
  });

  test("a damaged memory is repaired", () => {
    resetProfile();
    writeProfile({
      memory: {
        held: { bloodletting: { level: MAX_ABILITY_LEVEL + 4, spares: -2 }, thornhide: { level: -1, spares: 1.5 }, "no-such-ability": { level: 1, spares: 1 } },
        stardust: "x",
        waitingId: "no-such-ability",
        lastPaid: { runId: 4, depth: "x" },
        startersChosen: "yes",
      },
    });
    expect(loadProfile(SLOT).memory).toEqual({
      held: { bloodletting: { level: MAX_ABILITY_LEVEL, spares: 0 }, thornhide: { level: 0, spares: 0 } },
      stardust: 0,
      waitingId: null,
      lastPaid: null,
      paidChests: null,
      startersChosen: false,
    });
  });
});

describe("beginRun: the run's picks and Memory", () => {
  const commons = ABILITIES.filter((a) => a.rarity === "common").map((a) => a.id);
  const picks = commons.slice(0, BALANCE.party.size);
  const main = { level: 0, spares: 0 };

  test("run 1 stores the four picks", () => {
    resetProfile();
    beginRun(SLOT, picks);
    const { memory, runCount } = loadProfile(SLOT);
    expect(memory.held).toEqual(Object.fromEntries(picks.map((id) => [id, main])));
    expect(copiesHeld(memory)).toBe(BALANCE.party.size);
    expect(memory.startersChosen).toBe(true);
    expect(runCount).toBe(1);
  });

  test("a later run stores no pick", () => {
    resetProfile();
    const memory = { ...emptyMemory(), startersChosen: true };
    saveProfile(SLOT, { ...loadProfile(SLOT), memory, runCount: 1 });
    beginRun(SLOT, [picks[0]!, null]);
    expect(loadProfile(SLOT).memory).toEqual(memory);
    expect(loadProfile(SLOT).runCount).toBe(2);
  });

  test("an old slot keeps what it holds, gains no spare, and may go over capacity", () => {
    resetProfile();
    const [held, ...fresh] = picks;
    const upgraded = { level: 2, spares: BALANCE.abilities.capacity };
    saveProfile(SLOT, { ...loadProfile(SLOT), memory: { ...emptyMemory(), held: { [held!]: upgraded } } });
    beginRun(SLOT, picks);
    expect(loadProfile(SLOT).memory.held).toEqual({ [held!]: upgraded, ...Object.fromEntries(fresh.map((id) => [id, main])) });
  });
});
