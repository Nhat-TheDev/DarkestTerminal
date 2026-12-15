import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { BACKDROPS } from "../src/data/backdrops";
import { BATTLEFIELD_CONTENT_WIDTH, DIVIDER_WIDTH, ICON_BAND_ROWS, SLOT_WIDTH, battlefieldSlotGap } from "../src/ui/layout";
import { compositeSpriteRow, MAX_BOSS_HEIGHT, spriteForClass, spriteForMonster, type Sprite } from "../src/ui/sprites";
import { previewScene } from "../tools/game-editor/backdropPreview";
import { nestedBalanceError } from "../tools/game-editor/balanceCheck";
import { BALANCE } from "../src/data/balanceConfig";

const editor = readFileSync(new URL("../tools/game-editor/index.html", import.meta.url), "utf8");
const saveStart = editor.indexOf("  async function saveHandler() {");
const saveEnd = editor.indexOf('\n  categoryEl.addEventListener("change"', saveStart);
const saveSource = editor.slice(saveStart, saveEnd);

test("saving a balance form does not rerender over edits made during the request", async () => {
  const start = editor.indexOf("function wireSaveButton(");
  const end = editor.indexOf("/** Generic edit card", start);
  let handler!: () => Promise<void>, resolve!: () => void;
  let value = 1, rerenders = 0;
  const pending = new Promise<void>((done) => { resolve = done; });
  const status = { textContent: "", className: "" };
  const context = { apiPost: async () => pending, waitForServerRestart: async () => {} };
  const wire = runInNewContext(editor.slice(start, end) + "\nwireSaveButton", context) as (button: unknown, status: unknown, path: string, read: () => unknown, after: () => void) => void;
  wire({ addEventListener: (_: string, fn: typeof handler) => { handler = fn; } }, status, "/save", () => ({ value }), () => { rerenders++; });
  const saving = handler();
  value = 2;
  resolve();
  await saving;
  expect(rerenders).toBe(0);
  expect(status.textContent).toContain("newer edits");
});

test("rebalance form sends the value it loaded as its conflict baseline", async () => {
  const start = editor.indexOf("function wireSaveButton(");
  const end = editor.indexOf("/** Generic edit card", start);
  let handler!: () => Promise<void>, initialize!: () => void, value = 1, sent: any;
  const context = { setTimeout: (fn: () => void) => { initialize = fn; }, apiPost: async (_path: string, body: unknown) => { sent = body; }, waitForServerRestart: async () => {} };
  const wire = runInNewContext(editor.slice(start, end) + "\nwireSaveButton", context);
  wire({ addEventListener: (_: string, fn: typeof handler) => { handler = fn; } }, { textContent: "", className: "" }, "/api/edit/balance", () => ({ party: { startingCoins: value } }));
  initialize();
  value = 2;
  await handler();
  expect(sent.original).toEqual({ party: { startingCoins: 1 } });
  expect(sent.party.startingCoins).toBe(2);
});

test("monster EXP editor uses the JSON base reward for an elite", () => {
  const start = editor.indexOf("function buildMonsterExpEditCard(");
  const end = editor.indexOf("\nfunction buildMonsterActionWeightsEditCard", start);
  let value: unknown;
  const node = { appendChild() {} };
  const context = { META: { monsters: [{ id: "fixture", expReward: 12 }] },
    el: () => node, editField: (_id: string, _label: string, v: unknown) => { value = v; return node; }, wireSaveButton() {} };
  runInNewContext(editor.slice(start, end) + '\nbuildMonsterExpEditCard("fixture", { final: { expReward: 36 } })', context);
  expect(value).toBe(12);
});

test("Data Editor preserves edits made while an existing entry is saving", async () => {
  const start = editor.indexOf('  saveBtn.addEventListener("click", async () => {', editor.indexOf('const FORM_RENDERERS'));
  const end = editor.indexOf("  let deleteArmed", start);
  let handler!: () => Promise<void>, release!: () => void, shown = 0;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const entry = { id: "fixture", name: "Before", description: "Text" };
  let name = "Submitted";
  const context = {
    saveBtn: { addEventListener: (_: string, fn: typeof handler) => { handler = fn; } },
    currentForm: { collect: () => ({ ...entry, name }) }, currentEntry: entry,
    typeEl: { value: "item" }, listEl: { value: "" }, entries: [entry],
    setDataStatus() {}, showForm() { shown++; }, loadList: async () => {}, loadReferenceData: async () => {},
    waitForServerRestart: async () => {}, fetch: async () => { await pending; return { ok: true, json: async () => ({ ok: true }) }; },
  };
  runInNewContext(editor.slice(start, end), context);
  const saving = handler();
  name = "Newer draft";
  release();
  await saving;
  expect(shown).toBe(0);
  expect(name).toBe("Newer draft");
});

