# §6. Level system & damage balance

*(section 6 of `00-index.md` — every reference to "section 6.X"/"§6.X" in this file points internally, within the same file)*

**Source of truth for every number below**: `data/level-growth.json` (growth tiers, EXP tiers, elite/boss multipliers, `expRewardDepthRate`, `bossFloorInterval`), loaded via `src/data/levelGrowth.ts`. The character level cap is `maxLevel` in that same JSON, exposed as `MAX_LEVEL`. This document describes the formulas — not the current tuning values, which change independently of this doc.

### 6.1 Growth formula

The system uses **tapered growth across multiple tiers** (`data/level-growth.json` field `tiers[]`), not a flat linear formula per level.

### 6.2 Damage formula

Shape resolver: `damage = amount + mitigatedOffense(offense, defense)` (full mitigation formula in `docs/technical-decisions.md` §3), combined with the tapered tier growth (§6.3) and character/monster symmetry (§6.6).

### 6.3 Tier growth table

**Shared by both characters and monsters**: characters use the `level` variable, further multiplied by `growthWeights` per class (§6.8); monsters use `floorDepth` in place of `level` — the curve itself (`growthBonusForDepth`) applies no per-stat weighting, but the bonus is then multiplied by the archetype's growth weights in `spawnMonster()`, analogous in spirit but not in mechanism to `growthWeights` (§6.6, `02-monster.md` "Monster type").

Each tier in `data/level-growth.json` → `tiers[]` declares its own upper `maxLevel` bound and a per-level growth rate for `attack`/`defense`/`maxHp`/`maxMp`/`magicPower` — later tiers taper off (each is never a faster rate than the one before it). `magicPower` uses the exact same rate as `attack` on this same tier table.

**Formula**: `bonus(stat, level) = floor(Σ rate(stat, tier(l)) for l running from 2 to level)` — accumulating the rate of the tier containing the level being "reached", rounded down. `tier(l)` = the tier whose `maxLevel` first covers level `l` (`tierFor()`, `src/data/levelGrowth.ts`).

Final value: `stat(level) = base<stat> + bonus(stat, level)`. `base<stat>` comes from the stat table in `01-class-skill.md` section 1 (`data/classes.json`).

EXP cost to level up is a separate table from the tier-growth table above — a finer bucket, placed in `expTiers[]` in the same file, see §6.9.

### 6.4 Milestone bonus (additive, applies the same to every class before weighting)

**Shared by both characters and monsters, weighted the same way**: characters multiply this curve by `growthWeights` per class (§6.8); monsters multiply it by the archetype's growth weights (§6.6) — in both cases the weighting scales only the growth curve itself, never the flat `base`/class-base stat, which is added back in afterward unscaled.

This is exactly the cumulative-sum curve from §6.3, sampled at any level — **not a separately maintained table**. The real bonus per class = `round(growthBonus(stat, level) × growthWeights[class][stat])` (§6.8, `classGrowthBonus`). Monster stats (§6.6) use the same shape — `round(growthBonusForDepth(stat, floorDepth) × archetype's weight)` (`monsterGrowthBonus`, `src/data/levelGrowth.ts`) — before `baseX` is added back in. Read current values by calling `growthBonus(stat, level)` (`src/data/levelGrowth.ts`) rather than a hand-copied table, since it drifts the moment `tiers[]` is retuned.

### 6.5 Elite/boss multipliers are split per-stat, not applied uniformly

Elite/boss multipliers are split per individual stat, skewed toward HP — see `data/level-growth.json` fields `eliteMultiplier`/`bossMultiplier`, and §6.11 for how the 2 tiers compare.

### 6.6 Monsters share the same formula (using `floorDepth` instead of `level`)

Monsters have no separate `level` concept — monster stats scale with `floorDepth` using the exact same tier table as §6.3 (`growthBonusForDepth`, `src/data/levelGrowth.ts`), preserving character/monster symmetry: both sides grow at the same rate, so the deeper the floor, the stronger the monster, proportionally.

