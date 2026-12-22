/**
 * @module
 * The keys the view commands added: 1 to 8 float an emoji, Shift+E opens the emoji picker and
 * the slash opens the cursor chat (#984, #985). Each is checked against the keys it sits beside
 * (the zoom keys on Shift or Alt with a digit, the eraser's E, the shortcuts sheet's ? on the
 * slash's own key) and against the places a key must never fire: an open editor, a drag, a
 * selected sticky that takes the typing, a setting that turns single keys off, a held key.
 */
import "./strokeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { FLOATING_EMOJI } from "@notorious/protocol";
import { chordLabel } from "@notorious/commands";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { keyBoard } from "./keyboardHelpers.ts";
// The presence plugin's keyed commands, as stand-ins (ADR-0373).
import "./presenceStandIns.ts";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8"];

Deno.test("view keys: the keys 1 to 8 float the picker's emoji in its order", () => {
  const board = keyBoard();
  for (const digit of DIGITS) {
    assertEquals(board.press(digit, { code: `Digit${digit}` }), "handled", digit);
  }
  assertEquals(board.log, FLOATING_EMOJI.map((emoji) => `float ${emoji}`));
  // The number pad's digits are the same keys.
  const pad = keyBoard();
  assertEquals(pad.press("3", { code: "Numpad3" }), "handled");
  assertEquals(pad.log, [`float ${FLOATING_EMOJI[2]}`]);
});

Deno.test("view keys: a digit with Shift or Alt keeps its zoom meaning, 9 and 0 float nothing", () => {
  const board = keyBoard({ selection: ["a", "b"] });
  assertEquals(board.press("!", { shiftKey: true, code: "Digit1" }), "handled");
  assertEquals(board.press("@", { shiftKey: true, code: "Digit2" }), "handled");
  assertEquals(board.press("1", { altKey: true, code: "Digit1" }), "handled");
  assertEquals(board.press("2", { altKey: true, code: "Digit2" }), "handled");
  assertEquals(board.log, ["fit all", "fit selection", "fit all", "fit selection"]);
  const none = keyBoard();
  // 9 is the rail's ninth place (fiveStars 02), which floats nothing; 0 is no key at all.
  none.press("9", { code: "Digit9" });
  assertEquals(none.press("0", { code: "Digit0" }), "ignored");
  assert(!none.log.some((line) => line.startsWith("float")), `${none.log}`);
});

Deno.test("view keys: Shift+E opens the picker and the plain E is still the eraser", () => {
  const board = keyBoard();
  assertEquals(board.press("E", { shiftKey: true, code: "KeyE" }), "handled");
  assertEquals(board.press("e", { code: "KeyE" }), "handled");
  assertEquals(board.log, ["emoji picker toggled", "tool erase eraser"]);
  // Ctrl+Shift+E stays the export.
  const exporting = keyBoard({ selection: ["a"] });
  assertEquals(exporting.press("E", { ctrlKey: true, shiftKey: true, code: "KeyE" }), "handled");
  assertEquals(exporting.log, ["export"]);
});

Deno.test("view keys: the slash chats, and Shift+/ stays the shortcuts sheet's ?", () => {
  const board = keyBoard();
  assertEquals(board.press("/", { code: "Slash" }), "handled");
  assertEquals(board.press("?", { shiftKey: true, code: "Slash" }), "handled");
  assertEquals(board.log, ["open chat", "shortcuts toggled"]);
  // The number pad's divide is the slash too.
  const pad = keyBoard();
  assertEquals(pad.press("/", { code: "NumpadDivide" }), "handled");
  assertEquals(pad.log, ["open chat"]);
});

