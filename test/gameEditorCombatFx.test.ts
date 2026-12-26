import { describe, expect, test } from "bun:test";
import { ARTIFACT_ANIMATION_KINDS, COMBAT_FX, validateAnimationReferences, validateReactionReferences, validateReactionAnimation } from "../src/data/combatFx";
import { spriteForClass, spriteForMonster } from "../src/ui/sprites";
import { CLASSES, validateClass } from "../src/data/classes";
import { GROWTH_WEIGHTS, validateGrowthWeights } from "../src/data/growthWeights";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { MONSTER_ARCHETYPES, assertMonsterDataConsistent } from "../src/data/monsters";
import { IMPACT_TICKS } from "../src/ui/revealQueue";
import { editSkillEffectAnimation, editCombatFxPreset, mergeCombatFxDraft, mergeCombatFxEffect, previewCombatFx } from "../tools/game-editor/combatFxPreview";

import { NESTED_BALANCE_SECTIONS, nestedBalanceError } from "../tools/game-editor/balanceCheck";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { SKILL_RULES } from "../tools/game-editor/skillRules";

const options = {
  effect: "thrust" as const,
  frameIndex: 0,
  reverse: false,
  classId: CLASSES[0]!.id,
  monsterId: MONSTER_ARCHETYPES.find((m) => m.roles.includes("normal"))!.id,
};

describe("game-editor combatFxPreview", () => {
  test("previewCombatFx renders draft animation pixels and flash tints in both directions", () => {
    const before = structuredClone(COMBAT_FX);
    const draft = structuredClone(COMBAT_FX);
    draft.presets.thrust = { palette: { A: "#123456" }, frames: [{ offsetX: 0, offsetY: 0, rows: ["A"] }] };
    for (const reverse of [false, true]) {
      const cells = previewCombatFx(draft, { ...options, reverse });
      expect(cells.flat().some((cell) => cell.bg === "#123456")).toBe(true);
      expect(previewCombatFx(draft, { ...options, reverse, frameIndex: -1 }).flat().some((cell) => cell.bg === "#123456")).toBe(false);
    }
    expect(COMBAT_FX).toEqual(before);

    draft.flash.frames = [{ partyColor: "#123456", monsterColor: "#abcdef" }];
    expect(previewCombatFx(draft, { ...options, effect: "flash" }).flat().some((c) => c.bg === "#abcdef")).toBe(true);
    expect(previewCombatFx(draft, { ...options, effect: "flash", reverse: true }).flat().some((c) => c.bg === "#123456")).toBe(true);
    expect(() => previewCombatFx(draft, { ...options, frameIndex: 999 })).toThrow();
    expect(() => previewCombatFx(draft, { ...options, frameIndex: 0.5 })).toThrow();
  });

  test("playback combines an impact attack with damage flash", () => {
    const draft = structuredClone(COMBAT_FX);
    const preset = draft.presets["fire-pillar"]!;
    preset.ticks = 1;
    draft.flash.frames = [{ partyColor: "#123456", monsterColor: "#abcdef" }, { partyColor: "#123456", monsterColor: "#abcdef" }];
    const draw = (tick: number) => previewCombatFx(draft, { ...options, effect: "fire-pillar", playback: { context: "attack", tick } }).flat();
    expect(draw(IMPACT_TICKS - 1).some((c) => c.bg === preset.palette.A)).toBe(false);
    expect(draw(IMPACT_TICKS).some((c) => c.bg === preset.palette.A)).toBe(true);
    expect(draw(IMPACT_TICKS).some((c) => c.bg === "#abcdef")).toBe(true);
    expect(draw(IMPACT_TICKS + 1).some((c) => c.bg === "#abcdef")).toBe(true);
    expect(draw(IMPACT_TICKS + 2).some((c) => c.bg === "#abcdef")).toBe(false);
  });

  test("mergeCombatFxEffect updates one preset without mutating the source", () => {
    const before = structuredClone(COMBAT_FX);
    const animation = { palette: { A: "#123456" }, frames: [{ offsetX: 0, offsetY: 0, rows: ["A"] }] };
    const next = mergeCombatFxEffect(COMBAT_FX, "thrust", animation);
    expect(next.presets.thrust).toEqual(animation);
    expect(next.presets.slash).toEqual(before.presets.slash);
    expect(COMBAT_FX).toEqual(before);
    expect(() => mergeCombatFxEffect(COMBAT_FX, "missing", animation)).toThrow();
    expect(() => mergeCombatFxEffect(COMBAT_FX, "thrust", { ...animation, frames: [] })).toThrow();
  });

  test("mergeCombatFxDraft merges independent edits and rejects conflicts", () => {
    const base = structuredClone(COMBAT_FX);
    const current = structuredClone(base);
    const draft = structuredClone(base);
    current.reactions.reflectDamage = null;
    draft.reactions.counterAttack = null;
    expect(mergeCombatFxDraft(current, base, draft).reactions).toMatchObject({ reflectDamage: null, counterAttack: null });
    draft.reactions.counterAttack = "slash";
    expect(() => mergeCombatFxDraft(current, base, draft)).toThrow();

    const firstPreset = Object.keys(base.presets)[0]!;
    const c2 = structuredClone(base);
    const d2 = structuredClone(base);
    c2.presets[firstPreset]!.palette.A = "#111111";
    d2.presets[firstPreset]!.palette.A = "#222222";
    expect(() => mergeCombatFxDraft(c2, base, d2)).toThrow();
  });

  test("editCombatFxPreset creates, renames, and protects required presets", () => {
    const created = editCombatFxPreset(COMBAT_FX, "create", "", "test-preset");
    expect(created.presets["test-preset"]!.frames[0]!.offsetY).toBe(0);
    const renamed = editCombatFxPreset(created, "rename", "test-preset", "test-preset-2");
    expect(renamed.presets["test-preset"]).toBeUndefined();
    expect(renamed.presets["test-preset-2"]).toBeDefined();
    expect(() => editCombatFxPreset(COMBAT_FX, "delete", "thrust", "")).toThrow();
  });

  test("editSkillEffectAnimation updates and clears skill effect animations", () => {
    const effects = structuredClone(CLASSES[0]!.skills[0]!.effects!);
    const updated = editSkillEffectAnimation(effects, 0, effects[0], "slash", COMBAT_FX);
    expect(updated[0]!.animation).toBe("slash");
    const cleared = editSkillEffectAnimation(updated, 0, updated[0], null, COMBAT_FX);
    expect(cleared[0]!.animation).toBeNull();
  });
});

