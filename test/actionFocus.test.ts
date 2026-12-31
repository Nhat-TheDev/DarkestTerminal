import { describe, expect, onTestFinished, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { CLASSES, getClass } from "../src/data/classes";
import { getRoom } from "../src/engine/dungeon";
import { applySkillEffects, getActorByRef, snapshotCombatants, startCombat } from "../src/engine/combat";
import { runInSession } from "../src/engine/logSession";
import { spawnMonster } from "../src/data/monsters";
import { FOCUS_GLYPH } from "../src/ui/battlefieldFocus";
import { HIT_BEAT_TICKS, IMPACT_TICKS } from "../src/ui/revealQueue";
import { monsterStyle } from "../src/ui/layout";
import { t } from "../src/data/strings";
import { gameFromSave, loadSave } from "../src/engine/save";
import type { Id, Monster, SkillDefinition, Summon } from "../src/types";
import { pinData } from "./helpers";

pinData(
  [getClass("mage"), { baseMaxHp: 75 }],
  [getClass("rogue").passiveSkill, { ranks: { 0: { swiftVenomChancePercent: 50 } } }],
);

const PARTY = CLASSES.slice(0, 4).map((c) => c.id);
const count = (frame: string, glyph: string) => frame.split(glyph).length - 1;

/** An app standing at the first command prompt of a fight against sturdy goblins, reveal clock under test control. */
async function openFight(options: { duel?: boolean; goblinAttack?: number; partyHp?: number; satiety?: number; expiringBuff?: boolean; stunnedMonsters?: boolean } = {}) {
  // Kitty key encoding sends Esc as a full sequence, so a lone Esc is not held back to tell it from the start of one.
  const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 62, kittyKeyboard: true });
  onTestFinished(() => renderer.destroy());
  const game = new Game(7, PARTY);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const goblins = [spawnMonster("goblin", 1)];
  if (options.duel) {
    for (const hero of game.state.party.slice(1)) Object.assign(hero, { hp: 0, isAlive: false });
  } else {
    goblins.push(spawnMonster("goblin", 1));
  }
  for (const g of goblins) {
    g.hp = g.maxHp = 500;
    if (options.goblinAttack !== undefined) g.attack = options.goblinAttack;
    game.ctx.monsters.push(g);
  }
  if (options.partyHp !== undefined) for (const c of game.state.party) c.hp = options.partyHp;
  if (options.satiety !== undefined) game.state.satiety = options.satiety;
  if (options.stunnedMonsters) for (const g of goblins) g.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 3 });
  if (options.expiringBuff) for (const c of game.state.party.filter((c) => c.isAlive)) c.activeStatusEffects.push({ statusEffectId: "guard", turnsRemaining: 1 });
  room.monsterIds = goblins.map((g) => g.id);
  room.cleared = false;
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  const app = new App(renderer, game, { autoReveal: false });
  await renderOnce();
  // `startCombat` logs a "combat started" line, which the first render queues for reveal: drain it,
  // or `playRound` would see a reveal already running and never play the round.
  while (app.debugRevealActive) app.tickReveal();
  await renderOnce();
  return { app, mockInput, renderOnce, captureCharFrame, game };
}
type Fight = Awaited<ReturnType<typeof openFight>>;

/** Walks the command phase (Fight → first skill → first target) until the round resolves and the reveal starts. */
async function playRound(fight: Fight) {
  let guard = 0;
  while (!fight.app.debugRevealActive && guard++ < 6 * PARTY.length + 10) {
    const kind = fight.app.debugUiState.kind;
    fight.mockInput.pressKey(kind === "skillDetail" ? "RETURN" : "1");
  }
  expect(fight.app.debugRevealActive).toBe(true);
  await fight.renderOnce();
}

async function pressEscape(fight: Fight) {
  fight.mockInput.pressEscape();
  await fight.renderOnce();
}

