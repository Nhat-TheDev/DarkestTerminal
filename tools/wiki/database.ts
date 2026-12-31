import { ABILITIES } from "../../src/data/abilities";
import { ARTIFACTS, formatArtifactEffect, getArtifact, getArtifactAtGrade } from "../../src/data/artifacts";
import { ITEMS, formatItemEffect, getItem } from "../../src/data/items";
import { getBarterEntry } from "../../src/data/barter";
import { describeBarterBuff } from "../../src/ui/screens/runner";
import { EVENTS, plainEventText } from "../../src/data/events";
import { FORMS, formatFormMechanics } from "../../src/data/forms";
import { MONSTER_SKILLS, getArchetype } from "../../src/data/monsters";
import { PERSONALITIES } from "../../src/data/personalities";
import { RELIGIONS } from "../../src/data/religions";
import { getSummonArchetype, SUMMON_ARCHETYPES, SUMMON_CASTS, SUMMON_SKILLS } from "../../src/data/summons";
import { STATUS_EFFECTS, getStatusEffect, statusDisplayName, formatStatusEffectMechanics } from "../../src/data/statusEffects";
import { spriteForEvent, spriteForForm, spriteForSummon, spriteForTemple } from "../../src/ui/sprites";
import type { CharacterClass, SkillEffect } from "../../src/types";
import { burst, formula } from "../docs-sync/generators/minions";
import { abilityEntries, abilityStatuses } from "./abilities";
import { bossOnly, bestiary, monsterLink, skillText } from "./bestiary";
import { entry, heading, join, label, literal, spoiler, spriteSvg } from "./format";
import { guides } from "./guides";
import { effectLinks, statusIds } from "./links";
import { BALANCE } from "../../src/data/balanceConfig";
import { buybackPrice } from "../../src/engine/events/runner";
import { validate } from "./validate";

const groups = {
  "How to play": { guide: "Getting started", combat: "Combat and growth", dungeon: "Dungeon and survival", economy: "Economy and drops" },
  "Equipment": { items: "Items and barter", artifacts: "Artifacts and forging" },
  "Bestiary": { monsters: "Monsters by tier", "monster-skills": "Monster skills", races: "Races and traits" },
  "Party and effects": { abilities: "Abilities and Memory", statuses: "Status effects", summons: "Summons", forms: "Forms", personalities: "Personalities" },
  "Exploration": { events: "Events", temples: "Temples and faith", lore: "Journal and endings" },
};

export const sections = Object.entries(groups).map(([text, pages]) => ({
  text, items: Object.entries(pages).map(([textKey, text]) => ({ text, link: "/database/" + textKey })),
}));

function statusLink(id: string) {
  return entry("statuses", { id, name: statusDisplayName(getStatusEffect(id)) });
}

