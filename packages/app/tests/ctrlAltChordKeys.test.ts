/**
 * @module
 * Tests for a bound Ctrl+Alt chord against type to edit (#3276): with one note or sticky
 * selected, Ctrl+Alt+C, V, M, T and 1 to 7 run their command and type nothing, while real AltGr
 * typing (the event says AltGr, or a layout's character sits on the key) still types, and a
 * hostile key value never throws or types.
 */
import "#every-plugin-page";
import { assertEquals } from "@std/assert";
import { resolveKey } from "../src/keyboard/resolveKey.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { KeyMap } from "../src/keyboard/keyMap.ts";
import { type KeyPress, readPress } from "../src/keyboard/keyPress.ts";
import { keyPress } from "./keyboardHelpers.ts";

/**
 * The context of a board with one block that types selected, or with none, or in a text field.
 */
function context(scope: "selection" | "canvas" | "editing", types: boolean) {
  return {
    scope,
    busy: false,
    singleKeys: true,
    canTypeInto: () => types,
    available: () => true,
  };
}

/**
 * A Ctrl+Alt press of `key` on the physical key `code`, with what the event said about AltGr.
 */
function chord(key: string, code: string, extra: Partial<KeyPress> = {}): KeyPress {
  return keyPress(key, { ctrlKey: true, altKey: true, code, ...extra });
}

const CHORDS: readonly [string, string][] = [
  ["c", "KeyC"],
  ["v", "KeyV"],
  ["m", "KeyM"],
  ["t", "KeyT"],
  ...[1, 2, 3, 4, 5, 6, 7].map((digit): [string, string] => [`${digit}`, `Digit${digit}`]),
];

/**
 * A map that binds every Ctrl+Alt key on the board. The real map binds C, V, M and T at the
 * selection (the last test reads it), but the digits 1 to 7 only while editing, so they are not
 * reachable at selection scope there; this map stands in so the rule is tested for every key.
 */
const CHORD_MAP = new KeyMap(
  CHORDS.map(([key]) => ({
    command: `test.chord.${key}`,
    binding: { keys: `Ctrl+Alt+${key.toUpperCase()}`, when: "board" as const },
  })),
);

Deno.test("ctrl alt chords: with a block that types selected, each bound chord runs its command and types nothing", () => {
  for (const [key, code] of CHORDS) {
    const action = resolveKey(chord(key, code), CHORD_MAP, context("selection", true));
    assertEquals(action?.kind, "command", `${key}: ${JSON.stringify(action)}`);
  }
});

Deno.test("ctrl alt chords: with nothing that types selected, or in the canvas, the same chord is still a command", () => {
  for (const [key, code] of CHORDS) {
    for (const where of [context("selection", false), context("canvas", false)]) {
      const action = resolveKey(chord(key, code), CHORD_MAP, where);
      assertEquals(action?.kind, "command", `${key} in ${where.scope}`);
    }
  }
});

Deno.test("ctrl alt chords: a text field's keys are the field's, never a chord or typing", () => {
  for (const [key, code] of CHORDS) {
    assertEquals(resolveKey(chord(key, code), CHORD_MAP, context("editing", true)), undefined);
  }
});

Deno.test("ctrl alt chords: AltGr typing still types, however the event says it", () => {
  const selected = context("selection", true);
  // The event says AltGr is held: Windows also reports Ctrl and Alt, and the character is typed.
  for (const [key, code] of CHORDS) {
    const altGraph = resolveKey(chord(key, code, { altGraph: true }), CHORD_MAP, selected);
    assertEquals(altGraph, { kind: "type", text: key }, `${key} with AltGr`);
  }
  // A layout that types another character on the key (Polish AltGr+C is a c with an acute, German
  // AltGr+M is a micro sign) is typing, never the chord.
  assertEquals(resolveKey(chord("ć", "KeyC"), CHORD_MAP, selected), { kind: "type", text: "ć" });
  assertEquals(resolveKey(chord("µ", "KeyM"), CHORD_MAP, selected), { kind: "type", text: "µ" });
  // A digit key that types a symbol under AltGr (German AltGr+3 is a section sign).
  assertEquals(resolveKey(chord("§", "Digit3"), CHORD_MAP, selected), {
    kind: "type",
    text: "§",
  });
  // The right Alt key is AltGr where the browser leaves its state false: it types.
  assertEquals(
    resolveKey(chord("c", "KeyC", { altGraph: true, code: "AltRight" }), CHORD_MAP, selected),
    { kind: "type", text: "c" },
  );
});

