import type { SkillEffect, SkillDefinition } from "../../src/types";
import { getStatusEffect, statusAtRankLevel, statusDisplayName } from "../../src/data/statusEffects";
import { getForm } from "../../src/data/forms";
import { getSummonArchetype, SUMMON_CASTS } from "../../src/data/summons";
import { entry } from "./format";

export function statusIds(e: SkillEffect): string[] {
  const ids = [...Object.values(e.statusByTargetRole ?? {}), ...(e.alsoApplyStatusEffectIds ?? [])];
  const id = e.statusEffectId;
  if (!id) return ids;
  if (e.onReaction?.rankWeights) {
    const base = statusIds({ ...e, onReaction: undefined });
    const reaction = statusIds({ ...e, rankWeights: e.onReaction.rankWeights, onReaction: undefined });
    return [...new Set([...base, ...reaction])];
  }
  if (!e.rankWeights) return [...ids, id];
  e.rankWeights.forEach((weight, i) => {
    if (weight) ids.push(statusAtRankLevel(id, i + 1)!.id);
  });
  return ids;
}

export function effectLinks(effects: SkillEffect[], skill?: SkillDefinition): string {
  const links = new Set<string>();
  for (const e of effects) {
    for (const id of [...statusIds(e), ...(e.formChoices ?? []).map(c => c.buffStatusId), e.onHitStatus?.statusEffectId, e.requiresTargetStatusId, e.onReaction?.precededBy?.statusEffectId]) {
      if (id) links.add(entry("statuses", { id, name: statusDisplayName(getStatusEffect(id)) }));
    }
    if (e.formId) links.add(entry("forms", getForm(e.formId)));
    for (const choice of e.formChoices ?? []) links.add(entry("forms", getForm(choice.formId)));
  }
  if (skill) {
    for (const c of SUMMON_CASTS) if (c.skillId === skill.id) links.add(entry("summons", getSummonArchetype(c.archetypeId)));
  }
  return links.size ? "Related · " + [...links].join(" · ") : "";
}
