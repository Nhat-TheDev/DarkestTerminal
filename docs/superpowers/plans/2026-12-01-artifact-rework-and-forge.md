# Artifact Rework and Forge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Use native execution unless the user chooses delegation. No commits or release publication without user authorization.

**Goal:** Replace the current 59-Artifact catalog with the 101-item design and add a persistent post-boss forge with whole-item +1 upgrades.

**Architecture:** Separate the existing Ability effect interpreter from the new Artifact rules. Interpret data-defined conditions and effects through source-aware combat events, with persisted per-room limits and per-owner turn clocks. Introduce Artifact instances before implementing the forge; keep post-boss progression in engine state so saving cannot replay rewards, camp, or forging.

**Tech Stack:** TypeScript, Bun, OpenTUI, JSON catalogs, existing Bun tests and seeded headless tools. No new runtime dependency.

**Spec:** [Consolidated AF table](../../specs/artifact-1.3.0.vi.md). For detailed processing rules, consult [Artifact design](../../specs/artifact-rework-1.3.0.md) and [Forge design](../../specs/artifact-forge-1.3.0.md). The consolidated table controls current per-item values; the detailed documents supplement it. Resolve conflicts before implementing the affected rule.

## Global Constraints

- Target base: `origin/release/version-v1.3.0` at `e356d4d2`. Implement on `feat/artifact-rework-and-forge`, created from that release commit.
- Ship exactly 101 definitions: 18 Common, 36 Rare, 33 Unique, 14 Epic; 73 static packages and 28 mechanic-only items. Do not add filler stats.
- Triggered benefits use either 1–3 uses per room or an owner-turn CD of 1–4. Explicit round gates coexist with the room cap only where the table specifies them. Continuous components remain continuous.
- An owner turn includes a scheduled turn lost to Stun/Fear. CD 3 used at turn 1 becomes ready at turn 4. No reset on a new round, another fight in the same room, reload, or re-equipping.
- Keep the global caps and source restrictions from the spec, including shields, damage modifiers, MP refunds, terminal Artifact effects, and boss bar transitions.
- Keep current Ability behavior. Never extend `AbilityEffect` automatically with every new Artifact effect.
- All tunable values and content references belong in `data/*.json`. Engine/UI branch on declared mechanics, never literal content IDs. In-game text and this implementation plan remain English.
- Preserve supported saves from `OLDEST_LOADABLE_SAVE_VERSION = "1.1.0"`; do not raise that floor. Package version is already 1.3.0, so version-only migration is insufficient for saves already bearing that version.
- Forge: success 50%, intact failure 45%, destruction 5%; pay coins by tier OR a distinct same-tier instance, consumed in all confirmed outcomes. Cursed/story targets and ingredients are excluded. Tier does not change.
- The approved inclusive exclusion count is 30. The proposed list includes 8 Cursed, 1 story item, 8 specialist items, and 13 other exclusions. A candidate needs a concrete profile and a passing reference check before it is available in Forge. The calibration section records the current count.
- Do not silently treat a generic 25% increase to every parameter as a validated 20–30% increase in whole-item value.

## Review Focus

- Duplicate names and reloads must preserve exact instance identity, grade, pending rewards, and remaining limits; tests belong to Tasks 3 and 4.
- AoE, mixed damage, full-health healing targets, DoT deaths, and boss bar transitions must not multiply triggers or fabricate kills; tests belong to Tasks 5–8.
- Existing Ability hooks must behave identically after separation, including mixed Ability/Artifact loadouts; tests belong to Tasks 2 and 6.
- Reloading at any post-boss stage must neither skip the forge nor repeat rewards/camp/charges; tests belong to Tasks 9–11.
- Stale selections, double confirmation, and interrupted writes must never spend twice, upgrade the wrong copy, or reroll a committed outcome; tests belong to Tasks 10 and 11.

## Delivery Order and File Boundaries

