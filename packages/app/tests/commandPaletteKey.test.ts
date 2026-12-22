/**
 * @module
 * Ctrl+/ opens the command palette (#493; parity pass 8 gave Ctrl+K to links, as in the reference
 * whiteboard). These tests hold the whole path: the registry binds the key on the board, the
 * dispatcher runs it, the window listener opens it where the board's keys do not reach (Home,
 * Settings, a focused control) and never from a text field or a dialog, and the title bar's Search
 * button asks for the same thing. Ctrl+K links: the selected text in an edit, the selected blocks
 * on the board.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import {
  listenForPaletteKey,
  opensPalette,
  type PalettePress,
} from "../src/keyboard/paletteKeys.ts";
import type { KeyFocus } from "../src/keyboard/shortcutDispatcher.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { titleBarRequest } from "../src/titleBar.tsx";
import { keyBoard } from "./keyboardHelpers.ts";

const FOCUSES: readonly KeyFocus[] = ["layer", "toolbar", "control", "text", "board"];

/**
 * A press of `key` with no modifiers, nothing handled and no composition, unless given.
 */
const press = (key: string, parts: Partial<PalettePress> = {}): PalettePress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  defaultPrevented: false,
  isComposing: false,
  ...parts,
});

/**
 * Sends a keydown with `parts` to the window and answers whether its default was prevented.
 */
function sendKey(parts: Partial<PalettePress>): boolean {
  const event = new Event("keydown", { cancelable: true });
  for (const [name, value] of Object.entries(parts)) {
    Object.defineProperty(event, name, { value });
  }
  dispatchEvent(event);
  return event.defaultPrevented;
}

Deno.test("Ctrl+/: the registry binds it to the palette on the board, and nowhere while editing", () => {
  const bound = APP_KEY_MAP.all().filter((each) => each.command === "app.command_bar.open");
  assertEquals(bound.length, 1, "one binding");
  assertEquals(bound[0]?.scopes, ["selection", "canvas"]);
  assertEquals(bound[0]?.chord.key, "/");
  assertEquals(bound[0]?.chord.primary, true);
});

Deno.test("Ctrl+/: on the board the dispatcher runs it, with and without a selection", () => {
  for (const selection of [[], ["n1"], ["n1", "n2"]]) {
    const board = keyBoard({ selection });
    assertEquals(board.press("/", { ctrlKey: true }), "handled");
    assertEquals(board.log, ["command bar"]);
  }
  const mac = keyBoard({ selection: [] }, "macos");
  assertEquals(mac.press("/", { metaKey: true }), "handled");
  assertEquals(mac.press("/", { ctrlKey: true }), "ignored");
  assertEquals(mac.log, ["command bar"]);
});

Deno.test("Ctrl+K: links, as in the reference whiteboard: the selected text in an edit, the selected blocks on the board", () => {
  const editing = keyBoard({ selection: ["n1"], editing: true });
  assertEquals(editing.press("k", { ctrlKey: true }), "handled");
  assertEquals(editing.log, ["link"]);
  const selected = keyBoard({ selection: ["n1"] });
  assertEquals(selected.press("k", { ctrlKey: true }), "handled");
  assertEquals(selected.log, ["edit link"]);
  // With nothing selected there is nothing to link, and the palette stays shut.
  const empty = keyBoard({ selection: [] });
  empty.press("k", { ctrlKey: true });
  assertEquals(empty.log.includes("command bar"), false);
});

Deno.test("Ctrl+/: Alt and a bare slash are not the palette's", () => {
  const board = keyBoard({ selection: [] });
  board.press("/", { ctrlKey: true, altKey: true });
  assertEquals(board.log.includes("command bar"), false);
  board.press("/");
  assertEquals(board.log.includes("command bar"), false);
});

