import { describe, test, expect } from "bun:test";
import { STATUS_EFFECTS, getStatusEffect } from "../src/data/statusEffects";
import type { StatusEffectDefinition } from "../src/types";

const fixture = (id: string, description: string): StatusEffectDefinition => ({ id, name: id, description, perTurnEffects: [] });

describe("getStatusEffect", () => {
  test("returns the definition in the list and throws for an unknown id", () => {
    const first = STATUS_EFFECTS[0]!;
    expect(getStatusEffect(first.id)).toBe(first);
    expect(() => getStatusEffect("fx-lookup-missing")).toThrow("Unknown status effect: fx-lookup-missing");
  });

  test("follows definitions added to and removed from the list", () => {
    const first = fixture("fx-lookup", "first");
    STATUS_EFFECTS.push(first);
    expect(getStatusEffect("fx-lookup")).toBe(first);
    STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(first), 1);
    expect(() => getStatusEffect("fx-lookup")).toThrow();

    const second = fixture("fx-lookup", "second");
    STATUS_EFFECTS.push(second);
    try {
      expect(getStatusEffect("fx-lookup")).toBe(second);
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(second), 1);
    }
  });

  test("still finds a definition whose position moved when an earlier one was removed", () => {
    const a = fixture("fx-lookup-a", "a");
    const b = fixture("fx-lookup-b", "b");
    STATUS_EFFECTS.push(a, b);
    try {
      expect(getStatusEffect("fx-lookup-b")).toBe(b);
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(a), 1);
      expect(getStatusEffect("fx-lookup-b")).toBe(b);
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(b), 1);
    }
  });
});
