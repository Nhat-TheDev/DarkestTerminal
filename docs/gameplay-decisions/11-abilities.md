# §11. Abilities (meta-progression)

*(section 11 of `00-index.md`)*

`data/abilities.json` is the authoritative catalog; the tables in §11.2 are
generated from it. Engine logic lives in `src/engine/memory.ts` (the rules of a slot's Memory), `src/engine/profile.ts`
(the file it is kept in), `src/data/abilities.ts` (catalog, levels and the drop roll), `src/engine/artifacts.ts`
(shared effect hooks), `src/engine/abilityFight.ts` (what an ability does in a fight), `src/engine/abilityCounters.ts` (its counters),
`src/engine/abilityFollowUp.ts`, `abilityStrikes.ts`, `abilityAnswers.ts` and `abilityShell.ts` (what it adds to an action,
hits of its own and second actions, what follows an enemy's action, the stone shell), `abilitySaves.ts`, `abilityWeb.ts`,
`abilityDrill.ts`, `abilityOrders.ts`, `abilitySeals.ts` and `abilityPull.ts` (preventing a fall, Threads, the drill,
orders, Seals, the pull), `src/engine/combatHits.ts` (`alwaysHit`), `src/engine/victoryRewards.ts` (drops and
Stardust on an Elite or Boss kill) and `src/engine/postBoss.ts` (the stages after a guard, the rest stop among them). UI lives in
`src/ui/partySelect.ts`, the Memory screens in `src/ui/screens/` and the reward screen
(`src/ui/screens/rewards.ts`).

What an Ability is, vs. an Item, vs. an Artifact:

| | Item | Artifact | **Ability** |
|---|---|---|---|
| Nature | Consumable | Permanent relic for 1 run | **Permanent talent, persists *across* runs** |
| Slots | Inventory count | Up to 3 per character | **Exactly 1 per character, no more** |
| When chosen | On pickup, used freely | On pickup, immediate equip/discard | **Before the run starts**, at character select; changed at the rest stop for Stardust |
| Where it "lives" | `GameState.inventory` | `Character.equippedArtifacts` | **The save slot's profile file, outside any single run's save** |
| Lost when | Used up | Party wipe (with the run) | **Not on a wipe** — a copy goes when the player lets it go, or New Game overwrites the slot |
| Rarity | None | Common/Rare/Unique/Epic | **Common/Rare/Unique/Epic** (reuses `ArtifactRarity`) |

Ability state outlives a single run but belongs to one save slot. A run's
save (`SaveFile`, `src/engine/save.ts`) is destroyed on permadeath
(`deleteSlot`); the slot's profile deliberately is not, and the next run
started in that slot picks it up.

---

## 11.1 Mechanics

### Data structure

Reuses `ArtifactRarity` (`src/types/items.ts`) as-is, no forked rarity type.
Reuses the exact `ArtifactEffect` union (`src/types/items.ts`) minus
`curseAggroBoost`, which stays exclusive to cursed Artifacts — Abilities
are never cursed. That union includes `alwaysHit` (§11.1.1),
`debuffResist` (§11.1.2) and `statBoost` on `magicPower`/`speed`, which
Abilities and Artifacts share (`07-items-artifacts.md`). On top of that, Abilities get 1 thing Artifacts
don't have:

- `statBoost` on `aggro`, which `ArtifactEffect` reserves for the
  cursed-only `curseAggroBoost`. It is the same flat/additive/permanent
  modifier `statBoost` already is — `recomputeCharacterStats`
  (`src/engine/party.ts`) sums it beside the other stats.

```
AbilityOnlyEffect =
  | { kind: "statBoost"; stat: "aggro"; amount: number }

AbilityEffect = Exclude<ArtifactEffect, { kind: "curseAggroBoost" }> | AbilityOnlyEffect
```

#### Level scaling of flat effects (`minPercent` / `offenseMultiplierPercent`)

A flat number that is strong at level 1 is negligible at level 100, so `statBoost` carries an optional floor that only
`data/abilities.json` entries set:

- `statBoost.minPercent` (`attack`/`defense`/`maxHp`/`maxMp`/`magicPower`): the boost is the larger
  magnitude of `amount` or `round(base * minPercent / 100)`. `base` is the character's base value for that stat — class
  base plus level growth (`characterBaseStats`, `src/engine/party.ts`), before any Artifact, Ability, status effect or
  Exhausted modifier — so equipment or a buff can't inflate an Ability's own scaling. Not used for `aggro`/`speed`:
  they don't grow with level, so a flat bonus never goes stale. Shipped values: each ability's `minPercent` in
  `data/abilities.json`.

Note: this deliberately produces 2 union members both tagged
`kind: "statBoost"` (the `ArtifactEffect`-derived one, covering 6 stats,
plus the `aggro` one) rather than 1 merged variant — valid TypeScript, and
any code narrowing on `effect.kind === "statBoost"` just sees the union of
both shapes (`stat` becomes the full 7-literal set in practice). Kept this
way so `ArtifactEffect`'s `statBoost` never names `aggro`, which stays a
cursed-only stat for Artifacts.

```
AbilityDefinition {
  id: Id
  name: string
  description: string
  rarity: ArtifactRarity
  archetypeIds?: Id[]        // the guards that drop it; a common has none
  effects: AbilityEffect[]   // at +0; one or more
  levels: { effects?: ..., adds?: AbilityEffect[] }[] // one entry for each of the levels +1 to +5
}
```

An Ability's `id` is its `name` in kebab-case with apostrophes dropped
(`Leech's Thirst` → `leechs-thirst`), and is what profiles and saves store.

`Character.equippedAbilityId?: Id | null` — set at character select and changed only at the rest stop
(see "Changing a hero's ability"). `Character.equippedAbilityLevel`
is the level it is carried at, which follows Memory. The
`ArtifactEffect`-derived part of `AbilityEffect` applies through the exact
same engine hooks Artifacts already use (`src/engine/artifacts.ts`) — those hooks scan
`equippedArtifacts` plus the 1 `equippedAbilityId`. `alwaysHit` has its
own hook (§11.1.1), and the kinds of §11.1.3 have theirs. What Artifacts and abilities share is the effect kinds: an
ability declares no rules and no limits (cooldown, count per room, threshold), so it does not run on the Artifact rule
runtime.

#### 11.1.1 `alwaysHit` — pre-empts the game's own hit/proc rolls

Before either of the 2 places the combat engine rolls dice to decide
whether something lands, **roll the wearer's `alwaysHit` chance first.** On a hit, skip the
roll that was about to happen and treat it as an automatic success. On a
miss, fall through to that roll exactly as if `alwaysHit` didn't exist —
it can only ever help, never hurt.

The 2 roll points it intercepts, both in
`applySkillEffects` (`src/engine/combatCast.ts`):

1. **The hit roll** (`rollHits`, `src/engine/damageMath.ts`) —
   rolled once per enemy the wearer targets (skipped entirely for
   ultimates, which already always hit — `04-fear-combat.md` §4.1 — so
   `alwaysHit` has nothing to add there). A single-target skill only ever
   has 1 enemy in its target list, so this looks like "once per skill
   use" for those, but it's the identical per-target mechanism an AoE
   skill uses to roll separately for each enemy it hits (`04-fear-combat.md`
   §4.1) — not a coarser, once-per-activation check. The roll weighs the
   wearer's accuracy against the target's speed, then Fear
   (`getFearAccuracyPenalty` — `04-fear-combat.md` §4) and status accuracy
   penalties (§4.4), so a Calm wearer can miss too and `alwaysHit` has value
   at every Fear tier. It adds nothing only when the hit is already certain:
   accuracy far enough above the target's speed, and no penalty.
2. **The per-effect chance roll** (`effect.chance` on a `SkillEffect`,
   checked once per effect per target inside `applySkillEffects`) — this
   is what gates most class skills' debuff/status-application effects
   (`data/classes.json`, e.g. a Rogue's stun/weaken chance), rolled
   **independently for every qualifying effect on every target**, at the
   exact same per-target granularity as point 1 above — so a
   multi-target or multi-effect skill re-rolls `alwaysHit` fresh each
   time, exactly like the underlying roll it's guarding already does. For a
   harmful status on the other side, the chance being rolled already
   carries the accuracy bonus (`04-fear-combat.md` §4.5).

**Explicitly out of scope** (not intercepted, to keep the mechanic's
footprint to the 2 rolls actually named "hit" and "debuff chance" in the
game's own vocabulary, not every % roll anywhere in the engine):
the *target's* own `dodgeChance` roll against the wearer's attack (that's
the target's evasion, not the wearer's accuracy); any Artifact/Ability
`poisonOnHit`-style on-hit rider, which resolves through its own
dedicated engine hook (`07-items-artifacts.md` §7.2), not through
`SkillEffect.chance`; and monsters' rolls (this only ever applies to a
Character wearer's own actions, mirroring how every other such effect
in this system is scoped to "the exact character wearing it").

Only ever relevant on the wearer's own turn, and only for skills that
target an enemy — never rolled for heal/buff effects aimed at allies
(`applySkillEffects` doesn't roll accuracy for those to begin with).

With `on: "watched"` it takes no roll: the bearer's own action cannot miss the enemy they watch (§11.1.3), and no
effect chance on that enemy can fail, those of an effect with a target of its own included. An item, a channel pulse, a
free cast and a Command still roll. The enemy's own stun resistance and immunities still apply.

Artifacts can carry `alwaysHit` too. Every equipped Artifact and the
Ability count as independent sources, combined as the chance that at least
one succeeds (`alwaysHitChance`, `src/engine/artifacts.ts`).

#### 11.1.2 `debuffResist` — lowers how often enemy debuffs land

A relative reduction of the land chance of every **harmful** status an enemy
skill applies to the bearer. A 60% status against `debuffResist 30` lands
`60% × (1 − 30%) = 42%` of the time.

- **What counts as harmful:** any status for which `isHelpfulStatusEffect`
  (`src/engine/statusRoles.ts`) is false — stuns, damage-over-time, accuracy
  penalties, vulnerabilities, negative stat mods. A skill that applies several
  statuses at once (`alsoApplyStatusEffectIds`) is one application: it lands or
  is thrown off whole, and counts as harmful if any of them is.
- **Guaranteed statuses are reduced too:** an `applyStatusEffect` with no
  `chance` counts as 100%, so `debuffResist 30` makes it land 70% of the time.
- **One draw:** the roll that decides the application also decides the log line.
  When it fails but would have passed without the Ability, the log reads
  "{target} throws off {status}."; a status that would have missed anyway logs
  nothing. No RNG is drawn when the bearer has no `debuffResist`, so a
  bearer without it leaves the seeded stream untouched.
- **Stacking:** Artifacts can carry `debuffResist` too, and the Acolyte's
  passive (Devotion, `debuffResistPercent` per rank in `data/classes.json`)
  adds one more source for an Acolyte bearer. Each equipped Artifact, the
  Ability and the passive scale the land chance down on their own, so they
  combine as `1 − Π(1 − pᵢ)` (`debuffResistPercent` and `combinePercents`,
  `src/engine/artifacts.ts`; `passiveDebuffResistPercent`,
  `src/engine/combatHits.ts`) and never reach 100% from sources below 100%.
- **Scope:** only enemy skills acting on a Character inside combat, at the
  same call site as `alwaysHit`'s per-effect roll (`applySkillEffects`,
  `src/engine/combatCast.ts`). Statuses from events, hunger, items or allies are
  untouched, and it is unrelated to `fearResist`, which scales fear gain.
- **Calibration:** the Rare that carries the kind also sends the status back. There is no same-kind Artifact to anchor
  its number to.

#### 11.1.3 Ways of fighting

These kinds read the fight itself. An ability or an Artifact can declare them, with these exceptions. `answer`,
`answerAimed`, `answerStatus`, `counterBlast` and `counterBlastToAll` work on an ability only: an Artifact that declares
one loads and it does nothing. An Artifact's `stoneShell` forms a shell, but shards fly only when the ability declares
`stoneShell`. `holdStatus` and `shareDebuffResist` fail to load on an Artifact.

**An action** is a basic attack or a skill the hero queued. An item, a channel pulse, a free cast, an echo and a reaction
are not one, and neither is a turn lost to a stun: none of them uses anything up. A Command is an action: the minion's
takes `output` and `statusTurns` and uses up what was waiting, but its hits are the minion's, so they take no direct
damage, and it is not counted. A **damaging action** is one that landed a damaging hit, and counts once however many it
landed.

**A dodge** is a won dodge roll (a status's and a passive's included), an Artifact's evasion, a struck afterimage, or a clone taking a blow
aimed at a hero, the clone's owner or an ally, even if the blow then misses the clone. An attack that misses on accuracy
is not one, and neither is a blow aimed at the clone itself.

**Helping.** An ally is helped when the hero's own skill reaches it with a heal (also at full HP), a helpful status, a
shield, a cleanse, MP or less Fear. A summon is not an ally here, and an effect that failed its roll gives nothing. A
basic attack, an item, a channel pulse and a commanded minion help nobody.

**Acting twice.**

- `repeatAction`: every `every`th action the hero carries out happens twice. Commands count; a lost turn and an item do
  not. The second time costs no MP, HP, use or cooldown, rolls its own accuracy, critical hits and effect chances, and
  takes the output, direct damage and party resource strength of the first. Damage, healing, shields and restored MP come at `percent` strength;
  a shield already held is only topped up to that size, so one nothing has touched gains nothing. Other effects land as usual, except a status that costs a turn,
  which does not come twice, and a stack that would complete one stays behind. A single enemy that fell is replaced by a random one; a fallen ally, or no enemy left to
  target, means no second time. Nothing follows from it: no on-hit status of a coating, passive or Artifact, no
  lifesteal, MP recovery, Gear for the cast, Focus, Fervor, Toxicity, echo, clone, stack burst, self-damage or Artifact
  event, and no counter. A kill by it is the hero's, and gives what a kill gives, such as Gear or healing on a kill. A summon, a Command, a change of shape, a form, a channel, thrown dice, a bomb or
  a mine, a detonation, Overwatch and a status that stands for one hero are not repeated: a basic attack at a random
  enemy follows instead, at the same strength. The skill list says on each row which of the two is due.
- `repeatKeepsReady`: a skill that happens twice starts no cooldown, a shared one included. One that a basic attack
  follows, or whose second time finds nobody, starts its cooldown as usual.

The count of actions shows where a counter does.

**An afterimage.**

- `afterimage`: each action leaves one, and there is never more than one; an item and a lost turn leave none. It stays
  until it is struck. An enemy action that would hit the bearer rolls `chance` once for that hero, however many blows it
  makes, after the hero's own dodge has failed; an attack that cannot be dodged ignores it. A won roll spends it, and the
  hero has dodged. It takes that one blow, and the rest of the action can still hit. An action whose only blow it took
  hit nobody.
- `afterimageForAllies`: it can take a blow meant for an ally, after the ally's own dodge, on a roll of this effect's
  own `chance` in place of the bearer's. The ally has dodged, not the bearer. A summon is not an ally.
- `afterimageRepeat`: once the enemy's action is over, a struck afterimage repeats on the attacker alone the bearer's
  last action that landed a damaging hit, at `percent` strength and as `repeatAction` casts it, at the skill's normal rank
  and with the power the bearer has at that moment, spending nothing stored. The attacker is whoever struck the afterimage,
  an ally striking first for the skill's user included. What cannot be done twice is left out, and
  where no damage remains a basic attack follows instead. A Command's hits are the minion's, so it is never the one
  repeated. With no damaging action yet, nothing happens; an attacker that fell or cannot be targeted is not answered.

The afterimage shows where a counter does, and a fallen bearer's takes nothing.

**A stone shell.**

- `stoneShell`: the fight begins with a shield of `percent` of base max HP. It is an ability's shield under the shared
  shield ceiling (`07-items-artifacts.md`), formed after the Artifacts' own, so the two limit each other: the shell is what the ceiling had room
  for, and with no room at the start there is no shell that fight. It is broken once damage has used it up, from any
  source. It is whole again when the `regrowRounds`th round after that begins, or the first later round with room for it.
  A fallen bearer grows nothing. While it is broken, output is `outputPercent` higher.
- `shellShards`: a breaking shell deals `percent` of the bearer's higher offense to every enemy, as `answer` does. A
  shell an enemy's action broke throws them once that action is over, before an afterimage repeats and the answer. A
  fallen bearer throws none.
- `shellRelease`: a basic attack that lands breaks a shell that still stands and adds `percent` of what was left to each
  shard. These shards take the attack's output. A miss keeps the shell, and so does having no enemy to strike.

The shell's HP shows where a counter does, and the basic attack's row says when it would break the shell.

**Thorns.** A counter filled by `hitTaken`, so a Thorn grows after the enemy action that hit the bearer, once however
many hits it had. That action is still answered with the old share.

- `counterReflect`: `reflectDamage` sends back `percent` more for each point held.
- `reflectForAllies`: a hit on another hero sends back `percent` of everything the bearer's own reflection would, the
  ally's own reflection aside. The damage and a kill are the bearer's. A fallen bearer sends nothing.
- `blastShield`: a `counterBlast` also shields the bearer for `percent` of base max HP, under the shared shield ceiling.
- `blastKeeps`: `percent` of what the blast spent stays in the counter, rounded down.

An effect whose kind starts with `blast` fails to load without a `counterBlast` beside it.

**Souls.**

- A `counter` filled by `heroStruck` gains once a round for each hero, the bearer included, whose own action hit an
  enemy. A Command's hits are the minion's and count for nobody. It gains after what the action releases.
- A `counterBlast` with `spends` is due from that many points and takes exactly those.
- `blastHeal`: the bearer heals for `percent` of the HP the blast took from all enemies, overkill left out.
  `blastHealShare`: every other hero recovers `percent` of that heal.
- `counterSave`: another hero who would fall in a round stays at 1 HP, for `amount` points, `step` more with each save
  of the fight. It takes any damage of the fight, damage over time included, and not starvation. A revival status goes
  first. A hero just saved takes no more damage until the action or the tick is over, so one attack costs one save.
  Too few points save nobody, and two who would fall are served in the order the damage reached them.

**Heat.**

- A `counter` filled by `action` gains after each action the bearer carried out, Commands included, and after what that
  action releases, so the basic attack that breathes stores the first Heat of the next breath.
- A `counterBlast` with a `damageType` deals damage of that type, from the bearer's higher offense.
- `blastBurst`: what the status still holds on an enemy drains at once, before the blast strikes. A kill is the bearer's.
- `blastCleanse`: `count` harmful statuses come off each other hero, one that costs a turn first, then the one with the
  most turns left.
- `blastAllyStatus`: each other hero takes the status.

**The Font.**

- A `counter` filled by `partyMpPaid` gains `amount` percent of the MP any hero really paid, the bearer included. What
  a discount or a free skill left unpaid adds nothing.
- `fullCounterFree`: with one fill held, the bearer's next skill with an MP cost is free and has that much more output.
  A basic attack and an item leave the counter full. A free skill takes no Artifact discount and still costs its HP.
- `freeNextAlly`: after that skill, the next other hero to use one with an MP cost pays nothing. They are shown the
  normal price when they choose and must be able to pay it.
- `counterFills`: the counter holds `count` fills. A use at two or more spends two and frees the next skill of every
  other hero; a use between one and two spends one and keeps the rest.

**Orders.**

- `ignoreFearPenalty`: Fear lowers neither the bearer's accuracy, their damage nor their ultimates. Full Fear can
  still take control of them.
- `order`: after each action the bearer carries out, the next other hero to carry one out has `percent` more output
  and takes no accuracy roll, this round or a later one. Statuses with a chance still roll it. A Command's minion has
  both. A lost turn or an item leaves the order waiting, a new order replaces it, and a fallen bearer's order is gone.
- `orderEasesFear`: the hero who carries an order out loses that much Fear.
- `orderToAll`: once `every` orders have been carried out, the next one waits for every other hero, one action each.
  Those do not count toward the next `every`.

**The drill.**

- `drillStep`: the steps follow each other in the order listed, one for each action the bearer carries out, Commands
  included. An item or a lost turn leaves the drill where it is. A drill lists `strike`, `guard` and `mend` once each.
  `strike` adds `percent` direct damage to its action. `guard` starts once its action is over, takes `percent` off
  direct hits on the bearer and ends as their next turn comes, stunned or not. `mend` recovers `percent` of base max HP
  once its action is over.
- `drillShare`: the most wounded other hero also has the Guard and the Mend, at `percent` strength, the Mend from their
  own base max HP. The Guard picks them even when nobody is hurt. A fallen bearer's Guard is gone for both.
- `drillFinale`: a full drill is one turn longer, and that turn holds every step.

**The opponent.**

- `opponent`: the enemy the bearer's own action hit, the first of them unless the current one is among them. An action
  that hits nobody changes nothing. It builds 1 Form as each round ends while it stands, up to `limit`. A new opponent
  starts with no Form; a fallen one's Form is kept until the next is taken.
- `opponentDamage` and `opponentMitigation`: `percent` for each Form, on the bearer's direct hits on the opponent and on
  its direct hits on the bearer, under the shared caps.
- `opponentCooldown`: at full Form, each round's end takes `turns` more off the bearer's cooldowns.
- `opponentKeeps`: a new opponent costs `cost` Form instead of all.
- `opponentShare`: the other heroes' actions gain `percent` of the bearer's `opponentDamage` against the opponent.
  Summons gain nothing.

**Threads.**

- `web`: each action of the bearer's own that hits leaves one Thread on each enemy hit, however many hits it had. At
  `count` the web closes: the enemy takes `percent` of the bearer's higher offense, and a normal enemy is put under
  `statusEffectId`, an Elite or Boss under `guardStatusEffectId`. That enemy then needs one Thread more. It gathers none
  while under either.
- `webFromAllies`: for each enemy, the first other hero whose action hits it in a round leaves one too. Summons leave
  none.
- `webExposure`: an enemy under either status takes `percent` more direct damage from everyone, under the shared cap.

A status with `actsLast` puts its bearer at the end of the round's turn order, except a Boss whose telegraph comes due.

**The pull.**

- `drag`: as each round starts, the bearer strikes one enemy for `percent` of their higher offense and leaves it under
  `statusEffectId`, which makes its single-target actions aim at them this round (the first target of one with
  several). It takes the enemy left alone longest, ties by the order they stand, and never one taken last round. An
  enemy that cannot be targeted is passed over. A forced target a status declares comes first, a guardian still steps
  in, and a telegraphed attack or an enemy in a duel ignores the pull.
- `dragMitigation`: a pulled enemy deals `percent` less direct damage to the bearer, under the mitigation cap.
- `dragMore`: `count` more enemies are pulled, and an enemy alone in the fight takes `percent` more from the strike.
- `bearStatuses`: an enemy's harmful status aimed at another hero is aimed at the bearer before its roll, and the
  bearer's own resistance decides. From one action the bearer takes each status once. A duel's mark and the statuses
  of a telegraphed attack stay where they were aimed, and so does what an enemy's touch leaves on whoever it met. A
  status that depends on the target's role is the one for the bearer's role.
- `dragPerHarm`: the strike is `percent` stronger for each different harmful status on the bearer.

**Seals.**

- `seal`: as each round begins, before orders are given, a shield of `percent` of the bearer's base max HP goes on the
  bearer and on the other hero with the smallest share of HP, under the shared shield ceiling. It replaces the last
  one, and a hero no longer chosen loses theirs. Artifacts do not see it.
- `sealWard`: a hero whose Seal still holds something throws off the first harmful status of each round, while the
  bearer stands. The ward goes on the first such status aimed at the hero, before its chance is rolled, as an immunity
  does. A status an enemy's touch leaves (`contactStatus`) counts, but a hit that uses the Seal up has already passed it.
- `sealBreakStatus`: the enemy whose blow used a Seal up, an ally striking first for another's skill included, is left
  with the status. Damage over time leaves nobody with it, and a longer one is not cut short.
- `sealCarries`: what is left of an unbroken Seal is added to the next, up to `percent` of the bearer's base max HP.

**Counters** are things an ability stores and then spends or holds: Stance, Footing, Strikes, the Wellspring, Marrow, Blood, Insight, Charge.

- `counter`: fills one by `amount` for each `on`, or by that percent of the MP paid for `mpPaid` or, for `overheal`, of
  the healing of `lifesteal` that full HP turned away. Exactly one effect of
  a counter names its `limit`: a number of points, or with `limitOf` a percent of base max MP or max HP. One enemy action fills it once, however many
  hits or heroes it reached: `hitTaken` for a hero it hit, a shield taking all of it included, and `allyHitTaken` for a
  hero it did not hit while it hit another. `partyHitOrAfflicted` is for an action that hit anyone in the party or tried to
  afflict the bearer: a harmful status of the action got as far as its roll against them, whether it landed, failed, was
  thrown off or met immunity. A fallen
  hero stores nothing. `newAction` is for an action the hero has not used yet in this fight, told apart by skill: a basic
  attack is one action in any shape, a skill that missed counts, and so does a Command, under the Command itself. The
  action is made before it counts, so it gets nothing from its own point. `partyAction` is every action of any hero, the
  bearer's included, counted once it and what follows it are over: a skill that missed and a Command count; an item, a
  lost turn, a channel pulse, a summon's turn, a repeated action and an added strike do not, and neither does an action
  that is not carried out: one that is wasted or fizzles, a lost or cancelled Command, or one cancelled by self-harm. So a basic attack that
  releases the counter strikes with what was held before it, then stores its own.
- `counterOutput`: each point held makes the hero's actions stronger, as `output` does; with `atFull` the percent is what
  a full counter gives, and less than full gives the matching share.
- `shareCounterOutput`: every other hero gains that percent of the output the bearer's `counterOutput` gets from that
  counter, added to their own, while the bearer stands. It is read when their cast is made.
- `counterImmunity`: at the limit, every new harmful status from an enemy is thrown off, the mark of a counter-stance
  and what an enemy's touch leaves included. Those already there stay, and a status from an event or an ally is not stopped.
- `counterBlast`: a basic attack that lands spends the counter, only when full with `needsFull`. For each point it deals
  that percent of the hero's higher offense, physical or magic to match, to every enemy or to the attack's target, which
  passes to a random enemy if that one fell. It takes the output of the attack, cannot miss or be critical, takes no
  direct damage bonus and sets off nothing; a kill by it is the hero's. A miss, or nobody left to strike, spends nothing.
  The basic attack's row on the skill list names it when one is due.
- `counterBlastToAll`: a `counterBlast` of that counter strikes every enemy when the counter is full.
- `blastStatus`: every enemy a `counterBlast` strikes and leaves standing gets `statusEffectId` for `durationTurns`, an
  Elite or Boss `guardStatusEffectId` for `guardDurationTurns` instead. A silencing status for 1 turn lasts through the
  enemy's next turn, whether or not it had acted this round, and a second one before that turn does not add to it.
  Neither status shortens one of its family that has more turns left, such as the Silence of Bind Tongue. Skills and a
  telegraph are untouched by the guard status.
- `counterHeal`: a basic attack that lands gives the counter as HP to the other hero with the smallest share of their
  HP, the first in party order on a tie. The ally's healing bonus and healing reduction apply, no more is given than
  they can take, and the rest stays. It is not a skill's help and sets off nothing. With no wounded ally nothing is
  spent. The heal takes only the counter it needs: what is given divided by the ally's healing multiplier, rounded up.
  What the attack itself drained is stored first. The basic attack's row on the skill list names the ally and the least
  it will heal, counted from what is held before the attack.
- `counterDamage`: more direct damage for each point, on the hero's next damaging action, which spends them all. A
  miss, a heal, an item and a Command keep them. It shares `artifacts.damageBonusCapPercent`.
- `counterShieldAllies`: when `counterDamage` spends the counter, every other standing hero gains a shield of that percent
  of the bearer's base max HP for each point spent. The shield lasts until used up or the fight ends, and shares the shield limit of
  Artifacts.
- `counterMitigation`: less direct damage taken for each point held, with `missingHp` under
  `artifacts.mitigationCapPercent`.
- `counterMp`: a basic attack that lands draws the counter back as MP, after the MP the attack recovers by itself; what
  does not fit stays. A skill's `mpPaid` share and the MP already returned to the hero since paying for it together
  stay under `artifacts.mpRefundCapPercent` of that price. The basic attack's row on the skill list names the draw.
- `fullCounterOutput`: a draw from a full counter makes the hero's next skill stronger, as `output` does. A basic
  attack, an item and a Command leave it waiting; the skill uses it up, landed or not.
- `counterMpShare`: the other hero with the smallest share of their max MP, the first in party order on a tie, recovers
  that percent of what was drawn. A fallen or inert hero is passed over.
- `counterDodge`: each point held raises the `dodgeChance` of the same ability or Artifact, in that one roll; every
  other source of dodge rolls on its own. A dodge empties the counter.

**After a dodge**, besides what waits on it below:

- `actFirst`: the hero is first in the next round's turn order, regardless of Initiative.
- `sureCrit`: the next direct hit of the hero's own action that lands on an enemy is critical, thrown dice and strikes
  past a stack cap included, the first of them only. It waits for that hit however many actions that takes: a miss, a
  heal, an item, a Command, a channel pulse, a free cast, an echo and a reaction leave it waiting.

**The gaze.** A hero whose ability declares `on: "watched"` or `watchedExposure` watches one enemy. After an action aimed
at an enemy, it stays on the watched one if the action hit it, else moves to the first enemy the action hit; an action
that hit none ends it. Hit means the accuracy roll was passed, so a status alone counts. A heal, a buff, a Command, a
channel pulse, a free cast, an item and a lost turn leave it where it is. The gaze goes only to an enemy still standing:
when the watched one, or the first one hit, falls to the action, it passes to the next enemy that action hit, with a new
count, and with none left it ends. It also ends when the enemy falls otherwise. An action is judged by the gaze held
before it. The target list marks the watched enemy `cannot miss` for a skill that rolls against it, except one whose coin
flip can still be lost.

- `statusTurns` with `on: "watched"`: the statuses the bearer's own action puts on the watched enemy last longer, for
  any action, not paid skills alone, as far as `statusTurns` reaches (not a stun, a fuse or a channel; an Elite's or
  Boss's turn cap still holds).
- `watchedExposure`: after an action that hit the watched enemy, it carries the status for `durationTurns`, taking
  `percent` more direct damage for each attack in a row on it, up to `limit`. It counts for every hero's direct hits,
  Overwatch shots, counter-attacks, storm strikes and added strikes included, and for a summon's hits on its turn or
  under a Command and a clone's echo, under `artifacts.damageBonusCapPercent`. Bombs, mines, a summon's death burst,
  items, damage over time and reflected damage do not take it. Each such attack renews it, so it fades once the bearer
  turns away or falls.

**The pack.** These read who else has hit an enemy. A pack hit is a direct hit of another hero's action or channel
pulse, or of any summon's turn (a Command and a new summon's first turn included). A bomb, a mine, a counter, an
Overwatch shot, an echo, an item, a free cast, damage over time and what an ability adds after an action are not one.

- `packHunt`: more direct damage from the bearer's actions against an enemy that took a pack hit since the bearer's last
  action. A Command is an action; a lost turn and an item are not, and keep what is remembered. With `summonsToo` the
  bearer's own summons deal it as well, `packHuntEach` included, but a summon's own hits do not count for itself.
- `packHuntEach`: that much more for each further hero or summon that hit it. Each counts once per enemy.
- `packCall`: after an action of the bearer hit an enemy, the bearer's summons deal that much more direct damage to it
  until the bearer acts again, and so does the next other hero whose action hits it, that action included.

`packHunt` and `packHuntEach` also add to the bearer's Overwatch shots, counter-attacks, channel pulses, storm strikes
and stack bursts, which clear nothing. `packCall` reaches actions and summon hits alone: an ally's channel pulse,
Overwatch shot or counter neither takes nor uses up the call.

The bonus is fixed for each enemy when a cast starts, so the cast's own hits do not change it. A fallen or inert bearer
gives and takes nothing. The target list shows the hero choosing what they would get on each enemy. It shares
`artifacts.damageBonusCapPercent`.

A counter shows after the ability's name on the party panel, when the panel has room for that line, and on the turn
screen.

**Answers** come once an enemy's action is over.

- `answer`: the first enemy action each round that hit a hero, a shield taking all of it included, is answered. The
  attacker takes `percent` of the bearer's higher offense, physical or magic to match. Defense, resistances and
  damage-taken statuses change it; it cannot miss or be critical, takes no direct damage bonus and sets off nothing. A
  kill by it is the bearer's. A stun does not stop it; a fallen bearer answers nothing. An attacker that is dead or
  cannot be targeted leaves the answer ready for the next action.
- `answerAimed`: added to the share when the bearer's order this round names that enemy or every enemy, carried out yet
  or not. An item is no order at an enemy.
- `answerStatus`: the answered enemy takes the status until the next round ends.

**Known skills.**

- `seenSkillMitigation`: every hero takes that much less direct damage from an enemy skill already used in this fight,
  on anyone. A skill counts from its second use, and a released telegraph is a skill. A basic attack is not one, the
  blows of allies who strike first included. It shares `artifacts.mitigationCapPercent` with Artifacts, and ends while
  the bearer is fallen or inert.

**Added strikes** follow a basic attack that lands.

- `extraStrike`: the hero strikes once more at `percent` strength. The strike repeats the basic attack's damage, a
  shape's strike or an upgraded one included, on the same enemy; once that one has fallen, on a random living enemy.
- `counterStrikes`: one more such strike for each point held, and the basic attack that lands spends them all. A miss
  keeps them.
- `strikeStatus`: each added strike puts the status on the enemy it hits, against its immunities like any other status.

An added strike rolls no accuracy and rolls its own critical hit. It uses the basic attack's face and die, turning and
rolling none of its own. It carries everything a landed hit sets off, on-hit
statuses, lifesteal, the storm and a kill included, and nothing a cast of the hero's own does: no MP, Focus, tokens,
Toxicity, echo, clone or passive follow-up. No Artifact or ability counts it as an action, and it fills no counter. The
basic attack's row on the skill list counts the strikes.

**Afflictions** are the harmful statuses on an enemy. Every instance and rank of one status counts once, whoever put it
there.

- `afflict`: an action that hit enemies puts on each one still standing the first status in `statusEffectIds` that it
  neither carries at any rank nor is immune to, without a chance roll, for `durationTurns`. `percent` is the strength
  of its stat cut or tick, which the action's `output` raises too. A status alone or a miss puts nothing on.
- `afflictedDamage`: that much more direct damage of the bearer for each harmful status on the target, fixed when a
  cast starts, so the status an action puts on counts from the next one.
- `afflictedExposure`: an enemy with `count` or more harmful statuses takes that much more direct damage, from the same
  hits `watchedExposure` reaches. A fallen or inert bearer gives nothing. The target list does not show it.

`afflictedDamage` and `afflictedExposure` share `artifacts.damageBonusCapPercent` with every other direct damage bonus.

**Failing enemies** pay the one who closes on them.

- `targetMissingHp`: more direct damage of the bearer the less HP the target has, nothing at full HP and `percent` at
  none, in a straight line. It is read when a cast starts, for each enemy, and shares
  `artifacts.damageBonusCapPercent`; the target list shows it.
- `brokenEnemyMp`: a moment is an enemy falling, or an Elite or Boss losing a quarter of the HP bar it is on, whatever
  the cause. Each quarter counts once, healing does not bring it back, and two lost at once are two moments. The last
  quarter of a bar is its emptying. The bearer recovers that share of base max MP for each moment, which fills no
  counter.
- `brokenEnemyStatus`: every living hero gains the status, once however many moments came together, for
  `durationTurns` counted at round ends, one fewer when the moment comes after the round's statuses have counted down.
  Summons gain nothing. A status marked `endsWithCombat`, as Closing In is, ends with the fight.

Moments are settled after each turn and after the other damage a round deals. A quarter lost and healed back before that
still counts. A fallen or inert bearer gains nothing from them.

**Held statuses** are what an enemy put on a hero and the hero can put back.

- `holdStatus`: keeps a status for the next damaging action. `thrownOff` keeps one the bearer's own roll threw off, by
  any source of §11.1.2; `landed` keeps one that went on the bearer, the mark a guarding enemy puts on its attacker
  included; `allyThrownOff` keeps one another hero threw off. A status whose own chance failed, or one an Artifact
  cancelled, is not kept. Only a status that means something on a monster is kept: one that drains HP, lowers a stat
  other than aggro, lowers accuracy, stuns, silences or raises damage taken. Each status is held once, the newest last;
  holding it again renews it, and past `limit`, which exactly one of the effects names, the oldest goes. A fallen hero
  keeps nothing.
- The action puts all of them on the first enemy it hit that still stands, without a chance roll, for the turns they
  came with. Elite and boss turn caps, boss stun resistance and immunity still apply, and a status that drains HP keeps
  its own numbers. With no such enemy, or on a miss, they stay. What the action itself threw off waits for the next one.
- `shareDebuffResist`: every other hero gains that share of the bearer's ability `debuffResist` as one more source of
  §11.1.2, while the bearer stands.

Both kinds are for Abilities only: an Artifact that declares one fails to load.

The held count shows where a counter does.

**Marks on the enemy** go on every enemy a damaging action of the hero's own lands a direct hit on, once each. An item,
a channel pulse, a free cast, a Command and an added strike open none, and an enemy the action felled gets none.

- `statusOnStrike`: puts a damage-over-time status on the enemy, its ticks at `percent` strength, `output` of the
  action included. A second one renews the first.
- `tearStatus`: before that, what the status still holds on the enemy drains at once, as its remaining ticks would have
  now, and it ends. A kill this way is the hero's: the kill effects of the hero answer it. It does not keep an Archer's
  Focus, which is settled before the tear.

The Wound works like the game's other damage over time, a flat part plus a share of the bearer's max HP that defense
lowers, and no immunity or resistance stops it. Through `countsAs` on its status definition it is one stack of Bleeding
to every skill, passive and vulnerability that asks for Bleeding. Artifacts ask for Bleeding itself.

**The spread** carries an action further.

- `spread`: after a skill or basic attack of the hero's own that targets one actor, a share of the damage and healing it
  did to that one reaches the most wounded other target on that side, the first in order on a tie, and the statuses that
  landed follow for `durationTurns`. The other side means enemies that can be targeted; the hero's side means living
  heroes, never a summon, and never the hero for a skill that only reaches allies. With no other, the same target takes
  the damage and healing again, unless it has fallen.
- `spreadToAll`: every other target there takes it.
- `spreadHarmful`: harmful statuses follow too, for its own `durationTurns`.

The share is taken of what the hits and heals came to, before shields and HP limits, so overkill, overheal, dice and
critical hits are in it. The damage lands as a fixed amount: the other target's defense, its accuracy and dodge rolls, a
critical hit, reflection, on-hit statuses, lifesteal, Artifacts and counters have no part in it. Nor does the other
target's resistance or weakness to the damage type: the amount is already settled. It is no direct hit, so it opens no
Deep Wound and wakes no sleeper. Its shields still take it, and a kill is the hero's. A heal takes the recipient's own
healing bonus and reduction, not the first hero's. A status follows as it lands, without a chance roll, an Ode by the
recipient's own role and a shield at the share; immunity and boss turn caps still apply. It never shortens what the
recipient already has: a status of the same family with more turns left stays as it is, strength included, and a
stackable one below its cap gains the stack and keeps its turns (Bleeding's new stack still runs out on its own). A
status that costs a turn, a bomb, a mine and one marked `standsForOne` never follow, a stack that would complete such a
status stays behind. Statuses from passives and coatings do not travel, and neither do MP, Fear relief, cleanses or
summons. An area skill, a self skill, an item, a Command and a channel pulse carry nothing.

**Rules for every ability.**

- **No chains.** Damage, healing, shields and statuses from an ability or an Artifact never set off an ability or an
  Artifact, and never fill a counter. States stay open to all: a status or MP left by one ability works for another, so
  Banked Fire's Burning counts for Hexbinder.
- When an ability and an Artifact answer one event, the Artifact comes first.
- The shared caps on mitigation, bonus damage, shields and MP refunds count both. A free or cheaper skill from an ability
  is outside the MP discount cap, since it comes once and not on every cast.
- A release is the player's choice. A basic attack made with nothing to release is a plain one.
- An ability shows at most one counter, on its hero. Patient Web's Threads show on the enemy.
- Rules about Artifacts as objects stay with Artifacts: slots, the Forge, trades, curses, journal checks and endings.
- Healing is kept to seven abilities: Hardy Constitution, Leech's Thirst, Second Wind, Bloodletting, Vampiric
  Discipline, Unbroken Drill and Reaper's Instinct. Healers and rest rooms have to stay worth visiting.
- No ability raises EXP. It would be the right pick early in a run and dead weight at the end.

**What a fight remembers** of a hero (`CombatState.abilityFight`): its counters, how many damaging actions it has
taken, whether its last action was a basic attack (landed or not), whether it has dodged since that action, the
output a helper left waiting on it, the statuses it holds, whether a first turn or a critical hit is owed, the enemy it
watches, the pack hits and calls on each enemy, the actions used and enemy skills seen, the last round it answered, the
actions it has carried out, whether an afterimage stands, its shell and the last action that landed a damaging hit. The
fight also remembers the quarters of HP each enemy has lost (`CombatState.brokenQuarters`). The next action uses up the
basic attack, the dodge and the output, whether or not it gained anything by them, and several dodges
before it count once. The output a full counter banked waits for a skill instead. The memory starts empty in each fight
and is saved with a fight in progress.

**At the end of each round** an ability can give back what the round took. It reads the HP the bearer lost to damage:
direct hits past shields (the share of an ally's hit a Paladin takes included), damage over time, reflected damage
and dying. HP paid as a cost is not counted, Blood Fury's price included. It is read after everything else in the round, the round that wins
the fight included, and not from a fallen or inert bearer.

- `roundHeal`: heals the bearer that percent of the loss. Several add up. `when: "dealtNoDamage"` counts only in a round
  where no direct hit of the bearer's own landed on an enemy, from an action, a channel pulse, an Overwatch shot or a
  counter: a turn lost to a stun or spent healing is one, and a Command, an item, a bomb or damage over time does not
  count as dealing damage.
- `roundHealShare`: the other hero with the smallest share of their max HP, the first in party order on a tie, heals that
  percent of what `roundHeal` gave the bearer, also when the bearer was already at full HP. A hero at full HP, fallen or
  inert is passed over.

Each heal takes its recipient's healing bonus and healing reduction, once.

**Power** is what an ability adds to the hero's damage and work. `output` and `statusTurns` belong to a cast and are
read when it is made; `directDamage` is always on.

- `output`: stronger damage, healing, shields, buffs and other statuses, damage and healing over time, summons and
  devices. Sources add up. `paidSkillOnly` limits it to skills with an MP cost. `after` waits for a basic attack (until
  the next skill) or a dodge (until the next action). A free cast has none. Restored MP and Fear are not raised, nor are
  the blows a status deals later, such as a storm or a counter; the tears of a Deep Wound are, like
  a tick.
- `directDamage`: more direct damage on every direct hit the hero deals: a basic attack or a skill (thrown dice and free
  casts included), a channel pulse, an Overwatch shot, a counter and the strike a storm adds to a hit. It is not on an
  item, damage over time, reflected damage, a shield's blast, a summon (a commanded minion and a clone's echo included),
  a bomb or a mine, or a strike an Artifact or an ability makes. A passive's bonus damage, figured from a hit that
  already has it, takes no second share. It shares `artifacts.damageBonusCapPercent` with Artifacts; `output` is not
  under that cap.
- `countedStrike`: more direct damage on the first damaging action of a fight, or with `every` on each nth one after it.
  It counts under the same cap, and goes with the action's own hits alone.
- `statusTurns`: statuses applied by a skill with an MP cost last longer, except a stun, one that can cost its bearer
  the action (`selfHarmOnAct`), a bomb's fuse and a channel. A status with `eliteBossMaxTurns` stays capped on an Elite
  or Boss, the lengthening included. `after` waits as for `output`.

A channel keeps the `output` it was cast with: every pulse has it, for damage, healing and the statuses it repeats,
in a saved fight too. A pulse is stronger but is no action: it uses up nothing that waits, counts nothing, helps nobody
and lengthens no status.

What a skill leaves behind keeps the power it was made with: a status, a summon and a placed device stay as strong as
the action that made them. A harmful status that lands on the caster's own side, the price of a skill, is neither
stronger nor longer.

These kinds change what an action gives back or costs:

- `basicAttackMp`: a landed basic attack recovers that much more MP, and at least 1 point more.
- `skillDiscount`: once `after` has happened (as for `output`), the next skill costs less MP. It comes off what is left
  after Artifact discounts and their cap, never below 1 MP, and leaves HP costs alone. The menus show the price as it
  stands when the action is picked, so a dodge that comes later can lower the price paid, never raise it.

These kinds draw life from damage dealt to monsters, by the HP it took (lifesteal from a direct hit counts the whole
hit). None of them reads damage an Artifact or an ability deals, and the healing sets off neither.

- `lifesteal`: a share of the bearer's direct damage, a commanded minion's included.
- `statusLifesteal`: a share of each damage-over-time tick of a status the bearer applied, and of what a burst or a
  tear drains at once. With a `statusEffectId`, that status alone counts. A stacked status pays each stack to whoever
  added it. A status an Artifact applied, or a summon or a clone left, pays nobody.
- `summonLifesteal`: a share of what the bearer's summons deal on their own turns, in their death bursts and in a
  clone's echo, and of the bearer's bombs and mines.
- `overhealShield`: `percent` of the healing from those three that full HP turned away becomes a shield, at most
  `capPercent` of base max HP held at once. It is an Artifact shield (`07-items-artifacts.md`) under its own id, so it
  shares their ceiling, and lasts until the fight ends. Other healing makes none. An `overheal` counter is filled by
  `lifesteal` alone: not by `statusLifesteal`, `summonLifesteal` or a class skill that heals its user.

Artifact rules never see an ability's shield: to them its bearer is unshielded, what it absorbs is no shield loss, and
it breaking is nothing. It is never repaired. It takes damage and counts toward the ceiling like any other shield, and a
blow it takes whole is still a hit.

These kinds read what is done to the bearer:

- `statusOnHitTaken`: each enemy action that hits the bearer adds the status once, however many hits it has, also when
  a shield took all of it or the bearer took the blow for an ally. Damage over time and reflected damage are not hits, a
  miss or a dodge adds nothing, and a bearer who falls gets nothing.
- `turnStartHeal`: a share of base max HP at the start of the bearer's turn, stunned or not. It sets off no Artifact.
- `healingBonus`: every heal that lands on the bearer is stronger, lifesteal and healing over time included, and so are
  the heals and healing over time the bearer's own skills give others. A hero healing itself gets it once. What a camp's
  rest and a temple's boon restore is unchanged.
- `missingHp`: nothing at full HP, `percent` at 0 HP, a straight line between, read when it applies. `mitigation`
  lowers each direct hit taken and shares `artifacts.mitigationCapPercent` with Artifacts. The share of an ally's hit
  that a Paladin takes, damage over time, self damage and reflected damage are untouched. `output` joins every action of the bearer's own. `debuffResist` is one
  more source of §11.1.2.

These kinds act for the rest of the party (who counts as helped is described above):

- `partyFearResist`: every living hero, the bearer included, gains less Fear while the bearer lives, in and out of a
  fight. It adds to a hero's `fearResist`.
- `easeFear`: each ally the bearer's own skill helped loses that much Fear, once per action. It sets off no Artifact or
  ability.
- `helpedOutput`: the next action of each ally helped takes that much `output`, in the next round if the ally has already
  acted. Several do not add up; the larger counts.

### Levels

An ability is held at a level from +0 to +5. Each entry of `levels` names only what that level changes, and may add an
effect (`adds`). Level n is entries 1 to n applied over the base effects (`getAbilityAtLevel`), so the effect at any
level is read from data. A level above +0 is part of the name, as in `Bloodletting +2`.

- **+1, +2 and +4 only raise numbers.** A cooldown cut stays as it is, and the other effect of that ability is what
  grows.
- **+3 and +5 may also unlock something:** add an effect, or change the `every` or `durationTurns` of one the ability
  has. An ability that unlocks at one of the two unlocks at both.

The loader requires exactly five entries. It refuses a level that changes nothing, a number repeated or moved the wrong
way (`every` must fall, every other number moves away from zero), a field the effect does not have, an unlock at another
level, and an ability that unlocks at only one of +3 and +5. It checks every effect, as written, added and after each
level, against the fields its kind takes (`EFFECT_SHAPES`, `src/data/abilities.ts`).

On screen each effect is one sentence, in the order of the effects, and each sentence reads on its own: the rest
stop shows what the next unlock brings without the rest.

#### How strong a level may be

A slot that has played many runs can walk into floor 1 with four +5 abilities, while a new one has four +0 commons. The
veteran's early floors should be somewhat easier, not trivial:

- Difficulty is tuned for a first-run party. Monsters do not scale with ability levels.
- Each level adds a small step over the one before it.
- `bun run curve` measures a first-run party, which the guard rules apply to, and a veteran party with four +5
  abilities on the early floors. A guard the veteran party wins more often, or loses less HP to, by more than
  `VETERAN_EDGE` is a warning (`findVeteranWarnings`, `tools/curve/bench.ts`). The answer to one is in the ability
  numbers, not the monsters. The parties are described in `docs/developer-guide.md`.

Abilities are weighed by the HP a team keeps, on the same fights and seeds, over the same team with that slot empty,
each class with the picks written for it (`recommendedAbilityIds`):

- A Unique at +0 is worth more than its class's Rare at +0 and no more than that Rare at +3.
- An Epic at +0 is worth about a Common at +5 and more than its class's Unique at +0.
- No ability at +5 is worth more than twice the median of its rarity at +5.

These are aims, not checks: an ability two classes share cannot meet them for both, and most of a guard's HP goes to
wounds, poison and bleeding, so what only strengthens direct hits measures low.

### Memory: what a slot holds

Memory is the slot's store of abilities. It lives in the slot profile, so it outlives a run.

- For each ability the slot holds **one main copy with a level from +0 to +5**, and any number of **spares**, which are
  always +0. Two half-upgraded copies of one ability, which could never be combined, cannot exist.
- **Capacity is `abilities.capacity` (20) copies.** A main copy counts as one and so does each spare.
- **Stardust**, which merging and changing spend, is kept here too, between runs. The header shows it once the slot has any.
- Falling, or a run ending any other way, takes nothing from Memory.

One file per save slot holds it, beside that slot's run file in the same directory (`SAVE_DIR`,
`src/engine/paths.ts`) — **`slotN.profile.json`**, field `memory`:

```
AbilityMemory {
  held: Record<Id, { level, spares }>   // one main copy per ability, plus +0 spares
  stardust: number
  waitingId: Id | null                  // a drop that found Memory full
  lastPaid: { runId, depth } | null     // the last guard that paid
  startersChosen: boolean
}
```

A run holds it in `Game.memory` and writes it back on every change; a run with no slot keeps it there only. Loading a
run adds any carried ability Memory lacks, and each hero takes its level from Memory (`Game.syncCarriedAbilities`). A
profile that only lists unlocked ids (`parseMemory`, `src/engine/profile.ts`) loads each as a +0 main copy.

The slot profile (`Profile`, `src/engine/profile.ts`) also holds `memoryIntroShown`, the run count the slot list shows
as "Run N", and narrative state that is not part of Abilities.

- This file is **never** touched by `deleteSlot`: a permadeath wipe must not destroy it. Only `clearSlot` removes
  it, when New Game overwrites a slot that has been played. The slot then starts over from nothing.
- A slot with no profile file reads as a fresh profile with an empty Memory.
- A profile file that can't be parsed is renamed to `slotN.profile.corrupt.json` and the slot reads as a fresh
  profile, so the next write doesn't destroy what the file held. Profiles and saves are written to a `.tmp` file and
  renamed into place (`writeFileAtomic`, `src/engine/paths.ts`).
- A legacy `profile.json`, shared by every slot, is copied at startup by `migrateLegacyProfile()`
  (`src/engine/save.ts`) into each slot that holds a loadable run and has no profile of its own yet, then renamed to
  `profile.legacy.json`. A slot that already has a profile is never overwritten. A run loaded into a slot without a
  profile counts as run 1.

### Character-select flow

Part of the party select screen (`src/ui/partySelect.ts`), before the run's first floor generates. Each time a class
is recruited, the screen moves straight to that recruit's ability, before the next class is browsed.

| | A slot's first run | From the second run on |
|---|---|---|
| Listed | Every common, and anything Memory already holds | Only what Memory holds |
| Skip (`0`) | Not offered | Offered: the hero enters with no ability |

- The list shows one row per ability, with its rarity and level. Abilities the class lists in
  `recommendedAbilityIds` (`data/classes.json`) carry a `*`. The legend under the list, "* suits this class", shows only
  when a listed ability is marked.
- **No 2 heroes may carry the same ability**, spares or not. A taken one stays in place in later recruits' lists,
  marked `(taken)`, and its number does nothing, so the numbering never shifts. Backing out of a recruit (`Esc`)
  frees its ability again.
- A slot's first picks enter Memory when the run starts (`beginRun`, `src/engine/profile.ts`), so Memory always
  begins with four different abilities. Leaving party select stores nothing. A slot whose profile predates this
  choice gets it once, at its next party select.
- A hero keeps its ability until the player changes it at a rest stop.

### Drops and Stardust

Every Elite and Boss kill pays into the slot's Memory (`payGuard`, `src/engine/memory.ts`), apart from the Artifact it
also drops (`07-items-artifacts.md` §7.2). The two elites of Two at the Chest are the exception: they pay neither, and
the room's chest is their reward (`08-events.md` §8.25a).

- **Stardust**, whether or not an ability drops. An Elite gives `abilities.stardustPerGuard.elite.min` (1) to
  `abilities.stardustPerGuard.elite.max` (2), a Boss `abilities.stardustPerGuard.boss.min` (5) to
  `abilities.stardustPerGuard.boss.max` (7), every value in the range as likely as another.
- **Stardust from Two at the Chest**, a rare event: a chest larger than what a boss gives, with better odds of a larger
  size from a stronger pair. A room pays it once per run.
- **An ability**: a Boss kill rolls one with chance `abilities.dropChance.boss` (1), an Elite kill with
  `abilities.dropChance.elite` (0.2), from floor 1. It is stored at once and can be taken up from the rest stop that follows. The
  room reward screen shows it beside the other drops, ending in `new` or `spare`.

An ability drop changes the slot for good, as an Artifact changes the run, so it is revealed on the reward screen.
The reward screen lists the Stardust gained as a row of its own, and the log records it.

**Which abilities a guard drops.** The commons, which every guard shares, and the abilities whose `archetypeIds` name
it, so each guard's drops match how it fights. A guard that no ability names drops from the whole catalog.

Guards arrive late, so the low floors borrow Rares from the deep. When a Rare comes up, it is the guard's own with
chance `abilities.ownRareShare` (0.7), and otherwise a Rare of a guard that cannot appear yet (`deeperRares`: its
`minFloor` is above the current depth). If one side has nothing left to give, the other is used and no share is rolled;
a guard whose own Rare is finished still rolls Rare while a deeper one is left. A guard's Rare stops being lent once its
floors are reached, so past the last of them every Rare is the guard's own. Commons, Uniques and Epics are never
borrowed.

**Rarity** depends on the source and the floor depth. The deeper the floor, the less often a Common and the more often a
Unique or Epic comes up, while Rare rises for an Elite and falls for a Boss. A Boss rolls rarer than an Elite on the
same floor. The weights are interpolated between a
depth-1 table and a depth-cap table:

```
// data/balance-config.json, "abilities" block
"abilities": {
  "dropChance": { "elite": 0.2, "boss": 1 },
  "depthCap": 30,
  "rarityWeightsByDepth": {
    "elite": {
      "atDepth1":   { "common": 70, "rare": 25, "unique": 5,  "epic": 0 },
      "atDepthCap": { "common": 30, "rare": 35, "unique": 25, "epic": 10 }
    },
    "boss": {
      "atDepth1":   { "common": 40, "rare": 40, "unique": 15, "epic": 5 },
      "atDepthCap": { "common": 15, "rare": 25, "unique": 35, "epic": 25 }
    }
  }
}
```

For a rarity `r` at depth `d` (clamped to `[1, depthCap]`):
`weight(r, d) = atDepth1[r] + (atDepthCap[r] − atDepth1[r]) × (d − 1) / (depthCap − 1)`.

**Duplicates and gaps.** An ability already held drops again as a spare. It is left out once its level plus its spares
reaches +5, since no further copy could be used. A rarity with nothing left for that guard to give, or with weight 0 at
that depth, is skipped and the others share the roll. If nothing is left, there is no drop.

**A guard pays once.** The profile remembers the run and floor depth of the last guard it paid (`lastPaid`). A guard of
the same run at that depth or shallower gives no ability and no Stardust, so restoring a copied run save and killing it
again pays nothing. A floor has one guard room and depth only rises within a run, so no real kill is refused.

### Merging

One merge takes **one spare and Stardust** and raises the main copy by one level, up to +5. It never fails. The cost
depends on the rarity and the current level (`abilities.mergeCost`). Every rarity can be upgraded.

Merging happens at the **rest stop**, and in the full-Memory choice to make room.

### The rest stop

Every floor ends in a guard, an elite or a boss, and every guard is followed by the same stages:

rewards → Memory choice (only if a drop found no room) → story scenes → camp → Ashen Forge → **rest stop** → next floor

- The floor of the ending choice has the stop too, before that choice. What is merged there stays in Memory whichever
  way the run goes.
- At the stop the player exchanges Artifacts (`07-items-artifacts.md` §7.2.2) and opens the abilities, as often as they
  like and in any order, then goes on. Nothing there heals.
- The ability list shows what Memory holds and who carries it, marking `ready to merge` where a spare and enough
  Stardust are there. Choosing an ability shows its effect now and at the next level. When the next level is not the one that
  unlocks something, a dimmer line says what the coming +3 or +5 adds. Below are three actions: merge, let go and change
  to it. An action short of Stardust shows what it needs.
- Merging a carried ability changes that hero's stats in the current run at once. Raising max HP or MP does not heal.
- A run closed at the stop opens there again, with everything done so far kept.

### Changing a hero's ability

"Change to it" gives a living hero an ability Memory holds, at the level Memory holds it.

- The cost depends only on the ability taken up (`abilities.changeCost` in `data/balance-config.json`). It rises with
  rarity, and with level in steps: each step names the level it starts at (`fromLevel`).
- The ability put down stays in Memory with its level and spares. Taking it up again costs again.
- An ability another hero carries cannot be taken, a fallen hero's included. It is shown with that hero's name.
- A lower maximum HP or MP lowers the current value to fit. A higher one does not heal.
- The run save is written before the profile. If either write fails, the change is undone and nothing is taken. A game
  killed between the two writes can leave the change made and unpaid, never paid and missing. Copying save files by hand
  to duplicate an ability is not guarded against.
- Changing first and merging afterwards can cost less than the reverse. That is accepted: the merge is paid either way.

### Letting go

A copy can be let go at the rest stop and in the full-Memory choice. It returns Stardust
(`abilities.letGoStardust`): more for a rarer ability, and more for a main copy that has been upgraded.

- Spares go first, and can always go.
- A main copy, which takes the ability out of Memory, can only go once it has no spares. It is refused while a hero
  of the current run carries it, or when Memory would keep fewer than four different abilities.

### When Memory is full

The kill still rolls. The rolled ability waits in the profile (`waitingId`), and the player makes room for it in one of
two ways:

- **Merge** any ability that has a spare, is below +5 and whose cost can be paid. The merge uses up one copy and the
  waiting ability takes the free place. A waiting copy of an ability already held counts as that ability's spare.
- **Let go** of one held copy, or of the new one. The copy let go returns its Stardust.

Merging, or letting go of a spare, takes one press; anything else asks for a second. A new ability is shown with what it
does at +0.

- One merge or one letting go settles it. Further merging waits for the rest stop.
- The choice opens as soon as no fight is on: normally right after the reward screen, but also when a loaded run stands
  elsewhere, or at the start of the next run. It never opens outside a run, and party select does not offer the waiting
  ability.
- Until it is made, the stages after the guard do not go on, and floor 1's journal page and entry ambush wait.
- Quitting keeps the waiting ability, neither losing nor doubling it. One waiting place is enough, because it is
  settled before the next guard.
- A slot over capacity, which a profile of unlocked ids can be, keeps what it has and gets this choice on every drop
  until it is back within the limit. One choice frees one place.

### The Memory screen

`[m]` opens Memory from floor 1 of the first run, mid-fight included; `[Esc]` returns. It is off on the Log, game over,
the Gatekeeper, a skill's detail screen, the Memory intro, the Memory screen and the rest stop's ability screens. It is read-only and lists everything held,
commons included, in catalog order: name, level, rarity, spares and current effect. The title line shows the copies
held, the capacity and the Stardust.

The first run of a slot to enter floor 1 shows a one-time intro, after the Gatekeeper and before any entry ambush
(`Game.memoryIntroPending`). Reading it sets `memoryIntroShown`, so quitting before it is read only postpones it.

### Edge cases & clarifications

- **One profile per save slot, not per run and not shared.** An ability earned in slot 1 never shows up at slot 2's
  character select. The game over screen's `[n] New Run` starts the next run in the same slot, with the same Memory.
- **A party wipe takes nothing from Memory.** Permadeath costs the run; the limit on what the slot keeps is room.

---

## 11.2 Catalog

39 abilities: 9 Common, 10 Rare, 10 Unique, 10 Epic. The calibration below is of the +0 values. The Commons are tuned
with `bun run curve`, and Uniques and Epics on the same fights as their class's other picks, not against Artifacts. Rare magnitudes are calibrated against `data/artifacts.json`'s values at
the same rarity (§7.2) wherever a same-rarity artifact with the same effect
kind exists — Abilities don't need a separate balance philosophy from
Artifacts, they differ in *slot count* (1 vs. 3) and *persistence*,
not in raw power-per-tier. A few effect kinds have no same-rarity artifact
to copy directly; those are called out inline below rather than silently
invented.

**Writing rule for descriptions, not inherited from Artifacts: every Epic
description gestures at each effect it has at +0 — no effect left silently
unaddressed by the flavor text.** A Common's description speaks for its way of
fighting, not for each effect. Check a new Epic against the Epic rows below; no
rigid template is needed.

**Balance rule specific to Abilities, not inherited from Artifacts: no 2
abilities in the same rarity tier may do the same job.**
Artifacts can double up safely (`iron-gauntlet` +3 attack and
`sharp-claw` +4 attack both being findable just means you can eventually
own both of 12 slots) — but a character equips exactly 1 Ability, ever,
at a time. If 2 same-tier Abilities did the same job at different
magnitudes, the smaller one would be strictly worse with no compensating
upside, and no rational player would ever pick it — dead catalog space, not
a real choice. Two abilities may raise the same number when what earns it and
how it is played differ.

### What an ability should feel like

An Artifact is a tool with terms: a cooldown, a count per room, an HP or Fear threshold, a kind of attack. An ability is
something the hero has become. It is always there, it works in almost any fight, and the player never waits for it.

1. **Easy to set off.** No cooldowns, no uses per room, no HP, Fear or Satiety threshold. An ability answers things every
   hero does or meets each round: acting, landing a hit, being hit, using a skill, a turn starting.
2. **It changes what the player does.** From Rare up, carrying it has to make some turns play out differently: whom to
   strike, when to hold, which action comes next. A bonus that never touches a choice belongs to a Common.
3. **The basic attack is the release.** Every hero has one and it costs nothing. Where an ability stores something the
   player may want to hold on to, a basic attack lets it out. The rule is learned once and holds for all of them.
4. **It suits someone.** Every ability works for any hero, but each is written for a way of playing, and every class finds
   at least two Commons and a Rare written for its own. A bonus applies to damage, or to **output**: the damage, healing
   and shields of an action, the damage and healing over time it leaves behind, and the power of the summons and devices
   it creates. Damage an ability deals uses the hero's higher offense.
5. **Useful against one enemy.** Most guards stand alone, so an ability that wants a second target says what happens
   without one.
6. **+3 and +5 are worth waiting for.** Each adds something the player notices in the next fight. More of the same number
   is what +1, +2 and +4 are for.

### Complexity by rarity

| Rarity | At +0 | +3 and +5 |
|---|---|---|
| Common | One plain bonus, always on. Nothing to track. | Each adds one small, plain extra |
| Rare | One trigger that comes up nearly every round, one effect | Each widens or strengthens that effect |
| Unique | A trigger that builds, repeats or answers back | Each adds a second use for what it does |
| Epic | A small engine that changes how the hero is played, often with something to count | Each opens it to the party or adds a payoff |

A simple ability is not a weak one. A Common at +5 is worth about as much as a Rare at +3 or an Epic at +0, so the first
four abilities stay worth merging after an Epic drops.

<!-- docs:intent-begin -->
*The reasoning in this catalog records how the shipped values were calibrated. Its numbers are as of that calibration; `data/abilities.json` is authoritative.*

### Common

<!-- docs:begin abilities rarity=common -->
*Generated from `data/abilities.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Description | Effect | Dropped by | At +5 |
|---|---|---|---|---|---|
| `battle-instinct` | Battle Instinct | Aggression with nowhere left to go but into the next swing. | 10% more direct damage. | Any guard | 12.5% more direct damage. The first damaging action of each fight deals 40% more. Every 4th damaging action after the first deals 25% more. |
| `iron-skin` | Iron Skin | Enough hits taken that the flinch stopped coming. | +4 defense, or 5% of base defense if higher. | Any guard | +9 defense, or 7.5% of base defense if higher. Each enemy action that hits you adds a stack of Braced for the whole fight. |
| `hardy-constitution` | Hardy Constitution | Takes the same hits as everyone else and gets up from more of them. | +20 max HP, or 5% of base max HP if higher. | Any guard | +30 max HP, or 7.5% of base max HP if higher. Heals 2% of base max HP at the start of your turn. Healing you give or receive is 15% stronger. |
| `deep-reserves` | Deep Reserves | Holds more magic in reserve than most ever learn how to reach for. | +10 max MP, or 5% of base max MP if higher. | Any guard | +15 max MP, or 7.5% of base max MP if higher. Basic attacks recover 100% more MP. A skill used right after a basic attack costs 20% less MP. |
| `unshaken-resolve` | Unshaken Resolve | Stands where the others can see it. Their hands stop shaking first. | The whole party gains 12% less Fear. | Any guard | The whole party gains 17% less Fear. Your skills on allies ease their Fear by 3. The next action of an ally you help is 10% stronger. |
| `sidestep` | Sidestep | A half-step sideways that's already happened by the time the blow arrives. | 4% chance to dodge a direct hit. | Any guard | 9% chance to dodge a direct hit. After a dodge, your next action is 20% stronger. After a dodge, a skill used next costs 50% less MP. |
| `leechs-thirst` | Leech's Thirst | Takes back a mouthful from every wound it deals. | Heals 5% of direct damage dealt. Heals 5% of damage over time you inflicted. | Any guard | Heals 7.5% of direct damage dealt. Heals 7.5% of damage over time you inflicted. 50% of lifesteal past full HP becomes a shield, up to 10% of base max HP. Heals 5% of damage your summons and devices deal. |
| `arcane-aptitude` | Arcane Aptitude | Spells take shape before the words are finished. | Skills that cost MP, and whatever they leave or summon, are 10% stronger. | Any guard | Skills that cost MP, and whatever they leave or summon, are 12.5% stronger. Right after a basic attack, statuses left by skills that cost MP last 1 turn longer, unless they cost a turn. A skill that costs MP is 10% stronger still right after a basic attack. |
| `stubborn-blood` | Stubborn Blood | It slows as the wound opens. By the time it should run out, it barely moves. | Up to 25% less direct damage taken, more the less HP you have. | Any guard | Up to 35% less direct damage taken, more the less HP you have. The less HP you have, the stronger your damage, healing and shields, up to 15%. The less HP you have, the fewer harmful statuses land on you, up to 30%. |
<!-- docs:end -->

9 abilities, 9 distinct axes (direct damage / defense / maxHp / maxMp /
partyFearResist / dodgeChance / lifesteal / output / missingHp) — no 2 abilities
compete for the same pick.

**Each Common is a way of fighting.** At +0 it is one plain bonus, always on, with nothing to track. +3 and +5 each
add one small extra, so the first pick already says what the hero is here to do.

| Ability | The hero who... |
|---|---|
| Battle Instinct | strikes |
| Arcane Aptitude | casts, curses, summons |
| Iron Skin | stands in front |
| Hardy Constitution | gives from their own body |
| Deep Reserves | uses a skill every turn |
| Unshaken Resolve | keeps the others going |
| Sidestep | is never where the blow lands |
| Leech's Thirst | drains |
| Stubborn Blood | fights on the edge of death |

**Which hero an ability is for.** Each row is the thought at party select: "I take this class, I want to play it this way,
so I carry this." The first and second pick are Commons that work with the skills a level 1 hero has. Each class's list
goes on with the Rare that takes it further, which can drop from floor 1, then the Unique and the Epic as later goals.
Party select marks every pick of a class (`recommendedAbilityIds`, `data/classes.json`).

Picks that work against a class are left unmarked. Second Wind on a Viking lifts it out of Blood Fury. Bulwark Stance
and Thornhide wait to be hit, so they do little for a hero enemies rarely aim at, such as the Bard or the Summoner.

<!-- docs:begin recommendedAbilities -->
*Generated from `data/classes.json` and `data/abilities.json` by `bun run docs:sync`. Do not edit.*

| Class | First pick | Second pick | Third pick | Rare | Unique | Epic |
|---|---|---|---|---|---|---|
| Knight | Iron Skin | Unshaken Resolve | Stubborn Blood | Bulwark Stance | Answered Blow | Unbroken Drill |
| Mage | Arcane Aptitude | Deep Reserves | — | Deepened Channel | Thunderous Aura | Arcane Font |
| Rogue | Battle Instinct | Leech's Thirst | Sidestep | Restless Vigor | Executioner's Instinct, Quickened Pulse | — |
| Acolyte | Unshaken Resolve | Deep Reserves | Arcane Aptitude | Deepened Channel | — | Sealed Bulwark, Unerring Will |
| Viking | Stubborn Blood | Battle Instinct | — | Restless Vigor | Bitter Marrow, Shed Stone | — |
| Plague Doctor | Arcane Aptitude | Leech's Thirst | Deep Reserves | Fixed Gaze | Hexbinder | Patient Web |
| Archer | Battle Instinct | Deep Reserves | — | Fixed Gaze | Executioner's Instinct | Grandmaster's Focus |
| Ninja | Sidestep | Leech's Thirst | Battle Instinct | Bloodletting | Phantom Reflexes | Reaper's Instinct |
| Summoner | Arcane Aptitude | Hardy Constitution | — | Predator's Edge | — | Arcane Font |
| Jester | Sidestep | Battle Instinct | — | Featherstep Training | Quickened Pulse | — |
| Paladin | Hardy Constitution | Iron Skin | Unshaken Resolve | Second Wind, Warded Flesh | — | Thornhide, Lodestone |
| Warlock | Leech's Thirst | Arcane Aptitude | — | Fixed Gaze | Vampiric Discipline, Hexbinder | — |
| Bard | Unshaken Resolve | Deep Reserves | Arcane Aptitude | Deepened Channel | Battle Scholar | Unerring Will |
| Clockmaker | Deep Reserves | Arcane Aptitude | Battle Instinct | Wellspring | Thunderous Aura | Banked Fire |
| Druid | Arcane Aptitude | Hardy Constitution | — | Deepened Channel | Battle Scholar | — |
<!-- docs:end -->

| Class | How it is played |
|---|---|
| Knight | Interpose for the weakest, take the blow, push the others on with Rally |
| Paladin | Draw attacks with Defiance, heal by the size of their own HP |
| Viking | Stay near death on purpose, where Blood Fury hits hardest |
| Rogue | Strike first, on a poisoned target |
| Ninja | Vanish, leave a clone to take the blow, cut and bleed |
| Archer | Basic attack for Focus, then spend it on one big shot |
| Jester | Goad an enemy with Jeer, slip its blow, throw the dice |
| Mage | Spend MP on the biggest spell there is |
| Warlock | Stack Hexed to four and drink from it |
| Plague Doctor | Pile up afflictions, heal in between |
| Acolyte | Keep HP up and Fear down |
| Bard | Send the right ally into the round stronger |
| Summoner | Fill the field and let it fight |
| Clockmaker | Basic attack for Gears, then an upgraded device |
| Druid | Change shape to answer the fight |

Most picks follow from that line. Hardy Constitution suits the Summoner since minions take their HP from the caller.

Two heroes cannot carry the same ability, and the third picks cover the clashes: every party of four can give each hero
a different Common that suits it. A pick that works against its class is left unmarked, such as Leech's Thirst on a
Viking, which lifts it out of Blood Fury, or Iron Skin on a hero enemies rarely aim at.

**Why Unique lifesteal sits above the Artifacts'.** A lifesteal point is worth less than half a dodge point:
dodge avoids what a monster deals, the bigger number in this game, while lifesteal is a cut of what the wearer deals,
the smaller one. So `vampiric-discipline` sits above the lifesteal of Artifacts of its rarity, and
lifesteal is not matched to dodge value for value.

### Rare

Until a guard's floors are reached, the guards above can drop its Rare too (§11.1, "Which abilities a guard drops").

<!-- docs:begin abilities rarity=rare -->
*Generated from `data/abilities.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Description | Effect | Dropped by | At +5 |
|---|---|---|---|---|---|
| `predators-edge` | Predator's Edge | Finds the gap in a guard before the enemy knows it's open. | You and your summons deal 20% more direct damage to an enemy that another ally or summon has hit since your last action. | Orc Chieftain | You and your summons deal 30% more direct damage to an enemy that another ally or summon has hit since your last action. After you hit an enemy, your summons and the next ally to hit it deal 15% more to it. 5% more for each further ally or summon that hit it. |
| `bulwark-stance` | Bulwark Stance | Feet set, weight behind the shield. Blows arrive at something already braced for them. | Each enemy action that hits you stores 1 Stance, up to 4. Your next damaging action spends it all: 20% more direct damage for each. | Skeleton Guard | Each enemy action that hits you stores 1 Stance, up to 4. Your next damaging action spends it all: 25% more direct damage for each. You take 5% less direct damage for each Stance you hold. Enemy actions that hit only your allies store Stance too. Spending Stance also shields every ally for 2% of your base max HP for each. |
| `second-wind` | Second Wind | Past the point where the body should have quit, there turns out to be a little more. | At the end of each round, heals 18% of the HP you lost to damage in it. | Zombie Knight | At the end of each round, heals 28% of the HP you lost to damage in it. If you dealt no damage that round, heals another 30%. The most wounded ally heals 50% as much. |
| `bloodletting` | Bloodletting | Every wound it opens gives a little back. | Your damaging actions open a Wound on each enemy they hit, draining 2 + 0.5% of its max HP a turn for 3 turns. No immunity or resistance stops it. | Vampire Lord | Your damaging actions open a Wound on each enemy they hit, draining 2.6 + 0.65% of its max HP a turn for 3 turns. No immunity or resistance stops it. Heals 30% of what your Wounds drain. Striking a wounded enemy drains the rest of its Wound at once, then opens a new one. |
| `featherstep-training` | Featherstep Training | Footwork most fighters never bother to learn: weight on the balls of the feet, never both heels down at once. | 14% chance to dodge a direct hit. Each enemy action that hits you stores 1 Footing, up to 4. Each Footing adds 5%. A dodge spends it all. | Dark Knight | 20% chance to dodge a direct hit. Each enemy action that hits you stores 1 Footing, up to 4. Each Footing adds 5%. A dodge spends it all. After a dodge, you act first in the next round. After a dodge, your next direct hit is critical. |
| `restless-vigor` | Restless Vigor | The wrist turns over before the first cut is finished, and the blade comes back the short way. | +4 speed. Basic attacks strike a second time at 30% strength. | Void Amalgamation | +4 speed. Basic attacks strike a second time at 40% strength. Each skill you use stores 1 Strike, up to 3. Your next basic attack adds one strike for each. Each added strike leaves a stack of Chipped Guard for 2 turns. |
| `deepened-channel` | Deepened Channel | The spell leaves with more behind it than the caster meant to give. | 15% of the damage and healing of your single-target actions also reaches the most wounded other target on that side, with helpful statuses for 1 turn. With no other, the same target takes it. | Dragon | 25% of the damage and healing of your single-target actions also reaches the most wounded other target on that side, with helpful statuses for 1 turn. With no other, the same target takes it. It reaches every other target on that side. Harmful statuses go with it for 1 turn, unless they cost a turn. |
| `wellspring` | Wellspring | What gets spent collects under the tongue, cold, until the next plain blow shakes it loose. | 45% of the MP you spend gathers in the Wellspring, up to 25% of base max MP. A basic attack that lands draws it back. | Lich | 55% of the MP you spend gathers in the Wellspring, up to 25% of base max MP. A basic attack that lands draws it back. Drawn when full, it makes your next skill 25% stronger. The ally with the least MP recovers 30% as much as you do. |
| `fixed-gaze` | Fixed Gaze | Doesn't blink until the curse has taken. | 5% chance to bypass a hit or debuff-chance roll entirely. Against the enemy your last attack hit, your hits and harmful statuses cannot fail. | Giant Spider | 20% chance to bypass a hit or debuff-chance roll entirely. Against the enemy your last attack hit, your hits and harmful statuses cannot fail. Harmful statuses you put on that enemy last 1 turn longer, unless they cost a turn. Each attack in a row on the same enemy makes it take 2% more direct damage from everyone, up to 8%. |
| `warded-flesh` | Warded Flesh | Old marks under the skin turn curses aside before they settle. | Harmful statuses enemies apply are 40% less likely to land. Each one you throw off is held, up to 3. Your next damaging action puts them all on the first enemy it hits. | Ancient Golem | Harmful statuses enemies apply are 60% less likely to land. Each one you throw off is held, up to 3. Your next damaging action puts them all on the first enemy it hits. A harmful status that does land on you is held as well. Allies gain 50% of your resistance, and what they throw off is held for you. |
<!-- docs:end -->

`predators-edge`, `bulwark-stance`, `second-wind` and `bloodletting` have no Artifact counterpart, and
`featherstep-training` adds Footing to its dodge chance.
`restless-vigor`'s speed is calibrated directly against
`speed`'s own spread (see below), and neither it nor the added strikes against an Artifact.

`deepened-channel`'s share is a first-pass number: it pays only for what was aimed at one actor.
`fixed-gaze` is the only ability with `alwaysHit` (§11.1.1). Its chance against any enemy starts low, since the certain
hit on the watched one carries the ability from +0. `warded-flesh` sits above the `debuffResist` ladder of §11.1.2: what it
throws off is what it sends back. The matching Artifacts (`hunters-tally-stick`, `bitter-root-charm`,
`07-items-artifacts.md`) sit lower because up to three of them stack.

**Why `speed +4`, not a number taken from the balance-points formula** (the method used for `magicPower`): it gives an
absurd result.
`speed`'s own conversion rate in the game's `BalancePoints` formula is
`speedRate = 12` (`01-class-skill.md` §"Base stats balancing formula") —
matching what a Rare is worth in a growing stat (~2.7-4.0 balance points)
would mean `speed +32` to `+48`. `speed` only spans a narrow range across
all classes at level 1 (`baseSpeed`, `data/classes.json`; Paladin slowest,
Rogue fastest) — a `+32` would make the
*slowest* class in the game faster than the *fastest* one, by a wide
margin. The reason the formula breaks down here: `attack`/`defense`/
`maxHp` all **grow with level** (`data/level-growth.json`), so a Rare-tier
bonus that looks big at level 1 is deliberately front-loaded — it shrinks
in relative terms as the character levels, as every flat bonus to a growing
stat does. `speed` (and `aggro`) **never
grow with level at all** (`docs/gameplay-decisions/05-character-stats.md`)
— a flat bonus to either one keeps exactly the same absolute weight for
the entire run, never diluted. Matching a decaying stat's day-1 magnitude
with a never-decaying one's day-1 magnitude systematically overpays the
one that never decays. The speed is chosen directly against `speed`'s own
real spread instead: a permanent, always-relevant nudge without redefining
the turn order on its own. It is `+4` and no higher because the ability
also adds a strike to every basic attack, and the speed only has to carry
what is left beside it. The Unique-tier `quickened-pulse` stands on the same
ladder at `+8`, beside its second action.

### Unique

<!-- docs:begin abilities rarity=unique -->
*Generated from `data/abilities.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Description | Effect | Dropped by | At +5 |
|---|---|---|---|---|---|
| `executioners-instinct` | Executioner's Instinct | The eyes go to the knee that is about to give, and stay there until it does. | The less HP the target has, the more direct damage you deal, up to 75%. | Orc Chieftain | The less HP the target has, the more direct damage you deal, up to 95%. Recover 6% of base max MP each time an enemy falls, or an Elite or Boss loses a quarter of its HP. At those moments the whole party gains Closing In until the next round ends. |
| `thunderous-aura` | Thunderous Aura | The hair on their arms never lies flat. By the fourth blow the buckles hum, and the next plain swing takes the noise with it. | Every action by a hero stores 1 Charge, up to 8. A basic attack that lands calls it all down on its target: 18% of your higher offense for each. | Dragon | Every action by a hero stores 1 Charge, up to 8. A basic attack that lands calls it all down on its target: 23% of your higher offense for each. At full Charge, it strikes every enemy. Whoever it strikes cannot use skills on its next turn. An Elite or Boss is left Faltering instead. |
| `vampiric-discipline` | Vampiric Discipline | Drinks deep from every wound it deals. | Heals 22% of direct damage dealt. What full HP turns away is kept as Blood, up to 15% of base max HP. | Vampire Lord | Heals 27% of direct damage dealt. What full HP turns away is kept as Blood, up to 15% of base max HP. The more Blood you hold, the stronger your actions, up to 20%. A basic attack that lands spends the Blood to heal the most wounded ally. |
| `phantom-reflexes` | Phantom Reflexes | The body moves before the mind's finished deciding to. | Each of your actions leaves an afterimage, one at a time. An enemy action that would hit you has a 30% chance to strike it instead. | Dark Knight | Each of your actions leaves an afterimage, one at a time. An enemy action that would hit you has a 40% chance to strike it instead. A struck afterimage repeats your last damaging action on the attacker at 30% strength. An enemy action that would hit an ally has a 10% chance to strike the afterimage instead. |
| `battle-scholar` | Battle Scholar | Writes down what nearly killed it after every fight, and reads it back before the next. | Each different action you use in a fight teaches 1 Insight, up to 6. Each Insight makes your actions 6% stronger. | Lich | Each different action you use in a fight teaches 1 Insight, up to 6. Each Insight makes your actions 8.5% stronger. The party takes 10% less direct damage from any enemy skill already seen in this fight. Allies gain 25% of what your Insight gives you. |
| `hexbinder` | Hexbinder | Says the target's name aloud. The curse takes it as an order. | Your damaging actions put on each enemy they hit the first of these it does not carry, for 3 turns: Slowed, Weakened, Enfeebled, Poisoned, 30% stronger than usual. | Giant Spider | Your damaging actions put on each enemy they hit the first of these it does not carry, for 3 turns: Slowed, Weakened, Enfeebled, Poisoned, 70% stronger than usual. 5% more direct damage for each harmful status on the target, whoever put it there. An enemy with 4 or more harmful statuses takes 12% more direct damage from everyone. |
| `quickened-pulse` | Quickened Pulse | A pulse that runs a beat ahead of everyone else's, and the body follows it. | +8 speed. Every 3rd action happens twice, the second time free and at 70% strength. | Void Amalgamation | +8 speed. Every 2nd action happens twice, the second time free and at 90% strength. The action that happens twice starts no cooldown. |
| `bitter-marrow` | Bitter Marrow | What the enemy tries to put in the blood fails to take more often than it should. Something in the bone won't have it. | Each enemy action that hits anyone in the party, or tries to afflict you, stores 1 Marrow, up to 3. Each Marrow makes your actions 10% stronger. | Zombie Knight | Each enemy action that hits anyone in the party, or tries to afflict you, stores 1 Marrow, up to 3. Each Marrow makes your actions 15% stronger. At full Marrow, harmful statuses from enemies cannot land on you. At full Marrow, a basic attack that lands spends it all: every enemy takes 50% of your higher offense for each. |
| `answered-blow` | Answered Blow | The arm comes back up before the bruise has a color. | You answer the first enemy action each round that hits anyone in the party: the attacker takes 45% of your higher offense. | Skeleton Guard | You answer the first enemy action each round that hits anyone in the party: the attacker takes 65% of your higher offense. If you aimed at that enemy this round, the answer deals another 30%. Whoever you answer is left Faltering until the next round ends. |
| `shed-stone` | Shed Stone | The skin over the knuckles has thickened, split, and thickened again. | You begin each fight in a stone shell that absorbs damage up to 13% of base max HP. A broken shell grows back 2 rounds later. Until then your actions are 12% stronger. | Ancient Golem | You begin each fight in a stone shell that absorbs damage up to 20% of base max HP. A broken shell grows back 2 rounds later. Until then your actions are 12% stronger. A breaking shell throws shards: every enemy takes 40% of your higher offense. A basic attack that lands breaks the shell. Half of what was left is added to each shard. |
<!-- docs:end -->

`quickened-pulse` (a speed bonus no level raises) continues Rare's
`restless-vigor` (a smaller one); its levels raise the second action.

### Epic

<!-- docs:begin abilities rarity=epic -->
*Generated from `data/abilities.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Description | Effect | Dropped by | At +5 |
|---|---|---|---|---|---|
| `thornhide` | Thornhide | A share of every blow goes back to whoever dealt it, and there's more left in the body to take the next. | +60 max HP (at least 10%). 15% of each hit you take goes back to the attacker. Each enemy action that hits you grows 1 Thorn, up to 6. Each Thorn sends back 3% more. | Skeleton Guard | +90 max HP (at least 15%). 22.5% of each hit you take goes back to the attacker. Each enemy action that hits you grows 1 Thorn, up to 6. Each Thorn sends back 3% more. Hits on allies send back 50% of your share. At full Thorns, a basic attack that lands bursts them: every enemy takes 20% of your higher offense for each, you gain a shield of 10% of base max HP, and 50% of the Thorns remain. |
| `reapers-instinct` | Reaper's Instinct | The lips move with every wound the others open. At five they stop, and the blade comes round. | Each hero who hits an enemy gathers you 1 Soul per round, up to 10. A basic attack that lands spends 4: every enemy takes 144% of your higher offense, and you recover 35% of the damage. | Vampire Lord | Each hero who hits an enemy gathers you 1 Soul per round, up to 10. A basic attack that lands spends 4: every enemy takes 164% of your higher offense, and you recover 35% of the damage. Every ally recovers 50% of what you do. An ally who would fall stays at 1 HP for 5 Souls. Each save in a fight costs 3 more. |
| `lodestone` | Lodestone | Buckles turn toward them in the dark. So does whatever is wearing the buckles. | +15 aggro. Each round pulls in an enemy, never the same one twice in a row: it takes 40% of your higher offense, aims single-target actions at you this round, and deals 20% less direct damage to you. | Void Amalgamation | +15 aggro. Each round pulls in an enemy, never the same one twice in a row: it takes 60% of your higher offense, aims single-target actions at you this round, and deals 20% less direct damage to you. It pulls in 1 more enemy. A lone one takes 100% more damage from the pull. Harmful statuses enemies aim at allies come to you. Each harmful status on you makes the pull 15% stronger. |
| `grandmasters-focus` | Grandmaster's Focus | The feet have already matched the other's step. Someone else can shout a name and the head will not turn. | The last enemy you hit is your opponent. Each round you keep it builds 1 Form, up to 3. Each Form: 15% more direct damage to it, 6% less from it. | Dark Knight | The last enemy you hit is your opponent. Each round you keep it builds 1 Form, up to 3. Each Form: 17.5% more direct damage to it, 6% less from it. At full Form, your cooldowns run 1 turn faster. A new opponent costs 1 Form instead of all. Allies gain 50% of your damage bonus against yours. |
| `unerring-will` | Unerring Will | Fear stays outside the hands. The others have started to swing on the same breath. | Fear never lowers your accuracy or damage. Each of your actions gives an order: the next ally to act cannot miss, and their action is 20% stronger. | Orc Chieftain | Fear never lowers your accuracy or damage. Each of your actions gives an order: the next ally to act cannot miss, and their action is 40% stronger. That ally loses 6 Fear. After 3 orders carried out, the next one goes to every ally. |
| `arcane-font` | Arcane Font | The fingertips stay wet. After enough spells in one room, by anyone, it runs down to the wrist. | MP paid by any hero fills your Font, up to 50% of your base max MP. When it is full, your next skill costs no MP and is 40% stronger. | Lich | MP paid by any hero fills your Font, up to 50% of your base max MP. When it is full, your next skill costs no MP and is 70% stronger. The next ally to use a skill after that pays no MP either. The Font can be filled twice. Used then, it frees the next skill of every ally. |
| `sealed-bulwark` | Sealed Bulwark | Each morning they press a thumb to their own breastbone, then to someone else's. The print stays white until evening. | Each round sets a Seal on you and the most wounded ally: a shield of 8% of your base max HP. | Ancient Golem | Each round sets a Seal on you and the most wounded ally: a shield of 12% of your base max HP. A sealed hero throws off the first harmful status of each round. An enemy that breaks a Seal is left Faltering until the next round ends. What is left of an unbroken Seal is added to the next, up to 20% of your base max HP. |
| `banked-fire` | Banked Fire | A breath held long enough to dry the lips on its way out. | Each action you take and each enemy action that hits you stores 1 Heat, up to 4. At full Heat, a basic attack that lands breathes fire: every enemy takes 10% of your higher offense for each and is Burning for 2 turns. | Dragon | Each action you take and each enemy action that hits you stores 1 Heat, up to 4. At full Heat, a basic attack that lands breathes fire: every enemy takes 20% of your higher offense for each and is Burning for 2 turns. The breath takes 1 harmful status off each ally and leaves them Kindled through their next turn. An enemy already Burning takes everything its Burning had left at once. |
| `unbroken-drill` | Unbroken Drill | Strike, guard, breathe. The feet still count it out in sleep. | Your actions move through three positions. Strike: 35% more direct damage. Guard: 20% less direct damage taken until your next turn. Mend: recover 6% of base max HP. | Zombie Knight | Your actions move through three positions. Strike: 60% more direct damage. Guard: 35% less direct damage taken until your next turn. Mend: recover 11% of base max HP. The most wounded ally shares Guard and Mend at 50% strength. After every full drill, your next action holds all three positions. |
| `patient-web` | Patient Web | Each cut is placed where the last one will pull. | Your damaging actions leave 1 Thread on each enemy they hit. At 3 the web closes: the enemy takes 60% of your higher offense and loses its next turn. An Elite or Boss is left Tangled instead. Each time, that enemy needs 1 more. | Giant Spider | Your damaging actions leave 1 Thread on each enemy they hit. At 3 the web closes: the enemy takes 90% of your higher offense and loses its next turn. An Elite or Boss is left Tangled instead. Each time, that enemy needs 1 more. The first ally to hit an enemy each round leaves a Thread too. A bound or Tangled enemy takes 25% more direct damage from everyone. |
<!-- docs:end -->

`thornhide`, `reapers-instinct`, `arcane-font`, `unerring-will`, `banked-fire`, `unbroken-drill`, `patient-web`,
`sealed-bulwark`, `lodestone` and `grandmasters-focus` are each built around a mechanic no Artifact has, so they have no counterpart to copy.

`lodestone`'s `statBoost aggro +15` has no Artifact counterpart to copy, and it does not grow with level: it keeps
enemies looking at the bearer between pulls.
`+15` was calibrated against `aggro`'s own targeting-weight formula
(`P(target = X) = X.aggro / total party aggro)`,
`docs/gameplay-decisions/02-monster.md`), not `BalancePoints` — the game's
own docs explicitly exclude `aggro` from that formula, since it's a
relative weight, not an absolute power stat, so there's no shared
conversion rate to borrow the way `magicPower` borrowed `attack`'s. The 1
existing aggro-boosting effect in the game, the cursed-only
`curseAggroBoost` (`unstable-core`, `data/artifacts.json`), uses `+25` —
severe by design, since it's a downside with no opt-out. `+15` (60% of
that) is deliberately smaller: this is a positive, chosen "protector"
pick, not an imposed penalty, but still large enough to matter against
real base values (`data/classes.json`) — e.g. a Mage's `8` aggro becomes
`23`, nearly tripling how often monsters single them out, a real
tank-support build enabler rather than a token nudge.


---
<!-- docs:intent-end -->

## 11.3 Open follow-ups (not blocking, tracked for later tuning)

- The drop chance, the depth-1 and depth-cap weight tables, the Stardust a guard gives, the merge and change costs
  and what letting go returns are the most likely candidates for rebalancing after playtesting.
- **The pace these numbers are tuned for**, to be measured again when the pools or the numbers change: a first +1
  during the first run that beats the second boss; a +3 after about three runs that reach floor 20; a +5 in few slots
  after three such runs and in about half of them after ten; and a Memory that first fills up after several runs, not
  during the first.
<!-- docs:intent-begin -->
- **Measured pace** of a simulated player who reaches floor 20 each run, merges whenever possible, changes two
  abilities per run and fights every elite pair they meet (1.4 per run on average): about 66 Stardust a run, a first +1
  by the second boss in 74% of slots, a +3 after three runs in 94%, and a +5 in 6% of slots after three runs and in 73%
  after ten. Memory first fills up in the third run or later.
<!-- docs:intent-end -->