This is one dependent delivery with two milestones: Artifact rework (Tasks 1–8), then forge (Tasks 9–11). Task 12 verifies the combined release. Infrastructure can proceed while unresolved numeric designs are completed; the full catalog and upgrade release remain gated.

| Area | Existing files to modify | New files and responsibility |
|---|---|---|
| Catalog and types | `src/types.ts`, `src/data/artifacts.ts`, `data/artifacts.json`, `data/balance-config.json`, `src/data/balanceConfig.ts` | `src/data/artifactRules.ts`: validate rule schema and upgrade overrides |
| Ability compatibility | `src/engine/artifacts.ts`, `src/engine/combatHooks.ts`, `src/engine/party.ts`, `src/data/abilities.ts` | `src/engine/abilityEffects.ts`: preserve the legacy Ability interpreter |
| Artifact identity | `src/engine/party.ts`, `src/engine/migration.ts`, `src/engine/save.ts`, `src/engine/choiceNarration.ts`, `src/engine/events/*.ts` | `src/engine/artifactInstances.ts`: create and locate owned instances |
| Activation runtime | `src/engine/combat.ts`, `src/engine/game.ts`, `src/engine/dungeon.ts` | `src/engine/artifactRuntime.ts`: room ledger, clocks, pending benefits, event dispatch |
| Effect resolution | `src/engine/resolver.ts`, `src/engine/combatHooks.ts`, `src/engine/interception.ts`, `src/engine/survival.ts` | `src/engine/artifactEffects.ts`: evaluate conditions and apply declared operations |
| Boss continuation | `src/engine/game.ts`, `src/ui/app.ts`, `src/ui/screens/context.ts`, `src/engine/migration.ts` | `src/engine/postBoss.ts`: persisted continuation stages |
| Forge | `src/engine/game.ts`, `src/engine/save.ts`, `data/balance-config.json` | `src/engine/forge.ts`: quote, validate, and commit a single transaction |
| Presentation and tools | `src/ui/state.ts`, `src/ui/keyHints.ts`, `src/ui/screens/artifacts.ts`, `src/ui/screens/artifactDecision.ts`, `data/strings.json`, `tools/game-editor/server.ts`, `tools/game-editor/index.html`, `tools/random-play/team.ts`, `tools/random-play/checks.ts`, `tools/random-play/evidence.ts` | `src/ui/screens/forge.ts`: target, payment, preview, confirmation, result |
| Verification and docs | `test/artifact-effects.test.ts`, `test/ability-effects.test.ts`, `test/interception.test.ts`, `test/save.test.ts`, `test/oldSave.test.ts`, `test/runner.test.ts`, `test/ui.test.ts`, `tools/docs-sync/effects.ts`, `tools/docs-sync/generators/artifacts.ts`, `docs/gameplay-decisions/07-items-artifacts.md` | New tests named in each task; `tools/curve/artifacts.ts`: seeded equipment comparisons |

## Task 1: Close the Content Decisions and Define the Rule Contract

**Files:** Modify the three linked specs; create `src/data/artifactRules.ts` and `test/artifact-catalog.test.ts`; modify `src/types.ts`.

**Interfaces:** Define `ArtifactRule`, `ArtifactEvent`, `ArtifactCondition`, `ArtifactOperation`, and `ArtifactUpgradeProfile` as discriminated unions. Export `validateArtifactCatalog(definitions: readonly ArtifactDefinition[]): void`. Each rule declares a stable key, event, conditions, operations, and one activation limiter or continuous behavior. Upgrade profiles override named parameters rather than transforming all numbers.

