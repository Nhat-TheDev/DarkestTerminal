import { TROPHY_TIERS } from "../../src/data/shopStock";
import { shopPrice } from "../../src/engine/events/runner";
import { BALANCE } from "../../src/data/balanceConfig";
import { ENDING_CHECKPOINT_FLOOR_DEPTH, FOUNDER_FLOOR_DEPTH } from "../../src/data/endings";
import { FLOOR_MILESTONE_INTERVAL, FLOOR_MILESTONE_OMENS } from "../../src/data/floorMilestones";
import { JOURNAL_FRAGMENTS, JOURNAL_PAGES } from "../../src/data/journal";
import { getEvent } from "../../src/data/events";
import { loadDocsData } from "../docs-sync/data";
import { coinDropByTier } from "../docs-sync/generators/coinDropByTier";
import { shopOdds } from "../docs-sync/generators/shopOdds";
import { rarityOdds } from "../docs-sync/generators/rarityOdds";
import { targetingProfiles, targetingRankScores } from "../docs-sync/generators/targeting";
import { formatPercent } from "../docs-sync/format";
import { entry, join, literal, spoiler, table } from "./format";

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
    guide: [`## Installation

On macOS or Windows with Node.js installed, run \`npx darkest-terminal\`. The first launch downloads the game. For a source checkout, run \`bun install\` followed by \`bun run start\`.

## Your first party

Press any key at the title screen. Choose **Start** and a save slot. Browse with ← and →, recruit with Enter and undo the last pick with Esc. Choose ${party.size} different [heroes](../index.md#heroes).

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

function headingForPage(title: string, lines: typeof JOURNAL_PAGES[number]["lines"]): string {
  const fragments = JOURNAL_FRAGMENTS.filter(f => f.lineIds.some(id => lines.some(l => l.id === id)));
  return "## " + literal(title) + "\n\n" + spoiler(join(fragments.map(f => {
    const sources = f.sources.map(s => s.kind === "eventResolved" ? entry("events", getEvent(s.eventId)) : "[Floor omen](./dungeon.md#milestones)");
    const subjects = lines.filter(l => f.lineIds.includes(l.id)).map(l => literal(l.subject));
    return "**" + subjects.join(" · ") + "**\n\n" + literal(f.text) + " — " + sources.join(", ");
  })));
}
