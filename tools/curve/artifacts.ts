import { enterRoom } from "../../src/engine/dungeon";
import { applyDump } from "../dev-save-dump/applyDump";
import { hasStunningStatus, startCombat, checkSkillUsable, channelStatus, resolveRound, type ArtifactRoundHooks } from "../../src/engine/combat";
import { totalArtifactShield, absorbArtifactShield, grantArtifactShield } from "../../src/engine/artifactEffects";
import { createArtifactInstance } from "../../src/engine/artifactInstances";
import { advanceArtifactOwnerTurn, advanceArtifactRoomRound, applyArtifactFearGain, artifactFearFrozen, artifactSummonMultiplier, beginArtifactEvent, dispatchArtifactEvent, expireArtifactRallies, takeArtifactRally, expirePreparedArtifacts, initializeArtifactRoom, prepareArtifactRecovery, prepareArtifactOffense, previewArtifactPayment, splitHostileDamage } from "../../src/engine/artifactRuntime";
import { Game } from "../../src/engine/game";
import { characterBaseStats, recomputeCharacterStats, statsForLevel } from "../../src/engine/party";
import { guardCases, guardFight, levelFor, mean } from "./bench";
import { TEAMS, planTurn, newFightMemory } from "../random-play/team";
import { BALANCE } from "../../src/data/balanceConfig";
import type { ArtifactActivationLimit, ArtifactCondition, ArtifactEvent, ArtifactOperation, ArtifactStatPackage, Character, Id, Monster, Summon, ArtifactAttackProfile, ArtifactRuntimeState } from "../../src/types";
import { getClass, getEffectiveSkill, getSkill } from "../../src/data/classes";
import { ARTIFACTS, getArtifact, getArtifactAtGrade } from "../../src/data/artifacts";
import { getStatusEffect, statusFamilyOf } from "../../src/data/statusEffects";
import { COMBAT_ROOM_ARCHETYPES, GUARD_ROOM_ARCHETYPES, spawnMonster } from "../../src/data/monsters";
import { combatFearTier, getFearAccuracyPenalty, mitigatedOffense, resolveSkillEffect, rollLosesControl, specialStatusSnapshot, tickSpecialEffects, tickStatModEffects, tickDotEffects } from "../../src/engine/resolver";
import { applyHitFear, applyRoundFear, fearGainForHit, fearGainForRound } from "../../src/engine/survival";
import { Rng } from "../../src/engine/rng";

const SUPPORT = ["mage", "rogue", "acolyte"];
const DEFENDERS = ["knight", "paladin", "viking"];
const LEVELS = [1, 10, 20, 35, 60, 100];
const REFERENCE_OPPONENTS = [
  ...COMBAT_ROOM_ARCHETYPES.map((enemy) => ({ enemy, tier: "normal" as const })),
  ...GUARD_ROOM_ARCHETYPES.map((enemy) => ({ enemy, tier: "boss" as const })),
];
const REFERENCES = ["pendant-of-calm", "stone-of-endurance", "charm-of-life", "heart-of-stone", "eternal-vial"] as const;
type ReferenceArtifact = (typeof REFERENCES)[number];

function measure(classId: Id, level: number, artifactId: ReferenceArtifact, grade: 0 | 1 | null): { stat: number; effect: number } {
  const { state } = new Game(1, [classId, ...SUPPORT]);
  const owner = state.party[0]!;
  owner.level = level;
  if (grade !== null) {
    const instance = createArtifactInstance(state, artifactId);
    instance.grade = grade;
    owner.equippedArtifacts = [instance];
  }
  recomputeCharacterStats(owner, state.satiety, state.boon);
  let effect: number;
  if (artifactId === "pendant-of-calm") {
    owner.survival.fear = 90;
    advanceArtifactRoomRound(state);
    dispatchArtifactEvent(state, { kind: "roundEnded", token: beginArtifactEvent(state) });
    effect = 90 - owner.survival.fear;
  } else if (artifactId === "stone-of-endurance") {
    owner.hp = Math.floor(owner.maxHp / 2);
    const before = owner.hp;
    advanceArtifactOwnerTurn(state, owner.id);
    advanceArtifactOwnerTurn(state, owner.id);
    dispatchArtifactEvent(state, { kind: "ownerTurnEnded", ownerId: owner.id, token: beginArtifactEvent(state) });
    effect = owner.hp - before;
  } else if (artifactId === "eternal-vial") {
    owner.hp = Math.floor(owner.maxHp * 0.35);
    const before = owner.hp;
    dispatchArtifactEvent(state, { kind: "hostileDamage", direct: true, token: beginArtifactEvent(state),
      targets: [{ target: owner, hpLost: 1, shieldAbsorbed: 0 }],
    });
    effect = owner.hp - before;
  } else {
    if (artifactId === "charm-of-life") owner.hp = Math.floor(owner.maxHp * 0.4);
    dispatchArtifactEvent(state, { kind: "hostileHit", ownerId: owner.id, singleTarget: true, damage: 10,
      blocked: 0, used: new Set(), token: beginArtifactEvent(state) });
    effect = totalArtifactShield(owner);
  }
  return { stat: artifactId === "heart-of-stone" ? owner.defense : owner.maxHp, effect };
}

export function compareDefensiveArtifactGrades(): {
  artifactId: ReferenceArtifact; classId: Id; level: number; statRatio: number; effectRatio: number;
}[] {
  return REFERENCES.flatMap((artifactId) => DEFENDERS.flatMap((classId) => LEVELS.map((level) => {
    const baseline = measure(classId, level, artifactId, null);
    const base = measure(classId, level, artifactId, 0);
    const upgraded = measure(classId, level, artifactId, 1);
    return {
      artifactId, classId, level,
      statRatio: (upgraded.stat - baseline.stat) / (base.stat - baseline.stat),
      effectRatio: (upgraded.effect - baseline.effect) / (base.effect - baseline.effect),
    };
  })));
}

type CalibrationFixture = "mana" | "healing" | "fear" | "outgoing" | "hostile" | "direct" | "turn" | "death" | "mitigation" | "payment" | "summon" | "conduct" | "ward" | "skillCycle" | "link";
const EXTRA_FIXTURES: Record<string, CalibrationFixture> = {
  "sealed-retort": "mana", "arcane-core": "mana", "small-mana-gem": "mana", "ring-of-focus": "mana", "eternal-scholars-tome": "mana",
  "linen-wrist-wrap": "healing", "loom-of-last-breaths": "healing", "vigil-cloth": "healing", "half-a-chalice": "healing", "tethered-needle": "healing",
  "childs-whittled-horse": "fear", "bundle-of-undelivered-letters": "fear", "mourners-bell": "fear", "copper-prayer-bead": "fear",
  "covenant-of-ashes": "outgoing", "resonant-tuning-fork": "outgoing", "hunters-tally-stick": "outgoing", "ancient-sword": "outgoing", "cracked-scrying-glass": "outgoing", "soot-stained-lens": "outgoing",
  "censer-of-ash": "outgoing", "warriors-necklace": "outgoing",
  "spiked-cloak": "hostile", "thorned-armor": "hostile", "ashbound-brooch": "hostile", "guardians-scale": "hostile",
  "worn-wedding-band": "hostile", "hollow-reed": "hostile", "heart-of-the-furnace": "hostile",
  "fused-twin-coins": "link", "reapers-covenant": "direct", "vampiric-fang": "direct", "iron-gauntlet": "direct", "chipped-cleaver": "direct", "stormglass-orb": "direct",
  "crown-of-destruction": "direct", "thunder-totem": "turn", "ossuary-lantern": "death",
  "vessel-of-the-black-tide": "turn", "serpent-ring": "turn",
  "crown-of-the-unburied": "summon", "choirmasters-baton": "conduct",
  "armor-of-wholeness": "ward", "immortal-heart": "ward", "worn-wooden-shield": "mitigation", "padded-bracer": "mitigation", "cracked-spiral-stone": "payment",
  "snapped-ritual-blade": "skillCycle", "executioners-whetstone": "skillCycle",
};
const MEASURED_STATS = ["maxHp", "maxMp", "attack", "defense", "magicPower"] as const;