- [x] Keep the eight specialist triggers: Warden's Key, Binding Spool, Torn Ritual Page, Worn Chalk Stub, Threshold Salt Pouch, Pallbearer's Chain, Mirrored Buckle, and Dead King's Standard. The consolidated AF table records the trigger, supported builds, and closest comparison for each.
- [ ] Specify concrete +1 values for the 71 candidates. Include all retained stats, mechanics, interactions, fixed utility, and integer boundaries in the whole-item comparison. Reject profiles lacking a supported 1.20–1.30 value ratio in their declared reference scenarios. <!-- docs:intent -->
- [x] Approve the Forge defaults: 30 exclusions inclusive of Cursed/story, one shared attempt per forge, +1 maximum, equipped living targets, and coin prices 25/35/50/75.
- [ ] Define schema cases for every table mechanism, including coupled events such as self-DoT/spread, intercept/recovery, and dodge/prepared retaliation. A rule must not require a content-ID branch to work.
- [x] Add failing validation tests for invalid limits, unknown references, missing upgrade parameters, incompatible overrides, and missing mechanics. Implement validation; run `bun test test/artifact-catalog.test.ts`.

**Done:** The schema represents the complete table, and each release-bound item/profile has a concrete design. Tasks 2–5 may begin before numerical calibration finishes; Tasks 8 and 10 cannot publish placeholder profiles.

## Task 2: Separate Ability Behavior from Artifact Rules

**Files:** Create `src/engine/abilityEffects.ts`; modify `src/engine/artifacts.ts`, `src/engine/combatHooks.ts`, `src/engine/party.ts`, `src/types.ts`; extend `test/ability-effects.test.ts`.

**Interfaces:** Give legacy Ability effects an explicit shared legacy type. The new `ArtifactDefinition` uses the Task 1 rule contract; `AbilityDefinition` retains its existing effect surface. `abilityEffects.ts` owns legacy chance/stat/refund calculations; Artifact code no longer aggregates both catalogs indiscriminately.

- [ ] Add failing regression cases for an Ability alone and the same Ability with a new Artifact: poison chance, lifesteal, reflection, kill healing, widened stats, and cooldown reduction retain their original behavior.
- [x] Move the Ability interpretation out of `equippedEntries`/`equippedEffects`; preserve existing call sites through small compatibility helpers during this task.
- [ ] Run `bun test test/ability-effects.test.ts test/artifact-effects.test.ts test/combatHooks.test.ts`; then full tests and typecheck. Remove each temporary compatibility path when its Artifact caller is migrated.

## Task 3: Give Every Owned Artifact a Persistent Identity

**Files:** Create `src/engine/artifactInstances.ts`, `test/artifact-instances.test.ts`; modify the identity files in the file map, `src/types.ts`, `src/ui/state.ts`, and Artifact detail/decision screens.

**Interfaces:** `ArtifactInstance = { instanceId: string; artifactId: Id; grade: 0 | 1 }`; `createArtifactInstance(state: GameState, artifactId: Id): ArtifactInstance`; `findEquippedArtifact(state: GameState, instanceId: string): { owner: Character; instance: ArtifactInstance } | null`. Store equipped instances in order. Pending rewards hold instances; offers and reward-display receipts do not mint extra items. No new backpack is introduced.

- [x] Add tests proving two copies of one ID have distinct instance IDs; removing/replacing one leaves the other intact, including its grade.
- [x] Migrate every equipped occurrence and both pending jackpot rewards to grade 0 using stable identities derived from run/owner/slot or reward slot. Add an Artifact schema revision and idempotent shape migration for already-versioned 1.3.0 saves.
- [x] Update acquisition, forced equips, sacrifice, merchant/hermit choices, narration snapshots, save validation, and UI selection to use exact instances. Preserve restricted sources and story flags.
- [x] Test migration twice, mid-combat saves, forced Cursed equip, two jackpots, an upgraded duplicate, and supported old saves. Run `bun test test/artifact-instances.test.ts test/save.test.ts test/oldSave.test.ts test/events.test.ts` plus full tests/typecheck.

## Task 4: Persist Room Limits and Owner-Turn Clocks

**Files:** Create `src/engine/artifactRuntime.ts`, `test/artifact-runtime.test.ts`; modify `src/types.ts`, `src/engine/game.ts`, `src/engine/combat.ts`, `src/engine/dungeon.ts`, `src/engine/migration.ts`.

