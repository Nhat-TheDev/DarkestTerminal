# Artifact Rework — 1.3.0 Design Proposal

Status: catalog proposal with eight confirmed specialist builds. Gameplay implementation and measured balance tuning are in progress.
This document changes no live item, Ability, drop rate, save or combat behavior.
Related: [current Artifact rules](../gameplay-decisions/07-items-artifacts.md),
[combat](../gameplay-decisions/04-fear-combat.md),
[Abilities](../gameplay-decisions/11-abilities.md),
[developer guide](../developer-guide.md),
[full per-item gameplay review](artifact-review-1.3.0.md),
[post-boss Forge](artifact-forge-1.3.0.md).

<!-- docs:intent-begin -->
All values in this proposal are candidate design values, not mirrors of shipped JSON.
When implemented, catalogs and balance configuration become the numeric source of truth;
replace this proposal's numeric catalog with generated documentation or archive the proposal.

## Scope and player outcome

Make equipping an Artifact a noticeable power change and give the player reasons to alter
skill choice, target priority and team composition during a run. Keep the existing party-wide
command phase, speed-ordered execution, permadeath and three personal Artifact slots.

The live catalog has 59 entries: 12 Common, 21 Rare, 18 Unique and 8 Epic; 27 have only
stat-boost effects. Rework every existing entry without renaming its ID; add 42 entries.
The resulting 101 entries are 18 Common, 36 Rare, 33 Unique and 14 Epic. Preserve all
existing event grants, narrative references, source restrictions and forced-equip/removal rules.
There are eight Cursed entries: four Rare, three Unique and one Epic. Their curses
remain visible before equipping and follow existing forced-equip and removal behavior.

Do not add a new currency, slot type, Artifact set bonus, account-persistent upgrade or active Artifact
button. Run-local, per-instance Tempered+1 upgrades are specified separately in the linked Forge proposal; grade0 remains this catalog. Do not change Ability data, unlock rules or legacy effect semantics. Reward drafting
is a separate proposal: keep current reward counts and rarity/source curves in this rework.

## Power and scaling contract

- An Artifact may be stat-only, mechanism-only, or a deliberate hybrid. Permanent packages may
  contain one, two or three complementary stats; there is no one-stat rule or requirement to
  attach stats to every mechanism. Every item shares one total power budget; triggered
  mechanisms have a stated limiter. Do not invent a proc for an otherwise coherent stat item.
  Continuous curse restrictions and penalties are tradeoffs, not independently triggering benefits.
- Main stat bonuses scale from class-and-level base stats, excluding Artifacts, Abilities,
  statuses, religion boons and Exhausted. Never scale a bonus from another bonus.
- `A`, `G`, `H`, `M` mean base Attack, Magic Power, max HP and max MP respectively.
  `P = max(A,G)`; a P-based strike defaults to physical when A >= G, magic otherwise,
  unless its definition explicitly declares another damage type. A declared fire, poison or
  other type wins; selecting P as the scaling stat never overwrites that declared type.
  `SPD` is a flat speed delta; speed never uses percentage growth.
- For ATK/MAG/HP/MP, `S(flat,percent)` adds `max(flat, round(base * percent / 100))`.
  A negative `-S` subtracts that magnitude. If the base offensive stat is zero, its S bonus
  is zero: gear does not make a physical class a caster or vice versa. HP/MP floors use
  the normal character rules, with a proposed absolute max-HP floor of 1 after all penalties.
- For DEF, `D(flat,percent)` adds `max(flat, round(baseDefense * percent / 100))`. The percentage part uses base Defense alone.
- Example: Iron Gauntlet on base Attack 40 gives +8; on base Attack 150 gives +30.
  Heart of Stone uses base Defense alone: at base Defense 60, the greater of 10 flat or 22.5% (13.5) is +13.5 Defense.
- Multiple positive artifact stat bonuses add against the same base. Negative ones subtract
  separately. Equipping max HP/MP raises the maximum without increasing current HP/MP;
  lowering a maximum clamps current HP/MP. Replacement is never a source of recovery.
- Permanent stat packages and trigger strength share one total power budget.
  Rarity measures total practical value, not just number of effect lines. Unique is an existing
  rarity label, not a promise that an item can appear only once in a run.
- Speed bonuses are unusually strong under two-phase combat. Cap the sum of positive Artifact
  permanent Speed bonuses at +6 per wearer, then apply negative Artifact Speed deltas.
  Ability, skill, status and class Speed contributions keep their existing semantics.

### Stat-package selection

This pass reviews all101 entries:27 lose their complete static package,6 are trimmed, and68 retain their prior package, including the already statless Second-Hand Dial. The result is28 mechanism-only items and73 with static packages. Mixed two/three-stat packages remain intentional options, with Armor of Wholeness retaining ATK/DEF/HP. No quota forces a stat-only rewrite of an existing mechanism. The full review records each decision and its reason.

Stats must support the intended ordinary actions, resource reserve, survival condition or deliberate power floor. Remove an unrelated bonus or one working against the item's timing; preserve useful complementary combinations and real curse penalties. A/G/H/M proc formulas use base stats: removing a stat does not directly shrink those terms, but it still lowers ordinary output/durability and can alter equipped-maxHP/MP thresholds or caps. Do not claim the removed power was numerically free.

The new statless packages are design candidates, not proved equal-value replacements. Do not add unrelated stats back merely to hide a weak signature, and do not automatically remove a necessary baseline from a small/rare trigger. Purse, Vigil Cloth, Linen Wrist Wrap, Baton and Sealed Retort retain their packages for specific baseline/power reasons in the review. Rarity and signature formulas and limits follow the approved scope.

## Exactly two trigger limiters

Permanent stats, narrative flags, continuous damage/mitigation/cap-allowance passives and continuous drawbacks
have no activation counter. Festering Reliquary's core DoT protection is such a passive, not a
third trigger-limiter type.
Every triggered benefit belongs to exactly one of the following two types. Guardian's Unburnt
Ember and Oathkeeper's Buckle additionally gate their finite room allowances to one activation per round; this
is a timing gate within the room-limited type, not another replenishing allowance. Do not add
per-combat lifetime caps.

| Type | Data | Meaning | Example |
|---|---|---|---|
| Room-limited | `mode: roomUses`, `maxUses: 1..3` | A finite number of activations for this wearer and Artifact ID in the room | Poison application, 3 activations/room |
| Owner-turn cooldown | `mode: ownerTurnCooldown`, `turns: 1..4` | Repeatable activation after its cooldown and trigger condition are satisfied | Counterstrike, CD 2 wearer turns |

### Room identity and reset

A room is the actual room instance on its generated floor, not a round, enemy wave or combat
session. Key usage by floor-instance ID, room ID, wearer ID, Artifact ID and rule key. A new
round never replenishes uses. Starting another combat, entering a boss phase/HP bar, opening a
viewer, saving or loading never replenishes uses. Returning to a visited room restores its saved
state, rather than granting a fresh allowance. Only a genuinely new room instance starts fresh.

All listed combat triggers require an active combat except explicit victory rewards and the
room-completion Satiety/healing rule of Traveler's Ration. Entering
a peaceful room cannot activate combat recovery. Victory rewards fire only on an actual victory
in that room. Duplicate copies share the same room budget and cooldown; their permanent stats
still add. Removing/re-equipping a copy does not clear its room record.

### Cooldown clock

A turn is one scheduled turn of the wearer, not a whole round and not another unit's turn.
Let T be how many wearer scheduled turns have begun in the current room. At a successful
activation record `readyAtOwnerTurn = T + cooldownTurns`; eligible again when T reaches that
value. All items start ready in a new room; do not grant an effect merely because an item is ready.

Examples: activating CD 2 during owner turn 1 makes it ready at owner turn 3. Activating CD 2
after owner turn 1 but before turn 2 has the same result. A CD 4 activation during owner turn 1
is ready at turn 5. At turn start, advance the clock before checking start-of-turn triggers.
Stun and Fear-lost turns still advance the clock; an extra proc, summon turn or item effect does
not. Cooldowns cannot activate twice on the same clock value. Freeze clocks outside combat;
a new combat in the same room preserves T and ready-at values. New rooms start ready, and
visited rooms restore their old clocks. A dead wearer's clock and benefits stop.

An Artifact cannot reduce its own or another Artifact's cooldown. A catalog effect that reduces
'skill cooldown' affects character skills only. A single triggered rule chooses one limiter;
never combine `maxUses` and `cooldownTurns` on that rule.

### Consumption and pending benefits

Failed conditions, cancelled actions, absent legal targets and a fully wasted heal/MP/shield grant
consume neither a room use nor a cooldown. Validate first, reserve one activation, then commit it
atomically with the effect. A resisted status application spends its activation: the attempt
occurred. Damage modifiers spend on successful HP damage unless an entry explicitly says
'committed execution'. Determine the hit result once; do not reroll to test a condition. Costs and discounts always commit at execution, never at queue time.

A unique room-completion event cannot be replayed even when its benefit is wasted; the room
resolution transaction is authoritative, including Traveler's Ration at full HP.
A bundled activation may partially apply: spend if at least one benefit meaningfully resolves,
or a valid status application is attempted. If every component is wasted, spend nothing.
A buff armed for a later action spends the room use or starts cooldown when it is armed. Its
later payout is the same activation, with no second counter. A held buff cannot be stacked or
refreshed by the same Artifact ID. Unless a row overrides it, a 'next action' buff lasts through
the wearer's next completed action; an ineligible next action lets it expire. A skipped turn is
not a completed action. Arming and consuming cannot occur from the same source action.

Rooms clear their pending buffs when resolved. Used allowances remain saved for that room.
Shields have no permanent carryover; clear them on combat exit and room exit, without resetting
allowances. Multiple fights in one room can consume remaining uses, not replenish spent ones.

## Resolution rules

- A wearer direct action is their ordinary skill, basic attack or ultimate, excluding items,
  summon actions, passive strikes, counters, DoT and Artifact damage. A paid skill actually spends
  positive MP. Skill purpose is determined from resolved effects and actual outcomes, not by a
  generic non-damaging label. Indirect damage such as dice, commands and summons must not be
  mistaken for a support action simply because no top-level `damage` effect is present.
- For Artifact predicates, a magic/physical hit follows the actual resolved hit's `isMagic`
  context, including Jester's per-die override, not the element name alone. An Attack-scaled
  lightning/holy hit is not automatically spell-scaled. Hybrid damage follows the hit's real
  resolved flag; normalize the flag/effects before applying an Artifact condition. Mark/tooltips
  must expose eligible spell-scaled damage rather than promise every elemental attack qualifies.
  A skill with both ally and enemy branches counts only effects resolving on its selected
  targets: ally-targeted Purify is not a damaging action just because its enemy branch has damage.
- 'Reachable' in this design means the current player's living targetable-enemy pool, as used by
  `livingTargetableMonsterRefs`; no player front/back rank, adjacency or melee backline lock is
  introduced. Monster attackRange weighting and explicit untargetability keep existing semantics.
- An action can have many hits/targets. Unless explicitly stated otherwise, one rule activation
  selects the first qualifying target in execution order and processes once for the whole action.
  AoE/multihit does not multiply recovery or modifier activations. Inline buffs can affect all
  hits of the selected action/target as stated, while spending one use in total.
- Sample health/status conditions immediately before the relevant hit, or before committed action
  execution if the row says so. 'Begun its turn' means its scheduled turn started, including a
  stunned or Fear-lost turn. No item changes an already captured round order or adds an action.
- Artifact damage, recovery, status applications and Fear relief are terminal. The self-DoT and
  enemy spread of Festering Reliquary are one explicitly linked activation, not a general
  exception to terminal proc rules. Outside that bundled self-application callback, they cannot start
  other Artifact, class-passive or Ability proc chains. Inline modifiers augment the ordinary skill,
  which keeps its ordinary existing hooks once; source attribution distinguishes these cases.
- N% A/G/P strikes use that base-stat percentage as the offense term and zero flat damage. They
  are noncritical, ignore the wearer's Fear miss roll, and obey ordinary damage-type defenses,
  reach, shell, immunity, untargetability and boss bars. Reflections return the specified fraction
  of actual HP lost without a second Defense reduction, and never reflect again.
- Phantom Step's guaranteed one-hit evasion and pending return strike are one bundled activation,
  not an ordinary random-dodge event that recursively activates an Artifact listener. Resonance
  modifies an existing ordinary action; Baton modifies its listed direct summon damage/healing and
  totem-buff outputs, excluding periodic/status output. Their normal source hooks still execute once; neither modifier
  synthesizes a second action or inherits a second paid cost.
- DoT cannot trigger on-hit/lifesteal/retaliation. An explicitly all-source death listener may observe
  ordinary skill, DoT, summon, passive and Ability kills, excluding terminal Artifact-proc kills.
  A boss bar/phase transition is not an enemy death. A dead wearer produces no new benefit.
- Poison I, Bleeding and Burning use existing status family/rank/stack/resistance rules. Durations
  count future round-start DoT/HoT checkpoints. resolveRound ticks existing DoT/HoT
  before scheduled actors resolve; a status applied during an actor's turn first ticks at the
  next round start, not at the end of its application round. Stat modifiers still tick at round
  end; special statuses retain their existing actor-turn snapshot timing. Stronger existing
  ranks never get downgraded. Removing Bleeding for a damage bonus checks hit validity first and
  atomically removes one stack; misses, immunity and shield-only hits do not consume a stack.
- A secondary enemy is the reachable targetable other enemy with lowest current HP percentage,
  then encounter order, unless a row specifies randomness. Ally ties use party order. 'Other'
  excludes wearer; no target means no self fallback. Randomness uses the saved engine RNG.
- Shield is temporary post-mitigation absorption of hostile HP damage, including DoT; it never
  pays sacrifice, survival drain or self-costs. Normally cap total shield at 30% of recipient base HP; Cracked Bloodstone
  overrides this ceiling for its own grant only, as specified in its entry.
  Shield absorption is neither healing nor HP lost. Track contributions by source even though
  UI shows one total. Summon shields use that summon's spawn-time base max HP.
- An ordinary skill's actual healing/HP damage excludes overheal and overkill. Artifact healing
  does not reactivate skill-heal listeners. Old source-attribution semantics of Abilities remain
  unchanged. New Artifact-origin status ticks retain origin through merges and saves.
- Nonstacking status refresh keeps the potency-bearing instance's origin unless a stronger rank
  replaces it. Bleeding retains origin per stack; apportion actual tick damage by contributing
  stack damage weight with exact-total rounding. A lethal mixed tick qualifies for all-source
  death listeners only if a non-Artifact contribution removed positive HP.