function measureAdditionalProfile(id: Id, fixture: CalibrationFixture, ruleset: 0 | 1 | null, classId: Id, level: number, size: number, suppressCooldown = false) {
  const { state } = new Game(1, [classId, "paladin", "acolyte", "knight"]);
  const [owner, ally] = state.party as [Character, Character, Character, Character];
  const enemies = [spawnMonster("dungeon-rat", 1), spawnMonster("dungeon-rat", 1)];
  enemies.forEach((enemy, i) => Object.assign(enemy, { id: "reference-" + i, hp: 100000, maxHp: 100000, defense: 0 }));
  const [enemy, second] = enemies as [Monster, Monster];
  for (const member of state.party) {
    member.level = level;
    member.survival.fear = 80;
  }
  if (ruleset !== null) {
    const instance = createArtifactInstance(state, id);
    instance.grade = ruleset;
    owner.equippedArtifacts = [instance];
  }
  for (const member of state.party) {
    recomputeCharacterStats(member, state.satiety, state.boon);
    member.hp = Math.floor(member.maxHp * 0.2);
    member.mp = Math.floor(member.maxMp * 0.1);
  }
  const teamMp = () => state.party.reduce((sum, member) => sum + member.mp, 0);
  const teamHp = () => state.party.reduce((sum, member) => sum + member.hp, 0);
  state.faith = 75;
  const stats = MEASURED_STATS.map((stat) => owner[stat]);
  if (id === "reapers-covenant" && size === 90) owner.hp = owner.maxHp;
  const initialMp = teamMp();
  const initialHp = teamHp();
  const emit = (event: { [K in ArtifactEvent["kind"]]: Omit<Extract<ArtifactEvent, { kind: K }>, "token"> }[ArtifactEvent["kind"]]) =>
    dispatchArtifactEvent(state, { ...event, token: beginArtifactEvent(state) });
  const hostile = () => emit({ kind: "hostileDamage", direct: true, targets: [
    { target: owner, hpLost: Math.round(characterBaseStats(owner).maxHp * size / 200), shieldAbsorbed: 0, afflicted: true },
    { target: ally, hpLost: 20, shieldAbsorbed: 0 },
  ], attacker: enemy, enemies });
  const status = (target: Monster, statusId: Id) => resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: statusId, durationTurns: 3 },
    owner, target, { log: [] });

  let impact: number[];
  switch (fixture) {
    case "mana":
      if (id === "ring-of-focus") emit({ kind: "basicAttackHit", ownerId: owner.id });
      else if (id === "arcane-core") {
        emit({ kind: "directActionResolved", ownerId: owner.id, mpPaid: 0, basic: true, magic: false,
          killed: true, hpLost: size, enemies: [], affected: [enemy.id], killedEnemyIds: [enemy.id] });
      } else if (id === "eternal-scholars-tome") {
        emit({ kind: "ownSkillExecuted", ownerId: owner.id, skillId: "fireball", mpPaid: size,
          targets: [enemy, second], skillTargetType: "allEnemies", draw: () => 0 });
      } else {
        const event = { kind: "paidSkillExecuted", ownerId: owner.id, mpPaid: size, ordinary: true, killedEnemy: id === "arcane-core",
          inflictedStatuses: id === "sealed-retort" ? ["poisoned"] : [] } as const;
        emit({ ...event, inflictedStatuses: [...event.inflictedStatuses] });
      }
      impact = [teamMp() - initialMp];
      break;
    case "healing":
      if (id === "vigil-cloth") {
        const base = characterBaseStats(owner).maxHp;
        grantArtifactShield(owner, { artifactInstanceId: "benchmark-shield", amount: Math.round(base / 6) }, base);
        const absorbed = absorbArtifactShield(owner, Math.round(base / 12));
        emit({ kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
          targets: [{ target: owner, hpLost: 0, shieldAbsorbed: absorbed }] });
        impact = [totalArtifactShield(owner)];
        break;
      }
      emit({ kind: "skillHealed", ownerId: owner.id, ordinary: true,
        recipients: [{ targetId: ally.id, preHealHpShare: 0.2, effectiveHp: size, effectiveNoncriticalHp: size }] });
      impact = [teamHp() - initialHp,
        totalArtifactShield(ally), 80 - ally.survival.fear];
      break;
    case "fear":
      if (id === "mourners-bell") emit({ kind: "skillKilled", ownerId: owner.id, skillId: owner.unlockedSkillIds[0]! });
      else if (id === "bundle-of-undelivered-letters") {
        state.floor.depth = level;
        emit({ kind: "ownSkillExecuted", ownerId: owner.id, skillId: "rally", mpPaid: size, targets: [],
          allyTargetIds: [ally.id], buffedAllyIds: [ally.id], skillTargetType: "allAllies" });
        const incoming = size / 10;
        impact = [incoming - applyArtifactFearGain(state, ally, incoming, true, [])];
        break;
      }
      else if (id === "childs-whittled-horse") emit({ kind: "fearActionLost", ownerId: owner.id });
      else emit({ kind: "ownerTurnStarted", ownerId: owner.id });
      impact = [state.party.reduce((sum, member) => sum + 80 - member.survival.fear, 0), totalArtifactShield(owner)];
      break;
    case "ward": {
      advanceArtifactOwnerTurn(state, owner.id);
      const hpAtRisk = Math.max(1, Math.round(characterBaseStats(owner).maxHp * size / 400));
      if (id === "armor-of-wholeness") {
        emit({ kind: "ownerTurnStarted", ownerId: owner.id });
      } else {
        const threshold = Math.ceil(owner.maxHp * 0.4);
        owner.hp = threshold - 1;
        emit({ kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
          targets: [{ target: owner, hpBefore: threshold, hpAfter: owner.hp, hpLost: 1, shieldAbsorbed: 0 }] });
      }
      const hit = { kind: "hostileHit" as const, ownerId: owner.id, singleTarget: true, damage: hpAtRisk,
        blocked: 0, used: new Set<string>(), token: beginArtifactEvent(state) };
      dispatchArtifactEvent(state, hit);
      impact = [hit.blocked + totalArtifactShield(owner)];
      break;
    }
    case "conduct": {
      const summons: Summon[] = Array.from({ length: Math.floor(size / 30) }, (_, i) => ({
        id: "pet-" + i, ownerId: owner.id, archetypeId: "reference", name: "Summon",
        hp: 50, maxHp: 50, attack: size, defense: 0, magicPower: size, aggro: 1, speed: 1,
        actionsTaken: 0, maxActions: 2, activeStatusEffects: [],
      }));
      emit({ kind: "ownerTurnStarted", ownerId: owner.id, summons });
      const multiplier = artifactSummonMultiplier(state, summons, owner.id);
      resolveSkillEffect({ kind: "damage", offenseMultiplierPercent: 100, damageType: "magic" }, summons[0]!, enemy,
        { log: [], isMagic: true, nativeSummonMultiplier: multiplier });
      resolveSkillEffect({ kind: "heal", amount: size }, summons[0]!, ally,
        { log: [], isMagic: true, nativeSummonMultiplier: multiplier });
      impact = [enemy.maxHp - enemy.hp, teamHp() - initialHp, (multiplier - 1) / 2];
      break;
    }
    case "mitigation": {
      const hit: Extract<ArtifactEvent, { kind: "hostileHit" }> = {
        kind: "hostileHit", ownerId: owner.id, singleTarget: true, damage: Math.round(characterBaseStats(owner).maxHp * Math.max(18, size) / 150),
        blocked: 0, used: new Set(), token: beginArtifactEvent(state),
      };
      dispatchArtifactEvent(state, hit);
      impact = [id === "padded-bracer" ? hit.blocked / (hit.damage - hit.blocked) : hit.blocked];
      break;
    }
    case "payment": {
      owner.mp = owner.maxMp;
      const skill = { ...getSkill(owner.unlockedSkillIds[0]!), mpCost: size };
      impact = [size - previewArtifactPayment(state, owner, skill).mp];
      break;
    }
    case "outgoing": {
      if (id === "warriors-necklace") {
        advanceArtifactOwnerTurn(state, owner.id);
        advanceArtifactOwnerTurn(state, owner.id);
        emit({ kind: "hostileDamage", direct: true, enemyHit: true, sourceKind: "enemy",
          targets: [{ target: owner, hpLost: 1, shieldAbsorbed: 0 }] });
      }
      if (id === "censer-of-ash") for (const statusId of ["poisoned", "burning", "bleeding"].slice(0, Math.max(1, Math.floor(size / 30)))) status(enemy, statusId);
      if (id === "hunters-tally-stick") {
        enemy.hp = Math.floor(enemy.maxHp * 0.3);
        enemy.defense = Math.round(characterBaseStats(owner).attack * size / 100);
      }
      if (id === "covenant-of-ashes") state.faith = 35;
      if (id === "resonant-tuning-fork") emit({ kind: "directActionResolved", ownerId: owner.id,
        mpPaid: size, basic: false, magic: true, killed: false, hpLost: size, enemies,
        affected: enemies.map((entry) => entry.id), magicDamagedEnemies: enemies.map((entry) => entry.id) });
      const initialEnemyHp = enemy.hp;
      const magic = !["ancient-sword", "warriors-necklace", "hunters-tally-stick"].includes(id);
      const offense = prepareArtifactOffense(state, owner, new Set(), beginArtifactEvent(state),
        { basic: !magic, mpPaid: magic ? size : 0, magic, damaging: true, healing: id === "covenant-of-ashes" });
      const stat = magic ? "magicPower" : "attack";
      resolveSkillEffect({ kind: "damage", offenseMultiplierPercent: 100, damageType: magic ? "magic" : "physical" }, owner, enemy,
        { log: [], artifactOffense: offense, offensiveStatOverride: owner[stat], isMagic: magic });
      impact = [initialEnemyHp - enemy.hp];
      if (id === "covenant-of-ashes") {
        resolveSkillEffect({ kind: "heal", amount: size }, owner, ally, { log: [], artifactOffense: offense });
        impact.push(teamHp() - initialHp);
      }
      break;
    }
    case "skillCycle": {
      const skills = getClass(classId).skills.filter((skill) => skill.unlockLevel <= level).map((skill) => getEffectiveSkill(skill, level));
      const primary = skills.find((skill) => !skill.isUltimate && !skill.isMagic && skill.mpCost > 0 && (skill.cooldownTurns ?? 0) >= 2
        && skill.effects?.some((effect) => effect.kind === "damage" && effect.appliesToRelation !== "ally"));
      const basic = skills.find((skill) => skill.slot === 0)!;
      const initialEnemyHp = enemy.hp;
      enemy.defense = characterBaseStats(owner).defense;
      owner.survival.fear = 0;
      owner.mp = owner.maxMp;
      if (id === "snapped-ritual-blade") {
        delete state.artifactRuntime;
        initializeArtifactRoom(state, [enemy], () => 0);
      }
      let damage = 0;
      for (let turn = 0; turn < Math.floor(size / 15) + 1; turn++) {
        advanceArtifactOwnerTurn(state, owner.id);
        const skill = primary && !owner.cooldownsRemaining[primary.id] && owner.mp >= primary.mpCost ? primary : basic;
        const target = id === "executioners-whetstone" && skill === primary && turn === 0 ? second : enemy;
        if (target === second) target.hp = Math.max(1, Math.round(characterBaseStats(owner).attack * 0.35));
        const before = target.hp;
        owner.mp -= skill.mpCost;
        const token = beginArtifactEvent(state);
        if (skill.cooldownTurns) owner.cooldownsRemaining[skill.id] = skill.cooldownTurns;
        const offense = prepareArtifactOffense(state, owner, new Set(), token,
          { basic: skill === basic, mpPaid: skill.mpCost, magic: false, damaging: true, healing: false, skillId: skill.id });
        for (const effect of skill.effects?.filter((entry) => entry.kind === "damage") ?? []) {
          if (target.hp > 0) resolveSkillEffect(effect, owner, target, { log: [], artifactOffense: offense });
        }
        if (target === second) damage += before - target.hp;
        offense?.finish([]);
        if (!suppressCooldown && target.hp <= 0 && skill === primary) dispatchArtifactEvent(state, { kind: "skillKilled", ownerId: owner.id, skillId: skill.id, token });
        if (primary) owner.cooldownsRemaining[primary.id] = Math.max(0, (owner.cooldownsRemaining[primary.id] ?? 0) - 1);
        tickStatModEffects(enemy, { log: [] });
      }
      impact = [initialEnemyHp - enemy.hp + damage];
      break;
    }
    case "hostile":
      owner.survival.fear = 0;
      hostile();
      if (id === "heart-of-the-furnace") {
        advanceArtifactOwnerTurn(state, owner.id);
        hostile();
      }
      impact = [enemy.maxHp - enemy.hp, totalArtifactShield(ally), owner.defense - stats[3]!, teamMp() - initialMp];
      break;
    case "link": {
      delete state.artifactRuntime;
      initializeArtifactRoom(state, enemies, () => 0);
      advanceArtifactRoomRound(state);
      const withoutTransfer = Math.max(1, mitigatedOffense(size, ally.defense));
      const parts = splitHostileDamage(state, beginArtifactEvent(state).sequence, [{ targetId: ally.id, damageBeforeDefense: size }], true, "enemy");
      const incoming = parts.reduce((sum, part) => {
        const target = part.targetId === owner.id ? owner : ally;
        return sum + Math.max(1, mitigatedOffense(part.damageBeforeDefense, target.defense));
      }, 0);
      impact = [withoutTransfer - incoming, parts.filter(({ targetId }) => targetId === owner.id).reduce((sum, part) => sum + part.damageBeforeDefense, 0)];
      break;
    }
    case "direct": {
      const basic = id === "iron-gauntlet" || id === "chipped-cleaver";
      const killing = id === "chipped-cleaver" || id === "reapers-covenant";
      if (killing) enemy.hp = 0;
      emit({ kind: "directActionResolved", ownerId: owner.id, mpPaid: basic ? 0 : size,
        ultimate: id === "crown-of-destruction", magic: id === "stormglass-orb", basic,
        killed: killing, hpLost: size, enemies, affected: [killing ? enemy.id : second.id], magicDamagedEnemies: [second.id], previousDamageBy: new Map([[second.id, [ally.id]]]) });
      impact = [second.maxHp - second.hp, owner.attack - stats[2]!, teamHp() - initialHp, totalArtifactShield(owner)];
      break;
    }
    case "turn":
      emit({ kind: "ownerTurnStarted", ownerId: owner.id, enemies, chooseEnemy: (targets) => targets[0]!, draw: () => 0 });
      if (id === "serpent-ring") {
        const offense = prepareArtifactOffense(state, owner, new Set(), beginArtifactEvent(state),
          { basic: true, mpPaid: 0, magic: false, damaging: true, healing: false });
        resolveSkillEffect({ kind: "damage", offenseMultiplierPercent: 100 }, owner, enemy, { log: [], artifactOffense: offense });
        tickDotEffects(enemy, { log: [] });
      }
      impact = [enemy.maxHp - enemy.hp];
      break;
    case "summon":
      emit({ kind: "summonEnded", ownerId: owner.id, enemies });
      impact = [enemy.maxHp - enemy.hp, totalArtifactShield(owner)];
      break;
    case "death": {
      status(enemy, "poisoned");
      enemy.hp = 0;
      const before = second.hp;
      emit({ kind: "enemyDied", enemy, enemies: [enemy, second], deathBy: "dot", deathStatusEffectId: "poisoned" });
      impact = [before - second.hp];
      break;
    }
  }
  return { stats, impact };
}

function compareExposureGrades() {
  const id = "hourkeepers-eye";
  const cases = [5, 10, 30, 65, 100].flatMap((depth) => DEFENDERS.flatMap((classId) => REFERENCE_OPPONENTS
    .filter(({ enemy }) => (enemy.minFloor ?? 1) <= depth).map(({ enemy, tier }) => ({ depth, classId, enemy, tier }))));
  function measure({ classId, depth, enemy, tier }: (typeof cases)[number], grade: 0 | 1 | null) {
    const { state } = new Game(1, [classId, "mage", "rogue", "knight"]);
    const owner = state.party[0]!;
    if (grade !== null) {
      const item = createArtifactInstance(state, id);
      item.grade = grade;
      owner.equippedArtifacts = [item];
    }
    for (const member of state.party) {
      member.level = levelFor(depth, "avg");
      recomputeCharacterStats(member, state.satiety, state.boon);
    }
    const target = spawnMonster(enemy.id, depth, { tier });
    const order = [...state.party].sort((a, b) => b.speed - a.speed);
    for (let round = 0; round < 2; round++) {
      for (const member of order) {
        if (target.hp <= 0) break;
        const skill = getEffectiveSkill(getClass(member.classId).skills[0]!, member.level);
        const before = target.hp;
        for (const effect of skill.effects?.filter((entry) => entry.kind === "damage") ?? []) {
          if (target.hp > 0) resolveSkillEffect(effect, member, target, { log: [], isMagic: skill.isMagic,
            effectSource: { kind: "basicAttack", actorId: member.id } });
        }
        if (member === owner && target.hp > 0 && target.hp < before) dispatchArtifactEvent(state, {
          kind: "directActionResolved", ownerId: owner.id, token: beginArtifactEvent(state),
          mpPaid: 0, basic: true, magic: !!skill.isMagic, killed: false, hpLost: before - target.hp,
          enemies: [target], affected: [target.id], enemiesAlreadyActing: new Set(target.speed > owner.speed ? [target.id] : []),
        });
      }
      advanceArtifactOwnerTurn(state, owner.id);
      tickStatModEffects(target, { log: [] });
    }
    return target.maxHp - target.hp;
  }
  const values = cases.map((entry) => ({ tier: entry.tier, baseline: measure(entry, null), base: measure(entry, 0), grade: measure(entry, 1) }));
  const impact = (["normal", "boss"] as const).map((tier) => {
    const group = values.filter((entry) => entry.tier === tier);
    const baseline = group.reduce((total, entry) => total + entry.baseline, 0);
    return (group.reduce((total, entry) => total + entry.grade, 0) - baseline)
      / (group.reduce((total, entry) => total + entry.base, 0) - baseline);
  });
  return { id, samples: cases.length, stats: [], impact };
}

function compareDuelGrades(id: "iron-heel" | "split-hourglass") {
  const cases = [5, 30, 65, 100].flatMap((depth) => DEFENDERS.flatMap((classId) => REFERENCE_OPPONENTS
    .filter(({ enemy }) => (enemy.minFloor ?? 1) <= depth).flatMap(({ enemy, tier }) => [2, 5]
      .map((rounds) => ({ depth, classId, enemy, tier, rounds })))));
  function measure({ depth, classId, enemy, tier, rounds }: (typeof cases)[number], grade: 0 | 1 | null) {
    const { state } = new Game(1, [classId, ...SUPPORT]);
    const owner = state.party[0]!;
    owner.level = levelFor(depth, "avg");
    if (grade !== null) {
      const item = createArtifactInstance(state, id);
      item.grade = grade;
      owner.equippedArtifacts = [item];
    }
    recomputeCharacterStats(owner, state.satiety, state.boon);
    const target = spawnMonster(enemy.id, depth, { tier });
    const startHp = Math.ceil(owner.maxHp * 0.75);
    owner.hp = startHp;
    const skill = getEffectiveSkill(getClass(classId).skills[0]!, owner.level);
    const initialSpeed = target.speed;
    let reordered = false;
    const playerAttack = (enemyAlreadyActed: boolean) => {
      advanceArtifactOwnerTurn(state, owner.id);
      const before = target.hp;
      for (const effect of skill.effects ?? []) {
        if (effect.kind === "damage" && target.hp > 0) resolveSkillEffect(effect, owner, target, { log: [], isMagic: skill.isMagic });
      }
      if (id === "split-hourglass" && enemyAlreadyActed && target.hp > 0 && target.hp < before) dispatchArtifactEvent(state, {
        kind: "directActionResolved", ownerId: owner.id, token: beginArtifactEvent(state),
        mpPaid: 0, basic: true, magic: !!skill.isMagic, killed: false, hpLost: before - target.hp,
        enemies: [target], affected: [target.id], enemiesAlreadyActing: new Set([target.id]),
      });
    };
    const monsterAttack = () => {
      const mitigation = new Map<Id, number>();
      dispatchArtifactEvent(state, { kind: "hostileActionStarted", token: beginArtifactEvent(state),
        targets: [{ target: owner }], mitigation, attackerSpeed: target.speed });
      resolveSkillEffect({ kind: "damage", damageType: "physical" }, target, owner, { log: [],
        reduceIncomingArtifactHit: (_id, damage) => Math.round(damage * (mitigation.get(owner.id) ?? 1)),
      });
    };
    for (let round = 0; round < rounds && owner.hp > 0 && target.hp > 0; round++) {
      advanceArtifactRoomRound(state);
      if (owner.speed >= target.speed) {
        if (initialSpeed > owner.speed) reordered = true;
        playerAttack(false);
        if (target.hp > 0) monsterAttack();
      } else {
        monsterAttack();
        if (owner.hp > 0) playerAttack(true);
      }
      tickStatModEffects(target, { log: [] });
    }
    return { value: owner.hp - startHp + target.maxHp - target.hp, reordered };
  }
  const values = cases.map((entry) => {
    const baseline = measure(entry, null).value;
    const base = measure(entry, 0);
    return { ...entry, base: base.value - baseline, grade: measure(entry, 1).value - baseline, reordered: base.reordered };
  });
  const groups = [values.filter(({ tier }) => tier === "normal"), values.filter(({ tier }) => tier === "boss"),
    values.filter(({ rounds }) => rounds === 2), values.filter(({ rounds }) => rounds === 5)];
  if (id === "split-hourglass") groups.push(values.filter(({ reordered }) => reordered));
  const impact = groups.map((group) =>
    group.reduce((sum, { grade }) => sum + grade, 0) / group.reduce((sum, { base }) => sum + base, 0));
  return { id, samples: cases.length, stats: [], impact };
}

