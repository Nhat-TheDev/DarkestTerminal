# §8. Event Room

*(item 8 of `00-index.md`)*

Event room logic lives in `src/engine/dungeon.ts`, `src/engine/game.ts`, `src/engine/events/*.ts`, `src/data/events.ts`, `data/events.json`. There is no Treasure room type (`RoomType` has no such value). `open-chest` (§8.8 below) fills that role — a guaranteed artifact, no combat, no choices — as one of several possible Event room outcomes rather than its own dedicated room.

**Naming convention**: `id` is in English (matching §7), the description/flavor text is in English (translated).

**Source of truth for every number below**: the event catalog and its `kind`/`forceEquip` fields live in `data/events.json`; roll weights, HP-cost percentages, coin costs, and the §8.5 chain thresholds / §8.6 reflection-repeat chance all live in `data/balance-config.json` field `events` (Cursed Coins overview: `09-currency.md`).

---

## 8.1 Mechanic Overview

Every time the party steps into a room with `RoomType === "event"`, the system rolls 1 event id via `rollEvent(rng, depth, firedOnceEventIds)` (`src/data/events.ts`), split across 2 tiers with an even roll within each tier:

<!-- docs:begin eventTiers -->
*Generated from `data/events.json` and `data/balance-config.json` (`events`) by `bun run docs:sync`. Do not edit.*

| Tier | Total weight | Includes |
|---|---|---|
| Common | 65 | `open-chest`, `guardian-fight`, `merchant` (from floor 2), `desecrated-altar`, `old-count`, `doubled-back`, `the-delay`, `waiting-supplies` |
| Rare | 35 | `two-at-the-chest` (from floor 5), `blood-altar`, `cursed-shrine`, `twin-altars`, `sacrificial-circle` (from floor 2), `gambling-den` (from floor 2), `wandering-hermit` (from floor 3), `collapsed-floor`, `vigil-candle` (from floor 15, once per run), `broken-seal` (from floor 15, once per run), `half-a-warning` (from floor 35, once per run), `still-breathing` (from floor 70, once per run), `the-wanderer` (from floor 10), `the-one-who-stayed` (once per run) |
<!-- docs:end -->

- **Common** — light, familiar events with few branches. Weight: `events.commonTierWeight` (`data/balance-config.json`).
- **Rare** — heavier events with deeper risk and trade-offs. Weight: `events.rareTierWeight`.

The roll is otherwise independent of party state. Two gates narrow the pool, both shown in the table above:

- `minFloorDepth` — the event is never rolled before that floor. The narrative events in `10-event-narrative.md` Part C.3 use it to hold back late reveals. `merchant`, `gambling-den`, `sacrificial-circle` and `wandering-hermit` use it because floor 1 is too early for a price. These rooms need coins, an equipped artifact, or both. A fresh run starts with `party.startingCoins` (50) and no artifacts, and the Gatekeeper (§8.7) asks for those coins before floor 1. A party that pays has nothing left; one that keeps them could afford the cheapest offers, which would make keeping the coins the obvious answer. Floor 1's Elite guard always drops an artifact and its combat rooms pay coins, so most parties can afford them once the gate opens. The gate is depth only and doesn't read the party's coins or artifacts, so a party that is still short past it gets the room with every option locked except leaving.
- `onceLifetime` — excluded from the roll pool once fired, tracked in `GameState.firedOnceEventIds` (10-event-narrative.md Part C.3, Part D).
- `kind: "scripted"` — never rolled at all and not in the table above. The engine shows the event at a fixed point instead (`the-gatekeeper`, §8.7).

All Artifact rewards in §8 share the same depth-scaled `treasureOrEvent` rarity odds (`artifactRarityWeights`, `src/data/artifacts.ts`) defined in `07-items-artifacts.md` §7.2 "Level bands & drop schedule", **unless an event states its own table** (e.g. `collapsed-floor` rolls the Boss odds, `sacrificial-circle` and `wandering-hermit` use a fixed table with a minimum tier floor).

```
EventDefinition {
  id: Id
  name: string
  description: string
  kind: "instantReward" | "combatReward" | "artifactShop" | "hpGamble" | "cursedOffer" | "pairedOffer" | "artifactSacrifice" | "fortuneExchange" | "rescueGamble" | "coinGamble" | "guardPair" | "scripted"
  tier: "common" | "rare"
  forceEquip?: boolean       // true only for twin-altars, see 07-items-artifacts.md §7.2
  minFloorDepth?: number     // rollEvent() gate — never rolled before this floor (values in the tier table above)
  onceLifetime?: boolean     // rollEvent() excludes it once fired
  freeTake?: boolean         // §8.5 Chain 4 — a zero-cost artifact grant, counted in freeRewardsTakenCount
  noLoreExposure?: boolean   // never counts toward loreExposureCount; open-chest only
  retiredCharacterEvent?: boolean  // rolls only once a retired character is recorded, {{class}} names its class; the-one-who-stayed only
  escalation?: { counter: keyof narrativeCounters, thresholds: [string, string, string] }  // §8.5 Chain 2/3 — the counter and the 3 events.* threshold names; sacrificial-circle/blood-altar
  reflectionRequiresOutcome?: string // reflection shows only when eventOutcomes[id] holds this tag
  removedOnFounderVictory?: boolean  // 10-event-narrative.md Part F.5 — leaves the roll pool once the founder falls
  noArtifactReward?: boolean // instantReward only — still-breathing/the-delay/the-wanderer/the-one-who-stayed skip the usual artifact grant
  guaranteedArtifactId?: Id  // instantReward only — grants this exact artifact instead of rolling; waiting-supplies, vigil-candle, broken-seal, half-a-warning
  guaranteedItems?: { itemId: Id, count: number }[]  // instantReward only — items added to the inventory on top of the artifact; waiting-supplies only
  backdrop?: string          // scene in data/backdrops.json shown while the event stands outside any room; the-gatekeeper only

  // Narrative layer fields (§8.2-§8.6) — optional, never change an event's underlying mechanic,
  // only what description/prompt text is shown and when.
  returnDescription?: string | Record<"won" | "lost" | "declined", string>   // §8.3 — merchant/wandering-hermit (string) or gambling-den (object, keyed by last outcome)
  stanceEcho?: Partial<Record<ReflectionStance, string>>                    // §8.6 — appended to returnDescription per the party's dominant reflection stance; wandering-hermit only
  campReflectionUnawareEcho?: string   // appended to a returnDescription visit once eventOutcomes["camp-reflection"] is "unaware"; wandering-hermit only
  chainBuildupDescription?: string     // §8.5 Chain 1 — guardian-fight/desecrated-altar only, shown at 2 skips
  chainForcedDescription?: string      // §8.5 Chain 1 — shown at 3 skips, Skip option hidden from then on
  chainForced2Description?: string     // §8.5 Chain 1 tier 2 — 2nd+ firing, past chainTier2MinFloorDepth
  chainForced3Description?: string     // §8.5 Chain 1 tier 3 — 3rd+ firing, past chainTier3MinFloorDepth
  chainEscalatedDescription?: string   // §8.5 Chain 2/3 (sacrificial-circle/blood-altar) and Chain 4 (its 7 free-reward ids), permanent once threshold crossed
  chainEscalated2Description?: string  // §8.5 Chain 2/3 tier 2 — higher threshold, past chainTier2MinFloorDepth
  chainEscalated3Description?: string  // §8.5 Chain 2/3 tier 3 — higher threshold still, past chainTier3MinFloorDepth
  crossEventVariants?: CrossEventVariant[]  // 10-event-narrative.md Part B.1 — conditional text keyed off other events' outcomes, checked after chain states
  descriptionVariants?: string[]       // Part B.2 — random alternate base scenes, picked once per room and pinned
  narration?: Record<string, string>  // §8.26 — required for non-scripted events; semantic action/outcome passages
  instantRewardActionLabel?: string    // overrides "Open the chest" for instantReward events whose scene isn't a chest
  reflection?: {                       // §8.6 — the exit scene's prompt and answers; absent on open-chest/collapsed-floor/the-one-who-stayed/the-gatekeeper/two-at-the-chest
    prompt: string
    escalatedPrompt?: string           // shown instead of `prompt`, only for the 4 events with a chain, once escalated
    escalated2Prompt?: string          // shown instead of `escalatedPrompt`, once tier-2 escalated
    escalated3Prompt?: string          // shown instead of `escalated2Prompt`, once tier-3 escalated
    options: ReflectionOption[]        // 3 to 5 answers, each with a stance, effects and optional conditions — §8.6
  }
}
```

`guardian-fight` and `desecrated-altar` both use `kind: "combatReward"` — **they share the same handling mechanics in the engine, differing only in `id`/`name`/`description`**. The engine dispatches on `kind`, never on an event's `id`, so a new event that reuses a kind is a JSON-only change. `cursed-shrine` uses `kind: "cursedOffer"` (1 offer that may be Cursed, taken or declined) and `twin-altars` `kind: "pairedOffer"` (2 offers, take one); `sacrificial-circle` uses `kind: "artifactSacrifice"` and `wandering-hermit` `kind: "fortuneExchange"`, both operating on an artifact the party already owns rather than a plain new roll; `gambling-den` has its own `kind: "coinGamble"` (§8.19 — it never takes an artifact as its cost, and only rarely pays one out as a reward).

Every Artifact granted by any event in this section — whether revealed up front or rolled blind then revealed — goes through the same **decision flow** described in `07-items-artifacts.md` §7.2: Equip (any character, replacing 1 of their own ordinary artifacts if full) or Discard (unless Cursed/`forceEquip`, which skips straight to a forced Equip). None of the per-event sections below repeat that flow — they only describe what's specific to that room.

On event choice screens, each choice that costs or gives something shows it in up to two dim lines under the choice: `Cost:` (coins, HP, an artifact, a fight) and `Result:` (what the party gets, or its odds). A line is left out when there is nothing to show, so Leave and Decline have none. Every figure in them is read from `data/balance-config.json` (`events`) or the event's own record (`guaranteedArtifactId`, `guaranteedItems`, `noArtifactReward`) when the screen is drawn (Two at the Chest also names the room's two guards), and the choice labels themselves name only the action. When a `Result:` names a specific artifact (Cursed Shrine, Twin Altars, a merchant offer's detail screen, a scene with a `guaranteedArtifactId`), it ends in `*` (`**` for Twin Altars' second altar), and a note under the choices repeats the marker with the artifact's rarity, effect and description; the description above the choices stays the room's own. The lines are built in `renderMain` (`src/ui/screens/events.ts`) with `optionDetailLines` and `footnoteLines` (`src/ui/effectLine.ts`). A choice that spends the visit also asks for a second press of its key (`developer-guide.md`, "Key hints", R7).