function editorServer(files: Record<string, unknown>) {
  files["classes.json"] ??= structuredClone(CLASSES);
  files["monster-skills.json"] ??= [];
  files["summons.json"] ??= { skills: [] };
  files["items.json"] ??= [];
  files["forms.json"] ??= [];
  files["status-effects.json"] ??= [];
  files["artifacts.json"] ??= [];
  files["abilities.json"] ??= [];
  const server = readFileSync(new URL("../tools/game-editor/server.ts", import.meta.url), "utf8");
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(server.replace(/^import .*$/gm, "").replaceAll("import.meta.dir", '"/editor"'));
  let fetch!: (req: Request) => Promise<Response>;
  runInNewContext(code, {
    Bun: { serve: (handlers: { fetch: typeof fetch }) => { fetch = handlers.fetch; } },
    path, URL, Response, Error, DIVIDER_WIDTH: 1, console: { log() {} },
    readFile: async (filename: string) => { return JSON.stringify(files[path.basename(filename)]); },
    writeFile: async (filename: string, data: string) => { files[path.basename(filename)] = JSON.parse(data); },
    mergeCombatFxDraft, mergeCombatFxEffect, editCombatFxPreset, editSkillEffectAnimation, ARTIFACT_ANIMATION_KINDS, validateAnimationReferences, validateReactionReferences, validateReactionAnimation,
    NESTED_BALANCE_SECTIONS, nestedBalanceError, SKILL_RULES, validateClass, validateGrowthWeights, assertMonsterDataConsistent, structuredClone,
  });
  return (endpoint: string, method: string, body?: unknown) => fetch(new Request("http://localhost" + endpoint, { method, body: JSON.stringify(body) }));
}

