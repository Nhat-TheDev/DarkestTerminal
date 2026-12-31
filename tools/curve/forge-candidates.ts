import { getArtifact } from "../../src/data/artifacts";
import { getEffectiveSkill, getSkill } from "../../src/data/classes";
import { statusSatisfiesRequirement } from "../../src/data/statusEffects";
import { channelStatus, getActorByRef } from "../../src/engine/combat";
import { createArtifactInstance } from "../../src/engine/artifactInstances";
import { enterRoom } from "../../src/engine/dungeon";
import { Game } from "../../src/engine/game";
import { tickDotEffects } from "../../src/engine/resolver";
import { applyDump } from "../dev-save-dump/applyDump";
import { newFightMemory, planTurn, TEAMS } from "../random-play/team";
import { levelFor, MAX_ROUNDS } from "./bench";

const candidates = [
  { id: "sharp-claw", family: "bleeding", wearers: [["Bulwark", "knight"], ["Conjurers", "ninja"], ["Oath", "archer"]] },
  { id: "venomous-dagger-relic", family: "poisoned", wearers: [["Bulwark", "rogue"], ["Conjurers", "ninja"], ["Oath", "archer"]] },
  { id: "ember-wick", family: "burning", wearers: [["Bulwark", "mage"], ["Oath", "warlock"], ["Blight", "warlock"]] },
  { id: "quickcharge-rune", family: null, wearers: [["Bulwark", "mage"], ["Oath", "warlock"], ["Blight", "plague-doctor"]] },
] as const;
type Candidate = (typeof candidates)[number];
const depths = [5, 10, 20, 30, 45, 65, 80, 95];
const seeds = [17, 41, 73, 101, 137, 167, 199, 233];

function fight(candidate: Candidate, wearer: readonly [string, string], depth: number, seed: number, roomType: "combat" | "boss", equipped: boolean) {
  const [teamName, classId] = wearer;
  const team = TEAMS.find((entry) => entry.name === teamName);
  if (!team) throw new Error(`Unknown team: ${teamName}`);
  const game = new Game(seed, team.members.map((member) => member.classId), undefined, team.members.map(() => null), false);
  applyDump(game, { level: levelFor(depth, "avg"), floorDepth: depth, roomArg: "entry", faith: 75 });
  const room = game.state.floor.rooms.find((entry) => entry.type === roomType && entry.monsterIds.length);
  if (!room) throw new Error(`No ${roomType} room at depth ${depth}, seed ${seed}`);
  const owner = game.state.party.find((member) => member.classId === classId);
  if (!owner) throw new Error(`${teamName} has no ${classId}`);
  const instance = equipped ? createArtifactInstance(game.state, candidate.id) : undefined;
  if (instance) owner.equippedArtifacts.push(instance);
  game.state.currentRoomId = room.id;
  game.state.roomPath = [game.state.floor.entryRoomId, room.id];
  enterRoom(game.state, room, game.ctx);
  const combat = game.state.combat!;
  const memory = newFightMemory();
  let value = 0;
  let attributedDamage = 0;
  let rounds = 0;
  while (!combat.outcome && game.state.combat && rounds < MAX_ROUNDS) {
    for (const ref of game.livingCharactersNeedingAction()) {
      const actor = game.state.party.find((character) => character.id === ref.id)!;
      if (channelStatus(actor)) {
        game.holdChannel(ref);
        continue;
      }
      const basic = candidate.id === "sharp-claw" && actor === owner && actor.unlockedSkillIds[0]!;
      const enemy = game.livingEnemyRefs()[0];
      if (basic && enemy && !game.queue(ref, basic, [enemy])) continue;
      const turn = planTurn(game, actor, team.members.find((member) => member.classId === actor.classId)!.roles, memory);
      const source = turn.kind === "skill" ? turn.skill : turn.item;
      const refs = turn.target ? [turn.target] : (game.autoTargets(source.target, ref) ?? [ref]);
      const error = turn.kind === "skill" ? game.queue(ref, turn.skill.id, refs) : game.queueItem(ref, turn.item.id, refs);
      if (error && game.queue(ref, actor.unlockedSkillIds[0]!, enemy ? [enemy] : [])) {
        throw new Error(`${candidate.id} ${team.name} depth ${depth} seed ${seed}: ${actor.classId} could not queue an action (${error.reason})`);
      }
    }
    if (!game.readyToResolve()) throw new Error(`Fight stalled at depth ${depth}, seed ${seed}`);
    const family = candidate.family;
    // Resolve the family's round-start HP loss off a copy of the live target, with its real stacks, shields and remaining HP.
    if (family) for (const { ref } of combat.combatants) {
      if (ref.kind !== "monster") continue;
      const target = getActorByRef(ref, game.ctx);
      if (target.hp <= 0 || !target.activeStatusEffects.some((status) => statusSatisfiesRequirement(status.statusEffectId, family))) continue;
      tickDotEffects(structuredClone(target), {
        log: [],
        onArtifactObservation: (effect) => {
          if (effect.kind !== "damage" || effect.source.kind !== "periodic"
            || !statusSatisfiesRequirement(effect.source.statusEffectId, family)) return;
          value += effect.hpLost;
          if (!instance) return;
          const sources = effect.periodicContributions ?? [{ artifactInstanceId: effect.source.artifactInstanceId, hpLost: effect.hpLost }];
          for (const source of sources) if (source.artifactInstanceId === instance.instanceId) attributedDamage += source.hpLost;
        },
      });
    }
    const queued = family ? undefined : combat.queuedActions.find((action) => action.actor.id === owner.id)?.source;
    const debuff = queued?.kind === "skill" && !queued.command ? getEffectiveSkill(getSkill(queued.skillId), owner.level) : undefined;
    const logStart = combat.log.length;
    game.resolve();
    if (debuff && !debuff.isUltimate && debuff.mpCost > 0 && (debuff.cooldownTurns ?? 0) >= 2
      && combat.log.slice(logStart).some((entry) => entry.statusLandedOf && entry.session?.actorId === owner.id && !entry.session.summonActorId)) {
      value++;
    }
    rounds++;
  }
  if (!combat.outcome && game.state.gameOver !== "defeat") throw new Error(`Fight timed out at depth ${depth}, seed ${seed}`);
  return { value, attributedDamage, won: Number(combat.outcome === "victory") };
}