function compareTornLockPlateGrades() {
  const id = "torn-lock-plate";
  const cases = [10, 30, 65, 100].flatMap((depth) => ["knight", "rogue", "paladin"].flatMap((classId) =>
    [3, 8, 20].flatMap((hits) => ["enemy", "dot"].map((sourceKind) => ({ depth, classId, hits, sourceKind: sourceKind as "enemy" | "dot" })))));
  function measure({ depth, classId, hits, sourceKind }: (typeof cases)[number], grade: 0 | 1) {
    const { state } = new Game(1, [classId, "acolyte", "ninja", "warlock"]);
    const owner = state.party[0]!;
    owner.level = levelFor(depth, "avg");
    const item = createArtifactInstance(state, id);
    item.grade = grade;
    owner.equippedArtifacts = [item];
    recomputeCharacterStats(owner, state.satiety, state.boon);
    owner.hp = owner.maxHp;
    const rawHit = Math.ceil(owner.maxHp * 0.7);
    let protectedHp = 0;
    for (let i = 0; i < hits; i++) {
      const shieldAbsorbed = absorbArtifactShield(owner, rawHit);
      protectedHp += shieldAbsorbed;
      dispatchArtifactEvent(state, {
        kind: "hostileDamage", direct: sourceKind === "enemy", enemyHit: sourceKind === "enemy", sourceKind,
        token: beginArtifactEvent(state), targets: [{ target: owner, hpLost: rawHit - shieldAbsorbed, shieldAbsorbed,
          brokenArtifactShieldInstanceIds: shieldAbsorbed > 0 ? [item.instanceId] : [] }],
      });
    }
    return protectedHp;
  }
  const totals = cases.reduce<[number, number]>(([base, grade], entry) => {
    return [base + measure(entry, 0), grade + measure(entry, 1)];
  }, [0, 0]);
  return { id, samples: cases.length, stats: [], impact: [totals[1] / totals[0]] };
}

function compareGuardianEmberGrades() {
  const id = "guardians-unburnt-ember";
  const cases = [5, 30, 65, 100].flatMap((depth) => REFERENCE_OPPONENTS.filter(({ enemy }) => (enemy.minFloor ?? 1) <= depth)
    .flatMap(({ enemy, tier }) => DEFENDERS.flatMap((classId) => SUPPORT.flatMap((recipient) => [0.3, 0.48, 0.75]
      .map((hpShare) => ({ depth, enemy, tier, classId, recipient, hpShare }))))));
  function measure({ depth, enemy, tier, classId, recipient, hpShare }: (typeof cases)[number], grade: 0 | 1 | null) {
    const { state } = new Game(1, [classId, recipient, "ninja", "warlock"]);
    const [owner, ally] = state.party as [Character, Character, Character, Character];
    if (grade !== null) {
      const item = createArtifactInstance(state, id);
      item.grade = grade;
      owner.equippedArtifacts = [item];
    }
    for (const member of [owner, ally]) {
      member.level = levelFor(depth, "avg");
      recomputeCharacterStats(member, state.satiety, state.boon);
      member.survival.fear = 75;
    }
    owner.hp = Math.ceil(owner.maxHp * 0.7);
    ally.hp = Math.ceil(ally.maxHp * hpShare);
    const startHp = owner.hp + ally.hp;
    const foe = spawnMonster(enemy.id, depth, { tier });
    let damage = 0;
    const attack = (member: Character) => {
      if (member.hp <= 0 || foe.hp <= 0) return;
      const skill = getEffectiveSkill(getClass(member.classId).skills[0]!, member.level);
      const before = foe.hp;
      for (const effect of skill.effects ?? []) {
        if (effect.kind === "damage" && foe.hp > 0) resolveSkillEffect(effect, member, foe, { log: [], isMagic: skill.isMagic });
      }
      const accuracy = 1 - getFearAccuracyPenalty(combatFearTier(member));
      const control = rollLosesControl(member.survival.fear, () => 0) ? 1 - BALANCE.combat.fearLoseControlChance : 1;
      damage += (before - foe.hp) * accuracy * control;
    };
    for (let round = 0; round < 3 && foe.hp > 0; round++) {
      advanceArtifactRoomRound(state);
      for (const member of [owner, ally]) if (member.speed >= foe.speed) attack(member);
      if (foe.hp <= 0) break;
      const aimed = ally.hp > 0 ? ally : owner;
      const selection: Extract<ArtifactEvent, { kind: "interceptionProposed" }> = {
        kind: "interceptionProposed", ally: aimed, candidates: owner.hp > 0 && aimed === ally ? [owner] : [], token: beginArtifactEvent(state),
      };
      dispatchArtifactEvent(state, selection);
      const target = selection.selection?.guardian ?? aimed;
      if (target.hp <= 0) break;
      const before = target.hp;
      resolveSkillEffect({ kind: "damage" }, foe, target, { log: [] });
      if (target.hp > 0) {
        applyArtifactFearGain(state, target, fearGainForHit(target, depth, state.faith), true, []);
        dispatchArtifactEvent(state, { kind: "hostileDamage", direct: true, token: beginArtifactEvent(state), attacker: foe,
          targets: [{ target, hpLost: before - target.hp, shieldAbsorbed: 0, guardRecovery: selection.selection?.recovery,
            interceptedAlly: selection.selection ? ally : undefined }],
        });
      }
      for (const member of [owner, ally]) if (member.speed < foe.speed) attack(member);
    }
    return owner.hp + ally.hp - startHp + damage;
  }
  const values = cases.map((entry) => {
    const baseline = measure(entry, null);
    return { ...entry, base: measure(entry, 0) - baseline, grade: measure(entry, 1) - baseline };
  });
  const groups = (["normal", "boss"] as const).map((tier) => values.filter((entry) => entry.tier === tier));
  groups.push(...[0.3, 0.48, 0.75].map((hpShare) => values.filter((entry) => entry.hpShare === hpShare)));
  return { id, samples: cases.length, stats: [], impact: groups.map((group) =>
    group.reduce((sum, { grade }) => sum + grade, 0) / group.reduce((sum, { base }) => sum + base, 0)) };
}

function compareFearPreventionGrades() {
  const id = "sleepless-watch";
  const cases = [30, 65, 100].flatMap((depth) => ["knight", "rogue", "mage"].flatMap((classId) => [4, 8].flatMap((rounds) =>
    [false, true].flatMap((pressured) => [85, 95, 100].map((fear) => ({ depth, classId, rounds, pressured, fear }))))));
  function measure({ classId, depth, rounds, pressured, fear }: (typeof cases)[number], grade: 0 | 1 | null) {
    const { state } = new Game(1, [classId, ...SUPPORT]);
    state.floor.depth = depth;
    const owner = state.party[0]!;
    owner.level = levelFor(depth, "avg");
    owner.survival.fear = fear;
    recomputeCharacterStats(owner, state.satiety, state.boon);
    owner.hp = Math.round(owner.maxHp * (pressured ? 0.35 : 0.75));
    if (grade !== null) {
      const item = createArtifactInstance(state, id);
      item.grade = grade;
      owner.equippedArtifacts = [item];
    }
    const target = spawnMonster("orc-chieftain", depth, { tier: "boss" });
    const skill = getEffectiveSkill(getClass(classId).skills[0]!, owner.level);
    const hit = skill.effects!.find((effect) => effect.kind === "damage")!;
    const faith = BALANCE.faith.typicalLevel;
    function turn(round: number): { damage: number; actions: number } {
      if (round === rounds) return { damage: 0, actions: 0 };
      advanceArtifactOwnerTurn(state, owner.id);
      applyRoundFear(owner, depth, faith);
      if (pressured || round % 2 === 1) applyHitFear(owner, depth, faith);
      const act = () => {
        target.hp = target.maxHp;
        const hitChance = 1 - getFearAccuracyPenalty(combatFearTier(owner));
        const damage = hitChance * resolveSkillEffect(hit, owner, target, { log: [], isMagic: skill.isMagic });
        const future = turn(round + 1);
        return { damage: damage + future.damage, actions: 1 + future.actions };
      };
      if (!rollLosesControl(owner.survival.fear, () => 0)) return act();
      const before = owner.survival.fear;
      const runtime = structuredClone(state.artifactRuntime);
      const kept = act();
      owner.survival.fear = before;
      state.artifactRuntime = runtime;
      const event = { kind: "fearLossRolled" as const, ownerId: owner.id, prevented: false, token: beginArtifactEvent(state) };
      dispatchArtifactEvent(state, event);
      const rolled = event.prevented ? act() : turn(round + 1);
      const risk = BALANCE.combat.fearLoseControlChance;
      return { damage: kept.damage * (1 - risk) + rolled.damage * risk, actions: kept.actions * (1 - risk) + rolled.actions * risk };
    }
    return turn(0);
  }
  const values = cases.map((entry) => ({ pressured: entry.pressured, baseline: measure(entry, null), base: measure(entry, 0), grade: measure(entry, 1) }));
  const impact = [false, true].flatMap((pressured) => (["damage", "actions"] as const).map((metric) => {
    const group = values.filter((entry) => entry.pressured === pressured);
    const baseline = group.reduce((total, entry) => total + entry.baseline[metric], 0);
    return (group.reduce((total, entry) => total + entry.grade[metric], 0) - baseline)
      / (group.reduce((total, entry) => total + entry.base[metric], 0) - baseline);
  }));
  return { id, samples: cases.length, stats: [], impact };
}

function compareUnbrokenSealGrades() {
  const id = "unbroken-seal";
  const cases = [10, 30, 65, 100].flatMap((depth) => ["knight", "viking", "rogue"].flatMap((classId) => [65, 80, 95].flatMap((fear) =>
    [undefined, "poisoned", "burning", "stunned", "corroded"].map((status) => ({ depth, classId, fear, status })))));
  function measure({ depth, classId, fear, status }: (typeof cases)[number], grade: 0 | 1 | null) {
    const { state } = new Game(1, [classId, ...SUPPORT]);
    const owner = state.party[0]!;
    owner.level = levelFor(depth, "avg");
    if (grade !== null) {
      const item = createArtifactInstance(state, id);
      item.grade = grade;
      owner.equippedArtifacts = [item];
    }
    recomputeCharacterStats(owner, state.satiety, state.boon);
    owner.hp = Math.ceil(owner.maxHp * 0.75);
    owner.survival.fear = fear;
    const foe = spawnMonster("orc-chieftain", depth, { tier: "boss" });
    const skill = getEffectiveSkill(getClass(classId).skills[0]!, owner.level);
    let damage = 0;
    for (let round = 0; round < 4 && owner.hp > 0 && foe.hp > 0; round++) {
      applyArtifactFearGain(state, owner, fearGainForRound(owner, depth, state.faith), false, []);
      tickDotEffects(owner, { log: [] });
      if (owner.hp <= 0) break;
      resolveSkillEffect({ kind: "damage" }, foe, owner, { log: [] });
      if (owner.hp <= 0) break;
      applyArtifactFearGain(state, owner, fearGainForHit(owner, depth, state.faith), true, []);
      if (status && round === 0) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: status, durationTurns: 2 }, foe, owner, {
        log: [], effectSource: { kind: "skill", actorId: foe.id, skillId: "reference", mpPaid: 0 },
        cancelHostileStatus() {
          const event = { kind: "harmfulStatusLanding" as const, ownerId: owner.id, canceled: false, token: beginArtifactEvent(state) };
          dispatchArtifactEvent(state, event);
          return event.canceled;
        },
      });
      advanceArtifactOwnerTurn(state, owner.id);
      expirePreparedArtifacts(state, owner.id, [foe]);
      const pending = specialStatusSnapshot(owner);
      if (!owner.activeStatusEffects.some(({ statusEffectId }) => getStatusEffect(statusEffectId).stuns)) {
        const before = foe.hp;
        for (const effect of skill.effects ?? []) {
          if (effect.kind === "damage" && foe.hp > 0) resolveSkillEffect(effect, owner, foe, { log: [], isMagic: skill.isMagic });
        }
        const accuracy = 1 - getFearAccuracyPenalty(combatFearTier(owner));
        const control = rollLosesControl(owner.survival.fear, () => 0) ? 1 - BALANCE.combat.fearLoseControlChance : 1;
        damage += (before - foe.hp) * accuracy * control;
      }
      tickSpecialEffects(owner, pending, { log: [] });
      tickStatModEffects(owner, { log: [] });
    }
    return owner.hp + damage;
  }
  const values = cases.map((entry) => {
    const baseline = measure(entry, null);
    return { status: entry.status, base: measure(entry, 0) - baseline, grade: measure(entry, 1) - baseline };
  });
  const impact = [...new Set(cases.map(({ status }) => status))].map((status) => {
    const group = values.filter((value) => value.status === status);
    return group.reduce((sum, { grade }) => sum + grade, 0) / group.reduce((sum, { base }) => sum + base, 0);
  });
  return { id, samples: cases.length, stats: [], impact };
}

function compareHitDotGrades(id: "sharp-claw" | "venomous-dagger-relic") {
  const sharpClaw = id === "sharp-claw";
  const family = sharpClaw ? "bleeding" : "poisoned";
  const classes = sharpClaw ? ["knight", "ninja", "archer"] : ["rogue", "ninja", "archer"];
  const cases = [5, 30, 65, 95].flatMap((depth) => REFERENCE_OPPONENTS
    .filter(({ enemy }) => (enemy.minFloor ?? 1) <= depth)
    .flatMap(({ enemy, tier }) => classes.flatMap((classId) =>
      [false, true].map((mixed) => ({ classId, depth, enemy, mixed, tier })))));
  const measure = ({ classId, depth, enemy, mixed, tier }: (typeof cases)[number], grade: 0 | 1 | null) => {
    const { state } = new Game(1, [classId, ...SUPPORT]);
    const [owner, ally] = state.party;
    owner!.level = levelFor(depth, "avg");
    const target = spawnMonster(enemy.id, depth, { tier });
    if (mixed) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: family, durationTurns: 2 }, ally!, target, {
      log: [], effectSource: { kind: "skill", actorId: ally!.id, skillId: sharpClaw ? "throwing-knives" : "envenom", mpPaid: 5 },
    });
    if (grade !== null) {
      const instance = createArtifactInstance(state, id);
      instance.grade = grade;
      owner!.equippedArtifacts = [instance];
      dispatchArtifactEvent(state, {
        kind: "directActionResolved", ownerId: owner!.id, token: beginArtifactEvent(state),
        mpPaid: 0, basic: true, magic: false, killed: false, hpLost: 1, affected: [target.id], enemies: [target], draw: () => 0,
      });
    }
    let lost = 0;
    if (sharpClaw) {
      const hp = target.hp;
      const artifactOffense = prepareArtifactOffense(state, owner!, new Set(), beginArtifactEvent(state),
        { basic: true, mpPaid: 0, magic: false, damaging: true, healing: false });
      resolveSkillEffect({ kind: "damage", damageType: "physical" }, owner!, target, { log: [], artifactOffense });
      lost += hp - target.hp;
    }
    for (let turn = 0; target.hp > 0 && turn < (id === "venomous-dagger-relic" && grade === 1 ? 3 : 2); turn++) tickDotEffects(target, {
      log: [],
      onArtifactObservation: (effect) => { if (effect.kind === "damage") lost += effect.hpLost; },
    });
    return lost;
  };
  const impact = (["normal", "boss"] as const).flatMap((tier) => [false, true].map((mixed) => {
    let base = 0;
    let upgraded = 0;
    for (const entry of cases.filter((entry) => entry.tier === tier && entry.mixed === mixed)) {
      const control = measure(entry, null);
      base += measure(entry, 0) - control;
      upgraded += measure(entry, 1) - control;
    }
    return base > 0 ? upgraded / base : upgraded === 0 ? null : Infinity;
  })).filter((ratio) => ratio !== null);
  return { id, samples: cases.length, stats: [], impact };
}

