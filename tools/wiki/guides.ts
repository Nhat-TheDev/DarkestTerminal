import { MAX_ABILITY_LEVEL } from "../../src/data/abilities";
import { TROPHY_TIERS } from "../../src/data/shopStock";
import { shopPrice } from "../../src/engine/events/runner";
import { BALANCE } from "../../src/data/balanceConfig";
import { ENDING_CHECKPOINT_FLOOR_DEPTH, FOUNDER_FLOOR_DEPTH } from "../../src/data/endings";
import { FLOOR_MILESTONE_INTERVAL, FLOOR_MILESTONE_OMENS } from "../../src/data/floorMilestones";
import { JOURNAL_FRAGMENTS, JOURNAL_PAGES } from "../../src/data/journal";
import { EVENTS, getEvent } from "../../src/data/events";
import { loadDocsData } from "../docs-sync/data";
import { coinDropByTier } from "../docs-sync/generators/coinDropByTier";
import { shopOdds } from "../docs-sync/generators/shopOdds";
import { rarityOdds } from "../docs-sync/generators/rarityOdds";
import { targetingProfiles, targetingRankScores } from "../docs-sync/generators/targeting";
import { formatPercent, formatRange, formatRounded } from "../docs-sync/format";
import { entry, join, label, literal, spoiler, table } from "./format";

