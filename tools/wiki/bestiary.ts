import type { RecordRow } from "./catalog";
import { ABILITIES, deeperRares } from "../../src/data/abilities";
import { MONSTER_ARCHETYPES, MONSTER_SKILLS, getArchetype, getMonsterSkill, spawnMonster, getBossTelegraph } from "../../src/data/monsters";
import { getRace, getSubRace, getTrait, RACES, TRAITS, resolveRaceProfile } from "../../src/data/monsterRaces";
import { FOUNDER_FLOOR_DEPTH } from "../../src/data/endings";
import { BOSS_FLOOR_INTERVAL } from "../../src/data/levelGrowth";
import { ITEMS } from "../../src/data/items";
import { spriteForMonster } from "../../src/ui/sprites";
import type { MonsterTier, MonsterArchetype, SkillDefinition } from "../../src/types";
import { describeEffects } from "../docs-sync/effects";
import { effectLinks } from "./links";
import { growth, entry, heading, join, label, literal, spoiler, spriteSvg, table } from "./format";

export function monsterLink(m: MonsterArchetype, anchor = ""): string {
  return `[${m.finalBoss ? "Final boss" : literal(m.name)}](./${m.id}.md${anchor})`;
}

export function skillText(s: SkillDefinition): string {
  const effects = (s.effects ?? []).map(e => e.kind === "summonMonster" && e.monsterArchetypeId
    ? `Summon ${e.count ?? 1} × ${monsterLink(getArchetype(e.monsterArchetypeId))}`
    : literal(describeEffects([[e]], s.isMagic ? "MAG" : "ATK").join("; ")));
  return join([`**${label(s.target)}**` + (s.cooldownTurns ? ` · Cooldown · ${s.cooldownTurns} turns` : ""),
    s.usesPerCombat ? "Uses per fight · " + s.usesPerCombat : "", literal(s.description), effects.join(" · "), effectLinks(s.effects ?? [])]);
}

function profile(values: Record<string, number>): string {
  return Object.entries(values).filter(([, v]) => v).map(([k, v]) => label(k) + " " + v + "%").join(", ") || "—";
}

const skill = (id: string) => entry("monster-skills", getMonsterSkill(id));

function tierSkills(m: MonsterArchetype, tier: MonsterTier) {
  const ids = new Set<string>();
  function add(weights?: Record<string, number>, rules?: { weights: Record<string, number> }[]) {
    for (const table of [weights, ...(rules ?? []).map(r => r.weights)]) {
      for (const [id, weight] of Object.entries(table ?? {})) if (weight > 0 && id !== "basicAttack") ids.add(id);
    }
  }
  add(m.actionWeights?.[tier], m.weightRules?.[tier]);
  // Defensive normal monsters can use a self skill even at zero action weight.
  if (tier === "normal" && m.aiPattern === "defensive") {
    const self = m.skillIds.find(id => id in (m.actionWeights?.normal ?? {}) && getMonsterSkill(id).target === "self");
    if (self) ids.add(self);
  }
  for (const phase of m.phases ?? []) {
    if (phase.tier !== tier) continue;
    add(phase.weights, phase.weightRules);
    if (phase.onEnterSkillId) ids.add(phase.onEnterSkillId);
  }
  if (tier === "boss") {
    for (const [i, bar] of (m.bars ?? [{ hpMultiplier: 1 }]).entries()) {
      add(bar.weights, bar.weightRules);
      if (bar.onEnterSkillId) ids.add(bar.onEnterSkillId);
      const tell = getBossTelegraph(m, i);
      if (tell) ids.add(tell.skillId);
    }
  }
  return ids;
}

const publicSkills = new Set(MONSTER_ARCHETYPES.flatMap(m =>
  m.roles.flatMap(tier => tier === "boss" ? [] : [...tierSkills(m, tier)])));

export const bossOnly = (id: string) => !publicSkills.has(id);