export function compareEmberWickGrades() {
  const opponents = [
    ...COMBAT_ROOM_ARCHETYPES.map((enemy) => ({ enemy, tier: "normal" as const })),
    ...GUARD_ROOM_ARCHETYPES.map((enemy) => ({ enemy, tier: "boss" as const })),
  ];
  const cases = [5, 30, 65, 95].flatMap((depth) => opponents
    .filter(({ enemy }) => (enemy.minFloor ?? 1) <= depth)
    .map(({ enemy, tier }) => ({ depth, enemy, tier })));
  const measure = ({ depth, enemy, tier }: (typeof cases)[number], grade: 0 | 1 | null) => {
    const { state } = new Game(1, ["mage", "knight", "acolyte", "warlock"]);
    const owner = state.party[0]!;
    owner.level = levelFor(depth, "avg");
    recomputeCharacterStats(owner, state.satiety, state.boon);
    state.faith = 10;
    const target = spawnMonster(enemy.id, depth, { tier });
    const instance = grade === null ? undefined : createArtifactInstance(state, "ember-wick");
    if (instance) {
      instance.grade = grade!;
      owner.equippedArtifacts = [instance];
    }
    dispatchArtifactEvent(state, {
      kind: "ownSkillExecuted", ownerId: owner.id, skillId: "fireball", mpPaid: 0, skillTargetType: "singleEnemy",
      targets: [target], token: beginArtifactEvent(state),
    });
    const hp = target.hp;
    resolveSkillEffect({ kind: "damage", damageType: "magic" }, owner, target, {
      log: [], isMagic: true, effectSource: { kind: "skill", skillId: "fireball", actorId: owner.id, mpPaid: 0 },
    });
    let damage = hp - target.hp;
    for (let tick = 0; tick < 2; tick++) {
      tickDotEffects(target, {
        log: [],
        onArtifactObservation: (effect) => {
          if (effect.kind === "damage" && effect.source.kind === "periodic"
            && effect.source.artifactInstanceId === instance?.instanceId) damage += effect.hpLost;
        },
      });
    }
    return damage;
  };
  const impact = (["normal", "boss"] as const).map((tier) => {
    const group = cases.filter((entry) => entry.tier === tier);
    const base = group.reduce((sum, entry) => sum + measure(entry, 0) - measure(entry, null), 0);
    const upgraded = group.reduce((sum, entry) => sum + measure(entry, 1) - measure(entry, null), 0);
    return upgraded / base;
  });
  return { id: "ember-wick" as Id, samples: cases.length, stats: [], impact };
}

function buildPhantomCases(holdout: boolean) {
  const depths = holdout ? [20, 45, 75, 95] : [5, 30, 65, 100];
  const owners = holdout ? ["mage", "rogue", "archer"] : DEFENDERS;
  return depths.flatMap((depth) => owners.flatMap((classId) => {
    const encounters = [
      ...COMBAT_ROOM_ARCHETYPES.filter((enemy) => (enemy.minFloor ?? 1) <= depth).map((enemy) => ({ depth, classId, enemy, tier: "normal" as const })),
      ...GUARD_ROOM_ARCHETYPES.filter((enemy) => (enemy.minFloor ?? 1) <= depth).map((enemy) => ({ depth, classId, enemy, tier: "boss" as const })),
    ];
    return encounters.flatMap((entry) => [2, 5].map((turns) => ({ ...entry, turns })));
  }));
}
function measurePhantom(c: ReturnType<typeof buildPhantomCases>[number], grade: 0 | 1 | null) {
  const { state } = new Game(1, [c.classId, ...SUPPORT]);
  const owner = state.party[0]!;
  owner.level = levelFor(c.depth, "avg");
  if (grade !== null) {
    const instance = createArtifactInstance(state, "phantom-step");
    instance.grade = grade;
    owner.equippedArtifacts = [instance];
  }
  recomputeCharacterStats(owner, state.satiety, state.boon);
  const startHp = Math.floor(owner.maxHp * 0.75);
  owner.hp = startHp;
  const target = spawnMonster(c.enemy.id, c.depth, { tier: c.tier });
  const skill = getEffectiveSkill(getClass(c.classId).skills[0]!, owner.level);
  let evades = 0;
  const playerAction = () => {
    advanceArtifactOwnerTurn(state, owner.id);
    const before = target.hp;
    const token = beginArtifactEvent(state);
    const artifactOffense = prepareArtifactOffense(state, owner, new Set(), token,
      { basic: true, mpPaid: 0, magic: false, damaging: true, healing: false });
    for (const effect of skill.effects ?? []) if (effect.kind === "damage" && target.hp > 0) {
      resolveSkillEffect(effect, owner, target, { log: [], isMagic: skill.isMagic, artifactOffense });
    }
    const hpLost = before - target.hp;
    if (hpLost > 0) dispatchArtifactEvent(state, { kind: "directActionResolved", ownerId: owner.id,
      token: beginArtifactEvent(state), mpPaid: 0, basic: true, magic: !!skill.isMagic, killed: target.hp <= 0,
      hpLost, enemies: [target], affected: [target.id], enemiesAlreadyActing: new Set() });
    artifactOffense?.finish([]);
    expirePreparedArtifacts(state, owner.id, [target]);
  };
  const enemyAction = () => {
    if (owner.hp <= 0 || target.hp <= 0) return;
    resolveSkillEffect({ kind: "damage", damageType: "physical" }, target, owner, { log: [],
      evadeIncomingArtifactHit: (targetId: string) => {
        const event = { kind: "evadableHit" as const, ownerId: targetId, evaded: false, attacker: target, token: beginArtifactEvent(state) };
        dispatchArtifactEvent(state, event);
        return event.evaded;
      }, onEvadedHit: () => { evades++; },
    });
  };
  for (let turn = 0; turn < c.turns && owner.hp > 0 && target.hp > 0; turn++) {
    advanceArtifactRoomRound(state);
    if (owner.speed >= target.speed) { playerAction(); if (target.hp > 0) enemyAction(); }
    else { enemyAction(); if (owner.hp > 0) playerAction(); }
    tickStatModEffects(target, { log: [] });
  }
  return { value: owner.hp - startHp + target.maxHp - target.hp, evades };
}
export function comparePhantomReference(holdout = false) {
  const cases = buildPhantomCases(holdout);
  const rows = cases.map((entry) => {
    const none = measurePhantom(entry, null).value;
    const base = measurePhantom(entry, 0);
    const grade = measurePhantom(entry, 1);
    return { ...entry, base: base.value - none, grade: grade.value - none, evades: base.evades };
  });
  const aggregate = (group: typeof rows) => {
    const base = group.reduce((sum, row) => sum + row.base, 0);
    const grade = group.reduce((sum, row) => sum + row.grade, 0);
    return { samples: group.length, base, grade, ratio: base > 0 ? grade / base : null,
      meanEvades: group.reduce((sum, row) => sum + row.evades, 0) / group.length };
  };
  const normal = aggregate(rows.filter((row) => row.tier === "normal"));
  const boss = aggregate(rows.filter((row) => row.tier === "boss"));
  const ratio = (a: ReturnType<typeof aggregate>, b: ReturnType<typeof aggregate>) =>
    ((a.grade / a.samples) + (b.grade / b.samples)) / ((a.base / a.samples) + (b.base / b.samples));
  const short = aggregate(rows.filter((row) => row.turns === 2));
  const long = aggregate(rows.filter((row) => row.turns === 5));
  return { id: "phantom-step", holdout, totalCases: rows.length,
    normal, boss, equallyWeightedTierRatio: ratio(normal, boss), short, long, equallyWeightedLengthRatio: ratio(short, long) };
}

function comparePhantomGrades() {
  const reference = comparePhantomReference();
  const holdout = comparePhantomReference(true);
  return { id: "phantom-step", samples: reference.totalCases + holdout.totalCases, stats: [], impact: [reference.equallyWeightedTierRatio, holdout.equallyWeightedTierRatio] };
}

type RunnerCase = {
  classId: "rogue" | "ninja" | "archer" | "plague-doctor";
  depth: number;
  horizon: 2 | 5;
  seed: number;
  enemy: (typeof REFERENCE_OPPONENTS)[number]["enemy"];
  tier: "normal" | "boss";
};

type RunnerValue = {
  netHp: number;
  damageDealt: number;
  damageTaken: number;
  qualifyingKills: number;
  initiativeFirst: number;
};

function runnerCaseSet(): RunnerCase[] {
  return [17, 97].flatMap((seed) => (["rogue", "ninja", "archer", "plague-doctor"] as const)
    .flatMap((classId) => [10, 35, 65, 100].flatMap((depth) => ([2, 5] as const)
      .flatMap((horizon) => REFERENCE_OPPONENTS.filter(({ enemy }) => (enemy.minFloor ?? 1) <= depth)
        .map(({ enemy, tier }) => ({ classId, depth, horizon, seed, enemy, tier }))))));
}

function runnerScenario(entry: RunnerCase, grade: 0 | 1 | null): RunnerValue {
  const game = new Game(entry.seed, [entry.classId, "knight", "mage", "acolyte"]);
  const { state } = game;
  state.floor.depth = entry.depth;
  state.currentRoomId = state.floor.entryRoomId;
  const owner = state.party[0]!;
  owner.level = levelFor(entry.depth, "avg");
  if (grade !== null) {
    const instance = createArtifactInstance(state, "runners-ankle-cord");
    instance.grade = grade;
    owner.equippedArtifacts = [instance];
  }
  recomputeCharacterStats(owner, state.satiety, state.boon);
  owner.hp = owner.maxHp;

  const skill = getEffectiveSkill(getClass(entry.classId).skills[0]!, owner.level);
  const damageEffects = (skill.effects ?? []).filter((effect) => effect.kind === "damage" && effect.appliesToRelation !== "ally");
  if (damageEffects.length === 0) throw new Error(`Runner reference ${entry.classId} has no basic damage effect`);
  const enemies = [
    spawnMonster(entry.enemy.id, entry.depth, { tier: entry.tier }),
    spawnMonster("dungeon-rat", entry.depth),
    spawnMonster("dire-wolf", entry.depth),
  ].filter((enemy, index) => index === 0 || enemy.id !== entry.enemy.id);
  enemies[0]!.hp = 1;

  const rng = new Rng(entry.seed);
  let damageDealt = 0;
  let qualifyingKills = 0;
  let initiativeFirst = 0;
  for (let round = 0; round < entry.horizon && owner.hp > 0 && enemies.some((enemy) => enemy.hp > 0); round++) {
    const queue = [
      { kind: "character" as const, actor: owner },
      ...enemies.filter((enemy) => enemy.hp > 0).map((actor) => ({ kind: "monster" as const, actor })),
    ].sort((left, right) => right.actor.speed - left.actor.speed
      || (left.kind === right.kind ? 0 : left.kind === "character" ? -1 : 1));
    if (queue[0]?.kind === "character") initiativeFirst++;
    for (const turn of queue) {
      if (owner.hp <= 0) break;
      if (turn.kind === "character") {
        advanceArtifactOwnerTurn(state, owner.id);
        const target = enemies.find((enemy) => enemy.hp > 0);
        if (!target) break;
        const token = beginArtifactEvent(state);
        const offense = prepareArtifactOffense(state, owner, new Set(), token, {
          basic: skill.slot === 0, mpPaid: 0, magic: !!skill.isMagic, damaging: true, healing: false,
        });
        let actionDamage = 0;
        let killed = false;
        for (const effect of damageEffects) {
          if (target.hp <= 0) break;
          resolveSkillEffect(effect, owner, target, {
            log: [], isMagic: !!skill.isMagic, artifactOffense: offense,
            effectSource: { kind: "basicAttack", actorId: owner.id },
            rollDamage: () => rng.next(),
            onArtifactObservation: (observation) => {
              if (observation.kind !== "damage" || observation.hpLost <= 0) return;
              actionDamage += observation.hpLost;
              if (observation.outcome === "killed") killed = true;
            },
          });
        }
        offense?.finish([]);
        damageDealt += actionDamage;
        if (actionDamage > 0) {
          const killedSlowerEnemy = killed && owner.speed > target.speed;
          if (killedSlowerEnemy) qualifyingKills++;
          dispatchArtifactEvent(state, {
            kind: "directActionResolved", ownerId: owner.id, token, mpPaid: 0,
            basic: skill.slot === 0, magic: !!skill.isMagic, killed, killedSlowerEnemy,
            hpLost: actionDamage, affected: [target.id], enemies: enemies.filter((enemy) => enemy.hp > 0),
            enemiesAlreadyActing: new Set(), physicalDamage: !skill.isMagic, ultimate: false, magicDamagedEnemies: [],
          });
        }
        tickStatModEffects(owner, { log: [] });
      } else if (turn.actor.hp > 0) {
        resolveSkillEffect({ kind: "damage", damageType: "physical" }, turn.actor, owner, {
          log: [], rollDamage: () => rng.next(),
        });
      }
    }
  }
  const damageTaken = owner.maxHp - owner.hp;
  return { netHp: damageDealt - damageTaken, damageDealt, damageTaken, qualifyingKills, initiativeFirst };
}

function compareRunnerReference(holdout: boolean) {
  const rows = runnerCaseSet().filter((entry) => holdout
    ? entry.seed === 97 && entry.depth >= 65
    : entry.seed === 17 && entry.depth <= 35)
    .map((entry) => ({ ...entry,
      none: runnerScenario(entry, null), base: runnerScenario(entry, 0), grade: runnerScenario(entry, 1),
    }));
  const bucket = (row: typeof rows[number]) => [row.seed, row.classId, row.depth, row.horizon, row.tier].join("|");
  const buckets = new Map<string, typeof rows>();
  for (const row of rows) buckets.set(bucket(row), [...(buckets.get(bucket(row)) ?? []), row]);
  const base = [...buckets.values()].reduce((sum, group) =>
    sum + group.reduce((subtotal, row) => subtotal + row.base.netHp - row.none.netHp, 0) / group.length, 0) / buckets.size;
  const grade = [...buckets.values()].reduce((sum, group) =>
    sum + group.reduce((subtotal, row) => subtotal + row.grade.netHp - row.none.netHp, 0) / group.length, 0) / buckets.size;
  const metric = (pick: (row: typeof rows[number]) => number) => rows.reduce((sum, row) => sum + pick(row), 0) / rows.length;
  return {
    holdout, samples: rows.length, base, grade, ratio: base > 0 ? grade / base : null,
    qualifyingKills: metric((row) => row.base.qualifyingKills),
    initiativeFirst: metric((row) => row.base.initiativeFirst),
    meanDamageTaken: metric((row) => row.base.damageTaken),
  };
}

export function compareRunnerGrades() {
  const reference = compareRunnerReference(false);
  const holdout = compareRunnerReference(true);
  const fullBase = (reference.base + holdout.base) / 2;
  const fullGrade = (reference.grade + holdout.grade) / 2;
  return {
    id: "runners-ankle-cord" as Id,
    samples: reference.samples + holdout.samples,
    stats: [],
    impact: [fullBase > 0 ? fullGrade / fullBase : Infinity, reference.ratio ?? Infinity, holdout.ratio ?? Infinity],
    training: reference,
    holdout,
  };
}

