import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { ARTIFACTS, formatArtifactEffect, getArtifact, getArtifactAtGrade } from "../src/data/artifacts";
import { BALANCE } from "../src/data/balanceConfig";
import { getRoom } from "../src/engine/dungeon";
import { Game } from "../src/engine/game";
import { emptyMemory } from "../src/engine/memory";
import { clearSlot, gameFromSave, loadSave, saveRun } from "../src/engine/save";
import type { Id } from "../src/types";
import { App } from "../src/ui/app";
import { wrapText } from "../src/ui/layout";
import { PAGE_SIZE } from "../src/ui/pagination";
import { MEMORY_LIST_WIDTH } from "../src/ui/screens/memory";
import { renderMain } from "../src/ui/screens/restStop";
import { artifactFixtures } from "./helpers";

const SLOTS = BALANCE.party.maxEquippedArtifacts;
const PLAIN = ARTIFACTS.filter((a) => !a.isCursed);
const CURSED = ARTIFACTS.filter((a) => a.isCursed);
const ids = (count: number, from = 0) => PLAIN.slice(from, from + count).map((a) => a.id);

/** A run standing at the rest stop, each hero wearing the Artifacts listed for them. */
function atStop(worn: Id[][] = [], slot?: string): Game {
  const game = new Game(1, ["knight", "mage", "rogue", "acolyte"], undefined, undefined, false, slot);
  const { state } = game;
  state.combat = null;
  getRoom(state.floor, state.currentRoomId).type = "boss";
  state.party.forEach((hero, i) => (hero.equippedArtifacts = artifactFixtures(...(worn[i] ?? []))));
  game.memory = { ...emptyMemory(), stardust: 23 };
  state.postBoss = { floorDepth: state.floor.depth, roomId: state.currentRoomId, stage: "rest", forgeEligible: false };
  return game;
}

type Press = (...keys: string[]) => Promise<string>;

async function withApp(game: Game, body: (app: App, press: Press) => Promise<void>): Promise<void> {
  const setup = await createTestRenderer({ width: 150, height: 45 });
  try {
    const app = new App(setup.renderer, game);
    await body(app, async (...keys) => {
      for (const key of keys) setup.mockInput.pressKey(key);
      await setup.renderOnce();
      return setup.captureCharFrame();
    });
  } finally {
    setup.renderer.destroy();
  }
}

const worn = (game: Game) => game.state.party.map((hero) => hero.equippedArtifacts.map((a) => a.artifactId));
const row = (i: number, id: Id, hero: string) => `  [${i}] ${getArtifact(id).name} (${getArtifact(id).rarity})   ${hero}`;
const heroRow = (i: number, game: Game, index: number) => {
  const hero = game.state.party[index]!;
  return `  [${i}] ${hero.name} (${game.className(hero.classId)})   ${hero.equippedArtifacts.length}/${SLOTS} Artifacts`;
};
const returnRow = (i: number, id: Id) => `  [${i}] ${getArtifact(id).name} (${getArtifact(id).rarity})`;
const effectLines = (id: Id) => wrapText(formatArtifactEffect(getArtifactAtGrade(id, 0)), MEMORY_LIST_WIDTH);
const listLines = (game: Game) => renderMain(game, { kind: "exchangeArtifact" }, 0).split("\n");
const instanceOf = (game: Game, hero: number, slot = 0) => game.state.party[hero]!.equippedArtifacts[slot]!.instanceId;

describe("the rest stop menu", () => {
  test("the menu opens both and Enter goes to the next floor", async () => {
    const game = atStop();
    const depth = game.state.floor.depth;
    expect(renderMain(game, { kind: "restStop" }, 0).split("\n")).toEqual([
      "Before the next floor        ✦Stardust 23",
      "",
      "  [1] Exchange Artifacts",
      "  [2] Abilities",
      "  [Enter] Go on",
    ]);
    await withApp(game, async (app, press) => {
      expect(app.debugUiState.kind).toBe("restStop");
      expect(await press()).toContain("[1-2] Choose   [Enter] Go on");
      await press("1");
      expect(app.debugUiState.kind).toBe("exchangeArtifact");
      await press("RETURN", "2");
      expect(app.debugUiState.kind).toBe("abilityStore");
      expect(await press()).toContain("[Enter] Back");
      await press("RETURN", "RETURN");
      expect(game.state.floor.depth).toBe(depth + 1);
    });
  });
});