describe("battlefield and log stay in step", () => {
  test("every render shows the session of the newest visible log line, and the icons of that session", async () => {
    const fight = await openFight({ duel: true, expiringBuff: true });
    await playRound(fight);
    let sawDebuff = false;
    let guard = 0;
    while (fight.app.debugRevealActive && guard++ < 400) {
      const last = fight.app.debugLastRender;
      if (last.revealing) expect(last.focusId).toBe(last.logTailSessionId);
      const frame = fight.captureCharFrame();
      const focus = fight.app.debugFocus;
      if (focus && focus.attackedIds.length > 0) expect(frame).toContain(fight.app.debugRoomLog.at(-1)!.text.slice(0, 20));
      // In the fear beat a character whose fear rose wears only `◉ +N`.
      const fearing = new Set(fight.app.debugFearBeat ? (focus?.fearChangedIds ?? []).filter((id) => (fight.app.debugFocusFearDeltas.get(id) ?? 0) > 0) : []);
      const shown = (ids: Id[]) => ids.filter((id) => !fearing.has(id));
      expect(count(frame, FOCUS_GLYPH.shield)).toBe(shown(focus?.attackedIds ?? []).length);
      if (frame.includes(FOCUS_GLYPH.debuff)) sawDebuff = true;
      const aimed = (focus?.debuffedIds ?? []).filter((id) => !focus!.attackedIds.includes(id));
      expect(count(frame, FOCUS_GLYPH.debuff)).toBe(new Set(shown([...aimed, ...(focus?.debuffLandedIds ?? []), ...(focus?.buffLostIds ?? [])])).size);
      for (const id of fearing) expect(frame).toContain(`${FOCUS_GLYPH.fear} +${fight.app.debugFocusFearDeltas.get(id)}`);
      fight.app.tickReveal();
      await fight.renderOnce();
    }
    expect(guard).toBeLessThan(400);
    expect(sawDebuff).toBe(true);
  }, 30000);

  test("units that lose a buff wear the debuff glyph in the frame that logs it", async () => {
    const fight = await openFight({ expiringBuff: true });
    await playRound(fight);
    let sawLoss = false;
    let guard = 0;
    while (fight.app.debugRevealActive && guard++ < 400) {
      const focus = fight.app.debugFocus;
      if (focus && focus.buffLostIds.length > 0) {
        sawLoss = true;
        expect(fight.app.debugRoomLog.at(-1)!.text).toContain("expires");
        expect(count(fight.captureCharFrame(), FOCUS_GLYPH.debuff)).toBe(focus.buffLostIds.length);
      }
      fight.app.tickReveal();
      await fight.renderOnce();
    }
    expect(sawLoss).toBe(true);
  }, 30000);

  test("a stunned monster wears the skip glyph in the frame that logs its lost turn", async () => {
    const fight = await openFight({ stunnedMonsters: true });
    await playRound(fight);
    let sawSkip = false;
    let guard = 0;
    while (fight.app.debugRevealActive && guard++ < 400) {
      const focus = fight.app.debugFocus;
      const frame = fight.captureCharFrame();
      expect(count(frame, FOCUS_GLYPH.skip)).toBe(focus?.lostTurnIds.length ?? 0);
      if (focus && focus.lostTurnIds.length > 0) {
        sawSkip = true;
        expect(fight.app.debugRoomLog.at(-1)!.text).toContain("too dazed to act");
      }
      fight.app.tickReveal();
      await fight.renderOnce();
    }
    expect(sawSkip).toBe(true);
  }, 30000);

  test("at least one session shows a shield, and the frame with it also shows that session's log line", async () => {
    const fight = await openFight({ duel: true });
    await playRound(fight);
    for (let i = 0; fight.app.debugRevealActive && i < 400; i++) {
      const focus = fight.app.debugFocus;
      if (focus && focus.attackedIds.length > 0) {
        const newest = fight.app.debugRoomLog.at(-1)!;
        expect(newest.session?.id).toBe(focus.id);
        await fight.renderOnce();
        const frame = fight.captureCharFrame();
        expect(frame).toContain(FOCUS_GLYPH.shield);
        expect(frame).toContain(newest.text.slice(0, 20));
        return;
      }
      fight.app.tickReveal();
    }
    throw new Error("No attack session was revealed");
  }, 30000);

  test("a session changes HP only at its impact, and then shows each attacked unit's drop next to its icon", async () => {
    // Low enough that no one dies: an overkill blow shows its full amount, not the HP it took.
    const fight = await openFight({ duel: true, goblinAttack: 30 });
    await playRound(fight);
    let held = fight.app.debugDisplaySnapshot;
    let lastFocus = fight.app.debugFocus;
    let impacts = 0;
    let fearBeats = 0;
    let guard = 0;
    while (fight.app.debugRevealActive && guard++ < 400) {
      const focus = fight.app.debugFocus;
      if (focus !== lastFocus) {
        lastFocus = focus;
        held = fight.app.debugDisplaySnapshot;
      }
      const frame = fight.captureCharFrame();
      if (focus && fight.app.debugRevealHolding) {
        expect(fight.app.debugDisplaySnapshot).toBe(held);
        expect(frame).not.toMatch(/⛨▼? -\d/);
      } else if (focus) {
        for (const id of focus.attackedIds) {
          const fearGain = fight.app.debugFocusFearDeltas.get(id) ?? 0;
          if (fight.app.debugFearBeat && focus.fearChangedIds.includes(id) && fearGain > 0) {
            fearBeats++;
            expect(frame).toContain(`${FOCUS_GLYPH.fear} +${fearGain}`);
            continue;
          }
          const delta = fight.app.debugFocusDeltas.get(id);
          if (delta !== undefined && delta < 0) {
            impacts++;
            expect(frame).toContain(`${FOCUS_GLYPH.shield}${focus.debuffLandedIds.includes(id) ? FOCUS_GLYPH.debuff : ""} -${-delta}`);
          }
        }
      }
      fight.app.tickReveal();
      await fight.renderOnce();
    }
    expect(impacts).toBeGreaterThan(0);
    expect(fearBeats).toBeGreaterThan(0);
  }, 30000);

  test("a unit hit three times wears each hit's number in turn, never their sum", async () => {
    const fight = await openFight();
    const { game, app } = fight;
    const combat = game.state.combat!;
    const goblin = getActorByRef(combat.combatants.find((c) => c.ref.kind === "monster")!.ref, game.ctx) as Monster;
    const caster = game.state.party[0]!;
    const threeHits: SkillDefinition = {
      id: "test-three-hits",
      name: "Three Hits",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 20, offenseMultiplierPercent: 0, hitCountRange: { min: 3, max: 3 } }],
      slot: 0,
      unlockLevel: 1,
    };
    combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
    const first = combat.log.length;
    runInSession(combat, caster.id, () => applySkillEffects(threeHits, caster, [goblin], combat, game.ctx, combat.log), { snapshot: () => snapshotCombatants(combat, game.ctx) });
    const hits = combat.log.slice(first).flatMap((e) => (e.hit ? [e.hit.amount] : []));
    expect(hits).toHaveLength(3);

    app.tickReveal(); // render once so the app picks up the new lines and starts revealing them
    await fight.renderOnce();
    expect(app.debugRevealActive).toBe(true);
    const seen: number[] = [];
    let guard = 0;
    while (app.debugRevealActive && guard++ < 400) {
      const match = fight.captureCharFrame().match(new RegExp(`${FOCUS_GLYPH.shield} -(\\d+)`));
      if (match && !app.debugRevealHolding) {
        const amount = Number(match[1]);
        if (seen.at(-1) !== amount) seen.push(amount);
      }
      app.tickReveal();
      await fight.renderOnce();
    }
    const compressed = hits.filter((hit, i) => i === 0 || hit !== hits[i - 1]);
    expect(seen).toEqual(compressed);
  }, 30000);

  test("the log names each hit when the marker steps to it, not before", async () => {
    const fight = await openFight();
    const { game, app } = fight;
    const combat = game.state.combat!;
    const goblin = getActorByRef(combat.combatants.find((c) => c.ref.kind === "monster")!.ref, game.ctx) as Monster;
    const caster = game.state.party[0]!;
    const threeHits: SkillDefinition = {
      id: "test-three-hits",
      name: "Three Hits",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 20, offenseMultiplierPercent: 0, hitCountRange: { min: 3, max: 3 } }],
      slot: 1,
      unlockLevel: 1,
    };
    combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
    runInSession(combat, caster.id, () => applySkillEffects(threeHits, caster, [goblin], combat, game.ctx, combat.log), { snapshot: () => snapshotCombatants(combat, game.ctx) });

    const hitLines = () => app.debugRunLog.filter((e) => e.hit !== undefined).length;
    app.tickReveal(); // render once so the app picks up the new lines and starts revealing them
    await fight.renderOnce();
    expect(app.debugRevealActive).toBe(true);
    // The session's first line is a hit, shown at once; the next two come a beat apart.
    const expectedAt = (tick: number) => [0, IMPACT_TICKS + HIT_BEAT_TICKS, IMPACT_TICKS + 2 * HIT_BEAT_TICKS].filter((due) => due <= tick).length;
    let tick = 0;
    expect(hitLines()).toBe(expectedAt(tick));
    while (app.debugRevealActive && tick < 60) {
      app.tickReveal();
      await fight.renderOnce();
      tick++;
      expect(hitLines()).toBe(expectedAt(tick));
    }
    expect(hitLines()).toBe(3);
  }, 30000);

  test("a hit that crit wears its number with a !, and one that did not does not", async () => {
    const fight = await openFight();
    const { game, app } = fight;
    const combat = game.state.combat!;
    const goblin = getActorByRef(combat.combatants.find((c) => c.ref.kind === "monster")!.ref, game.ctx) as Monster;
    const caster = game.state.party[0]!;
    const strike = (critChance: number): SkillDefinition => ({
      id: "test-strike",
      name: "Test Strike",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 20, offenseMultiplierPercent: 0, critChance }],
      slot: 1,
      unlockLevel: 1,
    });
    const markerOf = async (critChance: number) => {
      combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
      runInSession(combat, caster.id, () => applySkillEffects(strike(critChance), caster, [goblin], combat, game.ctx, combat.log), { snapshot: () => snapshotCombatants(combat, game.ctx) });
      app.tickReveal();
      await fight.renderOnce();
      let marker: string | null = null;
      let guard = 0;
      while (app.debugRevealActive && guard++ < 400) {
        const match = fight.captureCharFrame().match(new RegExp(`${FOCUS_GLYPH.shield} -(\\d+)(!?)`));
        if (match && !app.debugRevealHolding) marker = match[0];
        app.tickReveal();
        await fight.renderOnce();
      }
      return marker;
    };
    expect(await markerOf(1)).toMatch(/^⛨ -\d+!$/);
    expect(await markerOf(0)).toMatch(/^⛨ -\d+$/);
  }, 30000);

  test("a target with 24 HP left still reads every hit of a crit multi-hit at its full damage", async () => {
    const fight = await openFight();
    const { game, app } = fight;
    const combat = game.state.combat!;
    const goblin = getActorByRef(combat.combatants.find((c) => c.ref.kind === "monster")!.ref, game.ctx) as Monster;
    const caster = game.state.party[0]!;
    goblin.hp = 24;
    const threeHits: SkillDefinition = {
      id: "test-three-hits",
      name: "Three Hits",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 40, offenseMultiplierPercent: 0, critChance: 1, hitCountRange: { min: 3, max: 3 } }],
      slot: 1,
      unlockLevel: 1,
    };
    combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
    const first = combat.log.length;
    runInSession(combat, caster.id, () => applySkillEffects(threeHits, caster, [goblin], combat, game.ctx, combat.log), { snapshot: () => snapshotCombatants(combat, game.ctx) });
    const hits = combat.log.slice(first).flatMap((e) => (e.hit ? [e.hit.amount] : []));
    expect(hits).toHaveLength(3);
    expect(goblin.hp).toBe(0);

    app.tickReveal();
    await fight.renderOnce();
    const seen: string[] = [];
    let guard = 0;
    while (app.debugRevealActive && guard++ < 400) {
      const match = fight.captureCharFrame().match(new RegExp(`${FOCUS_GLYPH.shield} (-\\d+!?)`));
      if (match && !app.debugRevealHolding && seen.at(-1) !== match[1]) seen.push(match[1]!);
      app.tickReveal();
      await fight.renderOnce();
    }
    const expected = hits.map((hit) => `-${hit}!`).filter((text, i, all) => i === 0 || text !== all[i - 1]);
    expect(seen).toEqual(expected);
    expect(seen).not.toContain("-24!");
  }, 30000);

  test("a summon that took more than it had left reads each hit at its full damage, with its crit", async () => {
    const fight = await openFight();
    const { game, app } = fight;
    const combat = game.state.combat!;
    const goblin = getActorByRef(combat.combatants.find((c) => c.ref.kind === "monster")!.ref, game.ctx) as Monster;
    const owner = game.state.party[0]!;
    const clone: Summon = {
      id: `${owner.id}-test-clone-1`,
      ownerId: owner.id,
      archetypeId: "shadow-clone",
      name: "Test Clone",
      hp: 10,
      maxHp: 10,
      attack: 0,
      defense: 0,
      magicPower: 0,
      aggro: 0,
      speed: 1,
      activeStatusEffects: [],
      actionsTaken: 0,
      maxActions: 3,
    };
    game.ctx.summons.push(clone);
    combat.combatants.push({ ref: { kind: "summon", id: clone.id }, speed: clone.speed });
    const threeHits: SkillDefinition = {
      id: "test-three-hits",
      name: "Three Hits",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 40, offenseMultiplierPercent: 0, critChance: 1, hitCountRange: { min: 3, max: 3 } }],
      slot: 1,
      unlockLevel: 1,
    };
    combat.roundStartSnapshot = snapshotCombatants(combat, game.ctx);
    const first = combat.log.length;
    runInSession(combat, goblin.id, () => applySkillEffects(threeHits, goblin, [clone], combat, game.ctx, combat.log), { snapshot: () => snapshotCombatants(combat, game.ctx) });
    const hits = combat.log.slice(first).flatMap((e) => (e.hit ? [e.hit.amount] : []));
    expect(hits).toHaveLength(3);
    expect(clone.hp).toBe(0);

    app.tickReveal();
    await fight.renderOnce();
    const seen: string[] = [];
    let guard = 0;
    while (app.debugRevealActive && guard++ < 400) {
      // A unit whose summon took part also wears the summon glyph beside the shield.
      const match = fight.captureCharFrame().match(new RegExp(`${FOCUS_GLYPH.shield}${FOCUS_GLYPH.summon}? (-\\d+!?)`));
      if (match && !app.debugRevealHolding && seen.at(-1) !== match[1]) seen.push(match[1]!);
      app.tickReveal();
      await fight.renderOnce();
    }
    expect(seen).not.toContain("-10!");
    expect(seen).not.toContain("-10");
    expect(seen.length).toBeGreaterThan(0);
    for (const reading of seen) expect(reading).toMatch(/^-\d+!$/);
    expect(Number(seen[0]!.slice(1, -1))).toBe(hits[0]!);
  }, 30000);

  test("the party panel shows fear rounded down, so the number never runs ahead of its tier", async () => {
    const fight = await openFight();
    fight.game.state.party[0]!.survival.fear = 39.9;
    fight.game.state.party[1]!.survival.fear = 40;
    fight.mockInput.pressKey("b");
    await fight.renderOnce();
    fight.mockInput.pressEscape();
    await fight.renderOnce();
    const frame = fight.captureCharFrame();
    expect(frame).toContain("Fear 39 ");
    expect(frame).not.toContain("Fear 39 (");
    expect(frame).toContain(`Fear 40 (${t("ui.fearTier2")})`);
  });

  test("skipping reveals every line and drops the highlight in one step", async () => {
    const fight = await openFight();
    await playRound(fight);
    fight.mockInput.pressKey("1"); // any key skips
    await fight.renderOnce();
    expect(fight.app.debugRevealActive).toBe(false);
    expect(fight.app.debugFocus).toBeNull();
    expect(fight.captureCharFrame()).not.toContain(FOCUS_GLYPH.shield);
    expect(fight.app.debugRoomLog.length).toBe(fight.game.state.combat!.log.length);
  }, 30000);

  test("when the last session's hold ends the round is over for the screen too", async () => {
    const fight = await openFight({ duel: true });
    await playRound(fight);
    for (let i = 0; fight.app.debugRevealActive && i < 400; i++) fight.app.tickReveal();
    expect(fight.app.debugRevealActive).toBe(false);
    await fight.renderOnce();
    expect(fight.app.debugFocus).toBeNull();
    expect(fight.captureCharFrame()).not.toContain("Revealing");
  }, 30000);

  test("a quicksave during the reveal does not rewind HP, MP or coins to the start of the round", async () => {
    const fight = await openFight();
    await playRound(fight);
    for (let i = 0; i < 20 && fight.app.debugRevealActive; i++) fight.app.tickReveal();
    const before = fight.app.debugDisplaySnapshot;
    expect(fight.app.debugRevealActive).toBe(true);
    fight.mockInput.pressKey("s");
    await fight.renderOnce();
    expect(fight.app.debugRevealActive).toBe(true);
    expect(fight.app.debugDisplaySnapshot).toBe(before);
  }, 30000);

  test("the round that wipes the party is still narrated, although the combat is already gone", async () => {
    // Dying damage at round end finishes off whoever the goblins missed, so the wipe is certain.
    const fight = await openFight({ partyHp: 1, satiety: 0 });
    await playRound(fight);
    expect(fight.game.state.combat).toBeNull();
    let guard = 0;
    while (fight.app.debugRevealActive && guard++ < 600) {
      fight.app.tickReveal();
      await fight.renderOnce();
    }
    expect(fight.app.debugRoomLog.some((e) => e.text.includes("party has fallen"))).toBe(true);
  }, 30000);

  test("while the round that wipes the party is narrated, the monsters and the round stay on screen", async () => {
    const fight = await openFight({ partyHp: 1, satiety: 0 });
    await playRound(fight);
    expect(fight.game.state.combat).toBeNull();
    let frames = 0;
    let guard = 0;
    while (fight.app.debugRevealActive && guard++ < 600) {
      const frame = fight.captureCharFrame();
      expect(frame).toContain(t("ui.roundHeader", { round: 1 }));
      expect(frame).not.toContain(t("ui.exploring"));
      expect(frame).not.toContain(t("ui.notEncountered"));
      expect(frame).toContain(` ${monsterStyle(fight.game.ctx.monsters.at(-1)!).abbr} `);
      expect(count(frame, FOCUS_GLYPH.shield)).toBe(fight.app.debugFocus?.attackedIds.length ?? 0);
      frames++;
      fight.app.tickReveal();
      await fight.renderOnce();
    }
    expect(frames).toBeGreaterThan(1);
    expect(fight.captureCharFrame()).toContain(t("ui.exploring"));
  }, 30000);

  test("the cleared save slot is reported after the round that wiped the party", async () => {
    const fight = await openFight({ partyHp: 1, satiety: 0 });
    fight.game.currentSaveSlot = "slot1";
    await playRound(fight);
    let guard = 0;
    while (fight.app.debugRevealActive && guard++ < 600) {
      fight.app.tickReveal();
      await fight.renderOnce();
    }
    const texts = fight.app.debugRoomLog.map((e) => e.text);
    expect(texts.at(-1)).toBe(t("ui.saveDeletedMsg"));
    expect(texts.indexOf(t("combat.partyWiped"))).toBeGreaterThanOrEqual(0);
    expect(texts.filter((text) => text === t("ui.saveDeletedMsg"))).toHaveLength(1);
  }, 30000);

  test("a save loaded mid-fight does not replay the rounds already played", async () => {
    const { renderer, renderOnce } = await createTestRenderer({ width: 150, height: 62 });
    const game = new Game(7, PARTY);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const goblin = spawnMonster("goblin", 1);
    goblin.hp = goblin.maxHp = 500;
    game.ctx.monsters.push(goblin);
    room.monsterIds = [goblin.id];
    game.state.combat = startCombat(room.id, [goblin.id], game.ctx, false);
    for (const c of game.state.party) game.queue({ kind: "character", id: c.id }, c.unlockedSkillIds[0]!, [{ kind: "monster", id: goblin.id }]);
    game.resolve();
    expect(game.state.combat!.phase).toBe("command");
    const app = new App(renderer, game, { autoReveal: false });
    await renderOnce();
    expect(app.debugRevealActive).toBe(false);
    expect(app.debugRoomLog).toEqual([]);
  }, 30000);

  test("a save made on the combat-over screen does not replay the fight when loaded", async () => {
    const fight = await openFight();
    for (const g of fight.game.ctx.monsters) g.hp = 1;
    await playRound(fight);
    fight.mockInput.pressKey("1"); // skip the reveal
    await fight.renderOnce();
    expect(fight.app.debugUiState.kind).toBe("combatOver");
    fight.game.currentSaveSlot = "slot1";
    fight.mockInput.pressKey("s");
    await fight.renderOnce();

    const { renderer, renderOnce } = await createTestRenderer({ width: 150, height: 62 });
    const loaded = gameFromSave(loadSave("slot1"), "slot1");
    expect(loaded.state.combat!.phase).toBe("over");
    const app = new App(renderer, loaded, { autoReveal: false });
    await renderOnce();
    expect(app.debugUiState.kind).toBe("combatOver");
    expect(app.debugRevealActive).toBe(false);
    expect(app.debugRoomLog).toEqual([]);
  }, 30000);
});

