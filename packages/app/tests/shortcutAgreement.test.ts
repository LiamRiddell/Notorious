/**
 * @module
 * One binding table, one set of keys (design specification 4.20.3, B23, #1736): the reference
 * whiteboard's shortcuts sheet gives Redo one key where its Edit menu gives another. Here the
 * sheet, the command palette, the main menu, the board menu, the zoom menu and the rail's tooltips
 * all read the key map the board runs, so for every command with keys each of them shows keys the
 * sheet shows for it, in the same words, on both platforms. A command whose keys differ anywhere
 * fails here, naming the place.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { chordLabel, formatShortcut, type KeyPlatform } from "@notorious/commands";
import { paletteRows } from "../src/commandPalette.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { rowIdOf, type SheetRow, sheetRows } from "../src/keyboard/shortcutSheet.ts";
import { commandKey, mainMenuEntries } from "../src/mainMenu.ts";
import type { MenuEntry } from "../src/overlays.tsx";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { RAIL_SLOTS, TOOL_COMMAND } from "../src/toolSlots.ts";
import { boardMenuAction, boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { zoomEntries } from "../src/zoomMenu.tsx";
import "./presenceStandIns.ts";
import "./arrangingStandIns.ts";
import "./aiAgentStandIns.ts";

const PLATFORMS: readonly KeyPlatform[] = ["windows", "macos"];

/**
 * The key labels the sheet shows for a command, across all its rows.
 */
function sheetLabels(rows: readonly SheetRow[], command: string): Set<string> {
  return new Set(
    rows.filter((row) => row.id.startsWith(`${command}:`)).flatMap((row) =>
      row.keys.map((key) => key.label)
    ),
  );
}

/**
 * Every row of the sheet with every command's keys.
 */
function everyRow(platform: KeyPlatform): SheetRow[] {
  return sheetRows(APP_KEY_MAP, platform);
}

Deno.test("agreement: the sheet shows every key the key map binds, in each platform's words", () => {
  for (const platform of PLATFORMS) {
    const rows = everyRow(platform);
    for (const bound of APP_KEY_MAP.all()) {
      const label = APP_KEY_MAP.label(bound.command, bound.input, platform);
      assert(label !== undefined, `${bound.command} has a label`);
      const id = rowIdOf(bound.command, bound.input);
      const row = rows.find((each) => each.id === id);
      assert(
        row?.keys.some((key) => key.label === label),
        `${platform}: the sheet's row ${id} shows ${label}`,
      );
    }
  }
});

Deno.test("agreement: the palette shows, for every command, keys the sheet shows, first key first", () => {
  for (const platform of PLATFORMS) {
    const rows = everyRow(platform);
    const listed = paletteRows(PAGE_REGISTRY, () => true, platform);
    assert(listed.some((row) => row.keys.length > 0), "the palette lists commands with keys");
    for (const palette of listed) {
      const shown = sheetLabels(rows, palette.name);
      for (const label of palette.keys) {
        assert(
          shown.has(label),
          `${platform}: ${palette.name}: palette ${label}, sheet ${[...shown]}`,
        );
      }
      if (palette.keys.length > 0) {
        assertEquals(
          palette.keys[0],
          APP_KEY_MAP.label(palette.name, undefined, platform),
          `${platform}: ${palette.name}: the palette's first key is the key map's first`,
        );
      }
    }
  }
});

/**
 * Every leaf row of a menu with a key, its label, key and the commands it runs when pressed.
 */
function leaves(
  entries: readonly MenuEntry[],
  pressed: string[],
): { readonly label: string; readonly kbd: string; readonly commands: string[] }[] {
  const found: { label: string; kbd: string; commands: string[] }[] = [];
  for (const entry of entries) {
    if (entry.items !== undefined) found.push(...leaves(entry.items, pressed));
    if (entry.kbd === undefined || entry.run === undefined) continue;
    pressed.length = 0;
    entry.run();
    found.push({ label: entry.label, kbd: entry.kbd, commands: [...pressed] });
  }
  return found;
}

