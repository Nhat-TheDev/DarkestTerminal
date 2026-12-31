import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { ARTIFACTS } from "../src/data/artifacts";
import { BACKDROPS } from "../src/data/backdrops";
import { BALANCE } from "../src/data/balanceConfig";
import type { AbilityEffect, ArtifactEffect, CounterId } from "../src/types";
import { MAX_ABILITY_LEVEL, validateAbilities } from "../src/data/abilities";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { isHelpfulStatusEffect } from "../src/engine/statusRoles";
import { MONSTER_ARCHETYPES } from "../src/data/monsters";
import { BATTLEFIELD_CONTENT_WIDTH, DIVIDER_WIDTH, ICON_BAND_ROWS, SLOT_WIDTH, battlefieldSlotGap } from "../src/ui/layout";
import { compositeSpriteRow, MAX_BOSS_HEIGHT, spriteForClass, spriteForMonster } from "../src/ui/sprites";
import { previewScene } from "../tools/game-editor/backdropPreview";
import { nestedBalanceError } from "../tools/game-editor/balanceCheck";
const editor = readFileSync(new URL("../tools/game-editor/index.html", import.meta.url), "utf8");

test("the Artifact editor round-trips equipment fields including survival, summon, and skill-cost rules", () => {
  const start = editor.indexOf("  function renderArtifactForm(");
  const end = editor.indexOf("  function renderItemForm(", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const render: (entry: (typeof ARTIFACTS)[number]) => { collect(): unknown } = runInNewContext(`${editor.slice(start, end)}\nrenderArtifactForm`, {
    el: (_tag: string, _attributes: object, children: string[] = []) => ({ value: children[0] }),
    document: { createTextNode: (value: string) => value },
    formEl: { replaceChildren() {} },
    field: () => ({}),
    textInput: (value: string) => ({ value }),
    numberInput: (value: unknown) => ({ value: value === undefined || value === null ? "" : String(value) }),
    selectInput: (_options: string[], value: string) => ({ value }),
    checkboxField: (_label: string, checked: boolean) => ({ _checkbox: { checked } }),
    checkboxGroup: (_options: string[], values: string[]) => ({ _values: () => values }),
    effectListEditor: (_label: string, effects: unknown[]) => ({ _collect: () => effects }),
    artifactEffectRow: () => ({}),
  });
  for (const artifact of ARTIFACTS) expect(render(artifact).collect()).toEqual(artifact);
});

test("the Monster editor reads and writes a guard's strength", () => {
  const start = editor.indexOf("  function renderMonsterForm(");
  const end = editor.indexOf("  function renderArtifactForm(", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const inputs: Record<string, { value: string }> = {};
  const node = (value = "") => ({ value, dataset: {}, children: [], addEventListener() {}, appendChild() {}, querySelectorAll: () => [] });
  const render: (entry: (typeof MONSTER_ARCHETYPES)[number]) => { collect(): Record<string, unknown> } = runInNewContext(`${editor.slice(start, end)}\nrenderMonsterForm`, {
    el: (_tag: string, _attributes: object, children: string[] = []) => node(children[0]),
    document: { createTextNode: (value: string) => value },
    formEl: { replaceChildren() {} },
    field: (label: string, input: { value: string }) => (inputs[label] = input),
    textInput: (value: string) => node(value),
    numberInput: (value: unknown) => node(value === undefined || value === null ? "" : String(value)),
    selectInput: (_options: string[], value: string) => node(value),
    checkboxField: (_label: string, checked: boolean) => ({ _checkbox: { checked, addEventListener() {} } }),
    checkboxGroup: (_options: string[], values: string[]) => ({ _values: () => values, querySelectorAll: () => [] }),
    aiJsonBox: (entry: Record<string, unknown>) => ({ _read: () => entry }),
    setOrDelete: (out: Record<string, unknown>, key: string, value: unknown) => (value === undefined ? delete out[key] : (out[key] = value)),
    META: { levelGrowth: { monsterTypeMultiplier: {} }, balance: { targeting: { profiles: {} } } },
    monsterRaces: [],
    monsterTraits: [],
    monsterSkillsCatalog: [],
    POWER_TIERS: [],
    ATTACK_RANGES: [],
    MONSTER_ROLES: [],
    AI_MONSTER_KEYS: [],
  });

  const guard = MONSTER_ARCHETYPES.find((a) => a.strength !== undefined)!;
  const form = render(guard);
  const input = inputs["Strength (guards only)"]!;
  expect(input.value).toBe(String(guard.strength));
  input.value = "7";
  expect(form.collect().strength).toBe(7);
  input.value = "";
  expect(form.collect()).not.toHaveProperty("strength");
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

type EffectRow = (effect: object) => { _collect(): Record<string, unknown> };

/** One effect or two of every kind, the second filling the optional fields. */
const EFFECTS: Record<Exclude<ArtifactEffect["kind"], "holdStatus" | "shareDebuffResist">, ArtifactEffect[]> = {
  statBoost: [{ kind: "statBoost", stat: "defense", amount: 3, minPercent: 4 }],
  reflectDamage: [{ kind: "reflectDamage", percent: 3 }],
  poisonOnHit: [{ kind: "poisonOnHit", chance: 3, statusEffectId: "made", durationTurns: 2 }],
  lifesteal: [{ kind: "lifesteal", percent: 3 }],
  statusLifesteal: [{ kind: "statusLifesteal", percent: 3 }, { kind: "statusLifesteal", percent: 3, statusEffectId: "made" }],
  summonLifesteal: [{ kind: "summonLifesteal", percent: 3 }],
  overhealShield: [{ kind: "overhealShield", percent: 3, capPercent: 4 }],
  dodgeChance: [{ kind: "dodgeChance", chance: 3 }],
  healOnKill: [{ kind: "healOnKill", amount: 3, minPercent: 4 }],
  autoDamage: [{ kind: "autoDamage", amount: 3, offenseMultiplierPercent: 4, isMagic: true }],
  expBoost: [{ kind: "expBoost", percent: 3 }],
  seenSkillMitigation: [{ kind: "seenSkillMitigation", percent: 3 }],
  shareCounterOutput: [{ kind: "shareCounterOutput", counter: "insight", percent: 3 }],
  fearResist: [{ kind: "fearResist", percent: 3 }],
  partyFearResist: [{ kind: "partyFearResist", percent: 3 }],
  easeFear: [{ kind: "easeFear", amount: 3 }],
  helpedOutput: [{ kind: "helpedOutput", percent: 3 }],
  cooldownReduction: [{ kind: "cooldownReduction", turns: 3 }],
  alwaysHit: [{ kind: "alwaysHit", chance: 3 }, { kind: "alwaysHit", chance: 100, on: "watched" }],
  debuffResist: [{ kind: "debuffResist", percent: 3 }],
  directDamage: [{ kind: "directDamage", percent: 3 }],
  countedStrike: [{ kind: "countedStrike", percent: 3 }, { kind: "countedStrike", percent: 3, every: 4 }],
  output: [{ kind: "output", percent: 3 }, { kind: "output", percent: 3, paidSkillOnly: true, after: "dodge" }],
  statusTurns: [{ kind: "statusTurns", turns: 3 }, { kind: "statusTurns", turns: 3, after: "basicAttack" }, { kind: "statusTurns", turns: 3, on: "watched" }],
  watchedExposure: [{ kind: "watchedExposure", statusEffectId: "made", percent: 3, limit: 4, durationTurns: 2 }],
  basicAttackMp: [{ kind: "basicAttackMp", percent: 3 }],
  skillDiscount: [{ kind: "skillDiscount", percent: 3, after: "basicAttack" }],
  statusOnHitTaken: [{ kind: "statusOnHitTaken", statusEffectId: "made", durationTurns: 2 }],
  turnStartHeal: [{ kind: "turnStartHeal", percent: 3 }],
  healingBonus: [{ kind: "healingBonus", percent: 3 }],
  missingHp: [{ kind: "missingHp", benefit: "output", percent: 3 }],
  counter: [
    { kind: "counter", counter: "footing", on: "allyHitTaken", amount: 3 },
    { kind: "counter", counter: "wellspring", on: "mpPaid", amount: 3, limit: 4, limitOf: "maxMp" },
    { kind: "counter", counter: "blood", on: "overheal", amount: 3, limit: 4, limitOf: "maxHp" },
  ],
  counterOutput: [{ kind: "counterOutput", counter: "marrow", percent: 3 }, { kind: "counterOutput", counter: "marrow", percent: 3, atFull: true }],
  counterImmunity: [{ kind: "counterImmunity", counter: "marrow" }],
  counterHeal: [{ kind: "counterHeal", counter: "blood" }],
  counterBlast: [{ kind: "counterBlast", counter: "marrow", percent: 3, reach: "target", animation: null }, { kind: "counterBlast", counter: "marrow", percent: 3, reach: "all", needsFull: true, animation: "impact" }],
  counterBlastToAll: [{ kind: "counterBlastToAll", counter: "charge" }],
  blastStatus: [{ kind: "blastStatus", statusEffectId: "made", durationTurns: 1, guardStatusEffectId: "other", guardDurationTurns: 2 }],
  counterDamage: [{ kind: "counterDamage", counter: "strikes", percent: 3 }],
  counterShieldAllies: [{ kind: "counterShieldAllies", counter: "strikes", percent: 3 }],
  counterMp: [{ kind: "counterMp", counter: "wellspring" }],
  counterMpShare: [{ kind: "counterMpShare", percent: 3 }],
  fullCounterOutput: [{ kind: "fullCounterOutput", counter: "wellspring", percent: 3 }],
  counterMitigation: [{ kind: "counterMitigation", counter: "footing", percent: 3 }],
  counterDodge: [{ kind: "counterDodge", counter: "footing", chance: 3 }],
  actFirst: [{ kind: "actFirst", after: "dodge" }],
  sureCrit: [{ kind: "sureCrit", after: "dodge" }],
  extraStrike: [{ kind: "extraStrike", percent: 3 }],
  repeatAction: [{ kind: "repeatAction", every: 2, percent: 3 }],
  repeatKeepsReady: [{ kind: "repeatKeepsReady" }],
  afterimage: [{ kind: "afterimage", chance: 2 }],
  afterimageRepeat: [{ kind: "afterimageRepeat", percent: 3 }],
  afterimageForAllies: [{ kind: "afterimageForAllies", chance: 4 }],
  stoneShell: [{ kind: "stoneShell", percent: 3, regrowRounds: 2, outputPercent: 3 }],
  shellShards: [{ kind: "shellShards", percent: 3 }],
  shellRelease: [{ kind: "shellRelease", percent: 3 }],
  counterStrikes: [{ kind: "counterStrikes", counter: "strikes" }],
  strikeStatus: [{ kind: "strikeStatus", statusEffectId: "bleeding", durationTurns: 3 }],
  statusOnStrike: [{ kind: "statusOnStrike", statusEffectId: "made", durationTurns: 2, percent: 3 }],
  tearStatus: [{ kind: "tearStatus", statusEffectId: "made" }],
  roundHeal: [{ kind: "roundHeal", percent: 25 }, { kind: "roundHeal", percent: 30, when: "dealtNoDamage" }],
  roundHealShare: [{ kind: "roundHealShare", percent: 50 }],
  packHunt: [{ kind: "packHunt", percent: 3 }, { kind: "packHunt", percent: 3, summonsToo: true }],
  packHuntEach: [{ kind: "packHuntEach", percent: 3 }],
  packCall: [{ kind: "packCall", percent: 3 }],
  spread: [{ kind: "spread", percent: 3, durationTurns: 2 }],
  spreadToAll: [{ kind: "spreadToAll" }],
  spreadHarmful: [{ kind: "spreadHarmful", durationTurns: 2 }],
  answer: [{ kind: "answer", percent: 3 }],
  answerAimed: [{ kind: "answerAimed", percent: 3 }],
  answerStatus: [{ kind: "answerStatus", statusEffectId: "made", durationTurns: 2 }],
  afflict: [{ kind: "afflict", statusEffectIds: ["made", "other"], durationTurns: 2, percent: 130 }],
  afflictedDamage: [{ kind: "afflictedDamage", percent: 3 }],
  afflictedExposure: [{ kind: "afflictedExposure", count: 4, percent: 3 }],
  targetMissingHp: [{ kind: "targetMissingHp", percent: 3 }],
  brokenEnemyMp: [{ kind: "brokenEnemyMp", percent: 3 }],
  brokenEnemyStatus: [{ kind: "brokenEnemyStatus", statusEffectId: "made", durationTurns: 2 }],
  counterReflect: [{ kind: "counterReflect", counter: "thorns", percent: 3 }],
  reflectForAllies: [{ kind: "reflectForAllies", percent: 3 }],
  blastShield: [{ kind: "blastShield", percent: 3 }],
  blastKeeps: [{ kind: "blastKeeps", percent: 3 }],
  blastHeal: [{ kind: "blastHeal", percent: 3 }],
  blastHealShare: [{ kind: "blastHealShare", percent: 3 }],
  counterSave: [{ kind: "counterSave", counter: "souls", amount: 3, step: 2 }],
  blastCleanse: [{ kind: "blastCleanse", count: 2 }],
  blastAllyStatus: [{ kind: "blastAllyStatus", statusEffectId: "made", durationTurns: 2 }],
  blastBurst: [{ kind: "blastBurst", statusEffectId: "made" }],
  fullCounterFree: [{ kind: "fullCounterFree", counter: "font", percent: 3 }],
  freeNextAlly: [{ kind: "freeNextAlly" }],
  counterFills: [{ kind: "counterFills", counter: "font", count: 2 }],
  ignoreFearPenalty: [{ kind: "ignoreFearPenalty" }],
  order: [{ kind: "order", percent: 3 }],
  orderEasesFear: [{ kind: "orderEasesFear", amount: 3 }],
  orderToAll: [{ kind: "orderToAll", every: 3 }],
  drillStep: [{ kind: "drillStep", step: "strike", percent: 3 }, { kind: "drillStep", step: "guard", percent: 3 }, { kind: "drillStep", step: "mend", percent: 3 }],
  drillShare: [{ kind: "drillShare", percent: 3 }],
  drillFinale: [{ kind: "drillFinale" }],
  drag: [{ kind: "drag", percent: 3, statusEffectId: "dragged-in" }],
  dragMitigation: [{ kind: "dragMitigation", percent: 3 }],
  dragMore: [{ kind: "dragMore", count: 1, percent: 3 }],
  bearStatuses: [{ kind: "bearStatuses" }],
  dragPerHarm: [{ kind: "dragPerHarm", percent: 3 }],
  seal: [{ kind: "seal", percent: 3 }],
  sealWard: [{ kind: "sealWard" }],
  sealBreakStatus: [{ kind: "sealBreakStatus", statusEffectId: "faltering", durationTurns: 2 }],
  sealCarries: [{ kind: "sealCarries", percent: 3 }],
  web: [{ kind: "web", count: 3, percent: 3, statusEffectId: "bound", durationTurns: 1, guardStatusEffectId: "tangled", guardDurationTurns: 2 }],
  webFromAllies: [{ kind: "webFromAllies" }],
  webExposure: [{ kind: "webExposure", percent: 3 }],
  opponent: [{ kind: "opponent", limit: 3 }],
  opponentDamage: [{ kind: "opponentDamage", percent: 3 }],
  opponentMitigation: [{ kind: "opponentMitigation", percent: 3 }],
  opponentCooldown: [{ kind: "opponentCooldown", turns: 3 }],
  opponentKeeps: [{ kind: "opponentKeeps", cost: 3 }],
  opponentShare: [{ kind: "opponentShare", percent: 3 }],
  curseAggroBoost: [{ kind: "curseAggroBoost", amount: 3 }],
};

/** The editor's Artifact effect row over stand-in inputs that hold what they are given. */
function artifactEffectRow(): EffectRow {
  const start = editor.indexOf("  const ARTIFACT_EFFECT_KINDS");
  const fieldsEnd = editor.indexOf("  const STAT_BOOST_STATS", start);
  const rowStart = editor.indexOf("  function artifactEffectRow(");
  const rowEnd = editor.indexOf("  /** A repeatable list of effect rows", rowStart);
  expect(Math.min(start, fieldsEnd, rowStart, rowEnd)).toBeGreaterThan(-1);

  const input = (value: unknown) => ({ value: value === undefined || value === null ? "" : String(value) });
  const element = () => ({ appendChild() {}, addEventListener() {}, remove() {} });
  return runInNewContext(`${editor.slice(start, fieldsEnd)}\n${editor.slice(rowStart, rowEnd)}\nartifactEffectRow`, {
    STAT_BOOST_STATS: ["attack", "defense"],
    el: element,
    field: () => ({}),
    textInput: input,
    numberInput: input,
    selectInput: (options: string[], value: string) => ({ value: options.includes(value) ? value : "", addEventListener() {} }),
    checkboxField: (_label: string, checked: boolean) => ({ _checkbox: { checked } }),
    reactionAnimationInput: input,
    readReactionAnimation: (select: { value: string }) => select.value || undefined,
    applyFieldVisibility() {},
    numOrUndefined: (box: { value: string }) => (box.value === "" ? undefined : Number(box.value)),
    setOrDelete: (out: Record<string, unknown>, key: string, value: unknown) => value !== undefined && (out[key] = value),
  });
}

test("the Artifact effect row keeps every effect kind and its fields", () => {
  const row = artifactEffectRow();

  for (const effect of Object.values(EFFECTS).flat()) expect(row(effect)._collect()).toEqual(effect);
});

test("a new Artifact effect row of every kind saves an effect the loader accepts", () => {
  const row = artifactEffectRow();
  const helpful = STATUS_EFFECTS.find(isHelpfulStatusEffect)!.id;
  const draining = STATUS_EFFECTS.find((s) => s.perTurnEffects.some((e) => e.kind === "damage"))!.id;
  const refused: string[] = [];
  for (const kind of Object.keys(EFFECTS)) {
    if (kind === "curseAggroBoost") continue;
    const saved = row({ kind })._collect();
    if ("statusEffectId" in saved) saved.statusEffectId = kind === "statusOnStrike" || kind === "tearStatus" || kind === "blastBurst" ? draining
      : kind === "watchedExposure" || kind === "answerStatus" || kind === "blastStatus" || kind === "web" || kind === "sealBreakStatus" || kind === "drag" ? STATUS_EFFECTS.find((s) => !isHelpfulStatusEffect(s))!.id : helpful;
    if ("guardStatusEffectId" in saved) saved.guardStatusEffectId = STATUS_EFFECTS.find((s) => !isHelpfulStatusEffect(s))!.id;
    if ("statusEffectIds" in saved) saved.statusEffectIds = [STATUS_EFFECTS.find((s) => !isHelpfulStatusEffect(s))!.id];
    // The loader takes a cap of 0, which would make a shield that never forms.
    if ("capPercent" in saved) expect(saved.capPercent).toBeGreaterThan(0);
    const levels = Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => ({ effects: { "0": { percent: i + 2 } } }));
    const effects = [{ kind: "expBoost", percent: 1 }, saved] as AbilityEffect[];
    // What spends or holds a counter loads only beside what fills it.
    if (["counterOutput", "shareCounterOutput", "counterImmunity", "counterHeal", "counterBlast", "counterBlastToAll", "counterDamage", "counterShieldAllies", "counterMitigation", "counterMp", "fullCounterOutput", "counterDodge", "counterStrikes", "counterReflect", "counterSave", "fullCounterFree", "counterFills"].includes(kind)) effects.push({ kind: "counter", counter: saved.counter as CounterId, on: "hitTaken", amount: 1, limit: 1 });
    // A blast needs a counter that has its texts, and what changes a blast needs one beside it.
    if (kind === "freeNextAlly") effects.push({ kind: "fullCounterFree", counter: "font", percent: 1 }, { kind: "counter", counter: "font", on: "hitTaken", amount: 1, limit: 1 });
    if (kind === "fullCounterFree" || kind === "counterFills") for (const effect of effects) if ("counter" in effect) effect.counter = "font";
    if (kind === "counterShieldAllies") effects.push({ kind: "counterDamage", counter: saved.counter as CounterId, percent: 1 });
    if (kind === "orderEasesFear" || kind === "orderToAll") effects.push({ kind: "order", percent: 1 });
    // A drill loads only with all three positions.
    if (kind.startsWith("drill")) {
      const held = saved.kind === "drillStep" ? saved.step : undefined;
      for (const step of ["strike", "guard", "mend"] as const) if (step !== held) effects.push({ kind: "drillStep", step, percent: 1 });
    }
    if (kind.startsWith("opponent") && kind !== "opponent") effects.push({ kind: "opponent", limit: 1 });
    if (kind === "webFromAllies" || kind === "webExposure") effects.push({ kind: "web", count: 1, percent: 1, statusEffectId: "bound", durationTurns: 1, guardStatusEffectId: "tangled", guardDurationTurns: 1 });
    if (kind.startsWith("seal") && kind !== "seal") effects.push({ kind: "seal", percent: 1 });
    if (kind === "dragMitigation" || kind === "dragMore" || kind === "dragPerHarm") effects.push({ kind: "drag", percent: 1, statusEffectId: "dragged-in" });
    if (kind === "counterReflect") for (const effect of effects) if ("counter" in effect) effect.counter = "thorns";
    if (kind === "counterSave") for (const effect of effects) if ("counter" in effect) effect.counter = "souls";
    if (kind === "counterBlast" || kind === "counterBlastToAll") for (const effect of effects) if ("counter" in effect) effect.counter = "charge";
    if (kind === "counterBlastToAll" || kind === "blastStatus") effects.push({ kind: "counterBlast", counter: "charge", percent: 1, reach: "target", animation: null });
    if (kind === "blastStatus") effects.push({ kind: "counter", counter: "charge", on: "hitTaken", amount: 1, limit: 1 });
    if (["blastShield", "blastKeeps", "blastHeal", "blastHealShare", "blastCleanse", "blastAllyStatus", "blastBurst"].includes(kind)) effects.push({ kind: "counterBlast", counter: "charge", percent: 1, reach: "target", animation: null }, { kind: "counter", counter: "charge", on: "hitTaken", amount: 1, limit: 1 });
    if (kind === "counterDodge") effects.push({ kind: "dodgeChance", chance: 1 });
    try {
      validateAbilities([{ id: "made", name: "Made", description: "", rarity: "common", effects, levels }]);
    } catch (error) {
      refused.push((error as Error).message);
    }
  }
  expect(refused).toEqual([]);
});
