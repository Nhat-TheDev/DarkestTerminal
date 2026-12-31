# §4. Fear feeds back into combat — yes, but capped, with ways to escape it

*(section 4 of `00-index.md`)*

**Fear does affect combat performance**, applied per the tiers in `03-survival-stats.md` section 3. The effect is **capped at tier 4**. Active tools exist to lower fear: Acolyte's skills, items, the rest room.

**Source of truth for every number below**: the `combat` section of `data/balance-config.json`: `fearTierThresholds` (where tiers 2, 3 and 4 begin), `fearAccuracyPenaltyByTier`, `fearDamagePenaltyByTier`, `fearLoseControlChance` and `ultimateMultiplierByFearTier` (each `…ByTier` list holds one value per tier, Calm first). `src/engine/actors.ts` (`getFearTier`, `getFearAccuracyPenalty`, `getFearDamagePenalty`, `rollLosesControl`) and `src/engine/combatHits.ts` (`ultimateEffectivenessMultiplier`) read them.

| Fear tier | Combat effect |
|---|---|
| Calm | No effect |
| Uneasy | Accuracy of skills targeting enemies drops (`getFearAccuracyPenalty`) |
| Panicked | Accuracy drops further, damage dealt also drops (`getFearAccuracyPenalty`/`getFearDamagePenalty`) |
| Broken | Each turn has a chance of "losing control" — skipping the turn entirely, equivalent to being stunned (`rollLosesControl`); the rest of the time it acts normally, at the same accuracy/damage penalty as Panicked |

Tier 4 (Broken) is the maximum — it does not get worse as fear climbs further.

An ability with `ignoreFearPenalty` (`11-abilities.md` §11.1.3) keeps its bearer's accuracy, damage and ultimates whole at every tier. A Broken bearer can still lose control of a turn.

### 4.1 Per-target accuracy rolls (AoE) + ultimates that always hit but scale down with fear

The table above is the **default rule for ordinary skills** (single-target or AoE), applied in 2 cases:

- **Single-target skills** (`singleEnemy`, or the "enemy" half when the player chooses an enemy for a two-sided skill like Purify): accuracy is rolled once for the whole skill, against that target's speed (§4.4).
- **AoE skills targeting enemies** (`allEnemies`, or the "enemy" half of a two-sided skill like Divine Descent): accuracy is rolled **separately for each enemy** in the target list, against that enemy's own speed — one enemy can be hit while another dodges within the same use of the skill. The "ally" half of a two-sided skill (heal/buff) does not roll accuracy at all, since only attacks on the other side roll.
- **Ultimate skills** (the skill in slot 6, `isUltimate: true`): **entirely bypass** both the accuracy roll and the damage-reduction rule from the table above — an ultimate always succeeds. Instead, its **effectiveness** — both the flat `amount` and the stat-scaled `offenseMultiplierPercent` of every `damage`/`heal` effect in the skill — is multiplied by a coefficient looked up from `ultimateEffectivenessMultiplier(fear)` (`src/engine/combatHits.ts`, `scaleEffectForUltimate`), keyed off the caster's fear tier, **before** being plugged into the normal damage/healing formula. Both terms scale together so the whole pre-mitigation power budget shrinks with fear, not just the (usually minor) flat portion — the multiplier decreases tier over tier, see `combat.ultimateMultiplierByFearTier` for the current values.

  Technical note: an ultimate is marked by its own field (`isUltimate`), distinct from `usesPerCombat` — see `docs/technical-decisions.md` §4.5.

### 4.2 Faith changes how fast fear builds

Every fear **gain** a character takes (the per-round gain, a monster hit that lands, a reflection answer that raises Fear) is multiplied by a factor that slides with the party's Faith: more than 1 with the torch out, less than 1 with it full (`faith.fearGainMultiplierAtZero`, `faith.fearGainMultiplierAtFull`, `faithFearMultiplier` in `src/engine/survival.ts`). It applies to gains only, never to relief (Calm skills, victory relief, Talk, Pray, items), and it stacks multiplicatively with a character's own fear resistance and a status's `fearResistPercent` inside `resistedFearGain`. A fight reads Faith at the start of each round. The tier effects above are unchanged: Faith only changes how quickly a character climbs through them. Faith itself, its decay and how the party feeds it are in `13-faith-and-religion.md` §13.2.

### 4.3 Fervor shares the fear gains in combat

