import type { KeyEvent } from "@opentui/core";
import { artifactInstanceName, formatArtifactEffect, getArtifact, getArtifactAtGrade } from "../../data/artifacts";
import { BALANCE } from "../../data/balanceConfig";
import { t } from "../../data/strings";
import { findEquippedArtifact } from "../../engine/artifactInstances";
import { forgeTargetError, quoteForge } from "../../engine/forge";
import type { Game } from "../../engine/game";
import type { ForgePaid, ForgePayment } from "../../types";
import { digitHint } from "../keyHints";
import { clampPage, paginate, PAGE_SIZE } from "../pagination";
import { ownedArtifactEntries, type UiState } from "../state";
import type { ScreenContext } from "./context";

type ForgeUiState = Extract<UiState, { kind: "forgeTarget" | "forgePayment" | "forgePreview" | "forgeResult" }>;

function paymentLabel(game: Game, payment: ForgePaid): string {
  if (payment.kind === "coins") return t("ui.forgeCoinPayment", { amount: payment.amount });
  const name = artifactInstanceName({ ...payment, grade: payment.grade ?? 0 });
  const owner = game.state.party.find((member) => member.id === payment.ownerId);
  return owner ? t("ui.forgeArtifactPayment", { name, owner: owner.name }) : name;
}

export function forgePaymentOptions(game: Game, targetInstanceId: string): { label: string; payment: ForgePayment; reason?: string }[] {
  const target = findEquippedArtifact(game.state, targetInstanceId);
  if (!target) return [];
  const definition = getArtifact(target.instance.artifactId);
  const coins = BALANCE.artifacts.forgeCoinFees[definition.rarity];
  const options: { label: string; payment: ForgePayment; reason?: string }[] = [{
    label: t("ui.forgeCoinPayment", { amount: coins }),
    payment: { kind: "coins" },
    reason: game.state.coins < coins ? t("errors.notEnoughCoins") : undefined,
  }];
  for (const { character, instance } of ownedArtifactEntries(game.state.party)) {
    const payment = { kind: "artifact", instanceId: instance.instanceId } as const;
    if ("reason" in quoteForge(game.state, { targetInstanceId, payment })) continue;
    options.push({ payment, label: t("ui.forgeArtifactPayment", { name: artifactInstanceName(instance), owner: character.name }) });
  }
  return options;
}

export function listCount(game: Game, ui: ForgeUiState): number | null {
  if (ui.kind === "forgeTarget") return ownedArtifactEntries(game.state.party).length;
  if (ui.kind === "forgePayment") return forgePaymentOptions(game, ui.targetInstanceId).length;
  return null;
}

export function handleKey(ctx: ScreenContext, ui: ForgeUiState, key: KeyEvent, digit: number | null): void {
  const game = ctx.game;
  if (key.name === "return") {
    if (ui.kind === "forgePayment") ctx.setUi({ kind: "forgeTarget" });
    else if (ui.kind === "forgePreview") ctx.setUi({ kind: "forgePayment", targetInstanceId: ui.request.targetInstanceId });
    else {
      const error = ui.kind === "forgeResult" ? game.acknowledgeForgeResult() : game.skipForge();
      if (error) ctx.reportUnusable(error.reason);
      else ctx.syncUiToGameState();
    }
    return;
  }
  if (digit === null) return;
  if (ui.kind === "forgeTarget") {
    const entry = paginate(ownedArtifactEntries(game.state.party), ctx.getListPage()).pageItems[digit - 1];
    if (!entry) return;
    const reason = forgeTargetError(game.state, entry.instance.instanceId);
    if (reason) ctx.reportUnusable(reason);
    else ctx.setUi({ kind: "forgePayment", targetInstanceId: entry.instance.instanceId });
  } else if (ui.kind === "forgePayment") {
    const entry = paginate(forgePaymentOptions(game, ui.targetInstanceId), ctx.getListPage()).pageItems[digit - 1];
    if (!entry) return;
    if (entry.reason) ctx.reportUnusable(entry.reason);
    else ctx.setUi({ kind: "forgePreview", request: { targetInstanceId: ui.targetInstanceId, payment: entry.payment } });
  } else if (ui.kind === "forgePreview" && digit === 1 && ctx.confirm(key.name)) {
    const error = game.forgeArtifact(ui.request);
    if (error) ctx.reportUnusable(error.reason);
    else ctx.syncUiToGameState();
  }
}

