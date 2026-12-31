# §5. How character stats work and grow

*(section 5 of `00-index.md`)*

Sections 1-4 (`01-class-skill.md`, `02-monster.md`, `03-survival-stats.md`, `04-fear-combat.md`) define the effects of `fear`/satiety, of `attack`/`defense` (via the damage formula in `docs/technical-decisions.md` §3), of `aggro` (targeting, `02-monster.md` section 2), of `speed` (the base of Initiative, which sets the turn order, `docs/technical-decisions.md` §4.7, and how hard a target is to hit), and of `accuracy` (`04-fear-combat.md` §4.4). This section covers **how HP/MP work**, and **how stats change when a character levels up**.

### HP
- HP hitting 0 (from any source — combat damage, the Dying condition's per-round DOT from `03-survival-stats.md` §3, or a status effect's `perTurnEffects`) → `Character.isAlive = false` **immediately**. True permadeath (per section 1.2 of the main design doc): no effect, skill, or item can revive a character once `isAlive = false`. The one exception fires *before* death, so permadeath still holds: a character carrying a status with `reviveHpPercent` (Guardian Angel, `data/status-effects.json`) that drops to 0 HP from a hit, a status tick or a reflected hit spends that status and comes back at that share of its max HP, before `isAlive` is ever set (`reviveIfGuarded`, `src/engine/resolver.ts`). The Dying condition's per-round damage (`src/engine/survival.ts`) doesn't check for it.
- If this happens mid-fight, the character that just died is skipped when `turnQueue` reaches its next turn (the skip handling in `docs/technical-decisions.md` §2).
- Monster hp ≤ 0 → stops counting as a valid target/turn (`isActorAlive` returns `false`); there's no separate `isAlive` field for monsters (monsters don't have narrative permadeath — they simply vanish from the fight in practice, even though the entry stays in `CombatState.combatants`).

### MP
- Not having enough MP to cover a skill's `mpCost` → that skill is **not selectable** at the action-selection step (validated by the caller/UI, the same way `usesPerCombat` is checked before the resolver is invoked — `docs/technical-decisions.md` §3); the resolver never encounters an insufficient-MP case.
- MP does **not** auto-regenerate per turn — it only increases via a skill/item with a `restoreMp` effect, partially through the rest room (`03-survival-stats.md`, "Rest room" section), or fully refills on level-up (see below).

### Growth by level
- Level is shared across the whole party (no per-character XP tracking). Source of level gain: EXP accumulated from killing monsters — see `06-level-system.md` **§6.9**, kept separate from the dungeon floor level (§6.10). Max level is capped by `maxLevel` in `data/level-growth.json` (`MAX_LEVEL`, `src/data/levelGrowth.ts`, see `06-level-system.md` §6); the full growth formula is in `06-level-system.md` §6.
- `aggro`, `speed` and `accuracy` **do not** grow with level: their base stays at `baseAggro`/`baseSpeed`/`baseAccuracy` for the whole game. `speed` and `accuracy` still take up part of a class's growth weights, so a fast or accurate class grows its other stats more slowly (`06-level-system.md` §6.8). The temporary Exhausted multiplier, gear, statuses and Cursed-artifact `curseAggroBoost` still move them (`03-survival-stats.md` §3 / `07-items-artifacts.md` §7.2), none of which is level-related.
- On every level-up: current `hp`/`mp` are reset to **full (= the new maxHp/maxMp)**. Level-up trigger: "enough EXP to level up" (`06-level-system.md` §6.9) — leveling is not tied to descending a floor.

### Religion and the temple boon
- Every class carries a fixed `religionId` (`data/classes.json`), one of the four religions in `data/religions.json`. Which class follows which is the generated table in `13-faith-and-religion.md` §13.3, not repeated here. A religion is a label, not a build: it changes no class's kit, base stats or passive.
- A temple's boon raises a character's attack, magic power, defense and speed for the rest of the floor. It is computed live in `recomputeCharacterStats` (`src/engine/party.ts`), on top of the equipment, ability and passive bonuses and before status effects, the way the Exhausted multiplier is, rather than stored as a status effect, so it ends with the floor without cleanup and shows in the stat screens as its own tag. A follower of the temple's religion gets a larger share. The religion's emphasised stat group takes its own percentage in place of the general one, not on top of it. The percentages are `temple.boon` in `data/balance-config.json`; the boon's rules are in `13-faith-and-religion.md` §13.4.