With a living Bard of passive rank I or higher, Fervor (`01-class-skill.md` §1.3.13) absorbs part of each combat fear gain, including the round's gain and gains from a monster's attacks or skills. The split is applied after the character's own fear resistance, its statuses' `fearResistPercent` and the Faith multiplier (§4.2). Only fear that fits below the character's cap is eligible, so Fervor spends nothing on a character already at the cap. The Fervor share (`absorbedFearPercent`) is paid from the pool at the passive's `fearPerPoint`; the rest lands on the character as fear. With too little Fervor to pay the share, it pays what it can and the unpaid part lands as fear too, so at 0 the whole gain lands.

Fervor never reduces fear outright: relief (rests, Talk, items, skills that lower fear) is untouched, and fear gained outside combat (journal, reflection, events) is never paid from it. Fervor stops paying if the Bard falls. Fervor is drained by monster hits and fed by the Bard's casts, so a Bard under sustained attack stops sharing the fear.

### 4.4 The hit roll: accuracy against speed

Every class and every monster has an accuracy stat (`baseAccuracy`). The hit chance of an attack is the **gap chance** multiplied by what Fear and accuracy penalties leave, and one draw decides it (`rollHits`, `gapHitChance`, `src/engine/damageMath.ts`):

```
hit chance = gap chance × (1 − min(1, Fear penalty + status accuracy penalties))
gap        = target's current speed − attacker's accuracy
```

The roll covers skills, basic attacks, minion attacks, Overwatch shots and items thrown at an enemy (with the user's accuracy), for both sides. Current speed includes equipment, statuses and form, so slowing a target makes it easier to hit. Fear applies to characters only; status accuracy penalties apply to anyone carrying one. Ultimates, skills that always hit, thrown dice and a successful `alwaysHit` (`11-abilities.md` §11.1.1) skip the roll. Dodge is a separate roll after it.

The gap chance, from the `combat.accuracy` section of `data/balance-config.json`:

- While the gap is within `combat.accuracy.neutralBand` (3) either way, it is `combat.accuracy.baseHitPercent` (99)%.
- For a target faster than the band, it falls along a quadratic curve, slowly at first, and reaches `combat.accuracy.floorHitPercent` (90)% at a gap of `combat.accuracy.floorGap` (20).
- For a target slower than the band, it rises along a quadratic curve to a certain hit once accuracy is `combat.accuracy.certainHitGap` (8) above the target's speed.

With `t` running from 0 at the edge of the band to 1 at the limit, the chance has moved `t²` of the way from the base chance to the end value, and it stays at the end value past the limit. The floor covers the gap only: a frightened or blinded attacker can fall below it.

When an attack misses one of the action's own targets, the log line is `combat.missedFear` if the attacker's Fear lowers its accuracy and `combat.missed` otherwise. An effect with its own target population (`SkillEffect.target`) that misses logs no line, except a `randomOtherEnemy` effect, whose extra enemy is logged like a target of the action. Overwatch has its own line.

Accuracy does not grow with level or floor depth. Artifacts and statuses add to a character's accuracy (`07-items-artifacts.md`); a status that changes accuracy does nothing on a monster or a minion. A minion attacks with its owner's current accuracy, gear and statuses included, even after the owner falls. A monster's accuracy is the same at every tier.

### 4.5 Accuracy raises debuff chance

Accuracy above a threshold makes a skill's harmful status land more often (`raisedDebuffChance`, `src/engine/damageMath.ts`):

```
chance = authored chance × (1 + points above combat.accuracy.debuffThreshold × rate), at most certain
```

The threshold is `combat.accuracy.debuffThreshold` (10) and the rate `combat.accuracy.debuffPercentPerPoint` (0.8) percent per point. Accuracy at or below the threshold changes nothing.

- **Gets the bonus:** a harmful status that a skill puts on the opposing side, for characters, minions and monsters, with the attacker's accuracy (a minion's is its owner's). That covers statuses carried by a hit, Chemical Reaction chances, a die-shifted chance, an ultimate's debuffs, a clone's echo and a minion's basic attack that carries a status.
- **Does not:** buffs and statuses on the attacker's own side; statuses from items, artifacts, abilities and passives; statuses that come from being hit; anything applied outside a fight, such as by an event; and blasts that go off later, such as a bomb's detonation or a minion's death burst, which roll their authored chance.

The target's `debuffResist` reduces the raised chance.