export function renderMain(game: Game, ui: ForgeUiState, page = 0): string {
  const title = t("ui.forgeTitle");
  switch (ui.kind) {
    case "forgeTarget": {
      const entries = ownedArtifactEntries(game.state.party);
      const { pageItems, pages, page: displayedPage } = paginate(entries, page);
      const lines = pageItems.map(({ instance, character }, index) => {
        const definition = getArtifact(instance.artifactId);
        const reason = forgeTargetError(game.state, instance.instanceId);
        const name = artifactInstanceName(instance);
        return `  [${index + 1}] ${name} (${definition.rarity}) — ${character.name}${reason ? ` — ${reason}` : ""}`;
      });
      const available = entries.some(({ instance }) => !forgeTargetError(game.state, instance.instanceId));
      if (pages > 1) lines.push(t("ui.pageIndicator", { page: displayedPage + 1, pages }));
      return [title, available ? t("ui.forgeChooseTarget") : t("ui.forgeEmpty"), ...lines].join("\n");
    }
    case "forgePayment": {
      const { pageItems, pages, page: displayedPage } = paginate(forgePaymentOptions(game, ui.targetInstanceId), page);
      const lines = pageItems.map(({ label, reason }, index) => `  [${index + 1}] ${label}${reason ? ` — ${reason}` : ""}`);
      if (pages > 1) lines.push(t("ui.pageIndicator", { page: displayedPage + 1, pages }));
      return [title, t("ui.forgeChoosePayment"), ...lines].join("\n");
    }
    case "forgePreview": {
      const quote = quoteForge(game.state, ui.request);
      if ("reason" in quote) return `${title}\n${quote.reason}`;
      const owner = game.state.party.find((member) => member.id === quote.targetOwnerId)!;
      const payment = quote.payment;
      const cost = payment.kind === "coins" ? [paymentLabel(game, payment),
        t("ui.forgeCoinBalance", { before: game.state.coins, after: game.state.coins - payment.amount })]
        : [t("ui.forgeMaterialSlot", { material: paymentLabel(game, payment), slot: findEquippedArtifact(game.state, payment.instanceId)!.owner
          .equippedArtifacts.findIndex((instance) => instance.instanceId === payment.instanceId) + 1 }),
        formatArtifactEffect(getArtifactAtGrade(payment.artifactId, payment.grade ?? 0))];
      return [title, t("ui.forgeTargetSlot", { name: quote.before.name, rarity: quote.before.rarity, owner: owner.name, slot: quote.targetSlot }), ...cost,
        t("ui.forgeBefore"), formatArtifactEffect(quote.before),
        t("ui.forgeAfter"), formatArtifactEffect(quote.after),
        t("ui.forgeUpgradeBudget"),
        t("ui.forgeRisk", quote.probabilities), t("ui.forgeCostWarning")].join("\n");
    }
    case "forgeResult": {
      const receipt = game.state.postBoss?.forgeReceipt;
      if (!receipt) return title;
      const resultKey = { success: "ui.forgeSuccess", failure: "ui.forgeFailure", destroyed: "ui.forgeDestroyed" } as const;
      return [title, t(resultKey[receipt.outcome], { name: getArtifact(receipt.targetArtifactId).name }),
        t("ui.forgePaymentSpent", { payment: paymentLabel(game, receipt.payment) })].join("\n");
    }
  }
}

export function renderFooter(game: Game, ui: ForgeUiState, page = 0): string {
  if (ui.kind === "forgePreview") return t("ui.footerForgePreview");
  if (ui.kind === "forgeResult") return t("ui.footerForgeResult");
  const total = listCount(game, ui) ?? 0;
  const count = Math.min(PAGE_SIZE, total - clampPage(page, total) * PAGE_SIZE);
  return ui.kind === "forgeTarget"
    ? digitHint("ui.footerForgeTarget", count, "ui.footerForgeLeave")
    : digitHint("ui.footerForgePayment", count, "ui.footerForgeBack");
}
