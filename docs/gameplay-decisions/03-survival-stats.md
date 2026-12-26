# §3. Survival stats — fear, satiety

*(section 3 of `00-index.md`)*

**Source of truth for every number below**: `data/balance-config.json` field `survival`, read into named constants in `src/engine/survival.ts` (fear-per-round handling, satiety drain, Exhausted/Dying) and `src/engine/actors.ts`/`combatHits.ts` (fear's effect on combat, `04-fear-combat.md` §4). This document names the mechanic and the field that drives it — not the current value.

There are 2 survival stats, tracked at different scopes. Faith, the party's slower third pressure, has its own document (`13-faith-and-religion.md`); this one covers where it meets the rest room and Camp Reflection.

| Stat | Scope | Range |
|---|---|---|
| `fear` | Per character (`Character.survival.fear`) | 0.0–100.0, one decimal place | <!-- docs:intent -->
| `satiety` | Party-wide (`GameState.satiety`) | 0–100 |

Both are clamped to their range via `clamp(...)` wherever they're modified (`src/engine/survival.ts`, `src/engine/resolver.ts`).

### Starting values
`fear` starts at `survival.initialFear` for every new `Character`, independent of class. `satiety` starts at `survival.initialSatiety` (100) once per run, on `GameState`, not per character.

---

## Satiety

Satiety is 1 shared value for the whole party (`GameState.satiety`), not tracked per character.

### Drain — once per room, amount depends on room type

Satiety drains once per room the party resolves, never per combat turn or per action within a fight — a fight can run arbitrarily long without draining satiety on its own. For a room that starts a fight, the drain applies on **victory** (`Game.resolve()`), not on the ambush itself, so a fight that's abandoned mid-way doesn't cost satiety.

| Room outcome | Drain |
|---|---|
| Combat room / Boss room victory, or a combat-triggering event (Guardian Fight/Desecrated Altar) victory | `survival.satietyDrainCombat` (10) |
| Non-combat event (Open Chest, Merchant, Blood Altar, Cursed Shrine, Twin Altars, Sacrificial Circle, Gambling Den, Wandering Hermit, Collapsed Floor) | `survival.satietyDrainEvent` (5) |
| Rest room | `0` — entering or using the Rest room never drains satiety |

Implementation: `drainSatiety(state, amount, log)` (`src/engine/survival.ts`), called from `src/engine/dungeon.ts`'s `enterRoom()` (the shared room-arrival dispatch that `moveToRoom` calls into) for non-combat entries and from `grantVictoryRewards` (`src/engine/victoryRewards.ts`, run by `Game.resolve()` on a victory) for combat.

**A room never drains satiety twice.** Rooms only link forward: `moveToRoom` (`dungeon.ts`) refuses any room that isn't in the current room's `connectedRoomIds`, so the party never walks back into a room it has cleared. `enterRoom`'s dispatch ends in a catch-all branch that drains `SATIETY_DRAIN_COMBAT` for an arrival matching none of its cases (a cleared room, or a combat/boss room with no living monsters). Forward-only movement keeps a cleared room out of reach in play; the dev tools that call `enterRoom` directly (`tools/dev-save-dump`, `tools/curve`) can still land in that branch.

The drain/threshold numbers are sized against the existing floor-generation guarantee: every route already passes through `floorGeneration.minRestRoomsPerRoute`–`maxRestRoomsPerRoute` Rest rooms (`src/data/floorPatterns.ts`), and the Rest room's Eat and drink option restores satiety too (see below) — so a party following any route is expected to hit at least 1 Rest room before satiety drains far enough to reach Exhausted, as long as they don't skip every rest room.

### Exhausted — satiety < 30

While satiety < `survival.exhaustedThreshold` (30), the **whole party** is Exhausted:

- Every character's **own** `attack`, `defense`, `magicPower`, `aggro`, `speed`, `accuracy` is multiplied by `survival.exhaustedStatMultiplier` (≈ 2/3) — `maxHp`/`maxMp` are never touched.
- **Artifact `statBoost` bonuses are not reduced** — only the character's own base/leveled stat shrinks. Example: a character with 30 `attack` + 6 `attack` from an equipped artifact, while Exhausted: `round(30 × 2/3) = 20`, plus the untouched `+6` from the artifact → effective `attack = 26`.

Modeled as a **live-computed condition, not a stored status effect** — mirrors how fear tiers work (`getFearTier(fear)` in `actors.ts`, a function of the current value, not an `ActiveStatusEffect` with `turnsRemaining`). `isPartyExhausted(satiety)` (`src/engine/survival.ts`) is applied inside `recomputeCharacterStats` (`src/engine/party.ts`) — after the character's own base stat, before artifact bonuses are added on top. Whenever `GameState.satiety` itself changes (room-entry drain, Camp, Rest room Eat and drink), `recomputeAllPartyStats(state)` re-runs this for the whole party, so Exhausted turns on/off instantly and continuously as satiety crosses below 30 or back to it — no `StatusEffectDefinition` entry at all.

### Dying — satiety < 10

While satiety < `survival.dyingThreshold` (10), the **whole party** additionally takes a poison-like DOT: every living character loses HP each combat round (`applyDyingDamage`, `src/engine/survival.ts`, called from `resolveRound` in `combat.ts`), using the same per-round tick point the `poisoned` status uses.

Per-round damage is `survival.dyingDamagePerRound` (10) plus `survival.dyingDamageMaxHpFraction` (0.05) of the character's `maxHp`, rounded, so it scales with the party's level instead of fading against a growing HP pool. Same live-computed approach as Exhausted, not a stored status effect. **Stacks with Exhausted** — the Dying threshold sits below the Exhausted one, so both conditions are active at once below the Dying threshold: Exhausted's stat penalty plus Dying's HP tick, simultaneously.

Same reasoning as Exhausted — it's not a normal status-effect instance, so it has no cure mechanic of its own — the only way out is raising satiety back to 10 or more (Rest room, Camp, Exploration Kit).

### Camp — a post-victory option, distinct from the Rest room

A choice offered **after winning any combat room** (regular/Elite/Boss, not just entering a dedicated Rest room — a separate room type with its own 3-option flow, see below):

- Costs **1 Exploration Kit** item (the `data/items.json` entry flagged `campKit`, `exploration-kit`; `combatUsable: false`) — the party starts a run with `party.startingExplorationKits` (6).
- Restores **+30 satiety only** (`survival.campSatietyRestore`) — explicitly **no** HP/MP restore, that's what the Rest room is for.
- Not offered if the party has 0 Exploration Kits left.
- The inventory holds at most `party.maxExplorationKits` (10) kits. Every source goes through `addItem` (`src/engine/survival.ts`): a kit dropped at the cap is lost and left off the reward screen, `waiting-supplies` adds only what fits, and the Runner refuses the sale without taking coins.

Implementation: `Game.camp()` → `campAction` (`src/engine/survival.ts`); UI flow in `src/ui/screens/camp.ts`, wired in after `roomReward` via `proceedAfterVictory`/`finishVictorySequence` (`src/ui/screens/context.ts`).

**Sources**: a drop from any monster, as the only Unique item of the general pool (§7.1), so it takes the whole Unique share of `items.generalTierShare`; the `waiting-supplies` event (`08-events.md` §8.14), which adds 3 kits; and the Merchant's Runner, who sometimes sells one (below).

Exploration Kit's `effects: [{ kind: "modifyStat", stat: "satiety", amount: 30 }]` is what its item card shows. The kit is never used as an item: it is `combatUsable: false`, items can't be used outside combat (`07-items-artifacts.md`), and Camp restores `survival.campSatietyRestore` (30) itself.

---

## Fear

Fear is kept to one decimal place: every change goes through `adjustFear` (`src/engine/survival.ts`), which clamps to 0–100 and rounds to one decimal place, so even the smallest gain is reduced by any `fearResist`, however minor, instead of rounding back to a whole point, and repeated changes never drift. The party panel shows the value rounded down, so the number shown never reaches a tier threshold before the tier itself does; the battlefield marker shows the decimal.

- **Per combat round**: at the end of each round where the fight has **not yet ended**, every living character gains additional fear via `fearGainForRound`/`applyRoundFear` (`src/engine/survival.ts`), called from `resolveRound` (`src/engine/combat.ts`):
  - A base amount (`survival.fearPerRoundBase`), or a higher amount instead (`survival.fearPerRoundLowHp`, not additive with the base) if the character is below a low-HP threshold (`survival.fearLowHpThresholdFraction` of `maxHp`).
  - Both amounts scale up with floor depth (`survival.fearPerRoundDepthGrowth`), each with its own cap (`survival.fearPerRoundBaseCap`/`fearPerRoundLowHpCap`).
  - Reduced by the `fearResist` artifact — see `07-items-artifacts.md` §7.2.
- **Per hit taken**: each time a monster's damage lands on a character (a basic attack or a skill's damage effect, with damage above 0), that character gains fear at once via `fearGainForHit`/`applyHitFear` (`src/engine/survival.ts`), called from `applySkillEffects` (`src/engine/combatCast.ts`) and from the monster basic attack in `src/engine/monsterAI.ts`:
  - A base amount (`survival.fearPerHitTaken`) per hit. A multi-hit skill counts once per target; an area attack counts once for each character it lands on. A miss, a dodge, and damage over time do not count.
  - Scales with floor depth by the same `survival.fearPerRoundDepthGrowth`, capped at `survival.fearPerHitTakenCap`, and is reduced by `fearResist` the same way.
  - Because it lands mid-round, its accuracy/damage penalty already applies to the character's own action later in that round.