test("rebalance skill saves preserve other class data and reject stale edits", async () => {
  const classes = structuredClone(CLASSES);
  const cls = classes[0]!;
  const skill = structuredClone(cls.skills[0]!);
  const files = { "classes.json": classes, "combat-fx.json": structuredClone(COMBAT_FX) };
  const request = editorServer(files);
  const edited = { ...skill, description: "Changed description" };
  const body = { catalog: "classes", classId: cls.id, skillId: skill.id, base: skill, entry: edited };
  expect((await request("/api/edit/skill", "POST", body)).status).toBe(200);
  expect(files["classes.json"][0]!.skills[0]!.description).toBe("Changed description");
  expect(files["classes.json"][0]!.skills.slice(1)).toEqual(cls.skills.slice(1));
  const stale = { ...body, entry: { ...skill, description: "Stale" } };
  expect((await request("/api/edit/skill", "POST", stale)).status).toBe(409);
  expect(files["classes.json"][0]!.skills[0]).toEqual(edited);
});

test("rebalance skill rejects probability outside zero to one without writing", async () => {
  const skill = { id: "fixture", name: "Fixture", description: "Fixture", slot: 1, target: "singleEnemy", effects: [{ kind: "damage", chance: 0.6, amount: 10 }] };
  const files = { "summons.json": { archetypes: [], casts: [], skills: [skill] }, "combat-fx.json": structuredClone(COMBAT_FX) };
  const request = editorServer(files);
  const original = files["summons.json"];
  const entry = structuredClone(skill);
  entry.effects[0]!.chance = 60;
  expect((await request("/api/edit/skill", "POST", { catalog: "summons", skillId: skill.id, base: skill, entry })).status).toBe(400);
  expect(files["summons.json"]).toBe(original);
});

test("editor flash follows the exact pixels of both preview sprites", () => {
  const draft = structuredClone(COMBAT_FX);
  draft.flash.frames = [{ partyColor: "#123456", monsterColor: "#abcdef" }];
  const baseline = previewCombatFx(draft, { ...options, effect: "flash", frameIndex: -1 });
  for (const reverse of [false, true]) {
    const sprite = reverse ? spriteForClass(options.classId) : spriteForMonster(options.monsterId, "normal");
    const preview = previewCombatFx(draft, { ...options, effect: "flash", reverse });
    const colors = preview.flatMap((row, y) => row.flatMap((cell, x) =>
      cell.bg === (reverse ? "#123456" : "#abcdef") ? [baseline[y]![x]!.bg] : []));
    expect(colors).toEqual([...sprite.rows.join("")].filter((ch) => ch !== ".").map((ch) => sprite.palette[ch]!.toLowerCase()));
  }
});

test("the editor validates device, shield, form and artifact overrides against the saved presets", async () => {
  const status = { id: "device", detonation: {}, stepTrigger: {}, shield: { onAbsorb: {} }, basicAttackOverride: {} };
  const form = { id: "shape", basicAttack: { amount: 4 } };
  const artifact = { id: "loom", rules: [{ key: "aid", operations: [{ kind: "healAndShieldVulnerable" }] }] };
  const files = { "combat-fx.json": COMBAT_FX, "status-effects.json": [status], "forms.json": [form], "artifacts.json": [artifact] };
  const request = editorServer(files);
  const save = (catalog: string, base: { id: string }, path: (number | string)[], animation: string | null) =>
    request("/api/reaction-animation", "POST", { catalog, id: base.id, base, path, animation });
  for (const path of [["detonation", "animation"], ["stepTrigger", "animation"], ["shield", "onAbsorb", "animation"], ["basicAttackOverride", "animation"]]) {
    const current = files["status-effects.json"][0]!;
    expect((await save("status-effects", current, path, "missing-preset")).status).toBe(400);
    expect((await save("status-effects", current, path, "explosion")).status).toBe(200);
    expect((await save("status-effects", current, path, null)).status).toBe(409);
  }
  expect((await save("forms", form, ["basicAttack", "animation"], "claw")).status).toBe(200);
  expect(files["forms.json"][0]!.basicAttack).toHaveProperty("animation", "claw");
  const path = ["rules", 0, "operations", 0, "shieldAnimation"];
  expect((await save("artifacts", artifact, path, "thrust")).status).toBe(400);
  expect((await save("artifacts", artifact, path, null)).status).toBe(200);
  expect(files["artifacts.json"][0]!.rules[0]!.operations[0]).toHaveProperty("shieldAnimation", null);
  expect((await save("artifacts", files["artifacts.json"][0]!, path, "__default__")).status).toBe(200);
  expect(files["artifacts.json"][0]).toEqual(artifact);
});

