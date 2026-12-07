# §7. Items & Artifacts

*(section 7 of `00-index.md`)*

Items (§7.1) and Artifacts (§7.2) are 2 separate reward systems, see `src/engine/artifacts.ts`, `src/data/items.ts`, `src/data/artifacts.ts`.

**Source of truth for every number below**: catalogs live in `data/items.json`/`data/artifacts.json`; drop rates live in `data/balance-config.json` field `items`/`events`, or as named constants in `src/data/items.ts`/`src/data/artifacts.ts` when not JSON-configurable (called out per section below). This document describes the mechanics and data *shape* — not the current catalog contents or rates.

**Naming convention**: every `id`/`name` for Items, Artifacts, and the status effects serving these 2 systems is in **English** — matching the naming convention of monsters/classes in `data/monsters.json`/`data/classes.json`.

The 2 concepts are kept clearly separate, not sharing 1 system:

| | Item | Artifact |
|---|---|---|
| Nature | Consumable — used once, then gone | Permanent relic for 1 run — once equipped, kept until permadeath |
| Effect | Instant, active (player chooses when to use it) | Passive, continuous for the whole run (no "use" needed) |
| Used in combat? | Yes, unless `combatUsable: false` — replaces choosing a skill during the command phase | No — adds straight to stats/behavior, doesn't consume a turn |
| Lost when | Used up (decrements 1 from inventory) | Party wipe (permadeath, `05-character-stats.md` section 5) |
| Rarity | No rarity tiers — only differs by effect type | Multiple tiers: Common / Rare / Unique / Epic (`ArtifactRarity`, `src/types/items.ts`) |

---

## 7.1 Items (consumables)

### 7.1.1 Data structure

The `ItemDefinition` shape lives in `src/types/items.ts`, simplified for the current scope (consumables only — no `equipment`/`keyItem`, see `01-class-skill.md` §1.8 "Design notes", the `usesPerCombat` bullet, where `usesPerCombat` is reserved for items):

```
ItemDefinition {
  id: Id
  name: string
  description: string
  target: SkillTarget
  effects: SkillEffect[]     // resolved by the same resolver as skills
  tier: ItemTier             // common | uncommon | rare | unique | epic | legendary — sets the drop weight, see "Drop source" below
  archetypeIds?: Id[]        // a trophy: drops only from these monsters, see "Trophies" below
  groupItem?: boolean        // a trophy shared by several monsters of one race: its drop weight is scaled down
  combatUsable?: boolean     // default true; false hides it from the in-combat "use item" list (e.g. Exploration Kit, §3)
}
```