- Evaluate simultaneous triggers from one post-action snapshot, reserve eligible effects, then resolve
  by party order and equipped-slot order. Invalidated targets are skipped without retargeting;
  reserved activations stay spent. Same-ID party pulses coalesce per source event, not per room.
- Positive direct-damage bonuses from Artifacts add up to +100%; then add signed penalties and
  floor the multiplier at zero. Artifact direct-damage reductions combine multiplicatively up to
  40%. Non-Artifact damage/mitigation formulas keep their current semantics.
- Sum Artifact cost discounts up to 45%, add Artifact surcharges, then apply the discount and round
  the final cost upward, minimum 1 for a positive paid skill. Preserve the existing stage for
  non-Artifact cost modifiers. Preview, reservation and execution share that exact function.
- Assignment discounts leave a positive skill cooldown at least 1; reductions of active skill
  cooldowns may reach 0. No ultimate-use restoration, extra action or Artifact-CD reduction.
- After-action skill-CD recovery must advance the next legal command-phase availability to
  count as a benefit. Ordinary skill cooldowns decrement at round end; reducing an already-acted
  actor's remaining1 to0 after their action saves no next selectable turn, because it naturally
  reaches0 before the next command phase. Such an otherwise empty proc spends no Artifact CD/use.
  This guard applies to current-skill and other-skill reductions, including legacy Ability
  discounts that already left effective CD1. Preserve the requested reduction amounts and
  intended skill selection; never fall back to an unrelated skill merely to find a benefit.
- There is no extra per-combat recovery allowance. Room-limited recovery stops when its room
  uses are spent; cooldown recovery may recur through a long fight at its stated pace. Measure
  whether waiting for cooldown recovery outweighs ongoing enemy/Fear pressure. Tune its amount,
  condition or CD within 1-4 turns rather than silently adding a third lifetime limit.

## Distinct identities within a rarity

Each same-tier pair must differ in a tactical decision: trigger action, affected target,
resource conversion, timing window, or explicit tradeoff. Changing only the amount, rarity color,
flavor text or name is not sufficient. Different permanent numbers alone never justify a new item.
Do not create Common/Rare/Unique/Epic ladders with identical rules and bigger percentages.

Examples of deliberate separation:

| Items | Different role |
|---|---|
| Iron Gauntlet / Sharp Claw / Chipped Cleaver | Maintain physical pressure / establish Bleeding / spill a basic-attack kill onto another target |
| Charm of Life / Stone of Endurance | Finite emergency shield / repeatable delayed self-healing |
| Small Mana Gem / Ring of Focus | Rebate a share of actual skill expenditure / spend finite room uses to recover through basic attacks |
| Thorned Armor / Warden's Key / Oathkeeper's Buckle | Retaliate against attacker / mitigate an interception / shield the highest-aggro wearer while an ally is wounded |
| Venomous Dagger / Surgeon's Hook / Grave Salt Vial | Apply Poison / extend Bleeding and enable a personal sixth stack / purify an explicitly allowlisted ordinary buff without a Poison gate |
| Quickcharge Rune / Executioner's Whetstone / Second-Hand Dial | Reuse a landed debuff skill / recover only the killing skill's cooldown / amplify damage against faster enemies and recent attackers |
| Guardian's Scale / Mirrored Buckle | Defense after HP loss / recycle a broken shield without converting it to HP |
| Bloodthirsty Blade / Half a Chalice | spend future Bleeding duration for guaranteed self recovery / spread effective noncritical skill healing to a different wounded ally |

## Tier decisions and player-facing roles

Rarity is assigned by the current package's power, reliability and build impact, not by its old
position or an equal number of items in every tier. These are design-tier decisions, subject to
seeded balance evidence; source rarity odds remain unchanged. Existing scripted identity grants
still grant the same item even when its proposed rarity changes.

| Artifact | Previous design tier | Current design tier | Basis |
|---|---|---|---|
| Guardian's Unburnt Ember | Rare | Unique | Supplies automatic ally interception, post-hit recovery and Fear relief in one protective engine |
| Runner's Ankle Cord | Rare | Unique | Builds combat-long Attack/Speed momentum from suitable kills |
| Surgeon's Hook | Rare | Unique | Enables a source-specific sixth Bleeding stack as well as extending the family |
| Knotted Red Thread | Common | Rare | Reliably cancels harmful applications rather than adding a small resistance chance |
| Iron Heel | Common | Rare | Repeatable whole-action mitigation fits a deliberately slow tank |
| Scholar's Insight | Unique | Rare | Finite paid-cost-limited ally MP recovery is a support utility |
| Vigil Cloth | Unique | Rare | Finite single-recipient composure support supplements effective healing |
| Fused Twin Coins | Epic | Unique | Coordinated focus grants paired protection/recovery without defining a whole party engine |
| Covenant of Ashes | Epic | Unique | Finite low-Faith damage/healing amplification is a specialization |
| Festering Reliquary | Unique | Epic | Every-turn self-affliction, guaranteed eligible enemy spreading and continuous DoT protection form a build-defining engine |

The resulting catalog is 18 Common, 36 Rare, 33 Unique and 14 Epic, with eight Cursed items
across four Rare, three Unique and one Epic. No existing name or ID is renamed by these changes.

### Meaningful overlap versus duplicate mechanics

Shared build families are intentional; identical play decisions with a number change are not.

| Pair | Deliberately different decision |
|---|---|
| Vampiric Fang / Bloodthirsty Blade / Heavy Guilt | Heal a portion of immediate direct damage / spend wound duration for full fixed recovery / take another ally's incoming Fear burden to prevent a tier crossing |
| Red Glass Ampoule / Bloodthirsty Blade | Consume one stack only when the same rolled hit becomes a finisher / consume one duration tick only for a full fixed self-heal; neither spends its resource for a wasted payoff |
| Featherweight Boots / Phantom Step | Invest in a Speed advantage to deal damage / reliably evade one hit and return a strike; random dodge gear is not required |
| Second-Hand Dial / Hourkeeper's Eye | Personal baseline damage plus retaliation against fast/recent attackers / open an enemy to the whole party's subsequent direct damage |
| Resonant Tuning Fork / Stormglass Orb | An area spell prepares a magic-only follow-through window / a paid magic action immediately generates a lightning strike |
| Resonant Tuning Fork / Hourkeeper's Eye | One later magic action per marked enemy / sustained all-direct-damage vulnerability from acting late |
| Choirmaster's Baton / Crown of the Unburied | Periodically amplify skill/basic/explosion damage and direct healing, with half-rate totem buffs / create a separate wearer-origin payoff when a summon dies or expires |
| Grave Salt Vial / Worn Chalk Stub | Remove an allowlisted ordinary enemy buff / recover an ally's skill cooldown after a real cleanse |
| Warrior's Necklace / Iron Gauntlet | Take a hostile hit to prepare a finite response / sustain base Attack through dealing physical damage |
| Ashbound Brooch / Thorned Armor | Fire retaliation while afflicted, scaling from either offense / physical retaliation without an affliction requirement |

### Why a player would equip the revised mechanisms

| Artifact | Compatible roster or situation | Dependable contribution | Deliberate cost or limitation |
|---|---|---|---|
| Bloodthirsty Blade | Wounded physical striker with existing Bleeding support | Its activation recovers the full 10% H, with no extra proc roll | Sacrifices one future tick of all Bleeding stacks; not a free DPS upgrade |
| Phantom Step | Fragile attacker or support exposed to single-target hits | One otherwise-landed evadable hit is guaranteed to miss while ready | Does not evade AoE/DoT or the rest of a multihit action; return strike needs a later attack |
| Famine Cup | MP-hungry caster with enough sustain from skills, gear or rests | Ready low-MP casts have a real, previewed cost discount | No consumable-origin MP can reach this wearer, even through allies or periodic items |
| Second-Hand Dial | Slow actor, tank-attacker or anyone needing general damage | Baseline +15% direct damage persists without conditions or CD | Conditional extra damage requires a faster or already hostile target and shares CD 3 |
| Resonant Tuning Fork | A party with one area-magic user, with or without a second caster | Eligible area hits place guaranteed legal follow-through marks; wearer may use them later | Creating action cannot consume its marks; only a later ordinary magic action can |
| Choirmaster's Baton | Summoner companions, linked totem buffs or Ninja clones | Damage/direct healing gains25% plus5 points per additional summon; totem buff potency gets half that rate | CD3, duration1 wearer turn; DoT/HoT excluded; probabilities unchanged; Ninja does not use MAG |
| Grave Salt Vial | Any direct attacker facing ordinary buffed enemies | A listed unprotected buff is removed on a qualifying hit, with no Poison or random gate | Never strips protected Elite/Boss mechanics or an unlisted buff |
| Warrior's Necklace | A frontline warrior who is likely to take real HP damage | Finite response buff requires no healer, alternating skill pattern or class-specific cast | Requires surviving the hostile hit and using the buff before expiry |
| Ashbound Brooch | A physical or magical tank facing debuff-heavy encounters | P scaling makes the fire retaliation functional with either offensive base stat | Requires an affliction and real hostile HP loss; finite room uses |

A conditional item need not work in every roster. 'Dependable' means clear nonrandom payoff
once its declared compatibility and event conditions hold, not a promise to ignore hit chance,
immunity, overheal, enemy composition or action availability. Show the compatibility before equip.

No item should secretly need another item just to make its own described signature effect
possible. Natural class mechanics can satisfy explicit specialization requirements. For example,
Spiked Cloak is still intended for a physical tank: its reflection cap scales from A, so the
comparison UI must show the actual return ceiling and must not advertise it as universal caster
protection. Do not rewrite every stat-specific item into P scaling and erase those roles.

Do not make a healthy wearer sacrifice Bleeding for wasted recovery, start a conditional cooldown
for baseline-only damage, place marks that their creating action instantly spends, or give a
pure caster a curse downside that only penalizes healing. All four are acceptance failures,
not acceptable hidden complexity or extra difficulty.

### Applicability requirements

Equipping is not the same as using the signature. Assess wearer access, team enablers, unlock timing, repeatability and useful stat fit separately. Counting a class with one ultimate, a zero-output summon, or only half a stat package does not establish a second practical build. A compatibility badge discloses a restriction; it does not repair it.

General-pool Common defense must work without a named class or another Artifact. Specializations may require a healing, casting or other explicit role, but their real compatible class/skill paths must be listed. A rule usable only by one native class needs broadening or explicit restricted reward sourcing before implementation; do not silently change current drop tables. Distinguish an all-class wearer with a narrow team enabler from an all-class self-contained item.

The linked review audits all 101 IDs. Worn Wooden Shield works on its own by blocking a single hit. Warden's Key, Pallbearer's Chain, Dead King's Standard, Binding Spool, Mirrored Buckle, Torn Ritual Page, Worn Chalk Stub and Threshold Salt Pouch retain the specialist triggers documented in the [consolidated spec](artifact-1.3.0.vi.md). The review separately records Sealed Retort's partial stat fit and the need for Ninja or another Bleeding source in Bleeding builds.

## Condition quality and resource rules

Conditions must reward a meaningful result or battle state that the player already has a reason
to pursue. Do not require alternating basic/support/damage actions solely to unlock an unrelated
reward. Applying a real debuff, restoring missing HP, removing an actual debuff, intercepting a
hit, securing a kill and protecting an injured summon are valid outcomes. Casting a support
skill into full resources, reapplying an unchanged buff or merely spending a turn is not one.

The current class catalog defines 72 class skills across 216 ranks, all with positive MP costs.
Examples at rank I: Interpose 6 MP, Heal 6 MP, Rally 9 MP. 'Does not deal damage' does not mean
'free'; basic attacks are separately defined as the free fallback. Nevertheless, a support cast
is not inherently evidence that a later mana discount or offensive bonus has been earned.

Retain basic-attack conditions only for intentional basic-attack gear: Sharp Claw adds a direct
on-hit consequence; Ring of Focus turns the free fallback into finite room-limited MP recovery;
Chipped Cleaver rewards a basic finisher; Shackle of Hunger explicitly trades paid-skill power
for basic damage. None requires basic attack then a different action to receive its benefit.
These four specializations must not become prerequisites for ordinary attack, caster or tank gear.

Resource refund means a fraction of MP actually paid by the triggering ordinary skill, after
cost modifiers. Sum all spend-based wearer MP recovery for the same action to at most 80% of actual paid MP,
including effects labelled 'restore' rather than 'refund';
if contributions exceed that cap, proportionally scale them and round the final allocation down.
Artifact party transfers also draw from the same 80% paid-cost allocation for that action.
Do not treat one spell's cost as a fresh full refund budget for each equipped item or recipient.
No MP-spending trigger can create net party MP from its own action. Ring of Focus and Hollow Reed
are separately identified recovery sources with their own battle-state requirements and limiter.
No item effect inherits a paid cost from a passive, summon attack, Artifact proc or old action.

A supporting effect must actually change the recipient's state: effective heal, successful
whole-status removal, real Fear reduction, or an applied/refreshed useful status. Duration
refresh qualifies only when remaining duration increases; a status at its duration/stack cap
cannot be farmed for a reward. Resistance spends a status-application attempt's allowance,
but cannot qualify a successful-application listener. Cost/assigned-cooldown modifiers are part
of the ordinary action; apply them before testing post-execution refunds and cooldown triggers.

Every condition review must answer: why would the player want the triggering action without
this item, why does the payoff support that action, and can the benefit be farmed with a useless
or free action? If the only answer is 'to activate the Artifact', redesign the condition or classify
it as one of the explicit basic-attack specializations above.

## Catalog

Every row's **Trigger type** declares its activation limiter and any explicit round gate, or explicitly identifies a continuous passive with no activation counter. Listed
stat bonuses, where present, are permanent; a Stats value of None means no static package;
all triggered beneficial mechanisms are governed by the stated room limit or owner-turn CD. Continuous
drawbacks remain in force while equipped, even for an Artifact without a Cursed flag. Existing names, IDs and lore stay intact; rarity follows the explicit revised tier table.

### Common — 18 entries

#### Iron Gauntlet

- **ID:** `iron-gauntlet` · Reworked · **Build:** Physical momentum
- **Stats:** ATK S(8,20).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** After a physical direct action removes enemy HP, gain +20% base Attack until the end of the next wearer scheduled turn.
- **Resolution:** One activation/action; buff applies after that action, cannot stack and cannot refresh while held.

#### Worn Wooden Shield

