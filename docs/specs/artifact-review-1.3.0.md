# Full Artifact Gameplay Design Review — 1.3.0

> Historical review: the observations below describe the rules at the time of review. The current approved grade 0 and +1 mechanics are in the linked rework and Forge specifications; examples and conclusions here may no longer apply.


Coverage: **101/101 Artifact IDs**, each individually assessed by a subagent. Groups: **54 Common/Rare**, **33 Unique**, **14 Epic**. Every entry has purpose, actual class/skill evidence, a possible catalog-supported scenario, a mechanical marginal benefit, a competing-slot distinction and an explicit assessment.

Canonical mechanics: [Artifact rework spec](artifact-rework-1.3.0.md).
Forge eligibility and grade1 changes: [Post-boss Forge specification](artifact-forge-1.3.0.md). This review describes grade0; removed static stats are not reintroduced by forging.

This is repository-grounded design analysis, not an implemented Artifact rework or a playtest. Numerical examples are deterministic calculations from actual data and proposed rules, not observed wins, frequencies or optimal-loadout claims. Encounters cited exist in the catalogs; generation does not guarantee them in every room.

The individual sections retain the subagent's finding against the rule it reviewed. When a finding led to a repair, **Final disposition** and **Current mechanism** state the applied result. An original CHANGE verdict is a documented reason for the applied correction, not an unresolved recommendation. KEEP can include explicit compatibility limits; a niche item need not fit every roster.

## Coverage and evidence

| Review group | Individually assessed IDs | Evidence requirements |
|---|---:|---|
| Common/Rare | 54 | Purpose, real class/skill fit, encounter/room, marginal benefit, slot distinction, verdict |
| Unique | 33 | Same six fields; midgame growth/status/turn-order checks |
| Epic | 14 | Same six fields; late-game cost thresholds, summon lifecycle, meaningful cooldown recovery |
| Total | **101** | No missing or repeated identity |

Repository HEAD used for source evidence: `b706d98067b76cfea095576de04ce5a172f5ce2b`. The design files are workspace changes; this hash identifies the underlying gameplay source, not a commit containing this report. Source checksums at report assembly appear below so data changes can invalidate examples explicitly.

### Shared source anchors

- [Classes](../../data/classes.json), [status effects](../../data/status-effects.json), [summons](../../data/summons.json): actual skill ranks, flags, targeting, costs, durations and summon actions.
- [Monsters](../../data/monsters.json), [monster skills](../../data/monster-skills.json), [races](../../data/monster-races.json): possible encounters, attacks, buffs and resistance limits.
- [Combat](../../src/engine/combat.ts), [resolver](../../src/engine/resolver.ts), [interception](../../src/engine/interception.ts): actual execution order, hit categories, HP changes, round-start DoT and round-end cooldowns.
- [Survival](../../src/engine/survival.ts), [party](../../src/engine/party.ts), [balance](../../data/balance-config.json), [growth](../../data/level-growth.json), [growth weights](../../data/growth-weights.json): resource pressure, thresholds, stat reference values and worked arithmetic.

## Applied corrections and exact limits

The full pass repaired or clarified **22 entries** without renaming or deleting an item. Tier totals remain **18 Common / 36 Rare / 33 Unique / 14 Epic**.