- **Skills and items** (`modifyStat` on `fear`, resolved in `src/engine/resolver.ts`): a positive amount is reduced by `fearResist` like every other gain (`resistedFearGain`); a negative amount (Prayer, Rally, Calming Draught…) is applied in full. These keep their usual log line, written with the decimal.
- Every fear change in combat — a rise or a drop, from a round, a hit, a skill, an item or a victory — is shown on the battlefield as `◉ +N` or `◉ -N` over the character, after the session's other icons (`docs/developer-guide.md`, the battlefield section). Round, hit and victory changes add no log line.
- **Winning a fight** — relief depends on how fast the fight was won (`CombatState.roundNumber` at the moment `outcome === "victory"` is set):

  | Fight type | Normal relief | Quick-win relief | Quick-win condition |
  |---|---|---|---|
  | Regular | `survival.fearVictoryRelief` (5) | `survival.fearVictoryReliefQuick` (10) | won with `roundNumber < survival.fearQuickVictoryRoundThreshold` (3) |
  | Elite / Boss | `survival.fearEliteOrBossVictoryRelief` (8) | `survival.fearEliteOrBossVictoryReliefQuick` (12) | won with `roundNumber < survival.fearEliteOrBossQuickVictoryRoundThreshold` (5) |

  Neither pair is additive with the other: the Elite/Boss relief replaces the regular one, never adds to it. Determined by the actual tier of the monster just defeated (`Monster.tier !== "normal"`), not by room type. Implementation: `applyVictoryFearRelief(party, isEliteOrBossFight, roundNumber)`, called from `finalizeRound` when `outcome === "victory"`.
