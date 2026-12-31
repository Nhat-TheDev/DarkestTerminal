import { ABILITIES, getAbility, MAX_ABILITY_LEVEL } from "../../src/data/abilities";
import { getArtifact } from "../../src/data/artifacts";
import { getClass } from "../../src/data/classes";
import { derivedRng } from "../../src/engine/rng";
import type { ArtifactRarity, Id } from "../../src/types";
import type { Team } from "../random-play/team";

export const LOADOUT_VERSION = "progression-v9";

/** Below this floor the veteran party keeps its Rares, from it the class's Epic or else its Unique. */
export const VETERAN_UNIQUE_FROM = 11;

const bands = [
  { from: 1, pool: 3, abilityLevel: 0, tempered: 0 },
  { from: 5, pool: 4, abilityLevel: 0, tempered: 0 },
  { from: 11, pool: 5, abilityLevel: 1, tempered: 0 },
  { from: 21, pool: 5, abilityLevel: 1, tempered: 1 },
  { from: 41, pool: 6, abilityLevel: 2, tempered: 3 },
  { from: 61, pool: 6, abilityLevel: 3, tempered: 4 },
  { from: 81, pool: 6, abilityLevel: 3, tempered: 6 },
];

// Later floors replace the oldest candidates first. The first four choices are Common.
const pools = {
  guard: [
    "worn-wooden-shield", "padded-bracer", "stone-of-endurance", "charm-of-life",
    "thorned-armor", "eternal-vial", "heart-of-stone", "iron-heel",
    "guardians-scale", "spiked-cloak", "armor-of-wholeness", "fused-twin-coins",
    "immortal-heart", "heart-of-the-furnace",
  ],
  support: [
    "ring-of-focus", "small-mana-gem", "pendant-of-calm", "stone-of-endurance",
    "hollow-reed", "worn-wedding-band", "eternal-vial", "heart-of-stone",
    "cracked-spiral-stone", "sleepless-watch", "guardians-unburnt-ember", "guardians-scale",
    "loom-of-last-breaths", "unbroken-seal",
  ],
  physical: [
    "iron-gauntlet", "sharp-claw", "split-hourglass", "small-mana-gem",
    "ancient-sword", "venomous-dagger-relic", "vampiric-fang", "hunters-tally-stick",
    "runners-ankle-cord", "hourkeepers-eye", "serpent-ring", "armor-of-wholeness",
    "snapped-ritual-blade", "crown-of-destruction",
  ],
  magic: [
    "ring-of-focus", "small-mana-gem", "soot-stained-lens", "cracked-scrying-glass",
    "hollow-reed", "venomous-dagger-relic", "resonant-tuning-fork", "vampiric-fang",
    "cracked-spiral-stone", "thunder-totem", "sleepless-watch", "serpent-ring",
    "eternal-scholars-tome", "stormglass-orb",
  ],
};

interface Build {
  pool: keyof typeof pools;
  core: Id;
  lateCore: Id;
  extra?: Id;
}

const builds: Record<Id, Build> = {
  knight: { pool: "guard", core: "heart-of-stone", lateCore: "guardians-unburnt-ember", extra: "signal-whistle" },
  paladin: { pool: "guard", core: "half-a-chalice", lateCore: "guardians-scale", extra: "tethered-needle" },
  viking: { pool: "guard", core: "thorned-armor", lateCore: "armor-of-wholeness", extra: "vampiric-fang" },
  acolyte: { pool: "support", core: "tethered-needle", lateCore: "surgeons-ledger", extra: "signal-whistle" },
  "plague-doctor": { pool: "support", core: "half-a-chalice", lateCore: "sealed-retort", extra: "surgeons-ledger" },
  mage: { pool: "magic", core: "resonant-tuning-fork", lateCore: "stormglass-orb" },
  rogue: { pool: "physical", core: "venomous-dagger-relic", lateCore: "serpent-ring", extra: "phantom-step" },
  archer: { pool: "physical", core: "hunters-tally-stick", lateCore: "hourkeepers-eye" },
  warlock: { pool: "magic", core: "hollow-reed", lateCore: "censer-of-ash", extra: "quickcharge-rune" },
  summoner: { pool: "support", core: "worn-wedding-band", lateCore: "crown-of-the-unburied", extra: "choirmasters-baton" },
  ninja: { pool: "physical", core: "ancient-sword", lateCore: "runners-ankle-cord", extra: "phantom-step" },
  jester: { pool: "physical", core: "vampiric-fang", lateCore: "cracked-spiral-stone" },
  bard: { pool: "support", core: "worn-wedding-band", lateCore: "signal-whistle", extra: "bundle-of-undelivered-letters" },
  clockmaker: { pool: "physical", core: "ancient-sword", lateCore: "armor-of-wholeness" },
  druid: { pool: "support", core: "half-a-chalice", lateCore: "loom-of-last-breaths", extra: "tethered-needle" },
};

