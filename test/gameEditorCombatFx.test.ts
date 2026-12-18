import { describe, expect, test } from "bun:test";
import { COMBAT_FX } from "../src/data/combatFx";
import { CLASSES } from "../src/data/classes";
import { MONSTER_ARCHETYPES } from "../src/data/monsters";
import { IMPACT_TICKS } from "../src/ui/revealQueue";
import { editSkillEffectAnimation, editCombatFxPreset, mergeCombatFxDraft, mergeCombatFxEffect, previewCombatFx } from "../tools/game-editor/combatFxPreview";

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
