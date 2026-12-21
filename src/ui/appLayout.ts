import { BoxRenderable, ScrollBoxRenderable, TextRenderable, type CliRenderer } from "@opentui/core";
import { t } from "../data/strings";
import { PARTY_PANEL_WIDTH, SIDE_PANEL_WIDTH, UNIT_BLOCK_HEIGHT } from "./layout";
import { PALETTE } from "./theme";

const HEADER_HEIGHT = 4;
const ARENA_HEIGHT = UNIT_BLOCK_HEIGHT + 2;
const FOOTER_HEIGHT = 1;

export type AppLayout = ReturnType<typeof buildAppLayout>;

/** Rows inside the party and monsters panels. */
export function sidebarRows(terminalHeight: number): number {
  return terminalHeight - HEADER_HEIGHT - ARENA_HEIGHT - FOOTER_HEIGHT - 2;
}

/** Mounts every panel of the run screen. The full log starts hidden; `chrome` is what it replaces when open. */
export function buildAppLayout(renderer: CliRenderer, runLogSize: number) {
  const panel = {
    border: true as const,
    backgroundColor: PALETTE.panelBg,
    borderColor: PALETTE.border,
    titleColor: PALETTE.title,
  };

  const root = new BoxRenderable(renderer, {
    id: "root",
    width: "100%",
    height: "100%",
    flexDirection: "column",
    backgroundColor: PALETTE.bg,
  });
  renderer.root.add(root);

  const header = new TextRenderable(renderer, { id: "header", content: "", fg: PALETTE.text });
  const headerBox = new BoxRenderable(renderer, {
    id: "header-box",
    ...panel,
    borderColor: PALETTE.borderAccent,
    height: HEADER_HEIGHT,
    title: t("ui.headerTitle"),
  });
  headerBox.add(header);
  root.add(headerBox);

  const arena = new BoxRenderable(renderer, { id: "arena", flexDirection: "row", height: ARENA_HEIGHT, flexShrink: 0, backgroundColor: PALETTE.bg });
  root.add(arena);

  const battlefieldBox = new BoxRenderable(renderer, {
    id: "battlefield-box",
    ...panel,
    flexGrow: 1,
    title: t("ui.panelBattlefield"),
  });
  const battlefield = new TextRenderable(renderer, { id: "battlefield", content: "", fg: PALETTE.text, bg: PALETTE.panelBg });
  battlefieldBox.add(battlefield);
  arena.add(battlefieldBox);

  const body = new BoxRenderable(renderer, { id: "body", flexDirection: "row", flexGrow: 1, backgroundColor: PALETTE.bg });
  root.add(body);

  const partyBox = new BoxRenderable(renderer, { id: "party-box", ...panel, width: PARTY_PANEL_WIDTH, title: t("ui.panelParty") });
  const party = new TextRenderable(renderer, { id: "party", content: "", fg: PALETTE.text, wrapMode: "none", truncate: true });
  partyBox.add(party);
  body.add(partyBox);

  const mainBox = new BoxRenderable(renderer, { id: "main-box", ...panel, flexGrow: 1, title: t("ui.panelMain") });
  const main = new TextRenderable(renderer, { id: "main", content: "", fg: PALETTE.text });
  mainBox.add(main);
  body.add(mainBox);

  const monstersBox = new BoxRenderable(renderer, { id: "monsters-box", ...panel, width: SIDE_PANEL_WIDTH, flexShrink: 0, title: t("ui.panelMonsters") });
  const monsters = new TextRenderable(renderer, { id: "monsters", content: "", fg: PALETTE.text, wrapMode: "none", truncate: true });
  monstersBox.add(monsters);
  body.add(monstersBox);

  const logBox = new BoxRenderable(renderer, { id: "log-box", ...panel, width: SIDE_PANEL_WIDTH, flexShrink: 0, title: t("ui.panelLog") });
  const logScroll = new ScrollBoxRenderable(renderer, {
    id: "log-scroll",
    width: "100%",
    height: "100%",
    scrollX: false,
    scrollY: true,
    stickyScroll: true,
    stickyStart: "bottom",
  });
  const log = new TextRenderable(renderer, { id: "log", content: "", fg: PALETTE.dim });
  logScroll.add(log);
  logBox.add(logScroll);
  arena.add(logBox);

  const chrome = [headerBox, arena, body];

  const fullLogBox = new BoxRenderable(renderer, { id: "full-log-box", ...panel, flexGrow: 1, title: t("ui.panelFullLog", { count: runLogSize }), visible: false });
  const fullLogScroll = new ScrollBoxRenderable(renderer, {
    id: "full-log-scroll",
    width: "100%",
    height: "100%",
    scrollX: false,
    scrollY: true,
    stickyScroll: true,
    stickyStart: "bottom",
  });
  const fullLogText = new TextRenderable(renderer, { id: "full-log", content: "", fg: PALETTE.dim });
  fullLogScroll.add(fullLogText);
  fullLogBox.add(fullLogScroll);
  root.add(fullLogBox);

  const footer = new TextRenderable(renderer, { id: "footer", content: "", fg: PALETTE.dim });
  const footerBox = new BoxRenderable(renderer, { id: "footer-box", height: FOOTER_HEIGHT, backgroundColor: PALETTE.bg });
  footerBox.add(footer);
  root.add(footerBox);

  return { root, header, battlefield, party, partyBox, main, mainBox, monsters, monstersBox, log, logScroll, footer, chrome, fullLogBox, fullLogText, fullLogScroll };
}
