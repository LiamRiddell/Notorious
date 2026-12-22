/**
 * @module
 * The core's rows the alpha holds back (ADR-0421, fiveStars 30), on the page: with the core's
 * snapshot holding them, Select inverse leaves the main menu and the board menu while its key
 * stays, Toolbar on select leaves Preferences and a kept keyboard choice reads as the toolbar
 * showing on select, and Separate overlaps is not offered. A snapshot that holds nothing (the
 * developer switch) brings each back.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { commandIsShown } from "../src/blocks/pluginRows.ts";
import { boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { mainMenuEntries } from "../src/mainMenu.ts";
import type { MenuEntry } from "../src/overlays.tsx";
import { boardPreferences } from "../src/boardPreferences.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { translate } from "../src/language.ts";

/**
 * Runs `body` with every plugin on and every feature held back, as the shipped core says.
 */
function withHeld(body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: false,
  canRedo: false,
  selected: 0,
  theme: "system",
};

/**
 * Every value in the board menu's rows, submenus included.
 */
function values(items: readonly NuiMenuItem[]): string[] {
  return items.flatMap((item) =>
    typeof item === "string" ? [] : [
      ...(typeof item.value === "string" ? [item.value] : []),
      ...(Array.isArray(item.items) ? values(item.items) : []),
    ]
  );
}

/**
 * Every label of the main menu on a board.
 */
function mainLabels(): string[] {
  const walk = (entries: readonly MenuEntry[]): string[] =>
    entries.flatMap((entry) => [entry.label, ...walk(entry.items ?? [])]);
  return walk(mainMenuEntries({
    vault: true,
    board: true,
    gridVisible: true,
    minimapVisible: true,
  }, {
    run: () => {},
    settings: () => {},
    navigate: () => {},
    manageVaults: () => {},
    preference: () => {},
    exit: () => {},
  }));
}

Deno.test("held, Select inverse leaves both menus and keeps its key", () => {
  const label = translate("boardMenu.edit.selectInverse");
  assert(values(boardMenuItems(VIEW)).includes("edit.select-inverse"));
  assert(mainLabels().includes(label));
  withHeld(() => {
    assertFalse(values(boardMenuItems(VIEW)).includes("edit.select-inverse"));
    assertFalse(mainLabels().includes(label));
    assert(values(boardMenuItems(VIEW)).includes("edit.select-all"), "Select all stays");
    const command = PAGE_REGISTRY.get("board.selection.invert");
    assert(command !== undefined && (command.keys ?? []).length > 0, "the key stays");
  });
});

Deno.test("held, Toolbar on select leaves Preferences, and a kept keyboard choice waits", () => {
  assert(boardPreferences({ toolbar: "keyboard" }).toolbarKeyboardOnly);
  withHeld(() => {
    assertFalse(values(boardMenuItems(VIEW)).includes("preferences.toolbar"));
    assertFalse(boardPreferences({ toolbar: "keyboard" }).toolbarKeyboardOnly);
    assertFalse(boardPreferences({ toolbar: "always" }).toolbarKeyboardOnly);
  });
  assert(boardPreferences({ toolbar: "keyboard" }).toolbarKeyboardOnly, "opened again");
});

Deno.test("held, Separate overlaps is not offered", () => {
  assert(commandIsShown("board.block.separate"));
  withHeld(() => {
    assertFalse(commandIsShown("board.block.separate"));
    assert(commandIsShown("board.block.tidy"), "Tidy stays");
  });
  assertEquals(commandIsShown("board.block.separate"), true);
});