**Interfaces:** `dispatchArtifactEvent(state: GameState, event: ArtifactEvent): void`; `artifactRuleAvailable(state: GameState, ownerId: Id, artifactId: Id, ruleKey: string): boolean`. Persist a room ledger keyed by floor instance, room, owner, base Artifact ID, and rule key; use an explicit team key for team-shared effects. Track `ownerTurn`, `readyAtOwnerTurn`, room uses, round gates, pending benefits, and last processed event tokens.

- [ ] Add tests for 1/2/3 uses, CD 1/2/3/4, lost turns, off-turn activation, no double activation at one clock value, and a new room starting ready.
- [ ] Test a second fight/revisit/reload/re-equip in the same room retaining limits. New drops in a room must not refresh an existing rule ledger; duplicate items on one owner share the rule.
- [ ] Define event tokens from persisted action/turn/room sequence values. Reserve simultaneous activations from one snapshot and resolve in party/equipment order; invalidated reserved targets do not retarget or refund.
- [ ] Test prepared benefits expiring correctly and a dead owner stopping benefits. Run `bun test test/artifact-runtime.test.ts`; then full tests/typecheck.

## Task 5: Add Source-Aware Combat Observations and Shields

**Files:** Create `src/engine/artifactEffects.ts`, `test/artifact-resolution.test.ts`; modify `src/engine/resolver.ts`, `src/engine/combat.ts`, `src/engine/combatHooks.ts`, `src/engine/interception.ts`, `src/types.ts`.

**Interfaces:** Extend `ResolveContext` with a source descriptor and an optional structured observation callback, preserving existing callers. Observations carry action token, source/owner, skill, target, actual HP loss/heal, normal noncritical heal, shield absorption, real MP paid, status application, and kill versus boss-bar transition. `ArtifactEvent` consumes these observations; never infer gameplay from rendered logs. Add typed shield contributions to actors.

- [ ] Test landed versus missed/immune/shield-only hits; multi-hit/AoE count once per qualifying action, while per-hit mechanics remain per-hit where explicitly declared.
- [ ] Implement shield absorption after mitigation, ordinary cap 30% base HP, and the Bloodstone-specific 50% current max-HP cap. Retain contribution sources through saves; self-payment bypasses shields.
- [ ] Test mixed-source Bleeding stacks and terminal Artifact damage: no recursive on-hit/heal/death chains; ordinary modified skills keep one normal hook pass. A boss bar break is not a kill. Mixed Bleeding now allocates actual HP lost per stack after reload, and the Ossuary Lantern tests cover mixed and entirely Artifact-origin lethal ticks.
- [ ] Run `bun test test/artifact-resolution.test.ts test/resolver.test.ts test/interception.test.ts test/status-effect-timing.test.ts` plus full tests/typecheck.

## Task 6: Implement Static Packages and Resource/Damage Rules

**Files:** Modify `src/engine/artifacts.ts`, `src/engine/artifactEffects.ts`, `src/engine/party.ts`, `src/engine/combat.ts`, `src/engine/survival.ts`, `data/balance-config.json`; create `test/artifact-resources.test.ts`.

**Interfaces:** The existing `characterStatBreakdown` and `recomputeCharacterStats` remain entry points. Resolve base formulas from class-plus-level values; expose declared damage/cost modifiers through Task 5's resolution context. Keep tunable caps in balance data.

- [ ] Test S/D formulas, zero ATK/MAG baselines, signed penalties, multi-stat packages, +6 positive permanent SPD cap, and no free HP/MP refill on equip or grade change.
- [ ] Test damage bonus +100% cap before penalties, multiplicative mitigation capped at 40%, MP cost reduction capped at 45%, and combined refund/transfer budget capped at 80% actual MP paid.
- [x] Test Whetstone reducing only the killing skill; no-CD and remaining-1 reductions with no earlier command availability do not consume the trigger. Artifact CDs are never reduced.
- [x] Test Traveler's Ration at Satiety 49/50 before drain on combat and noncombat clears; one team effect despite duplicate owners. Keep event costs unaffected.
- [ ] Run `bun test test/artifact-resources.test.ts test/ability-effects.test.ts test/survival-currency.test.ts`; then full tests/typecheck.