test("editing a nested on-hit animation preserves its attack and rejects stale writes", async () => {
  const files = { "classes.json": structuredClone(CLASSES), "combat-fx.json": COMBAT_FX };
  const request = editorServer(files);
  const skill = CLASSES.flatMap((entry) => entry.skills).find((entry) => entry.id === "shuriken-storm")!;
  const rank = skill.ranks![0]!;
  const base = rank.effects![0]!;
  const body = { catalog: "classes", skillId: skill.id, section: "effects", rank: rank.rank, index: 0, base, onHitStatus: true, animation: null };
  expect((await request("/api/skill-animation", "POST", body)).status).toBe(200);
  expect((await request("/api/skill-animation", "POST", body)).status).toBe(409);
  const saved = files["classes.json"].flatMap((entry) => entry.skills).find((entry) => entry.id === skill.id)!;
  expect(saved.ranks![0]!.effects![0]).toEqual({ ...base, onHitStatus: { ...base.onHitStatus!, animation: null } });
});

test("rebalance base saves refuse an accuracy the loader rejects, without writing", async () => {
  const classes = structuredClone(CLASSES);
  const monsters = structuredClone(MONSTER_ARCHETYPES);
  const files = { "classes.json": classes, "monsters.json": monsters, "status-effects.json": STATUS_EFFECTS, "growth-weights.json": { classGrowthWeights: {} } };
  const request = editorServer(files);
  const routes = [
    ["/api/edit/class", { classId: classes[0]!.id }, "classes.json", classes],
    ["/api/edit/monster", { archetypeId: monsters[0]!.id }, "monsters.json", monsters],
  ] as const;
  for (const [endpoint, target, file, before] of routes) {
    for (const baseAccuracy of [12.5, -1]) {
      const response = await request(endpoint, "POST", { ...target, base: { baseAccuracy } });
      expect([endpoint, baseAccuracy, response.status]).toEqual([endpoint, baseAccuracy, 400]);
      expect(((await response.json()) as { error: string }).error).toContain("baseAccuracy");
      expect(files[file]).toBe(before);
    }
    const accepted = before[0]!.baseAccuracy + 1;
    expect((await request(endpoint, "POST", { ...target, base: { baseAccuracy: accepted } })).status).toBe(200);
    expect(files[file]).toEqual([{ ...before[0]!, baseAccuracy: accepted }, ...before.slice(1)] as never);
  }
});

test("a growth weight save refuses a negative weight, without writing", async () => {
  const classId = CLASSES[0]!.id;
  const before = { classGrowthWeights: { [classId]: { ...GROWTH_WEIGHTS.classGrowthWeights[classId]! } } };
  const files = { "classes.json": structuredClone(CLASSES), "growth-weights.json": before };
  const request = editorServer(files);
  const refused = await request("/api/edit/class", "POST", { classId, growthWeights: { speed: -1 } });
  expect(refused.status).toBe(400);
  expect(((await refused.json()) as { error: string }).error).toContain("speed");
  expect(files["growth-weights.json"]).toBe(before);

  const saved = { speed: 0.5, accuracy: 0.25 };
  expect((await request("/api/edit/class", "POST", { classId, growthWeights: saved })).status).toBe(200);
  expect(files["growth-weights.json"].classGrowthWeights[classId]).toEqual({ ...before.classGrowthWeights[classId]!, ...saved });
});