function ledgerHealEffect(classId:string,level:number){const skills=getClass(classId).skills.map(s=>getEffectiveSkill(s,level)).filter(s=>!s.isUltimate);return skills.flatMap(s=>(s.effects??[]).filter(e=>e.kind==="heal").map(e=>({skill:s,effect:e}))).sort((a,b)=>(b.skill.cooldownTurns??0)-(a.skill.cooldownTurns??0))[0]?.effect??{kind:"heal",amount:30};}
function ledgerScenario(grade:0|1|null, healerClass:string, recipientClass:string, level:number, hpShare:number,statusId:string){
  const game=new Game(31,[healerClass,recipientClass,"mage","knight"]), state=game.state;
  const [owner,recipient]=state.party as [Character,Character,Character,Character];
  for(const c of state.party){c.level=level;recomputeCharacterStats(c,state.satiety,state.boon);}
  owner.equippedArtifacts=grade===null?[]:[createArtifactInstance(state,"surgeons-ledger")];
  if(owner.equippedArtifacts[0])owner.equippedArtifacts[0]!.grade=grade!;
  recipient.hp=Math.floor(recipient.maxHp*hpShare);
  const foe=spawnMonster("dungeon-rat",Math.max(1,Math.floor(level/2)));
  foe.hp=foe.maxHp=100000;foe.defense=0;
  resolveSkillEffect({kind:"applyStatusEffect",statusEffectId:statusId,durationTurns:({poisoned:3,burning:2,corroded:2,stunned:1,"acid-burn":2,bleeding:3} as Record<string, number>)[statusId]!},foe,recipient,{log:[]});
  const before=recipient.hp, log: import("../../src/types").LogEntry[]=[];
  const token=beginArtifactEvent(state), recovery=owner.equippedArtifacts.length?prepareArtifactRecovery(state,owner,false,token):undefined;
  resolveSkillEffect(ledgerHealEffect(healerClass,level),owner,recipient,{log,artifactRecovery:recovery,artifactEventToken:token,isMagic:true,fromSkillRecovery:true});
  recovery?.finish(log);
  const healed=recipient.hp-before,remaining=recipient.activeStatusEffects.some(s=>s.statusEffectId===statusId);
  function future(active:boolean){
    const ally=structuredClone(recipient);if(!active)resolveSkillEffect({kind:"removeStatusEffect"},owner,ally,{log:[]});
    const enemy=spawnMonster("dungeon-rat",Math.max(1,Math.floor(level/2)));enemy.hp=enemy.maxHp=100000;enemy.defense=0;
    const hpStart=ally.hp,enemyStart=enemy.hp, basic=getEffectiveSkill(getClass(recipientClass).skills[0]!,level);
    for(let turn=0;turn<3&&ally.hp>0;turn++){
      tickDotEffects(ally,{log:[]});
      if(ally.hp>0&&!hasStunningStatus(ally))for(const e of basic.effects??[])if(e.kind==="damage")resolveSkillEffect(e,ally,enemy,{log:[],isMagic:basic.isMagic});
      if(ally.hp>0)resolveSkillEffect({kind:"damage",damageType:"physical"},enemy,ally,{log:[]});
      tickStatModEffects(ally,{log:[]});
      tickSpecialEffects(ally,new Set([...ally.activeStatusEffects]),{log:[]});
    }
    return {hpLost:hpStart-ally.hp,enemyDamage:enemyStart-enemy.hp,utility:hpStart-ally.hp-(enemyStart-enemy.hp)};
  }
  return {healed,remaining,postStatus:future(remaining),postClean:future(false),skillEffect:ledgerHealEffect(healerClass,level)};
}

function compareSurgeonGrades() {
  const values = ["acolyte", "plague-doctor", "paladin"].flatMap(healer => ["rogue", "knight", "mage"].flatMap(recipient => [20,35,60,80,100].flatMap(level => [.2,.4,.6].flatMap(hpShare => ["poisoned","burning","corroded","stunned","acid-burn","bleeding"].map(status => {
    const none = ledgerScenario(null, healer, recipient, level, hpShare, status);
    const base = ledgerScenario(0, healer, recipient, level, hpShare, status);
    const grade = ledgerScenario(1, healer, recipient, level, hpShare, status);
    const cleanse = none.postStatus.utility - none.postClean.utility;
    return {level, base: base.healed-none.healed+cleanse, grade:grade.healed-none.healed+cleanse};
  })))));
  const impact = [[20,60,100], [35,80]].map(levels => {
    const rows = values.filter(row => levels.includes(row.level));
    return rows.reduce((sum,row)=>sum+row.grade,0)/rows.reduce((sum,row)=>sum+row.base,0);
  });
  return {id:"surgeons-ledger", samples:values.length, stats:[], impact};
}

function signalReference(holdout:boolean) {
const id="signal-whistle";
const cases=(holdout ? [15,35,75,95] : [10,30,65,100]).flatMap(depth=>["knight","acolyte"].flatMap(cls=>["rogue","mage","viking"].flatMap(striker=>
 [["dungeon-rat","normal"],["zombie","normal"],["orc-chieftain","boss"],["skeleton-guard","boss"]].flatMap(([foe,tier])=>
  (holdout ? [23,47,83,107] : [17,41,73,101]).map(seed=>({depth,cls,striker,foe:foe!,tier:tier as "normal"|"boss",seed}))))));
function run(c:typeof cases[number],grade:0|1|null){
 const g=new Game(c.seed,[c.cls,c.striker,"ninja","paladin"]);
 const {state}=g;
 state.floor.depth=c.depth;
 const owner=state.party[0]!,striker=state.party[1]!;
 for(const a of state.party){
   a.level=levelFor(c.depth,"avg"); a.survival.fear=80;
   recomputeCharacterStats(a,state.satiety,state.boon);
   a.hp=Math.ceil(a.maxHp*.75);
 }
 if(grade!==null)owner.equippedArtifacts=[{instanceId:"fixture",artifactId:id,grade}];
 recomputeCharacterStats(owner,state.satiety,state.boon);
 for(const a of state.party.slice(2)){a.hp=0;a.isAlive=false;}
 const startHp=owner.hp+striker.hp;
 const foe=spawnMonster(c.foe,c.depth,{tier:c.tier});
 const startEnemy=foe.hp;
 g.ctx.monsters.push(foe);
 state.combat=startCombat(state.currentRoomId,[foe.id],g.ctx,false);
 const supportId=c.cls==="knight"?"rally":"prayer";
 const s=getEffectiveSkill(getSkill(supportId),owner.level);
 if(!owner.unlockedSkillIds.includes(s.id))owner.unlockedSkillIds.push(s.id);
 for(let i=0;i<4&&state.combat&&!state.combat.outcome&&foe.hp>0;i++){
  for(const ref of g.livingCharactersNeedingAction()){
   if(ref.id===owner.id&&!checkSkillUsable(owner,s,g.ctx)&&striker.hp>0&&striker.survival.fear>0){
    const chosen=s.target==="singleAlly"?[{kind:"character" as const,id:striker.id}]:(g.autoTargets(s.target,ref)??[]);
    if(!g.queue(ref,s.id,chosen))continue;
   }
   const combatant=state.party.find(a=>a.id===ref.id)!;
   g.queue(ref,combatant.unlockedSkillIds[0]!,[{kind:"monster",id:foe.id}]);
  }
  if(!g.readyToResolve())break;
  g.resolve();
 }
 return owner.hp+striker.hp-startHp+startEnemy-foe.hp;
}

let baseValue=0,gradeValue=0;
for (const c of cases) { const control=run(c,null);baseValue+=run(c,0)-control;gradeValue+=run(c,1)-control; }
return {samples:cases.length,ratio:gradeValue/baseValue};
}
function compareSignalWhistleGrades() { const training=signalReference(false),holdout=signalReference(true);return {id:"signal-whistle",samples:training.samples+holdout.samples,stats:[],impact:[training.ratio,holdout.ratio]};}

const SCHOLAR_REFERENCES = [
  { classId: "knight", skillId: "interpose" },
  { classId: "acolyte", skillId: "heal" },
  { classId: "plague-doctor", skillId: "healing-draught" },
] as const;
const SCHOLAR_LEVELS = [1, 10, 20, 35, 60, 80, 100] as const;
const SCHOLAR_RECIPIENTS = ["mage", "acolyte", "rogue"] as const;
const SCHOLAR_CURRENT_MP_SHARES = [0.2, 0.5, 0.9] as const;
const SCHOLAR_TRAIN_LEVELS = new Set<number>([1, 20, 60, 100]);
const SCHOLAR_HOLDOUT_LEVELS = new Set<number>([10, 35, 80]);

type ScholarReference = typeof SCHOLAR_REFERENCES[number];
type ScholarRecipient = typeof SCHOLAR_RECIPIENTS[number];
type ScholarCurrentMpShare = typeof SCHOLAR_CURRENT_MP_SHARES[number];

function measureScholarRecovery(
  reference: ScholarReference,
  level: number,
  recipientClass: ScholarRecipient,
  currentMpShare: ScholarCurrentMpShare,
  grade: 0 | 1,
  casts: 2 | 3,
): number {
  const partyClasses = [...new Set([reference.classId, recipientClass, "knight", "acolyte", "mage", "rogue"])].slice(0, 4);
  const game = new Game(1, partyClasses);
  const owner = game.state.party.find((member) => member.classId === reference.classId)!;
  const ally = game.state.party.find((member) => member.classId === recipientClass && member !== owner)!;
  for (const member of game.state.party) {
    member.level = level;
    recomputeCharacterStats(member, game.state.satiety, game.state.boon);
  }
  const instance = createArtifactInstance(game.state, "scholars-insight");
  instance.grade = grade;
  owner.equippedArtifacts = [instance];
  const skill = getEffectiveSkill(getSkill(reference.skillId), level);
  ally.mp = Math.floor(ally.maxMp * currentMpShare);

  const castAtAlly = () => dispatchArtifactEvent(game.state, {
    kind: "ownSkillExecuted", ownerId: owner.id, skillId: skill.id, mpPaid: skill.mpCost,
    targets: [], allyTargetIds: [ally.id], skillTargetType: skill.target, token: beginArtifactEvent(game.state),
  });
  const initialMp = ally.mp;
  for (let cast = 0; cast < casts; cast++) {
    const before = ally.mp;
    castAtAlly();
    const expected = Math.min(ally.maxMp - before, Math.round(characterBaseStats(ally).maxMp * (grade === 0 ? 0.06 : 0.08)));
    if (ally.mp - before !== expected) throw new Error(`Unexpected Scholar MP recovery: ${reference.classId}/${level}/${recipientClass}`);

    const after = ally.mp;
    advanceArtifactOwnerTurn(game.state, owner.id);
    castAtAlly();
    if (ally.mp !== after) throw new Error("Scholar's Insight became ready one owner turn early");
    advanceArtifactOwnerTurn(game.state, owner.id);
  }
  return ally.mp - initialMp;
}

export function compareScholarGrades() {
  const rows = SCHOLAR_REFERENCES.flatMap((reference) => SCHOLAR_LEVELS
    .filter((level) => getClass(reference.classId).skills.find((skill) => skill.id === reference.skillId)!.unlockLevel <= level)
    .flatMap((level) => SCHOLAR_RECIPIENTS
      .filter((recipient) => recipient !== reference.classId)
      .flatMap((recipient) => SCHOLAR_CURRENT_MP_SHARES.map((currentMpShare) => {
        return {
          classId: reference.classId, level, recipient, currentMpShare,
          skillId: reference.skillId,
          mpCost: getEffectiveSkill(getSkill(reference.skillId), level).mpCost,
          baseShort: measureScholarRecovery(reference, level, recipient, currentMpShare, 0, 2),
          baseLong: measureScholarRecovery(reference, level, recipient, currentMpShare, 0, 3),
          gradeShort: measureScholarRecovery(reference, level, recipient, currentMpShare, 1, 2),
          gradeLong: measureScholarRecovery(reference, level, recipient, currentMpShare, 1, 3),
        };
      }))));

  const summarize = (selected: typeof rows) => {
    const base = selected.reduce((sum, row) => sum + (row.baseShort + row.baseLong) / 2, 0);
    const grade = selected.reduce((sum, row) => sum + (row.gradeShort + row.gradeLong) / 2, 0);
    return { cases: selected.length, base, grade, ratio: grade / base };
  };
  const by = <T extends string | number>(key: (row: typeof rows[number]) => T) => Object.fromEntries(
    [...new Set(rows.map(key))].map((value) => [value, summarize(rows.filter((row) => key(row) === value))]),
  );
  return {
    id: "scholars-insight" as Id,
    scenarioWeights: { twoSingleAllyCasts: 0.5, threeSingleAllyCasts: 0.5 },
    total: summarize(rows),
    training: summarize(rows.filter((row) => SCHOLAR_TRAIN_LEVELS.has(row.level))),
    holdout: summarize(rows.filter((row) => SCHOLAR_HOLDOUT_LEVELS.has(row.level))),
    byClass: by((row) => row.classId),
    byLevel: by((row) => row.level),
    byRecipientMpState: by((row) => row.currentMpShare),
    rows,
  };
}

function compareScholarProfile() {
  const reference = compareScholarGrades();
  return {id: reference.id, samples: reference.total.cases * 2, stats: [], impact: [reference.training.ratio, reference.holdout.ratio]};
}

const QUICKCHARGE_REFERENCES = [["mage","fire-pillar"],["mage","lightning-storm"],["ninja","throwing-knives"],["ninja","shuriken-storm"],["plague-doctor","spreading-toxic-fog"],["archer","crippling-shot"],["rogue","poison-bomb"],["knight","heavy-charge"]] as const;
const QUICKCHARGE_DEPTH_LEVEL = [[20,20],[60,60],[90,100]] as const;
const QUICKCHARGE_HORIZONS = [6,12] as const;
const QUICKCHARGE_TRAIN = [17,41,73,101,137,167,199,233,269,307,349,401] as const;
const QUICKCHARGE_HOLDOUT = [421,443,467,487,509,541,563,587,601,631,653,677] as const;
type QuickchargeGrade = 0 | 1 | null;