## Task 7: Implement Healing, Interception, Fear, DoT, and Summon Families

**Files:** Modify `src/engine/artifactEffects.ts`, `src/engine/interception.ts`, `src/engine/combat.ts`, `src/engine/resolver.ts`; create `test/artifact-signatures.test.ts`.

**Interfaces:** Implement the remaining Task 1 operations behind `dispatchArtifactEvent`; use existing targetability, status-family, interception, and summon ownership fields. Keep no content-ID conditions in engine/UI.

- [ ] Pin Half a Chalice to 35% effective normal noncritical healing; team averages include full-health targets as zero, and extra healing cannot recurse. Test both recipient exclusions.
- [ ] Pin Guardian's Ember to one eligible intercept per round, three per room; recovery is 1% base HP + 50% actual redirected HP loss only if alive, with Fear -5. Test competing interception sources, multi-hit deduplication, AoE/DoT exclusion, and fatal interception.
- [ ] Test Pendant at Fear 70/70.1, Oathkeeper's highest-aggro ties and post-damage current-HP shield, Boots faster/equal/slower cases after uses are exhausted, and Dial's baseline versus conditional cooldown.
- [ ] Test global Bleeding cap 5 and Hook's personal sixth stack; Bloodthirsty consumes one future family tick, not a stack; Ampoule uses one shared roll and spends nothing when the extra damage cannot change the kill outcome.
- [ ] Test Reliquary's six equally weighted DoTs, self-immunity, lethal ticks, 30% all-source DoT reduction, and one linked spread only on its successful self-application.
- [ ] Test Baton at N=1/2/3: direct output +25/30/35%, totem values +12.5/15/17.5%, CD 3, window T to T+1. Test faster summons, live count changes, native explosions, aura rollback, and exclusion of DoT/HoT/probabilities/Artifact procs. <!-- docs:intent -->
- [x] Run `bun test test/artifact-signatures.test.ts test/ninjaPassive.test.ts test/totemRecall.test.ts test/interception.test.ts` plus full tests/typecheck.

## Task 8: Publish the Complete Catalog and Player Descriptions

**Files:** Modify `data/artifacts.json`, `src/data/artifacts.ts`, `src/data/artifactRules.ts`, `data/strings.json`, Artifact screens, editor files, and docs-sync files from the file map; extend `test/artifact-catalog.test.ts` and `test/viewers.test.ts`.

**Interfaces:** `getArtifact(id)` continues to load base definitions. Add `getArtifactAtGrade(artifactId: Id, grade: 0 | 1): ArtifactDefinition`; grade 1 requires an approved profile rather than falling back to grade 0. Tooltip formatting displays actual stats, conditions, limits, continuous penalties, and grade.

- [x] Enter all 101 finalized grade-0 definitions. Add a table-driven fixture for every ID with one qualifying use, one rejected condition, and limiter behavior. Audit scope/purpose and nearest-mechanism overlap for each item.
- [x] Assert 18/36/33/14 tiers, 73 stat packages, 28 statless items, 8 Cursed, and the exact approved upgrade classification. Preserve Waystone's source/ending behavior through data flags.
- [ ] Update editor validation and summaries so new fields round-trip without loss. Generate public catalog docs from data; keep design documents distinguished from runtime-generated references. The editor form round-trip is now covered for all 101 definitions.
- [x] Run `bun run docs:sync`, `bun test test/artifact-catalog.test.ts test/viewers.test.ts test/gameEditor.test.ts test/noContentIds.test.ts`, full tests, and typecheck.

## Task 9: Persist the Post-Boss Sequence