| Artifact | Applied resolution |
|---|---|
| [Sharp Claw](#sharp-claw) | Label the actual role Basic Bleeding rather than Opening; the three-use basic-attack status setup is retained. |
| [Hunter's Tally Stick](#hunters-tally-stick) | Add its30 percentage points to resolved skill Defense ignore, clamp0–100%, and floor remaining ordinary Defense at zero; shell/immunity remain protected. |
| [Ember Wick](#ember-wick) | Skip unchanged extra Burning before attempting it; a meaningful resisted attempt follows ordinary status-spend rules. |
| [Shackle of Hunger](#shackle-of-hunger) | Remove the redundant no-refund phrase; keep the clear basic-attack gain and paid-damage penalty. |
| [Covenant of Ashes](#covenant-of-ashes) | Spend a room use only when actual direct damage or effective skill healing benefits; pure status and summon-only casts do not qualify. |
| [Worn Wooden Shield](#worn-wooden-shield) | Self-contained single-target blocking,6%H capped40%, CD2; no interception, temporary Defense or required second Artifact. |
| [Stitched Purse](#stitched-purse) | Positive combat coin rewards now grant at least1 bonus coin; retain20%, one party pulse per room and no sale/event farming. |
| [Quickcharge Rune](#quickcharge-rune) | A reduction must advance a legal selectable turn; do not spend CD on a numerical1→0 change that natural round-end ticking would clear anyway. |
| [Heavy Guilt](#heavy-guilt) | Replace the Fang-like lifesteal with an atomic conserved Fear transfer that actually prevents another ally crossing its next Fear tier; preserve R3 and the cursed Defense burden. |
| [Child's Whittled Horse](#childs-whittled-horse) | Show that Paladin Fear immunity prevents the real lost-turn trigger; Defense alone is not a signature-compatibility claim. |
| [Executioner's Whetstone](#executioners-whetstone) | Keep the requested killing-skill-only reduction2 and ArtifactCD2; skip a reduction with no real next-command availability improvement, with no fallback to another skill. |
| [Worn Chalk Stub](#worn-chalk-stub) | Filter cooldown targets by real next-command availability improvement; no meaningful cooldown target means no spend. |
| [Signal Whistle](#signal-whistle) | Select an actually Fear-relieved queued attacker rather than first party slot; support slow Prayer with an already-acted-attacker fallback and a two-recipient-turn expiry. |
| [Red Glass Ampoule](#red-glass-ampoule) | Spend one stack only when the same rolled hit changes from nonlethal to finishing the current HP bar; no waste on tiny, already-lethal or still-nonlethal hits. |
| [Mirrored Buckle](#mirrored-buckle) | Show Requires shield source and Shield recycling role; identify actual proposed shield suppliers; ordinary Defense and Guard do not count as shields. |
| [Choirmaster's Baton](#choirmasters-baton) | CD3; duration1 wearer turn;25% plus5 points per additional owned summon for allowed damage/direct healing, half-rate12.5% plus2.5 points for totem buffs; DoT/HoT excluded. |
| [Eternal Scholar's Tome](#eternal-scholars-tome) | Remove the unreachable15%-base-MP single-payment gate; retain stable paid-cost redistribution50%, CD3 and no self refund. |
| [Unbroken Seal](#unbroken-seal) | Include ordinary ambient combat Fear gain as well as hostile hits; exclude Artifact self-cost/transfer loops. |
| [Loom of Last Breaths](#loom-of-last-breaths) | Choose the original recipient with lowest pre-heal HP percentage among actual qualifying heals, not the first party slot. |
| [Heart of the Furnace](#heart-of-the-furnace) | Accumulate actual hostile direct HP loss across actions to15%H heat, instead of requiring one huge hit. Preserve finite3 room bursts, fire65%A and terminal source. |
| [Clock Without Hands](#clock-without-hands) | Require at least one other cooldown whose next selectable turn really improves (normally remaining>=2); preserve reduction2 and30%actual-cost refund. |
| [Crown of the Unburied](#crown-of-the-unburied) | Use90%P with explicit magic type so Ninja Shadow Clone gives a real lifecycle payoff; Summoner retains the more complete MAG-stat fit. |

Global corrections also matter to every compatible build:

- DoT/HoT damage and recovery tick at round START, not round end. Stat modifiers and character skill cooldowns retain their actual round-end stages.
- Post-action cooldown recovery must change a real future legal command choice, not merely the displayed number before a natural countdown.
- Magic/physical Artifact predicates use each resolved hit's actual magic flag, including Jester's per-die override; an elemental name is not a replacement for that metadata.
- Player legal targeting is the existing living/targetable pool. No grid, adjacency or front/back attack restriction is invented.
- Declared fire/magic/poison types remain declared types even when P selects Attack as the numerical scaling stat.
- Class immunities, actual healing, shields, finite room allowances and paid-cost caps limit real value. These limits are stated rather than hidden by theoretical maximums.

A level-growth check across all12 classes found **no unlocked skill** reaching15% of its own base maxMP at levels46,60,75 or100. This is why Tome's old gate was removed. At level60 Mage base G189/M394, its stat package gives+45G/+79maxMP, and an actual17MP Lightning Storm pays out a nominal8MP transfer before missing-MP/shared-cap allocation. No battle outcome is inferred from those numbers.

## Applicability audit across all 101 IDs

This audit separates **who can wear the item usefully** from **which teammate creates its trigger**. Every individual entry below has an applicability finding. A theoretical second class is insufficient when it only has an ultimate, gains no meaningful action output, or uses a small fragment of the package. These findings override earlier KEEP verdicts where a scope problem is listed; the original reviews remain evidence of the rules they assessed.

**Applied:** Worn Wooden Shield now blocks a capped part of a single-target hit for any class, CD2, with no other item required. Baton now conducts for1 wearer turn on CD3: skill/basic/explosion damage and direct healing use the full coefficient, totem buffs use half; DoT/HoT and other output are excluded. **Eight other entries require applicability redesign.** The directions below are review proposals; their catalog formulas remain unchanged pending a concrete redesign. Merely adding a warning label is not a resolution.

| Artifact | Actual restriction | Proposed direction, not yet applied |
|---|---|---|
| [Warden's Key](#wardens-key) | Knight-only native interception; every other wearer needs another interception Artifact. | Only-native-Knight reception is too narrow for the general pool. Broaden to an ally under wearer-origin defensive protection, with mitigation before the protected hit. Actual candidates: Knight Interpose, Acolyte Prayer/Fortify, Ninja Smoke Cover and Paladin Guardian Angel death protection; never treat an offensive buff as protection. |
| [Pallbearer's Chain](#pallbearers-chain) | Knight-only native interception; the heal does not supply its own enabling protection. | Broaden the post-hit recovery to a surviving ally protected by a real wearer-origin defensive skill. Keep healing the protected ally, not healing wearer or merely copying Warden mitigation. |
| [Dead King's Standard](#dead-kings-standard) | Knight-only native interception; Epic party-rally payload is locked behind it. | Use an actual tested protection event from a wearer-origin defensive skill as the party-rally direction. Preserve the next-action offensive support and distinguish it from Warden mitigation and Pallbearer recovery. Exact broadened event still needs design before implementation. |
| [Binding Spool](#binding-spool) | Summoner and Ninja can own summons, but protecting a fixed-20-HP two-action clone is not equivalent to sustaining an active Summoner companion. | Do not count two nominal classes as two equally useful builds. Consider extending the binding to a genuinely protected party ally; allied-summon-only support remains a deliberately Summoner-dependent team item. Exact redesign remains open. |
| [Mirrored Buckle](#mirrored-buckle) | No native class skill supplies actual shield HP. Another proposed Artifact is mandatory for the signature. | Redesign an independent mirror payoff, for example converting a fraction of actual hostile HP loss into a new capped shield after the action, rather than requiring an existing shield to break. This is a direction, not an applied formula; check against Charm of Life/Heart of Stone before finalizing. |
| [Torn Ritual Page](#torn-ritual-page) | Acolyte has repeatable Purify/Mass Heal; Plague Doctor Total Plague is ultimate-only. | A second class available only through an ultimate is not broad repeatable use. Consider wearer-used real cleanse consumables or a party-skill-cleanse listener. An item cleanse pays no MP: any duration-to-MP conversion needs explicit resource funding and cannot pretend to be a paid-skill refund under the shared 80% cap. |
| [Worn Chalk Stub](#worn-chalk-stub) | Repeatable skill-cleanse wearer is effectively Acolyte; Doctor qualifies only on its ultimate. | Consider successful wearer-used cleanse consumables too, preserving the actual removed status and meaningful next-command cooldown improvement. Keep cooldown recovery distinct from Page MP and Salt party shields. |
| [Threshold Salt Pouch](#threshold-salt-pouch) | Repeatable skill-cleanse wearer is effectively Acolyte; Doctor qualifies only on its ultimate. | Consider successful wearer-used cleanse consumables too, retaining one terminal party-shield pulse per action and the finite room allowance. Do not make ordinary status expiry or a failed cleanse qualify. |

### Specializations and team dependencies that must not be conflated

- **Healing:** Linen Wrist Wrap, Half a Chalice, Tethered Needle, Vigil Cloth, Surgeon's Ledger and Loom of Last Breaths have real repeatable users in Acolyte, Plague Doctor and Paladin. Paladin has baseMagicPower8 and Cross Slash uses Magic, but its HP-scaled healing does not scale from MAG. Evaluate a stat against its intended action, not a false zero-Magic assumption. Healer-role restriction alone is not a one-class lock.
- **Fear relief:** Bundle of Undelivered Letters and Signal Whistle have two real repeatable enablers: Knight Rally and Acolyte Prayer. Paladin Fear immunity does not lower an ally's Fear.
- **Bleeding:** Ninja Throwing Knives/Shuriken Storm/Death Mark are the only native class sources of the actual bleeding status. Viking Deep Wound is a different on-hit wound, not Bleeding. Bloodthirsty Blade, Surgeon's Hook and Red Glass Ampoule can be worn by other attackers but require Ninja or an external Bleeding source in the team; Vessel of the Black Tide additionally needs Poison. Sharp Claw is an optional route, not a guaranteed drop. These are explicit team-combo restrictions, not independent access for every physical class; keep the user-defined mechanics and show the restriction in reward/equip compatibility.
- **Summon lifecycle:** Crown of the Unburied has two meaningful native paths: Summoner companions and Ninja Shadow Clone expiry/death; P scaling gives Ninja a real payload. Baton now benefits Ninja through native clone explosion damage, without relying on zero-offense ordinary attacks or amplifying Bleeding.
- **Negative Defense:** Snapped Ritual Blade supports several physical wearers and has many team sources: Mage Arcane Shred, Jester Jeer, Archer Crippling Shot, Knight Sword Judgment, Doctor Weakened and Paladin Searing Light, plus armor-breaking consumables. Knight Breach is not a Defense-reduction status.
- **Receiving a cleanse:** Torn Lock-Plate can be worn by any class receiving an ordinary skill cleanse; it is a team-cleanser dependency, not an Acolyte-only wearer. Display that requirement rather than claiming solo operation.
- **Poison package:** Sealed Retort has Doctor and Rogue skill triggers but only Doctor fully uses MAG. This is a practical package concern beyond the eight primary flags. A paid direct skill damaging an already Poisoned enemy is a proposed broadening for caster teams, not an applied rule.

Source checks: class skill rank effects and passive metadata in data/classes.json; summon HP, action limits and offense in data/summons.json; defensive/status behavior in data/status-effects.json and src/engine/interception.ts. Guardian Angel is death protection (reviveHpPercent30), not damage reduction, shield HP or interception. Native absence is checked across the full current class catalog, not inferred from class names. This remains design analysis, not playtesting or a claim of final numeric balance.

## Stat-budget review across all 101 IDs

Reviewed101/101:27 full removals,6 trims,68 retained prior packages. Final catalog:28 mechanism-only and73 with static stats. No signature formula, limiter, curse penalty, rarity or item identity is changed here. One/two/three-stat packages remain valid when their combined budget supports the same role; no stat-only quota forces removal of an existing mechanism.

Removing stats is a real power reduction, not equivalent-value proof. Base-scaled proc coefficients remain unchanged, while ordinary damage/healing, survival, summon-spawn stats and equipped-maxHP/MP thresholds/caps may change. All per-item stat decisions below and the spec are current; earlier per-item mechanics findings keep their original purpose.

| Artifact | Before | Current | Reason |
|---|---|---|---|
| [Worn Wooden Shield](#worn-wooden-shield) | DEF D(6,15). | None; mechanism-only. | The capped6%H block/CD2 is the entire defensive choice; it requires neither permanent Defense nor a second protection mechanism. |
| [Sharp Claw](#sharp-claw) | ATK S(6,14). | None; mechanism-only. | The three basic-hit Bleeding applications supply the identity; their damage uses status rules rather than wearer Attack. Removing ATK permits both physical and magic basic-attack setups. |
| [Traveler's Ration](#travelers-ration) | HP S(25,15). | None; mechanism-only. | Room healing/Satiety conservation is a self-contained travel utility. Wearer HP padding does not fund either branch; the10%H heal remains base-scaled. |
| [Copper Prayer Bead](#copper-prayer-bead) | MP S(10,12). | None; mechanism-only. | Repeatable Faith-gated Fear relief supplies the role; maximum MP neither powers nor gates the free start-of-turn relief. |
| [Knotted Red Thread](#knotted-red-thread) | HP S(18,10). | None; mechanism-only. | Two guaranteed eligible status cancellations are the protection; a generic HP buffer is not needed to define or enable them. |
| [Venomous Dagger (Relic)](#venomous-dagger-relic) | ATK S(8,16). | None; mechanism-only. | Poison application and its status damage are independent of wearer ATK; the direct-action predicate also permits casters. |
| [Vampiric Fang](#vampiric-fang) | ATK S(7,14). | None; mechanism-only. | Damage-to-healing conversion already supplies the sustain role for any direct attacker. Remove extra ATK instead of giving the conversion an unrequested physical-stat bias. |
| [Quickcharge Rune](#quickcharge-rune) | MP S(18,16). | None; mechanism-only. | Meaningful cooldown recovery is the tempo payoff; a permanent MP pool is a separate resource benefit, not required by the reduction. |
| [Worn Wedding Band](#worn-wedding-band) | HP S(35,18). | None; mechanism-only. | The recurring emergency shield protects another ally and scales from that ally's base HP; adding wearer HP is unrelated to that value. |
| [Half a Chalice](#half-a-chalice) | HP S(35,15). | None; mechanism-only. | The35% effective noncritical heal transfer is already a complete healer choice. Wearer HP neither scales the transfer nor selects its patient. |
| [Resonant Tuning Fork](#resonant-tuning-fork) | MAG S(12,24). | None; mechanism-only. | Party magic follow-through marks define the support role. Extra personal MAG adds a second generic caster reward rather than being needed for the marks. |
| [Bitter Root Charm](#bitter-root-charm) | HP S(30,14). | None; mechanism-only. | Recurring removal of an actual harmful status plus6%H recovery is self-contained. The recovery remains base-H-scaled without extra maxHP. |
| [Grave Salt Vial](#grave-salt-vial) | MAG S(10,20). | None; mechanism-only. | Allowlisted buff removal works through any ordinary direct attacker. MAG does not improve dispel and unnecessarily biases the package toward casters. |
| [Cracked Bloodstone](#cracked-bloodstone) | HP S(45,20). | None; mechanism-only. | MP-to-shield conversion defines the item. Remove the additional HP reserve; current-maxHP thresholds and50% shield ceiling now use the smaller actual equipped maximum, while the requested formula is preserved. |
| [Alchemist's Stopcock](#alchemists-stopcock) | MP S(18,18). | None; mechanism-only. | Consumable recovery amplification supports either HP or MP recipients; permanent wearer MP is an extra reserve rather than the recovery mechanism. |
| [Mourner's Bell](#mourners-bell) | HP S(35,16). | None; mechanism-only. | The kill already relieves teammates' Fear. Extra wearer HP neither strengthens that relief nor belongs to its team-composure payoff. |
| [Tethered Needle](#tethered-needle) | MAG S(10,18). | None; mechanism-only. | The35% effective-heal-to-shield conversion is the selection reason. Remove the additional ordinary-Magic budget; Paladin has real Magic Power, but its HP-scaled healing and this conversion do not require that stat. |
| [Ember Wick](#ember-wick) | MAG S(10,20). | None; mechanism-only. | Faith plus actual harmful-status application supplies the elemental effect; fixed status damage is not powered by extra MAG. |
| [Scholar's Insight](#scholars-insight) | MAG S(12,20). | None; mechanism-only. | Useful paid ally-buffing converts a bounded actual cost into ally MP. MAG neither increases that pool nor benefits every native support class. |
| [Surgeon's Hook](#surgeons-hook) | ATK S(10,20). | None; mechanism-only. | Personal sixth-stack permission and duration extension are the item's specialization; neither scales with permanent Attack. |
| [Serpent Ring](#serpent-ring) | ATK S(10,18). | None; mechanism-only. | Poison death-spread and the next-action percentage bonus form the engine. Added Attack is not needed to spread Poison or use a magic follow-up. |
| [Phantom Step](#phantom-step) | SPD +3. | None; mechanism-only. | Guaranteed one-hit evasion plus the70%P return already supplies defense and offense. Additional SPD is a third independent reward, not needed by this mechanism. |
| [Bundle of Undelivered Letters](#bundle-of-undelivered-letters) | MP S(18,18). | None; mechanism-only. | Spreading actual Fear relief across the party is the utility. Added wearer MP is a separate reserve, not part of the relief calculation. |
| [Red Glass Ampoule](#red-glass-ampoule) | ATK S(12,22). | None; mechanism-only. | The guaranteed eligible finisher already supplies its reason to pick; added ATK excludes full stat fit for magic finishers unnecessarily. Removing ATK changes ordinary hit damage and therefore finisher eligibility naturally, not the locked stack-spend rule. |
| [Surgeon's Ledger](#surgeons-ledger) | MAG S(14,22). | None; mechanism-only. | Amplified effective healing plus a real cleanse is a complete afflicted-patient utility. MAG is not necessary for HP-scaled healers to use it. |
| [Borrowed Breath](#borrowed-breath) | MAG S(18,28). | None; mechanism-only. | The+45% paid-skill damage and existing3%H sacrifice define the cursed bargain. Removing MAG permits physical and magic skill builds; the HP price and room limit remain. |
| [Sleepless Watch](#sleepless-watch) | HP S(40,18). | None; mechanism-only. | Preventing a scheduled Fear-lost action plus10 Fear relief already supplies the signature. Extra HP is generic insurance rather than a requirement. |
| [Split Hourglass](#split-hourglass) | SPD +1; ATK S(4,10). | ATK S(4,10). | Remove SPD+1, keep the small physical baseline. Higher wearer Speed can undermine the already-acted-target window; do not change the actual enemy-SPD debuff. |
| [Runner's Ankle Cord](#runners-ankle-cord) | SPD +2; HP S(25,12). | SPD +2. | Keep the2SPD starter and all requested Attack/Speed momentum; remove the unrelated permanent HP padding. |
| [Hourkeeper's Eye](#hourkeepers-eye) | SPD +2; ATK S(8,14). | ATK S(8,14). | Remove SPD+2 that can undermine acting after the enemy; preserve the modest Attack baseline for the established slow-striker role. |
| [Festering Reliquary](#festering-reliquary) | HP S(45,20); MAG S(8,14). | HP S(45,20). | Keep HP to absorb the real self-DoT burden; remove MAG because none of the six DoT families or30% received-DoT protection scales from it. |
| [Clock Without Hands](#clock-without-hands) | SPD +2; MP S(25,20). | MP S(25,20). | Keep MP to pay repeated skill casts; remove the additional SPD+2 initiative reward from an engine already restoring other skill cooldowns and actual paid MP. |
| [Covenant of Ashes](#covenant-of-ashes) | MAG S(18,26); HP S(40,14). | MAG S(18,26). | Keep offensive/healing Magic support for the caster specialization; remove unrelated extra HP from the low-Faith package. |

Retained mixed packages: Armor of Wholeness ATK/DEF/HP; Immortal Heart HP/DEF; Eternal Scholar's Tome MAG/MP; Fused Twin Coins ATK/DEF; Heart of the Furnace ATK/DEF. These are purposeful combinations, not a requirement that every item provide multiple stats. Baton, Retort, Purse, Vigil Cloth and Linen Wrist Wrap keep explicit power-floor cautions in their per-item decisions. All eight prior applicability redesigns remain open; stripping stats does not resolve them.

## Individual subagent assessments

## Common and Rare — 54 entries
### iron-gauntlet

**Artifact:** Iron Gauntlet

- **Purpose:** Sustain physical momentum across normal attacking turns.
- **Actual fit/evidence:** Knight `breach`/`heavy-charge`, Rogue `knife-throw`/`backstab`, Archer `aimed-shot` in `data/classes.json`; physical mitigation is `src/engine/resolver.ts::mitigatedOffense`. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Knight lands Breach on an Orc Brute, then benefits on its next physical action rather than casting a filler spell.
- **Marginal benefit:** Adds round(0.20 A) temporary Attack after the triggering action, on top of S(8,20). Worked example A=100 gives +20 Attack for the next turn's offense term, not +20% to the already-resolved hit.
- **Slot distinction:** Unlike Warrior's Necklace it rewards dealing damage and raises Attack; Necklace rewards injury and amplifies a later whole direct action.
- **Verdict:** KEEP. Explicitly disclose the trigger does not boost its own hit and that it is physical-role gear; no arbitrary rotation is required.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Physical role with multiple native attackers; match the Attack package, target state and actual hit type rather than requiring a named class.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(8,20).

### worn-wooden-shield

**Artifact:** Worn Wooden Shield

- **Purpose:** A self-contained worn shield that softens recurring single-target blows without changing the wearer's action plan.
- **Actual fit/evidence:** All 12 classes have base HP and can be targeted by ordinary hostile direct hits. No native interception, shield skill or other Artifact is required. The hit/mitigation/shield stages in combat.ts and resolver.ts provide the existing execution point; the blocking rule is proposed, not live code.
- **Scenario:** A Mage facing a Goblin's single-target attack and a Paladin facing a boss's single-target hit both use the same ready block. The wearer need not protect somebody else or wait to be injured first.
- **Marginal benefit:** CD 2 wearer turns, no permanent Defense. With H=500 and no other Artifact mitigation, incoming hits100/50/300 are reduced by30/20/30. If D=100 and another Artifact already prevented25, only15 further damage can be blocked under the shared40% cap.
- **Slot distinction:** Padded Bracer spends finite room uses on a hit of at least15%H for30% mitigation; this shield periodically blocks a capped flat amount without that threshold. Heart of Stone creates lasting shield HP, while Guardian's Scale builds temporary Defense after real injury. This item does neither.
- **Verdict:** REVISED. Remove the Knight/interception dependency; keep Common and CD, with no permanent Defense.

- **Final disposition:** REPAIRED. When an otherwise-landed hostile single-target direct hit would deal positive damage to wearer, block up to 6% H of that hit's damage, limited to 40% of its incoming damage.
- **Current mechanism:** When an otherwise-landed hostile single-target direct hit would deal positive damage to wearer, block up to 6% H of that hit's damage, limited to 40% of its incoming damage.
- **Applicability audit:** REVISED: all12 classes self-enable the block through incoming single-target hits; no interception or other Artifact.
- **Stat budget review:** REMOVE ALL STATIC STATS. The capped6%H block/CD2 is the entire defensive choice; it requires neither permanent Defense nor a second protection mechanism. Current stats: None; mechanism-only.

### charm-of-life

**Current mechanics:** [Charm of Life](artifact-rework-1.3.0.md#charm-of-life). The review below records the earlier rule.

**Artifact:** Charm of Life

- **Purpose:** Finite emergency protection against the next source of damage after an injury.
- **Actual fit/evidence:** All classes; Mage base HP70 and Knight130 in `data/classes.json`; current death is committed at HP0 in resolver/combat, so post-hit shield is not death prevention. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Mage survives an Orc Brute hit below40% of their equipped max HP before another monster acts.
- **Marginal benefit:** One room shield of 0.15 H. Worked H70 gives about11 absorption, plus S(35,22) permanent max HP; the original lethal hit cannot be rescued.
- **Slot distinction:** Heart of Stone pre-shields before a hit on a recurring CD; Charm reacts after survival with a finite room use.
- **Verdict:** KEEP. Name and role fit. Show 'after surviving' prominently to avoid a false death-save promise.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: HP S(35,22).

### small-mana-gem

**Current mechanics:** [Small Mana Gem](artifact-rework-1.3.0.md#small-mana-gem). The review below records the earlier rule.

**Artifact:** Small Mana Gem

- **Purpose:** Lower sustained net MP expenditure without requiring a basic/support rotation.
- **Actual fit/evidence:** Mage `fireball` cost5, Acolyte `heal`6, Knight `rally`9 at rank1 in `data/classes.json`; costs/queue validation in `src/engine/combat.ts`. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Acolyte repeatedly heals after normal encounters and retains MP for the floor guard.
- **Marginal benefit:** Candidate refund ceil(20% actual paid cost), subject to shared80% cap: worked costs5/6/9 propose1/2/2 MP refunds on ready casts, every2 wearer turns.
- **Slot distinction:** Ring of Focus requires spending a basic action and has3 room payouts; this gem rebates ordinary paid work on CD.
- **Verdict:** KEEP. The combined allocation must remain tied to the same action's real payment; a zero-cost action never refunds.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP MP as actual upfront skill/summon capacity alongside limited or conditional sustain. More maximum MP does not restore current MP on equip or enlarge a recovery explicitly based on M. Current stats: MP S(18,22).

### sharp-claw

**Current mechanics:** [Sharp Claw](artifact-rework-1.3.0.md#sharp-claw). The review below records the earlier rule.

**Artifact:** Sharp Claw

- **Purpose:** Give a physical basic attacker a finite Bleeding opener without requiring Ninja in the roster.
- **Actual fit/evidence:** Knight `slash`, Rogue `stab`, Archer `quick-shot` free basics in `data/classes.json`; `data/status-effects.json#bleeding`; round-start ticking in `resolver.ts::tickDotEffects`. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Rogue basics a durable Cave Bear rather than an already-dying rat; its HP damage permits a two-tick wound.
- **Marginal benefit:** One stack adds the raw per-tick Bleeding budget6+2% target maxHP before monster status-defense and bleed resistance, with2 remaining round-start ticks. Worked target maxHP100 gives8 raw/tick.
- **Slot distinction:** Surgeon's Hook raises/extends an existing family; Claw supplies the initial status through basic hits. Red Ampoule spends stacks rather than creating them.
- **Verdict:** KEEP, but rename the internal Build tag from Opening to Basic Bleeding. UI should expose skeletal/wraith bleed ineffectiveness and the two-tick timing; this is not a guaranteed useful boss pick against every race.

- **Final disposition:** REPAIRED / CLARIFIED. Label the actual role Basic Bleeding rather than Opening; the three-use basic-attack status setup is retained.
- **Current mechanism:** After a basic attack removes enemy HP, apply one Bleeding stack for 2 ticks to its first surviving HP-damaged target.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. The three basic-hit Bleeding applications supply the identity; their damage uses status rules rather than wearer Attack. Removing ATK permits both physical and magic basic-attack setups. Current stats: None; mechanism-only.

### stone-of-endurance

**Current mechanics:** [Stone of Endurance](artifact-rework-1.3.0.md#stone-of-endurance). The review below records the earlier rule.

**Artifact:** Stone of Endurance

- **Purpose:** Slow recurring self-recovery for long fights and floor attrition.
- **Actual fit/evidence:** Any exposed character; Paladin `defiance` draws aggro, Knight Interpose takes hits; `survival.ts::fearGainForRound` doubles base Fear rate below60% HP. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A bodyguard survives below60% HP and is still alive at its turn end in a longer guard fight.
- **Marginal benefit:** Each ready event restores0.08 H, CD4. Worked H400 heals32; maintaining HP may also leave the below60% Fear-gain band, but that is conditional on actual current maxHP.
- **Slot distinction:** Eternal Vial restores more at a deeper emergency threshold after hostile damage; Stone is predictable end-turn endurance, not a lethal-hit save.
- **Verdict:** KEEP. No reason to deliberately waste an action; missing HP and turn end are genuine battle states.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: HP S(25,14).

### ring-of-focus

**Current mechanics:** [Ring of Focus](artifact-rework-1.3.0.md#ring-of-focus). The review below records the earlier rule.

**Artifact:** Ring of Focus

- **Purpose:** Turn the already-free fallback action into finite MP recovery.
- **Actual fit/evidence:** Mage `arcane-bolt`, Acolyte `smite`, Warlock `eldritch-bolt` basics and paid heals/spells in `data/classes.json`; basic attacks are separate from class rank costs. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An Acolyte lacking6 MP for Heal can use Smite while the team covers one turn, then heal later.
- **Marginal benefit:** Three room recoveries of0.07 M, capped by missing MP. Worked M100 gives7 MP per proc, up to21, sufficient for one rank-I Heal per proc.
- **Slot distinction:** Unlike Small Mana Gem it restores MP even when no MP was paid, but costs a basic-action opportunity and has a finite room allowance.
- **Verdict:** KEEP. This is an intentional basic specialization, not a prerequisite for unrelated spells; always show its remaining room charges.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP MP as actual upfront skill/summon capacity alongside limited or conditional sustain. More maximum MP does not restore current MP on equip or enlarge a recovery explicitly based on M. Current stats: MP S(12,15).

### warriors-necklace

**Current mechanics:** [Warrior's Necklace](artifact-rework-1.3.0.md#warriors-necklace). The review below records the earlier rule.

**Artifact:** Warrior's Necklace

- **Purpose:** Convert a real injury into an offensive response for a frontline warrior.
- **Actual fit/evidence:** Knight `engage`/`taunt`, Viking `frenzied-slash`, Paladin `defiance` in `data/classes.json`; hostile HP changes in resolver/combat. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A high-aggro Knight survives a goblin strike and follows with Heavy Charge against the group.
- **Marginal benefit:** Two room buffs granting +25% direct damage to the next successful ordinary damaging action; worked normal action80 becomes100 before further caps/rounding.
- **Slot distinction:** Iron Gauntlet is offensive momentum through Attack; this is finite injury-response damage and can help a tank's otherwise modest attack.
- **Verdict:** KEEP. No healer dependency, no explicit skill sequence and no paid self-injury exploit.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(5,12).

### pendant-of-calm

**Current mechanics:** [Pendant of Calm](artifact-rework-1.3.0.md#pendant-of-calm). The review below records the earlier rule.

**Artifact:** Pendant of Calm

- **Purpose:** Limited automatic relief after the wearer becomes Panicked.
- **Actual fit/evidence:** Fear thresholds40/70/100 and penalties in `data/balance-config.json#combat`; `survival.ts::adjustFear`; Paladin passive ignores Fear-performance penalties. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Mage at74 Fear reaches round end after a difficult guard round; the fixed5 relief can bring it to69 for the next round.
- **Marginal benefit:** Up to15 Fear removed/room, one5-point event per eligible round end. At exactly70 no trigger. Crossing back below70 can remove the Panicked damage penalty; no immediate cure for a turn already lost.
- **Slot distinction:** Copper Prayer Bead prevents buildup while Faith remains60+, whereas Pendant still works with a failing torch and high Fear.
- **Verdict:** KEEP — user-locked. Do not recommend it as necessary on Paladin merely because Paladin's Fear number rises; its passive ignores the combat penalties.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: HP S(18,10).

### travelers-ration

**Artifact:** Traveler's Ration

- **Purpose:** Use food reserves to recover between rooms, or stretch Satiety when food is running low.
- **Actual fit/evidence:** `survival.ts::drainSatiety` and balance survival10 combat/5 event, Exhausted below30; `game.ts::grantVictoryRewards` currently drains before stat recomputation, so the proposal needs an explicit pre-drain hook. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** At pre-drain Satiety49, a combat room drains8 instead of10; at50 it selects the heal branch instead.
- **Marginal benefit:** High branch restores0.10 H to active wearer once per completed room. Low branch saves2 combat Satiety or1 event Satiety; near31 this can postpone crossing the30 exhaustion boundary.
- **Slot distinction:** Stone/Eternal heal during fights; Ration is a room-completion/route-economy choice. Party-wide coalescing prevents stacking four copies into near-free travel.
- **Verdict:** KEEP — user-locked. Completion, pre-drain snapshot and party nonstacking must be implemented as specified, not simulated as an extra combat turn.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Room healing/Satiety conservation is a self-contained travel utility. Wearer HP padding does not fund either branch; the10%H heal remains base-scaled. Current stats: None; mechanism-only.

### cracked-scrying-glass

**Current mechanics:** [Cracked Scrying Glass](artifact-rework-1.3.0.md#cracked-scrying-glass). The review below records the earlier rule.

**Artifact:** Cracked Scrying Glass

- **Purpose:** Make a prepared caster's first hit against an untouched target stronger.
- **Actual fit/evidence:** Mage `fireball`/`fire-pillar`, Warlock `hex`, Plague Doctor `fire-vial` in `data/classes.json`; Knight Breach has turn priority and can damage the target first. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Mage opens on an untouched Slime in a two-enemy room, or a second untouched enemy remains after a faster Rogue attacks the first.
- **Marginal benefit:** Two room target-specific +35% direct magic bonuses plus S(8,20) Magic. Worked magic hit40 becomes54 before other caps; not every AoE target receives the bonus.
- **Slot distinction:** Soot Lens is a ready healthy-caster CD bonus; Scrying Glass cares about an untouched enemy and has finite opening charges.
- **Verdict:** KEEP. Show that a faster ally's chip or round-start DoT removes full-HP eligibility. Do not promise the first party hit automatically belongs to Mage.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster specialization with multiple native classes, including Mage/Warlock/Jester where the resolved action qualifies; not a single-class trigger.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(8,20).

### chipped-cleaver

**Current mechanics:** [Chipped Cleaver](artifact-rework-1.3.0.md#chipped-cleaver). The review below records the earlier rule.

**Artifact:** Chipped Cleaver

- **Purpose:** Make a basic finisher spill physical damage into another opponent.
- **Actual fit/evidence:** Rogue `stab`, Knight basic and Viking `axe-slash` in `data/classes.json`; ordinary rooms can contain multiple actors through `data/floor.ts`. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Rogue finishes a wounded Goblin with Stab while another Goblin remains, conserving paid attacks.
- **Marginal benefit:** Up to2 terminal strikes of0.55 A, ordinary physical defense/resistance applies. Worked A100 contributes a55 offense term, not55 true damage.
- **Slot distinction:** Unlike Red Ampoule or Hunter's Tally it gives value after a kill and needs a second reachable enemy, so it is pack-clear gear, not a boss execute.
- **Verdict:** KEEP. Explicitly communicate no payoff against a final lone enemy; don't advertise it as universally reliable in one-enemy guards.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Physical role with multiple native attackers; match the Attack package, target state and actual hit type rather than requiring a named class.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(6,14).

### padded-bracer

**Artifact:** Padded Bracer

- **Purpose:** Soften infrequent heavy impacts rather than every small hit.
- **Actual fit/evidence:** Orc Brute `bone-breaker`, Cave Bear `maul`, Dark Knight `abyssal-judgment` in monster catalogs; `resolver.ts::mitigatedOffense` produces the rolled pre-shield value. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A low-HP caster takes a landed heavy hit whose mitigated size exceeds15% base maxHP.
- **Marginal benefit:** Two room hit reductions of30% each. Worked H100 and an already-rolled20-point hit gives14 instead; ordinary12-point hits do not qualify.
- **Slot distinction:** Iron Heel mitigates a full fast-attacker action on CD; Bracer covers only one sufficiently large hit and has no speed condition.
- **Verdict:** KEEP. The rolled-hit check avoids hypothetical prediction of a whole multihit action; later hits are not all reduced by one trigger.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the existing defensive package for ordinary survival between conditional protection. Iron Heel keeps its deliberate slow-Speed tradeoff; Guardian Ember needs to survive redirection; Mirrored Buckle has an unresolved shield-source dependence is not fixed by removing Defense. Current stats: DEF D(5,12).

### soot-stained-lens

**Artifact:** Soot-Stained Lens

- **Purpose:** Reward maintaining an un-afflicted caster rather than a particular spell order.
- **Actual fit/evidence:** Mage `fireball`/`lightning-storm`; Acolyte Purify/Mass Heal can clear actual affliction; monster Snake Poison Bite and Spider Web Spit create real denial states. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Mage remains clean while a Knight intercepts incoming single-target attacks and casts an ordinary paid spell.
- **Marginal benefit:** On ready casts, +25% direct magic damage; worked hit40 becomes50. Flat/percentage Magic stats still help when the trigger is temporarily blocked.
- **Slot distinction:** Scrying Glass is enemy-full-HP opening; Lens is wearer-cleanliness and CD2, so it supports a protect-the-caster plan.
- **Verdict:** KEEP. At low levels common flat Magic bonus is large; balance-test rather than assume the percent is a flat increase to every component.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster specialization with multiple native classes, including Mage/Warlock/Jester where the resolved action qualifies; not a single-class trigger.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(6,14).

### stitched-purse

**Artifact:** Stitched Purse

- **Purpose:** Exchange a combat slot for extra spendable travel/shop money.
- **Actual fit/evidence:** `currency.ts::rollCoinDrop`; balance weak drops4-6, merchants Common50/Rare70 and runner consumables in `events/runner.ts`. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A room contains one weak Rat yielding4 coins; floor(20%*4)=0 under the current proposal, producing no signature reward.
- **Marginal benefit:** At20 coins it adds4; at4 it currently adds0. Shop-scale examples are arithmetic, not a claim of typical room coin totals.
- **Slot distinction:** Unlike combat gear it pays across rooms and can fund consumables/relic choices, but must visibly accumulate something for normal positive rewards.
- **Verdict:** CHANGE. Retain20% and1 room pulse, but minimum1 extra coin for positive combat-kill loot; coalesce once for party. This closes the dead low-reward trigger without inventing a second currency.

- **Final disposition:** REPAIRED / CLARIFIED. Positive combat coin rewards now grant at least1 bonus coin; retain20%, one party pulse per room and no sale/event farming.
- **Current mechanism:** After winning a combat, gain 20% extra combat-kill coins for this room.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** HOLD HP. The economic signature may grant only1 extra coin on a weak room. HP is not coupled to coin calculation, but removing it safely needs stronger evidence of the full-run money payoff; do not assume a statless same-tier item is already valuable. Current stats: HP S(20,12).

### copper-prayer-bead

**Artifact:** Copper Prayer Bead

- **Purpose:** Preserve a caster's composure while the torch is healthy.
- **Actual fit/evidence:** `faithFearMultiplier`, `drainFaithOnFirstEntry`, `restPray` in survival; balance Faith60 gate versus typical35; Acolyte Prayer and Knight Rally are active alternatives. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An Acolyte or Mage in a well-maintained early torch run receives turn-start12 Fear relief without spending a combat action.
- **Marginal benefit:** One12-point reduction each3 owner turns while Faith60+, never gain generation. At low Faith this mechanism-only item is inactive; it grants no fallback MP stat.
- **Slot distinction:** Pendant works only at high personal Fear regardless of Faith; Bead spends a slot on preventing trouble while the expedition still has hope.
- **Verdict:** KEEP. Preview the Faith requirement. The balance harness default35 is deliberately incompatible and must not be used to conclude the item never works.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Repeatable Faith-gated Fear relief supplies the role; maximum MP neither powers nor gates the free start-of-turn relief. Current stats: None; mechanism-only.

### split-hourglass

**Current mechanics:** [Split Hourglass](artifact-rework-1.3.0.md#split-hourglass). The review below records the earlier rule.

**Artifact:** Split Hourglass

- **Purpose:** Let a slower attacker change next round's initiative against a target that already acted.
- **Actual fit/evidence:** Knight SPD8 basic/Breach, Paladin SPD5, enemy Skeleton8 or Rat12; `combat.ts::turnOrderSortKey` uses Speed plus separate skill priorities. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Knight acting after a Rat can slow it for next round; a next-round ally whose effective key was one point below may overtake it.
- **Marginal benefit:** Two room applications of -2 Speed through next-round end; no retroactive benefit to current order. It can also help teammates, not only wearer.
- **Slot distinction:** Featherweight rewards current raw Speed advantage; Hourglass tries to create a later ordering change, without adding an action.
- **Verdict:** KEEP. Explain near-tie utility. It will not reverse Paladin5 versus Bat18; do not promise any -2 always changes order.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** TRIM. Remove SPD+1, keep the small physical baseline. Higher wearer Speed can undermine the already-acted-target window; do not change the actual enemy-SPD debuff. Current stats: ATK S(4,10).

### linen-wrist-wrap

**Artifact:** Linen Wrist Wrap

- **Purpose:** Return a small portion of healer throughput to the injured healer.
- **Actual fit/evidence:** Acolyte Heal/Mass Heal, Plague Doctor Healing Draught, Paladin Lay on Hands in `data/classes.json`. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An Acolyte damaged by an AoE heals another injured ally and gets modest self-sustain in the same action.
- **Marginal benefit:** Three room payouts of min(25% actual qualifying ally recovery,5% H). Worked actual heal40 and H100 gives5 rather than10.
- **Slot distinction:** Half a Chalice extends healing to another ally; Wrap protects the caster themselves. It does not steal the primary heal or require a separate self-heal.
- **Verdict:** KEEP, but for AoE explicitly define whether the base is first recipient or sum; current global first-qualifying-target default suggests first. Do not calculate from overheal.

- **Final disposition:** RETAIN. The shared first-qualifying-target rule selects the first actually healed recipient in a multi-target action; the per-action grant is not multiplied by party size.
- **Applicability audit:** Healing-role specialization: real repeatable healing on Acolyte, Plague Doctor and Paladin; inspect MAG fit separately.
- **Stat budget review:** KEEP HP. Self-recovery is capped at5%H per use and three uses; a modest wearer survival package is material to this Common healer item, not a multiplier for its base-H cap. Current stats: HP S(20,12).

### knotted-red-thread

**Current mechanics:** [Knotted Red Thread](artifact-rework-1.3.0.md#knotted-red-thread). The review below records the earlier rule.

**Artifact:** Knotted Red Thread

- **Purpose:** Prevent a finite number of hostile afflictions before they take hold.
- **Actual fit/evidence:** Spider `web-spit` applies Webbed; Snake `poison-bite` Poisoned; Dark Knight `abyssal-judgment` Stunned; data monster skills/statuses. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A party support survives a Spider hit but its Webbed application is cancelled, avoiding the speed penalty.
- **Marginal benefit:** Two guaranteed cancellations of otherwise-landed statuses/room. It does not prevent the associated damage and may spend on Poison before a later stun.
- **Slot distinction:** Bitter Root removes something already present on a CD; Thread stops application and works without a wearer action.
- **Verdict:** KEEP at Rare. Do not imply it always saves its charges for the most dangerous status; effect order/ordinary chance resolves first.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Two guaranteed eligible status cancellations are the protection; a generic HP buffer is not needed to define or enable them. Current stats: None; mechanism-only.

### iron-heel

**Artifact:** Iron Heel

- **Purpose:** Make a deliberately slow tank withstand faster single or multihit attackers.
- **Actual fit/evidence:** Paladin base SPD5, Knight8; Rat12, Black Bat18, Dire Wolf16 in `data/monsters.json`; speed modifiers and separate turn priority in combat. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Paladin carrying SPD-1 faces a Bat; the raw-speed condition is naturally true without wasting turns.
- **Marginal benefit:** On ready incoming actions,25% reduction of direct action damage. Worked post-mitigation40 becomes30; CD2 restricts repeated coverage.
- **Slot distinction:** Padded Bracer is finite/large-single-hit; Heel is speed-based whole-action mitigation with a genuine initiative penalty.
- **Verdict:** KEEP at Rare. Compare raw actual Speed, not a buff spell's +20 turn-priority key.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the existing defensive package for ordinary survival between conditional protection. Iron Heel keeps its deliberate slow-Speed tradeoff; Guardian Ember needs to survive redirection; Mirrored Buckle has an unresolved shield-source dependence is not fixed by removing Defense. Current stats: DEF D(6,14); SPD -1.

### ancient-sword

**Current mechanics:** [Ancient Sword](artifact-rework-1.3.0.md#ancient-sword). The review below records the earlier rule.

**Artifact:** Ancient Sword

- **Purpose:** Help a physical attacker front-load damage into healthy targets.
- **Actual fit/evidence:** Knight Breach, Rogue Knife Throw, Archer Aimed Shot in classes; monster Zombie Regeneration can restore a target above75%. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Knight uses high-priority Breach before other attackers chip the selected guard below75%.
- **Marginal benefit:** Three room whole-action bonuses of25% against one qualifying target; +S(12,24) permanent Attack. Worked normal80 damage becomes100.
- **Slot distinction:** Scrying Glass requires full HP and magic; Sword allows some damage and supports physical Attack scaling, so it remains usable after minor chip.
- **Verdict:** KEEP. Rare budget is broader opening eligibility; no need to invent an unrelated 'ancient' special system.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Physical role with multiple native attackers; match the Attack package, target state and actual hit type rather than requiring a named class.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(12,24).

### heart-of-stone

**Current mechanics:** [Heart of Stone](artifact-rework-1.3.0.md#heart-of-stone). The review below records the earlier rule.

**Artifact:** Heart of Stone

- **Purpose:** Guarantee a pre-hit absorption buffer when the tank is unshielded.
- **Actual fit/evidence:** Paladin Defiance and Knight Interpose create genuine incoming targeting; shared shield path is proposed new infrastructure, not shipped behavior. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A tank with no remaining shield faces the next otherwise damaging Goblin action.
- **Marginal benefit:** CD3 grant0.12 H before the action; worked H400 grants48 absorption. A remaining1 shield currently blocks the fresh grant, a visible limitation.
- **Slot distinction:** Charm grants a finite shield after danger; Heart provides repeatable protection before damage and is not dependent on low HP.
- **Verdict:** KEEP. Do not confuse it with death prevention; show no-shield condition and how a tiny leftover shield delays reactivation.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(10,22).

### eternal-vial

**Artifact:** Eternal Vial

- **Purpose:** Provide recurring emergency recovery after surviving a serious wound.
- **Actual fit/evidence:** Any frontline; Paladin Lay on Hands competes for active rescue; death is HP0 in resolver/combat. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Knight survives an Orc heavy strike at30% current maxHP; recovery can prevent the next enemy finishing them.
- **Marginal benefit:** CD4 heal0.15 H; worked H400 restores60 after action, plus HP stat. Lethal original damage still kills.
- **Slot distinction:** Stone of Endurance is slower/shallower-threshold turn-end recovery; Vial gives larger post-hit rescue at <=35%.
- **Verdict:** KEEP. Candidate numbers need attrition testing; cannot label it 'immortality' or a guaranteed survival save.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: HP S(55,24).

### arcane-core

**Current mechanics:** [Arcane Core](artifact-rework-1.3.0.md#arcane-core). The review below records the earlier rule.

**Artifact:** Arcane Core

- **Purpose:** Return the actual resource cost of a successful spell finisher.
- **Actual fit/evidence:** Mage Fire Pillar14 MP, Plague Doctor Toxic Fog12, Warlock Soul Rend13 at rank1 in classes. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Mage uses Fire Pillar to finish a wounded room enemy; an otherwise useful finishing cast partially finances later fights.
- **Marginal benefit:** Twice/room refund min(70% actual paid cost,15% M), shared action-cost cap applies. Worked14 MP cast and M100 refunds at most9.8 before rounding.
- **Slot distinction:** Small Gem is steady smaller refunds independent of kills; Core is finite high-resource kill recovery, not a separate mana source.
- **Verdict:** KEEP. It still benefits physical paid finishers by definition; either advertise 'paid finisher' rather than magic-only or constrain the trigger deliberately, not via name guessing.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP MP. It pays the initial damaging skill and remains useful when a lone boss offers no kill refund; the finite70% refund does not replace upfront casting capacity. Current stats: MP S(25,24).

### thorned-armor

**Artifact:** Thorned Armor

- **Purpose:** Make being hit advance the team's physical damage plan.
- **Actual fit/evidence:** Knight Engage/Interpose and Paladin Defiance naturally receive hits; `interception.ts`; physical races/mitigation in resolver. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An Orc strikes the tank, who survives and automatically retaliates against that living attacker.
- **Marginal benefit:** Three room strikes with45% base A offense term. Worked A100 means45 offense before target defense/race; not45 true damage.
- **Slot distinction:** Spiked Cloak returns a fraction of actual loss; Thorned scales from the wearer's Attack. Brooch needs affliction and produces fire.
- **Verdict:** KEEP. Suitability must say physical tank because a caster's small A cannot fuel meaningful thorns.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Physical role with multiple native attackers; match the Attack package, target state and actual hit type rather than requiring a named class.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(8,16).

### venomous-dagger-relic

**Current mechanics:** [Venomous Dagger (Relic)](artifact-rework-1.3.0.md#venomous-dagger-relic). The review below records the earlier rule.

**Artifact:** Venomous Dagger (Relic)

- **Purpose:** Provide Poison coverage to a direct attacker without requiring Rogue/Plague Doctor.
- **Actual fit/evidence:** Rogue Venom Brand rewards Poison; existing Poison I is4+2.5% target maxHP per tick; races in `data/monster-races.json` make Wraithkin and toxic ooze poor targets. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Archer hits a durable beast that will survive into later round-start ticks, while the team lacks another Poison applicator.
- **Marginal benefit:** Three room applications lasting2 future round-start ticks. Worked target maxHP200 gives9 raw damage/tick before status-defense/resistance.
- **Slot distinction:** Claw supplies Bleeding through basics; Dagger supplies Poison through any ordinary direct action; Serpent Ring transfers an existing poison engine.
- **Verdict:** KEEP. Do not market guaranteed effective damage against poison-immune targets or enemies killed before the next round starts.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Poison application and its status damage are independent of wearer ATK; the direct-action predicate also permits casters. Current stats: None; mechanism-only.

### vampiric-fang

**Artifact:** Vampiric Fang

- **Purpose:** Convert a direct attacker's real damage into bounded self-recovery.
- **Actual fit/evidence:** Rogue Flurry Assault, Viking Spinning Axe, Archer Volley Shot; damage HP loss and overkill accounting in resolver/combat. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An injured Archer uses Volley against a pack; sum actual HP removed across targets for one recovery.
- **Marginal benefit:** Three room heals min(18% actual direct HP removed,10% H). Worked200 HP removed and H400 heals36; overkill is excluded.
- **Slot distinction:** Bloodthirsty spends future Bleeding duration for a fixed full heal; Fang needs no DoT and never reduces allies' future damage.
- **Verdict:** KEEP. Whole-action aggregation supports AoE but one room use, not a payout per hit/target.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Damage-to-healing conversion already supplies the sustain role for any direct attacker. Remove extra ATK instead of giving the conversion an unrequested physical-stat bias. Current stats: None; mechanism-only.

### featherweight-boots

**Artifact:** Featherweight Boots

- **Purpose:** Trade speed advantage for short burst while accepting a persistent disadvantage against faster enemies.
- **Actual fit/evidence:** Rogue base SPD20, Ninja16, Paladin5 versus Slime5, Goblin16, Bat18/20 in monsters; raw Speed is separate from buff priority. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Rogue with boots SPD22 attacks a Goblin16 for a ready26% bonus; Paladin7 versus Bat18 takes the25% penalty.
- **Marginal benefit:** Two beneficial room uses of20%+SPD gap; lower SPD gives continuous -25%. The debuff penalty survives exhausting beneficial charges.
- **Slot distinction:** Runner Cord builds momentum from kills; Boots is immediate match-up selection. Second-Hand Dial instead rewards attacking faster enemies.
- **Verdict:** KEEP — user-locked. Explicit pre-equip warning that the downside remains after both uses are gone; do not quietly relax that tradeoff.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP SPD+2 exactly. Speed directly enables the user-defined self-versus-enemy damage condition and mitigates the slower-wearer penalty. Current stats: SPD +2.

### quickcharge-rune

**Current mechanics:** [Quickcharge Rune](artifact-rework-1.3.0.md#quickcharge-rune). The review below records the earlier rule.

**Artifact:** Quickcharge Rune

- **Purpose:** Increase reuse of an actual successful debuff skill.
- **Actual fit/evidence:** Knight Breach CD3, Mage Frost Lance CD3, Plague Doctor Blinding Vial CD2, Ninja Throwing Knives CD2; Warlock Hex has no skill cooldown and cannot qualify. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Plague Doctor lands Blinded with Blinding Vial on an Orc and reuses that control earlier.
- **Marginal benefit:** CD2 Artifact reduces only the applying skill's active cooldown by1; Blinding Vial2 becomes1 before round end, then0 for the next command phase, saving one usable round. A skill already discounted to effectiveCD1 would reach0 at normal round end anyway and must not consume the proc.
- **Slot distinction:** Executioner's Whetstone rewards a kill on its killing skill; Rune rewards a meaningful landed debuff, no kill needed.
- **Verdict:** KEEP. The UI must state actual qualifying skills, excluding zero-CD Hex/Fireball even when their debuffs land. Chance to land the class debuff is not made certain by the Artifact.

- **Final disposition:** REPAIRED / CLARIFIED. A reduction must advance a legal selectable turn; do not spend CD on a numerical1→0 change that natural round-end ticking would clear anyway.
- **Current mechanism:** After wearer successfully applies a harmful status through a paid non-ultimate skill, reduce that skill's remaining cooldown by 1.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Meaningful cooldown recovery is the tempo payoff; a permanent MP pool is a separate resource benefit, not required by the reduction. Current stats: None; mechanism-only.

### blackened-locket

**Artifact:** Blackened Locket

- **Purpose:** Support a conscious low-HP physical burst build with a real max-HP sacrifice.
- **Actual fit/evidence:** Viking passive Bloodrage and Desperate Cleave favor low HP; `data/classes.json` passive threshold50; normal Fear gain rises below60% HP in survival. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Viking already intentionally wounded uses Desperate Cleave while at<=40%, rather than a caster self-harming purely to proc gear.
- **Marginal benefit:** Three room whole-action +40% bonuses; ATK S(14,28) competes against -HP S(30,15). These are not free damage because the run becomes easier to end permanently.
- **Slot distinction:** Borrowed Breath spends HP on cast; Locket sacrifices maximum reserve and requires an existing wounded state.
- **Verdict:** KEEP. Mark the danger to thin casters and the current-maxHP threshold. Do not conflate HP cost with hostile damage for other Artifact triggers.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the declared cursed package. Its positive reserve/offense or mitigation and its explicit penalties are one tradeoff; do not delete a penalty or quietly remove its compensation in this stat-cleanup pass. Current stats: HP -S(30,15); ATK S(14,28).

### shackle-of-hunger

**Current mechanics:** [Shackle of Hunger](artifact-rework-1.3.0.md#shackle-of-hunger). The review below records the earlier rule.

**Artifact:** Shackle of Hunger

- **Purpose:** Make a low-MP basic-heavy striker a deliberate alternate build.
- **Actual fit/evidence:** Knight sword basic, Rogue Stab, Archer Quick Shot remain free; classes' paid skills are weakened by the stated penalty. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Rogue conserves MP through a normal room and uses a ready enhanced Stab instead of Knife Throw.
- **Marginal benefit:** CD2 basic bonus +50%, permanent ATK S(12,24), but all paid damage -15% and Defense penalty. Worked normal basic40 becomes60 before caps.
- **Slot distinction:** Ring of Focus uses basics to restore resources; Shackle instead commits the character toward damage from basics, with paid-skill opportunity cost.
- **Verdict:** KEEP. Remove the stray 'refunds no MP' phrase; absence of a refund is not an effect. This is an explicit specialization, not an accidental generic trigger.

- **Final disposition:** REPAIRED / CLARIFIED. Remove the redundant no-refund phrase; keep the clear basic-attack gain and paid-damage penalty.
- **Current mechanism:** A basic attack gains +50% direct damage, but paid damaging skills always deal -15% direct damage.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the declared cursed package. Its positive reserve/offense or mitigation and its explicit penalties are one tradeoff; do not delete a penalty or quietly remove its compensation in this stat-cleanup pass. Current stats: DEF -D(8,15); ATK S(12,24).

### unstable-core

**Current mechanics:** [Unstable Core](artifact-rework-1.3.0.md#unstable-core). The review below records the earlier rule.

**Artifact:** Unstable Core

- **Purpose:** Allow a caster to overdraw MP for a larger paid burst while attracting more attacks.
- **Actual fit/evidence:** Mage Fire Pillar/Lightning Storm, Warlock Withering Curse; weighted targeting reads aggro in monster AI, so aggro+25 is an actual risk. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Mage finishes a dangerous pack sooner with a ready boosted spell, but becomes a more attractive target while carrying the unstable core.
- **Marginal benefit:** CD3 +40% direct damage with +20% MP surcharge;14 MP spell proposes17 after upward rounding before other modifiers. Permanent MP package increases reserve; aggro risk remains every round.
- **Slot distinction:** Famine restricts resource recovery for efficiency; Core spends more resource for burst. No filler action prerequisite.
- **Verdict:** KEEP. UI must preview the surcharge before queueing and the persistent aggro consequence; no claim that extra MP makes it unconditionally better.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the declared cursed package. Its positive reserve/offense or mitigation and its explicit penalties are one tradeoff; do not delete a penalty or quietly remove its compensation in this stat-cleanup pass. Current stats: MP S(30,30); aggro +25.

### heavy-guilt

**Current mechanics:** [Heavy Guilt](artifact-rework-1.3.0.md#heavy-guilt). The review below records the earlier rule.

**Artifact:** Heavy Guilt

- **Purpose:** Absorb another character's looming Fear-tier penalty by carrying the emotional burden oneself.
- **Actual fit/evidence:** Fear tiers40/70/100 in balance; adjustFear/faith resistance in survival; Paladin ignores Fear effects but still accumulates a capped Fear number. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An ally at68 is about to receive6 post-resistance hostile Fear; wearer20 can accept4.1 so ally ends69.9 and wearer24.1.
- **Marginal benefit:** Current Fang-like heal is a duplicate. Proposed transfer amount is raw resisted gain needed to end0.1 below next threshold, <=10 and <=100-wearerFear, with conserved one-decimal points and no second resistance pass.
- **Slot distinction:** Vampiric Fang/old Guilt both heal a percentage of direct damage with identical cap/room count; transfer instead protects another ally's accuracy/damage/action reliability and is unique in this catalog.
- **Verdict:** CHANGE. Replace lifesteal with the parent's specified tier-crossing hostile-Fear transfer, R3, keeping DEF curse/HP package. If the full necessary transfer cannot prevent the tier change, skip. Compute before receiver's0..100 clamp; at Fear100 no next tier. Paladin is an intentional finite-capacity bearer, not unlimited deletion.

- **Final disposition:** REPAIRED / CLARIFIED. Replace the Fang-like lifesteal with an atomic conserved Fear transfer that actually prevents another ally crossing its next Fear tier; preserve R3 and the cursed Defense burden.
- **Current mechanism:** When an ordinary hostile Fear gain would move another living party member into a higher Fear tier, transfer just enough of that incoming Fear to wearer to keep the ally 0.1 below that next tier threshold, provided at most 10 Fear can be transferred and wearer has capacity to receive it.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the declared cursed package. Its positive reserve/offense or mitigation and its explicit penalties are one tradeoff; do not delete a penalty or quietly remove its compensation in this stat-cleanup pass. Current stats: DEF -D(8,15); HP S(30,12).

### worn-wedding-band

**Current mechanics:** [Worn Wedding Band](artifact-rework-1.3.0.md#worn-wedding-band). The review below records the earlier rule.

**Artifact:** Worn Wedding Band

- **Purpose:** Supply protective intervention when another party member is critically hurt.
- **Actual fit/evidence:** Any living character can wear it; Knight guarding Mage, Acolyte healing others are actual party roles; enemy attacks choose wounded targets in monster AI. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An exposed Mage survives a Bat strike at30% maxHP; another living wearer adds a buffer without spending a heal action.
- **Marginal benefit:** CD3 shield0.15 of recipient's base HP; worked ally baseHP100 grants15. Cannot undo the original lethal hit.
- **Slot distinction:** Oathkeeper shields the high-aggro wearer while ally is wounded; Wedding Band protects the actual wounded ally and has no aggro requirement.
- **Verdict:** KEEP. Strong name/lore relationship and independent action economy. 'Other' ally and post-survival timing must remain explicit.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. The recurring emergency shield protects another ally and scales from that ally's base HP; adding wearer HP is unrelated to that value. Current stats: None; mechanism-only.

### childs-whittled-horse

**Artifact:** Child's Whittled Horse

- **Purpose:** Provide a finite consolation and stabilizer after a non-Paladin actually loses control.
- **Actual fit/evidence:** Fear Broken is100 and lose-control chance25% in combat balance; Paladin `retribution.ignoresFearEffects` prevents this path; `resolver.ts` fear rolls. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Mage at100 Fear loses its turn in a long guard fight; the keepsake removes18 and adds8% H shield for ensuing damage.
- **Marginal benefit:** One event can lower100 to82, leaving Panicked but avoiding another Broken roll until Fear builds again;2 room uses.
- **Slot distinction:** Sleepless Watch prevents the lost turn; Horse reacts afterward. It cannot be advertised as immediate action recovery or stun cleansing.
- **Verdict:** KEEP. This is an explicitly conditional keepsake. Do not recommend it to Paladin or imply it has no waiting cost.

- **Final disposition:** REPAIRED / CLARIFIED. Show that Paladin Fear immunity prevents the real lost-turn trigger; Defense alone is not a signature-compatibility claim.
- **Current mechanism:** After wearer loses a scheduled action to Fear, remove 18 Fear and shield wearer for 8% H.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(8,15).

### half-a-chalice

**Artifact:** Half a Chalice

- **Purpose:** Use a real healing cast to restore a second wounded ally without a second action.
- **Actual fit/evidence:** Acolyte Heal/Mass Heal, Paladin Lay on Hands/Vigil, Plague Doctor Healing Draught/Total Plague in classes; actual healing uses missing-HP caps in resolver. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Acolyte heals Knight while Rogue is also hurt; the smaller spill reaches the lowest-HP eligible other ally.
- **Marginal benefit:** User rule:35% effective noncritical normal heal; team heal uses average across all targeted living members including zero recovery. Worked100 normal/150 crit gives35, or team0/40/80/120 gives21.
- **Slot distinction:** Linen Wrap returns HP to caster; Tethered Needle creates shield on original healed recipient; Chalice heals another ally.
- **Verdict:** KEEP — user-locked. Preserve once/action and exclude self from secondary, even though team average may include self. It gives no signature payoff if no eligible other wounded ally exists.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Healing-role specialization: real repeatable healing on Acolyte, Plague Doctor and Paladin; inspect MAG fit separately.
- **Stat budget review:** REMOVE ALL STATIC STATS. The35% effective noncritical heal transfer is already a complete healer choice. Wearer HP neither scales the transfer nor selects its patient. Current stats: None; mechanism-only.

### resonant-tuning-fork

**Artifact:** Resonant Tuning Fork

- **Purpose:** Turn a successful area magic action into a predictable subsequent magic window.
- **Actual fit/evidence:** Mage Fire Pillar/Lightning Storm and Plague Doctor Toxic Fog/Volatile Flask are real paid magic AoE; single-caster follow-up Fireball also exists. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Mage damages two Slimes with Fire Pillar, then the same Mage's next Fireball can consume the surviving target's mark; no second caster is required.
- **Marginal benefit:** Each mark grants +25% damage for one later ordinary magic action against that enemy; no extra roll, CD2, creating action excluded.
- **Slot distinction:** Stormglass immediately adds one lightning strike; Fork prepares a later magic-only action, not generic Defense loss or a mandatory basic rotation.
- **Verdict:** KEEP. Require one actual area-magic skill in the roster and expose that constraint; same-root multihits and DoT cannot instantly cash the mark.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster specialization with multiple native classes, including Mage/Warlock/Jester where the resolved action qualifies; not a single-class trigger.
- **Stat budget review:** REMOVE ALL STATIC STATS. Party magic follow-through marks define the support role. Extra personal MAG adds a second generic caster reward rather than being needed for the marks. Current stats: None; mechanism-only.

### bitter-root-charm

**Artifact:** Bitter Root Charm

- **Purpose:** Let a character cleanse an existing affliction without spending its combat action.
- **Actual fit/evidence:** Spider Webbed, Snake Poisoned, Orc Brute Weakened, Dark Knight Stunned in monster skills; resolver status removal and ordinary turn-loss tests. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A stunned support reaches scheduled turn start and the herb can remove its oldest harmful status before it attempts its normal action.
- **Marginal benefit:** CD3 removes one oldest harmful status and heals0.06 H; worked H100 gives6. It may cleanse an older Poison instead of a newer stun.
- **Slot distinction:** Thread blocks application twice/room; Root waits until a turn starts and may repeat. Its reliability depends on actual status ordering, not choosing the best cleanse.
- **Verdict:** KEEP. Clearly show oldest-status targeting and preserve normal nonremovable special states; otherwise a claim of guaranteed stun rescue would be false.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Recurring removal of an actual harmful status plus6%H recovery is self-contained. The recovery remains base-H-scaled without extra maxHP. Current stats: None; mechanism-only.

### hunters-tally-stick

**Artifact:** Hunter's Tally Stick

- **Purpose:** Improve the chance of finishing a tough, already-wounded opponent through armor.
- **Actual fit/evidence:** Archer Piercing Arrow and Rogue Backstab/Flurry, Knight sword; physical mitigation formula in resolver; armored Beetle/Golem/guard enemies are real. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Archer attacks an armored guard at30% HP; bypass stacks/combines according to the shared Defense-ignore rules rather than simply adding damage.
- **Marginal benefit:** Three room actions ignore30% Defense on one low-HP target. Worked offense100/DEF40: F(100,28)-F(100,40) is about10.0 extra before other modifiers.
- **Slot distinction:** Ancient Sword pressures healthy targets; Tally targets the armored end of a fight. It is not extra damage against an already zero-Defense rat.
- **Verdict:** KEEP. Need a data-defined combination rule with Piercing Arrow's own50% ignore, so two sources cannot accidentally produce invalid negative Defense.

- **Final disposition:** REPAIRED / CLARIFIED. Add its30 percentage points to resolved skill Defense ignore, clamp0–100%, and floor remaining ordinary Defense at zero; shell/immunity remain protected.
- **Current mechanism:** A direct action against a target at or below 35% HP bypasses 30% of its Defense.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(10,18).

### grave-salt-vial

**Artifact:** Grave Salt Vial

- **Purpose:** Remove a known ordinary enemy defense through purification, not a Poison hoop.
- **Actual fit/evidence:** Gargoyle `settle-into-stone` and Skeleton Warrior `guard-stance` apply guard; Zombie Knight guard-position uses guard-ii; exact allowed IDs in current spec. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A normal attacker hits a guarded Gargoyle and removes Guard for following allies, while protected boss phase buffs remain.
- **Marginal benefit:** CD2 strips one actually present allowlisted unprotected buff; immediate value is subsequent attacks meeting lower Defense, not retroactive boost to triggering hit.
- **Slot distinction:** Quickcharge accelerates a user's own debuff skill; Salt removes enemy advantage. It is neither broad boss-mechanic cancellation nor a poison application item.
- **Verdict:** KEEP — user-locked allowlist/protected-state requirement. Implementation must add real per-instance protection metadata rather than assume every Elite buff is dispellable.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Allowlisted buff removal works through any ordinary direct attacker. MAG does not improve dispel and unnecessarily biases the package toward casters. Current stats: None; mechanism-only.

### executioners-whetstone

**Current mechanics:** [Executioner's Whetstone](artifact-rework-1.3.0.md#executioners-whetstone). The review below records the earlier rule.

**Artifact:** Executioner's Whetstone

- **Purpose:** Recycle the skill that secured a kill, enabling another execution sooner.
- **Actual fit/evidence:** Archer Volley CD2, Ninja Throwing Knives CD2, Mage Fire Pillar CD2; Rogue Backstab CD1 is a mathematical reduction but normally not meaningful tempo; Fireball/Knife Throw have no CD and are ineligible. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Archer's Volley kills one Goblin in a pack; that same Volley cooldown2 becomes0 instead of reducing some unrelated skill.
- **Marginal benefit:** One CD2 Artifact activation reduces its killing skill's remaining cooldown by2 to a floor0; several kills in one action still one benefit.
- **Slot distinction:** Rune rewards applied debuffs; Whetstone rewards kills. It is a finisher's sharpening tool, not a global skill reset.
- **Verdict:** KEEP — user-locked. Must show ineligibility for no-CD finishers and effectiveCD1 cases that gain no next-command timing advantage, and no reset of limited-use charges even if an ultimate qualifies. CD2->0 normally saves one usable round because round end already decrements once; do not report every two-point subtraction as two saved turns.

- **Final disposition:** REPAIRED / CLARIFIED. Keep the requested killing-skill-only reduction2 and ArtifactCD2; skip a reduction with no real next-command availability improvement, with no fallback to another skill.
- **Current mechanism:** After wearer's ordinary skill directly kills an enemy, reduce only that same killing skill's active remaining cooldown by 2.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(12,22).

### oathkeepers-buckle

**Current mechanics:** [Oathkeeper's Buckle](artifact-rework-1.3.0.md#oathkeepers-buckle). The review below records the earlier rule.

**Artifact:** Oathkeeper's Buckle

- **Purpose:** Protect the actor who is currently carrying team threat while another ally is vulnerable.
- **Actual fit/evidence:** Paladin base aggro22 plus Defiance, Knight20 plus Taunt; monster weighted targeting uses aggro; `data/classes.json` and monster AI. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Paladin has highest aggro, takes real HP damage, and a Mage elsewhere in the party is below50% maxHP.
- **Marginal benefit:** User rule grants wearer15% current post-action HP as shield,1/round and3/room. Worked currentHP200 gives30, not15% of maxHP.
- **Slot distinction:** Wedding Band shields the wounded ally; Oathkeeper reinforces the high-threat protector and deliberately does not heal the ally.
- **Verdict:** KEEP — user-locked. Highest-aggro ties, strict ally<50 and after-damage HP basis are real requirements; current HP declining can make its shield small.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(10,20).

### cracked-bloodstone

**Artifact:** Cracked Bloodstone

- **Purpose:** Trade surplus MP for immediate absorption after a serious injury.
- **Actual fit/evidence:** Warlock Blood Pact can restore MP, Summoner/Paladin have actual resource needs; shared queued skill payment and the spec's unreserved-MP constraint are material. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A wounded support with spare MP but no room to heal immediately can convert a bounded surplus; a healer whose mana is reserved may correctly get no conversion.
- **Marginal benefit:** User formula spent=min(50% current MP,15% current maxMP), shield2*spent, total shield cap50% current maxHP. Worked MP100/100 spends15 and grants30 shield, not50% HP immediately.
- **Slot distinction:** Unlike Heart of Stone this spends a resource; unlike Eternal Vial it does not heal. The high ceiling is not per-proc magnitude.
- **Verdict:** KEEP USER RULE, FLAG TRADEOFF. Low-MP tanks get small shields, while healer MP conversion can be harmful. Required UI: projected MP left and reserved-skill exclusion; do not claim a guaranteed net survival advantage or auto-promote tier from the cap alone.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. MP-to-shield conversion defines the item. Remove the additional HP reserve; current-maxHP thresholds and50% shield ceiling now use the smaller actual equipped maximum, while the requested formula is preserved. Current stats: None; mechanism-only.

### hollow-reed

**Artifact:** Hollow Reed

- **Purpose:** Regain composure-linked MP after taking a real hit while still Calm.
- **Actual fit/evidence:** Acolyte Prayer/Warlock Blood Pact and party Faith management help maintain Fear<40; fearPerHit in survival; Paladin still accumulates Fear despite ignoring penalties. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A support survives a small hit early in a well-lit expedition and remains Calm after its Fear gain; enough MP returns for later support.
- **Marginal benefit:** CD2 restore0.06 M; worked M100 restores6, one Heal's rank-I cost. It does not fire if that hit moves Fear into Uneasy.
- **Slot distinction:** Gem rebates MP spending; Reed restores MP from calm under pressure, without spending a basic or copying a refund.
- **Verdict:** KEEP. Do not describe it as unconditional tank regeneration; recipient must actually take HP damage and stay Calm after the hit's Fear effects.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP MP as actual upfront skill/summon capacity alongside limited or conditional sustain. More maximum MP does not restore current MP on equip or enlarge a recovery explicitly based on M. Current stats: MP S(20,20).

### second-hand-dial

**Artifact:** Second-Hand Dial

- **Purpose:** Give a slow/reprisal actor useful offense even between its conditional windows.
- **Actual fit/evidence:** Paladin SPD5/aggro22, Knight SPD8, enemy Rat12/Bat18; live Speed differs from a buff skill's priority key in combat. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Paladin attacked by a faster Rat this round retaliates with Cross Slash; all direct hits in that eligible action get the target-specific modifier.
- **Marginal benefit:** Baseline+15% always; ready target bonuses make25/30/40% total. Worked normal100 gives140 when both conditions hold; during CD it still gives115.
- **Slot distinction:** Hourkeeper Eye opens an enemy for the whole party; Dial amplifies the wearer's direct response. No SPD or mandatory acted-last sequence.
- **Verdict:** KEEP — user-locked formula with approved passive-baseline revision. Same-round HP attribution must include only actual positive loss from that target.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP NO STATS. The continuous15% damage plus conditional CD3 increments already occupies its entire power budget; do not add a stat to match other items. Current stats: None; no permanent or temporary SPD bonus.

### ashbound-brooch

**Artifact:** Ashbound Brooch

- **Purpose:** Make a debuffed tank retaliate with fire rather than depend on caster stats.
- **Actual fit/evidence:** Slime Acid Spit, Snake Poison Bite, Fire Elemental Ember Lash inflict actual harmful statuses; Knight has G0, Paladin has A/G, so P scaling is necessary. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Knight already carrying Acid Burn takes another attack and returns a fire strike; undead fire weakness can increase it, Fire Elemental immunity can nullify it.
- **Marginal benefit:** Three room strikes use0.35 P fire offense. Worked A100/G0 uses35 before defenses; explicit fire overrides P's default physical/magic type.
- **Slot distinction:** Thorned Armor is unconditional physical retaliation; Brooch specifically turns ongoing affliction into fire response.
- **Verdict:** KEEP. Define the affliction snapshot after the hostile action so a newly applied debuff's timing is consistent; no blanket claim of usefulness against fire-immune enemies.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(8,16).

### alchemists-stopcock

**Artifact:** Alchemist's Stopcock

- **Purpose:** Get more useful recovery from a consumed battle item, preserving finite supplies.
- **Actual fit/evidence:** `data/items.json`: Small Health Potion60, Small Mana Potion30, Field Tonic90; item use replaces a skill action in combat. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A healer uses a needed mana potion during a guard fight; the existing item action is still useful without the Artifact.
- **Marginal benefit:** Three room item actions gain40% recovery: worked potion60->84 HP,30->42 MP, subject to missing-resource caps. It cannot invent a cure benefit on a no-recovery item.
- **Slot distinction:** Chalice/Wrap trigger ordinary healing skills; Stopcock specializes in consumables and spends no second action but does spend inventory.
- **Verdict:** KEEP. Explicitly mark incompatibility with Famine Cup's received-MP ban and avoid triggering on a fully wasted potion or a cure-only item.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Consumable recovery amplification supports either HP or MP recipients; permanent wearer MP is an extra reserve rather than the recovery mechanism. Current stats: None; mechanism-only.

### mourners-bell

**Artifact:** Mourner's Bell

- **Purpose:** Turn an actual kill into team composure, supporting aggressive parties without a dedicated Fear healer.
- **Actual fit/evidence:** Rogue finisher/Archer Volley are real direct killers; Fear affects non-Paladin accuracy at40 and damage at70; survival has separate ordinary victory relief. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** An attacker kills one Goblin while other enemies remain; allied Mage/Acolyte Fear can fall below a penalty threshold before their remaining actions.
- **Marginal benefit:** Two room pulses remove10 Fear from every other living member; up to30 party points per use with four survivors. It does not affect wearer.
- **Slot distinction:** Pendant/Reed handle self; Bell is kill-driven party relief and does not require a support action.
- **Verdict:** KEEP. At final kill, apply only useful recovery before/with normal victory relief; no double claim that ordinary victory relief is the item's contribution.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. The kill already relieves teammates' Fear. Extra wearer HP neither strengthens that relief nor belongs to its team-composure payoff. Current stats: None; mechanism-only.

### tethered-needle

**Current mechanics:** [Tethered Needle](artifact-rework-1.3.0.md#tethered-needle). The review below records the earlier rule.

**Artifact:** Tethered Needle

- **Purpose:** Add future protection to a real effective heal without moving that heal to someone else.
- **Actual fit/evidence:** Acolyte Heal, Paladin Lay on Hands, Plague Doctor Healing Draught; normal missing-HP behavior in resolver. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Acolyte heals the high-aggro Knight, who will likely take another hit before healer can act again.
- **Marginal benefit:** Three room shields of35% actual HP restored on first effective recipient. Worked80 recovery grants28 shield, capped by recipient shield budget.
- **Slot distinction:** Half Chalice heals a different ally; Needle protects the originally healed ally; Linen Wrap heals the caster.
- **Verdict:** KEEP. Full-health overheal must not weave a shield from zero actual restoration. Follow shared first-recipient and no recursive Artifact-heal rules.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Healing-role specialization: real repeatable healing on Acolyte, Plague Doctor and Paladin; inspect MAG fit separately.
- **Stat budget review:** REMOVE ALL STATIC STATS. The35% effective-heal-to-shield conversion is the selection reason. Remove the additional ordinary-Magic budget; Paladin has real Magic Power, but its HP-scaled healing and this conversion do not require that stat. Current stats: None; mechanism-only.

### wardens-key

**Current mechanics:** [Warden's Key](artifact-rework-1.3.0.md#wardens-key). The review below records the earlier rule.

**Artifact:** Warden's Key

- **Purpose:** Make genuine interception less expensive to the guardian.
- **Actual fit/evidence:** Knight Interpose/Watchful in classes and `interception.ts`; promoted Guardian Ember can separately supply guaranteed eligible interception. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Knight intercepts a Bat's single-target attack for Mage and reduces the redirected action itself.
- **Marginal benefit:** CD2 reduces eligible incoming action damage25%. Worked40 post-normal damage becomes30, saving10; protection is before HP loss.
- **Slot distinction:** Wooden Shield blocks a capped flat amount from one single-target hit without interception; Key mitigates the whole intercepted action and still requires actual interception.
- **Verdict:** KEEP. Knight is the natural fit, not every tank. AoE damage cannot be retroactively called interception.

- **Final disposition:** REOPENED — applicability redesign required. Knight-only native interception; every other wearer needs another interception Artifact. The direction in the applicability audit is not yet an applied mechanic.
- **Applicability audit:** REDESIGN REQUIRED. Knight-only native interception; every other wearer needs another interception Artifact.
- **Stat budget review:** KEEP the protective durability package: the current interception role requires surviving redirected damage. The separate applicability redesign remains open; stat removal is not a substitute for fixing that restriction. Current stats: DEF D(10,20).

### ember-wick

**Current mechanics:** [Ember Wick](artifact-rework-1.3.0.md#ember-wick). The review below records the earlier rule.

**Artifact:** Ember Wick

- **Purpose:** Add a second burning pressure channel to a real status-control spell while Faith is maintained.
- **Actual fit/evidence:** Warlock Hex guarantees Hexed rank1, Rogue Poison Bomb has Poison, Jester Jeer applies Weakened; existing Burning is6+3% maxHP raw/tick; Faith decays in survival. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Warlock in a high-Faith expedition Hexes an undead enemy, adding fire damage that exploits an actual race weakness.
- **Marginal benefit:** Three room Burning applications lasting2 future round-start ticks. Worked targetHP200 gives12 raw/tick before defenses/resistance, plus possible undead fire weakness.
- **Slot distinction:** Venom Dagger supplies Poison from a direct action regardless of Faith; Wick extends an existing debuff role into fire and can work on non-damaging debuffs.
- **Verdict:** KEEP with precise no-op eligibility. Exclude an already-unchanged Burning application from spending a room use; a Fireball already burning the target should not waste the item merely because Burning was that action's harmful status.

- **Final disposition:** REPAIRED / CLARIFIED. Skip unchanged extra Burning before attempting it; a meaningful resisted attempt follows ordinary status-spend rules.
- **Current mechanism:** After wearer applies a harmful status through a skill while Faith is at least 60, add Burning for 2 ticks to that enemy.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Faith plus actual harmful-status application supplies the elemental effect; fixed status damage is not powered by extra MAG. Current stats: None; mechanism-only.

### binding-spool

**Current mechanics:** [Binding Spool](artifact-rework-1.3.0.md#binding-spool). The review below records the earlier rule.

**Artifact:** Binding Spool

- **Purpose:** Protect an injured existing summon rather than force repeated summoning.
- **Actual fit/evidence:** Summoner Goblin/Spirit/Golem have HP/action profiles in `data/summons.json`; summon turn flow in `combat.ts`; Shadow Clone is a deliberate decoy with death burst, not an obvious protection target. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A Healer Spirit survives low and can deliver another ordinary heal if a small shield stops the next hit.
- **Marginal benefit:** CD2 grants0.15 summon baseHP to one qualifying owned summon. Worked baseHP100 gives15; no inherited character shield budget or extra action.
- **Slot distinction:** Baton improves existing summon output; Spool prolongs their presence; Crown Unburied rewards departure, so those can be alternative plans.
- **Verdict:** KEEP with compatibility disclosure: not recommended automatically for expendable clone/expiry builds, and action-expiry still occurs despite shielding. Actual targeting includes summons through `combat.ts::livingPlayerSideEnemyFacingRefs` and `monsterAI.ts::pickTargets`, so the protective event is real. Shield cannot prevent maxActions expiry. Shadow Clone has2 actions and a zero-Attack basic/on-hit Bleeding plus death burst; it is not literally a no-action unit.

- **Final disposition:** REOPENED — applicability redesign required. Summoner and Ninja can own summons, but protecting a fixed-20-HP two-action clone is not equivalent to sustaining an active Summoner companion. The direction in the applicability audit is not yet an applied mechanic.
- **Applicability audit:** REDESIGN REQUIRED. Summoner and Ninja can own summons, but protecting a fixed-20-HP two-action clone is not equivalent to sustaining an active Summoner companion.
- **Stat budget review:** KEEP MP as actual upfront skill/summon capacity alongside limited or conditional sustain. More maximum MP does not restore current MP on equip or enlarge a recovery explicitly based on M. Current stats: MP S(20,18).

### scholars-insight

**Current mechanics:** [Scholar's Insight](artifact-rework-1.3.0.md#scholars-insight). The review below records the earlier rule.

**Artifact:** Scholar's Insight

- **Purpose:** Let a paid useful support buff also replenish the recipient's casting resource.
- **Actual fit/evidence:** Acolyte Heal adds Consoled, Prayer adds Fortify; Knight Rally adds Rallied; Warlock Blood Pact applies Pact and MP recovery in classes. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** Acolyte heals an injured allied Mage and applies/refreshes Consoled, returning a small extra MP amount while doing necessary support work.
- **Marginal benefit:** Two room effects restore6% recipient baseMP but share80% actual source-cost budget. Worked recipientM100/cost6 proposes6 but total spend-based recovery cannot exceed4.8 before rounding.
- **Slot distinction:** Small Gem refunds wearer; Insight transfers value to the supported ally and does not generate mana from unchanged buffs.
- **Verdict:** KEEP at Rare. Verify a refresh truly increases useful remaining duration; do not fire from a cheap harmless self-buff or silently ignore the shared actual-cost cap.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Actual ally-buff skill paths on Knight/Acolyte/Ninja/Jester/Paladin/Summoner where target/state/payment qualify; no one-class lock.
- **Stat budget review:** REMOVE ALL STATIC STATS. Useful paid ally-buffing converts a bounded actual cost into ally MP. MAG neither increases that pool nor benefits every native support class. Current stats: None; mechanism-only.

### vigil-cloth

**Current mechanics:** [Vigil Cloth](artifact-rework-1.3.0.md#vigil-cloth). The review below records the earlier rule.

**Artifact:** Vigil Cloth

- **Purpose:** Combine effective healing with modest Fear support on that healed ally.
- **Actual fit/evidence:** Acolyte Heal/Mass Heal, Paladin Lay on Hands, Plague Doctor Healing Draught; ordinary Heal already has Consoled that reduces Fear gain, not identical direct relief. Reference IDs above are in `data/classes.json`; named enemy/status effects are in `data/monsters.json`, `data/monster-skills.json` and `data/status-effects.json`.
- **Scenario:** A healer restores HP to a Panicked Archer at75; the item's8-point relief takes them to67 for subsequent accuracy/damage checks.
- **Marginal benefit:** Three room reductions of8 on the first effectively healed other member, up to24. It does not promise full-team relief from Mass Heal.
- **Slot distinction:** Half Chalice adds HP to someone else; Cloth steadies the original healed person. Consoled reduces future Fear, while Cloth immediately removes existing Fear.
- **Verdict:** KEEP at Rare. Actual missing HP required; at full HP use real Prayer/Rally instead of a filler Heal just to farm relief.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Healing-role specialization: real repeatable healing on Acolyte, Plague Doctor and Paladin; inspect MAG fit separately.
- **Stat budget review:** KEEP HP as its modest healer-survival baseline. Only8 Fear on three effective heals is a small conditional budget; do not strip this into an assumed strong mechanism-only Rare. Current stats: HP S(35,16).

## Unique — 33 entries
### guardians-unburnt-ember

**Artifact:** Guardian's Unburnt Ember

- **Purpose:** Emergency single-target bodyguard that keeps an endangered ally alive without requiring that wearer already be a Knight.

- **Actual fit/evidence:** Knight Interpose/Watchful in data/classes.json and src/engine/interception.ts establish real interception rules. The Artifact also grants its own user-defined interception; Paladin does not inherently intercept through Guardian Angel. At level 38 Knight has base H717, DEF75 by data/level-growth.json + data/growth-weights.json + party.ts characterBaseStats.

- **Scenario:** An existing Goblin opportunistic attack is aimed at a teammate under half HP; or Giant Spider venom-bite targets a webbed wounded member. Both are existing single-target damaging actions (data/monsters.json, data/monster-skills.json). This cannot substitute for protection from Dragon fire-breath AoE.

- **Marginal benefit:** If intercepted action removes 100 Knight HP and he survives, candidate heal is round(0.01*717+0.5*100)=57; net wearer loss43 while the endangered ally avoids that action. Five Fear relief is separate. Maximum 3 interventions/room and1/round; no lethal-event resurrection.

- **Slot distinction:** Warden Key mitigates an already available interception; Pallbearer Chain heals the protected ally; this supplies interception itself plus wearer recovery. Shared family, different beneficiary and missing capability.

- **Verdict:** KEEP user-locked formula. Clarify that an Artifact-assisted retarget still belongs to the original hostile action; ordinary interception listeners may observe it, while its terminal heal/Fear effects cannot recurse.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the existing defensive package for ordinary survival between conditional protection. Iron Heel keeps its deliberate slow-Speed tradeoff; Guardian Ember needs to survive redirection; Mirrored Buckle has an unresolved shield-source dependence is not fixed by removing Defense. Current stats: DEF D(10,20).

### runners-ankle-cord

**Artifact:** Runner's Ankle Cord

- **Purpose:** Combat-long physical cleanup momentum, useful when one fast striker is expected to finish lesser enemies before fighting the remaining threat.

- **Actual fit/evidence:** Rogue base SPD20/A18, Ninja16/A12 and Archer13/A17 are in data/classes.json. Enemy Slime SPD5, Skeleton8 and Goblin16 are in data/monsters.json. Speed does not grow with level; current modifiers matter. Rogue level38 base A155/H614.

- **Scenario:** Rogue finishes a Slime while other room monsters remain; after its CD2 becomes ready, finishes another slower enemy if the room is long enough. A standalone guard without adds offers no pre-kill stack benefit; Lich raise-the-dead is an actual add-producing guard skill.

- **Marginal benefit:** Each successful stack on Rogue38 gives31 Attack and1SPD; two stacks give62 Attack and2SPD, beyond permanent SPD2. One stack per action, not per AoE kill. There is no additional permanent HP.

- **Slot distinction:** Featherweight Boots immediately exploit live Speed disparity for finite damage actions; Runner requires kills and improves subsequent combat performance. Executioner Whetstone instead recovers the killing skill cooldown.

- **Verdict:** KEEP user-locked rule; UI must distinguish multi-enemy/add encounters from a boss-only room and not promise two stacks in a short fight.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Physical role with multiple native attackers; match the Attack package, target state and actual hit type rather than requiring a named class.
- **Stat budget review:** TRIM. Keep the2SPD starter and all requested Attack/Speed momentum; remove the unrelated permanent HP padding. Current stats: SPD +2.

### surgeons-hook

**Artifact:** Surgeon's Hook

- **Purpose:** Extend an established Bleeding engine and allow wearer-owned applications to supply its sixth stack in prolonged non-immune encounters.

- **Actual fit/evidence:** Ninja throwing-knives and shuriken-storm apply bleeding for3 ticks; death-mark guarantees an application and scales its offenseMultiplier by5 points per Bleeding stack (data/classes.json). data/status-effects.json bleeding is currently cap5 and linear +100% per added stack. Skeletal enemies are bleed-immune (data/monster-races.json); Giant Spider beast/vermin is not bleed-immune.

- **Scenario:** Against Giant Spider, Ninja uses ordinary Bleeding skills while another source supports stacks/duration. Hook can extend a live family after direct damage and grant the sixth when5 already exist. This is a mid/late fight specialization, not an opening benefit.

- **Marginal benefit:** At fixed potency/defense six vs five stacks means20% more nominal Bleeding tick budget. Death Mark offense rises from125% at5 to130% at6 before other modifiers:4% more offense term, not5% more final damage. The +1tick extension can also preserve the entire existing stack bundle.

- **Slot distinction:** Red Glass Ampoule spends a stack for a hit; Bloodthirsty spends a future duration tick for HP. Hook produces/maintains status capacity rather than consuming it.

- **Verdict:** KEEP user-locked cap6/CD3. Never claim a lone Ninja easily reaches6 every room; the mechanism-only item has no benefit against bleed-immune targets. Display the setup requirement and distinguish ordinary new applications from terminal same-root Artifact callbacks.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Multiple direct attackers can extend an existing Bleeding family and supply the personal sixth stack; the natural team enabler is Ninja, not every physical class. Keep the user-defined global5/personal6/CD3 mechanism and disclose roster dependence.
- **Stat budget review:** REMOVE ALL STATIC STATS. Personal sixth-stack permission and duration extension are the item's specialization; neither scales with permanent Attack. Current stats: None; mechanism-only.

### spiked-cloak

**Current mechanics:** [Spiked Cloak](artifact-rework-1.3.0.md#spiked-cloak). The review below records the earlier rule.

**Artifact:** Spiked Cloak

- **Purpose:** Physical tank retaliation that returns damage after surviving direct attacks while giving durable Defense upfront.

- **Actual fit/evidence:** Knight Engage provokes/counters; Interpose draws attacks aimed at allies. Paladin Defiance raises aggro and Retribution already returns damage (data/classes.json). The proposed reflection is terminal, not an extra ordinary basic attack. At38 Knight A103/DEF75, Paladin A61/DEF79.

- **Scenario:** A Knight takes a Skeleton Guard shield-bash or Dark Knight measured-cut, or intentionally Interposes a hit. DoT/HP costs and fully absorbed hits do not supply real reflected HP damage.

- **Marginal benefit:** Actual HP loss100 yields40 return, bounded by60%A: Knight38 cap61.8, Paladin38 cap36.6. Defense D(12,24) supplies max(12,round((40+75)*.24))=28 extra Knight Defense, even when no hit lands. Better mitigation reduces the reflected amount; that is not free damage.

- **Slot distinction:** Thorned Armor creates a45%A physical strike up to3/room; Cloak returns actual suffered HP and repeats onCD2. Their scaling, defenses and long-fight value differ.

- **Verdict:** KEEP, with explicit physical-tank compatibility. Do not advertise universal retaliation: a Mage base A3 caps it near2 despite high G. Low-A casters should choose Ashbound Brooch or a different defensive item.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Physical role with multiple native attackers; match the Attack package, target state and actual hit type rather than requiring a named class.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(12,24).

### serpent-ring

**Current mechanics:** [Serpent Ring](artifact-rework-1.3.0.md#serpent-ring). The review below records the earlier rule.

**Artifact:** Serpent Ring

- **Purpose:** Poison transfer and a next-action damage opportunity when an existing poisoned enemy dies in a multi-enemy encounter.

- **Actual fit/evidence:** Rogue poison-coat on-hit, poison-bomb and Venomcraft are an actual self-contained Poison kit; Plague Doctor spreading-toxic-fog can supply team Poison (data/classes.json). The item has no static Attack package; physical and magic wearers can use team Poison, and Rogue G0 does not impair the percentage damage bonus.

- **Scenario:** Rogue poisons several normal enemies then a party direct hit finishes one, transferring Poison to another survivor. On an isolated final boss kill no secondary target exists; no proc is promised. All-Artifact-origin Poison tick kills are excluded by the spec terminal-source rule.

- **Marginal benefit:** One valid activation adds one ordinary Poison I2-tick application and +20% wearer direct damage on the next damaging action, maximum2/room. Status resistance/poison immunity still limit the transfer.

- **Slot distinction:** Venomous Dagger seeds Poison without needing a death; Ossuary Lantern converts afflicted deaths into magic damage; Ring carries the affliction forward and primes the same wearer.

- **Verdict:** KEEP with the source/secondary-target caveats visible. Preserve no spend when no legal secondary enemy remains; do not use an undead/poison-immune target as the example.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Any eligible wearer can exploit an ordinary Poison death; native team Poison sources include Rogue and Plague Doctor.
- **Stat budget review:** REMOVE ALL STATIC STATS. Poison death-spread and the next-action percentage bonus form the engine. Added Attack is not needed to spread Poison or use a magic follow-up. Current stats: None; mechanism-only.

### thunder-totem

**Current mechanics:** [Thunder Totem](artifact-rework-1.3.0.md#thunder-totem). The review below records the earlier rule.

**Artifact:** Thunder Totem

- **Purpose:** Repeatable no-MP lightning pressure from an existing caster, including when their action is lost to stun.

- **Actual fit/evidence:** Mage G16 and Warlock G15 base, with respective growth weights1.7, are real magic damage users. At38 Mage G145 and WarlockG144 (classes/growth-weights/level-growth). Mage fire-pillar/lightning-storm can consume MP quickly; this tick costs none. src/engine/combat.ts runs existing Artifact auto damage separately from queued actions.

- **Scenario:** Mage fights a non-lightning-immune Skeleton Guard or a normal multi-enemy room while conserving MP for upcoming rooms. In a stunned turn, own scheduled turn still exists under the proposed Artifact CD clock.

- **Marginal benefit:** Mage38 baseG145 gives87 offense in the60%G lightning strike before ordinary target mitigation/race resistance; MAG S(12,20) adds29 to ordinary wearer Magic Power, but does not recursively raise the base-stat proc coefficient. CD2 bounds repeat output.

- **Slot distinction:** Stormglass Orb adds immediate follow-up only after a paid magic attack; Totem needs no paid cast and its random target cannot be directed to a chosen priority enemy.

- **Verdict:** KEEP. Random targeting is a deliberate loss of control, not an extra trigger chance; filter targetability and show lightning immunity rather than claiming universal87 HP damage.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster specialization with multiple native classes, including Mage/Warlock/Jester where the resolved action qualifies; not a single-class trigger.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(12,20).

### armor-of-wholeness

**Current mechanics:** [Armor of Wholeness](artifact-rework-1.3.0.md#armor-of-wholeness). The review below records the earlier rule.

**Artifact:** Armor of Wholeness

- **Purpose:** Keep a hybrid/tank intact through an opening hit, with mixed permanent stats rather than an injury-dependent payoff.

- **Actual fit/evidence:** Paladin Cross Slash uses Attack+Magic Power and has baseHP125/DEF10; Knight uses Attack and high HP/Defense (data/classes.json). Cleanse support from Acolyte Purify or Mass Heal can restore the no-harmful-status condition. Proposed stats at Paladin38: +8Attack/+17Defense/+108baseHP.

- **Scenario:** Enter a room after rest/healing above75%HP; ward is ready before the next hostile direct action. An afflicted or already badly wounded party should not expect this particular signature until it cleanses/recovers.

- **Marginal benefit:** The ward prevents25% of one qualifying hostile direct action; an otherwise100HP action becomes75 before other layers. Mixed stats persist when the ward condition fails. CD3 prevents constant refreshing.

- **Slot distinction:** Leaden Mantle activates at low HP with a healing penalty; Wholeness rewards maintaining health/clean status and does not require taking damage first. Heart of Stone supplies absorption rather than a percentage ward.

- **Verdict:** KEEP. Distinct healthy-state role fits the unused/unworn lore. Preview must show its initial condition unmet on a low-HP party rather than advertising a free first-hit block.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP THREE STATS. ATK/DEF/HP are a deliberate bruiser package: Attack for ordinary physical/hybrid actions, Defense and HP for surviving and maintaining the healthy-state ward. Smaller split bonuses share one budget; this is not three full specialist bonuses. Current stats: ATK S(8,12); DEF D(8,14); HP S(40,16).

### bloodthirsty-blade

**Current mechanics:** [Bloodthirsty Blade](artifact-rework-1.3.0.md#bloodthirsty-blade). The review below records the earlier rule.

**Artifact:** Bloodthirsty Blade

- **Purpose:** Guaranteed fixed self-sustain for a wounded physical attacker, deliberately paid for by future Bleeding damage.

- **Actual fit/evidence:** Ninja throwing-knives/shuriken-storm ordinary3-tick Bleeding and physical attacks exist; bleeding-immune skeletal enemies do not qualify. Ninja38 baseH514/A126 gives a51HP promised recovery and28Attack from its stat package. Viking deep-wound is not bleeding: do not claim it alone enables this item.

- **Scenario:** Ninja is missing at least51HP and an ordinary Throwing Knives application leaves a surviving beast with3 ticks; after the ordinary action the item can spend one future whole-family tick and recover51. Sharp Claw2-tick Artifact application alone ordinarily has1 tick remaining by next round start and does not provide the advertised duration window.

- **Marginal benefit:** Exactly10%H recovered if the complete promised amount is available after existing ordinary recovery; no partial benefit or wasted duration spend. At high stack counts the sacrificed tick can be costly to team DPS; choose this for survival, not a guaranteed total-damage increase.

- **Slot distinction:** Vampiric Fang heals a percentage of immediate direct damage; Red Ampoule consumes a stack for a hit; Bloodthirsty consumes duration of all stacks for fixed HP and never the last tick.

- **Verdict:** KEEP revised mechanism. Maintain real round-start DoT timing and the no-waste atomic condition; an explicit UI duration/cost explanation is necessary for an informed choice.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Multiple physical wearers can exploit team Bleeding, but Ninja is the only native class that supplies the actual bleeding status. Viking Deep Wound is a different status, not an alternative. Sharp Claw is an optional Artifact route. Disclose the Ninja-or-external-Bleeding roster requirement; full 10%H/2-tick cost rules stay unchanged.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(12,22).

### phantom-step

**Current mechanics:** [Phantom Step](artifact-rework-1.3.0.md#phantom-step). The review below records the earlier rule.

**Artifact:** Phantom Step

- **Purpose:** Self-contained single-hit emergency evasion with a subsequent return strike; useful without a separate dodge Artifact.

- **Actual fit/evidence:** Enemy basic attacks and single-target skills such as Goblin bite and Zombie Knight diseased-blade actually exist. Ninja Afterimage supplies ordinary dodge, but this item does not require it. src/engine/artifacts.ts rollDodge shows SPD itself is not a dodge probability.

- **Scenario:** A fragile Mage or a frontline Ninja is otherwise hit by one evadable single-target strike. Ordinary misses/dodges are checked first and do not waste this Artifact. It does not solve Dragon AoE, DoT or an entire multihit attack.

- **Marginal benefit:** One otherwise-landed hit is evaded onCD3; later ordinary direct damage can release70%P. Mage38 P145 gives101.5 offense, Ninja38 P126 gives88.2 before mitigation. The item no longer adds SPD.

- **Slot distinction:** Featherweight Boots trade offense against live SPD disparity and penalize being slow; Phantom protects an actual incoming hit and returns damage with no Speed comparison.

- **Verdict:** KEEP revised mechanism. Define linked on-hit debuffs versus independent effects precisely during implementation and prevent ordinary-dodge double-proc.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Guaranteed one-hit evasion plus the70%P return already supplies defense and offense. Additional SPD is a third independent reward, not needed by this mechanism. Current stats: None; mechanism-only.

### bundle-of-undelivered-letters

**Current mechanics:** [Bundle of Undelivered Letters](artifact-rework-1.3.0.md#bundle-of-undelivered-letters). The review below records the earlier rule.

**Artifact:** Bundle of Undelivered Letters

- **Purpose:** Turn one real act of reassurance into modest party-wide composure without consuming additional party actions.

- **Actual fit/evidence:** Acolyte Prayer directly reduces one ally Fear; Knight Rally directly reduces all allies Fear and has isBuff priority20 (data/classes.json, combat.ts effective turn order). Paladin ignores Fear penalties but still has a Fear gauge; Knight/Acolyte directly enable this mechanism-only reassurance item.

- **Scenario:** In an existing Dark Knight dread-presence fight or after accumulated round Fear, Prayer on one genuinely frightened other ally triggers another6 relief on every other living member. A cast into zero Fear is not a valid trigger.

- **Marginal benefit:** A four-member party receives up to18 additional Fear relief across the three others perCD3, bounded by their actual Fear. No permanent MP reserve is added.

- **Slot distinction:** Signal Whistle converts reassurance into an attacker damage window; Letters redistributes additional reassurance. Common Pendant only relieves its own high Fear with a15total room budget.

- **Verdict:** KEEP. The party letters/communication theme is supported by an actual existing reassurance action, not a generic non-damage label.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Two actual repeatable wearer paths: Knight Rally and Acolyte Prayer; Paladin is not an ally-Fear-relief source.
- **Stat budget review:** REMOVE ALL STATIC STATS. Spreading actual Fear relief across the party is the utility. Added wearer MP is a separate reserve, not part of the relief calculation. Current stats: None; mechanism-only.

### torn-ritual-page

**Current mechanics:** [Torn Ritual Page](artifact-rework-1.3.0.md#torn-ritual-page). The review below records the earlier rule.

**Artifact:** Torn Ritual Page

- **Purpose:** Convert the remaining duration of an actual cleansed affliction into some of the cleanser's paid MP, supporting sustained purification.

- **Actual fit/evidence:** Acolyte Purify, Mass Heal harmful-DoT removal and Plague Doctor Total Plague ordinary cleanse are real sources (data/classes.json). At38 Acolyte M264/G109; Purify R2 costs10. Global spec caps total spend-based refund/transfer at80%actual paid MP.

- **Scenario:** Cleanse a3-tick Poison II or Webbed from Giant Spider with Purify rather than allow its control/DoT pressure. Items do not trigger the page; skill use must actually remove a whole harmful status.

- **Marginal benefit:** Nominal3ticks*2%*264=15.84MP is bounded to8MP by the actual10cost80%cap. A1tick cleanse yields5.28 before rounding/cap. MAG package adds26G, helping the same Acolyte's actual heal spells. It is not a tiny level-1-style refund at the Unique band.

- **Slot distinction:** Worn Chalk returns recipient skill availability; Threshold Salt protects all allies after cleansing; Page recoups the cleanser's MP based on burden removed.

- **Verdict:** KEEP. Scope the shared actual-cost budget and remaining-duration snapshot; this item has a concrete midgame reason to occupy a healer slot.

- **Final disposition:** REOPENED — applicability redesign required. Acolyte has repeatable Purify/Mass Heal; Plague Doctor Total Plague is ultimate-only. The direction in the applicability audit is not yet an applied mechanic.
- **Applicability audit:** REDESIGN REQUIRED. Acolyte has repeatable Purify/Mass Heal; Plague Doctor Total Plague is ultimate-only.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(14,24).

### guardians-scale

**Artifact:** Guardian's Scale

- **Purpose:** Reactive physical/magical tank durability after an actual direct wound, independent of owning an interception skill.

- **Actual fit/evidence:** Knight high aggro and Paladin Defiance/Challenge supply actual targeting pressure. At38 Knight DEF75, H717 (classes, growth, party.ts); ordinary damage uses resolver.ts mitigatedOffense withX40.

- **Scenario:** Knight survives an initial Skeleton Guard or Dark Knight direct action; gains Defense for follow-up hostile actions before the next wearer turn ends. It does not retroactively rescue the first hit or respond to fully shielded zero-HP damage.

- **Marginal benefit:** Permanent D(14,26) adds30Defense; temporary35%baseDEF adds26 more. For a Knight with base75, both are meaningful durability contributions, while the temporary bonus requires actual injury andCD2.

- **Slot distinction:** Worn Wooden Shield directly blocks part of one single-target hit without a Defense buff or interception requirement; Scale grants temporary Defense after real direct HP loss. Armor Wholeness instead needs health/clean status before a hit.

- **Verdict:** KEEP. This is a general wounded-tank role, not a renamed interception item; show that better shielding can suppress the trigger while permanent Defense remains valuable.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the existing defensive package for ordinary survival between conditional protection. Iron Heel keeps its deliberate slow-Speed tradeoff; Guardian Ember needs to survive redirection; Mirrored Buckle has an unresolved shield-source dependence is not fixed by removing Defense. Current stats: DEF D(14,26).

### cracked-spiral-stone

**Artifact:** Cracked Spiral Stone

- **Purpose:** Front-load efficient paid spell use while the caster still has abundant MP, preserving reserves across a floor.

- **Actual fit/evidence:** Mage Fire Pillar14R1, Lightning Storm16R1, Frost Lance15R1 and Warlock Doom20R1 are actual paid spells. At38 Mage baseM305, plus proposed79MP, so the70%current-max threshold is high; equipping does not refill current MP.

- **Scenario:** After a rest or genuine restoration, use costly opening magic against a guard or crowded room, retaining more MP for later actions. An already depleted caster may need a rest before the high-MP mode becomes relevant.

- **Marginal benefit:** R1 costs14/16/15 become ceil(65%)=10/11/10, saving4+5+5=14 across three eligible uses; permanent pool expansion is independent. Final actual value depends on ranks and other discounts.

- **Slot distinction:** Famine Cup discounts low-MP casts repeatedly while forbidding potion refills; Spiral supports a high-MP opening with three room uses and no curse.

- **Verdict:** KEEP. Explain high-MP threshold uses current maximum including the new stat package; do not promise immediate activation when equipped while depleted.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP MP. A larger filled reserve supports repeated paid spells before crossing below the70%-MP discount condition; changing maxMP never refills current MP. Current stats: MP S(30,26).

### waystone-shard

**Current mechanics:** [Waystone Shard](artifact-rework-1.3.0.md#waystone-shard). The review below records the earlier rule.

**Artifact:** Waystone Shard

- **Purpose:** Carry a real conditional escape-ending key while adding a small emergency composure/shield benefit during the journey.

- **Actual fit/evidence:** src/data/endings.ts hasLeaveEscapeArtifactEquipped reads the escapesLeaveAmbush flag; game.ts leave resolution chooses leaveEscaped versus leaveAmbushed. data/artifacts.json restricts its Boss/paid Blood Altar sources. Fear thresholds and round/hit gain are real (survival.ts, balance-config.json).

- **Scenario:** A non-Fear-immune character approaches Panicked70 in a guard fight; an actual hostile Fear gain triggers15 relief and12%H shielding once. Later the equipped identity can matter at the Leave ending independently of that combat proc.

- **Marginal benefit:** Acolyte38 H530 gives64shield and15Fear relief, alongside74maxHP fromS(30,14). Narrative outcome eligibility is a separate concrete value; it is not captured by a DPS comparison.

- **Slot distinction:** Unbroken Seal focuses repeatable stronger Fear/hostile-status protection; Waystone is source-restricted ending access plus one emergency response.

- **Verdict:** KEEP user/narrative constraints. Do not change escape predicate to require a living wearer unless separately authorized: current endings.ts scans equipped IDs across party without an isAlive filter.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the existing defensive package for ordinary survival between conditional protection. Iron Heel keeps its deliberate slow-Speed tradeoff; Guardian Ember needs to survive redirection; Mirrored Buckle has an unresolved shield-source dependence is not fixed by removing Defense. Current stats: HP S(30,14).

### torn-lock-plate

**Current mechanics:** [Torn Lock-Plate](artifact-rework-1.3.0.md#torn-lock-plate). The review below records the earlier rule.

**Artifact:** Torn Lock-Plate

- **Purpose:** Give an afflicted frontliner a second cleanup and shield when their team performs a real skill cleanse.

- **Actual fit/evidence:** Acolyte Purify removes first harmful status; Mass Heal removes harmful DoTs (data/classes.json). Giant Spider can combine Webbed and Poison II; Slime acid-spit can apply acid-burn plus corroded in the same action (data/monster-skills.json).

- **Scenario:** A Knight afflicted by Acid Burn+Corroded is cleansed once by Purify; Lock-Plate removes the other oldest harmful status and shields. If only one status was present, the shield still has value.

- **Marginal benefit:** Knight38 H717 receives86shield while D(10,18) adds21Defense. It can avoid another cleanse action/MP on multi-affliction encounters;CD3 and actual removal prevent empty casts farming shield.

- **Slot distinction:** Surgeon Ledger enhances the healer's heal+cleanse action; Lock-Plate belongs to the afflicted recipient and needs teammate cleanup. Threshold Salt spreads smaller shields to the entire team.

- **Verdict:** KEEP. The broken seal/lock theme coheres with breaking a second affliction; explicitly distinguish skill cleanse from item use and terminal secondary removal.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Any wearer can receive a real skill cleanse, but team cleansing support is required; do not advertise self-sufficiency.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(10,18).

### worn-chalk-stub

**Current mechanics:** [Worn Chalk Stub](artifact-rework-1.3.0.md#worn-chalk-stub). The review below records the earlier rule.

**Artifact:** Worn Chalk Stub

- **Purpose:** Recover a cleansed ally's actionable skill tempo so removing a debuff also advances their next useful cast.

- **Actual fit/evidence:** Acolyte Purify9R1/CD1 and Mass Heal10/CD2 actually cleanse; a cleansed Mage can have Lightning Storm CD3 or Frost Lance CD3. src/engine/combat.ts652 decrements every character skill cooldown at ROUND END.

- **Scenario:** After Mage uses aCD3 spell then Acolyte cleanses them, reducing remaining3→2 before end-of-round2→1 advances eventual availability by a round. Reducing1→0 at this checkpoint does not: natural countdown would make it0 before the next command phase anyway.

- **Marginal benefit:** One meaningful reduction can let a real Lightning Storm/Frost Lance or another long-CD skill return one command phase earlier. MAG S(12,20) adds22G atAcolyte38 for healing independent of the proc.

- **Slot distinction:** Torn Ritual Page refunds the cleanser's MP. Chalk targets the recipient's future cooldown, and must prove an actual tempo gain rather than merely logging a decrement.

- **Verdict:** CHANGE: filter candidates by improvement of next legal command-phase availability after the scheduled natural countdown (normally remaining>=2 at this post-action checkpoint), longest meaningful cooldown then slot. No meaningful candidate -> do not trigger/CD. Parent agreed this criterion.

- **Final disposition:** REOPENED — applicability redesign required. Repeatable skill-cleanse wearer is effectively Acolyte; Doctor qualifies only on its ultimate. The direction in the applicability audit is not yet an applied mechanic.
- **Current mechanism:** After wearer removes a harmful status from a party member with an ordinary skill, reduce that recipient's longest active non-ultimate cooldown by 1.
- **Applicability audit:** REDESIGN REQUIRED. Repeatable skill-cleanse wearer is effectively Acolyte; Doctor qualifies only on its ultimate.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(12,20).

### censer-of-ash

**Artifact:** Censer of Ash

- **Purpose:** Amplify a real caster's spell against an established mix of distinct afflictions, rewarding coordinated setup.

- **Actual fit/evidence:** Warlock Hex deterministically applies Hexed3; Plague Doctor Spreading Toxic Fog can add Poison+Weakened and Contagion adds further statuses; Mage passive Arcane Shred adds Shredded after hits (data/classes.json). These are distinct families, not ranked duplicates. ctx.isMagic, not elemental type, defines a magic hit.

- **Scenario:** A Mage or Warlock attacks a guard after ordinary Hexed/Poison/Weakened have landed. Viking's A-scaled lightning is not automatically magic and is not the compatibility example. Poison/bleed immune targets require other valid afflictions.

- **Marginal benefit:** One/two/three families grant15/30/45% direct magic damage for one selected target/action, up to3uses/room. Mage38 G145 also gains41G from S(16,28). Current action's newly applied post-hit debuffs do not inflate its earlier first-hit snapshot.

- **Slot distinction:** Resonant Fork prepares one later magic action after area damage; Censer counts existing family diversity. Stormglass supplies a terminal lightning strike rather than multiplying the original action.

- **Verdict:** KEEP. Actual status capability is clear in caster/debuffer parties; show family count and cap so players do not mistake three Poison ranks for three conditions.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster specialization with multiple native classes, including Mage/Warlock/Jester where the resolved action qualifies; not a single-class trigger.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(16,28).

### signal-whistle

**Artifact:** Signal Whistle

- **Purpose:** Convert actual reassurance into a useful next attack from a teammate, without letting party order send the buff to an inactive healer.

- **Actual fit/evidence:** Knight Rally has isBuff priority+20; Acolyte Prayer has SPD9 without that priority, so often acts after RogueSPD20. data/classes.json Purify has enemy damage and ally cleanse branches, requiring resolved target/effect checks rather than top-level presence of damage.

- **Scenario:** Rally can inspire an unacted queued Rogue strike in the same round; Prayer cast after that Rogue acted should still arm their next-round attack. A party-order-first heal-only recipient would squander the signature.

- **Marginal benefit:** The useful attack receives30% more ordinary direct damage for its entire action, withCD3; unconditional SPD3 helps the support act sooner. No buff/CD should be spent when no compatible actually Fear-reduced recipient exists.

- **Slot distinction:** Letters redistributes Fear relief; Dead King Standard gives a party damage window after interception. Whistle is a single actually reassured attacker, not an all-party imitation.

- **Verdict:** CHANGE per parent refinement: among actually Fear-reduced OTHER allies, prefer unacted queued resolved direct-damaging action, otherwise allow already-acted queued attackers. Choose highest relevant queued offense, then party order; exclude heal/support-only paths. Retain until next HP-damaging action, expiry recipient next2scheduledturns. No recipient -> noCD.

- **Final disposition:** REPAIRED / CLARIFIED. Select an actually Fear-relieved queued attacker rather than first party slot; support slow Prayer with an already-acted-attacker fallback and a two-recipient-turn expiry.
- **Current mechanism:** After wearer actually lowers other party members' Fear with an ordinary skill, inspire one of those recipients who has a queued ordinary direct-damaging skill this round: their next direct damaging action gains +30% damage.
- **Applicability audit:** Two actual repeatable wearer paths: Knight Rally and Acolyte Prayer; Paladin is not an ally-Fear-relief source.
- **Stat budget review:** KEEP SPD+3. Earlier support execution can let an inspired ally attack in the same round; the already-acted fallback reduces failure but does not erase this initiative benefit. Current stats: SPD +3.

### threshold-salt-pouch

**Current mechanics:** [Threshold Salt Pouch](artifact-rework-1.3.0.md#threshold-salt-pouch). The review below records the earlier rule.

**Artifact:** Threshold Salt Pouch

- **Purpose:** Turn a real purification into smaller team-wide protection, most useful against encounters spreading several afflictions.

- **Actual fit/evidence:** Acolyte Purify/Mass Heal and Plague Doctor Total Plague have actual cleansing effects. Giant Spider Web Barrage+Venom Bite and Dragon Fire Breath are real spreading-threat examples. Proposed shields are new, not secretly present in current class Defense buffs.

- **Scenario:** Cleanse one actual debuff during a Giant Spider fight; all living party members receive shield before later attacks/ticks. One cast with several removed DoTs still pulses once.

- **Marginal benefit:** With Knight717/Mage437/Rogue614/Acolyte530 baseHP at38, nominal shields are50/31/43/37:161total before per-recipient caps/waste, twice/room. This is real distributed protection, not161healing on one member.

- **Slot distinction:** Torn Lock-Plate gives its wearer a second cleanse and larger personal shield; Tethered Needle converts one healed recipient's actual recovery to shield. Salt provides party coverage from cleansing.

- **Verdict:** KEEP. Its warding/threshold salt name fits protective purification, with effects guaranteed only for recipients having shield capacity.

- **Final disposition:** REOPENED — applicability redesign required. Repeatable skill-cleanse wearer is effectively Acolyte; Doctor qualifies only on its ultimate. The direction in the applicability audit is not yet an applied mechanic.
- **Applicability audit:** REDESIGN REQUIRED. Repeatable skill-cleanse wearer is effectively Acolyte; Doctor qualifies only on its ultimate.
- **Stat budget review:** KEEP the modest durability baseline supporting the item's survival/protection role between conditional or finite payouts. It improves actual survivability, not the magnitude of a base-H/A/P proc. Current stats: DEF D(10,18).

### ossuary-lantern

**Current mechanics:** [Ossuary Lantern](artifact-rework-1.3.0.md#ossuary-lantern). The review below records the earlier rule.

**Artifact:** Ossuary Lantern

- **Purpose:** Let a magic party member turn a teammate's afflicted kill into immediate pressure on another enemy.

- **Actual fit/evidence:** Rogue Poison Bomb/Poison Coat and Ninja Throwing Knives/Shuriken Storm supply genuine afflictions; Mage has high baseG145 at38. data/monster-races.json skeletal foes are bleed-immune, poison resistance varies, and normal encounter groups/guard adds are real.

- **Scenario:** Mage holds Lantern while Rogue poisons a Goblin group; when an ordinary party action or qualifying ordinary DoT kills one afflicted Goblin, the lantern strikes another survivor. Lich add encounters can also provide secondary targets.

- **Marginal benefit:** Mage38 gets87magic offense (60%G) per legal activation, max2/room, plus35baseG fromS(14,24). The damage is mitigated; not an87HP guarantee. No secondary target means no activation.

- **Slot distinction:** Serpent Ring transfers Poison and buffs its wearer's next action. Lantern pays immediate magic damage on an afflicted death, and can use team status setup rather than owner ownership.

- **Verdict:** KEEP with explicit magic-bearer/party-affliction compatibility. Do not equip on Ninja/Rogue G0 expecting the proc to scale from their Bleeding; their raw Attack does not power this item.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster specialization with multiple native classes, including Mage/Warlock/Jester where the resolved action qualifies; not a single-class trigger.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(14,24).

### red-glass-ampoule

**Current mechanics:** [Red Glass Ampoule](artifact-rework-1.3.0.md#red-glass-ampoule). The review below records the earlier rule.

**Artifact:** Red Glass Ampoule

- **Purpose:** Spend an established Bleeding stack only when it creates a concrete finishing breakpoint for a direct hit.

- **Actual fit/evidence:** Ninja Throwing Knives/Death Mark and teammate Bleeding are real sources; Rogue Flurry Assault is3damage effects, so boosting only the first hit is not50% of the whole action. Bleeding tick value scales with target maxHP and stack count in resolver.ts tickCategoryUnconditionally.

- **Scenario:** Current auto rule can sacrifice a tick-generating stack on a small first hit or an already-lethal hit. A same-roll hit of40against60remaining HP can genuinely finish at+50%;40against30 needs no help,40against90 still cannot finish.

- **Marginal benefit:** The proposed finisher protects a real HP-bar breakpoint and avoids spending on no incremental result. Extra50% refers to the already computed hit under actual caps/mitigation, with no new crit/variance roll; remaining stacks' future damage is deliberately exchanged only when the bar is finished.

- **Slot distinction:** Hunter Tally bypasses Defense against generally low-HP targets for a whole action; Ampoule uses a wound stack for a same-hit finishing breakpoint. Bloodthirsty spends duration for wearer survival.

- **Verdict:** CHANGE, parent accepted: activate only when normal rolled hit is nonlethal but capped+50% would finish the current HP bar. Already-lethal, still-nonlethal, immune or shield-only cases spend neither stack nor use. Snapshot original stack-scaling before atomic consumption. A nonfinal boss bar is not an enemy death for other listeners.

- **Final disposition:** REPAIRED / CLARIFIED. Spend one stack only when the same rolled hit changes from nonlethal to finishing the current HP bar; no waste on tiny, already-lethal or still-nonlethal hits.
- **Current mechanism:** On a direct hit against a Bleeding enemy, consume1 Bleeding stack for +50% damage only when that same hit would otherwise leave the current HP bar above zero but the boosted hit would finish that bar.
- **Applicability audit:** Any compatible direct striker can use the finisher on existing Bleeding, but natural Bleeding setup is Ninja-only. Preserve the user-defined stack finisher; disclose Ninja/external-source dependence rather than claiming the wearer self-enables it.
- **Stat budget review:** REMOVE ALL STATIC STATS. The guaranteed eligible finisher already supplies its reason to pick; added ATK excludes full stat fit for magic finishers unnecessarily. Removing ATK changes ordinary hit damage and therefore finisher eligibility naturally, not the locked stack-spend rule. Current stats: None; mechanism-only.

### pallbearers-chain

**Current mechanics:** [Pallbearer's Chain](artifact-rework-1.3.0.md#pallbearers-chain). The review below records the earlier rule.

**Artifact:** Pallbearer's Chain

- **Purpose:** Heal the endangered ally being carried through an interception, while making the protector durable.

- **Actual fit/evidence:** Knight Interpose and Watchful are actual class interception; Guardian's Unburnt Ember supplies the new proposed automatic path. Paladin Guardian Angel prevents death but is not an interception skill (data/classes.json, interception.ts).

- **Scenario:** An injured Mage targeted by an opportunistic Goblin is covered by Knight Interpose. Knight takes the damage; the still-wounded Mage receives recovery. A proactively protected full-HP ally produces no effective heal and should not spendCD.

- **Marginal benefit:** Mage38 H437 gains52HP; Rogue38 H614 gains74, based on recipient not protector. Protector Knight also gains28Defense and86baseHP from its package. CD3 prevents each intercepted action healing immediately.

- **Slot distinction:** Guardian Ember heals the wearer and supplies protection; Pallbearer heals the carried ally. Warden Key reduces the actual received hit. This is beneficiary separation, not a numeric reskin.

- **Verdict:** KEEP. Treat an Artifact-assisted interception as retargeting of the original hostile action so existing interception benefits can observe it; terminal resulting heals cannot recursively trigger.

- **Final disposition:** REOPENED — applicability redesign required. Knight-only native interception; the heal does not supply its own enabling protection. The direction in the applicability audit is not yet an applied mechanic.
- **Applicability audit:** REDESIGN REQUIRED. Knight-only native interception; the heal does not supply its own enabling protection.
- **Stat budget review:** KEEP the protective durability package: the current interception role requires surviving redirected damage. The separate applicability redesign remains open; stat removal is not a substitute for fixing that restriction. Current stats: DEF D(14,24); HP S(35,12).

### hourkeepers-eye

**Artifact:** Hourkeeper's Eye

- **Purpose:** A slow attacker creates a window the rest of the party can exploit in the next round.

- **Actual fit/evidence:** Paladin baseSPD5, Cross Slash physical-mode hybrid action and Vigil magic channel are actual attacks; With no added SPD, its baseSPD5 stays below GiantSpider14/Goblin16. Knight Breach has+15turn priority and can defeat the condition despite low displayedSPD, so do not advertise Breach as the best setup.

- **Scenario:** Paladin hits a Giant Spider after it has acted; vulnerable state lasts through next round, letting RogueSPD20 or MageSPD10 exploit it even if they already acted in the setup round.

- **Marginal benefit:** Each affected later direct action receives25% amplification through the window, CD2; several party attacks may benefit. Keep only Attack S(8,14), with no permanent SPD.

- **Slot distinction:** Second-Hand Dial enhances only its wearer and compares liveSPD/prior attacker. Eye uses actual acted-order to benefit the party. Resonance is magic-only and consumed by one subsequent action.

- **Verdict:** KEEP. Preserve duration through NEXT round, otherwise the slow-character condition would leave no allied actions to exploit it. UI should show actual acted state, not infer it fromSPD.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** TRIM. Remove SPD+2 that can undermine acting after the enemy; preserve the modest Attack baseline for the established slow-striker role. Current stats: ATK S(8,14).

### surgeons-ledger

**Artifact:** Surgeon's Ledger

- **Purpose:** Let a real healer recover extra HP and remove an affliction in the same valuable healing action.

- **Actual fit/evidence:** Plague Doctor Healing Draught heals but has no direct cleanse; Acolyte Heal adds Consoled but also has no cleanse. Both have ordinary isMagic healing and positiveMP costs; Acolyte Devotion increases heal output (classes.json, resolver.ts326).

- **Scenario:** Poison Bite or Acid Spit injures and afflicts an ally. Healing Draught/Heal is already useful; Ledger adds cleanup without first wasting a heal/support action or requiring a second cleansing skill.

- **Marginal benefit:** A nominal100 ordinary heal becomes140 before the missing-HP clamp, followed by one actual oldest harmful-status removal, CD3. There is no additional MAG package.

- **Slot distinction:** Threshold Salt protects a team after a cleanse; Ledger makes a needed healing spell perform surgery on one afflicted recipient. Half Chalice spreads healing, not purification.

- **Verdict:** KEEP. Apply the healing modifier inline then the terminal cleanse; do not retroactively recalculate the condition after a later ordinary Mass Heal DoT removal.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Healing-role specialization: real repeatable healing on Acolyte, Plague Doctor and Paladin; inspect MAG fit separately.
- **Stat budget review:** REMOVE ALL STATIC STATS. Amplified effective healing plus a real cleanse is a complete afflicted-patient utility. MAG is not necessary for HP-scaled healers to use it. Current stats: None; mechanism-only.

### sealed-retort

**Artifact:** Sealed Retort

- **Purpose:** Reclaim paid resources when an ordinary Poison spell actually takes hold or usefully refreshes, supporting a poison-focused caster.

- **Actual fit/evidence:** Plague Doctor Spreading Toxic Fog has ordinary Poison85%R1 and3ticks; Rogue Poison Bomb applies Poison directly without a chance field but is physical, with G0. Plague Contagion passive and Venomous Dagger Artifact applications are explicitly excluded by the proposed rule.

- **Scenario:** Doctor casts Toxic Fog in a multi-enemy room with nonimmune survivors; if at least one actual ordinary Poison application succeeds, the item refunds once, not once per enemy. It remains a probabilistic class status condition, not a fabricated guaranteed proc.

- **Marginal benefit:** R1Fog cost12 refunds6MP, capped by8%M (Doctor38M259 =>20.72, so actual-cost share is binding). MAG28 andMP36 permanent bonuses at38 still contribute when Poison is resisted. At most3refunds/room.

- **Slot distinction:** Small Mana Gem refunds20%from any paid cast repeatedly onCD2; Retort is a larger finite return on actual Poison establishment. It is not a pass-through for passive Poison.

- **Verdict:** KEEP with explicit caster-versus-physical-Poison fit. Rogue can use the MP side but wastes theGstat; Doctor is the primary full-package fit. Do not promise a refund from every Contagion proc.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Practical package restriction, not a hard one-class trigger: Doctor and Rogue can apply skill Poison, but Rogue receives no MAG bonus. Consider paid direct HP damage against an already Poisoned target to open Mage/Warlock/Jester Poison-team builds; preserve the paid-cost cap.
- **Stat budget review:** HOLD MAG/MP. MP supplies casting reserve, MAG supports the Poison caster between limited refunds. Dropping MAG risks a Unique package weaker than Common MP gear; address the separate narrow-use finding before cutting its budget. Current stats: MAG S(12,22); MP S(18,14).

### mirrored-buckle

**Current mechanics:** [Mirrored Buckle](artifact-rework-1.3.0.md#mirrored-buckle). The review below records the earlier rule.

**Artifact:** Mirrored Buckle

- **Purpose:** Recycle protection for a party already generating real shields, rather than independently creating a shield from Defense.

- **Actual fit/evidence:** Current class kits provide Defense/status protection, not the proposed shield pool. Concrete proposed sources are Tethered Needle on a healer, Heart of Stone, or Guardian Ember's peers with shield grants. Acolyte Heal plus Tethered Needle can supply a shield to a Knight wearing Buckle.

- **Scenario:** Acolyte effectively heals120HP on Knight, Needle adds42shield; a hostile direct action consumes all42 and wearer survives. Buckle returns25shield (60%) after that action. It cannot fire from an ordinary Guard Defense buff alone.

- **Marginal benefit:** The first42shield break provides25additional protection; a subsequent25shield break provides15 more if the second room use is available. Larger real shields improve payout, within the ordinary cap; D(12,22) separately gives25Knight38Defense.

- **Slot distinction:** Heart of Stone generates its own pre-hit shield onCD3; Buckle amplifies a shield that existed and broke, with2finite recycles. This is a team shield-engine component, not a standalone retaliation item.

- **Verdict:** CHANGE compatibility/build metadata, not the mechanical identity: label Requires a real shield source; set Build to Shield recycling, and name an actual proposed source in equip UI. If no source is present show signature unavailable. Do not imply Defense creates shields or advertise this as self-starting.

- **Final disposition:** REOPENED — applicability redesign required. No native class skill supplies actual shield HP. Another proposed Artifact is mandatory for the signature. The direction in the applicability audit is not yet an applied mechanic.
- **Current mechanism:** After wearer survives a hostile direct action that broke their shield, create a new shield equal to 60% of the shield HP that action consumed.
- **Applicability audit:** REDESIGN REQUIRED. No native class skill supplies actual shield HP. Another proposed Artifact is mandatory for the signature.
- **Stat budget review:** KEEP the existing defensive package for ordinary survival between conditional protection. Iron Heel keeps its deliberate slow-Speed tradeoff; Guardian Ember needs to survive redirection; Mirrored Buckle has an unresolved shield-source dependence is not fixed by removing Defense. Current stats: DEF D(12,22).

### famine-cup

**Artifact:** Famine Cup

- **Purpose:** Convert potion independence into efficient low-MP paid casting; a real restriction for damage casters as well as healers.

- **Actual fit/evidence:** Mage Fire Pillar14R1 and Lightning Storm16R1 are actual MP-hungry spells. Warlock Blood Pact restoresMP through a skill, and Rest Eat/Drink and level-up restoration are real non-consumable recovery routes. data/items.json contains MP-potion restoreMp effects.

- **Scenario:** A Warlock carrier approaches lowMP in a long guard fight and can cast its own Blood Pact; a Mage carrier instead relies on gear recovery or sufficient rest planning, and accepts losing all item-originMP even if another ally uses the potion. No restriction on ordinary skill healing is needed.

- **Marginal benefit:** Without other discounts Fire Pillar14 at lowMP becomesceil8.4=9 (5saved); LightningStorm16 becomesceil9.6=10 (6saved), wheneverCD2ready. Permanent M+26%expands reserves, but the threshold uses current maxMP. Item refills remain unavailable.

- **Slot distinction:** Cracked Spiral discounts an abundant-MP opening for3uses, no curse; Famine repeats at lowMP while denying the fallback refill source.

- **Verdict:** KEEP revised mechanism with global discount/cost previews and full source attribution for party/periodic consumables. Warn before forced equip; do not allow another user's potion to bypass the curse.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the declared cursed package. Its positive reserve/offense or mitigation and its explicit penalties are one tradeoff; do not delete a penalty or quietly remove its compensation in this stat-cleanup pass. Current stats: MP S(25,26).

### choirmasters-baton

**Current mechanics:** [Choirmaster's Baton](artifact-rework-1.3.0.md#choirmasters-baton). The review below records the earlier rule.

**Artifact:** Choirmaster's Baton

- **Purpose:** Periodically conduct owned summons for a short burst, with a smaller totem-buff bonus instead of permanent output amplification.
- **Actual fit/evidence:** data/summons.json supplies Goblin/Stone Golem/Imp direct damage, Healer Spirit direct healing and Shadow Clone native explosion damage; data/classes.json links Totem's Strength to its summon. Summoner uses the full package; Ninja uses native explosions but receives no MAG S(12,20). Bleeding/Agony ticks are not eligible.
- **Scenario:** With summons present at owner turn1, conduct until before owner turn2; next ready checks are turn4 and7. Summon actions/explosions within that interval qualify; faster units already acted are not retroactively boosted. A linked totem uses half-rate only during the interval and returns to ordinary potency afterward.
- **Marginal benefit:** N=1/2/3 gives25/30/35% damage/direct healing and12.5/15/17.5% totem-buff potency. With1 summon, an8-point totem buff becomes9, not10. With3 summons,40 nominal direct healing becomes54 only during the window. A10-damage DoT stays10;20% or30% chances stay20% or30%. Timing prevents treating the burst coefficient as a permanent average.
- **Slot distinction:** Baton boosts only listed native summon output during a1-turn window every3 wearer turns. Crown of the Unburied creates a separate wearer Artifact proc and is not amplified; Binding Spool protects an injured summon. Totem amplification cannot persist between windows.
- **Verdict:** REVISED. CD3, duration1 wearer turn and half-rate totem amplification support keeping Unique as a design placement; no live numeric balance result is claimed.
- **Final disposition:** REPAIRED. Apply the user's periodic burst and half-rate totem rule; keep MAG S(12,20), Unique and the eight other open scope findings.
- **Current mechanism:** At wearer scheduled turn start, if CD is ready and at least one living owned summon is present, conduct the summons for1 wearer turn and start CD3. During that turn, eligible summon damage/direct healing gains `25% + 5% * (N - 1)`; the numeric potency of summon-linked totem buffs gains exactly half that percentage, `12.5% + 2.5% * (N - 1)`. N is the current number of living owned summons in combat. Eligible damage is strictly native skill/basic-attack/explosion damage. DoT, HoT and all other output categories are excluded.
- **Applicability audit:** Summoner and Ninja have real native paths; Ninja's MAG stat remains unused, and clone explosions must actually occur within the conducting interval. No general usefulness claim for teams without owned summons.
- **Stat budget review:** KEEP MAG. CD3/duration1 and half-rate totem output are intermittent. MAG supports Summoner ordinary spells and actual summon-spawn offense; removing it would be a substantial power cut, not mere cleanup. Ninja uses the explosion mechanism without this stat. Keep the user-defined timing and half-rate unchanged. Current stats: MAG S(12,20).

### leaden-mantle

**Artifact:** Leaden Mantle

- **Purpose:** A slow, heavily armored low-HP tank accepts less skill healing in exchange for substantial direct-hit resistance.

- **Actual fit/evidence:** Paladin baseSPD5/DEF10/H125, Defiance and HP-scaling Lay on Hands are actual tank tools; Knight Interpose also draws damage. At38 Paladin DEF79/H676, permanent D(18,32) adds38Defense. Lay on Hands is skill healing and should pay the received-healing penalty.

- **Scenario:** Paladin falls below40%HP while holding high aggro; a coming Zombie Knight or Skeleton Guard direct action is reduced. The penalty remains even outside that threshold, so simply staying healthy does not waive the curse.

- **Marginal benefit:** An otherwise100HP qualifying direct action becomes65 before remaining layers; any100ordinary skill-heal received becomes80. Artifact healing sources keep their separate declared rules. SPD-3 may deliberately assist a slower-target item, but is still a tempo cost.

- **Slot distinction:** Armor Wholeness rewards highHP/clean status; Mantle rewards survival at lowHP and has a real restoration penalty. Iron Heel compares attackerSpeed but has no lowHP/healing curse.

- **Verdict:** KEEP, with explicit incompatibility tradeoff for healer-dependent parties and currentHP-based targeting risk. Do not silently turn its healing penalty into universal Artifact-heal prevention.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP the declared cursed package. Its positive reserve/offense or mitigation and its explicit penalties are one tradeoff; do not delete a penalty or quietly remove its compensation in this stat-cleanup pass. Current stats: DEF D(18,32); SPD -3.

### borrowed-breath

**Artifact:** Borrowed Breath

- **Purpose:** Finite health-funded spell burst, suited to a caster whose party can afford small direct HP costs for a decisive damage window.

- **Actual fit/evidence:** Mage Fire Pillar/Lightning Storm and Rogue Backstab/Viking Frenzied Slash are actual paid damaging skills. The signature is not magic-only. Mage38 baseH437 gives about13HP cost; no permanent MAG is granted.

- **Scenario:** A crowded combat room needs an area spell to kill threats before they act again; the caster can pay3%baseHP and has healing support afterward. At critically lowHP it cannot finance a boosted paid cast; a free basic remains possible.

- **Marginal benefit:** An otherwise200total direct HP-damage area action could gain up to90damage before missing-HP/cap effects for roughly13HP cost at the illustrative38base. Three room activations cost up to9%H, with no hostile-injury trigger farming.

- **Slot distinction:** Covenant Ashes requires low partyFaith without spending HP; Bloodthirsty consumes enemy wound duration to restore HP. Borrowed trades owner HP directly for an existing action's burst.

- **Verdict:** KEEP as candidate, with actual attrition testing still required: a3%cost may be cheap in a well-supported roster, which is intentional synergy, but cannot be called balanced from arithmetic alone. Show both MP and HP affordability before queueing.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. The+45% paid-skill damage and existing3%H sacrifice define the cursed bargain. Removing MAG permits physical and magic skill builds; the HP price and room limit remain. Current stats: None; mechanism-only.

### sleepless-watch

**Current mechanics:** [Sleepless Watch](artifact-rework-1.3.0.md#sleepless-watch). The review below records the earlier rule.

**Artifact:** Sleepless Watch

- **Purpose:** Preserve one crucial scheduled action when an ordinary Broken-Fear roll would otherwise cancel it.

- **Actual fit/evidence:** data/balance-config.json Fear Broken begins100 and lose-control chance25%; combat.ts runCharacterTurn rolls after stun checks. Acolyte Heal/Mass Heal or Mage Ice Age can be decisive. Paladin Retribution ignoresFear effects, so Paladin is not the signature user.

- **Scenario:** An Acolyte under severeFear in an extended Dark Knight/Lich encounter would lose the heal that keeps allies alive; ready Watch converts that specific failed control roll into an action and removes10Fear. It does not prevent stun or pre-action lethal DoT.

- **Marginal benefit:** The benefit is the entire retained already-queued action plus10Fear relief. CD4 limits repeated prevention; no permanent HP is granted before or after the proc.

- **Slot distinction:** Pendant Calm slowly relieves highFear; Watch protects an actual lost-turn event. Phantom protects one incoming hit; it cannot restore a Fear-lost action.

- **Verdict:** KEEP. Eligibility intentionally inherits an ordinary25%loss roll; do not claim automatic fullFear immunity or recommend it to Paladin for the proc.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** REMOVE ALL STATIC STATS. Preventing a scheduled Fear-lost action plus10 Fear relief already supplies the signature. Extra HP is generic insurance rather than a requirement. Current stats: None; mechanism-only.

### fused-twin-coins

**Current mechanics:** [Fused Twin Coins](artifact-rework-1.3.0.md#fused-twin-coins). The review below records the earlier rule.

**Artifact:** Fused Twin Coins

- **Purpose:** Protect a follow-up attacker and repay the teammate who helped open the same target, supporting coordinated focus fire.

- **Actual fit/evidence:** Knight Breach applies Breached1turn and has+15turn-order bonus; another party attacker can hit the same target afterward. Rogue20 may act earlier than Knight's ordinary8speed, but Breach priority makes a same-round setup possible (classes.json, combat.ts turn order).

- **Scenario:** Knight Breaches a surviving guard; Rogue then follows with Backstab. If the earlier attacker is still alive, Coins shield Rogue and heal the most recent qualifying teammate. No value is promised if the first attack already killed the target.

- **Marginal benefit:** At38 Rogue receives74shield (12%H614), Knight heals36(5%H717) if missingHP. +28RogueAttack and +17Defense are independent. CD3limits recurrence; missingHP/shieldcapacity can waste part of the bundle but not fabricate recovery.

- **Slot distinction:** Hourkeeper Eye opens damage for future party hits; Coins pays the pair with durability after real same-round cooperation. It grants no extra damage percentage and creates no arbitrary damage/support rotation.

- **Verdict:** KEEP Unique. Evaluate actual direct damage history, not queued intent; summoned/Artifact hits must not fabricate a cooperating party member.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP ATK/DEF. The wearer must actually hit a shared enemy and then receives protection while aiding the partner; offense and durability intentionally support that coordinated attacker role. Current stats: ATK S(12,18); DEF D(10,18).

### covenant-of-ashes

**Artifact:** Covenant of Ashes

- **Purpose:** Low-Faith paid-skill power for a party deliberately operating with a dying torch, with both offense and healing paths.

- **Actual fit/evidence:** Faith decays per room, temple boons cost20Faith and lowFaith multipliesFear gains (survival.ts, balance-config.json faith/temple). Paladin ignoresFear effects and has Lay on Hands/Cross Slash/Vigil; Acolyte has paid magic healing; Mage has paid damage.

- **Scenario:** After spendingFaith or prolonged descent, partyFaith<40 makes the next useful paid skills stronger. Paladin can exploit the combat bonus while immune to Fear performance penalties, but teammates still suffer party survival pressure.

- **Marginal benefit:** Up to3 room actions gain35% direct damage and35% skill healing; a100 eligible component becomes135 before other limits. Keep MAG S(18,26), with no added HP, and do not restore Faith.

- **Slot distinction:** Borrowed Breath pays HP per burst; Ashes requires low partyFaith. Famine manipulates MP cost; Ashes manipulates existing skill output. Its Unique tier is appropriate without inventing another subsystem.

- **Verdict:** KEEP. Eligibility must require an actually affected damage/heal component; a pure status/summon-only skill should not consume a room use merely because it was paid andFaithlow.

- **Final disposition:** REPAIRED / CLARIFIED. Spend a room use only when actual direct damage or effective skill healing benefits; pure status and summon-only casts do not qualify.
- **Current mechanism:** A paid skill executed while Faith is below 40 gains +35% direct damage and +35% skill healing.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** TRIM. Keep offensive/healing Magic support for the caster specialization; remove unrelated extra HP from the low-Faith package. Current stats: MAG S(18,26).

## Epic — 14 entries
### festering-reliquary

**Current mechanics:** [Festering Reliquary](artifact-rework-1.3.0.md#festering-reliquary). The review below records the earlier rule.

**Artifact:** Festering Reliquary

- **Purpose:** Turn a dangerous self-affliction into broad enemy attrition while providing dependable protection against incoming DoTs.
- **Actual fit/evidence:** Acolyte can use `purify`, `mass-heal` and `sanctuary`; Paladin offers high HP/Defense and `lay-on-hands`, although its G is lower. `data/status-effects.json` defines all six base candidates: Poisoned, Burning, Acid Burn, Bleeding, Agony and Hexed. `resolver.ts:statusDamageAfterDefense` shows that character DoT ticks ignore ordinary Defense, so this item gives a genuinely different defense to a high-Defense character.
- **Scenario:** Giant Spider's `venom-bite` applies Poison II; Vampire Lord's `crimson-talon` applies Bleeding; Zombie Knight's `rotting-embrace` applies Agony. A living carrier gains its 30% reduction even when the 60% self-roll fails. In a real guard-plus-add fight, a successful artifact-origin self-application spreads that same DoT to the remaining targetable enemies.
- **Marginal benefit:** A normally received 100-HP DoT tick becomes 70 before shields/final rounding. The 60% chance is one self-application roll, not a guarantee per turn; each of six equal families has 10% unconditional selection probability before immunity/family rules. Enemy application chance is 100% only after self-affliction succeeds; damage still obeys type, status and boss rules.
- **Slot distinction:** Unlike Ashbound Brooch, it does not wait for a hostile direct hit while already afflicted. Unlike Vessel of the Black Tide, it does not require a mixed-status enemy death. Its broad coverage is bought with real self harm and a Cursed equip constraint.
- **Verdict:** **KEEP**, preserving the user's exact 30%/60%/100%/2-tick parameters. Correct global tick timing and carry source/activation attribution through refreshes. Do not advertise the cursed AoE as certain every turn or let its ticks recursively spread.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** TRIM. Keep HP to absorb the real self-DoT burden; remove MAG because none of the six DoT families or30% received-DoT protection scales from it. Current stats: HP S(45,20).

### crown-of-destruction

**Current mechanics:** [Crown of Destruction](artifact-rework-1.3.0.md#crown-of-destruction). The review below records the earlier rule.

**Artifact:** Crown of Destruction

- **Purpose:** Add room-clearing damage to an otherwise useful ultimate, especially a single-target ultimate.
- **Actual fit/evidence:** Archer `deadeye-shot` is a single-target ultimate at level 35, cost16/CD5 at rank I; Rogue `flurry-assault` and Ninja `death-mark` are also single-target ultimates. The permanent A package actually serves these physical users. Paladin's defensive `martyrs-oath` is another legitimate ultimate trigger, but the item's A investment is less efficient there.
- **Scenario:** Use Deadeye Shot on a priority support/add while Orc Chieftain and another summoned unit remain; the additional burst damages the other living legal enemies. Against one surviving boss, the burst still adds damage if the ultimate did not kill it. If the ultimate clears the entire encounter, no extra damage is useful, which is an honest finisher limitation.
- **Marginal benefit:** With level60 Rogue P202, the strike has 0.70*202=141.4 offense per eligible target before Defense/race resistance. This is in addition to the ordinary ultimate, not 70% of its actual damage. Artifact CD4 is not a major extra restriction on a native ultimate with CD5.
- **Slot distinction:** Unlike Stormglass Orb, this improves a major ultimate with area damage instead of adding one focused hit to regular paid spells. Unlike Vessel, no two-status death setup is needed.
- **Verdict:** **KEEP**. Suitability should say physical ultimate users first; do not imply the A stat is valuable on Mage. Legal target enumeration must not invent a melee reach limit.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(18,24).

### immortal-heart

**Current mechanics:** [Immortal Heart](artifact-rework-1.3.0.md#immortal-heart). The review below records the earlier rule.

**Artifact:** Immortal Heart

- **Purpose:** Survive a dangerous attack while already wounded, without pretending to resurrect or stop an unexpected full-to-zero hit.
- **Actual fit/evidence:** Knight has high H/DEF growth and actual Interpose/aggro skills; Paladin also has large H/DEF growth with `defiance`. Zombie Knight's `diseased-blade`/`rotting-embrace` and Ancient Golem's `stoneshear` are real heavy direct attacks.
- **Scenario:** A wounded frontliner takes the next heavy direct action. At or below the threshold when the action begins, shield and reduction are available before its damage. Crossing the threshold midway through an action is not equivalent to starting below it.
- **Marginal benefit:** Level60 Knight H932 supplies shield233. The permanent HP bonus is280 and Defense bonus is at least24 under D(12,18). An otherwise300-HP hostile action becomes225 with the25% reduction; a fresh233 shield can absorb it. This is worked mitigation math assuming no earlier shield/caps, not a boss damage prediction.
- **Slot distinction:** Guardian's Unburnt Ember protects someone else and recovers after redirected damage. Immortal Heart protects its own already-wounded carrier before damage, with a much larger permanent durability package.
- **Verdict:** **KEEP**. Clearly show threshold-before-action and no revival. Do not label it an automatic rescue from any lethal hit.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP HP/DEF. A durable emergency platform needs both a large survival buffer and ordinary mitigation before its CD4 low-HP shield/ward can rescue a hit. The base-H shield is not increased by the added maxHP. Current stats: HP S(80,30); DEF D(12,18).

### reapers-covenant

**Current mechanics:** [Reaper's Covenant](artifact-rework-1.3.0.md#reapers-covenant). The review below records the earlier rule.

**Artifact:** Reaper's Covenant

- **Purpose:** Let a physical killer carry recovered HP from real kills through the run, with excess recovery becoming a modest shield for the rest of the current combat only.
- **Actual fit/evidence:** Rogue `backstab`/`flurry-assault`, Archer `aimed-shot`/`deadeye-shot`, Ninja multi-hit attacks and basic finishers all supply real ordinary direct kills. The character's level60 H and A formulas make the permanent A bonus and recovery material.
- **Scenario:** A striker finishes one of Vampire Lord's bats or a normal Skeleton Mage before turning back to the guard. The item produces recovery from the kill without using a healer's action. Its last-enemy kill recovery must finish as non-offensive recovery before leaving combat, otherwise its attrition role would disappear.
- **Marginal benefit:** Rogue H801 yields96 HP nominal recovery per activation; three uses yield up to288 HP across the room. If only30 HP are missing,66 can become shield, under the80 shield conversion cap. At full HP, cap80 rather than a fictional96 applies.
- **Slot distinction:** Vampiric Fang returns a percentage of damage on a limited number of hits, even without kills. Reaper specifically pays for closing kills and can retain some otherwise wasted recovery as protection.
- **Verdict:** **KEEP**. Avoid claiming it rescues the carrier in a lone-boss fight before the kill; this is cleanup/attrition gear with a strong permanent damage package.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(14,22).

### eternal-scholars-tome

**Current mechanics:** [Eternal Scholar's Tome](artifact-rework-1.3.0.md#eternal-scholars-tome). The review below records the earlier rule.

**Artifact:** Eternal Scholar's Tome

- **Purpose:** A caster's expensive actions should support another party member's MP without becoming a net MP generator from the same payment.
- **Actual fit/evidence:** Mage, Acolyte, Summoner and Warlock have high G/M growth. At L60, Mage G189/M394; Acolyte M343; Summoner M348; Warlock M369. The current rule requires one skill to spend15%M: Mage59.1, Acolyte51.45, Summoner52.2, Warlock55.35 MP. No currently unlocked class skill in any of the12 classes meets its own threshold at L46,60,75 or100. This was computed from every actual unlocked rank, not guessed from descriptions.
- **Scenario:** With a corrected trigger, Mage Lightning Storm R2 (17 MP at L60) can transfer8 MP to an MP-depleted Acolyte, enough for one rank3 Heal (8 MP). The Mage was already making a sensible area attack; no support filler or artificial sequence is needed.
- **Marginal benefit:** Remove the threshold: floor(0.5*17)=8, or10 from Ice Age R1 cost20. The permanent package at L60 Mage adds45 G and79 maxMP. Transfer shares the source action's aggregate paid-cost allocation and cannot exceed missing ally MP.
- **Slot distinction:** Small Mana Gem rebates the payer's own cost. Scholar's Insight rewards useful ally buffing and benefits one recipient. Tome reallocates a larger fraction of any real paid action to other party members, with a strong dual caster stat package.
- **Verdict:** **CHANGE:** remove the15%-of-base-M single-skill threshold entirely; trigger after any actually paid ordinary skill, retain50% actual-cost party pool/CD3 and no-self-refund. Keep Epic provisionally because of the combined stat/support package, without adding unrelated cooldown or discount perks to justify a color. Future balance must measure whether8–10MP per eligible pulse matters across real rooms.

- **Final disposition:** REPAIRED / CLARIFIED. Remove the unreachable15%-base-MP single-payment gate; retain stable paid-cost redistribution50%, CD3 and no self refund.
- **Current mechanism:** After wearer executes an ordinary paid skill, restore a total MP pool equal to 50% of that skill's actual MP cost to other living party members.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP MAG/MP. Magic supports ordinary caster output; the MP reserve funds spells that transfer actual paid MP to allies without refunding the wearer. Both stats serve the resource-distributor role. Current stats: MAG S(16,24); MP S(25,20).

### snapped-ritual-blade

**Current mechanics:** [Snapped Ritual Blade](artifact-rework-1.3.0.md#snapped-ritual-blade). The review below records the earlier rule.

**Artifact:** Snapped Ritual Blade

- **Purpose:** Exploit an actual armor break for a heavier physical skill and earlier reuse of that skill.
- **Actual fit/evidence:** Jester `jeer` applies `weakened` without a per-effect chance at every rank; `weakened` actually reduces Defense in `data/status-effects.json`. Jester SPD18 acts before Archer13, Viking11 and Knight8, supplying a same-round setup. Archer `piercing-arrow` CD2 or Viking `desperate-cleave` CD3 are sensible users. Knight `breach` applies `breached`, which is damageTakenPercent, not a Defense reduction; it must not be advertised as the direct enabling debuff.
- **Scenario:** Jester Jeer -> Archer Piercing Arrow against Skeleton Guard or an armored normal enemy; the enemy has a real Defense-negative status before the strike.
- **Marginal benefit:** Level60 Archer A190 receives57 permanent A under30% scaling; the qualifying target then takes an additional40% direct modifier. Piercing Arrow's assigned CD2 reduced to1 reaches0 at that round's end, permitting earlier reuse than the unmodified skill. Reducing an already-CD1 Backstab to floor1 has no timing gain; its damage bonus still exists.
- **Slot distinction:** Hunter's Tally Stick is a low-target-HP Defense bypass. This rewards prior armor disruption and changes the used skill's cadence, not a generic execute threshold.
- **Verdict:** **KEEP** with exact compatibility labels. Test real negative Defense modifiers, not names, and do not confuse `breached` vulnerability with armor loss.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Multiple physical wearers with several real team Defense-reduction sources; not dependent on a single enabler class.
- **Stat budget review:** KEEP Attack as the stated physical-attacker baseline. It improves ordinary hits and actual finisher access between limited/conditional payoffs; it does not increase procs explicitly scaled from base A/P. Current stats: ATK S(18,30).

### stormglass-orb

**Artifact:** Stormglass Orb

- **Purpose:** Give a focused extra magic hit to regular spellcasting without a second proc roll.
- **Actual fit/evidence:** Mage Fireball/Lightning Bolt/Fire Pillar, Plague Doctor Fire Vial/Toxic Fog, and Warlock Hex/Soul Rend have ordinary magic-scaled resolved hits. A resolved-hit magic predicate is needed; elemental type alone is not the scaling/category flag. Viking's A-scaled lightning ultimate is not automatically in this group.
- **Scenario:** Fireball damages but does not kill a durable guard; the Orb hits the same surviving target. Area magic may find its first surviving damaged target, so the item does not need a multi-caster team or a separate status setup.
- **Marginal benefit:** At level60 Mage G189, a strike supplies132.3 lightning offense before mitigation every ready CD2 activation; the item also grants57 G. It is not70% of the spell's final damage, so early flat spell terms do not double it.
- **Slot distinction:** Thunder Totem fires autonomously at a random target. Resonant Fork sets a later party magic window after area damage. Orb gives immediate, predictable follow-through to the current spell's surviving focus target.
- **Verdict:** **KEEP**. A killed primary with no other ordinarily damaged survivor correctly produces no extra target, and the UI must not promise a retarget onto an enemy the skill never damaged.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster specialization with multiple native classes, including Mage/Warlock/Jester where the resolved action qualifies; not a single-class trigger.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(20,30).

### unbroken-seal

**Artifact:** Unbroken Seal

- **Purpose:** Keep a fear-pressured frontliner functional and offer protection from a subsequent harmful status.
- **Actual fit/evidence:** `survival.ts:applyRoundFear` adds ordinary ambient Fear at round end; at depth growth it can reach the configured base/low-HP caps. Hits add separate Fear. `resolver.ts` thresholds show Panicked begins70 and Broken100;25 relief can move75->50 or100->75. Knight/Archer/Viking can benefit; Paladin's passive explicitly ignores fear combat penalties, so it is not the primary beneficiary.
- **Scenario:** A Knight protecting an ally accumulates round pressure while wounded during a guard fight; removing25 Fear may avoid a later lost action or damage penalty. A subsequent Zombie Knight enfeeble or Spider web is a meaningful cancellation opportunity.
- **Marginal benefit:** Deterministic25 Fear relief on a qualifying actual gain, plus24%-budget Defense and16%-baseHP package. The pending cancellation is one subsequent application, not immunity to all statuses and not retroactive removal of the trigger action's debuffs.
- **Slot distinction:** Knotted Red Thread immediately cancels two statuses but supplies no large Fear drop. Seal combines recurring Fear recovery with finite-duration pending cancellation and substantial durability.
- **Verdict:** **CHANGE wording/trigger source:** 'after ordinary positive in-combat Fear gain, including ambient round pressure or a hostile hit, if Fear>=70' instead of only 'hostile Fear gain'. Exclude self-paid Artifact costs/terminal effects so a curse cannot self-farm it. Keep25/CD4 and pending cancellation duration. Otherwise its advertised Fear role omits the engine's major Fear source.

- **Final disposition:** REPAIRED / CLARIFIED. Include ordinary ambient combat Fear gain as well as hostile hits; exclude Artifact self-cost/transfer loops.
- **Current mechanism:** After an ordinary positive in-combat Fear gain, including ambient round pressure or a hostile action, leaves wearer at or above70 Fear, reduce wearer Fear by25 and cancel the next hostile harmful-status application that would land before the end of the next owner turn.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP DEF/HP. The Epic composure defender retains a broad durability baseline while its high-Fear CD4 protection is conditional; neither bonus increases the fixed25 Fear relief. Current stats: DEF D(14,24); HP S(40,16).

### loom-of-last-breaths

**Artifact:** Loom of Last Breaths

- **Purpose:** Turn an already-appropriate emergency heal into both immediate rescue and protection from the next hit.
- **Actual fit/evidence:** Acolyte Heal/Mass Heal/Divine Descent and Paladin Lay on Hands/Vigil perform actual ordinary healing. Plague Doctor Healing Draught can also trigger it. Acolyte's healing already scales with recipient Fear; Paladin's heal scales with caster maxHP, so neither needs an invented healing skill.
- **Scenario:** Acolyte uses Mass Heal while a Knight and a fragile caster are both below35% HP; a rescue item should choose the eligible person nearest death, not blindly party slot order.
- **Marginal benefit:** Level60 Acolyte G143 receives37 G from the item's26% bonus. Its rank3 Heal is30+1.1*180=228 before Fear/critical amplification. On a Knight H932, the extra fixed recovery is112 and shield93, up to205 additional effective HP when not wasted. Tethered Needle would generate roughly80 shield from that228 heal but no fixed112 recovery.
- **Slot distinction:** Half a Chalice spreads a fraction/average of effective noncritical healing to another injured ally. Loom concentrates fixed rescue/protection onto an already critically injured original recipient.
- **Verdict:** **CHANGE target priority:** choose the lowest **pre-heal HP percentage** among living original recipients who began at<=35% and actually received HP; ties by party order. Keep12%baseHP heal +10%baseHP shield/CD3/one activation per action. This is a precise rescue improvement, not a new resource or rotation.

- **Final disposition:** REPAIRED / CLARIFIED. Choose the original recipient with lowest pre-heal HP percentage among actual qualifying heals, not the first party slot.
- **Current mechanism:** After a skill effectively heals party recipients who began that heal at or below 35% max HP, select the qualifying recipient with the lowest pre-heal HP percentage, heal them an additional 12% of their base HP and grant shield 10% of their base HP.
- **Applicability audit:** Healing-role specialization: real repeatable healing on Acolyte, Plague Doctor and Paladin; inspect MAG fit separately.
- **Stat budget review:** KEEP MAG/HP. A late-game emergency healer benefits from stronger ordinary healing and remaining alive to deliver it. The fixed extra heal/shield still uses the recipient base HP, not these bonuses. Current stats: MAG S(18,26); HP S(45,16).

### heart-of-the-furnace

**Current mechanics:** [Heart of the Furnace](artifact-rework-1.3.0.md#heart-of-the-furnace). The review below records the earlier rule.

**Artifact:** Heart of the Furnace

- **Purpose:** A frontliner stores pressure from real damage and releases a room-clearing fire response.
- **Actual fit/evidence:** Knight Interpose and Paladin Defiance draw direct attacks; normal Orc Brute Bone Breaker and guard heavy strikes are real sources. Knight L60 H932 means the current **single-action** requirement15%H is140 actual HP, after substantial defense and any shields. Successful tanking can make routine packs fail that gate completely.
- **Scenario:** A Knight absorbs several medium hits protecting a caster. Accumulating their real HP losses represents heat naturally; requiring one unusually large unshielded hit instead rewards worse mitigation and may leave the signature inert.
- **Marginal benefit:** At A134, each fire release has87.1 offense per target before fire mitigation; three room activations can contribute261.3 per target in separate qualifying windows. This is in addition to its own A/DEF package, not a free repeat of a class skill.
- **Slot distinction:** Thorned Armor answers a direct action at its attacker; Ashbound Brooch requires an affliction and answers one attacker. Furnace stores larger cumulative injury and pays it out over the enemy group.
- **Verdict:** **CHANGE:** accumulate actual hostile direct HP loss across actions in this room; when accumulated heat reaches15%H and wearer survives, emit the65%A fire AoE, spend one of3 room uses, subtract threshold, at most one release per hostile action. Cap stored residual heat at one threshold if avoiding preloaded releases is preferred. DoT, self-costs, shield loss and absorbed damage add no heat. This gives a real payoff to an appropriate tank without forcing them to take one lethal-sized hit.

- **Final disposition:** REPAIRED / CLARIFIED. Accumulate actual hostile direct HP loss across actions to15%H heat, instead of requiring one huge hit. Preserve finite3 room bursts, fire65%A and terminal source.
- **Current mechanism:** Accumulate wearer's actual HP lost to hostile direct actions as Heat. When stored Heat reaches 15% H and wearer survives, spend that Heat to strike every living targetable enemy for 65% A fire damage.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** KEEP ATK/DEF. Attack supports the ordinary bruiser offense while Defense limits injury as Heat is accumulated; the65%A burst itself remains base-A-scaled. Current stats: ATK S(18,28); DEF D(10,16).

### dead-kings-standard

**Current mechanics:** [Dead King's Standard](artifact-rework-1.3.0.md#dead-kings-standard). The review below records the earlier rule.

**Artifact:** Dead King's Standard

- **Purpose:** A protector's successful interception produces an offensive rally for the rest of the party.
- **Actual fit/evidence:** Knight Interpose rank3 lasts4 turns at level15 onward, while skill CD3 supports sustained protection. Knight's Watchful passive is another real intercept source. The user-designed Guardian Ember creates an additional compatible gear route, but is not mandatory because the class already supplies interception.
- **Scenario:** Knight intercepts a guard's single-target hit aimed at the Mage. Rogue/Archer/Mage then benefit on their next normal damaging action; the item's buff need not change a queued action or introduce a support filler cast.
- **Marginal benefit:** Each other party member's next direct damage gains25%, expiring next round end. In a composition with two active damage dealers doing200 ordinary HP damage each, that is100 additional damage before aggregate modifier interaction; this is a transparent worked example, not measured damage. The stat package adds26%-budget Defense and16%baseHP for the carrier.
- **Slot distinction:** Signal Whistle rewards a real Fear-reducing skill on one recipient. Standard rewards actual physical protection and rallies all other party members. It does not create its own intercept chance.
- **Verdict:** **KEEP** with compatibility UI stating interception required. AoE is not an intercept source. No guarantee every ally will attack before expiry; healer-heavy teams should value it lower.

- **Final disposition:** REOPENED — applicability redesign required. Knight-only native interception; Epic party-rally payload is locked behind it. The direction in the applicability audit is not yet an applied mechanic.
- **Applicability audit:** REDESIGN REQUIRED. Knight-only native interception; Epic party-rally payload is locked behind it.
- **Stat budget review:** KEEP the protective durability package: the current interception role requires surviving redirected damage. The separate applicability redesign remains open; stat removal is not a substitute for fixing that restriction. Current stats: DEF D(16,26); HP S(45,16).

### vessel-of-the-black-tide

**Current mechanics:** [Vessel of the Black Tide](artifact-rework-1.3.0.md#vessel-of-the-black-tide). The review below records the earlier rule.

**Artifact:** Vessel of the Black Tide

- **Purpose:** Cash a mixed-DoT takedown into pressure on the surviving enemy group.
- **Actual fit/evidence:** Rogue Poison Bomb provides3-tick Poison; Ninja Throwing Knives/Shuriken Storm provide3-tick Bleeding with actual proc chances, and Death Mark supplies Bleeding on ultimate. A caster carrying the Vessel can take the finish. Real Vampire Lord bats, Orc Chieftain Goblins and Lich Skeletons provide adds beside a durable guard.
- **Scenario:** Rogue (SPD20) applies Poison Bomb, Ninja (SPD16) lands Bleeding, Mage (SPD10) finishes an afflicted add while the guard survives. The combo is available in existing action order, although Ninja's nonultimate application can fail; the item does not invent guaranteed setup.
- **Marginal benefit:** Mage G189 supplies132.3 poison offense per remaining target plus a base PoisonI application for2 ticks. Two room activations can affect multiple survivors. On a final lone-enemy death there is no offensive recipient; that limitation matters in pure single-boss fights.
- **Slot distinction:** Ossuary Lantern requires either Poison or Bleeding and hits only one survivor. Vessel requires both, pays out over the group and seeds Poison, so it changes encounter cleanup rather than being a numerical Lantern upgrade.
- **Verdict:** **KEEP** as an explicitly mixed-status/add-fight Epic. Do not market it as universal DoT gear or claim the setup is guaranteed. New Artifact-proc kills do not recursively trigger it, even though other ordinary kill sources can.

- **Final disposition:** RETAIN. The concrete fit and limitations above support the current mechanism; this does not establish final numerical balance.
- **Applicability audit:** Caster wearers are broad, but the BOTH-Poison-and-Bleeding team condition is narrow: native Poison from Rogue/Doctor plus actual Bleeding from Ninja. External sources can substitute but are not guaranteed drops. Keep as an explicitly drafted team-combo specialist; review reward eligibility rather than calling it generally usable.
- **Stat budget review:** KEEP Magic as the native caster baseline for ordinary damage/healing between restricted activations. Its total ordinary-action value remains in the item budget; base-G procs do not scale from this added Magic. Existing scope restrictions are not erased. Current stats: MAG S(20,28).

### clock-without-hands

**Current mechanics:** [Clock Without Hands](artifact-rework-1.3.0.md#clock-without-hands). The review below records the earlier rule.

**Artifact:** Clock Without Hands

- **Purpose:** Bring an already-used long-cooldown skill back one or more actionable turns earlier while returning part of the current spell's MP.
- **Actual fit/evidence:** Mage Lightning Storm CD3, Frost Lance CD3, Fire Pillar CD2; Knight Engage CD4/Heavy ChargeCD3; Warlock Bind Tongue CD4/Soul RendCD3. Character cooldowns decrement at round end, not when another action is pressed.
- **Scenario:** Mage casts Lightning Storm on round1; its cooldown becomes2 at round end. On round2 Fire Pillar with Clock reduces the other Storm2->0, making Storm available round3 instead of round4. Conversely, reducing a Mass Heal cooldown1->0 after taking the round's action normally buys no earlier usable turn because round end would already clear it.
- **Marginal benefit:** The cooldown guard can enable an earlier legal Storm selection, not an extra action. A15MP Fire Pillar refunds4 under30% floor rounding, subject to the shared80% budget. Keep MP S(25,20), with no extra SPD.
- **Slot distinction:** Executioner's Whetstone recovers only the killing skill after a kill. Quickcharge Rune recovers only the skill that really applied a debuff. Clock shifts other already-running long cooldowns through normal spellcasting.
- **Verdict:** **CHANGE eligibility:** require at least one other active nonultimate cooldown>=2 before starting ArtifactCD4; still reduce the other active cooldowns by2 and refund30% current actual cost. A displayed1->0 change after acting is not sufficient proof of saved tempo. No ultimate-use or Artifact-CD resets.

- **Final disposition:** REPAIRED / CLARIFIED. Require at least one other cooldown whose next selectable turn really improves (normally remaining>=2); preserve reduction2 and30%actual-cost refund.
- **Current mechanism:** After wearer executes a paid non-ultimate skill, reduce every other active non-ultimate cooldown by 2 and refund 30% of that action's actual MP cost.
- **Applicability audit:** No single-class requirement found in the trigger. The declared battle-state, enemy, resource and stat-fit conditions still apply; this is not a claim that every class gains equal value.
- **Stat budget review:** TRIM. Keep MP to pay repeated skill casts; remove the additional SPD+2 initiative reward from an engine already restoring other skill cooldowns and actual paid MP. Current stats: MP S(25,20).

### crown-of-the-unburied

**Artifact:** Crown of the Unburied

- **Purpose:** Reward keeping companions through their natural action budget or letting an endangered companion complete its lifecycle, rather than replacing it for a free burst.
- **Actual fit/evidence:** Summoner Goblin/Spirit/Golem/Imp have maxActions3 in `data/summons.json`. Ninja Shadow Clone has maxActions2 and a real ordinary basic action (`actionWeights.basicAttack=1`); it is not a passive no-action unit. `combat.ts:expireSummonIfDone` fires its native death burst once on HP death or action exhaustion; combat cleanup and replacement must stay excluded.
- **Scenario:** Summoner's Spirit completes its third heal during a guard fight while another enemy remains; Crown adds a burst and shields the owner. Ninja's Clone also reaches a natural departure after2 actions, giving a second actual class fit.
- **Marginal benefit:** L60 Summoner G145 gives130.5 offense plus87 shield under12%H. Current Ninja G0 yields zero offensive strike despite a real lifecycle. Switching the strike to90%P with explicitly magic type gives Ninja148.5 offense and79 shield, while Summoner still uses G. The MAG package remains more efficient on Summoner; Ninja can knowingly choose proc/MP utility.
- **Slot distinction:** Choirmaster's Baton periodically amplifies listed native summon damage/healing and half-rate totem buffs for1 wearer turn on CD3, excluding DoT and this separate wearer Artifact proc. Crown pays after lifecycle completion. Replacing/dismissing a companion cannot farm it. Native Clone death burst still resolves normally; the Crown burst is separately terminal.
- **Verdict:** **CHANGE scaling:**90%P with explicit **magic** damage, keep12%H shield/CD3 and death/expiry exclusions. Do not change a declared magic type just because P selected Attack. Shadow Clone has ordinary actions with Attack0, but Baton now benefits its real native explosion damage, not its Bleeding ticks. Crown remains a separate wearer-origin proc that Baton cannot amplify.

- **Final disposition:** REPAIRED / CLARIFIED. Use90%P with explicit magic type so Ninja Shadow Clone gives a real lifecycle payoff; Summoner retains the more complete MAG-stat fit.
- **Current mechanism:** When an owned summon dies from hostile damage or exhausts its actions, strike one legal enemy for 90% P explicitly magic damage and shield wearer for 12% H.
- **Applicability audit:** Meaningful native summon lifecycle on Summoner and Ninja; P scaling keeps both payloads functional.
- **Stat budget review:** KEEP MAG/MP. Summoner uses both spell/summon offense and casting reserve; Ninja uses MP and the P-scaled lifecycle effect while not using MAG. The mixed package is deliberate and partial fit remains disclosed. Current stats: MAG S(18,26); MP S(25,20).

## Source snapshot

These hashes make the review reproducible against the checked-out source. They are not new gameplay configuration.

| Source | SHA-256 |
|---|---|
| `data/classes.json` | `3c722ed29df4409b53b15d81a69be7bd03f090cad94c9b258edf4c4fad3b9f09` |
| `data/status-effects.json` | `63c601bfaaf8c541ea79a07da104b246d6ded6974c86757f109a53037c84cb32` |
| `data/summons.json` | `a75a9ab8ba862ae160c739b155a882cebc254dd16d8d65cb99b39c0a0e50fd1a` |
| `data/monsters.json` | `ca051d1b944f853602d1258e9d54896fe991b481167890e37a5bd9d58efea566` |
| `data/monster-skills.json` | `0b50aacf3f091c76a8ca9361780ff59b44881012cd27d21071949810c50d7776` |
| `data/monster-races.json` | `5c64000732a2add3238852e68a97f6913f8149750a04632cc86e3b0bc0ad54c2` |
| `data/balance-config.json` | `5f60810146ab74a32bcb6d89420e8c027d54ca112848e4c412783e870f13903a` |
| `data/level-growth.json` | `f9946d56dafae634f8c6a55ade6b84fb09f318fa3ebeb5aa06a68826cf47ffe9` |
| `data/growth-weights.json` | `7b9df02d4c7f39dd6d57af6aac80c409d2299ed0e60f311817dcb4a6bfbc6f2a` |
| `src/engine/combat.ts` | `968e4cecf92cd199d702ce504201c6007e49a962ed3bf3ef32c20a1f66b8066f` |
| `src/engine/resolver.ts` | `6f215210d5236b46ce4102c26947f47215cdfaf5334030f073cbcc1738e0170c` |
| `src/engine/interception.ts` | `455d420c8b62e1874ba4322be467cd3e2e9ecfaa93b847a766a91a8f925ba82b` |
| `src/engine/survival.ts` | `cbbecdabeef0fdec2e8d49a3fbdfd9dbce5e9bdcd340e9d7f2d01dd7f2bef451` |

## Remaining validation boundary

Each ID has now received the requested subagent purpose/fit/value analysis. The specification incorporates the applied repairs. Eight applicability redesigns remain open as listed above; Sealed Retort and the Bleeding team dependencies require explicit scope decisions. After those decisions, what remains is gameplay implementation followed by seeded engine comparisons and real multi-room playtests to measure activation frequency, attrition, slot competition and balance. No claim of live testing, win-rate improvement, universal usefulness or final numeric balance is made by this report.