export function guides() {
  const data = loadDocsData();
  const { party, combat, survival, items, floorGeneration: floor } = BALANCE;
  const odds = (generator: typeof shopOdds, step: number) => {
    const bands = Array.from({ length: Math.ceil(ENDING_CHECKPOINT_FLOOR_DEPTH / step) }, (_, i) => 1 + i * step).join(",");
    const { columns, rows } = generator.generate(data, { part: "odds", bands });
    return table(columns, rows);
  };
  const coins = coinDropByTier.generate(data, {});
  const profiles = targetingProfiles.generate(data, {});
  const scores = targetingRankScores.generate(data, {});
  return {
    abilities: abilityGuide(),
    guide: [`## Installation

On macOS or Windows with Node.js installed, run \`npx darkest-terminal\`. The first launch downloads the game. For a source checkout, run \`bun install\` followed by \`bun run start\`.

## Your first party

Press any key at the title screen. Choose **Start** and a save slot. Browse with ← and →, recruit with Enter and undo the last pick with Esc. Choose ${party.size} different [heroes](../index.md#heroes). Each recruit then takes one [ability](./abilities.md).

Start with someone who can protect a wounded ally and someone who can heal. Check the **Level** column in [Skills](../skills.md) before counting on a particular attack. A late unlock won't help in the first room.

## Your first floor

After the Gatekeeper, look ahead for a rest room. If two routes meet again, compare how many fights stand between you and that rest. Keep a healing item for a round when your healer needs to act elsewhere. A fallen party ends the run.

## Controls

| Key | Action |
| --- | --- |
| Number keys | Choose a route, action or target from the footer |
| Any key during playback | Finish the round log, then press again to continue |
| ↑ / ↓ | Scroll the combat log |
| L | Read the run log |
| B / P / V | Inspect party, map or monsters |
| J | Read the journal |
| M | Read Memory, from floor 1 |
| S / Q | Quicksave or pause |

Continue with [combat](./combat.md) or [dungeon survival](./dungeon.md).`],
    combat: [`## Turn order

Queue an action for each living hero. The round resolves from highest to lowest speed plus initiative bonuses. A non-summoning buff skill adds ${combat.buffInitiativeBonus} initiative on top of its own bonus. Check whether a shield will land before the incoming hit.

## Damage and defense

Attack and magic power feed the corresponding skill multipliers. For an offense value O against defense D, the defense step gives **O × (1 − ${combat.maxDefenseReductionPercent}% × D² / (D² + G²)) − D / ${combat.defenseMitigationY}**. G is ${combat.defenseGroundBase} plus defense growth through the current floor. Other modifiers and rounding can change the final hit. Check [races](./races.md) for resistances and [statuses](./statuses.md) for temporary effects.

## Targeting {#targeting}

A monster's pattern weights several factors. High aggro draws attention, but a wounded or frightened ally can still be the preferred target. The tables show targeting weights and rank scores.`,
      table(profiles.columns.slice(0,-1), profiles.rows.map(row => row.slice(0,-1))), table(scores.columns, scores.rows),
      "## Growth\n\nHeroes share a level. Open a [hero](../index.md#heroes) for stats at each skill unlock. Monster stats grow with floor depth and tier. Compare the example floors in the [bestiary](./monsters.md)."],
    dungeon: [`## Routes and rooms

Each route runs from the entrance to the floor guard through ${floor.minRouteRooms}–${floor.maxRouteRooms} rooms. Branches rejoin. A hidden room reveals its type on entry. Plan for ${floor.minRestRoomsPerRoute}–${floor.maxRestRoomsPerRoute} rests and at least ${floor.minEventRoomsPerRoute} [events](./events.md). The usual event cap is ${floor.commonMaxEventRoomsPerRoute}. On event-heavy floors it rises to ${floor.maxEventRoomsPerRoute}.

## Hunger and fear

Combat costs ${survival.satietyDrainCombat} satiety and events cost ${survival.satietyDrainEvent}. Below ${survival.exhaustedThreshold}, exhaustion weakens a hero. Below ${survival.dyingThreshold}, hunger costs HP each round. Camp restores ${survival.campSatietyRestore} satiety. Check supplies before taking a longer branch.

Fear rises faster below ${formatPercent(survival.fearLowHpThresholdFraction)} HP. At rest, chatting relieves ${survival.chatFearRelief} fear. Choose food and drink when hunger is the nearer danger.

## Milestones {#milestones}

An omen appears every ${FLOOR_MILESTONE_INTERVAL} floors. Some leave traces in the [journal](./lore.md).`,
      spoiler(FLOOR_MILESTONE_OMENS.map(o => "- " + literal(o.text)).join("\n"))],
    economy: [`## Coins and drops

The party starts with ${party.startingCoins} coins. Keep some for the Runner at rest. Trade [trophies](./items.md) for buffs in the next elite or boss fight.

Elites and Bosses also give Stardust and may drop an [ability](./abilities.md).

An item roll succeeds ${formatPercent(items.itemDropChance)} of the time. When the monster has trophies, ${formatPercent(items.trophyDropShare)} of successful rolls draw from its trophy pool. The rest draw general items.`,
      table(coins.columns, coins.rows.map(([group, range]) => [String(group).replace(/^`powerTier: "(.*)"`$/, "$1"), range!])), "## Shop stock\n\nRead each row as relative weights in the order shown. C means common, U uncommon, R rare, Un unique, E epic and L legendary.",
      table(["Tier", "Single", "Lot of " + BALANCE.runner.lotSize], TROPHY_TIERS.map(tier => [tier, shopPrice(tier, false), shopPrice(tier, true)])),
      odds(shopOdds, BALANCE.shop.floorsPerStep), "## Artifact rarity\n\nWeights run from common through rare and unique to epic. See [artifacts](./artifacts.md) for individual restrictions and forge upgrades.",
      odds(rarityOdds, BALANCE.artifacts.floorsPerStep)],
    lore: ["The journal connects fragments from encounters and floor omens. Open a page to see the evidence behind its questions.",
      ...JOURNAL_PAGES.map(p => headingForPage(p.title, p.lines)),
      "## Endings", spoiler(`Floor ${ENDING_CHECKPOINT_FLOOR_DEPTH} is the checkpoint. Taking ${BALANCE.events.freeTakenThreshold} or more free rewards without paying at an altar or sacrificing an artifact can leave only the exit. Declining a blood payment after ${BALANCE.events.bloodDebtThreshold3} payments can do the same. Otherwise, reaching the highest camp reflection tier opens the full choice. With less evidence, the options are Stay and Let Go. The Founder waits on floor ${FOUNDER_FLOOR_DEPTH}.`)],
  };
}