/** A guard that no ability names drops from the whole catalog. */
function abilityDrops(m: MonsterArchetype): string {
  const tiers = m.roles.filter(t => t !== "normal").map(label);
  if (!tiers.length) return "";
  const own = ABILITIES.filter(a => a.archetypeIds?.includes(m.id)).map(a => entry("abilities", a));
  // The depth the guard first appears at, where the most Rares are still out of reach.
  const lent = deeperRares(Math.max(1, m.minFloor ?? 0)).length > 0;
  const catalogLink = "[Abilities and Memory](./abilities.md)";
  return `**Ability drops as ${tiers[0] === "Elite" ? "an" : "a"} ${tiers.join(" or ")}** · ` +
    (own.length
      ? [...own, "any Common from " + catalogLink, ...lent ? ["or a [Rare lent from deeper floors](./abilities.md#drops)"] : []].join(" · ")
      : "Any ability from " + catalogLink);
}

function monsterPage(m: MonsterArchetype, files: Map<string, string>): string {
  const race = resolveRaceProfile(m.race, m.subRace, m.traitIds ?? []);
  const trophies = ITEMS.filter(i => i.archetypeIds?.includes(m.id));
  const start = m.finalBoss ? FOUNDER_FLOOR_DEPTH : Math.max(1, m.minFloor ?? 1);

  const tiers = m.roles.map(tier => {
    const asset = `monster-${m.id}-${tier}.svg`;
    files.set("database/" + asset, spriteSvg(spriteForMonster(m.id, tier)));
    const stats = (depth: number) => {
      const s = spawnMonster(m.id, depth, { tier });
      return [depth, s.maxHp, s.attack, s.defense, s.speed, s.expReward];
    };
    const labels = [m.bars && tier === "boss" ? "First bar HP" : "HP", "Attack", "Defense", "Speed", "XP"];
    const rows: number[][] = [];
    for (let depth = start; depth <= FOUNDER_FLOOR_DEPTH; depth++) {
      const guard = depth % BOSS_FLOOR_INTERVAL === 0 ? "boss" : "elite";
      if (m.finalBoss || tier === "normal" || tier === guard) rows.push(stats(depth));
    }
    if (!rows.length) throw new Error(`No sample floors for ${m.id} (${tier})`);
    const series = rows.length > 1 ? growth("Floor", labels, rows) : "";
    const samples = rows.length <= 3 ? rows : [rows[0]!, rows[Math.floor(rows.length / 2)]!, rows.at(-1)!];
    const phases = m.phases?.filter(p => p.tier === tier).map(p =>
      `Below ${p.hpBelowPercent}% HP the attack pattern changes.` + (p.fillMeterOnEntry ? " The telegraph meter fills." : "") + (p.onEnterSkillId ? " Opens with " + skill(p.onEnterSkillId) + "." : ""));
    const bars = tier === "boss" ? (m.bars ?? [{ hpMultiplier: 1 }]).map((bar, i) => {
      const tell = getBossTelegraph(m, i);
      return join([`**Bar ${i + 1}** · HP × ${bar.hpMultiplier}`, bar.onEnterSkillId && (bar.protectedEntry === "buff" ? "Immediately · " : "On entry · ") + skill(bar.onEnterSkillId),
        bar.protectedEntry && "Cannot fall below 1 HP until the opening action.",
        bar.attackBonusPercent !== undefined && `Attack +${bar.attackBonusPercent}%`,
        tell && `Telegraph · ${skill(tell.skillId)} · Starting meter ${bar.startingMeter ?? 0}/${tell.meterLength}`]);
    }) : [];
    const actions = ["Basic attack", ...Array.from(tierSkills(m, tier), skill)];
    const body = join([actions.join(" · "), `![${label(tier)}](./${asset})`, series, series ? `<details><summary>Compare floors</summary>\n\n${table(["Floor", ...labels], samples)}\n\n</details>` : table(["Floor", ...labels], samples), ...phases ?? [], ...bars]);
    return `## ${label(tier)} {#${tier}}\n\n` + (tier === "boss" && !m.finalBoss ? spoiler(body) : body);
  });
  const body = join([literal(m.description), [entry("races", getRace(m.race)), m.subRace && literal(getSubRace(m.race, m.subRace).name),
    ...(m.traitIds ?? []).map(id => entry("races", getTrait(id))), label(m.attackRange), `[${label(m.aiPattern)}](./combat.md#targeting)`].filter(Boolean).join(" · "),
    `**Resists** · ${profile(race.resistPercent)}  \n**Weak to** · ${profile(race.weakPercent)}`,
    `Base HP ${m.baseHp} · Attack ${m.baseAttack} · Defense ${m.baseDefense} · Speed ${m.baseSpeed} · Accuracy ${m.baseAccuracy}`,
    trophies.length ? "**Trophies** · " + trophies.map(i => entry("items", i)).join(" · ") : "",
    abilityDrops(m),
    "Stats show how this enemy scales with depth. Its appearance also depends on the room and the encounter roll.", ...tiers]);
  return m.finalBoss ? "---\nsearch: false\noutline: false\n---\n\n# Final boss\n\n" + spoiler("**" + literal(m.name) + "**\n\n" + body) : "# " + literal(m.name) + "\n\n" + body;
}