- Rest room ("Talk" option, the `chat` action): reduces fear by `survival.chatFearRelief` (`CHAT_FEAR_RELIEF`, `src/engine/survival.ts`).

Fear does not increase while moving between rooms — it only increases during combat: every round the fight continues, and every monster hit that lands (as described above).

### Fear tiers (shared with `04-fear-combat.md` section 4)

4 tiers, computed by `getFearTier(fear)` (`src/engine/actors.ts`) from the boundaries in `data/balance-config.json` field `combat.fearTierThresholds`:

| Tier | Name |
|---|---|
| 1 | Calm |
| 2 | Uneasy |
| 3 | Panicked |
| 4 | Broken |

---

## Rest room

Entering a rest room, the party takes **one** rest action (`Game.restAction`: `eat`, `chat`, `pray` or `leave`). The screen shows each option's effect as a line under it, in the same format as a reflection answer (`src/ui/effectLine.ts`), computed for the party as it stands: HP and MP are separate chips, and Talk shows a Faith chip only when it would raise Faith.

| Option | Effect |
|---|---|
| **Eat and drink** (`restEatDrink`) | `hp`/`mp` restored by `survival.eatDrinkRestoreFraction` (30%) of max, **plus** `survival.eatDrinkSatietyRestore` (40) satiety, all in 1 action |
| **Talk** (`restChat`, the `chat` action) | `hp`/`mp` restored by `survival.chatRestoreFraction` of max, plus `fear` reduced by `survival.chatFearRelief` — doesn't touch satiety (satiety recovery is tied to "eating"). It also raises Faith by the shared-religion bonus below |
| **Pray** (`restPray`) | Raises Faith by `rest.pray.faith` (20) and reduces every living member's fear by `rest.pray.fearRelief` (5); no HP/MP or satiety |
| **Leave** | Ends the room. If the party never rested, the room still counts as cleared and nothing happens |