- **ID:** `worn-wooden-shield` · Reworked · **Build:** Single-hit blocking
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** When an otherwise-landed hostile single-target direct hit would deal positive damage to wearer, block up to 6% H of that hit's damage, limited to 40% of its incoming damage.
- **Resolution:** Works for every class, against physical and magic direct hits; requires no interception skill, ally protection, other Artifact or missing HP. Use the already-rolled hit, after non-Artifact mitigation and before shield absorption. Let D be its damage at that stage; requested block is min(round(0.06 * H), floor(0.40 * D)). Combine with the other Artifact mitigation under the shared 40% cap: only unused mitigation headroom is available, and the final damage cannot fall below D - floor(0.40 * D) due to Artifacts. For D=100 with 25 damage already prevented by another Artifact, this block can prevent at most 15 more, never 40 more. Start CD 2 only if this block actually prevents positive additional incoming damage; saving existing shield HP counts as value. Miss, dodge, immunity, zero rounded block or an already-exhausted mitigation cap spends no CD. At most one successful block per hostile action; later hits are unchanged. No AoE, DoT, self-cost or attached-status cancellation. It creates no shield HP, temporary Defense buff or new action. Example without other Artifact mitigation: H=500 blocks30 from a100-damage hit,20 from a50-damage hit, or30 from a300-damage hit.

#### Charm of Life

- **ID:** `charm-of-life` · Reworked · **Build:** Survival

- **Grade 0:** +35 max HP or +22% of base max HP, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 15% of your base max HP as a shield before damage. the shield lasts 3 turns (when HP is 40% or lower) (1 per room).
- **Grade +1:** +45 max HP or +27.5% of base max HP, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 19% of your base max HP as a shield before damage. the shield lasts 3 turns (when HP is 40% or lower) (1 per room).
- **Resolution:** Check current HP before direct damage; damage over time cannot trigger the shield.

#### Small Mana Gem

- **ID:** `small-mana-gem` · Reworked · **Build:** MP efficiency

- **Grade 0:** +18 max MP or +22% of base max MP, whichever is greater in magnitude. After using a skill that spends MP, recover 25% of its actual MP cost (2-turn cooldown).
- **Grade +1:** +22 max MP or +27.5% of base max MP, whichever is greater in magnitude. After using a skill that spends MP, recover 30% of its actual MP cost (2-turn cooldown).

#### Sharp Claw

- **ID:** `sharp-claw` · Reworked · **Build:** Basic Bleeding

- **Grade 0:** After a basic attack costs an enemy HP, apply Bleeding to the first survivor for 2 ticks. chance by existing stacks (0 upward): 100 / 90 / 80 / 70 / 60% (no cooldown). Deal 10% more direct damage to an enemy with Bleeding (3-turn cooldown).
- **Grade +1:** After a basic attack costs an enemy HP, apply Bleeding to the first survivor for 2 ticks. chance by existing stacks (0 upward): 100 / 90 / 80 / 70 / 60% (no cooldown). Deal 12.5% more direct damage to an enemy with Bleeding (3-turn cooldown).
- **Resolution:** The bonus checks for Bleeding already on the target and starts its cooldown only when used, independently of applying Bleeding.

#### Stone of Endurance

- **ID:** `stone-of-endurance` · Reworked · **Build:** Survival

- **Grade 0:** +25 max HP or +14% of base max HP, whichever is greater in magnitude. At the end of your turn, heal 8% of your base max HP if you have 60% HP or less (when HP is 60% or lower, available from owner turn 2) (4-turn cooldown).
- **Grade +1:** +31 max HP or +17.5% of base max HP, whichever is greater in magnitude. At the end of your turn, heal 10% of your base max HP if you have 60% HP or less (when HP is 60% or lower, available from owner turn 2) (4-turn cooldown).

#### Ring of Focus

- **ID:** `ring-of-focus` · Reworked · **Build:** Mana cycling

- **Grade 0:** +12 max MP or +15% of base max MP, whichever is greater in magnitude. After a basic attack removes enemy HP, recover 5% of your base max MP (2-turn cooldown).
- **Grade +1:** +15 max MP or +18.75% of base max MP, whichever is greater in magnitude. After a basic attack removes enemy HP, recover 6.5% of your base max MP (2-turn cooldown).

#### Warrior's Necklace

- **ID:** `warriors-necklace` · Reworked · **Build:** Wounded warrior response

- **Grade 0:** +5 defense or +12% of base defense, whichever is greater in magnitude. After an enemy hit costs HP, your next basic attack deals 10 plus 25% of base Attack extra damage; expires after 2 turns (available from owner turn 2) (4-turn cooldown).
- **Grade +1:** +6 defense or +15% of base defense, whichever is greater in magnitude. After an enemy hit costs HP, your next basic attack deals 12 plus 30% of base Attack extra damage; expires after 2 turns (available from owner turn 2) (4-turn cooldown).
- **Resolution:** A qualifying enemy hit must arm the next basic attack; cooldown readiness alone does not grant it.

#### Pendant of Calm

- **ID:** `pendant-of-calm` · Reworked · **Build:** Fear

- **Grade 0:** +18 max HP or +10% of base max HP, whichever is greater in magnitude. At round end, lose 5 Fear if your Fear is above 70 (when Fear is above 70, only through round 2) (2 per room).
- **Grade +1:** +22 max HP or +12.5% of base max HP, whichever is greater in magnitude. At round end, lose 6 Fear if your Fear is above 70 (when Fear is above 70, only through round 2) (2 per room).

#### Traveler's Ration

- **ID:** `travelers-ration` · Reworked · **Build:** Satiety adaptation
- **Stats:** None; mechanism-only.
- **Trigger type:** Room-limited — 1 activation/room; party-shared, non-stacking effect.
- **Mechanic:** At first room completion, sample party Satiety before that completion's ordinary Satiety drain. If Satiety is at least 50, heal the living active wearer for 10% H. If Satiety is below 50, instead reduce that room-completion Satiety drain by 20%.
- **Resolution:** Applies to combat and noncombat room completion, not only victory. The two branches are exclusive: exactly 50 selects healing; 49 selects drain reduction. Several equipped copies anywhere in the party grant one combined effect, not additional heals or drain reductions; select the first living wearer in party order as the active wearer. The drain multiplier is 0.8 once (10 becomes 8, 5 becomes 4), with no change to unrelated event payments or Satiety gains. Even if the healing branch finds full HP, room completion cannot be replayed later; do not switch branches after the drain or after later Satiety changes. Re-entry, a new round, an extra combat and reload do not rearm it. This item grants no permanent stats.

#### Cracked Scrying Glass

- **ID:** `cracked-scrying-glass` · Reworked · **Build:** Magic
- **Stats:** MAG S(8,20).
- **Trigger type:** Room-limited — 2 activations/room.
- **Mechanic:** A paid magic-damage skill used against an enemy at full HP gains +35% direct damage against that enemy for the action.
- **Resolution:** Each full-HP enemy hit by the action receives the bonus, including every qualifying target of an area attack; misses spend no use.

#### Chipped Cleaver

- **ID:** `chipped-cleaver` · New · **Build:** Basic attacks
- **Stats:** ATK S(6,14).
- **Trigger type:** Room-limited — 2 activations/room.
- **Mechanic:** After wearer directly kills an enemy with a basic attack, strike one other enemy for 55% A physical damage.
- **Resolution:** Deterministic secondary target; no target means no activation. A kill from the follow-up strike triggers no on-kill mechanism.

#### Padded Bracer

- **ID:** `padded-bracer` · New · **Build:** Opening defense
- **Stats:** DEF D(5,12).
- **Trigger type:** Room-limited — 2 activations/room.
- **Mechanic:** When a hostile direct hit would remove at least 15% H HP after ordinary mitigation and before shields, reduce that hit's damage by 30%.
- **Resolution:** Evaluate the already-rolled hit before committing damage; one activation/hostile action; later hits receive no reduction from this activation.

#### Soot-Stained Lens

- **ID:** `soot-stained-lens` · New · **Build:** Magic opening
- **Stats:** MAG S(6,14).
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** Before a paid magic-damage skill, if wearer has no harmful status, grant that action +25% direct damage.
- **Resolution:** Condition checks at committed execution; one activation/action.

#### Stitched Purse