**Files:** Create `src/engine/postBoss.ts`, `test/post-boss.test.ts`; modify `src/engine/game.ts`, `src/engine/migration.ts`, `src/types.ts`, `src/ui/app.ts`, `src/ui/screens/context.ts`.

**Interfaces:** Persist `postBoss` with encounter identity and stage `rewards | narrative | camp | forge | advance | complete`. Export `nextPostBossStage(state: GameState): void`; it advances only after the current stage is resolved. The forge stage uses a declared balance-config milestone interval of 5.

- [x] Test ordinary elites produce no forge; real victories at 5/10/15 do. A synthetic boss-table reward is not a qualifying victory.
- [ ] Drain pending Artifact decisions, journal/omen/memory content, and optional camp before entering the forge. Replace UI-only continuation booleans with engine-owned stages; preserve existing narrative and ending precedence.
- [x] Test save/load at every stage, camp without a kit, skipped forge, boss-room revisit, the floor-100 ending checkpoint, and terminal endings. Migration of an already-cleared legacy boss must preserve unresolved choices without granting a retroactive second reward/camp/forge.
- [x] Run `bun test test/post-boss.test.ts test/floorMilestone.test.ts test/endings.test.ts test/runner.test.ts`; then full tests/typecheck.

## Task 10: Implement Forge Quotes and Atomic Outcomes

**Files:** Create `src/engine/forge.ts`, `test/forge.test.ts`; modify `src/types.ts`, `src/engine/game.ts`, `src/engine/save.ts`, `data/balance-config.json`, `src/data/balanceConfig.ts`.

**Interfaces:** `ForgePayment = { kind: "coins" } | { kind: "artifact"; instanceId: string }`; `ForgeRequest = { targetInstanceId: string; payment: ForgePayment }`. `quoteForge(state: GameState, request: ForgeRequest): ForgeQuote | PartyActionError`; `Game.forgeArtifact(request: ForgeRequest): PartyActionError | null`; `Game.skipForge(): PartyActionError | null`. Quotes carry the exact instance/payment, stat/mechanic before-and-after values, and probabilities. Persist a transaction receipt with attempt ID, payment consumed, outcome, and result acknowledgement.

- [x] Add tests using controlled rolls 0/49/50/94/95/99: success on 0–49, intact failure on 50–94, destruction on 95–99. One integer draw; no chained percentage checks.
- [x] Validate at confirmation: current forge open, shared attempt unused, living equipped grade-0 target, approved profile, permitted ingredient, exact equal base tier, enough coins, and different instance IDs. An ordinary excluded target may still be an ingredient; an already +1 ingredient gives no extra credit.
- [x] Use a derived stream keyed by run seed and immutable forge/attempt identity. Invalid requests and previews spend nothing and draw nothing; committed results survive reload without rerolls.
- [x] Revalidate then commit a single state transition with payment, target change/destruction, attempt consumption, and receipt. Use the existing atomic save path before accepting another player action; roll back the in-memory transaction on failed persistence and retain the same attempt identity on retry.
- [x] Test stale owner/payment changes, identical-name copies, double confirm, save failure before atomic replacement, reload after commit, both payment methods, and destruction of both ingredient and target. Run `bun test test/forge.test.ts test/save.test.ts`; then full tests/typecheck.

## Task 11: Add Forge Screens and Automated Player Coverage

**Files:** Create `src/ui/screens/forge.ts`, `test/forge-ui.test.ts`; modify `src/ui/state.ts`, `src/ui/keyHints.ts`, `src/ui/app.ts`, `data/strings.json`, random-play files in the file map, `test/runner.test.ts`, `test/randomPlay.test.ts`.

**Interfaces:** Forge UI states: target, payment, preview/confirm, and result. They read quotes and call the Task 10 `Game` methods; UI never mutates coins, instances, grade, or post-boss state directly.

