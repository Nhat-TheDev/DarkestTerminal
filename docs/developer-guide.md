# Developer Guide

This is the entry point for understanding **how Darkest Terminal is built** —
architecture, data files, and code layout. If you're a player looking for
installation instructions or how to play, see the [main README](../README.md)
instead; this doc is written for anyone reading or changing the code.

Runs on [Bun](https://bun.sh) + [OpenTUI](https://github.com/anomalyco/opentui).

**Related docs**: this file covers *implementation* — for *design decisions*
(why a mechanic works the way it does, exact formulas/thresholds), see
[`design-doc.md`](./design-doc.md), [`gameplay-decisions/00-index.md`](./gameplay-decisions/00-index.md)
(per-topic design docs), and [`technical-decisions.md`](./technical-decisions.md).

## 🧪 Development setup & tests

```bash
bun install
bun run start   # run the game from source

bun test        # unit tests for the engine (resolver, combat, aggro, level, floor pattern, ...) +
                 # headless smoke tests for the UI (simulated keyboard input via @opentui/core/testing)
bun run typecheck
bun run game-editor  # dev tool: sprite and backdrop editing, stat/balance rebalancing, damage/skill preview, and CRUD for monsters/artifacts/items/status effects/monster skills (tools/game-editor/)
bun run dump-save    # dev tool: web UI that writes a save at any level/floor/room (a temple included)/Faith/event, with each hero's Ability level (tools/dev-save-dump/, dev mode only)
bun run docs:sync    # rewrite the doc tables and numbers that mirror data/*.json (--check only verifies, --coverage lists unprotected numbers; bun test runs the check)
bun run random-play  # dev tool: a bot plays seeded runs through the headless UI and writes report.html (tools/random-play/); --evidence captures every screen as PNG
bun run curve        # dev tool: elite/boss fights on the engine, win rate per guard and team (tools/curve/); --check gates on the curve rules

bun run build        # compile a standalone release binary (--define __DEV__=false, so dev mode is off)
```

<!-- docs:intent-begin -->
`bun run random-play` (`--runs N --team NAME --seed-start S --max-steps M --out DIR --report html|none`)
drives the real `App` with simulated keypresses, the way `test/ui.test.ts` does, but for many
seeds. It plays `--runs` runs (5 by default) for each team in `tools/random-play/team.ts`, or for
the one `--team` names; `--max-steps` defaults to 5000. A run ends once its party leaves the floor
it started on, so it covers one guard and the screens after it, or on defeat. A quarter of the runs
start fresh; the rest start, via `applyDump`, on a guard floor ending in 1 or 5 below the ending
checkpoint, at that floor's average level. A quarter of all runs, fresh or not, also start with a
full Memory (`FULL_MEMORY_CHANCE`), written to the slot's profile: the next drop asks what to merge or
let go, and the rest stop has spares. On the full-Memory choice the bot takes a random row. At the rest
stop it merges while it can pay, and about one visit in four it also moves an Artifact or changes an
ability it can pay for (`ERRAND_CHANCE`, `tools/random-play/team.ts`). In a fight nearly every key comes from the team's policy;
outside one, close to a third come from the footer at random, so stray menus still get opened.

The policy works from what each member's roles and skills allow. A member holds one or more roles: a
healer heals from 70% HP rather than 50% and keeps the MP for its cheapest heal, a tank opens with
support skills, a striker attacks. A healer counts calling up a minion that has a healing skill as a
heal while that minion is not on the field. A character with a `shiftForm` skill plans shapes instead of attacks (`chooseShape`, `tools/random-play/team.ts`): for every shape it does not wear it rebuilds the stats under that shape (`inShape`), scores the shape's skill bar by what a healer needs or else the power of its best attack, and shifts only when that beats the worn shape's bar by `SHIFT_MARGIN`; a tank leans toward a shape that counts as a guard. The choice travels as `TurnPlan.form` (a form id), is queued as `{ formId }` by the curve bench and typed into the `pickForm` screen by the bot. The Grove team (Druid, Knight, Archer, Warlock) plays it. A single-target attack or magic buff goes
on the eligible ally whose forecast output gains most, at most once every 3 rounds per caster, and waits for an opening: the guard's defense held
down by at least 10% by debuffs, or else 6 rounds without a buff. Its MP-weighted forecast must beat the caster's alternative attack, or half of it inside an opening. A skill that
gives an ally MP goes first to the hardest hitter below 30% MP, opening or not. It heals, relieves fear from the point where
combat penalties start, then attacks, and holds the costliest skills and ultimates for the
guard unless the party is in danger. Attacks are ranked by estimated output divided by
`1 + costWeight * mpCost / maxMp` (with a minimum denominator input of one MP).
The cost weight is 2 at 70–100% MP, 4 at 30–below 70%, and 8 below 30%, so expensive
attacks need a larger payoff as reserves fall. Shape attack bars use the same ranking;
urgent healing and fear relief retain their priority. Direct damage estimates use the resolver's
unapplied hit calculation with the current targets' defense, race and statuses, without changing
combat state or drawing RNG. They include crit probability, extra hits and hit-count ranges, damage
faces, available dice, conditional bonuses and execute thresholds. Status utility is the incremental
HP-equivalent benefit of applying the effects to cloned actors, compared with their current statuses.
The forecast includes DoT/HoT ticks, armor and offense changes, accuracy penalties, dodge, shields, reflection,
revival, wounds torn open by each hit on the bearer, and actions prevented by stun, sleep or silence. It follows the resolver's rank replacement,
stack limits, refresh rules, immunity and boss duration caps. Per-hit riders use the distribution of
landed applications; a nonstacking status is not counted once for every hit. Statuses chosen by the
recipient's combat role use that recipient, and effects already present add only their extra benefit.

The forecast assumes one basic action per fighter per round; a monster's strongest currently ready
damage skill supplies a threat envelope for control and defensive effects. A full boss telegraph is
included. Sleep loses its action-prevention value when a faster opponent's forecast hit wakes it.
Finite durations bound the forecast, up to `MAX_FORECAST_TURNS` rounds ahead; fight-long effects without
a finite duration get a one-action horizon. Future cooldown choices, exact targeting, queued ally actions and full combat survival are
not simulated. Pure tags and effects without a numeric or action model add no fixed status bonus.

Bomb placement counts the snapshotted blast offense, primary/splash damage, rank and compounded
volley falloff. Mines use the probability of at least one trigger before expiry. They hold base
archetype action weights fixed, filter cooldowns and use limits, and omit phase overrides and AI
conditions. Each unstunned enemy gets one opportunity per remaining round; only a damaging action
can trigger a mine. Each mine is consumed once. Existing owned devices are
subtracted when valuing another placement, and a volley rolls its secondary statuses without counting
nonstacking burns repeatedly. Detonation skills value immediate owned bomb/mine damage and summon
bursts against their scheduled output, with remaining lifetime discounting the future credit. Other
casters' devices contribute nothing. This is a utility forecast, not a full stochastic combat rollout.
Any other support is cast once it is not already up; only an attack or magic buff is held to the forecast.

When only one enemy remains, the
policy prefers the lowest-MP attack whose minimum direct damage reliably finishes it, after urgent
healing and recovery. Miss chance, shield HP, revival statuses and remaining boss bars prevent a
false cheap finisher; multi-enemy fights retain normal attack ranking. A hero whose ability watches an
enemy stays on it, and looks for a finisher only among the others.

A carried ability weighs on the same forecast: what the cast would be made with (`castPower`), the pack's
bonus, the certain hit on a watched enemy and the strikes a basic attack adds. The policy attacks with the
basic attack to draw a full counter, or any part of one when its strongest attack costs more MP than is left.
It reads a waiting order and a web's extra damage as well. It gives a full Font to its dearest attack that beats a
basic one, holding the first of two fills while no ally is in danger, and keeps Souls for a save while an ally is low.
Between enemies alike it stays on its opponent, then on one a Thread short. A drill's Strike takes its strongest
attack, and only an ally in danger draws a heal from it. A bearer of orders takes no item while unhurt and a stronger
ally is still to act.

In guard fights the policy also calls
an offensive minion when the caster has no living summon. After checking for a reliable finisher,
a character below 30% MP conserves: outside a guard fight it
spends MP only on heals and fear relief, and otherwise reaches for a recovery item, a damage item
or the free basic attack, in that order. Mana potions wait for the guard, and a healer always keeps
the MP for its cheapest heal. Support targets exclude inert characters as well as dead ones. Both
the bot and guard bench use `shouldHoldChannel`: a channel without a healing pulse is broken when
the alternative plan can heal an eligible target below `HURT_HP_SHARE`, including with an item.
The policy keeps a channel whose pulse already heals, or when no urgent heal is available. A planned
target missing from the UI causes a back-out and replan; artifact and temple digits follow the same
filtered character order as their pickers. When no enemy can be targeted, urgent recovery still
comes first, including a healer's shape change needed to recover; otherwise the policy queues an unupgraded basic attack with no targets, so the round
can advance without spending MP or Gear on an unavailable foe. The combat UI permits this empty
basic cast, and the guard bench uses the same empty target list. It takes a rest room when anyone is hurt, frightened, low on MP or
satiety is at 50 or below, camps on a kit when hungry, and at a rest eats when hungry, otherwise prays while Faith is below half (`PRAY_FAITH_BELOW`), otherwise talks when someone is frightened and eats if not (`chooseRest`). At a temple it gives blood when the temple will take it and at least one member keeps more than `TEMPLE_KEEP_HP_FRACTION` of max HP after giving, choosing every such member (`chooseTempleDonors`), and leaves otherwise; it never chooses the boon itself, which only the random footer keys can ask (`chooseTemple`). At an exit scene it leaves without a word one time in four (`LEAVE_SILENT_CHANCE`) and picks a shown answer at random otherwise (`chooseExit`). It acknowledges `choiceNarration` with `RETURN`, after the action has already committed; this does not change the donor selection policy. All of these are in `tools/random-play/team.ts`.

Once gameplay state has not changed for a while (ignoring combat log entries), it stops following the policy, backs out of any screen that offers Esc and favours digits and
Enter over the global keys, so it does not idle in the character sheet or the log. Every run plays
at a height of 70 rows and widths 150/180/220, so the whole party and every panel is visible; each
new screen is also redrawn once at the minimum supported size, 150×45. Along the way it saves and
reloads (more often mid-combat) and occasionally resizes. It skips the combat animation, so a draw
error that only shows partway through one is left to the UI tests. It reports:

- **crash** — an exception, including one OpenTUI's key handler catches and only logs;
- **invariant** — state that must never happen (a NaN stat, HP outside 0..max, two summons with one id, an open combat after the run ended, two characters carrying one Ability, a Memory level outside 0 to 5, negative spares or Stardust, a hero carrying an Ability Memory does not hold or at another level than Memory's, Faith outside 0..100, a shown answer on the event exit scene whose requirements fail — Camp Reflection's shown answers are not checked…), see `findInvariantViolations` in `tools/random-play/checks.ts`;
- **textLeak / longDecimal** — `undefined`, `NaN`, `{{template}}` or raw ANSI on screen, and numbers with three or more decimals;
- **deadKey / hiddenKey** — a footer key that does nothing, or an unadvertised digit that changes the run;
- **missingFooter / footerTruncated / panelMissing** — layout broken at the play sizes or at 150×45;
- **softLock** — 300 keypresses without gameplay state changing, even while trying to back out and move on; new log entries alone do not count as progress.
- **stepLimit** — the run is still unfinished when its configured maximum number of steps is reached.

A digit that does nothing (re-picking the tab already shown) and text touching a panel's right
border are warnings for a human look, not failures. Each finding carries the seeds, the last 50
steps and a colour capture of the screen; `--game-seed X --bot-seed Y --team NAME` replays one run exactly.
`report.html` also holds a gallery of every screen reached, rarest first: one capture per screen kind,
event room and case (a fight's tier from its strongest monster, a fight's outcome, a reward or an empty
one) at the size it was reached at, and again at 150×45. Narration uses the saved source, source id and semantic `caseKey` before looking at a prepared fight: accept/decline, rescue success/failure, gambling win/loss/jackpot, source-scene variants and temple religions have distinct keys within the existing `ScreenKey` fields. The tool exits non-zero
when it finds a failure, and prints each kind of failure with the screens it hit and a command that
replays its first occurrence; `--report none` skips `report.html` and `failures.json`, so that list
and the exit code are the whole result. `report.html` also tabulates how each team played and the
guards it met, for a look only: balance is measured by `bun run curve`, below. Eligible pull requests
run fixed seeds per team this way (`.github/workflows/random-play.yml`).

On pull requests, Random Play and Curve check the full diff against the merge base for changes in
`src/`, `data/`, `tools/curve/`, `tools/random-play/`, `tools/dev-save-dump/` or
`.github/workflows/random-play.yml`. Screen Evidence checks only `src/` and `data/` on same-repository
pull requests. Additions, edits, deletions and moves into or out of these paths count. A failed
diff check fails the detection job. Changes confined to docs or tests skip all three checks.

Adding the `skip-random-play` label cancels the previous run and skips the simulations and screen
capture. An active Guard curve comment is marked as skipped. Removing the label checks the paths
again. Further pushes keep skipping while the label remains. Unit tests, typechecking and build checks remain enabled.
Curve captures on pushes to `main` and `release/**`, and evidence-branch cleanup when a PR closes,
are unaffected.

`bun run random-play --evidence` plays fixed scenarios instead, to capture every screen rather than
find crashes: a fresh run with its opening scenes, a rest room, every room event (each forced into an
event room with `applyDump`'s `forceEventId`, the run ending once the party leaves the room, covering its resolution and continuation), a temple, an elite
and a boss guard room, a boss guard room on a full Memory (the Memory choice, then the rest stop), and a defeat. These scenarios capture the narration passages they reach and then continue through the normal route; they do not prove every branch was visited. Directed engine and headless UI tests cover rare outcomes and scene variants. A scenario's seed and team come from its name, so adding an event
leaves every other scenario's screens as they were, and a scenario plays at
180×70 with no save round trips, resizes or hidden-key probes, so the same code captures the same
screens. It still reports failures as above. Into `--out` it writes `screens/*.png` (each screen at
180×70 and 150×45, drawn from the captured cells by `@resvg/resvg-js`, block glyphs as rectangles),
`manifest.json` (each screen's key, size, file and a hash of its cells, plus the failure count) and
a gallery `README.md` (`tools/random-play/evidence.ts`). Shared screens (`artifactDecision`,
`artifactDecisionPickCharacter`, `floorMap`, `characterInfo`, `saveMenu`) keep one representative per
footer variant across all captured sizes; different artifact names, party stats and map contents
alone do not produce extra evidence. Cursed artifacts and the forced-equip footer remain separate.
Representatives prefer no event, then a plain case, then alphabetical label, so changing data length
does not switch the selected screen. Other screens still compare main-panel and footer text at every
size, preserving distinct room, event, narration, journal and combat content. The full run log keeps
the cleared-room capture with the most text. Evidence is a selection of reached screens, not a
catalog of every artifact, character or generated map.
On a pull request,
`.github/workflows/evidence.yml` runs it on the branch and, when the base has it too, on the base
(a pull request from a fork skips it, since its token can neither push nor comment);
publishes the branch's screens as a single orphan commit on `evidence/pr-<number>`, replaced on every
push and deleted when the pull request closes; and keeps one comment on the pull request: the screen
count, the room events with no screen, the screens new, gone or changed against the base (the first
30 changed ones as images inside a collapsed-by-default “Show changed screens” section, with links
to the rest, all linked by the evidence commit so an edit never shows a cached image), and
a link to the gallery. The comment labels the head failure count and warns when the base capture
reported failures, since the comparison may be incomplete. When no base manifest is available,
it reports that there is nothing to compare against without assuming why the capture is missing.
A change that sends the bot down another path also changes the screens after
it. The curve comment and this one each start with a marker that
`.github/scripts/upsert-comment.sh` finds to edit them in place.

`bun run curve` (`--only ID,ID --tier elite|boss --teams NAME,NAME --level min|avg|max --faith N --precision P
--max-fights N --workers auto|N --baseline FILE --out DIR`) measures elite and boss fights on the engine itself, with
no UI. Each guard archetype is fought on every random-play start floor it can appear on, on its first
elite and boss floors, and the final boss on its own floor. The party starts at full HP with the
starting items and the progression equipment below, at `faith.typicalLevel` Faith (`--faith N` overrides it), at that floor's average level from `simulateLevelByDepth`
(`--level min|max` takes the floor's lowest or highest instead), and every member plays the
random-play team policy. Fights come in batches of 20 per team until the 95% Wilson interval of the
win rate is within `--precision` (0.05) on each side, or `--max-fights` (1000) is reached; a fight
still going after 300 rounds counts as lost and is counted apart. Each guard reports its win rate
with that interval and per team, the 10th, 50th and 90th percentile rounds of the fights won, the
share of party HP lost, deaths, the share of MP spent and items used, on the console and in
`curve.json` and `report.html`. Seeds are fixed, so the same data gives the same numbers;
`--baseline` takes an earlier `curve.json` and lists every guard whose win rate moved more than 5
points, which separates the effect of a data change from noise. The numbers describe that policy,
not a skilled player: it never uses Command and always holds a channel, and each fight starts fresh without attrition from earlier rooms.

`bun run curve --pairs` measures guards two at a time instead: every pair as elites on floors 5, 12 and 20, ignoring `minFloor`, with `--max-fights` (20 per team) fights for each pair and floor. It prints each guard's share of party HP lost and win rate over its pairs, and the `strength` that HP lost gives it, from 1 for the least to 10 for the most; the party earns no EXP from these fights, so a level-up cannot heal the damage away.

#### Curve equipment

Each character draws from a pool suited to their class and team before every simulated fight.
Pools hold at most six candidates. Across all teams and guard floors, cores and pools cover
every Artifact except cursed ones, those that allow escape from ambushes and those with
restricted drop sources. The first ten floors use Common Artifacts. From floor 21 each character keeps one fixed core
for the current band. From floor 61 the other two slots are both random. A character cannot draw
their core or draw the same Artifact twice. Different characters can carry separate copies.

| Floors | Core per character | Draws per character | Pool size | Ability level | Tempered copies per team |
|---|---:|---:|---:|---:|---:|
| 1–4 | 0 | 1 | 3 | 0 | 0 |
| 5–10 | 0 | 1 | 4 | 0 | 0 |
| 11–20 | 0 | 1 | 5 | 1 | 0 |
| 21–40 | 1 | 1 | 5 | 1 | 1 |
| 41–60 | 1 | 1 | 6 | 2 | 3 |
| 61–80 | 1 | 2 | 6 | 3 | 4 |
| 81–120 | 1 | 2 | 6 | 3 | 6 |

Every character carries an Ability, four different ones per team, and two parties are measured
(`CurveParty` in `tools/curve/loadouts.ts`). The first-run party carries commons at the level above:
in party order, each class takes its first `recommendedAbilityIds` common no earlier member took,
else the first free common. The veteran party carries each class's recommended Rare, and from floor
`VETERAN_UNIQUE_FROM` its recommended Epic, or its Unique where it has no Epic, or the next of these once an earlier
member took it, at the highest level, with the same Artifacts, and is measured on guards up to `VETERAN_MAX_DEPTH`; its
rows are `veteran` in `curve.json`, beside `rows`, and a table in `report.html`. A veteran party stands for a slot of many runs,
whose abilities come from Memory; `VETERAN_UNIQUE_FROM` only keeps the early floors on the Rare.

These are benchmark assumptions. The simulation spends
the tempering budget on eligible cores first, then on draws in slot and party order. It does
not simulate loot drops or Forge attempts.

To reproduce a draw, use the same team, floor and fight seed (starting at 1) with
`progression` and `drawLoadout` in `tools/curve/loadouts.ts`. Each class draws uniformly
without replacement from its own random stream. Guards on the same floor face the same
equipment for matching seeds. In `report.html`, expand an encounter to see each character's
Ability, core and pool. Each pair counts appearances at grade 0 and +1 respectively.
The same counts are in `rows[].teams[].equipment.members[].counts` in `curve.json`.
A baseline with a different equipment policy includes the effect of changing gear in its deltas.


`--workers auto` (the default) uses up to two workers for fewer than eight cases and four otherwise,
capped by the available CPUs and case count. Use `--workers 1` for a serial reference or
`--workers 4` to request four. This option also works with `--check`. In `tools/curve/`, `pool.ts`
assigns whole cases to idle workers and restores the original order before global checks.
Each `worker.ts` instance runs fights with its own save directory.

Run the same benchmark twice with different worker counts to compare results and timings.

```sh
out=$(mktemp -d)
bun tools/curve/benchmark.ts --workers 1 --out "$out/serial"
bun tools/curve/benchmark.ts --workers auto --out "$out/auto"
cmp "$out/serial/reference.json" "$out/auto/reference.json"
```

The default sample covers up to five cases including the final boss. It runs one warm-up and
three timed repeats with one batch per team. Use `--rows 0,1` or `--teams Bulwark,Oath` to narrow
the sample. Add `--full` to both commands for a single pass over every case with normal stopping
rules. Compare the elapsed milliseconds and peak memory in `run-*.json` or `full.json` separately.
The reference files contain ordered results and an action digest, plus global findings for a full
run without filters.

`bun run curve --check` runs every guard with the default options and exits non-zero when a rule in
`findCurveIssues` (`tools/curve/bench.ts`) fails. Elites require a 95% interval reaching 25%. Regular bosses use their floor target minus
15 percentage points, bounded between 2% and 25%. The target falls from 85% on floor 5 to 10%
on floor 100 and stays there until the Founder. The full checkpoint pool must average 7–13%
party wins and the Founder must stay below 5%. A boss must also cost at least as much HP as
its preceding elite within `BOSS_HP_LOST_TOLERANCE`. Intervals entirely outside the target
by more than ten percentage points trigger warnings. A veteran party whose win rate is more than `VETERAN_EDGE`
above the first-run party's on a guard, or that loses that much less HP, is a warning too (`findVeteranWarnings`),
printed and listed the same way.
A move from the base branch is reported, not failed: whether it is intended is the reviewer's call. The `curve` job of `.github/workflows/random-play.yml` runs the check
on eligible pull requests and on every push to `main` or a `release/**` branch, and keeps `curve.json`
and `report.html` as the `guard-curve` artifact for 90 days. For same-repository PRs,
`curve-base` looks up the exact base SHA's push artifact while `curve` measures the head.
If a matching push is still running, the lookup retries up to three times at 20-second intervals.
On a miss, CI checks out that base commit and measures it once if it supports Curve. The head
check stands even when the comparison is unavailable. The report job renders the results without
write access. A separate job updates the current PR comment with the check result, a
Teams table (win rate, HP lost, deaths and median rounds over every guard, base against branch, and
each team's hardest guard) with each team's members and roles below it, every guard whose win rate moved more than 5
points with its HP lost and median rounds, the hardest guards, and every guard in a collapsed table.
To compare locally, download a run's artifact (`gh run download RUN -n guard-curve`) and pass its
`curve.json` to `--baseline`. A base without `bun run curve` gets the comment without the comparison. The base runs its own team
policy and bench, so a change to either shows in the comparison as well as a balance change.
<!-- docs:intent-end -->

## ✅ Implementation overview

- **Multiple dungeon floors, with real floor descents** — each floor is generated by a runtime algorithm (see "Floor structure" below), always with 1 entrance and 1 guard room (elite/boss) at the end, no dead ends, and routes that split into lanes of different lengths and join again. While choosing a path, the Battlefield shows a map of the whole floor. Defeating the monster guarding the final room of a floor → immediately generates the next floor — there's no fixed "you win the game" state, you just play as far as you can get — `src/data/floor.ts`, `src/data/floorPatterns.ts`, `src/engine/floorGraph.ts`, `src/ui/floorMap.ts`, `src/engine/game.ts`
- **15 classes** with their own stats + a basic attack (slot 0, free) + 5 class-specific skills in slots 1-5 + a dedicated ultimate in slot 6 (the Druid fills slots 2-4 once per form instead, see Forms below) (Knight, Mage, Rogue, Acolyte, Viking, Plague Doctor, Archer, Ninja, Summoner, Jester, Paladin, Warlock, Bard, Clockmaker, Druid) — `src/data/classes.ts`
- **Party selection at game start + save/load** — a party of 4 different classes chosen from the 15 on the party select screen, which browses one class at a time (stats, passive, opening skills; a class with forms previews its default form's skills, `previewSkills`) and takes each recruit's Ability right after the pick; 5 fixed save slots — New Game picks a slot (one holding a run, a run that ended or a save that can't be loaded asks before it is overwritten, and overwriting starts the slot over), every save (`[q]`, `[s]`, and the autosave after any key that changed the run, `App.autosave`) writes to the run's slot, Continue lists the slots holding a run plus those whose run ended (a slot with a profile but no run picks up at party select for its next run), and any ending other than `victory` clears the run but keeps the slot. Each slot has its own profile (`slotN.profile.json`: ability Memory, retired characters, run count, the last ended run's play time and end time) that survives permadeath; the game over screen's `[n] New Run` starts the next run in the same slot (overwriting a slot only clears it once the new party is picked; `Esc` with nobody picked leaves party select for the slot list, or for the main menu on New Run), and the slot list shows which run a slot is on. `[m]` opens Memory, a read-only list of every ability the slot holds, from floor 1 of the first run; a one-time intro (`memoryIntroShown` in the profile) shows after the Gatekeeper and holds floor 1's journal pickup and entry ambush (`GameState.pendingEntry`) until it is read — `src/ui/screens/memory.ts`. A drop that finds Memory full waits (`memory.waitingId`): the Memory choice (merge or let go of one copy) opens as soon as no fight is on, after the reward screen and ahead of the other post-fight scenes, and holds the floor and floor 1's entry until made — `src/ui/screens/memoryFull.ts`. Playtime is stored per save in `meta.playTime`, and a wipe copies it to the profile's `lastRun` for the slot list's ended line — `src/ui/partySelect.ts`, `src/ui/saveSelect.ts`, `src/engine/save.ts`, `src/engine/profile.ts`, `src/main.ts`
- **Rest stop** — after every guard, elite or boss, the floor ends rewards → Memory choice (only if a drop found no room) → story scenes → camp → Ashen Forge → rest stop → next floor (`postBoss.stage` `rest`, `src/engine/postBoss.ts`); on the ending checkpoint floor it comes before the ending choice. Living heroes exchange Artifacts for free, Cursed ones excepted (`exchangeArtifact`, `src/engine/party.ts`), and the ability list merges, lets go of and changes abilities, a change costing Stardust (`src/ui/screens/restStop.ts`, `src/ui/screens/abilityStore.ts`). A change writes the run save before the profile and is undone if either write fails (`Game.changeAbility`). A run closed at the stop opens there again — details in [`gameplay-decisions/11-abilities.md`](./gameplay-decisions/11-abilities.md)
- **Elite pair** — a rare event room (`kind: "guardPair"`, `src/engine/events/guardPair.ts`): two different guards as elites, drawn on first entry and saved with the room, over a chest of Stardust whose size odds follow the pair's summed `strength`. Neither elite pays as a guard, and a room pays its chest once per run (`paidChests`, `src/engine/memory.ts`) — details in [`gameplay-decisions/08-events.md`](./gameplay-decisions/08-events.md) §8.25a
- **Journal** — a per-slot record of what the dungeon showed and what the party made of it (`data/journal.json`: pages of lines, each line with at least 2 directions, plus the fragments that open them and where each fragment comes from: an event resolution or a floor-milestone omen). A room clear or omen that turns up a fragment holds it as a find (`GameState.pendingJournalFind`, in place of that visit's event reflection) only when looking would open a scene: a living member who would argue one of its readings has stopped to look at something, and the party looks or moves on. A fragment that would open no scene is copied straight into the slot with no choice: a short notice shows who noticed it, its text and that it matches nothing yet, behind any find or scene still open, and `[Enter]` closes it and logs the text (`Game.journalNoticeView`/`dismissJournalNotice`; held on `Game`, not saved). Moving on writes nothing; either way the fragment isn't found again that run. Looking copies it into the slot and opens a deduction scene under the line's subject (no page title): the fragment's text shows with the first scene it opens and never again that run (a fragment in the same find that opens no scene goes to that notice), each reading offered as a living party member's line (an unmatched reading shows as a margin note with its default `speech`). A reading a scene has offered (`GameState.journalOffered`) isn't offered again that run, so a line reopens only with a reading it hasn't shown yet; a blank line that already had a scene reopens on one new reading. A new run starts with nothing offered. Every class carries a hidden personality (`personalityId`, `data/personalities.json`): what it notices, and `badWhen`, the conditions under which it speaks its bad side, a virtue pushed too far. A direction holds a `good` and a `bad` line per personality that would argue it; who speaks and in which face is fixed when the scene opens (`pendingJournal.voices`), and each bad-side line costs every other living member `journal.badFaceFearCost` fear, and the choice to write one, leave the line unwritten, or strike what was written. Fragments are picked in authoring order, never from the run's rng. A line that opens behind another scene waits in `GameState.journalQueue` for the next floor clear; a line left unwritten comes back only with a new fragment. A written reading whose own `requires` stops holding is struck. The journal lives in the slot profile (`journal`) and is written back on every change; a wipe moves the party's readings into `droppedJournal` at the death depth and keeps the fragments, and the game-over screen says which floor it lies on. A later run in the slot that arrives at that floor reads it before the entry room's ambush check (`startJournalPickup`, from `advanceToNextFloor`, `enterDungeon` and the floor-1 constructor path; never on the founder floor): their readings on lines this party left blank are offered a page at a time, each line read differently is offered as keep ours / take theirs / leave both, which writes a `split` line that counts for no condition until its next scene picks one, and a reading whose own gate fails for this party is shown but can't be taken; past `journal.maxMergeScreensPerFind` the rest merges silently. When the bundle holds several hands the newest wins each line. A run that dies without reaching it moves it up `journal.driftFloorsPerMissedRun`, never above `journal.driftMinDepth`, and adds its own readings as another hand. Echoes (`echoes` in `data/journal.json`) show only while the journal holds the reading they name: an event visit shows the first eligible one under its own text, once per run (`Room.journalEchoId`, picked in `Game.move`); an ending shows up to `journal.maxEndingEchoes`, one-sided lines first and at most one mirrored line, on a Last page the game-over screen opens with `[Enter]`. The loader rejects a line with echoes on some but not all of its readings, and a page where every line is one-sided. Every echo seen is kept and shown under its reading in the viewer as a `Since:` line. `[j]` opens a read-only viewer once the slot holds a written line; a line goes onto its page only once a reading is written there (or it is split), with the fragments that name it — `src/data/journal.ts`, `src/engine/journal.ts`, `src/ui/screens/journal.ts`
- **33 regular monster types** (`COMBAT_ROOM_ARCHETYPES`) + **10 guard-room archetypes** (`GUARD_ROOM_ARCHETYPES`, one of which can also spawn as a regular monster) guarding the boss room of every floor, with 1 of the 10 picked at random each time, plus 1 scripted final boss (`FINAL_BOSS_ARCHETYPE`) excluded from that random pool — `src/data/monsters.ts`
- **2-phase combat** (command all 4 characters → execute in speed order, monsters decide on the spot), weighted-random targeting mixed per `aiPattern` from aggro, low HP, fear and damage taken (`src/engine/monsterAI.ts`, `02-monster.md`), retarget/cancel rule when a target dies before its turn — `src/engine/combatTurns.ts`
- **One Elite/Boss kit per guard-room archetype** (all 10, plus the final boss, What's Left of Him, `the-founder`): data-declared skills with their own cooldowns, conditions, target rules and phases, plus a boss-only telegraph released by a meter; the elite tier runs a reduced subset of the boss kit. Built on a rules-aware monster AI and a few generic mechanics (summoning, riposte, a breakable shell, untargetable monsters) — `data/monster-skills.json`, `data/monsters.json`, `src/engine/monsterAI.ts`
- **`SkillEffect` resolver** shared across skills/status-effects/items, buffs/debuffs via `modifyCombatStat`, DoT ticks at the end of every round — `src/engine/resolver.ts`
- **Faith, religions and temples** — `GameState.faith` (0-100, party-wide) starts full, decays on the first entry into each room (the entry room of floor 1 excepted) and lowers every fear gain the higher it stands. It is drawn as a torch between the party and the enemy in every room and shown, rounded down, in the header beside Coins and Satiety. Every class carries a fixed `religionId` (`data/religions.json`: four religions, each with a boon shape). Most floors open on a temple, the floor's entry room, where the party gives blood to raise Faith or pays Faith for a boon that lasts the floor. Pray and Talk at a rest room also raise it, and reflection answers can move it — `src/engine/survival.ts`, `src/engine/temple.ts`, `src/engine/party.ts` (the boon's stats), `src/data/religions.ts`, `src/ui/screens/temple.ts`, details in [`gameplay-decisions/13-faith-and-religion.md`](./gameplay-decisions/13-faith-and-religion.md)
- **Fear + Satiety survival stats**, HP=0 → true permadeath, fear affects combat back through 4 tiers — `src/engine/survival.ts`, `src/engine/actors.ts`. Satiety is party-wide, draining once per room resolved (amount depends on room type); low satiety escalates through **Exhausted** (stats reduced) and **Dying** (a recurring HP tick on top of Exhausted). The rest room offers Eat and drink, Talk (which also raises Faith for each religion with two or more living members) and Pray; one of the three can be taken per room, then Leave clears it (Trade is also offered when the Merchant's Runner is there and stays open after resting — `src/ui/screens/room.ts`), and **Camp** — a post-victory option paid for with an Exploration Kit item — restores satiety outside the rest room. Details in [`gameplay-decisions/03-survival-stats.md`](./gameplay-decisions/03-survival-stats.md)
- **Level 1-100 system**: `attack`/`defense`/`maxHp`/`maxMp` grow through tapered tiers via `growthBonus()`, shared between characters (by `level`) and monsters (by `floorDepth`). Characters additionally apply their own class-specific `growthWeights` so the 12 classes don't converge to look the same at high levels. Character level (shared across the party, capped at 100, gained through EXP from killing monsters) is completely separate from dungeon floor level (`Floor.depth`, uncapped) — details in [`gameplay-decisions/06-level-system.md`](./gameplay-decisions/06-level-system.md)
- **Consumable items + permanent, one-shot-decision Artifacts** — items dropped by monsters, usable only in combat (view-only outside it; `combatUsable: false` keeps one out of combat too, e.g. the Camp kit); artifacts are equipped on one specific character (max 3 per character) the instant they're picked up — the player decides equip-or-discard right then, and a worn one leaves the party only by 3 narrow exceptions, though the rest stop moves it between heroes — effects only counting for whoever has it equipped — `src/data/items.ts`, `src/data/artifacts.ts`, `src/engine/artifacts.ts`, `src/engine/party.ts`, details in [`gameplay-decisions/07-items-artifacts.md`](./gameplay-decisions/07-items-artifacts.md)
- **Cursed Coins** — a party-wide currency dropped by every monster kill (amount by monster power tier), spent in the Merchant (coin prices + a paid Refresh), the Wandering Gambling Den (a 4-round escalating coin gamble), the Wandering Hermit's Exchange Fortune service, and the Merchant's Runner's shop (selling items back to him is a small coin source) — `src/data/currency.ts`, `src/engine/events/`, details in [`gameplay-decisions/09-currency.md`](./gameplay-decisions/09-currency.md)
- **Merchant's Runner** — a 50% chance on entering a Rest room: a notice screen, then a fourth **Trade** option that sits beside the rest action: trading leaves the rest open, and resting leaves Trade open until the party leaves. He runs a coin shop of consumables (5 rotating offers, singly or as lots of 3, refreshable, with tier odds that climb with floor depth), buys consumables and trophies back at a fifth of the single price, and takes a number of one effect-less monster trophy kind for a buff that waits for the floor's elite/boss fight — `src/engine/events/runner.ts`, `src/engine/events/barter.ts`, `src/data/shopStock.ts`, `src/ui/screens/runner.ts`, details in [`gameplay-decisions/03-survival-stats.md`](./gameplay-decisions/03-survival-stats.md) (flow, shop odds, barter), [`09-currency.md`](./gameplay-decisions/09-currency.md) and [`07-items-artifacts.md`](./gameplay-decisions/07-items-artifacts.md) (tiers, trophies)
- **Event room** — a random event room rolling 1 of several event types when entered, split into 2 rarity tiers. Every event room ends on an exit scene (`eventExit`): a reflection whose answers carry visible effects, with `[Enter] Leave without a word`, or plain `[Enter] Leave` when the event has no reflection — `src/data/events.ts`, `src/engine/reflection.ts`, `src/ui/effectLine.ts`, details in [`gameplay-decisions/08-events.md`](./gameplay-decisions/08-events.md)
- **The Gatekeeper** — every new run opens at the cave mouth with the one `kind: "scripted"` event, before floor 1's entry room (whose ambush waits for `Game.enterDungeon`, then for the Memory intro until the slot has read it and for any full-Memory choice). Paying `gatekeeper.tollCoins` (50) coins blesses the next `gatekeeper.blessingRooms` (5) rooms the party enters, rest rooms not counted: a fight in one opens with the `gatekeeper.blessingStatusId` status on every living member, and the guard room ends the blessing. Refusing costs nothing. The party then takes the map and moves in — `src/engine/events/gatekeeper.ts`, `src/ui/screens/gatekeeper.ts`, details in [`gameplay-decisions/08-events.md`](./gameplay-decisions/08-events.md) §8.7
- **Camp Reflection + lore exposure** — each resolved event that counts as lore (not `noLoreExposure`, not the scripted one; `LORE_EXPOSURE_EVENT_IDS`) raises `GameState.loreExposureCount`. Entering an uncleared rest room once the count reaches a tier above the highest one answered (`survival.campReflectionTier1Threshold` up to `survival.campReflectionTier4Threshold`) opens a reflection (`campReflection`) whose answers carry visible effects, a fourth one showing for a religion in the party; the choices are kept in `campReflectionChoices` — `src/data/loreExposure.ts`, `src/engine/dungeon.ts`, `src/ui/screens/campReflection.ts`
- **Floor-milestone omens** — winning the guard room on a floor that is a multiple of the `interval` in `data/floor-milestones.json` shows one omen line (`floorMilestone`), never repeated in a run and due by its `maxFloor`; an omen can also grant a journal fragment — `src/data/floorMilestones.ts` (`pickFloorMilestoneOmen`), `Game.clearFinishedCombat`, `src/ui/screens/floorMilestone.ts`
- **Endings** — clearing floor `endings.checkpointFloorDepth` (100) opens the ending checkpoint (`endingCheckpoint`). `endingCheckpointMode` picks its options: Leave alone when the run's event history triggers it (ambushed, or escaped with an `escapesLeaveAmbush` artifact equipped), Stay or Let go otherwise, plus Continue once Camp Reflection has reached tier 4. Stay retires a living character into the slot profile. Continue carries on to floor `endings.founderFloorDepth` (120), where the founder dialogue leads into the final boss fight — `src/data/endings.ts`, `Game.pickEndingChoice`, `src/ui/screens/ending.ts`, `src/ui/screens/founderDialogue.ts`
- **Dev mode** — `DEV_MODE` (`src/engine/devMode.ts`) is true everywhere except the release binary, where `bun run build` bakes `__DEV__=false` in at compile time. `writeDevDumpSave` (used by `bun run dump-save`) marks a save `devDump: true`, and `isDevDumpAllowed` (`src/engine/save.ts`) refuses to load such a save outside dev mode, even when its file is copied into a release install
- **Title (splash) screen** before entering the game — built with a hand-written block font (`src/ui/bigText.ts`, `test/bigText.test.ts`) — `src/ui/mainMenu.ts`, `src/main.ts`

## ✂️ Cut from scope (compared to the full design doc)

Not yet implemented: **FOV/pathfinding/diff-based rendering**. See the "Future direction" section in [`design-doc.md`](./design-doc.md).

## 📦 Design data (JSON)

All numeric/content data for characters, monsters, effects, items,
artifacts, events, pixel-art sprites, and UI text lives in `data/*.json`
(not TypeScript) — tweaking numbers or adding new content doesn't require
touching code, just editing the JSON to match the right shape. The modules
in `src/data/`/`src/ui/sprites.ts` are just a thin loading + light-validation
layer that re-exposes an API (`getClass`, `getSkill`, `getArchetype`,
`getItem`, `getArtifact`, `getEvent`, `spriteForClass`, `t`, ...) — the rest
of the code doesn't need to know the data comes from JSON.

| File | Contents | Loader |
|---|---|---|
| `data/classes.json` | 15 classes (Knight/Mage/Rogue/Acolyte/Viking/Plague Doctor/Archer/Ninja/Summoner/Jester/Paladin/Warlock/Bard/Clockmaker/Druid): stats + the 7 skill slots per class (a class with forms has one skill per slot per form) + the passive, and `recommendedAbilityIds` (the abilities party select marks with `*`) | `src/data/classes.ts` |
| `data/monsters.json` | 43 monster archetypes (32 trash + 1 triple-role + 9 guard-only + 1 final boss): base stats + AI pattern + `roles` + each guard's `strength` as one of an elite pair | `src/data/monsters.ts` |
| `data/monster-skills.json` | Elite/Boss skill kits (strike/cleave/execute/debuff × 10 guard-room archetypes) + regular-monster skills (per-archetype, e.g. Acid Spit, Web Spit, Blood Drain) | `src/data/monsters.ts` |
| `data/status-effects.json` | Buffs/debuffs (`guard`, `taunt`, `rallied`, `poison-coated`, `poisoned`, `burning`, `stunned`, `weakened`, ...) | `src/data/statusEffects.ts` |
| `data/forms.json` | Forms a class shifts between (the Druid's own shape, Bear, Lynx and Feral; the Clockmaker on foot and in Brass Shell). Every form declares every field | `src/data/forms.ts` |
| `data/items.json` | Items: the general pool (consumables, incl. the combat-unusable Exploration Kit) and effect-less monster trophies, each with a `tier` that sets its drop weight | `src/data/items.ts` |
| `data/floor-milestones.json` | The floor-milestone omen lines (one per milestone floor, banded by `maxFloor`): `id`, `maxFloor`, `text`, plus the milestone `interval` | `src/data/floorMilestones.ts` |
| `data/personalities.json` | The 12 hidden personalities: `id`, `lens` (a writing note), `badWhen` (conditions on the character's own fear or an ally's, HP, an ally's HP, a death in the party, the party's coins and satiety, depth, artifacts worn) | `src/data/personalities.ts` |
| `data/journal.json` | Journal pages (lines with a `subject`, optional `requires`/`minDepth`, and at least 2 directions: `label`, `speech`, optional `personalities` with a `good` and `bad` line each, optional `requires`) and fragments (`text`, `lineIds`, `sources`, optional `remark`) | `src/data/journal.ts` |
| `data/barter.json` | What each trophy costs and buys when bartered to the Merchant's Runner: item, number needed, and buff effects | `src/data/barter.ts` |
| `data/artifacts.json` | Equippable artifacts (multiple rarity tiers, multiple effect types, incl. Cursed ones) | `src/data/artifacts.ts` |
| `data/events.json` | Events for the event room (2 rarity tiers), each with its reflection: prompts and answers with their stance, conditions, outcomes and effects | `src/data/events.ts` |
| `data/camp-reflections.json` | The four Camp Reflection tiers: prompt and answer strings (by `data/strings.json` key) with each answer's conditions, outcomes and effects | `src/data/loreExposure.ts` |
| `data/religions.json` | The four religions: `id`, `name`, `templeDescription`, a `style` (abbreviation and color) and the `boon` shape (`emphasis`, `recoversHpMp`). Each class names its religion in `religionId` in `data/classes.json` | `src/data/religions.ts` |
| `data/room-names.json` | Room-name pools per room type (combat, rest, boss, event); each name links to the backdrop scene drawn behind its Battlefield | `src/data/roomNames.ts` |
| `data/backdrops.json` | Battlefield backdrops: the global render settings, the wall/floor `bases`, the `props`, and one `scenes` entry per room name (a base plus placed props) | `src/data/backdrops.ts` |
| `data/level-growth.json` | Stat growth tiers by level/depth + elite/boss coefficients + `expTiers` + `maxLevel` | `src/data/levelGrowth.ts` |
| `data/balance-config.json` | Shared balancing constants (drop rates, weights, thresholds, Cursed Coin amounts, Faith, temples, the rest room, reflection effect sizes...) | `src/data/balanceConfig.ts` |
| `data/sprites.json` | Pixel art (character grid and palette) for each class, player summon (`summons`), form (`forms`), and monster role (normal→`monsters`, elite→`elites`, boss→`bosses`; guard-only ships elite+boss only, final boss ships boss only) | `src/ui/sprites.ts` |
| `data/strings.json` | All text displayed in the UI. `{{name}}` inserts a value; `{{name\|one\|many}}` writes `one` when that value is 1 and `many` otherwise, so a count reads "1 turn" / "2 turns" | `src/data/strings.ts` |
| `data/abilities.json` | Abilities: the base effects, plus one `levels` entry per level (1-5) naming the numbers that level changes and, at +3 and +5, any effect it `adds`; level n is entries 1 to n applied over the base (`getAbilityAtLevel`) | `src/data/abilities.ts` |
| `data/growth-weights.json` | Per-class `growthWeights` multipliers layered on top of the shared level-growth curve, plus the share of the total that `speed` and `accuracy` take without growing; the same for monsters, by type | `src/data/growthWeights.ts` |
| `data/monster-races.json` | Race/subRace resist/weak profiles referenced by monster archetypes | `src/data/monsterRaces.ts` |
| `data/monster-traits.json` | Trait-level resist/weak modifiers composed into a monster's resolved race profile | `src/data/monsterRaces.ts` |
| `data/summons.json` | Summon archetypes (stats, `speed`, passive behavior) and casts (a skill's per-rank stats, lifetime, death burst) spawned by summon skills | `src/data/summons.ts` |

**Passive ranks.** A passive has exactly ranks 0 to 3, unlocked at level 1 and then at rising levels (`validateClass`). Rank 0 is a real rank: `passiveRankDef` returns its row, and `getUnlockedPassiveRank` returns null only when no row is open. A rank 0 row with no fields means the class gets nothing yet. A field declared on the passive itself applies only where a rank row turns it on; `partyResource` overrides on a rank row replace those values at that rank (`passivePartyResource`).

**Class passives — 2 shapes, no hardcoded ids in engine code.** A passive's mechanic always reads its magnitude off `PassiveRankDefinition`/`PassiveSkillDefinition` fields in `data/classes.json` (see `src/types/characters.ts`) — never a number typed into TypeScript. Every passive mechanic reads the character's own unlocked rank (`ownPassiveRank`, `src/data/classes.ts`) or passive and acts on the field it declares (`dodgePercent`, `focusMax`, `requiresTargetStatusId`, `debuffPool`...), never on the class id, so any class that declares the field gets the mechanic.

**No content id in engine or UI code.** Code never compares against, or looks up, a specific record's id: it reads a field that record declares. The record that plays a fixed role carries a flag for it: the Camp kit (`campKit`, `data/items.json`), the final boss (`finalBoss`, `data/monsters.json`), the artifact that escapes the Leave ambush (`escapesLeaveAmbush`, `data/artifacts.json`), the retired-character event (`retiredCharacterEvent`), the event that never counts as lore (`noLoreExposure`) and the opening scene (the one `kind: "scripted"` event). Event rooms dispatch on `kind`, and an event's text escalation names its counter and thresholds in `escalation`. A unit's chip label and color is its `style`. `test/noContentIds.test.ts` fails when code in `src/` names an id from `data/*.json`, as a quoted literal in any quote style or as an unquoted object key; comments never count. A word a type union in `src/types/` also declares as a mechanic name (`heal`, `fire`) passes as that mechanic, but still fails where only an id fits: compared to an `id`, passed to a `get*` lookup or `includes`/`has`, or used as an index. Only `src/engine/migration.ts` is exempt, since a version remap must name the historical ids it rewrites. Beyond that, a passive is one of 2 shapes:
- **Pure stat math** (Knight, Rogue's bonus%, Archer, Ninja's dodge/clone/echo figures, Summoner): no status effect involved at all — the hook/helper in `src/engine/combatHits.ts`/`combatSummons.ts`/`combatHooks.ts` just reads the rank's numeric field(s) and computes directly.
- **Applies a status effect**: the status id(s) a passive can apply must also come from JSON, never a literal string in engine code. 2 valid ways to do this, picked by whether the ranks genuinely need a distinct status identity: a JSON array/pool of ids picked from at runtime (Plague Doctor's `debuffPool`), a JSON field naming a different status id per rank, whose own magnitude is the whole effect (the Rogue's `exposureStatusEffectId` and `swiftVenom.statusEffectId`, Mage's `onHitStatusEffectId` — "shredded-0"/"shredded"/"-ii"/"-iii", Viking's `thresholdStatusEffectId` — "bloodrage-0"/"bloodrage"/"-ii"/"-iii", same shape Rogue's own Poison Bomb skill uses for "poisoned"/"-ii"/"-iii"), or, when 3 near-duplicate statuses would be pure duplication, 1 status id whose `data/classes.json`-declared rank magnitude overrides the status's own placeholder value at apply time (Totem Recall's `totems-strength` — see `docs/gameplay-decisions/01-class-skill.md` §1.3.9.2's `minPercent`-override note). A passive never repeats a number its status already carries. A passive that needs to check the *target's* status (not apply one) reads a JSON `requiresTargetStatusId` the same way (Rogue) — matched via `statusSatisfiesRequirement`, which already understands a status's own `rankOf` family link, so no hardcoded array of that family's ids belongs in engine code either.

**Status fields that bend a fight (Knight, Viking).** Each is a field a status (or, for Watchful, a passive rank) can declare in `data/*.json`, read by the engine; none names an id in code.
- `interceptsForSource` (Interpose's `interposed`): a monster's single-target damaging attack aimed at the bearer goes to the status's source (the Knight) while the source is alive and not stunned. `interceptTarget` (`src/engine/interception.ts`) runs after the monster has picked a target and before the hit and dodge rolls, so the Knight is rolled against as if chosen. Area attacks and skills with no damage effect are never redirected.
- `interceptWeakestChancePercent` (Watchful, a passive rank field): the same redirect, rolled per rank, for a hit aimed at the weakest ally (`weakestAlly`, `src/engine/protection.ts`: lowest HP percentage, then lowest current HP, then drawn). Several passive protectors try in current-speed order. Each fires at most once per round (`CombatState.watchfulRound`), never for its own bearer, and yields to an `interposed` redirect.
- `substitutionSelfPercent` / `substitutionAllyPercent` (Shadow Substitution, passive rank fields): a passive protector in the same order, using its owner's speed, that puts one of the owner's clones in the way of a single-target hit on the owner or an ally. A clone is never offered to artifact guards.
- **Redirect order.** A hit is redirected at most once: an `interposed` status first, then the passive protectors (Watchful, Shadow Substitution) in current-speed order, then artifact guards. An artifact guard cannot take a hit a clone has already taken, and it can only confirm a guardian that is already assigned. Redirecting is separate from damage sharing, which moves part of a mitigated hit afterwards.
- `restoresAfterAttack` (Grace) and `burstsOnSourceHit` (Sacred Flame): see **Protection passives** below.
- `onLandedHitSourceStatus`: when the bearer's own action lands a damaging hit, the status's source gains the named status (`applyLandedHitFollowUps`, `src/engine/combatHits.ts`). A miss, a stun, a heal or a buff gives nothing. The engine supports it, but no status in `data/status-effects.json` declares it yet.
- `rankOf` / `rankLevel`: statuses sharing a `rankOf` are levels of one family (the base is level 1), and a target carries one of them at a time. A higher level replaces a lower one, undoing its stat deltas; a lower level landing on a higher one adds `combat.lowerRankStatusExtendTurns` to it, capped at the higher one's own applied duration (`ActiveStatusEffect.durationTurns`, falling back to `combat.lowerRankStatusExtendDefaultCapTurns`), and logs a refresh once it is at the cap. Levels already sitting side by side, as an older save can hold, collapse to the highest the next time one lands (`applyStatusEffectToActor`, `src/engine/statuses.ts`). `levelsStack: true` on a family's base status turns the rule off for that family, so its levels stack (the barter regeneration tiers). A skill's `applyStatusEffect` may carry `rankWeights` (Spreading Toxic Fog): once it lands, `applySkillEffects` (`src/engine/combatCast.ts`, `rollStatusLevel`) picks the family level per target by those weights, an effect with its own `target` included. `assertRankWeights` (`src/data/statusEffects.ts`) refuses, for class, monster and summon skills alike, a weight on a level the family lacks or weights that are all 0; an item effect may not carry `rankWeights`, since items do not roll it.
- `damageTakenPercent` (Breach's `breached`): every direct hit on the bearer deals this percent more, whether it comes from a skill, a summon, an item, an artifact/ability's `autoDamage` or a reflect (`damageTakenMultiplier`, `src/engine/damageMath.ts`). Status ticks are not raised.
- `resistsOutsiders` (Dark Knight's `duel`): direct damage from an attacker who does not carry `statusEffectId` is cut by `percent`, while someone alive in the party carries it (`outsiderMultiplier`, `src/engine/damageMath.ts`). An artifact's own attack is cut like any other hit; status ticks are not.
- `resistReductionPercent` and `damageTakenByTypePercent` (Poison Vulnerable): the first lowers the bearer's resistance to the named damage types, the second raises damage of those types. Both are read by `raceMultiplierFor` (`src/engine/damageMath.ts`), so direct hits and ticks share them; the limits are `combat.resistance` in `data/balance-config.json`.
- `healingReceivedReductionPercent` (Systemic Collapse): the share of every heal, heal-over-time tick, lifesteal and heal-on-hit the bearer loses (`healingReceivedMultiplier`, `src/engine/damageMath.ts`). Revival, a boss's new HP bar and the Clockmaker's Emergency Repair ignore it.
- Debuffs from Experimental Formula and vial reactions count as inflicted by the cast, so artifacts that watch applied debuffs see them.
- `woundOnHit` (Viking's `deep-wound`): each direct hit the bearer survives deals `amount` + a percent of its max HP more, of `damageType`, on its own log line (`openWounds`, `src/engine/statuses.ts`). The percent climbs from `minMaxHpPercent` at full HP to `maxMaxHpPercent` at `fullAtHpPercent` HP or below. An ability's `output` on the action that opened the wound raises it as it raises a DoT tick. Crits and `damageTakenPercent` do not touch it; a monster's defense blunts it at its tier's share (`combat.statusDamageDefensePercentByTier`, `statusDamageAfterDefense`) as it does a DoT tick, less the triggering hit's own `ignoreDefensePercent` (the Viking's `storm-empowered` bonus included), resistance and weakness for `damageType` apply, it never drops below 1 unless effective resistance is 100, an intact shell blocks it like a tick, and a target at 100 resistance to `damageType` never takes the status. A killing hit, a status tick, an `autoDamage` or a reflect opens nothing.
- `buffsAttackerOnHit` (Breach's `breached`): each party member's skill cast that lands a damaging hit on the bearer rolls `chance` once, however many damage effects it carries, to give that attacker the named status. Items, summons and artifacts/abilities never roll it, and the one who applied it never gains it (`applyAttackerBuffsOnHit`, `src/engine/combatHits.ts`).
- `counterAttack.target` (Engage's `engaged`): `"attacker"` makes the counter strike only the monster that landed the blow; absent or `"allEnemies"` strikes every targetable enemy.
- `removeOnDirectHit`: a direct hit removes the status at once, even one a shield absorbed whole (the `damage` case of `resolveSkillEffect`, `src/engine/resolver.ts`). A status tick, an `autoDamage` with no `offenseMultiplierPercent` (it takes HP without going through `resolveSkillEffect`) or a hit that deals nothing does not remove it; an `autoDamage` with `offenseMultiplierPercent` resolves as a normal hit and does.
- `outlastsChannelBreak`: breaking a channel (`breakChannel`, `src/engine/combatTurns.ts`) skips this status when it takes the channeled skill's other statuses off the party; it ends by its own duration. A status without the flag, the channel's own and an `endsWithChannel` one still come off.
- `selfHarmOnAct` (`{ chance, amount, maxHpPercent }`): each time the bearer, a party character or a monster, takes an action (for a character: an attack, a buff or the basic attack; an item and a channel pulse do not count) it rolls the highest `chance` among its statuses, only when it carries one. On success the action is lost like one lost to fear (`runCharacterTurn`, `src/engine/combatTurns.ts`): no MP, cooldown or use is spent, no effect lands and no party resource is gained. The bearer takes `amount` plus `maxHpPercent` of its max HP as an over-time-style hit on itself, with no defense and no crit, and can die of it. A monster rolls at the start of its own turn after the stun check (`takeMonsterTurn`, `src/engine/monsterAI.ts`): it neither acts nor releases a telegraph, though a boss's meter still fills as on any lost turn. Without stat effects the status counts as `special`: it ticks after the bearer's own turn, never on the turn that applied it, so one applied after the bearer has acted lasts into its next action.
- `ActiveStatusEffect.potencyPercent`: the percent a status was scaled by when it was applied (absent means unscaled). The stat deltas it applied and a heal-over-time's amount follow it; `ResolveContext.potencyPercent` carries the scale into `applyStatusEffectToActor`.
- `ActiveStatusEffect.healingGivenPercent`: the caster's healing bonus, frozen when a status is put on another; the status's heals are raised by it (absent means none).
- `detonation` (`{ amount, offenseMultiplierPercent, splashPercent, damageType?, isMagic?, statusEffectId?, statusChance?, statusDurationTurns? }`): a bomb. When the status runs out (`resolver.ts`), its bearer falls (the death sweep in `combatCast.ts`) or it is set off, `detonateStatus` takes it and every other `detonation` status of the same caster on that bearer off first (one volley), then hits every living, targetable actor on the bearer's side with each, in the order they were placed. The bearer takes `amount` plus `offenseMultiplierPercent` of the offense frozen when the bomb was placed, scaled by the placed `potencyPercent`; every other actor takes `splashPercent` of that, the flat amount and the offense alike. Each bomb after the first deals `volleyFalloffPercent` less than the one before. It may apply `statusEffectId` at `statusChance` to each target. Because the statuses are gone before the blast, a blast that fells another bearer cannot set the same status off twice, and bearers that fall together each blow once. With `separateInstances` on the status, every cast adds an entry of its own instead of refreshing the one already there, whatever its rank, so a bearer can carry several bombs with their own turns, ranks, offense and potency. A bomb is `uncleansable`: a cleanse (a `removeStatusEffect` that names no status) skips it, so it can only run out, fall with its bearer or be set off. One still out when the fight ends is removed without blowing; a summoned monster that is dismissed counts as fallen, so its bomb blows. A blast is never reflected back onto its source (riposte and the like answer direct hits only), and the same goes for a summon's death burst.
- `stepTrigger` (`{ chance, primary, splashPercent, damageType?, isMagic? }`, `chance` in 0..1, `primary` a hit `{ amount, offenseMultiplierPercent }`): a mine. It is laid on the battlefield, not on an actor: the `placeFieldStatus` skill effect (`statusEffectId`, `durationTurns`; the loader rejects a status without a `stepTrigger`) pushes one `ActiveStatusEffect` per cast onto `CombatState.field` (optional, saved with the combat), with the caster as `sourceId` and the offense and potency frozen. `tickField` counts every entry down once at the end of each round, like a status on an actor, and drops it at zero without a blast. A `singleOnAnyAction` mine such as Ember Mine checks its chance once per enemy action, including non-damaging skills. Success consumes one mine and hits only the acting enemy. A failed roll leaves the mine in place. Underfoot Mines follow a separate rule. After a monster's damaging action (a skill or the basic attack, also against a summon; `rollMineStep`, called from `monsterAI.ts`) each Underfoot Mine rolls `chance`, in the order they were placed, so more mines make a hit likelier; a monster that loses its turn to stun or Frenzied, or acts without damage, never rolls, and with no mine out nothing is drawn from the rng. On the first hit `detonateMine` takes every mine of that caster off the field; the monster that acted takes them as one volley, each after the first `volleyFalloffPercent` weaker than the one before, and every other monster takes `splashPercent` of each. If the primary target dies between blasts, a random surviving targetable monster takes the next primary hit, without resetting falloff. A mine's blast is not reflected onto its caster either. Every combat snapshot carries the field as an entry with the id `FIELD_SNAPSHOT_ID`, so the reveal draws the mines as they stood at each step (`src/ui/fieldRow.ts` builds the row above the monsters' labels).
- `ActiveStatusEffect.sourceOffense`: the caster's attack, or magic power when the effect `isMagic`, frozen when a `detonation` or `stepTrigger` status is placed (absent on any other status), so raising the caster's stats afterwards does not change the blast.
- `healOnApply` (on a skill's `applyStatusEffect` entry in `data/classes.json`): `true` adds one immediate heal using the primary status's heal formula in `data/status-effects.json`. It uses the same caster MAG and potency calculation as the later ticks, cannot crit, and does not consume any of `durationTurns`. Applying the same status without this flag gives only its scheduled heals.
- `shield` (`{ amount, percent, stat }`, not stackable): the status absorbs direct damage. Its size is `amount` plus `percent` of the source's current `stat`, scaled by the cast's potency, and is frozen into `ActiveStatusEffect.shieldRemaining` when the status lands. A direct hit takes from it first (the `damage` case of `resolveSkillEffect`); the rest reaches HP; the status ends when it reaches 0. Damage over time and other self ticks are not absorbed. A hit absorbed whole still counts as landed: every trigger on a landed hit fires as usual (fear, counters, on-hit statuses, wake-on-hit, the Bard's Fervor drain), while amounts derived from the damage dealt (reflect, lifesteal, heal on hit) use what got through. The `percent` part reads the source's stat only when the shield is applied by an `applyStatusEffect` effect; any other path (a shift's buff, `onMaxStacks`) gives the flat `amount` alone. Two shields do not add: the larger remaining amount stays, a tie keeps the existing one, and the log says the new ward did not take. A shield status sets `tickCategory` to `statMod` so it ends with its duration.
- `critChancePercent`: added to the crit chance of the bearer's damage effects, in percent, alongside the skill's own chance, its passive and the base chance. Heals and items never get it.
- `formBonuses` (a passive rank field, `{ formId, name, maxHpPercent?, healBoostPercent?, critChancePercent? }[]`): standing bonuses that apply only while `formId` is the owner's active form (`passiveFormBonus`, `src/data/classes.ts`; `name` is the form's label in the passive's text). `maxHpPercent` is added to that form's `statPercent.maxHp` as the form goes on. `healBoostPercent` adds to the passive's heal boost on the owner's own-class heals and scales the size of a shield the owner places with its own-class skills; the plain `healBoostPercent` rank field never boosts shields. `critChancePercent` adds to the owner's damage crit chance. The loader rejects an unknown form, an empty name, a negative or non-finite percent and an entry with no bonus.

**Skill-effect fields that bend a cast.** Each is a field on a `SkillEffect` in `data/*.json`, read in `applySkillEffects` (`src/engine/combatCast.ts`).
- `statusByTargetRole`: an `applyStatusEffect` carries this record in place of `statusEffectId`, mapping each `CombatRole` (`attack`, `magic`, `guard`) to the status a character target gets. The role comes from the target's form, falling back to its class's required `combatRole` in `data/classes.json` (`effectiveCombatRole`, `src/data/classes.ts`). A monster or summon target gets nothing.
- `scalesWithEnemyCount`: a `damage` effect cast by the player side deals `percentPerExtraEnemy` percent more per living targetable enemy beyond the first, capped at `maxPercent`. The cast counts its enemies once before any effect lands. The bonus scales both `amount` and `offenseMultiplierPercent`, so it multiplies the effect's whole pre-mitigation power.
- `summonedMonsterDamagePercent`: a `damage` effect multiplies its damage by this percent against a monster that has a `summonerId`, scaling `amount` and `offenseMultiplierPercent` alike.
- `summonCastIds`: with `kind` `summon`, the pool of `SummonCast` ids the cast draws from in place of a single `summonCastId`. One variant is rolled per character at the start of each command phase and again after every round (`rollSummonPools`, drawing only for a character who has a pool skill, from the first pool among their unlocked skills), stored in `CombatState.rolledSummonCasts` (character id to cast id), so the variant a skill shows is the one it casts. `rolledSummonCast` reads the roll, else `summonCastId`, else the pool's first cast. An upgraded pool cast instead requires an explicit `QueuedAction.summonCastId` chosen from that pool. The existing skill-detail screen accepts numbered choices, previews the selected bot and retains it through target selection and queueing. A normal cast cannot carry an upgraded pick. Legacy queued upgrades without a pick retain the stored roll.
- `detonateDevices`: an effect kind that sets off everything the caster has out, once each, in a fixed order after the skill's other effects: its bombs on every bearer (each bearer's bombs as one volley), its mines (a random enemy stands on them, as one volley), then its summons that carry a death burst, each at its own frozen strength. With nothing placed it does nothing, and the skill's other effects still resolve. It resolves once per cast, not per target.
- `shiftForm`: an effect kind with `formChoices` (`{ formId, buffStatusId, buffDurationTurns }[]`, each `formId` a form of kind `shape`). The player picks one choice when queuing (`queueAction(..., { formId })`, stored on `QueuedAction.formId`); `checkFormPick` refuses a missing pick, one that is not on offer and the shape the caster is already in. Resolving it (`shiftForm`, `src/engine/combatCast.ts`) puts on the picked shape, which takes off the shape and overlay worn, and applies the buff for `buffDurationTurns`.
- `overlayForm`: an effect kind with `formId` (a form of kind `overlay`) and `durationTurns`. It lays the overlay on the shape the caster wears; a caster with no shape is unaffected.
- `target: "randomOtherEnemy"`: the effect lands once on a random living, targetable enemy other than the skill's first target, or on that target when it is the only one left.

**Party resource.** A class passive can declare `partyResource` (`PartyResourceDefinition`: `name`, `start`, `max`, `absorbedFearPercent`, `fearPerPoint`, `drainPerHit`, `gainPerCast`), a pool the whole party shares in a fight. It is live at every rank the owner holds, with that rank's `partyResource` overrides applied. `initPartyResource` (`src/engine/partyResource.ts`) gives the first party member that declares it the pool at `start`, stored as `CombatState.partyResource` (`{ ownerId, value }`; absent when no member declares one, and `isSaveStateValid` requires a finite `value` of 0 or more and an `ownerId` in the party). While the owner lives, the pool gains `gainPerCast` for each of the owner's own-class skill casts in slots 1-6 and each channel pulse, up to `max`, and loses `drainPerHit` for each direct hit a monster lands on a party character. Every fear gain on a party character (the per-round and per-hit gains, and a `modifyStat` fear effect of a skill, item or monster skill) passes through `absorbFearGain`: after fear resistance, the pool pays `absorbedFearPercent` of the gain, at `fearPerPoint` fear per point, as far as its value reaches. A passive rank's `partyResourcePowerPercentPerPoint` raises the owner's own-class skills' damage, healing and applied-status potency by that percent for each point the pool holds (`partyResourcePowerPercent`).

**Duration overrides.** Forms may set `durationOverrides`, an array of rules such as `{"groups":["mine","bomb"],"turns":{"min":1,"max":2}}`. Match a cast status, field effect or timed summon by its optional `durationGroup`. Each group may occur once per form. The first matching rule wins, checking the owner's overlay before the shape. Roll once per placement, inclusive of both positive bounds. Equal bounds give a fixed duration. Unmatched effects keep their base duration. Summon action limits and expiry effects still apply.

**Protection passives.** `src/engine/protection.ts` holds the two passives that act on a monster's attack without redirecting it. `damageShare` (passive) with `sharePercent` / `shareLowHpPercent` / `shareCapMaxHpPercent` (rank) moves part of a mitigated hit onto the bearer: `planDamageShare` is called once per monster attack and returns the target order (hurt allies first, weakest first) and the `ResolveContext.shareIncomingHit` hook the damage case calls before shields; the moved part goes through `applyTransferredDamage` (`resolver.ts`). `shareAttackerStatusId` is put on the attacker. `woundGraceSources` (passive) with `woundGrace` (rank) places a `restoresAfterAttack` status from the listed skills; `resolveWoundGrace` runs after each actor's turn, after Emergency Repair, on the HP monster attacks took (`takeAttackLoss`, `emergencyRepair.ts`). `fearReduction` scales Fear gain in `resistedFearGain` (`survival.ts`).

**Focus.** A class passive can declare `focus` (`{ statusEffectId, gainOnBasicAttackHit, lostOnTotalMiss, aoeDamageScalePercent }`; the status must be stackable), sized per rank by `focusMax`, `focusDamagePercent`, `focusCritChancePercent`, `focusCritMultiplierPercent`, `focusPerOverwatchCast` and `focusKeptOnKill` (`src/engine/focus.ts`). `focusDraw` reads the stacks once, before the cast, for an own-class skill that costs MP and deals damage; every hit of the cast uses that reading, and `settleFocus` spends it after the last target. Other casts gain Focus: a landed slot-0 skill, or a skill that applies a `triggersOverwatch` status. The stacks are a status with `endsWithCombat`, so the party panel shows them and they are saved with the character.

**Clones.** A passive with `cloneSummonCastId` counts every summon of that archetype as a clone; `maxClones` on the rank caps them. `echo` (`{ skillIds, ignoreDefensePercent, statusChanceScalePercent }`) with a rank's `echoPercent` makes clones repeat those skills (`src/engine/echo.ts`). `Summon.attackedRound` and `Summon.echoedRound` keep a clone to one of the two, an attack or an Echo, each round.

**Rank tokens.** A class passive can declare `rankTokens` (`{ statusEffectId, gainOnBasicAttackHit, gainPerRound, persistsBetweenCombats?, overchargePercent }`; the status must be stackable). While the owner lives, a landed, unupgraded basic attack grants `gainOnBasicAttackHit` unless the form suppresses it. Each class skill, including an upgraded skill, rolls `bonusRankTokenChancePercent` once for one extra token. Basic attacks must land. Slots 1–6 roll on execution, even for buffs and summons. Items, delayed effects and minion actions never roll for the owner. `gainPerRound` grants tokens at round end; a class can set it to zero. The passive rank's `rankTokensOnKill` grants tokens for each enemy the owner kills, including placed devices, attributed damage-over-time and artifact damage. `noteDamageTaken` records a lethal hit's source in `Monster.pendingKillSourceId`; `afterDeaths` consumes it once, after death handling, and rewards only a matching living party character. Overkill, a revived target and a boss's restored HP bar grant nothing; a summon kill is attributed to the summon, not its owner. All gains stop at the status's `maxStacks`.

With `persistsBetweenCombats`, the resource has no turn limit and survives combat cleanup. Its status must not declare `endsWithCombat`. Starting a fight, granting tokens, ticking statuses and combat cleanup remove a legacy finite duration from that owner's token status. Save validation allows durationless tokens only when the bearer's own class declares that status persistent; it does not allow unrelated durationless statuses.

In the command phase a ranked skill can be queued upgraded (`queueAction`'s `options.upgraded`, stored as `QueuedAction.upgraded`): `rankTokenCost` stacks leave the pool at once and are held on the action (`QueuedAction.reservedTokens`), spent when it is performed, and the skill resolves one rank above the owner's own (`upgradedSkill`, built on `skillAtRank`) at the MP of the owner's own rank. At the top normal rank, `upgradeEffects` supplies the next rank when authored; otherwise `overchargePercent` raises damage, healing and applied-status potency. Anything placed by the cast retains its upgraded numbers. A form's `basicAttack` may declare an `upgrade` with damage and an upgrade-only cooldown sharing the base skill id; the normal basic remains available. The flag `grantsRankTokens: false` suppresses only the guaranteed token. Both versions of Piston Strike can earn a bonus token on hit. Kill rewards are separate. The cost is the slot entry in `rankTokens.upgradeCostsBySlot` minus the passive rank's `rankTokenCostReduction`, with a minimum of one; a missing cost table defaults to one. Slot zero ignores the reduction. UI availability and both queue-time and execution-time checks use this same helper. A held upgrade is never downgraded for lack of free tokens, and performing it spends the hold even on a miss. An action that ends without being performed (stun, fear, a fizzle, the fight won first, the owner dead) gives the hold back once (`releaseReservedTokens`); a lost fight does not. The hold is saved with the action. A queued upgrade saved without one reserves its cost on load, or resolves normally if the tokens are short. `isSaveStateValid` requires `upgraded` to be a boolean and `reservedTokens` a positive integer on an upgraded action when present.

**Face and dice.** A passive with `faceStats` and `faceStatusIds` turns a face on every own-class skill, at the rank's `faceWeights`; the statuses carry the stat difference for that cast only. A skill with a die (`dieSides`: `coinFlip.sides`, `damageRollFaces` or a `die` table) rolls once per cast, and a `throwDice` effect once per die. `CharacterClass.dice` is the hand, open from the passive rank with `unlocksDice` (`diceHandOf`); its `commands` are queued as `QueuedAction.diceCommand`, checked by `diceCommandBlocked` and paid by `payDiceCommand` when the cast is performed. `Character.diceBreak` keeps Break the Dice's cap loss for the floor and its face limit for the room. All of it lives in `src/engine/dice.ts`; `validateDice` (`src/data/classes.ts`) requires a class's die tables to share one size and every face, status and die reference to resolve.

**Emergency repair.** A passive rank can declare `emergencyRepair` (`belowHpPercent`, `restorePercent`, `tokenCost`, `perRound`, `perRoom`), paid in the class's `rankTokens` (`src/engine/emergencyRepair.ts`). The resolver marks a character who loses HP to a monster's attack or counter; DoT, self-inflicted loss, dying damage, misses and fully shielded hits mark nothing. The check runs once at the end of the turn, so never between the hits of one cast. A marked character who is alive, below `belowHpPercent` of max HP, holding `tokenCost` free tokens and within both limits regains `restorePercent` of max HP (rounded down, at least 1), past every healing modifier and at no action cost. It never revives. `Character.emergencyRepair` counts the uses and is saved: a new round clears the round count, moving to another room or floor clears the room count. Tokens are not reset by either.

**Inert recovery.** A status with `inert: true` stops actions and new player-side casts, including casts from summons. It blocks incoming statuses, HP healing, combat-stat effects and status removal. Existing statuses remain and count down normally: old damage-over-time still damages, but healing-over-time does not heal. Entering the status removes the bearer's class rank-token resource; no resource gains are possible until it expires. Monster targeting and damage mitigation are unchanged. The player and monster target pools are separate, and both queue-time and execution-time checks reject newly invalid targets. A queued item is refunded if its target becomes inert. No passive applies an inert status now; **Reassembly** stays in the data so a fight saved while it was running loads and finishes.

Direct HP recovery also checks the lock: native and artifact lifesteal, shared lifesteal, heal-on-hit, heal-on-kill, rest, temple-boon room recovery and level-up refills cannot bypass it. Reassembly declares `endsWithCombat`, so combat cleanup removes it when the room is finished, discarding any remaining turns before the next room. Ending it does not restore lost Gears. Saving and loading during an ongoing fight preserves its remaining turns; within that fight, combat turns count it down. Event participants exclude inert and dead characters consistently in the picker and engine; they cannot pay HP, provide an artifact for an exchange or qualify for a religion-dependent reflection. Reflection effects skip them, as do temple blood-donor choices. Equipment assignment remains available during recovery, including forced cursed-artifact rewards when the recovering character is the sole survivor.

**Forms.** A form is what a class with `defaultFormId` wears in a fight. It is not a status effect: it lives in `Character.form`, is never cleansed, refreshed or stacked, and shows on its own line in the character sheet. `data/forms.json` declares every form with the same fields, all required (`validateForm`, `src/data/forms.ts`):

- `kind`: `shape` (worn until the next shift or the end of the fight) or `overlay` (laid on a shape for a number of turns).
- `statPercent`: a percent for each of max HP, attack, defense, magic power, speed and aggro. A shape is measured on the character's own stats, an overlay on the stats of the shape beneath. Temporary statuses are left out of both, so a buff is never copied into a form.
- `combatRole`, `attackRange`, `basicAttack`, `spriteId`: what the wearer counts as, strikes with and looks like. `null` falls back to the shape beneath for an overlay and to the class for a shape (`formTrait`). A status with a `basicAttackOverride` wins over the form's strike (`formStrikeOf`). `spriteId` is a key of the `forms` section of `data/sprites.json`.
- `basicAttack.upgrade`, `basicAttack.grantsRankTokens`: the stronger strike a rank token buys (`null` for none), and whether a landed strike grants the guaranteed tokens.
- `targetPull`: the share (0–1) of every monster's targeting that goes to the wearer, added to the pull of its statuses (`targetingWeight`, `src/engine/monsterAI.ts`).
- `countdown`: when an overlay loses a turn. `ownTurn` is after the wearer's own turn, never the one that laid it (Feral); `roundEnd` is at the end of every round, the one it was laid in included (Brass Shell). `null` for a shape.

`startCombat` puts every character with a `defaultFormId` in that shape, so the default shape is a form like the others and a class's base stats are the stats beneath every shape. `src/engine/forms.ts` is the only place that puts a form on or takes one off (`wearShape`, `wearOverlay`, `removeOverlay`, `leaveForm`, `tickOverlay`). The deltas are computed once when a form goes on, stored in `WornForm.statAmounts` (summed by `activeStatusCombatStatSum`, so a recompute keeps them) and undone exactly when it comes off. A max HP change keeps the wearer's share of its HP and a living wearer at 1 HP or more, except that leaving a form that raised max HP keeps the HP held, capped at the new maximum; after a form that lowered it, `hpRemainder` and `hpAtShift` carry the rounding difference back. To rebalance a form, edit its row in `data/forms.json`.

A class with `defaultFormId` or a skill that declares `forms` has one skill bar per form. A skill with no `forms` shows in every form; otherwise only while its form is active (`skillInForm`). `checkSkillUsable` refuses a skill outside the active form, a queued skill whose form is gone when it resolves is wasted with nothing spent (`runCharacterTurn`), and `skillEntries` (`src/ui/state.ts`) lists only the active form's skills; a cooldown keeps counting down while its skill is hidden. The UI reads the same rule: `skillEntries` and the party-select preview (`previewSkills`, which uses the class's `defaultFormId`) list one form's skills. A `shiftForm` skill does not go to the target screen: `trySelectSkill` opens the `pickForm` state (`src/ui/screens/combat.ts`), which lists the offered shapes with the buff each brings and queues the cast with the pick (`[1-n] Shape   [Esc] Back`, a key in `src/ui/keyHints.ts` like the other combat states). A status line that carries a shield shows what is left of it (`statusLabel`: `Bark Ward 30/45 (2t)`, what is left over the size it had when it landed: `ActiveStatusEffect.shieldRemaining` over `shieldMax`, the larger of the old and the new size when a cast refreshes it); the character sheet and the monster sheet use the same label, and a passive's `formBonuses` are written into its text per form. `classSkills` in the docs-sync generators adds a `Forms` column (the forms of each skill, `all` for a skill with none) only for a class that has a skill with `forms`, and describes a `shiftForm` effect by its shapes and the buff of each rank. `validateClass` keeps the seven-skill rule for a class with no `forms`; for one that has them every skill sits in a slot from 0 to 6, no two skills share a slot in one form, there is exactly one slot-0 skill and it declares no `forms`, and skills that share a slot share their `unlockLevel` and rank unlock levels, so a character ranks up a slot rather than one skill per form.

**Summon Cores.** A summon cast may declare `coreCost` and `maxActivePerType`; both are positive integers. A passive rank's `maxSummonCores` sets the owner's capacity. `summonCoreUsage` derives occupancy from the owner's living non-passive summons, using their frozen `Summon.coreCost` and looking up the owning class's cast for older saved summons without it. Death, expiry and detonation release occupancy without a separate refund counter. These casts reject a spawn when capacity or the per-type cap would be exceeded; they never evict an existing bot to fit. Queueing and execution check availability before MP, Gear or cooldown are committed, and spawning checks again. Classes without Core-based casts retain their existing replacement and count-cap behavior.

**Summon cast fields.** A `SummonCast` in `data/summons.json` can carry `lifeTurns` (a positive integer: rounds before the summon ends with its burst, counted down at the end of each round in `Summon.lifeTurnsLeft`), `stacksWithSameType` (a second cast of the archetype stays beside the first instead of replacing it), `burstsWhenEvicted` (the death burst also fires when a newer summon replaces it, frozen onto `Summon.burstsWhenEvicted` at spawn) and `onDeath.target` (`all` or `random`: the burst hits every enemy or one random enemy, frozen onto `Summon.deathBurst.target`). `validateSummonCast` rejects a bad `lifeTurns` or `target` at load. `CombatState.rolledSummonCasts`, if present, must map party member ids to known cast ids for a save to load.

## 🗺️ Floor structure — generated at runtime

Floors are generated directly by a runtime algorithm (`generateFloorLayout`,
`src/data/floorPatterns.ts`). A floor is a graph from 1 entrance room to 1
guard room: the route splits into at most
`floorGeneration.maxLanesPerSplit` (3) lanes (at least 2 rooms each) that
join again; a lane can split again inside itself, or send a branch that
merges into the lane below, a limited number side by side, and a join can
split again at once. There are no dead ends and no way back. Every route
stays within the `floorGeneration` bounds on rooms, rests and events, and
never passes two events or two rests in a row. Some rooms are hidden as
`[?]` until entered, more often deeper down.

The generator draws a shape and room types, then checks every rule over the
graph (`FloorGraph`, `src/engine/floorGraph.ts`) and redraws until they hold.
While the party chooses its next room, `src/ui/floorMap.ts` draws the whole
floor on the Battlefield from `connectedRoomIds` alone, so floors from older
saves draw too. The rules, the unknown-room placement and the map layout are
in **[`technical-decisions.md`](./technical-decisions.md)** §1.

Room names, and the monster types/counts for each combat room, are
randomized in `src/data/floor.ts` when the layout is built into an actual
`Floor` (reused for every floor, with `depth` increasing via
`Game.advanceToNextFloor()`) — the layout only determines the
**structure**, not the content of individual rooms.

## 🖥️ Interface — implementation

Before entering the game: title screen (`src/ui/mainMenu.ts`) → party
select (`src/ui/partySelect.ts`) or save select (`src/ui/saveSelect.ts`).
In-game: a dark color theme (background `#100d0a`/panel `#171310`), with each
character/monster getting its own colored "chip" (a colored background chip +
abbreviation, e.g. `KN` in steel blue for Knight, `GRD` in bone gray for
Skeleton Guard, bosses tinted red). HP changes color by threshold
(green/yellow/red), and fear only shows a colored label from tier 2 onward.

The smallest supported terminal is 150×45. At that size every screen must still show its whole <!-- docs:intent -->
footer and at least one row of the main (Dungeon) panel; the party list may scroll.
`bun run random-play` checks this on every screen it reaches. Every row of the combat skill menu fits
one line at that size, so a skill's `shortDescription` is limited by what its name and MP cost leave;
`test/skillShortDescription.test.ts` fails on one that doesn't fit, naming its limit.

From top to bottom the screen is the header, a row holding the Battlefield and the
Log beside it, the Party | Dungeon | Monsters row, and the key hints on the last line. The
Battlefield's content has a fixed size (`BATTLEFIELD_CONTENT_WIDTH` in `src/ui/layout.ts`, wide enough
for the widest enemy side a fight starts with, and tall enough for a boss sprite), so it never resizes from one
room to the next. The Log is a fixed-width column, as wide as the Monsters panel under it (`SIDE_PANEL_WIDTH`): each entry starts with its kind's
icon and wraps with its later lines indented under the text. Every extra column goes to the
Battlefield, which centres its content, and every extra row to the Party | Dungeon | Monsters row,
which has 16 rows of content at 150×45. <!-- docs:intent -->

Three viewers open over the current screen and keep every panel in place. `[p]` draws the floor map on the Battlefield
without exit digits, and puts its summary in the Dungeon panel (`src/ui/screens/floorMapView.ts`: the room the party stands
in, the rooms behind it, and the spread of rooms, rests and events left on the routes to the guard, a hidden room counting
as a fight so it gives nothing away). `[v]` shows the fight's monsters in the Dungeon panel, as `[b]` shows the party
(`src/ui/screens/monsterInfo.ts`: tier, race and reach on the heading, then traits, weaknesses and resistances, one stat per
row with a second row for what status effects add or take (Resists shows the resistance in effect), shell, bar and telegraph, the skills its tier can cast with their
cooldowns, its statuses) or, outside a fight, the bestiary of every archetype the slot has fought. That list is the profile's `seenMonsterIds`, written by
`Game.noteSeenMonsters()` whenever a fight starts, a round resolves (it may summon) or a run loads mid-fight. A viewer opened from another replaces it, so `[Esc]` always
returns to the screen the first one was opened from.

### Event and temple choice narration

A committed event or temple choice opens `choiceNarration` (`src/ui/screens/choiceNarration.ts`):
the source title, a resolved passage, and the result details that apply to that action. Offered artifacts
are distinct from removed artifacts; an empty result adds no result block. The reading step comes
after the cost, reward or combat setup, before the player acts on what follows. `App.syncUiToGameState`
checks Gatekeeper, ending checkpoint, founder dialogue, journal pickup and game-over handling first,
then narration before artifact decisions, event Reflection, journal deductions and combat. After
acknowledgement it derives the next screen from the pending state; no continuation is stored in the UI.
An event exit without Reflection is consumed by acknowledgement instead of adding an empty reading step.
A temple finishes at the room; there is no `templeReflection` screen.

`GameState.pendingChoiceNarration` owns the saved reading: `source`, `sourceId`, `roomId`, `floorDepth`,
`caseKey`, `title`, resolved `text` and `result`. `Game` captures the source before the action and fills
the record from the actual effects after success (`src/engine/choiceNarration.ts`); a refused action
creates no reading. The event/religion `narration` catalog supplies the passage, including semantic
outcomes and scene-specific cases. Save/load retains the resolved reading alongside any prepared
combat, artifact offer, Reflection or journal work. A loaded reading does not reroll effects or resolve
the choice again. Older saves with no pending narration do not invent one from the room or log.

The pre-action confirmation described in R7 still requires the same committing key twice. The reading
screen needs one fresh Enter (`[Enter] Continue`, `ui.footerChoiceNarration`), which calls
`Game.acknowledgeChoiceNarration()` and clears the reading without repeating the action. Digits and
Escape cannot dismiss it or act through it; available global viewers, the run log and save controls
retain their normal bindings. The Battlefield keeps the source event or temple visuals, even when
the room is cleared or a fight has already been prepared. Long passages use the Dungeon panel's
Shift+↑/Shift+↓ and mouse-wheel scrolling (R8). Returning from the log or save menu preserves the
passage's scroll position; a different pending passage starts at the top.

### The "Battlefield" panel — pixel art

A dedicated panel under the header, beside the Log, showing the party of 4 characters
(left) and the monsters/boss in the current room (right), rendered as pixel
art: **1 pixel = 1 character cell** (a space with a background color, no
visible glyph). Characters/regular monsters are up to **10 pixels** tall,
elites up to **11 pixels**, bosses up to **15 pixels** (`MAX_UNIT_HEIGHT`/
`MAX_ELITE_HEIGHT`/`MAX_BOSS_HEIGHT`, `src/ui/sprites.ts`) — every unit is
rendered into the same fixed-width slot (`SLOT_WIDTH`, `src/ui/layout.ts`) and
bottom-aligned within a shared 15-pixel-tall frame. Below each sprite are 3 rows
(`buildUnitMeta`, `src/ui/battlefieldView.ts`): a blank row, the label (abbreviation) and a status
row (current HP). The Expedition Party and Monsters panels below show vitals and additional
information as space allows. The [b] Party and [v] Monsters views give the full details. Sprite data lives in
`src/ui/sprites.ts`, with its own tests (`test/sprites.test.ts`) that catch
row/column misalignment or missing palette colors. Sprites are edited
visually in the browser via `bun run game-editor` (`tools/game-editor/`,
Sprite Editor tab, whose `forms` category holds the sprites a status shows its bearer as) rather than by hand-editing the character grid in JSON. The same editor's
Backdrops tab edits the scenes drawn behind the panel (see "Backdrops" below).

On the room screen, while the party picks its next room, the Battlefield shows the floor map
(`src/ui/floorMap.ts`, technical-decisions.md §1) instead of the sprites, on the plain panel with no
backdrop. The Gatekeeper and every other screen keep the sprites.

Each unit's role icons sit one blank row above the tallest sprite its tier allows
(`tierFrameHeight`, `src/ui/battlefieldFocus.ts`: characters and normal monsters share
`MAX_UNIT_HEIGHT`, then `MAX_ELITE_HEIGHT`, `MAX_BOSS_HEIGHT`), so every unit of a tier wears its
icons on the same row and an icon never touches a sprite. A boss needs the 2 extra rows above the
frame (`ICON_BAND_ROWS`, `src/ui/layout.ts`); the battlefield always reserves them. Icons are
centred over the unit's own sprite (`spriteSlotLayout`, `src/ui/sprites.ts`). While a round resolves,
every unit outside the action being narrated is rendered grey (`dimColor`/`dimSprite`,
`src/ui/battlefieldFocus.ts`) and the participants wear icons — ⚔ attacker (also the caster of
a skill that only debuffs or only applies damage over time), ⛨ attacked (hit or missed), followed by ▼ when a debuff landed with the hit or
⁂ when a damage-over-time status did (`LogSession.debuffLandedIds`/`dotLandedIds`, filled from the
`statusLandedOf` that `applyStatusEffectToActor` puts on its line when the status lands on the
opposing side; one that missed, failed its chance or was thrown off adds nothing), ▼ debuffed by a skill with no damage or a unit
that lost a buff (it ran out, was removed or was spent — `LogSession.buffLostIds`, filled from the
`buffLostOf` of the line `expireStatusEffect` logs), ▲ buffed, ✚ healed (a heal-over-time such as
Mending counts here too, applied or expired), ⚚ caster of a buff/heal, ⊘ a unit whose turn was
cancelled (stunned, too afraid to act, or cut short by an Overwatch shot, recorded in `LogSession.lostTurnIds`),
♥ an attacker that drained HP from its own hit (`LogSession.lifestealIds`; a heal-on-kill is not
lifesteal and only shows its number), ♙ a unit whose summon took part in the session — it acted, was
targeted, ticked, lost a buff or fell (`LogSession.summonIds`, the owner's id; the cast that summons it does not count),
worn after the role icons it comes with. Blue marks the party, red the monsters, by the side of the
unit wearing the icon.
A status that changes a stat is a buff or a debuff, by the direction of the change
(`statusRole`, `src/engine/statusRoles.ts`); a stun and a blind are debuffs of their own, though they
change no stat; a dodge chance such as Smoke Cover is a buff; one that restores HP or MP over time
is a heal; damage over time, vulnerability, stealth and a stance such as Overwatch are neither, so
casting or losing one lights the unit without a ▲ or ▼ (a damage-over-time status that lands on
the opposing side still shows ⁂).
Who those units are comes from `LogEntry.session` (`LogSession`, built in
`src/engine/logSession.ts` and attached by `resolveRound`). Session role arrays use the owner's ID
for a summon. `summonActorId` and `summonParticipantIds` identify the individual summons for
battlefield playback. When a counter interrupts an action, the first entry of each segment carries
its own `summonParticipantIds`, so a summon reached after the counter does not appear before it.
Round-start and round-end ticks are one actor-less session per block
that lights the units whose tick logged; its `cause` picks their icon — ⁂ a damage-over-time tick
(`LogSession.tickDamageIds`) and ✚ a heal-over-time tick such as Mending (`healedIds`), both on a
unit that received both whatever the net HP change, ☠ Dying, ✦ the bearer of an artifact's
auto-damage (its target wears ⛨), ◉ a character whose fear changed at the end of the round or on a victory; a stat-mod expiry block shows only the ▼ of the units that lost a
buff, which includes the allies whose buff ends with a leaving Recall Totem. An ally that a skill or
item touches without helping (an aggro drop, say) is lit without an icon.

After the icons comes the unit's outcome for the session, from its impact on: its HP change
(`-12`, `+8`), or `miss` for a target whose attack or debuff missed or was dodged
(`LogSession.missedIds`) and lost no HP, or `immune` for one that lost no HP because its effective
resistance of 100 refused a damage-over-time status aimed at it (`LogSession.immuneIds`, filled from the
`statusImmuneOf` on the `resolver.statusImmune` line; see `docs/gameplay-decisions/02-monster.md`). Damage is white on a monster and red on a character; a
heal is green, lighter on a character and deeper on a monster (`MARKER_COLOR`, taking its colours
from `PALETTE` in `src/ui/theme.ts`; the words are `ui.focusMiss` and `ui.focusImmune` in `data/strings.json`).
The change is the difference between the HP on screen when the session lights up and its own
snapshot: each run of a session's entries carries the combatant state as of the end of that run
(`runInSession`'s `snapshot` option), so a session never shows a change that belongs to the next
one. A unit whose HP changed is never grey. A save writes every entry's snapshot empty (`saveBody`,
`src/engine/save.ts`): a loaded fight never replays a resolved round, and the snapshots are most of
a long fight's size.

A participating player summon uses its own sprite, label (the archetype's three-letter `abbr`
in `data/summons.json`), HP and outcome number in the same battlefield slot as its owner.
The slot changes to the summon for its action, an incoming attack
(including a miss), or a support effect aimed at it. A summon that falls during a multi-hit attack
keeps its silhouette through the fatal hit. `CombatState.departedSummons` preserves the HP a
summon had when it left, so a killing hit shows the loss and expiration preserves its last HP.
When the session finishes or is skipped, the owner's sprite returns. Its label carries one ♙ per
living summon, counted from the replayed snapshot while a round is being revealed.

A unit that took 2 or more direct hits in one session shows them one at a time instead of their sum:
`-53` at the impact, then `-52` a beat later. Each damage line of a direct hit carries the actor it
landed on, its full damage and the overkill the actor had no HP left to take (`LogEntry.hit`, set in
`resolveSkillEffect`; a damage-over-time tick has none). The marker reads the full damage, so a crit of
52 on a unit with 24 HP left is `-52!`, not `-24!`. The hits of a multi-hit cast that come after the
target has fallen are rolled for crit and variance like any other (`ResolveContext.unapplied`, set by
the hit loop in `applySkillEffects`): nothing is dealt, healed or hooked for them, and each is logged
after the "is defeated" line as `Overkill on Dungeon Rat: 49 from Knight's Frenzied Slash.` (with the
crit prefix when it crit; the line never says the unit takes damage). The battlefield still reads every
hit of the cast, `-52!`, `-49`, `-51`.
`RevealQueue` tracks hit order and impact time per combatant. The log reveals each hit and the
lines that follow it in scheduled order, while the stored `combat.log` preserves execution order.
`markerReading` shows individual hit values when the total damage dealt, with overkill removed,
matches the combatant's HP change. A heal that changes that total leaves the net change on screen.
Where a summon shares a slot, the HP readout follows each scheduled hit when the hits account
for the whole change.

A critical hit or critical heal ends its number with `!` (`-80!`, `+30!`). The damage line of a hit
carries `crit` in `LogEntry.hit` and a critical heal's line carries `healCritOf`, set in
`resolveSkillEffect`; `RevealQueue` keeps them with the hits (`focusHits`, `focusHealCrits`) and
`markerReading` picks the number and its crit together, so in a run of hits only the beats of hits that
crit carry the `!`. When the hits do not add up to the unit's change, the net reads with `!` if any hit
on the unit or any heal that landed on it was a crit.

A character whose fear changed in a session (`LogSession.fearChangedIds`, noted by `noteFearChange`
when a monster's hit lands, a skill or item's `modifyStat` moves it, the round ends, or the fight is
won) shows the change once everything else it wears has had its time: the reveal holds the session
`FEAR_BEAT_TICKS` past its usual end, and for that beat the character wears only `◉ +2.1` or
`◉ -15` (`MARKER_COLOR.fearUp`/`fearDown`, written by `formatFear`, which drops a trailing `.0`),
the change read from the `fear` that snapshots carry for characters. Party-wide fear (end of round,
victory) has no line in the log, so its session (`runFearSession`) rides on one `LogEntry` with
`hidden: true`, which `logLines` never renders; its beat starts at the impact.

Combat effects are cell overlays (`src/ui/combatFx.ts`); characters and monsters stay in their
slots. Melee attacks advance a pointed tip, reveal a downward arc or drop a hammer head.
Projectiles travel between the actual source and target, beams span their horizontal
centres along the common baseline, and spells can erupt at the target.
Arrows, knives, shuriken, axes, rocks, bones, dice, fire, ice, holy and
shadow magic, thrown flasks, webs and area attacks have authored frames and palettes.
At impact the target's opaque sprite cells flash. A killing hit flashes the living sprite
before a character or monster's tombstone appears. For a player summon, effects use the displayed
summon's own anchor and silhouette in the owner's slot. Command's effects originate from the
summon that carries out the order.

Each skill effect declares `animation`: a preset id in `data/combat-fx.json`, or `null` to
suppress its animation. Class skills declare it at every rank; monster and summon skills,
including charge effects, use the same field. Command copies the executed summon's effects,
retaining their animations and its own costs, power and cooldown. Forms and statuses can override the strike with
`basicAttack.animation` and `basicAttackOverride.animation` respectively. Omit the field
to use the damage type default. The transformation itself uses the skill effect's
`animation`. In **Skill effects**, edit `onHitStatus.animation` separately from the attack.

Class basic attacks read the damage effect's `animation` from the class's slot-zero skill,
including when used as a fallback. They have no separate mapping in `combat-fx.json`.
Overwatch's reactive shot uses that same animation, including an explicit `null`.

`impact` paints a weapon-free collision for body, fist and shield blows; `claw` paints
parallel rake marks. `acid-spit` and `card` are projectiles. `blood-drain` uses repeated
beam tiles with pulses flowing back toward the caster. `smoke` and `summon` are target
effects; successful summons display their configured smoke or rune ring on the caster.
Their accompanying buffs and the struck target's status effects keep separate animations.

`data/combat-fx.json` owns frames, palettes and defaults for effects outside authored skill
arrays. `items` and monster/summon `basicAttacks` select a preset or `null`; `statuses` selects the default
for a status applied without an explicit animation. `outcomes` supplies heal, mana, buff,
debuff, cleanse and dispel defaults. The loader validates animation references, palettes,
frames and support placement. Non-damage support animations must use target placement and
impact timing. Missing animation fields on generated effects use the applicable defaults.

The secondary-event coverage and acceptance criteria are defined in
[technical-decisions.md §6](./technical-decisions.md#6-secondary-combat-animation-contract).

`reactions` supplies target/impact defaults for damage-over-time ticks, wounds, reflection,
counterattacks, area follow-ups, bonus damage, automatic damage and passive summons.
An explicit content override wins; `null` suppresses that event. An omitted damage-tick
override uses the status mapping, then `reactions.damageOverTime`; other secondary events
inherit their reaction default. Damage entries in `perTurnEffects`, `woundOnHit`,
`counterAttack`, `onHitAoeDamage` and equipment `autoDamage` effects accept `animation`.
Class passives use `bonusDamageAnimation` and `secondCloneAnimation` (the bonus clone).

Hexed ticks use the violet `hexed` sigil; Deep Wound uses the crimson `deep-wound` tear.
`reflect` and `counter` give returned damage and counterattacks their own impact visuals.
All reaction defaults and overrides must reference target/impact presets. Preset usage
checks include these references, including those in abilities and class passives.
In Combat Effects, **Reactive effects** edits defaults and **Reactions, devices, forms and artifacts** edits
individual status, passive, equipment, form and Artifact events. Overrides save immediately and offer
**Game default** or **No effect**. Save a new preset before assigning it. Select **Reaction**
playback to preview an overlay without a projectile approach or an automatic hit flash.

Configure a bomb on its device status with `detonation.animation` and a mine with
`stepTrigger.animation`. For example, choose `explosion` to show a blast on each hit.
Manual detonation also reads the device configuration. Use `shield.onAbsorb.animation`
for a shield's response to incoming damage.

Artifact rules store overrides on the operation. Use `animation` for attacks and
`healAnimation`, `manaAnimation` or `shieldAnimation` for the corresponding recovery
or shield gain. The editor offers only fields supported by that operation. Each field
can independently inherit the default, select a preset or suppress playback with `null`.

Each preset contains `palette` and `frames`. A frame has equal-width `rows` and integer
`offsetX`/`offsetY` cell offsets. Single-character palette keys paint cells; `.` is transparent.
`placement` is `target` (the default), `projectile` or `beam`. A frame's bottom row anchors
to the units' common baseline: `offsetY = 0` aligns it with their bottom sprite row,
negative Y lifts it and positive Y lowers it. Transparent bottom rows count toward frame
height. Increasing frame height extends it upward without moving its bottom row.
Target frames use the target's horizontal centre; projectile frames travel between the
source and target's horizontal centres on the common baseline, with their per-frame
offsets adding an authored arc or trail. Beam frames are short segments repeated
at their original cell size between those same points.
The final segment is cropped at the target; pixels, transparent gaps and thickness are never
stretched. Author matching left and right edges for continuous joins. Each animation frame
supplies its own repeating segment, editable with the existing pixel grid, palette and
Copy/Parse controls. Positive X follows the attack and
positive Y points down; incoming attacks mirror horizontally. The renderer places JSON
pixels without generating weapon or spell shapes.

`phase` is `approach` by default or `impact`. Approach frames sample the existing wind-up,
so adding frames adds detail without lengthening it. Impact frames use `ticks` (one to one
hundred reveal ticks), defaulting to their frame count. Support presets must use target
placement and impact timing. `flash.mask` remains `target`; each `flash.frames` entry has
nullable `partyColor` and `monsterColor`, and lasts one reveal tick.

The resolver records optional `LogEntry.effect` cues when healing actually restores HP/MP,
a status is applied or refreshed, a stat changes, or an explicit removal succeeds. Immune and
resisted applications have no success cue. A full HP/MP bar produces no recovery effect.
Regeneration, lifesteal, shared lifesteal and revival use recovery cues when they restore HP.
Applying a regeneration status shows its status effect; its later recovery shows the heal. A skill with
`healOnApply` shows a single opening pulse per living target, even at full HP, in place
of the status application cue. Targets in distinct slots animate on the same beat; summons
that share an owner's slot replay after the owner's cue. Later ticks use the normal recovery cue.
Damage ticks, wounds and reflected damage attach an overlay to their existing result log
only when HP is lost. Its optional `effect.damage` records that loss so the reveal can keep
the living silhouette through a lethal overlay; it does not create a direct hit or proc.
Secondary direct hits retain their existing flash and carry their own impact visual.
One successful monster-summon component emits one caster cue even when it creates several
adds. Afterimage's extra clone uses the passive's configured summon visual.
Explicitly removing a harmful status shows cleanse; removing a helpful one shows dispel.
Natural expiry does not pretend to be either. Mixed skills can show damage on enemies and
support effects on allies in the same session. Successful player and monster summons record
their configured animation on the caster; an absent or null animation adds no cue, and a
failed summon or a full monster-summon cap produces no success cue.

Replay paints area hits on each affected target. Successful support effects play in log order
on each target after their originating damage animation and flash. Different slots replay in
parallel. When several targets share a slot, their hits and support effects play in sequence so
each effect appears on the combatant it belongs to. A following attack on the same target waits for the support effect to finish
before its approach starts. Hit markers and log lines follow that target's scheduled impacts,
including when a support effect precedes the first hit. Each status cue has its own turn,
even when several statuses share the same preset or one application applies several statuses
under the same roll. Effects are not
deduplicated. Each effect finishes before the session's fear feedback; the last queued effect
extends the hold. HP snapshots update at session impact, and the battlefield slot a summon shares
shows each occupant's HP at its own scheduled impact. Misses, damage-over-time ticks, reflection and
pure overkill do not flash as direct damage. Existing logs without optional metadata remain
readable. Effects use the existing reveal clock, consume no gameplay RNG and disappear when
replay is skipped or finishes.

The **Combat Effects** tab in `bun run game-editor` edits the full configuration. Its
**Skill effects** group lists individual effects for every skill and rank, including charge
effects. Selecting an animation saves that effect immediately; save new presets first.
Every editor write to a catalog, `monsters.json` or `sprites.json` shares one queue around its
read-modify-write, so overlapping edits retain each other's changes.
Preset deletion or renaming is refused while a skill, item or status effect references it, so
change those effects first. The data editor also exposes animation on its effect rows, checked
by the same rules as the game loader. Its effect choices come from JSON. A Data Editor save sends
the entry as it was loaded; if the entry changed on disk since (for example, an animation chosen
in Combat Effects), the save is refused and the entry must be reloaded. Opening the Data Editor
tab reloads its presets and entries.
Select a frame, paint or erase cells, edit its shared palette, resize
it or change its offsets. Palette keys can be renamed; every frame using that key updates
together. Add, duplicate, delete and reorder frames; choose placement and timing for attacks,
or edit target-effect duration. **Use frame count as duration** removes the explicit `ticks`
override. Support presets retain their required target/impact settings. Flash frames have
independent nullable character/monster tints and display their fixed target mask.
**Copy frame** copies one frame as JSON; **Parse frame** reads the clipboard and validates
it with the selected effect's palette before replacing the frame. **Revert**, beside these
controls, restores the frame before the last successful parse until further edits or saving.
Invalid input leaves the draft and any available revert intact. **Paste manually** opens a
compact JSON field with **Apply JSON** for browsers where clipboard access is unavailable.

Expand **Effect mappings** to choose visuals for skill effects, items, monster/summon basic
attacks, statuses, recovery/status defaults and damage-type overrides. Search by name, ID or
effect. **Unmapped (game default)** removes an optional override, including a previously
saved one. **No effect** writes `null` only where allowed. Status and recovery choices are limited
to target/impact presets. Each authored skill effect stores its own animation; generated
effects without an explicit choice use the applicable defaults. **View**
opens the mapped preset without discarding any draft changes.

A class's first skill is edited through its effect rows, like every other class skill.
Catalog entries with a saved effect mapping cannot be deleted or given a new ID in the
Data Editor. Select **Unmapped (game default)** for the reported mapping and save first;
**No effect** still stores a reference to the entry. Edits that keep the same ID remain
available.

Create a blank preset or duplicate an existing one with a new lowercase ID. Rename updates
all mappings that reference the old ID; deletion is refused while any mapping uses it.
`thrust`, `slash` and `blunt` are required preset IDs, so their frames remain editable but the
IDs cannot be renamed or deleted. New presets preview before saving through the same renderer
as the game. Reverse direction and character/monster selectors remain available.
Selecting a frame inspects that frame on its own. Playback follows the effect's timing;
attack playback includes the target's damage flash at impact, while support playback
shows the target effect without a damage flash. A preset shared by attacks and support
effects can be previewed in either context.

All changes share one draft: switching effects or mapping groups keeps edits. **Save all
changes** sends the draft and its loaded baseline. The server reads the latest file and merges
only changed mapping rows and presets, preserving unrelated edits on disk. A concurrent change
to the same preset, mapping row or flash configuration is rejected with its location; no part
of that save is written and the draft stays available. Rename and delete are revalidated
against all references after merging. Writes from the editor are serialized.

The editor verifies a save after the server's watch-mode restart, merges unrelated saved
changes into its baseline and retains newer edits made while saving as unsaved. If those newer edits overlap a preset or mapping
changed on disk, the draft and its original baseline remain intact and the editor reports the
conflict instead of silently accepting the other version as its baseline. Preview retries
a brief network interruption during restart. Reload asks before discarding changes, and its
response cannot overwrite a draft edited in flight or a newer save.
Reload also refreshes the catalogs used by mapping search. Returning to Combat Effects
refreshes those catalogs and the preview actors while keeping the current effect draft.
Actor selections remain selected when they are still available. Saving unrelated draft
edits keeps mappings removed on disk absent, even if their catalog entries were also deleted
while the draft was open.

The row holding this panel and the Log is `UNIT_BLOCK_HEIGHT` + 2 rows tall (`src/ui/layout.ts`):
2 icon rows + 15 pixels + 3 label rows, plus the border, 22 rows in all. With the header and the
footer that leaves the Party | Dungeon | Monsters row its 16 rows of content at the 150×45 minimum <!-- docs:intent -->
(see above). The game plays best at 150×70, where the whole party and every panel is visible <!-- docs:intent -->
without scrolling.

The target list (`pickTarget`, `src/ui/targetPicker.ts`) reads the picked skill's or item's effects.
Each ally's row lists every figure the effects touch, in a fixed order: HP for a heal (a `heal`
effect, or a status that heals over time), MP for `restoreMp`, fear for a `modifyStat` on fear or a
status with `fearResistPercent`, then the stats a buff raises (`ATK`, `DEF`, `SPD`, `MAG`, `AGG` —
the unit's current value). Prayer reads `(Fear 52, DEF 11)`, Blood Pact `(10/30 MP, MAG 3)`. MP and
fear exist only on characters, so a summon falls back to HP; a cure, a debuff or an attack lists
plain HP. HP is coloured with the party panel's thresholds (`hpColorFor`), MP in the MP colour and
fear by its tier (`fearColorFor`); names and stats are not. A trailing `*` flags the most hurt
target, only when its HP is under half (`MOST_HURT_BELOW`) and the first of equally hurt targets: an
ally for a heal, an enemy for an attack or a debuff once at least two stand. Each side is read from
the effects that reach it, so a stat buff or a heal flags no enemy and Purify flags an enemy and no
ally.

The remaining panels:
- **Expedition Party** (`partyPanelLines`, `src/ui/panels.ts`): each living character takes a
  name line (chip, name, level), then an HP bar, an MP bar and a fear line (its tier label from
  tier 2, the dice count for a class with a dice hand, and the Gear or Focus held for a class whose
  passive counts one). A fallen character is one line.
  The panel reserves those rows for every character, then shares the remaining rows across
  their statuses, summons (with the actions a minion has left), Abilities and artifacts. [b] Party
  shows each character's full details. Since a short terminal has no spare rows, the action prompt
  (`pickAction`) also lists what each passive holds: Gear free and held, repairs left and the round
  lock, Focus, Grace and minion actions.
  A name-line tag appears when the party is Exhausted or Dying
  (`gameplay-decisions/03-survival-stats.md` §3). The active party boon appears on the panel's
  bottom border. Party-wide Coins and Satiety are shown in the header.
- **Monsters**: the monsters in the current fight and their HP, with a defeated one kept as
  a dead chip. The panel reserves space for each monster and its guard cues, including a
  Shell, a boss's phase and telegraph meter, or Toxicity (only while a passive builds it), before
  sharing the remaining rows across
  their statuses. [v] Monsters shows the full details. Outside a fight the panel says why
  it is empty: `ui.noMonsters` in a room without a fight, and in a combat or guard room
  `ui.roomSafe` once cleared or `ui.notEncounteredDot` before (`monsterPanelLines`).
  Each HP bar of a boss that fights in phases has its own telegraph meter (`◆` filled,
  `◇` empty).
- **Log**: beside the Battlefield, spanning its row (`UNIT_BLOCK_HEIGHT` rows inside the border),
  scrollable (`↑`/`↓`, `ScrollBoxRenderable`, sticks to the bottom).
  The box shows the **room log** — the latest 50 entries, cleared when the player enters
  another room. `[l]` opens the **run log** on its own screen (`fullLog`): the latest 500
  entries of the run, in memory only (a loaded save starts empty); only `Esc`, `↑`/`↓` and
  `Ctrl+C` work inside it. Combat rounds are revealed **by action**: each actor's turn is one
  session that stays on screen for at least `SESSION_MIN_TICKS` reveal ticks (`REVEAL_TICK_MS`
  each). Its first line appears with the highlight; its **impact** comes `IMPACT_TICKS` later,
  and only then do HP, statuses and the battlefield's numbers change and its other lines start,
  one tick apart (a session with more lines than fit lasts until its last one). Lines with no
  session (combat start, rewards, toasts) appear one per tick with no hold and apply at once.
  One clock drives everything (`RevealQueue`,
  `src/ui/revealQueue.ts`): each tick moves the log, the battlefield highlight and the displayed
  HP/MP/status/coins together in a single `App.render()` — a session's state lands at its impact,
  a line with no session's state with the line itself — so the screen is never ahead of the log.
  Any key skips straight to the end of the reveal, in one render.

The UI palette is `PALETTE` in `src/ui/theme.ts`. A class's or monster's chip
label and color come from its `style` (`{ abbr, color }`) in `data/classes.json` or
`data/monsters.json`. A new class, monster or player summon also needs its sprite in
`data/sprites.json`. The `forms` section holds sprites keyed by id that a form's `spriteId` points at (`spriteForForm`, `src/ui/sprites.ts`, which throws on an unknown id); it is drawn in place of the class sprite while the form is worn.

#### Backdrops

Behind the Battlefield's pixel art sits a painted room scene, drawn in the same one-cell pixels.
`data/backdrops.json` holds three catalogues and one render block, all read through
`src/data/backdrops.ts`:

- `bases` — a wall tile, a floor tile (each a character grid with its own palette, tiled across the
  width) and a `baseboard` colour for the row where wall meets floor. A base is the material of a room.
- `props` — small pixel-art objects (torches, pillars, an altar...) in the same grid-plus-palette
  form as a sprite, where `.` is transparent. A prop may carry a `light` (`radius`, `color`,
  `strength`) that tints the cells around it.
- `scenes` — one entry per room name: a `base` plus placed `props` (`prop`, `x`, `y`, measured from
  the left edge of the Battlefield's fixed-size content, so a scene lines up with the units however
  wide the panel is), and an optional partial `render` that overrides the global one for that scene.
  An optional `rightBase` (`x`, `base`) swaps in another base from that content column to the
  panel's right edge, for a scene whose right side is one mass that must reach the edge at any
  width (the Gatekeeper's mountain); props can't do that, since they end with the content.
- `render` — the global settings: `floorRow` (where the wall ends), `brightness` and `jitter` (a
  per-cell brightness noise that keeps flat tiles from looking printed), `edgeFade` (darkens the
  columns at both sides), `topFade`, `dimFactor` and `unitShadow`.

A room name reaches its scene through `data/room-names.json`: each entry is `{ name, backdrop }`
and `backdrop` names a scene. The loader rejects a scene that uses an unknown base or prop, a ragged
or palette-less grid, a bad colour, and a room name pointing at a missing scene. A room name with no
scene draws the plain panel, so a name can ship before its art does. A new room name needs a scene;
add both in the same change.

An event that stands outside any room names its own scene in `backdrop` (`data/events.json`). The
Gatekeeper, met at the cave mouth before the party enters, is the only one: while it is pending, the
Battlefield shows its scene instead of the first room's. The loader rejects an event pointing at a
missing scene.

`paintBackdrop` (`src/ui/backdrop.ts`) builds the picture in layers, bottom to top: the base (wall
rows above `floorRow`, the baseboard on it, floor rows below), then the props, then each prop's light
as a radial tint, then the shading. `edgeFade` darkens toward the left and right edges and `topFade`
is a brightness profile with one entry per backdrop row, so it scales every row, not just the top;
the profile can darken the rows where units stand to keep dark sprites readable against the
wall and floor. The backdrop fills the Battlefield panel's full inner width
(`battlefieldInnerWidth`), not only the fixed-size content, and is repainted when the terminal
resizes. The painted grid is cached in `BattlefieldView.backdropFor` per room name, width, content offset and dim
state, so an ordinary render does not repaint it.

`composeBattlefield` puts the units on top. Only the pixel cells of a sprite keep their own colour;
every other cell of the backdrop rows (including the icon band above the tallest sprite) takes the
backdrop colour as its background, so icons, markers and the gaps between units read over the scene.
The backdrop covers the icon band, the shared sprite frame and one row below it; the label and
status rows under each unit keep the panel colour so text stays on a flat ground. A unit shadow is
available through the `render.unitShadow` switch (`enabled`, `reachCols`, `reachRows`, `darkness`): when on,
backdrop cells within reach of a sprite are darkened. It is off by default and a scene can turn it on
through its own `render.unitShadow`.

The backdrop dims (`dimFactor`) whenever a unit is greyed during a narrated round, so the scene
steps back with the units that are not acting; `BattlefieldView.units` reports that as `dimmed`.

Art direction for a scene:

- The scene's identity (the prop that says "shrine", "sunken chamber", "ritual chamber") goes in
  the upper rows, above where regular units stand, so it reads at a glance and no sprite covers it.
- A boss scene puts its identity behind and beside the boss, not in the middle of the enemy side:
  a boss sprite covers almost the full height of its side, so a prop placed there is hidden or
  merges with it.
- Rest and event rooms draw a sprite on the enemy side too (the campfire, the treasure chest, the
  event's figure), so props near it stay low or off to the side and do not merge with it.
- No bright blue or red in a scene. The party is marked in blue and the monsters in red, and a
  backdrop that uses them blurs who is who.
- New pixel art (bases, props) is checked rendered at 1:2, the aspect a terminal cell has, never as a
  square-pixel preview; the Backdrops tab of the game editor renders it that way.

The Backdrops tab of `bun run game-editor` (`tools/game-editor/`, `backdropPreview.ts`) edits the
room-name-to-scene links, the scenes (including an event's own scene, listed under the room names,
and a scene's `rightBase`), bases and props (pixels and palette). It previews a scene with a sample
party and monsters through the same `paintBackdrop` and `composeBattlefield` the game uses, with
switches for the dimmed state and the unit shadow; the shadow switch starts at the scene's own
setting. Saving checks the file with the game's loader, including every event's scene, and rejects a
prop placed outside the backdrop (`propBoundsError`, `src/ui/backdrop.ts`).

### Key hints — where they live and how they're written

Every screen has to tell the player which keys do what. Left unmanaged this
drifts fast — the same hint ends up phrased three ways, in two different
places on screen, naming a key the handler doesn't actually accept. The rules
below exist so that never has to be re-litigated per screen.

**R1 — Body says content, footer says keys.** There are exactly two kinds of
text allowed to contain square brackets:

| Kind | Lives in | Example | Rule |
| --- | --- | --- | --- |
| **Choice line** | the main panel (body) | `  [1] Equip`, `  [Enter] Continue` | The bracket is glued to one concrete option of this screen. That is content — keep it. |
| **Key hint** | the footer bar, always | `[1-9] Item   [Esc] Back` | Any instruction about *how to press*. Never in the body, no exceptions. |

So a sentence like "Press [i] to check items." never belongs in `renderMain` —
it is a key hint and goes to `renderFooter`. Likewise a page counter drawn in
the body says `(Page 1/2)` and nothing more; the `[←/→]` that changes the page
is a key hint and belongs in the footer.

**R2 — Footer grammar is tokens, not prose.**

```
[key] Label   [key] Label   │   [key] Label
└── contextual ────────────┘   └── global ──┘
```

- Label: 1–2 words, Title Case, **no trailing period**. Never "Press a number to…".
- Separator between two hints: **three spaces** (`HINT_GAP`). Between the contextual
  group and the global group: `   │   ` (`GROUP_SEP`). Both live in `src/ui/keyHints.ts`.
- One line. No wrapping, no full stops.

**R3 — Inside a bracket there is a key name and nothing else.**

| Write | Don't write | Why |
| --- | --- | --- |
| `[{{keys}}]` in the string, `[1]` / `[1-4]` on screen | `[1-9]` hard-coded | the range is filled in per render from the option count; a fixed `[1-9]` on a 2-option screen advertises 7 dead digits |
| `[Enter]` `[Esc]` `[Ctrl+C]` `[Any]` | `[esc]`, `[ENTER]` | named keys are Title Case |
| `[i]` `[a]` `[b]` `[q]` `[s]` `[r]` | `[R]` | letter keys are spelled **exactly as `key.name` arrives** — an uppercase hint for a lowercase handler is a lie |
| `[←/→]` | `[left/right]` | the arrow pair is the one permitted two-key bracket |
| `[Esc] Back` | `[b/Esc] Back` | **one bracket, one key**. Alternate bindings keep working, they just aren't advertised. |

**R4 — Fixed order, so the eye always lands in the same place.**

```
1. select      [1-9] <what is being selected>
2. confirm     [Enter] …
3. screen-specific actions   [i] [a] [r] …
4. paging      [←/→] Page
5. back        [Esc] Back
   │
6. globals     [b] Party   [m] Memory   [j] Journal   [p] Map   [v] Monsters   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit   ([j] once its journal holds a written line, [v] only with a fight or a bestiary entry to show)
```

**R5 — Global hints are derived, never hand-written per screen.** `[q]`, `[s]`,
`[b]`, `[m]`, `[j]`, `[l]` and `[Ctrl+C]` are handled centrally in `App.handleKey` (`src/ui/app.ts`),
including where they are suppressed — `[q]` is off on `gameover`/`journalLastPage`/
`saveMenu`/`gatekeeper`, `[s]` is off on `gameover`/`journalLastPage`/`gatekeeper`,
`[b]` only opens party info from a fixed list of screen kinds, `[m]` is off only on
`skillDetail` (where its footer would not fit) and on
`fullLog`/`gameover`/`gatekeeper`/`memoryIntro`/`memory`/`abilityStore`/`abilityDetail`/`abilityHero` (`canOpenMemory`, `src/ui/keyHints.ts`), `[j]` exists once the slot's journal
holds a written line and is off on the `fullLog` to `abilityHero` screens just listed and on its own (`canOpenJournal`), but
works on `skillDetail`; it opens mid-combat too. `[p]` (`canOpenMap`)
and `[v]` (`canOpenMonsters`) each come from a fixed list of screen kinds in `src/ui/keyHints.ts`, and `[v]` also needs a fight or a
bestiary entry to show. Both lists leave out every screen whose fullest footer would then overflow the 150-column minimum:
`roomReward` for both, and `room` and `pickItemInCombat` for `[v]`; `test/keyHints.test.ts` measures each screen that offers them. The footer's global group must be
computed from those same conditions rather than typed into individual strings,
otherwise the two drift apart and the hint outlives the binding. On the log screen itself
only `[Ctrl+C]` remains in the global group: `App.handleKey` swallows every other key there,
so no save hint is shown. `globalHints()`
(`src/ui/keyHints.ts`) is that single derivation; `App.render` runs every footer
through `composeFooter()` so no screen can opt out.

Paging is the one hint no screen writes itself: `App.isPaginated()` derives it from
the same `listOf()` (`src/ui/screens/registry.ts`) that drives `←`/`→`, and
`withPageHint()` splices it in at the right spot.

**R6 — Only advertise a key that works right now.** `[Enter] Start` on character
select appears once four characters are picked, not before. `[←/→] Page` appears
only when `pages > 1`. A dead key in the footer is worse than no footer.

That applies to the digit range too, which is why footer strings carry a
`{{keys}}` placeholder instead of a literal range. Each screen resolves it from
the same data it just rendered — `connectedRoomChoices().length` for the room,
`ui.candidates.length` for targeting, the current page's item count for a paged
list — by calling `digitHint(key, count)` (`src/ui/keyHints.ts`). `digitRange`
underneath returns `"1"` for a single option (never `"1-1"`), `"1-n"` beyond
that, and `null` for none, in which case `digitHint` falls back to a hint-free
string rather than rendering an empty `[]`. Counting is deliberately left to the
screen: a central table would have to re-derive what `renderMain` already knows
and would drift the first time an option list changed.

**R7 — A choice that spends the visit asks for the same key twice.** On the temple
(`temple`, `templeDonors`) and the event-room screens except `eventExit`, a key that
commits (buy, give, pay, sacrifice, leave, fight, skip) calls `ctx.confirm(key.name)` first. The first press
only arms it: `ui.confirmPending` heads the body, and the Dungeon panel scrolls as needed to keep the pending choice visible, accounting for wrapped lines. The pending action row is gold and bold, while its Cost/Result lines keep their normal style; confirming a donation emphasizes only the selected donors. The footer
becomes `[<key>] Confirm   [Any] Cancel   │   [Ctrl+C] Quit` (`ui.footerConfirm`). Pressing the same key
again runs the action. Any other key cancels and does nothing else, which is why the
footer drops every other global hint while armed. A key that only opens or moves
between views (an offer's detail, a picker, a page) never asks. A post-action `choiceNarration` is an acknowledgement, not another confirmation: one fresh Enter continues. The armed key belongs to
the `UiState` object it was pressed on, so a screen change drops it.

**R8 — A Dungeon panel taller than its box scrolls, and its border says so.** Any screen
whose body runs past the Dungeon panel can be moved with Shift+↑ and Shift+↓ (handled in
`App.handleKey` ahead of the log panel, which keeps the plain arrows) or the mouse wheel. While text is
out of view, the panel's bottom border reads `ui.panelMainMoreBelow` or `ui.panelMainMoreAbove`,
the same way the Log panel's title names its scroll keys (`showMainScroll`, refreshed on every render and
on every wheel event). The footer never carries it: it shows up only on screens that overflow, and a
footer already near the 150-column minimum would lose its global hints.

#### Mapping — contextual part per screen

The global group is appended automatically, so the table lists only what each
screen contributes.

| `ui.kind` | Contextual footer |
| --- | --- |
| `room` | `[1-n] Move   [i] Items   [a] Artifacts` — n = exits from this room; `[i]` drops when the bag is empty (`ui.footerRoomNoItems`) |
| `rest` | `[1-3] Choose   [Enter] Leave` — `[1-4]` when the Merchant's Runner is there (Trade); once the rest action is taken, `[Enter] Leave`, or `[4] Trade   [Enter] Leave` with the runner |
| `temple` | `[1-2] Choose   [Enter] Leave` — Give blood and Ask a boon; a locked action keeps its digit and refuses it |
| `templeDonors` | `[1-n] Choose   [Enter] Give   [Esc] Back` — n = party size; a digit toggles that member, and one the temple will not take is refused |
| `choiceNarration` | `[Enter] Continue` — acknowledges the resolved event or temple choice once |
| `eventExit` | `[1-n] Choose   [Enter] Leave without a word` — n = the answers shown; `[Enter] Leave` alone when the event has no reflection this visit |
| `runnerNotice` | `[Enter] Continue` |
| `runnerShop` | `[1-n] Buy   [r] Refresh   [x] Sell   [t] Barter   [Enter] Leave` — n = offers left; `[r]` drops once refreshes run out, `[x]` when nothing is sellable, `[t]` when no trophy trade is left |
| `runnerBarter` | `[1-n] Trade   [Esc] Back` — n = trophy trades left |
| `runnerSell` | `[1-n] Sell   [Esc] Back` — n = items on this page |
| `pickAction` | `[1-2] Action` — "Use item" stays listed (tagged) even with an empty bag |
| `pickSkill` | `[1-n] Skill   [Esc] Back` — n = the actor's skills |
| `skillDetail` | `[Enter] Use   [Esc] Back` |
| `pickForm` | `[1-n] Shape   [Esc] Back` — n = the shapes the skill offers, minus the one the caster is in (Change of Skin) |
| `pickCommandMinion` | `[1-n] Minion   [Esc] Back` — n = minions the Summoner can Command |
| `pickCommandSkill` | `[1-n] Skill   [Esc] Back` — n = the minion's signature skills |
| `pickItemInCombat` / `pickItemOutOfCombat` | `[1-n] Item   [Esc] Back` — n = items on this page |
| `pickTarget` | `[1-n] Target   [Esc] Back` — n = candidates |
| `roundResolved` / `combatOver` | `[Any] Continue` |
| any screen, while a combat round is being revealed | `[Any] Skip` (`ui.footerSkipReveal`) |
| `itemDetail` / `artifactDetail` | `[1-2] Choose   [Esc] Back` — `[1] Back` alone on the back-only views |
| `artifactMenu` | `[1-n] Artifact   [Esc] Back` — `[Esc] Back` alone when nothing is equipped |
| `artifactDecision` | `[1-2] Choose` — `[1]` alone when the artifact is forced-equip |
| `artifactDecisionPickCharacter` | `[1-n] Character` — n = party size |
| `artifactDecisionPickReplace` | `[1-n] Artifact` — n = the character's non-cursed artifacts |
| `roomReward` | `[1-n] Details   [Enter] Continue` — n = entries on this page; `[Enter] Continue` alone when only Stardust is listed |
| `campPrompt` | `[1] Camp   [Enter] Skip` |
| `eventArtifactShop` | `[1-9] Choose   [r] Refresh` (the `[r]` drops once the visit is out of refreshes; the offer detail shows `[1-2] Choose   [Esc] Back`) |
| `eventHpGamblePickPayer` | `[1-n] Character` — n = party size |
| `eventFortuneExchangePickArtifact` | `[1-n] Artifact` — n = artifacts on this page |
| other `event*` | `[1-n] Choose` — n counts the options that event actually offers (a forced guardian fight drops to `[1]`) |
| `campReflection` | `[1-n] Choose` — n = the answers shown (3, or 4 when a conditional answer applies) |
| `floorMilestone` | `[Enter] Continue` |
| `endingCheckpoint` | `[1-n] Choose` — 1, 2 or 3 by `endingCheckpointMode` |
| `founderDialogue` | `[1] Continue` |
| `gatekeeper` | `[1-2] Choose`, then `[1] Take` (the map) once answered, then `[1] Move` once it is taken (no `[q]`/`[s]` until the party is inside) |
| `characterInfo` | `[1-n] Character   [Esc] Back` — n = party size + living minions |
| `floorMap` | `[Esc] Back` |
| `monsterInfo` | `[1-n] Monster   [Esc] Back` — n = monsters in the fight, fallen ones included |
| `bestiary` | `[1-n] Details   [Esc] Back` (+ `[←/→] Page`) — n = entries on this page; `[Esc] Back` alone on an entry |
| `saveMenu` | `[1-3] Choose   [Esc] Cancel` |
| `gameover` | `[n] New Run   [Esc] Main Menu` — `[Enter] Last page   [n] New Run   [Esc] Main Menu` when the ending showed journal echoes |
| `journalLastPage` | `[Esc] Back` |
| `journalPickup` | `[Enter] Read it` on the first screen, `[1-2] Choose` (their page) or `[1-3] Choose` (a line read differently), `[Enter] Continue` on a reading that can't be taken |
| `memoryIntro` | `[Enter] Continue` |
| `memory` | `[←/→] Page   [Esc] Back` (`[←/→]` only with more than one page) |
| `memoryFull` | `[1-n] Choose` (+ `[←/→] Page`) — n = rows on this page |
| `restStop` | `[1-2] Choose   [Enter] Go on` |
| `exchangeArtifact` | `[1-n] Choose   [Enter] Back` (+ `[←/→] Page`) — n = Artifacts on this page; `[Enter] Back` alone when no one wears one |
| `exchangeHero` | `[1-n] Choose   [Enter] Back` — n = living heroes other than the wearer |
| `exchangeReturn` | `[1-n] Choose   [Enter] Back` — n = the taker's non-Cursed Artifacts, plus Nothing with an empty slot |
| `abilityStore` | `[1-n] Choose   [Enter] Back` (+ `[←/→] Page`) — n = abilities on this page |
| `abilityDetail` | `[1-3] Choose   [Enter] Back` |
| `abilityHero` | `[1-n] Choose   [Enter] Back` — n = living heroes |
| `journalDeduction` | `[1-2] Choose` on a find (look / move on); `[Enter] Continue` on a notice of fragments that open no scene; `[1-n] Write` on a scene — n = the readings offered plus leave-unwritten, or keep/strike on a line already written |
| `journal` | `[←/→] Page   [Esc] Back` (`[←/→]` only with more than one page) |
| main menu, waiting for a key | `[Any] Continue` |
| main menu, choosing | `[1] Start   [2] Continue` (`[2]` only when a slot holds a run or an ended one) |
| party select, browsing | `[Enter] Pick   [←/→] Browse   [Esc] Back` (`[Esc] Main Menu` on New Run, `[Esc] Undo` once a recruit is in the party) |
| party select, choosing the recruit's ability | `[1-n] Choose   [0] Skip   [Esc] Back` (+ `[←/→] Page`); `[0] Skip   [Esc] Back` when the page is empty; `[1-n] Choose   [Esc] Back` (+ `[←/→] Page`) until the slot's starters are chosen |
| slot select | `[1-n] Choose   [Esc] Back` — New Game lists all 5 slots, Continue only the ones holding a run or an ended one |
| slot select, overwrite confirm | `[1] Overwrite   [Esc] Cancel` |

The three pre-game screens (`src/ui/mainMenu.ts`, `partySelect.ts`,
`saveSelect.ts`) run outside `App` and own their layout, so
they carry their own footer element — but it is bottom-anchored and uses the
same grammar, so the hint line never moves between screens.

#### Adding a new screen

1. Write the option lines in `renderMain` with `  [n] Label` prefixes — content only.
2. Write **one** contextual footer string in `data/strings.json` following R2–R4.
   Use `[{{keys}}]` for the digit range, and do not list `[q]`/`[s]`/`[b]`/`[m]`/`[Ctrl+C]`
   there; R5 adds those.
3. Return `digitHint(key, <options on screen>)` from the screen's `renderFooter`
   and give the `ui.kind` its entry in `SCREENS` (`src/ui/screens/registry.ts`): keys, content,
   footer, where `[Esc]` leads and the list `←`/`→` page through. A kind without an entry fails the typecheck.
   If `[b]`, `[p]`, `[v]`, `[m]`, `[j]`, `[q]` or `[s]` should behave differently there, edit the kind lists in `src/ui/keyHints.ts`.
4. Check every bracket against the `key.name` its handler compares — that check
   is what R3 exists for.

Bracketed segments are styled by `highlightKeyHints` (`src/ui/theme.ts`), which
renders `[...]` bold in the accent color and the rest dim; the grammar above is
what makes that styling read as a consistent row of keycaps.

#### Enforcement

`test/keyHints.test.ts` lints every footer string in `data/strings.json` against R2
and R3 — no prose, no trailing period, `[key] Label` shape, one key per bracket —
and asserts the global-hint sets, the page-hint placement and that the room screen
renders its `[i]`/`[a]` hints in the footer rather than the body. A new footer
string is covered automatically as long as its key starts with `ui.footer`/`ui.hint`
or is added to that test's catalog list.

It also drives a whole run headless and asserts no frame ever shows an unresolved
`{{keys}}` or an empty `[]` bracket — the two ways a missed `digitHint` call would
surface.

## 🔄 Docs sync

Docs under `docs/` quote tables and numbers that live in `data/*.json`. Nobody keeps those copies in step by hand: `bun run docs:sync` does, and `bun test` fails (`test/docsSync.test.ts`) when a doc is out of step, so a rebalance cannot slip through. After editing the JSON, run it and commit what it rewrites.

It checks four things:

- **Pairs.** A backticked field path followed by parentheses that open with a number, such as `` `section.field` (value) ``, is compared with the config, and the number is rewritten when it differs. Only a number the parentheses open with counts, after an optional `≈`; one inside a sentence is not a value. A percentage may have a space before the sign. A percentage is read by the field's name: a `…Percent` field stores whole percents and is written as that number with a percent sign, any other field stores a fraction and is written as its percentage. Name a new config field to match, and call a stored fraction `…Fraction` or `…Chance`, never `…Percent`; `test/docsSync.test.ts` fails when a `…Percent` field holds a fraction. The path starts at a top-level key of `data/balance-config.json`; prose that quotes a value writes the whole path, and a bare field name with a value is not checked. A pair on a field that holds an object or a list cannot be compared and is listed as `unchecked`.
- **Generated blocks.** A table between `<!-- docs:begin NAME key=value -->` and `<!-- docs:end -->` is written by the generator `NAME` (`tools/docs-sync/generators/`) from the data and the game's own helpers. Never edit between the markers, and keep explanation outside them: a block holds data only, so a table that mixes data with prose is split.
- **References.** Every `docs/<name>.md` path, and every bare `NN-name.md` name, written in `src/`, `test/`, `tools/`, `CLAUDE.md`, `README.md` or the docs must name a file that exists. This one is reported, not fixed.
- **Coverage.** A number in prose that equals a value in `data/*.json`, and is neither a pair nor inside a block, may be a hand-kept copy. `bun run docs:sync --coverage` lists them and changes nothing. A decimal or a number above 100 always counts; a whole number up to 100 counts only when a field name or entry id that holds that value is within a few words of it. The count per doc is recorded in `tools/docs-sync/coverage-baseline.json`: a doc that gains one fails the check, and one that loses one asks for the baseline to be lowered, which `bun run docs:sync` does. A doc missing from the file, or the file itself, counts as zero; a file that is not valid JSON, or not an object of counts, is reported as a finding and never overwritten. Fix a hit by writing it as a pair, generating it, or describing it in words. A line that ends with `<!-- docs:intent -->`, and a section between `<!-- docs:intent-begin -->` and `<!-- docs:intent-end -->`, are left out: use them for a record of reasoning, whose numbers are as of the decision, or for a figure that is not a copy of the data. A begin without its end would exempt the rest of the doc, so an unpaired marker fails the check.

A code fence that is never closed is reported too, because everything after it would count as code and go unchecked.

The generators live in `tools/docs-sync/generators/`; `generators/index.ts` lists them. A generator that shows an effect, an ability, an artifact or a status uses the game's own text for it where one exists. To add a generator: write a `GeneratorSpec` in `tools/docs-sync/generators/` that returns a `DocTable` (columns and rows; `format.ts` prints a value from the data with `formatNumber`, a computed one such as an odds weight with `formatRounded`, and a field that may hold an object or a list with `showValue`), register it in `generators/index.ts`, add what it reads to `DocsData` and `loadDocsData`, test it on made-up data in `test/docsSyncTool.test.ts`, then put the marker in the doc and run `bun run docs:sync`. The tool's own tests carry no real balance numbers, and a test that needs the name of a doc that does not exist builds it from two strings, because the reference check also reads `test/`. If a merge conflict lands inside a block, take either side and run `bun run docs:sync`.

## 📁 Code structure

```
data/                  # design data as JSON — see "Design data" above
  classes.json
  monsters.json
  monster-skills.json
  status-effects.json
  items.json
  artifacts.json
  events.json
  camp-reflections.json
  religions.json
  room-names.json
  backdrops.json
  floor-milestones.json
  journal.json
  personalities.json
  barter.json
  abilities.json
  summons.json
  monster-races.json
  monster-traits.json
  growth-weights.json
  level-growth.json
  balance-config.json
  sprites.json
  strings.json
src/
  types.ts            # re-exports every runtime type below; the rest of the code imports types from here
  types/
    base.ts             # Id, SurvivalStats, CoinFlip
    skills.ts           # skills, skill effects, summon casts, status effects
    characters.ts       # characters, classes, passives, forms, religions
    monsters.ts         # monsters, archetypes, races, AI rules, phases, shells
    items.ts            # items, artifacts, abilities
    events.ts           # events, reflections, choice narration
    journal.ts          # journal pages, fragments and echoes, personalities
    combat.ts           # CombatState, summons, queued actions, the combat log
    state.ts            # GameState, floors and rooms, shop offers
  data/                # loaders for data/*.json + build logic (spawnMonster, floor layout generation, ...)
    classes.ts          # data/classes.json loader — getClass, getSkill
    monsters.ts          # data/monsters.json + data/monster-skills.json loader — spawnMonster, getArchetype, getMonsterSkill
    forms.ts             # data/forms.json loader — getForm, and what a worn form lends its wearer
    statusEffects.ts     # data/status-effects.json loader — getStatusEffect
    items.ts             # data/items.json loader — getItem, rollItemDrop
    floorMilestones.ts   # data/floor-milestones.json loader — pickFloorMilestoneOmen (depth bands, no repeats, each line shown by its maxFloor)
    journal.ts           # data/journal.json loader — validateJournal (ids, 2+ directions, gates and their cycles, sources, echoes, personality lines)
    personalities.ts     # data/personalities.json loader — validatePersonalities (condition kinds, every class's personalityId)
    barter.ts            # data/barter.json loader — getBarterEntry (checks every trophy has an entry)
    shopStock.ts         # rollShopOffers/rollBarterOffers — the Runner's stock and barter offers, tier odds by floor depth
    artifacts.ts         # data/artifacts.json loader — getArtifact, rollArtifact/rollArtifactWithMinRarity/rollArtifactOrCursed, rollArtifactRarity + pickArtifactOfRarity; rarity weights come from `artifacts.anchorWeights` in balance-config, shifted by depth (artifactRarityWeights over the shared tierWeightsByDepth curve)
    events.ts            # data/events.json loader — getEvent, rollEvent
    religions.ts         # data/religions.json loader — getReligion, religionOf(character); refuses a class naming an unknown religion
    reflectionCatalog.ts # the reflection catalog rules (catalogRuleErrors, stanceSpreadErrors) and effectAmount; the event and Camp Reflection loaders run them
    floor.ts             # createFloor(rng, depth) — builds a Floor from a generated layout + spawns rooms/monsters; rollGuardPair draws the elite pair
    floorPatterns.ts     # generateFloorLayout(rng, depth) — floor shape, room types and unknown rooms; validateFloorLayout checks every rule
    levelGrowth.ts        # growthBonus(stat, level)/growthBonusForDepth by tier + elite/boss coefficients + expTiers
    balanceConfig.ts      # shared balancing constants, read from data/balance-config.json
    currency.ts            # rollCoinDrop(monster, rng) — Cursed Coin amounts by monster power tier
    strings.ts            # UI text loader from data/strings.json
    abilities.ts          # data/abilities.json loader — getAbility, getAbilityAtLevel, abilityPool/rollAbility (elite/boss drops from the guard's pool, with deeper guards' Rares lent to lower floors, skipping abilities that can take no more copies), effect text
    backdrops.ts          # data/backdrops.json loader — parseBackdrops validates bases/props/scenes against the room names and events; sceneForRoomName, sceneById
    roomNames.ts          # data/room-names.json loader — roomNamePool, backdropIdForRoomName
    summons.ts            # data/summons.json loader — getSummonArchetype, getSummonSkill, getSummonCast, assertSummonDataConsistent
    monsterRaces.ts       # data/monster-races.json + data/monster-traits.json loader — resolveRaceProfile (race + subRace + traits), assertRaceDataConsistent
    growthWeights.ts      # data/growth-weights.json loader — GROWTH_WEIGHTS (per-class growth multipliers)
    loreExposure.ts       # LORE_EXPOSURE_EVENT_IDS, campReflectionTier (thresholds from balance-config), the Camp Reflection prompt/answers from data/camp-reflections.json
    endings.ts            # ending checkpoint and founder floor depths, endingCheckpointMode, leaveTriggered
  engine/              # pure logic (rng, party, resolver, combat, survival, dungeon, floorGraph, artifacts, save, migration, game) — testable without the UI
    party.ts             # character creation/stats, the Artifact equip/discard/replace decision flow (grantArtifact, resolveArtifactEquip, discardPendingArtifact)
    forms.ts             # puts forms on and takes them off — wearShape, wearOverlay, leaveForm, tickOverlay
    survival.ts           # fear, satiety and Faith mechanics: room-entry drain and Faith decay, the Faith factor on fear gains, Exhausted/Dying, Camp, rest room actions (Eat and drink, Talk, Pray)
    temple.ts             # the temple room's actions: Give blood (bloodGift), Ask a boon, Leave; templeActionsAvailable
    choiceNarration.ts    # captures event/temple source scenes, resolves semantic cases and actual result details for the saved pendingChoiceNarration
    reflection.ts         # reflection answers: conditions, shown answers, rolling an outcome, applying effects (the catalog rules are re-exported from data/reflectionCatalog.ts)
    journal.ts            # journal rules: conditions, fragment grants (no rng), the deduction queue, auto-strike, tear-out on a wipe
    migration.ts           # upgrades a GameState loaded from an older save to the current shape (see save.ts). A save loads if its version is an x.y.z version from `OLDEST_LOADABLE_SAVE_VERSION` (`save.ts`) up to the current app version. `VERSION_MIGRATIONS` holds one step per release that changed what a saved value means, oldest first; a save runs every step newer than its own version, in order, before the shape backfills (1.1.1 and 1.2.0 each rescale `partyExp` to that release's EXP curve, keeping the level and the share of the way to the next one, so a release that changes `expTiers[]` freezes its curve in `migration.ts` and adds a step, and `test/save.test.ts` fails until it does; 1.2.0 also remaps the class id `vanguard` to `knight`, renaming a character still carrying the old class name and the retired-character class; 1.2.1 renames two rooms on the saved floor, whose backdrop is found by name). A release that changes a saved value's meaning adds its step there; a release that changes nothing needs no step. Renamed ids are not remapped by default: whatever a loaded save still holds under an id that has left the catalog (inventory counts, statuses on units and in log snapshots, summons of an unknown archetype, queued actions, cooldown/use counters) is dropped, not carried over, so a release that renames an id an allowed version can hold remaps it in its step
    events/               # 1 file per event room (merchant, bloodAltar, cursedShrine, twinAltars, sacrifice, gamblingDen, hermit, collapsedFloor, guardianFight, guardPair, openChest) + shared.ts (helpers shared across event rooms)
    events/gatekeeper.ts  # the opening Gatekeeper (not an event room): the toll answer and the blessing's room count
    events/runner.ts      # the Rest-room Merchant's Runner (not an event room): rollRestRunner, shop purchase/refresh, buyback
    events/barter.ts      # his trophy-for-buff barter: runnerBarter, and applyPendingBarterBuffs when the floor's elite/boss fight begins
    game.ts               # the Game class: every action the UI can take, floor changes, endings and the writes of the journal and ability Memory to the profile
    newRun.ts             # createRun: the party, floor 1 and the starting GameState
    victoryRewards.ts     # grantVictoryRewards: satiety, EXP, drops, coins and the event outcome after a won fight
    memory.ts             # the rules of ability Memory: held copies and capacity, merging, the price of a change, letting go, paying a guard or an elite pair's chest once, settling a drop that found no room; pure, changes only the memory it is given
    resolver.ts           # resolveSkillEffect, reflect and revive on a hit, the end-of-round ticks; re-exports the public functions of the 4 modules below
    actors.ts             # what a character, monster or summon is, fear tiers and their penalties, ResolveContext
    damageMath.ts         # hit, crit, mitigation, race and status multipliers
    statuses.ts           # applies, stacks, removes and expires a status effect, and undoes its stat changes
    statusRoles.ts        # whether a status helps or harms, and which turn countdown it follows
    logSession.ts         # LogSession builder: runInSession/runTicksInSession tag each actor's turn (or tick block) and note who it attacked/debuffed/buffed/healed
    combat.ts             # startCombat, the turn order and resolveRound; re-exports the public functions of the combat modules below
    combatRefs.ts         # actors by ref, the living and targetable ones on each side, state snapshots
    combatQueue.ts        # the command phase: which skills, items and orders are usable, and queueing them
    combatTurns.ts        # a character's or summon's turn, channels
    combatCast.ts         # applySkillEffects step by step, stacks, what follows a death
    abilityFight.ts       # what a hero's ability does in a fight: cast power, MP prices, lifesteal, held and shared statuses, the afterimage, the quarters of HP enemies lose, and the fight's memory of earlier actions, dodges and pack hits
    abilityFollowUp.ts    # what a hero's ability adds to an action of theirs once it is over
    abilityCounters.ts    # a hero's ability counters: filling, limits, spending, what is shown
    abilityStrikes.ts     # hits and blasts an ability deals by itself, and an action done again
    abilityAnswers.ts     # what a hero's ability does once an enemy's action is over
    abilityShell.ts       # a hero's stone shell: forming, breaking into shards, growing back
    abilityEffects.ts     # the effects a hero's ability and Artifacts declare, and the stat boosts among them
    abilitySaves.ts       # holding a falling hero at 1 HP for a counter
    abilityWeb.ts         # Threads on enemies and the web that closes on them
    abilityDrill.ts       # the drill's positions, its Guard and Mend
    abilityOrders.ts      # the order one hero's action leaves for the next
    abilitySeals.ts       # the shields set as a round begins, their ward and their breaking
    abilityPull.ts        # the enemy pulled in as a round starts, and statuses drawn from allies
    combatHits.ts         # one hit: damage, dice, resist rolls, counters
    combatSummons.ts      # summons from cast to departure, for the party and for monsters
    combatDevices.ts      # bombs on a bearer and mines on the field
    echo.ts               # clones repeating their owner's attack, and the bonus clone
    dice.ts               # a cast's face and die, the dice hand and its commands
    combatHooks.ts        # passive/on-hit hook helpers read by combatHits.ts and combatCast.ts (class passives that don't apply a status effect)
    partyResource.ts      # the party resource a passive declares: start, gain per cast, drain per monster hit, fear absorption, power per point
    monsterAI.ts           # monster turn flow: fill the telegraph meter and release it when full, enter a phase, filter/score/pick a skill, pick targets (pickMonsterAction, pickTargets)
    monsterAiRules.ts      # pure predicate evaluation and target scoring for aiCondition/weightRules/targetRules
    monsterShell.ts        # the breakable-shell state machine (formShell, shellAdjustedDamage, noteShellHit, advanceShellAfterOwnTurn)
    paths.ts                # save-directory/file path resolution
    interception.ts         # interceptTarget: the `interceptsForSource`, Watchful and clone redirects of a monster's single-target hit
    protection.ts           # weakestAlly, damage sharing and wound grace (protection passives)
    monsterBars.ts          # a boss that fights in HP bars: barsOf, advanceBar (next bar at full HP, meter set on entry)
    devMode.ts              # DEV_MODE, false only in the release binary (`__DEV__` defined by bun run build)
    profile.ts               # run/profile-level stats tracked across saves
  ui/theme.ts          # color palette + StyledText helpers (chips, HP/fear-based coloring)
  ui/sprites.ts        # loads pixel-art sprites from JSON + renders them into a fixed frame
  ui/bigText.ts        # hand-written block font for the title screen
  ui/mainMenu.ts        # title screen, waits for any key before booting the App
  ui/partySelect.ts    # building the party at the start of a new game: browse the roster one class at a time, pick 4 different classes, choose each recruit's Ability
  ui/saveSelect.ts      # slot select for New Game / Continue
  ui/layout.ts          # panel and slot sizes, text wrapping and block merging shared by the panels
  ui/revealQueue.ts     # RevealQueue: the single clock pacing the combat log by session and driving the battlefield highlight
  ui/battlefieldFocus.ts # greying of bystanders, role icons and the icon band above the sprites
  ui/floorMap.ts        # the whole-floor map the Battlefield shows on the room screen, drawn from the room graph (the `[p]` viewer reuses it without exit digits)
  ui/targetPicker.ts    # the target list rows: coloured HP/MP/fear, the stats a buff raises, the most-hurt `*`
  ui/pagination.ts      # page sizes and the shared paged-list helpers
  ui/effectLine.ts      # the effect-line formatter shared by the rest room, exit scene and Camp Reflection: statEffectText, formatEffectLine, answerLines
  ui/state.ts           # UiState union + the state shared across screens
  ui/app.ts            # App: the keys every screen shares, the log, and one render pass over the panels; only reads/writes through Game
  ui/appLayout.ts       # buildAppLayout: mounts the OpenTUI boxes of the run screen
  ui/battlefieldView.ts # BattlefieldView: the units over their backdrop with combat effects on top, or the floor map, with their caches
  ui/panels.ts          # the header, Expedition Party and Monsters panels as text lines
  ui/confirmPrompt.ts   # highlights the choice waiting for a second press
  ui/uiSync.ts          # nextUiState: the screen the game's state calls for, most urgent pending scene first
  ui/combatReveal.ts    # CombatReveal: replays a fight's new log lines beat by beat, with the HP, statuses and party stats each beat shows
  ui/screens/           # 1 module per screen (room, combat, artifacts, artifactDecision, camp, events, rewards, inventory, save, log, gameover, campReflection, temple, choiceNarration, runner, characterInfo, context, ending, floorMilestone, founderDialogue, memory, memoryFull, restStop (the stop and the Artifact exchange), abilityStore (merge, let go and change abilities), floorMapView, monsterInfo, gatekeeper, journal) — handleKey/renderMain/renderFooter; registry.ts maps each UiState kind to its screen
  main.ts              # actual entry point (createCliRenderer → mainMenu → partySelect/saveSelect → App)
wiki/.vitepress/theme/
  Catalog.vue          # Filter, sort, compare and restore listings from the URL.
  Compare.vue          # Compare game attributes across selected entries in a dialog.
  search.ts            # Rank public results by name, effect and body text.
  WikiSearch.vue       # Search public records from the generated lookup index and remember recent selections locally.
tools/
  game-editor/          # dev tool: sprites, backdrops, stat/balance rebalancing, damage/skill preview, and CRUD for monsters/artifacts/items/status effects/monster skills (bun run game-editor)
  wiki/                 # Generates the player wiki, reference links and sprites for VitePress from game data.
                        # catalog.ts: searchable records, public text and Markdown slots for each listing
                        # abilities.ts: the wiki entry of each ability, with the numbers of every level, its guards, classes and statuses
  docs-sync/            # dev tool (bun run docs:sync): keeps the docs in step with data/*.json — pairs (checked against data/balance-config.json), generated blocks, the reference check and the --coverage check
  dev-save-dump/        # dev tool (bun run dump-save, dev mode only): server.ts + index.html write a devDump save at any level/floor/room (the Room list takes `temple`, which rolls the floor with the temple chance raised to certain)/Faith/event; applyDump.ts (also used by random-play to start runs mid-dungeon)
  curve/                # dev tool (bun run curve): bench.ts (guard cases, real engine fights, statistics, comparison with another run, the check's rules), run.ts (CLI, --check), comment.ts (the pull request comment)
  random-play/          # dev tool (bun run random-play): bot plays seeded runs through the headless UI — checks.ts (pure checks), team.ts (teams and their key policy), curve.ts (level by depth, first guard floors, guard and survival tallies), bot.ts (one run), evidence.ts (screen keys, PNGs, manifest and the evidence comment), report.ts (report.html), run.ts (CLI)
test/
  engine.test.ts       # floor layout (every room reachable, one guard room, monsters only in combat rooms), level-1 character skills, and the plural forms in data/strings.json
  ui.test.ts           # headless UI tests via simulated keyboard input: screens, paging, the post-victory artifact-decision/camp/floor-advance ordering (also across a reload) and the panel layout
  randomPlay.test.ts   # the random-play tool's checks, report rendering and screen evidence, plus one short bot run
  curveBench.test.ts   # the guard bench's statistics, cases, stopping rule and comparison with another run, the curve check's rules, and the pull request comment
  character-skills.test.ts # per-class skill ranks, queued-action refund, conditionalBonus/lifesteal/accuracyPenalty effects
  roomScript.ts        # playRoom: plays one combat room from a script (who acts on whom each round, forced rolls, log lines, what each actor holds, the artifacts heroes wear, the `stats` and `mocks` that keep it independent of the balance) and throws at the first difference
  roomScenario.test.ts # the script runner itself: a room cleared turn by turn, clones and minions, and the scripts it must refuse
  roomCombos.test.ts   # class combos played as rooms
  roomResources.test.ts # Focus, Gear, Toxicity, Grace, Sacred Flame, Dice and artifact uses and cooldowns over several rounds
  combat-ranks.test.ts # combat round structure (command + speed-ordered execution) and aggro-weighted targeting
  resolver.test.ts     # the shared SkillEffect resolver + status-effect cleanup when a room is cleared
  accuracy.test.ts     # the hit curve, the hit roll and the debuff bonus from accuracy
  status-effect-timing.test.ts # turn-countdown timing per status category (DoT/HoT, stat modifiers, "special" effects like stuns/on-hit riders)
  monster-skills.test.ts # Elite/Boss skill kits, regular-monster skills, and AI patterns (incl. the low-HP self-skill bias), end-to-end
  artifact-effects.test.ts # the Artifact equip/discard/replace decision flow, effect hooks, Exhausted stat math, fear-relief quick-win rules
  items.test.ts        # consumable item effects and usage
  events.test.ts       # every event room's mechanics, incl. Merchant Refresh and the Gambling Den's 4-round coin state machine
  survival-currency.test.ts # Camp, coin-drop ranges by monster power tier, save-file migration from a pre-rework save
  save.test.ts         # save version blocking, save-state validation, slot read/write/delete, playtime carry-over
  sprites.test.ts      # per-sprite dimensions/palette + renderSpriteInSlot behavior
  bigText.test.ts      # block font: every glyph has consistent width per row
  floorPatterns.test.ts # property-based test for generateFloorLayout: route, lane and unknown-room rules over many seeds and depths, validator
  floorMap.test.ts     # floor map: the approved mockup renders exactly, column alignment, width bound, old-save floors, unknown rooms
  viewers.test.ts      # the viewers: [p] floor map on the Battlefield, [v] monster info and bestiary in the Dungeon panel, the profile's seen-monster list
  levelGrowth.test.ts  # monsterDepthBuffPercent: its floor brackets, the increment that keeps applying past the last one, and the per-stat coefficients
  docsSync.test.ts     # the real docs against the real data: red after a rebalance until `bun run docs:sync` has rewritten them
  faith.test.ts        # Faith: decay on first entry, the fear-gain factor, header and torch
  religions.test.ts    # the religions' data shape and every class naming one
  temple.test.ts       # the temple room: placement, actions, the boon's stats and recovery
  reflection.test.ts   # reflection effects, conditions, rolls, shown answers and the catalog rules over every event
  campReflection.test.ts # Camp Reflection tiers, answers and effects
  abilityStrikes.test.ts # hits and blasts an ability deals by itself, and actions done again
  abilityAnswers.test.ts # what abilities do once an enemy's action is over
  abilityShell.test.ts # the stone shell: forming, breaking, shards, growing back
  docsSyncTool.test.ts # the docs-sync tool itself (pairs, blocks, references, the shop-odds and religions generators) on made-up data
```

`test/setup.ts` turns random temples off (`withTempleChance` turns one on) and makes accuracy neutral: every gap hits for certain and accuracy adds no debuff chance, so a forced roll means only what the test says. A test about accuracy calls `pinAccuracy` (`test/helpers.ts`), which pins its own `combat.accuracy` section; `withConfiguredAccuracy` (`test/setup.ts`) restores the shipped one for a check against the shipped values, such as the docs check.
