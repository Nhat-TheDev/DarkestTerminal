# Technical — Decisions

**Related**: `./design-doc.md` §3

**Note on numbers**: this document describes mechanics and formulas, not
specific tuning values — every constant/threshold is named after the field
that holds it, with a pointer to where the actual number lives
(`data/balance-config.json` for tunable constants, or a named constant/function
in a `src/**/*.ts` file for anything not exposed as data). Don't hand-copy the
current values in here; read them from the source instead, since editing docs
every time balance is retuned is exactly what this convention avoids.

---

## 1. Room/floor generation: a rule-checked runtime generator

Floor structure is generated at runtime (`generateFloorLayout(rng, depth)`,
`src/data/floorPatterns.ts`), never read from a hand-written pattern file. A
floor is a directed graph from one entrance room to one guard room (elite or
boss), with no dead ends and no way back. Routes through it differ: in
length, and in how many fights, events and rests they hold. The player reads
the whole floor on the map (`src/ui/floorMap.ts`) and plans across it; the
game never suggests a route.

A *route* is any walk from the entrance to the guard room. Every rule below
holds for every route of every floor.

### Shape: lanes, splits and joins
A floor is a sequence of rooms and *splits*. A split sends the route into 2 to
`floorGeneration.maxLanesPerSplit` *lanes* that join again further on:
- A lane holds at least `floorGeneration.minLaneRooms` rooms before it joins
  or merges.
- A lane may split again inside itself. Its first and last items are always
  rooms, so its sub-lanes join before the lane itself does, and its own split
  and join never merge with the outer ones.
- A *cross branch* leaves a lane and merges into the lane below it instead of
  rejoining its own. A split whose lanes leave a lane of width unused rolls
  `crossMergeChance` for one; the lanes it links hold only rooms, and the branch leaves each of them
  at least `minLaneRooms` rooms of their own. Where it leaves, how long it is
  (`minLaneRooms` to `maxCrossBranchRooms` rooms) and where it merges are
  random.
- At any point along the floor, at most `floorGeneration.maxParallelLanes`
  lanes run side by side, nested lanes and cross branches included.
- A join may also be a split: lanes meet and part again at the same point,
  with no shared room between. In the graph, every last room of the joining
  lanes links to every first room of the next split.
- The entrance and the guard room are single rooms on every floor.
- A floor may open with a temple room in front of the entrance (`temple.chance`). It is added after the layout and its monsters are built, so a seed's floor is the same with or without it; the temple's only exit is the visible combat entrance.

How many splits a floor has, how many lanes each holds and how long each lane
is are random (`splitChance`, `nestedSplitChance`); the generator builds no
"combat lane" or "event lane" on purpose.

### Route rules
All bounds come from `floorGeneration` in `data/balance-config.json`:
- Rooms on a route, entrance and guard included: `minRouteRooms`–`maxRouteRooms`.
- Rest rooms on a route: `minRestRoomsPerRoute`–`maxRestRoomsPerRoute`. Every
  route has at least one rest.
- Event rooms on a route: from `minEventRoomsPerRoute` up to a cap rolled per
  floor: `commonMaxEventRoomsPerRoute` on most floors, `maxEventRoomsPerRoute`
  on a floor that rolls `manyEventsFloorChance`. Routes with more events than
  the common cap are therefore rare.
- Never two event rooms in a row, never two rest rooms in a row.

### How the generator meets the rules
Generate and check, not build by construction:
1. Draw the longest route length, then a random shape of rooms and splits
   that fills it (`shapeSeq`), within the lane rules above.
2. Draw each room's type in walking order (`eventRoomWeight`,
   `restRoomWeight`, the rest combat); a room can't be an event or a rest when
   a room leading into it already is one, which keeps the "in a row" rules.
3. Check the route rules over the graph, and redraw the types up to
   `typeAttemptsPerShape` times per shape, then the shape itself up to
   `generationAttempts` times.
4. If nothing passes, `fallbackLayout()` is used: a single lane of
   `minRouteRooms` rooms with the fewest events and rests, spaced out. It is
   valid for any config the property test accepts; with the current config it
   is never reached.

Route checks never list routes, since nested splits multiply them.
`FloorGraph.routeBounds` (`src/engine/floorGraph.ts`) walks the graph once and
keeps, per room, the minimum and maximum number of rooms, events and rests on
the routes from there to the guard. The "in a row" rules are checked per edge.

`validateFloorLayout(rooms)` re-checks every rule on the graph alone, so it
holds for cross branches too: route bounds, edges, at most `maxLanesPerSplit`
next rooms per room, lanes side by side per column (its rooms, plus the rooms
whose lines run across it), at least `minLaneRooms` rooms on every lane a
split opens before it reaches a room more than one route leads into,
reachability, no dead ends, unique ids, a visible entrance (a temple in front of it is allowed) and guard. The property test runs it over many seeds and depths.

### Unknown rooms
Some rooms show as `[?]` until the party enters them. A room's real type is
fixed at generation and counts toward every route rule by that type; only
the display hides it (`Room.hidden`).
- The count is drawn around a mean that rises with depth:
  `unknownRoomsMeanAtFirstFloor` plus `unknownRoomsMeanGrowthPerFloor` per
  floor, held at its `unknownRoomsMeanCapDepth` level past that depth, then
  moved up or down by up to `unknownRoomsSpread` and rounded, never below 0.
  Two floors at the same depth differ.
- Each unknown room goes to the column holding the fewest unknown rooms so
  far, never beside another unknown room on any route, never on the entrance
  or the guard. When no room is left that keeps those rules, the generator
  places fewer. On narrow floors this caps the deep-floor count below the
  drawn mean.
- The Paths list names an unknown room `??? (unknown)`, since room names are
  drawn per room type. Entering the room drops the flag (`moveToRoom`), so its
  type and name show for the rest of the floor.
- A player can sometimes deduce an unknown room's type from the rules (an
  unknown room right after an event is not an event). This is accepted.

### The floor map
While the party chooses its next room (the `room` screen, with no Gatekeeper
pending), the Battlefield shows the whole floor instead of the sprites, on
the plain panel background. Every other screen keeps the normal Battlefield.
- The map is drawn from the room graph alone (`connectedRoomIds`), never from
  stored coordinates, so a floor from an older save still draws. Rooms are
  laid out in *tracks*, one per row segment: a room joins the track of the
  room it is the first choice of; when several lead into it, the track that
  started furthest left wins, which is what ends a cross branch at the lane it
  merges into.
- A room's column is its longest walk from the entrance, so a lane shorter
  than its neighbours keeps its rooms in the first columns of the split and
  runs its line on to the join. Cells are 5 characters wide and 7 apart; a
  route of `maxRouteRooms` rooms fits the Battlefield at the smallest
  supported terminal.
- The first lane of a split continues on the row it came from; every other
  track takes the first free row below its parent, one blank connector row
  apart. Tracks that end sooner are placed first and each track's own
  branches go right under it, so nested lanes and cross branches sit between
  their lane and the next, pushing later lanes down.
- Every connection is drawn the same way: along the source's row to the gap
  before the target, up or down there, then into the target. Junction glyphs
  are built from the directions that meet in a cell, so a join that is also a
  split merges into `┣` or `┫`, and a cross branch turns down with `┓` into
  `┻`. Generated maps never cross two lines.
- Above the map, only the floor number; below it, a legend. The map counts
  nothing for the player: route lengths are read off the map itself.
- Passed rooms and the lines into them are dimmed; the rooms the party can
  move to carry their key, matching the Paths list.

### The temple before the entrance
A floor may open on a temple (`temple.chance` in `data/balance-config.json`). `createFloor` rolls it
after the layout and its monsters are built, from the same floor stream, and `prependTemple`
(`src/data/floor.ts`) puts one extra room in front of the layout: a `temple` room whose only exit
is the entrance the layout drew, and which becomes `Floor.entryRoomId`. The generator and its rules
never see it, so a layout is the same with or without one, and the route rules above count the
layout's own rooms only. The invariant that the entrance is a visible combat room still holds for
the layout; the temple is the one allowed room in front of it, and it cannot be hidden, a guard or
a fight. Anything that assumes "the entry room is the layout's entrance" (the ambush on arrival, the
map, a dev-tool jump to `entry`) reads `Floor.entryRoomId` and treats a temple as a room that starts
no fight. What the temple does is in `gameplay-decisions/13-faith-and-religion.md` §13.4.