**Talk's Faith** (`chatFaith`, `src/engine/survival.ts`) is summed per religion with at least two **living** followers in the party. Each such group adds the value `rest.chat.faithByGroupSize` lists for its size (2, 3 or 4, larger groups count as 4), so a party with no shared religion gets none and the Talk line shows no Faith. The line is computed for the current party, so it changes as members die.

The rest action can be taken once per room: after it the three options are dimmed and ignored, effect lines included, and the footer drops to `[Enter] Leave` (`[4] Trade   [Enter] Leave` with the runner there). Trading with the runner (below) never costs the rest: it works before or after the rest action, in either order, and closing the shop returns to the same menu. The room is marked cleared when the party leaves with Enter, not when it rests or trades. Leaving without resting is allowed and costs nothing. Entering/using the Rest room itself never drains satiety (see the drain table above).

### The Merchant's Runner

On entering an uncleared Rest room there is a `runner.appearChance` (50%) chance the Merchant's Runner is there (`rollRestRunner`, `src/engine/events/runner.ts`, called from `enterRoom`). He is kept in `GameState.restRunner` with his stock, so a save keeps him. With him present:

1. A **notice screen** (`runnerNotice`) comes first, one of 3 appearance texts (`runner.notice0`-`2`, `data/strings.json`); `[Enter]` continues.
2. The Rest screen offers a **fourth option, `[4] Trade`**, next to Eat and drink, Talk, Pray and Leave. Trade opens the shop (`runnerShop`); leaving it (`Game.leaveRunner`) returns to the rest menu with the rest action and the runner still available.
3. **Camp Reflection** shows right after the rest action, or on leaving if the party never rested.

The shop sells 5 distinct items (`rollShopOffers`, `src/data/shopStock.ts`), each listed with a line saying what it does, refreshable like the Merchant (`events.merchantRefreshCostCoins`, `events.merchantMaxRefreshes`), and buys consumables and trophies back at a fifth of the single price. Prices, odds and the offer mix are in `data/balance-config.json` (`runner`, `shop`); item rules in `07-items-artifacts.md`, the coin side in `09-currency.md`.

**Shop tier odds.** Each offer's tier is rolled with the method artifact rarity uses (`07-items-artifacts.md` §7.2, "Rarity odds by depth"): `tierWeightsByDepth` (`src/data/artifacts.ts`) fed with the `shop` block. Floors are grouped in steps of `shop.floorsPerStep`, the step holding `shop.anchorFirstFloor` (51) uses the anchor weights, and every step away multiplies tier `i` (Common = 0, Uncommon = 1, ...) by `tilt ^ (i × steps)` before the weights are renormalized. Prices are flat per tier, so depth changes what a visit's coins buy, not what a tier costs. Two anchor tables, because the shop sells different tiers of each kind:

<!-- docs:begin shopOdds part=anchors -->
*Generated from `data/balance-config.json` (`shop`) by `bun run docs:sync`. Do not edit.*

| Offer kind | Tiers rolled | Anchor at floors 51–60 (C / U / R / Un / E) |
|---|---|---|
| Consumable | Common to Rare | 25 / 35 / 40 |
| Trophy | Common to Epic | 10 / 20 / 30 / 25 / 15 |
<!-- docs:end -->

Resulting odds at `shop.tilt` (2), in percent:

<!-- docs:begin shopOdds part=odds bands=1,21,41,51,71,91 -->
*Generated from `data/balance-config.json` (`shop`) by `bun run docs:sync`. Do not edit.*

| Floors | Consumable C / U / R | Trophy C / U / R / Un / E |
|---|---|---|
| 1–10 | 95.7 / 4.2 / 0.1 | 93.9 / 5.9 / 0.3 / 0.0 / 0.0 |
| 21–30 | 83.3 / 14.6 / 2.1 | 76.8 / 19.2 / 3.6 / 0.4 / 0.0 |
| 41–50 | 47.6 / 33.3 / 19.0 | 31.7 / 31.7 / 23.8 / 9.9 / 3.0 |
| 51–60 | 25 / 35 / 40 | 10 / 20 / 30 / 25 / 15 |
| 71–80 | 3.1 / 17.4 / 79.5 | 0.2 / 1.3 / 8.0 / 26.6 / 63.9 |
| 91–100 | 0.2 / 5.2 / 94.6 | 0.0 / 0.0 / 0.7 / 9.4 / 89.9 |
<!-- docs:end -->

A tier is rolled first, then an item of that tier. A trophy must be one that can drop at this depth (`trophyAvailableAt`: a monster in its `archetypeIds` has `minFloor` at or below the floor), and an item already in this visit's stock is skipped; a tier left with nothing to offer is dropped and the roll repeats over the rest. A trophy offer that finds no trophy falls back to a consumable. Legendary trophies are never offered. Code: `rollShopOffers`, `src/data/shopStock.ts`.

**Exploration Kit.** The kit is not part of those rolls. When the Runner appears, `rollRestRunner` rolls `runner.campKitOfferChance` (0.3) once; on a success one of his 5 offers is a single kit at the Unique single price, never a lot. A refresh rerolls only the other offers: a kit still on the cloth stays, a sold one stays sold, and a visit that began without a kit never gets one. He does not buy kits back.

**Barter.** The Trade screen's `[t] Barter` lists 2 distinct trophy kinds the Runner will take (`barter.offerCount`), sampled without replacement from trophies whose source monsters meet the current floor's minimum-depth requirement, Legendary included. Each offer is made once, both in the same visit if the party can pay. The offer shows what it buys; once traded the buff waits, hidden, for **this floor's elite/boss room**: when that fight starts it applies to the whole party, and it ends with the fight. A buff still waiting when the floor ends is lost.

When the offers are created, each eligible trophy's relative weight is `w(n) = 1 + (inventoryMaxWeight - 1) * n / (n + inventoryHalfSaturation)`, where `n` is its current inventory count (zero if unowned). The parameters are `barter.inventoryMaxWeight` (5) and `barter.inventoryHalfSaturation` (5) in `data/balance-config.json`. Unowned trophies have weight one; at the half-saturation count, the weight is halfway between one and the maximum. More copies increase the weight with diminishing returns toward that maximum. Every eligible trophy retains a positive chance, and no affordable offer is guaranteed. Inventory changes during the visit do not reroll existing offers; paid refresh remains shop-only.