function abilityGuide(): string[] {
  const { abilities, party } = BALANCE;
  const rarities = ["common", "rare", "unique", "epic"] as const;
  const guards = ["elite", "boss"] as const;
  const levels = Array.from({ length: MAX_ABILITY_LEVEL }, (_, i) => i + 1);
  const chest = entry("events", EVENTS.find(e => e.kind === "guardPair")!);
  const odds = guards.flatMap(source => (["atDepth1", "atDepthCap"] as const).map(end => {
    const weights = abilities.rarityWeightsByDepth[source][end];
    const total = rarities.reduce((sum, r) => sum + weights[r], 0);
    const floors = end === "atDepth1" ? "1" : abilities.depthCap + " and deeper";
    return [label(source), floors, ...rarities.map(r => formatRounded(weights[r] / total * 100) + "%")];
  }));
  const steps = [...new Set(rarities.flatMap(r => abilities.changeCost[r].map(s => s.fromLevel)))].sort((a, b) => a - b);
  const spans = steps.map((from, i) => {
    const to = (steps[i + 1] ?? MAX_ABILITY_LEVEL + 1) - 1;
    return from === to ? "+" + from : `+${from} to +${to}`;
  });
  return [`## How abilities work

### Choosing

Each hero can carry one ability. You pick it right after recruiting the hero. On a slot's first run the list holds every Common, and your ${party.size} picks go into Memory when the run starts. After that the list holds what Memory holds, and you can press 0 to go without. No two heroes can carry the same ability. A &#42; marks one that suits the class.

### Drops {#drops}

Every Elite and Boss gives Stardust and may drop an ability.`,
    table(["Guard", "Ability chance", "Stardust"], guards.map(source => [label(source), formatPercent(abilities.dropChance[source]),
      literal(formatRange(abilities.stardustPerGuard[source].min, abilities.stardustPerGuard[source].max))])),
    "Any guard can drop a Common. Each Rare, Unique and Epic has its own guards, named in its entry below.",
    `When a Rare drops, it is the guard's own ${formatPercent(abilities.ownRareShare)} of the time. Otherwise it is the Rare of a guard that only appears on deeper floors. Once no such guard is left, it is always the guard's own.`,
    table(["Guard", "Floor", ...rarities.map(label)], odds),
    "If a guard has nothing left to give of a rarity, the other rarities share its chance.",
    spoiler(`The two Elites in ${chest} drop no ability. They leave a chest of Stardust instead.`),
    `### Levels

An ability runs from +0 to +${MAX_ABILITY_LEVEL}. A second copy is kept as a spare. Merging a spare raises the level by one. Most levels only raise the numbers. At +3 and +5 an ability may also learn something new, and its entry says what. An ability stops dropping once its level and spares together reach +${MAX_ABILITY_LEVEL}.

### Stardust

Merging and changing a hero's ability both take Stardust. Elites, Bosses and the copies you let go leave some. It stays in Memory between runs. A merge takes one spare and the Stardust below. It never fails.`,
    table(["Rarity", ...levels.map(level => "To +" + level)], rarities.map(r => [label(r), ...abilities.mergeCost[r]])),
    `### Rest stop

After each floor guard, and after the camp and the forge if they open, you reach a rest stop. There you can merge, change a hero's ability and let copies go, as often as you like. Heroes can also exchange Artifacts there. Nothing there heals.

A change gives a living hero an ability from Memory, at Memory's level. The one put down stays in Memory. Taking it up again costs Stardust again. An ability another hero carries can't be taken, even if that hero has fallen. The cost depends on the ability taken up.`,
    table(["Rarity", ...spans], rarities.map(r => [label(r), ...steps.map(from => abilities.changeCost[r].filter(s => s.fromLevel <= from).at(-1)!.cost)])),
    `Letting a copy go returns Stardust. Spares go first. The last copy of an ability can't go while a hero carries it, or if Memory would be left with fewer than ${party.size} different abilities.`,
    table(["Rarity", "A spare", "The last copy"], rarities.map(r => {
      const { copy, perLevel } = abilities.letGoStardust[r];
      return [label(r), copy, `${copy}, plus ${perLevel} a level`];
    })),
    `### Memory

Memory belongs to the save slot. It holds ${abilities.capacity} copies. The copy you hold and each spare count as one. Once you are on floor 1, press M to read it.

A drop that finds Memory full waits. You make room by merging a spare, or by letting go of one copy or of the new one.

A fallen party loses nothing from Memory. To keep it, begin the next run with New Run after a game over, or with Continue from the main menu. Choosing that slot under Start and confirming Overwrite clears it for good.`];
}

function headingForPage(title: string, lines: typeof JOURNAL_PAGES[number]["lines"]): string {
  const fragments = JOURNAL_FRAGMENTS.filter(f => f.lineIds.some(id => lines.some(l => l.id === id)));
  return "## " + literal(title) + "\n\n" + spoiler(join(fragments.map(f => {
    const sources = f.sources.map(s => s.kind === "eventResolved" ? entry("events", getEvent(s.eventId)) : "[Floor omen](./dungeon.md#milestones)");
    const subjects = lines.filter(l => f.lineIds.includes(l.id)).map(l => literal(l.subject));
    return "**" + subjects.join(" · ") + "**\n\n" + literal(f.text) + " — " + sources.join(", ");
  })));
}