describe("exchanging Artifacts", () => {
  test("an Artifact moves into an empty slot after choosing Nothing", async () => {
    const [given, other] = ids(2);
    const game = atStop([[given!], [other!]]);
    const [knight, mage] = game.state.party;
    expect(listLines(game)).toEqual(["Which Artifact changes hands?", row(1, given!, knight!.name), row(2, other!, mage!.name)]);
    await withApp(game, async (app, press) => {
      expect(await press("1", "1")).toContain("[1-3] Choose   [Enter] Back");
      const instanceId = instanceOf(game, 0);
      expect(app.debugUiState).toEqual({ kind: "exchangeHero", instanceId });
      expect(renderMain(game, { kind: "exchangeHero", instanceId }, 0).split("\n")).toEqual([
        `Who takes ${getArtifact(given!).name}?`,
        ...effectLines(given!),
        heroRow(1, game, 1),
        heroRow(2, game, 2),
        heroRow(3, game, 3),
      ]);
      expect(await press("1")).toContain("[1-2] Choose   [Enter] Back");
      expect(renderMain(game, { kind: "exchangeReturn", instanceId, characterId: mage!.id }, 0).split("\n")).toEqual([
        `What does ${mage!.name} give back?`,
        returnRow(1, other!),
        "  [2] Nothing",
      ]);
      await press("2");
      expect(app.debugUiState.kind).toBe("exchangeArtifact");
      expect(worn(game)).toEqual([[], [other!, given!], [], []]);
    });
  });

  test("a hero wearing nothing that can move takes it at once", async () => {
    const [given] = ids(1);
    const game = atStop([[given!], [CURSED[0]!.id]]);
    await withApp(game, async (app, press) => {
      await press("1", "1", "1");
      expect(app.debugUiState.kind).toBe("exchangeArtifact");
      expect(worn(game)).toEqual([[], [CURSED[0]!.id, given!], [], []]);
    });
  });

  test("a full hero is asked what comes back", async () => {
    const [given, ...others] = ids(SLOTS + 1);
    const game = atStop([[given!], others]);
    await withApp(game, async (app, press) => {
      const frame = await press("1", "1", "1");
      expect(app.debugUiState.kind).toBe("exchangeReturn");
      expect(frame).not.toContain("Nothing");
      await press("1");
      expect(worn(game)).toEqual([[others[0]!], [given!, ...others.slice(1)], [], []]);
    });
  });

  test("a cursed Artifact is listed and refused", async () => {
    const cursed = CURSED[0]!.id;
    const game = atStop([[cursed]]);
    expect(listLines(game)[1]).toBe(`${row(1, cursed, game.state.party[0]!.name)} ⚠ CURSED`);
    await withApp(game, async (app, press) => {
      await press("1", "1");
      expect(app.debugUiState.kind).toBe("exchangeArtifact");
      expect(app.debugRoomLog.at(-1)!.text).toBe("That Artifact is Cursed and stays where it is.");
      expect(worn(game)).toEqual([[cursed], [], [], []]);
    });
  });

  test("the return list leaves out cursed Artifacts", () => {
    const [given, plain] = ids(2);
    const game = atStop([[given!], [CURSED[0]!.id, plain!]]);
    const lines = renderMain(game, { kind: "exchangeReturn", instanceId: instanceOf(game, 0), characterId: game.state.party[1]!.id }, 0).split("\n");
    expect(lines.filter((line) => line.includes("("))).toEqual([returnRow(1, plain!)]);
  });

  test("a full hero wearing only cursed ones is refused", async () => {
    const [given] = ids(1);
    const cursed = CURSED.slice(0, SLOTS).map((a) => a.id);
    const game = atStop([[given!], cursed]);
    await withApp(game, async (app, press) => {
      await press("1", "1", "1");
      expect(app.debugUiState.kind).toBe("exchangeHero");
      expect(app.debugRoomLog.at(-1)!.text).toBe(`Every Artifact ${game.state.party[1]!.name} wears is Cursed.`);
      expect(worn(game)).toEqual([[given!], cursed, [], []]);
    });
  });

  test("the hero list leaves out the wearer and the fallen", () => {
    const [mine, theirs] = ids(2);
    const game = atStop([[mine!], [], [theirs!]]);
    const [knight, mage, rogue] = game.state.party;
    rogue!.isAlive = false;
    expect(listLines(game)).toEqual(["Which Artifact changes hands?", row(1, mine!, knight!.name)]);
    const lines = renderMain(game, { kind: "exchangeHero", instanceId: instanceOf(game, 0) }, 0).split("\n");
    expect(lines.filter((line) => line.startsWith("  ["))).toEqual([heroRow(1, game, 1), heroRow(2, game, 3)]);
    expect(mage!.isAlive).toBe(true);
  });

  test("a party wearing no Artifact is told so and can go back", async () => {
    const game = atStop();
    expect(listLines(game)).toEqual(["Which Artifact changes hands?", "No one wears an Artifact."]);
    await withApp(game, async (app, press) => {
      const frame = await press("1");
      expect(frame).toContain("[Enter] Back");
      expect(frame).not.toContain("Choose");
      await press("RETURN");
      expect(app.debugUiState.kind).toBe("restStop");
    });
  });
});