### Storage & runtime
`createFloor(rng, depth)` (`src/data/floor.ts`) calls `generateFloorLayout(rng,
depth)` then `buildFloorFromLayout(layout, rng, depth)`: it builds `Room[]`
with `connectedRoomIds` from the layout and `hidden` on unknown rooms; assigns
random room names (a pool per room type, avoiding duplicate names within the
same floor) and randomly places a small number of monsters per combat room
(the regular combat archetypes from `data/monsters.json`,
`gameplay-decisions/02-monster.md` §2), 1 elite or boss monster (a guard-room
archetype, randomly picked — `gameplay-decisions/02-monster.md` §2,
`gameplay-decisions/06-level-system.md` §6.11) for the `boss` room. A floor is
generated whole when the party reaches it, deterministically for the run
seed, with the temple room (if one rolls) added last. `Game.advanceToNextFloor()` (`src/engine/game.ts`) calls `createFloor`
again with `depth + 1` every time the guard room is cleared
(`gameplay-decisions/06-level-system.md` §6.9).

A run draws from 3 streams, so a draw spent on one never moves another.
The main stream (`ctx.rng`, saved as `rngState`) serves combat and events.
Floor generation and a won fight's rewards each take a stream derived from
`GameState.runSeed` and a label (`derivedRng`, `src/engine/rng.ts`):
`"floor"` with the depth, and `"rewards"` with the depth and the room id.
A floor's layout and a room's drops are the same for a run however its
fights were played. A save from before `runSeed` gets one from its `runId`
(`migrateGameState`).

`test/floorPatterns.test.ts` is the property test for the generator;
`test/floorMap.test.ts` checks the map against the approved mockup, column
alignment, the width bound and an old-save floor.

---

## 2. Turn cycle: command phase + speed-ordered execution phase

Each round splits into 2 distinct phases, matching `CombatState.phase` (`"command" | "resolution" | "over"`); `"over"` is set once the fight has ended.

### Phase 1 — Command (`phase: "command"`)
- The player picks an action (skill or item) + target for every living character up front, without seeing what the monsters will do this round. Monsters do **not** act in this phase.
- Each valid choice is recorded as a `QueuedAction` in `CombatState.queuedActions` (1 entry per living character).
- Validated right at queue time: enough MP for `mpCost`, remaining `usesPerCombat` if the skill has a limit, not currently on `cooldownsRemaining`. An invalid skill simply can't be selected.
- **Items are consumed immediately on queueing** (`queueItemAction`); a skill's MP/`usesPerCombat`/`cooldownsRemaining` are only *validated* here — they're actually committed later, at execution time (§3), so a character's resources don't look spent before their turn has come up during the round's reveal.
- Once every living character has a `QueuedAction` → `phase` moves to `"resolution"`.

### Phase 2 — Execution (`phase: "resolution"`)
- Build a `turnQueue` = every living combatant (characters + all monsters), taking a snapshot of `speed` and Initiative at exactly this moment (not recalculated mid-round even if `speed` buffs/debuffs occur during execution). Sort descending by Initiative: `speed` plus what this round's queued actions add (§4.7); ties → characters before monsters, then original order within `combatants`.
- Walk `turnQueue` from the start using `activeTurnIndex`, at each step:
  1. If the combatant is already dead (killed by someone who acted earlier in the same round) → skip, even if it's a character with a pending `QueuedAction` (that action is fully cancelled).
  2. If it's a **character**: fetch its `QueuedAction`, apply the dead-before-turn targeting rule (below), then call the resolver (§3).
  3. If it's a **monster**: AI picks an action + target right at this moment (no pre-commit) based on the current state — targeting by `aggro` (`gameplay-decisions/02-monster.md` §2).
