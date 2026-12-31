import type { AbilityEffect, ArtifactEffect, Character, CombatState, CounterId, CounterTrigger } from "../types";
import { isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { basicAttackRecovery, fightStateOf, mostWoundedOther, opponentLimit } from "./abilityFight";
import { shownDrill } from "./abilityDrill";
import { sealLeft } from "./abilitySeals";
import { releasesShell, shellLeft } from "./abilityShell";
import { pendingBlast, repeatOf } from "./abilityStrikes";
import { legacyCombatEffects } from "./artifacts";
import { healingReceivedMultiplier } from "./damageMath";
import { characterBaseStats } from "./party";

type Filler = Extract<AbilityEffect | ArtifactEffect, { kind: "counter" }>;

function fillers(hero: Character): Filler[] {
  return legacyCombatEffects(hero).filter((effect): effect is Filler => effect.kind === "counter");
}

export function counterValue(hero: Character, counter: CounterId, combat: CombatState): number {
  return combat.abilityFight?.[hero.id]?.counters?.[counter] ?? 0;
}

export function counterLimit(hero: Character, counter: CounterId): number {
  const named = fillers(hero).find((effect) => effect.counter === counter && effect.limit !== undefined);
  if (!named) return 0;
  const fill = named.limitOf ? Math.round((characterBaseStats(hero)[named.limitOf] * named.limit!) / 100) : named.limit!;
  return fill * counterFillCount(hero, counter);
}

export function counterFillCount(hero: Character, counter: CounterId): number {
  return legacyCombatEffects(hero).reduce((count, effect) => (effect.kind === "counterFills" && effect.counter === counter ? count * effect.count : count), 1);
}

/** Whether no new harmful status from an enemy can land on the hero. */
export function shutsOutHarm(hero: Character, combat: CombatState): boolean {
  return legacyCombatEffects(hero).some((effect) => effect.kind === "counterImmunity" && counterValue(hero, effect.counter, combat) >= counterLimit(hero, effect.counter));
}

/** Call once when `hitter`'s own action has hit an enemy: each hero counts once a round. */
export function noteHeroStruck(hitter: Character, party: readonly Character[], combat: CombatState): void {
  for (const bearer of party) {
    if (!fillers(bearer).some((effect) => effect.on === "heroStruck")) continue;
    const state = fightStateOf(bearer.id, combat);
    const seen = state.struckBy?.round === combat.roundNumber ? state.struckBy.heroIds : [];
    if (seen.includes(hitter.id)) continue;
    state.struckBy = { round: combat.roundNumber, heroIds: [...seen, hitter.id] };
    fillCounter(bearer, "heroStruck", combat);
  }
}

/** `units` is how many times `on` happened, the MP paid for "mpPaid" and "partyMpPaid" or the HP turned away for "overheal"; no more than `most` is stored. */
export function fillCounter(hero: Character, on: CounterTrigger, combat: CombatState, units = 1, most = Infinity): void {
  if (!hero.isAlive || isInert(hero)) return;
  for (const effect of fillers(hero)) {
    if (effect.on !== on) continue;
    const gain = ["mpPaid", "partyMpPaid", "overheal"].includes(on) ? Math.round((units * effect.amount) / 100) : units * effect.amount;
    const value = Math.min(counterLimit(hero, effect.counter), counterValue(hero, effect.counter, combat) + Math.max(0, Math.min(most, gain)));
    if (value > 0) (fightStateOf(hero.id, combat).counters ??= {})[effect.counter] = value;
  }
}

export function takeFromCounter(hero: Character, counter: CounterId, amount: number, combat: CombatState): void {
  const left = emptyCounter(hero, counter, combat) - amount;
  if (left > 0) (fightStateOf(hero.id, combat).counters ??= {})[counter] = left;
}

/** Returns what it held. */
export function emptyCounter(hero: Character, counter: CounterId, combat: CombatState): number {
  const held = counterValue(hero, counter, combat);
  delete combat.abilityFight?.[hero.id]?.counters?.[counter];
  return held;
}

/** The MP the hero's next basic attack would draw if it landed, after what the attack recovers by itself. */
export function counterDraw(hero: Character, combat: CombatState): number {
  const drawn = legacyCombatEffects(hero).find((effect) => effect.kind === "counterMp");
  if (!drawn) return 0;
  return Math.max(0, Math.min(counterValue(hero, drawn.counter, combat), hero.maxMp - hero.mp - basicAttackRecovery(hero)));
}

/** What the hero's next landed basic attack would heal from a counter, and how much of the counter that takes; null when nothing. */
export function pendingHeal(hero: Character, party: readonly Character[], combat: CombatState): { ally: Character; amount: number; counter: CounterId; drawn: number } | null {
  const pours = legacyCombatEffects(hero).find((effect) => effect.kind === "counterHeal");
  const held = pours ? counterValue(hero, pours.counter, combat) : 0;
  if (!pours || held === 0) return null;
  const ally = mostWoundedOther(hero, party);
  const amount = ally ? Math.min(ally.maxHp - ally.hp, Math.round(held * healingReceivedMultiplier(ally))) : 0;
  return ally && amount > 0 ? { ally, amount, counter: pours.counter, drawn: Math.min(held, Math.ceil(amount / healingReceivedMultiplier(ally))) } : null;
}

/** The strikes the hero's next basic attack would add if it landed, each at `percent` strength. */
export function addedStrikes(hero: Character, combat: CombatState): { count: number; percent: number } {
  const effects = legacyCombatEffects(hero);
  const extra = effects.find((effect) => effect.kind === "extraStrike");
  if (!extra) return { count: 0, percent: 0 };
  const count = effects.reduce((total, effect) => (effect.kind === "counterStrikes" ? total + counterValue(hero, effect.counter, combat) : total), 1);
  return { count, percent: extra.percent };
}

/** What a landed basic attack would set off, for its row on the skill list. */
export function basicAttackRelease(hero: Character, party: readonly Character[], combat: CombatState | null): string | null {
  if (!combat) return null;
  const draw = counterDraw(hero, combat);
  if (draw > 0) return t("ui.releaseDraw", { amount: draw });
  const blast = pendingBlast(hero, combat);
  if (blast) return t(`${blast.widened ? "ui.releaseBlastWidened" : "ui.releaseBlast"}.${blast.counter}`, { points: blast.points });
  const heal = pendingHeal(hero, party, combat);
  if (heal) return t("ui.releaseHeal", { target: heal.ally.name, amount: heal.amount });
  if (releasesShell(hero)) return t("ui.releaseShell");
  const { count } = addedStrikes(hero, combat);
  return count > 0 ? t("ui.releaseStrikes", { count: count + 1 }) : null;
}

export function shownCounter(hero: Character, combat: CombatState | null): { name: string; value: number; max: number } | null {
  const [holdLimit] = combat ? legacyCombatEffects(hero).flatMap((effect) => (effect.kind === "holdStatus" && effect.limit !== undefined ? [effect.limit] : [])) : [];
  if (holdLimit !== undefined) return { name: t("ui.heldStatuses"), value: combat!.abilityFight?.[hero.id]?.heldStatuses?.length ?? 0, max: holdLimit };
  const repeat = combat && repeatOf(hero);
  if (repeat) return { name: t("ui.pulse"), value: (combat!.abilityFight?.[hero.id]?.actionsTaken ?? 0) % repeat.every, max: repeat.every };
  if (combat && legacyCombatEffects(hero).some((effect) => effect.kind === "afterimage")) {
    return { name: t("ui.afterimage"), value: combat.abilityFight?.[hero.id]?.afterimage ? 1 : 0, max: 1 };
  }
  const shell = combat?.abilityFight?.[hero.id]?.shell;
  if (shell) return { name: t("ui.shell"), value: shellLeft(hero), max: shell.max };
  const limit = combat ? opponentLimit(hero) : 0;
  if (limit > 0) return { name: t("ui.form"), value: combat!.abilityFight?.[hero.id]?.opponent?.form ?? 0, max: limit };
  const drill = combat && shownDrill(hero, combat);
  if (drill) return drill;
  const seal = combat?.abilityFight?.[hero.id]?.seals?.[hero.id];
  if (seal) return { name: t("ui.seal"), value: sealLeft(hero), max: seal.max };
  const effects = combat ? legacyCombatEffects(hero) : [];
  if (effects.some((effect) => effect.kind === "order")) {
    const state = combat!.abilityFight?.[hero.id];
    const [every] = effects.flatMap((effect) => (effect.kind === "orderToAll" ? [effect.every] : []));
    if (every !== undefined) return { name: t("ui.orders"), value: state?.ordersCarried ?? 0, max: every };
    return { name: t("ui.order"), value: state?.order ? 1 : 0, max: 1 };
  }
  const counter = combat && fillers(hero)[0]?.counter;
  if (!counter) return null;
  return { name: t(`ability.counter.${counter}`), value: counterValue(hero, counter, combat), max: counterLimit(hero, counter) };
}
