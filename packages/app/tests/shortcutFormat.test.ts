/**
 * @module
 * One shortcut format (design specification 4.5.6, #1699): every binding is shown as key caps in
 * the fixed order Ctrl, Alt, Shift, then its key, each cap capitalized as the key is printed, and
 * every key cap a menu row writes by hand is one a registered binding shows, so a menu, the
 * palette, the shortcuts sheet and a tooltip cannot disagree about a command's keys.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  chordLabel,
  formatShortcut,
  KeyBindingError,
  parseChord,
  spokenShortcut,
} from "@notorious/commands";
import { PROTOTYPE_WORDS } from "#test-kit";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";

const MODIFIERS = ["Ctrl", "Alt", "Shift"] as const;

/**
 * The key caps of every registered binding, on Windows.
 */
function everyLabel(): string[] {
  return APP_KEY_MAP.all().map((bound) => chordLabel(bound.chord));
}

Deno.test("shortcut format: every binding shows Ctrl, Alt, Shift, then its key, once each", () => {
  const labels = everyLabel();
  assert(labels.length > 50, "the app binds its keys");
  for (const label of labels) {
    const caps = label.split(" ");
    const key = caps.at(-1) ?? "";
    const modifiers = caps.slice(0, -1);
    // Each modifier's place in the fixed order; a cap that is no modifier has none.
    const order = modifiers.map((cap) => MODIFIERS.findIndex((modifier) => modifier === cap));
    assert(order.every((index) => index >= 0), `${label}: only Ctrl, Alt and Shift before the key`);
    assertEquals(
      order,
      [...order].sort((first, second) => first - second),
      `${label}: in the fixed order`,
    );
    assertEquals(new Set(modifiers).size, modifiers.length, `${label}: each modifier once`);
    assert(/^[^a-z]/.test(key), `${label}: the key is capitalized as it is printed`);
    assert(
      !label.includes("+ ") && !label.includes(" +") || key === "+",
      `${label}: no plus signs`,
    );
  }
});

Deno.test("shortcut format: the one formatter reads a key string, and says it in full for a screen reader", () => {
  assertEquals(formatShortcut("Ctrl+Shift+Z"), "Ctrl Shift Z");
  assertEquals(formatShortcut("Shift+Ctrl+Z"), "Ctrl Shift Z", "the order is fixed, not typed");
  assertEquals(formatShortcut("Ctrl+Shift+Z", "macos"), "⌘ ⇧ Z");
  assertEquals(formatShortcut("Escape"), "Esc");
  assertEquals(spokenShortcut(parseChord("Ctrl+Shift+Z")), "Control Shift Z");
  assertEquals(spokenShortcut(parseChord("PageUp")), "Page Up");
  assertEquals(spokenShortcut(parseChord("Escape")), "Escape");
  assertEquals(spokenShortcut(parseChord("Alt+ArrowLeft")), "Alt Left Arrow");
});

Deno.test("shortcut format: hostile key strings are refused, never formatted", () => {
  const hostile = [
    "",
    "Ctrl+Ctrl+Z",
    "Ctrl+Shift",
    "Ctrl+Unheard",
    "<script>alert(1)</script>",
    "Ctrl+Z".repeat(1000),
    ...PROTOTYPE_WORDS.map((word) => `Ctrl+${word}`),
  ];
  for (const keys of hostile) {
    assertThrows(() => formatShortcut(keys), KeyBindingError, undefined, keys.slice(0, 30));
  }
});

/**
 * Key caps a menu row writes by hand, which no binding shows: the keys the board's own handlers
 * read directly rather than through a binding. Each is listed with its reason.
 */
const HAND_WRITTEN: ReadonlyMap<string, string> = new Map([
  ["Enter", "opens the focused block, read by the board's own keys"],
  ["F1", "the Help key, read by the page"],
  ["F", "frames the selection, the frame tool's own letter (the rail's tool keys)"],
  ["Shift H", "flips the selection across, read by the flip keys (flipKeys.ts)"],
  ["Shift V", "flips the selection down, read by the flip keys (flipKeys.ts)"],
  ["Ctrl G", "groups, a key the webview hands the page (webviewKeys.ts)"],
  ["Ctrl Shift G", "ungroups, a key the webview hands the page (webviewKeys.ts)"],
  ["Ctrl Shift C", "copies as a picture, a key the webview hands the page (webviewKeys.ts)"],
  ["Ctrl ,", "opens Settings, read by the page (settingsKeys.ts)"],
  ["S", "stars the board the keyboard is on, read by Home (entryContextMenu.ts)"],
  [
    "Ctrl+Enter",
    "opens the board the keyboard is on in a new window, read by Home (entryContextMenu.ts, #3035)",
  ],
]);

/**
 * Every key cap written as `kbd: "..."` in the app's menu sources.
 */
async function writtenCaps(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const folder = new URL("../src/", import.meta.url);
  const visit = async (directory: URL): Promise<void> => {
    for await (const entry of Deno.readDir(directory)) {
      if (entry.isDirectory) await visit(new URL(`${entry.name}/`, directory));
      else if (/\.tsx?$/.test(entry.name)) {
        const text = await Deno.readTextFile(new URL(entry.name, directory));
        for (const match of text.matchAll(/\bkbd: "([^"]+)"/g)) {
          const caps = match[1] ?? "";
          if (!found.has(caps)) found.set(caps, entry.name);
        }
      }
    }
  };
  await visit(folder);
  return found;
}

Deno.test("shortcut format: every key cap a menu row writes is one a binding shows", async () => {
  const shown = new Set(everyLabel());
  const strays: string[] = [];
  for (const [caps, file] of await writtenCaps()) {
    if (!shown.has(caps) && !HAND_WRITTEN.has(caps)) strays.push(`${caps} (${file})`);
  }
  assertEquals(strays, []);
});