Deno.test("view keys: none fires while an editor is open, a drag is under way, or a key is held", () => {
  const presses: [string, object][] = [
    ["1", { code: "Digit1" }],
    ["8", { code: "Digit8" }],
    ["E", { shiftKey: true, code: "KeyE" }],
    ["/", { code: "Slash" }],
  ];
  const editing = keyBoard({ editing: true });
  for (const [key, modifiers] of presses) {
    assertEquals(editing.press(key, modifiers), "ignored", key);
  }
  assertEquals(editing.log, [], "an editor's keys are its own");
  const dragging = keyBoard({ busy: true });
  for (const [key, modifiers] of presses) {
    assertEquals(dragging.press(key, modifiers), "ignored", key);
  }
  assertEquals(dragging.log, []);
  // A held key runs once and is swallowed, so a held digit never floods the emoji gap.
  const held = keyBoard();
  assertEquals(held.press("1", { code: "Digit1" }), "handled");
  assertEquals(held.press("1", { code: "Digit1", repeat: true }), "handled");
  assertEquals(held.press("/", { code: "Slash", repeat: true }), "handled");
  assertEquals(held.log, [`float ${FLOATING_EMOJI[0]}`]);
});

Deno.test("view keys: the Single-key shortcuts setting turns every one of them off", () => {
  const board = keyBoard();
  board.singleKeys = false;
  for (const digit of DIGITS) {
    assertEquals(board.press(digit, { code: `Digit${digit}` }), "ignored");
  }
  assertEquals(board.press("E", { shiftKey: true, code: "KeyE" }), "ignored");
  assertEquals(board.press("/", { code: "Slash" }), "ignored");
  assertEquals(board.log, []);
});

Deno.test("view keys: a selected sticky takes the typing, so its first key is text, not a command", () => {
  const board = keyBoard({ selection: ["s1"], typing: true });
  for (const [key, modifiers] of [["1", { code: "Digit1" }], ["/", { code: "Slash" }]] as const) {
    assertEquals(board.press(key, modifiers), "handled", key);
  }
  assertEquals(board.press("E", { shiftKey: true, code: "KeyE" }), "handled");
  assertEquals(board.log, ["type 1", "type /", "type E"]);
  // A block that does not take typing leaves the keys to the board.
  const shape = keyBoard({ selection: ["r1"] });
  assertEquals(shape.press("2", { code: "Digit2" }), "handled");
  assertEquals(shape.log, [`float ${FLOATING_EMOJI[1]}`]);
});

Deno.test("view keys: a modifier on the digit, slash or E is never the new key", () => {
  const board = keyBoard();
  for (const modifiers of [{ ctrlKey: true }, { metaKey: true }]) {
    for (const [key, code] of [["1", "Digit1"], ["/", "Slash"], ["e", "KeyE"]]) {
      board.press(key, { ...modifiers, code });
    }
  }
  assert(
    !board.log.some((line) => line.startsWith("float") || line === "open chat"),
    `${board.log}`,
  );
  // AltGr (Ctrl and Alt together) types a character and runs nothing.
  const altGraph = keyBoard();
  assertEquals(altGraph.press("1", { ctrlKey: true, altKey: true, code: "Digit1" }), "ignored");
  assertEquals(altGraph.log, []);
});

Deno.test("view keys: hostile keys, look-alike digits and prototype words run nothing", () => {
  const board = keyBoard();
  // Look-alike characters: full-width, Arabic-Indic and superscript digits are not the keys.
  for (const key of ["１", "١", "¹", "／", "∕", "Ｅ", ...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(board.press(key, {}), "ignored", JSON.stringify(key));
  }
  for (const key of [null, undefined, 1, {}, []]) board.press(key, {});
  assertEquals(board.log, []);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
  assert(!("1" in Object.prototype));
});

Deno.test("view keys: the map holds exactly ten keys for them, each on its own chord", () => {
  const labels = (command: string) =>
    APP_KEY_MAP.keysFor(command).map((bound) => chordLabel(bound.chord));
  assertEquals(labels("app.view.float_emoji"), DIGITS);
  assertEquals(labels("app.view.emoji_picker"), ["Shift E"]);
  assertEquals(labels("app.view.say"), ["/"]);
  for (const bound of APP_KEY_MAP.keysFor("app.view.float_emoji")) {
    assertEquals(bound.scopes.includes("editing"), false);
  }
  // No two keys in the map share a chord in a scope: the map would refuse to build.
  const seen = new Set<string>();
  for (const bound of APP_KEY_MAP.all()) {
    for (const scope of bound.scopes) {
      const id = `${scope} ${chordLabel(bound.chord)}`;
      assert(!seen.has(id), `${id} is bound twice`);
      seen.add(id);
    }
  }
});