On top of this, every archetype has a fixed `monsterType` (see `02-monster.md` for the full list) whose per-stat weight (`data/growth-weights.json` → `monsterGrowthWeights`, loaded as `MONSTER_TYPE_MULTIPLIER`) splits what the archetype's speed and accuracy leave of `monsterGrowthTotal`. The result scales **only the depth-growth curve** in `spawnMonster()` — mirroring how a class's `growthWeights` scale only `growthBonus`, never `baseX`/class-base stats (§6.4). `eliteMultiplier`/`bossMultiplier` (§6.5) and the depth-buff/race statBuff, by contrast, scale the *whole* `base + weighted growth` total, and stack with each other and with the growth weights. This reshapes an archetype's stat *spread* without changing its base-stat Balance Points (`02-monster.md` "Monster type" / "Monster Balance Points"). Full details: `02-monster.md`.

### 6.7 Balance verification (time-to-kill, TTK)

**Method**: simulate a party walking one path per floor continuously from floor 1 to a target floor (using the real `createFloor(rng, depth)` for each floor, starting at the entry room and moving to a random connected room until the boss/guard room, accumulating the `expReward` of every monster in the visited rooms into `partyExp`, then looking up `levelForTotalExp` to get the level at each floor milestone), repeated across multiple different seeds and averaged. Rooms on the lanes the walk doesn't take never count, and routes differ in length, so the walk samples short and long routes alike (`generateFloorLayout`, `technical-decisions.md` §1). The game editor's level-by-depth panel (`simulateLevelByDepth`, `tools/game-editor/calc.ts`) runs this simulation.

This document intentionally does **not** hand-maintain the resulting character-level-by-floor-depth table, hits-to-kill tables, or damage-taken tables — they're a direct function of `data/classes.json`/`data/monsters.json`/`data/level-growth.json` and go stale the moment any of those are retuned. To (re-)verify balance, run the simulation described above (a script, or an addition to `test/`) against the current data rather than trusting a number written in this doc.

**Known limitations** (independent of the current numbers):
- Any such simulation uses average values (number of combat rooms, monsters per room, random archetype among the regular combat archetypes) — it does not account for variance between specific seeds.
- Guard-room archetypes other than the one used as a reference in a given simulation run don't automatically get their own table — their numbers vary proportionally to each archetype's different `baseAttack`/`baseHp`/`baseDefense` (`02-monster.md` section 2).
- Skill-unlock milestones (`unlockLevel` per skill, `01-class-skill.md` section 1) are spread across the level range rather than being front-loaded into the first few levels — check `data/classes.json` for the current spacing. The 1 passive skill per class (§1.5) is the exception: its 5/20/35 rank schedule is fixed and identical across every class, not spread per-skill like the active-skill table.

### 6.8 Class-dependent growth (`growthWeights`)

Each class additionally has growth weights `{ attack, defense, maxHp, maxMp, magicPower, speed, accuracy }` in `data/growth-weights.json` (`classGrowthWeights`). The first five are a separate multiplier per stat, applied on top of the **same `growthBonus()` curve** from §6.3:

```
classGrowthBonus(stat, level, weights) = round(growthBonus(stat, level) × weights[stat])
```

`magicPower` is a separate offensive stat for skills flagged `isMagic` (Mage's fire/lightning/ice, Acolyte's holy heal/purge — see `01-class-skill.md` §1.1) — the resolver uses `magicPower` instead of `attack` for exactly those skills; `attack` keeps its usual role for all physical skills. The basic attacks of Mage, Acolyte, Plague Doctor, Summoner and Warlock are flagged `isMagic` and use `magicPower` (`data/classes.json`). `speed` and `accuracy` do not grow, so their weights add nothing on a level-up. They take up part of the class's total: each is the class's base value divided by the rate Balance Points use for that stat (`speedRate`, `accuracyRate`, `01-class-skill.md` §1.1), rounded to a twentieth. What is left of the total is split among the five growing stats in the proportions that give the class its shape. Without this, a fast or accurate class would pay for its edge only in level-1 stats, a price that fades as every other stat grows while the edge stays.

Every class has the same total over all seven weights (`test/classes.test.ts` checks it). Changing a class's `baseSpeed` or `baseAccuracy` does not move its weights: work out the share again and take the difference from the growing stats, or give it back to them. The game editor shows the total next to the seven fields.

`growthWeights` applies only to characters (`party.ts`); monsters follow the same rule with a total of their own, worked out from the archetype instead of written per archetype (§6.6).

### 6.9 Decoupling character level from dungeon-floor level — the EXP system

Character level and dungeon floor depth are **2 independent progression axes**, with no 1-1 coupling:

| Axis | Grows when | Grows via | Cap |
|---|---|---|---|
| **Character level** (`Character.level`, shared across the whole party — no per-member XP tracking) | Killing any monster (any monster at all, including bosses) | Accumulated EXP (`GameState.partyExp`), looked up against `expTiers[]` — formula below | `MAX_LEVEL` (`src/data/levelGrowth.ts`) |
| **Dungeon floor level** (`Floor.depth`) | Defeating the guardian monster of the floor's final room (Elite or Boss — see §6.11) | `depth` increases by 1 once that room is cleared, generating a new floor | Unlimited — see §6.10 |

`grantVictoryRewards` (`src/engine/victoryRewards.ts`) calls `applyPartyExp(state, expGained)` (`src/engine/party.ts`) the moment a battle is won, adding EXP and leveling up the whole party at once if the threshold is met; `Game.clearFinishedCombat()` calls `advanceToNextFloor()` when the just-won room was the guard-room (`type === "boss"`), generating the next floor via `createFloor(ctx.rng, nextDepth)`.

Monsters scale with `floorDepth` (§6.6); characters scale with the player's actual combat progress, not with how many floors they've passed through.

**Monster EXP formula (added to `partyExp` on kill)**: a **simple linear** formula:

```
expReward(archetype, floorDepth) = archetype.expReward + floor(floorDepth × expRewardDepthRate)
```

`archetype.expReward` lives per-archetype in `data/monsters.json`; `expRewardDepthRate` is a standalone field in `data/level-growth.json`, alongside `eliteMultiplier`/`bossMultiplier`. The guardian monster of a floor's final room multiplies EXP by a different factor depending on type (§6.11) — Elite (most floors) multiplies by `eliteMultiplier.exp`, a real Boss (found every `bossFloorInterval` floors) multiplies by `bossMultiplier.exp` — both fields in `data/level-growth.json`.

**Character level-up thresholds — `expTiers[]`**, a separate table from the stat table, bucketed in fixed-size level ranges (`data/level-growth.json` field `expTiers[]`, each entry declaring its own `maxLevel` and `expCost`).