An event text marks what the room holds, asks for or puts in the way with `[[` and `]]`: the chest, the cup, the thing behind the altar, the stranger's "Put it on the crate." The event and gatekeeper screens draw those parts in the title colour (`eventTextLines`, `src/ui/screens/events.ts`); the log and the journal read the text with the marks dropped (`plainEventText`, `src/data/events.ts`). Every text a room can show (description, variants, chain and return texts) marks at least one part when the room gives, asks or fights; a room that gives nothing (`the-delay`, `still-breathing`, `the-wanderer`, `the-one-who-stayed`) marks none. A fight for a reward marks both, so `guardian-fight` lights the chest and whatever is waiting past the light. The marks must open and close in pairs, unnested, or the game refuses to load (`assertEventDataConsistent`), and `test/events.test.ts` holds the at-least-one rule. Docs quote event texts without the marks.

---

## 8.2 Shared Worldview — the Sleeper & the Covenant

Darkest Terminal runs entirely on a TUI — no cutscene, no character portrait, no illustrated environment. Flavor text is the only tool the game has to convey its world, so every event description in this section is written as a piece of 1 coherent world rather than a set of unrelated vignettes.

**The Sleeper** — an entity the dungeon was built to contain or worship (deliberately left ambiguous which). It never physically appears in the game; its presence is only ever felt through:

- **The Covenant** — a cult (extinct or still active, also left ambiguous) that built the shrines and altars, and marks/wards the ground where a Guardian already seems to be present — never built or summoned by them, `12-world-bible.md` §12.6: `guardian-fight`, `desecrated-altar`, `merchant`, `blood-altar`, `cursed-shrine`, `twin-altars`, `sacrificial-circle`.
- **The Hermit** (`wandering-hermit`) — a Covenant priest who broke with it. In-fiction, this is why they're the only NPC who can strip a Cursed artifact (§8.4/§8.20): they know the Covenant's own rites and use them against it.
- **The Stranger** (`gambling-den`) — explicitly **not** Covenant. An outsider who deals only in coin, never blood or artifacts as a *cost* (only as a rare *prize*, the round-4 jackpot).
- **Ordinary people** — `open-chest`, `collapsed-floor` (§8.8, §8.21), and 3 of the 4 events at §8.11-8.14 (`old-count`, `doubled-back`, `waiting-supplies`) stay mundane on purpose: remnants of past adventuring parties who didn't make it, reflecting the game's own permadeath theme back at the player, with no Covenant/Sleeper connection at all.
- **Evidence of the schism, not an actor in it** — `broken-seal` and `half-a-warning` (§8.23-8.24) are the containment/communion split's own wreckage: a torn seal, a witness's testimony. Neither event is Covenant ground itself, and neither is written to confirm which side of the split was right.
- **Pure dream-logic** — `the-delay` and `vigil-candle` (§8.13, §8.22) carry no institution and no remnant-of-a-person framing at all; they exist to show the dungeon's physical rules breaking on their own, without any Covenant/Sleeper vocabulary attached.
- **The Covenant's own origin, undercut** — `still-breathing` (§8.25) is the 1 event that reaches past the Covenant to what it copied its central symbol from; still never named, but the deepest single piece of evidence in the game.