function statuses(heroes: CharacterClass[]) {
  const sources = new Map<string, Set<string>>();
  const secret = new Map<string, Set<string>>();
  function record(id: string, source: string, target = sources) {
    getStatusEffect(id);
    if (!target.has(id)) target.set(id, new Set());
    target.get(id)!.add(source);
  }
  function scan(source: string, effects?: SkillEffect[], target = sources) {
    const add = (id: string, text: string) => record(id, text, target);
    for (const e of effects ?? []) {
      const before = e.onReaction?.precededBy;
      if (before) add(before.statusEffectId, `On reaction · ${source} · ${before.durationTurns} turns`);
      if (e.onHitStatus) add(e.onHitStatus.statusEffectId, `On hit · ${source} · ${e.onHitStatus.durationTurns} turns`);
      for (const choice of e.formChoices ?? []) add(choice.buffStatusId, "On shift · " + source);
      if (e.kind !== "placeFieldStatus" && e.kind !== "applyStatusEffect" && e.kind !== "removeStatusEffect") continue;
      for (const id of statusIds(e)) add(id, (e.kind === "removeStatusEffect" ? "Removed by" : "Applied by") + " · " + source +
        (e.durationTurns ? ` · ${e.durationTurns} ${e.durationTurns === 1 ? "turn" : "turns"}` : ""));
    }
  }
  for (const hero of heroes) for (const s of hero.skills) {
    const source = `[${literal(hero.name)} · ${literal(s.name)}](../heroes/${hero.id}.md#skill-${s.id})`;
    if (s.ranks?.length) for (const r of s.ranks) scan(source + " rank " + r.rank, r.effects ?? s.effects);
    else scan(source, s.effects);
  }
  for (const s of MONSTER_SKILLS) scan(entry("monster-skills", s), s.effects, bossOnly(s.id) ? secret : sources);
  for (const s of SUMMON_SKILLS) {
    scan(entry("summons", s), s.effects);
    if (s.fieldAfterCast) record(s.fieldAfterCast.statusEffectId, "After cast · " + entry("summons", s));
  }
  for (const a of SUMMON_ARCHETYPES) {
    if (a.basicAttackOnHit) record(a.basicAttackOnHit.statusEffectId, "Basic attack · " + entry("summons", a));
  }
  for (const c of SUMMON_CASTS) {
    if (c.onDeath?.statusEffectId) record(c.onDeath.statusEffectId, "On death · " + entry("summons", getSummonArchetype(c.archetypeId)));
  }
  for (const i of ITEMS) scan(entry("items", i), i.effects);
  for (const a of ARTIFACTS) {
    for (const rule of a.rules ?? []) for (const op of rule.operations) {
      if ("statusEffectId" in op && op.statusEffectId) record(op.statusEffectId, "Related artifact · " + entry("artifacts", a));
    }
  }
  for (const a of ABILITIES) {
    for (const [id, level] of abilityStatuses(a)) record(id, "Applied by · " + entry("abilities", a) + (level ? ` · from +${level}` : ""));
  }
  const exclusive = STATUS_EFFECTS.filter(s => secret.has(s.id) && !sources.has(s.id));
  const publicStatuses = STATUS_EFFECTS.filter(s => !exclusive.includes(s));
  function section(s: typeof STATUS_EFFECTS[number], concealed: boolean) {
    const hidden = [...secret.get(s.id) ?? []].map(text => "- " + text).join("\n");
    return heading({ id: s.id, name: statusDisplayName(s) }) + join([
      literal(s.description), literal(formatStatusEffectMechanics(s)),
      [...sources.get(s.id) ?? []].map(text => "- " + text).join("\n"),
      hidden && !concealed ? spoiler(hidden) : hidden,
    ]);
  }
  return {
    publicStatuses,
    pages: ["Sources below cover explicit effects. A skill can roll different ranks, and a general cleanse may remove several effects.",
      ...publicStatuses.map(s => section(s, false)),
      ...(exclusive.length ? ["## Boss effects", spoiler(join(exclusive.map(s => "#" + section(s, true))))] : [])],
  };
}