Deno.test("agreement: the main menu's keys are the sheet's for the command each row runs", () => {
  const rows = everyRow("windows");
  const pressed: string[] = [];
  const menu = mainMenuEntries(
    { vault: true, board: true, gridVisible: true, minimapVisible: true },
    {
      run: (command) => pressed.push(command),
      settings: () => {},
      navigate: (command) => pressed.push(command),
      manageVaults: () => {},
      preference: () => {},
      exit: () => {},
    },
  );
  const rowsWithKeys = leaves(menu, pressed);
  assert(rowsWithKeys.length > 10, "the main menu has rows with keys");
  let compared = 0;
  for (const row of rowsWithKeys) {
    const command = row.commands[0];
    // A row that runs no command (Settings, Exit) names a key the page itself reads.
    if (command === undefined) continue;
    const shown = sheetLabels(rows, command);
    if (shown.size === 0) continue;
    assert(shown.has(row.kbd), `${row.label}: menu ${row.kbd}, sheet ${[...shown]}`);
    assertEquals(row.kbd, commandKey(command), `${row.label}: the menu's first key`);
    compared += 1;
  }
  assert(compared > 8, `the menu's rows were compared with the sheet: ${compared}`);
});

/**
 * A board menu's view with nothing special.
 */
const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: true,
  canRedo: true,
  selected: 2,
  theme: "system",
};

/**
 * Every leaf of the board menu with a key.
 */
function boardLeaves(
  items: readonly NuiMenuItem[],
): { readonly value: string; readonly kbd: string }[] {
  return items.flatMap((item) =>
    typeof item === "string" ? [] : [
      ...(Array.isArray(item.items) ? boardLeaves(item.items) : []),
      ...(typeof item.kbd === "string" && typeof item.value === "string"
        ? [{ value: item.value, kbd: item.kbd }]
        : []),
    ]
  );
}

Deno.test("agreement: the board menu's keys are the sheet's for the command each row runs", () => {
  const rows = everyRow("windows");
  const found = boardLeaves(boardMenuItems(VIEW));
  assert(found.length > 8, "the board menu has rows with keys");
  let compared = 0;
  for (const row of found) {
    const action = boardMenuAction({ value: row.value }, VIEW);
    if (action === null || action.kind !== "page") continue;
    const { command, input } = action.call;
    const id = rowIdOf(command, input);
    const keys = rows.find((each) => each.id === id)?.keys.map((key) => key.label) ?? [];
    // A row whose input the key map has no key for shows the command's key beside its title.
    const shown = keys.length > 0 ? keys : [...sheetLabels(rows, command)];
    assert(shown.includes(row.kbd), `${row.value}: menu ${row.kbd}, sheet ${shown}`);
    compared += 1;
  }
  assert(compared > 8, `the menu's rows were compared with the sheet: ${compared}`);
});

Deno.test("agreement: the zoom menu's keys are the sheet's", () => {
  const rows = everyRow("windows");
  const pressed: string[] = [];
  const entries = zoomEntries((call) => pressed.push(call.command), {
    percent: 100,
    selected: true,
    startView: true,
  });
  const found = leaves(entries, pressed);
  assert(found.length >= 3, "the zoom menu has rows with keys");
  for (const row of found) {
    const command = row.commands[0];
    assert(command !== undefined, `${row.label} runs a command`);
    const shown = sheetLabels(rows, command);
    assert(shown.has(row.kbd), `${row.label}: menu ${row.kbd}, sheet ${[...shown]}`);
  }
});

Deno.test("agreement: the rail's tooltips write each tool's key as the sheet does", () => {
  for (const platform of PLATFORMS) {
    const rows = everyRow(platform);
    let checked = 0;
    for (const slot of RAIL_SLOTS) {
      for (const tool of slot.tools) {
        const face = slot.face(tool);
        if (face.key === undefined) continue;
        const written = formatShortcut(face.key, platform);
        const shown = rows.filter((row) => row.id.startsWith(`${TOOL_COMMAND}:`)).flatMap((row) =>
          row.keys.map((key) => key.label)
        );
        assert(shown.includes(written), `${platform}: ${face.label}: tooltip ${written}`);
        checked += 1;
      }
    }
    assert(checked > 5, "the rail's tools have keys");
  }
});

Deno.test("agreement: no two commands share a key in one place, so a key reads one way everywhere", () => {
  // The key map refuses a clash when it is built; this holds the table to it, scope by scope.
  const seen = new Map<string, string>();
  for (const bound of APP_KEY_MAP.all()) {
    for (const scope of bound.scopes) {
      const spot = `${scope} ${chordLabel(bound.chord)}`;
      const owner = `${bound.command} ${JSON.stringify(bound.input)}`;
      const other = seen.get(spot);
      assert(other === undefined || other === owner, `${spot}: ${other} and ${owner}`);
      seen.set(spot, owner);
    }
  }
});