describe("getting around", () => {
  const party = () => [ids(1), ids(1, 1)];

  test("Enter goes back one screen from each", async () => {
    await withApp(atStop(party()), async (app, press) => {
      await press("1", "1", "1");
      expect(app.debugUiState.kind).toBe("exchangeReturn");
      for (const kind of ["exchangeHero", "exchangeArtifact", "restStop"] as const) {
        await press("RETURN");
        expect(app.debugUiState.kind).toBe(kind);
      }
    });
  });

  test("a reload in any of them opens the menu again", async () => {
    const slot = "slot3";
    try {
      for (const keys of [["1"], ["1", "1"], ["1", "1", "1"], ["2"]]) {
        const game = atStop(party(), slot);
        await withApp(game, async (_app, press) => {
          await press(...keys);
          saveRun(game);
        });
        await withApp(gameFromSave(loadSave(slot), slot), async (app) => {
          expect(app.debugUiState.kind, keys.join()).toBe("restStop");
        });
      }
    } finally {
      clearSlot(slot);
    }
  });

  test("twelve Artifacts page and fit", async () => {
    const longest = [...PLAIN].sort((a, b) => b.name.length - a.name.length).slice(0, 4 * SLOTS - 1).map((a) => a.id);
    const all = [...longest, CURSED[0]!.id];
    const game = atStop([0, 1, 2, 3].map((i) => all.slice(i * SLOTS, (i + 1) * SLOTS)));
    for (const hero of game.state.party) for (const instance of hero.equippedArtifacts) instance.grade = 1;
    await withApp(game, async (_app, press) => {
      const seen: string[] = [];
      const pages = Math.ceil(all.length / PAGE_SIZE);
      for (let page = 0; page < pages; page++) {
        const frame = await press(page === 0 ? "1" : "ARROW_RIGHT");
        if (pages > 1) expect(frame).toContain(`(Page ${page + 1}/${pages})`);
        if (pages > 1) expect(frame).toContain("[←/→] Page   [Enter] Back");
        seen.push(...(frame.match(/\[\d\] [^│]*?\((common|rare|unique|epic)\)   [^│]*?(?=\s*│)/g) ?? []));
      }
      expect(seen).toHaveLength(all.length);
      expect(seen.at(-1)).toEndWith("⚠ CURSED");
    });
  });

  test("every Artifact's effect fits above the heroes", async () => {
    const [first] = ids(1);
    const game = atStop([[first!]]);
    await withApp(game, async (_app, press) => {
      await press("1");
      for (const artifact of PLAIN) {
        game.state.party[0]!.equippedArtifacts = artifactFixtures(artifact.id);
        const frame = await press("1");
        expect(frame, artifact.id).toContain(effectLines(artifact.id).at(-1)!);
        expect(frame, artifact.id).toContain(heroRow(3, game, 3).trim());
        await press("RETURN");
      }
    });
  }, 60000);
});