- **ID:** `stitched-purse` · New · **Build:** Economy
- **Stats:** HP S(20,12).
- **Trigger type:** Room-limited — 1 activation/room.
- **Mechanic:** After winning a combat, gain 20% extra combat-kill coins for this room.
- **Resolution:** 1 activation on actual room combat victory. Extra coins are max(1, floor(0.20 * this room's positive ordinary combat-kill coin reward)); no positive base reward means no extra coin or spent use. Same-ID party effect coalesces and excludes events, sales, repeated room resolution and additional fights in the same room. A live weak monster can drop4 coins; its bonus is1, not an invisible zero. Higher reward rooms still use the stated percentage, never a flat per-monster minimum.

#### Copper Prayer Bead

- **ID:** `copper-prayer-bead` · New · **Build:** Composure
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** At wearer scheduled turn start, if Faith is at least 60, reduce wearer Fear by 12.
- **Resolution:** Actual Fear removed required; cannot generate Faith.

#### Split Hourglass

- **ID:** `split-hourglass` · New · **Build:** Slow opening

- **Grade 0:** +4 attack or +10% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Caught by Sand. Lowers Speed until the next round ends. Also lower Attack by 10% with Enfeebled for 2 turns (4-turn cooldown).
- **Grade +1:** +5 attack or +12.5% of base attack, whichever is greater in magnitude. When a direct hit damages an enemy that already began its turn, apply Caught by Sand. Lowers Speed until the next round ends. Also lower Attack by 12% with Enfeebled for 2 turns (4-turn cooldown).

#### Linen Wrist Wrap

- **ID:** `linen-wrist-wrap` · New · **Build:** Healer sustain
- **Stats:** HP S(20,12).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** After wearer uses a skill to restore another party member's HP, heal wearer for 25% of that actual recovery, capped at 5% H.
- **Resolution:** One payout/action; only ordinary skill healing counts.

### Rare — 36 entries

#### Knotted Red Thread

- **ID:** `knotted-red-thread` · Reworked · **Build:** Status defense

- **Grade 0:** Cancel all harmful statuses applied to you by one enemy damage action; HP damage still applies (3-turn cooldown).
- **Grade +1:** Not available at the Forge.
- **Resolution:** Block all qualifying debuff applications from the triggering damage action; do not block its HP damage.

#### Iron Heel

- **ID:** `iron-heel` · New · **Build:** Slow tank
- **Stats:** DEF D(6,14); SPD -1.
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** When a hostile direct action targets wearer from an attacker whose current Speed exceeds theirs, reduce that action's direct damage by 25%.
- **Resolution:** Compare live Speed at action start; one activation/action; permanent Speed penalty remains.

#### Ancient Sword

- **ID:** `ancient-sword` · Reworked · **Build:** Opening

- **Grade 0:** +12 attack or +24% of base attack, whichever is greater in magnitude. Deal 20% more direct damage to one enemy above 75% HP (3-turn cooldown).
- **Grade +1:** +15 attack or +30% of base attack, whichever is greater in magnitude. Deal 25% more direct damage to one enemy above 75% HP (3-turn cooldown).

#### Heart of Stone

- **ID:** `heart-of-stone` · Reworked · **Build:** Tank

- **Grade 0:** +10 defense or +22.5% of base defense, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 12% of your base max HP as a shield before damage. the shield lasts 3 turns (3-turn cooldown). At turn start, heal 2% of base max HP while shielded (1-turn cooldown).
- **Grade +1:** +13 defense or +27.5% of base defense, whichever is greater in magnitude. If unshielded when an enemy attack targets you, gain 15% of your base max HP as a shield before damage. the shield lasts 3 turns (3-turn cooldown). At turn start, heal 2.5% of base max HP while shielded (1-turn cooldown).

#### Eternal Vial

- **ID:** `eternal-vial` · Reworked · **Build:** Emergency
- **Stats:** HP S(55,24).
- **Trigger type:** Cooldown — 4 wearer turns.
- **Mechanic:** After hostile damage leaves wearer alive at or below 35% max HP, heal 15% H.
- **Resolution:** No start-of-room heal and no resurrection; repeated triggers require another qualifying hostile event.

#### Arcane Core

- **ID:** `arcane-core` · Reworked · **Build:** Mana burst

- **Grade 0:** +25 max MP or +24% of base max MP, whichever is greater in magnitude. When your attack or skill personally kills an enemy, recover 10% of your base max MP (3-turn cooldown).
- **Grade +1:** +33 max MP or +30% of base max MP, whichever is greater in magnitude. When your attack or skill personally kills an enemy, recover 13% of your base max MP (3-turn cooldown).
- **Resolution:** Only the wearer’s own attack or skill kill qualifies. Several kills in one action grant one refund; other causes do not qualify.

#### Thorned Armor

- **ID:** `thorned-armor` · Reworked · **Build:** Retaliation
- **Stats:** DEF D(8,16).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** After a hostile direct action removes wearer HP and wearer survives, strike its living attacker for 45% A physical damage.
- **Resolution:** One counter per hostile action; terminal damage; attacker must remain reachable.

#### Venomous Dagger (Relic)

- **ID:** `venomous-dagger-relic` · Reworked · **Build:** Poison setup

- **Grade 0:** After a direct attack costs an enemy HP, apply Magic Poison to the first survivor for 2 ticks (2-turn cooldown).
- **Grade +1:** After a direct attack costs an enemy HP, apply Magic Poison II to the first survivor for 3 ticks (2-turn cooldown).
- **Resolution:** Magic Poison bypasses Poison immunity and resistance but remains subject to Defense. It does not change ordinary Poison.

#### Vampiric Fang

- **ID:** `vampiric-fang` · Reworked · **Build:** Low HP
- **Stats:** None; mechanism-only.
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** After a direct action removes enemy HP, heal wearer for 18% of total actual HP removed, up to 10% H.
- **Resolution:** No healing from overkill, items, DoT, summons or procs; one payout/action.

#### Featherweight Boots

- **ID:** `featherweight-boots` · Reworked · **Build:** Speed advantage and slower-target tradeoff
- **Stats:** SPD +2.
- **Trigger type:** Room-limited — 2 beneficial activations/room; the slower-wearer penalty is continuous and spends no activation.
- **Mechanic:** Compare the wearer's current SPD with the enemy target's current SPD. If wearer SPD is higher, increase direct damage against that target by `20% + (wearerSPD - targetSPD) * 1%`. If wearer SPD is lower, reduce direct damage against that target by 25%. Equal SPD gives neither bonus nor penalty.
- **Resolution:** Use actual current SPD including equipment and active Speed modifiers, excluding turn-order-only skill priority bonuses; snapshot per target when the action first evaluates it. One beneficial target/action; the bonus covers that target for the whole action and spends one room use only on actual HP damage. After both beneficial uses are spent, targets slower than the wearer receive no bonus, but the slower-wearer penalty remains active against every enemy that is faster than wearer. The penalty applies per target regardless of beneficial use count and never restores or consumes a use. Equal SPD spends no use. No captured turn order is recalculated. The ordinary aggregate positive Artifact damage cap still applies. Example: wearer SPD 15 versus target SPD 10 gives +25% damage; wearer SPD 10 versus target SPD 15 gives -25%; 10 versus 10 gives no change.

#### Quickcharge Rune

- **ID:** `quickcharge-rune` · Reworked · **Build:** Debuff tempo

- **Grade 0:** When a paid skill applies a harmful status, reset that skill’s cooldown so it is ready (available from owner turn 3) (4-turn cooldown).
- **Grade +1:** When a paid skill applies a harmful status, reset that skill’s cooldown so it is ready (available from owner turn 2) (4-turn cooldown).

#### Blackened Locket

- **ID:** `blackened-locket` · Reworked · Cursed · **Build:** Cursed low HP
- **Stats:** HP -S(30,15); ATK S(14,28).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** A direct damaging action begun at or below 40% wearer HP gains +40% damage.
- **Resolution:** Cursed max-HP penalty persists; one activation covers the whole action; starts on executed action.

#### Shackle of Hunger

- **ID:** `shackle-of-hunger` · Reworked · Cursed · **Build:** Cursed basic attacks

- **Grade 0:** +12 attack or +24% of base attack, whichever is greater in magnitude. Basic attacks deal 50% more direct damage. Paid skills always deal 15% less direct damage (2-turn cooldown). Below 50 Satiety, gain 30% Attack and Magic Power and lose 30% Defense (no cooldown). Satiety drains 20% more; below 50, it drains 50% more instead.
- **Grade +1:** Not available at the Forge.

#### Unstable Core

- **ID:** `unstable-core` · Reworked · Cursed · **Build:** Cursed caster

- **Grade 0:** +30 max MP or +30% of base max MP, whichever is greater in magnitude. Paid damaging skills deal 40% more direct damage (3-turn cooldown). A skill has a 1% chance to gain 80% total damage, then permanently destroy this copy and lose HP equal to the max MP it granted, without reducing HP below 1 (no cooldown). Your skills cost 25% more MP.
- **Grade +1:** Not available at the Forge.
- **Resolution:** The 25% MP surcharge applies to skill cost. The 1% proc is an 80% total bonus, not an additional 80% on top of the ordinary bonus; it destroys the triggering instance and costs HP equal to its MP contribution, nonlethally.

#### Heavy Guilt

- **ID:** `heavy-guilt` · Reworked · Cursed · **Build:** Cursed ally Fear burden

- **Grade 0:** -8 defense or -15% of base defense, whichever is greater in magnitude. +30 max HP or +12% of base max HP, whichever is greater in magnitude. Take incoming Fear for the rest of the party for one round (only through round 3, while Fear is 80 or lower) (3 per room, once per round).
- **Grade +1:** Not available at the Forge.
- **Resolution:** During each of the first three rounds the first eligible incoming ally Fear starts a round-long redirect. Further eligible gains in that round do not consume another use; stop redirecting while wearer Fear exceeds 80.

#### Worn Wedding Band

- **ID:** `worn-wedding-band` · Reworked · **Build:** Ally protection

- **Grade 0:** +15 max MP or +20% of base max MP, whichever is greater in magnitude. After enemy damage leaves another party member at 35% HP or less, shield the lowest-HP qualifying ally for 15% of their base max HP. the shield lasts 2 turns (3-turn cooldown).
- **Grade +1:** +18 max MP or +24% of base max MP, whichever is greater in magnitude. After enemy damage leaves another party member at 35% HP or less, shield the lowest-HP qualifying ally for 18.75% of their base max HP. the shield lasts 2 turns (3-turn cooldown).

#### Child's Whittled Horse

- **ID:** `childs-whittled-horse` · Reworked · **Build:** Fear stability
- **Stats:** DEF D(8,15).
- **Trigger type:** Room-limited — 2 activations/room.
- **Mechanic:** After wearer loses a scheduled action to Fear, remove 18 Fear and shield wearer for 8% H.
- **Resolution:** Action remains lost; no trigger from stun or from a prevented Fear loss. Paladin's existing Fear-immunity passive prevents this trigger, so do not recommend the signature to Paladin merely for its DEF stat.

#### Half a Chalice

- **ID:** `half-a-chalice` · Reworked · **Build:** Healing spread
- **Stats:** None; mechanism-only.
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** After wearer's ordinary healing skill effectively heals another living party member, automatically heal one eligible living party member with the lowest current HP percentage. For a single-target heal, the extra heal is 35% of that ally's effective noncritical healing. For a team-wide heal, the extra heal is 35% of the average effective noncritical healing across all living party members targeted by the original heal.
- **Resolution:** For a single-target heal, exclude wearer and the original healed ally from secondary selection. For a team-wide heal, exclude wearer but allow an ally already healed by the original action to receive the extra heal; otherwise a whole-team heal would have no eligible recipient. Ties use party order. For each original recipient, evaluate the ordinary healing effects as if none of this action's heals crit, with ordinary noncritical modifiers and missing-HP caps; aggregate multiple healing effects per member without counting a member twice. A targeted member already at full HP contributes 0 to the team average and still counts in its denominator. Include the wearer in that average if the original team heal targets them; exclude dead or untargeted members. Compute the mean without rounding intermediate values, then extra nominal healing is floor(0.35 * mean). Example: team normal effective heals of 80, 100, 120 and 100 average 100 and produce one extra heal of 35; values of 0, 40, 80 and 120 average 60 and produce 21. A single-target normal heal of 100 that crits to 150 still produces 35; if that ally was missing only 60 HP, it produces 21. Select the extra recipient after the ordinary action finishes, and activate at most once per ordinary action. Other multi-target party healing uses the same averaging rule over its actual targeted members. Cap extra recovery at the recipient's remaining missing HP and obey healing-prevention rules; do not reapply healing amplification or roll an extra critical heal. No legal injured recipient or no actual extra recovery means no room use is spent. Self-only heals, items, summons, DoT/HoT ticks and Artifact/proc healing do not trigger this rule. The extra heal is terminal and cannot trigger another Half a Chalice or any other on-heal proc.

#### Resonant Tuning Fork

- **ID:** `resonant-tuning-fork` · Reworked · **Build:** Magic area resonance
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** After an ordinary paid skill deals magic HP damage to at least 2 distinct enemies, mark each surviving magic-HP-damaged enemy with Resonance. The next subsequent party member direct magic-damage action against a marked target gains +25% damage against that target and consumes its mark.
- **Resolution:** Retain CD 2 wearer turns. Marking the targets is one activation, not one per target. Existing unconsumed same-ID marks neither stack nor refresh; start CD only if at least one new mark is placed. A mark cannot be consumed by its creating root action, a later hit of that same action, an Artifact echo, a summon, a DoT or a physical hit. Wearer may consume it with their later magic action, so one-caster teams remain compatible. Reserve the mark for the next eligible ordinary party action at its first magic HP-damaging hit, apply the modifier through all that action's magic hits against the target, then consume it after the whole action finishes; misses/shield-only actions do not consume it. Censer of Ash snapshots status families before each relevant hit normally, so the reserved mark remains present through that action. Marks expire at the end of the next 2 scheduled turns of their living source or combat end; dead-source marks are removed. Mark transfer is data-declared guaranteed with no extra proc/resistance roll, subject to explicit immunity to this mark and ordinary targetability. It changes subsequent direct magic damage only, not Defense, status chances or boss mechanics. Different timing/beneficiary from Hourkeeper's Eye: magic-only one-action follow-through after an area spell, rather than a slow actor's sustained all-direct-damage opening.

#### Bitter Root Charm

- **ID:** `bitter-root-charm` · Reworked · **Build:** Resistance sustain
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** At wearer scheduled turn start, remove one oldest harmful status and heal 6% H if a status was removed.
- **Resolution:** Requires a removable harmful status; whole status removed; starts CD before resulting terminal heal.

#### Hunter's Tally Stick

- **ID:** `hunters-tally-stick` · Reworked · **Build:** Execution
- **Stats:** ATK S(10,18).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** A direct action against a target at or below 35% HP bypasses 30% of its Defense.
- **Resolution:** One target/action; add 30 percentage points to the resolved skill/hit ignoreDefensePercent, then clamp the combined value to 0–100%. Apply the combined bypass to ordinary Defense with a floor of zero; never produce negative Defense. Does not bypass shell or damage immunity; no separate proc damage.

#### Grave Salt Vial

- **ID:** `grave-salt-vial` · New · **Build:** Ordinary buff purification
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** After wearer's direct action removes enemy HP, remove one eligible beneficial status explicitly listed by this Artifact's dispel allowlist; Poison is not required.
- **Resolution:** Retain CD 2 wearer turns and the exact allowlist guard, guard-ii, guard-iii, empower and fortify. Pick the first surviving HP-damaged enemy with an eligible unprotected buff; remove the oldest allowed buff, then status ID on a timestamp tie. Every application instance must additionally have protectedFromArtifactDispel false. Protected boss/elite phase, shell/form, charge/telegraph, enrage/bloodrage, permanent traits and scripted states are never removed, even if a protected instance reuses an allowlisted ID. No automatic inclusion of other ranks or stat buffs. Data declares IDs and source protection; no name/tier guesses in engine code. A hit with no removable buff does not spend CD. This item purifies a known ordinary defense immediately when a compatible attack lands; it neither applies Poison nor needs a poison build.

#### Executioner's Whetstone

- **ID:** `executioners-whetstone` · New · **Build:** Killing-skill cooldown recovery

- **Grade 0:** +12 attack or +22% of base attack, whichever is greater in magnitude. When a skill kills, its next use gains 30% output for 3 turns; another kill by that skill adds half again up to 45%. A basic attack does not consume the buff (2-turn cooldown).
- **Grade +1:** +15 attack or +27.5% of base attack, whichever is greater in magnitude. When a skill kills, its next use gains 36% output for 3 turns; another kill by that skill adds half again up to 54%. A basic attack does not consume the buff (2-turn cooldown).
- **Resolution:** The next use of any skill consumes the buff, but only the same killing skill gains its effect. A basic attack does not consume it. A kill by the boosted skill adds half the original effect, capped at the listed maximum.

#### Oathkeeper's Buckle

- **ID:** `oathkeepers-buckle` · New · **Build:** High-aggro protector

- **Grade 0:** +10 defense or +20% of base defense, whichever is greater in magnitude. If you had the highest aggro and survive an enemy attack that costs HP while another ally is below half HP, gain 20% of your remaining HP as a shield. the shield lasts 2 turns (3-turn cooldown).
- **Grade +1:** Not available at the Forge.

#### Cracked Bloodstone

- **ID:** `cracked-bloodstone` · New · **Build:** Injury-driven MP-to-shield conversion
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** After hostile damage leaves wearer alive below 50% max HP, convert MP equal to min(50% of current MP, 15% of current max MP) into shield at 2 shield HP per MP. This Artifact's shield-grant ceiling is 50% of wearer's current max HP.
- **Resolution:** Retain CD 3 wearer turns. Sample current HP, max HP, current MP and max MP after the hostile action or tick, before this conversion; current maxima include equipment and active modifiers. Floor the MP request to a whole number and require at least 1 MP spent. Clamp by available unreserved MP and actual remaining shield capacity; never spend MP for shield that would be discarded. When shield capacity is the limiting factor, spend only whole MP that can yield their full 2 shield HP. Conversion is not ordinary skill payment and creates no refund eligibility. For this item's grant only, use a total recipient shield ceiling of 50% current max HP instead of the normal 30% H ceiling. Other shield-grant sources keep their normal lower ceiling and cannot use this exception to top up beyond it; existing shield is included when measuring remaining capacity. A zero-size conversion or full shield spends no MP and starts no cooldown. This cap is on total shield after the grant, not an additional 50% pool.

#### Hollow Reed

- **ID:** `hollow-reed` · New · **Build:** Composure and MP
- **Stats:** MP S(20,20).
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** After wearer survives a hostile direct action that removed HP, restore 6% M MP if wearer is still Calm after its Fear effects resolve.
- **Resolution:** Calm uses the current Fear-tier definition; one activation/hostile action; full MP spends no cooldown; no self-damage trigger.

#### Second-Hand Dial

- **ID:** `second-hand-dial` · New · **Build:** Reliable damage and slow retaliation
- **Stats:** None; no permanent or temporary SPD bonus.
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** Continuous benefit: all wearer direct damage is increased by 15%. When its CD is ready, a direct damaging action gains an additional +10% damage against an enemy faster than wearer, and an additional +15% against an enemy that has dealt actual HP damage to wearer this round.
- **Resolution:** No permanent or temporary SPD bonus and no separate stat package. The baseline +15% stays active during cooldown. Conditional bonuses share CD 3 wearer turns and one activation for the whole action, using a shared ready-state snapshot so every eligible target in that action gets its corresponding conditional modifier. Totals when ready are +15% with neither condition, +25% for faster enemy only, +30% for prior attacker only and +40% for both. During CD, every target gets baseline +15% only. Start CD only if a hit with at least one conditional bonus actually removes enemy HP; baseline-only damage, all misses and shield-only hits do not spend it. Use live SPD without turn-priority bonuses and current-combat/current-round actual HP-loss attribution, including attributed enemy DoT. No skill-CD reduction or acted-last prerequisite. Bonuses add before the ordinary aggregate Artifact damage cap.

#### Ashbound Brooch

- **ID:** `ashbound-brooch` · New · **Build:** Afflicted tank fire retaliation
- **Stats:** DEF D(8,16).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** After wearer takes hostile direct HP damage while carrying a harmful status, deal 35% P fire damage to the attacker.
- **Resolution:** One terminal retaliation/hostile action; 3 activations/room; wearer must survive and target must remain reachable. P uses the greater base Attack or Magic Power, so DEF gear has a functional retaliation on physical as well as magical tanks. Damage is fire, with ordinary fire defenses; it does not itself apply Burning. The affliction gate and fire response deliberately distinguish it from Thorned Armor's unconditional physical retaliation. No added random application and no buff requiring another item to supply a scaling stat.

#### Alchemist's Stopcock

- **ID:** `alchemists-stopcock` · New · **Build:** Consumables
- **Stats:** None; mechanism-only.
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** A consumable item used by wearer restores +40% HP and MP on its recovery effects.
- **Resolution:** One activation/item action; status, damage and noncombat items unaffected; no bonus if no recovery possible.

#### Mourner's Bell

- **ID:** `mourners-bell` · New · **Build:** Kill support
- **Stats:** None; mechanism-only.
- **Trigger type:** Room-limited — 2 activations/room.
- **Mechanic:** After wearer directly kills an enemy, remove 10 Fear from every other living party member.
- **Resolution:** One terminal party pulse/action; no benefit to wearer.

#### Tethered Needle

- **ID:** `tethered-needle` · New · **Build:** Healing shield

- **Grade 0:** Shield the first other party member your skill heals for 35% of their actual HP restored (2-turn cooldown).
- **Grade +1:** Shield the first other party member your skill heals for 43.75% of their actual HP restored (2-turn cooldown).

#### Warden's Key

- **ID:** `wardens-key` · New · **Build:** Interception
- **Stats:** DEF D(10,20).
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** When wearer intercepts a hostile direct action for another party member, reduce that action's damage by 25%.
- **Resolution:** Any complete forced interception from a skill or Artifact qualifies; partial transfers do not. The whole-action ward starts its cooldown before the first damage.

- **Specialist scope.** Knight-only native interception; every other wearer needs another interception Artifact.

#### Ember Wick

- **ID:** `ember-wick` · New · **Build:** Faith adaptation

- **Grade 0:** Enemy-targeting skills spend 1 Faith once to apply Holy Burn for 2 turns (100% single-target, 80% per AoE target); already marked enemies cost nothing, and no cost is paid if all targets are marked. A marked enemy’s death refunds 2 Faith; your direct damage against it rises by 20% (2-turn cooldown).
- **Grade +1:** Enemy-targeting skills spend 1 Faith once to apply Holy Burn for 2 turns (100% single-target, 80% per AoE target); already marked enemies cost nothing, and no cost is paid if all targets are marked. A marked enemy’s death refunds 2 Faith; your direct damage against it rises by 30% (2-turn cooldown).
- **Resolution:** Pay exactly one Faith once per cast when at least one target is not already marked. A failed set of AoE rolls still spends the cost and starts cooldown. Refund on any death with the wearer’s Holy Burn, including damage-over-time and Artifact deaths; do not amplify the burn ticks. Ally-only skills spend no Faith.

#### Binding Spool

- **ID:** `binding-spool` · New · **Build:** Summon protection

- **Grade 0:** +20 max MP or +18% of base max MP, whichever is greater in magnitude. When an enemy attack kills your summon, heal 10% of base max HP (2-turn cooldown). Your summon gains 1 extra action over its lifespan.
- **Grade +1:** Not available at the Forge.
- **Resolution:** Only a summon killed by an enemy attack heals its summoner. Expiry, dismissal and self-cost do not qualify.

#### Scholar's Insight

- **ID:** `scholars-insight` · Reworked · **Build:** Support progression

- **Grade 0:** When you use a single-ally skill on another ally, restore 6% of their base max MP (2-turn cooldown).
- **Grade +1:** When you use a single-ally skill on another ally, restore 8% of their base max MP (2-turn cooldown).
- **Resolution:** Any single-target ally skill qualifies; all-target skills do not.

#### Vigil Cloth

- **ID:** `vigil-cloth` · Reworked · **Build:** Healing composure

- **Grade 0:** +35 max HP or +16% of base max HP, whichever is greater in magnitude. After an enemy hit, restore one partially damaged HP shield to its original amount and duration (3-turn cooldown).
- **Grade +1:** +44 max HP or +20% of base max HP, whichever is greater in magnitude. After an enemy hit, restore one partially damaged HP shield to its original amount and duration (3-turn cooldown).
- **Resolution:** Only a partially damaged HP shield can be repaired. Fully broken shields, Fear shields and the growing Torn Lock-Plate shield are ineligible.

### Unique — 33 entries

#### Guardian's Unburnt Ember

- **ID:** `guardians-unburnt-ember` · Reworked · **Build:** Automatic emergency interception
- **Stats:** DEF D(10,20).
- **Trigger type:** Room-limited — 3 activations/room, with at most 1 activation/round; no wearer-turn cooldown.
- **Mechanic:** When an eligible hostile single-target damaging action is aimed at another living party member whose current HP is strictly below 50% of their max HP, the eligible wearer intercepts it with 100% chance while this rule has a room use and has not activated this round. After the intercepted action finishes, if wearer survives, heal wearer for `1% H + 50% of actual wearer HP lost to that intercepted action` and remove 5 Fear.
- **Resolution:** Check the original ally's HP before interception; exactly 50% does not qualify. H is the wearer's base max HP, as defined in the scaling contract. Use ordinary interception eligibility and single-target restrictions: this does not redirect AoE, DoT ticks, self-costs, attacks originally aimed at wearer or an already redirected attack into another interception chain. The 100% chance means no additional chance roll, not that the incoming attack cannot miss or be dodged. Reserve and spend one activation at the committed interception even if the hit later misses, is dodged or is fully shielded; the round gate applies to this whole incoming action, not each hit. Heal once after all redirected hits, using their summed actual wearer HP loss after mitigation, shields and overkill clamp; no HP loss means only the 1% H healing component remains, and Fear relief still applies. Round the final healing once through the normal recovery path and cap at missing HP. Lethal damage is not prevented, and a dead wearer receives no heal or Fear relief. Ordinary damage outside an eligible interception cannot trigger the recovery. A qualifying interception already assigned to this wearer by their ordinary skill can receive this same benefit once, spending the same round/room allowance; never redirect or pay twice. An ordinary skill's other interceptions continue normally when the Artifact allowance is exhausted, without this Artifact's recovery. Multiple eligible wearers are resolved in party order, with only the selected actual interceptor spending an activation. Reset only the once-per-round gate when a new round begins; retain the spent room uses across rounds, fights, phases, saves and re-entry. In a room with multiple combats, identify rounds by combat-instance ID plus round number so round 1 of a new fight is a fresh round gate, not a fresh room allowance. The heal and Fear relief are one terminal bundle tied to the actual intercepted action and cannot trigger more Artifact recovery.

#### Runner's Ankle Cord

- **ID:** `runners-ankle-cord` · Reworked · **Build:** Speed-based kill momentum
- **Stats:** SPD +2.
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** After wearer directly kills an enemy whose current SPD was strictly lower than wearer's immediately before the lethal hit, gain 1 momentum stack. Each stack grants +20% base Attack and +1 SPD, up to 2 stacks (+40% base Attack and +2 SPD total from momentum).
- **Resolution:** Compare live SPD including equipment, active modifiers and already-held momentum stacks; exclude turn-order-only skill priority bonuses. Equal SPD does not qualify. A qualifying direct skill/basic/ultimate kill grants at most one stack per action while the Artifact is ready; kills from items, summons, DoT, counters or Artifact procs do not qualify. Start the existing 2-wearer-turn cooldown only when a new stack is actually gained. Stacks add linearly against base Attack, not multiplicatively, last until combat ends and do not expire when cooldown becomes ready. At 2 stacks, further kills neither add stacks nor start/refresh cooldown. Duplicate copies share one momentum stack pool and cooldown. Apply Speed changes to subsequent captured turn orders, never reorder the current round; the ordinary aggregate positive Artifact Speed cap still applies. Combat end clears momentum stacks but does not reset the room's saved cooldown clock. Removing the Artifact clears its active momentum bonuses without resetting its saved cooldown; save/load preserves stack count and readiness. The permanent SPD +2 remains separate from momentum; there is no additional HP bonus. The previous kill-before-enemy-turn condition, shield grant and temporary +2 SPD effect are removed.

#### Surgeon's Hook

- **ID:** `surgeons-hook` · New · **Build:** Bleeding extension and sixth stack
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 3 wearer turns for the triggered extension/application; the personal Bleeding stack-cap allowance is continuous while equipped.
- **Mechanic:** The wearer can apply Bleeding up to a total of 6 stacks on a target instead of the global default 5. After wearer's direct action removes HP from a Bleeding enemy, extend its Bleeding by 1 tick, to at most 3 remaining ticks. If that target has exactly 5 Bleeding stacks after the ordinary action resolves, also attempt 1 Bleeding stack to supply the sixth stack.
- **Resolution:** The global Bleeding definition stays at 5; source-aware stack-cap evaluation grants this wearer +1 capacity for their own Bleeding applications, including ordinary wearer skills/on-hit sources and this item's triggered application. Summons and other characters do not inherit that allowance. Personal cap is 6 total stacks on the target, not 6 stacks per contributor; multiple Hooks never raise it to 7. Other sources remain capped at 5 for additions and must not erase an existing sixth stack on refresh. The allowance does not bypass immunity, resistance or duration restrictions. Existing stacks need not originate from wearer to add a sixth. If the ordinary action itself already applies stack 6, the Artifact proc does not add another. The CD 3 proc selects one surviving qualifying target/action; extension and the possible sixth-stack attempt form one activation. The extra stack requests 2 remaining ticks through normal family/stack rules. At counts other than exactly 5, the proc only extends duration; when extension is capped and no valid sixth-stack attempt exists, no activation or CD is spent. A resisted valid stack attempt consumes the proc activation. The personal cap allowance is not disabled by that proc cooldown. If the item is removed, an already-applied sixth stack remains until normal consumption/expiry, but future additions lose the personal allowance; no forced damage tick or stack deletion occurs. Persist per-stack origin and cap-allowance evaluation through save/load.

- **Applicability:** Multiple direct attackers can extend an existing Bleeding family and supply the personal sixth stack; the natural team enabler is Ninja, not every physical class. Keep the user-defined global5/personal6/CD3 mechanism and disclose roster dependence.

#### Spiked Cloak

- **ID:** `spiked-cloak` · Reworked · **Build:** Retaliation

- **Grade 0:** +12 defense or +24% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 50% of base Attack as physical damage. Also apply Bleeding for 2 turns (2-turn cooldown).
- **Grade +1:** +15 defense or +30% of base defense, whichever is greater in magnitude. After an enemy attack takes your HP, strike the attacker for 60% of base Attack as physical damage. Also apply Bleeding for 2 turns (2-turn cooldown).

#### Serpent Ring

- **ID:** `serpent-ring` · Reworked · **Build:** Poison payoff

- **Grade 0:** Deal 20% more direct damage to a Poisoned enemy (3-turn cooldown). At turn start, apply Poisoned II to one random enemy for 2 ticks (no cooldown).
- **Grade +1:** Deal 30% more direct damage to a Poisoned enemy (3-turn cooldown). At turn start, apply Poisoned II to one random enemy for 2 ticks (no cooldown).

#### Thunder Totem

- **ID:** `thunder-totem` · Reworked · **Build:** Magic pressure

- **Grade 0:** +12 magic power or +20% of base magic power, whichever is greater in magnitude. At the start of your turn, strike a random reachable enemy for 60% of current Magic Power as lightning damage. The target has 10% chance to receive Stunned (2-turn cooldown).
- **Grade +1:** +15 magic power or +25% of base magic power, whichever is greater in magnitude. At the start of your turn, strike a random reachable enemy for 75% of current Magic Power as lightning damage. The target has 12% chance to receive Stunned (2-turn cooldown).

#### Armor of Wholeness

- **ID:** `armor-of-wholeness` · Reworked · **Build:** Balanced

- **Grade 0:** +8 attack or +12% of base attack, whichever is greater in magnitude. +8 defense or +14% of base defense, whichever is greater in magnitude. +40 max HP or +16% of base max HP, whichever is greater in magnitude. Reduce the first 2 direct enemy hits by 25% during the next 1 turn (3-turn cooldown).
- **Grade +1:** +10 attack or +15% of base attack, whichever is greater in magnitude. +10 defense or +17.5% of base defense, whichever is greater in magnitude. +50 max HP or +20% of base max HP, whichever is greater in magnitude. Reduce the first 2 direct enemy hits by 30% during the next 1 turn (3-turn cooldown).
- **Resolution:** Create the ward at the start of the wearer’s turn and expire it at the end of that turn.

#### Bloodthirsty Blade

- **ID:** `bloodthirsty-blade` · Reworked · **Build:** Wound-fed self-sustain

- **Grade 0:** +12 attack or +22% of base attack, whichever is greater in magnitude. After a physical hit takes HP from an enemy with Bleeding, consume the stack with the fewest remaining ticks and heal 10% of base max HP. This can trigger at full HP (3-turn cooldown).
- **Grade +1:** Not available at the Forge.
- **Resolution:** Healing at full HP still qualifies; remove only the stack with the fewest remaining ticks.

#### Phantom Step

- **ID:** `phantom-step` · Reworked · **Build:** Guaranteed one-hit evasion and return strike

- **Grade 0:** Evade an eligible enemy hit, then mark the attacker with Marked for 2 turns; your next-turn strike against it gains 60% of your higher base offense (3-turn cooldown).
- **Grade +1:** Evade an eligible enemy hit, then mark the attacker with Marked for 2 turns; your next-turn strike against it gains 90% of your higher base offense (3-turn cooldown).
- **Resolution:** Keep the existing forced evade; an ordinary dodge can also mark its attacker. The strike requires the wearer’s attack on the following turn.

#### Bundle of Undelivered Letters

- **ID:** `bundle-of-undelivered-letters` · Reworked · **Build:** Party composure

- **Grade 0:** When you buff an ally, reduce their Fear gain by 30% for 1 turn, up to 60% (no cooldown). Reduce Faith lost by the party by 20%; duplicate copies do not stack.
- **Grade +1:** When you buff an ally, reduce their Fear gain by 35% for 1 turn, up to 70% (no cooldown). Reduce Faith lost by the party by 20%; duplicate copies do not stack.
- **Resolution:** The Fear-gain reduction grows with floor depth to its listed maximum at floor 100. Faith-loss reduction is constant across grades and duplicate copies do not stack.

#### Torn Ritual Page

- **ID:** `torn-ritual-page` · Reworked · **Build:** Cleanse

- **Grade 0:** +14 magic power or +24% of base magic power, whichever is greater in magnitude. After a skill cleanses an ally, recover 2% of base max MP per remaining turn removed, up to 10% (2-turn cooldown).
- **Grade +1:** Not available at the Forge.

#### Guardian's Scale

- **ID:** `guardians-scale` · Reworked · **Build:** Tank sequencing
- **Stats:** DEF D(14,26).
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** After wearer survives a hostile direct action that removed HP, grant +35% base Defense until the end of the wearer's next scheduled turn.
- **Resolution:** Does not reduce its triggering action; own buff cannot stack.

#### Cracked Spiral Stone

- **ID:** `cracked-spiral-stone` · Reworked · **Build:** Early resource
- **Stats:** MP S(30,26).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** A paid skill used with at least 70% max MP costs 35% less MP.
- **Resolution:** Condition uses MP before payment; discount evaluated before reservation; positive paid cost floor 1.

#### Waystone Shard

- **ID:** `waystone-shard` · Reworked · **Build:** Narrative survival

- **Grade 0:** +30 max HP or +14% of base max HP, whichever is greater in magnitude. At room start, restore 15% of missing HP directly (no cooldown). At room start, gain 15 Fear shield for 3 turns (no cooldown).
- **Grade +1:** Not available at the Forge.

#### Torn Lock-Plate

- **ID:** `torn-lock-plate` · Reworked · **Build:** Cleanse defense

- **Grade 0:** +10 defense or +18% of base defense, whichever is greater in magnitude. After incoming damage, gain a shield equal to 1% of current max HP. When it breaks, create another; each break raises its capacity by 20%, up to 50% of base max HP (no cooldown).
- **Grade +1:** +13 defense or +22.5% of base defense, whichever is greater in magnitude. After incoming damage, gain a shield equal to 1% of current max HP. When it breaks, create another; each break raises its capacity by 22.5%, up to 60% of base max HP (no cooldown).
- **Resolution:** Incoming damage includes damage over time but excludes self-payment. The replacement shield cannot absorb the remainder of the same hit; its growth resets in a new room and this contribution may exceed the ordinary shield cap.

#### Worn Chalk Stub

- **ID:** `worn-chalk-stub` · Reworked · **Build:** Cleanse tempo

- **Grade 0:** +12 magic power or +20% of base magic power, whichever is greater in magnitude. When you heal an ally, reduce their longest regular skill cooldown by 1 and raise that skill’s output by 20% for the next 1 round (2-turn cooldown).
- **Grade +1:** Not available at the Forge.
- **Resolution:** Only the selected regular skill gains the output bonus, usable next round and lost if unused. For ongoing output only its first turn is boosted.

#### Censer of Ash

- **ID:** `censer-of-ash` · Reworked · **Build:** Debuff caster
- **Stats:** MAG S(16,28).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** A paid magic-damage skill against a debuffed enemy gains +15% damage for each distinct harmful-status family, up to +45%.
- **Resolution:** One target/action; snapshot family count before first hit; stronger rank is not a second family.

#### Signal Whistle

- **ID:** `signal-whistle` · Reworked · **Build:** Rally support
- **Stats:** SPD +3.
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** After wearer actually lowers other party members' Fear with an ordinary skill, inspire one of those recipients who has a queued ordinary direct-damaging skill this round: their next direct damaging action gains +30% damage.
- **Resolution:** Retain CD 3 wearer turns and SPD+3. Among living other recipients whose Fear actually fell, first prefer those with an eligible queued damaging action not yet taken; if none exist, allow recipients whose eligible queued action already executed this round, so a slower Acolyte Prayer can still help next-round Rogue. Determine direct-damage eligibility from the selected action's resolved targets/effects, not from a skill definition containing an unused enemy-only damage branch: ally-targeted Purify is not an attack. Exclude items, summon commands and non-damaging resolved actions. Within the preferred group choose highest relevant queued offense, then party order; hybrid effects use their actual offense rule. No eligible recipient or an already-held same-ID inspiration means no CD. The one pending buff is consumed by that recipient's next ordinary HP-damaging action, benefits its whole damage, and expires after the recipient's next2 scheduled turns or combat end; do not spend it on a heal, miss or shield-only action. No stacking/refresh. This keeps Knight Rally's early party buff useful while not assuming Acolyte Prayer receives buff-priority Speed.

#### Threshold Salt Pouch

- **ID:** `threshold-salt-pouch` · Reworked · **Build:** Party defense

- **Grade 0:** +10 defense or +18% of base defense, whichever is greater in magnitude. After a skill cleanses a party member, shield each living party member for 15% of your max HP for 1 turn (2 per room).
- **Grade +1:** Not available at the Forge.

#### Ossuary Lantern

- **ID:** `ossuary-lantern` · New · **Build:** DoT death payoff

- **Grade 0:** +14 magic power or +24% of base magic power, whichever is greater in magnitude. When an enemy dies while suffering any damage-over-time status except Hexed, strike another for 60% of base Magic Power as magic damage (2 per room).
- **Grade +1:** +18 magic power or +30% of base magic power, whichever is greater in magnitude. When an enemy dies while suffering any damage-over-time status except Hexed, strike another for 75% of base Magic Power as magic damage (2 per room).
- **Resolution:** A death from any damage-over-time effect except a Hex qualifies; it is not restricted to Poison or Bleeding.

#### Red Glass Ampoule

- **ID:** `red-glass-ampoule` · New · **Build:** Bleeding execution

- **Grade 0:** Spend 1 Bleeding stack for 40% more direct damage only if it lets the same hit finish the current HP bar (4-turn cooldown).
- **Grade +1:** Spend 2 Bleeding stacks for 55% more direct damage only if it lets the same hit finish the current HP bar (4-turn cooldown).
- **Resolution:** Spend stacks and the cooldown only when the bonus changes a nonlethal hit into a kill or current-bar break, and only when enough stacks are present.

#### Pallbearer's Chain

- **ID:** `pallbearers-chain` · New · **Build:** Protective support
- **Stats:** DEF D(14,24); HP S(35,12).
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** After the wearer survives a complete forced interception and loses HP, heal the wearer for 12% of their own base HP.
- **Resolution:** Complete forced interceptions from skills and Artifacts qualify; partial transfers do not.

- **Specialist scope.** Knight-only native interception; the heal does not supply its own enabling protection.

#### Hourkeeper's Eye

- **ID:** `hourkeepers-eye` · New · **Build:** Slow striker
- **Stats:** ATK S(8,14).
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** After wearer directly damages an enemy that has already begun its turn, impose +25% incoming direct damage on that enemy through next round end.
- **Resolution:** First qualifying target/action; own vulnerability does not stack; terminal status.

#### Surgeon's Ledger

- **ID:** `surgeons-ledger` · New · **Build:** Afflicted healing
- **Stats:** None; mechanism-only.
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** A healing skill targeting an afflicted party member gains +40% healing for that recipient, then removes their oldest harmful status.
- **Resolution:** First qualifying recipient/action; actual HP restored required; cleanse follows heal.

#### Sealed Retort

- **ID:** `sealed-retort` · New · **Build:** Poison caster
- **Stats:** MAG S(12,22); MP S(18,14).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** After wearer actually applies Poison to an enemy through a paid skill, refund 50% of that skill's actual MP cost, capped at 8% M.
- **Resolution:** One refund/action; excludes Artifact/passive/Ability Poison; an unchanged refresh is not a new application; no refund above actual MP paid.

- **Applicability:** Practical package restriction, not a hard one-class trigger: Doctor and Rogue can apply skill Poison, but Rogue receives no MAG bonus. Consider paid direct HP damage against an already Poisoned target to open Mage/Warlock/Jester Poison-team builds; preserve the paid-cost cap.

#### Mirrored Buckle

- **ID:** `mirrored-buckle` · New · **Build:** Shield recycling

- **Grade 0:** +12 defense or +22% of base defense, whichever is greater in magnitude. If you have no shield, after one enemy hit costs HP gain a shield equal to 120% of HP lost, up to 30% of base max HP (when HP is 100% or lower) (1 per room).
- **Grade +1:** Not available at the Forge.
- **Resolution:** Use one successful enemy hit’s actual damage, not aggregate action damage or non-enemy damage. The activation is spent after the shield is created.

#### Famine Cup

- **ID:** `famine-cup` · New · Cursed · **Build:** Mana rationing without potion refills
- **Stats:** MP S(25,26).
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** A paid skill used below 40% max MP costs 40% less MP while this Artifact is ready. Curse: wearer cannot recover MP from any consumable-origin effect, regardless of who uses the item.
- **Resolution:** Retain CD 2 wearer turns for a successful cost reduction, a minimum positive paid cost of 1, and the shared Artifact discount cap. Compare live MP before payment; no effective saving means no CD. The continuous drawback blocks only MP recovery, including instant, party-wide and periodic recovery originating from a consumable used by wearer or an ally. HP recovery and non-MP item effects still function. Ordinary skills, Ability/Artifact recovery, rest and level-up MP restoration retain their normal rules. Do not consume a single-target MP-only potion on this wearer; show the reason in its target UI. An item used for other valid recipients/effects can execute but gives this wearer no MP. Carry consumable origin through periodic statuses so an ally or delayed effect cannot bypass the curse. This now charges a real resource-access price even for a pure damage caster; it does not require a useless support action.

#### Choirmaster's Baton

- **ID:** `choirmasters-baton` · New · **Build:** Periodic summon conducting

- **Grade 0:** +12 magic power or +20% of base magic power, whichever is greater in magnitude. At turn start with an active summon, amplify native summon damage and healing by 25% plus 5% for each additional living summon. Totem buffs gain half that bonus until your next turn starts (3-turn cooldown).
- **Grade +1:** Not available at the Forge.
- **Resolution:** This Artifact has no +1 profile and cannot be tempered. Existing grade-1 saves must remain loadable through migration.

#### Leaden Mantle

- **ID:** `leaden-mantle` · New · Cursed · **Build:** Cursed slow tank
- **Stats:** DEF D(18,32); SPD -3.
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** When wearer is targeted by hostile direct damage while below 40% max HP, reduce that action by 35%; wearer always receives 20% less skill healing.
- **Resolution:** Cursed Speed and healing penalties persist; action-level condition before first damage.

#### Borrowed Breath

- **ID:** `borrowed-breath` · New · Cursed · **Build:** Cursed blood caster
- **Stats:** None; mechanism-only.
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** A paid damaging skill gains +45% direct damage at an additional cost of 3% H HP.
- **Resolution:** Cursed; cost is nonlethal and paid before effects; unusable unless wearer retains 1 HP; no hostile-damage triggers.

#### Sleepless Watch

- **ID:** `sleepless-watch` · New · **Build:** Fear reliability

- **Grade 0:** When Fear would cost you an action, keep it. Fear cannot increase for 1 turn from this trigger; Fear can still decrease (3-turn cooldown).
- **Grade +1:** When Fear would cost you an action, keep it. Fear cannot increase for 2 turns from this trigger; Fear can still decrease (3-turn cooldown).
- **Resolution:** The same prevention activation also protects ultimate actions from the Fear damage penalty. Fear can still fall while increases are frozen.

#### Fused Twin Coins

- **ID:** `fused-twin-coins` · Reworked · **Build:** Coordinated focus

- **Grade 0:** +12 attack or +18% of base attack, whichever is greater in magnitude. +10 defense or +18% of base defense, whichever is greater in magnitude. At room start, link one random other living character. Transfer 50% of a linked ally’s incoming direct damage to you before Defense, once per round; you take it through your own Defense. Death ends the link for that room; damage over time is excluded (no cooldown).
- **Grade +1:** +15 attack or +22.5% of base attack, whichever is greater in magnitude. +12 defense or +22.5% of base defense, whichever is greater in magnitude. At room start, link one random other living character. Transfer 50% of a linked ally’s incoming direct damage to you before Defense, once per round; you take it through your own Defense. Death ends the link for that room; damage over time is excluded (no cooldown).
- **Resolution:** Split each hit of the entire first eligible enemy action in a round before Defense, then use each recipient’s own defenses, resistance and shields. This transfer is not a forced interception and does not activate interception rewards.

#### Covenant of Ashes

- **ID:** `covenant-of-ashes` · New · **Build:** Low Faith
- **Stats:** MAG S(18,26).
- **Trigger type:** Room-limited — 3 activations/room.
- **Mechanic:** A paid skill executed while Faith is below 40 gains +35% direct damage and +35% skill healing.
- **Resolution:** One activation covers whole action; Faith snapshot at execution; no Faith generation. A room activation requires at least one resolved direct-damage or effective skill-healing component to actually receive the bonus. Pure status, summon-only or other zero-eligible-output actions spend no use, even at low Faith.

### Epic — 14 entries

#### Festering Reliquary

- **ID:** `festering-reliquary` · New · Cursed · **Build:** DoT protection, self-affliction and spread

- **Grade 0:** +45 max HP or +20% of base max HP, whichever is greater in magnitude. At the start of your turn, a 60% chance to inflict one of Poisoned, Burning, Acid Burn, Bleeding, Agony, Hexed on yourself for 2 ticks. A successful affliction spreads to all reachable enemies (1-turn cooldown). Take 50% less damage over time.
- **Grade +1:** Not available at the Forge.

#### Crown of Destruction

- **ID:** `crown-of-destruction` · Reworked · **Build:** Area offense

- **Grade 0:** +18 attack or +24% of base attack, whichever is greater in magnitude. After an ultimate, strike all reachable enemies for 70% of your higher base offense as fire damage (4-turn cooldown).
- **Grade +1:** +22 attack or +30% of base attack, whichever is greater in magnitude. After an ultimate, strike all reachable enemies for 87.5% of your higher base offense as fire damage (4-turn cooldown).
- **Resolution:** The fire strike is mitigated by Defense and fire resistance.

#### Immortal Heart

- **ID:** `immortal-heart` · Reworked · **Build:** Last stand

- **Grade 0:** +12 defense or +18% of base defense, whichever is greater in magnitude. +80 max HP or +30% of base max HP, whichever is greater in magnitude. When HP crosses below 40%, gain a shield equal to 25% of base max HP for 3 turns (when HP is 40% or lower) (4-turn cooldown). While shielded, take 25% less direct damage (no cooldown).
- **Grade +1:** +15 defense or +22.5% of base defense, whichever is greater in magnitude. +100 max HP or +37.5% of base max HP, whichever is greater in magnitude. When HP crosses below 40%, gain a shield equal to 30% of base max HP for 3 turns (when HP is 40% or lower) (4-turn cooldown). While shielded, take 29.41% less direct damage (no cooldown).
- **Resolution:** The crossing is checked immediately after damage. Creating the shield starts its cooldown; mitigation applies only while shielded.

#### Reaper's Covenant

- **ID:** `reapers-covenant` · Reworked · **Build:** Execution sustain

- **Grade 0:** +14 attack or +22% of base attack, whichever is greater in magnitude. After directly killing an enemy, recover 12% of base max HP and gain unused healing as a shield up to 10% of base max HP. Excess healing is banked for this room and can strengthen a later kill shield; the bank clears when the room ends (3 per room).
- **Grade +1:** +18 attack or +27.5% of base attack, whichever is greater in magnitude. After directly killing an enemy, recover 15% of base max HP and gain unused healing as a shield up to 12.5% of base max HP. Excess healing is banked for this room and can strengthen a later kill shield; the bank clears when the room ends (3 per room).
- **Resolution:** Bank only excess from this Artifact’s kill heal, clear the bank at room end, and retain the existing kill heal and shield.

#### Eternal Scholar's Tome

- **ID:** `eternal-scholars-tome` · Reworked · **Build:** Party resource transfer

- **Grade 0:** +25 max MP or +20% of base max MP, whichever is greater in magnitude. +16 magic power or +24% of base magic power, whichever is greater in magnitude. Your skill hits against enemies have 80% chance to seal each target’s skills for 1 turn (not bosses); each success restores 2% of each ally’s base max MP and 3% of yours (3-turn cooldown).
- **Grade +1:** +31 max MP or +25% of base max MP, whichever is greater in magnitude. +20 magic power or +30% of base magic power, whichever is greater in magnitude. Your skill hits against enemies have 80% chance to seal each target’s skills for 1 turn (not bosses); each success restores 2.5% of each ally’s base max MP and 3.75% of yours (3-turn cooldown).
- **Resolution:** One action reserves the cooldown while each eligible hit rolls independently. Refund immediately per successful seal; the wearer rate replaces, rather than adds to, the party rate. Ordinary silence does not refund MP.

#### Snapped Ritual Blade

- **ID:** `snapped-ritual-blade` · Reworked · **Build:** Armor-break payoff

- **Grade 0:** +18 attack or +30% of base attack, whichever is greater in magnitude. Mark one random enemy with Marked; choose another when it dies (no cooldown). Deal 40% more direct damage to the enemy marked with Marked; half bonus against bosses and elites (2-turn cooldown).
- **Grade +1:** +23 attack or +37.5% of base attack, whichever is greater in magnitude. Mark one random enemy with Marked; choose another when it dies (no cooldown). Deal 50% more direct damage to the enemy marked with Marked; half bonus against bosses and elites (2-turn cooldown).
- **Resolution:** The mark starts at room entry and moves to another random enemy after the marked enemy dies. Only a paid attack on the mark gains the bonus; halve it against bosses and elites.

#### Stormglass Orb

- **ID:** `stormglass-orb` · Reworked · **Build:** Magic cadence
- **Stats:** MAG S(20,30).
- **Trigger type:** Cooldown — 2 wearer turns.
- **Mechanic:** After wearer executes a paid magic-damage skill and a damaged enemy survives, strike the first such target for 70% G lightning damage.
- **Resolution:** No retarget to an undamaged enemy; terminal strike.

#### Unbroken Seal

- **ID:** `unbroken-seal` · Reworked · **Build:** Fear defense
- **Stats:** DEF D(14,24); HP S(40,16).
- **Trigger type:** Cooldown — 4 wearer turns.
- **Mechanic:** After an ordinary positive in-combat Fear gain, including ambient round pressure or a hostile action, leaves wearer at or above70 Fear, reduce wearer Fear by25 and cancel the next hostile harmful-status application that would land before the end of the next owner turn.
- **Resolution:** Retain CD 4 wearer turns, DEF/HP package and one pending cancellation. Evaluate after the actual ordinary Fear update, then commit relief and the pending seal once. Include applyRoundFear because it is real combat pressure even when wearer is not directly hit. Exclude self-paid Artifact costs, Heavy Guilt's transferred burden and terminal Artifact-origin Fear events, so no relief/transfer loop. Ordinary harmful-status resistance resolves before consuming cancellation; no reversal of a previously lost turn. An existing unconsumed cancellation is not stacked/refreshed; Fear relief can still provide a meaningful bundle benefit. Never assume reducing raw Fear helps Paladin's Fear-immune performance; other classes can avoid Panicked accuracy/damage penalties or Broken turn-loss risk.

#### Loom of Last Breaths

- **ID:** `loom-of-last-breaths` · New · **Build:** Emergency healer
- **Stats:** MAG S(18,26); HP S(45,16).
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** After a skill effectively heals party recipients who began that heal at or below 35% max HP, select the qualifying recipient with the lowest pre-heal HP percentage, heal them an additional 12% of their base HP and grant shield 10% of their base HP.
- **Resolution:** Retain CD 3 wearer turns and stats. Snapshot original recipients' HP percentage immediately before their ordinary healing, then among the living recipients actually healed choose the smallest pre-heal fraction, tie by party order. Select one recipient per ordinary action, not the first slot merely encountered. The bonus heal/shield form one terminal bundle; if neither can provide actual recovery/protection, no CD. Original heal crits/overheal do not change the fixed bonus amounts or the pre-heal rescue priority. This rescues the original most-endangered patient rather than Half a Chalice's different/post-heal-lowest ally.

#### Heart of the Furnace

- **ID:** `heart-of-the-furnace` · New · **Build:** Accumulated hostile injury to fire burst

- **Grade 0:** +18 attack or +28% of base attack, whichever is greater in magnitude. +10 defense or +16% of base defense, whichever is greater in magnitude. Store HP lost to direct attacks as Heat. At 15% of base max HP, spend it to strike all reachable enemies for 65% of base Attack as fire damage. Each hit has 80% chance to apply Burning (3 per room).
- **Grade +1:** +22 attack or +35% of base attack, whichever is greater in magnitude. +12 defense or +20% of base defense, whichever is greater in magnitude. Store HP lost to direct attacks as Heat. At 15% of base max HP, spend it to strike all reachable enemies for 81.25% of base Attack as fire damage. Each hit has 80% chance to apply Burning (3 per room).

#### Dead King's Standard

- **ID:** `dead-kings-standard` · New · **Build:** Protection offense

- **Grade 0:** +16 defense or +26% of base defense, whichever is greater in magnitude. +45 max HP or +16% of base max HP, whichever is greater in magnitude. After you intercept an enemy attack, mark its attacker with Marked; your party deals 20% more direct damage to it through your next turn (1 turn) (3-turn cooldown).
- **Grade +1:** Not available at the Forge.
- **Resolution:** Any complete forced interception from a skill or Artifact qualifies; partial transfers do not. The mark increases direct damage from the whole party, not damage over time.

#### Vessel of the Black Tide

- **ID:** `vessel-of-the-black-tide` · New · **Build:** Mixed DoT

- **Grade 0:** +20 magic power or +28% of base magic power, whichever is greater in magnitude. While equipped, keep yourself Poisoned I and restore it at turn start if cleansed. At turn start while Poisoned, strike for 70% of base Magic Power and apply matching Poison rank (Poisoned / Poisoned II / Poisoned III) for 2 ticks (3-turn cooldown).
- **Grade +1:** +25 magic power or +35% of base magic power, whichever is greater in magnitude. While equipped, keep yourself Poisoned I and restore it at turn start if cleansed. At turn start while Poisoned, strike for 100% of base Magic Power and apply matching Poison rank (Poisoned / Poisoned II / Poisoned III) for 2 ticks (3-turn cooldown).
- **Resolution:** At owner-turn start, restore Poison I if cleansed without downgrading Poison II or III. When poisoned and ready, activate the burst and apply the wearer’s matching Poison rank.

#### Clock Without Hands

- **ID:** `clock-without-hands` · New · **Build:** Cooldown burst

- **Grade 0:** +25 max MP or +20% of base max MP, whichever is greater in magnitude. After a paid ordinary skill, refund 30% of its MP cost. If another ordinary skill is on cooldown, shorten the other cooldowns by up to 2 turns (4-turn cooldown).
- **Grade +1:** Not available at the Forge.
- **Resolution:** The MP refund remains available even when no other regular skill is on cooldown.

#### Crown of the Unburied

- **ID:** `crown-of-the-unburied` · New · **Build:** Summon lifecycle
- **Stats:** MAG S(18,26); MP S(25,20).
- **Trigger type:** Cooldown — 3 wearer turns.
- **Mechanic:** When an owned summon dies from hostile damage or exhausts its actions, strike one legal enemy for 90% P explicitly magic damage and shield wearer for 12% H.
- **Resolution:** Retain CD 3 wearer turns and existing stat package. P is max(base Attack, base Magic Power); explicit magic damage wins regardless of which stat is larger. This supports both Summoner and Ninja's real Shadow Clone lifecycle; Ninja base G=0 must not yield a zero signature strike. No replacement, dismissal or combat-cleanup trigger. Choose a deterministic living targetable enemy; living owner required. The strike and shield are one terminal activation, not an extra summon action or death-burst amplification. Summoner benefits from both MAG and MP stats; Ninja benefits from MP and the P-scaled lifecycle strike, not the MAG stat, so UI should show that partial fit honestly.

## New Artifact flavor text

Descriptions contain flavor only; mechanical text is generated from effect data.

| Artifact | Description |
|---|---|
| Chipped Cleaver | The nick in the blade fits a rib that was never found. |
| Padded Bracer | The padding was replaced often; the blood under it was not. |
| Soot-Stained Lens | A thumb cleared one small circle through the soot. |
| Stitched Purse | Every coin has to pass the stitch where the drawstring broke. |
| Copper Prayer Bead | One bead remains, worn flat between finger and thumb. |
| Split Hourglass | Both halves hold sand; neither has a hole left between them. |
| Linen Wrist Wrap | The clean edge has been folded inward each time. |
| Iron Heel | The cobbler charged twice for the nails and nothing for the shoe. |
| Surgeon's Hook | The handle is polished where a glove should have covered it. |
| Grave Salt Vial | The stopper was sealed before the name was scratched off. |
| Executioner's Whetstone | Only the middle of the stone has ever touched a blade. |
| Oathkeeper's Buckle | The tongue is bent shut around a strap cut from the inside. |
| Cracked Bloodstone | The crack grows darker when pressed against a wound. |
| Hollow Reed | Something inside the reed was removed with a length of wire. |
| Second-Hand Dial | The hand catches on the same scratch each time around. |
| Ashbound Brooch | The pin survived; the cloth behind it did not. |
| Alchemist's Stopcock | The valve turns only if the bottle is held upside down. |
| Mourner's Bell | The clapper is wrapped in a strip of black sleeve. |
| Tethered Needle | A length of thread remains tied to a finger bone. |
| Warden's Key | It opens no lock the keeper was willing to show. |
| Ember Wick | The wax was poured around a wick already burning. |
| Binding Spool | The loose end pulls back when the spool is set down. |
| Ossuary Lantern | A tooth has been fitted where the wick should sit. |
| Red Glass Ampoule | The red in the glass cannot be scratched away. |
| Pallbearer's Chain | The links are worn thin at four evenly spaced places. |
| Hourkeeper's Eye | The pupil points toward whoever has just moved. |
| Surgeon's Ledger | The margin records which hand held the patient still. |
| Sealed Retort | The lid has a handle on the inside. |
| Mirrored Buckle | The reflection shows the back of the buckle. |
| Famine Cup | The inside is clean where a tongue could reach. |
| Choirmaster's Baton | The last beat is marked by a dent in the wood. |
| Leaden Mantle | The shoulders were reinforced after the lining had torn. |
| Borrowed Breath | The mouth of the flask is still wet. |
| Sleepless Watch | The watch has no face, only the groove left by a thumb. |
| Loom of Last Breaths | The shuttle was carved to fit a hand that never opened again. |
| Heart of the Furnace | The casing is cold except along the seam. |
| Dead King's Standard | The pole was repaired where it had been broken over a knee. |
| Vessel of the Black Tide | A dark line marks the highest the liquid has ever risen. |
| Clock Without Hands | The numbers remain; the hands were removed with care. |
| Covenant of Ashes | The signatures survived where the rest of the page burned. |
| Crown of the Unburied | The inner band bears names written one over another. |
| Festering Reliquary | The lid was sealed before the last occupant had stopped moving. |

## Self-affliction source contract

### Festering Reliquary: core DoT protection

While equipped on a living wearer, reduce every incoming status damage-over-time tick by 30%,
regardless of its origin: enemy, self, skill, item, passive, Ability or Artifact. This includes
Poisoned, Burning, Acid Burn, Bleeding, Agony and Hexed and any future valid damaging status tick.
Classify DoT from the damage event's periodic-status origin, not from its poison/fire/bleed type;
a direct poison or fire hit does not qualify. Damage reduction does not remove the DoT, prevent
its application, shorten its duration, reduce stacks or weaken non-damage debuffs on the status.
Survival drain, sacrifice and direct HP costs are not DoT.

Apply the multiplier 0.70 to the damage remaining after ordinary DoT defense/resistance and
other already-applicable mitigation, before shield absorption and HP subtraction; round once
at the shared damage path's final damage rounding stage. Multiple copies on the same wearer
apply this named passive once, retaining 30% rather than 60% or 51% reduction. Other independent
DoT mitigation sources, if present, retain their own behavior and combine multiplicatively at
this stage. The Artifact direct-action damage-reduction cap does not apply to this DoT-only
passive. Store its factor in data, never hardcode the Artifact ID in the damage resolver.

Protection has no activation count, chance roll or cooldown and remains effective when the
curse fails to apply or a turn is lost. It affects only the wearer: copied enemy DoTs retain
their full ordinary damage calculation. It neither qualifies nor blocks the self-application
event that controls spreading, and mitigated ticks cannot trigger another spread.

Festering Reliquary needs a successful-application event, not a generic 'wearer has DoT' or
'on DoT damage' listener. That event carries `originArtifactId`, `originWearerId`, unique
`activationToken`, original status family, rank, stack grant and application success. The one
spread is committed only from the matching self-application in the current activation. Commit
self status, CD/last-roll state and enemy application results in one saved transaction.

A useful refresh/stack addition from this activation can spread; an entirely blocked application
or a family already at the same potency, stack and duration cap that changes nothing cannot.
Do not infer source from a status already present. If a different origin owns an existing stronger
rank, preserve that normal potency attribution; a successful new refresh's application event
still carries this exact activation token without relabelling the older damage source.
Enemy copying applies the newly selected base DoT for 2 ticks, never the wearer's older stronger
rank, extra stacks or remaining duration from another source. Boss duration restrictions can
shorten that requested duration. No second cooldown or room-use limit applies to the copy bundle.

No universal harmful-status cancellation Artifact or legacy Ability prevents the wearer's
Cursed self-application: those defenses are defined for hostile sources. Explicit status immunity
can still block it. The 60% roll uses saved RNG exactly once and random family selection occurs
only after it succeeds; six equal candidate weights give each family a 10% unconditional chance
per scheduled turn before immunity/family rules. New room state begins with a fresh normal CD,
while revisiting the same room restores the used clock/last-roll state.

## Build examples

| Build | Example loadout | Play pattern |
|---|---|---|
| Poison payoff | Venomous Dagger, Censer of Ash, Serpent Ring | Budget finite Poison applications, exploit actual debuff coverage, then transfer Poison after a kill |
| Bleeding execution | Sharp Claw, Surgeon's Hook, Red Glass Ampoule | Establish Bleeding, extend it, decide when to consume stacks instead of keeping ticks |
| Protector | Warden's Key, Guardian's Unburnt Ember, Dead King's Standard | Time interception mitigation and party-offense cooldowns; reserve finite self-recovery for dangerous hits |
| Resource management | Ring of Focus, Small Mana Gem, Arcane Core | Reserve finite basic-attack recovery, pay less net MP for skills, and recover a larger share when a paid attack secures a kill |
| Afflicted healer | Surgeon's Ledger, Vigil Cloth, Tethered Needle | Time the stronger cooldown cleanse while budgeting room-limited composure and shields |
| Shield recycler | Heart of Stone, Mirrored Buckle, Armor of Wholeness | Separate pre-hit absorption, broken-shield recycling and protection for remaining healthy |
| Summon commander | Binding Spool, Choirmaster's Baton, Crown of the Unburied | Protect an injured summon, periodically amplify the listed summon damage/direct-healing output and half-rate totem buffs, and respond to its lifecycle without blanket Artifact inheritance |

These are examples, not sets or added bonuses. Interception and summon gear require real skills
that provide those mechanics. Tags communicate suitability and never hardcode class IDs.

## Distribution and progression

Keep the existing rarity curves, event reward quantities and special event grants. Roll rarity
first and then a valid identity inside that rarity, so adding entries does not itself change
rarity odds. Existing cursed flags and force-equip rules still apply when a cursed identity
is selected; do not present it as freely discardable. The new cursed entries join the same
eligible pools as existing cursed entries under the current source rules.

Preserve Waystone Shard's `restrictedDropSources` and `escapesLeaveAmbush` exactly. Preserve
named event rewards, artifact-sacrifice eligibility, cursed removal rules, scripted founder
checks and journal/lore references. Do not silently substitute newly added rewards into named
story grants. Narrative descriptions of old items remain intact; only their mechanics change.

A larger identity pool does reduce the frequency of any particular identity, including a
restricted identity inside an expanded eligible rarity pool. Measure that dilution, especially
for the conditional escape ending, before release. Any proposed change to a story item's
identity odds must be documented separately rather than hidden in the combat rebalance.

There is no increase in personal slots or reward volume. Scaling should let an early Common
remain serviceable while a higher-rarity mechanic competes for the same slot. Do not make a
Rare obsolete solely because a deeper floor multiplies every enemy stat.

## UI and data contract

Show the type directly, in English, alongside resolved stat gains and a generated rule description:

> **Venomous Dagger (Relic) — Rare**
> Attack +16
> After your action first damages an enemy's HP, apply Poison I for 2 ticks to that enemy.
> Activations left this room: 2/3. Status resistance applies.

> **Quickcharge Rune — Rare**
> After your paid skill successfully applies a harmful status, reduce that skill's active cooldown by 1.
> Cooldown: 1 wearer turn remaining. Cooldown duration: 2 wearer turns.

A detail view shows current usage/readiness; equip/replace compares actual resolved stat deltas,
including aggregate caps. Log actual results with the source name. No extra activation buttons,
acknowledgement screens or manual target selection. Keep generated key hints, pagination and
minimum-terminal layout. Lore remains separate from mechanical text.

Model the timing as an exclusive union, rather than optional fields that can overlap:

```ts
type ArtifactLimiter =
  | { mode: "roomUses"; maxUses: 1 | 2 | 3; oncePerRound?: true }
  | { mode: "ownerTurnCooldown"; turns: 1 | 2 | 3 | 4 };
```

Illustrative rule for Venomous Dagger:

```json
{
  "key": "venom",
  "trigger": "afterOwnerAction",
  "sourceFilter": "directSkill",
  "conditions": [{ "kind": "removedEnemyHp" }],
  "target": "firstSurvivingHpDamagedEnemy",
  "limiter": { "mode": "roomUses", "maxUses": 3 },
  "actions": [
    { "kind": "applyStatus", "statusEffectId": "poisoned", "remainingTicks": 2 }
  ]
}
```

A cooldown rule uses `limiter: {mode: "ownerTurnCooldown", turns: 2}` instead. The optional
`oncePerRound` gate is used by Guardian's Unburnt Ember and Oathkeeper's Buckle to pace their room uses; it never
replenishes those uses. There is no `perCombat` lifetime counter or extra replenishment mode. One activation
may contain a bundle of consequences, but the bundle shares one limiter and commits once.
Permanent stats, continuous damage/mitigation/cap-allowance passives and drawbacks live outside the triggered rule.

Use typed triggers, predicates and operations, not embedded scripts or content-ID branches.
All values, thresholds, timing limits and aggregate caps belong in data. Validate exact limiter
exclusivity and ranges, known status families, valid targets, buff expiry and supported source
combinations. Add stable semantic role tags for catalog review, not for engine dispatch.

Freeze the current shared Artifact/Ability effect types into a legacy-compatible path before
introducing the new Artifact rules. Ability data, aggregation, RNG order, unlocks and trigger
semantics retain their current behavior without Artifact gear. Mixed-source tests must prove
new caps apply only to their Artifact contribution. Ordinary class skills stay unchanged.

## Persistence and migration

Persist a floor-instance/room usage ledger, wearer scheduled-turn clock, each rule's room uses
or ready-at clock, pending buffs and source-attributed shields/statuses. Save after committed
mutations, not after animation playback. Restoring a pending log does not execute it again.
An enemy phase, boss bar or second combat in a room never constructs a fresh timing ledger.

Duplicate copies share rules by wearer and Artifact ID. Removing or replacing an item removes
its active pending buffs and its shield contribution, without erasing spent usage or another
source's protection. If it later returns in that room, restore its used count/readiness. Moving
between visited rooms stores and restores each room's record independently. Normal in-combat
gear swapping remains unavailable.

Keep existing IDs, names, scripted grants, source restrictions, escape-condition flags
and curses. Recompute new stat packages on migration and clamp current HP/MP without granting
recovery. The package already declares version 1.3.0; choose an actual newer migration boundary
if saves already carrying that version exist.

For a legacy save loaded during a room, initialize room-limited rules as spent for that room
and cooldown rules at CD 4 from the loaded clock. After those four scheduled owner turns,
normal per-item cooldown behavior begins. Fresh rooms use normal ready state. This one-room
compatibility policy prevents granting fresh finite rewards during migration; describe it in
release notes. Newly saved states restore exact usage and cooldowns without this adaptation.

## Implementation areas

| Area | Required changes |
|---|---|
| Catalog and balance JSON | New stat packages, all triggered definitions, exclusive limiter, caps, descriptive tags |
| Types and loaders | Preserve legacy Ability shape; validate new schema; generate stat/trigger descriptions |
| Engine events | Action IDs, actual HP changes, paid execution, interpolation-free typed conditions, owner-turn clock |
| Damage and status resolution | Shielding, terminal origin, per-action modifiers, ordinary status family/stack rules |
| Game room lifecycle and saves | Stable room ledger, no round/combat reset, migrations and exact reload behavior |
| UI and game editor | Remaining room uses, owner-turn CD, replacement comparisons, rule editing and accurate logs |
| Docs sync | Generate the implemented catalog and numeric rules from the final JSON |

## Validation and design acceptance

This is a design proposal, not implemented gameplay or a measured balance result.

| Check | Required evidence |
|---|---|
| Catalog | Exactly 101 unique IDs; all 59 existing names/IDs retained with explicit tier changes below; 42 additions; rarity totals 18/36/33/14; 8 curses |
| Timing schema | Every triggered benefit has exactly one limiter; room values 1-3 and cooldown values 1-4; Guardian's and Oathkeeper's once-per-round timing gates never reset room uses; no combat lifetime counters |
| Room semantics | New rounds, second fights, boss phases, reload and re-entry into the same room do not replenish room uses |
| CD semantics | CD 1 through CD 4 at and between wearer turns; advance on stun/Fear-lost turns, never on another unit's turn or a proc |
| Activation transaction | Miss, immunity, resistance, full resources, invalidated target, cancelled action, insufficient MP/HP and pending buffs |
| Source isolation | AoE, multihit, DoT, summons, counters, items and Artifact-terminal effects cannot multiply or recurse ordinary triggers |
| Traveler's Ration | Satiety 49/50/51 before room drain; exclusive heal/reduction; multiple copies across party; noncombat completion; full HP; reload/re-entry; 10→8 and 5→4 drain |
| Festering Reliquary | Always-on 30% DoT protection from every origin including self; duplicate protection only once; pre-shield/final-rounding order; full enemy-copy damage; direct poison/fire hits excluded; 60% success/failure, six-family selection, 2-tick durations, one roll/owner turn, lost turns, blocked self-application, guaranteed enemy chance with immunity checks, unrelated DoT sources, useful refresh, stack cap, lethal ticks and save/load |
| Save migration | Legacy mid-room load, current save with used room budget, pending buff, ready CD and second combat all resume correctly |
| Stat scaling | Every class at early, middle and late levels; zero base offense; cursed max-HP floor; Defense/Speed/cost caps |
| Distinctness | For every same-tier pair, document the changed tactical decision; reject pairs differing only by numbers or limiter |
| Worn Wooden Shield | All classes without interception or another Artifact; physical/magic single-target hit; 6%H block / 40% cap; D100 with existing25 prevention allows15 additional; one hit/action; misses/immunity/zero/cap no CD; apply before shield absorption; AoE/DoT excluded |
| Half a Chalice | Single-target 35% effective noncritical baseline; team heal uses 35% of average across targeted living members including full-HP zeros; extra team-heal target may have been originally healed; exclude wearer from extra selection; critical/overheal, multi-effect aggregation, ties, once/action and no recursion/wasted use |
| Guardian's Unburnt Ember | Ally HP below/exactly/above 50%; guaranteed eligible interception; 1/round and 3/room across fights; post-action heal 1% base max HP + 50% actual redirected HP loss; mitigation/shields/multihit/miss/lethal cases; ordinary interception deduplication and save/load |
| Runner's Ankle Cord | Lower/equal/higher enemy SPD before lethal hit; direct-kill source filtering; CD 2; one stack/action; two additive stacks (+40% base Attack, +2 SPD); cap/no refresh; next-round turn order; combat-end clearing and save/load |
| Surgeon's Hook | Global cap 5; equipped wearer can add sixth through own sources; proc CD 3 and optional fifth-to-sixth application; duplicates never grant seventh; other sources/refresh/removal preserve existing sixth; resistance and no-op cases |
| Grave Salt Vial | No Poison gate; exact allowlist; protected instance overrides allowed ID; ordinary versus phase/charge/shell/enrage buffs on Elite/Boss; actual removal required |
| Executioner's Whetstone | Killing skill only; active cooldown 0 versus positive; basics/no-CD ignored; no fallback; ultimate cooldown reduction never restores limited uses |
| Oathkeeper's Buckle | Highest/tied aggro before hit; another ally below/exactly 50%; actual HP loss; shield 15% wearer current HP after action; 1/round, 3/room |
| Cracked Bloodstone | min(50% current MP, 15% current max MP); 2 shield HP/MP; own grant ceiling 50% current max HP; ordinary grants keep 30% H; rounding, reservations and capacity prevent wasted MP |
| Second-Hand Dial | Baseline +15% remains during CD; no SPD; conditional CD 3 produces +25/+30/+40%; baseline-only/missed hits never spend CD; multi-target ready snapshot |
| Bloodthirsty Blade | Full promised 10% H after existing recovery; no blocked/partial heal charge; 2-tick Sharp Claw alone ineligible next turn versus ordinary 3-tick setup/team timing; at least 2 remaining Bleeding ticks; spend one whole-family tick, not a stack; duration+heal atomic; no recursive healing |
| Phantom Step | Ordinary miss/dodge spends no CD; otherwise guaranteed one evadable single-target hit; later hits/independent debuffs/AoE unchanged; one return token; no ordinary-dodge double proc |
| Famine Cup | Low-MP discount CD 2; no consumable MP from self, ally, party item or item-origin periodic status; other item effects valid; skills/gear/rest restoration unaffected |
| Resonant Tuning Fork | Legal area spell marks once; no same-root consumption; one-caster viability; magic-only full-action reservation/consumption; Censer snapshot, immunity, misses, death and expiry |
| Choirmaster's Baton | Owner-start ready check with summon; CD3, window[T,T+1), next ready T+3; no-summon no CD; faster-unit ordering; N1/2/3 gives25/30/35% damage/heal and12.5/15/17.5% totem buff; aura reverts at expiry; no next-action carryover; native explosion only inside window; excluded DoT/HoT/probabilities; duplicates/save/re-equip do not reset CD |
| Warrior's Necklace | Hostile HP loss and survival; finite response buff; no ally-heal dependency; no DoT/self-cost arm; expire or consume once, including multi-hit |
| Ashbound Brooch | Both physical tank with G=0 and caster tank get P-based fire without the scaling stat overwriting declared damage type; affliction requirement; no extra Burning or proc chain |
| Revised tier assignments | 18/36/33/14 counts, explicit ten-ID tier table, story identity grants preserved and eight curses across 4 Rare/3 Unique/1 Epic |
| Condition quality | No generic basic-to-skill/support-to-reward rotation; four explicit basic specialties only; buffs, healing, cleanse and Fear relief require actual state changes |
| MP accounting | Actual paid-cost attribution; combined refund/transfer at most 80% of action cost; no free or unchanged-state action feeds a spend-based refund |
| Narrative | Restricted Waystone sources and escape check; named rewards, forced equip and cursed removal still work |
| UI | Clear room/turn wording; counters and cooldowns agree with state; minimum terminal and key-hint grammar preserved |

For future gameplay implementation, run full tests, typecheck, docs sync and seeded UI simulations.
For the document-only revision, check catalog structure, timing ranges, stale wording and links.

The current guard curve has no Artifact loadouts and no floor attrition, so add paired scenarios:
no gear, one item, unrelated three-slot gear, intended synergy, and adversarial combinations with
legacy Abilities. Use the same seeds/team/level/policy; measure damage, survival, effective healing,
MP spent, triggered/blocked/wasted activations, room-budget exhaustion and time waiting on CD.
Include ordinary fights, guards, long stalled fights and multi-room routes. Use policies that
understand the offered mechanics and report which policy ran.

Room-limited effects should offer a larger burst per use than equally accessible short-CD
recovery. CD 1 is frequent and should have a modest payout; CD 4 can have a larger impact or
stronger condition. A longer CD alone does not establish a new item identity. Repeated recovery
on CD is intended; reject a loadout if stalling trivializes enemy and Fear pressure without a
meaningful cost. Tune within the two limiter types rather than introducing a hidden third cap.

Review Common/Rare/Unique/Epic around levels 8/23/38/60, plus early flat-bonus spikes and late
retention. Compare primary contributions, not a single fictional power score. Flag universally
dominant builds and investigate synergies exceeding twice comparable unrelated gear. Also
measure dilution of specific narrative-item odds after expanding the per-rarity identity pool.

Implementation order: isolate Abilities and add persisted room timing; implement and verify a
representative set; port all old items and add the new identities; update editor/UI/docs; then
measure and tune the complete catalog. Enemy stat rebalancing is a separate measured decision.

<!-- docs:intent-end -->