const classPicks: Partial<Record<number, Partial<Record<Id, Id>>>> = {
  5: {
    knight: "warriors-necklace", acolyte: "copper-prayer-bead", viking: "chipped-cleaver",
    rogue: "stitched-purse", druid: "travelers-ration", bard: "linen-wrist-wrap",
  },
  11: {
    mage: "arcane-core", ninja: "featherweight-boots", summoner: "scholars-insight",
    knight: "wardens-key", paladin: "oathkeepers-buckle", archer: "executioners-whetstone",
    acolyte: "vigil-cloth", bard: "childs-whittled-horse", druid: "bitter-root-charm",
    clockmaker: "second-hand-dial", "plague-doctor": "alchemists-stopcock",
  },
  21: {
    warlock: "cracked-bloodstone", jester: "mourners-bell", paladin: "ember-wick",
    knight: "ashbound-brooch", acolyte: "knotted-red-thread", "plague-doctor": "grave-salt-vial",
    rogue: "surgeons-hook", viking: "bloodthirsty-blade", mage: "worn-chalk-stub",
  },
  41: {
    knight: "torn-lock-plate", paladin: "mirrored-buckle", viking: "pallbearers-chain",
    druid: "threshold-salt-pouch", summoner: "torn-ritual-page", warlock: "covenant-of-ashes",
    "plague-doctor": "red-glass-ampoule", mage: "ossuary-lantern", archer: "split-thumb-ring",
  },
  61: { knight: "dead-kings-standard", rogue: "reapers-covenant", clockmaker: "clock-without-hands", archer: "fowlers-cord" },
  81: {
    knight: "iron-heel", paladin: "heart-of-stone", acolyte: "eternal-vial",
    mage: "resonant-tuning-fork", archer: "venomous-dagger-relic",
  },
};

/** What a party has of Memory: a first run's commons, or a slot that has played enough to carry finished abilities. */
export type CurveParty = "firstRun" | "veteran";

/** The class's first recommended ability of `rarities`, in that order, that no earlier member took, else the first free common. */
function partyAbility(classId: Id, rarities: readonly ArtifactRarity[], taken: Set<Id>): Id {
  const recommended = getClass(classId).recommendedAbilityIds.map(getAbility);
  const picks = rarities.flatMap((rarity) => recommended.filter((a) => a.rarity === rarity));
  const { id } = [...picks, ...ABILITIES.filter((a) => a.rarity === "common")].find((a) => !taken.has(a.id))!;
  taken.add(id);
  return id;
}

export function progression(team: Team, depth: number, party: CurveParty = "firstRun") {
  const band = bands.filter(b => depth >= b.from).at(-1)!;
  const taken = new Set<Id>();
  const members = team.members.map(({ classId }) => {
    const build = builds[classId]!;
    const lateCore = team.name === "Tempo" && classId === "paladin" ? "surgeons-ledger"
      : team.name === "Blight" && classId === "warlock" ? "vessel-of-the-black-tide"
      : build.lateCore;
    const core = depth < 21 ? null : depth < 41 ? build.core : lateCore;
    const candidates = pools[build.pool].slice(0, depth < 5 ? 3 : depth < 11 ? 4 : depth < 41 ? 8 : depth < 61 ? 12 : 14);
    if (depth >= 41 && build.extra) candidates.push(build.extra);
    if (classId === "summoner" && depth >= 61) candidates.splice(candidates.indexOf("loom-of-last-breaths"), 1, "binding-spool");
    const pool = candidates.filter(id => id !== core).slice(-band.pool);
    const pick = classPicks[band.from]?.[classId];
    if (pick) pool[0] = pick;
    const veteran: ArtifactRarity[] = depth < VETERAN_UNIQUE_FROM ? ["rare", "common"] : ["epic", "unique", "rare", "common"];
    const ability = partyAbility(classId, party === "veteran" ? veteran : ["common"], taken);
    return { classId, ability, abilityLevel: party === "veteran" ? MAX_ABILITY_LEVEL : band.abilityLevel, core, pool };
  });
  return { from: band.from, randomSlots: depth >= 61 ? 2 : 1, tempered: band.tempered, members };
}

export type Progression = ReturnType<typeof progression>;

export function drawLoadout(plan: Progression, team: string, depth: number, seed: number) {
  const loadout: { member: number; artifactId: Id; grade: 0 | 1 }[] = [];
  for (const [member, { core }] of plan.members.entries()) {
    if (core) loadout.push({ member, artifactId: core, grade: 0 });
  }
  const draws = plan.members.map(({ pool, classId }) => {
    const rng = derivedRng(seed, "curve", team, depth, classId);
    const remaining = [...pool];
    return Array.from({ length: plan.randomSlots }, () => remaining.splice(rng.int(0, remaining.length - 1), 1)[0]!);
  });
  for (let i = 0; i < plan.randomSlots; i++) {
    for (const [member, picks] of draws.entries()) {
      const artifactId = picks[i]!;
      loadout.push({ member, artifactId, grade: 0 });
    }
  }
  let upgrades = plan.tempered;
  for (const item of loadout) {
    if (upgrades && getArtifact(item.artifactId).upgradeProfile) {
      item.grade = 1;
      upgrades--;
    }
  }
  return loadout;
}