- **Dead-before-turn targeting**: if a `QueuedAction`'s original target has died by the time the actor's turn comes up:
  - `target: "singleEnemy"` → redirect randomly to any living monster; if none are left → the action fizzles. A fizzle costs nothing: a queued item is refunded (`refundQueuedAction`), and a skill's MP, uses and cooldown are never committed, since that happens only after the fizzle check (§3).
  - `target: "singleAlly"` → **no** redirect, the action just fizzles (redirecting to someone else would go against the player's original choice).
- When `turnQueue` is exhausted → `roundNumber += 1`, `queuedActions` resets empty, `phase` goes back to `"command"` for the next round.
- Combat ends when all `monster`s in `combatants` are dead (victory) or all `character`s are dead (full-party permadeath).

Initiative has no random component (no extra roll) — turn order is determined
purely deterministically; variation between battles comes from `speed`
buffs/debuffs via skills (`modifyCombatStat`) and from the Initiative the
queued actions give, not from underlying RNG.

---

## 3. Resolver function for SkillEffect

A single pure function, shared by both skills and items:

```
resolveSkillEffect(effect: SkillEffect, source: Actor, target: Actor, ctx: ResolveContext): number
```

It applies one effect to one target and returns the damage dealt or HP healed (0 for other kinds). `source`/`target` are a `Character`, `Monster` or `Summon` — both types share flat
fields `attack`/`defense`/`hp`/`maxHp` under the same names, so most effects
share the same code path regardless of whether the source/target is which;
`mp`/`maxMp`/`aggro`/`survival` only exist on `Character`.

### Handling by `effect.kind`
- **`damage`**: for each target, `finalDamage = max(1, round((effect.amount + mitigatedOffense(offensiveStat, target.defense)) * damageMultiplier))`, where `offensiveStat = source.attack` by default, or `source.magicPower` if the skill has `isMagic: true` **and** `source` is a `Character` or a `Summon` (a plain `Monster` always uses `attack`). The `isMagic` flag is passed down via `ResolveContext.isMagic` from `combatCast.ts`'s `applySkillEffects`.
  `mitigatedOffense(off, D, depth) = off × (1 − cap × D² / (D² + G²)) − D / Y`. D is nonnegative defense after penetration and any applicable tier scaling. G is `combat.defenseGroundBase` plus unweighted defense growth through the current floor, including growth beyond the character level cap. At D = G the percentage term removes half its limit (`combat.maxDefenseReductionPercent` divided by 100). Each hit also loses D / `combat.defenseMitigationY`, so total mitigation can exceed the percentage limit. Both sides use the same floor. The skill's flat amount is added after mitigation (`src/engine/damageMath.ts`).
  The next step after `mitigatedOffense` in the multiplication chain (`resolveSkillEffect`'s `"damage"` case) is `raceMultiplierFor(target, effect.damageType ?? "physical")`: `(1 - resist/100) * (1 + weak/100) * (1 + taken/100)`, where `resist`/`weak` come from the target's resolved race/subRace/trait profile and its statuses, and `taken` from its statuses (the multiplier is `1` for a `Character` carrying none of them) — `gameplay-decisions/02-monster.md`'s "Race, subRace & traits" section. This is also where the usual `max(1, ...)` floor gets an exception: when that multiplier is exactly `0` (effective resistance 100), `finalDamage` is `0`, not `1`.
  The last factor in that chain is a variance: every direct hit, rolled separately, is multiplied by a uniform random factor within ±`combat.damageVariancePercent` (3)% (`ResolveContext.rollDamage`, the rng draw that every direct-hit call site passes: the `combat*.ts` modules and `monsterAI.ts`). The product is then rounded at random with the odds of its fraction instead of to the nearest integer, so a hit of 10 reads 10 or 11 at +3% and 10 or 9 at −3% rather than always 10; the average stays exact. A damage-over-time tick and an artifact's flat auto-damage are never varied, and a field of 0 turns the variance off and spends no rng draw.
  Before the variance, the hit rolls its crit: every direct hit and every direct heal has `combat.baseCritChancePercent` (1)% to crit, on top of the skill's own `critChance` and any passive bonus such as the Archer's Focus, and a crit multiplies by `combat.defaultCritMultiplierPercent` (150)% unless the effect sets its own (`critRolled`, `damageMath.ts`; skills roll in `resolveOneDamageEffect`, `combatHits.ts`, which any caller of `resolveSkillEffect` that leaves `isCrit` unset gets for free through `rollDamage`). Each hit of a multi-hit skill and each target of an area skill rolls its own crit and its own variance. A hit of a multi-hit cast that comes after the target has fallen still rolls them but is not dealt (`ResolveContext.unapplied`): no HP change, hook or lifesteal; its log line reads `Overkill on <target>: <amount> from <source>.` (`resolver.overkill*`) and its entry carries the battlefield's number. Its execute bonus is tested against the share of max HP the target had just before the hit that felled it (`ResolveContext.executeHpFraction`), not against the 0 HP it has now, so it reads like that hit. Nothing crits for a caller that passes no `rollDamage`: a damage- or heal-over-time tick. An item's damage and heal never crit (`SkillDefinition.fromItem`, which also keeps the Archer's passive off them and a stealth break from making one a guaranteed crit), and neither does an artifact's or an ability's `autoDamage` (`isCrit: false`).
  Whether an attack lands is settled before the resolver is called: `rollHits` (`src/engine/damageMath.ts`) weighs the attacker's accuracy against the target's speed and then what Fear and accuracy penalties leave, in one draw, for either side (`gameplay-decisions/04-fear-combat.md` §4.4). If `source` is a character, its current fear tier (`getFearTier`, `src/engine/actors.ts`) also adds a damage multiplier before HP is deducted (see `getFearDamagePenalty` in the same file), and the top fear tier additionally has a chance to skip the turn entirely, rolled at execution, at the start of the character's own turn in `runCharacterTurn` (`rollLosesControl`), before the resolver is ever called; a lost turn refunds a queued item and commits no MP or cooldown — details + the fear-tier table: `gameplay-decisions/04-fear-combat.md` §4. **Exception when `source === target`** (a status effect's own periodic tick on the actor carrying it, e.g. the "Poisoned" DoT — `tickDotEffects`, through `tickCategoryUnconditionally`, calls `resolveSkillEffect` again with `source`/`target` being the same actor): this isn't "an attack", so attack (or magicPower) is **not** added, the fear multiplier isn't applied, and nothing crits or varies. The tick computes its amount before calling the resolver: `effect.amount` plus `maxHpPercent` of the bearer's max HP, scaled by stacks for a stackable status, then reduced by the bearer's defense (`statusDamageAfterDefense`) and raised by any vulnerability.
- **`heal`**: `target.hp = min(target.maxHp, target.hp + round((baseHeal + healPower) × passiveHealBoost × lowHpBoost × highFearBoost × crit))`, where:
  - `baseHeal = max(effect.amount, target.maxHp × effect.maxHpPercent / 100) + source.maxHp × effect.casterMaxHpPercent / 100`;
  - `healPower = source.magicPower × (effect.offenseMultiplierPercent ?? 100) / 100` if the skill has `isMagic: true` and `source` is a `Character` or a `Summon`, otherwise `0`;
  - `passiveHealBoost = 1 + healBoostPercent / 100` from the caster's own passive rank, only when the heal comes from one of the caster's own class skills (`ResolveContext.castByOwnClassSkill`), otherwise `1`;
  - `lowHpBoost` / `highFearBoost` = `1 + bonus / 100` when the effect sets `lowHpHealBonus` / `highFearHealBonus`: the bonus rises evenly from 0 to `maxBonusPercent` as the target's HP falls toward `fullBonusBelowHpPercent` or its fear rises toward `fullBonusAtFear` (`lowHpHealBonusPercent` / `highFearHealBonusPercent`);
  - `crit` is the crit multiplier on a crit, otherwise `1`. A direct heal rolls the same base crit as a hit and its line reads `resolver.healCrit`; a heal-over-time tick does not crit (it is called without `rollDamage`), and a heal has no variance.
- **`restoreMp`**: same as `heal` but on `target.mp`/`target.maxMp` (only applies to `Character`).
- **`applyStatusEffect`** / **`removeStatusEffect`**: adds/removes an entry `{ statusEffectId, turnsRemaining }` from `target.activeStatusEffects` (a list unique by `statusEffectId` — reapplying an already-active status always refreshes `turnsRemaining` back to `durationTurns`; for a status with `stackable: true` it also adds 1 stack up to `maxStacks`, scaling that status's own `perTurnEffects` — see `gameplay-decisions/01-class-skill.md` §1.7.4 for the mechanic and `bleeding`'s concrete numbers). A stack gain logs `resolver.statusStack` instead of the plain `resolver.statusRefresh`, and the current stack count (once >1) is shown next to the effect in the party/monster status listings.
- **`modifyStat`**: for `effect.stat === "fear"`, the amount goes through `adjustFear` (`Character` only, one decimal place), a positive amount first reduced by the target's `fearResist` (`resistedFearGain`); for `effect.stat === "satiety"`, `ctx.gameState.satiety += effect.amount` instead — satiety is party-wide (`GameState`, not `Character`), so this branch needs a `gameState` reference in `ResolveContext` (only set by call sites that have one; none in the engine passes it today, since the one satiety item, the Exploration Kit, is spent by Camp rather than used). Either way, clamped to the survival-stat range (`gameplay-decisions/03-survival-stats.md` §3).
- **`modifyCombatStat`**: `target[effect.combatStat] += effect.amount` (`attack`/`defense`/`aggro`/`speed`/`accuracy`/`magicPower`; `aggro` and `magicPower` only exist on `Character` and `Summon`, and a `Monster` is left untouched by them; only a `Character`'s `accuracy` is changed). This effect kind only ever appears inside `StatusEffectDefinition.perTurnEffects`, so a buff/debuff's lifetime is tied to the status effect that contains it; when the status expires, the resolver applies the effect with an inverted sign once to undo it (ensuring buffs never leak permanently).

### Ordering & responsibility boundaries
- A `SkillDefinition`/`ItemDefinition` can have multiple `effects`; the resolver applies them **sequentially in array order**, with each later effect seeing state already changed by earlier ones (e.g. Rogue's Flurry Assault = several consecutive `damage` effects, where a later effect is computed on HP already reduced by an earlier one).
- For items, consumption happens in the command phase, at the moment the `QueuedAction` is created (§2). For skills, MP deduction happens at execution time, inside `runCharacterTurn` — not when the resolver runs, and not at queue time either (only validated then). The resolver only handles the effect itself, not the cost of activating it.
- `usesPerCombat` is also checked (command phase) & decremented (execution phase, alongside MP) the same way.

---

## 4. Skill mechanics

Applies to `gameplay-decisions/01-class-skill.md` §1 / `gameplay-decisions/04-fear-combat.md` §4.1. The combat-side mechanics below live in `src/engine/combat.ts` (`resolveRound`/`finalizeRound`) and the modules it is split into: `combatCast.ts` (`applySkillEffects`), `combatRefs.ts` (`autoResolveTargets`), `combatTurns.ts` (`runCharacterTurn`, `resolveExecutionTargets`), `combatQueue.ts` (`queueAction`) — `resolveSkillEffect` in `resolver.ts` doesn't need to know anything about proc rolls/cooldowns/side relationships, since it only applies a single effect to a single target.

### 4.1 Chance-based procs (`SkillEffect.chance`)
- An optional field on `SkillEffect`: `chance?: number` (0-1, set per skill in `data/classes.json`). Not having this field means it always applies.
- Rolled inside `applySkillEffects`, in the per-target loop, right before calling `resolveSkillEffect` for that effect: `if (effect.chance !== undefined && ctx.rng.next() >= effect.chance) continue;` — skips just that effect for just that target, without affecting other effects in the same skill.
- AoE: each target in the list rolls `chance` independently.

### 4.2 On-hit rider buffs (`StatusEffectDefinition.onHitStatusEffectId`)
Used for Poison Coat (Rogue): a self-buff that doesn't deal damage on its own, but causes the actor's subsequent `damage` hits to automatically apply poison to whatever they hit.
- An optional field on `StatusEffectDefinition`: `onHitStatusEffectId?: Id`.
- Inside `applySkillEffects`, after a `kind: "damage"` effect is successfully resolved against a target (the target still exists, not necessarily still alive): check `source.activeStatusEffects` (only when `isCharacter(source)`) for any status with `onHitStatusEffectId` set → if found, additionally call `resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: def.onHitStatusEffectId, durationTurns: active.onHitDurationTurns }, source, target, ctx)`. The duration is the `onHitDurationTurns` of the `applyStatusEffect` effect that granted the rider (`SkillEffect.onHitDurationTurns`, kept on the `ActiveStatusEffect` while the rider is active, and kept across a re-grant that omits it), so the skill or item that grants the rider decides how long its poison lasts. A data test fails when a grant of a rider omits it; without it the status would fall back to the 1-turn default.
- No limit on how many statuses with this field an actor can carry at once (loops over all `activeStatusEffects`).
- A class passive with `swiftVenom` takes over its owner's poison riders: they apply once per target per cast, merged with Swift Venom and any certain poison in the skill's own effects (`applyVenomOnHit`, `combatHooks.ts`; `01-class-skill.md` §1.7).
- Doesn't interact with the §4.1 `chance` proc — the rider always applies if the original `damage` effect applied successfully (no second roll).

### 4.3 Stun — skipping a turn (`StatusEffectDefinition.stuns`)
Used for the "stunned" effect (Mage's Lightning Bolt/Lightning Storm).
- An optional field on `StatusEffectDefinition`: `stuns?: boolean`.
- At the start of `runCharacterTurn` and `runMonsterTurn`, before fetching the `QueuedAction`/picking an AI action: if `actor.activeStatusEffects` has any status with `stuns: true` currently active → log a skipped turn, `return`, without executing any action — this applies to **monsters too**.
- The status isn't automatically removed just because it caused a skipped turn. A stun status has no `perTurnEffects`, so it is a "special" status (`statusCategory`) and `tickSpecialEffects` counts its `turnsRemaining` down right after the bearer's own turn, the skipped one included.

### 4.4 Dual-side skills and per-effect targets (`SkillEffect.appliesToRelation`, `SkillEffect.target`, the two-sided `SkillTarget` values)
Used for Acolyte's Purify (choose one of two sides), Divine Descent (both sides at once), and Plague Doctor's Total Plague (both sides at once); also used more broadly by any skill that needs one effect to land somewhere other than the skill's own `target`.
- 2 `SkillTarget` values cover the "both/either side" shape: `"singleAllyOrEnemy"` (Purify — the player picks a single target, which can be an ally or an enemy) and `"allAlliesAndEnemies"` (Divine Descent, Total Plague — automatically targets everyone on both sides).
- `SkillEffect.appliesToRelation?: "ally" | "enemy"` narrows one effect to only the side of the population already resolved by the skill's own `target` — e.g. Purify's `removeStatusEffect` effect has `appliesToRelation: "ally"` and its `damage` effect has `appliesToRelation: "enemy"`, both still resolved against whatever `target` picked out. This is a *filter within* an already-resolved population, not a separate resolution — the only shape that correctly expresses Purify, whose `singleAllyOrEnemy` target is exactly 1 player-picked actor whose side decides which effect fires.
- `SkillEffect.target?: SkillTarget` instead *overrides* the skill's own `target` for one effect, resolving it against a wholly separate population — e.g. a `summon` effect always lands on the caster (`target: "self"`) even when the skill's own `target` is `allEnemies`. Only self/all-* targets are supported (a `single*` override is skipped — there's no UI to pick a 2nd target mid-cast).
- `applySkillEffects` (`src/engine/combatCast.ts`) runs a cast in 3 steps that share one `Cast` object: `castOwnPopulationEffects`, `castOnTarget` per target, then `finishCast`. `hasOwnPopulation(e, skill)` is true for a `summon`, `summonMonster`, `commandSummons` or `throwDice` effect and for any effect whose `target` differs from the skill's. Those are resolved once each by `castOwnPopulationEffects`, against their own `effect.target ?? "self"` (for `summon`) or `effect.target` population, before the main per-target loop runs. Every other effect goes through the normal per-target loop (1 accuracy roll per target, shared by every effect on that target); an effect with `appliesToRelation` set is skipped there for any target on the wrong side.
- `autoResolveTargets`: for `"allAlliesAndEnemies"` → returns the union of all living characters + monsters; for `"singleAllyOrEnemy"` → returns `null` just like `singleEnemy`/`singleAlly` (forcing the UI to prompt).
- `resolveExecutionTargets`: for `"singleAllyOrEnemy"` — if the original target died, redirect according to the original target's type (if it was a monster → redirect like `singleEnemy`; if it was a character → fizzle like `singleAlly`). For `"allAlliesAndEnemies"` — filter dead entries out of the combined list.
- The AoE accuracy roll (`gameplay-decisions/04-fear-combat.md` §4.1) applies to the `enemy`-facing effects of these skills; `ally`-facing effects don't roll.

### 4.5 Ultimate: always hits + its own fear-based effectiveness multiplier (`SkillDefinition.isUltimate`)
- An optional field on `SkillDefinition`: `isUltimate?: boolean` — completely separate from `usesPerCombat`; ultimates use `cooldownTurns` (§4.6) instead of a use-count limit.
- `runCharacterTurn`: if `skill.isUltimate`, skips the hit roll (`rollHits`) entirely.
- `applySkillEffects`: if `skill.isUltimate` and `isCharacter(source)`, `scaleEffectForUltimate` multiplies every `damage`/`heal` effect's `effect.amount` **and** `effect.offenseMultiplierPercent` by a coefficient looked up from `ultimateEffectivenessMultiplier(fear)` (`src/engine/combatHits.ts`, keyed off the caster's fear tier) before passing it to `resolveSkillEffect` — both terms scale together, since scaling `amount` alone would leave the stat-scaled (usually larger) portion of the effect untouched by fear. 2 separate fear-based weakening mechanisms run in parallel for 2 different skill groups: ultimates use their own multiplier function here, regular skills use `getFearDamagePenalty` (`gameplay-decisions/04-fear-combat.md` §4).

### 4.6 Per-turn cooldown (`SkillDefinition.cooldownTurns` + `Character.cooldownsRemaining`)
No skill in `data/classes.json` uses `usesPerCombat` — every skill (including ultimates) uses `cooldownTurns` instead. `usesPerCombat`/`Character.usesRemainingThisCombat` exist in the type/code, reserved for consumable items (`gameplay-decisions/07-items-artifacts.md` §7).
- An optional field on `SkillDefinition`: `cooldownTurns?: number`.
- A field on `Character` (mirroring `usesRemainingThisCombat`): `cooldownsRemaining: Record<Id, number>` — initialized to `{}` in `createCharacter`, reset to `{}` in `startCombat` — doesn't carry over between combats.
- `queueAction`: blocks if `(actor.cooldownsRemaining[skillId] ?? 0) > 0`. `cooldownsRemaining[skillId]` is set at execution time (`runCharacterTurn`, alongside MP deduction — §3), to `Math.max(0, skill.cooldownTurns - totalCooldownReduction(actor))` — `totalCooldownReduction` (`src/engine/artifacts.ts`) sums any cooldown-reduction granted by the actor's equipped artifacts, so the stored cooldown can be lower than the skill's own `cooldownTurns`.
- Decrementing: at the end of every round, every entry `> 0` in `cooldownsRemaining` for every living actor → subtract 1 (floored at 0).
- Convention for assigning `cooldownTurns` (`gameplay-decisions/01-class-skill.md` §1.8): for skills with `isBuff: true` (the full list is in `gameplay-decisions/01-class-skill.md` §1.8) → `cooldownTurns = the skill's own applyStatusEffect effect's durationTurns + 1`; damage/utility skills are assigned by hand; ultimates share a fixed value across every class (see `data/classes.json`).

### 4.7 Initiative — `speed` plus what the queued actions add

- `initiativeBonus` (`src/engine/combat.ts`) adds up, for one combatant, what this round's `combat.queuedActions` give it. `buildTurnQueue` sorts by `speed` plus that sum, and the character sheet shows the same number while actions are being queued. Nothing is stored: the bonus is gone when `queuedActions` empties at the end of the round, and `speed` itself never changes, so accuracy and everything that compares speeds are not affected.
- The caster's own part is `casterInitiativeBonus`, which the skill card shows too: the skill's `initiativeBonus`, plus `combat.buffInitiativeBonus` (`data/balance-config.json`) when the skill is `isBuff: true`. The rest of the party gets the skill's `allyInitiativeBonus`.
- **Exception: a skill with a `summon` effect never gets `buffInitiativeBonus`, even if it's also `isBuff: true`** (Summon Goblin/Spirit/Golem, Totem Recall, Key-Wound Automaton), so it resolves in plain speed order alongside every other attack/utility skill. `isBuff: true` is kept on them only for the unrelated cooldown convention (§4.6) and to keep them out of Blood Fury's damage bonus (`gameplay-decisions/01-class-skill.md` §1.5 — `applySkillEffects` only calls `syncPassiveThresholdStatus` for a non-`isBuff` skill).
- A monster or a minion queues nothing that gives Initiative, so theirs is their `speed`.
- Ties are broken by the usual rule: characters before monsters, then original order within `combatants`.

#### 4.7.1 A summon acts the instant it's cast — `SummonArchetype.speed`

A summon spawned mid-round is never in that round's `turnQueue` (`buildTurnQueue` only sees combatants that already existed when the round started), so without this it would sit idle until next round.

- `SummonArchetype` has a required `speed: number` field (`data/summons.json`) — a flat, fixed trait of the creature itself, **not** derived from the owner the way every other minion stat is (§1.7.2, `gameplay-decisions/01-class-skill.md`). `addSummon` (`src/engine/combatSummons.ts`) sets `Summon.speed` straight from `archetype.speed` at spawn time, and it stays that value for the summon's whole lifetime — it does **not** track the owner's `speed` afterward either (a later buff/debuff to the owner's speed doesn't touch an already-summoned minion).
- Right after `applySkillEffects` resolves the casting skill, `runCharacterTurn` calls `runSummonTurn` on the returned spawned summon (if any, and not `archetype.passive`), whatever its speed, so the summon gets a real action that round (it counts toward its `maxActions`, same as any other turn). From the next round on it takes its place in `turnQueue` by its own `speed`. Only the summon `applySkillEffects` returns gets this action: a second clone spawned by the Afterimage passive waits for next round.
- Shipped values (tunable, no code change needed to retune): each archetype's `speed` is in `data/summons.json`. `stone-golem` is slower than every class, so from its second round on it acts late in the round; the others are faster than most classes' base `speed`. `recall-totem` carries a placeholder — irrelevant in practice since `archetype.passive` skips it ever taking a turn at all.

### 4.8 Combat-stat buff/debuff floor (`SkillEffect.minPercent`) and a scaled on-hit AoE splash (`onHitAoeDamage.offenseMultiplierPercent`)
A flat `modifyCombatStat` amount (Guard's `+6 defense`, Weakened's `-6 defense`, ...) is worth a lot relative to a level-1 character's stats and next to nothing relative to a level-100 one — the same problem `maxHpPercent` (§1.6, `gameplay-decisions/01-class-skill.md`) solved for DoTs, applied to stat buffs/debuffs instead of HP ticks.
- An optional field on `SkillEffect`: `minPercent?: number`, set on a `modifyCombatStat` entry inside a status's `perTurnEffects`. The delta actually applied is whichever of `amount` or `round(actorStat * minPercent / 100)` has the larger magnitude, sign preserved — `actorStat` is read *before* this delta lands, so the buff/debuff can't include itself in its own floor. A negative `minPercent` floors a debuff the same way a positive one floors a buff (e.g. Weakened: `amount: -6, minPercent: -10` — at high defense the applied delta is the more-negative percent value, not the flat `-6`). A tie keeps the flat `amount`. `aggro` is deliberately never given a `minPercent` in the shipped data — unlike `attack`/`defense`/`magicPower`, `aggro` doesn't grow with level (`statsForLevel`, `src/engine/party.ts`), so a flat aggro bonus never becomes relatively negligible the way an attack/defense one does.
- A field on `ActiveStatusEffect`: `appliedAmounts?: Partial<Record<CombatStat, number>>` — the exact delta(s) `applyStatusEffectToActor` (`src/engine/statuses.ts`) computed and applied for each `modifyCombatStat` entry, stored once at application. `expireStatusEffect` undoes `appliedAmounts[stat]`, not a fresh recompute of `amount`/`minPercent` — the actor's stat can move between application and expiry (a 2nd, unrelated buff/debuff on the same stat), and recomputing at that point would floor against the wrong baseline and undo the wrong amount. For the same reason `recomputeCharacterStats` (via `characterStatBreakdown`, `src/engine/party.ts`) adds each active status's `appliedAmounts`, not its JSON `amount`: debuffs survive a won fight and the stats are rebuilt with them still active, so reading `amount` there would leave the stat off by the difference once the debuff expired.
- The direct `case "modifyCombatStat"` in `resolveSkillEffect` (reached only via a status's `perTurnEffects`, since no skill/item uses `modifyCombatStat` as one of its own `effects`) goes through the same `computeCombatStatDelta` helper, so the 2 code paths can't drift.
- An optional field on `StatusEffectDefinition.onHitAoeDamage`: `offenseMultiplierPercent?: number` — same meaning as `SkillEffect.offenseMultiplierPercent` (damage formula, `gameplay-decisions/06-level-system.md` §6.2), scaling the caster's `attack`/`magicPower` contribution before mitigation. `applyOnHitAoeDamage` (`src/engine/combatHits.ts`) builds its `damage` effect with this field set — `storm-empowered`/`-ii`/`-iii` set it to `80`/`90`/`100`.

### 4.9 Two description fields — full detail vs. compact list (`SkillDefinition.description` / `.shortDescription`)
- `description: string` — the full flavor writeup — flavor only: no mechanics, numbers, or other skills by name (see "Writing `description` text" in `docs/gameplay-decisions/02-monster.md`). Shown only on the `skillDetail` confirm screen (`src/ui/screens/combat.ts`) reached after picking a skill from the `pickSkill` list, below an `Effects:` block built from the skill's own data: one bullet per `SkillEffect` (`skillEffectLine`; a `summon` effect shows its minion, how often it acts, its aggro and its skills, from `data/summons.json`; an applied status shows what it does, one line per mechanic via `statusMechanicsParts`; the character-info panel shows the same text for an active status, with the stat delta it actually applied) plus skill-level bullets from `skillMechanicLines` (`isUltimate`'s always-hit/fear rule, `executeBonus`, `conditionalBonus`, a damage effect's `critChance`). No length limit.
- `shortDescription?: string` — a terser rewrite of the same skill for the compact `pickSkill` list line (`  [n] Name (MP x) — {{shortDescription}}`), which also carries the skill's name and MP cost ahead of it on the same line. **Limit: 50 characters.** Sized against the Dungeon panel's real content width at the project's standard 130-column test terminal (`tui-testing` skill) — 62 usable characters per line total, leaving enough room after the longest name/MP-cost prefix (~33 chars) + the ` — ` separator that only a skill with both a long name and a long `shortDescription` wraps to a 2nd line — a graceful word-wrap, never a truncation ellipsis.
- `pickSkill`'s render falls back to `description` when `shortDescription` is unset (`sk.shortDescription ?? sk.description`), so a skill without one never renders `undefined`.
- `data/monster-skills.json` reuses the same `SkillDefinition` type but never sets `shortDescription` — monster skills are AI-driven and never render through `pickSkill`, so the field is meaningless there.

---

## 5. Elite/Boss skill kit (`gameplay-decisions/06-level-system.md` §6.12)

- **`applySkillEffects` is reused as-is** (written for characters) directly for monsters — this function is generic over `Actor` (`isCharacter(source)` branches internally), so a monster's skill makes the same hit roll as a character's, with the archetype's `baseAccuracy` (`attackAccuracy`, `src/engine/damageMath.ts`).
- **Monster skills don't go through `queueAction`** — no MP cost, no `cooldownsRemaining` on a character, no "commit first, resolve by speed later". `runMonsterTurn` resolves the monster's chosen skill at the monster's exact turn in `turnQueue`.
- **Data**: `data/monster-skills.json` (parallel to `data/classes.json`, but flat — not grouped by class) + `getMonsterSkill(id)` in `src/data/monsters.ts`. Reuses the `SkillDefinition` type — `mpCost`/`slot`/`unlockLevel` are ignored when resolving, keeping placeholder values. Every guard-room archetype owns its own kit; nothing is shared between archetypes.
- **One skill list, tier eligibility carried by the weights.** `MonsterArchetype.skillIds` holds every skill the archetype can roll at any tier, and `actionWeights` maps, per tier, `"basicAttack"` plus each usable skill id to its weight. A skill is usable at a tier exactly when that tier's weights name it (or when a phase's weights or `onEnterSkillId` name it), so there is no separate allow-flag that could disagree with a weight. `assertMonsterDataConsistent` and `assertMonsterKitConsistent` (`src/data/monsters.ts`) run when the catalog loads and reject a weight key, phase key or `onEnterSkillId` that names no declared skill, a predicate that names an unknown status, a `targetCount` on a skill that is not `singleEnemy` or with `min > max`, a `summonMonster` of an archetype that is not normal-role, a phase on a tier the archetype lacks, and a shell with `min > max` hits or an unknown break status.
- **`MonsterArchetype.roles: MonsterTier[]`** is the single source of truth for where an archetype can spawn (trash `["normal"]`, triple `["normal","elite","boss"]`, guard-only `["elite","boss"]`, final boss `["boss"]` + `finalBoss: true`). Pools derive from it (`COMBAT_ROOM_ARCHETYPES`/`GUARD_ROOM_ARCHETYPES`/`FINAL_BOSS_ARCHETYPE` in `src/data/monsters.ts`); exactly 1 final boss is enforced at load.

### 5.1 The AI layer — fields and where each is resolved

The monster AI is filter → weigh → pick → target, with every rule declared on a skill or an archetype in JSON. The pure predicate and scoring logic is `src/engine/monsterAiRules.ts` (`predicateHolds`, `scoreWeight`); the turn flow is `src/engine/monsterAI.ts` (`runMonsterTurn` → `takeMonsterTurn`).

| Field | On | Resolved in |
|---|---|---|
| `cooldownTurns`, `usesPerCombat` | monster skill | `skillReady` / `commitSkill` (`monsterAI.ts`). Cooldowns tick at the end of each of the monster's own turns (`advanceMonsterCooldowns`, in the `finally` of `runMonsterTurn`, so a stunned turn counts). |
| `initialCooldownTurns` | monster skill | `spawnMonster` seeds `Monster.skillCooldowns` for elite/boss tier; a normal-tier monster never gets one. |
| `aiCondition` | monster skill | `skillReady`: the skill is a candidate only while the predicate holds. |
| `weightRules` | archetype (per tier), phase, bar | `currentWeights`: the first rule that holds lays its weights over the table in use. A phase or bar with its own `weights` uses only its own rules. |
| `targetRules`, `targeting: "random"` | monster skill, archetype | `pickTargets`: the targeting weight (`targetingWeight`) times each matching rule, or a uniform pick for `random`. |
| `targetCount` | monster skill | `pickTargets` rolls the count and picks distinct targets one at a time, each removed before the next; `applySkillEffects` rolls accuracy per target as for an area skill. |
| `bossTelegraph` (`skillId`, `meterLength`), bar-level override | archetype, bar | `fillTelegraphMeter` (`monsterAI.ts`) adds one icon to `Monster.telegraphMeter` at the start of each of the boss's own turns, called from `combat.ts` before the stun and Overwatch checks so a lost turn still fills; `takeMonsterTurn` releases the telegraph through `releaseTelegraph` once the meter is full and the boss is not silenced. A stun, an interrupt or silence only delay the release; the meter stays full. |
| `telegraph`, `chargeEffects` | monster skill | `telegraph` marks the skill a `bossTelegraph` may name; the loader rejects a telegraph in any weight table. `chargeEffects` resolve on the caster in `fillTelegraphMeter` when the icon before the last fills. |
| `bars` | archetype | `src/engine/monsterBars.ts`: a boss fights in HP bars, each a share (`hpMultiplier`) of its scaled max HP with its own `weights`, `onEnterSkillId` and `bossTelegraph`; `Monster.barIndex` is the bar it is on, and entering the next one empties the meter. |
| `phases`, `onEnterSkillId` | archetype | `phaseToEnter` / `currentWeights`: each phase is entered once (`Monster.enteredPhaseIndexes`); its weights replace the tier's table, and `onEnterSkillId` is cast on the turn it is entered. |
| `shell` | archetype | `src/engine/monsterShell.ts`: `formShell` at `startCombat`, `shellAdjustedDamage` and `noteShellHit` in the `damage` case of `resolveSkillEffect`, `advanceShellAfterOwnTurn` in `runMonsterTurn`'s `finally`, and the artifact reflect in `applyArtifactReflectDamage`. Runtime state is `Monster.shell`. |
| `extraTargetPerAlly`, `alliesStrikeFirst`, `cannotBeIntercepted` | monster skill | `pickTargets` adds a target per living ally; `useMonsterSkill` lands the allies' opening strikes (`landBasicAttack`) and skips `interceptAll`. |
| `bossHp` | archetype | `bossHpMultiplier`, in `spawnMonster`, for the boss tier only. A saved boss keeps the max HP it spawned with. |
| `combat.bossRage`, `combat.stunResistPercentByTier` | balance config | `enrageBosses` in `finalizeRound` (`combat.ts`) adds the stack once the round is over; `applyStatusEffectToActor` (`statuses.ts`) rolls the resistance with the hit's own draw, so a stun applied without one always lands. |
| `summonMonster` | `SkillEffect.kind` | `spawnMonsterSummons` in `combatSummons.ts`, reached through the override pass of `applySkillEffects`; `dismissOrphanedMonsterSummons` (called from `pruneDeadSummons`) drops adds whose summoner is gone. `Monster.summonerId` links them; an add's id is derived from its summoner's, because `spawnMonster`'s counter restarts after a save is loaded. |
| `reflectDamagePercent` | status | `reflectDamage` in the `damage` case of `resolveSkillEffect`: applied straight to HP after the hit, never through the resolver, so a reflect cannot chain. |
| `harmful` | status | `isHelpfulStatusEffect`: a harmful status is never helpful, so it shows as a debuff and a no-id cleanse can remove it. |
| `untargetable` (monster side) | status | `isUntargetable` / `livingTargetableMonsterRefs` in `combatRefs.ts`, used by `autoResolveTargets`, `resolveExecutionTargets`, artifact auto-damage, on-hit area damage, summon targeting and `Game.livingEnemyRefs`; `tryTriggerOverwatch` returns without consuming the shot. `isCombatOver` keeps using `livingMonsterRefs` — an airborne monster is still in the fight. |

- **The normal tier is untouched.** A normal-tier monster rolls only `actionWeights.normal`, creates no cooldown/phase/charge/shell state (`formShell` returns for it and draws nothing from the RNG), and the low-HP `defensive` branch only considers self skills that its tier weights name. The same seed produces the same normal-tier combat log as before the AI layer existed; `test/normal-skeleton-guard.test.ts` pins the one triple-role archetype.
- **State is saved with the run.** `Monster` carries `skillCooldowns`, `skillUses`, `enteredPhaseIndexes`, `telegraphMeter`, `barIndex`, `summonerId` and `shell`, so a save taken mid-fight reloads and continues identically. `isSaveMonstersValid` (`src/engine/save.ts`) refuses a save with a malformed value in any of them.
- **Log lines are derived, not assigned per role**: `combat.monsterSkillAoe` for an `allEnemies` skill, `combat.useSkillPlain` for a `self`/`allAllies` skill, `combat.monsterSkillOnTargets` (the targets joined with `combat.targetListJoiner`) otherwise; a telegraph with `chargeEffects` writes `combat.telegraphChargeAoe` when its icon before the last fills, and every telegraph writes `combat.telegraphRelease`, a phase `combat.monsterPhase`, the shell `combat.shellBreaks`/`combat.shellReforms`.
- **Why a meter, not a weighted telegraph.** A telegraph that was rolled like any other skill gave one turn of warning and locked its target on the charge turn, so a taunt used after the warning changed nothing. The meter gives several turns of visible warning and a known release turn, picks the target at the release, and lets the party answer with a taunt, a stun, silence or Interpose. The old `executeSkillId`, a finishing blow on one global cooldown, is gone for the same reason: each archetype sets its own `meterLength`, and a telegraph can be an area hit or multi-target.
- **Why a stun never rewinds the meter.** The meter counts the boss's own turns, lost ones included, so a stun delays the release by one turn instead of resetting the warning; that is the cost the party pays for the control and the benefit it gets.

## 6. Secondary combat animation contract

Secondary damage, reactions and automatic summons show their own visual when they take
effect. A poison tick, reflected hit or counterattack is a separate visible result, rather
than only an HP change in the log. Runtime playback and Combat Effects use the same
presets, positioning and cue timing. The runtime and editor data layout is described in
[the developer guide](./developer-guide.md).

### Scope

Secondary animation coverage includes:

- Damage over time: Poisoned I–III, Burning, Acid Burn, Bleeding, Agony and Hexed.
- Deep Wound I–II damage triggered by a landed hit.
- Damage reflection from Riposte, artifacts and abilities using the shared reflection hook.
- Engaged I–III counterattacks.
- Storm-Empowered I–III additional area damage.
- Venomcraft bonus damage.
- Automatic damage from Thunder Totem, Crown of Destruction and Lodestone.
- The additional Shadow Clone II created by Afterimage.
- The summon components of Call the Warband, Gets Up, Bat Swarm and Unhurried.

Preserve combat amounts, damage types, targeting, hit chances, cooldowns, turn order, random draws and summon limits. Animations present already-resolved results. They do not turn secondary damage into a new attack, trigger additional combat hooks, or change how reflection and damage-over-time mechanics resolve.

Food and satiety changes, room events, audio, movement of character sprites and redesigns of existing primary attacks are outside scope. Command shows the commanded summon's skill animation. Healer Spirit and Recall Totem have no unused basic-attack animations.

### Presentation rules

#### Position and direction

Use the existing bottom-based coordinate system for every new visual:

- `Position Y = 0` places the last row of the animation frame on the shared bottom sprite row.
- Negative Y raises the frame; positive Y lowers it.
- Increasing frame height grows upward while keeping its bottom position.
- Transparent rows at the bottom still count toward frame height.
- Position X keeps its current attack-relative direction. Target-only outcome overlays retain the renderer's existing orientation.

Use actual combatant IDs and the silhouette displayed for the event. An owner and a summon occupying the same slot are distinct participants. Use the participating summon when it deals or receives an effect; use the owner/caster when the effect is a summon appearance on that caster.

Keep the existing battlefield clipping boundary. Author every shipped reaction so it is visible on short normal monsters, characters, summons, elites and bosses. Do not compensate for a taller target by moving the effect back to the target's vertical centre.

#### Timing and event identity

Every successful secondary result produces one visual cue per affected recipient. The cue belongs to the log entry that records that result and plays within its existing combat session.

- A damage-over-time tick plays when that status actually removes HP, not merely because a new round starts.
- A wound, reflect or follow-up plays after the triggering hit's impact, in the order in which its result is logged.
- A counterattack plays in the counterattack's own session after the triggering hit.
- Additional cues on the same recipient retain their order. Different recipients may animate in parallel under the existing reveal scheduler.
- Reaction overlays have impact timing; they do not introduce a second approach or wind-up animation.
- Skip, resize, session completion and cached battlefield redraws must not leave stale pixels or replay completed effects.

Do not add extra random calls for visuals. Replaying or skipping animations must not resolve a mechanic again.

#### Successful changes and suppression

Damage visuals require actual HP loss. A fully immune hit, skipped conditional effect, failed proc, nonexistent target or wholly unapplied overkill produces no new reaction overlay. Existing miss and immunity markers remain unchanged.

Summon visuals require a successful spawn. A failed proc, reached cap or invalid spawn produces no summon cue. A lethal damage result must display its visual against the living silhouette before the death/tombstone presentation takes over. Preserve existing revival and monster health-bar transitions; an actual HP loss followed by revival still qualifies as a damage event.

### Coverage and visual selection

| Mechanic | Trigger and recipient | Shipped visual | Required behavior |
| --- | --- | --- | --- |
| Poisoned I–III | Each damaging tick; status bearer | `poison` | One target overlay per status tick. Stack scaling changes damage, not the number of cues. |
| Burning | Each damaging tick; status bearer | `burn` | A brief flame pulse at the bearer. |
| Acid Burn | Each damaging tick; status bearer | `poison` | Reuse the poison reaction. |
| Bleeding | Each damaging tick; status bearer | `bleed` | A short bleeding pulse. |
| Agony | Each damaging tick; status bearer | `burn` | Animate the damage component; do not emit a second visual for an unchanged stat modifier. |
| Hexed | Each damaging tick; status bearer | `hexed` | A violet curse sigil contracts and breaks apart on the bearer; no projectile from the bearer to itself. |
| Deep Wound I–II | Each additional wound damage result; wounded actor | `deep-wound` | A dark crimson slit tears open and releases falling droplets, separate from the primary hit and any status-application animation. |
| Status reflection | Damage returned; original attacker | `reflect` | The bearer is the source and the original attacker is the recipient. Keep one result and one cue. |
| Artifact/ability reflection | Damage returned by its hook; original attacker | `reflect` | Do not merge a separate hook result with the status/passive reflection result. |
| Engaged I–III | Each landed counter hit; counter target | `counter` | Preserve the existing damage flash and show the counter visual once per affected enemy. |
| Storm-Empowered I–III | Each additional area-damage result; affected enemy | `storm` | A target lightning burst on each recipient; retain the original attack visual separately. |
| Venomcraft | Successful bonus-damage result; poisoned target | `poison` | Show the additional poison damage separately from the primary attack. |
| Thunder Totem | Automatic damage result; selected enemy | `storm` | The equipped bearer is the source. Visual styling does not change the mechanic's existing damage type. |
| Thunderous Aura | The hit of its blast; each enemy struck | `storm` | The bearer is the source. |
| Crown of Destruction / Lodestone | Automatic damage result; selected enemy | `impact` | Animate every applied automatic hit; any successful poison application remains a separate status cue. |
| Afterimage | Successful extra clone spawn; Ninja owner | `smoke` | Animate only the newly spawned passive clone event. The original skill's summon cue remains separate. |
| Call the Warband / Gets Up | Successful summon component; summoner | `summon` | Keep the summon component's cue separate from the skill's other effects. |
| Bat Swarm | Successful summon component; summoner | `smoke` | One cue for the component invocation even when several adds spawn. |
| Unhurried | Successful summon component; summoner | `summon` | One cue for the component invocation even when several adds spawn. |

For a summon component, emit one cue when at least one requested add was created. Do not emit one duplicate caster overlay per add. Independently executed summon components remain independent events.

#### Reaction presets

Reuse existing presets wherever the table selects one. Do not change an existing preset's phase, placement, palette or geometry to make it fit a new reaction.

- `reflect`: a compact muted metal/white spark contracts at the recipient, making returned damage visible without a new beam across the battlefield.
- `counter`: a separate slash-shaped impact preset, visible on incoming and outgoing counterattacks. The primary `slash` preset retains approach timing.
- `hexed`: violet fragments gather into an angular curse sigil above the baseline, contract inward, then break apart. Its geometry and palette are distinct from `debuff`; status application remains independently configurable.
- `deep-wound`: a narrow dark crimson slit opens vertically, widens briefly and releases droplets toward the baseline as it closes. Its geometry is distinct from `bleed`. Both ranks share the preset; rank and damage do not multiply cue count.

These presets use target placement and impact timing. Their authored frame dimensions,
frame counts, offsets and reveal durations are defined by `frames`, `offsetX`, `offsetY`
and `ticks` in their `data/combat-fx.json` records, and remain editable in Combat Effects.
Do not copy those tuning values into mechanics or another catalog.

Reusing a preset does not change its duration.

### Data contract

#### Reaction defaults

The `reactions` mapping table in `data/combat-fx.json` defines these defaults:

| Mechanic family | Default preset |
| --- | --- |
| `damageOverTime` | `impact` |
| `woundOnHit` | `deep-wound` |
| `reflectDamage` | `reflect` |
| `counterAttack` | `counter` |
| `onHitAoeDamage` | `impact` |
| `bonusDamage` | `impact` |
| `autoDamage` | `impact` |
| `passiveSummon` | `summon` |

Keys describe engine mechanic families, not content IDs. Each key is required and accepts a preset ID or `null`. Every referenced preset must use target placement and impact timing. `null` disables that family's default visual.

The single reflection mapping covers status, passive, artifact and shared ability reflection. Reflection has no per-source override, so combined reflection results have an unambiguous selection rule.

#### Content overrides

Use `animation?: string | null` on nested effect records wherever the mechanic already has its own record:

- `status-effects.json`: damage entries in `perTurnEffects[]`, plus `woundOnHit`, `counterAttack`, and `onHitAoeDamage`. Healing ticks keep their existing outcome selection.
- `artifacts.json` and `abilities.json`: effects with `kind: "autoDamage"`.
- Existing summon skill effects in `monster-skills.json` retain their existing `animation` field.

Scalar passive mechanics use `bonusDamageAnimation` and `secondCloneAnimation` on the class's `passiveSkill` record. Apply these to the corresponding generated damage/spawn event; do not hardcode class IDs in engine code.

Selection is explicit and consistent:

1. An explicit content override selects that preset. An explicit `null` stops selection and emits no animation.
2. Without an override, a damage-over-time tick uses the existing status mapping if one is present, including the current application mapping for that status.
3. Otherwise, use the matching `reactions` default. A null default emits no animation.

This fallback is specific to secondary-event paths. It does not alter existing primary skill, item, basic-attack or status-application selection rules.

Damage-tick overrides follow the coverage table, including `hexed` on Hexed's damage tick. Configure both Deep Wound ranks' nested `woundOnHit.animation` as `deep-wound`, Storm-Empowered's nested area damage as `storm`, Venomcraft's bonus as `poison`, Afterimage's extra clone as `smoke`, and the automatic damage sources as listed above. The named monster summon components use their coverage-table presets; other intentionally suppressed effects remain suppressed.

#### Validation and compatibility

Validate reaction keys, preset references and override types at load and save time. A reaction context must reject projectile, beam and approach presets, even where a general damage effect would otherwise accept them. Status application and damage ticks remain separately configurable.

Deleting or renaming a preset must account for the reaction defaults and every content override. A save must reject dangling references with the offending catalog and field identified. Preserve unrelated mappings and edits when merging a stale editor draft; reaction fields use the same conflict protections.

Existing saves and logs without secondary visual cues must continue to load. Loading a save does not retroactively add cues or replay historical reactions. No save-format bump is required solely for optional presentation metadata; a serialized contract change discovered during implementation must be handled through the existing migration workflow.

### Combat log and renderer integration

Keep cue metadata separate from mechanical resolution:

- For direct secondary hits that already have `hit` metadata, such as counterattack and generated bonus damage, attach the actual `sourceId` and selected impact `visual` to that hit. Preserve existing flash behavior. Do not also attach the same animation as a separate `effect` cue.
- For damage results that currently have no hit metadata, such as status ticks, wounds and reflection, attach an `effect` overlay cue to the existing result log. Do not manufacture a new direct hit to obtain a visual. These paths gain an overlay without changing hit counters, flash rules, proc eligibility or damage classification.
- For the passive clone and monster summon components, attach an `effect` cue to one successful spawn log for that component invocation. Do not add extra narrative log lines solely to carry animation.

Both scaled automatic damage and the flat automatic-damage branch must be covered. Source/recipient attribution must remain correct when both are player-side, when a summoned unit is involved, and when the source dies before its queued visual finishes.

The UI reads already-resolved results and snapshots. It never mutates HP, reapplies a status or re-runs a proc to build an animation preview.

### Editor requirements

The **Reactive effects** mapping group contains every `reactions` key, with readable labels, a preset selector, **No effect**, and **View**. The selector lists only target/impact presets.

The **Reaction overrides** group exposes the applicable status, passive and equipment records. Labels must distinguish **Status application** from **Damage tick**, and explain which mechanic a nested override controls. Show inherited mappings as **Game default**, distinct from **No effect**.

Preset editing, frame resizing, Position, copying/parsing, saving and playback continue to use the same renderer as the game. Reaction previews show an impact overlay without an invented projectile approach or automatic damage flash. A counter-hit preview may include its existing damage flash.

Editing a tick override must not silently change status application. Editing a reaction default must not overwrite explicit overrides. Reaction references participate in preset usage checks, rename/delete validation, conflict detection and reload/save protection.

Character and normal-monster preview selectors are used for authoring reactions. Elite, boss and summon silhouettes must be covered by runtime integration tests; expanding editor participant selectors is outside scope.

### Acceptance criteria

| ID | Scenario | Expected result |
| --- | --- | --- |
| AC01 | A bearer loses HP to each listed damage-over-time status | Its configured tick overlay appears once on that bearer. Applying the status remains a separate event. |
| AC02 | Poison stacks increase the tick amount | One cue represents the resolved tick, regardless of stack count. |
| AC03 | A primary hit triggers either Deep Wound rank | The primary hit appears first, followed by exactly one `deep-wound` overlay for the additional HP loss. |
| AC04 | Riposte or artifact reflection returns damage | The overlay appears on the original attacker. Status reflection remains one cue; a separate artifact result remains separate. |
| AC05 | Engaged counters one enemy or all enemies | Each landed counter shows `counter` and its existing flash on the actual recipient. |
| AC06 | Storm-Empowered or Venomcraft adds damage | Every applied additional result gets the specified overlay/impact visual without replacing the original attack. |
| AC07 | Each named automatic damage source activates | Its actual recipient receives the configured visual. Both flat and scaled engine branches are exercised. |
| AC08 | Afterimage successfully creates Shadow Clone II | One smoke cue appears on the owner; a failed proc or reached cap emits none. |
| AC09 | Each named monster summon component creates one or several adds | One caster cue appears per component invocation. Zero successful spawns produce none. Other skill effects keep their visuals. |
| AC10 | A conditional effect is skipped, a target is immune, or damage removes no HP | No additional damage overlay is emitted; existing miss/immunity feedback remains. |
| AC11 | A reaction kills its recipient, revives a guarded actor or advances a monster bar | The reaction is visible with the correct participant and snapshot; existing death/revival/bar behavior is preserved. |
| AC12 | Owner and summon share a slot | The correct participant supplies the silhouette and receives the cue; completed visuals do not transfer to the next occupant. |
| AC13 | Short/tall participants, reverse attacks, resized frames and signed Y offsets are used | Frame bottoms follow the shared baseline; shipped effects remain visible within the battlefield. |
| AC14 | Two secondary events affect the same target, or one event affects several targets | Same-target results remain readable in order; multi-target results retain their recipient IDs and complete without stale pixels. |
| AC15 | A mapping/override is null, inherited, renamed, deleted or concurrently edited | Selection and validation follow the data contract; saves preserve unrelated edits and reject conflicts or dangling references. |
| AC16 | The player skips, resizes, saves or loads during/after reveal | No gameplay result repeats, no historical event is retroactively animated, and no overlay remains after its lifetime. |
| AC17 | Combat is run with the same seed before and after animation integration | Gameplay outcomes and random-number consumption match; only presentation metadata and reveal duration may differ. |
| AC18 | Hexed ticks and either Deep Wound rank trigger in runtime and editor playback | Hexed uses the violet `hexed` sigil and Deep Wound uses the crimson `deep-wound` slit/droplets. Both have distinct authored geometry, target/impact timing and their data-defined bottom offsets; neither substitutes `debuff` or `bleed`. |

### Verification

Engine tests cover cue presence and absence, source and recipient IDs, and unchanged
mechanical results. Reveal and renderer tests cover ordering, impact-only timing,
lifecycle cleanup, shared slots and baseline placement. Editor tests cover reaction
defaults, overrides, reference validation and concurrent saves.

AC17 requires a seeded before/after gameplay comparison or equivalent mechanical and
random-draw assertions; an animation-presence assertion alone is insufficient. Runtime
and editor playback should also be inspected for readability. The verification commands
are `bun test`, `bun run typecheck`, `bun run docs:sync --check` and `bun run build`.