export function bestiary(files: Map<string, string>) {
  for (const m of MONSTER_ARCHETYPES) {
    const path = "database/" + m.id + ".md";
    if (files.has(path)) throw new Error("Duplicate monster route " + path);
    files.set(path, monsterPage(m, files));
  }
  const users = (matches: (m: MonsterArchetype) => boolean) => MONSTER_ARCHETYPES.filter(matches).map(m => monsterLink(m)).join(" · ");
  function skillPage(s: SkillDefinition) {
    const owners = MONSTER_ARCHETYPES.flatMap(m => m.roles.filter(t => tierSkills(m, t).has(s.id))
      .map(t => monsterLink(m) + " (" + label(t) + ")"));
    return heading(s) + join([skillText(s), "Used by · " + owners.join(" · ")]);
  }
  return {
    monsters: ["## Boss {#boss}", spoiler(MONSTER_ARCHETYPES.filter(m => m.roles.includes("boss")).map(m =>
      `- ${monsterLink(m, m.finalBoss ? "" : "#boss")}`).join("\n"))],
    races: [...RACES.map(r => heading(r) + users(m => m.race === r.id)),
      ...TRAITS.map(t => heading(t) + join([Object.entries(t.profile.statBuff ?? {}).map(([k,v]) => label(k) + " " + v).join(" · "),
        t.profile.resistPercent && "Resists · " + profile(t.profile.resistPercent), users(m => !!m.traitIds?.includes(t.id))]))],
    "monster-skills": [
      ...MONSTER_SKILLS.filter(s => !bossOnly(s.id)).map(skillPage),
      "## Boss skills",
      spoiler(join(MONSTER_SKILLS.filter(s => bossOnly(s.id)).map(s => "#" + skillPage(s)))),
    ],
  };
}

export function monsterRows(): RecordRow[] {
  const rows: RecordRow[] = [];
  for (const m of MONSTER_ARCHETYPES) for (const tier of m.roles) {
    if (m.finalBoss) continue;
    const tags = [label(tier), getRace(m.race).name, label(m.attackRange)];
    let floor = Math.max(m.minFloor ?? 1, 1);
    if (tier === "boss") floor = Math.ceil(floor / BOSS_FLOOR_INTERVAL) * BOSS_FLOOR_INTERVAL;
    if (tier === "elite" && floor % BOSS_FLOOR_INTERVAL === 0) floor++;
    const stats = spawnMonster(m.id, floor, { tier });
    const summary = `Floor ${floor} / HP ${stats.maxHp} / Attack ${stats.attack} / Defense ${stats.defense} / Speed ${stats.speed}. ${m.description}`;
    const skills = Array.from(tierSkills(m, tier), id => getMonsterSkill(id).name).join(", ");
    rows.push({ id: m.id + "-" + tier, name: m.name, tags, summary, spoiler: tier === "boss", url: `/database/${m.id}.html#${tier}`,
      body: join([`![${literal(m.name)}](./monster-${m.id}-${tier}.svg)`, monsterLink(m, "#" + tier),
        skills && literal(skills)]) });
  }
  return rows;
}