export function database(files: Map<string, string>, heroes: CharacterClass[]) {
  function image(id: string, sprite: Parameters<typeof spriteSvg>[0] | null) {
    if (!sprite) return "";
    files.set("database/" + id + ".svg", spriteSvg(sprite));
    return `![](./${id}.svg)`;
  }
  const heroLinks = (matches: (h: CharacterClass) => boolean) => heroes.filter(matches)
    .map(h => `[${literal(h.name)}](../heroes/${h.id}.md)`).join(" · ");
  const choices = {
    instantReward: "Inspect the find and take the reward.",
    combatReward: "Fight the guardians for a reward.",
    artifactShop: "Buy an artifact or pay to refresh the selection.",
    hpGamble: `Give ${BALANCE.events.bloodAltarHpPercent}% of a hero's maximum HP for an artifact. The hero must survive the payment.`,
    cursedOffer: "Take the offered artifact or walk away. It may be cursed.",
    pairedOffer: "Choose one of the two artifacts.",
    artifactSacrifice: "Give up an equipped artifact for a roll of at least the same rarity.",
    fortuneExchange: "Pay coins to exchange an equipped artifact, even a cursed one, for a roll of at least its rarity.",
    rescueGamble: `Pay ${BALANCE.events.collapsedFloorHpPercent}% of maximum HP to attempt a rescue. Success grants an artifact. Chance of success · ${BALANCE.events.collapsedFloorSuccessChance * 100}%.`,
    coinGamble: "Wager coins at the gambling den.",
    guardPair: "Fight two elites for a chest of Stardust, or leave.",
    scripted: "Decide whether to pay the toll before entering the dungeon.",
  };
  const effects = statuses(heroes);
  const guidePages = guides();
  const pages: Record<string, string[]> = {
    ...guidePages, ...bestiary(files),
    abilities: abilityEntries(heroes),
    statuses: effects.pages,
    items: ITEMS.map(i => {
      const trophy = i.archetypeIds?.length;
      const price = buybackPrice(i);
      return heading(i) + join([`**${label(i.tier)}** · ${trophy ? "Trophy" : i.campKit ? "Camp" : "Consumable"}`,
        literal(i.description), literal(formatItemEffect(i)), effectLinks(i.effects),
        price === null ? "Runner refuses this item." : `Runner pays ${price} coins.`,
        trophy ? "Dropped by · " + i.archetypeIds!.map(id => monsterLink(getArchetype(id))).join(" · ") : "",
        trophy ? `Trade ×${getBarterEntry(i.id).cost} · ${literal(describeBarterBuff(i.id))}` : ""]);
    }),
    artifacts: [`At the Ashen Forge, choose an eligible artifact worn by a living hero. Spend coins or another eligible artifact of the same rarity. Either payment risks the target. Success · ${BALANCE.artifacts.forgeSuccessPercent}%. Destruction · ${BALANCE.artifacts.forgeDestructionPercent}%.`,
      ...ARTIFACTS.map(a => heading(a) + join([
      "**" + label(a.rarity) + "**" + (a.isCursed ? " · Cursed" : ""), literal(a.description),
      literal(formatArtifactEffect(a)), a.upgradeProfile ? `**Forged** · ${BALANCE.artifacts.forgeCoinFees[a.rarity]} coins · ${literal(formatArtifactEffect(getArtifactAtGrade(a.id, 1)))}` : "Cannot be forged.",
      a.restrictedDropSources && "Restricted sources · " + a.restrictedDropSources.map(label).join(" · ")]))],
    personalities: PERSONALITIES.map(p => heading({ id: p.id, name: label(p.id) }) + join(["The darker voice appears in the journal when " + (p.badWhen.match === "all" ? "all" : "any") + " of these conditions hold.",
      p.badWhen.when.map(c => "- " + label(c.kind) + ("value" in c ? " " + c.value : "fraction" in c ? " " + Math.round(c.fraction * 100) + "%" : "")).join("\n"),
      heroLinks(h => h.personalityId === p.id)])),
    forms: FORMS.map(f => heading(f) + join([!!f.spriteId && image("form-" + f.spriteId, spriteForForm(f.spriteId)), literal(f.description), literal(formatFormMechanics(f))])),
    summons: [...SUMMON_ARCHETYPES.map(a => heading(a) + join([
      image("summon-" + a.id, spriteForSummon(a.id)), `Speed ${a.speed} · ${label(a.attackRange)}`,
      a.basicAttackOnHit && `Basic attack · ${a.basicAttackOnHit.chance * 100}% base chance of ${statusLink(a.basicAttackOnHit.statusEffectId)} for ${a.basicAttackOnHit.durationTurns} turns`,
      ...SUMMON_CASTS.filter(c => c.archetypeId === a.id).map(c => {
        const h = heroes.find(hero => hero.skills.some(s => s.id === c.skillId));
        const s = h?.skills.find(s => s.id === c.skillId);
        return join([h && s && `[${literal(s.name)}](../heroes/${h.id}.md#skill-${s.id}) · Level ${s.unlockLevel}`,
          `Actions ${c.maxActions} · Aggro ${c.aggro}`, c.lifeTurns ? `Lifetime · ${c.lifeTurns} rounds` : "",
          c.onDeath && "On death · " + literal(burst(c.onDeath)) + (c.onDeath.statusEffectId ? " · " + statusLink(c.onDeath.statusEffectId) : ""),
          Object.entries(c.stat).map(([k,v]) => "- " + label(k) + " · " + literal(formula(v))).join("\n")]);
      }),
      SUMMON_SKILLS.filter(s => a.signatureSkillIds?.includes(s.id)).map(s => entry("summons", s)).join(" · ")])),
      ...SUMMON_SKILLS.map(s => heading(s) + join([skillText(s), s.fieldAfterCast && `After casting · ${statusLink(s.fieldAfterCast.statusEffectId)} × ${s.fieldAfterCast.count} for ${s.fieldAfterCast.durationTurns} turns`]))],
    temples: [`A boon costs ${BALANCE.temple.boon.faithCost} Faith and lasts for this floor.`,
      ...RELIGIONS.map(r => heading(r) + join([image("temple-" + r.id, spriteForTemple(r.id)),
      literal(r.templeDescription), "Boon · " + (r.boon.emphasis ? label(r.boon.emphasis) : "Balanced") + (r.boon.recoversHpMp ? ` · Restores ${BALANCE.temple.boon.recoveryPerRoom * 100}% HP and MP per room, ${BALANCE.temple.boon.matchingRecoveryPerRoom * 100}% for followers` : ""),
      heroLinks(h => h.religionId === r.id)]))],
    events: EVENTS.map(e => {
      const rewards = [e.guaranteedArtifactId && entry("artifacts", getArtifact(e.guaranteedArtifactId)),
        ...e.guaranteedItems?.map(i => entry("items", getItem(i.itemId)) + " ×" + i.count) ?? []].filter(Boolean);
      return heading(e) + join([image("event-" + e.id, spriteForEvent(e.id)),
        [label(e.tier), label(e.kind), e.minFloorDepth && "From floor " + e.minFloorDepth].filter(Boolean).join(" · "),
        literal(plainEventText(e.description.replaceAll("{{class}}", "a former companion’s"))),
        spoiler(join([choices[e.kind], rewards.length ? "Guaranteed rewards · " + rewards.join(" · ") : ""]))]);
    }),
  };
  const catalogs: Record<string, { id: string; name: string; group?: string }[]> = {
    abilities: ABILITIES.map(a => ({ id: a.id, name: a.name, group: label(a.rarity) })),
    items: ITEMS.map(i => ({ id: i.id, name: i.name, group: label(i.tier) })),
    artifacts: ARTIFACTS.map(a => ({ id: a.id, name: a.name, group: label(a.rarity) })),
    statuses: effects.publicStatuses.map(s => ({ id: s.id, name: statusDisplayName(s), group: s.stackable ? "Stackable" : "Non-stacking" })),
    "monster-skills": MONSTER_SKILLS.filter(s => !bossOnly(s.id)).map(s => ({ id: s.id, name: s.name, group: label(s.target) })),
    events: EVENTS.map(e => ({ id: e.id, name: e.name, group: label(e.tier) })),
  };
  for (const { items } of sections) for (const { text, link } of items) {
    const key = link.split("/").pop()!;
    const path = link.slice(1) + ".md";
    if (files.has(path)) throw new Error("Duplicate wiki route " + path);
    const hidden = ["lore"].includes(key);
    const meta = hidden ? "---\nsearch: false\n---\n\n" : key === "abilities" ? "---\noutline: [2, 3]\n---\n\n" : "";
    const rows = catalogs[key];
    const lookup = rows ? `<Catalog :entries='${JSON.stringify(rows).replaceAll("&", "&amp;").replaceAll("'", "&#39;").replaceAll("<", "&lt;")}' />` : "";
    files.set(path, meta + join(["# " + text, ...(key === "abilities" ? [...guidePages.abilities, "## Find an ability"] : []), lookup, ...pages[key]!]) + "\n");
  }
  validate(files);
}