Deno.test("ctrl alt chords: a key the map does not bind with Ctrl and Alt still types as AltGr when selected", () => {
  // Ctrl+Alt+Q binds nothing: it is AltGr typing on a layout with an at sign there.
  const action = resolveKey(chord("@", "KeyQ"), CHORD_MAP, context("selection", true));
  assertEquals(action, { kind: "type", text: "@" });
});

Deno.test("ctrl alt chords: hostile key values never throw: a dead key opens a composition, every other is the chord", () => {
  const selected = context("selection", true);
  const hostile: unknown[] = [
    undefined,
    null,
    5,
    {},
    [],
    "",
    "Dead",
    "Unidentified",
    "ab",
    "\u0000",
  ];
  const chorded = resolveKey(chord("c", "KeyC"), CHORD_MAP, selected);
  assertEquals(chorded?.kind, "command");
  for (const key of hostile) {
    // The press is read as the page reads an event, whatever it held.
    const press = readPress({ ...chord("c", "KeyC"), key });
    const action = resolveKey(press, CHORD_MAP, selected);
    // A dead key waits for the character it makes, so the composition opens with its text selected.
    assertEquals(action, key === "Dead" ? { kind: "type", text: "" } : chorded, String(key));
  }
  for (const code of [undefined, null, 7, "__proto__", "KeyC\u0000", "constructor"]) {
    const press = readPress({ ...chord("c", "KeyC"), code });
    resolveKey(press, CHORD_MAP, selected);
  }
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("ctrl alt chords: Shift types as AltGr does, a held key is swallowed, and Cmd with Option is the chord on macOS", () => {
  const selected = context("selection", true);
  const shifted = resolveKey(chord("C", "KeyC", { shiftKey: true }), CHORD_MAP, selected);
  assertEquals(shifted, { kind: "type", text: "C" });
  const held = resolveKey(chord("c", "KeyC", { repeat: true }), CHORD_MAP, selected);
  assertEquals(held, { kind: "held" });
  const mac = resolveKey(
    keyPress("c", { metaKey: true, altKey: true, code: "KeyC" }),
    CHORD_MAP,
    selected,
    "macos",
  );
  assertEquals(mac?.kind, "command");
});

Deno.test("ctrl alt chords: the real map binds C, V, M and T at the selection and the digits while editing", () => {
  const selected = context("selection", true);
  const commands: readonly [string, string, string][] = [
    ["c", "KeyC", "app.selection.copy_style"],
    ["v", "KeyV", "app.selection.paste_style"],
    ["m", "KeyM", "app.comment.add"],
    ["t", "KeyT", "app.timer.setup"],
  ];
  for (const [key, code, command] of commands) {
    const action = resolveKey(chord(key, code), APP_KEY_MAP, selected);
    assertEquals(action?.kind === "command" ? action.command : action, command, key);
  }
  // The digits are bound in the real map only while editing, so a typo in a chord is caught here.
  for (const digit of ["1", "2", "3", "4", "5", "6", "7"]) {
    assertEquals(
      APP_KEY_MAP.find("editing", `Ctrl+Alt+${digit}`) !== undefined,
      true,
      digit,
    );
  }
  // A plain letter in the same place still types, and AltGr on the key still types.
  assertEquals(resolveKey(keyPress("c", { code: "KeyC" }), APP_KEY_MAP, selected)?.kind, "type");
  assertEquals(
    resolveKey(chord("c", "KeyC", { altGraph: true }), APP_KEY_MAP, selected),
    { kind: "type", text: "c" },
  );
});

Deno.test("ctrl alt chords: a plain letter with Ctrl and Alt and no AltGr sign is the chord, an accepted trade-off", () => {
  // Left Ctrl with left Alt is AltGr to Windows on an AltGr layout, and Chromium then reports the
  // AltGraph state. A layout where AltGr types nothing on C sends no character, only this plain
  // letter with Ctrl and Alt, which is indistinguishable from the chord: the chord wins.
  const action = resolveKey(chord("c", "KeyC"), APP_KEY_MAP, context("selection", true));
  assertEquals(action?.kind, "command");
});