test.each([false, true])("Data Editor refreshes disk changes while preserving draft=%s", async (dirty) => {
  const start = editor.indexOf("  async function refreshDataEditor(");
  expect(start).toBeGreaterThan(-1);
  const end = editor.indexOf("\n  typeEl.addEventListener", start);
  const original = { id: "fixture", name: "Original" }, latest = { id: "fixture", name: "Latest" };
  let shown: unknown;
  const context = { currentEntry: original, currentForm: { collect: () => ({ ...original, name: dirty ? "Draft" : "Original" }) },
    formBaseline: JSON.stringify(original), dataRefreshing: false, typeEl: { value: "item" }, listEl: { value: "fixture" }, entries: [original],
    api: async () => [latest], renderList() {}, showForm: (entry: unknown) => { shown = entry; } };
  await runInNewContext(editor.slice(start, end) + "\nrefreshDataEditor()", context);
  expect(context.entries).toEqual([latest]);
  expect(shown).toEqual(dirty ? undefined : latest);
});

test.each([false, true])("Sprite Editor refreshes disk changes while preserving draft=%s", async (dirty) => {
  const start = editor.indexOf("  async function refreshSpriteEditor(");
  expect(start).toBeGreaterThan(-1);
  const end = editor.indexOf("\n  function currentSection()", start);
  const old = { rows: ["A"], palette: { A: "#ffffff" } }, latest = { rows: ["A"], palette: { A: "#000000" } };
  const data = { classes: { hero: old } }, disk = { classes: { hero: latest } };
  let loaded: unknown;
  const context = { spritesData: data, spriteRefreshing: false, category: "classes", existingIdEl: { value: "hero" }, idInputEl: { value: "hero" },
    grid: [["A"]], palette: { A: dirty ? "#ff0000" : "#ffffff" }, api: async () => disk,
    currentSection: () => context.spritesData.classes, populateExistingIds() {}, loadSpriteIntoEditor: (sprite: unknown) => { loaded = sprite; } };
  await runInNewContext(editor.slice(start, end) + "\nrefreshSpriteEditor()", context);
  expect(loaded).toEqual(dirty ? undefined : latest);
  expect(context.spritesData).toEqual(dirty ? data : disk);
});

test("Backdrop refresh updates clean rooms but preserves an unsaved backdrop", async () => {
  const start = editor.indexOf("  async function refreshBackdropData(");
  expect(start).toBeGreaterThan(-1);
  const end = editor.indexOf("\n  bd(\"bdRooms\")", start);
  const baseBackdrop = { pixel: 0 }, draft = { pixel: 1 }, baseRooms = { room: "Old" }, newRooms = { room: "New" };
  const context = { backdrops: draft, roomNames: baseRooms, savedBackdrops: baseBackdrop, savedRoomNames: baseRooms, backdropRefreshing: false, structuredClone,
    api: async (url: string) => url === "/api/backdrops" ? { pixel: 2 } : newRooms,
    renderRooms() {}, renderScene() {}, schedulePreview() {} };
  await runInNewContext(editor.slice(start, end) + "\nrefreshBackdropData()", context);
  expect(context.backdrops).toBe(draft);
  expect(context.roomNames).toBe(newRooms);
});

test.each(["during", "after"])("sprite cache retains the submitted palette when colors change %s saving", async (when) => {
  expect(saveStart).toBeGreaterThan(-1);
  expect(saveEnd).toBeGreaterThan(saveStart);
  const palette: Record<string, string> = { A: "#ffff00", B: "#79502d" };
  const section: Record<string, Sprite> = { full: { rows: ["AB"], palette: { ...palette } } };
  const requests: Sprite[] = [];
  const statuses: string[] = [];
  const saving = runInNewContext(`${saveSource}\nsaveHandler()`, {
    grid: [["A", "B"]], palette, category: "torch",
    idInputEl: { value: "full" }, existingIdEl: { value: "full" },
    currentSection: () => section,
    populateExistingIds: () => {},
    setStatus: (message: string) => statuses.push(message),
    fetch: async (_url: string, options: { body: string }) => {
      requests.push(JSON.parse(options.body).sprite);
      return { json: async () => ({ ok: true }) };
    },
  }) as Promise<void>;
  if (when === "after") await saving;
  palette.A = "#ff0000";
  delete palette.B;
  await saving;
  expect(requests).toHaveLength(1);
  expect(section.full).toEqual(requests[0]);
  expect(section.full!.palette).not.toBe(palette);
  expect(section.full!.palette).toEqual({ A: "#ffff00", B: "#79502d" });
  expect(statuses).toEqual(['Saved "full" to data/sprites.json']);
});