for (const candidate of candidates) {
  const operation = getArtifact(candidate.id).rules?.[0]?.operations[0];
  if (operation?.kind !== "applyStatusAfterDirectHit" && operation?.kind !== "burnAfterDebuff" && operation?.kind !== "shortenDebuffCooldown") {
    throw new Error(`Expected ${candidate.id} to change duration or cooldown`);
  }
  const duration = operation.turns;
  const rows = (["combat", "boss"] as const).flatMap((room) => candidate.wearers.map((wearer) => {
    const totals = { control: 0, base: 0, trial: 0, controlWins: 0, baseWins: 0, trialWins: 0 };
    let baseAttributed = 0;
    let trialAttributed = 0;
    for (const depth of depths) for (const seed of seeds) {
      const control = fight(candidate, wearer, depth, seed, room, false);
      const base = fight(candidate, wearer, depth, seed, room, true);
      operation.turns = duration + 1;
      try {
        const trial = fight(candidate, wearer, depth, seed, room, true);
        totals.control += control.value;
        totals.base += base.value;
        totals.trial += trial.value;
        baseAttributed += base.attributedDamage;
        trialAttributed += trial.attributedDamage;
        totals.controlWins += control.won;
        totals.baseWins += base.won;
        totals.trialWins += trial.won;
      } finally {
        operation.turns = duration;
      }
    }
    const baseGain = totals.base - totals.control;
    const trialGain = totals.trial - totals.control;
    return { room: room === "boss" ? "guard" : "regular", team: wearer[0], wearer: wearer[1], fightsPerVariant: depths.length * seeds.length,
      ...totals, baseGain, trialGain, ratio: baseGain > 0 ? Number((trialGain / baseGain).toFixed(3)) : null,
      ...(candidate.family ? { baseAttributed, trialAttributed,
        attributedRatio: baseAttributed > 0 ? Number((trialAttributed / baseAttributed).toFixed(3)) : null } : {}) };
  }));
  console.log(`${candidate.id} (${duration} → ${duration + 1} turns, ${candidate.family ? "periodic enemy HP lost" : "landed paid debuff casts"})`);
  console.table(rows);
}