Used in combat: during the command phase, a character chooses "use item" instead of a skill (only items with `combatUsable !== false`, checked by `checkItemUsable` in `src/engine/combatQueue.ts`) — 1 count is subtracted from `GameState.inventory[itemId]`, and `effects` are applied through the same `resolveSkillEffect` that skills use. An item can also deal flat damage (a `damage` effect with `offenseMultiplierPercent: 0` ignores the user's attack) and target `allEnemies`; both are combat-only. `magicPower` is a combat stat like `attack`, so an item's status can buff it for casters; monsters have no `magicPower`, so such an effect only ever lands on characters and summons.

Outside combat, items can only be viewed: `i` lists them and opens each one's effect and description, with no Use option (`src/ui/screens/inventory.ts`). HP, MP and fear between fights come back only through the Rest room, Camp and level-ups. The Exploration Kit (`combatUsable: false`) is never used directly either; Camp spends it (`03-survival-stats.md`).

### 7.1.2 Drop source

Drops randomly when killing **any monster** (regular/Elite/Boss), gated by `data/balance-config.json` field `items.itemDropChance` (0.9, `ITEM_DROP_CHANCE`, `src/data/items.ts`). Doesn't drop from Event rooms (reserved for Artifacts — section 7.2, also see `08-events.md`).

When the drop roll succeeds, `rollItemDrop` (`src/data/items.ts`) first picks a bucket, then an item inside it:

- **Trophy bucket** — chosen with probability `items.trophyDropShare` (0.4), only for a monster that has trophies (`archetypeIds` containing its archetype). A monster with no trophy (Lesser Vampire, The Founder) skips this step.
- **General pool** — every other drop: the items with no `archetypeIds`.
- **Inside the trophy bucket**, weight = `items.tierWeights[tier]` (one weight per tier, falling from common to legendary), times `items.groupDropMultiplier` (0.6) for a `groupItem`.
- **Inside the general pool**, a tier is rolled first by `items.generalTierShare` (one share per tier the pool uses), then an item of that tier, each equally likely. A tier's share is split among its items, so adding an item to a tier thins the others in that tier and leaves every other tier alone. The loader refuses a general-pool item whose tier has no share.
- Neither scales with floor depth. Read `data/balance-config.json` for the current numbers rather than trusting a hand-copied percentage here.

With every consumable in one general pool, any given potion drops rarely, and a monster with a trophy spends 40% of its drops on trophies. That thins out healing and mana income on purpose, so coins and the Runner matter.

A dropped item is added directly to `GameState.inventory[itemId] += 1`. A room with multiple monsters rolls the drop independently per monster (no cap on stacking).

### 7.1.3 Catalog — general pool

Full list (id, name, effect, tier): `data/items.json`, filtered to entries without an `archetypeIds` restriction — 45 items: 15 Common, 14 Uncommon, 15 Rare and 1 Unique (`exploration-kit`, `combatUsable: false`). Satiety recovery is **not** a consumable-item concern — it only comes from the Rest room's Eat & Drink and from Camp (§3), plus the Exploration Kit drop described there.

Every new run also starts with the items listed in `party.startingItems` (`data/balance-config.json`), on top of its Exploration Kits. `createRun` (`src/engine/newRun.ts`) adds them to the inventory as they are, so changing the list needs no code.

By kind:

- **Healing and mana potions** in 3 tiers each (the amounts are in `data/items.json`), plus `field-tonic` (heals the whole party) and `calming-draught` (fear).
- **Buffs** — `whetstone`, `honing-oil`, `war-paint`, `rally-standard` (attack), `temporary-ward`, `resin-wrap`, `bulwark-draught` (defense), `spark-salt`, `scholars-candle`, `hushed-bell`, `etched-lens`, `pitch-pipe` (magic power, for casters), `repelling-smoke-powder` (aggro down), `bandage-roll`, `marrow-broth` (heal each turn), `serpent-oil` (an on-hit poison rider, reusing `poison-coat`).
- **Damage bombs** — flat damage on use, from the item alone (`offenseMultiplierPercent: 0`), so every class deals the same: `cracker-string`, `pitch-bomb`, `frost-flask`, `thunder-charge` (one enemy) and `blister-bomb`, `rot-bomb` (every enemy). Race resistances still apply.
- **Debuff bombs** — `tar-flask` (speed), `smoke-pellet` (accuracy), `acid-vial`, `fracture-charge` (defense), `deafening-charge` (stun).
- **Cures** — each removes one status: `antidote` (Poisoned), `burn-salve`, `styptic-powder`, `eyewash`, `thread-knife`, `lye-wash`, `smelling-salts`, `mending-paste`, and `purge-draught` (one harmful status from each ally). Together they cover exactly the statuses monsters apply to the party (Poisoned, Burning, Bleeding, Acid Burn, Stunned, Blinded, Webbed, Weakened, Corroded). A cure used on an ally who does not carry the status does nothing and is still consumed. Acolyte's Purify is the general cleanse of any one debuff.

Each buff or debuff item has its own status in `data/status-effects.json` (id = item id, flat values), so check that file for the numbers. Check `data/items.json` for the exact effects.

<!-- docs:intent-begin -->
**How the shipped values were set.** This is a record of the method, not a rule the engine checks; all values live in the JSON. Every amount is flat, never a share of max HP, so each tier is sized for the floor band the tier odds put it in (`03-survival-stats.md`, "Shop tier odds"): Common for floors 1–10, Uncommon 11–25, Rare 26–50.

- **Potions** restore roughly 30% (Common), 35% (Uncommon) and 40% (Rare) of the average party max HP or MP at their band.
- **Buffs and debuffs from a status** are a share of a reference stat, 30% (Common), 33% (Uncommon) or 36% (Rare), scaled by 0.75 when the target is `allAllies`. The reference stat is the party average (buffs; magic power for the magic power items) or the normal-monster average (debuffs), taken at the middle of the tier's band. Aggro is already flat and is not scaled.
- **Damage bombs** deal a multiple of one basic physical hit against the average monster at the middle of the band: ×1.5 (Common), ×1.7 (Uncommon), ×2.0 (Rare) for one enemy, ×1.6 per enemy for the two area bombs. Using an item costs a turn, so a bomb has to beat an attack to be worth carrying. Their flat amounts already add back the small defense term (`defense / defenseMitigationY`) at the reference defense.
- **Cures** name the status they remove and have no number to size.
<!-- docs:intent-end -->

### 7.1.4 Trophies

A trophy is a monster remnant with `effects: []`: it can be used in combat, which only consumes it and logs "It has no effect.", and its purpose is to be traded to the Merchant's Runner: sold for coins or bartered for a combat buff (`03-survival-stats.md`). The inventory and reward screens give its effect as the hint `item.trophyHint` ("Worth more to someone else.") instead of naming the Runner; an item with no effects that isn't a trophy still reads "No effect." Each has an `archetypeIds` list of the monsters that drop it, and a `tier` that follows the monster's `powerTier` and `minFloor`. Full list: `data/items.json`, filtered to entries with a non-empty `archetypeIds`.

- **Individual trophy** — one monster's own item. Tier from `powerTier` (weak = common, medium = uncommon, strong = rare, elite/boss = epic), raised one step when `minFloor` clears 20 / 30 / 40 / 70 for weak / medium / strong / elite-boss. <!-- docs:intent -->
- **Group trophy** (`groupItem: true`) — shared by the monsters of one race group. Tier is the most common tier among its members plus one step (ties go to the higher tier; a three-way tie takes the middle). A monster may carry both an individual and a group trophy, and then each drop is one or the other.
- Grave Dust, Rotten Flesh, Broken Blade Fragment, Rat Tail and Venom Gland are trophies with a tier set by hand.

How the catalog is laid out: in each race group, one representative monster also keeps its own lower-tier individual trophy, and every other member drops only the group trophy. An archetype whose roles are exactly elite and boss has its own trophy and belongs to no group. A trophy's description must never promise an effect, since it has none. Two monsters have no trophy: Lesser Vampire and What's Left of Him (`the-founder`, The Founder in the lore), the scripted final boss.

---

## 7.2 Artifacts (permanent relics for the run)

### 7.2.1 Equipment — permanent, one-shot decision on pickup

An Artifact is **equipment**, attached to 1 specific character (not the whole party). Unlike a normal equipment system, there is **no free reassignment**: the moment an Artifact is granted, the player makes a single, immediate, permanent decision.

```
Character.equippedArtifacts: ArtifactInstance[]   // capped per data/balance-config.json field party.maxEquippedArtifacts
GameState.pendingArtifactDecision?: { artifact: ArtifactInstance; forceEquip: boolean } | null
```

There is **no shared "unequipped pool"** — an Artifact either ends up equipped on a character, or it never existed (a discarded one leaves no trace). `pendingArtifactDecision` holds the current decision: "an Artifact was just rolled/revealed and is awaiting the player's answer," cleared the moment they answer. It's singular, never a queue — even when a source grants more than 1 Artifact at once (Gambling Den's round-4 jackpot, §8.19, 2 Epics), decisions resolve **sequentially**. The jackpot rolls both artifacts when the final round resolves, stores the second in `secondJackpotArtifact`, and names both offers in its choice narration (`08-events.md` §8.26). The second equip/discard decision opens only after the first is fully resolved; narration offers neither artifact as already equipped.

**The decision flow**, every time an Artifact is granted:

1. **Reveal** — name, rarity, full effect list, description.
2. **Decision**:
   - **Ordinary artifact**: **Equip** (choose any character — including one already at 3/3, which becomes a voluntary *replacement*: pick 1 of that character's own currently-equipped *ordinary*, non-Cursed artifacts to permanently discard, freeing the slot) or **Discard** (gone for good, never offered for a Cursed artifact).
   - **Cursed artifact** (`isCursed: true`) or an event marked `forceEquip: true` (Twin Altars, §8.17): **no Discard option** — the player must designate a character, including one at 3/3 (same forced-replacement rule as above, still restricted to discarding an *ordinary* artifact on that character).
3. Equipping consumes 1 of that character's `party.maxEquippedArtifacts` (3) personal slots, **permanently** — see "Ways an equipped Artifact can leave a character" below.

- **Capped Artifacts per character** (`party.maxEquippedArtifacts`, `data/balance-config.json`) — multiplied by the party size, `party.size` (4), gives the total equip-slot budget for a run.
- Each Artifact has one wearer. The item’s rule defines whether its effect reaches the wearer, an ally, a summon, an enemy or the party.

Implementation: `grantArtifact`/`resolveArtifactEquip`/`discardPendingArtifact`/`removeArtifactFromCharacter` (`src/engine/party.ts`); UI flow in `src/ui/screens/artifactDecision.ts`, given top priority by `App.syncUiToGameState()` and `finishVictorySequence` (`src/ui/screens/context.ts`) — a pending decision is always resolved before the player can act on anything else, including a fresh floor's entry-room ambush.

### 7.2.2 Ways an equipped Artifact can leave a character

1. **Wandering Hermit — Exchange fortune** (50 coins, any artifact including Cursed, §8.20) — the room's only service; this is also the *only* way to shed a Cursed artifact.
2. **Sacrificial Circle** — sacrifice-for-reroll (§8.18).
3. **Replacement on a full character** (the decision flow above) — voluntary for an ordinary artifact, mandatory for a Cursed/`forceEquip` one; either way, only ever costs an *ordinary* artifact.

4. **The Ashen Forge** — pay with another equipped copy of the target’s base rarity, or pay coins and risk the target. Cursed and ending-protected Artifacts cannot be Forge targets or material.

There is no swap screen for Artifacts. Pressing `a` in-game opens a **view-only** artifact list (name, rarity, wearer, full effect text) rather than a management screen.

### 7.2.3 Item identity, rules and stat packages

`data/artifacts.json` contains 101 definitions. Each equipped copy has its own instance ID, base definition ID and Forge grade. Rarity, drop rules and ending checks use the base definition. Equip, replacement, trade and Forge operate on the selected copy.

An item can declare a static stat package, one or more event rules and an optional +1 profile. Static contributions add across equipped copies. Two copies of the same item share a rule's cooldown or room allowance on one wearer and use the strongest equipped grade. Party-wide rules with a single allowance share it across the party. Ability effects remain documented in [Abilities](11-abilities.md).

### 7.2.4 Catalog overview (1.3.0 rework)

- **101 Artifact definitions** with 70 upgrade profiles and 31 forge exclusions.
- **Rarity distribution**: Common 18, Rare 34, Unique 35, Epic 14.
- **Stat packages**: 74 artifacts declare a `statPackage`; 0 have `aggro`; 5 have `speed` only.
- **Mechanics**: all artifacts use the new artifact rules engine (see `src/data/artifactRules.ts`); cooldowns are tracked per wearer per artifact ID; room‑limited uses (`mode: roomUses`, `maxUses: 1..3`) apply to poison application and similar effects; grading and +1 upgrades are handled by the forge (`docs/specs/artifact-forge-1.3.0.md`).
- **Exclusions**: 31 artifacts are marked `forgeExclusion` and cannot be promoted via the forge; these include 8 Cursed, 1 narrative, 9 build‑specific and 13 design‑excluded items.
- **Upgrade profiles**: 70 artifacts have an `upgradeProfile` declaring +1 stat values; these are validated against the consolidated AF table and must retain a supported 1.20–1.30 value ratio in their reference scenarios.

### 7.2.5 Forge (post‑boss)

The persistent post‑boss forge allows each equipped Artifact copy to be upgraded once (grade0 → grade1) or rerolled, subject to exclusions and material/cost constraints.

- **31/101 artifacts are forge‑excluded** (8 Cursed, 1 narrative, 9 build‑specific, 13 structural/balance); the remaining 70 are upgradeable.
- **Each copy has grade0 or grade1 only**; no +2 or repeated success scaling.
- **Payment**: the player chooses one of two mutually exclusive routes per attempt:
  - **Coin payment**: pay the target‑tier fee (25/35/50/75 coins), consumed on all outcomes (success, ordinary failure, destruction).
  - **Material payment**: sacrifice another equipped copy of the target’s base rarity; the material is consumed and the target is destroyed on all outcomes.
- **Success**: 50% — target stays at grade0 (ordinary failure path leaves it at grade0, so it may be retried later).
- **Ordinary failure** (45%): target remains at grade0; payment is spent; the attempt is spent and cannot be retried immediately.
- **Destruction** (5%): target is destroyed; payment is spent; no coins or compensation granted.
- **Mandatory exclusions**: Cursed and story‑required artifacts (Waystone Shard) are always blocked from upgrade; specialist exclusions (9 entries) may be blocked until their base mechanisms are finalized; structural/balance exclusions (13 entries) have explicit reasons.
- **Upgrade validity**: the upgraded Artifact must reach 120–130% of its base total contribution (including both static stats and every useful part of its mechanism); the default design target is 125% relative value.
- **Material allocation**: +25% bonus is applied to the combined budget of all equally valued stat contributions, not additively to the character's underlying base value.
- **Receipts**: a saved receipt records payment kind, exact fee/tier or consumed material, target identity/grade/owner, outcome and opportunity state; it must explain the consumed material after that instance no longer exists in the registry.

For detailed profile tables and numeric rulings, see [`artifact-forge-1.3.0.md`](artifact-forge-1.3.0.md).

### 7.2.4 Activation and combat resolution

Artifact rules react to the resolved event. For example, a hit that only spends a shield does not satisfy a trigger that requires the enemy to lose HP. An Artifact’s own strike, heal or status does not recursively count as an ordinary skill. A boss entering another HP bar does not count as an enemy death.

Cooldowns run on the wearer’s scheduled turns, including turns lost to Stun or Fear. Room-use counters and cooldowns survive reloads and another fight in the same room. A new room starts its own counters. Artifact shields are cleared on combat exit.

### 7.2.5 The Ashen Forge

Eligible milestone victories offer the Forge after rewards, narrative and the optional camp. The party can make one attempt with a living wearer’s equipped grade-0 item that has a checked profile. Pay 25, 35, 50 or 75 coins for Common through Epic, or give another equipped copy of the same base rarity. The confirmation shows the before and after effects and what the party can lose.

The attempt tempers the target with 50% probability, leaves it unchanged with 45%, or destroys it with 5%. Every committed outcome consumes payment. The saved receipt records the result before it is shown. The Forge takes no Satiety or Faith on entry. Its completion can still trigger Traveler’s Ration. See the [Forge specification](../specs/artifact-forge-1.3.0.md) for the profile and eligibility details.

### 7.2.6 Drop source

3 sources, non-exclusive (unlike Elite/Boss in `02-monster.md` section 2, where those 2 types are mutually exclusive per floor):

| Source | Drop chance for 1 Artifact | Notes |
|---|---|---|
| Killing an **Elite** (floor's final room, not Boss) | Guaranteed | Rarity rolled from the `elite` odds at the current floor depth (`artifactRarityWeights`, `src/data/artifacts.ts`) — never Epic |
| Killing a **real Boss** (every `bossFloorInterval` floors, `06-level-system.md` §6.11) | Guaranteed | Rarity rolled from the `boss` odds at the current floor depth — mostly Common/Rare on floors 1–20, Unique/Epic-heavy from floor 31 |
| **Event room** | Guaranteed, when visited | See `08-events.md` §8 for the specific event types (`data/events.json`) — `open-chest` (§8.8) is the "guaranteed artifact, no combat" room. Rarity uses the `treasureOrEvent` odds at the current floor depth (`treasureOrEvent` is only the odds table's name, also used by the Merchant's offers; there is no Treasure room type), except the exchange events, see below |

**Regular monsters** (non-Elite/Boss) **don't** drop Artifacts — only Items (section 7.1) and Cursed Coins (`09-currency.md`). The 2 sources stay separate: regular/Elite/Boss monsters can all drop Items, but only Elite/Boss/the Event room drop Artifacts.

**1 exception to this table**: `waystone-shard` (Catalog, "Older Than the Mark", below) opts out of the normal per-rarity pool entirely via `restrictedDropSources` — it never appears from Elite kills or the Event room's standard roll, only from a Boss kill or from `blood-altar` once paid enough times. See its own entry for the full mechanism.

### 7.2.7 Rarity & drop rate per tier

**Elite, Boss and Treasure/Event each have their own odds, and all three shift with floor depth** (`artifactRarityWeights`, `src/data/artifacts.ts`; numbers in `data/balance-config.json` → `artifacts`). The formula is below under "Level bands & drop schedule". **Elite never rolls Epic** at any depth (its Epic anchor is 0, and a zero anchor stays zero at every depth). Treasure/Event sits between Elite and Boss in average quality from the anchor step down; on the shallowest steps it rolls slightly below Elite, since its Epic share vanishes and its Rare/Unique anchors are lower than Elite's (see the odds table below).

Not depth-scaled, on purpose: **Sacrificial Circle** and **Wandering Hermit** roll through `rollArtifactWithMinRarity`, which keeps the fixed `events.exchangeRarityWeights` table (common / rare / unique / epic) renormalized above the required minimum, and **Gambling Den** picks its jackpot rarity directly from `events.gamblingDenRounds`. Catalog size per rarity: `data/artifacts.json`, grouped by `rarity`.

### 7.2.8 Level bands & drop schedule

Each rarity is tuned for a character level band, and floor depth stands in for level (a monster at floor `d` is built on the same growth curve as a character at level `d`; that equivalence is an assumption, not measured from play):

| Rarity | Intended level band |
|---|---|
| Common | 1–15 |
| Rare | 16–30 |
| Unique | 31–45 |
| Epic | 46+ |

<!-- docs:intent-begin -->
**Stat budget for pure-stat artifacts.** One artifact should improve its stat's *effect* by about **6% (Common), 8% (Rare), 10% (Unique), 12% (Epic)** at the middle of its band, measured against the mean stat of the classes that actually use it (level 8 / 23 / 38 / 60). For `attack`, `magicPower`, `maxHp` and `maxMp` that is a plain share of the stat. For `defense` the share is of effective HP, `bonus / (defenseMitigationX + defense)` (`defenseMitigationX` is 40 in `data/balance-config.json`), because of the mitigation curve (`mitigatedOffense`, `damageMath.ts`); a defense point buys far less than its share of the stat suggests. An artifact with two stats counts each at 0.7, one with three at 0.5. Catalog values at or above the budget stay as they are, so it is a floor for new items rather than a cap; `cracked-spiral-stone` (`maxMp +22`) and `fused-twin-coins` (`attack +13`) sit on it.

**Stat packages use the stronger base-value contribution; event rules use their declared combat inputs.** For each stat, a package applies the greater magnitude of its flat value or its percentage of the wearer's base stat. Defense package percentages use base Defense alone. Combat mitigation still uses `Defense / (Defense + defenseMitigationX)` (`defenseMitigationX` is 40 in `data/balance-config.json`); that curve determines how much a resolved hit removes. Event rules read their declared stat when the event occurs. Thunder Totem's lightning strike uses the wearer's current Magic Power and can stun its target; Crown of Destruction adds fire damage to the wearer's ultimate. Their exact values and target rules live in `data/artifacts.json`.
<!-- docs:intent-end -->

**Rarity odds by depth.** Depth is grouped into steps of `artifacts.floorsPerStep` (10) floors, so every floor in a step shares one set of odds. The step containing `artifacts.anchorFirstFloor` (31) uses the source's `anchorWeights`; every other step follows

```
w_r   = anchor_r × tilt ^ ( i_r × (step − anchorStep) )     i = 0, 1, 2, 3 for common, rare, unique, epic
odds  = 100 × w_r / Σ w
```

Going deeper multiplies rare by `tilt`, unique by `tilt²` and epic by `tilt³` relative to common; going shallower divides. The tilt is `artifacts.tilt` (2.5). Anchors, in the order of the legend:

<!-- docs:begin rarityOdds part=anchors -->
*Generated from `data/balance-config.json` (`artifacts`) by `bun run docs:sync`. Do not edit.*

| Source | Anchor at floors 31–40 (C / R / U / E) |
|---|---|
| Elite | 15 / 40 / 45 / 0 |
| Boss | 5 / 25 / 55 / 15 |
| Treasure / Event / Merchant | 15 / 35 / 40 / 10 |
<!-- docs:end -->

Resulting odds (%):

<!-- docs:begin rarityOdds part=odds bands=1,11,21,31,41,51 -->
*Generated from `data/balance-config.json` (`artifacts`) by `bun run docs:sync`. Do not edit.*

| Floors | Elite | Boss | Treasure / Event |
|---|---|---|---|
| 1–10 | 84.5 / 14.4 / 1.0 / 0 | 73.2 / 23.4 / 3.3 / 0.1 | 86.2 / 12.9 / 0.9 / 0.0 |
| 11–20 | 66.5 / 28.4 / 5.1 / 0 | 47.8 / 38.2 / 13.4 / 0.6 | 69.2 / 25.8 / 4.7 / 0.2 |
| 21–30 | 39.3 / 41.9 / 18.8 / 0 | 20.2 / 40.4 / 35.5 / 3.9 | 41.6 / 38.8 / 17.8 / 1.8 |
| 31–40 | 15 / 40 / 45 / 0 | 5 / 25 / 55 / 15 | 15 / 35 / 40 / 10 |
| 41–50 | 3.8 / 25.2 / 71.0 / 0 | 0.8 / 9.7 / 53.2 / 36.3 | 2.9 / 17.2 / 49.1 / 30.7 |
| 51–60 | 0.7 / 12.4 / 86.9 / 0 | 0.1 / 2.6 / 36.0 / 61.3 | 0.4 / 5.2 / 36.9 / 57.6 |
<!-- docs:end -->

The first band of floors almost never drops a Unique or Epic, which is the point of the schedule. The exponential shape also means that, deep enough, only Unique and Epic still drop. Past `artifacts.maxStepsFromAnchor` (10) steps from the anchor the odds stop changing. Anchors and `tilt` are first-pass numbers; the whole schedule is tuned from `balance-config.json` without touching code. Collapsed Floor rolls the Boss odds at the current depth, so on shallow floors its reward is usually a Common or Rare, not a Unique/Epic.

### 7.2.9 Lore-bearing descriptions

**Every** artifact in the catalog, Common included, has its `description` written as a genuine short story — a specific, implied character
and moment, not a static image plus 1 appended detail. None of these are required to connect back
to an existing event or thread; where one does, it's because the story wanted it, not because the
catalog needed coverage.

**Same craft discipline as the event writing**: no names (nobody
down here exchanges them, matching the established pattern), no resolved motive, no confirmed fact
that would settle anything on §12.9's open list. Sentence openings vary hard across the whole
catalog — entries open with the object itself, a fact, a number, or embedded dialogue far more often
than with "Whoever," which never opens a description.

No entry names "Sleeper," "Covenant," or "the Balance," or resolves anything on §12.9's open list
(who anyone was, whether a bargain paid off, what a Guardian actually is, whether either side of a
broken schism was right). No item is written with its own will or intent — phrasing like "it
doesn't stop" or "it's still waiting" describes a fact about the object, never the object choosing
anything.

### 7.2.10 Catalog

The full [Artifact catalog](../../data/artifacts.json) contains the exact mechanics and grade overrides. The [consolidated table](../specs/artifact-1.3.0.vi.md) lists all 101 Artifacts.

The catalog is grouped by purpose. Every group rolls through the same rarity tables ("Rarity & drop rate per tier" above), except where an entry says otherwise.

#### 7.2.10.1 Stat and combat-effect artifacts

Artifacts with attack, defense, recovery and cooldown rules.

**Common**

<!-- docs:begin artifacts ids=iron-gauntlet,worn-wooden-shield,charm-of-life,small-mana-gem,sharp-claw,stone-of-endurance,ring-of-focus,warriors-necklace,pendant-of-calm,travelers-ration -->
*Generated from `data/artifacts.json` by `bun run docs:sync`. Do not edit.*

| id | Rarity | Effect | Story |
|---|---|---|---|
| `iron-gauntlet` | Common | +8 attack or +20% of base attack, whichever is greater in magnitude. After a physical attack takes enemy HP, gain 20% of base Attack until the end of your next turn (3 per room). | "The warrior who wore this fought until the gauntlet's straps outlasted the arm inside them. Someone cut it free rather than carry the rest." |
| `worn-wooden-shield` | Common | Block up to 6% of your base max HP from one enemy single-target hit, within the shared 40% mitigation cap (2-turn cooldown). | "Every scar on it came from a blow meant for someone standing behind the one holding it." |
| `charm-of-life` | Common | +35 max HP or +22% of base max HP, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 15% of your base max HP as a shield before damage. the shield lasts 3 turns (when HP is 40% or lower) (1 per room). | "Carved by someone who was not good at carving, for someone who would wear it anyway. The knife slipped twice on the same curve." |
| `small-mana-gem` | Common | +18 max MP or +22% of base max MP, whichever is greater in magnitude. After using a skill that spends MP, recover 25% of its actual MP cost (2-turn cooldown). | "'Guard it with your life,' a spellcaster told their apprentice. It was found afterward in a closed fist, and the fist was not easy to open." |
| `sharp-claw` | Common | After a basic attack costs an enemy HP, apply Bleeding to the first survivor for 2 ticks. chance by existing stacks (0 upward): 100 / 90 / 80 / 70 / 60% (no cooldown). Deal 10% more direct damage to an enemy with Bleeding (3-turn cooldown). | "The grip on this handle is sized for a hand much smaller than the claw's original owner ever had. One person pulled it, another mounted it, and a third swung it." |
| `stone-of-endurance` | Common | +25 max HP or +14% of base max HP, whichever is greater in magnitude. At the end of your turn, heal 8% of your base max HP if you have 60% HP or less (when HP is 60% or lower, available from owner turn 2) (4-turn cooldown). | "The runes came later, cut into a stone already carried for years as a lucky weight. They run around a thumb-worn hollow instead of across it." |
| `ring-of-focus` | Common | +12 max MP or +15% of base max MP, whichever is greater in magnitude. After a basic attack removes enemy HP, recover 5% of your base max MP (2-turn cooldown). | "A mage traded away 3 better rings before settling on this plain one, saying the others made them feel too clever to stay careful." |
| `warriors-necklace` | Common | +5 defense or +12% of base defense, whichever is greater in magnitude. After an enemy hit costs HP, your next basic attack deals 10 plus 25% of base Attack extra damage; expires after 2 turns (available from owner turn 2) (4-turn cooldown). | "Every fang on this came from the same fight. The one who strung them together was the only one left standing by the end of it, and tied the cord short enough that the fangs sit against the throat." |
| `pendant-of-calm` | Common | +18 max HP or +10% of base max HP, whichever is greater in magnitude. At round end, lose 5 Fear if your Fear is above 70 (when Fear is above 70, only through round 2) (2 per room). | "'I won't need calm where I'm headed,' they said, handing it back before they left. The cord was still knotted to fit their neck." |
| `travelers-ration` | Common | When the room is cleared, one wearer recovers 10% of their base max HP at 50 Satiety or above. At lower Satiety, the party spends 20% less Satiety to clear the room (1 per room). | "There is always 1 more portion in here than the party needs. The extra one is wrapped in a different cloth, tied with a different knot." |
<!-- docs:end -->

**Rare**

<!-- docs:begin artifacts ids=ancient-sword,heart-of-stone,eternal-vial,arcane-core,thorned-armor,venomous-dagger-relic,vampiric-fang,featherweight-boots,quickcharge-rune -->
*Generated from `data/artifacts.json` by `bun run docs:sync`. Do not edit.*

| id | Rarity | Effect | Story |
|---|---|---|---|
| `ancient-sword` | Rare | +12 attack or +24% of base attack, whichever is greater in magnitude. Deal 20% more direct damage to one enemy above 75% HP (3-turn cooldown). | "Someone spent their last good days trying to translate the engraving, convinced it named whoever had betrayed them. Their notes stop partway through a letter." |
| `heart-of-stone` | Rare | +10 defense or +22.5% of base defense, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 12% of your base max HP as a shield before damage. the shield lasts 3 turns (3-turn cooldown). At turn start, heal 2% of base max HP while shielded (1-turn cooldown). | "'I carved it after my own heart,' they said, and did not say which day. The carving is deep and even everywhere except at the center, where the hand lifted." |
| `eternal-vial` | Rare | +55 max HP or +24% of base max HP, whichever is greater in magnitude. After enemy damage leaves you at 35% HP or less, recover 15% of your base max HP (when HP is 35% or lower) (4-turn cooldown). | "Its last owner drank from it exactly once a day, no more, certain that any more would use up whatever kept it full. They were still counting when it changed hands." |
| `arcane-core` | Rare | +25 max MP or +24% of base max MP, whichever is greater in magnitude. When your attack or skill personally kills an enemy, recover 10% of your base max MP (3-turn cooldown). | "3 books of notes try to transcribe what the humming says. All 3 end on the same word, spelled 3 different ways." |
| `thorned-armor` | Rare | +8 defense or +16% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 45% of base Attack as physical damage (3 per room). | "Built for someone who wanted no one close enough to strike them, or to hold them. The only blood on the thorns is on the inside of the left arm." |
| `venomous-dagger-relic` | Rare | After a direct attack costs an enemy HP, apply Magic Poison to the first survivor for 2 ticks (2-turn cooldown). | "This changed hands exactly once, from the one who poisoned the blade to the one it was used on. The wrap on the hilt was never replaced." |
| `vampiric-fang` | Rare | After a direct attack, recover 18% of the HP it took from enemies, up to 10% of your base max HP (3 per room). | "'It only took what the thing didn't need anymore,' insisted whoever pulled this free. It leaves a faint warmth in the hand that does not come from the hand." |
| `featherweight-boots` | Rare | +2 speed. Against a slower enemy, deal 20% more direct damage plus 1% per point of Speed advantage. You always deal 25% less direct damage against faster enemies (2 per room). | "These were made for leaving a room without anyone noticing. The heels are worn on the outer edge, from turning in doorways." |
| `quickcharge-rune` | Rare | When a paid skill applies a harmful status, reset that skill’s cooldown so it is ready (available from owner turn 3) (4-turn cooldown). | "Carved in the dark, in a hurry, before there was time to be sure it would work. The last stroke runs off the edge of the stone." |
<!-- docs:end -->

**Unique**

<!-- docs:begin artifacts ids=spiked-cloak,serpent-ring,thunder-totem,armor-of-wholeness,bloodthirsty-blade,phantom-step,scholars-insight -->
*Generated from `data/artifacts.json` by `bun run docs:sync`. Do not edit.*

| id | Rarity | Effect | Story |
|---|---|---|---|
| `spiked-cloak` | Unique | +12 defense or +24% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 50% of base Attack as physical damage. Also apply Bleeding for 2 turns (2-turn cooldown). | "A new spike was added for every close call its first owner walked away from. It's short exactly 1 spike of what would have been a matching set on both shoulders." |
| `serpent-ring` | Unique | Deal 20% more direct damage to a Poisoned enemy (3-turn cooldown). At turn start, apply Poisoned II to one random enemy for 2 ticks (no cooldown). | "Carved as a warning to any thief who might try to lift it. The fangs are worn bright on the inside of the band, where the wearer's finger sat." |
| `thunder-totem` | Unique | +12 magic power or +20% of base magic power, whichever is greater in magnitude. At the start of your turn, strike a random reachable enemy for 60% of current Magic Power as lightning damage. The target has 10% chance to receive Stunned (2-turn cooldown). | "Carved during a storm that lasted longer than anyone down here remembers a storm lasting. It started crackling, by every account, before the last line was even cut." |
| `armor-of-wholeness` | Unique | +8 attack or +12% of base attack, whichever is greater in magnitude. +8 defense or +14% of base defense, whichever is greater in magnitude. +40 max HP or +16% of base max HP, whichever is greater in magnitude. Reduce the first 2 direct enemy hits by 25% during the next 1 turn (3-turn cooldown). | "Made for someone who never got the chance to wear it into anything worth calling a battle. The lining has no sweat in it, and the buckles have never been moved off the first hole." |
| `bloodthirsty-blade` | Unique | +12 attack or +22% of base attack, whichever is greater in magnitude. After a physical hit takes HP from an enemy with Bleeding, consume the stack with the fewest remaining ticks and heal 10% of base max HP. This can trigger at full HP (3-turn cooldown). | "'I only meant to make it sharp,' the smith swore. The grip has been rewrapped 4 times, each wrap over the last." |
| `phantom-step` | Unique | Evade an eligible enemy hit, then mark the attacker with Marked for 2 turns; your next-turn strike against it gains 60% of your higher base offense (3-turn cooldown). | "These were enchanted by someone who wanted to be somewhere else the instant before they actually were. The soles are worn through at the toe and nowhere else." |
| `scholars-insight` | Rare | When you use a single-ally skill on another ally, restore 6% of their base max MP (2-turn cooldown). | "The last third of this notebook is written in a hand trying to match the first two-thirds. The loops are slower, and some letters were gone over twice." |
<!-- docs:end -->

**Epic**

<!-- docs:begin artifacts ids=crown-of-destruction,immortal-heart,reapers-covenant,eternal-scholars-tome -->
*Generated from `data/artifacts.json` by `bun run docs:sync`. Do not edit.*

| id | Rarity | Effect | Story |
|---|---|---|---|
| `crown-of-destruction` | Epic | +18 attack or +24% of base attack, whichever is greater in magnitude. After an ultimate, strike all reachable enemies for 70% of your higher base offense as fire damage (4-turn cooldown). | "The tyrant who wore this made sure people would learn the name. It was engraved inside the band, and the band has been filed smooth." |
| `immortal-heart` | Epic | +12 defense or +18% of base defense, whichever is greater in magnitude. +80 max HP or +30% of base max HP, whichever is greater in magnitude. When HP crosses below 40%, gain a shield equal to 25% of base max HP for 3 turns (when HP is 40% or lower) (4-turn cooldown). While shielded, take 25% less direct damage (no cooldown). | "More than once, someone asked for this to be finished properly. The knife marks on it are shallow, and every one of them stops short." |
| `reapers-covenant` | Epic | +14 attack or +22% of base attack, whichever is greater in magnitude. After directly killing an enemy, recover 12% of base max HP and gain unused healing as a shield up to 10% of base max HP. Excess healing is banked for this room and can strengthen a later kill shield; the bank clears when the room ends (3 per room). | "The first one to take this up did not read everything scratched along its edge. Everyone who carried it since left the same lines unread." |
| `eternal-scholars-tome` | Epic | +25 max MP or +20% of base max MP, whichever is greater in magnitude. +16 magic power or +24% of base magic power, whichever is greater in magnitude. Your skill hits against enemies have 80% chance to seal each target’s skills for 1 turn (not bosses); each success restores 2% of each ally’s base max MP and 3% of yours (3-turn cooldown). | "The early margins hold questions. The later ones hold only corrections, in a smaller hand, and the last few correct the corrections." |
<!-- docs:end -->

#### 7.2.10.2 Cursed artifacts

Cursed Artifacts pair a benefit with a penalty. The equip decision omits Discard.

<!-- docs:begin artifacts ids=blackened-locket,shackle-of-hunger,unstable-core,heavy-guilt -->
*Generated from `data/artifacts.json` by `bun run docs:sync`. Do not edit.*

| id | Rarity | Effect | Story |
|---|---|---|---|
| `blackened-locket` | Rare | +14 attack or +28% of base attack, whichever is greater in magnitude. -30 max HP or -15% of base max HP, whichever is greater in magnitude. At 40% HP or less, deal 40% more direct damage (3 per room). | "It used to hold a portrait. The portrait was burned before whoever was in it could become something worse, and the locket was worn for years afterward, still closed." |
| `shackle-of-hunger` | Unique | +12 attack or +24% of base attack, whichever is greater in magnitude. Basic attacks deal 50% more direct damage. Paid skills always deal 15% less direct damage (2-turn cooldown). Below 50 Satiety, gain 30% Attack and Magic Power and lose 30% Defense (no cooldown). Satiety drains 20% more; below 50, it drains 50% more instead. | "Forged to hold something back, never meant to be worn. Someone closed it on their own wrist first, and the inside is worn bright where they pulled against it." |
| `unstable-core` | Rare | +30 max MP or +30% of base max MP, whichever is greater in magnitude. Paid damaging skills deal 40% more direct damage (3-turn cooldown). A skill has a 1% chance to gain 80% total damage, then permanently destroy this copy and lose HP equal to the max MP it granted, without reducing HP below 1 (no cooldown). Your skills cost 25% more MP. | "Carried in both hands, wrapped in wool, held away from the body. The wool on one side is scorched brown where it rested against the glass." |
| `heavy-guilt` | Rare | -8 defense or -15% of base defense, whichever is greater in magnitude. +30 max HP or +12% of base max HP, whichever is greater in magnitude. Take incoming Fear for the rest of the party for one round (only through round 3, while Fear is 80 or lower) (3 per room, once per round). | "Wear this long enough and the shoulders start curving in. Its last owner slept in it, and the straps left two grooves in the skin." |
<!-- docs:end -->

#### 7.2.10.3 Caster, speed and debuff-resist artifacts

These items include rules that react to magic damage, harmful statuses or relative Speed.

<!-- docs:begin artifacts ids=cracked-scrying-glass,knotted-red-thread,resonant-tuning-fork,runners-ankle-cord,bitter-root-charm,hunters-tally-stick,censer-of-ash,signal-whistle,threshold-salt-pouch,stormglass-orb,unbroken-seal -->
*Generated from `data/artifacts.json` by `bun run docs:sync`. Do not edit.*

| id | Rarity | Effect | Story |
|---|---|---|---|
| `cracked-scrying-glass` | Common | +8 magic power or +20% of base magic power, whichever is greater in magnitude. Paid magic attacks deal 35% more direct damage to each enemy at full HP (2 per room). | "Dropped once by an apprentice, and the crack runs edge to edge. Spells came easier afterward, they said, and the glass stayed in its frame, cracked." |
| `knotted-red-thread` | Rare | Cancel all harmful statuses applied to you by one enemy damage action; HP damage still applies (3-turn cooldown). | "9 knots, and only the last one has never frayed. Whoever tied it was tying against something particular, and never said what." |
| `resonant-tuning-fork` | Rare | When a paid skill deals magic damage to at least two enemies, mark the survivors. Their next HP-damaging direct magic attack gains 25% damage. Marks expire after 2 of your turns (2-turn cooldown). | "Struck once, mid-incantation, it rang for the length of a full watch. The spell being cast at the time went off a good deal harder than intended." |
| `runners-ankle-cord` | Unique | +2 speed. After directly killing a slower enemy, gain 20% of base Attack and 1 Speed for this fight. Stacks twice (2-turn cooldown). | "Frayed white at both ends from being tied fast and untied faster. The knot in it is a runner's knot, made to come loose with one pull." |
| `bitter-root-charm` | Rare | At the start of your turn, remove your oldest harmful status and recover 6% of your base max HP if a status was removed (3-turn cooldown). | "Chewed flat at one end by someone who kept it in their mouth until the bitterness stopped registering, and the sickness with it." |
| `hunters-tally-stick` | Rare | +10 attack or +18% of base attack, whichever is greater in magnitude. Bypass 30% of one enemy’s Defense at 35% HP or less (3 per room). | "39 notches, each cut only once the thing was confirmed dead. The 40th is half-started and has never been finished." |
| `censer-of-ash` | Unique | +16 magic power or +28% of base magic power, whichever is greater in magnitude. Paid magic attacks gain 15% direct damage per harmful status family on the target, up to 45% (3 per room). | "Nobody has ever emptied the ash inside, and it's still warm. Casters who've held it say the words come out heavier, as though they'd been written somewhere first." |
| `signal-whistle` | Unique | +3 speed. When your skill lowers an ally’s Fear and they have a damaging action queued, grant one such ally 30% more damage on their next direct hit. Expires after 2 turns (3-turn cooldown). | "Blown from a standstill it gives nothing but breath. Blown mid-run it carries three floors down, and everything below turns to look." |
| `threshold-salt-pouch` | Unique | +10 defense or +18% of base defense, whichever is greater in magnitude. After a skill cleanses a party member, shield each living party member for 15% of your max HP for 1 turn (2 per room). | "Enough salt to line every doorway on a floor, and the pouch is still full. Whoever poured the first line stopped at the last door and did not pour that one." |
| `stormglass-orb` | Epic | +20 magic power or +30% of base magic power, whichever is greater in magnitude. After a paid magic attack, strike the first damaged enemy still alive for 70% of base Magic Power as lightning damage (2-turn cooldown). | "The weather inside the glass never matches the weather outside. The caster who kept it learned to glance at it before speaking; the thumb smudge is from that." |
| `unbroken-seal` | Epic | +14 defense or +24% of base defense, whichever is greater in magnitude. +40 max HP or +16% of base max HP, whichever is greater in magnitude. When your Fear rises to 70 or higher, lose 25 Fear and cancel the next harmful enemy status before the end of your next turn (4-turn cooldown). | "Pressed 3 times over the same letter, by 3 different hands, the wax has never been broken. Everyone who carried it said it got easier once they stopped wondering what was inside." |
<!-- docs:end -->

#### 7.2.10.4 Story-category artifacts

These entries are grouped into 4 named categories for design purposes only — mechanically, plain artifacts
rolled through the same rarity tables as everything else in §7.2, no collection mechanic, no tracked
set, no special drop source (except Waystone Shard, below).

**A — Belongings of Those Before** (Thread 4) — deliberately mundane and personal:

- **Worn Wedding Band** (Rare): "'A promise I intend to keep,' they used to say about it. The inside is worn thin on one side, from being turned with the thumb."
- **Child's Whittled Horse** (Rare): "Whittled by hands too unsteady for the job, for someone who would not have minded the wobble. It was never delivered. One leg is short, and it stands."
- **Bundle of Undelivered Letters** (Unique): "Addressed to someone who was never
  told to expect them, tied with string by someone who kept meaning to send just 1 more before
  finally handing over the whole stack. The ink on the top letter has blurred where a thumb rested
  on it, reading it over."

**B — Ritual Fragment** (Thread 1/2, Covenant-adjacent):

- **Half a Chalice** (Rare): "Two people broke this in half on purpose, each taking
  the piece they thought proved they were right. Neither of them made it back down here to settle
  it."
- **Torn Ritual Page** (Unique): "Torn free by the hand that wrote it. The writing stays careful to the last line, then runs off the edge in one long stroke."
- **Snapped Ritual Blade** (Epic): "Forged for
  a single, specific cut that was never explained to the one meant to swing it. It snapped on the
  first and only attempt, cleanly, where the blade was thinnest."

**C — Guardian Remnant** (Thread 2):

- **Guardian's Unburnt Ember** (Unique): "Pulled from something that had stopped moving but had not finished burning. It was still warm on the climb up, and has been cold in every hand since."
- **Guardian's Scale** (Unique): "Pried loose from something nobody who was
  there could agree on the shape of, afterward. It's warm on 1 side no matter how it's turned, and
  hasn't matched a single thing anyone's fought since."

**D — Older Than the Mark** (echoes `still-breathing`'s reveal without repeating it):

- **Cracked Spiral Stone** (Unique): "Scratched into stone with something
  that wasn't a chisel, long before anyone down here started using one. This wasn't a copy of
  anything. Every spiral cut since has been copying this, several hands removed, and none of them
  know it."
- **Fused Twin Coins** (Unique): "2 coins from 2
  different people, melted together by something neither of them chose. One face stays closed in
  on itself; the other's worn open. The seam between them has been scratched at with a knife
  point, never deep."
- **Waystone Shard** (Unique):
  "A shard of something never carved, only grown that way, smooth on every edge but the break. Someone wrapped the break in cloth before carrying it up." *(the floor-100 "Leave" ending's escape condition — §F.4)* **Restricted drop
  source, an exception to the "Drop source" table above**: excluded from the standard
  `treasureOrEvent` roll (so never from Chain 4's 7 zero-cost events, Elite kills, `merchant`,
  `cursed-shrine`, `twin-altars`, or `sacrificial-circle`) — appears only from a Boss kill, or from
  `blood-altar` once `altarPaymentsCount >= events.bloodDebtThreshold2` (8 payments). Full rationale
  and the `restrictedDropSources` mechanism: `10-event-narrative.md` §F.4.

#### 7.2.10.5 Event-tied artifacts

Some items are tied to a specific event, especially the once-lifetime ones. `still-breathing` is
`noArtifactReward: true` (a locked decision, `10-event-narrative.md` Part C.3 — "the reveal is the
reward, no mechanical effect of any kind").

**Mechanism**:

```ts
// EventDefinition, instantReward only
/** Grants this specific artifact instead of rolling from the standard table — for a scene whose
    reward is a specific object described in the text itself, not a generic loot beat. */
guaranteedArtifactId?: Id;
```

```ts
// src/engine/events/openChest.ts
if (!event.noArtifactReward) {
  const artifactId = event.guaranteedArtifactId ?? rollArtifact("treasureOrEvent", ctx.rng, state.floor.depth);
  grantArtifact(state, artifactId);
}
```

**Events that use it**: `waiting-supplies` → `travelers-ration` (`10-event-narrative.md` Part D),
plus the 3 once-lifetime events below, each pointing
`guaranteedArtifactId` at its own dedicated Unique artifact in `data/artifacts.json`:

- **Vigil Cloth** (`vigil-candle`'s guaranteed drop, Unique): "Folded the way you fold something you mean to come back for. It was folded the same way every night, and the last fold was never opened."
- **Torn Lock-Plate** (`broken-seal`'s guaranteed drop, Unique): "The other half
  of what was stamped into the seal, torn away with whatever was behind it. Read together, the two
  halves would complete the spiral. The torn edge is still bright."
- **Worn Chalk Stub** (`half-a-warning`'s guaranteed drop, Unique):
  "Worn down to a nub on a line that should have taken half as much chalk. The last stroke wavers, then starts again lower down."