function quickchargeHooks(game: Game, owner: Character, metric: { paidDebuffs: number }): ArtifactRoundHooks {
  const state = game.state;
  return {
    onCharacterTurn: (ownerId, log, enemies) => {
      advanceArtifactOwnerTurn(state, ownerId);
      dispatchArtifactEvent(state, { kind: "ownerTurnStarted", ownerId, enemies, summons: [], chooseEnemy: (targets) => game.ctx.rng.pick(targets), draw: () => game.ctx.rng.next(), token: beginArtifactEvent(state) }, log);
    },
    onFearLossRolled: (ownerId, log) => {
      const event: ArtifactEvent = { kind: "fearLossRolled", ownerId, prevented: false, token: beginArtifactEvent(state) };
      dispatchArtifactEvent(state, event, log); return event.prevented;
    },
    onFearActionLost: (ownerId, log) => { dispatchArtifactEvent(state, { kind: "fearActionLost", ownerId, token: beginArtifactEvent(state) }, log); },
    onCharacterTurnEnded: (ownerId, log) => {
      dispatchArtifactEvent(state, { kind: "ownerTurnEnded", ownerId, token: beginArtifactEvent(state) }, log);
      expirePreparedArtifacts(state, ownerId, []);
    },
    onPaidSkillExecuted: (result, log) => { dispatchArtifactEvent(state, { ...result, token: beginArtifactEvent(state) }, log); },
    beginAction: () => beginArtifactEvent(state),
    prepareRecovery: (actor, fromItem, token) => prepareArtifactRecovery(state, actor, fromItem, token),
    prepareOffense: (actor, attackers, token, profile) => prepareArtifactOffense(state, actor, attackers, token, profile),
    onBasicAttackHit: (ownerId, token, log) => { dispatchArtifactEvent(state, { kind: "basicAttackHit", ownerId, token }, log); },
    onDirectActionResolved: (ownerId, outcome, token, log) => { dispatchArtifactEvent(state, { kind: "directActionResolved", ownerId, ...outcome, token }, log); },
    onPaidDebuffResolved: (event, log) => {
      if (event.ownerId === owner.id && (event.mpPaid ?? 0) > 0 && event.ordinary) metric.paidDebuffs++;
      dispatchArtifactEvent(state, event, log);
    },
    onSkillKilled: (ownerId, skillId, basic, token, log) => { dispatchArtifactEvent(state, { kind: "skillKilled", ownerId, skillId, basic, token }, log); },
    onSkillHealed: (ownerId, ordinary, recipients, token, log) => { dispatchArtifactEvent(state, { kind: "skillHealed", ownerId, ordinary, recipients, token }, log); },
    onStatusesCleansed: (ownerId, ordinary, removed, token, log) => { dispatchArtifactEvent(state, { kind: "statusesCleansed", ownerId, ordinary, removed, token }, log); },
    onRoundEnded: () => { expireArtifactRallies(state); return dispatchArtifactEvent(state, { kind: "roundEnded", token: beginArtifactEvent(state) }); },
    takeDirectDamageBonus: (ownerId) => takeArtifactRally(state, ownerId),
    onHostileActionStarted: (targets, attackerSpeed, log) => {
      const mitigation = new Map<Id, number>(); dispatchArtifactEvent(state, { kind: "hostileActionStarted", targets, attackerSpeed, mitigation, token: beginArtifactEvent(state) }, log); return mitigation;
    },
    onInterceptionProposed: () => undefined,
    onEvadableHit: () => false,
    onHostileHit: (_ownerId, _singleTarget, _damage, blocked) => blocked,
    onOrdinaryFear: (target, amount, hostile, log, spent) => applyArtifactFearGain(state, target, amount, hostile, log, spent),
    onHostileStatus: (wearer, log) => {
      const event: ArtifactEvent = { kind: "harmfulStatusLanding", ownerId: wearer.id, canceled: false, token: beginArtifactEvent(state) };
      dispatchArtifactEvent(state, event, log); return event.canceled;
    },
    onSkillRelievedFear: (event, log) => { dispatchArtifactEvent(state, event, log); },
    summonMultiplier: (ownerId, departingId) => artifactSummonMultiplier(state, game.ctx.summons, ownerId, departingId),
    onSummonEnd: (ownerId, enemies, log) => { dispatchArtifactEvent(state, { kind: "summonEnded", ownerId, enemies, token: beginArtifactEvent(state) }, log); },
    onEnemyDeath: (enemy, enemies, log) => { dispatchArtifactEvent(state, { kind: "enemyDied", enemy, enemies, token: beginArtifactEvent(state) }, log); },
    onHostileDamage: (targets, direct, log, attacker, enemies) => { dispatchArtifactEvent(state, { kind: "hostileDamage", targets, direct, attacker, enemies, token: beginArtifactEvent(state) }, log); },
  };
}

function quickchargeCycle(classId: string, skillId: string, depth: number, level: number, horizon: number, seed: number, grade: QuickchargeGrade) {
  const classes = [classId, "acolyte", "knight", "mage"] as Id[];
  const game = new Game(seed, classes, undefined, classes.map(() => null), false);
  const state = game.state;
  state.floor.depth = depth; state.currentRoomId = "quickcharge-reference"; state.faith = 75;
  for (const character of state.party) {
    character.level = level;
    character.unlockedSkillIds = statsForLevel(getClass(character.classId), level).unlockedSkillIds;
    recomputeCharacterStats(character, state.satiety, state.boon);
    character.hp = character.maxHp; character.mp = character.maxMp;
  }
  const owner = state.party[0]!;
  if (grade !== null) { const instance = createArtifactInstance(state, "quickcharge-rune"); instance.grade = grade; owner.equippedArtifacts.push(instance); }
  game.ctx.monsters.length = 0;
  const enemy = spawnMonster("dungeon-rat", depth);
  Object.assign(enemy, { hp: 1_000_000, maxHp: 1_000_000, attack: 0, magicPower: 0, speed: 0, defense: 0, activeStatusEffects: [] as Monster["activeStatusEffects"] });
  game.ctx.monsters.push(enemy);
  state.combat = startCombat(state.currentRoomId, [enemy.id], game.ctx, false);
  const combat = state.combat;
  const skill = getEffectiveSkill(getClass(classId).skills.find((entry) => entry.id === skillId)!, level);
  const enemyRef = { kind: "monster" as const, id: enemy.id };
  const metric = { paidDebuffs: 0 };
  const hooks = quickchargeHooks(game, owner, metric);
  let casts = 0; let rounds = 0; const startingMp = owner.mp;
  while (rounds < horizon) {
    for (const ref of game.livingCharactersNeedingAction()) {
      const actor = state.party.find((character) => character.id === ref.id)!;
      if (channelStatus(actor)) { game.holdChannel(ref); continue; }
      const basic = getEffectiveSkill(getClass(actor.classId).skills[0]!, level);
      const usesDebuff = actor.id === owner.id && checkSkillUsable(actor, skill, game.ctx) === null;
      const error = game.queue(ref, usesDebuff ? skill.id : basic.id, [enemyRef]);
      if (error) throw new Error(`${classId}/${skillId}: ${error.reason}`);
      if (usesDebuff) casts++;
    }
    if (!game.readyToResolve()) throw new Error("combat not ready to resolve");
    advanceArtifactRoomRound(state);
    resolveRound(combat, game.ctx, depth, state.satiety, state.faith, hooks);
    rounds++;
  }
  return { casts, paidDebuffs: metric.paidDebuffs, mpSpent: startingMp - owner.mp, rounds };
}

function compareQuickchargeGrades() {
  const rows: { classId: string; skillId: string; depth: number; level: number; horizon: number; split: string; totals: Record<string, { casts: number; paidDebuffs: number; mpSpent: number }> }[] = [];
  for (const [classId, skillId] of QUICKCHARGE_REFERENCES) for (const [depth, level] of QUICKCHARGE_DEPTH_LEVEL) for (const horizon of QUICKCHARGE_HORIZONS) for (const [split, seeds] of [["train", QUICKCHARGE_TRAIN], ["holdout", QUICKCHARGE_HOLDOUT]] as const) {
    const totals = Object.fromEntries(["none", "base", "grade"].map((key) => [key, { casts: 0, paidDebuffs: 0, mpSpent: 0 }])) as Record<string, { casts: number; paidDebuffs: number; mpSpent: number }>;
    for (const seed of seeds) for (const [grade, key] of [[null,"none"],[0,"base"],[1,"grade"]] as const) {
      const row = quickchargeCycle(classId, skillId, depth, level, horizon, seed, grade);
      totals[key]!.casts += row.casts; totals[key]!.paidDebuffs += row.paidDebuffs; totals[key]!.mpSpent += row.mpSpent;
    }
    rows.push({ classId, skillId, depth, level, horizon, split, totals });
  }
  const summaries = ["train", "holdout"].map((split) => {
    const groups = QUICKCHARGE_HORIZONS.map((horizon) => {
      const selected = rows.filter((row) => row.split === split && row.horizon === horizon);
      const base = selected.reduce((sum, row) => sum + row.totals.base!.paidDebuffs - row.totals.none!.paidDebuffs, 0);
      const grade = selected.reduce((sum, row) => sum + row.totals.grade!.paidDebuffs - row.totals.none!.paidDebuffs, 0);
      return { horizon, cases: selected.length, base, grade, ratio: base ? grade / base : null };
    });
    const base = groups.reduce((sum, row) => sum + row.base, 0), grade = groups.reduce((sum, row) => sum + row.grade, 0);
    const casts = rows.filter((row) => row.split === split).reduce((sum, row) => sum + row.totals.grade!.casts - row.totals.none!.casts, 0);
    const mp = rows.filter((row) => row.split === split).reduce((sum, row) => sum + row.totals.grade!.mpSpent - row.totals.none!.mpSpent, 0);
    return { split, horizons: groups, equalHorizonPaidDebuffRatio: base ? grade / base : null, baseIncrementalEvents: base, gradeIncrementalEvents: grade, gradeIncrementalCasts: casts, gradeIncrementalMpSpent: mp };
  });
  return { profile: getArtifact("quickcharge-rune").upgradeProfile, metric: "actual paidDebuffResolved callbacks with positive MP and ordinary skill; item vs none", training: summaries[0], holdout: summaries[1], rows };
}


function compareQuickchargeProfile() {
  const reference = compareQuickchargeGrades();
  return {id:"quickcharge-rune", samples:reference.rows.length * QUICKCHARGE_TRAIN.length, stats:[], impact:[reference.training!.equalHorizonPaidDebuffRatio!,reference.holdout!.equalHorizonPaidDebuffRatio!]};
}

export function compareRedGlassActualReference(holdout=false) {
const CANDIDATE = "red-glass-ampoule";
const NONE = () => {};
type Grade = 0 | 1;
type RoomClock = ArtifactRuntimeState["rooms"][string];
type Totals = { opportunities:number; triggers:number; zeroValue:number; base:number; grade:number; noItemAfterTick:number; grade0AfterTick:number; grade1AfterTick:number; correctStackSpend:boolean; sourceStates:number };
function empty():Totals{return {opportunities:0,triggers:0,zeroValue:0,base:0,grade:0,noItemAfterTick:0,grade0AfterTick:0,grade1AfterTick:0,correctStackSpend:true,sourceStates:0};}
function afterTick(target:Monster, damage:number){const copy=structuredClone(target);const shield=totalArtifactShield(copy);const absorbed=absorbArtifactShield(copy,damage);copy.hp=Math.max(0,copy.hp-Math.max(0,damage-absorbed));if(copy.hp>0)tickDotEffects(copy,{log:[]});return copy.hp;}
function roomRuntimeKey(state: Game["state"]){return JSON.stringify(state.currentRoomId);}
function activationKey(ownerId:string){return JSON.stringify(["owner",ownerId,CANDIDATE,"finishing-bleed"]);}
function candidateHit(game:Game,ownerId:string,target:Monster,attackers:ReadonlySet<string>,profile:ArtifactAttackProfile,unboosted:number,damageWithBonus:(p:number)=>number,grade:Grade,clock:RoomClock | undefined){
 const state={...game.state, party:structuredClone(game.state.party), artifactRuntime:structuredClone(game.state.artifactRuntime)}; const owner=state.party.find(c=>c.id===ownerId)!; const instance=createArtifactInstance(state,CANDIDATE);instance.grade=grade;owner.equippedArtifacts.push(instance);
 state.artifactRuntime??={floorDepth:state.floor.depth,rooms:{}} as ArtifactRuntimeState;
 const roomKey=roomRuntimeKey(state), sourceRoom=state.artifactRuntime.rooms[roomKey]??{round:0,eventSequence:0,ownerTurns:{},rules:{}};
 const priorRule=clock?.rules?.[activationKey(ownerId)];
 if(priorRule)sourceRoom.rules[activationKey(ownerId)]=structuredClone(priorRule);
 state.artifactRuntime.rooms[roomKey]=sourceRoom;
 const token=beginArtifactEvent(state);
 const offense=prepareArtifactOffense(state,owner,attackers,token,profile);
 const copy=structuredClone(target);const stacksBefore=copy.activeStatusEffects.find(s=>s.statusEffectId==="bleeding")?.stacks??1;
 const dealt=offense?.finishHit?.(copy,unboosted,damageWithBonus,[])??unboosted;
 const stacksAfter=copy.activeStatusEffects.find(s=>s.statusEffectId==="bleeding")?.stacks??0;
 const after=afterTick(copy,dealt);
 const current=state.artifactRuntime.rooms[roomKey];
 return {after,clock:current,triggered:dealt!==unboosted&&current?.rules?.[activationKey(ownerId)]?.lastEvent===token.sequence,
  spent:dealt!==unboosted&&stacksBefore-stacksAfter===(grade===0?1:2)};
}
function makeHook(game:Game,ownerId:string,totals:Record<Grade,Totals>,clocks:Record<Grade,RoomClock | undefined>,deadTargets:Record<Grade,Set<string>>,shortLong:Record<"short"|"long",Record<Grade,Totals>>):ArtifactRoundHooks{
 const baseHooks:ArtifactRoundHooks={
  onCharacterTurn:(id)=>advanceArtifactOwnerTurn(game.state,id),onFearActionLost:NONE,onCharacterTurnEnded:NONE,onPaidSkillExecuted:NONE,
  prepareRecovery:()=>undefined,onBasicAttackHit:NONE,onDirectActionResolved:NONE,onPaidDebuffResolved:NONE,
  onSkillKilled:NONE,onSkillHealed:NONE,onStatusesCleansed:NONE,onInterceptionProposed:()=>undefined,
  onEvadableHit:()=>false,onHostileStatus:()=>false,onSkillRelievedFear:NONE,onSummonEnd:NONE,onEnemyDeath:NONE,onHostileDamage:NONE,
  onFearLossRolled:()=>false,onRoundEnded:()=>[],takeDirectDamageBonus:()=>0,onHostileActionStarted:()=>new Map(),
  onHostileHit:(_id,_single,_damage,blocked)=>blocked,onOrdinaryFear:()=>0,summonMultiplier:()=>1,
  beginAction:()=>beginArtifactEvent(game.state),
  prepareOffense:(owner,attackers,token,profile)=>{
   const base=prepareArtifactOffense(game.state,owner,attackers,token,profile);
   if(owner.id!==ownerId)return base;
   return {...base,modifierFor:base?.modifierFor??(()=>({bonus:0,penalty:0})),recordHpDamage:base?.recordHpDamage??NONE,finish:base?.finish??NONE,
    finishHit(target,unboosted,damageWithBonus,log){
     const bleed=target.activeStatusEffects.find(s=>s.statusEffectId==="bleeding");
     const shield=totalArtifactShield(target);
     if(!bleed||unboosted<=shield||unboosted>=target.hp+shield)return base?.finishHit?.(target,unboosted,damageWithBonus,log)??unboosted;
     const targetKey=`${game.state.currentRoomId}:${target.id}`;
     const controlAfter=afterTick(target,unboosted);
     for(const grade of [0,1] as const){
      const row=totals[grade],group=game.state.combat!.roundNumber<=3?shortLong.short[grade]:shortLong.long[grade];
      row.opportunities++;group.opportunities++;
      if(deadTargets[grade].has(targetKey)){row.zeroValue++;group.zeroValue++;continue;}
      const result=candidateHit(game,owner.id,target,attackers,profile,unboosted,damageWithBonus,grade,clocks[grade]);
      if(result.triggered){row.triggers++;group.triggers++;if(!result.spent){row.correctStackSpend=false;group.correctStackSpend=false;}}
      if(result.after===controlAfter){row.zeroValue++;group.zeroValue++;}
      const value=controlAfter-result.after; row.base+=grade===0?value:0; row.grade+=grade===1?value:0;
      group.base+=grade===0?value:0;group.grade+=grade===1?value:0;
      if(grade===0)row.grade0AfterTick+=result.after;else row.grade1AfterTick+=result.after;
      if(grade===0)group.grade0AfterTick+=result.after;else group.grade1AfterTick+=result.after;
      if(grade===0)clocks[0]=result.clock;else clocks[1]=result.clock;
      if(result.after===0&&result.triggered)deadTargets[grade].add(targetKey);
     }
     const row=totals[0],row1=totals[1];row.noItemAfterTick+=controlAfter;row1.noItemAfterTick+=controlAfter;
     return base?.finishHit?.(target,unboosted,damageWithBonus,log)??unboosted;
    }};
   },
 };
 return baseHooks;
}
function oneScenario(classId:string,depth:number,seed:number,kind:"combat"|"boss"){
 const game=new Game(seed*7,[classId,"ninja","acolyte","mage"],undefined,undefined,false);
 applyDump(game,{level:levelFor(depth,"avg"),floorDepth:depth,roomArg:"entry",faith:60});
 const room=game.state.floor.rooms.find(r=>r.type===kind&&r.monsterIds.length);if(!room)return null;
 game.state.combat=null;game.state.currentRoomId=room.id;enterRoom(game.state,room,game.ctx);const combat=game.state.combat as NonNullable<Game["state"]["combat"]> | null;if(!combat)return null;
 const owner=game.state.party[0]!;const totals={0:empty(),1:empty()};const shortLong={short:{0:empty(),1:empty()},long:{0:empty(),1:empty()}};
 const clocks={0:undefined as RoomClock | undefined,1:undefined as RoomClock | undefined};const deadTargets={0:new Set<string>(),1:new Set<string>()};
 const hooks=makeHook(game,owner.id,totals,clocks,deadTargets,shortLong);const memory=newFightMemory();
 for(let round=0;round<12&&!combat.outcome;round++){
  for(const ref of game.livingCharactersNeedingAction()){
   const actor=game.state.party.find(c=>c.id===ref.id)!;
   if(actor.classId==="ninja"&&!game.queue(ref,"throwing-knives",game.livingEnemyRefs().slice(0,1)))continue;
   const choice=planTurn(game,actor,actor.classId==="acolyte"?["healer"]:["striker"],memory);
   const def=choice.kind==="skill"?choice.skill:choice.item;const targets=choice.target?[choice.target]:(game.autoTargets(def.target,ref)??[ref]);
   const err=choice.kind==="skill"?game.queue(ref,def.id,targets):game.queueItem(ref,def.id,targets);
   if(err)game.queue(ref,actor.unlockedSkillIds[0]!,game.livingEnemyRefs().slice(0,1));
  }
  if(!game.readyToResolve())break;
  advanceArtifactRoomRound(game.state);
  resolveRound(combat,game.ctx,depth,game.state.satiety,game.state.faith,hooks);
 }
 return {totals,shortLong};
}
function reference(holdout:boolean){
 const classes=["knight","viking","paladin","archer","rogue"],depths=[10,20,30,45,65,80,100,115],runs=holdout?20:18,seedOffset=holdout?27:0;
 const total={0:empty(),1:empty()},groups={short:{0:empty(),1:empty()},long:{0:empty(),1:empty()}};
 for(const cls of classes)for(const depth of depths)for(let seed=1;seed<=runs;seed++)for(const kind of ["combat","boss"] as const){
  const result=oneScenario(cls,depth,seed+seedOffset,kind);if(!result)continue;
  for(const grade of [0,1] as const)for(const dest of [total[grade],groups.short[grade],groups.long[grade]]){
   const src=dest===total[grade]?result.totals[grade]:dest===groups.short[grade]?result.shortLong.short[grade]:result.shortLong.long[grade];
   for(const key of Object.keys(dest) as (keyof Totals)[])if(typeof dest[key]==="number") (dest[key] as number)+=src[key] as number;
   if(!src.correctStackSpend)dest.correctStackSpend=false;
  }
 }
 const ratio=(a:Totals,b:Totals)=>a.base>0?b.grade/a.base:null;
 return {profile:{grade0:getArtifactAtGrade(CANDIDATE,0).rules?.[0]?.limit,grade1:getArtifactAtGrade(CANDIDATE,1).rules?.[0]?.limit,percent:getArtifactAtGrade(CANDIDATE,1).rules?.[0]?.operations[0]},holdout,totalCases:total[0].opportunities,base:total[0].base,grade:total[1].grade,ratio:ratio(total[0],total[1]),zeroValue:{grade0:total[0].zeroValue,grade1:total[1].zeroValue},triggers:{grade0:total[0].triggers,grade1:total[1].triggers},correctStackSpend:total[0].correctStackSpend&&total[1].correctStackSpend,short:{base:groups.short[0].base,grade:groups.short[1].grade,ratio:ratio(groups.short[0],groups.short[1]),triggers0:groups.short[0].triggers,triggers1:groups.short[1].triggers},long:{base:groups.long[0].base,grade:groups.long[1].grade,ratio:ratio(groups.long[0],groups.long[1]),triggers0:groups.long[0].triggers,triggers1:groups.long[1].triggers}};
}

return reference(holdout);
}
function compareRedGlassGrades() { const training=compareRedGlassActualReference(),holdout=compareRedGlassActualReference(true); if(!training.correctStackSpend || !holdout.correctStackSpend) throw new Error("Finisher must spend its grade's Bleeding stacks");return {id:"red-glass-ampoule",samples:training.totalCases+holdout.totalCases,stats:[],impact:[training.ratio ?? Infinity,holdout.ratio ?? Infinity]};}