- **What each trophy costs and buys** is its entry in `data/barter.json` (loaded by `src/data/barter.ts`): `cost`, the number of that trophy a trade takes, and `effects`, a list of effects of two kinds: `{ "kind": "statBoost", "stat", "percent" }` and `{ "kind": "healOverTime", "maxHpPercentPerTurn" }`. Every trophy must have exactly one entry; the loader refuses the file otherwise.
- **`statBoost`** adds `percent` of the stat's effect to the party's stat when the fight starts: `attack` (which also raises magic power), `defense` (a share of effective HP, `defenseMitigationX + defense`) or `speed`. Defense takes that form on purpose: damage taken scales with `defenseMitigationX / (defenseMitigationX + defense)`, so +P% of the defense stat alone would deliver only `defense / (defenseMitigationX + defense)` of the effect +P% of effective HP does, roughly half at a defense of 47. The bonus is rounded but never below 1 for a stat the buff raises (`statBonus`), so a small percent still does something at low stats; a stat of 0 (a non-caster's magic power) gets nothing.
- **`healOverTime`** heals `maxHpPercentPerTurn` percent of max HP each turn; it must equal that tier's heal status (`barter.regenStatusIdByTier`) `maxHpPercent` in `data/status-effects.json`. An entry may hold at most one; the loader refuses more.
- **The shipped values** follow a pattern: the trophy's tier sets the strength P (5 / 8 / 12 / 15 / 18 / 22%) and the cost (5, or 3 for Epic and 1 for Legendary); the most common `monsterType` among the monsters that drop it sets the main stat (armored, tanky, sentinel → defense; bruiser, striker, glass → attack; balanced → attack and defense at half each) and their most common `race` adds a second effect at half of P. The strength comes from the trophy's final tier rather than its monster's `powerTier`: the tier already folds in `powerTier`, the `minFloor` bump and the group step, so using `powerTier` as well would count `minFloor` twice. That pattern is only how the file was written; the game reads the file.
- **Once per floor.** After a barter on a floor, the Runner of a later Rest room on that floor offers no barter (`GameState.barterUsedDepth`).
- **Where a bought buff waits.** The traded trophy's id goes into `GameState.pendingBarterBuffs`. `enterRoom` (`src/engine/dungeon.ts`) calls `applyPendingBarterBuffs` when the fight in the floor's boss/elite room begins: it adds up the percent each stat gets across every pending trophy, works out each living character's bonus from their own stat, and applies it as the statuses named by `barter.statStatusIds` (`blooded`, `attuned`, `hardened`, `quickened`) and `barter.regenStatusIdByTier` (`knitting`, `knitting-ii` … `knitting-vi`, one per tier) (`data/status-effects.json`) with `barter.activeDurationTurns`, long enough that only the end of the fight removes them. Bought buffs stack with no cap, and `advanceToNextFloor` (`src/engine/game.ts`) empties whatever is still waiting.

Code: `src/engine/events/barter.ts`.

### Camp Reflection

A further piece of content at Rest rooms, independent of which rest action is taken and
separate from `08-events.md` §8.6's post-event reflection in its data (`data/camp-reflections.json`) and its
trigger, deliberately, since the register is different: §8.6 is a short in-the-moment beat
reacting to 1 room; Camp Reflection is the party looking back at its own *accumulated* pattern of
exchanges across the whole run so far, fires at most 4 times ever, and is meant to land each time
rather than repeat. It shares §8.6's answer shape, effect lines and rules (`08-events.md` §8.6), so every answer carries visible effects. It is armed on entering the Rest room but shown right after the room's rest action, or on leaving if the party never rested; trading alone does not trigger it.

**Tracking** — its own `GameState` fields, none of them touching `narrativeCounters`,
`eventOutcomes`, `pendingEventExit`, or `eventReflectionStances`:

```ts
/** Increments by 1 each time the party resolves an event in LORE_EXPOSURE_EVENT_IDS
    (src/data/loreExposure.ts) — every event id except one marked noLoreExposure (open-chest, the 1
    event explicitly "Outside the Balance", 12-world-bible.md §12.12) and the scripted Gatekeeper.
    Never resets, never decreases. Written in closeEvent() (src/engine/events/shared.ts), alongside
    but independent of that function's eventOutcomes/firedOnceEventIds writes; a combatReward event
    won in combat never reaches closeEvent(), so grantVictoryRewards
    (src/engine/victoryRewards.ts) increments it on that victory instead. */
loreExposureCount: number;

/** Set at rest-room entry (enterRoom's "rest" branch, src/engine/dungeon.ts) when a new tier —
    computed fresh from loreExposureCount each time, not stored — is higher than the highest tier
    already present in campReflectionChoices. Skipped if state.pendingEventExit is currently set
    (narrow defensive check only, not a dependency). Cleared once the player picks a response. */
pendingCampReflectionTier: 1 | 2 | 3 | 4 | null;

/** Which shown answer (its index among the answers `shownOptions` returned) was picked at each tier — a genuine per-tier record, unlike
    eventReflectionStances (overwritten on repeat), since each tier fires exactly once per run. */
campReflectionChoices: Partial<Record<1 | 2 | 3 | 4, number>>;
```

Tier thresholds against `loreExposureCount` (a balance decision, not a lore one): tier 1 at
`survival.campReflectionTier1Threshold` (3), tier 2 at `survival.campReflectionTier2Threshold` (8),
tier 3 at `survival.campReflectionTier3Threshold` (15), tier 4 at
`survival.campReflectionTier4Threshold` (25).

**Skip-to-highest, not sequential**: if the party jumps straight from tier 0 to tier 3 between 2
rest visits (event rooms aren't evenly spaced with rest rooms), only tier 3's content shows — tiers
1-2 are silently skipped, never shown later. Same design language `08-events.md` §8.5's chain-tier
escalation uses (a jump straight to tier 2 never backfills tier 1's text), implemented separately
here, not shared code. Fires deterministically the first time a new tier is reached, no
chance roll — unlike §8.6's reflection, which needs `reflectionRepeatChance` because it can
trigger many times per event id; Camp Reflection fires at most 4 times, ever.

**UI**: its own screen (`"campReflection"` in `UiState`, `src/ui/state.ts`, rendered from
`src/ui/screens/campReflection.ts`), not a variant of the `eventExit` screen,
triggered from the rest-room entry flow rather than from event-room `closeEvent()`. It lists the shown answers with their effect lines, the same way an exit scene does, and has no "leave without a word": the party always answers. After a pick the log reports the branch that was taken (`reflection.result`).

**Content — all 4 tiers.** Tier 0 (Untouched) has no content — nothing has happened
yet, nothing to reflect on, same principle as Open Chest/Collapsed Floor having no §8.6 reflection.

**Tier 1 — Use**

> "Someone checks their supplies before sleep, same as every night. Their hand goes to the right
> pouch first."

- "You pack yours the same way and go to sleep."
- "You count what's left in the pouch and write the number down."
- "You watch their hand find the pouch in the dark."

**Tier 2 — Optimization**

> "Someone has marked tonight's map with which rooms paid off and which didn't."

- "You mark tomorrow's route the same way."
- "You add a mark for the room that nearly killed you."
- "You trace tomorrow's route with a finger. It's the shortest way past every room worth the detour."

**Tier 3 — Dependence**

> "Whoever was closest paid today. At camp, the rest of you kept eating."

- "You put your bowl down and look at the one who paid."
- "You pass them the bread."
- "You look at your own hands, turning them over once."
- Plague and Healing only (`requires: religionInParty`, the answer is hidden without a living follower): "You clean and bind the hand of the one who paid."

**Tier 4 — Unawareness**

> "Someone asks what's for dinner. Someone else answers with their mouth full. The knife by the
> fire still has today's blood on it."

- "You wipe the knife on your sleeve and hold out your bowl."
- "You start to tell them about today, then ask for the salt."
- "You look at the knife until someone asks if you're going to eat."

**Effects.** Every answer declares its effects in `data/camp-reflections.json`, with a `readFrom` phrase that must appear in its text, and obeys the rules in `08-events.md` §8.6 (a tier is refused at load otherwise). Faith across the camp answers as a group is held to the same no-tied-direction rule as the events' stances.

**Craft notes**: Camp Reflection is the party looking at itself, not at any altar, so its prompts
stay at the fire — supplies, a route, a meal — and each one is 1–3 sentences with a single
observable detail: a hand finding the right pouch, a route bent around the altars, the rest of the
party eating while one of them has paid, a bloodied knife beside the dinner talk. The altar itself
is only ever named at second hand, and the drift (§12.5) is carried by what the party's hands do
out of habit, never by a line telling the player how it feels. Tier 4 ends on the knife: the cost
has become one more object by the fire. The answers per tier (three, and a fourth one-religion answer at tier 3) are gestures — what the hand does
next — not opinions, and they are bespoke per tier rather than a `curious`/`wary`/`dismissive`
relabeling. Each set gives three distinct readings of the same moment (fall in with it, take
note of it, look at it squarely), but what those gestures can be changes as the habit deepens — by
tier 4 even the attempt to say something turns into asking for the salt — so one fixed label set
would have forced a fit the content no longer supports. The conditional answer at tier 3 is a fourth reading that only a follower of Plague and Healing has: the one who binds the wound.

**Downstream effect on 1 other event**: does not touch `eventOutcomes` as part of its own tracking
— but the moment tier 4 resolves, 1 line writes a synthetic tag into the *existing* `eventOutcomes`
map: `state.eventOutcomes["camp-reflection"] = "unaware"`. A narrow, deliberate bridge: Camp
Reflection's own tracking stays fully independent as specified above; this single key exists only
so the `crossEventVariants` pipeline (`10-event-narrative.md` Part B.1) can reference
it with zero changes to that pipeline's own code. `wandering-hermit` has a `crossEventVariants`
entry keyed on `{"eventId": "camp-reflection", "outcome": "unaware"}` — of the 3 recurring figures,
he's the 1 who learned this exact drift the hard way (`12-world-bible.md` §12.8), so he's the most
plausible to notice it in someone else before they notice it in themselves:

> "Rubble has been pushed back to the walls to clear a patch of floor, and an old man sits cross-legged in the middle of it, a spiral mark scarred into his forearm. He looks
> at your hands before your face, and holds out an open palm while you talk."

`pickEventText()`'s priority order makes
`returnDescription` win over `crossEventVariants` on any visit after the party's 1st meeting with a
recurring NPC. Since Unawareness is a late-run state almost always reached *after* a party's first
hermit visit, the `crossEventVariants` entry alone would almost never be seen. A 2nd, narrower
field, `EventDefinition.campReflectionUnawareEcho?: string`, is appended to `returnDescription`
the same way `stanceEcho` is — covering every visit after the first, while the
`crossEventVariants` entry above still covers the rarer case of reaching Unawareness before ever
having met the hermit:

> "He shuts his eyes for the trade before you've set anything down."

**Compliance check against `12-world-bible.md`**: no mechanic here implies the dream is tracking
the party — `loreExposureCount` is entirely the party's own accumulated behavior, read outside
this mechanism only by the 1 synthetic bridge tag above and by the ending checkpoint, which offers
its `"full"` set of choices only at tier 4 (`endingCheckpointMode`, `src/data/endings.ts`). Agency stays real at every tier
(§12.5) — tier 3's "whoever was closest paid" and tier 4's knife by the fire both show the
party's own hands acting, never the dream choosing for them. Resolves nothing on §12.9's open list — entirely about the party's own psychology, never
about Sleeper, the Covenant, or any of the 3 recurring figures' unresolved questions. Never names
"Sleeper," "Covenant," or "the Balance."

Tier logic lives in `src/data/loreExposure.ts` and the text in `data/strings.json` (`ui.campReflectionTier<N>Prompt` / `ui.campReflectionTier<N>Option<1-3>`); UI in `src/ui/screens/campReflection.ts`.