Deno.test("opensPalette: Ctrl+/ or Cmd+/ outside text fields, editors and layers, not yet handled", () => {
  const ctrl = press("/", { ctrlKey: true });
  const opened = FOCUSES.filter((focus) => opensPalette(ctrl, focus));
  assertEquals(opened, ["toolbar", "control", "board"]);
  assertEquals(
    FOCUSES.filter((focus) => opensPalette(press("/", { metaKey: true }), focus)),
    opened,
  );
  for (const focus of FOCUSES) {
    assertEquals(opensPalette({ ...ctrl, defaultPrevented: true }, focus), false);
    assertEquals(opensPalette({ ...ctrl, isComposing: true }, focus), false);
  }
});

Deno.test("opensPalette: other keys and modifier mixes open nothing, whatever the key is", () => {
  for (const focus of FOCUSES) {
    assertEquals(opensPalette(press("/"), focus), false);
    assertEquals(opensPalette(press("k", { ctrlKey: true }), focus), false, "Ctrl+K links");
    assertEquals(opensPalette(press("/", { ctrlKey: true, altKey: true }), focus), false);
    for (const word of ["", ...PROTOTYPE_WORDS]) {
      assertEquals(opensPalette(press(word, { ctrlKey: true }), focus), false, word);
    }
  }
});

Deno.test("listenForPaletteKey: Ctrl+/ opens once and keeps the webview's own use of it; stopping stops it", () => {
  let opened = 0;
  const stop = listenForPaletteKey(() => opened++);
  try {
    assertEquals(sendKey({ key: "/", ctrlKey: true }), true);
    assertEquals(sendKey({ key: "/" }), false);
    assertEquals(sendKey({ key: "Escape" }), false);
    assertEquals(opened, 1);
  } finally {
    stop();
  }
  assertEquals(sendKey({ key: "/", ctrlKey: true }), false);
  assertEquals(opened, 1);
});

Deno.test("listenForPaletteKey: a press the board's dispatcher already took is not run twice", () => {
  let opened = 0;
  const taken = (event: Event) => event.preventDefault();
  addEventListener("keydown", taken);
  const stop = listenForPaletteKey(() => opened++);
  try {
    sendKey({ key: "/", ctrlKey: true });
    assertEquals(opened, 0);
  } finally {
    stop();
    removeEventListener("keydown", taken);
  }
});

Deno.test("Ctrl+/: from Home the window listener opens the palette in the app's store", () => {
  useAppStore.getState().setCommandBar(false);
  const stop = listenForPaletteKey(() => useAppStore.getState().setCommandBar(true));
  try {
    assertEquals(useAppStore.getState().commandBar, false);
    sendKey({ key: "/", ctrlKey: true });
    assertEquals(useAppStore.getState().commandBar, true);
    // Pressing it again keeps it open rather than toggling it off under the person's hands.
    sendKey({ key: "/", ctrlKey: true });
    assertEquals(useAppStore.getState().commandBar, true);
  } finally {
    stop();
    useAppStore.getState().setCommandBar(false);
  }
});

Deno.test("the title bar's Search button asks for the palette, and nothing else is mistaken for it", () => {
  assertEquals(titleBarRequest("search", {}), { kind: "search" });
  assertEquals(titleBarRequest("search", undefined), { kind: "search" });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(titleBarRequest(word, {}), null, word);
  }
});

Deno.test("Ctrl+/: on a layout where / is a shifted key (German Shift+7, French Shift+:) it opens the palette (ADR-0445)", () => {
  // The window listener reads the character the press makes, Shift allowed.
  const german = press("/", { ctrlKey: true, shiftKey: true });
  assertEquals(opensPalette(german, "board"), true);
  assertEquals(
    opensPalette({ ...german, altKey: true }, "board"),
    false,
    "AltGr-like mixes stay out",
  );
  assertEquals(
    opensPalette(press("7", { ctrlKey: true, shiftKey: true }), "board"),
    false,
    "the digit itself is not /",
  );
  // The board's dispatcher matches the same press by its character, with Shift dropped.
  for (const code of ["Digit7", "Period", "Slash"]) {
    const board = keyBoard({ selection: [] });
    assertEquals(board.press("/", { ctrlKey: true, shiftKey: true, code }), "handled", code);
    assertEquals(board.log, ["command bar"], code);
  }
});