export function compareAdditionalArtifactGrades() {
  const rows = Object.entries(EXTRA_FIXTURES).filter(([id]) => getArtifact(id).upgradeProfile).map(([id, fixture]) => {
    const classes = id === "sealed-retort" ? ["warlock", "plague-doctor", "rogue"]
      : id === "vessel-of-the-black-tide" ? ["mage", "warlock", "plague-doctor"]
      : id === "serpent-ring" ? ["knight", "ninja", "rogue"]
      : fixture === "conduct" || fixture === "summon" ? ["summoner", "ninja", "paladin"]
      : fixture === "skillCycle" ? ["knight", "viking", "rogue"]
      : fixture === "outgoing" || fixture === "direct" ? ["knight", "mage", "rogue"] : ["knight", "paladin", "mage"];
    const results = classes.flatMap((classId) => LEVELS.flatMap((level) => {
      const usesPaidSkill = fixture === "payment" || fixture === "mana" && id !== "ring-of-focus";
      const sizes = usesPaidSkill ? getClass(classId).skills.filter((skill) => skill.unlockLevel <= level)
        .map((skill) => getEffectiveSkill(skill, level))
        .filter((skill) => {
          if (id === "sealed-retort") return skill.effects?.some(({ statusEffectId }) =>
            statusEffectId && statusFamilyOf(getStatusEffect(statusEffectId)) === "poisoned");
          if (id === "arcane-core") return skill.effects?.some((effect) => effect.kind === "damage" && effect.appliesToRelation !== "ally");
          return true;
        })
        .map((skill) => skill.mpCost).filter((cost) => cost > 0) : [32, 59, 90];
      return sizes.map((size) => {
        const baseline = measureAdditionalProfile(id, fixture, null, classId, level, size);
        const base = measureAdditionalProfile(id, fixture, 0, classId, level, size);
        const grade = measureAdditionalProfile(id, fixture, 1, classId, level, size);
        const fixedCooldown = id === "executioners-whetstone" ? measureAdditionalProfile(id, fixture, 0, classId, level, size, true) : undefined;
        const contributions = [...base.stats, ...base.impact].map((value, index) => {
          const before = [...baseline.stats, ...baseline.impact][index]!;
          const after = [...grade.stats, ...grade.impact][index]!;
          return [value - before, after - before] as const;
        });
        if (fixedCooldown) contributions.push(base.impact[0] !== fixedCooldown.impact[0]
          ? [base.impact[0]! - baseline.impact[0]!, grade.impact[0]! - baseline.impact[0]!] : [0, 0]);
        return contributions;
      });
    }));
    const totals = results[0]!.map((_, index) => results.reduce<[number, number]>(([v0, v1], row) => [v0 + row[index]![0], v1 + row[index]![1]], [0, 0]));
    const ratios = totals.map(([v0, v1]) => v0 > 0 ? v1 / v0 : v1 === 0 ? null : Infinity);
    return { id, samples: results.length, stats: ratios.slice(0, MEASURED_STATS.length).filter((ratio) => ratio !== null),
      impact: ratios.slice(MEASURED_STATS.length).filter((ratio) => ratio !== null) };
  });
  if (getArtifact("red-glass-ampoule").upgradeProfile) rows.push(compareRedGlassGrades());
  if (getArtifact("quickcharge-rune").upgradeProfile) rows.push(compareQuickchargeProfile());
  if (getArtifact("scholars-insight").upgradeProfile) rows.push(compareScholarProfile());
  if (getArtifact("signal-whistle").upgradeProfile) rows.push(compareSignalWhistleGrades());
  if (getArtifact("surgeons-ledger").upgradeProfile) rows.push(compareSurgeonGrades());
  if (getArtifact("ember-wick").upgradeProfile) rows.push(compareEmberWickGrades());
  if (getArtifact("phantom-step").upgradeProfile) rows.push(comparePhantomGrades());
  if (getArtifact("hourkeepers-eye").upgradeProfile) rows.push(compareExposureGrades());
  if (getArtifact("sleepless-watch").upgradeProfile) rows.push(compareFearPreventionGrades());
  for (const id of ["iron-heel", "split-hourglass"] as const) {
    if (getArtifact(id).upgradeProfile) rows.push(compareDuelGrades(id));
  }
  for (const id of ["sharp-claw", "venomous-dagger-relic"] as const) {
    if (getArtifact(id).upgradeProfile) rows.push(compareHitDotGrades(id));
  }
  if (getArtifact("runners-ankle-cord").upgradeProfile) rows.push(compareRunnerGrades());
  if (getArtifact("torn-lock-plate").upgradeProfile) rows.push(compareTornLockPlateGrades());
  if (getArtifact("unbroken-seal").upgradeProfile) rows.push(compareUnbrokenSealGrades());
  if (getArtifact("guardians-unburnt-ember").upgradeProfile) rows.push(compareGuardianEmberGrades());
  return rows;
}

const ROLE_LOADOUTS: Record<string, Id[]> = {
  Bulwark: ["iron-gauntlet", "tethered-needle", "cracked-scrying-glass", "chipped-cleaver"],
  Oath: ["worn-wooden-shield", "vigil-cloth", "ancient-sword", "eternal-scholars-tome"],
  Conjurers: ["guardians-scale", "half-a-chalice", "choirmasters-baton", "crown-of-the-unburied"],
  Blight: ["ashbound-brooch", "loom-of-last-breaths", "vampiric-fang", "censer-of-ash"],
  Tempo: ["fused-twin-coins", "worn-wedding-band", "stormglass-orb", "mourners-bell"],
  Chorus: ["armor-of-wholeness", "signal-whistle", "runners-ankle-cord", "stormglass-orb"],
  Workshop: ["guardians-scale", "surgeons-ledger", "ancient-sword", "serpent-ring"],
  Grove: ["loom-of-last-breaths", "guardians-unburnt-ember", "hourkeepers-eye", "censer-of-ash"],
};

export function compareArtifactEncounters(seeds: readonly number[] = [17, 41, 73]) {
  const guards = guardCases();
  const scenarios = [5, 30, 65, 100].map((depth) => guards.find((guard) => guard.depth === depth && guard.tier === "boss")!);
  return scenarios.flatMap((guard) => TEAMS.flatMap((team) => {
    const defense = REFERENCES.slice(0, 4).map((artifactId, member) => ({ member, artifactId }));
    defense.push({ member: 0, artifactId: "eternal-vial" });
    const role = ROLE_LOADOUTS[team.name]!.map((artifactId, member) => ({ member, artifactId }));
    const configurations = [
      { loadoutName: "none", loadout: [] },
      { loadoutName: "defense", loadout: defense.map((entry) => ({ ...entry, grade: 0 as const })) },
      { loadoutName: "defense+1", loadout: defense.map((entry) => ({ ...entry, grade: 1 as const })) },
      { loadoutName: "role", loadout: role.map((entry) => ({ ...entry, grade: 0 as const })) },
      { loadoutName: "role+1", loadout: role.map((entry) => ({ ...entry, grade: getArtifact(entry.artifactId).upgradeProfile ? 1 as const : 0 as const })) },
    ];
    return configurations.map(({ loadoutName, loadout }) => {
      const results = seeds.map((seed) => guardFight(guard, team, seed, levelFor(guard.depth, "avg"), BALANCE.faith.typicalLevel, {
        loadout, startingHpShare: 0.7, startingMpShare: 0.75,
      }));
      return {
        floor: guard.depth, enemy: guard.id, team: team.name, loadout: loadoutName, fights: results.length,
        wins: results.filter((result) => result.won).length,
        timeouts: results.filter((result) => result.timedOut).length,
        averageRounds: mean(results.map((result) => result.rounds)),
        averageDeaths: mean(results.map((result) => result.deaths)),
        averageFear: mean(results.map((result) => result.fear)),
      };
    });
  }));
}

export function compareArtifactTierPairs(seeds: readonly number[] = [17, 41, 73, 101, 137]) {
  const guards = guardCases();
  const scenarios = [5, 30, 65, 100].map((depth) => guards.find((guard) => guard.depth === depth && guard.tier === "boss")!);
  const pairs = [
    { lower: "iron-gauntlet", upper: "ancient-sword", team: TEAMS[0]!, member: 0 },
    { lower: "charm-of-life", upper: "eternal-vial", team: TEAMS[1]!, member: 0 },
    { lower: "heart-of-stone", upper: "armor-of-wholeness", team: TEAMS[0]!, member: 0 },
    { lower: "thunder-totem", upper: "stormglass-orb", team: TEAMS[3]!, member: 3 },
  ];
  return pairs.map(({ lower, upper, team, member }) => {
    const outcomes = ([{ artifactId: lower, grade: 1 }, { artifactId: upper, grade: 0 }] as const).map(({ artifactId, grade }) => {
      const fights = scenarios.flatMap((guard) => seeds.map((seed) => guardFight(guard, team, seed, levelFor(guard.depth, "avg"),
        BALANCE.faith.typicalLevel, { loadout: [{ artifactId, grade, member }], startingHpShare: 0.7, startingMpShare: 0.75 })));
      return { wins: fights.filter((fight) => fight.won).length, timeouts: fights.filter((fight) => fight.timedOut).length,
        hpLost: mean(fights.map((fight) => fight.hpLost)), rounds: mean(fights.map((fight) => fight.rounds)) };
    });
    const [tempered, base] = outcomes as [typeof outcomes[number], typeof outcomes[number]];
    return { tempered: lower, base: upper, fightsPerGrade: scenarios.length * seeds.length,
      temperedWins: tempered.wins, baseWins: base.wins, temperedHpLost: tempered.hpLost, baseHpLost: base.hpLost,
      temperedRounds: tempered.rounds, baseRounds: base.rounds, timeouts: tempered.timeouts + base.timeouts };
  });
}

interface ReviewedRule {
  key: string;
  event: ArtifactEvent["kind"];
  base: Partial<ArtifactOperation>;
  upgrade?: Partial<ArtifactOperation>;
  limit?: ArtifactActivationLimit;
  conditions?: ArtifactCondition[];
  upgradedConditions?: ArtifactCondition[];
}

interface ReviewedProfile {
  rules: ReviewedRule[];
  stats?: [ArtifactStatPackage, ArtifactStatPackage];
}

const cooldown = (turns: 1 | 2 | 3 | 4): ArtifactActivationLimit => ({ kind: "ownerTurn", turns });
const roomUses = (uses: 1 | 2 | 3): ArtifactActivationLimit => ({ kind: "room", uses });
const continuous = { kind: "continuous" } as const;