`expCostForLevel(level)` = the cumulative sum of the `expCost` of the bucket containing each level, from level 2 up to the level in question (the exact same cumulative-sum formula as `growthBonus` in §6.3, but reading from `expTiers[]` through a separate `expTierFor()` function, not sharing the stat table's `tierFor()` — `src/data/levelGrowth.ts`) — clamped at `MAX_LEVEL` (characters still have a cap, unlike monsters/floors).

**Leveling up**: whenever `partyExp` exceeds the `expCostForLevel(nextLevel)` threshold, the whole party levels up together (sharing a single level) — `hp`/`mp` fully restore, skills unlock if `unlockLevel` matches, keeping the "leveling up = full recovery" rule from `05-character-stats.md` section 5.

**Passive skill unlock schedule** (`01-class-skill.md` §1.5): every class's single passive skill has 4 ranks (0 to III) that open at a fixed **1 / 5 / 20 / 35**, the same for all 15 classes — a separate, uniform schedule from each class's own per-skill `unlockLevel` spacing above. Unlike an active skill, a passive's current rank is read directly off `Character.level` whenever it's needed (`getUnlockedPassiveRank`, `src/data/classes.ts`) rather than being unlocked once and cached — there's no `unlockedSkillIds`-style bookkeeping for it, since it's derived, not "learned."

The number of monsters killable per floor is fixed by the generated layout (`technical-decisions.md` §1) — there's no mechanism to farm extra kills within a single floor. Which route the player takes sets how many of those kills they meet: routes differ in length and in how many fights, event rooms (`08-events.md` §8) and rests they hold, so a route heavy in events trades EXP for Item/Artifact rewards and a long, fight-heavy one does the reverse.

### 6.10 Infinite dungeon-floor level — monsters/bosses have no scaling ceiling

The monster-scaling formula in §6.6 does not apply a level-cap clamp to `floorDepth` (§6.9).

`growthBonusForDepth(stat, floorDepth)` — uses the same cumulative-sum-by-tier formula as `growthBonus`, but drops the ceiling clamp (keeping only the floor clamp at level 1), relying on `tierFor()` falling back to the last tier when no tier matches. Once `floorDepth` exceeds the last tier's `maxLevel`, monsters keep growing their stats at that last tier's rate.

**Consequence**: character level caps at `MAX_LEVEL` (§6.9); floor level is unlimited. Once the party hits max level, character power plateaus while monsters/bosses keep getting stronger indefinitely. Damage over time is what keeps pace: a DoT tick grows with the monster's max HP and skips its defense, so on deep floors the classes that keep a DoT up carry the party, and the Rogue is its main damage source by design (`01-class-skill.md` §1.3.3, §1.6). Nothing sets `gameOver` to `"victory"` — defeating a boss always leads on through `advanceToNextFloor()`. The one stop is the ending checkpoint at depth `endings.checkpointFloorDepth` (100) (`10-event-narrative.md` Part F.1): there `advanceToNextFloor()` offers the ending choice instead, and Stay, Let Go or Leave end the run.

### 6.11 Elite vs real Boss — Boss is stronger, demands more tactics

The final room of each floor (tagged `boss` in the pattern) splits into 2 monster tiers:
- **Elite**: the default, appearing on most floors — multiplier: `data/level-growth.json` field `eliteMultiplier` (`maxHp`/`attack`/`defense`/`exp`).
- **Real Boss**: appears every `bossFloorInterval` floors (`floorDepth % bossFloorInterval === 0`, both from `data/level-growth.json`), **replacing** the Elite for that floor (mutually exclusive — no floor has both). Uses its own multiplier, `bossMultiplier`, clearly stronger than Elite across all 3 axes.

DoT (Poisoned/Burning — `effect.amount` fixed, not reduced by defense, `src/engine/resolver.ts`) can't be dodged via high defense. **Stunned** (`data/status-effects.json`, from Lightning Bolt/Lightning Storm) completely skips 1 of the Boss's turns, independent of defense.

Three rules hold for every real Boss and no other tier:
- **Mounting fury.** At the end of every `combat.bossRage.everyRounds` (5)-th round a living boss gains a stack of the status `combat.bossRage.statusEffectId` names (Mounting Fury). Each stack raises attack by the same share of the boss's attack without its other statuses, so stacks add up and do not compound. The status caps the stacks, nothing clears it, and it lasts until the fight ends, through a new HP bar included. It is the price of a long fight: with stacks up, an ordinary skill may fell a full-HP character.
- **Stun resistance.** A status that costs the bearer its turn (`stuns`) is thrown off with the chance `combat.stunResistPercentByTier` gives the target's tier, `combat.stunResistPercentByTier.boss` (50)% for a boss. The roll is made once the status has already passed its own chance. The stun of the Ancient Golem's own breaking shell is not resisted, and other debuffs are untouched.
- **HP per boss.** `bossHp` on an archetype scales its max HP at boss tier only: `percent`, plus `percentPerTenFloors` points for every ten floors past `minFloor` (below 0 it shrinks), up to the final boss's floor. It is the lever that puts bosses with very different kits at the same difficulty.

See §6.12 for Elite/Boss's own skillset. As with §6.7, a TTK comparison between Elite and Boss on the same floor is something to (re-)run against current data rather than read off a static table here.

### 6.12 Elite/Boss kits — one kit per guard-room archetype

Elite and real Boss monsters (not regular monsters, including a guard-room archetype when it spawns in an ordinary combat room) fight with a **kit** declared in data: a handful of skills in `data/monster-skills.json`, listed in the archetype's `skillIds`, with per-tier weights in `data/monsters.json` (`actionWeights.elite` / `actionWeights.boss`). Every guard-room archetype — Skeleton Guard, the nine guard-only archetypes and The Founder (the final boss, shown in game as "What's Left of Him") — has its own kit built around what its `description` says it does; there is no shared strike/cleave/debuff/finisher template any more. Monsters do not go through `queueAction`/MP/cooldowns like the player (they are always "free"), but they roll to hit as the party does (`04-fear-combat.md` §4.4); a kit is resolved on the monster's own turn by `runMonsterTurn` (`src/engine/monsterAI.ts`).

Design rules the data keeps (the kit data test under `test/` enforces them):

- **One signature, and every main skill serves it.** An archetype differs from the others in what it does, not only in which status its hit applies: one skill sets the signature up (a mark, a web, a warband, a wound) and the others pay it off.
- **The elite tier is a reduced subset of its own boss kit.** Meeting the elite teaches the party how the monster fights; the boss adds its signature — a telegraph, one or more phases, extra skills. Every skill named at elite tier is also named at boss tier, and no telegraph or phase is reachable at elite tier.
- **No status effect or damage mechanic appears in more than two archetypes' kits, counted by mechanism rather than by final result.** The same status delivered a different way is a different mechanism: a single-target rider, a roll made separately for every party member, and an effect that only forms on a target already carrying another status are three different ways to stun, and each counts on its own. Monster summoning is the one deliberate exception (three archetypes use it, each differently). Turn structure — telegraphs, phases, cooldowns, AI rules — and target shape (`targetCount`) are the frame the kits are built in and do not count.
- **Two bosses in the same difficulty band never share a meter length** (`bossTelegraph.meterLength`), and two archetypes (Orc Chieftain, Void Amalgamation) have no telegraph at all. A telegraph is never in an action-weight table; the meter is the only way it is used.
- **Telegraphs hit harder than every other skill, and every other damaging skill stays under a lower cap.** A telegraph's damage effect scales at a higher share of the boss's attack than any other skill, and a boss with low attack makes up for it with a larger flat amount and an attached status. Tuning goes through the flat amount and the status first, the percentage second. `test/elite-boss-balance.test.ts` pins both ranges. Elites take the lower cap too, since every elite skill is also a boss skill.
- **Everything is data.** The engine names no archetype and no skill; a new kit is an edit to `data/*.json`.

#### The kits

| Archetype | How it fights |
|---|---|
| Skeleton Guard | Punishes whoever strikes it. Hold the Line and, boss only, Riposte Stance single out anyone who lands a blow on it, and Riposte turns part of that blow back. It aims for the singled out, who take more damage from it; Shield Bash hits them a second time, and the telegraphed Overhead Cut comes down on one of them. |
| Giant Spider | Webs the room, then feeds. Web Barrage does little damage and can web everyone. Predator's Instinct adds one hit to Venom Bite and Feed against a target already webbed, slowed, stunned, silenced, provoked or confused when the attack begins; poison alone does not trigger it. The boss only uses Feed while someone is webbed, telegraphs Cocoon to immobilize a webbed target, and retreats into the rafters briefly when wounded. |
| Dragon | Everything turns on who is burning: claws that rake a burning target once more, a cooling-down breath that burns everyone (more likely when several are low), a brand that prefers a burning target, and — boss — a telegraphed inferno. The Dragon climbs out of reach the turn before the breath and stays untargetable through it; whoever is already burning loses fire resistance before it lands. Its second phase empowers it. |
| Zombie Knight | Works through its guard positions, with basic attacks between them: Guard Position first, then Diseased Blade, which enfeebles, then — boss — Grave Cleaver on the enfeebled target, with a second hit. Cooldowns keep the order and an enfeebled target makes the Cleaver the likeliest next move, so the party can read what is coming. Wounded, it turns to Undying. Undying mends wounds over several rounds and comes back after a long cooldown. |
| Dark Knight | A duel. Salute challenges a target (aggro up, fear up) and puts the knight in a Duel: anyone not challenged deals it far less direct damage while someone alive is challenged. Measured Cut strikes the challenged twice, Parry Stance closes the guard to almost everything from the others, and neither the cuts nor the telegraph, aimed at the challenged, can be intercepted. Its second phase challenges two at once. |
| Orc Chieftain | Only as strong as its warband, no telegraph. It calls two Goblins; while at least one stands, Skullsplitter grows with each and Rout reaches one more target for each, both after the warband has struck first, and War Cry emboldens them all. Kill the Goblins and it has only its basic attack and another call. Its second HP bar opens with it getting up, enraged, with an Orc Brute. |
| Vampire Lord | Opens wounds and drinks from them. Crimson Talon strikes twice and stacks bleeding; Drink needs a bleeding target, and both it and the telegraphed Final Draught grow with the bleeding stacks and heal the lord. A bat swarm covers it while nobody bleeds. |
| Void Amalgamation | No intent: picks targets uniformly (`targeting: "random"`). Many small hits, each leaving a debuff: Grasping Remnants shreds on every hit, Unravelling Tide spills across everyone in waves that corrode, Old Work rolls several other debuffs. Subsume needs a shredded target, grows with every debuff on it and heals. No telegraph, no phase. |
| Ancient Golem | Cannot be broken quickly: a breakable shell (below) that also raises its attack while it holds and leaves it weaker once broken, heavy single hits, a slowing tremor, and — boss — a telegraphed sealing blow that also rolls a chance to stun each party member, whoever took the blow; its second phase empowers it. |
| Lich | Writes a name down and strikes it out. Withering Touch cuts maximum HP and hits the marked twice. The Lich raises skeletons while it has room for them; Grave Communion heals the wounded Lich and its living allies, and needs at least one. The boss marks a target for its telegraph and consumes the mark on impact. In its second phase it marks the party, raises skeletons and favors healing and summoning. |
| The Founder | Boss only, three phases, each with its own HP bar, its own meter and its own telegraph. Every rope that lands leaves the target owing: Owed stacks, and each telegraph grows with the stacks on whoever it hits, then clears them. Ropes that reach several targets, one that strikes everyone through defense, a gaze that blinds and raises fear. Phase 1 telegraphs a single heavy hit; phase 2 opens by knitting itself together and telegraphs a hit on two or three of you; phase 3 opens with the ropes going slack, raising fear across the party, and telegraphs a hit on all of you. Each bar is a share of the boss's scaled max HP, set per phase in data. |

The generated skill table in `02-monster.md` lists every skill, its effects and its owners.

#### How an elite or boss turn is chosen

Each turn runs in this order (`takeMonsterTurn`, `src/engine/monsterAI.ts`), after the meter below. Stun handling stays first, unchanged: a stunned monster loses the turn.

**The meter.** Before anything else, a boss with a `bossTelegraph` fills one icon of its telegraph meter at the start of each of its own turns, the turns it then loses to a stun or an Overwatch interrupt included (`fillTelegraphMeter`). A stun never empties or rewinds the meter; a full meter takes no further icon. When the icon before the last fills and the telegraph has `chargeEffects`, they resolve on the boss with a warning line (the Dragon goes airborne for the turn before its breath and through it). A meter of N icons therefore releases on the boss's N-th turn after it was last empty, and starts empty when the fight starts. The Monsters panel shows it under the boss's HP as filled and empty diamonds.

1. **Release.** If the meter is full and the boss is not silenced, it releases its telegraph instead of choosing an action, and the meter empties. The target is chosen now, through the normal targeting (aggro, `targetRules`, `provoked`, a taunt's `targetPull`), so nobody knows who it will hit before it lands, and Interpose still takes the blow for its ward. A telegraph with `targetCount` picks that many targets; an area telegraph hits everyone alive. A telegraph aimed by a status tag (`challenged`, `marked`) hits whoever carries it, and with nobody carrying it picks through the normal targeting. A stunned or interrupted boss never reaches this step, so a full meter releases on its next turn that it can act. A silenced boss with a full meter only basic-attacks, and the meter stays full. The turn ends after the release.
2. **Phase entry.** If HP has crossed below the threshold of a phase not yet entered, enter it. If that phase names an `onEnterSkillId`, that skill is cast this turn and the turn ends. A boss that fights in `bars` instead (The Founder, the Orc Chieftain) enters its next bar *before* step 1: emptying a bar that is not the last refills the next one (its `hpMultiplier` of the boss's scaled max HP), empties the telegraph meter, keeps the boss's statuses, and casts that bar's `onEnterSkillId`; only the last bar's death kills. Each bar has its own `weights` (absent means the tier's) and may override the archetype's `bossTelegraph`, if there is one; the Monsters panel shows `Phase n/total`.
3. **Filter.** Build the candidates from the current weights (`"basicAttack"` plus skill ids). Drop a skill that is on cooldown, out of `usesPerCombat`, or whose `aiCondition` fails.
4. **Weigh.** The first entry of the current table's `weightRules` whose condition holds replaces the weights it names; the rest of the table stays.
5. **Pick** by weighted random over those weights; with no candidate left the monster basic-attacks.
6. **Target.** A single-target skill (and each pick of a `targetCount` skill) draws from the party weighted by the archetype's `aiPattern` targeting profile (`02-monster.md`, "Targeting"), multiplied by every matching `targetRules` entry. An archetype with `targeting: "random"` skips both and picks uniformly.
7. **Act.** The skill resolves at once. Using a skill starts its cooldown and spends one of its uses.

Cooldowns count down at the end of each of the monster's own turns, stunned or not — the same once-per-round pace a character's cooldowns run at. `initialCooldownTurns` is the cooldown a skill starts the fight on.

**Weights.** Every action weight is a multiple of 5 from 0 to 100, in a tier's table, a phase, a bar or a rule. A tier, a phase and a bar with its own weights each carry their own `weightRules`, so the same condition can mean something else later in the fight. The basic attack keeps a real share of the elite and boss tables, counted over the skills the monster can use before a condition opens another one; a condition the monster fights for (a webbed or bleeding target, a warband down) is what lowers it. No condition swings a weight by more than half the scale. The loader enforces the scale, and `test/elite-boss-kits.test.ts` the smallest share and the largest swing.

**Predicates.** `aiCondition`, `weightRules[].if` and `targetRules[].if` share one vocabulary, and an entry passes only when every field in it holds:

| Field | Evaluated against |
|---|---|
| `selfHpBelowPercent` | the acting monster |
| `selfHasStatusId` / `selfLacksStatusId` | the acting monster |
| `targetHpBelowPercent` | `targetRules` only: the candidate target |
| `targetHasStatusId` / `targetLacksStatusId` | in `targetRules`: the candidate target. In `aiCondition`/`weightRules`: true if any living enemy matches |
| `targetsBelowHpPercent` + `atLeast` | how many living enemies are under the HP percentage |
| `alliesFewerThan` / `alliesAtLeast` | how many living monster-side allies (the acting monster excluded) there are — used to gate summoning, and skills that need an ally standing |

A status check matches the status's rank family (a `poisoned` check matches `poisoned-iii`), the same way `conditionalBonus` does. The ids `guard-ii`/`guard-iii` carry no rank family, so a rule on `guard` matches only `guard` itself.

#### The normal tier is untouched

A normal-tier monster behaves exactly as it always did, down to the order of its RNG draws: it rolls only `actionWeights.normal`, and no cooldown, phase, charge or shell state is created for it. The `defensive` low-HP branch only considers a self-targeted skill that the current tier's weights name. This matters for Skeleton Guard, the one triple-role archetype: its `skillIds` hold self-targeted guard-room skills, its normal weights name only the basic attack, so the normal-tier Skeleton Guard never reaches them. `test/normal-skeleton-guard.test.ts` pins this (behaviour at full and low HP, no guard-room state, base stats and normal weights).

#### Mechanics the kits are built on

Each is generic: any archetype could declare it in JSON.

- **`summonMonster`** (a `SkillEffect.kind`). Spawns monsters of the named normal-role archetype into the running combat, scaled to the current floor depth. They join the turn order next round, carry the id of their summoner, give no EXP and no loot, do not count as room monsters, and **fall when their summoner does** — killing the summoner always ends the fight. A summoner can have at most `combat.maxSummonedMonsters` (2) adds alive; re-raising after an add dies is just another cast.
- **`reflectDamagePercent` on a status** (Skeleton Guard's `riposte`). When the bearer takes direct damage it deals that share back to the attacker, for any actor. Status ticks are never reflected, and a reflect is never itself reflected.
- **`shell` on an archetype** (Ancient Golem, Elite and Boss). Stone Shell absorbs direct damage, including reflected damage, and raises defense and attack, each by its own share of that stat before temporary modifiers. Its capacity uses the same unmodified defense. Damage over time is blocked while the shell holds, though its duration still runs down. A hit that breaks the shell carries its excess damage into HP and stuns the bearer. Exposed Stone halves base defense and lowers base attack until the shell returns. At the end of the configured number of the bearer's own turns, including the stunned turn, the shell reforms at full strength. This clears harmful effects, including Exposed Stone. Buffs, attached bombs and field mines remain in place. The panel shows the shield's current and maximum HP or its broken state.
- **`untargetable` on the monster side** (Dragon `airborne`). The party's target pool, its `allEnemies` and every automatic party-side attack (summons, artifact auto-damage, on-hit area damage, Overwatch) exclude an untargetable monster. A queued single-target attack on it redirects to a targetable monster, or fizzles if there is none; Overwatch holds its shot and stays primed. Self and ally actions still work.
- **`targeting: "random"`** (Void Amalgamation). Picks targets uniformly and ignores aggro.
- **`targetCount: { min, max }`** on a `singleEnemy` monster skill. Each cast hits that many distinct targets (capped at the living, targetable ones), picked one at a time from the weighted pool; each rolls accuracy on its own, and the log names every target. A telegraph with `targetCount` locks all of them on its charge turn.
- **`extraTargetPerAlly`, `alliesStrikeFirst`, `scalesWithAllyCount`** (Orc Chieftain). Each living ally of the caster adds one more target; strikes one of the targets with a basic attack of its own, at the given share, before the skill lands, unless it is stunned; and raises the damage effect by a percent. A confused caster gets no opening strikes.
- **`cannotBeIntercepted`** on a monster skill (Dark Knight). Interpose, artifact guards and guarding passives leave the hit where it was aimed.
- **`debuffsAttackerOnHit` on a status** (Skeleton Guard's `held-ground` and `riposte`, the Paladin's `defiance`). A direct hit from the other side that lands on the bearer puts the named statuses on whoever struck.
- **`resistsOutsiders` on a status** (Dark Knight's `duel` and `closed-guard`). Direct damage from an attacker without the named status is cut by a percent while someone alive in the party carries it; damage over time is not. With several such statuses only the strongest counts.
- **`harmful: true` on a status.** A status with no stat change, tick, stun or blind would otherwise count as a buff and be skipped by cleanses; `marked` and `challenged` set it so they read as debuffs and a cleanse can remove them. A cleanse with no named status removes the first debuff it finds, so a party member carrying several may need more than one to clear a specific mark.

#### Difficulty by `minFloor`

Measured on the old shared kit, difficulty did not follow `minFloor`: a floor-80 archetype hit hardest, a floor-90 one hit softest, and the two earliest guards died in about two rounds — too short for a telegraph, a phase or a summon to show. Difficulty is now balanced on two axes — damage and durability — against a curve of four bands plus the final boss, by `minFloor`:

- **Band I** — Skeleton Guard, Giant Spider. Teaches reading a telegraph and a status. Lowest damage, shortest fights, but long enough for the boss to telegraph at least once.
- **Band II** — Zombie Knight, Orc Chieftain, Vampire Lord. Summons and self-healing appear.
- **Band III** — Dark Knight, Void Amalgamation, Lich. Mechanics combine; phases matter.
- **Band IV** — Ancient Golem, Dragon. The full test.
- **The Founder** — the top of the curve.

Each band is meant to cost the party more than the one before it, and a boss more than its own elite (a boss spends turns on telegraphs, buffing and summoning, so it costs more by lasting longer rather than by hitting harder). Bosses on the same floor are tuned to the same win rate, which falls in a straight line from the first boss floor to the final boss (`BOSS_WIN_RATE`, `tools/curve/bench.ts`), measured with the fixed teams of `bun run curve`. Before Mounting Fury builds up, no skill other than a boss telegraph reaches the lowest-HP class's max HP; a telegraph may take one character down in a single release, but never the whole party. The levers are the kit — skill amounts, the share of the monster's attack a hit uses (`offenseMultiplierPercent`), weights and cooldowns — `bossHp` for the boss tier, and, for guard-only archetypes, `baseHp`/`baseAttack`/`baseDefense` reshaped with Monster Balance Points kept inside the Elite/Boss band. Skeleton Guard is triple-role, so its base stats never change (the normal-tier version shares them); its guard-room durability comes from its defensive kit and its `bossHp`.

`bun run curve` (`tools/curve/`, `docs/developer-guide.md`) measures this on real engine fights: each guard on every start floor it can stand on, the party at full HP with its starting items and no artifacts, at the floor's average level, playing the random-play team policy for each of the fixed teams until the win rate's 95% interval is narrow enough. `bun run curve --check`, run on every pull request, fails on three rules: a guard whose whole win-rate interval sits below a quarter, a final boss won far more often than the hardest guard, and a boss costing the party less HP than its elite on the floors just before it. A boss too far from the target line gets a warning, not a failure. Every guard whose win rate moved from the base branch is listed in the pull request's curve comment rather than failed. The thresholds are constants of `tools/curve/bench.ts`, not of this document. The figures describe that policy, not a skilled player: it never uses Command, and floor attrition and artifacts are not modelled. One thing they make visible: monster HP and defense at depth outgrow a level-capped party (§6.10), so base-stat reshaping does little on deep floors, where depth growth dominates a monster's stats; `bossHp` is what corrects a boss there.

`weakened` (`data/status-effects.json`) can be cleared by the Acolyte's Purify (ally branch = `removeStatusEffect`).

**Numeric verification**: `bun run curve` writes win rate, rounds to win, HP lost and deaths for every guard, tier and floor to `report.html` and `curve.json` — this document intentionally does not hand-maintain those numbers.

