/**
 * @module
 * Tests for the keyboard shortcuts sheet's table (../src/keyboard/shortcutSheet.ts, #185) and the
 * shortcuts kept as used (../src/keyboard/usedShortcuts.ts): every key the board runs is on one
 * row with a title and a category, search finds rows by title, keys or command, symbol keys
 * follow the keyboard's layout, and what is read back from storage is checked.
 */
import "#sticky-page";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { chordLabel } from "@notorious/commands";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { KeyMap } from "../src/keyboard/keyMap.ts";
import {
  categoryOf,
  escapeStep,
  MOST_REBOUND_KEYS,
  onLayout,
  rowIdOf,
  searchRows,
  sheetRows,
  sheetTabs,
  SHORTCUT_CATEGORIES,
} from "../src/keyboard/shortcutSheet.ts";
import {
  markUsed,
  readUsed,
  USED_SHORTCUTS_KEY,
  type UsedShortcutsStorage,
} from "../src/keyboard/usedShortcuts.ts";
import "./tableStandIn.ts";
import { declarationOf } from "@notorious/plugins";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { PAGE_PLUGINS, toolOwner } from "../src/pagePlugins.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
// The presence plugin's keyed commands, as stand-ins (ADR-0373).
import "./presenceStandIns.ts";
// The arranging plugin's keyed commands, as stand-ins (ADR-0376).
import "./arrangingStandIns.ts";

/**
 * A storage that keeps what it is given, or refuses every write.
 */
function memoryStorage(refuse = false): UsedShortcutsStorage & { kept: Map<string, string> } {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      if (refuse) throw new DOMException("full", "QuotaExceededError");
      kept.set(key, value);
    },
  };
}

Deno.test("shortcut sheet: every command with keys has a title and a category", () => {
  const commands = new Set(APP_KEY_MAP.all().map((bound) => bound.command));
  for (const command of commands) {
    assert(categoryOf(command) !== undefined, `${command} has no category on the sheet`);
    assert(PAGE_REGISTRY.get(command)?.title !== undefined, `${command} has no title`);
  }
});

Deno.test("shortcut sheet: every key the board runs is on exactly one row", () => {
  const rows = sheetRows(APP_KEY_MAP, "windows");
  for (const bound of APP_KEY_MAP.all()) {
    const id = rowIdOf(bound.command, bound.input);
    assert(id !== undefined, `${bound.command} ${JSON.stringify(bound.input)}`);
    const holding = rows.filter((row) =>
      row.id === id && row.keys.some((key) => key.label === chordLabel(bound.chord))
    );
    assertEquals(holding.length, 1, `${chordLabel(bound.chord)} for ${bound.command}`);
  }
  // Every row's id is its own.
  assertEquals(new Set(rows.map((row) => row.id)).size, rows.length);
});

Deno.test("shortcut sheet: rows say what a key does, where, and which keys are single", () => {
  const rows = sheetRows();
  const row = (title: string) => rows.find((each) => each.title === title);
  assertEquals(row("Send backward")?.keys.map((key) => key.label), ["Shift PgDn", "Ctrl ["]);
  assertEquals(row("Send backward")?.category, "Arrange");
  assertEquals(row("Show or hide the grid")?.keys, [{ label: "G", single: true }]);
  assertEquals(row("Undo")?.contexts, ["board", "selection"]);
  assertEquals(row("Sticky note")?.category, "Tools");
  assertEquals(row("Show or hide keyboard shortcuts")?.keys.map((key) => key.single), [
    false,
    true,
  ]);
  // The gestures no command binds are listed under Navigation.
  for (const gesture of ["Space Drag", "Right Drag", "Ctrl Wheel", "Alt Drag"]) {
    assert(rows.some((each) => each.gesture === true && each.keys[0]?.label === gesture), gesture);
  }
  // macOS words come from the platform.
  const mac = sheetRows(APP_KEY_MAP, "macos");
  assert(mac.find((each) => each.title === "Undo")?.keys[0]?.label.includes("⌘"));
  assertEquals(sheetTabs(rows)[0], "Tools");
  assert(sheetTabs(rows).every((tab) => SHORTCUT_CATEGORIES.includes(tab)));
});