describe("summoned adds", () => {
  /** The Monsters panel's text, read off its own columns so the Log beside it can't leak a name in. */
  const monstersPanel = (frame: string) => {
    const rows = frame.split("\n");
    const top = rows.findIndex((r) => r.includes(`─${t("ui.panelMonsters")}`));
    const left = rows[top]!.indexOf(`─${t("ui.panelMonsters")}`) - 1;
    const panel: string[] = [];
    for (let i = top + 1; i < rows.length && rows[i]![left] === "│"; i++) panel.push(rows[i]!.slice(left + 1));
    return panel.join("\n");
  };

  test("a dead add shows its tombstone for the session it died in, then leaves; a regular monster keeps its own", async () => {
    const { renderer, mockInput, renderOnce, captureCharFrame } = await createTestRenderer({ width: 150, height: 62, kittyKeyboard: true });
    const game = new Game(7, PARTY);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    const boss = spawnMonster("skeleton-guard", 1, { tier: "boss" });
    boss.hp = boss.maxHp = 5000;
    const add = spawnMonster("dungeon-rat", 1);
    add.summonerId = boss.id;
    add.hp = 1;
    const goblin = spawnMonster("goblin", 1);
    goblin.hp = 1;
    game.ctx.monsters.push(add, goblin, boss);
    room.monsterIds = [add.id, goblin.id, boss.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
    const app = new App(renderer, game, { autoReveal: false });
    await renderOnce();
    while (app.debugRevealActive) app.tickReveal();
    await renderOnce();
    const fight = { app, mockInput, renderOnce, captureCharFrame, game };
    expect(monstersPanel(captureCharFrame())).toContain(add.name);

    await playRound(fight);
    let tombstoneSeen = false;
    for (let guard = 0; app.debugRevealActive && guard < 2000; guard++) {
      app.tickReveal();
      await renderOnce();
      if (monstersPanel(captureCharFrame()).includes(t("ui.monsterDefeatedSuffix", { name: add.name }).trim())) tombstoneSeen = true;
    }
    expect(add.hp).toBeLessThanOrEqual(0);
    expect(goblin.hp).toBeLessThanOrEqual(0);
    expect(tombstoneSeen).toBe(true);
    const after = monstersPanel(captureCharFrame());
    expect(after).not.toContain(add.name);
    expect(after).toContain(t("ui.monsterDefeatedSuffix", { name: goblin.name }).trim());
    renderer.destroy();
  }, 30000);
});

describe("room log", () => {
  test("keeps at most 50 entries", async () => {
    const fight = await openFight();
    for (let i = 0; i < 80; i++) fight.app.pushToast(`note ${i}`);
    fight.app.tickReveal(); // the first tick renders, which queues the toasts
    for (let i = 0; i < 200 && fight.app.debugRevealActive; i++) fight.app.tickReveal();
    await fight.renderOnce();
    expect(fight.app.debugRoomLog.length).toBe(50);
    expect(fight.app.debugRoomLog.at(-1)!.text).toBe("note 79");
  }, 30000);

  test("walking into another room clears it but keeps the line that announces the new room", async () => {
    const { renderer, mockInput, renderOnce } = await createTestRenderer({ width: 150, height: 62 });
    const game = new Game(7, PARTY);
    game.state.combat = null;
    const app = new App(renderer, game, { autoReveal: false });
    await renderOnce();
    app.logInfo("left over from the first room");
    expect(app.debugRoomLog.map((e) => e.text)).toContain("left over from the first room");

    mockInput.pressKey("1"); // move through the first exit
    await renderOnce();
    for (let i = 0; i < 50 && app.debugRevealActive; i++) app.tickReveal();
    const texts = app.debugRoomLog.map((e) => e.text);
    expect(texts).not.toContain("left over from the first room");
    expect(texts).toContain(game.state.message);
  }, 30000);
});

describe("run log screen", () => {
  test("[l] opens the full run log, Esc returns, and the footer never offers [l] inside it", async () => {
    const fight = await openFight();
    fight.mockInput.pressKey("l");
    await fight.renderOnce();
    expect(fight.app.debugUiState.kind).toBe("fullLog");
    const frame = fight.captureCharFrame();
    expect(frame).toContain("Run log");
    expect(frame).toContain("[Esc] Back");
    expect(frame).not.toContain("[l] Log");

    await pressEscape(fight);
    expect(fight.app.debugUiState.kind).not.toBe("fullLog");
    expect(fight.captureCharFrame()).toContain("[l] Log");
  }, 30000);

  test("opened in the middle of a reveal, Esc closes the log and leaves the reveal running", async () => {
    const fight = await openFight();
    await playRound(fight);
    fight.mockInput.pressKey("l");
    await fight.renderOnce();
    expect(fight.app.debugUiState.kind).toBe("fullLog");
    await pressEscape(fight);
    expect(fight.app.debugUiState.kind).not.toBe("fullLog");
    expect(fight.app.debugRevealActive).toBe(true);
  }, 30000);

  test("keys that would save are swallowed inside the log screen", async () => {
    const fight = await openFight();
    fight.mockInput.pressKey("l");
    await fight.renderOnce();
    const before = fight.app.debugRunLog.length;
    for (const key of ["s", "q", "b", "1"]) {
      fight.mockInput.pressKey(key);
      await fight.renderOnce();
    }
    expect(fight.app.debugUiState.kind).toBe("fullLog");
    expect(fight.app.debugRunLog.length).toBe(before);
  }, 30000);

  test("keeps the latest 500 entries in order after skipping a reveal", async () => {
    const { app, mockInput, renderOnce } = await openFight();
    const entries = Array.from({ length: 600 }, (_, i) => `entry ${i}`);
    for (const text of entries) app.pushToast(text);
    app.tickReveal();
    expect(app.debugRevealActive).toBe(true);
    mockInput.pressKey("1");
    await renderOnce();
    expect(app.debugRevealActive).toBe(false);
    expect(app.debugRunLog.map((entry) => entry.text)).toEqual(entries.slice(-500));
  }, 30000);

  test("preserves run history across rooms while clearing the room log", async () => {
    const { app, game } = await openFight();
    game.state.combat = null;
    app.pushToast("first room");
    expect(app.debugRoomLog.at(-1)?.text).toBe("first room");
    const next = game.connectedRoomChoices()[0]!;
    next.cleared = true;
    game.move(next.id);
    expect(game.state.currentRoomId).toBe(next.id);
    app.pushToast("second room");
    expect(app.debugRoomLog.map((entry) => entry.text)).toEqual(["second room"]);
    expect(app.debugRunLog.slice(-2).map((entry) => entry.text)).toEqual(["first room", "second room"]);
  });
});
