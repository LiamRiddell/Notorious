/**
 * @module
 * Where the command palette's commands come from on each screen (#493): on a board, every command
 * of the board's page commands that can run now with no input; off a board, the few that act on
 * the app itself (Settings). Each source lists its rows when the palette opens and runs the one
 * chosen through the screen's own runner, so a refused command is reported the way a key's is.
 */
import {
  chordLabel,
  type KeyPlatform,
  NAV_NEW_WINDOW_INPUT,
  NAV_PANEL_INPUT,
  parseChord,
} from "@notorious/commands";
import { type PaletteRow, paletteRows, type PaletteSource } from "./commandPalette.ts";
import { translate } from "./language.ts";
import { PAGE_REGISTRY, type PageCommands } from "./pageCommands/pageCommands.ts";
import type { PageCall } from "./toolSlots.ts";
import type { NavActions } from "./navigation.ts";
import type { Bridge } from "./bridge.ts";
import { bridgeRecipes, withRecipes } from "./recipePalette.ts";

/**
 * The palette's commands on a board: those of `commands` that can run now, run through `run`
 * (the board screen's runner, which reports what a command refuses), and, given the page's
 * `bridge`, the vault's recipes, read as the palette opens (recipePalette.ts).
 */
export function boardPaletteSource(
  commands: Pick<PageCommands, "available"> | null,
  run: (call: PageCall) => void,
  platform: KeyPlatform,
  bridge?: Bridge,
): PaletteSource {
  const own: PaletteSource = {
    rows: () =>
      commands === null
        ? []
        : paletteRows(PAGE_REGISTRY, (name) => commands.available(name, {}), platform),
    run: (name) => run({ command: name, input: {} }),
  };
  return withRecipes(own, bridge === undefined ? null : bridgeRecipes(bridge));
}

/**
 * The command that opens Settings, as the palette names it; not a registry command, since
 * Settings is a screen of the app.
 */
export const SETTINGS_ROW = "app.settings.open";

/**
 * The palette's commands off a board: Settings, once a vault is open. Home, Settings and the
 * launcher have no board commands to offer.
 */
export function appPaletteSource(
  vaultOpen: boolean,
  openSettings: () => void,
  platform: KeyPlatform,
  nav?: NavActions,
): PaletteSource {
  // Made when the palette lists its rows, so its words are in the language shown by then.
  const row = (): PaletteRow => ({
    name: SETTINGS_ROW,
    title: translate("palette.settings"),
    help: translate("palette.settingsHelp"),
    keys: [chordLabel(parseChord("Ctrl+,"), platform)],
  });
  // The navigation commands, as the registry names them, so the palette, the keys and the menus
  // share one list (ADR-0278).
  const navRows = nav === undefined
    ? []
    : paletteRows(PAGE_REGISTRY, (name) => NAV_ROWS.includes(name), platform);
  return {
    rows: () => vaultOpen ? [row(), ...navRows] : [],
    run: (name) => {
      if (name === SETTINGS_ROW) openSettings();
      else if (nav !== undefined) runNavCommand(name, nav);
    },
  };
}

/**
 * The navigation commands the palette lists off a board: the Go to panel, a new board, a new
 * project, a new or another vault, and a new window (#1380).
 */
const NAV_ROWS: readonly string[] = [
  "app.nav.open",
  "app.nav.panel",
  "app.nav.new_board",
  "app.nav.new_project",
  "app.nav.new_vault",
  "app.nav.open_vault",
  "app.nav.new_window",
];

/**
 * Runs the navigation command a palette row or a main menu row names, as the command's key does
 * on every screen; any other name does nothing. `input` is read by the command's own schema, so
 * New window's vault is an id from the recent list or nothing runs.
 */
export function runNavCommand(name: string, nav: NavActions, input: unknown = {}): void {
  if (name === "app.nav.open") nav.open();
  else if (name === "app.nav.panel") nav.panel(NAV_PANEL_INPUT.read(input, "input").open);
  else if (name === "app.nav.new_board") void nav.newBoard();
  else if (name === "app.nav.new_project") nav.newProject();
  else if (name === "app.nav.new_vault") nav.newVault();
  else if (name === "app.nav.open_vault") nav.openVault();
  else if (name === "app.nav.new_window") {
    void nav.newWindow(NAV_NEW_WINDOW_INPUT.read(input, "input").vault);
  }
}