const REVIEWED_PROFILES: Record<Id, ReviewedProfile> = {
  "charm-of-life": { rules: [{ key: "life-shield", event: "hostileActionStarted", base: { kind: "shieldBeforeHostileAction", percent: 15, durationTurns: 3 }, upgrade: { percent: 19 }, limit: roomUses(1), conditions: [{ kind: "hpPercentAtMost", threshold: 40 }] }], stats: [{ maxHp: { flat: 35, percent: 22 } }, { maxHp: { flat: 45, percent: 27.5 } }] },
  "small-mana-gem": { rules: [{ key: "refund", event: "paidSkillExecuted", base: { kind: "refundPaidMpPercent", percent: 25 }, upgrade: { percent: 30 }, limit: cooldown(2) }] },
  "sharp-claw": { rules: [
    { key: "bleed-on-basic", event: "directActionResolved", base: { kind: "applyStatusAfterDirectHit", statusEffectId: "bleeding", turns: 2, basicOnly: true, chanceByExistingStacks: [100, 90, 80, 70, 60] }, limit: continuous },
    { key: "bleeding-bonus", event: "outgoingAttack", base: { kind: "bonusAgainstStatus", statusEffectId: "bleeding", percent: 10 }, upgrade: { percent: 12.5 }, limit: cooldown(3) },
  ] },
  "stone-of-endurance": { rules: [{ key: "endurance", event: "ownerTurnEnded", base: { kind: "healBaseHpPercent", percent: 8 }, upgrade: { percent: 10 }, limit: cooldown(4), conditions: [{ kind: "hpPercentAtMost", threshold: 60 }, { kind: "ownerTurnAtLeast", turns: 2 }] }] },
  "ring-of-focus": { rules: [{ key: "focus", event: "basicAttackHit", base: { kind: "restoreBaseMpPercent", percent: 5 }, upgrade: { percent: 6.5 }, limit: cooldown(2) }] },
  "warriors-necklace": { rules: [{ key: "injury-answer", event: "hostileDamage", base: { kind: "armBasicAfterHostileHit", flatDamage: 10, attackPercent: 25, turns: 2 }, upgrade: { flatDamage: 12, attackPercent: 30 }, limit: cooldown(4), conditions: [{ kind: "ownerTurnAtLeast", turns: 2 }] }] },
  "pendant-of-calm": { rules: [{ key: "calm", event: "roundEnded", base: { kind: "reduceFear", amount: 5 }, upgrade: { amount: 6 }, limit: roomUses(2), conditions: [{ kind: "fearAbove", threshold: 70 }, { kind: "roundAtMost", rounds: 2 }] }] },
  "ancient-sword": { rules: [{ key: "opening-hp", event: "outgoingAttack", base: { kind: "targetOffense", gate: "hpAbove", percent: 20, threshold: 75 }, upgrade: { percent: 25 }, limit: cooldown(3) }] },
  "heart-of-stone": { rules: [
    { key: "opening-shield", event: "hostileActionStarted", base: { kind: "shieldBeforeHostileAction", percent: 12, durationTurns: 3 }, upgrade: { percent: 15 }, limit: cooldown(3) },
    { key: "heal-under-shield", event: "ownerTurnStarted", base: { kind: "healWhileShielded", percent: 2 }, upgrade: { percent: 2.5 }, limit: cooldown(1) },
  ], stats: [{ defense: { flat: 10, percent: 22.5 } }, { defense: { flat: 13, percent: 27.5 } }] },
  "arcane-core": { rules: [{ key: "kill-refund", event: "directActionResolved", base: { kind: "refundMpOnKill", percent: 10 }, upgrade: { percent: 13 }, limit: cooldown(3) }] },
  "venomous-dagger-relic": { rules: [{ key: "poison-on-hit", event: "directActionResolved", base: { kind: "applyStatusAfterDirectHit", statusEffectId: "magic-poison", turns: 2, ignoreStatusResistance: true }, upgrade: { statusEffectId: "magic-poison-ii", turns: 3 }, limit: cooldown(2) }] },
  "quickcharge-rune": { rules: [{ key: "debuff-cooldown", event: "paidDebuffResolved", base: { kind: "refreshDebuffCooldown" }, limit: cooldown(4), conditions: [{ kind: "ownerTurnAtLeast", turns: 3 }], upgradedConditions: [{ kind: "ownerTurnAtLeast", turns: 2 }] }] },
  "spiked-cloak": { rules: [{ key: "spike-reflection", event: "hostileDamage", base: { kind: "retaliate", percent: 50, scaling: "attack", damageType: "physical", statusEffectId: "bleeding", statusTurns: 2 }, upgrade: { percent: 60 }, limit: cooldown(2) }] },
  "serpent-ring": { rules: [
    { key: "poison-bonus", event: "outgoingAttack", base: { kind: "targetOffense", gate: "poison", percent: 20 }, upgrade: { percent: 30 }, limit: cooldown(3) },
    { key: "poison-refresh", event: "ownerTurnStarted", base: { kind: "applyRandomStatusAtTurnStart", statusEffectId: "poisoned-ii", turns: 2 }, limit: continuous },
  ] },
  "thunder-totem": { rules: [{ key: "opening-lightning", event: "ownerTurnStarted", base: { kind: "openingLightning", percent: 60, stunChance: 10 }, upgrade: { percent: 75, stunChance: 12 }, limit: cooldown(2) }] },
  "armor-of-wholeness": { rules: [{ key: "healthy-ward", event: "ownerTurnStarted", base: { kind: "mitigateFirstHits", percent: 25, hits: 2, durationTurns: 1 }, upgrade: { percent: 30 }, limit: cooldown(3) }] },
  "phantom-step": { rules: [{ key: "phantom-evade", event: "evadableHit", base: { kind: "markAttackerAfterDodge", percent: 60, turns: 2 }, upgrade: { percent: 90 }, limit: cooldown(3) }] },
  "scholars-insight": { rules: [{ key: "ally-buff-mp", event: "ownSkillExecuted", base: { kind: "restoreMpOnSingleAllySkill", percent: 6 }, upgrade: { percent: 8 }, limit: cooldown(2) }] },
  "crown-of-destruction": { rules: [{ key: "ultimate-burst", event: "directActionResolved", base: { kind: "ultimateBlast", damageType: "fire", percent: 70 }, upgrade: { percent: 87.5 }, limit: cooldown(4) }] },
  "immortal-heart": { rules: [
    { key: "last-stand", event: "hostileDamage", base: { kind: "shieldOnHpCrossing", hpThreshold: 40, shieldPercent: 25, durationTurns: 3 }, upgrade: { shieldPercent: 30 }, limit: cooldown(4) },
    { key: "shield-mitigation", event: "hostileActionStarted", base: { kind: "mitigateWhileShielded", percent: 25 }, upgrade: { percent: 29.41 }, limit: continuous },
  ] },
  "reapers-covenant": { rules: [{ key: "reap-heal-shield", event: "directActionResolved", base: { kind: "healAndShieldOnKill", percent: 12, maxPercent: 10, storeExcessHeal: true }, upgrade: { percent: 15, maxPercent: 12.5 }, limit: roomUses(3) }] },
  "eternal-scholars-tome": { rules: [{ key: "paid-mp-transfer", event: "ownSkillExecuted", base: { kind: "skillSealOnHit", statusEffectId: "artifact-skill-seal", chance: 80, turns: 1, teamMpPercent: 2, wearerMpPercent: 3 }, upgrade: { teamMpPercent: 2.5, wearerMpPercent: 3.75 }, limit: cooldown(3) }] },
  "worn-wedding-band": { rules: [{ key: "wounded-ally-shield", event: "hostileDamage", base: { kind: "shieldInjuredAlly", percent: 15, hpThreshold: 35, durationTurns: 2 }, upgrade: { percent: 18.75 }, limit: cooldown(3) }], stats: [{ maxMp: { flat: 15, percent: 20 } }, { maxMp: { flat: 18, percent: 24 } }] },
  "bundle-of-undelivered-letters": { rules: [{ key: "share-composure", event: "ownSkillExecuted", base: { kind: "fearGainOnAllyBuff", percent: 30, turns: 1, maxPercent: 60 }, upgrade: { percent: 35, maxPercent: 70 }, limit: continuous }] },
  "snapped-ritual-blade": { rules: [
    { key: "armor-break", event: "roomStarted", base: { kind: "markRandomEnemy", statusEffectId: "snapped-mark", replaceOnDeath: true }, limit: continuous },
    { key: "marked-strike", event: "outgoingAttack", base: { kind: "bonusAgainstMarkedTarget", percent: 40, halfForBossElite: true }, upgrade: { percent: 50 }, limit: cooldown(2) },
  ] },
  "fused-twin-coins": { rules: [{ key: "shared-hit-defense", event: "hostileDamage", base: { kind: "splitDamageWithLinkedAlly", percent: 50 }, limit: continuous }] },
  "vigil-cloth": { rules: [{ key: "steady-healed-ally", event: "hostileDamage", base: { kind: "repairPartialShield" }, limit: cooldown(3) }] },
  "torn-lock-plate": { rules: [{ key: "follow-cleanse", event: "hostileDamage", base: { kind: "growShieldOnBreak", basePercent: 1, growthPercent: 20, capacityPercent: 50 }, upgrade: { growthPercent: 22.5, capacityPercent: 60 }, limit: continuous }] },
  "tethered-needle": { rules: [{ key: "healing-shield", event: "skillHealed", base: { kind: "shieldHealedAlly", percent: 35 }, upgrade: { percent: 43.75 }, limit: cooldown(2) }] },
  "executioners-whetstone": { rules: [{ key: "killing-cooldown", event: "skillKilled", base: { kind: "skillOutputAfterKill", percent: 30, maxPercent: 45, turns: 3 }, upgrade: { percent: 36, maxPercent: 54 }, limit: cooldown(2) }] },
  "sleepless-watch": { rules: [{ key: "keep-fear-turn", event: "fearLossRolled", base: { kind: "preventFearLoss", freezeFearGainTurns: 1 }, upgrade: { freezeFearGainTurns: 2 }, limit: cooldown(3) }] },
  "heart-of-the-furnace": { rules: [{ key: "heat-burst", event: "hostileDamage", base: { kind: "heatRetaliation", percent: 65, statusEffectId: "burning", statusChance: 80 }, upgrade: { percent: 81.25 }, limit: roomUses(3) }] },
  "split-hourglass": { rules: [{ key: "after-turn-slow", event: "directActionResolved", base: { kind: "statusAfterEnemyTurn", statusEffectId: "caught-by-sand", secondStatusEffectId: "enfeebled", secondStatusPercent: 10, secondStatusTurns: 2 }, upgrade: { secondStatusPercent: 12 }, limit: cooldown(4) }] },
  "red-glass-ampoule": { rules: [{ key: "finishing-bleed", event: "outgoingAttack", base: { kind: "statusFinisher", statusEffectId: "bleeding", percent: 40, stacksToConsume: 1 }, upgrade: { percent: 55, stacksToConsume: 2 }, limit: cooldown(4) }] },
  "ossuary-lantern": { rules: [{ key: "dot-death-strike", event: "enemyDied", base: { kind: "deathPower", anyDotExceptHex: true, percent: 60 }, upgrade: { percent: 75 }, limit: roomUses(2) }] },
  "vessel-of-the-black-tide": { rules: [{ key: "mixed-dot-burst", event: "ownerTurnStarted", base: { kind: "poisonGatedBurst", selfPoisonStatusEffectId: "poisoned", damagePercent: 70 }, upgrade: { damagePercent: 100 }, limit: cooldown(3) }] },
  "ember-wick": { rules: [{ key: "holy-burning", event: "ownSkillExecuted", base: { kind: "holyBurnPaidSkill", statusEffectId: "holy-burn", turns: 2, faithCost: 1, singleTargetChance: 100, multiTargetChance: 80, refundFaith: 2, wearerDamageBonusPercent: 20 }, upgrade: { wearerDamageBonusPercent: 30 }, limit: cooldown(2) }] },
  "cracked-scrying-glass": { rules: [{ key: "full-health-magic", event: "outgoingAttack", base: { kind: "targetOffense", gate: "fullHp", percent: 35, paid: "magic" }, upgrade: { percent: 43.75 }, limit: roomUses(2) }] },
  "chipped-cleaver": { rules: [{ key: "cleave-after-kill", event: "directActionResolved", base: { kind: "strikeAfterBasicKill", percent: 55 }, upgrade: { percent: 68.75 }, limit: roomUses(2) }] },
};

function matchesFields(actual: object | undefined, expected: object): boolean {
  return actual !== undefined && Object.entries(expected).every(([key, value]) =>
    JSON.stringify(Reflect.get(actual, key)) === JSON.stringify(value));
}

function matchesReviewedProfile(id: Id, contract: ReviewedProfile): boolean {
  return ([0, 1] as const).every((grade) => {
    const artifact = getArtifactAtGrade(id, grade);
    const stats = contract.stats?.[grade];
    return (!stats || matchesFields(artifact.statPackage, stats)) && contract.rules.every((expected) => {
      const rule = artifact.rules?.find(({ key }) => key === expected.key);
      const conditions = grade === 1 ? expected.upgradedConditions ?? expected.conditions : expected.conditions;
      return rule !== undefined && rule.event === expected.event
        && matchesFields(rule.operations[0], { ...expected.base, ...(grade === 1 ? expected.upgrade : undefined) })
        && (!expected.limit || matchesFields(rule.limit, expected.limit))
        && (!conditions || JSON.stringify(rule.conditions) === JSON.stringify(conditions));
    });
  });
}

const isWithinHistoricalBudget = (ratio: number) => ratio >= 1.2 && ratio <= 1.3;

export function artifactGradeMeasurementPasses(id: Id, stats: number[], impact: number[]): boolean {
  if (!impact.length || ![...stats, ...impact].every((ratio) => Number.isFinite(ratio) && ratio > 0)) return false;
  const reviewed = REVIEWED_PROFILES[id];
  return reviewed ? matchesReviewedProfile(id, reviewed) : [...stats, ...impact].every(isWithinHistoricalBudget);
}

export function verifyArtifactGradeCalibration() {
  const reference = compareDefensiveArtifactGrades();
  const additional = compareAdditionalArtifactGrades();
  const measured = new Set([...reference.map((row) => row.artifactId), ...additional.map((row) => row.id)]);
  return [
    ...ARTIFACTS.filter((artifact) => artifact.upgradeProfile && !measured.has(artifact.id)).map((artifact) => artifact.id),
    ...new Set(reference.filter((row) => !artifactGradeMeasurementPasses(row.artifactId, [row.statRatio], [row.effectRatio])).map((row) => row.artifactId)),
    ...additional.filter((row) => !artifactGradeMeasurementPasses(row.id, row.stats, row.impact)).map((row) => row.id),
  ];
}

if (import.meta.main) {
  console.table(compareDefensiveArtifactGrades());
  console.table(compareAdditionalArtifactGrades());
  if (process.argv.includes("--encounters")) {
    console.table(compareArtifactEncounters());
    console.table(compareArtifactTierPairs());
  }
  const failures = verifyArtifactGradeCalibration();
  if (failures.length) {
    console.error("Profiles missing valid measurements or outside their applicable grade contract", failures);
    process.exitCode = 1;
  }
}