test.each(["category", "sprite"])("saving preserves the original cache and selection after switching %s", async (change) => {
  const sections: Record<string, Record<string, Sprite>> = {
    torch: { full: { rows: ["A"], palette: { A: "#79502d" } } },
    temple: { shrine: { rows: ["B"], palette: { B: "#ffffff" } } },
  };
  const templeBefore = structuredClone(sections.temple);
  const requests: { category: string; id: string; sprite: Sprite }[] = [];
  let populated = 0;
  const editorState = {
    grid: [["A"]], palette: { A: "#ffff00" }, category: "torch",
    idInputEl: { value: "full" }, existingIdEl: { value: "full" },
    currentSection: (): Record<string, Sprite> => sections[editorState.category]!,
    populateExistingIds: () => { populated++; },
    setStatus: () => {},
    fetch: async (_url: string, options: { body: string }) => {
      requests.push(JSON.parse(options.body));
      return { json: async () => ({ ok: true }) };
    },
  };
  const saving = runInNewContext(`${saveSource}\nsaveHandler()`, editorState) as Promise<void>;
  editorState.category = change === "category" ? "temple" : "torch";
  editorState.idInputEl.value = change === "category" ? "shrine" : "embers";
  editorState.existingIdEl.value = editorState.idInputEl.value;
  const selection = editorState.idInputEl.value;
  await saving;
  expect(requests).toHaveLength(1);
  expect(requests[0]!.category).toBe("torch");
  expect(requests[0]!.id).toBe("full");
  expect(sections.torch!.full).toEqual(requests[0]!.sprite);
  expect(sections.temple).toEqual(templeBefore);
  expect(editorState.idInputEl.value).toBe(selection);
  expect(editorState.existingIdEl.value).toBe(selection);
  expect(populated).toBe(0);
});

test("a full backdrop preview keeps every enemy pixel at its in-game position", () => {
  const party = ["knight", "plague-doctor", "viking", "paladin"];
  const monsters = Array.from({ length: 3 }, () => ({ id: "vampire-lord", tier: "elite" as const }));
  const height = ICON_BAND_ROWS + MAX_BOSS_HEIGHT;
  const partySprites = party.map(spriteForClass);
  const monsterSprites = monsters.map((m) => spriteForMonster(m.id, m.tier));
  const gap = battlefieldSlotGap(partySprites, monsterSprites);
  const partyRow = compositeSpriteRow(partySprites, SLOT_WIDTH, height, gap);
  const enemyRows = compositeSpriteRow(monsterSprites, SLOT_WIDTH, height, gap);
  const enemyLeft = partyRow[0]!.reduce((width, chunk) => width + chunk.text.length, 0) + DIVIDER_WIDTH;
  const grid = previewScene(BACKDROPS, Object.keys(BACKDROPS.scenes)[0]!, { dimmed: false, shadow: false, party, monsters });
  for (const row of grid) expect(row).toHaveLength(BATTLEFIELD_CONTENT_WIDTH);
  let pixels = 0;
  for (const [y, row] of enemyRows.entries()) {
    let x = enemyLeft;
    for (const chunk of row) {
      if (chunk.bg) {
        const color = "#" + chunk.bg.toInts().slice(0, 3).map((value) => value.toString(16).padStart(2, "0")).join("");
        for (let i = 0; i < chunk.text.length; i++) {
          expect(grid[y]?.[x + i]?.bg).toBe(color);
          pixels++;
        }
      }
      x += chunk.text.length;
    }
  }
  expect(pixels).toBeGreaterThan(0);
});

test("the editor refuses nested balance edits the game would reject at startup", () => {
  const balance = JSON.parse(readFileSync(new URL("../data/balance-config.json", import.meta.url), "utf8")) as Record<string, Record<string, Record<string, Record<string, number>>>>;
  const live = JSON.stringify(BALANCE);
  expect(nestedBalanceError(balance)).toBeNull();
  for (const [stat, size, value] of [["faith", "small", 0], ["faith", "large", 2], ["fear", "large", 1]] as const) {
    const patched = structuredClone(balance);
    patched.reflection!.effectSizes![stat]![size] = value;
    expect(nestedBalanceError(patched), `${stat}.${size} = ${value}`).not.toBeNull();
  }
  expect(JSON.stringify(BALANCE)).toBe(live);
});
