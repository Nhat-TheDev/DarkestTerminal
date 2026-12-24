# §1. Class & Skill

*(section 1 of `00-index.md` — see that file for the full table of contents)*

Each class has a shared basic attack (slot 0) + several class-specific skills, plus 4 engine mechanics (percentage-based procs, self-buffs applied on a successful hit, stun that skips a turn, and skills whose effect differs depending on the target's side), and cooldowns measured in turns for some of the stronger skills. The roster is 15 classes (section 1.3): Knight, Mage, Rogue, Acolyte, Viking, Plague Doctor, Archer, Ninja, Summoner, Jester, Paladin, Warlock, Bard, Clockmaker and Druid. Every class has 5 class skills in slots 1-5 and its ultimate in slot 6 (the Druid fills slots 2-4 once per form, section 1.3.15); section 1.3.16 covers the slot-5 skills and the mechanics they brought. Every class-specific skill has 3 ranks of power scaling (section 1.4), and every class has 1 always-on passive skill (section 1.5). Archer and Ninja carry their own reactive and stealth mechanics (an interrupt/overwatch reaction, untargetable stealth). Section 1.7 covers the engine fields a skill opts into that are described once rather than under one class: critical hits, a summoned-combatant primitive, an execute/low-HP damage bonus, stackable status effects, a per-skill offense multiplier, and a summon death-burst.

A character who lands a basic attack recovers `combat.basicAttackMpPercent` (1%) of maximum MP, or `combat.magicBasicAttackMpPercent` (2%) if the class's original basic attack uses magic. A form change keeps the original rate. Recovery rounds to the nearest point, with a minimum of one and a cap at maximum MP. It triggers once per action even when several hits land. Misses, items, other skills and summon attacks grant no MP this way.

**Source of truth for every number below**: `data/classes.json`. This document describes the *shape* of each class's kit (which stat/target/mechanic each skill uses) — not the actual MP costs, damage/heal amounts, proc chances, or cooldown lengths, which live only in the JSON and get tuned there without needing a doc update.

**Naming convention**: every `id`/`name` for classes, skills, and status effects is in **English**, matching `data/classes.json`/`data/status-effects.json`/`data/monsters.json`. The descriptive/explanatory text in this document follows suit in English.

## 1.1 Stats & Balance Points

### Stat shape (level 1)

Class stats: **attack** (`attack`), **magic power** (`magicPower` — see below), **defense** (`defense`), **HP** (`maxHp`), **mana** (`maxMp`), **aggro** (`aggro` — the weight used when a monster picks its target, see `02-monster.md` section 2), **speed** (`speed` — priority for acting first, see `docs/technical-decisions.md` §2), **accuracy** (`accuracy` — landing attacks on fast targets, see `04-fear-combat.md` §4.4). Level-1 values for every class: `data/classes.json`.

- Knight has high `maxHp` and `defense`, `aggro` second only to the Paladin's, and low `speed` (it acts late). On top of the hits its aggro draws, Interpose, Watchful and Engage pull blows meant for others onto it; the Paladin still holds the party's top aggro.
- Mage has the lowest `defense`, low `aggro` (only the Summoner's is lower) and decent `speed`; it has the highest `magicPower`, and its `attack` is among the lowest, alongside the other casters (Plague Doctor, Warlock, Summoner) — Mage's damage carry comes from its spell skills (section 1.3.2), not its basic attack.
- Rogue has the highest `speed`/`attack`, low `defense`, and no `magicPower` (purely physical), and is the party's main damage source (section 1.3.3).
- Acolyte is balanced, with average `aggro` and decent `magicPower` (healing + secondary damage, lower than Mage's).
- Viking is a hybrid physical/lightning berserker: high risk, extremely high damage, purely physical active skills — no skill scales off `magicPower` directly (section 1.3.5).
- Plague Doctor is an AoE debuffer/support, favoring status effects (burn/poison/blind/weaken) over raw damage, plus a single-target heal and a dual heal+debuff ultimate (section 1.3.6).

Current values for every class, generated from `data/classes.json`:

<!-- docs:begin classStats -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Class | Max HP | Max MP | Attack | Defense | Magic power | Aggro | Speed | Accuracy |
|---|---|---|---|---|---|---|---|---|
| Knight | 135 | 30 | 12 | 12 | 0 | 20 | 8 | 8 |
| Mage | 75 | 60 | 3 | 5 | 16 | 8 | 10 | 13 |
| Rogue | 105 | 40 | 18 | 6 | 0 | 10 | 21 | 14 |
| Acolyte | 95 | 50 | 0 | 10 | 12 | 11 | 10 | 11 |
| Viking | 100 | 30 | 20 | 6 | 8 | 16 | 11 | 8 |
| Plague Doctor | 85 | 60 | 0 | 6 | 15 | 8 | 11 | 13 |
| Archer | 85 | 45 | 18 | 8 | 0 | 9 | 13 | 18 |
| Ninja | 110 | 45 | 12 | 8 | 0 | 8 | 16 | 16 |
| Summoner | 85 | 55 | 0 | 7 | 16 | 7 | 10 | 12 |
| Jester | 105 | 40 | 10 | 6 | 10 | 10 | 18 | 8 |
| Paladin | 130 | 30 | 9 | 10 | 8 | 22 | 5 | 7 |
| Warlock | 80 | 55 | 3 | 6 | 15 | 8 | 10 | 13 |
| Bard | 95 | 60 | 0 | 8 | 9 | 7 | 15 | 11 |
| Clockmaker | 105 | 45 | 14 | 8 | 0 | 8 | 11 | 16 |
| Druid | 95 | 55 | 7 | 7 | 7 | 8 | 10 | 12 |
<!-- docs:end -->

#### The `magicPower` stat and the `isMagic` flag

Any skill whose `damage`/`heal` is "magical" in nature (Mage's fire/lightning/ice elements, Acolyte's holy heal/purge, all of Plague Doctor's skills, and the Mage/Acolyte/Plague Doctor/Summoner/Warlock basic attacks) is flagged `isMagic: true` in `data/classes.json`. When the resolver computes damage/healing for an `isMagic` skill, it uses the caster's `source.magicPower` in place of `source.attack` — only the offense side of the formula changes; how defense is subtracted stays the same (full mitigation formula details: `docs/technical-decisions.md`, section "Handling by `effect.kind`"). Skills not flagged `isMagic` (the Knight/Rogue/Viking/Archer/Ninja/Jester/Paladin basic attacks, all of Knight's/Rogue's/Viking's skills, Purify's damage — enemy branch only) use `attack` as normal. Which skills carry `isMagic: true` for each class: `data/classes.json`.

`magicPower` grows by level along the same tapered curve shared with `attack`/`defense`/`maxHp`/`maxMp` (`06-level-system.md` §6.3), multiplied by a class-specific `growthWeights.magicPower` — see `06-level-system.md` §6.8.

#### `damageType` — independent of `isMagic`

A `damage`-kind `SkillEffect` can also carry a `damageType` (`"physical" | "magic" | "fire" | "ice"
| "lightning" | "poison" | "bleed" | "holy"`), keyed against a target `Monster`'s race resist/weak
(`02-monster.md`'s "Race, subRace & traits" section) — unrelated to `isMagic`, which only decides
`attack` vs `magicPower` as the offensive stat. Absent `damageType` defaults to `"physical"`, so
only skills that should carry a specific elemental/status identity are tagged: Mage's Fireball/Fire
Pillar (`fire`), Lightning Bolt/Lightning Storm (`lightning`), Ice Age (`ice`), Arcane Bolt
(`magic` — see below); Viking's Thunder God's Fury (`lightning`); Plague Doctor's Fire Vial
(`fire`), Spreading Toxic Fog (`poison`); Acolyte's Purify/Divine Descent enemy-facing damage only
(`holy`). Status-effect DoT ticks carry it the same way (`poisoned`/`bleeding`/`burning`/
`acid-burn`), as does `onHitAoeDamage` (`storm-empowered`'s lightning splash) — `damageType` is a
property of any `damage`-shaped effect, not something scoped to `perTurnEffects` specifically.

**Mage's basic attack, Arcane Bolt** (`arcane-bolt`), is `isMagic: true` (scales off
`magicPower`), consistent with its `damageType: "magic"` tag.

### Base stats balancing formula (Balance Points)

Comparing "how much stronger/weaker is this class than that one" at base stats (level 1) can't just add up `attack + defense + maxHp + maxMp + magicPower` directly — 1 point in each stat isn't worth the same amount.

**Conversion source**: use the per-level-up growth rate of the first tier from the shared growth table (`06-level-system.md` §6.3, `data/level-growth.json` → `tiers[0]`). Since this is a shared curve across every class (before multiplying by `growthWeights`), treat it as though the original design already defines its own **conversion rate**: tier-1's `attack` rate ⇔ tier-1's `defense` rate ⇔ tier-1's `maxHp` rate ⇔ tier-1's `maxMp` rate ⇔ tier-1's `magicPower` rate, all equal to **1 "balance point"**. `speed` and `accuracy` never scale with level, so they have no `tier1` rate to derive a conversion constant from — instead each uses a hand-picked constant, `speedRate` and `accuracyRate` (accuracy uses the same hand-picked value as speed), both in `fixedStatRates` (`data/growth-weights.json`) and the ones `MonsterBalancePoints` uses (`02-monster.md` "Monster Balance Points"), so char and monster BalancePoints stay on one consistent scale.

**Formula shape** (divide each stat by its tier-1 rate — or `speedRate` for `speed` and `accuracyRate` for `accuracy` — then sum):

```
BalancePoints = attack/tier1.attack + defense/tier1.defense + maxHp/tier1.maxHp + maxMp/tier1.maxMp + magicPower/tier1.magicPower + speed/speedRate + accuracy/accuracyRate
```

`aggro` is not part of the formula.

**How to use it**: compute `BalancePoints` for every class's base stats, compare against the group average — a class that deviates too far from the average (rule of thumb: roughly ±10%) is a sign that base stats are off-balance and need adjusting. Don't hand-maintain a comparison table here — recompute it against the current `data/classes.json` whenever this needs re-checking, since every class's stats can drift independently of this document.

Balance Points of each class against the roster average, scored with the formula above by `tools/game-editor/calc.ts`:

<!-- docs:begin balancePoints -->
*Generated from `data/classes.json` and `data/level-growth.json`, scored by `tools/game-editor/calc.ts` by `bun run docs:sync`. Do not edit.*

| Class | Balance points | Against the roster average |
|---|---|---|
| Knight | 26.0 | −0.0% |
| Mage | 26.1 | +0.5% |
| Rogue | 26.1 | +0.4% |
| Acolyte | 25.9 | −0.5% |
| Viking | 26.1 | +0.3% |
| Plague Doctor | 26.1 | +0.3% |
| Archer | 26.2 | +0.6% |
| Ninja | 26.0 | +0.1% |
| Summoner | 25.9 | −0.3% |
| Jester | 26 | +0.0% |
| Paladin | 26.0 | −0.1% |
| Warlock | 25.8 | −0.7% |
| Bard | 26.0 | −0.1% |
| Clockmaker | 25.9 | −0.3% |
| Druid | 26.0 | −0.1% |
| Roster average | 26.0 | — |
<!-- docs:end -->

## 1.2 Basic attack (every class, slot 0)

Free (`mpCost 0`), always available from level 1, unlimited uses, no cooldown, `target: singleEnemy`, a flat `damage` effect with `amount: 0` → damage comes entirely from `mitigatedOffense(attack, defense)` (the mitigation formula, `docs/technical-decisions.md`), true "baseline damage" (identical to the monster basic-attack formula). The name depends on class, with no mechanical purpose beyond being a free fallback when out of MP:

<!-- docs:begin basicAttacks -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Class | Skill id | Name | Damage stat |
|---|---|---|---|
| Knight | `slash` | Slash | attack |
| Mage | `arcane-bolt` | Arcane Bolt | magicPower |
| Rogue | `stab` | Stab | attack |
| Acolyte | `smite` | Smite | magicPower |
| Viking | `axe-slash` | Axe Slash | attack |
| Plague Doctor | `vial-toss` | Vial Toss | magicPower |
| Archer | `quick-shot` | Quick Shot | attack |
| Ninja | `kunai-strike` | Kunai Strike | attack |
| Summoner | `hollow-pulse` | Hollow Pulse | magicPower |
| Jester | `knife-flick` | Knife Flick | attack |
| Paladin | `mace-strike` | Mace Strike | attack |
| Warlock | `eldritch-bolt` | Eldritch Bolt | magicPower |
| Bard | `snapped-string` | Snapped String | magicPower |
| Clockmaker | `flung-cog` | Flung Cog | attack |
| Druid | `thorn-lash` | Thorn Lash | magicPower |
<!-- docs:end -->

*Most basic attacks deal physical damage and scale from `attack`. Magic basics use `magicPower` instead; Vial Toss is magic but has no explicit damage type. Each attack's `offenseMultiplierPercent` sets its share of the relevant stat; an absent value means the full stat. Exact values are in `data/classes.json`.*

## 1.3 Classes

The first class-specific skills are unlocked at level 1 (on top of the always-available basic attack), the rest unlock gradually via each skill's `unlockLevel` field. `slot`/`unlockLevel`/`cooldownTurns` match the field of the same name in `SkillDefinition` (see `docs/technical-decisions.md` §4) — `usesPerCombat` is not used for character skills (section 1.8, "Design notes", the `usesPerCombat` bullet).

**Reading the Effects column**: per `src/engine/resolver.ts`'s `resolveSkillEffect` case `"damage"`, the engine computes `finalDamage = amount + mitigatedOffense(attack * offenseMultiplier, defense)`, where `offenseMultiplier = (effect.offenseMultiplierPercent ?? 100) / 100` — the caster's `attack` stat is mitigated by the target's `defense` same as always, but is scaled by this **per-skill, per-rank** multiplier *before* mitigation (see section 1.7.5). `amount` is a flat bonus added on top of the mitigated term, unaffected by defense mitigation. So a damage entry reads `damage <amount> + <percent>% ATK` (`MAG` for a magic skill), with the values for ranks 1, 2 and 3 separated by slashes; both are the exact `SkillEffect.amount` and `SkillEffect.offenseMultiplierPercent` (100 when absent) from `data/classes.json`. `heal` works the same way (`heal <amount> + <percent>% MAG`, `case "heal"`: `amount + magicPower * offenseMultiplier`). A value that is the same at every rank is written once. A multi-hit skill (e.g. Rogue's Flurry Assault) lists each hit, and identical hits are folded into `×N`.

**Writing `description` text for a skill**: see `02-monster.md`'s "Writing `description` text"
section — the same rule (flavor only; no mechanical notes, no cross-references to another skill by
name, no numbers/stat references) applies to every skill's `description` field, in
`data/classes.json` as much as `data/monster-skills.json`.

### 1.3.1 Knight — shield-bearing captain: guards one ally, drives the others

<!-- docs:begin classSkills class=knight -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `interpose` | Interpose | singleAlly | 3 | 5 / 10 / 14 | 1 / 7 / 15 | status interposed (2 / 3 / 4 turns); not on the caster | buff |
| 2 | `breach` | Breach | singleEnemy | 3 | 5 / 11 / 16 | 1 / 7 / 15 | damage 6 / 9 / 12 + 70 / 80 / 90% ATK; status breached / breached-ii / breached-iii (1 turn); +15 speed for turn order this round | — |
| 3 | `rally` | Rally | allAllies | 3 | 14 / 21 / 28 | 10 / 25 / 45 | fear -8 / -10 / -12 (9 / 11 / 14% of current); status rallied / rallied-ii / rallied-iii (2 turns) | buff |
| 4 | `heavy-charge` | Heavy Charge | allEnemies | 3 | 22 / 35 / 41 | 15 / 40 / 65 | damage 21 / 33 / 46 + 75 / 90 / 105% ATK; status stunned (1 turn, 40 / 55 / 60% chance) | — |
| 5 | `engage` | Engage | singleEnemy | 4 | 36 / 49 / 52 | 25 / 50 / 75 | damage 15 / 20 / 30 + 85 / 100 / 120% ATK; status taunt (1 turn, target self); status engaged / engaged-ii / engaged-iii (1 turn, target self) | — |
| 6 | `sword-judgment` | Sword Judgment | singleEnemy | 5 | 50 / 67 / 67 | 35 / 70 / 100 | damage 40 / 55 / 70 + 115 / 130 / 155% ATK; status weakened-ii (2 turns, 50 / 65 / 85% chance, onHitDurationTurns — / — / 0) | ultimate |
<!-- docs:end -->

How each skill works:

- `interpose` — `applyStatusEffect "interposed"` (2 / 3 / 4 turns) on one other ally. While it lasts, a monster's single-target damaging attack aimed at that ally goes to the Knight instead, as long as the Knight is alive and not stunned. The hit is rolled against the Knight's defense, and a cast that already targets the Knight never hits it twice. Area attacks, skills without a damage effect, and a confused monster's blows on its own side are not redirected; a boss's telegraph is turned when it is released, since its target is only chosen then (`interceptTarget`, `src/engine/interception.ts`; `StatusEffectDefinition.interceptsForSource`)
- `breach` — a `damage` hit on one enemy, then `applyStatusEffect "breached"` (rank variants `-ii`/`-iii`, 1 turn) on it. `turnOrderSpeedBonus` moves the Knight up the turn order in the round it is cast, so the rest of the party usually acts after it. `breached` ticks as `statMod`, so it lasts to the end of that round: every direct hit on the foe deals `damageTakenPercent` more (skills, summons, items, artifact/ability `autoDamage` and reflects alike), and each damaging skill a party member other than the Knight lands on it rolls `buffsAttackerOnHit.chance` once to give that attacker `through-the-breach` (attack and magic power, 2 turns: the rest of this round and the next)
- `rally` — `modifyStat fear` (instant, whole party; `percentOfCurrent` also takes that share of each character's current fear) + `applyStatusEffect "rallied"` (temporary attack and magic power buff, same amount for both, whole party)
- `heavy-charge` — `damage`/enemy — accuracy rolled **separately per enemy** (`04-fear-combat.md` section 4)
- `engage` — a `damage` hit on one enemy, then `applyStatusEffect "taunt"` + `applyStatusEffect "engaged"` (rank variants `-ii`/`-iii`) on the Knight for 1 turn (per-effect `target: "self"`): while it lasts, each monster hit that lands on the Knight is answered with a strike at that monster alone; the second counter ends it at once (`counterAttack`, section 1.3.16)
- `sword-judgment` — `damage` — **always hits**, its effectiveness scales down with fear via a dedicated ultimate formula (`04-fear-combat.md` section 4)

*Interpose protects one ally from single-target hits, while Rally is a whole-party buff. The Flags column marks skills that receive `isBuff: true` — see the `durationTurns` rule for buffs in section 1.6, the cooldown and speed rules in section 1.8, and `docs/technical-decisions.md` §4.7. MP costs, effects and cooldowns are in the table above, generated from `data/classes.json`.*

### 1.3.2 Mage — ranged magic damage, fragile; fire/lightning/ice school

<!-- docs:begin classSkills class=mage -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `fireball` | Fireball | singleEnemy | — | 8 / 15 / 20 | 1 / 7 / 15 | damage 10 / 13 / 16 + 100 / 105 / 115% MAG (fire); status burning (2 turns, 30 / 40 / 50% chance) | magic |
| 2 | `lightning-bolt` | Lightning Bolt | singleEnemy | — | 10 / 18 / 24 | 1 / 7 / 15 | damage 12 / 15 / 20 + 100 / 110 / 125% MAG (lightning); status stunned (1 turn, 20 / 28 / 35% chance) | magic |
| 3 | `fire-pillar` | Fire Pillar | allEnemies | 2 | 23 / 34 / 43 | 10 / 25 / 45 | damage 12 / 15 / 20 + 75 / 85 / 100% MAG (fire); status burning (2 turns, 50 / 65 / 80% chance) | magic |
| 4 | `lightning-storm` | Lightning Storm | allEnemies | 3 | 37 / 59 / 67 | 15 / 40 / 65 | damage 15 / 25 / 40 + 85 / 100 / 115% MAG (lightning); status stunned (1 turn, 30 / 40 / 55% chance) | magic |
| 5 | `frost-lance` | Frost Lance | singleEnemy | 3 | 61 / 75 / 86 | 25 / 50 / 75 | damage 20 / 30 / 40 + 125 / 150 / 175% MAG (ice); status chilled (2 turns) | magic |
| 6 | `ice-age` | Ice Age | allEnemies | 5 | 85 / 100 / 110 | 35 / 70 / 100 | damage 25 / 35 / 45 + 130 / 150 / 175% MAG (ice); status chilled (2 turns) | ultimate · magic |
<!-- docs:end -->

How each skill works:

- `fireball` — `damage` + chance to `applyStatusEffect "burning"`
- `lightning-bolt` — `damage` + chance to `applyStatusEffect "stunned"`
- `fire-pillar` — `damage`/enemy + chance to `applyStatusEffect "burning"` **per enemy** (rolled separately for each target, both accuracy and proc)
- `lightning-storm` — `damage`/enemy + chance to `applyStatusEffect "stunned"` **per enemy**
- `frost-lance` — heavy single-target `damage` (`ice`) + a guaranteed `applyStatusEffect "chilled"`: a stackable speed cut; the second stack clears both and leaves the target `frozen`, which costs it its next turn like a stun (`onMaxStacks`, section 1.3.16)
- `ice-age` — `damage`/enemy + a guaranteed `chilled` on each, stacking with Frost Lance's — **always hits**, its effectiveness scales down with fear via a dedicated ultimate formula (`04-fear-combat.md` section 4)

*All of Mage's skills are `isMagic: true`, so the engine substitutes `magicPower` for `attack` in the same formula (`amount + mitigatedOffense(magicPower * offenseMultiplier, defense)`) — see the "Reading the Effects column" note under section 1.3 for how `offenseMultiplier` is read per skill/rank from `data/classes.json`.*

*Mage is purely fire/lightning/ice, with a kit focused on damage plus burn/stun procs. Arcane Bolt (slot 0) covers the "free action when out of mana" role. MP costs, damage amounts, and proc chances: `data/classes.json`.*

### 1.3.3 Rogue — single-target burst, highest speed in the party

The Rogue is the team's main damage source by design. Backstab and Flurry Assault are the burst; Poison Bomb and Poison Coat keep poison on the target, and Venomcraft poisons slower targets and adds to every hit on a poisoned one. Poison ticks off the target's max HP and meets only a share of a monster's defense (section 1.6, "Damage over time"), so the Rogue's lead over the rest of the party grows the deeper the run goes.

<!-- docs:begin classSkills class=rogue -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `poison-coat` | Poison Coat | self | 4 | 6 / 11 / 14 | 1 / 7 / 15 | status poison-coated / poison-coated-ii / poison-coated-iii (3 turns, onHitDurationTurns 3); status venom-edge / venom-edge-ii (3 turns) | buff |
| 2 | `knife-throw` | Knife Throw | singleEnemy | — | 6 / 11 / 14 | 1 / 7 / 15 | damage 15 / 18 / 22 + 90 / 100 / 115% ATK | — |
| 3 | `backstab` | Backstab | singleEnemy | 1 | 14 / 20 / 25 | 10 / 25 / 45 | damage 12 / 16 / 20 + 115 / 125 / 140% ATK (ignores 10 / 12 / 15% defense) | — |
| 4 | `poison-bomb` | Poison Bomb | allEnemies | 3 | 22 / 34 / 39 | 15 / 40 / 65 | damage 12 / 22 / 35 + 50 / 60 / 70% ATK; status poisoned / poisoned-ii / poisoned-iii (3 turns) | — |
| 5 | `venom-brand` | Venom Brand | singleEnemy | 3 | 36 / 45 / 50 | 25 / 50 / 75 | damage 10 / 15 / 20 + 70 / 80 / 95% ATK (+10% per poisoned stack / +12% per poisoned stack / +15% per poisoned stack); status poison-vulnerable (3 / 3 / 4 turns) | — |
| 6 | `flurry-assault` | Flurry Assault | singleEnemy | 5 | 49 / 63 / 63 | 35 / 70 / 100 | damage 9 / 12 / 15 + 55 / 70 / 85% ATK; damage 12 / 16 / 20 + 55 / 70 / 85% ATK; damage 15 / 20 / 25 + 55 / 70 / 85% ATK | ultimate |
<!-- docs:end -->

How each skill works:

- `poison-coat` — `applyStatusEffect "poison-coated"` (self-buff, **does not** deal damage itself — every `damage` effect this actor deals while the buff is active automatically poisons the target hit, at the skill's rank (`poison-coated` / `-ii` / `-iii`, each naming its own level of `poisoned`); see "on-hit rider" in `docs/technical-decisions.md` §4.2)
- `knife-throw` — `damage`
- `backstab` — `damage`
- `poison-bomb` — `damage`/enemy + `applyStatusEffect "poisoned"` per enemy — accuracy rolled separately per enemy
- `venom-brand` — light `damage` + a guaranteed `applyStatusEffect "poison-vulnerable"`: while it lasts the target resists Poison less and takes more damage from every Poison source (section 1.6)
- `flurry-assault` — several consecutive `damage` hits — **always hits**, its effectiveness scales down with fear via a dedicated ultimate formula (`04-fear-combat.md` section 4)

*Poison Coat is a self-buff that "coats the weapon in poison" — its value comes indirectly through subsequent hits. Rogue has no dedicated defensive skill — the kit is 100% offense/debuff. MP costs, damage amounts, and cooldowns: `data/classes.json`.*

**On Poison Coat and the "buffs are always 1 turn" rule**: `poison-coat` is **not** forced down to a 1-turn duration the way Rally is, even though it is also a self-buff — see `poison-coat`'s `applyStatusEffect` effect in `data/classes.json` for its actual `durationTurns`. `poison-coated` carries no `modifyCombatStat` — it's a buff-rider (it toggles the "attacks auto-apply poison" mechanic). How long the poison each hit applies lasts is the `onHitDurationTurns` on that same effect, separate from the coat's own `durationTurns`; Serpent Oil's item effect declares its own. Its cooldown follows the shared "duration + 1" formula (§1.8, "Design notes").

### 1.3.4 Acolyte — healing + team-wide fear reduction

<!-- docs:begin classSkills class=acolyte -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `prayer` | Prayer | singleAlly | 2 | 8 / 14 / 19 | 1 / 7 / 15 | fear -14 / -20 / -26; status fortify / fortify-ii / fortify-iii (2 turns) | — |
| 2 | `heal` | Heal | singleAlly | — | 8 / 15 / 21 | 1 / 7 / 15 | heal 16 / 22 / 30 + 90 / 100 / 115% MAG (up to +40% as the target's fear rises to 70 / up to +45% as the target's fear rises to 70 / up to +60% as the target's fear rises to 70); status consoled (2 turns, not on summons) | magic |
| 3 | `purify` | Purify | singleAllyOrEnemy | 1 | 17 / 26 / 32 | 10 / 25 / 45 | remove one harmful status (on allies); status absolved / absolved-ii / absolved-iii (2 turns, on allies, not on summons); damage 15 / 20 / 27 + 100 / 110 / 120% MAG (on enemies, holy) | magic |
| 4 | `mass-heal` | Mass Heal | allAllies | 3 | 28 / 44 / 50 | 15 / 40 / 65 | heal 25 / 32 / 40 + 60 / 70 / 85% MAG (up to +40% as the target's fear rises to 70 / up to +45% as the target's fear rises to 70 / up to +50% as the target's fear rises to 70); status consoled (2 turns, not on summons); remove every harmful damage-over-time status | magic |
| 5 | `sanctuary` | Sanctuary | allAllies | 4 | 48 / 64 / 69 | 25 / 50 / 75 | status sanctified / sanctified-ii / sanctified-iii (3 turns); status steadfast (2 turns); status cleansing-light / cleansing-light-ii / cleansing-light-iii (2 turns, target self) | buff · magic |
| 6 | `divine-descent` | Divine Descent | allAlliesAndEnemies | 5 | 73 / 96 / 96 | 35 / 70 / 100 | heal 25 / 30 / 40 + 75 / 85 / 95% MAG (on allies, up to +42% as the target's fear rises to 70 / up to +46% as the target's fear rises to 70 / up to +50% as the target's fear rises to 70); fear -15 / -20 / -25 (on allies); status consoled (2 turns, on allies, not on summons); damage 25 / 30 / 40 + 100 / 115 / 130% MAG (on enemies, holy) | ultimate · magic |
<!-- docs:end -->

How each skill works:

- `prayer` — `modifyStat fear` + `applyStatusEffect "fortify"` (2 turns) on the same ally. Its cooldown lets one ally keep `fortify` up continuously when Prayer is recast every time it comes off cooldown
- `heal` — `heal`, raised by `highFearHealBonus` the greater the recipient's fear (nothing at 0, the full bonus at its threshold and above), then `consoled`: a small `fearResistPercent` status that ends with the fight, refreshed rather than stacked and skipped on summons, which carry no fear. The status lands even on an ally at full HP
- `purify` — targeting an ally → `removeStatusEffect` (strips 1 debuff) + `absolved` (rank variants `-ii`/`-iii`), a debuff resist that ends with the fight. It lands whether or not there was a debuff to strip, and summons don't get it; targeting an enemy → `damage`
- `mass-heal` — `heal` with `highFearHealBonus` and `consoled` like Heal, + `removeStatusEffect` with `removesHarmfulDots`: every damage-over-time status on each ally goes
- `sanctuary` — every ally gets `sanctified` (a heal over time off the Acolyte's magic power, rank variants `-ii`/`-iii`) and `steadfast` (a `fearResistPercent` status, section 1.3.16); the Acolyte also gets `cleansing-light` (rank variants `-ii`/`-iii`) for 2 turns, which turns its basic attack into Cleansing Smite, a holy strike off magic power (`basicAttackOverride`, section 1.3.16)
- `divine-descent` — allies → `heal` with `highFearHealBonus` + `modifyStat fear` + `consoled`; enemies → `damage` — **always hits**, its effectiveness scales down with fear via a dedicated ultimate formula (`04-fear-combat.md` section 4)

*Sanctuary is the only Acolyte skill with the buff flag. Prayer's `fortify` is a stat modifier like any other, but Prayer itself resolves in plain speed order (Acolyte is slow), so on the round it's cast a faster monster can act before the ally is fortified.*

*Acolyte does have real damage options (Purify targeting an enemy, Divine Descent, and the Smite basic attack) alongside its primary healer role. MP costs, heal/damage amounts, and cooldowns: `data/classes.json`.*

### 1.3.5 Viking — hybrid physical/lightning berserker, high risk/extremely high damage

Base stats (attack/magicPower/defense/maxHp/maxMp/aggro/speed) and `growthWeights`: `data/classes.json` — this section describes shape only, not current tuning (same caveat as the rest of this document).

`magicPower` feeds the damage portion of the passive proc `storm-empowered` (section 1.3.5.1); it is not used to scale active skills — all of the Viking's active skills are physical.

Basic attack (slot 0, same as every class — section 1.2): **Axe Slash** (`axe-slash`), physical.

<!-- docs:begin classSkills class=viking -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `lightning-axe` | Lightning Axe | self | 4 | 5 / 8 / 11 | 1 / 7 / 15 | status storm-empowered / storm-empowered-ii / storm-empowered-iii (3 turns); status storm-recoil (1 turn) | buff |
| 2 | `frenzied-slash` | Frenzied Slash | singleEnemy | — | 5 / 8 / 11 | 1 / 7 / 15 | damage 10 / 14 / 18 + 95 / 100 / 105% ATK; status deep-wound (3 turns, 70 / 85 / 100% chance); with status storm-empowered: ignores 30% defense | — |
| 3 | `throw-axe` | Throw Axe | singleEnemy | 2 | 11 / 16 / 19 | 10 / 25 / 45 | damage 15 / 20 / 25 + 100 / 110 / 120% ATK; with status storm-empowered: ignores 30% defense | — |
| 4 | `spinning-axe` | Spinning Axe | allEnemies | 3 | 17 / 26 / 30 | 15 / 40 / 65 | damage 16 / 22 / 35 + 65 / 75 / 90% ATK; status deep-wound (3 turns, 40 / 55 / 70% chance); with status storm-empowered: ignores 30% defense | — |
| 5 | `desperate-cleave` | Desperate Cleave | singleEnemy | 3 | 25 / 33 / 35 | 25 / 50 / 75 | damage 16 / 22 / 29 + 120 / 140 / 165% ATK; with status storm-empowered: ignores 30% defense; caster below 50% HP: +60% offense, 40% lifesteal | — |
| 6 | `thunder-gods-fury` | Thunder God's Fury | allEnemies | 5 | 38 / 49 / 49 | 35 / 70 / 100 | damage 36 / 50 / 65 + 100 / 125 / 160% ATK (lightning); with status storm-empowered: ignores 60% defense, consumes it | ultimate |
<!-- docs:end -->

How each skill works:

- `lightning-axe` — `applyStatusEffect "storm-empowered"` + temporary defense debuff + temporary aggro buff
- `frenzied-slash` — `damage` (physical) + chance to `applyStatusEffect "deep-wound"` — **conditionalBonus**: extra `ignoreDefensePercent` if currently carrying `storm-empowered`
- `throw-axe` — `damage` (physical) — same `storm-empowered` conditionalBonus
- `spinning-axe` — `damage`/enemy + chance to `applyStatusEffect "deep-wound"` — same `storm-empowered` conditionalBonus

`deep-wound` has no tick of its own: each direct hit its bearer survives tears it for more `bleed` damage, a flat amount plus a share of its max HP that grows as its HP falls (`woundOnHit`, `docs/developer-guide.md`). A monster's defense blunts it the same way it blunts a DoT tick (section 1.6, "Damage over time"). It does not stack, and a race fully resistant to `bleed` never takes it.
- `desperate-cleave` — heavy single-target `damage`; while the Viking is below its `casterHpBelowBonus` threshold the hit gains extra offense and lifesteal (section 1.3.16); under `storm-empowered` it also ignores part of the target's defense (`conditionalBonus`)
- `thunder-gods-fury` — `damage`/enemy — **always hits** (isUltimate), a bigger `storm-empowered` conditionalBonus, **and consumes `storm-empowered`** after use

*Skills 2-6 are all purely physical (not `isMagic`) — the Viking's magic damage only comes indirectly through the `storm-empowered` proc (1.3.5.1), not directly through the skill formula the way Mage/Acolyte work.*

#### 1.3.5.1 `storm-empowered` and `conditionalBonus`

Two schema fields (`src/types/skills.ts`) exist only for the Viking:

**a) `onHitAoeDamage` on `StatusEffectDefinition`** — a buff that deals its own AoE damage once per basic attack or skill cast that lands at least one hit, regardless of how many hits or targets the cast has. It does not trigger if the cast lands no hit:

```ts
onHitAoeDamage?: { amount: number; isMagic?: boolean; ignoreDefensePercent?: number; offenseMultiplierPercent?: number; damageType?: DamageType };
```

Status effect `storm-empowered` (shape — actual `amount`/`offenseMultiplierPercent`/`ignoreDefensePercent` live in `data/status-effects.json`, `durationTurns` on `lightning-axe`'s applying effect in `data/classes.json`; row also included in the summary table, section 1.6):

```json
{
  "id": "storm-empowered",
  "name": "Storm-Empowered",
  "onHitAoeDamage": { "amount": "<see data/status-effects.json>", "isMagic": true, "offenseMultiplierPercent": "<see data/status-effects.json>", "ignoreDefensePercent": "<see data/status-effects.json>", "damageType": "lightning" }
}
```

**b) `conditionalBonus` on `SkillDefinition`** — adds extra `ignoreDefensePercent` to a skill's `damage` effects *only when* the caster is currently carrying a specified status, optionally consuming that status after use (used for the slot-6 ultimate):

```ts
conditionalBonus?: {
  requiresStatusId: Id;
  ignoreDefensePercentBonus: number;
  consumesStatus?: boolean;
};
```

Placed at the `SkillDefinition` level (not `SkillEffect`) — it only triggers when the condition is met.

### 1.3.6 Plague Doctor — debuffer/support, favors effects over raw damage

Base stats and `growthWeights`: `data/classes.json`, same caveat as section 1.3.5.

Role: an AoE debuffer (burn/poison/blind/weaken), with 1 single-target heal skill and 1 dual-purpose heal+debuff ultimate.

Basic attack (slot 0): **Vial Toss** (`vial-toss`), `isMagic: true` (see the footnote under section 1.2).

<!-- docs:begin classSkills class=plague-doctor -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `fire-vial` | Fire Vial | singleEnemy | — | 8 / 13 / 17 | 1 / 7 / 15 | damage 10 / 12 / 16 + 90 / 95 / 105% MAG (fire, on reaction: flammable goes on first (3 turns)); status burning (2 turns, 60 / 70 / 80% chance); Toxicity +2, or −3 on the reaction Combustion | magic |
| 2 | `healing-draught` | Healing Draught | singleAlly | — | 10 / 16 / 21 | 1 / 7 / 15 | heal 7 / 10 / 15 + 40 / 45 / 50% MAG; status mending / mending-ii / mending-iii (2 turns) | magic |
| 3 | `blinding-vial` | Blinding Vial | singleEnemy | 2 | 18 / 26 / 31 | 10 / 25 / 45 | damage 10 / 15 / 23 + 80 / 85 / 95% MAG; status blinded / blinded-ii / blinded-iii (2 turns, 80 / 85 / 90% chance, on reaction: 100% chance); Toxicity +2, or −4 on the reaction Neurotoxin | magic |
| 4 | `spreading-toxic-fog` | Spreading Toxic Fog | allEnemies | 3 | 30 / 45 / 51 | 15 / 40 / 65 | damage 20 / 30 / 45 + 50 / 65 / 85% MAG (poison); status poisoned (3 turns, 85% chance, level I/II/III odds 70/25/5 / 40/40/20 / 15/40/45%, on reaction: 100% chance, level odds 15/55/30%, toxic-saturation goes on first (3 turns) / on reaction: 100% chance, level odds 10/50/40%, toxic-saturation goes on first (3 turns) / on reaction: 100% chance, level odds 5/45/50%, toxic-saturation goes on first (3 turns)); status weakened (2 turns, 70% chance, level I/II odds 80/20 / 55/45 / 30/70%); Toxicity +2, or −4 on the reaction Toxic Saturation | magic |
| 5 | `volatile-flask` | Volatile Flask | allEnemies | 4 | 48 / 63 / 67 | 25 / 50 / 75 | damage 8 / 12 / 16 + 20 / 25 / 35% MAG (fire, 2–6 hits, +10% per debuff on the target / +12% per debuff on the target / +15% per debuff on the target, on reaction: 2 more hits); Toxicity +1, or −5 on the reaction Chain Reaction | magic |
| 6 | `total-plague` | Total Plague | allAlliesAndEnemies | 6 | 72 / 92 / 92 | 35 / 70 / 100 | damage 15 / 20 / 25 + 85 / 95 / 110% MAG (on enemies, on reaction: systemic-collapse goes on first (3 turns)); status poisoned (3 turns, on enemies, 80 / 85 / 90% chance); status burning (2 turns, on enemies, 80 / 85 / 90% chance); heal 20 / 25 / 31 + 60 / 65 / 70% MAG (on allies); remove one harmful status (on allies); Toxicity +3, or −5 on the reaction Systemic Collapse | ultimate · magic |
<!-- docs:end -->

How each skill works:

- `fire-vial` — `damage` + chance to `applyStatusEffect "burning"`
- `healing-draught` — `heal` on cast, plus `applyStatusEffect "mending"` (2 turns) that repeats the same heal at the start of each of the next 2 rounds — 3 heals in total. See `mending` below
- `blinding-vial` — `damage` + chance to `applyStatusEffect "blinded"`
- `spreading-toxic-fog` — `damage`/enemy + chance to `applyStatusEffect "poisoned"` + chance to `applyStatusEffect "weakened"`, each landing at a level picked by its `rankWeights` (`poisoned`/`-ii`/`-iii`, `weakened`/`-ii`)
- `volatile-flask` — `damage`/enemy struck 2-6 times each (`hitCountRange`), every strike growing with the number of debuffs on that enemy (`scalesWithDebuffCount`, section 1.3.16)
- `total-plague` — allies → `heal` + `removeStatusEffect`; enemies → `damage` + chance to `applyStatusEffect "poisoned"` + chance to `applyStatusEffect "burning"` — **always hits** (isUltimate)

*All skills are `isMagic: true`. The ultimate (slot 6) splits its effects by `appliesToRelation: "ally" | "enemy"` (2 sides) — the same mechanic as `divine-descent` (section 1.3.4).*

#### 1.3.6.1 `mending` — a heal over time that scales off the caster

Healing Draught's lingering heal. Each rank has its own status (`mending`/`-ii`/`-iii`), and each one's `heal` perTurnEffect carries an `offenseMultiplierPercent` on top of its flat `amount`, the same shape as an instant heal. A status's per-turn tick resolves with the bearer as its own source, so scaling it the usual way would read the bearer's `magicPower`. Instead, when a magic skill applies (or refreshes) a status whose `heal` perTurnEffects carry an `offenseMultiplierPercent`, the caster's `magicPower` at that moment is stored on the active status (`ActiveStatusEffect.sourceMagicPower`), and every tick heals `amount + sourceMagicPower × offenseMultiplierPercent`. A heal-over-time with no `offenseMultiplierPercent` does not scale off any caster: `regeneration` and the barter regens heal their flat `amount`, and a `maxHpPercent` heal works as described in section 1.6.

Healing Draught's first heal is a plain `heal` effect in the skill itself, with the same numbers as its rank's `mending`. That's what makes the first heal land on the cast instead of at the next round start, where a freshly applied heal-over-time first ticks. Recasting on an ally who still has `mending` refreshes it to 2 turns with the new caster's `magicPower`, and any ticks left over from the old application are lost.

<!-- docs:begin statusEffects ids=mending,mending-ii,mending-iii -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `mending` | Mending | heal 7 + 40% caster MAG per turn |
| `mending-ii` | Mending | heal 10 + 45% caster MAG per turn; rankOf mending; rankLevel 2 |
| `mending-iii` | Mending | heal 15 + 50% caster MAG per turn; rankOf mending; rankLevel 3 |
<!-- docs:end -->

#### 1.3.6.2 `blinded` — an accuracy penalty, rolled in `rollHits()`

Plague Doctor's other debuffs (`burning`, `poisoned`, `weakened`) are the shared statuses in section 1.6. `blinded` shape (current `accuracyPenaltyPercent` lives in `data/status-effects.json`, `durationTurns` on each applying effect in `data/classes.json`):

```json
{
  "id": "blinded",
  "name": "Blinded",
  "accuracyPenaltyPercent": "<see data/status-effects.json>",
  "perTurnEffects": []
}
```

`blinded` reduces the bearer's own chance to land its attacks/skills by a flat percentage for the duration, rather than weakening its `attack` stat — thematically "can't see" means "misses more", not "hits softer". The field is `StatusEffectDefinition.accuracyPenaltyPercent?: number`, read by `rollHits()` (`src/engine/damageMath.ts`) from the source's active statuses whether the source is a character or a monster, combined with the fear-based penalty when both apply and clamped to 100%. The combined penalty multiplies the gap chance from accuracy against speed (`04-fear-combat.md` §4.4). Fear only applies to characters, so a status like `blinded` is the only accuracy penalty a *monster* can carry.

`isHelpfulStatusEffect()` (`src/engine/statusRoles.ts`) counts any status with `accuracyPenaltyPercent` set as harmful: `blinded` has none of the other harmful markers (`stuns`/`vulnerableTo`, a `damage` `perTurnEffect`, a negative `modifyCombatStat`), so without that check it would read as a buff.

### 1.3.7 Archer — single-target damage, CC, critical hits, stat debuffs

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — between Knight and Rogue on attack, reflecting a single-target physical striker, and in line with the roster's `BalancePoints` formula (section 1.1's "Base stats balancing formula").

Basic attack (slot 0): **Quick Shot** (`quick-shot`), physical, bow, sub-100% offense (ranged — see the footnote under section 1.2).

<!-- docs:begin classSkills class=archer -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `aimed-shot` | Aimed Shot | singleEnemy | — | 6 / 11 / 15 | 1 / 7 / 15 | damage 15 / 20 / 25 + 90 / 95 / 105% ATK (crit 30 / 35 / 40%) | — |
| 2 | `overwatch` | Overwatch | self | 2 | 8 / 15 / 21 | 1 / 7 / 15 | status overwatched / overwatched-ii / overwatched-iii (1 turn) | buff |
| 3 | `volley-shot` | Volley Shot | allEnemies | 2 | 18 / 25 / 35 | 10 / 25 / 45 | damage 10 / 14 / 19 + 60 / 70 / 85% ATK | — |
| 4 | `crippling-shot` | Crippling Shot | singleEnemy | 2 | 28 / 40 / 51 | 15 / 40 / 65 | damage 20 / 25 / 30 + 85 / 100 / 120% ATK; status stagger (1 turn, 30 / 40 / 50% chance); status weakened (2 turns, 50 / 60 / 70% chance) | — |
| 5 | `piercing-arrow` | Piercing Arrow | singleEnemy | 2 | 46 / 62 / 67 | 25 / 50 / 75 | damage 15 / 20 / 30 + 105 / 125 / 150% ATK (crit 25 / 30 / 35%, ignores 50 / 55 / 60% defense) | — |
| 6 | `deadeye-shot` | Deadeye Shot | singleEnemy | 5 | 67 / 89 / 89 | 35 / 70 / 100 | damage 25 / 35 / 45 + 120 / 130 / 150% ATK (crit 100%) | ultimate |
<!-- docs:end -->

How each skill works:

- `aimed-shot` — `damage` + high `critChance` (signature crit skill)
- `overwatch` — `applyStatusEffect "overwatched"` — see section 1.3.7.1 for the interrupt mechanic
- `volley-shot` — `damage`/enemy — uses an `offenseMultiplierPercent` below 100, see below <!-- docs:intent -->
- `crippling-shot` — `damage` + chance to `applyStatusEffect "stagger"` (skips the target's next turn) + chance to `applyStatusEffect "weakened"` (defense debuff, reused from section 1.6)
- `piercing-arrow` — `damage` that ignores part of the target's defense (`ignoreDefensePercent`) + a crit chance
- `deadeye-shot` — `damage` — **always hits**, always crits, effectiveness scales down with fear via the ultimate formula (`04-fear-combat.md` §4)

**Volley Shot** hits for a reduced share of the caster's `attack` (its `offenseMultiplierPercent`, in the table above), weaker than a skill that uses `attack` at its full, un-scaled value — the trade for hitting every enemy. The field itself is described in section 1.7.5.

*No self-buff beyond Overwatch — Archer is close to 100% offense/control, matching its role ("single-target damage, CC, crit, stat debuff").*

#### 1.3.7.1 Overwatch — the interrupt mechanic

`overwatch` is `isBuff: true`, so it receives the "buff skills get a temporary speed bonus for turn-order purposes" rule (Design notes, below) — in practice this means it resolves before monster turns in the round it's cast.

Mechanic: while the caster carries `overwatched`, the moment resolution reaches **the next monster's queued turn** (i.e. the first monster in `turnQueue` that hasn't acted yet this round), the Archer reactively fires at that monster **before** the monster's action resolves:
- Roll accuracy as normal.
- **Hit** → deals the status's own `overwatchShot` damage (flat `amount` + `offenseMultiplierPercent` of the Archer's attack, rising per rank across `overwatched`/`-ii`/`-iii`), then rolls the status's `interruptChance`:
  - **Interrupted** → the monster's queued action for this round is discarded (its turn is skipped entirely — no damage/effect from it this round).
  - **Not interrupted** → the monster still takes its turn after the shot.
  - A shot that kills the monster ends its turn either way.
- **Miss** → the monster's queued action resolves normally.
- `overwatched` is consumed by the first monster reached, whatever happens (1 shot per cast).

The three statuses carry no `perTurnEffects` of their own; `"tickCategory": "statMod"` keeps them expiring at the end of the round they were cast in, like a stat-mod buff. Current numbers: `data/status-effects.json`, table below.

<!-- docs:begin statusEffects ids=overwatched,overwatched-ii,overwatched-iii -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `overwatched` | Overwatched | tickCategory statMod; triggersOverwatch; overwatchShot amount 0, offenseMultiplierPercent 90; interruptChance 0.7 |
| `overwatched-ii` | Overwatched | tickCategory statMod; triggersOverwatch; overwatchShot amount 10, offenseMultiplierPercent 95; interruptChance 0.75 |
| `overwatched-iii` | Overwatched | tickCategory statMod; triggersOverwatch; overwatchShot amount 15, offenseMultiplierPercent 100; interruptChance 0.8 |
<!-- docs:end -->

Overwatch is a hook in the round-resolution loop (`src/engine/combat.ts`'s `resolveRound`), not just a status effect: before each monster's queued action resolves, it checks whether any living character currently carries `overwatched`. It is a *reactive* character mechanic — it resolves on a monster's turn, while every other skill resolves on the caster's own turn.

### 1.3.8 Ninja — weaker raw damage than Archer/Rogue, stealth, a real decoy clone, bleeding, and finishing low-HP targets

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — deliberately below both Archer and Rogue on attack, and in line with `BalancePoints`, same as Archer above.

Basic attack (slot 0): **Kunai Strike** (`kunai-strike`), physical, kunai, sub-100% offense (ranged — see the footnote under section 1.2).

<!-- docs:begin classSkills class=ninja -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `smoke-bomb` | Smoke Bomb | self | 3 | 7 / 14 / 19 | 1 / 7 / 15 | status stealthed / stealthed-ii / stealthed-iii (2 turns); status smoke-cover / smoke-cover-ii / smoke-cover-iii (2 turns, target allAllies, not on summons) | buff |
| 2 | `shadow-strike` | Shadow Strike | singleEnemy | 4 | 8 / 16 / 22 | 1 / 7 / 15 | summon shadow-clone; damage 6 / 9 / 12 + 50 / 60 / 70% ATK | — |
| 3 | `throwing-knives` | Throwing Knives | singleEnemy | 2 | 18 / 27 / 34 | 10 / 25 / 45 | damage 12 / 15 / 20 + 80 / 85 / 95% ATK (40 / 50 / 60% extra hit); status bleeding (3 turns, 60 / 70 / 80% chance) | — |
| 4 | `shuriken-storm` | Shuriken Storm | allEnemies | 3 | 30 / 47 / 54 | 15 / 40 / 65 | damage 8 / 17 / 14 + 60 / 70 / 75% ATK (1–2 hits / 1–3 hits / 2–3 hits, 60% bleeding per hit (3 turns) / 70% bleeding per hit (3 turns) / 80% bleeding per hit (3 turns)) | — |
| 5 | `barbed-net` | Barbed Net | allEnemies | 4 | 48 / 65 / 69 | 25 / 50 / 75 | damage 5 / 8 / 10 + 45 / 50 / 65% ATK; status stagger (1 turn, 35 / 40 / 45% chance); status netted (3 turns) | — |
| 6 | `death-mark` | Death Mark | singleEnemy | 5 | 67 / 89 / 89 | 35 / 70 / 100 | damage 17 / 24 / 31 + 120 / 145 / 180% ATK (+5% per bleeding stack); status bleeding (3 turns); below 30% HP: +30 damage | ultimate |
<!-- docs:end -->

How each skill works:

- `smoke-bomb` — `applyStatusEffect "stealthed"` on the Ninja — untargetable, breaks on the Ninja's next attack — plus `applyStatusEffect "smoke-cover"` on every party member, the Ninja included (per-effect `target: "allAllies"`, `excludesSummonTargets`); see 1.3.8.1
- `shadow-strike` (Shadow Strike) — `damage` to the target, plus a `summon` that always lands on the Ninja regardless of the hit (resolved first, so a miss or dodge still leaves a clone). From passive rank I the hit can also roll Afterimage's bonus clone, so a single cast can end with 2 clones: the cast's own `Shadow Clone` and the passive's `Shadow Clone II` (`bonusCloneNames`). A recast replaces the cast clone. The clone is combatant `shadow-clone` (flat, level/stat-independent `maxHp` — does **not** scale with the Ninja's own `maxHp`; high `aggro` — weighted only, not a forced taunt) — vanishes after a fixed number of actions taken (the cast's `maxActions`). Each basic attack the clone lands has a chance to apply `bleeding` (`SummonArchetype.basicAttackOnHit`, `data/summons.json`; rolled in `runSummonTurn`, `src/engine/combatTurns.ts`). Whenever it's removed by dying or running out of actions (not by being dismissed/recast), it detonates: AoE `damage` to every enemy + a chance to apply `bleeding`. See section 1.7.2 and 1.7.6
- `throwing-knives` — `damage` + chance to `applyStatusEffect "bleeding"` (stacking — 1.7.4) + a chance to throw a 2nd knife (independent damage + bleeding roll) — no `executeBonus`; Death Mark alone carries the ninja's execute mechanic
- `shuriken-storm` — `damage`/enemy, each enemy struck several times — the hit count per rank is in the Effects column, rolled per enemy — each individual hit has a chance to `applyStatusEffect "bleeding"`
- `barbed-net` — light `damage`/enemy + chance to `applyStatusEffect "stagger"` + a guaranteed `netted`: each time a netted enemy acts, it may open a `bleeding` stack on itself (`onActStatus`, section 1.3.16)
- `death-mark` — `damage`, scaling per existing `bleeding` stack on the target (via `scalesWithStatusStacks`, 1.7.4), plus a flat `executeBonus` below an HP threshold — **always hits**, effectiveness scales down with fear via the ultimate formula, applies/refreshes 1 `bleeding` stack

Throwing Knives and Shuriken Storm use `offenseMultiplierPercent` (1.7.5). Death Mark's multiplier is dynamic: it grows with each existing `bleeding` stack on the target, read via `scalesWithStatusStacks` (1.7.4), on top of its own rank-scaled base — not a fixed multiplier.

*Base damage on skills 3-6 is intentionally tuned lower than Archer/Rogue's equivalents — Ninja's value comes from stealth, drawing hits off the team via Shadow Clone, and execute burst, not raw per-hit damage.*

#### 1.3.8.1 Stealth (untargetable) and the stealth-break bonus

Status `stealthed` carries `StatusEffectDefinition.untargetable: true`: while it is active, every place the engine builds a list of valid enemy targets for a `singleEnemy`/`allEnemies` skill skips the bearer entirely, the same way it skips a dead combatant. Breaks automatically the instant the Ninja lands an attack (basic attack or skill).

The breaking attack itself carries a bonus, via `StatusEffectDefinition.breakBonus: { basicAttackGuaranteedCrit?: boolean; skillDamageBonusPercent?: number }` on `stealthed`:
- If the breaking attack is the **basic attack** → guaranteed critical hit (for that hit only).
- If the breaking attack is a **skill** → that skill's damage is increased by `skillDamageBonusPercent`.

The same cast also covers the party in smoke for the same duration: status `smoke-cover` carries `StatusEffectDefinition.dodgePercent`, and while it is active every enemy attack aimed at the bearer rolls that chance to be dodged through `rollDodge` (`src/engine/artifacts.ts`), as an independent roll alongside Artifact `dodgeChance` and the Afterimage passive. Smoke Cover does not break when the bearer attacks. Summons are not covered.

<!-- docs:begin statusEffects ids=smoke-cover,smoke-cover-ii,smoke-cover-iii -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `smoke-cover` | Smoke Cover | dodgePercent 30 |
| `smoke-cover-ii` | Smoke Cover | dodgePercent 37; rankOf smoke-cover; rankLevel 2 |
| `smoke-cover-iii` | Smoke Cover | dodgePercent 45; rankOf smoke-cover; rankLevel 3 |
<!-- docs:end -->

### 1.3.9 Summoner — minions that heal, tank, and deal damage, scaled off the caster's own stats

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — low attack/high magicPower like Acolyte/Plague Doctor, since Summoner's own combat output is secondary to its minions; low `aggro` since its minions (especially Stone Golem) are meant to draw enemy attacks instead. See the Balance Points table in section 1.1 for how it compares with the roster. Minion stat-derivation ratios off these numbers: `base + (percent/100) * owner[sourceStat]` per stat at cast time (`SkillEffect.summonCastId` → `data/summons.json`'s `casts`), the same mechanism Ninja's clone uses — see the cast-profile note at the start of 1.3.9.1 for how the table below maps onto that.

Basic attack (slot 0): **Hollow Pulse** (`hollow-pulse`), magic (`isMagic`, scales off `magicPower`), weak — Summoner leans on its minions, not its own combat.

<!-- docs:begin classSkills class=summoner -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `summon-goblin` | Summon Goblin | self | 3 | 9 / 16 / 21 | 1 / 7 / 15 | summon summon-goblin; status skittish (2 turns) | buff |
| 2 | `summon-spirit` | Summon Spirit | self | 3 | 11 / 19 / 25 | 1 / 7 / 15 | summon summon-spirit; status spirit-bound (2 turns) | buff |
| 3 | `summon-golem` | Summon Golem | singleEnemy | 4 | 22 / 32 / 40 | 10 / 25 / 45 | summon summon-golem (target self); damage 12 / 18 / 26 + 90 / 105 / 120% ATK; status stone-skin (2 turns, target self) | buff |
| 4 | `totem-recall` | Totem Recall | self | 6 | 35 / 54 / 62 | 15 / 40 / 65 | summon totem-recall; status totems-strength (99 turns, target allAllies, min 10 / 15 / 20%, not on summons, lasts while the summon lives, amount 8 / 14 / 20) | buff |
| 5 | `command` | Command | self | 3 | 54 / 71 / 76 | 25 / 50 / 75 | cast one minion's signature skill as your own, off MAG, at 100 / 115 / 130% of its damage and healing (target self) | magic |
| 6 | `summon-hellfire-imp` | Summon Hellfire Imp | allEnemies | 4 | 72 / 94 / 94 | 35 / 70 / 100 | summon summon-hellfire-imp (target self); damage 10 / 16 / 23 + 96 / 100 / 104% MAG; status hellfire-kindled (2 turns, target self) | ultimate · magic |
<!-- docs:end -->

How each skill works:

- Every summon skill except Totem Recall also buffs the Summoner alone (not the party, not the minions) for 2 turns: Summon Goblin → `skittish` (`speed`), Summon Spirit → `spirit-bound` (`maxHp`), Summon Golem → `stone-skin` (`defense`), Summon Hellfire Imp → `hellfire-kindled` (`magicPower`); amounts are in the status table below. `spirit-bound` uses the `maxHp` combat stat: gaining it raises current HP by the same amount, so the HP already lost stays the same; when it fades max HP drops back and current HP is only trimmed if it would sit above the new max (`applyCombatStatDelta`, `src/engine/statuses.ts`).
- `summon-goblin` — summons `goblin-thrower` — low HP, low `aggro`, moderate `attack` (all scaled off the Summoner's own stats, 1.7.2). Each of its own turns it rolls between Rock Throw (ranged `damage`, singleEnemy) and a basic attack, weighted as in the table in 1.3.9.1. Vanishes after its `maxActions` actions.
- `summon-spirit` — summons a low-HP, low-aggro healer that heals only living characters. Rank I uses the archetype's weighted choice. From rank II, `healTriage` in `data/summons.json` selects the stronger single heal for the lowest-HP ally when anyone is critical; otherwise it uses the group heal only when enough allies are meaningfully hurt. This changes neither the spirit's actions nor the heal formulas, and Command still lets the player choose either heal. The spirit vanishes after its `maxActions` actions.
- `summon-golem` — summons `stone-golem` — high HP, moderate `attack`, **high `aggro`**. Each turn: Stomp (`damage`, allEnemies) or a basic attack, weighted as in the table in 1.3.9.1. Vanishes after its `maxActions` actions. **On cast, also deals `damage` directly to the chosen enemy**
- `totem-recall` — Plants a passive totem (`recall-totem` — never acts, only leaves combat by actually dying; 1.3.9.2's `SummonArchetype.passive`) and applies an `attack` buff to every ally except summons, lasting **until the totem dies**, not a fixed duration — see 1.3.9.2 for the mechanism.
- `command` — `commandSummons` only: the player picks one of the Summoner's minions, then one of its signature skills, and the Summoner casts that skill as its own, off its magic power, at the rank's `powerPercent`; the minion gives up its own turn that round to the order, spends one of its `maxActions` and leaves if that was its last; a stunned minion can't take an order, and one stunned before the order lands cancels it; either way, or when the minion is killed first, the order costs no MP or cooldown. The Recall Totem takes no turns and can't be commanded (section 1.3.16)
- `summon-hellfire-imp` — summons `hellfire-imp` — moderate HP, high `attack`, low `aggro`; every attack it lands (basic or skill) has a chance to `applyStatusEffect "burning"`. Each turn: Hellfire Strike (high single-target `damage` + status `agony` = DoT + `attack` debuff) or a basic attack, weighted as in the table in 1.3.9.1. Vanishes after its `maxActions` actions. **On cast, also deals `damage` to allEnemies directly** — **always hits** (isUltimate), effectiveness scales down with fear via the ultimate formula

- Default cap (before the Bound Legion passive reaches its second rank, see §1.5): **1 minion** active at a time — casting a new summon skill dismisses whichever minion is currently active. Each later rank of the passive raises the cap (`maxActiveMinions` in the passive table in §1.5), for minions of **different types** simultaneously. Purely level-gated (the unlock levels are in that table), independent of anything being cast, with no separate "cast the buff to raise the cap" step (see §1.5 for the Bound Legion passive).
- All 4 summon skills (slots 1, 2, 3, 6) cost a large amount of MP.

<!-- docs:begin statusEffects ids=skittish,spirit-bound,stone-skin,hellfire-kindled -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `skittish` | Skittish | speed +3 |
| `spirit-bound` | Spirit-Bound | maxHp +15 |
| `stone-skin` | Stone Skin | defense +8 |
| `hellfire-kindled` | Hellfire-Kindled | magicPower +10 |
<!-- docs:end -->
- Every minion's stats scale off the Summoner's own stats at the moment of casting, without the Summoner's active status deltas (1.7.2) — a minion does not grow further as the Summoner grows mid-combat.
- Slot 6 is Summoner's only `isUltimate: true` skill, satisfying the "every class has exactly 1 ultimate in slot 6" rule (Design notes, below) even though its main payload (Summon Hellfire Imp) is also a minion-summon skill like slots 1-3 — the AoE `damage` component is what makes it a proper ultimate.

#### 1.3.9.1 Minion stats and their own signature-skill scale

Each minion's cast configuration (`SummonCast`: `skillId`, `archetypeId`, `maxActions`, `aggro`, and a `stat` formula per `maxHp`/`attack`/`defense`/`magicPower`) lives in `data/summons.json`'s `casts` array, not inline in `data/classes.json` — the summoning skill's `SkillEffect` just carries a `summonCastId` pointing at it; the cast's `skillId` names the skill whose rank it follows, so the cast and skill ids are independent. 1 cast profile is shared across all 3 of the skill's ranks; `SummonStatFormula.percent` is a plain number when it's the same at every rank, or a `[rank1, rank2, rank3]` tuple when it isn't (the engine resolves which rank is active from the caster's level via `effectiveSkillRank`). Each formula computes as `base + (percent / 100) * owner[sourceStat]` (`percent` = the fraction of the named owner stat, `base` = a flat add, `sourceStat` = which of the Summoner's own stats it reads — normally the same-named stat, but can cross over). The tables below are generated from `data/summons.json`.

<!-- docs:begin minions -->
*Generated from `data/summons.json` by `bun run docs:sync`. Do not edit.*

| Cast | Minion | Speed | Actions | Aggro | Max HP | Defense | Attack | Magic power | Action weights |
|---|---|---|---|---|---|---|---|---|---|
| `shadow-clone` | Shadow Clone | 1 | 2 | 20 | 20 | 60% owner defense + 5 | 0 | 0 | basicAttack 1 |
| `summon-goblin` | Goblin Thrower | 12 | 3 | 5 | 30% owner maxHp + 25 | 80% owner defense + 2 | 60 / 80 / 100% owner magicPower + 5 | 0 | rock-throw 40, basicAttack 60 |
| `summon-spirit` | Healer Spirit | 10 | 3 | 5 | 50% owner maxHp + 20 | 70% owner defense + 2 | 0 | 60 / 70 / 80% owner magicPower + 6 | spirit-heal-single 60, spirit-heal-party 40 |
| `summon-golem` | Stone Golem | 6 | 3 | 15 | 110% owner maxHp + 30 | 80% owner defense + 8 | 70 / 80 / 90% owner magicPower + 15 | 0 | stomp 40, basicAttack 60 |
| `summon-hellfire-imp` | Hellfire Imp | 16 | 3 | 5 | 80% owner maxHp + 19 | 80% owner defense + 8 | 0 | 80 / 90 / 110% owner magicPower + 21 | hellfire-strike 40, basicAttack 60 |
| `totem-recall` | Recall Totem | 1 | 1 | 10 | 50% owner maxHp + 20 | 0 | 0 | 0 | — |
| `cog-brawler` | Cog Brawler | 8 | 3 | 8 | 30 / 35 / 40 / 45% owner maxHp + 16 | 25 / 28 / 32 / 36% owner defense + 2 | 75 / 100 / 120 / 135% owner attack + 15 | 0 | basicAttack 1 |
| `anvil` | Anvil | 5 | 3 | 20 | 90 / 105 / 120 / 130% owner maxHp + 30 | 120 / 140 / 160 / 180% owner defense + 6 | 18 / 22 / 25 / 28% owner attack + 1 | 0 | basicAttack 1 |
| `skitterer` | Skitterer | 18 | 3 | 4 | 20 / 25 / 30 / 35% owner maxHp + 8 | 12 / 15 / 18 / 21% owner defense | 30 / 35 / 45 / 55% owner attack + 2 | 0 | basicAttack 1, ember-rocket 1 |
<!-- docs:end -->

The minions' own skills:

<!-- docs:begin minionSkills -->
*Generated from `data/summons.json` by `bun run docs:sync`. Do not edit.*

| Skill id | Name | Target | Effects | Used by |
|---|---|---|---|---|
| `ember-rocket` | Ember Rocket | allEnemies | damage 0 + 60% ATK (fire) | Skitterer |
| `rock-throw` | Rock Throw | singleEnemy | damage 8 + 110% ATK | Goblin Thrower |
| `stomp` | Stomp | allEnemies | damage 10 + 90% ATK | Stone Golem |
| `hellfire-strike` | Hellfire Strike | singleEnemy | damage 10 + 130% MAG; status agony (3 turns, 60% chance) | Hellfire Imp |
| `spirit-heal-single` | Spirit Heal | singleAlly | heal 6 + 100% MAG | Healer Spirit |
| `spirit-heal-party` | Spirit Blessing | allAllies | heal 4 + 80% MAG | Healer Spirit |
<!-- docs:end -->

*Every minion's basic attack (the rest of its action-weight roll) uses the same `attack`/`magicPower` value above with `amount: 0`, the same "100% base, no bonus" shape as every character's own basic attack (section 1.2).*

**The `attack`/`magicPower` percent grows with the rank of the summon skill that called the minion out** (`summon-goblin`, etc.), the same 3-rank mechanism used by every other class-specific skill (section 1.4) — e.g. `goblin-thrower`'s `attack` (derived from the Summoner's own `magicPower`) uses a higher percent at rank 2/3 than rank 1. This is **not** a per-action-within-combat progression (the minion doesn't get stronger across its own 3 turns before vanishing) — it only changes across combats/levels, as the summon skill itself ranks up.

**`hellfire-imp`'s signature-skill flat term reads the same regardless of stat**: `SkillEffect.amount` (the flat term) is stat-agnostic in the damage formula (`finalDamage = amount + mitigatedOffense(offensiveStat * offenseMultiplier, ...)`), so its flat term applies the same whether the skill's `isMagic` flag routes through `attack` or `magicPower`.

**`goblin-thrower` and `stone-golem` have their `attack` formula read off the Summoner's own `magicPower`** (their own `magicPower` stays `0`, since neither uses magic damage itself) — the class is magic-leaning (`baseMagicPower` well above `baseAttack`), so a physically-attacking minion's power is funded by the Summoner's magic investment rather than its near-nonexistent own attack. Set via `sourceStat: "magicPower"` on the cast profile's `attack` formula — on `goblin-thrower`/`stone-golem` only; every other minion (and Ninja's clone) keeps `sourceStat: "attack"`.

**Healer Spirit's "default heal / occasional party heal" is 2 separate signature skills** (`spirit-heal-single` targeting the lowest-%HP ally, `spirit-heal-party` targeting `allAllies`), chosen via the archetype's `actionWeights` — the same weighted-random-pick mechanism a minion already uses to choose between its signature skill and a basic attack.

#### 1.3.9.2 Totem Recall — an ally buff that lasts while the totem lives

**The `minPercent`-override mechanic**: a status normally applies its own fixed, JSON-declared `modifyCombatStat` magnitude — but Totem Recall (1.3.9, slot 4) needs **1 status id** to express **3 different magnitudes** (1 per skill rank) without 3 near-duplicate status ids (the same reasoning that keeps `guard`/`rallied` as 1 status each with rank variants only where the shape genuinely needs a distinct `tickCategory`, section 1.4). An `applyStatusEffect` `SkillEffect` may carry `amount`/`minPercent` directly (the same `SkillEffect` fields other effect kinds use) to **override** the target status's own declared magnitude for that one application — `totems-strength`'s own JSON entry carries a placeholder magnitude that is never used unmodified; the real numbers live on Totem Recall's own rank effects in `data/classes.json`. Mage's and Viking's passives are the *other* shape this same problem can take — instead of 1 status id with an overridden magnitude, each names a genuinely different status id per rank (`onHitStatusEffectId` for Mage, `thresholdStatusEffectId` for Viking: `bloodrage` / `-ii` / `-iii`), matching Rogue's Poison Bomb, so the magnitude lives only on the status; the override mechanic here is for a case that doesn't otherwise need a distinct status identity per rank.

**Lasting until the totem dies** (1.3.9, slot 4): `ActiveStatusEffect.linkedSummonId` ties a status's expiry to a specific summon's lifetime rather than a turn countdown. Set via `SkillEffect.linksToCasterSummon` on the `applyStatusEffect` effect — combatCast.ts's `applySkillEffects` resolves a cast's `summon` override effect first (in array order) and threads the newly-spawned summon's id into any later effect in the same cast that asks for it. The buff itself still carries a long fixed `durationTurns` (effectively permanent for the fight) so the normal per-turn countdown never expires it first — in practice the totem dying is what ends it. Both places a summon can leave combat (`dismissSummon`, `expireSummonIfDone`) sweep every party member for a status with a matching `linkedSummonId` and force-expire it (`expireLinkedAllyBuffs`). `SkillEffect.excludesSummonTargets` keeps the buff off the caster's own totem (and any other minions) when resolving an `allAllies` target — without it, the totem would receive its own buff the instant it's summoned, since summons are ordinary allies for most targeting purposes.

**`SummonArchetype.passive`** (`src/types/combat.ts`): a summon archetype with `passive: true` never takes a turn at all — no skill roll, no basic-attack fallback, and its `actionsTaken` never increments (so it can't expire by running out of actions either). Used by the totem (`recall-totem`) so its lifetime depends only on actually dying in combat, matching its "until something breaks it" description. Every other summon archetype (Ninja's clone, all 4 Summoner minions) picks between its signature skill and a basic attack via `actionWeights`.

### 1.3.10 Jester — debuffs, speed, and damage left to chance

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — fast, light on defense, attack and magic power even, growing evenly until the passive tilts them.

Basic attack (slot 0): **Knife Flick** (`knife-flick`), physical, sub-100% offense (thrown — see the footnote under section 1.2). Its die scales the damage through `damageRollFaces`, like Loaded Dice's.

The wide swing of Knife Flick and Loaded Dice at low level, where the face and the die stack on a small base, is intended.

<!-- docs:begin classSkills class=jester -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `loaded-dice` | Loaded Dice | singleEnemy | — | 5 / 10 / 13 | 1 / 7 / 15 | damage 8 / 12 / 16 + 100 / 110 / 120% ATK (die faces 30%/60%/90%/120%/150%/180%); preferred face attack; +1 dice | — |
| 2 | `jeer` | Jeer | singleEnemy | — | 6 / 12 / 16 | 1 / 7 / 15 | status weakened (2 turns); status provoked (1 turn, 75 / 80 / 85% chance); status confused (2 turns, 40 / 50 / 65% chance); die shifts confused chance by -15/-10/-5/5/10/15 points, +10 points on the preferred face; preferred face magicPower; +1 dice | — |
| 3 | `battle-ballad` | Battle Ballad | allAllies | 2 | 15 / 23 / 29 | 10 / 25 / 45 | status ballad / ballad-ii / ballad-iii (1 turn, not on the caster, not on summons); die sets the status at 75%/85%/95%/105%/115%/125% strength, +10 points on the preferred face; preferred face magicPower; the rest of the party +10 speed for turn order this round | buff |
| 4 | `rigged-game` | Rigged Game | allEnemies | 3 | 25 / 40 / 46 | 15 / 40 / 65 | damage 15 / 20 / 25 + 80 / 95 / 115% MAG (magic, ignores 15 / 18 / 22% defense); status confused (2 turns, 65 / 75 / 85% chance); die shifts confused chance by -15/-10/-5/5/10/15 points; preferred face magicPower; +1 dice | magic |
| 5 | `double-or-nothing` | Double or Nothing | singleEnemy | 3 | 41 / 55 / 59 | 25 / 50 / 75 | damage 20 / 35 / 45 + 170 / 195 / 225% ATK (ignores 20% defense); die gamble: 4–6 on a d6 resolves, on a loss no damage, status slowed on the caster (2 turns), status rigged on the caster (1 turns), cooldown reset; preferred face attack; +2 dice | — |
| 6 | `finale` | Finale | allEnemies | 5 | 57 / 75 / 75 | 35 / 70 / 100 | every die in hand: 12 / 15 / 20 + 50 / 65 / 80% ATK each (die faces 50%/75%/100%/125%/150%/175%, alternatesWithMagic true) | ultimate |
<!-- docs:end -->

How each skill works:

- `loaded-dice` — `damage` scaled, flat amount included, by one of six die faces (`damageRollFaces`); adds 1 die to the hand
- `jeer` — no damage: a guaranteed `applyStatusEffect "weakened"` + chance to `applyStatusEffect "provoked"` for 1 turn, which turns every single-target attack of the target on the Jester; adds 1 die
- `battle-ballad` — `applyStatusEffect "ballad"` (rank variants `-ii`/`-iii`: attack and magic power for this round) on the rest of the party (`excludesCaster`), who also act ahead of their usual place this round (`allyTurnOrderBonus`)
- `rigged-game` — `damage`/enemy + chance to `applyStatusEffect "confused"` for 2 turns, which sends part of the target's attacks to its own side; adds 1 die
- `double-or-nothing` — heavy `damage` behind a `coinFlip` on the cast's die: a losing face deals nothing, puts `slowed` and `rigged` (the next throw cannot lose) on the Jester and leaves the skill ready again; adds 2 dice either way
- `finale` — `throwDice`: every die in hand bursts on a random enemy, each rolling one of the effect's faces to scale its damage, physical and magic by turns (`alternatesWithMagic`) — **always hits** (isUltimate), effectiveness scales down with fear via the ultimate formula

The Jester's mechanics, all read from `data/*.json`:

- **The die** — every cast of a Jester skill rolls one die, shared by all its targets, except Finale, which rolls one per die thrown. What it does is read from the skill: `damageRollFaces` scales damage, `die.chanceShift` adds points to one status's chance (kept within 0-100%), `die.potencyPercents` scales the strength of the applied status (Battle Ballad's flat bonus and minimum), and `coinFlip` wins or loses on it. `die.preferredFaceBonus` adds points to the chance or strength when the cast's face (section 1.5) is the skill's `preferredFace`. Engine hooks: `dieSides`, `rollDie`, `src/engine/dice.ts`.
- **The dice hand** — `CharacterClass.dice` `{ startCount, maxCount, maxPerTarget, commands }`, open from the passive rank with `unlocksDice`. The Jester starts every fight with `startCount` dice (`Character.dice`, cleared when the fight ends); a skill's `grantsDice` adds to the hand once it is performed, hit or miss, up to the cap. A skill with `throwDice` cannot be cast with no die left after fees. The party panel shows the hand and cap beside fear.
- **Dice commands** — at most one per cast, switched on from the skill screen (`[y]`, `[f]`, `[d]`), checked when queued and paid when the cast is performed. A cancelled action pays nothing.
  - **Press Your Luck** (`commands.press`): a die showing `upToFace` or lower has `chancePercent` to gain `lift`. Finale checks each die. Refused during Break, and when the gamble is already rigged.
  - **Switch Faces** (`commands.switch`): the cast takes the skill's `preferredFace`; the die is not fixed. Refused for a skill without one (Finale).
  - **Break the Dice** (`commands.break`): at once, the cap drops by `capLoss` (never under `minCap`) until the floor ends and every die rolls `lowestFace` or higher for the rest of the room, `perRoom` times a room (`Character.diceBreak`).
  Engine hooks: `diceCommandBlocked`, `payDiceCommand`, `src/engine/dice.ts`; `moveToRoom` restores the faces and `advanceToNextFloor` the cap.
- **`throwDice`** (a `SkillEffect` kind) — the whole hand is thrown; each die goes to a random enemy that has taken fewer than `maxPerTarget` this cast and rolls one of `damageRollFaces` to scale the effect's `amount` + `offenseMultiplierPercent`; with `alternatesWithMagic`, every second die scales off magic power instead of attack. Dice no enemy can take are lost with the rest. Engine hook: `throwDice`, `src/engine/combatHits.ts`.
- **`SkillDefinition.coinFlip`** `{ sides, winFromFace, loseSelfStatuses?, resetCooldownOnLose? }` — the cast's die decides it: `winFromFace` or higher resolves. A status with `coinFlipAlwaysWins` on the caster cannot roll below that. A loss skips every `damage` effect, applies `loseSelfStatuses` to the caster and, with `resetCooldownOnLose`, clears the skill's cooldown.
- **`SkillDefinition.allyTurnOrderBonus`** — while the skill is queued, every other character adds it to its speed when this round's turn order is built (`turnOrderSortKey`). **`SkillEffect.excludesCaster`** leaves the caster out of an effect its own target includes.
- **`StatusEffectDefinition.forcesTargetOnSource`** (`provoked`) — the bearer's single-target attacks go to whoever applied the status (`ActiveStatusEffect.sourceId`) while that one can be targeted. **`StatusEffectDefinition.redirectToAlliesChance`** (`confused`) — each attack the bearer makes may go to every other monster (an area attack) or as many random ones as it had targets; a monster alone hits itself. A boss's telegraph picks its target when it is released, so `provoked` pulls it like any other single-target attack; it is never turned by `confused`. Engine hooks: `provokedBy`, `confusedTargets`, `src/engine/monsterAI.ts`.

Rigged Game is the kit's magic skill (`isMagic`, `damageType: "magic"`), Loaded Dice and Double or Nothing are physical, and Finale's `alternatesWithMagic` makes every second die scale off magic power — 12 dice are 6 physical and 6 magic, landing on random enemies. Which stat is stronger on a cast is the passive's call (section 1.5); Finale's first die takes the High one.

<!-- docs:begin statusEffects ids=ballad,ballad-ii,ballad-iii,provoked,confused,rigged -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `ballad` | Ballad | attack +8 (min 9%); magicPower +8 (min 9%) |
| `ballad-ii` | Ballad | attack +12 (min 12%); magicPower +12 (min 12%); rankOf ballad; rankLevel 2 |
| `ballad-iii` | Ballad | attack +15 (min 15%); magicPower +15 (min 15%); rankOf ballad; rankLevel 3 |
| `provoked` | Provoked | harmful; forcesTargetOnSource |
| `confused` | Confused | harmful; redirectToAlliesChance 0.55 |
| `rigged` | Rigged | coinFlipAlwaysWins |
<!-- docs:end -->

### 1.3.11 Paladin — tank and healer, holy damage

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — high HP and defense, the slowest class, a little magic power.

Basic attack (slot 0): **Mace Strike** (`mace-strike`), physical, full offense.

<!-- docs:begin classSkills class=paladin -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `lay-on-hands` | Lay on Hands | singleAlly | — | 5 / 7 / 10 | 1 / 7 / 15 | heal 10 / 12 / 15 (+10% of the caster's max HP / +12% of the caster's max HP / +14% of the caster's max HP, up to +40% as the target's HP falls to 20%) | — |
| 2 | `defiance` | Defiance | self | 3 | 5 / 11 / 15 | 1 / 7 / 15 | status challenge (2 turns); status defiance / defiance-ii / defiance-iii (2 turns); status enfeebled (2 turns) | buff |
| 3 | `cross-slash` | Cross Slash | singleEnemy | 2 | 12 / 18 / 24 | 10 / 25 / 45 | damage 7 / 10 / 14 + 60 / 65 / 70% ATK+MAG (holy); damage 6 / 8 / 10 + 50 / 55 / 60% ATK+MAG (holy); status condemned / condemned-ii / condemned-iii (3 turns) | — |
| 4 | `guardian-angel` | Guardian Angel | singleAlly | 5 | 21 / 34 / 39 | 15 / 40 / 65 | status guardian-angel / guardian-angel-ii / guardian-angel-iii (1 turn); not on the caster | buff |
| 5 | `vigil` | Vigil | allAlliesAndEnemies | 4 | 33 / 45 / 48 | 25 / 50 / 75 | heal 10 / 12 / 15 (on allies, +4% of the caster's max HP / +4.5% of the caster's max HP / +5% of the caster's max HP, up to +40% as the target's HP falls to 20%); damage 8 / 13 / 18 + 65 / 80 / 95% MAG (on enemies, holy); status searing-light (2 turns, on enemies, repeats on each channel pulse); status vigil-light (3 turns, on allies, not on summons); status vigil-channel (2 turns, target self); cannot miss or be dodged | magic |
| 6 | `martyrs-oath` | Martyr's Oath | allAllies | 5 | 46 / 61 / 61 | 35 / 70 / 100 | status martyrs-grace / martyrs-grace-ii / martyrs-grace-iii (1 turn) | buff · ultimate |
<!-- docs:end -->

How each skill works:

- `lay-on-hands` — `heal` of a flat amount plus `casterMaxHpPercent` of the Paladin's max HP, raised by `lowHpHealBonus` the lower the recipient's HP (nothing at full HP, the full bonus at its threshold and below)
- `defiance` — `challenge` + `defiance` (rank variants `-ii`/`-iii`) on the Paladin for 2 turns, and `enfeebled` on the Paladin itself: a monster whose direct hit lands on the Paladin gets every status in `debuffsAttackerOnHit.statusEffectIds` — `weakened`, plus `enfeebled` from rank 2 and `slowed` at rank 3
- `cross-slash` — two `damage` hits (`holy`) behind one accuracy roll, each scaling with the Paladin's attack plus magic power (`scalesWithAttackAndMagic`), then `condemned` (rank variants `-ii`/`-iii`) for 3 turns: its `weakPercent` adds to the target's race weakness to `holy`, the same way a trait's does, under the same 100% cap (`raceMultiplierFor`, `src/engine/damageMath.ts`). The cuts that apply it don't benefit from it
- `guardian-angel` — `guardian-angel` (rank variants `-ii`/`-iii`) on another ally for the round (`targetsOtherAlliesOnly`): should the ally fall while it lasts, from any source, it rises at the status's `reviveHpPercent` of max HP and the status is spent
- `vigil` — a zone: allies `heal` (a flat amount plus `casterMaxHpPercent` of the Paladin's max HP, raised by `lowHpHealBonus` like Lay on Hands) and get `vigil-light` (`fearResistPercent`); enemies take `holy` magic `damage` that cannot miss or be dodged (`alwaysHits`) and a stack of `searing-light` (a defense debuff, up to 3 stacks). The Paladin gets `vigil-channel` (`channelSkillId`): on each of its next turns it repeats the skill's heal, damage and `repeatsOnChannelPulse` effects instead of acting, so the zone pulses three times in all and `searing-light` reaches 3 stacks
- `martyrs-oath` — `martyrs-grace` (rank variants `-ii`/`-iii`) on the party for the round: each direct hit an ally survives heals back the status's `healOnHitPercent` of the HP it took; a killing hit heals nothing (isUltimate)

**Channeling.** A character carrying a `channelSkillId` status needs no order: each round the command screen asks once — `[1] Hold` keeps it channeling (`holdChannel`), `[2] Break` ends the channel at once, takes the channeled skill's statuses off the party, except those with `outlastsChannelBreak`, which run out on their own (`breakChannel`) and lets the character choose an action. Left alone, a channel holds; the engine counts a channeling character as ready (`allLivingCharactersHaveQueuedActions`) and runs the pulse on its turn (`runChannelPulse`, `src/engine/combatTurns.ts`). A stunned channeler loses the pulse but not the channel's countdown. `vigil-channel` and `vigil-light` end with the fight (`endsWithCombat`). A status with `endsWithChannel` (`searing-light`) remembers who applied it and comes off every bearer at the end of the round in which that caster stopped channeling or fell, or at once when the channel is broken (`endChannelBoundStatuses`, `src/engine/combatTurns.ts`).

<!-- docs:begin statusEffects ids=defiance,defiance-ii,defiance-iii,condemned,condemned-ii,condemned-iii,guardian-angel,guardian-angel-ii,guardian-angel-iii,vigil-channel,vigil-light,searing-light,martyrs-grace,martyrs-grace-ii,martyrs-grace-iii -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `defiance` | Defiance | tickCategory statMod; debuffsAttackerOnHit statusEffectIds weakened, durationTurns 2 |
| `defiance-ii` | Defiance | tickCategory statMod; debuffsAttackerOnHit statusEffectIds weakened / enfeebled, durationTurns 2; rankOf defiance; rankLevel 2 |
| `defiance-iii` | Defiance | tickCategory statMod; debuffsAttackerOnHit statusEffectIds weakened / enfeebled / slowed, durationTurns 2; rankOf defiance; rankLevel 3 |
| `condemned` | Condemned | tickCategory statMod; harmful; weakPercent holy 20 |
| `condemned-ii` | Condemned | tickCategory statMod; harmful; weakPercent holy 25; rankOf condemned; rankLevel 2 |
| `condemned-iii` | Condemned | tickCategory statMod; harmful; weakPercent holy 30; rankOf condemned; rankLevel 3 |
| `guardian-angel` | Guardian Angel | tickCategory statMod; reviveHpPercent 30 |
| `guardian-angel-ii` | Guardian Angel | tickCategory statMod; reviveHpPercent 40; rankOf guardian-angel; rankLevel 2 |
| `guardian-angel-iii` | Guardian Angel | tickCategory statMod; reviveHpPercent 50; rankOf guardian-angel; rankLevel 3 |
| `vigil-channel` | Vigil | channelSkillId vigil; endsWithCombat |
| `vigil-light` | Vigil's Light | fearResistPercent 80; endsWithCombat |
| `searing-light` | Searing Light | defense -3 (min -5%); stackable; maxStacks 3; endsWithChannel |
| `martyrs-grace` | Martyr's Grace | tickCategory statMod; healOnHitPercent 90 |
| `martyrs-grace-ii` | Martyr's Grace | tickCategory statMod; healOnHitPercent 110; rankOf martyrs-grace; rankLevel 2 |
| `martyrs-grace-iii` | Martyr's Grace | tickCategory statMod; healOnHitPercent 130; rankOf martyrs-grace; rankLevel 3 |
<!-- docs:end -->

### 1.3.12 Warlock — curses, damage over time, and silence

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — magic power and MP, fragile.

Basic attack (slot 0): **Eldritch Bolt** (`eldritch-bolt`), `isMagic: true` + `damageType: "magic"`, reduced offense like the other magic basics (see the footnote under section 1.2).

<!-- docs:begin classSkills class=warlock -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `hex` | Hex | singleEnemy | — | 7 / 14 / 18 | 1 / 7 / 15 | damage 6 / 8 / 10 + 60 / 70 / 75% MAG (magic); status hexed (3 turns) | magic |
| 2 | `blood-pact` | Blood Pact | singleAlly | 4 | 9 / 17 / 24 | 1 / 7 / 15 | status pact / pact-ii / pact-iii (3 turns); restoreMp 10 / 18 / 28; HP cost 10% max HP at full health, down to 3% below 20% | buff |
| 3 | `bind-tongue` | Bind Tongue | singleEnemy | 4 | 22 / 33 / 42 | 10 / 25 / 45 | damage 6 / 8 / 10 + 50 / 55 / 60% MAG (magic); status silenced (2 turns); status hexed (3 turns, 80% chance) | magic |
| 4 | `soul-rend` | Soul Rend | singleEnemy | 3 | 35 / 55 / 63 | 15 / 40 / 65 | damage 13 / 18 / 23 + 95 / 110 / 135% MAG (magic, +12% per hexed stack / +15% per hexed stack / +18% per hexed stack, 40% lifesteal, the rest of the party heals 33% of the lifesteal); remove hexed (1 stack) | magic |
| 5 | `withering-curse` | Withering Curse | allEnemies | 3 | 57 / 75 / 81 | 25 / 50 / 75 | damage 11 / 17 / 23 + 65 / 80 / 90% MAG (magic); status hexed (3 turns, 1–2 stacks); status enfeebled (2 turns, 40 / 50 / 60% chance) | magic |
| 6 | `doom` | Doom | singleEnemy | 5 | 84 / 110 / 110 | 35 / 70 / 100 | damage 48 / 63 / 78 + 145 / 165 / 210% MAG (magic); status hexed (3 turns, 4 stacks, each stack past the cap strikes another enemy for 24 + 85% MAG, at most 2× each / each stack past the cap strikes another enemy for 31 + 95% MAG, at most 2× each / each stack past the cap strikes another enemy for 39 + 105% MAG, at most 2× each) | ultimate · magic |
<!-- docs:end -->

How each skill works:

- `hex` — light `damage` + a guaranteed `applyStatusEffect "hexed"`: a stackable magic DoT that also lowers attack, up to 4 stacks; each new stack renews the whole stack's duration
- `blood-pact` — `applyStatusEffect "pact"` (a magic power buff, rank variants `-ii`/`-iii`) + `restoreMp` that returns more MP than the cast cost, on one ally of the player's choice (the Warlock included). The Warlock pays for it with HP as well as MP, whoever receives it (`hpCost`: a share of the Warlock's max HP that shrinks as its HP falls, never below 1 HP left)
- `bind-tongue` — light `damage` + a guaranteed `applyStatusEffect "silenced"` + a chance of `hexed`
- `soul-rend` — `damage` that grows per `hexed` stack on the target (`scalesWithStatusStacks`, section 1.7.4) and heals the Warlock for part of it (`lifestealPercent`); every other living party member heals `lifestealPartySharePercent` of that lifesteal, counted before the Warlock's own missing-HP cap (`shareLifesteal`, `src/engine/combatHits.ts`), then takes 1 `hexed` stack off (`removeStatusEffect` with `stacks`)
- `withering-curse` — `damage`/enemy + 1-2 `hexed` stacks on each (`stackCount`) + a chance of `enfeebled`
- `doom` — heavy single-target `damage` + 4 `hexed` stacks; each stack past the cap strikes another random enemy instead (`overflowDamage`, at most twice each, lost when the target stands alone) — **always hits** (isUltimate)

**Stacks.** `SkillEffect.stackCount` makes one `applyStatusEffect` add several stacks; `overflowDamage` turns the ones past the status's `maxStacks` into strikes on other enemies (`applyStacks`, `src/engine/combatCast.ts`). `removeStatusEffect` with `stacks` takes that many off and undoes the matching share of the stat change they applied (`removeStatusStacks`, `src/engine/statuses.ts`). `SkillDefinition.hpCost` is paid with the MP when the skill executes (`payHpCost`).

**Silence.** `StatusEffectDefinition.silences` locks every skill a monster would choose: a silenced monster uses its basic attack. A boss or elite still crosses into a new phase (and fires its phase-entry skill). A boss with a full telegraph meter cannot release while silenced: it only basic-attacks, the meter stays full, and it releases on its next turn without silence. `StatusEffectDefinition.eliteBossMaxTurns` caps any application of the status on an elite or boss, whatever duration the skill asks for — `silenced` lasts at most 1 turn on them. Engine hooks: `takeMonsterTurn`, `src/engine/monsterAI.ts`; `applyStatusEffectToActor`, `src/engine/statuses.ts`.

<!-- docs:begin statusEffects ids=hexed,pact,pact-ii,pact-iii,silenced -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `hexed` | Hexed | damage 4 or 1.5% max HP per turn; attack -3 (min -4%); stackable; maxStacks 4; perStackBonusPercent 100; dotCategory hex |
| `pact` | Pact | magicPower +6 (min 20%) |
| `pact-ii` | Pact | magicPower +9 (min 30%); rankOf pact; rankLevel 2 |
| `pact-iii` | Pact | magicPower +12 (min 40%); rankOf pact; rankLevel 3 |
| `silenced` | Silenced | harmful; silences; eliteBossMaxTurns 1 |
<!-- docs:end -->

### 1.3.13 Bard — a pure support: slow heals, role-based buffs, and a party-wide fear pool

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — the lowest base attack, with magic power for its heals and damaging skills. Ranged.

Basic attack (slot 0): **Snapped String** (`snapped-string`), `magicPower`-based, reduced offense like the other magic basics (see the footnote under section 1.2).

<!-- docs:begin classSkills class=bard -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|
| 1 | `ode-to-the-unbroken` | Ode to the Unbroken | singleAlly | 2 | 8 / 14 / 19 | 1 / 7 / 15 | status by role: attack odes-edge / magic odes-fire / guard odes-ward / attack odes-edge-ii / magic odes-fire-ii / guard odes-ward-ii / attack odes-edge-iii / magic odes-fire-iii / guard odes-ward-iii (2 turns, not on summons); status unbroken (1 turn, not on summons); not on the caster | buff |
| 2 | `hearthside-refrain` | Hearthside Refrain | allAllies | 4 | 10 / 18 / 24 | 1 / 7 / 15 | status hearth-warmed / hearth-warmed-ii / hearth-warmed-iii (3 turns, also heals for one tick immediately) | magic |
| 3 | `reel-of-stamping-boots` | Reel of Stamping Boots | allAlliesAndEnemies | 3 | 21 / 31 / 38 | 10 / 25 / 45 | status quickstep (2 turns, on allies); status slowed (2 turns, on enemies); damage 5 / 8 / 11 + 25 / 30 / 40% MAG (on enemies, magic, +10% per extra enemy, up to +20%) | magic |
| 4 | `lullaby-for-the-restless` | Lullaby for the Restless | singleEnemy | 3 | 32 / 51 / 58 | 15 / 40 / 65 | status asleep (2 turns, 85 / 90 / 95% chance); status lowered-guard / lowered-guard-ii / lowered-guard-iii (2 turns) | — |
| 5 | `ballad-of-the-long-march` | Ballad of the Long March | allAlliesAndEnemies | 5 | 55 / 73 / 78 | 25 / 50 / 75 | status keeping-time / keeping-time-ii / keeping-time-iii (2 turns, on allies, repeats on each channel pulse, min 10 / 12 / 15%, not on summons, amount 5 / 6 / 7); status frenzied (1 turn, on allies, 10% chance, not on the caster, repeats on each channel pulse, not on summons); status frenzied (1 turn, on enemies, 50 / 55 / 60% chance, repeats on each channel pulse); status long-march (2 turns, target self); cannot miss or be dodged | — |
| 6 | `last-encore` | Last Encore | allEnemies | 5 | 80 / 104 / 104 | 35 / 70 / 100 | damage 12 / 16 / 22 + 80 / 95 / 120% MAG (magic, +20% per extra enemy, up to +40%, 200% damage to summoned monsters); status stunned (1 turn, 50 / 60 / 70% chance) | ultimate · magic |
<!-- docs:end -->

How each skill works:

- `ode-to-the-unbroken` — one other ally (`targetsOtherAlliesOnly`, never a summon) gets the buff its class's `combatRole` calls for (`SkillEffect.statusByTargetRole`): `odes-edge` for an `attack` class, `odes-fire` for a `magic` class, `odes-ward` for a `guard` class, each in the rank variant (`-ii`, `-iii`) of the Ode's own rank. The same cast adds `unbroken` for a turn, which blocks every fear gain the ally takes while it lasts (`fearResistPercent`). It runs out with the turn it was cast in, so the fear the round adds at its end is not covered, and neither is anything in the next round. A summon is never offered as the target (`excludesSummonTargets` on every effect of the skill)
- `hearthside-refrain` — one heal as the song lands, then the `hearth-warmed` heal over time on every ally for three round starts. Both use the Bard's magic power and Fervor as they were at the cast and cannot crit.
- `reel-of-stamping-boots` — allies get `quickstep` (speed), every enemy gets `slowed` and takes magic `damage` that grows with the number of living enemies (`scalesWithEnemyCount`, capped). Speed changes do not reorder an already queued round. The skill detail identifies characters who could move ahead of a foe next round if the tempo effects land, without assuming future action bonuses.
- `lullaby-for-the-restless` — one enemy may fall `asleep`: it is stunned until the first direct hit wakes it (see below). Every cast also applies the rank's `lowered-guard` variant for 2 turns, whether or not the enemy falls asleep. It reduces defense by the larger of the status's flat amount and percentage, and Fervor scales the reduction.
- `ballad-of-the-long-march` — a channel, see below
- `last-encore` — magic `damage` on every enemy that grows with the number of living enemies (`scalesWithEnemyCount`, capped) and is multiplied against summoned monsters (`summonedMonsterDamagePercent`), plus a chance to stun each enemy hit (isUltimate: always hits, scaled by fear like every ultimate)

The Bard's mechanics, all read from `data/*.json`:

- **Fervor** (`PassiveSkillDefinition.partyResource`, the passive Kindled Hearts) — a party-wide pool that starts each fight at the passive's starting value if the Bard is alive; Fear is absorbed from rank I. It never carries into another fight. It does three things:
  - *Shares the fear.* Fervor splits the part of each combat fear gain that fits below the character's fear cap. Fervor absorbs the passive's `absorbedFearPercent` share, up to `fearPerPoint` fear per available point. The rest lands on the character (§4.3). Fear relief is never touched. At 0 the whole gain lands as fear again.
  - *Is drained and fed.* Each direct monster hit on a party character drains `drainPerHit` (damage-over-time ticks and hits on summons do not); each cast of the Bard's skills in slots 1-6 adds `gainPerCast`, up to the maximum (the basic attack does not; a channel pulse counts as a cast). Under sustained hits it runs dry within a fight.
  - *Powers the Bard.* Each point raises the Bard's damage, direct heals and statuses by the rank's `partyResourcePowerPercentPerPoint`. A status the Bard applies takes the multiplier when it is applied and keeps it (`ActiveStatusEffect.potencyPercent`, like `sourceMagicPower`), so a heal over time already running does not change as Fervor moves.
  - If the Bard falls, Fervor keeps its value for the rest of the fight and stops absorbing fear or strengthening effects. It is shown at the end of the combat header's first line, after Faith. It is stored as `CombatState.partyResource`, optional, so older saves load unchanged.
- **`CharacterClass.combatRole`** (`attack`, `magic` or `guard`) — declared on every class; Ode to the Unbroken reads it to pick the buff.
- **Lullaby** — `asleep` has `stuns` and `StatusEffectDefinition.removeOnDirectHit`: the first direct hit on the sleeper removes it, and a sleeper hit before its turn acts on that turn as normal. Damage-over-time ticks do not wake it. On an Elite or Boss `eliteBossMaxTurns` caps it, and the usual chance and debuff-resist roll decide whether it lands.
- **The Ballad channel** — built on the channel system described under the Paladin's Vigil. The cast is the first pulse; it lasts at most the skill's pulse count, and while it holds the Bard can only Hold or Break. Each pulse adds a stack of `keeping-time` (an attack and magic power buff on the party, up to `maxStacks`) and rolls separately for every other living ally and every living enemy whether it becomes `frenzied`, at the chances the skill declares (`repeatsOnChannelPulse`). The first pulse lands the moment the Bard acts in the round's speed order; each later pulse lands on the Bard's own later turns.
- **Frenzied** (`StatusEffectDefinition.selfHarmOnAct`) — each time the bearer uses a skill, basic attack included, it may hurt itself for a flat amount plus a share of its max HP and lose that action, with no MP or cooldown spent. Items and channel pulses never trigger it. A monster that hurts itself loses its action. A boss still fills its telegraph meter at the start of that turn and can release only on a later turn when it acts. It counts down on the bearer's own actions rather than at the round's end, so it always reaches the bearer's next action, later in the same round or in the next.
- **Breaking the song** (`outlastsChannelBreak`) — Break only stops the channel. `keeping-time` and `frenzied` carry the flag, so they stay until they run out; Vigil's statuses do not, so Vigil's light is still stripped.

The Bard's basic attack and damaging skills scale off magic power; the class also strengthens and supports the party.

<!-- docs:begin statusEffects ids=odes-edge,odes-edge-ii,odes-edge-iii,odes-fire,odes-fire-ii,odes-fire-iii,odes-ward,odes-ward-ii,odes-ward-iii,unbroken,hearth-warmed,hearth-warmed-ii,hearth-warmed-iii,quickstep,asleep,lowered-guard,lowered-guard-ii,lowered-guard-iii,long-march,keeping-time,keeping-time-ii,keeping-time-iii,frenzied -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `odes-edge` | Ode's Edge | attack +8 (min 15%) |
| `odes-edge-ii` | Ode's Edge | attack +12 (min 22%); rankOf odes-edge; rankLevel 2 |
| `odes-edge-iii` | Ode's Edge | attack +16 (min 30%); rankOf odes-edge; rankLevel 3 |
| `odes-fire` | Ode's Fire | magicPower +10 (min 16%) |
| `odes-fire-ii` | Ode's Fire | magicPower +15 (min 24%); rankOf odes-fire; rankLevel 2 |
| `odes-fire-iii` | Ode's Fire | magicPower +20 (min 32%); rankOf odes-fire; rankLevel 3 |
| `odes-ward` | Ode's Ward | defense +6 (min 12%) |
| `odes-ward-ii` | Ode's Ward | defense +9 (min 18%); rankOf odes-ward; rankLevel 2 |
| `odes-ward-iii` | Ode's Ward | defense +12 (min 25%); rankOf odes-ward; rankLevel 3 |
| `unbroken` | Unbroken | fearResistPercent 100 |
| `hearth-warmed` | Hearth-Warmed | heal 5 + 25% caster MAG per turn |
| `hearth-warmed-ii` | Hearth-Warmed | heal 8 + 30% caster MAG per turn; rankOf hearth-warmed; rankLevel 2 |
| `hearth-warmed-iii` | Hearth-Warmed | heal 12 + 35% caster MAG per turn; rankOf hearth-warmed; rankLevel 3 |
| `quickstep` | Quickstep | speed +5 |
| `asleep` | Asleep | harmful; stuns; removeOnDirectHit; eliteBossMaxTurns 1 |
| `lowered-guard` | Lowered Guard | defense -8 (min -20%); harmful |
| `lowered-guard-ii` | Lowered Guard | defense -10 (min -26%); rankOf lowered-guard; rankLevel 2; harmful |
| `lowered-guard-iii` | Lowered Guard | defense -12 (min -32%); rankOf lowered-guard; rankLevel 3; harmful |
| `long-march` | Long March | channelSkillId ballad-of-the-long-march; endsWithCombat |
| `keeping-time` | Keeping Time | attack +5 (min 10%); magicPower +5 (min 10%); stackable; maxStacks 3; outlastsChannelBreak |
| `keeping-time-ii` | Keeping Time | attack +6 (min 12%); magicPower +6 (min 12%); stackable; maxStacks 3; rankOf keeping-time; rankLevel 2; outlastsChannelBreak |
| `keeping-time-iii` | Keeping Time | attack +7 (min 14%); magicPower +7 (min 14%); stackable; maxStacks 3; rankOf keeping-time; rankLevel 3; outlastsChannelBreak |
| `frenzied` | Frenzied | harmful; outlastsChannelBreak; selfHarmOnAct chance 0.6, amount 10, maxHpPercent 5 |
<!-- docs:end -->

### 1.3.14 Clockmaker — bombs, mines and wind-up automata, paid for with Gears

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — high attack and no magic power, middling HP, ranged. `combatRole` is `attack`.

Limpet Charges explode when their timer runs out or their host falls. Underfoot Mines can go off when a monster attacks. Automata fight until they fall or run down, then explode. Midnight Salvo sets off the Clockmaker's charges, Underfoot Mines and automata in that order. Skitterer's Ember Mines trigger separately.

Basic attack (slot 0): **Flung Cog** (`flung-cog`), `attack`-based. Each landed Flung Cog grants a Gear. Inside Brass Shell, Piston Strike replaces it. Both attacks can earn a bonus Gear on hit, and from rank I kills award Gear separately.

<!-- docs:begin classSkills class=clockmaker -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Forms | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `limpet-charge` | Limpet Charge | singleEnemy | all | — | 7 / 13 / 18 | 1 / 7 / 15 | status limpet / limpet-ii / limpet-iii (3 turns); cannot miss or be dodged | — |
| 2 | `underfoot-mines` | Underfoot Mines | self | all | — | 9 / 17 / 23 | 1 / 7 / 15 | lay on the field: status underfoot-mine / underfoot-mine-ii / underfoot-mine-iii (3 turns) | — |
| 3 | `key-wound-automaton` | Key-Wound Automaton | self | all | 2 | 19 / 29 / 36 | 10 / 25 / 45 | summon one of cog-brawler / anvil / skitterer | buff |
| 4 | `riveted-line` | Riveted Line | allAllies | `on-foot` | 4 | 30 / 48 / 55 | 15 / 40 / 65 | status riveted / riveted-ii / riveted-iii (3 turns) | buff |
| 4 | `reactive-plating` | Reactive Plating | self | `brass-shell`, `brass-shell-ii`, `brass-shell-iii`, `brass-shell-iiii` | 4 | 30 / 48 / 55 | 15 / 40 / 65 | status reactive-plating / reactive-plating-ii / reactive-plating-iii (until Brass Shell ends) | buff |
| 5 | `walking-engine` | Walking Engine | allEnemies | all | 6 | 51 / 68 / 73 | 25 / 50 / 75 | overlay brass-shell / brass-shell-ii / brass-shell-iii on the shape worn (3 / 3 / 4 turns, target self); damage 15 / 20 / 25 + 50 / 60 / 70% ATK (fire); status burning (2 turns, 50% chance) | — |
| 6 | `midnight-salvo` | Midnight Salvo | allEnemies | all | 7 | 66 / 86 / 86 | 35 / 70 / 100 | damage 26 / 43 / 55 + 130 / 160 / 170% ATK (fire, ignores 35 / 55 / 60% defense); set off your bombs, mines and summoned automata | ultimate |
<!-- docs:end -->

How each skill works:

- `limpet-charge` — applies the `limpet` status (rank variants `-ii`/`-iii`) to one enemy: a bomb, see below
- `underfoot-mines` — lays the `underfoot-mine` status (rank variants `-ii`/`-iii`) on the battlefield (`placeFieldStatus`): a mine, see below
- `key-wound-automaton` — a `summon` effect that carries `summonCastIds` instead of one cast: an automaton, see below
- `riveted-line` — `riveted` (rank variants `-ii`/`-iii`), a defense buff on the whole party while on foot
- `reactive-plating` — replaces Riveted Line in Brass Shell and shares its four-turn cooldown. The shield protects only the caster. Its size scales with DEF at cast time. Each direct hit it absorbs, including the hit that breaks it, deals fire damage based on current ATK to the attacker alone. See `shield` and `shield.onAbsorb` in `data/status-effects.json` for each rank. Damage over time bypasses it. Any remaining shield ends with Brass Shell.
- `walking-engine` — the `brass-shell` overlay (rank variants `-ii`/`-iii`) over the Clockmaker, see below
- `midnight-salvo` — `damage` on every enemy, then a `detonateDevices` effect; the ultimate always hits and is scaled by fear like every ultimate. The skill detail counts currently deployed bombs, mines and automata belonging to the caster; devices can expire or go off before the cast resolves.

The Clockmaker's mechanics, all read from `data/*.json`:

- **Bombs** (`StatusEffectDefinition.detonation`, the `limpet` status) — a status on one monster that blows, hitting **every** enemy of the side that applied it. The bearer takes the whole blast (`amount` plus `offenseMultiplierPercent` of the Clockmaker's attack) and every other enemy `splashPercent` of it, both parts scaled alike. Every cast adds a bomb of its own (`separateInstances`), so a monster can carry several, each with its own turns, rank and strength, and casting again resets nothing. The bombs on one monster go off together, as one volley, when the first of these happens to any of them: it runs out, its bearer dies (the volley still hits the survivors), or it is set off. They blow in the order they were placed, and each one after the first deals `volleyFalloffPercent` less than the one before it. Bombs on other monsters are not set off with them. A bomb's offense and potency are frozen onto the status when it is placed (`sourceOffense`, `potencyPercent`), so it blows at the strength it was placed with, not the Clockmaker's current one. The Clockmaker's fear is the exception: its damage penalty (`04-fear-combat.md`) is read when the bomb goes off, as for any hit the character deals. A cleanse never takes a bomb off (`uncleansable`); a bomb that is still on a monster when the fight ends vanishes without blowing.
- **Mines** (`StatusEffectDefinition.stepTrigger`, the `underfoot-mine` status) — a status laid on the battlefield itself (`CombatState.field`), not on any monster, and drawn as a row of marks on the ground in front of the enemies with the turns each has left. Every cast lays a new mine with its own turns, replacing nothing; a mine counts down once at the end of every round, like a status on a monster would, and runs out without going off. After each damaging action a monster takes (a basic attack or a damaging skill, including an action aimed at an automaton), **each** mine on the field rolls its step `chance`, so the more mines are out the likelier it is that one goes off. On a hit, the monster that acted takes the Clockmaker's mines as one volley, each after the first `volleyFalloffPercent` weaker than the one before, every other enemy takes `splashPercent` of each, and those mines leave the field. If the primary target falls between blasts, a random living targetable enemy takes the next primary hit; the falloff continues. A monster that joins the fight later steps on mines already laid; one that loses its turn (stunned, asleep, Frenzied) takes no action and never steps on them. A cleanse or a dispel cannot reach a mine. Offense is frozen onto the mine like a bomb's.
- **Automata** (`SkillEffect.summonCastIds`, the casts `cog-brawler`, `anvil` and `skitterer` in `data/summons.json`; stats in the minion table under section 1.3.9) — a normal cast uses the variant rolled for the round (`CombatState.rolledSummonCasts`), shown on the skill screen before queueing. A Gear-upgraded cast lets the player choose a bot on that screen instead: toggle the upgrade, press its numbered choice, then confirm. The choice is frozen onto the queued action and validated against the skill's pool. Every bot occupies its cast's `coreCost` out of the passive rank's `maxSummonCores`; Anvil costs more than Cog Brawler and Skitterer because it occupies the defensive role with more HP, defense and aggro. `maxActivePerType` limits living bots of each type. Capacity belongs to each Clockmaker separately. A bot dies or bursts when killed, when its `lifeTurns` or `maxActions` runs out, or when set off; its occupied Cores are immediately available again. A blocked summon consumes no Gear, MP or cooldown and does not replace another bot. Both queueing and execution check the limits. Normal summons from other classes retain their replacement rules. `onDeath.target` chooses a burst on every enemy or one random living enemy. Monsters attack automata like any summon.
- **Midnight Salvo's order** — after its damage, `detonateDevices` sets off everything the caster has out in a fixed order: bombs on monsters (each monster's bombs as one volley), then the mines (as one volley on a random enemy), then automata, so a bomb's blast cannot kill the monster a mine would have picked first. A mine set off this way hits a random enemy as the one that stepped on it. Each device goes off at the strength it was placed with, and the Clockmaker's fear penalty applies to a bomb or mine as it goes off; the ultimate's own fear scaling applies to the rocket only.
- **Automaton traits** — Cog Brawler locks onto the living target with the lowest current HP and keeps that target until it falls, then picks again. Anvil draws a share of monster targeting. Skitterer chooses between a basic attack and Ember Rocket; the rocket hits all enemies and leaves Ember Mines on the field. Each enemy action sets off one mine on that enemy, using the Skitterer's attack at placement and applying Burning.
- **Gears** (`PassiveSkillDefinition.rankTokens`, the passive Overclock and the stackable status `gear`) — a pool capped by the status's `maxStacks` and kept between battles (`persistsBetweenCombats`). The Clockmaker gains `gainOnBasicAttackHit` from each landed Flung Cog outside Brass Shell. Every class skill, including an upgraded cast, has one `bonusRankTokenChancePercent` roll for one bonus Gear. Basic attacks must land. Slots 1–6 roll once on execution regardless of target count, including buffs, devices and summons. Items, follow-up explosions and automaton actions grant no extra rolls. From Rank I each enemy it kills grants `rankTokensOnKill`, including kills from its bombs, mines, attributed damage-over-time and artifacts. Kills by automata remain attributed to the automaton. Overkill, revivals and boss bar transitions do not award Gear. There is no round-end gain. Legacy Gear with a finite lifetime becomes permanent when combat starts, when it ticks, when Gear is gained or when combat is cleaned up. Rank 0 has the basic-hit gain and the overcharge only. When queuing a skill in slots 1-6 it may spend the slot's `upgradeCostsBySlot` cost, reduced by the Overclock rank's `rankTokenCostReduction` down to a minimum of one: that one cast resolves at the skill's next rank, at the MP cost of its normal rank. At the top normal rank, a skill with `upgradeEffects` uses its authored fourth rank; other skills use an **overcharge** (`overchargePercent`) on their damage, healing and status strength instead. The upgrade is toggled on the skill's info screen: while on, the screen shows the skill as it will resolve; pressing the key again turns it off, and [Enter] uses the skill as shown. Confirming the action moves the Gear into a hold on it (`QueuedAction.reservedTokens`): performing it spends the hold, even on a miss; an action lost to a stun or a cancelled turn, or a fight won before it, gets the Gear back; an unmodified basic attack cannot be upgraded. Brass Shell declares a `basicAttackOverride.upgrade`: spending one Gear gives Piston Strike its stronger damage and starts the upgrade-only cooldown. The normal strike remains usable during that cooldown. What the cast creates carries the raised rank: a bomb, a mine or an automaton keeps it until it goes off. Overclock grants no bot HP or Attack bonus. Its ranks instead set Core capacity, cheaper upgrades, bonus Gear income and Emergency Repair.
- **Emergency Repair** (`PassiveRankDefinition.emergencyRepair`) — from Rank I, when an attack or cast leaves the Clockmaker alive below the rank's `belowHpPercent` of max HP, `tokenCost` free Gear restore `restorePercent` of max HP, ignoring healing modifiers and costing no action. It is checked once after all the direct damage of that attack, AoE, multi-hit and counters included, and the attack need not be the one that crossed the threshold. `perRound` limits it each round and `perRoom` each room. Damage over time, self-inflicted loss, dying damage, misses and fully shielded hits do not trigger it, Gear held for a queued upgrade cannot pay for it, and it never revives. Gaining Gear later does not repair; the next qualifying attack does.
- **Reassembly** — applied by no passive; the status remains so a fight saved during one loads. It stays an inert recovery: no actions, items, new statuses or healing until it runs out or the room is cleared.
- **Device lifetime in Brass Shell** — Each Limpet Charge, Underfoot Mine, automaton and Ember Mine rolls its own lifetime of 1 or 2 turns with equal odds when created. Ember Mines use the Clockmaker’s form when the rocket lands. Existing timers survive form changes. Charges count down on the bearer's turns. Mines and bots count down at round end, including the round they enter play. A bot acts immediately and keeps its separate action limit. At expiry, bombs and bots explode and untriggered mines disappear.
- **Walking Engine** (`data/forms.json`) — The Clockmaker dons Brass Shell before dealing fire damage to all enemies. The blast uses the raised ATK and deals 15/20/25 + 50/60/70% ATK at ranks 1–3 and 30 + 75% ATK at rank 4. Each enemy hit has a separate 50% chance to Burn for 2 turns. Brass Shell is a form, put on by the same rules as the Druid's Feral (section 1.3.15): an overlay over `on-foot`, the Clockmaker's `defaultFormId`, which changes no stat. The shell raises attack, defense and aggro by percent of those stats. It draws the brass automaton in place of the Clockmaker (`spriteId`), makes it count as melee for monster targeting (`attackRange`), takes a share of every monster's targeting (`targetPull`) and replaces Flung Cog with the piston strike (`basicAttack`). It counts down at the end of every round, the round it was put on included, so it covers the Clockmaker until its last round is over. It is not a status, so nothing can cleanse it. The normal Piston Strike is only slightly stronger than Flung Cog; its Gear upgrade carries the stronger strike. Both versions of Piston Strike can earn the bonus on hit. Neither grants a guaranteed Gear (`grantsRankTokens: false`). Limpet Charge, Underfoot Mines and Key-Wound Automaton remain available in every shell rank. It is the only time the Clockmaker stands in front.

Every new field is optional, so older saves load unchanged.

<!-- docs:begin forms ids=on-foot,brass-shell,brass-shell-ii,brass-shell-iii,brass-shell-iiii -->
*Generated from `data/forms.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Kind | Max HP % | ATK % | DEF % | MAG % | Speed % | Aggro % | Role | Range | Target pull | Counts down | Basic attack |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `on-foot` | On Foot | shape | 100 | 100 | 100 | 100 | 100 | 100 | — | — | 0 | — | — |
| `brass-shell` | Brass Shell | overlay | 100 | 115 | 120 | 100 | 100 | 475 | — | melee | 0.15 | roundEnd | Piston Strike: 2 + 90% ATK, physical; upgrade 10 + 110% ATK, cooldown 2; no guaranteed rank tokens |
| `brass-shell-ii` | Brass Shell | overlay | 100 | 120 | 125 | 100 | 100 | 475 | — | melee | 0.15 | roundEnd | Piston Strike: 3 + 90% ATK, physical; upgrade 12 + 120% ATK, cooldown 2; no guaranteed rank tokens |
| `brass-shell-iii` | Brass Shell | overlay | 100 | 125 | 130 | 100 | 100 | 475 | — | melee | 0.15 | roundEnd | Piston Strike: 4 + 90% ATK, physical; upgrade 14 + 130% ATK, cooldown 2; no guaranteed rank tokens |
| `brass-shell-iiii` | Brass Shell | overlay | 100 | 130 | 135 | 100 | 100 | 475 | — | melee | 0.15 | roundEnd | Piston Strike: 5 + 90% ATK, physical; upgrade 16 + 140% ATK, cooldown 2; no guaranteed rank tokens |
<!-- docs:end -->

<!-- docs:begin statusEffects ids=limpet,limpet-ii,limpet-iii,limpet-iiii,underfoot-mine,underfoot-mine-ii,underfoot-mine-iii,underfoot-mine-iiii,riveted,riveted-ii,riveted-iii,riveted-iiii,gear,reassembly -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `limpet` | Limpet Charge | durationGroup bomb; harmful; detonation amount 10, offenseMultiplierPercent 60, damageType fire, statusEffectId burning, statusChance 0.25, statusDurationTurns 2, splashPercent 65; separateInstances; volleyFalloffPercent 20; uncleansable |
| `limpet-ii` | Limpet Charge | durationGroup bomb; harmful; detonation amount 14, offenseMultiplierPercent 70, damageType fire, statusEffectId burning, statusChance 0.3, statusDurationTurns 2, splashPercent 65; rankOf limpet; rankLevel 2; separateInstances; volleyFalloffPercent 20; uncleansable |
| `limpet-iii` | Limpet Charge | durationGroup bomb; harmful; detonation amount 18, offenseMultiplierPercent 80, damageType fire, statusEffectId burning, statusChance 0.35, statusDurationTurns 2, splashPercent 65; rankOf limpet; rankLevel 3; separateInstances; volleyFalloffPercent 20; uncleansable |
| `limpet-iiii` | Limpet Charge | durationGroup bomb; harmful; detonation amount 22, offenseMultiplierPercent 95, damageType fire, statusEffectId burning, statusChance 0.4, statusDurationTurns 2, splashPercent 65; rankOf limpet; rankLevel 4; separateInstances; volleyFalloffPercent 20; uncleansable |
| `underfoot-mine` | Underfoot Mine | durationGroup mine; harmful; stepTrigger chance 0.6, primary (amount 18, offenseMultiplierPercent 80), damageType physical, splashPercent 65; volleyFalloffPercent 20 |
| `underfoot-mine-ii` | Underfoot Mine | durationGroup mine; harmful; stepTrigger chance 0.6, primary (amount 24, offenseMultiplierPercent 90), damageType physical, splashPercent 65; rankOf underfoot-mine; rankLevel 2; volleyFalloffPercent 20 |
| `underfoot-mine-iii` | Underfoot Mine | durationGroup mine; harmful; stepTrigger chance 0.6, primary (amount 30, offenseMultiplierPercent 105), damageType physical, splashPercent 65; rankOf underfoot-mine; rankLevel 3; volleyFalloffPercent 20 |
| `underfoot-mine-iiii` | Underfoot Mine | durationGroup mine; harmful; stepTrigger chance 0.6, primary (amount 36, offenseMultiplierPercent 120), damageType physical, splashPercent 65; rankOf underfoot-mine; rankLevel 4; volleyFalloffPercent 20 |
| `riveted` | Riveted | defense +6 (min 15%) |
| `riveted-ii` | Riveted | defense +9 (min 20%); rankOf riveted; rankLevel 2 |
| `riveted-iii` | Riveted | defense +12 (min 25%); rankOf riveted; rankLevel 3 |
| `riveted-iiii` | Riveted | defense +15 (min 30%); rankOf riveted; rankLevel 4 |
| `gear` | Gear | stackable; maxStacks 10 |
| `reassembly` | Reassembly | stuns; inert; uncleansable; endsWithCombat |
<!-- docs:end -->

### 1.3.15 Druid — three shapes with a skill bar each, Feral as the climax, and shields

**Base stats (`data/classes.json`)**: see the class stats table in section 1.1 — the stats beneath every shape. No shape fights on them as they are: each one, the own shape included, reshapes them through its row in `data/forms.json`. Ranged. `combatRole` is `magic` and `defaultFormId` is `own-shape`.

Change of Skin takes a turn and replaces slots 2–4. In its own shape the Druid heals, slows enemies and shields the party. Bear draws attacks and can stun or frighten foes. Lynx trades defense for speed and exploits Bleeding. Only Bear and Lynx can use Feral Surge. While Feral, the Druid can use only its basic attack and Thorn Tempest.

Basic attack (slot 0): **Thorn Lash** (`thorn-lash`), `magicPower`-based, reduced offense like the other magic basics (see the footnote under section 1.2). It is the own shape's basic attack. The Bear's **Heavy Paw** and the Lynx's **Raking Claws** are not skills: each is the `basicAttack` of its form, and they replace Thorn Lash in the skill list and in combat while that shape is worn.

<!-- docs:begin classSkills class=druid -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Slot | Skill id | Name | Target | Forms | Cooldown | MP cost (R1/R2/R3) | Unlock level (R1/R2/R3) | Effects (R1/R2/R3) | Flags |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `change-of-skin` | Change of Skin | self | `own-shape`, `bear`, `lynx` | 2 | 8 / 15 / 20 | 1 / 7 / 15 | shape of the caster's choice, buff for 2 turns: bear (thick-hide / thick-hide-ii / thick-hide-iii), lynx (light-feet / light-feet-ii / light-feet-iii), own-shape (clear-mind / clear-mind-ii / clear-mind-iii) | buff |
| 2 | `sap-of-the-old-root` | Sap of the Old Root | singleAlly | `own-shape` | 2 | 10 / 18 / 24 | 1 / 7 / 15 | heal 12 / 18 / 24 + 80 / 90 / 100% MAG | magic |
| 2 | `skull-cuff` | Skull Cuff | singleEnemy | `bear` | 2 | 11 / 20 / 26 | 1 / 7 / 15 | damage 6 / 9 / 12 + 80 / 90 / 100% ATK; status stunned (1 turn, 25 / 30 / 35% chance) | — |
| 2 | `hamstring-bite` | Hamstring Bite | singleEnemy | `lynx` | 1 | 9 / 16 / 23 | 1 / 7 / 15 | damage 6 / 9 / 12 + 85 / 95 / 105% ATK; status bleeding (3 turns, 60 / 75 / 90% chance) | — |
| 3 | `bramble-bolt` | Bramble Bolt | singleEnemy | `own-shape` | 2 | 22 / 32 / 40 | 10 / 25 / 45 | damage 10 / 14 / 18 + 80 / 95 / 110% MAG (magic); status slowed (2 turns) | magic |
| 3 | `cave-roar` | Cave Roar | allEnemies | `bear` | 2 | 20 / 29 / 37 | 10 / 25 / 45 | damage 5 / 8 / 11 + 35 / 40 / 50% ATK; status terrified (2 turns, 80 / 90 / 100% chance) | — |
| 3 | `rending-frenzy` | Rending Frenzy | singleEnemy | `lynx` | 2 | 23 / 34 / 43 | 10 / 25 / 45 | damage 5 / 8 / 11 + 45 / 50 / 55% ATK (2 hits, 40% bleeding per hit (3 turns) / 50% bleeding per hit (3 turns) / 65% bleeding per hit (3 turns), +8% per bleeding stack / +10% per bleeding stack / +13% per bleeding stack); damage 5 / 8 / 11 + 45 / 50 / 55% ATK (on a random other enemy, 1 hits, 40% bleeding per hit (3 turns) / 50% bleeding per hit (3 turns) / 65% bleeding per hit (3 turns), +8% per bleeding stack / +10% per bleeding stack / +13% per bleeding stack) | — |
| 4 | `bark-ward` | Bark Ward | allAllies | `own-shape` | 3 | 33 / 50 / 60 | 15 / 40 / 65 | status bark-ward / bark-ward-ii / bark-ward-iii (3 turns) | buff · magic |
| 4 | `trampling-charge` | Trampling Charge | allEnemies | `bear` | 3 | 33 / 46 / 60 | 15 / 40 / 65 | damage 8 / 11 / 16 + 95 / 110 / 125% ATK (+20% per terrified stack / +25% per terrified stack / +28% per terrified stack) | — |
| 4 | `stalkers-poise` | Stalker's Poise | self | `lynx` | 3 | 33 / 48 / 59 | 15 / 40 / 65 | status stalkers-poise / stalkers-poise-ii / stalkers-poise-iii (2 turns) | buff |
| 5 | `feral-surge` | Feral Surge | allEnemies | `bear`, `lynx` | 7 | 56 / 74 / 79 | 25 / 50 / 75 | damage 11 / 18 / 25 + 45 / 60 / 75% ATK; status terrified (2 turns, 70 / 85 / 100% chance); overlay feral on the shape worn (2 turns, target self) | — |
| 6 | `thorn-tempest` | Thorn Tempest | allAlliesAndEnemies | `feral` | 3 | 72 / 94 / 94 | 35 / 70 / 100 | damage 17 / 30 / 44 + 65 / 80 / 100% ATK (on enemies, physical); status bleeding (3 / 3 / 4 turns, on enemies, 70 / 80 / 90% chance); status enfeebled (2 / 2 / 3 turns, on enemies, 50 / 55 / 60% chance); status weakened / weakened-ii / weakened-ii (2 / 2 / 3 turns, on enemies, 80 / 85 / 95% chance); status thorn-mantle / thorn-mantle-ii / thorn-mantle-iii (3 turns, on allies) | ultimate |
<!-- docs:end -->

How each skill works:

- `change-of-skin` — a `shiftForm` effect: the Druid takes the shape the player picks (the Bear, the Lynx or the own shape, never the one it already wears) and gets that shape's buff for a few turns: `thick-hide` (defense) with the Bear, `light-feet` (speed) with the Lynx, `clear-mind` (magic power) with the own shape. The buff and the shape are paired by the skill, and the buff follows the skill's rank (rank variants `-ii`/`-iii`). The skill is on every bar except Feral's
- `sap-of-the-old-root` (own shape) — a heal on one ally, off the Druid's magic power
- `skull-cuff` (Bear) — a blunt `damage` hit on one enemy with a chance to stun it
- `hamstring-bite` (Lynx) — `damage` on one enemy and a chance to open a `bleeding` stack
- `bramble-bolt` (own shape) — magic `damage` on one enemy and `slowed` when the cast lands. Later ranks increase its magic-power scaling without changing the root.
- `cave-roar` (Bear) — a chance on every enemy to apply `terrified`, see below
- `rending-frenzy` (Lynx) — the target is struck twice and one random other enemy once, each strike with its own chance to open a `bleeding` stack (the `randomOtherEnemy` target, see below)
- `bark-ward` (own shape) — a `bark-ward` shield (rank variants `-ii`/`-iii`) on every ally, see below
- `trampling-charge` (Bear) — `damage` on every enemy that hits harder against an enemy that is Terrified (`scalesWithStatusStacks`, see below)
- `stalkers-poise` (Lynx) — the Druid enters the `stalkers-poise` status (rank variants `-ii`/`-iii`)
- `feral-surge` (Bear and Lynx) — takes the turn: `damage` on every enemy, `terrified` on each, and the `feral` overlay on the Druid, see below
- `thorn-tempest` (Feral only) — the ultimate: `damage` on every enemy with `bleeding`, `enfeebled` and `weakened` on each, and a `thorn-mantle` shield on every ally (`appliesToRelation` picks which side gets what, as in Vigil's two-sided effects). Its damage always hits and is scaled by fear like every ultimate's; the debuffs and the shield are not scaled

The Druid's mechanics, all read from `data/*.json`:

- **Forms** (`data/forms.json`, `CharacterClass.defaultFormId`, `SkillDefinition.forms`). A form is its own kind of thing, not a status: it cannot be cleansed, and the character sheet lists it apart from the statuses. There are three shapes (`own-shape`, `bear`, `lynx`) and one overlay (`feral`), all declared with the same fields and put on by the same rules. The Druid always wears exactly one shape in a fight, starting with its class's `defaultFormId`. The *active form* is the overlay while one is on, else the shape, so Feral takes over while it lasts and the animal beneath is active again when it ends. A skill with `forms` is on the bar only while one of them is active; a skill without `forms` (Thorn Lash) is on every bar. Skills that fill the same slot in different forms share that slot's unlock levels and rank schedule, so the Druid ranks up slot 3, not three separate skills. A hidden skill cannot be queued, and its cooldown keeps counting down while it is hidden, so shifting never "refreshes" or "loses" a skill. The combat skill list, the character sheet and the party-select preview (which shows the own shape's bar) all show one form's skills.
- **Shifting.** Change of Skin is queued with a pick. The skill menu does not go to a target screen but to a shape picker that lists the shapes on offer, each with the buff it brings; the picker never offers the shape the Druid is already in. The cast takes the turn like any other and resolves in speed order. Resolving it takes off the shape the Druid wears, puts on the picked one and applies that shape's buff. A shape has no turn limit and lasts until the next shift or the end of the fight. Each fight starts in the own shape. The shift buff lasts a few of the Druid's own actions. Shifting while Feral is not possible, since Change of Skin is not on Feral's bar.
- **Stats of a form** (`FormDefinition.statPercent`). A form sets each stat to a percent of the Druid's base. The own shape gives up attack for magic power and speed. The Bear gains HP, attack, defense and aggro while giving up magic power and speed; the Lynx gains attack and speed and loses defense and nearly all magic power. No stat is converted into another, so every shape is balanced by six numbers read the same way. The percents are read from the Druid's stats **without any status** (class, level, artifacts, ability), so a buff the Druid already carries is never copied into the form; buffs land on top of the form as usual. The change is computed once when the form goes on and undone exactly when it comes off. HP keeps its share of max HP on a shift, except on leaving a form that raised max HP: leaving the Bear keeps the HP held, capped at the new max HP, so a wounded Druid gains real HP from a trip through the Bear. A living Druid keeps at least 1 HP, and a round trip through the Lynx never gives a point back.
- **What a shape counts as.** A form also carries its own `spriteId` (the battlefield draws that shape in place of the class sprite), its `attackRange` (the Bear and the Lynx are melee, the own shape is ranged, which changes how monsters pick targets) and its `combatRole`: the own shape is `magic`, the Bear `guard`, the Lynx `attack`. The role is the one the Bard's Ode to the Unbroken reads (`effectiveCombatRole`), so the same Druid gets Ode's Fire as the own shape, Ode's Ward as the Bear and Ode's Edge as the Lynx. Feral has its own sprite but leaves role, range and basic attack `null`, so it keeps those of the animal beneath it.
- **Feral** (the `feral` overlay, `feral-surge` and `thorn-tempest`). Feral Surge is only on the Bear's and the Lynx's bars. It puts `feral` on the Druid **on top of** the animal's form: the animal's stats, range, role and basic attack stay (Feral keeps the Bear's Heavy Paw or the Lynx's Raking Claws), and Feral multiplies the animal's attack, defense and speed and brings its own sprite. While it lasts the Druid's bar holds only slot 0 and slot 6: the basic attack and Thorn Tempest, which has `forms: ["feral"]` and so does not exist in any other form. Feral lasts the Druid's next two actions (it counts down on the Druid's own actions, not on the round), so the usual shape is to open with the basic attack and spend the second action on the ultimate. When Feral ends the Druid is the animal it came from. Feral Surge has the longest cooldown on the bar, which is what keeps Feral a climax and not a stance. Feral Surge itself puts `feral` on the Druid first, so its own damage already uses Feral's attack, then hits every enemy and puts Terrified on it with no chance of its own, so an enemy that was already Terrified turns Panic-Stricken instead. Many Skins keeps the animal's bonus while Feral is on, since Feral has none of its own.
- **Terrified and Panic-Stricken** (`cave-roar`, `feral-surge`; `terrified` and `panic-stricken` in the status table). `terrified` is harmful, lasts a couple of turns and carries `accuracyPenaltyPercent`: its bearer's attacks miss more often. It is stackable up to 2, and the moment it reaches 2 stacks (`onMaxStacks`, the same way Chilled becomes Frozen) every stack goes and the bearer gets `panic-stricken`: it cannot act for a turn (`stuns`). Panic-Stricken is capped by `eliteBossMaxTurns` on an Elite or Boss, so a single turn is the most a guard room loses to it, and the usual chance and debuff-resist rolls decide whether Terrified lands in the first place. So a first Cave Roar frightens, a second one (or Feral Surge on top of it) scatters the room.
- **Shields** (`StatusEffectDefinition.shield`, the statuses `bark-ward` and `thorn-mantle`). A shield status carries an `amount` and a `percent` of one of the **placing** character's stats (`stat`: Bark Ward reads magic power, Thorn Mantle reads attack). The size is worked out when the status lands, scaled by the cast's potency, and kept on the active status (`shieldRemaining`): raising or lowering the Druid's stats afterwards does not change a shield already placed. Direct hits take from it first and only the rest reaches HP; the status ends when the shield is spent or when its turns run out, whichever comes first. Damage-over-time ticks and other self ticks bypass it. A hit a shield took whole **still counts as landed**: fear from the hit, on-hit statuses, counters, the wake of a sleeper and the Bard's Fervor drain all still happen, while amounts derived from the damage dealt (reflect, lifesteal) use only what got through. Two shields do not add: when a second lands the larger remaining amount stays, a tie keeps the existing one, and the log says the new ward did not take. The status line shows what is left of the shield next to its name and turns. During the command phase, [b] Party shows the shield even if the Party panel has no room for it.
- **Many Skins** (`PassiveSkillDefinition`, `formBonuses` on each rank, shown in the passives table of section 1.5). A bonus per form that applies only while that form is active, and each rank raises it: the **own shape** heals and shields more (`healBoostPercent`: the Druid's own heals and the shields it places), the **Bear** has more max HP (`maxHpPercent`, added to the Bear's own HP percent, so it is part of what the form does as it goes on) and the **Lynx** crits more often (`critChancePercent`, added to the crit chance of its damage). The character sheet writes it out form by form.
- **`scalesWithStatusStacks`** (`{ statusEffectId, percentPerStack }`, Trampling Charge). Each stack of the status on the target when the hit lands adds `percentPerStack` **percentage points** to the effect's `offenseMultiplierPercent`, not a percent of it. Terrified never holds more than 1 stack when the charge lands (a second stack turns into Panic-Stricken), so the bonus is exactly one `percentPerStack`. The data therefore chooses `percentPerStack` as **a fifth of the effect's own offense at that rank**: the charge hits a fifth harder against a Terrified enemy at every rank. Change the offense of the charge and `percentPerStack` has to follow it.
- **`target: "randomOtherEnemy"`** (Rending Frenzy). An effect with this target lands once on a random living, targetable enemy other than the skill's main target, or on the main target when it is the only enemy left. The main target takes `hitCount` strikes first, each followed by its own `onHitStatus` roll; then the `randomOtherEnemy` effects resolve against the extra target, which rolls its own accuracy and dodge.

The worn form is saved with the character (`Character.form`), so a fight resumes in the shape it was left in.

<!-- docs:begin forms ids=own-shape,bear,lynx,feral -->
*Generated from `data/forms.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Kind | Max HP % | ATK % | DEF % | MAG % | Speed % | Aggro % | Role | Range | Target pull | Counts down | Basic attack |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `own-shape` | Own shape | shape | 100 | 0 | 100 | 180 | 120 | 100 | magic | ranged | 0 | — | — |
| `bear` | Bear | shape | 130 | 130 | 120 | 0 | 40 | 180 | guard | melee | 0 | — | Heavy Paw: 0 + 100% ATK, physical |
| `lynx` | Lynx | shape | 90 | 185 | 60 | 5 | 160 | 100 | attack | melee | 0 | — | Raking Claws: 0 + 105% ATK, physical |
| `feral` | Feral | overlay | 100 | 140 | 125 | 100 | 130 | 100 | — | — | 0 | ownTurn | — |
<!-- docs:end -->

<!-- docs:begin statusEffects ids=clear-mind,clear-mind-ii,clear-mind-iii,thick-hide,thick-hide-ii,thick-hide-iii,light-feet,light-feet-ii,light-feet-iii,stalkers-poise,stalkers-poise-ii,stalkers-poise-iii,terrified,panic-stricken,bark-ward,bark-ward-ii,bark-ward-iii,thorn-mantle,thorn-mantle-ii,thorn-mantle-iii -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `clear-mind` | Clear Mind | magicPower +6 (min 12%); tickCategory special |
| `clear-mind-ii` | Clear Mind | magicPower +8 (min 16%); tickCategory special; rankOf clear-mind; rankLevel 2 |
| `clear-mind-iii` | Clear Mind | magicPower +10 (min 20%); tickCategory special; rankOf clear-mind; rankLevel 3 |
| `thick-hide` | Thick Hide | defense +5 (min 8%); tickCategory special |
| `thick-hide-ii` | Thick Hide | defense +6 (min 10%); tickCategory special; rankOf thick-hide; rankLevel 2 |
| `thick-hide-iii` | Thick Hide | defense +7 (min 12%); tickCategory special; rankOf thick-hide; rankLevel 3 |
| `light-feet` | Light Feet | speed +2 (min 20%); tickCategory special |
| `light-feet-ii` | Light Feet | speed +3 (min 25%); tickCategory special; rankOf light-feet; rankLevel 2 |
| `light-feet-iii` | Light Feet | speed +4 (min 30%); tickCategory special; rankOf light-feet; rankLevel 3 |
| `stalkers-poise` | Stalker's Poise | speed +3 (min 15%); dodgePercent 32; critChancePercent 40; tickCategory special |
| `stalkers-poise-ii` | Stalker's Poise | speed +4 (min 20%); dodgePercent 36; critChancePercent 45; tickCategory special; rankOf stalkers-poise; rankLevel 2 |
| `stalkers-poise-iii` | Stalker's Poise | speed +5 (min 25%); dodgePercent 40; critChancePercent 50; tickCategory special; rankOf stalkers-poise; rankLevel 3 |
| `terrified` | Terrified | harmful; accuracyPenaltyPercent 30; stackable; maxStacks 2; onMaxStacks statusEffectId panic-stricken, durationTurns 1 |
| `panic-stricken` | Panic-Stricken | harmful; stuns; eliteBossMaxTurns 1 |
| `bark-ward` | Bark Ward | shield amount 10, percent 65, stat magicPower; tickCategory statMod |
| `bark-ward-ii` | Bark Ward | shield amount 14, percent 80, stat magicPower; tickCategory statMod; rankOf bark-ward; rankLevel 2 |
| `bark-ward-iii` | Bark Ward | shield amount 18, percent 100, stat magicPower; tickCategory statMod; rankOf bark-ward; rankLevel 3 |
| `thorn-mantle` | Thorn Mantle | defense +5 (min 8%); shield amount 8, percent 45, stat attack; tickCategory statMod |
| `thorn-mantle-ii` | Thorn Mantle | defense +7 (min 12%); shield amount 15, percent 52, stat attack; tickCategory statMod; rankOf thorn-mantle; rankLevel 2 |
| `thorn-mantle-iii` | Thorn Mantle | defense +10 (min 16%); shield amount 24, percent 60, stat attack; tickCategory statMod; rankOf thorn-mantle; rankLevel 3 |
<!-- docs:end -->

### 1.3.16 Slot 5 — the fifth class skill

Every class has a fifth class skill in slot 5, between its slot-4 skill and its ultimate (slot 6). Slot 5 unlocks each of its ranks between slot 4's and the ultimate's (the Unlock level column of each class table). Each skill's row is in its class's table above (sections 1.3.1-1.3.15).

| Class | Slot 5 | What it does |
|---|---|---|
| Knight | Engage | Strikes one foe, taunts for a turn, and answers the first two monster hits on whoever landed them |
| Mage | Frost Lance | A heavy ice hit that chills; a second chill freezes the target solid |
| Rogue | Venom Brand | A light cut that always leaves the target weak to poison |
| Acolyte | Sanctuary | A heal over time and a fear resist on the whole party; the Acolyte's basic attack turns holy for 2 turns |
| Viking | Desperate Cleave | A heavy hit that gains offense and lifesteal while the Viking is below half HP, and ignores part of the defense while Storm-Empowered |
| Plague Doctor | Volatile Flask | Bursts 2-6 times on every enemy, each burst harder per debuff on it |
| Archer | Piercing Arrow | A hit that ignores part of the target's defense, with a crit chance |
| Ninja | Barbed Net | Light damage on every enemy, a chance to stagger, and a net that bleeds them as they act |
| Summoner | Command | Casts one minion's skill as the Summoner's own, off its magic power |
| Jester | Double or Nothing | A heavy hit gambled on the die; a losing face slows the Jester and rigs the next throw |
| Paladin | Vigil | A channeled zone that heals allies and sears enemies each turn it holds |
| Warlock | Withering Curse | Damage and 1-2 `hexed` stacks on every enemy, with a chance to enfeeble |
| Bard | Ballad of the Long March | A channeled song: stacking attack and magic power for the party, and a chance each pulse to turn allies and enemies Frenzied |
| Clockmaker | Walking Engine | Blasts all foes with fire on entry, then draws attacks, raises defense and grants Piston Strike |
| Druid | Feral Surge | In the Bear or the Lynx only: hits every enemy, frightens them and turns the Druid Feral for two actions |

The mechanics these skills needed, all read from `data/*.json` (`src/types/`; the Jester's, Paladin's, Warlock's, Bard's, Clockmaker's and Druid's are in their own sections):

- **`StatusEffectDefinition.counterAttack`** `{ maxCounters, amount, offenseMultiplierPercent, target? }` (Engage's `engaged`/`-ii`/`-iii`). When a monster's direct hit lands on the bearer — a basic attack or a skill — the bearer strikes back, no accuracy roll: `target: "attacker"` hits only the monster that landed the blow (spending no counter if it is dead or untargetable), absent or `"allEnemies"` hits every targetable enemy. The count lives on the active status (`ActiveStatusEffect.countersStruck`); the counter that reaches `maxCounters` ends the status on the spot. The counter is the bearer's own session in the log. Engine hook: `triggerCounterAttack`, `src/engine/combatHits.ts`, called from `applySkillEffects` and the monster basic attack (`src/engine/monsterAI.ts`).
- **`StatusEffectDefinition.fearResistPercent`** (Sanctuary's `steadfast`, the Acolyte heals' `consoled`). Every fear gain on the bearer is cut by it, combined multiplicatively with its `fearResist` from Artifacts and Ability. Engine hook: `resistedFearGain`, `src/engine/survival.ts`.
- **`StatusEffectDefinition.debuffResistPercent`** (Purify's `absolved`/`-ii`/`-iii`). Lowers the land chance of every harmful status an enemy skill applies to the bearer, combined as independent chances with `debuffResist` from Artifacts and Ability and with a passive's `debuffResistPercent`. Engine hook: the land-chance roll in `applySkillEffects`, `src/engine/combatCast.ts`.
- **`SkillDefinition.casterHpBelowBonus`** `{ hpPercentThreshold, offenseMultiplierPercentBonus, lifestealPercent? }` (Desperate Cleave). Checked once when the skill resolves: below the threshold, every `damage` effect gains the offense bonus and the lifesteal. Engine hook: `applySkillEffects`.
- **`SkillEffect.scalesWithDebuffCount`** `{ percentPerDebuff }` (Volatile Flask). Each harmful status on the target when the hit lands adds to the offense multiplier, a stackable status counting once (`harmfulStatusCount`). With `hitCountRange`, every strike re-counts. Engine hook: the `"damage"` case of `resolveSkillEffect`, `src/engine/resolver.ts`.
- **`StatusEffectDefinition.onActStatus`** `{ statusEffectId, chance, durationTurns }` (Barbed Net's `netted`). Each time the bearer acts — not when stunned or interrupted — it rolls to put the status on itself. Engine hook: `applyOnActStatuses`, `src/engine/combatTurns.ts`, at the top of a monster's, character's or summon's turn.
- **`commandSummons`** (a `SkillEffect` kind, Command) with **`SkillEffect.powerPercent`**. A Command is queued with an order — `ActionSource.command` `{ summonId, skillId }`, through `queueCommand` (plain `queueAction` refuses it) — naming one of the caster's minions that takes turns (`commandableSummons`: not passive, with a signature skill, still in the fight, not stunned) and one of that minion's `signatureSkillIds`. On the caster's turn it resolves as that skill cast by the caster (`commandedSkill`): the Command's MP cost and cooldown, the minion skill's target and effects, every `damage` and `heal` amount and offense multiplier at `powerPercent`, scaled off the caster's magic power. From the moment the order is queued the minion's turn that round belongs to it: whether the minion moves before or after the caster, it holds still (`runSummonTurn`), so the order always has an action to spend. The minion then spends that action and leaves if it has none left (`expireSummonIfDone`). A minion killed before the caster's turn wastes the order; a minion stunned at its own turn or at the caster's cancels it, since the stun takes the turn the order was owed. Neither costs MP, cooldown or one of the minion's actions. The command screen walks minion → skill → target (`pickCommandMinion`, `pickCommandSkill`, `src/ui/screens/combat.ts`).
- **`StatusEffectDefinition.onMaxStacks`** `{ statusEffectId, durationTurns }` (Frost Lance and Ice Age's `chilled`). The moment a stackable status reaches its `maxStacks`, every stack goes and the bearer gets the named status (`frozen`, a stun). Engine hook: `applyStatusEffectToActor`, `src/engine/statuses.ts`.
- **`StatusEffectDefinition.basicAttackOverride`** `{ name, amount, offenseMultiplierPercent, damageType?, isMagic? }` (Sanctuary's `cleansing-light`/`-ii`/`-iii`). While the bearer carries it, its slot-0 skill is that strike instead, in the skill list and in combat (`withBasicAttackOverride`, `src/engine/combatQueue.ts`).
- **`SkillEffect.removesHarmfulDots`** (Mass Heal). A `removeStatusEffect` with it takes off every harmful damage-over-time status on the target. Engine hook: `removeStatusEffect`, `src/engine/resolver.ts`.

## 1.4 Skill Rank system — 3 ranks per skill, unlocked by character level

`SkillDefinition.ranks` exists in `data/classes.json` for every class-specific skill across all 15 classes.

### Concept

Each class skill outside slot 0, including the Clockmaker's two options in slot 4 and the Druid's shape-specific skills, has **3 ranks**. Rank 1 is unlocked at the skill's `unlockLevel` (section 1.3). Ranks 2 and 3 unlock automatically at higher character levels — no separate "learn"/"choose" action, consistent with the game's "leveling up just makes you stronger" design (`05-character-stats.md`: level-up fully restores HP/MP with no player choice involved).

**Rank-up does not change `cooldownTurns`** — cooldowns stay identical across every rank of a skill, to avoid disturbing combat pacing. Where a rank has more effect, `mpCost` is allowed to increase slightly to keep the mana economy proportional to the stronger output. Effect magnitudes (damage/heal/proc chance) are **hand-tuned per skill** for rank 2/3, matching the rule of assigning skill numbers "by hand based on power level, not a fixed formula" (see "Design notes" below) — there is no global "+X% per rank" formula applied uniformly.

### Rank-up level thresholds

Spread across the full level range; later-unlocking skills (higher slot) have a longer gap between ranks, and the last skill (slot 6, the class ultimate) reaches rank 3 exactly at the level cap. Slots 1 and 2 share the same thresholds (both unlock at the same starting level, treated as equally "starting kit"); every other slot uses its own thresholds derived from its unlock level. Every class uses the same per-slot thresholds. **Current thresholds**: `SkillRankDefinition.unlockLevel` per rank, `data/classes.json` — this document does not hand-maintain a copy of the table, since it drifts the moment ranks are retuned.

### Data model

`SkillDefinition` (`docs/technical-decisions.md` §4) has an optional field:

```
SkillDefinition {
  ...existing fields (id, name, mpCost, target, effects, slot, unlockLevel, cooldownTurns, isBuff?, isUltimate?, isMagic?)
  ranks?: SkillRankDefinition[]   // absent = the skill has no rank system (all monster skills, items)
}

SkillRankDefinition {
  rank: 1 | 2 | 3
  unlockLevel: number
  mpCost: number
  effects: SkillEffect[]
}
```

At cast time, the game resolves the character's current rank for a skill as the highest `rank` whose `unlockLevel <= Character.level`, then uses that rank entry's `mpCost`/`effects` instead of the skill's top-level `mpCost`/`effects` (which mirror rank 1). This is done via a lookup helper (`getEffectiveSkill(skill, characterLevel)`) used wherever a character's skill is cast or displayed (skill list UI, resolver).

### Knight — `guard`/`rallied` rank variants

The class-specific skills whose `modifyCombatStat` status scales with rank (Knight's Rally → `rallied`) use rank variants. `guard` has the same variants, kept for the monster skills that use it. Since `guard`/`rallied` are shared `StatusEffectDefinition`s with a fixed magnitude, scaling them per-rank uses rank-specific variants rather than mutating the shared status (so the base `guard`/`rallied` magnitude stays the same for any other skill/rank that reuses them). Shape (current magnitudes: `data/status-effects.json`):

```json
[
  { "id": "guard-ii", "name": "Guard II", "perTurnEffects": [{ "kind": "modifyCombatStat", "combatStat": "defense", "amount": "<see data/status-effects.json>" }] },
  { "id": "guard-iii", "name": "Guard III", "perTurnEffects": [{ "kind": "modifyCombatStat", "combatStat": "defense", "amount": "<see data/status-effects.json>" }] },
  { "id": "rallied-ii", "name": "Rallied II", "perTurnEffects": [{ "kind": "modifyCombatStat", "combatStat": "attack", "amount": "<see data/status-effects.json>" }, { "kind": "modifyCombatStat", "combatStat": "magicPower", "amount": "<same as attack>" }] },
  { "id": "rallied-iii", "name": "Rallied III", "perTurnEffects": [{ "kind": "modifyCombatStat", "combatStat": "attack", "amount": "<see data/status-effects.json>" }, { "kind": "modifyCombatStat", "combatStat": "magicPower", "amount": "<same as attack>" }] }
]
```

`taunt` is **not** given rank variants: its `targetPull` already claims a fixed share of every monster's pick at rank 1 on every `aiPattern` (the stronger pull is `challenge`, a status of its own). Against a boss, `taunt`, `challenge` and `provoked` act on a telegraph too: its target is only picked when it is released, so a pull applied any time before then decides who takes the blow.

### Poison Coat — rank-up raises the poison and adds an attack buff (Rogue)

**Poison Coat** (Rogue, slot 1) scales twice. The rider is a level of the `poison-coated` family (`poison-coated`, `-ii`, `-iii`, `rankOf: "poison-coated"`, no `perTurnEffects`), each naming the level of `poisoned` it applies through `onHitStatusEffectId`. Ranks 2/3 also apply `venom-edge`/`venom-edge-ii`, a pure `modifyCombatStat attack` status with no on-hit rider. They are two statuses so each can be categorized by the turn-countdown system (`src/engine/statusRoles.ts`'s `statusCategory`): `poison-coated` has no per-turn effect and is "special" by shape, while `venom-edge` is a stat modifier and would be "statMod" by shape. A stat-mod status ticks down at round-end with no free round, a "special" status not until the bearer's own next turn, so `venom-edge`/`venom-edge-ii` set `"tickCategory": "special"` to tick and expire together with the coat. `poison-coat`'s effects declare the same `durationTurns` at every rank, so `cooldownTurns = durationTurns + 1` holds at every rank. Shape (current magnitudes: `data/status-effects.json`):

```json
[
  { "id": "poison-coated", "name": "Poison-Coated", "onHitStatusEffectId": "poisoned", "perTurnEffects": [] },
  { "id": "venom-edge", "name": "Venom Edge", "tickCategory": "special", "perTurnEffects": [{ "kind": "modifyCombatStat", "combatStat": "attack", "amount": "<see data/status-effects.json>" }] },
  { "id": "venom-edge-ii", "name": "Venom Edge II", "tickCategory": "special", "perTurnEffects": [{ "kind": "modifyCombatStat", "combatStat": "attack", "amount": "<see data/status-effects.json>" }] }
]
```

`poison-coat`'s rank 2 `effects` apply `["poison-coated-ii", "venom-edge"]`; rank 3 applies `["poison-coated-iii", "venom-edge-ii"]`. The attack-bonus progression matches the step size used for `rallied-ii`/`rallied-iii` above.

### Poison Bomb and Spreading Toxic Fog — leveled `poisoned` variants

**Poison Bomb's rank-up scales its poison** the same way: rank 2 applies `poisoned-ii` and rank 3 `poisoned-iii`, 2 leveled variants of `poisoned` (`rankOf: "poisoned"`, `rankLevel` 2/3). Shape (current magnitudes: `data/status-effects.json`):

```json
[
  { "id": "poisoned-ii", "name": "Poisoned", "rankOf": "poisoned", "rankLevel": 2, "perTurnEffects": [{ "kind": "damage", "amount": "<see data/status-effects.json>" }] },
  { "id": "poisoned-iii", "name": "Poisoned", "rankOf": "poisoned", "rankLevel": 3, "perTurnEffects": [{ "kind": "damage", "amount": "<see data/status-effects.json>" }] }
]
```

**Spreading Toxic Fog rolls the level instead.** Its `poisoned` and `weakened` effects carry `rankWeights`: once the status lands on a target, the level is picked by those weights (index 0 is the base status, index 1 its `rankLevel` 2, and so on), and each rank of the skill leans further toward the higher levels. The skill panel shows the odds ("Poisoned lands as I 70% · II 25% · III 5%"). Every other source of poison — Poison Coat's on-hit rider, Total Plague, Snake's regular-monster skill (`02-monster.md`) — applies the plain `poisoned`. How two levels of one family meet on a target is the family rule in section 1.6.

### Storm-Empowered — rank scaling (Viking)

`storm-empowered` (Lightning Axe's self-buff, section 1.3.5.1) is the Viking's signature rider — its `onHitAoeDamage.amount` **is** the skill's core value, the same situation as Poison Bomb's `poisoned` above and Poison Coat's attack buff. It has 2 rank-exclusive variants scaling that amount up; `ignoreDefensePercent` stays fixed and `lightning-axe`'s applying effect declares the same `durationTurns` at every rank, so the `cooldownTurns = durationTurns + 1` formula holds at every rank. The splash's `magicPower` contribution is also scaled by `onHitAoeDamage.offenseMultiplierPercent` (80/90/100 at rank 1/2/3, `docs/technical-decisions.md` §4.8). Shape (current magnitudes: `data/status-effects.json`):

```json
[
  { "id": "storm-empowered-ii", "name": "Storm-Empowered II", "onHitAoeDamage": { "amount": "<see data/status-effects.json>", "isMagic": true, "offenseMultiplierPercent": "<see data/status-effects.json>", "ignoreDefensePercent": "<see data/status-effects.json>" } },
  { "id": "storm-empowered-iii", "name": "Storm-Empowered III", "onHitAoeDamage": { "amount": "<see data/status-effects.json>", "isMagic": true, "offenseMultiplierPercent": "<see data/status-effects.json>", "ignoreDefensePercent": "<see data/status-effects.json>" } }
]
```

The self-debuff piece of Lightning Axe (`defense`/`aggro`) and every skill's `conditionalBonus.ignoreDefensePercentBonus` stay **identical at every rank** — same reasoning as `taunt` above: these are enabling/auxiliary mechanics, not the thing being power-scaled. `bleeding`'s proc-chance scales per rank the same way Fireball/Lightning Bolt's burn/stun chances do — its own magnitude stays the shared, un-leveled version, consistent with the "poison/burn/stun magnitude doesn't scale, only its odds do" pattern used for Mage and Plague Doctor procs.

### Blinded — rank scaling (Plague Doctor)

No rank variants. `blinded` (Blinding Vial's debuff, section 1.3.6.2) follows the same pattern as Fireball/Lightning Bolt: only its proc-chance scales per rank, its magnitude (miss-chance percentage) stays fixed — it's an enemy-facing proc, not the caster's own signature buff, so it's treated like `burning`/`stunned`/`poisoned`, not like `guard`/`rallied`/`storm-empowered`. `poisoned`/`burning`/`weakened` procced by Total Plague stay the plain versions; Spreading Toxic Fog rolls leveled `poisoned`/`weakened` (see Poison Bomb and Spreading Toxic Fog above). Total Plague's `removeStatusEffect` (ally branch) is binary and unchanged at every rank, same treatment as Purify's ally branch.

### Rank tables — every class skill

Per-rank `mpCost`/`effects`/`unlockLevel` for every skill of every class (all 15): `data/classes.json`, under each skill's `ranks` array. The rank-variant statuses described above (`guard-ii/iii`, `rallied-ii/iii`, `venom-edge/venom-edge-ii`, `poisoned-ii/iii`, `storm-empowered-ii/iii`) live in `data/status-effects.json`. This document does not hand-maintain a copy of those tables — read the JSON directly for current numbers, since rank tuning changes independently of this doc.

## 1.5 Passive skills — 1 per class, always-on, level-gated

Every class has exactly 1 passive skill in addition to its 7 active skill slots (slots 0-6; a class with forms fills a slot once per form, section 1.3.15) — a `CharacterClass.passiveSkill: PassiveSkillDefinition` field, deliberately **not** an 8th entry in `skills[]` (`data/classes.ts` throws if a class with no forms doesn't have exactly `SKILLS_PER_CLASS`). A passive is never queued, cast, or chosen by the player — it's read purely off the character's current level via `getUnlockedPassiveRank(passive, level)` (`src/data/classes.ts`), which mirrors the `effectiveSkillRank` lookup but has no "has this been cast" concept at all, unlike a normal skill's rank.

**Unlock schedule — the same for all 15 classes**: Rank 0 at level 1, rank I at level 5, rank II at level 20, rank III at level 35. This is a separate, uniform schedule from each class's own active-skill rank thresholds (section 1.4, which vary per skill/slot) — a passive's rank never depends on which active skills are unlocked or what's been cast this combat.

**Rank 0 is a real rank**, not the absence of a passive: every character holds it from level 1, so a mechanic's trigger is in play from the first fight and the later ranks widen it. The rank is derived from level, so an old save gets it too, and reaching a new rank grants no missed trigger or extra action. A part a rank has not opened yet never changes what a skill does on its own. Viking and Druid keep their core loop from the start, because paying HP and changing shape are what those classes are.

**A passive never feeds itself.** Damage moved onto another body, a clone's repeated hit and a passive's bonus damage are each their own source, and none of them sets off the passive that made it.

<!-- docs:begin passives -->
*Generated from `data/classes.json` by `bun run docs:sync`. Do not edit.*

| Class | Passive | Unlock level (R0/R1/R2/R3) | Parameters (R0/R1/R2/R3) |
|---|---|---|---|
| Knight | Watchful | 1 / 5 / 20 / 35 | interceptWeakestChancePercent 15 / 25 / 30 / 35, maxHpPercent — / 5 / 10 / 15, defensePercent — / 7 / 10 / 14 |
| Mage | Arcane Shred | 1 / 5 / 20 / 35 | onHitStatusEffectId shredded-0 / shredded / shredded-ii / shredded-iii, durationTurns 2 / 3 / 3 / 3 |
| Rogue | Venomcraft | 1 / 5 / 20 / 35 | bonusPercent 5 / 10 / 15 / 20, bonusFlat 2 / 4 / 8 / 12, swiftVenomChancePercent 50 / 60 / 70 / 80, exposureStatusEffectId — / venom-exposure / venom-exposure-ii / venom-exposure-iii |
| Acolyte | Devotion | 1 / 5 / 20 / 35 | woundGrace.durationTurns 2 / 2 / 3 / 3, woundGrace.restorePercent 15 / 25 / 35 / 45, woundGrace.capMaxHpPercent 4 / 7 / 10 / 13, woundGrace.fearRelief 0 / 3 / 5 / 8, healBoostPercent — / 5 / 10 / 15, debuffResistPercent — / 20 / 30 / 40 |
| Viking | Blood Fury | 1 / 5 / 20 / 35 | hpThresholdPercent 30 / 40 / 45 / 50, thresholdStatusEffectId bloodrage-0 / bloodrage / bloodrage-ii / bloodrage-iii, selfDamagePerHitMaxHPPercent 1 / 3 / 3 / 3 |
| Plague Doctor | Experimental Formula | 1 / 5 / 20 / 35 | procRolls 1 / 2 / 2 / 2, procChancePercent 20 / 25 / 30 / 35, durationTurns 2, toxicityMax — / 5 / 5 / 5 |
| Archer | Deadly Precision | 1 / 5 / 20 / 35 | focusMax 1 / 2 / 3 / 3, focusDamagePercent 10 / 12 / 15 / 18, focusCritChancePercent — / 7 / 8 / 10, focusCritMultiplierPercent — / 160 / 170 / 185, focusPerOverwatchCast — / 1 / 1 / 1, focusKeptOnKill — / — / — / 1 |
| Ninja | Afterimage | 1 / 5 / 20 / 35 | maxClones 1 / 2 / 3 / 3, echoPercent 10 / 12 / 16 / 20, dodgePercent — / 5 / 10 / 15, secondCloneChancePercent — / 10 / 15 / 20, cloneOnStealthBreak — / true / true / true, substitutionSelfPercent — / 20 / 25 / 30, substitutionAllyPercent — / 8 / 12 / 15 |
| Summoner | Bound Legion | 1 / 5 / 20 / 35 | minionMaxHpPercent 10 / 20 / 25 / 30, maxActiveMinions 1 / 1 / 2 / 3, minionAttackPercent — / 10 / 13 / 17 |
| Jester | Two-Faced | 1 / 5 / 20 / 35 | faceWeights.low 0.4 / 0.45 / 0.5 / 0.6, faceWeights.high 1.6 / 1.65 / 1.7 / 1.8, unlocksDice — / true / true / true |
| Paladin | Sacred Burden | 1 / 5 / 20 / 35 | sharePercent 10 / 15 / 20 / 25, shareLowHpPercent 10 / 30 / 40 / 50, shareCapMaxHpPercent 5 / 8 / 12 / 15, fearReductionPercent — / 10 / 15 / 20, fearReductionLowHpPercent — / 45 / 60 / 80, shareAttackerStatusId — / sacred-flame / sacred-flame-ii / sacred-flame-iii, shareAttackerStatusTurns — / 2 / 2 / 2 |
| Warlock | Ripened Curse | 1 / 5 / 20 / 35 | stackBurstPowerPercent 40 / 70 / 85 / 100, deathSpreadChancePercentPerStack — / 12 / 17 / 20 |
| Bard | Kindled Hearts | 1 / 5 / 20 / 35 | partyResource.start 5 / — / — / —, partyResource.max 15 / — / — / —, partyResource.gainPerCast 2 / — / — / —, partyResource.absorbedFearPercent 0 / — / — / —, partyResourcePowerPercentPerPoint 0.5 / 1 / 1.5 / 2 |
| Clockmaker | Overclock | 1 / 5 / 20 / 35 | rankTokenCostReduction 0 / 0 / 1 / 2, maxSummonCores 0 / 5 / 6 / 7, bonusRankTokenChancePercent — / 0 / 20 / 40, rankTokensOnKill — / 1 / 1 / 1, emergencyRepair.belowHpPercent — / 20 / 20 / 20, emergencyRepair.restorePercent — / 30 / 30 / 30, emergencyRepair.tokenCost — / 2 / 2 / 2, emergencyRepair.perRound — / 1 / 1 / 1, emergencyRepair.perRoom — / 1 / 2 / 2 |
| Druid | Many Skins | 1 / 5 / 20 / 35 | Own shape healBoostPercent 5 / 10 / 15 / 20; Bear maxHpPercent 7 / 15 / 20 / 25; Lynx critChancePercent 2 / 4 / 6 / 8 |
<!-- docs:end -->

How each passive works:

- **Knight — Watchful.** A multiplier on maxHp/defense after Artifact/Ability boosts and before status deltas (which stay flat, the same way the resolver applies them mid-fight). It adds no aggro. It also gives the Knight a per-rank chance (`interceptWeakestChancePercent`) to take a single-target monster hit aimed at the living party character with the lowest HP percentage, at most once per round (`CombatState.watchfulRound`); the Knight never covers itself, is skipped while stunned, and an Interpose redirect takes precedence. The Character Info screen shows the stat share as its own bracket. Engine hooks: `characterStatBreakdown` (`src/engine/party.ts`) and `interceptTarget` (`src/engine/interception.ts`)
- **Rogue — Venomcraft.** Three parts, all in `combatHooks.ts`. *Swift Venom* (`swiftVenom`, `swiftVenomChancePercent`): on the first hit of a cast that lands on a living enemy slower than the Rogue (current speed, strictly), the rank's chance applies `swiftVenom.statusEffectId` for `swiftVenom.durationTurns`; from rank I the rank's `exposureStatusEffectId` (Venom Exposure, a Poison resistance cut that refreshes and does not stack) goes on first. With Poison Coat the chance is certain against a slower target, and a target that is not slower is still poisoned by the coat. The coat's poison, Swift Venom's and a poison the skill itself applies (Poison Bomb) land as one application, at the highest level and longest duration among them. *Bonus damage*: every hit that costs a `requiresTargetStatusId` target (or a `rankOf` variant) something adds `bonusPercent` of the damage dealt plus `bonusFlat` as `bonusDamageType` damage. Only the target's resistance, weakness and damage-type vulnerability apply to it: no DEF, crit, variance or further trigger. Both `onHit` and `onDamageDealt` hooks
- **Mage — Arcane Shred.** Every hit stacks the status named by that rank's `onHitStatusEffectId` (`shredded`/`-ii`/`-iii`, 1 status id per rank — same rank-to-status mapping Rogue's own Poison Bomb skill uses for `poisoned`/`-ii`/`-iii`); the status lasts that rank's `durationTurns` and every hit refreshes it back to that value; each stack re-applies a fresh delta (`applyStatusEffectToActor`'s existing-status branch). Engine hook: `onDamageDealt` hook, `combatHooks.ts`; per-stack delta in `src/engine/statuses.ts`
- **Acolyte — Devotion.** Debuff resist combines multiplicatively with equipped Artifact/Ability `debuffResist` (`combinePercents`); the heal boost applies only to a heal cast via the Acolyte's **own class skill** (`ResolveContext.castByOwnClassSkill`, set in `combatHits.ts`). The skills listed in `woundGraceSources.grants` also leave Grace (`restoresAfterAttack`), from the grant's rank and on the recipient it names: the cast's target, the weakest ally as the party stood before the cast, or the whole party. Summons and enemies never get it. Grace waits for a monster attack that costs its bearer HP and leaves them alive, then, once the whole attack and any Emergency Repair are done, restores the rank's share of the HP that attack took (capped by Max HP), removes Fear and ends. Damage fully stopped by shields, DoT, reflected damage and damage taken for another do not spend it. A bearer holds one Grace; placing it again refreshes it. Engine: `woundGraceRecipients` / `placeWoundGrace` / `resolveWoundGrace`, `src/engine/protection.ts`
- **Viking — Blood Fury.** Keeps the status the rank names (`thresholdStatusEffectId`: `bloodrage-0` / `bloodrage` / `-ii` / `-iii`, a `modifyCombatStat` on `attack` like any other buff — the bonus is that status's own magnitude, so the passive holds no percentage of its own) applied at the top of every non-`isBuff` Viking skill, so it's applied/removed to match the live HP ratio; self-damage gated separately by `landedDamageHit`. Engine hook: `applySkillEffects`, `src/engine/combatCast.ts` (`syncPassiveThresholdStatus`, `src/engine/combatHits.ts`)
- **Plague Doctor — Experimental Formula.** Two parts, both in `src/engine/formula.ts`, settled once a cast is over; items take no part.
  - *Formula.* Each living monster a damaging hit of the cast reached gets the rank's `procRolls` independent rolls at `procChancePercent`. A success applies a random status from `debuffPool` for `durationTurns`; repeats follow the status family rules.
  - *Toxicity* (from the rank with `toxicityMax`). A monster below `toxicityMax` before the cast gains the skill's `toxicity.build`, up to that cap; one already full is reactive, gets the skill's reaction and loses `toxicity.spend` instead. A skill without `toxicity` does neither. It is not a status, so nothing cleanses or dispels it. It is held for `toxicity.holdTurns` of the monster's turns after a cast touches it, lost turns included, then drops by `toxicity.decayPerTurn` each turn, and ends with the fight.
  - *Reactions.* A skill effect's `onReaction` applies against a reactive target: a sure chance or its own `rankWeights`, a status the target gets right before the effect (`precededBy`), or `extraHits` on both ends of `hitCountRange`. `toxicity.reaction.procChanceBonusPercent` adds points to the Formula rolls. A status with `healingReceivedReductionPercent` (Systemic Collapse) cuts heals, heal-over-time, lifesteal and heal-on-hit, not revival or a boss's new HP bar.
- **Archer — Deadly Precision.** A landed basic attack grants `focus.gainOnBasicAttackHit` Focus, and from rank I casting a skill whose status triggers Overwatch grants `focusPerOverwatchCast`; the reaction shot neither grants nor spends. The cap is `focusMax`, and Focus ends with the fight. A damaging class skill with an MP cost, free or paid, reads the Focus held before the cast and applies it to every hit: `focusDamagePercent` per stack (scaled by `focus.aoeDamageScalePercent` against all foes), `focusCritChancePercent` per stack on top of the skill's own `critChance`, and a crit multiplier floor of `focusCritMultiplierPercent` that never lowers a higher one. If anything is hit the Focus is spent after the cast, less `focusKeptOnKill` when the cast killed with a direct hit; a cast that misses every target loses `focus.lostOnTotalMiss`. Without Focus the passive adds nothing. Engine hooks: `src/engine/focus.ts`, read by `src/engine/combatCast.ts`
- **Ninja — Afterimage.** Every summon of the `cloneSummonCastId` archetype is a clone, and `maxClones` caps them all. A recast of Shadow Strike replaces the cast clone; if passive clones alone fill the cap, the clone with the fewest actions left makes room.
  - *Bonus clone.* At most 1 a cast that lands a damaging hit, only if a clone stood when the Ninja attacked and the cap has room. `secondCloneChancePercent` is rolled, except when the cast breaks Stealth at a rank with `cloneOnStealthBreak`, which always adds one. It takes the first free name in `bonusCloneNames`.
  - *Echo* (`echo.skillIds`). Right after the Ninja's attack, before the bonus clone, each clone that has not attacked this round spends 1 action, copies the Ninja's hit count against the same target and makes no normal attack that turn. A stunned clone does not echo, and a clone is not charged once the target is dead. Each hit is `echoPercent` of the Ninja's normal hit before DEF (skill damage and ATK with its buffs, after the Ninja's Fear penalty, without crit or stealth-break bonus), ignores `echo.ignoreDefensePercent` DEF and never crits. It rolls no accuracy. The owner's summon artifact multiplier applies to it, as to any summon's hit; artifact damage bonuses, like the stealth-break bonus, do not. Each of the skill's statuses is rolled once per clone per cast at `echo.statusChanceScalePercent` of its chance.
  - *Shadow Substitution.* A monster's single-target hit on the Ninja (`substitutionSelfPercent`) or on an ally (`substitutionAllyPercent`) may go to the clone with the fewest actions left, the first summoned on a tie, for the whole attack. It works `substitution.perRound` times a round and only a success counts. It shares the passive protector order with Watchful; a stunned Ninja does not protect. A clone that dies mid-attack takes the remaining hits with it.
  - Dodge folds into `rollDodge` alongside equipped Artifact/Ability `dodgeChance`.
  - Engine: `src/engine/echo.ts`, `src/engine/interception.ts`, `spawnSummon` (`src/engine/combatSummons.ts`)
- **Summoner — Bound Legion.** Both effects (the minion stat bonus and the active-minion cap) are purely level-gated, applied automatically at spawn time and read directly off the passive rank, with no cast step. Engine hook: `empowermentBonusFor` / `maxActiveMinionsFor`, `src/engine/combatSummons.ts`
- **Jester — Two-Faced.** As a Jester skill resolves, one of the two `faceStats` (attack and magic power) takes the rank's `faceWeights.high` and the other its `low`, at even odds, applied to the class's base plus level growth; equipment and timed modifiers sit on top. The face is not shown beforehand and lasts for that cast only: the difference rides on a status from `faceStatusIds` (`sharp-face`/`dull-face`, `bright-face`/`dim-face`) that is removed once the cast ends, so casts never compound. The log names it ("turns the mask"). Ranks with `unlocksDice` also open the dice hand and its commands (section 1.3.10). Engine hooks: `turnFace`, `dropFace`, `src/engine/dice.ts`
- **Paladin — Sacred Burden.** A monster attack on an ally at or below `damageShare.allyBelowHpPercent` HP loses part of its damage to the Paladin, `damageShare.perRound` times a round. The share rises from `sharePercent` to `shareLowHpPercent` as the ally's HP before the hit falls to `damageShare.fullAtHpPercent`. It is taken from the damage after mitigation, capped by the Paladin's Max HP, and never leaves the Paladin below 1 HP. Only the Paladin's shields meet it; it is not reduced again, spends no Grace and starts no further protection. A transfer of 0 does not use the round, and an area attack shares the weakest hurt ally it actually hits: it resolves the hurt allies first, weakest first, so a miss or a dodge passes the share to the next. From rank 1 the attacker gains Sacred Flame, a Holy DoT; when the Paladin lands a class-skill hit on it, after that skill's own effects, every tick left resolves at once and the status ends (`burstsOnSourceHit`). Fear gain is multiplied down by `fearReductionPercent`, rising to `fearReductionLowHpPercent` as the Paladin's own HP falls to `fearReduction.fullAtHpPercent`; the Paladin is not immune to Fear. Engine: `planDamageShare` (`src/engine/protection.ts`), `burstStatuses` (`src/engine/resolver.ts`), `resistedFearGain` (`src/engine/survival.ts`)
- **Warlock — Ripened Curse.** Once a target reaches `stackBurst.atStacks` of `hexed`, it loses `removeStacks` of them, then takes a free cast of `stackBurst.skillId` (Hex) at the rank's `stackBurstPowerPercent` of that skill's damage; the free cast cannot ripen the curse again. When an enemy carrying `deathSpread.statusEffectId` falls, from any cause, it rolls once at the rank's `deathSpreadChancePercentPerStack` times the stacks it carried (capped at a sure thing) to pass `deathSpread.stacks` stack(s) to another random living enemy of the same fight for `deathSpread.durationTurns`, where it can ripen like any other stack; the status leaves the body either way. A living Warlock with the passive unlocked is needed, and the best rank in the party rolls. Engine hooks: `stackBurst`, `spreadCurseFromFallen`, `src/engine/combatCast.ts`
- **Bard — Kindled Hearts.** Declares the party resource Fervor (`partyResource`): its name, starting value, maximum, absorbed fear share, fear per point, drain per hit and gain per cast. Rank 0 overrides the pool with a smaller one that absorbs no Fear; the ranks above use the passive's own values and raise `partyResourcePowerPercentPerPoint`, how much each point strengthens the Bard's damage, heals and statuses. Details in section 1.3.13 and `04-fear-combat.md` §4.3.
- **Clockmaker — Overclock.** Declares the persistent Gear pool (`rankTokens`): its status, basic-hit gain, and the overcharge percent. The ranks set the bonus Gear chance per skill cast or landed basic attack, reduce slot upgrade costs, set the automata Core capacity and provide kill Gear and Emergency Repair. Bot HP and Attack do not receive a passive multiplier. Details in section 1.3.14.

## 1.6 Status effects

**Levels of one family.** Statuses that share a `rankOf` are levels of one family (`poisoned`/`-ii`/`-iii`, `weakened`/`-ii`, and every other status that names a `rankOf`), and a target carries at most one of them. A higher level that lands replaces the lower one and gives back its stat changes. A lower level that lands on a higher one is not applied: the higher one gains `combat.lowerRankStatusExtendTurns` (1) turn, never past the duration it was applied with, or `combat.lowerRankStatusExtendDefaultCapTurns` (3) when that is not known, and the log says it lingers. The same level refreshes as usual (`applyStatusEffectToActor`, `src/engine/statuses.ts`). A family whose base status sets `levelsStack` keeps every level side by side instead: the barter regeneration tiers (`knitting` … `knitting-vi`) stack this way.

The statuses used by the character skill kits in sections 1.3.1-1.3.6 (English id/name, matching `data/status-effects.json`):

<!-- docs:begin statusEffects ids=interposed,breached,through-the-breach,engaged,guard,taunt,challenge,rallied,poison-coated,poison-coated-ii,poison-coated-iii,venom-exposure,venom-exposure-ii,venom-exposure-iii,flammable,toxic-saturation,systemic-collapse,poisoned,burning,stunned,weakened,deep-wound,storm-empowered,blinded -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `interposed` | Interposed | tickCategory special; interceptsForSource |
| `breached` | Breached | tickCategory statMod; harmful; damageTakenPercent 8; buffsAttackerOnHit statusEffectId through-the-breach, chance 0.3, durationTurns 2 |
| `through-the-breach` | Through the Breach | attack +8 (min 15%); magicPower +8 (min 15%) |
| `engaged` | Engaged | tickCategory statMod; counterAttack maxCounters 2, amount 10, offenseMultiplierPercent 60, target attacker, animation counter |
| `guard` | Guard | defense +6 (min 10%) |
| `taunt` | Taunt | aggro +40; targetPull 0.2 |
| `challenge` | Challenge | aggro +60; targetPull 0.4 |
| `rallied` | Rallied | attack +6 (min 7.5%); magicPower +6 (min 7.5%) |
| `poison-coated` | Poison-Coated | onHitStatusEffectId poisoned |
| `poison-coated-ii` | Poison-Coated | onHitStatusEffectId poisoned-ii; rankOf poison-coated; rankLevel 2 |
| `poison-coated-iii` | Poison-Coated | onHitStatusEffectId poisoned-iii; rankOf poison-coated; rankLevel 3 |
| `venom-exposure` | Venom Exposure | harmful; resistReductionPercent poison 20 |
| `venom-exposure-ii` | Venom Exposure | harmful; resistReductionPercent poison 25; rankOf venom-exposure; rankLevel 2 |
| `venom-exposure-iii` | Venom Exposure | harmful; resistReductionPercent poison 30; rankOf venom-exposure; rankLevel 3 |
| `flammable` | Flammable | harmful; resistReductionPercent fire 40 |
| `toxic-saturation` | Toxic Saturation | harmful; resistReductionPercent poison 20 |
| `systemic-collapse` | Systemic Collapse | harmful; healingReceivedReductionPercent 80 |
| `poisoned` | Poisoned | damage 4 or 2.5% max HP per turn |
| `burning` | Burning | damage 6 or 3% max HP per turn |
| `stunned` | Stunned | stuns |
| `weakened` | Weakened | defense -6 (min -10%) |
| `deep-wound` | Deep Wound | harmful; woundOnHit amount 4, minMaxHpPercent 2, maxMaxHpPercent 3, fullAtHpPercent 20, damageType bleed, animation deep-wound |
| `storm-empowered` | Storm-Empowered | onHitAoeDamage amount 6, isMagic true, offenseMultiplierPercent 80, ignoreDefensePercent 30, damageType lightning, animation storm |
| `blinded` | Blinded | accuracyPenaltyPercent 60 |
<!-- docs:end -->

What each is, and where it comes from:

- `interposed` — Buff (redirect, not a stat-buff); used by Interpose (Knight).
- `breached` — Debuff (more damage taken; may buff the party member who strikes it); used by Breach (Knight). `-ii`/`-iii` are the rank variants.
- `through-the-breach` — Buff (attack and magic power); given by `breached` to a party member who lands a damaging hit on its bearer. `-ii`/`-iii` are the rank variants.
- `engaged` — Buff (counter, not a stat-buff); used by Engage (Knight). `-ii`/`-iii` are the rank variants.
- `guard` — Buff; used by monster skills.
- `taunt` — Buff (aggro and a `targetPull` share of every monster's pick); used by Engage (Knight).
- `challenge` — Buff; a stronger `taunt` (more aggro, a larger `targetPull`); used by Defiance (Paladin).
- `rallied` — Buff; used by Rally (Knight).
- `poison-coated` — Buff (rider, not a stat-buff); used by Poison Coat (Rogue). (see `docs/technical-decisions.md` §4.2)
- `poisoned` — Debuff; used by Venomcraft; on-hit rider of Poison Coat; Poison Bomb (Rogue); Toxic Fog, Total Plague (Plague Doctor).
- `burning` — Debuff; used by Fireball, Fire Pillar (Mage); Fire Vial, Total Plague (Plague Doctor).
- `stunned` — Control (debuff); used by Lightning Bolt, Lightning Storm (Mage). (see `docs/technical-decisions.md` §4.3)
- `weakened` — Debuff; used by Toxic Fog (Plague Doctor); also used by Elite/Boss-exclusive skills (`06-level-system.md` §6.12).
- `deep-wound` — Debuff (extra `bleed` damage on each hit taken); used by Frenzied Slash, Spinning Axe (Viking).
- `storm-empowered` — Buff (rider, AoE-on-hit); used by Lightning Axe (Viking). (see section 1.3.5.1)
- `blinded` — Debuff; used by Blinding Vial (Plague Doctor). (see section 1.3.6.2)

Exact magnitudes/durations/proc chances for every row above: `data/status-effects.json`.

**Default `durationTurns` convention**: `durationTurns` is not a field of `StatusEffectDefinition` — it lives on the `applyStatusEffect` `SkillEffect` that applies the status (`docs/technical-decisions.md` §4), since the same status can be granted for a different number of turns by different sources. `applyStatusEffectToActor` (`statuses.ts`) falls back to a default of 1 turn when the applying effect doesn't set `durationTurns`.
- **Buffs (carrying `modifyCombatStat`, applied by the actor to itself/allies)**: default to that 1-turn fallback, matching the "buffs are always 1 turn" rule — no need to explicitly set `durationTurns` on the effect if it's 1, though it's still good practice to write it for clarity.
- **Debuffs/control effects (Poisoned, Burning, Stunned) and buff-riders that aren't stat-buffs (Poison Coat, Storm-Empowered)**: **must always declare `durationTurns` explicitly** on the applying effect, never relying on the default. A buff-rider's effect also declares `onHitDurationTurns`, the duration of the status each of its hits applies; a data test fails when one omits it.

**Combat-stat buff/debuff floor (`minPercent`)**: a flat `modifyCombatStat` amount has the same problem a flat DoT tick would have (see "Damage over time" below) — it's a lot at level 1, negligible at level 100. Guard/-ii/-iii, Rally/-ii/-iii, Venom Edge/-ii, Weakened, Corroded, Agony, Storm Recoil's defense debuff and the other stat buffs/debuffs carry a `minPercent` on their `modifyCombatStat` entry in `data/status-effects.json`, so the applied delta is whichever of the flat amount or a percent of the actor's own stat is larger in magnitude — see `docs/technical-decisions.md` §4.8. `aggro`-only buffs (Taunt, Storm Recoil's aggro line) deliberately have none: `aggro` doesn't grow with character level, so a flat aggro bonus never becomes relatively negligible. Overwatch's statuses (`overwatched`/-ii/-iii) carry no stat change at all: their `perTurnEffects` are empty, and they arm an `overwatchShot` (a flat amount plus a share of the Archer's attack) fired once, at the first targetable monster that starts its turn, which can interrupt that turn (`interruptChance`, `tryTriggerOverwatch` in `combat.ts`).

### Damage over time — `maxHpPercent`, monster defense, and "weak against X" vulnerability

Every DoT (`perTurnEffects` with `kind: "damage"`) ticks for a flat `amount` plus a percentage of the target's `maxHp`, via an optional field on `SkillEffect`, `maxHpPercent?: number`, on the DoT's `perTurnEffects` damage entry — the tick formula in `tickCategoryUnconditionally` (`src/engine/resolver.ts`) folds `target.maxHp * (effect.maxHpPercent ?? 0) / 100` into the flat `amount` before the monster-defense share and vulnerability multiplier below are applied. This keeps DoTs relevant late-run, since character/monster `maxHp` keeps growing with level across the game's infinite dungeon floors (`06-level-system.md`). A `heal` entry in `perTurnEffects` (a heal over time) with a `maxHpPercent` heals at least that share of the bearer's `maxHp` each tick, taking the larger of the flat `amount` and the percentage; it is not reduced for Elite/Boss targets.

**The DoTs (`data/status-effects.json`)**:

<!-- docs:begin statusEffects ids=poisoned,poisoned-ii,poisoned-iii,burning,bleeding,acid-burn,hexed -->
*Generated from `data/status-effects.json` by `bun run docs:sync`. Do not edit.*

| id | Name | Mechanics |
|---|---|---|
| `poisoned` | Poisoned | damage 4 or 2.5% max HP per turn |
| `poisoned-ii` | Poisoned | damage 6 or 3% max HP per turn; rankOf poisoned; rankLevel 2 |
| `poisoned-iii` | Poisoned | damage 8 or 4% max HP per turn; rankOf poisoned; rankLevel 3 |
| `burning` | Burning | damage 6 or 3% max HP per turn |
| `bleeding` | Bleeding | damage 6 or 2% max HP per turn; stackable; maxStacks 5; perStackBonusPercent 100; trackStackSources |
| `acid-burn` | Acid Burn | damage 5 or 2.5% max HP per turn |
| `hexed` | Hexed | damage 4 or 1.5% max HP per turn; attack -3 (min -4%); stackable; maxStacks 4; perStackBonusPercent 100; dotCategory hex |
<!-- docs:end -->

Where each comes from:

- `poisoned` — Venomcraft, Poison Coat, Poison Bomb (Rogue); Spreading Toxic Fog/Total Plague (Plague Doctor)
- `poisoned-ii` — Poison Bomb rank 2, Poison Coat rank 2
- `poisoned-iii` — Poison Bomb rank 3, Poison Coat rank 3
- `burning` — Fireball/Fire Pillar (Mage); Fire Vial/Total Plague (Plague Doctor)
- `bleeding` — Throwing Knives/Shuriken Storm/Death Mark/Barbed Net's `netted` (Ninja); Blood Pact, on the Warlock itself — see 1.7.4 for the stacking mechanic
- `acid-burn` — Acid Spit (Slime)
- `hexed` — Hex/Bind Tongue/Withering Curse/Doom (Warlock); also lowers attack, stacks up to 4 times (section 1.3.12)

**DoT carries the deep floors — by design.** A direct hit goes through the attack-vs-defense mitigation (`mitigatedOffense`, `src/engine/damageMath.ts`), which takes a larger share of it as monster defense grows with depth (`06-level-system.md` §6.10). A DoT tick grows with the target's max HP and meets only a share of a monster's defense (below), so it holds up better than a direct hit as defense climbs. The deeper the floor, the more of a party's damage comes from the classes that keep a DoT up: the Rogue first (poison plus Venomcraft, section 1.3.3), then the Ninja (stacking bleed), the Plague Doctor (poison and burn) and the Warlock (stacking Hexed); the Viking and the Mage only now and then, and the Knight, Archer and Acolyte not at all. This is intended: the Rogue is the party's main damage source, and the other classes are not given max-HP scaling to close the gap.

**Monster defense against status damage — a monster's defense counts at a share set by its `tier` against every DoT tick (flat + `maxHpPercent`, after stacks) and against Deep Wound's `woundOnHit`: `combat.statusDamageDefensePercentByTier.normal` (10)% for a normal monster, `combat.statusDamageDefensePercentByTier.elite` (20)% for an Elite, `combat.statusDamageDefensePercentByTier.boss` (40)% for a Boss** (`Monster.tier`, `02-monster.md` §2's tier system). The damage goes through the same `mitigatedOffense` a direct hit uses, against that share of the monster's current defense, so a debuff that lowers defense (Weakened) also raises it (`statusDamageAfterDefense`, `src/engine/damageMath.ts`). It still deals at least 1 damage unless the target's effective resistance to its damage type is 100, the same floor every hit gets in `resolveSkillEffect`. Party characters and summons take status damage whole. It keeps `maxHpPercent` from outgrowing Elite and Boss HP pools, which are both larger and better armored. A status line says "(blunted by a monster's defense)" without the numbers.

**"Weak against X" vulnerability — one shared multiplier for a named DoT**: a status carrying `StatusEffectDefinition.vulnerableTo: { statusEffectId: Id; multiplier: number }` (`vulnerabilityMultiplier()` in `src/engine/damageMath.ts`) multiplies the named DoT's ticks on its bearer by `multiplier`, applied **after** the monster-defense share above. 3 statuses share this shape, all at the same `multiplier`: `burning-vulnerable`, `bleeding-vulnerable`, `acid-burn-vulnerable`. The match follows a status's `rankOf` family (`statusSatisfiesRequirement`), so it raises the higher ranks' ticks too.

**Poison Vulnerable** (`poison-vulnerable`, from the Rogue's Venom Brand) works on the Poison damage type instead: it takes `resistReductionPercent.poison` points off the target's resistance and raises all Poison damage by `damageTakenByTypePercent.poison` percent, direct hits and every DoT alike, once each (`02-monster.md`, "Race, subRace & traits").

## 1.7 Shared engine mechanics

Engine fields a skill opts into, described once here rather than under one class. Most are used across classes or by monsters; the execute bonus (1.7.3) is used by the Ninja's Death Mark and two monster skills, and the summon death burst (1.7.6) by the Ninja's Shadow Clone and the Clockmaker's automata.

### 1.7.1 Critical hits (`critChance` / `critMultiplierPercent`)

Optional fields on `SkillEffect`: `critChance?: number` (0-1, rolled independently of the accuracy roll, same pattern as an `applyStatusEffect` proc `chance`) and `critMultiplierPercent?: number` (shared default multiplier across every crit-capable skill unless a skill overrides it). Used by Archer's Aimed Shot, Piercing Arrow and Deadeye Shot (always crits), and by Ninja's stealth-break basic-attack guarantee (1.3.8.1).

**Base crit.** Every character, monster and summon also has `combat.baseCritChancePercent` (1)% to crit on each direct hit and each direct heal, added to the skill's own `critChance` and to the Archer's Focus, so every crit-capable skill rises by that amount. A crit multiplies by `combat.defaultCritMultiplierPercent` (150)% unless the effect sets its own `critMultiplierPercent`. A multi-hit skill rolls once per hit and an area skill once per target, each with its own variance. Items, damage- and heal-over-time ticks, and the `autoDamage` of artifacts and abilities never crit; neither do HP costs (Dying, event costs, the Viking's self-damage).

### 1.7.2 Summoned combatant — shared by Ninja's clone and Summoner's minions

`CombatantRef` kind `{ kind: "summon"; id: Id }`; the owner is `Summon.ownerId`. A summon has its own HP/`aggro`/turn and takes a real slot in `turnQueue`, but is displayed **nested under its owner's own portrait** (e.g. a small "🐺 Clone: 12/12 HP" badge under the Ninja's/Summoner's HP bar) rather than occupying a new party-formation slot — so the summon is a "real combatant" (has HP, can be targeted and killed, acts on its own turn) without changing the fixed party-formation UI.

- **Stats**: derived from the owner's own stats at the moment of summoning, minus whatever the owner's active statuses add or take away (`ownerSourceStat`, `src/engine/combatSummons.ts`: a buff or debuff lasting a few turns is not frozen into a minion that outlives it, the same rule for the death burst's offensive stat), via the cast profile named by `SkillEffect.summonCastId` (`data/summons.json`'s `casts`, 1 profile shared by a skill's 3 ranks — `base + (percent/100) * owner[sourceStat]` per stat, `sourceStat` normally the same-named owner stat but can cross over, e.g. a minion's `attack` sourced from the owner's `magicPower`; see 1.3.9.1 for concrete ratios) — a summon does not grow further as its owner grows mid-combat. **Exception: `speed` is not derived from the owner at all** — it's a flat, fixed trait of the archetype itself (`SummonArchetype.speed`, `data/summons.json`), the same value every time that archetype is summoned regardless of who casts it or how much the owner's own speed has grown/been buffed.
- **Acts immediately on cast**: a summon spawned mid-round isn't in that round's `turnQueue` (built before it existed). Right after `applySkillEffects` resolves the casting skill, `runCharacterTurn` (`src/engine/combatTurns.ts`) gives the freshly-spawned summon its first action right then, in the same round, whatever its `speed`; from the next round on it acts in `turnQueue` order by its own `speed`. A bonus clone spawned by the Afterimage passive does not get this action, and neither does a passive summon (the Recall Totem), which never acts.
- **AI**: each summon type gets its own small action-weight table (`"basicAttack"` vs its 1 signature skill), the same shape as a monster archetype's `actionWeights` (`data/monsters.json`) — not a copy of monster AI, just the same weighted-random-pick pattern.
- **Lifespan**: a summon vanishes after it has **taken its turn N times**, a Clone's Echo counting as one (N is the cast's `maxActions` in `data/summons.json`) — a skipped/stunned turn does **not** count toward N. It also vanishes immediately if its HP reaches 0. Either way of vanishing fires the summon's `deathBurst` if its cast profile has one (the table in 1.7.6 lists which) — see 1.7.6. If a summon is still alive and under N turns when its combat ends (the room is cleared or the party is wiped), it's silently dismissed the moment that combat is torn down (`Game.clearFinishedCombat`) — no `deathBurst`, since that's the cost of falling in battle, not of the fight simply ending. Otherwise a summon that outlives its own combat would linger indefinitely (visible as a stale HP badge under its owner) until its owner recasts the same archetype.
- **Aggro**: summons participate in the aggro-weighted targeting formula like any other combatant — a high-`aggro` summon (Ninja's clone, Summoner's Golem) draws enemy attacks more often by weight, but this is **not** a forced/absolute redirect (there is no targeting-override mechanic).
- **Heal targets**: a summon's own heal only ever lands on living characters — `resolveSummonSkillTargets` (`combatTurns.ts`) restricts any heal-effect target list to them, unconditionally, so Healer Spirit can never end up healing itself or another minion. Unlike Totem Recall's buff, this isn't opt-in per skill via `excludesSummonTargets`; it's enforced for every summon-cast heal at the engine level, so a summon heal skill needs no opt-out flag of its own.
- **Cap**: how many summons 1 owner may have active at once defaults to 1; the Summoner's Bound Legion passive (§1.5) raises it at each later rank (`maxActiveMinions`, table in §1.5), purely from reaching that level — not tied to casting anything.

### 1.7.3 Execute bonus (`executeBonus`)

Optional field on `SkillDefinition`: `executeBonus?: { hpPercentThreshold: number; bonusDamagePercent?: number; bonusDamageFlat?: number }` — if the target's current HP is below `hpPercentThreshold` (as a % of its own `maxHp`) when the skill resolves, the skill's damage gets an extra bonus (percentage-of-base and/or a flat add, per skill). Used by Ninja's Death Mark and by the monster skills Feed and Skullsplitter (`data/monster-skills.json`). It is unrelated to a Boss telegraph: that is a skill released when the boss's telegraph meter fills (`docs/technical-decisions.md` §5.1), untied to the target's HP%, while this is a conditional damage bonus keyed directly to the target's HP%.

### 1.7.4 Stackable status effects (`bleeding`)

Optional fields on `StatusEffectDefinition`: `stackable?: boolean`, `maxStacks?: number`, `perStackBonusPercent?: number` — when a stackable status is re-applied to a target that already carries it, instead of only refreshing `durationTurns` it also adds 1 stack (up to `maxStacks`), and its `perTurnEffects` damage is multiplied by `1 + (stacks - 1) × perStackBonusPercent/100` (`stacks` = current stack count, 1 on first application).

**`bleeding`'s concrete values** are in `data/status-effects.json` (`maxStacks`, `perStackBonusPercent`) — i.e. **plain linear/additive stacking**, each additional stack is worth one more full base tick (not a softened diminishing bonus). With the base tick from 1.6 (before Elite/Boss dampening and "weak against" vulnerability), the cap is exactly `maxStacks × base tick` per turn.

Stacking belongs to the **shared** `bleeding` status (Ninja, section 1.3.8) rather than a Ninja-exclusive copy, so every bleed source stacks — Ninja's skills as well as the monster skills that apply it.

`SkillEffect.scalesWithStatusStacks?: { statusEffectId: Id; percentPerStack: number }` lets a skill **read** a target's current stack count to scale its own damage — Ninja's Death Mark uses it (the Ninja table in section 1.3.8, "per existing bleeding stack"), and so does Warlock's Soul Rend for `hexed` stacks (section 1.3.12). Every other conditional mechanic (`conditionalBonus`, Viking) only checks presence/absence of a status, not a magnitude.

### 1.7.5 Offense multiplier (`offenseMultiplierPercent`)

Without this field, a skill uses the caster's `attack`/`magicPower` **at full, un-scaled value** in `mitigatedOffense` — the only other levers are `ignoreDefensePercent` (scales the *target's* defense down) and the flat `amount` (added after mitigation), neither of which makes a skill weaker (or stronger) than "100% of attack" on the base term. <!-- docs:intent -->

The optional `SkillEffect` field `offenseMultiplierPercent?: number` (absent/`100` = unscaled <!-- docs:intent -->) does: `finalDamage = amount + mitigatedOffense(offensiveStat * (offenseMultiplierPercent ?? 100) / 100, effectiveDefense)`; `case "heal"` reads the same field the same way (`amount + magicPower * (offenseMultiplierPercent ?? 100) / 100`). Archer's Volley Shot and Ninja's Throwing Knives/Shuriken Storm scale their base offense **down** — a deliberate weaker-per-hit tradeoff for Volley Shot's AoE reach and Throwing Knives/Shuriken Storm's extra-hit-chance/hit-count upside.

`offenseMultiplierPercent` appears on almost every `damage`/`heal` effect across all 15 classes, with a value that typically **also climbs rank-to-rank** rather than staying fixed (e.g. Rogue's Backstab climbs across its ranks). The per-class tables above (section 1.3) show each skill's actual percent at every rank, not a universal default — always check `data/classes.json` for the current per-rank value rather than assuming 100%. <!-- docs:intent -->

### 1.7.6 Summon death burst (`SummonCast.onDeath`) — Ninja's Shadow Clone

Shadow Clone detonates once, dealing AoE `damage` to every living enemy plus a chance to apply 1 `bleeding` stack, whenever the clone leaves combat by **dying (a hit or a DoT tick) or running out of its actions**. The clone's cast-profile stats are the same at every rank, so the burst's numbers carry Shadow Clone's whole rank progression. The Clockmaker's automata use the same field with their own timing and targeting (section 1.3.14).

Optional field on `SummonCast` (`data/summons.json`): `onDeath?: { offenseMultiplierPercent, amount, sourceStat, statusEffectId?, statusEffectChance, durationTurns? }`, where `offenseMultiplierPercent`/`amount`/`statusEffectChance` follow the same scalar-or-`[r1, r2, r3]`-tuple convention as `SummonStatFormula.percent` (1.3.9.1) — resolved against the casting skill's active rank and frozen onto the summon at spawn time as `Summon.deathBurst`, the same "derived once, doesn't regrow with the owner" rule every other summon stat follows (1.7.2's first bullet). `sourceStat` is the **owner's** stat the burst's offense scales off (`"attack"` for Shadow Clone, since the clone's own `attack` is always 0 — it deals no damage on its own turns, only through this burst) — not the summon's own stat, since most summons (Ninja's clone especially) don't carry a meaningful one.

At trigger time, the burst is applied as an ordinary `damage` effect against every living enemy (`amount + mitigatedOffense(sourceStat * offenseMultiplierPercent/100, targetDefense)`), reusing `offensiveStatOverride` (`ResolveContext`, shared with Ability auto-damage) to substitute the frozen owner-stat snapshot in place of whatever the clone's own (always-0) `attack` would otherwise contribute, then a `statusEffectChance` roll per enemy for `statusEffectId`.

**Shadow Clone's concrete `onDeath`** (`data/summons.json`):

<!-- docs:begin deathBursts -->
*Generated from `data/summons.json` by `bun run docs:sync`. Do not edit.*

| Cast | On death (R1/R2/R3) |
|---|---|
| `shadow-clone` | damage 10 / 15 / 22 + 30 / 40 / 50% owner attack; status bleeding (3 turns, 30 / 33 / 37% chance) |
| `cog-brawler` | damage 14 / 20 / 26 / 32 + 130 / 150 / 170 / 190% owner attack |
| `anvil` | damage 6 / 9 / 12 / 15 + 50 / 60 / 70 / 80% owner attack; status stunned (1 turn, 65 / 70 / 75 / 80% chance) |
| `skitterer` | damage 6 / 9 / 12 / 15 + 60 / 75 / 90 / 105% owner attack |
<!-- docs:end -->

**Triggering it reliably**: a summon can die on *any* actor's turn (an enemy's attack, another combatant's DoT tick), not just its own — `expireSummonIfDone` (the function that finalizes a done summon and fires its burst) is therefore called from more than one place in `resolveRound` (`src/engine/combat.ts`): once after the round's DoT-tick pass, and once after every combatant's turn, via a small sweep (`pruneDeadSummons`) over every summon still in `combat.combatants`. Once a summon is finalized it's removed from `combat.combatants`, so a later sweep call simply won't find it again — safe to call from multiple checkpoints without double-firing the burst.

**Deliberately excluded**: a manual dismiss (`dismissSummon` — recasting the same archetype to replace it, or eviction at the owner's minion cap) does **not** fire the burst. The detonation is meant to be the cost of the clone actually falling in battle, not a free repeatable AoE nuke from recasting Shadow Clone on demand.

## 1.8 Design notes

- Each class has exactly 1 "ultimate" skill in slot 6 — it **always hits, with no accuracy roll**, but its effectiveness (damage/heal) scales down by fear tier via a dedicated formula, replacing the usual hit/miss roll + flat damage-reduction combo used by ordinary skills (`04-fear-combat.md` section 4). Ultimates use `isUltimate: true` and a long `cooldownTurns` set per skill in `data/classes.json`, mostly the same value across classes (Summon Hellfire Imp's is shorter) — they do not use `usesPerCombat` (see the `usesPerCombat` bullet below).
- `modifyCombatStat` (attack/defense/aggro/speed buffs/debuffs) is always routed through `applyStatusEffect` — there is no effect that adjusts a combat stat instantly or permanently; every application carries a `durationTurns` on the applying `SkillEffect` (not on `StatusEffectDefinition` — see the "Default `durationTurns` convention" note in section 1.6).
- `StatusEffectDefinition` is shared by both buffs (e.g. "guard") and debuffs (e.g. "poisoned") — both expire via the `durationTurns` set by whichever effect applied them. Full table + default-duration convention: section 1.6.
- **Skills with a `chance` on 1 effect** (e.g. Fireball's burn proc) only roll for that specific effect, separate from the skill's overall accuracy roll — the main `damage` effect still always applies if the skill hits; only the secondary (proc) effect is probabilistic.
- **AoE skills** (`allEnemies`, or the "enemy" half of a two-sided skill): accuracy is rolled **separately for each target**, not once for the whole skill — one enemy dodging doesn't mean the whole group dodges.
- **Two-sided skills** (Purify, Divine Descent, Total Plague, Vigil): the effect applied depends on whether the target is an ally or an enemy, via each effect's own `appliesToRelation: "ally" | "enemy"` filter, rather than sharing one effect list — see `docs/technical-decisions.md` §4.4.
- **Cooldown** (`cooldownTurns`): every class-specific skill in slots 3-6 has a cooldown. Slots 1-2 vary by skill: Interpose, Breach, Poison Coat, Prayer, Lightning Axe, Overwatch, Smoke Bomb, Shadow Strike, Summon Goblin, Summon Spirit, Defiance and Blood Pact have one; Fireball, Lightning Bolt, Knife Throw, Heal, Frenzied Slash, Fire Vial, Healing Draught, Aimed Shot, Loaded Dice, Jeer, Lay on Hands and Hex don't. 2 formulas:
  - **Buff skills** (`isBuff: true`, the `buff` flag in each class's table): `cooldownTurns = the longest durationTurns among the skill's own applyStatusEffect effects + 1`. Some buff skills are set by hand instead: Interpose, which keeps a fixed cooldown across ranks; Guardian Angel, whose cooldown runs longer than its 1-turn status; Summon Golem, whose cooldown runs longer than its `stone-skin` buff; Totem Recall, whose buff lasts until the totem dies rather than for its `durationTurns`; and Martyr's Oath, an ultimate.
  - **Other damage/utility skills + ultimates**: assigned by hand based on power level, not a fixed formula — `data/classes.json`.
- `usesPerCombat` is not used by any character skill — every skill uses `cooldownTurns`, including ultimates. The field still exists on `SkillDefinition`/`ItemDefinition` for Items (`07-items-artifacts.md` §7).
- **Buff skills always grant a temporary speed bonus** for turn-order purposes in the round they're used (`combat.buffTurnOrderSpeedBonus` (20) speed, added only to the turn-order sort key). This applies only to the skills marked `buff` in the Flags column of each class's table that don't summon (Interpose, Rally, Poison Coat, Sanctuary, Lightning Axe, Overwatch, Smoke Bomb, Battle Ballad, Defiance, Guardian Angel, Blood Pact, Martyr's Oath) — not to the Summoner's summon skills, which carry the `buff` flag (`turnOrderSortKey`, `src/engine/combat.ts`), and not to support skills that don't carry a status (Prayer, Heal, Mass Heal for Acolyte adjust instantly, without going through `applyStatusEffect`). This is a temporary bonus only for ordering turns within the current round — it is not added to the character's base `speed` — technical design in `docs/technical-decisions.md` §4.7. A skill may also carry its own `turnOrderSpeedBonus`, added for its caster in the round it is cast whether or not it is a buff (Breach).
- Every class-specific skill (including form variants) carries a 3-rank power curve — see section 1.4 for the mechanism.
