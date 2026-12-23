/**
 * @module
 * The keys that open and leave Settings (#468, #492): Ctrl+, opens Settings except from a text
 * field, an editor, a menu or a dialog, and Escape leaves it unless something on the page took
 * the press first, an input method was composing, or a layer has focus. The shortcut search
 * empties on Escape before Escape leaves.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  leavesSettings,
  listenForSettingsEscape,
  listenForSettingsKey,
  opensSettings,
  type SettingsPress,
} from "../src/keyboard/settingsKeys.ts";
import type { KeyFocus } from "../src/keyboard/shortcutDispatcher.ts";
import { clearsSearch } from "../src/settingsScreen.tsx";

const FOCUSES: readonly KeyFocus[] = ["layer", "toolbar", "control", "text", "board"];

/**
 * A press of `key` with no modifiers, nothing handled and no composition, unless given.
 */
const press = (key: string, parts: Partial<SettingsPress> = {}): SettingsPress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  defaultPrevented: false,
  isComposing: false,
  ...parts,
});

/**
 * Sends a keydown with `parts` to the window and answers whether its default was prevented.
 */
function sendKey(parts: Partial<SettingsPress>): boolean {
  const event = new Event("keydown", { cancelable: true });
  for (const [name, value] of Object.entries(parts)) {
    Object.defineProperty(event, name, { value });
  }
  dispatchEvent(event);
  return event.defaultPrevented;
}

Deno.test("opensSettings: Ctrl+, or Cmd+, from anywhere but a menu or dialog, a text field included", () => {
  const ctrl = press(",", { ctrlKey: true });
  const meta = press(",", { metaKey: true });
  const opened = FOCUSES.filter((focus) => opensSettings(ctrl, focus));
  assertEquals(opened, ["toolbar", "control", "text", "board"]);
  assertEquals(FOCUSES.filter((focus) => opensSettings(meta, focus)), opened);
});

Deno.test("opensSettings: a comma alone, with Alt, or another key opens nothing", () => {
  for (const focus of FOCUSES) {
    assertEquals(opensSettings(press(","), focus), false);
    assertEquals(opensSettings(press(",", { ctrlKey: true, altKey: true }), focus), false);
    assertEquals(opensSettings(press(".", { ctrlKey: true }), focus), false);
  }
});

Deno.test("opensSettings: look-alike commas, script text and prototype names open nothing", () => {
  const hostile = ["，", "‚", "،", ",,", "<script>", "", "x".repeat(10_000)];
  for (const key of [...hostile, ...PROTOTYPE_WORDS]) {
    assertEquals(opensSettings(press(key, { ctrlKey: true }), "board"), false, key);
  }
});

Deno.test("leavesSettings: a plain Escape from anywhere but a layer", () => {
  const escape = press("Escape");
  assertEquals(FOCUSES.filter((focus) => leavesSettings(escape, focus)), [
    "toolbar",
    "control",
    "text",
    "board",
  ]);
  assertEquals(leavesSettings(press("Esc"), "board"), true);
});

Deno.test("leavesSettings: an Escape already handled, composing or with a modifier stays", () => {
  for (const focus of FOCUSES) {
    assertEquals(leavesSettings(press("Escape", { defaultPrevented: true }), focus), false);
    assertEquals(leavesSettings(press("Escape", { isComposing: true }), focus), false);
    assertEquals(leavesSettings(press("Escape", { ctrlKey: true }), focus), false);
    assertEquals(leavesSettings(press("Escape", { metaKey: true }), focus), false);
    assertEquals(leavesSettings(press("Escape", { altKey: true }), focus), false);
  }
});

Deno.test("leavesSettings: other keys and hostile key names stay", () => {
  for (const key of ["Enter", "Backspace", "escape", "ESCAPE", "Escape ", ...PROTOTYPE_WORDS]) {
    assertEquals(leavesSettings(press(key), "board"), false, key);
  }
});

Deno.test("listenForSettingsKey: Ctrl+, opens once, and nothing after it stops", () => {
  let opened = 0;
  const stop = listenForSettingsKey(() => opened++);
  try {
    assertEquals(sendKey({ key: ",", ctrlKey: true }), true);
    assertEquals(sendKey({ key: "," }), false);
    assertEquals(sendKey({ key: "Escape" }), false);
    assertEquals(opened, 1);
  } finally {
    stop();
  }
  assertEquals(sendKey({ key: ",", ctrlKey: true }), false);
  assertEquals(opened, 1);
});

Deno.test("listenForSettingsEscape: Escape goes back unless another listener took it", () => {
  let back = 0;
  const stop = listenForSettingsEscape(() => back++);
  try {
    assertEquals(sendKey({ key: "Escape" }), true);
    assertEquals(sendKey({ key: "Escape", isComposing: true }), false);
    assertEquals(sendKey({ key: "Enter" }), false);
    assertEquals(back, 1);
  } finally {
    stop();
  }
  sendKey({ key: "Escape" });
  assertEquals(back, 1);

  // A menu or dialog that handled the Escape prevents its default before the window hears it.
  const taken = (event: Event) => event.preventDefault();
  addEventListener("keydown", taken);
  const stopAgain = listenForSettingsEscape(() => back++);
  try {
    sendKey({ key: "Escape" });
    assertEquals(back, 1);
  } finally {
    stopAgain();
    removeEventListener("keydown", taken);
  }
});

Deno.test("clearsSearch: Escape empties a search that holds something, outside composition", () => {
  assertEquals(clearsSearch("Escape", "zoom", false), true);
  assertEquals(clearsSearch("Escape", " ", false), true);
  assertEquals(clearsSearch("Escape", "", false), false);
  assertEquals(clearsSearch("Escape", "zoom", true), false);
  for (const key of ["Enter", "Esc ", "__proto__", "<script>"]) {
    assertEquals(clearsSearch(key, "zoom", false), false, key);
  }
});