| Event id | Faction | Why (1 line) |
|---|---|---|
| `open-chest` | — (mundane) | belongings of a dead adventurer |
| `two-at-the-chest` | — (no mark) | two guards over a chest of Stardust; the text carries no Covenant sign |
| `guardian-fight` | Covenant, containment-leaning | present at disturbed, marked ground — not built or summoned by the Covenant, only warded and claimed by them (12-world-bible.md §12.6) — spiral scratched closed, coiled tight |
| `merchant` | Covenant | a pilgrim trading relics scavenged from deeper floors |
| `desecrated-altar` | Covenant, containment-leaning | a Sleeper shrine, disturbed — spiral cut into the base, closed like a knot (§12.6) |
| `blood-altar` | Covenant, communion-leaning | a pact-altar, blood is literally the toll — spiral unwound and open at its center (§12.6) |
| `cursed-shrine` | Covenant | the Covenant's idol — the three eyes watch how deep the party has gone |
| `twin-altars` | Covenant, communion-leaning | a Covenant rite that tests a pilgrim by forcing an irreversible choice — spiral carved open at the center (§12.6) |
| `sacrificial-circle` | Covenant, communion-leaning | Covenant ritual ground — trades enchanted-for-enchanted only; spiral traced in blood, open at one end (§12.6) |
| `wandering-hermit` | ex-Covenant (apostate) | the only source that can strip a curse |
| `gambling-den` | outsider | explicitly not Covenant — coin only, never blood/artifacts as cost |
| `collapsed-floor` | — (mundane) | another trapped adventurer, not a Covenant device |
| `old-count` | — (mundane) | a stranger's obsessive counting, interrupted mid-mark |
| `doubled-back` | — (mundane) | footprints with no exit — mortality, not doctrine |
| `the-delay` | — (pure dream-logic) | a reflection that lags — no institution, no remnant of a person |
| `waiting-supplies` | — (mundane, edges into Covenant only via §8.5's cross-event text) | a bundle nobody came back for |
| `vigil-candle` | — (pure dream-logic, deliberately unconnected) | a candle that shouldn't still be burning, kept as atmosphere, not evidence |
| `broken-seal` | schism evidence, dual-reading | a torn seal read as communion OR containment depending on the party's own recent bias — never both, never neither |
| `half-a-warning` | schism evidence | a personal testimony, not a Covenant ritual object |
| `still-breathing` | Covenant's own origin, undercut | reveals the spiral was copied, not invented by the Covenant |
| `the-wanderer` | — (mundane, a remnant who gets a voice) | a different lost adventurer each time; specified in `10-event-narrative.md` Part E |
| `the-one-who-stayed` | — (personal) | a figure in the gear of the class that stayed behind in an earlier run's Stay ending; specified in `10-event-narrative.md` §F.2 |

Not every Covenant event picks a containment/communion lean — `merchant` and `cursed-shrine` are left
ambiguous on purpose, per `12-world-bible.md` §12.6's own caution against forcing every location to
declare a side.

`the-wanderer` and `the-one-who-stayed` have no entry of their own below; their specs live in `10-event-narrative.md` (Part E and §F.2).

**Tone, for any future writer touching this content**: the game never confirms whether the Sleeper is real, a delusion of the Covenant, or already dead. No event ever *names* the Sleeper or the Covenant to the player, in dialogue or narration — the player only ever sees a **trace** (an unexplained mark, brand, or pattern recurring across otherwise-unrelated events) and is meant to notice the repetition without being told what it means.

---

## 8.3 Recurring Characters

Only 3 **personified** events qualify: `merchant` (the pilgrim), `wandering-hermit` (the apostate), `gambling-den` (the stranger). Every other event gets no "we've met" callback. Most are locations or rituals; `the-wanderer`, `the-one-who-stayed` and `the-gatekeeper` (§8.7) have a figure in the scene but no return text.

From the 2nd time the player resolves one of these 3 events in a run, the room shows `EventDefinition.returnDescription` instead of `description`. Tracked via `GameState.metNarrativeNpcIds: Id[]` (ids of personified events already met this run — resets on New Game, persists through save/load) — set in `resolveEventEntry` (`src/engine/dungeon.ts`), read by the same function and by `currentEventDescription()` (`src/ui/screens/events.ts`, re-derives the same text on every re-render within a visit).

`gambling-den` needs 3 return variants instead of 1 plain string, since the line branches on `GameState.lastGamblingDenOutcome?: "won" | "lost" | "declined"` (the outcome of the player's most recent visit — undefined until the 1st visit closes). `EventDefinition.returnDescription` is therefore typed `string | Record<"won" | "lost" | "declined", string>` — only `gambling-den` uses the object form. Set by `rollRound()`'s loss/jackpot branches (`"lost"`/`"won"`), `gamblingDenStop()` (`"won"` — banking a pot the player chose to walk away with still counts as a win), and `gamblingDenLeave()` (`"declined"`), all in `src/engine/events/gamblingDen.ts`.

| Event id | Return text (2nd+ meeting) |
|---|---|
| `merchant` | "A hooded figure bows over a cloth of new wares, its hands folded at the same height, the bow dipping to the same depth." |
| `wandering-hermit` | "The old man has cleared a space on the stone in front of him. 'Back again. Set it down where I can see it.'" |
| `gambling-den` (won) | "The stranger sets the three cups mouth-down without looking up. 'Didn't expect a winner to come back for more.'" |
| `gambling-den` (lost) | "The stranger sets the three cups mouth-down without looking up. 'Back for more? I like watching the same face lose twice.'" |
| `gambling-den` (declined) | "The stranger sets the three cups mouth-down without looking up. 'Changed your mind? Show me the face that walked away.'" |

No change to any event's mechanics — Merchant/Gambling Den/Hermit work exactly as in §8.10, §8.19, §8.20.

---

## 8.4 Cursed Artifact

The events in §8.16–8.21 that touch this mechanic rely on a concept from `07-items-artifacts.md` §7.2: **Artifacts with a negative effect**.

```
ArtifactDefinition {
  ...
  isCursed?: boolean   // true = artifact has ≥1 negative effect, shown as a warning when offered at an event
}
```

No dedicated `ArtifactEffect` kind is needed for most Cursed artifacts — the existing `statBoost` field is reused with a negative `amount`. 1 dedicated kind exists purely for the Cursed case:

| Effect | How it's used for Cursed |
|---|---|
| `statBoost` | negative `amount` — reuses the field as-is |
| `curseAggroBoost` | `{ kind: "curseAggroBoost"; amount: number }` — adds aggro to the character wearing it, monsters prioritize targeting this character |

The Cursed catalog (each pairing 1 negative effect with 1 stronger-than-usual positive effect to compensate) lives in `data/artifacts.json`, filtered to `isCursed: true` entries.

A Cursed Artifact **occupies a normal equipment slot** (costs 1 of the character's slots, `07-items-artifacts.md` §7.2), with no additional cost beyond that when equipped, and skips straight to the forced-Equip branch of the decision flow (no Discard option). It only appears via `cursed-shrine` (§8.16) or as an unlucky outcome of `sacrificial-circle` (§8.18) if the roll happens to land on exactly one of the Cursed ids in the standard pool. The **only** way a Cursed artifact can leave a character afterward is Wandering Hermit's Exchange fortune (§8.20) — there is no free "remove curse" service.

---

## 8.5 Event Chains

4 small, independent chains, each reusing a counter the player's own choices already produce. Every chain changes flavor text only — no mechanic described elsewhere in §8 changes because of a chain. Tracked via `GameState.narrativeCounters` (never decrease, except Chain 1's `guardianFightsSkipped`, which resets after it fires):

```ts
narrativeCounters: {
  guardianFightsSkipped: number;     // Chain 1
  artifactsSacrificed: number;       // Chain 2
  altarPaymentsCount: number;        // Chain 3
  guardianGrudgeFiredCount: number;  // Chain 1 tier 2 — see below, never resets
  freeRewardsTakenCount: number;     // Chain 4
}
```

Chains 1-3 each also have a **tier-2 escalation** (`12-world-bible.md` §12.13) past its first threshold, gated by floor depth (`events.chainTier2MinFloorDepth` (15)) in addition to the counter, and a **tier-3 escalation** (`10-event-narrative.md` Part C.2) one gate deeper still (`events.chainTier3MinFloorDepth` (35)), so an early/lucky/rich run can't reach either tier on the counter alone. Chain 4 (below) is deliberately single-tier, not 3 — see its own entry for why.

### Chain 1 — "The Guardian's Grudge" (`guardianFightsSkipped`, `guardianGrudgeFiredCount`)

Reuses the "Leave without fighting" choice from §8.9. **This counter is shared across both event ids** — `guardianFightSkip()` (`src/engine/events/guardianFight.ts`) is the same function for both `guardian-fight` and `desecrated-altar`, so skipping 1 of each counts as 2 toward the same total, not 1 toward 2 separate counters.

- **At 2 skips**: the next room that rolls `guardian-fight` or `desecrated-altar` shows `chainBuildupDescription` — Skip is still offered, nothing mechanical changes, just 1 quiet detail changed in the description (guardian-fight's reads "Claws scrape on stone in the dark corner, then once more, a stride nearer the door.").
- **At `events.guardianGrudgeForcedThreshold` (3) skips**: the next such room shows `chainForcedDescription` (per-id — guardian-fight's and desecrated-altar's differ) and **does not offer Skip** — `enterGuardianFight()` is the only option, checked both in the UI (`eventCombatReward` screen hides the option) and in `guardianFightSkip()` itself (rejects the call as a 2nd line of defense).
- The counter **resets to 0** after that forced encounter fires, so the whole cycle (quiet buildup → forced fight) can happen again later in a long run rather than exactly once. `guardianGrudgeFiredCount` increments alongside the reset and never resets itself — it's how a later firing can tell it isn't the first.
- **Tier 2**: once `guardianGrudgeFiredCount >= 1` (this chain has fired before) and floor depth is past `events.chainTier2MinFloorDepth`, the next forced encounter shows `chainForced2Description` instead — per-id like tier 1, each one a single line placing the threat further out toward the party than before (guardian-fight's scraping starts "while you're still on the stairs"; desecrated-altar's glow "had reached the doorframe"). Skip is rejected exactly as at tier 1.
- **Tier 3**: once `guardianGrudgeFiredCount >= 2` and floor depth is past `events.chainTier3MinFloorDepth`, the next forced encounter shows `chainForced3Description` instead — also per-id, each one physical evidence of how many times this has already happened (claw marks worn deep between the corner and the stairs; the altar's spiral scored through with a blade, "more than once"). Skip stays rejected.

`Room.chainVariant?: "buildup" | "forced" | "forced2" | "forced3"` records which text variant a given room resolved to (set by `resolveEventEntry`) — needed because `guardianFightsSkipped` resets right after firing, so by the time §8.6's reflection shows, the counter alone can no longer tell which variant a given room actually was.

### Chain 2 — "The Circle Remembers" (`artifactsSacrificed`)

Increments on every successful `sacrifice()` call (`src/engine/events/sacrifice.ts`), across the whole run (not reset per floor; one sacrifice per visit, §8.18). Once it reaches `events.circleRemembersThreshold` (5), every subsequent `sacrificial-circle` room uses `chainEscalatedDescription`: "Old dried blood traces a spiral across the stone. Your packs come off at its open end, the way they do at camp." Once it reaches `events.circleRemembersThreshold2` (10) **and** floor depth is past `events.chainTier2MinFloorDepth`, it uses `chainEscalated2Description` instead. Once it reaches `events.circleRemembersThreshold3` (20) **and** floor depth is past `events.chainTier3MinFloorDepth`, it uses `chainEscalated3Description` instead. No mechanical change at any tier — `rollArtifactWithMinRarity` behaves exactly as in §8.18.

### Chain 3 — "Blood Debt" (`altarPaymentsCount`)

Increments by 1 on every successful `bloodAltarPay()` (§8.15) and `collapsedFloorAttempt()` (§8.21) call — "successful" meaning the character had enough HP to pay. Counts *visits*, not HP spent, so a low-level character paying often and a high-level character paying rarely accumulate the same way regardless of how their maxHP (and therefore their HP cost) has grown. Once it reaches `events.bloodDebtThreshold` (4), the next `blood-altar` room uses `chainEscalatedDescription`: "Carvings on the pedestal ooze toward the cup. Someone has the knife out and the bandage ready." Once it reaches `events.bloodDebtThreshold2` (8) **and** floor depth is past `events.chainTier2MinFloorDepth`, it uses `chainEscalated2Description` instead. Once it reaches `events.bloodDebtThreshold3` (16) **and** floor depth is past `events.chainTier3MinFloorDepth`, it uses `chainEscalated3Description` instead. No mechanical change at any tier.

`pickReflectionPrompt()` (`src/engine/events/shared.ts`) mirrors the same tier-3-before-tier-2-before-tier-1-before-base priority for §8.6's reflection prompt on all 4 events that can escalate.

### Chain 4 — "Taken, Never Given" (`freeRewardsTakenCount`)

Increments by 1 on every successful resolution of the 7 event ids that grant an Artifact for literally
no cost of any kind — `open-chest` (§8.8), `old-count`, `doubled-back`, `waiting-supplies`,
`vigil-candle`, `broken-seal`, `half-a-warning` (§8.11, §8.12, §8.14, §8.22-8.24; `the-delay` and `still-breathing` are
excluded — both are `noArtifactReward: true`, so there's nothing taken to count). Written alongside
each one's existing grant call, the same pattern `loreExposureCount` uses
(`03-survival-stats.md`'s Camp Reflection). Never resets, never decreases.

Unlike Chains 1-3, this one isn't gated on floor depth alone — it also requires the party to have
never paid a cost anywhere else in the run: `narrativeCounters.altarPaymentsCount === 0` **and**
`narrativeCounters.artifactsSacrificed === 0` (blood-altar never paid even once, sacrificial-circle
never fed even once). A party that's paid either cost, however rarely, no longer qualifies, no matter
how many free rewards it's also picked up alongside that — this chain is specifically about parties
that have never given anything back to anything, not just parties that happen to favor free rooms.

Once `freeRewardsTakenCount >= events.freeTakenThreshold` (proposed **12** <!-- docs:intent --> — flagged as
balance-tunable, like every other chain threshold, pending real run-length data) **and** both paid
counters above are still 0, every subsequent room of any of the 7 ids above shows its own
`chainEscalatedDescription` — a single tier instead of 3 (a party this one-sided doesn't need 3
separate gradations to land the point). Each of the 7 is its own one-line scene showing the party's
habit of taking: the pry bar "gone blunt at the tip" (`open-chest`), eyes going to the floor under the
tally marks "for whatever was left behind" (`old-count`), a pack "already full of bundles tied the same
way" (`waiting-supplies`), the vigil's cloth that "would make a good bandage" (`vigil-candle`), and so
on — no two of them share a line, e.g.:

> "A chest sits in the rubble. The pry bar you carry for these has gone blunt at the tip."

No mechanical change — same artifact roll, same grant, same everything; flavor only, exactly like
Chains 1-3.

**Feeds `10-event-narrative.md` Part F**: reaching this escalation is the 2nd, independent way the
floor-100 checkpoint's Leave-only gate can trigger (§F.1) — alongside, not instead of, "the blood
debt breaks" (Chain 3). Different shape of the same idea: Chain 3's trigger is a reciprocal exchange
that broke after being honored many times over; this one is a party that was never in a reciprocal
exchange with anything down here to begin with. Both read, from the dungeon's side, as the exact same
absence (§12.4) — nothing here ever had a stake in this party either way.

**Cross-event continuity and the description variant pool** (`10-event-narrative.md` Part B.1/B.2) sit below chain-state priority in `pickEventText()`'s resolution order — a room only falls through to a `crossEventVariants` match or a random `descriptionVariants` pick once no chain state applies. `GameState.eventOutcomes` records a per-event outcome tag (a generic `"resolved"` fallback from `closeEvent()`, or a specific tag from `bloodAltarPay`/`bloodAltarLeave`/`collapsedFloorAttempt`/`collapsedFloorLeave`/`sacrifice`) that `crossEventVariants` conditions read.

---

## 8.6 The Exit Scene and Post-Event Reflection

A committed room-event action first shows its action-specific narration (§8.26). Reflection is a separate, later screen: the **exit scene** (`eventExit`, `src/ui/screens/events.ts`), shown after applicable rewards and before the party moves on. It contains the event's prompt, numbered answers with their effect lines, and `[Enter] Leave without a word`. Leaving silently applies no effect and records no stance, so a later visit still counts as a first reflection for the repeat chance. The scripted Gatekeeper keeps its own flow.

`GameState.pendingEventExit: { eventId, withReflection } | null` is armed once the room clears and saved with the run. `Game.pickReflectionAnswer` applies an answer and clears it; `Game.leaveEventRoom` clears it without an effect. A combat event reaches its existing exit flow after victory, rewards, artifact decisions and the camp offer; entry narration does not add another post-victory passage.

When an acknowledged narration belongs to an event whose pending exit has `withReflection: false`, `Game.acknowledgeChoiceNarration` also consumes that empty exit. Continue then resumes any journal work or returns to the room, without another title-only Leave screen. The plain exit form (event name and `[Enter] Leave`) remains available for existing continuations that have no pending narration, including older saves and combat resolution. A missing reflection never suppresses the action's narration.

### Reflections carry effects

A reflection answer is a trade with a visible cost. It declares what it does to Faith, Fear, Satiety, HP and MP, the effect line shows it before the player picks, and what it does depends on **which event it is, which answer it is, who is in the party and what has happened in this run**. The same kind of answer (lean in, keep your distance, move on) helps in one room and hurts in the next, so no habit settles the matter and a player keeps reading. `12-world-bible.md` §12.13 keeps the one constraint that matters for the writing: no stance may be reliably the bad one.

**Answers.** An event has three to five answers. Each declares a `stance`: `curious`, `wary` and `dismissive` for the open answers, `devout` (an act of faith or care) and `defiant` (an act against the place) for the conditional ones. The stance is recorded in `GameState.eventReflectionStances` (overwritten on each re-trigger, not a history log) and still feeds `stanceEcho`. A stance with no echo line adds none.

**Shape** (`ReflectionOption`, `src/types/events.ts`):

```ts
type ReflectionOption = {
  stance: ReflectionStance;        // curious | wary | dismissive | devout | defiant
  text: string;                    // the gesture, narrator's second person
  requires?: ReflectionCondition[];// all must hold for the answer to be shown
  feeds?: boolean;                 // the gesture eats or drinks; only then may Satiety rise
  outcomes: ReflectionOutcome[];   // one entry is certain; several are a roll
};
type ReflectionOutcome = {
  chance?: number;                 // share of the roll; the plain outcomes of one answer sum to 1
  when?: ReflectionCondition[];    // the first outcome whose `when` holds is used; the plain ones are rolled otherwise
  effects: ReflectionEffect[];
};
type ReflectionCondition =
  | { religionInParty: Id }        // a living member of that religion
  | { counterAtLeast: { counter: keyof narrativeCounters; threshold: string } } // threshold names an events.* balance value
  | { lastGambleOutcome: "won" | "lost" | "declined" };
type ReflectionEffect = {
  stat: "faith" | "fear" | "satiety" | "hp" | "mp";
  size: "small" | "medium" | "large";
  sign: 1 | -1;
  target?: "party" | "mostAfraid" | "mostHurt" | { religion: Id }; // Faith and Satiety are always party-wide
  readFrom: string;                // the phrase of the answer text that shows this effect
};
```

- **Sizes are never raw numbers.** An effect names a size, and `reflection.effectSizes[stat][size]` in `data/balance-config.json` resolves it, so reflection balance is tuned in one place and `data/events.json` carries no figures. Faith, Fear and Satiety sizes are points; HP and MP sizes are a share of the target's maximum. The game editor runs the same load checks before it writes a size, so it can't save one the catalog rules reject.
- **Targets and signs are checked at load.** A `target` must be `party`, `mostAfraid`, `mostHurt` or a known religion id, and `sign` must be 1 or -1 (`catalogRuleErrors`, `src/data/reflectionCatalog.ts`).
- **No effect kills or empties a bar.** HP clamps at 1, MP and the survival values clamp to their ranges. Accepted temple donations also preserve life (§13.4); narration adds no death path.
- **Conditions read religion, run history and dice, never a bar.** They never look at Faith, Fear, Satiety or HP, so an answer cannot be shown or hidden by how well the party is doing. `counterAtLeast` reads a `narrativeCounters` value against an `events.*` threshold; `lastGambleOutcome` reads `GameState.lastGamblingDenOutcome`.
- **The roll** happens when the answer is picked, from the run's rng, so a seeded run stays reproducible. The roll is drawn even when a journal scene replaces the reflection (`afterEventAction`, `src/engine/game.ts`), so the rng stream does not depend on the journal.
- **Fear gains** land as the declared size times the Faith factor (`04-fear-combat.md`) and each member's own fear resistance, using the Faith the party had when the answer was picked, whatever order the effects list in. The line shows the declared size, not the product.

**How it reads on screen.** The effect line is mechanical register; the answer text stays flavor. Numbers are the resolved sizes, an HP or MP effect shows as a percent of maximum, and a targeted effect names its target in brackets: `(most afraid)`, `(most hurt)`, or the religion's name. A roll shows every branch with its odds, joined by the same separator. A conditional answer leads with its label: the religion's name in its color, or a short history label from `ui.reflectionCondition.*` in `data/strings.json`. Effect lines come from `src/ui/effectLine.ts`, the one formatter shared with the rest room and Camp Reflection. After a pick, the log reports the branch that was taken in one plain line.

### Reading the effect off the words

An effect is read off what the answer's words show, never added to balance a table. Every effect names in `readFrom` the phrase of the answer that shows it, and the catalog check requires that phrase to appear word for word in the text. If a stance's answers lean one way, the fix is a different gesture, written to show its own effect, not a reason invented for a number. The same applies when the effect is a cost: a gesture that spends effort shows it.

### Rules every answer obeys

`catalogRuleErrors` (per reflection, `src/data/reflectionCatalog.ts`) enforces rules 1 to 4, 7 and 8: the loaders refuse an event or a Camp Reflection tier that breaks one (`src/data/events.ts`, `src/data/loreExposure.ts`). `stanceSpreadErrors` enforces rules 5 and 6 across the whole catalog, and `test/reflection.test.ts` runs it. Rule 9 is a reading rule, checked by reading each answer under its prompt.

1. **Grounded.** Every effect's `readFrom` phrase appears in the answer text, and a reader of that phrase could guess the effect's direction.
2. **Something happens.** Every answer has at least one effect, and an answer that costs nothing carries only small effects.
3. **No answer is simply worse.** Answer X beats answer Y when, for every stat and target, X's worst outcome is at least Y's best, and strictly better somewhere. No shown answer may be beaten that way, so a gamble is never beaten by a safe answer unless its best case loses too. Conditional answers are compared only with the answers shown alongside them. Leaving without a word counts as an answer here: an answer that leaving beats, with nothing to gain and something to lose, fails.
4. **A full choice without conditions.** Every reflection shows at least three answers with no condition.
5. **Each stance goes either way on Faith.** Across the events, each of `curious`, `wary` and `dismissive` has at least one answer that raises Faith and one that lowers it.
6. **No stance is tied to a Faith direction.** For each of those three stances across the events, and for the Camp Reflection answers as one group, neither raising nor lowering Faith appears on more than a stated share of the answers (`MAX_FAITH_DIRECTION_SHARE` in code). Fear is left out on purpose: someone who keeps their distance or walks on is calmer for it, and an answer that pretended otherwise would be false to the character. What varies between rooms is what that calm costs (Faith, MP, Satiety, HP) and what the conditional answers add.
7. **Satiety rises only when the gesture eats, drinks or fills a waterskin**, and those answers are marked `feeds`. Satiety falls only when the gesture spends effort or gives food away.
8. **No twins.** No two answers in one reflection carry the same effects.
9. **One moment: in the room, after the event, before leaving.** Prompts and answers are set there: never "behind you", "on the way out" or "outside the room". An answer is the last thing the party does in the room, which may include how it leaves ("take the stairs", "keep your eyes forward the rest of the way down"). It never retells how the event went and never undoes what the prompt states. No answer needs "you go back", because the party has not left yet.

Faith appears in an answer only where the room touches belief. The gambling den belongs to an outsider who deals in coin, so none of its answers move Faith.

### Frequency, replacement and gate

**Frequency**: always shown the first time the player resolves a given event id in a run; a `events.reflectionRepeatChance` chance every time after that (`armEventExit`).

**Replaced by the journal**: when the same room clear opens a journal deduction scene, the reflection is dropped for that visit. For a narrated action, narration comes first, then reward decisions and journal work; its empty exit is consumed by Continue. Existing continuations without narration retain their plain exit. The reflection's roll is still drawn and the event is not recorded as reflected, so a later visit can still show it (`Game.afterEventAction`).

**Engagement gate**: some events (`blood-altar`, `sacrificial-circle`, `wandering-hermit`, `guardian-fight`, `desecrated-altar`) write reflection text that describes their core action having happened (a payment taken, a trade struck, a fight won). Each names the outcome tag in its `reflectionRequiresOutcome` field (`data/events.json`); `armEventExit` checks it against `GameState.eventOutcomes` and suppresses Reflection if the party merely left or declined. These successful leave/skip actions still narrate, then Continue consumes their empty exit. An unaffordable or invalid attempt only shows its existing error. `bloodAltarLeave()` and `sacrificeLeave()` do not qualify. The tag lives for the whole run, so `hermitLeave()` and `sacrificeLeave()` end through `leaveEvent` (`src/engine/events/shared.ts`), which arms a plain exit: a trade or sacrifice from an earlier visit never makes a later Leave read as one; neither does `guardianFightSkip()`, which writes an explicit `"skipped"` outcome tag, distinct from the win path's `"resolved"` (written in `grantVictoryRewards`, `src/engine/victoryRewards.ts`), so a skip can never be mistaken for a won fight. That also keeps `broken-seal`'s containment-reading cross-event variant (`10-event-narrative.md` Part B.1) from firing off a mere skip.

**Escalated prompt**: the 4 events with a chain (`guardian-fight`, `desecrated-altar`, `sacrificial-circle`, `blood-altar`) show `reflection.escalatedPrompt` (and the tier 2 and 3 prompts) instead of `reflection.prompt` when the resolution that just happened was the chain-escalated one, so a player who just lived through Chain 1's forced encounter gets a reflection that matches what happened. Only the lead-in line changes; the answers stay the same (`pickReflectionPrompt`, `src/engine/events/shared.ts`).

### `stanceEcho`

`EventDefinition.stanceEcho` (a line per stance) is appended to a `returnDescription` visit based on the party's dominant recorded stance across `eventReflectionStances` (`dominantReflectionStance()`, `src/engine/dungeon.ts`), with no echo if none is recorded yet or the top two are tied. It is flavor only: a stance echoes in text, never in a mechanic (`12-world-bible.md` §12.13). Only `wandering-hermit` uses it, each line written to stay readable more than one way, as §12.13's "a leaning, never a verdict" rule asks.

### Where the exit scene is armed

From two places, since not every event closes the same way: `closeEvent()` (`src/engine/events/shared.ts`) for the choice-based events plus the Skip or Leave half of the three combat events, and `Game.resolve()`'s victory branch for the Fight-and-win half of `guardian-fight`, `desecrated-altar` and `two-at-the-chest`. Both go through `Game.afterEventAction`, which finds journal fragments first and then arms the exit scene.

### Content

The answers, their effects and their `readFrom` phrases live in `data/events.json` under each event's `reflection`, and the Camp Reflection tiers in `data/camp-reflections.json` (`03-survival-stats.md`). The prompts and the gestures are written with the `darkest-terminal-voice` skill: from the character's place in the scene, using only what the room's description and prompt already show, each gesture in the narrator's second person and ending on an object or an action. This document does not copy the text; the data is the source.

---

## 8.7 The Gatekeeper (`the-gatekeeper`) — *Scripted*

> "Wind comes down off the hills and into the cave mouth, and none of it comes back out. An old man leans on a staff beside the opening, a lantern hung from its tip. The rock at the threshold is worn smooth at shoulder height, where hand after hand has steadied itself before going in. 'Most who pass leave something with me. Coin, by custom. Keep it if you like. The way in doesn't close.'"

Not a room. Every new run opens on this scene after party and ability selection, before floor 1's entry room, with its own sprite (`data/sprites.json` → `events["the-gatekeeper"]`) in the battlefield's event slot. `kind: "scripted"` keeps it out of `rollEvent()` and out of `loreExposureCount`, and it has no reflection prompt: it happens outside the dungeon.

The run starts with `party.startingCoins` (50) and the toll is `gatekeeper.tollCoins` (50), both in `data/balance-config.json`.

- **[1] Leave the coins with him** — the toll is taken. He warns the party ("The first thing that shines, leave it where it lies"), then blesses them. A party holding fewer coins than the toll is refused ("Not enough coins on hand.") and can only keep them.
- **[2] Keep your coins** — he laughs once, says "Good luck, then", and nothing else. No blessing.

Once answered, either way, his reply stays on screen and he presses a square of hide into the party's hands: the map of the floor, the one the Battlefield shows while a path is chosen (`technical-decisions.md` §1). **[1] Take the map** is the only option; the map is not refused. The step lives in the screen's UI state, not in `GameState`, and the map shows on every floor whether or not this beat was seen. Then a path list in the same form as a cleared room's follows, with floor 1's entry room as the only path. **[1] Move** steps into it and starts its ambush. Items, artifacts, Save and Quicksave can't be used at the gate. The run's slot is written once when the run is created, so quitting before stepping in reopens on the unanswered scene with the starting coins.

**The blessing** is the `blessed` status (`data/status-effects.json`). It raises each character's DEF, ATK and MAG by a percentage of that character's own value, with one `modifyCombatStat` effect per stat. Every effect in the status must have `amount` 0 and a positive `minPercent`, because the blessing's log line is built from them; the game checks this at load.

It covers the first `gatekeeper.blessingRooms` (5) rooms of floor 1, counted on entry (`countBlessedRoom`, `src/engine/events/gatekeeper.ts`). The entry room is the first. Combat and event rooms count; rest rooms don't. Entering floor 1's guard room ends it on the spot, and the guard room is never blessed. When the covered rooms run out, or the guard room cuts it short, one log line says so.

Every fight that starts in a covered room, including an event's guardian fight, starts with `blessed` on each living party member. It is applied for `gatekeeper.blessingDurationTurns` (999) turns, long enough to outlast any fight, so the party panel shows it as (∞). Like the Runner's barter buffs, it expires when the fight is won.

The answer is kept in `GameState.gatekeeperAnswer` (`"paid"` / `"refused"`). A dev-dump save that lands mid-run counts as `"refused"` and never shows the scene. A save from before the scene existed loads with `null` and no blessing.

**No recurring NPC, no chain.**

---

## 8.8 Open Chest (`open-chest`) — *Common*

> "Rubble has spilled across half the floor, and a grey haze of stone dust still hangs in the torchlight. A cracked oak chest sits crooked on top of the pile, its iron bands flecked with rust. Whoever carried it this far didn't carry it any further."

No combat, no price to pay. Entering the room shows the flavor text and a single **[1] Open it** action (`instantRewardActionLabel`, so the lockbox and the stacked pack read right too) (`Game.openChest()`, `src/engine/events/openChest.ts`) — the artifact isn't granted until the player actively chooses to open it, so the room's description gets a beat on screen before the loot/decision flow takes over. Opening grants 1 Artifact rolled on the standard rarity table, which goes through the normal decision flow (`07-items-artifacts.md` §7.2).

**No recurring NPC, no chain, no reflection** — kept deliberately mundane along with Collapsed Floor (§8.21); see §8.2.

---

## 8.9 Guardian Fight (`guardian-fight`) & Desecrate the Altar (`desecrated-altar`) — *Common*

**Shared mechanic** (`kind: "combatReward"`):

- On entering the room, the player is shown the flavor text plus 2 choices — **[1] Enter and fight** or **[2] Leave without fighting** (`Game.enterGuardianFight()` / `Game.skipGuardianFight()`, `src/engine/events/guardianFight.ts`) — no fight starts automatically on room entry. Leaving without fighting costs nothing and grants nothing (there is no separate "flee mid-combat" mechanic in this game; the only way to walk away is choosing not to enter in the first place).
- Choosing to fight spawns 1-2 monsters (`spawnEventGuardianMonsters`, `src/data/floor.ts`) from the current floor's **medium/strong power-tier archetypes only** (weak-tier archetypes are excluded — a "guardian" is meant to feel like a real threat, not a lone weak monster babysitting a chest), scaled up further via `events.eventGuardianStatMultiplier` (`data/balance-config.json`) on top of that — heavier than a normal combat room, but well below an Elite (they spawn at normal tier, so no elite-tier action weights apply and none of their elite skills are reachable).
- Win the fight → guaranteed 1 Artifact rolled on the standard rarity table, through the normal decision flow.
- Lose the fight → no Artifact, the game's existing combat-loss consequences apply as normal (no special rules for the Event room).

**The only difference between the two ids**: flavor text.
- `guardian-fight`: "The torch reaches only halfway across this room; the rest is a black that smells of musk and wet fur. A chest sits in the far corner. Beside it, a closed spiral is scratched into the wall, and somewhere past the light, claws scrape slowly on stone. The scraping stops."
- `desecrated-altar`: "The room is lit from one place: a stone altar giving off a pale red light that rises and falls, slow as breathing. The glow stains the walls the colour of a healing burn. A spiral is cut into the base, closed like a knot. On the far side of it, a long shape lies curled around something that glints."

**Chain escalation**: repeatedly choosing "Leave without fighting" builds toward a forced encounter — see §8.5 Chain 1, "The Guardian's Grudge." **Reflection**: see §8.6.

---

## 8.10 Merchant Encounter (`merchant`) — *Common*

> "A lamp gutters on the stone, smelling of oil, over a cloth spread with goods, each with a spiral mark burned into it. A hooded figure bows."

No combat (`kind: "artifactShop"`). On entering the room:

1. A **fixed 4** offers are pre-rolled (`events.merchantOfferCount`, `data/balance-config.json`; each rolled independently on the standard §7.2 rarity table) — fixed for this visit, unless refreshed (below).
2. Each offer clearly displays its **name, description, rarity, and coin price** (`events.merchantPriceCoins` per rarity — Common 50 / Rare 70 / Unique 100 / Epic 150, `09-currency.md`).
3. **Refresh** — the player may pay `events.merchantRefreshCostCoins` (10) to re-roll all 4 offers as a fresh independent set (the old 4 are gone, not added to), up to `events.merchantMaxRefreshes` (3) times per visit (so up to 4 distinct offer-sets total: the initial roll + 3 paid refreshes). Locked once the party can't afford it or the refresh limit is used up.
4. Buy at most **1 offer per visit** overall (unaffected by how many times the offers were refreshed) — the party pays coins directly, no character HP or payer selection needed. Purchasing grants the Artifact through the normal decision flow.
5. **Locked, not hidden**, if the party doesn't have enough coins for that offer — coins can't go negative, so this is a hard block rather than the HP-based safety check other events use.

Implementation: `merchantPurchase`/`merchantRefresh`/`merchantLeave` (`src/engine/events/merchant.ts`).

**Recurring**: the same figure returns on later visits — see §8.3. **Reflection**: see §8.6.

---

## 8.11 Old Count (`old-count`) — *Common*

> "The air here is still and smells of wet chalk. Your torch finds the wall first: tally marks from knee height to as high as an arm can reach, hundreds of them, cut by one hand in rows as neat as stitching. A satchel hangs from a peg driven into the lowest row. The last row stops mid-stroke."

No combat, no price to pay (`kind: "instantReward"`) — same shape as Open Chest (§8.8): the flavor text shows first, a single confirm action grants the artifact. The confirm option reads **[1] Move on** (`EventDefinition.instantRewardActionLabel`) rather than "Open the chest" — there's nothing here shaped like a container. Confirming (`Game.openChest()`) grants 1 Artifact rolled on the standard rarity table, through the normal decision flow.

**Cross-event variant**: once the party has resolved `open-chest` or `collapsed-floor` this run (either outcome, for `collapsed-floor`), the satchel on the wall is described as rotted — "A satchel hangs from a peg driven into the lowest row, its strap rotted through at the buckle." (10-event-narrative.md Part B.1, pair 13; see §8.5's cross-event-continuity paragraph for the resolution mechanism).

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.12 Doubled Back (`doubled-back`) — *Common*

> "Dust lies even and grey across the floor, deep enough to hold a print sharp at the edges. Footprints lead into this room and stop in the middle. None lead back out. Where they stop, something lies on top of the dust."

Same shape as §8.11 — **[1] Move on**, 1 Artifact on the standard table.

**Cross-event variant**: same trigger as Old Count — `open-chest` or `collapsed-floor` resolved this run — the description gains "The tread is worn down at the heel, like yours." (Part B.1 pair 12).

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.13 The Delay (`the-delay`) — *Common*

> "Still water pools at the edge of the room, black and flat, and the only sound is a slow drip from the ceiling into a far corner. The surface holds the torchlight like polished glass. Your reflection catches up to you a half-second late, every time you move."

Same shape as §8.11/§8.12 — **[1] Move on** — but **`noArtifactReward: true`**: no Artifact at all, pure information. Along with `still-breathing`, `the-wanderer` and `the-one-who-stayed`, it has no reward attached, and it is the only common-tier event without one, so that common-tier events don't read as an unbroken loot piñata (10-event-narrative.md Part D) — not every anomaly in the dungeon pays out.

**No cross-event variant, deliberately** — no institution, no recurring character, no remnant-of-a-person framing. The plainest possible "this place doesn't fully obey physics" moment, kept isolated on purpose as the template for any future event that needs no Covenant/lore baggage at all (10-event-narrative.md Part D).

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.14 Waiting Supplies (`waiting-supplies`) — *Common*

> "The corridor bends here, and in the dry angle of the bend, out of the draft, a bundle sits wrapped and tied at the base of the wall, where someone would leave it to come back for later. The cloth smells faintly of smoked meat. The rope is knotted tight, every turn laid the same way. Dust lies thick on the knot."

Same shape as §8.11-8.13 — **[1] Move on** — but `guaranteedArtifactId: "travelers-ration"` rather than a standard-table roll: the reward is specifically the bundle described in the scene, not an unrelated artifact pulled from nowhere (10-event-narrative.md Part D).

The bundle also holds supplies: `guaranteedItems` adds **3 Exploration Kits** to the inventory (`openChest`, `src/engine/events/openChest.ts`) and the result message lists them. The kit is not sold anywhere, so this event is one of its two sources, with the Unique-tier monster drop (§7.1).

**Cross-event variant**: once the party has resolved `merchant` this run (any outcome), the rope's knot is "the same mark burned into the merchant's goods" — the only tie between this event and the Merchant's spiral motif (Part B.1 pair 11). Without that prior visit, the base line above carries no such match.

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.15 Blood Altar (`blood-altar`) — *Rare*

> "A copper smell fills the room before the torchlight finds the pedestal. Worn carvings run down its sides and ooze a dark, still-warm liquid, a spiral unwound and open at its center. The liquid creeps along every channel toward one cup and stops a finger's width short of it."

No combat. On entering the room, the player may:

- Choose 1 character in the party, pay a flat % of that character's maxHP (rounded down — `events.bloodAltarHpPercent`, `data/balance-config.json`, exported as `BLOOD_ALTAR_HP_PERCENT` in `src/engine/events/bloodAltar.ts`) → immediately receive 1 fully random Artifact rolled on the standard §7.2 rarity table (you don't know what you'll get in advance — unlike the Merchant, where the specific Artifact is shown up front), through the normal decision flow.
- Or decline, leaving the room without losing anything.

**Safety limit**: if the HP cost is ≥ the chosen character's current HP, the "pay the price" option is locked for that character until a different character with enough HP is chosen, or the room is left. Still HP-only — not a coin event (the flavor text frames losing HP as the actual narrative price, not a shop transaction).

**Chain escalation**: repeated payments (combined with Collapsed Floor's, §8.21) build toward an escalated description — see §8.5 Chain 3, "Blood Debt." **Reflection**: see §8.6.

**Restricted-drop exception**: once `narrativeCounters.altarPaymentsCount >= events.bloodDebtThreshold2` (8), a successful payment's artifact roll also includes `waystone-shard` (`07-items-artifacts.md` §7.2.10.4, "D — Older Than the Mark") as a possible result — the only event room where that id can ever appear, alongside a Boss kill. Below that count, the roll is the standard `treasureOrEvent` table exactly as described above, `waystone-shard` excluded like everywhere else. See `10-event-narrative.md` §F.4 for why.

---

## 8.16 Cursed Shrine (`cursed-shrine`) — *Rare*

> "Candle stubs ring the base of a statue, long cold, their wax gone grey with dust. The statue has three eyes carved one above the other. One of them is open. It wasn't the same one a moment ago. Its stone hands are held out at waist height, and something rests in the cupped palms."

**No combat** (`kind: "cursedOffer"`). Pre-rolls 1 random Artifact that may be Cursed (`rollArtifactOrCursed`, `src/data/artifacts.ts` — a fixed chance of landing in the Cursed-Artifact pool from §8.4, otherwise a normal roll on the standard table) — **shown in full before you accept it** (unlike `blood-altar` — you see the specific artifact and know whether it's cursed or not, you just don't know what it will be until the single roll happens).

- Step 1: roll, show the result: Accept's `Result:` line names the artifact (and says if it is cursed), and a `*` note under the choices gives its rarity, all its effects (the negative one too) and its description.
- Step 2: the player chooses **Accept** or **Decline** (nothing is lost by declining — unlike `blood-altar`, which requires paying up front).
- If Accepted: it goes through the normal decision flow — forced-Equip if it turned out Cursed, optional Equip/Discard otherwise.

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.17 Twin Altars (`twin-altars`) — *Rare*

> "Two stone pedestals face each other across a narrow room, close enough to touch both at once. Each is carved with a spiral open at the center, and a small object sits on top of each. The air between them is a little colder than the air around. A hairline crack already runs across the floor between them."

**No combat** (`kind: "pairedOffer"`, `forceEquip: true` — the only event that forces immediate equipping). No resource is paid — the price is the missed opportunity.

- **2 specific Artifacts are pre-rolled independently** (2 separate rolls on the standard table), with full name/effects/rarity shown for both at once.
- Choose **exactly 1**, the other disappears forever (no leaving and coming back to change your mind — once chosen, the room clears immediately).
- **There's no "decline both" option** — this room forces a decision, unlike every other event in the game.
- The chosen Artifact then goes through the forced-Equip branch of the decision flow (`07-items-artifacts.md` §7.2) — the player designates a character; if that character is already at 3/3, they must discard 1 of *that character's own* ordinary artifacts first (a different, non-full character doesn't help).

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.18 Ritual Circle (`sacrificial-circle`) — *Rare*

> "The floor here was swept once, and the broom marks are still in the dust. In the middle, old dried blood traces a spiral across the stone, open at one end. A flat stone sits at the open end, worn hollow in the middle. The broom marks stop a stride short of the blood on every side."

**No combat** (`kind: "artifactSacrifice"`). Sacrifice 1 **currently-equipped** artifact (every owned artifact is equipped somewhere) to roll a new Artifact, with the rarity bound to be **equal to or higher than** the tier of the sacrificed artifact — `rollArtifactWithMinRarity` (`src/data/artifacts.ts`), which renormalizes a fixed `50 / 30 / 15 / 5` table (common / rare / unique / epic) — deliberately not scaled by floor depth — excluding tiers below the threshold.

Choose the artifact to sacrifice from anywhere across the party, confirm → it's permanently removed → roll immediately, the result goes through the normal decision flow. One sacrifice per visit: the sacrifice closes the room (`closeEvent`), the same as a choice in any other event room. Every paid choice (sacrifice, blood altar, collapsed floor, hermit trade) refuses a second call once its room has closed (`openEventOfKindError`, `src/engine/events/shared.ts`). A later `sacrificial-circle` room on the run allows one more.

**Chain escalation**: repeated sacrifices across the whole run build toward an escalated description — see §8.5 Chain 2, "The Circle Remembers." **Reflection**: see §8.6.

---

## 8.19 Wandering Gambling Den (`gambling-den`) — *Rare*

> "Lamplight and the smell of cheap tallow gather around an upturned crate. A stranger shuffles three cups across its top, worn pale in a circle by the same motion, his forearms bare and unmarked. The cups click together, quick and even. 'Put it on the crate. I want to see your face when the cup comes up.'"

**No combat** (`kind: "coinGamble"`). A pure Cursed-Coin escalating gamble, up to 4 rounds, the stake carrying forward as long as the player keeps winning and choosing to continue — it **never wagers an Artifact**.

<!-- docs:begin gamblingRounds -->
*Generated from `data/balance-config.json` (`events.gamblingDenRounds`) by `bun run docs:sync`. Do not edit.*

| Round | Stake (= the pot so far) | Win chance | On win |
|---|---|---|---|
| 1 | 20 coins | 70% | pot → 40 coins |
| 2 | 40 coins | 50% | pot → 80 coins |
| 3 | 80 coins | 40% | pot → 160 coins |
| 4 | 160 coins | 30% | **2 Epic Artifacts** — the pot converts into the jackpot reward instead of doubling again |
<!-- docs:end -->

How each round is reached:

- Round 1: entry. It costs the stake up front (`events.gamblingDenRounds[0].stake` (20) coins) and needs at least that many on hand.
- Every later round: choosing **Continue** after winning the round before it.
- The last round: the event ends there either way. A win pays the jackpot, a loss loses the pot.

**Balance note**: round 1's odds are deliberately favorable, a welcoming entry point whose expected value is positive. Rounds 2 and 3 are tight so that genuine risk starts right after the first double instead of only at the last round: continuing through round 2 is never the automatically correct play by expected value alone. The last round's coin expected value is negative on purpose, since the player isn't gambling for coins there, they're gambling for the jackpot.

Config: `events.gamblingDenRounds` (`data/balance-config.json`).

Flow:
1. Entering the room: play Round 1 (pay `events.gamblingDenRounds[0].stake` (20) coins, `gamblingDenEnter`) or leave (no cost, no reward).
2. Roll that round's win chance.
   - **Lose**: the entire current pot is lost outright, event ends, nothing gained.
   - **Win, rounds 1–3**: pot doubles, then a fresh choice — **Stop** (`gamblingDenStop`, bank the current pot as coins, event ends) or **Continue** (`gamblingDenContinue`, restake the *whole* pot on the next round — no partial cash-out).
   - **Win, round 4**: pot converts to **2 Epic Artifacts** instead of coins — last round regardless of outcome, no further "continue." Each of the 2 artifacts goes through the normal decision flow independently, **sequentially** (both are rolled when the jackpot resolves and named in narration; the second decision opens only after the first is resolved, `07-items-artifacts.md` §7.2).

Implementation: `src/engine/events/gamblingDen.ts`.

**Recurring**: the same stranger returns, remembering how the last visit ended — see §8.3. **Reflection**: see §8.6.

---

## 8.20 Wandering Hermit (`wandering-hermit`) — *Rare*

> "Rubble has been pushed back to the walls to clear a patch of floor, and an old man sits cross-legged in the middle of it, a spiral mark scarred into his forearm. His eyes are shut. Beside him a small fire of sticks burns without smoke. 'Put down what you want rid of. I'll name the price.'"

**No combat** (`kind: "fortuneExchange"`), doesn't create a new Artifact from nothing — it's a paid service that interacts with an artifact the party already has. **Exchange fortune is the room's only service** (there's no free "remove curse" service):

- Costs `events.wanderingHermitExchangeCostCoins` (50 coins).
- Choose **any 1 currently-equipped artifact from anywhere in the party — including a Cursed one**. This is the *only* way to shed a Cursed artifact once it's equipped (`07-items-artifacts.md` §7.2).
- That artifact is permanently removed. A replacement is rolled at **rarity ≥ the given-up artifact's rarity** (`rollArtifactWithMinRarity`, the same mechanic Sacrificial Circle uses, §8.18), and goes through the normal decision flow.
- If the party has no artifacts at all to offer up, or can't afford the cost, the room has nothing to interact with — the only option is to leave.

Implementation: `hermitExchangeFortune` (`src/engine/events/hermit.ts`).

**Recurring**: the same old man returns — see §8.3. **Reflection**: see §8.6, including
`stanceEcho` — the only event that uses it: `"He watches you a little longer than he needs to
before naming his price."` (curious) · `"He names his price, then keeps his own hands where you can
see them."` (wary) · `"He shrugs and names his price before you've finished talking."`
(dismissive).

---

## 8.21 Collapsed Floor (`collapsed-floor`) — *Rare*

> "Cold air rises from a section of floor that has dropped away along a long crack, and with it a smell of wet earth and lamp oil. Loose grit still trickles over the edge and ticks against something far below. A weak groan comes up after it."

A rescue mechanic: pay a fixed HP cost up front to attempt the rescue, and the outcome determines whether you get a reward. Still HP-only, same reasoning as Blood Altar.

- Choose 1 character to "climb down and rescue": pay a flat % of that character's maxHP (rounded down — `events.collapsedFloorHpPercent`, `data/balance-config.json`, exported as `COLLAPSED_FLOOR_HP_PERCENT` in `src/engine/events/collapsedFloor.ts`) regardless of the outcome.
- Roll for success (`events.collapsedFloorSuccessChance`, `data/balance-config.json`):
  - **Rescue succeeds**: receive 1 Artifact, rolled from the Boss odds at the current floor depth (`artifactRarityWeights("boss", depth)`, `07-items-artifacts.md` §7.2) — no table of its own, so on shallow floors the reward is mostly Common or Rare. Goes through the normal decision flow.
  - **Too late**: nothing further is received — only the HP already paid is lost.
- Safety limit: if the HP cost is ≥ the chosen character's current HP, the "climb down and rescue" option is locked for that character.
- Can be skipped from the start, losing nothing.

Its successful/attempted payments count toward Chain 3 alongside Blood Altar's (§8.5) even though it has no reflection or recurring NPC of its own.

**Outcome tag**: `GameState.eventOutcomes["collapsed-floor"]` is set to `"rescued"` or `"failed"` (not a generic `"attempted"`) depending on the roll, distinct from `"declined"` (leaving without attempting). This lets a later `collapsed-floor` room's own `crossEventVariants` (and `blood-altar`'s pair 3) acknowledge whether the trapped person actually made it out, not just that a payment happened — e.g. a 2nd `collapsed-floor` visit after a `"rescued"` outcome ends on "The rope from the last one is still in your pack, frayed where it ran over the edge"; after `"failed"`, "The last one like this stopped halfway through a breath."

**No recurring NPC, no reflection** — kept deliberately mundane along with Open Chest (§8.8); see §8.2.

---

## 8.22 Vigil (`vigil-candle`) — *Rare*

> "A candle burns at the end of a long, dusty corridor with no footprints in it, its light steady enough to read by. The wax has pooled thick on the floor and set in layers, like the rings of a cut tree, but the flame is a new candle's height. A cloth lies folded beside it."

No combat. Same **[1] Move on** confirm as §8.11-8.14, but gated: `minFloorDepth` (never rolled before that floor; the gate is in the event table at the top of this doc) and `onceLifetime: true` (excluded from the roll pool for the rest of the run once it fires, tracked in `GameState.firedOnceEventIds`). The Artifact sits *in* the scene: `guaranteedArtifactId: "vigil-cloth"`, the cloth folded beside the candle, granted through the same `openChest()` path as Open Chest's but without a roll, framed as an offering rather than a separate loot beat.

**No cross-event variant, deliberately unconnected** — the shallowest of the once-per-run discovery-curve events (alongside `broken-seal`), kept as pure atmosphere rather than evidence (10-event-narrative.md Part A.2, Thread 5).

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.23 Broken Seal (`broken-seal`) — *Rare*

> "A stone hatch sits flush in the floor, mortared at the edges, its chain hanging torn and cold enough to fog the air around it. Half a spiral is stamped into what's left of the lock, the other half torn away with whatever broke it open."

Same shape as §8.22 — **[1] Move on**, `minFloorDepth` (see the event table at the top), `onceLifetime: true`, 1 Artifact: `guaranteedArtifactId: "torn-lock-plate"` rather than a standard-table roll.

**Cross-event variant, 2 independent readings of the same base scene** (Part B.1 pairs 14/15 — array order matters, 1st match wins):
- If the party has resolved `blood-altar` (paid) or `sacrificial-circle` (sacrificed) this run: "...Chips of mortar lie on the stone beneath it, fallen inward."
- Else if the party has resolved `guardian-fight` or `desecrated-altar` this run: "...Chips of mortar are scattered across the floor, thrown outward."
- Otherwise: the base scene above, no interpretation added.

The 2 readings are opposite on purpose — identical physical evidence, read through whichever side of the containment/communion split (§8.2) the party's own recent choices lean toward. Neither reading is ever confirmed correct, and neither can fire alongside the other in the same room.

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.24 Half a Warning (`half-a-warning`) — *Rare*

> "Someone carved this fast, low on the wall, and never finished it; the last letters trail off into scratches. A stub of chalk and a snapped knife blade lie in the grit below. What's left: 'saw what happened to the one who tried to carry both. I won't write what was left of them. Choose one side. Don't waver.'"

Same shape as §8.22/§8.23 — **[1] Move on**, `minFloorDepth` (see the event table at the top), `onceLifetime: true`, 1 Artifact: `guaranteedArtifactId: "worn-chalk-stub"` rather than a standard-table roll.

The first non-institutional evidence of the containment/communion schism (§8.2) the party can find — a personal testimony, not a ritual object or a Covenant ward. Echoes forward once resolved: `blood-altar` (§8.15) gains a closing line on the party's next visit — "Someone's knife is out, and someone else has a hand on their wrist." The warning doesn't stop the drift described in §8.5's chain escalations; it only adds a beat of resistance, a hand on a wrist, without saying which hand wins.

**No recurring NPC, no chain.** **Reflection**: see §8.6.

---

## 8.25 Still Breathing (`still-breathing`) — *Rare*

> "The walls curve inward like ribs here, and the air between them is warm and damp, drawn in and out of the room by a slow draft. Grown into one of them is a strip of old cloth with a mark burned into it, the same mark as on the goods you've traded for."

`minFloorDepth` (see the event table at the top), `onceLifetime: true` — the deepest-gated event in the game and, by design, the rarest a player will ever actually see. **`noArtifactReward: true`** — confirming (**[1] Move on**) grants nothing at all, no artifact, no stat effect of any kind. The lack of a mechanical reward is deliberate: a reveal this strong doesn't need one, and needing one would itself be a sign the reveal wasn't landing.

The single deepest-lore reveal in the game — the spiral the Covenant built its entire ritual vocabulary around was never invented by them; it was copied from something already here first. Echoes forward once resolved: `merchant` (§8.10) gains a closing line on the party's next visit — "The cloth is the weave of the strip grown into that wall."

**No recurring NPC, no chain.** **Reflection**: see §8.6.


---

## 8.25a Two at the Chest (`two-at-the-chest`) — *Rare*

> "The room is cold enough to show your breath, and the floor has been swept clean to the walls. Grey dust glitters in the seams of a low iron chest. On either side of it two shapes stand facing each other, close enough to touch. Neither has looked at the door."

Two different elites guard a chest of Stardust (`kind: "guardPair"`, `src/engine/events/guardPair.ts`). It can roll from the first boss's floor on (the gate is in the event table at the top of this doc), and it stays in the roll pool after the founder falls. It is a kind of its own because the fight events count a refusal, force the fight after enough of them and pay an Artifact, and the pair does none of these.

- **The pair** is drawn from every guard that can be an elite, each pair of different guards equally likely, whatever their `minFloor`. The final boss is never one. It is drawn when the room is first entered and saved with it (`Room.guardPair`), and the screen names both before the party decides. Their stats follow the floor, as any elite's do.
- **[1] Fight** (`Game.enterGuardPair()`) starts the fight against both at elite tier.
- **[2] Leave** (`Game.leaveGuardPair()`) costs nothing and has no later effect: nothing counts the refusal and no fight is forced later. Like any room event, the visit counts toward Camp Reflection.
- **Winning** gives the EXP and coins of the two elites, whatever items each of them rolls (`07-items-artifacts.md` §7.1), and the chest. Neither pays as a guard: no Artifact, no ability and no Stardust of its own. The chest is the whole reward.
- **Losing** is an ordinary party wipe. No pair is softened or left out for being hard.

The room is not the floor's guard room: the stages after a guard do not follow it, and the floor's own guard pays in full.

**The chest** goes to the slot's Memory as Stardust, listed on the reward screen and in the log. It comes in three sizes, and the smallest holds more than a boss gives (at most `abilities.stardustPerGuard.boss.max` (7)). A room pays its chest once per run (`paidChests` in the profile, `payChest`, `src/engine/memory.ts`), even if an earlier copy of the run save is restored.

<!-- docs:begin stardustChest -->
*Generated from `data/balance-config.json` (`events.stardustChest`) by `bun run docs:sync`. Do not edit.*

| Chest (Stardust) | Weight, weakest pair | Weight, strongest pair |
|---|---|---|
| 9 | 70 | 20 |
| 14 | 25 | 35 |
| 20 | 5 | 45 |
<!-- docs:end -->

A pair's strength is the sum of its two guards' `strength`. The weights move in a straight line from the weakest possible pair (the two lowest values) to the strongest (the two highest), so a stronger pair has better odds of a larger chest (`rollStardustChest`).

<!-- docs:begin guardStrength -->
*Generated from `data/monsters.json` (`strength`) by `bun run docs:sync`. Do not edit.*

| Guard | Strength |
|---|---|
| Zombie Knight | 1 |
| Skeleton Guard | 2 |
| Lich | 2 |
| Dragon | 3 |
| Dark Knight | 3 |
| Vampire Lord | 5 |
| Orc Chieftain | 6 |
| Ancient Golem | 6 |
| Giant Spider | 7 |
| Void Amalgamation | 10 |
<!-- docs:end -->

<!-- docs:intent-begin -->
**Where the strengths come from.** They are set from measured fights, not from `minFloor`: `bun run curve --pairs` on the guards of release 1.3, every pair as elites on floors 5, 12 and 20 at the average level, all teams, 320 fights per pair and floor (Ancient Golem with Lich on floor 20 is not measured). Over all pairs the party wins 48% of fights on floor 5, 70% on floor 12 and 80% on floor 20. The average HP it loses over a guard's pairs:

| Guard | HP lost |
|---|---|
| Zombie Knight | 31% |
| Skeleton Guard | 35% |
| Lich | 38% |
| Dark Knight | 40% |
| Dragon | 43% |
| Vampire Lord | 50% |
| Orc Chieftain | 59% |
| Ancient Golem | 59% |
| Giant Spider | 63% |
| Void Amalgamation | 78% |
<!-- docs:intent-end -->

Beside a living partner an Orc Chieftain does not call its warband, and a Lich raises its dead only while it has fewer than two allies, because these conditions count every ally (`alliesFewerThan`, `06-level-system.md` §6.12). This is part of what the strength measures.

**No recurring NPC, no chain, no reflection.** A won fight ends on the plain exit screen (§8.6).

---

## 8.26 Choice narration

### Purpose and screen

Every successful committed choice in a non-scripted room event, and every successful temple action (§13.4), opens the shared `choiceNarration` screen. It tells what the party did and what actually happened. Reflection tells how the party interprets it; narration never chooses a stance or applies a Reflection effect.

The main panel shows the source event or religion name, a short resolved passage, then a separate `Result:` block when there are reportable effects. A leave or combat-entry action with no such effects has no result block. The footer is `[Enter] Continue`. Source event/temple artwork stays visible even after the room clears or combat has been prepared; combat reveal and its input wait until Continue.

Only a fresh Enter acknowledges the passage, once. Digits and Escape cannot dismiss it or execute an action behind it. The existing same-key pre-action confirmation stays in place; Continue itself does not ask for confirmation or forward its Enter. Scrolling, permitted global viewers, the log and save controls retain their normal bindings. Returning from a viewer or menu preserves the read position; each new passage starts at the top. At 150×45 and wider layouts, long names and result lists wrap and scroll while the footer remains visible. <!-- docs:intent -->

Browsing an offer, opening/cancelling a payer/artifact/donor picker, changing pages, selecting donors, arming/cancelling confirmation and choosing a Reflection answer produce no new narration. Rejected actions show the existing error and spend nothing. An accepted rescue failure or gambling loss does narrate: the action and its cost have committed.

### Sequence and continuation

The action executes once before narration is created. Continue only consumes the reading; it never pays again, rolls, grants another reward, advances a gambling round or starts a combat turn. Existing pending game state determines the next screen, rather than a UI-only continuation.

| Committed action | After narration and Continue |
|---|---|
| Event ends with an artifact offer | Existing equip/discard/replace decisions, then eligible journal/Reflection/room routing |
| Event ends with no artifact offer | Eligible journal/Reflection/room routing; no empty second exit for this narrated resolution |
| Merchant refresh | Refreshed shop choices |
| Ritual offering | Artifact decision, then eligible journal/Reflection/room routing; the offering has already closed the visit |
| Nonfinal gambling win | Stop/Continue choices; no automatic next roll |
| Gambling Stop or loss | Existing exit routing |
| Gambling jackpot | Both artifact decisions, sequentially, then existing exit routing |
| Guardian, altar or elite pair fight entry | Prepared combat; existing victory/defeat/escape presentation and follow-ups remain unchanged |
| Temple Give blood, boon or Leave | Cleared temple room, with no temple Reflection |

Narration precedes artifact decisions, event Reflection, journal finds/deductions produced by the action and combat input. Existing Gatekeeper, ending checkpoint, founder dialogue, journal pickup and game-over priorities remain ahead of narration (`App.syncUiToGameState`). Reflection keeps its existing repeat chance, engagement gates and replacement by journal scenes; narration does not force it to appear.

### Event cases and scene constraints

Exact passages live in each event's `narration` map in `data/events.json`. Keys describe actions and actual outcomes, not keyboard digits. The catalog below states which cases belong to which scene; the JSON is the source for wording.

| Event | Narration cases | Scene and continuation constraints |
|---|---|---|
| Open Chest (`open-chest`) | `take.chest`, `take.lockbox`, `take.gear`, `take.habit` | Match the pinned chest, damp lockbox, stacked gear or escalated pry-bar entrance; offer the existing artifact, without taking the whole pack or claiming it equipped |
| Guardian Fight (`guardian-fight`) | `fight`, `fight.forced1`, `fight.forced2`, `fight.forced3`, `leave` | Match the pinned forced encounter; Leave stays unavailable when forced; no new victory narration |
| Merchant (`merchant`) | `purchase`, `refresh`, `leave` | Purchase closes the visit; refresh returns to its new offers; browsing details is not a purchase |
| Desecrate the Altar (`desecrated-altar`) | `fight`, `fight.forced1`, `fight.forced2`, `fight.forced3`, `leave` | Match forced entry; do not claim the altar goes dark when a later Reflection can describe it glowing |
| Blood Altar (`blood-altar`) | `pay`, `pay.tier1`, `pay.tier2`, `pay.tier3`, `leave` | Name the committed payer; capture the scene tier before payment increments its counter |
| Cursed Shrine (`cursed-shrine`) | `accept`, `decline` | Name the offered artifact without revealing an unknown curse or claiming it equipped |
| Twin Altars (`twin-altars`) | `chooseFirst`, `chooseSecond` | The unchosen altar breaks; first/second follow the menu, not invented left/right positions; retain compulsory equip |
| Ritual Circle (`sacrificial-circle`) | `sacrifice`, `sacrifice.tier1`, `sacrifice.tier2`, `sacrifice.tier3`, `leave.untouched`, `leave.afterOffering`, `leave.legacy` | A successful offering closes the visit before its narration and reward decision; the leave variants retain older open-visit context, not an earlier run-wide outcome tag |
| Gambling Den (`gambling-den`) | `enter.win`, `enter.loss`, `continue.win`, `continue.loss`, `jackpot`, `stop`, `leave` | Use the rolled outcome; any configured final-round win is jackpot; an intermediate pot is not spendable coins |
| Wandering Hermit (`wandering-hermit`) | `exchange`, `leave` | Name the removed artifact, fee and replacement offer; fit open/closed-eye entrance variants without assuming a posture |
| Collapsed Floor (`collapsed-floor`) | `rescue.success`, `rescue.failure`, `leave` | Name the payer and actual outcome; failure does not kill the payer; do not identify or recruit the rescued figure |
| Old Count (`old-count`) | `moveOn`, `moveOn.habit` | Collect the existing find without completing the tally or identifying its writer |
| Doubled Back (`doubled-back`) | `moveOn`, `moveOn.habit` | Collect the existing find; the party's new prints do not explain the older trail |
| The Delay (`the-delay`) | `moveOn` | No reward; do not perform a later Reflection's timing experiment or decide what caused the delay |
| Waiting Supplies (`waiting-supplies`) | `moveOn` | Divide and retie the bundle as the existing prompt establishes; report actual kits added after capacity limits and the existing artifact offer, without eating supplies |
| Vigil (`vigil-candle`) | `moveOn` | Offer the existing cloth without tending/extinguishing the candle or using it as a bandage |
| Broken Seal (`broken-seal`) | `moveOn` | Take the existing lock plate; fit inward/outward mortar variants without entering the hatch or explaining the broken seal |
| Half a Warning (`half-a-warning`) | `moveOn` | Take the existing chalk; do not finish/erase the warning or claim a journal fragment unless actually granted |
| Two at the Chest (`two-at-the-chest`) | `fight`, `leave` | The fight starts with both guards turning; a refusal leaves them as they stood; no new victory narration |
| Still Breathing (`still-breathing`) | `moveOn` | No reward; do not cut the cloth free, name the draft's source or confirm the dungeon as a creature |
| The Wanderer (`the-wanderer`) | `moveOn` | Fit every entrance posture and the Camp Reflection variant; do not add a name, repeated dialogue, candle or vow |
| The One Who Stayed (`the-one-who-stayed`) | `moveOn` | No reward or new Reflection; do not identify, revive or recruit the figure or promise a return |

Capture the selected entrance context before changing counters, marking an NPC met or closing the event. Blood Altar and Ritual Circle use the pre-action escalation tier; guardian/altar entry uses the pinned chain variant. When a higher authored tier is absent, use the applicable lower authored tier. Habit text replaces the ordinary free-find passage where authored. Narration uses no additional RNG draw.

A newly rolled ritual room starts `Room.eventSacrificesThisVisit` at zero. A successful offering increments it and closes the visit; a second offering in that visit is rejected. Leaving an untouched open visit selects `leave.untouched`. The retained `leave.afterOffering` case describes a positive room-local count in an older still-open visit, and `leave.legacy` is neutral when an older save has no room-local history. These cases preserve narration compatibility without reopening a completed visit or inferring its history from run-wide sacrifices or a persistent outcome tag.

Passages preserve the world bible's ambiguity and leave subsequent Reflection gestures unperformed. They do not reveal the Sleeper, explain the spirals, settle a rescued stranger's fate, merge the four religions with the Covenant, or relocate the party outside a room whose Reflection still happens inside it. Existing prompts and answer effects remain separate, including their deliberate brief recaps.

### Actual results

`Result:` is a mechanical summary of committed effects, distinct from prospective Cost/Result previews and from the storyteller's passage. Values come from captured state changes, not advertised probabilities or nominal balance amounts.

| Effect | What the screen reports |
|---|---|
| Coins/Faith | Actual signed change; Faith after rounding and its cap |
| HP payment | Committed member name and HP before → after; include a selected zero-cost payer/donor even when rounding leaves HP unchanged |
| Artifact reward | Actual artifact **offered**, not equipped or retained; include both jackpot offers even when they have the same ID |
| Artifact exchange/sacrifice | Actual removed artifact and replacement offered; preserve duplicate copies when counting removals |
| Items received | Actual quantity added after inventory limits |
| Gambling | Round, actual outcome and pot before → after; a banked pot points to the coins it adds, and a jackpot to the number of artifacts it offers. Entry stake and banked coins appear in the coin change, without subtracting a lost pot twice or banking the jackpot |
| Boon | Actual Faith spent and the active religion's floor-length boon; no immediate healing |

Empty result categories are omitted. Resource effects are not applied or logged again by rendering or acknowledgement. Full narration history is not saved as a separate log.

### Content validation and persistence

`src/data/events.ts` validates required action/outcome coverage, nonempty passages, supported keys and placeholders. The supported event substitutions are `{{character}}`, `{{artifact}}`, `{{oldArtifact}}` and `{{newArtifact}}`; names are resolved from the committed effects, and `{{character}}` names the selected member first. Forced/tier/physical-scene cases must correspond to the event's declared source fields. A new event using an existing kind needs every applicable case. An additional chest variant is rejected at load rather than silently described as the wrong object; a chest shown with any other scene (a return or cross-event text) narrates as the plain chest instead of failing mid-play. Temple content has its own exact action set (§13.4).

`src/engine/choiceNarration.ts` captures the source and resolves the text and result; `Game` owns the pending record and acknowledgement. The UI module `src/ui/screens/choiceNarration.ts` renders it without editing game state directly. Engine/UI dispatch uses declared kinds and content fields, not literal content IDs.

`GameState.pendingChoiceNarration` is nullable and saves `source`, `sourceId`, `roomId`, `floorDepth`, `caseKey`, resolved `title`/`text` and structured `result`. It survives quick save, save-menu round trips and load alongside any prepared fight, artifact offer, Reflection or journal work. Loading and Continue reuse that record without resolving the choice again. No result field is named `snapshot`, because `saveBody` replaces properties of that name with empty arrays.

Supported older saves missing the record load with no pending narration; they do not fabricate a passage from a cleared room or log. Migration drops narration whose floor, current room or event/religion reference no longer matches, without replaying the action. Uncommitted picker selections and armed confirmations remain UI-only (§13.9).

The scripted Gatekeeper retains its existing choice-specific presentation and save restrictions. No shared Gatekeeper narration, saved map-taking phase, temple Reflection or post-combat victory narration is implemented.

### Verification contract

Catalog tests cover required cases, unsupported scenes/placeholders and nonempty text. Engine tests cover committed/refused actions, success/failure branches, pinned pre-action tiers, RNG stability, ritual history, capped resources and duplicate artifacts. Disk save tests preserve resolved results and existing downstream state without another payment, roll, reward or heal. Headless UI tests cover fresh Enter, digit/Escape blocking, save/menu return, scroll reset and narration before rewards/combat.

Random-play explicitly returns Continue for `choiceNarration` and keys evidence by saved source, source ID and semantic case before considering prepared combat. Donor selection policy is unchanged. Fixed evidence runs capture the branches they reach; directed tests cover uncommon outcomes, mixed donors, low-band payments, cap overflow, boon and rejection. Verification uses `bun test`, `bun run typecheck`, `bun run docs:sync --check` and targeted random-play evidence; architecture and controls are also described in `../developer-guide.md` under “Event and temple choice narration.”