Deno.test("shortcut sheet: the view keys are listed, each of the keys 1 to 8 with its emoji (#984, #985)", () => {
  const rows = sheetRows();
  const row = (title: string) => rows.find((each) => each.title === title);
  assertEquals(row("Chat at the cursor")?.keys, [{ label: "/", single: true }]);
  assertEquals(row("Emoji picker")?.keys, [{ label: "Shift E", single: true }]);
  assertEquals(row("Emoji picker")?.contexts, ["board", "selection"]);
  const floats = rows.filter((each) => each.id.startsWith("app.view.float_emoji:"));
  assertEquals(floats.length, 8, "one row for each emoji, never one row of eight bare digits");
  assertEquals(floats.map((each) => each.keys.map((key) => key.label)), [
    ["1"],
    ["2"],
    ["3"],
    ["4"],
    ["5"],
    ["6"],
    ["7"],
    ["8"],
  ]);
  assertEquals(row("Float a thumbs up")?.category, "View");
  assertEquals(new Set(floats.map((each) => each.title)).size, 8, "no two rows share a title");
  // Search finds the emoji's key by its name, and the digit by its label.
  assertEquals(searchRows(rows, "fire").map((each) => each.keys[0]?.label), ["7"]);
  assertEquals(searchRows(rows, "emoji").length >= 9, true);
});

