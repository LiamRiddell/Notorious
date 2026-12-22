/**
 * Keys on any keyboard layout (#156): letters match the Latin letter typed, or the physical key
 * for another script; digits match the physical key; symbols match as typed, then by key; AltGr
 * and an IME composition match nothing. Tested with the presses US, UK, German, French, Russian,
 * Polish and Dvorak keyboards send, and with hostile ones.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { altGraphHeld, pressChords, printable, readPress } from "../src/keyboard/keyPress.ts";
import { keyBoard, keyPress } from "./keyboardHelpers.ts";
// The presence plugin's keyed commands, as stand-ins (ADR-0373).
import "./presenceStandIns.ts";

Deno.test("layouts: a Latin letter matches as typed, another script's by its physical key", () => {
  // Russian: the V key types "м"; Greek, Hebrew and Arabic likewise.
  assertEquals(pressChords(keyPress("м", { code: "KeyV" })), ["V"]);
  assertEquals(pressChords(keyPress("ω", { code: "KeyV" })), ["V"]);
  assertEquals(pressChords(keyPress("ה", { code: "KeyV" })), ["V"]);
  // Dvorak types "v" on the physical B key: the letter wins.
  assertEquals(pressChords(keyPress("v", { code: "KeyB" })), ["V"]);
  // AZERTY's A sits where QWERTY's Q is; QWERTZ's Z where QWERTY's Y is.
  assertEquals(pressChords(keyPress("a", { code: "KeyQ", ctrlKey: true })), ["Ctrl+A"]);
  assertEquals(pressChords(keyPress("z", { code: "KeyY", ctrlKey: true })), ["Ctrl+Z"]);
  assertEquals(pressChords(keyPress("Z", { code: "KeyZ", ctrlKey: true, shiftKey: true })), [
    "Ctrl+Shift+Z",
  ]);
  const board = keyBoard({ selection: [] });
  board.press("м", { code: "KeyV" });
  board.press("v", { code: "KeyB" });
  board.press("т", { code: "KeyN" });
  assertEquals(board.log, ["tool select", "tool select", "tool sticky"]);
});

Deno.test("layouts: digits match the physical key, so Shift+1 fits on AZERTY and QWERTZ", () => {
  // AZERTY: the 1 key types "&", and with Shift "1".
  assertEquals(pressChords(keyPress("&", { code: "Digit1", shiftKey: true })), ["Shift+1"]);
  assertEquals(pressChords(keyPress("1", { code: "Digit1", shiftKey: true })), ["Shift+1"]);
  assertEquals(pressChords(keyPress("é", { code: "Digit2", shiftKey: true })), ["Shift+2"]);
  // UK: Shift+2 types a quote; QWERTZ: Shift+0 types "=".
  assertEquals(pressChords(keyPress('"', { code: "Digit2", shiftKey: true })), ["Shift+2"]);
  assertEquals(pressChords(keyPress("=", { code: "Digit0", shiftKey: true })), ["Shift+0"]);
  // QWERTZ Shift+7 types "/": the 7 first, then the slash, so Ctrl and it is the palette (ADR-0445).
  assertEquals(pressChords(keyPress("/", { code: "Digit7", shiftKey: true, ctrlKey: true })), [
    "Ctrl+Shift+7",
    "Ctrl+/",
  ]);
  // The number pad's digits are digits; with Num Lock off they are the keys they name.
  assertEquals(pressChords(keyPress("1", { code: "Numpad1", altKey: true })), ["Alt+1"]);
  assertEquals(pressChords(keyPress("End", { code: "Numpad1", shiftKey: true })), ["Shift+End"]);
  const board = keyBoard({ selection: ["n1"] });
  board.press("&", { code: "Digit1", shiftKey: true });
  board.press('"', { code: "Digit2", shiftKey: true });
  board.press("=", { code: "Digit0", shiftKey: true });
  assertEquals(board.log, ["fit all", "fit selection", "zoom 1"]);
  // AZERTY's unshifted "&" is not Shift+1: it is the 1 key, which floats the first emoji (#984).
  assertEquals(board.press("&", { code: "Digit1" }), "handled");
  assertEquals(board.log.at(-1), "float thumbs_up");
});

Deno.test("layouts: symbols match as typed, then by the key they sit on", () => {
  // US Ctrl and the = key; with Shift it types "+", which is zoom in as well.
  assertEquals(pressChords(keyPress("=", { code: "Equal", ctrlKey: true })), ["Ctrl+="]);
  assertEquals(pressChords(keyPress("+", { code: "Equal", ctrlKey: true, shiftKey: true })), [
    "Ctrl++",
    "Ctrl+Shift+=",
  ]);
  // German: "+" has its own key; French: "=" sits on the key US calls Slash.
  assertEquals(pressChords(keyPress("+", { code: "BracketRight", ctrlKey: true })), [
    "Ctrl++",
    "Ctrl+]",
  ]);
  assertEquals(pressChords(keyPress("=", { code: "Slash", ctrlKey: true }))[0], "Ctrl+=");
  // The number pad's plus and minus.
  assertEquals(pressChords(keyPress("+", { code: "NumpadAdd", ctrlKey: true })), ["Ctrl++"]);
  assertEquals(pressChords(keyPress("-", { code: "NumpadSubtract", ctrlKey: true })), ["Ctrl+-"]);
  // A symbol a layout types where US has another falls back to the US symbol of that key.
  assertEquals(pressChords(keyPress("ß", { code: "Minus", ctrlKey: true })), ["Ctrl+-"]);
  const german = keyBoard({ selection: [] });
  german.press("+", { code: "BracketRight", ctrlKey: true });
  german.press("-", { code: "Slash", ctrlKey: true });
  german.press("+", { code: "NumpadAdd", ctrlKey: true });
  assertEquals(german.log, ["in", "out", "in"]);
});

Deno.test("layouts: AltGr is never Ctrl+Alt, and a composition is the IME's", () => {
  // Polish AltGr+A types "ą"; German AltGr+Q types "@"; Windows sends both as Ctrl and Alt.
  const polish = keyPress("ą", { code: "KeyA", ctrlKey: true, altKey: true });
  const german = keyPress("@", { code: "KeyQ", ctrlKey: true, altKey: true });
  const flagged = keyPress("€", { code: "KeyE", altGraph: true });
  for (const press of [polish, german, flagged]) {
    assert(altGraphHeld(press));
    assertEquals(pressChords(press), [], press.key);
    assert(printable(press), "AltGr typing is typing");
  }
  const board = keyBoard({ selection: ["n1"] });
  for (const press of [polish, german, flagged]) {
    assertEquals(board.press(press.key, press), "ignored", press.key);
  }
  for (const key of ["v", "Process", "Dead", "Unidentified"]) {
    assertEquals(board.press(key, { isComposing: true }), "ignored", key);
    assertEquals(pressChords(keyPress(key, { isComposing: true })), []);
  }
  assertEquals(board.log, []);
});

Deno.test("layouts: Ctrl+Shift+V is left to the browser and named as paste in place (#129)", () => {
  const presses = [
    // US and UK: the V key with Shift reads "V"; German QWERTZ keeps V where it is.
    ["US", keyPress("V", { code: "KeyV", ctrlKey: true, shiftKey: true })],
    ["UK", keyPress("V", { code: "KeyV", ctrlKey: true, shiftKey: true })],
    ["German", keyPress("V", { code: "KeyV", ctrlKey: true, shiftKey: true })],
    // Caps Lock on, and a Russian layout's V key.
    ["Caps Lock", keyPress("v", { code: "KeyV", ctrlKey: true, shiftKey: true })],
    ["Russian", keyPress("М", { code: "KeyV", ctrlKey: true, shiftKey: true })],
  ] as const;
  for (const [layout, press] of presses) {
    for (const selection of [[], ["n1"]]) {
      const board = keyBoard({ selection });
      assertEquals(board.press(press.key, press), "ignored", `${layout}: the browser's key`);
      assertEquals(board.clipboardKeys, ["app.board.paste_in_place"], layout);
      assertEquals(board.log, [], layout);
    }
  }
  // Cmd on macOS; Ctrl+V alone is the plain paste.
  const mac = keyBoard({ selection: [] }, "macos");
  mac.press("V", { code: "KeyV", metaKey: true, shiftKey: true });
  mac.press("v", { code: "KeyV", metaKey: true });
  assertEquals(mac.clipboardKeys, ["app.board.paste_in_place", "app.board.paste"]);
  // AltGr, as Ctrl and Alt or flagged, is typing, never the key.
  const board = keyBoard({ selection: [] });
  board.press("V", { code: "KeyV", ctrlKey: true, altKey: true, shiftKey: true });
  board.press("V", {
    code: "KeyV",
    ctrlKey: true,
    shiftKey: true,
    getModifierState: (modifier: string) => modifier === "AltGraph",
  });
  assertEquals(board.clipboardKeys, []);
  // While editing the key is still the browser's, named as a plain paste into the text (#204);
  // Ctrl+V alone is the field's own paste, which the board leaves alone.
  const editing = keyBoard({ selection: ["n1"], editing: true });
  for (const [layout, press] of presses) {
    assertEquals(editing.press(press.key, press), "ignored", `${layout} while editing`);
  }
  assertEquals(editing.press("v", { code: "KeyV", ctrlKey: true }), "ignored");
  assertEquals(editing.clipboardKeys, presses.map(() => "app.text.paste_plain"));
  assertEquals(editing.log, []);
});

Deno.test("layouts: what types a character, and what does not", () => {
  for (const key of ["a", "Z", "1", "?", "é", "\u{1f600}"]) assert(printable(keyPress(key)), key);
  for (const key of [" ", "", "Shift", "ArrowUp", "F1", "Dead", "ab", "Enter"]) {
    assertEquals(printable(keyPress(key)), false, JSON.stringify(key));
  }
  assertEquals(printable(keyPress("a", { ctrlKey: true })), false);
  assertEquals(printable(keyPress("a", { metaKey: true })), false);
  assertEquals(printable(keyPress("a", { altKey: true })), false);
  assertEquals(printable(keyPress("a", { isComposing: true })), false);
  assertEquals(printable(readPress({ ...keyPress("x"), key: 7 })), false);
});

Deno.test("layouts: hostile keys and codes match nothing, never throw, and change no prototype", async () => {
  const board = keyBoard({ selection: ["n1"] });
  const hostile: unknown[] = [
    ...TEXT_EDGES,
    ...PROTOTYPE_WORDS,
    "Escape".repeat(10_000),
    "v".repeat(1_000_000),
    "arrowleft ",
    "escape",
    "F25",
  ];
  await expectPrototypeUntouched(() => {
    for (const key of hostile) {
      for (const modifiers of [{}, { shiftKey: true }, { ctrlKey: true }, { altKey: true }]) {
        assertEquals(board.press(key, modifiers), "ignored", String(key).slice(0, 20));
      }
      assertEquals(board.press("x", { code: key }), "ignored");
    }
    for (const value of VALUE_EDGES) {
      assertEquals(board.press(value), "ignored");
      assertEquals(board.press("v", { code: value, ctrlKey: true }), "ignored");
    }
  });
  assertEquals(board.log, []);
  // A press with no modifier fields at all reads as none held.
  assertEquals(pressChords(readPress({ key: "v" })), ["V"]);
});