- [x] Render exact +1 stats/mechanics, tier, selected cost, 50/45/5 probabilities, and destruction consequences before confirmation. Ineligible items display a specific reason. Reuse footer/key-hint and paging conventions.
- [x] Test no eligible targets, no money/ingredient, cancel before confirmation, dead owner, long names, duplicate names with different grades, small lists, and reload directly into the result screen. Confirm does not resubmit while persistence is unresolved.
- [x] Teach the bot to select both payment routes, confirm/skip, acknowledge results, and proceed to the next floor. Add seeded forge screen evidence and no-stall invariants.
- [x] Run `bun test test/forge-ui.test.ts test/runner.test.ts test/keyHints.test.ts test/randomPlay.test.ts`; then full tests/typecheck.

## Task 12: Calibrate and Verify the Combined Release

**Files:** Create `tools/curve/artifacts.ts`; update `test/curveBench.test.ts`, the linked design table, generated catalog docs, and `docs/gameplay-decisions/07-items-artifacts.md` as needed.

**Interfaces:** Add a seeded comparison harness that equips exact instance/grade loadouts using the existing engine. Report base-to-upgraded whole-item reference value separately from team win rate; do not equate a team win-rate change with item value.

- [ ] Compare no-item, grade-0, and grade-1 loadouts for physical, magic, healing, tank, Bleeding/Poison, summon, and mixed teams across early/mid/late floors and short/long fights. Include survivors with missing HP/MP and restrained healing loops.
- [x] Record each candidate profile's stat/mechanic contribution, interactions, integer discontinuities, and selected reference weights. Require the declared whole-item ratio in 1.20–1.30; revise profiles that miss it. Do not unlock an item merely to meet the 71 count. <!-- docs:intent -->
- [x] Run `bun run typecheck`, `bun test`, and `bun run docs:sync --check`. Run `bun run random-play --runs 2 --max-steps 5000 --report none` and `bun run curve --check` against the release baseline; investigate intended balance shifts rather than silently weakening thresholds.
- [ ] Verify every catalog fixture is covered, all approved +1 profiles work, and no content-ID branches remain. Review the entire branch diff for Ability/save/ending regressions and check `git diff --check`.
- [ ] Confirm the final AF table describes the actual shipped values and excluded items. Publish only after the unresolved scope/profile decisions from Task 1 are closed. Implementation completion does not itself authorize a merge, release, or deployment.

## Branch Setup and Handoff

The branch has all 101 base Artifact definitions with the required 18/36/33/14 tier counts, 73 static packages, and eight Cursed items. The eight specialist builds retain their triggers, and all 30 exclusions are declared in catalog data. The Forge has per-copy payment, atomic outcomes, reloadable receipts, and a service-room completion hook. Both payments run through seeded terminal evidence. The reference harness measures 71 +1 profiles in 26,987 comparisons, and the encounter harness runs 300 seeded boss fights. All 101 items have named activation and rejection fixtures and duplicate-event/reload limiter checks. Seeded terminal benchmarks compare three payment policies at milestone pairs 5/10, 30/35 and 60/65. An additional 160 fights compare lower-tier +1 and higher-tier base pairs. Twelve follow-up runs cover four more teams and reveal attrition through the next milestone. The timed-effect harness adds 2,304 seeded regular and guard fights for three DoT duration steps and Quickcharge Rune. None of those four test values qualifies for publication. Twelve further terminal runs cover two early seeds and two floor-69 seeds across all three policies. They verify both payments at Forge floor 70. One route reached floor 75 and lost before that Forge. A controlled guard-only replay verifies skipping, coin payment and material payment at Forge floor 75, followed by advancement to floor 76. All 71 candidate grade profiles have calibrated references. Campaign-wide validation beyond the sampled checkpoints remains open. The Forge design documents record the calibrated profiles and their reference weights. <!-- docs:intent -->

The feature branch starts at the release commit recorded above. Run `bun run typecheck`, `bun test`, and `bun run docs:sync --check` to establish the baseline before changing gameplay code.