Deno.test("shortcut sheet: a float key whose emoji is not in the set, or a prototype name, falls back to the command title", () => {
  for (const emoji of ["", "dragon", "__proto__", "constructor", "toString", 1, null, {}]) {
    const map = new KeyMap([{
      command: "app.view.float_emoji",
      binding: { keys: "9", when: "board", input: { emoji } },
    }]);
    const titles = sheetRows(map).filter((each) => each.id.includes("float_emoji"))
      .map((each) => each.title);
    assertEquals(titles, ["Float an emoji"], JSON.stringify(emoji));
  }
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("shortcut sheet: search by title, keys or command, across the tabs", () => {
  const rows = sheetRows();
  const titles = (query: string) => searchRows(rows, query).map((row) => row.title);
  assertEquals(titles("lock"), ["Lock or unlock", "Lock the tool"]);
  assertEquals(searchRows(rows, "lock")[0]?.keys[0]?.label, "Ctrl Shift L");
  assertEquals(searchRows(rows, "lock")[1]?.keys[0]?.label, "Q");
  assertEquals(titles("fit"), ["Zoom to fit", "Zoom to selection"]);
  assert(titles("ctrl z").includes("Undo"));
  assertEquals(titles("   ").length, rows.length, "an empty search keeps every row");
  // Script-shaped text and hostile words match nothing, and never throw.
  for (const query of ["<img onerror=alert(1)>", "zzzz", ...PROTOTYPE_WORDS]) {
    assertEquals(titles(query), [], query);
  }
  // A search that is not text is no search.
  for (const value of VALUE_EDGES.filter((each) => typeof each !== "string")) {
    assertEquals(Reflect.apply(searchRows, undefined, [rows, value]).length, rows.length);
  }
  for (const query of TEXT_EDGES) searchRows(rows, query);
});

Deno.test("shortcut sheet: symbol keys follow the keyboard's layout", () => {
  const azerty = new Map([["BracketLeft", "^"], ["BracketRight", "$"], ["KeyA", "q"]]);
  assertEquals(onLayout("Ctrl [", azerty), "Ctrl ^");
  assertEquals(onLayout("Ctrl Shift ]", azerty), "Ctrl Shift $");
  // Letters, named keys and a key the layout does not hold stay as they are.
  assertEquals(onLayout("Ctrl A", azerty), "Ctrl A");
  assertEquals(onLayout("PgDn", azerty), "PgDn");
  assertEquals(onLayout("Ctrl /", azerty), "Ctrl /");
  assertEquals(onLayout("Ctrl [", null), "Ctrl [", "no layout: the US label");
  // A layout that gives no single visible character leaves the label alone.
  for (const typed of ["", " ", "ab", "​​"]) {
    assertEquals(onLayout("Ctrl [", new Map([["BracketLeft", typed]])), "Ctrl [");
  }
});

Deno.test("used shortcuts: kept and read back, anything unreadable read as none", () => {
  const storage = memoryStorage();
  let used = readUsed(storage);
  assertEquals(used.size, 0);
  used = markUsed(used, "board.history.undo:Undo", storage);
  used = markUsed(used, "board.history.undo:Undo", storage);
  assertEquals([...readUsed(storage)], ["board.history.undo:Undo"]);
  for (const raw of ["{", "null", "[1,2]", '{"__proto__":[]}', JSON.stringify(["x".repeat(201)])]) {
    storage.kept.set(USED_SHORTCUTS_KEY, raw);
    assertEquals(readUsed(storage).size, 0, raw);
  }
  assertEquals(readUsed(null).size, 0, "no storage");
  // A full or refusing storage keeps them for this session only, never throwing.
  const full = memoryStorage(true);
  assertEquals([...markUsed(new Set(), "app.view.fit:Zoom to fit", full)], [
    "app.view.fit:Zoom to fit",
  ]);
  assertEquals(full.kept.size, 0);
  // An oversized id is not kept.
  assertEquals(markUsed(new Set(), "x".repeat(201), storage).size, 0);
});

Deno.test("hostile: used shortcuts throw on a storage fault that is not a refusal", () => {
  const faulty: UsedShortcutsStorage = {
    getItem: () => {
      throw new TypeError("a fault of the page");
    },
    setItem: () => {
      throw new TypeError("a fault of the page");
    },
  };
  assertThrows(() => readUsed(faulty), TypeError, "a fault of the page");
  assertThrows(() => markUsed(new Set(), "app.view.zoom_in", faulty), TypeError);
  const blocked: UsedShortcutsStorage = {
    getItem: () => {
      throw new DOMException("blocked", "SecurityError");
    },
    setItem: () => {},
  };
  assertEquals(readUsed(blocked), new Set());
});

Deno.test("shortcut sheet: Go back and Open link are listed with their keys, and the link clicks as gestures", () => {
  const rows = sheetRows();
  const back = rows.find((row) => row.id === "app.board.back:Go back");
  assertEquals(back?.category, "Navigation");
  assertEquals(back?.keys.map((key) => key.label), ["Alt Up", "Alt Backspace"]);
  const follow = rows.find((row) => row.id === "app.link.follow:Open link");
  assertEquals(follow?.keys.map((key) => key.label), ["Ctrl Shift Enter"]);
  const clicks = rows.filter((row) =>
    row.gesture === true && row.title.startsWith("Follow a link")
  );
  assertEquals(clicks.map((row) => row.keys[0]?.label), ["Click", "Ctrl Click"]);
});

const UNDO_ID = "board.history.undo:Undo";

Deno.test("shortcut sheet: a row the person rebound shows their keys and is marked changed (4.20.3)", () => {
  const plain = sheetRows();
  const rebound = sheetRows(APP_KEY_MAP, "windows", undefined, {
    rebound: new Map([[UNDO_ID, ["Ctrl+Shift+K"]]]),
  });
  const undo = rebound.find((row) => row.id === UNDO_ID);
  assertEquals(undo?.keys, [{ label: "Ctrl Shift K", single: false }]);
  assertEquals(undo?.changed, true);
  // Every other row is as it was, with no mark.
  assertEquals(
    rebound.filter((row) => row.id !== UNDO_ID),
    plain.filter((row) => row.id !== UNDO_ID),
  );
  assertEquals(plain.find((row) => row.id === UNDO_ID)?.changed, undefined);
  // A single key is still single, so the setting that turns single keys off reaches it.
  const single = sheetRows(APP_KEY_MAP, "windows", undefined, {
    rebound: new Map([[UNDO_ID, ["K"]]]),
  }).find((row) => row.id === UNDO_ID);
  assertEquals(single?.keys, [{ label: "K", single: true }]);
  // In macOS words, and searchable by the new key.
  const mac = sheetRows(APP_KEY_MAP, "macos", undefined, {
    rebound: new Map([[UNDO_ID, ["Ctrl+Shift+K"]]]),
  });
  assert(mac.find((row) => row.id === UNDO_ID)?.keys[0]?.label.includes("⌘"));
  assert(searchRows(rebound, "ctrl shift k").some((row) => row.id === UNDO_ID));
  assert(!searchRows(plain, "ctrl shift k").some((row) => row.id === UNDO_ID));
});

Deno.test("shortcut sheet: keys that match the table, or do not read, change nothing", () => {
  const plain = sheetRows();
  const original = plain.find((row) => row.id === UNDO_ID)?.keys.map((key) => key.label) ?? [];
  assert(original.length > 0);
  const chords = (keys: readonly string[]) =>
    sheetRows(APP_KEY_MAP, "windows", undefined, { rebound: new Map([[UNDO_ID, keys]]) });
  // The same keys as the default are not a change.
  assertEquals(chords(original.map((label) => label.replaceAll(" ", "+"))), plain);
  // Chords that do not read leave the row alone.
  const hostile: readonly (readonly string[])[] = [
    [],
    [""],
    ["Ctrl+Ctrl+Z"],
    // Ctrl with Alt is what AltGr sends, so no key may be bound to it.
    ["Ctrl+Alt+K"],
    ["Ctrl+Shift"],
    ["<script>alert(1)</script>"],
    ["x".repeat(10_000)],
    ...PROTOTYPE_WORDS.map((word) => [`Ctrl+${word}`]),
  ];
  for (const keys of hostile) assertEquals(chords(keys), plain, JSON.stringify(keys).slice(0, 40));
  // One that reads among them still counts, once.
  const mixed = chords(["nonsense", "Ctrl+Shift+K", "Ctrl+Shift+K"]).find((row) =>
    row.id === UNDO_ID
  );
  assertEquals(mixed?.keys.map((key) => key.label), ["Ctrl Shift K"]);
  // Too many keys keep only as many as a row holds.
  const many = chords(["Ctrl+1", "Ctrl+2", "Ctrl+3", "Ctrl+4", "Ctrl+5", "Ctrl+6"]);
  assertEquals(many.find((row) => row.id === UNDO_ID)?.keys.length, MOST_REBOUND_KEYS);
});

Deno.test("shortcut sheet: a rebound id no row has, a prototype name or a gesture is left out", () => {
  const plain = sheetRows();
  const gesture = plain.find((row) => row.gesture === true)?.id ?? "";
  assert(gesture !== "");
  for (const id of ["nothing:Here", gesture, ...PROTOTYPE_WORDS]) {
    const rows = sheetRows(APP_KEY_MAP, "windows", undefined, {
      rebound: new Map([[id, ["Ctrl+Shift+K"]]]),
    });
    assertEquals(rows, plain, id);
  }
});

Deno.test("shortcut sheet: a binding a plugin that is off owns is absent", () => {
  const grid = { command: "app.view.grid", binding: { keys: "G", when: "board" as const } };
  const fit = { command: "app.view.fit", binding: { keys: "Shift+1", when: "board" as const } };
  assertEquals(sheetRows(new KeyMap([grid, fit])).filter((row) => row.gesture !== true).length, 2);
  const without = sheetRows(new KeyMap([fit])).filter((row) => row.gesture !== true);
  assertEquals(without.map((row) => row.id), ["app.view.fit:Zoom to fit"]);
});

Deno.test("shortcut sheet: Escape clears a search that holds words, then closes, and leaves composition alone", () => {
  assertEquals(escapeStep("Escape", "fit", false), "clear");
  assertEquals(escapeStep("Escape", "", false), "close");
  assertEquals(escapeStep("Esc", "x", false), "clear");
  // An input method's composition owns Escape.
  assertEquals(escapeStep("Escape", "fit", true), "none");
  assertEquals(escapeStep("Escape", "", true), "none");
  // Other keys, and keys that only look like it, are not Escape.
  for (const key of ["Enter", "a", "", "escape", "Escape ", ...PROTOTYPE_WORDS]) {
    assertEquals(escapeStep(key, "fit", false), "none", key);
  }
  // Two presses empty the search and then close, as the person presses them.
  let query = "undo";
  const steps: string[] = [];
  for (let press = 0; press < 2; press += 1) {
    const step = escapeStep("Escape", query, false);
    steps.push(step);
    if (step === "clear") query = "";
  }
  assertEquals(steps, ["clear", "close"]);
});

// The Mermaid tool's owner is known only once its kind is declared, as the app does when it loads
// the plugin; the stand-in is a note's rules under the kind's name.
if (declarationOf("diagrams") === undefined) {
  assertEquals(
    joinModelParts([{
      plugin: "diagrams",
      release: "0.15.0",
      version: 1,
      blockKinds: ["mermaid"],
      commands: { names: [], prefixes: [] },
      kinds: [defineBlock({ ...BLOCK_DEFINITIONS.note, kind: "mermaid" })],
      migrations: [],
    }]),
    [],
  );
}

Deno.test("shortcut sheet: Table (Y) and Mermaid (Shift+M) are listed only while their plugins are on (#4001)", () => {
  const map = new KeyMap([
    { command: "app.tool.set", binding: { keys: "Y", when: "board", input: { tool: "table" } } },
    {
      command: "app.tool.set",
      binding: { keys: "Shift+M", when: "board", input: { tool: "mermaid" } },
    },
  ]);
  const listed = () =>
    sheetRows(map).filter((row) => row.gesture !== true).flatMap((row) =>
      row.keys.map((key) => key.label)
    );
  const owners = ["table", "mermaid"].flatMap((tool) => toolOwner(tool) ?? []);
  assertEquals(owners.length, 2, "both tools belong to a plugin");
  assertEquals(listed().sort(), ["Shift M", "Y"], "with their plugins on");
  try {
    for (const owner of owners) PAGE_PLUGINS.set(owner, false);
    assertEquals(listed(), [], "with their plugins off no row names a key that does nothing");
  } finally {
    for (const owner of owners) PAGE_PLUGINS.set(owner, true);
  }
});
