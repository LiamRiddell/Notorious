/**
 * @module
 * Ctrl+Alt+M adds a comment and Ctrl+Alt+T sets the timer (#1907, #1908, the addendum to
 * ADR-0183): read by the key's place on any layout, and never while AltGr is held, so the µ that
 * AltGr+M types on a German keyboard, the < on a Hungarian one and the § on a Croatian one still
 * type, and the key never runs its command. Ctrl+Alt+1 to 7 (#1839, ADR-0467) hold the same rules
 * on the layouts where AltGr+2 to 7 type ~, #, {, [, |, `, @, ², ³ and £: French and Belgian
 * AZERTY, Spanish, German and Swedish.
 */
import { assert, assertEquals } from "@std/assert";
import { CTRL_ALT_KEYS, parseChord } from "@notorious/commands";
import {
  altGraphHeld,
  ctrlAltChord,
  pressChords,
  printable,
  readPress,
  trackRightAlt,
} from "../src/keyboard/keyPress.ts";

/**
 * What a browser on Windows hands over for a press of the M key with AltGr held: Ctrl and Alt,
 * the character the layout types, and the AltGraph modifier state.
 */
function altGrM(typed: string, state: boolean): object {
  return {
    key: typed,
    code: "KeyM",
    ctrlKey: true,
    altKey: true,
    shiftKey: false,
    metaKey: false,
    getModifierState: (modifier: string) => state && modifier === "AltGraph",
  };
}

/**
 * The layouts where AltGr+M types a character, with the character: German µ, Hungarian <,
 * Croatian, Slovenian and Bosnian §.
 */
const LAYOUTS: readonly (readonly [string, string])[] = [
  ["German", "µ"],
  ["Hungarian", "<"],
  ["Croatian", "§"],
  ["Slovenian", "§"],
  ["Bosnian", "§"],
];

Deno.test("ctrl alt keys: A, C, V, M, T and 1 to 7 are the only keys that bind Ctrl with Alt", () => {
  // The set is exactly these keys.
  assertEquals(
    [...CTRL_ALT_KEYS].sort(),
    ["1", "2", "3", "4", "5", "6", "7", "A", "C", "M", "T", "V"],
  );
  for (const key of ["A", "C", "V", "M", "T", "1", "2", "3", "4", "5", "6", "7"]) {
    const chord = parseChord(`Ctrl+Alt+${key}`);
    assert(chord.primary && chord.alt && !chord.shift, key);
  }
  const refusals = [
    "Ctrl+Alt+Shift+M",
    "Ctrl+Alt+N",
    "Ctrl+Alt+0",
    "Ctrl+Alt+8",
    "Ctrl+Alt+9",
    "Ctrl+Alt+Shift+1",
    "Ctrl+Alt+Enter",
  ];
  for (const text of refusals) {
    let refused = false;
    try {
      parseChord(text);
    } catch (error) {
      refused = error instanceof Error;
    }
    assert(refused, `${text} is refused`);
  }
});

Deno.test("ctrl alt keys: AltGr+M types its character and never runs the command", () => {
  for (const [layout, typed] of LAYOUTS) {
    // The browser says AltGr is held.
    const flagged = readPress(altGrM(typed, true));
    assert(altGraphHeld(flagged), layout);
    assertEquals(ctrlAltChord(flagged), null, layout);
    assertEquals(pressChords(flagged), [], layout);
    assert(printable(flagged), `${layout}: ${typed} types`);
  }
});

Deno.test("ctrl alt keys: the right Alt key's place says AltGr when the modifier state does not", () => {
  trackRightAlt({ type: "keydown", key: "Alt", code: "AltRight", location: 2 });
  try {
    for (const [layout, typed] of LAYOUTS) {
      const press = readPress(altGrM(typed, false));
      assertEquals(ctrlAltChord(press), null, layout);
      assertEquals(pressChords(press), [], layout);
      assert(printable(press), layout);
    }
    // The same on the T key.
    const tee = readPress({ ...altGrM("ŧ", false), code: "KeyT" });
    assertEquals(ctrlAltChord(tee), null);
    // A press with no Ctrl is not AltGr's, whatever the flag says.
    assertEquals(ctrlAltChord(readPress({ ...altGrM("m", false), ctrlKey: false })), null);
  } finally {
    trackRightAlt({ type: "keyup", key: "Alt", code: "AltRight", location: 2 });
  }
  // Once the right Alt is let go, the left Ctrl with the left Alt is the key.
  const left = readPress(altGrM("m", false));
  assertEquals(ctrlAltChord(left), "Ctrl+Alt+M");
  assertEquals(pressChords(left), ["Ctrl+Alt+M"]);
});

Deno.test("ctrl alt keys: a window that loses focus forgets a right Alt still down", () => {
  trackRightAlt({ type: "keydown", key: "AltGraph", code: "AltRight" });
  assertEquals(ctrlAltChord(readPress(altGrM("m", false))), null);
  trackRightAlt({ type: "blur" });
  assertEquals(ctrlAltChord(readPress(altGrM("m", false))), "Ctrl+Alt+M");
  // Hostile events change nothing.
  for (
    const event of [null, undefined, 7, "AltRight", { type: 3, code: {} }, { type: "keydown" }]
  ) {
    trackRightAlt(event);
  }
  assertEquals(ctrlAltChord(readPress(altGrM("m", false))), "Ctrl+Alt+M");
});

Deno.test("ctrl alt keys: Ctrl+Alt+M and T read by the key's place on any layout", () => {
  for (const [layout, typed] of [["US", "m"], ["Dvorak", "m"], ["Russian", "ь"], ["Greek", "μ"]]) {
    const press = { ...altGrM(typed ?? "m", false), code: "KeyM" };
    assertEquals(pressChords(readPress(press)), ["Ctrl+Alt+M"], layout);
  }
  assertEquals(pressChords(readPress({ ...altGrM("t", false), code: "KeyT" })), ["Ctrl+Alt+T"]);
  // Shift, the Win key, another key and a composition are not the key.
  for (const extra of [{ shiftKey: true }, { metaKey: true }, { isComposing: true }]) {
    assertEquals(ctrlAltChord(readPress({ ...altGrM("m", false), ...extra })), null);
  }
  assertEquals(ctrlAltChord(readPress({ ...altGrM("n", false), code: "KeyN" })), null);
  // Cmd+Option on macOS, whose right Option is not AltGr.
  trackRightAlt({ type: "keydown", key: "Alt", code: "AltRight", location: 2 });
  try {
    const mac = readPress({
      key: "µ",
      code: "KeyM",
      metaKey: true,
      altKey: true,
      ctrlKey: false,
      shiftKey: false,
    });
    assertEquals(ctrlAltChord(mac, "macos"), "Ctrl+Alt+M");
  } finally {
    trackRightAlt({ type: "blur" });
  }
});

/**
 * What a browser on Windows hands over for a press of a number row key with Ctrl and Alt held: the
 * character the layout types there (the digit itself where AltGr makes none), and the AltGraph
 * state.
 */
function digitPress(digit: number, typed: string, altGraph: boolean): object {
  return {
    key: typed,
    code: `Digit${digit}`,
    ctrlKey: true,
    altKey: true,
    shiftKey: false,
    metaKey: false,
    getModifierState: (modifier: string) => altGraph && modifier === "AltGraph",
  };
}

/**
 * The characters AltGr types on the number row of layouts where the digits are AltGr characters,
 * by digit: French AZERTY, Belgian AZERTY, Spanish, German and Swedish.
 */
const ALTGR_DIGITS: readonly (readonly [string, Readonly<Record<number, string>>])[] = [
  ["French", { 2: "~", 3: "#", 4: "{", 5: "[", 6: "|", 7: "`" }],
  ["Belgian", { 1: "|", 2: "@", 3: "#", 6: "^" }],
  ["Spanish", { 1: "|", 2: "@", 3: "#", 4: "~", 6: "\u00AC" }],
  ["German", { 2: "\u00B2", 3: "\u00B3", 7: "{" }],
  ["Swedish", { 2: "@", 3: "\u00A3", 4: "$", 7: "{" }],
];

Deno.test("ctrl alt digits: AltGr+2 to 7 type their character and never run a command", () => {
  for (const [layout, typedBy] of ALTGR_DIGITS) {
    for (const [digit, typed] of Object.entries(typedBy)) {
      const where = `${layout} AltGr+${digit} types ${typed}`;
      // The browser says AltGr is held.
      const flagged = readPress(digitPress(Number(digit), typed, true));
      assertEquals(ctrlAltChord(flagged), null, where);
      assertEquals(pressChords(flagged), [], where);
      assert(printable(flagged), where);
      // The browser leaves the state false: the character the key types still says it is AltGr's.
      const silent = readPress(digitPress(Number(digit), typed, false));
      assertEquals(ctrlAltChord(silent), null, where);
      assertEquals(pressChords(silent), [], where);
      assert(printable(silent), where);
    }
  }
});

Deno.test("ctrl alt digits: the right Alt key's place says AltGr even when the key types the digit", () => {
  trackRightAlt({ type: "keydown", key: "AltGraph", code: "AltRight" });
  try {
    for (let digit = 1; digit <= 7; digit++) {
      const press = readPress(digitPress(digit, String(digit), false));
      assertEquals(ctrlAltChord(press), null, String(digit));
      assertEquals(pressChords(press), [], String(digit));
    }
  } finally {
    trackRightAlt({ type: "blur" });
  }
});

Deno.test("ctrl alt digits: a key that types its digit is the command, on every layout that has one", () => {
  // US, German AltGr+1, 4, 5, 6 and the like type nothing: the key says its own digit.
  for (let digit = 1; digit <= 7; digit++) {
    const press = readPress(digitPress(digit, String(digit), false));
    assertEquals(ctrlAltChord(press), `Ctrl+Alt+${digit}`, String(digit));
    assertEquals(pressChords(press), [`Ctrl+Alt+${digit}`], String(digit));
  }
});

Deno.test("ctrl alt digits: AZERTY's digit row types symbols, so it has no such shortcut, and Shift never adds one", () => {
  const row = ["&", "\u00E9", '"', "'", "(", "-", "\u00E8"];
  row.forEach((typed, index) => {
    const press = readPress(digitPress(index + 1, typed, false));
    assertEquals(ctrlAltChord(press), null, typed);
    assertEquals(pressChords(press), [], typed);
  });
  // Shift types the digit there, and Ctrl+Alt+Shift is never a chord.
  const shifted = readPress({ ...digitPress(1, "1", false), shiftKey: true });
  assertEquals(ctrlAltChord(shifted), null);
  assertEquals(pressChords(shifted), []);
});

Deno.test("ctrl alt digits: the number pad, other digits and hostile presses are no chord", () => {
  for (const code of ["Numpad1", "Numpad7", "Digit0", "Digit8", "Digit9", "Digit", "digit1", ""]) {
    const press = readPress({ ...digitPress(1, "1", false), code });
    assertEquals(ctrlAltChord(press), null, code);
    assertEquals(pressChords(press), [], code);
  }
  for (const key of [undefined, null, 1, {}, "11", ""]) {
    const press = readPress({ ...digitPress(1, "1", false), key });
    assertEquals(ctrlAltChord(press), null, String(key));
  }
  // Without Ctrl, or with the Windows key too, or composing, it is not the chord.
  const flags = [{ ctrlKey: false }, { metaKey: true }, { isComposing: true }];
  for (const flag of flags) {
    assertEquals(ctrlAltChord(readPress({ ...digitPress(2, "2", false), ...flag })), null);
  }
});

Deno.test("ctrl alt digits: on macOS Cmd with Option is the command whatever Option types", () => {
  // Option+1 types an inverted exclamation mark and Option+2 a trademark sign; Cmd types nothing.
  const press = (digit: number, typed: string) =>
    readPress({
      key: typed,
      code: `Digit${digit}`,
      ctrlKey: false,
      metaKey: true,
      altKey: true,
      shiftKey: false,
    });
  assertEquals(ctrlAltChord(press(1, "\u00A1"), "macos"), "Ctrl+Alt+1");
  assertEquals(pressChords(press(2, "\u2122"), "macos"), ["Ctrl+Alt+2"]);
  assertEquals(ctrlAltChord(press(8, "\u2022"), "macos"), null);
});

Deno.test("ctrl alt keys: AltGr+A types its character and never opens an image's alt text (#1898)", () => {
  // Polish ą, Czech and Hungarian ä, Nordic å: AltGr with the A key types a letter.
  for (const typed of ["ą", "ä", "å"]) {
    const press = readPress({ ...altGrM(typed, true), code: "KeyA" });
    assertEquals(ctrlAltChord(press), null, typed);
    assertEquals(pressChords(press), [], typed);
    assert(printable(press), typed);
  }
  // Without AltGr, Ctrl+Alt+A is the key.
  assertEquals(ctrlAltChord(readPress({ ...altGrM("a", false), code: "KeyA" })), "Ctrl+Alt+A");
});

Deno.test("ctrl alt letters: a Latin letter with a mark or a symbol typed with AltGr is typing, not a chord", () => {
  const press = (key: string, code: string) =>
    readPress({ key, code, ctrlKey: true, altKey: true });
  // Polish AltGr+A and AltGr+C, German AltGr+M and Czech marks: Windows sends them as Ctrl and Alt.
  const typed: readonly (readonly [string, string])[] = [
    ["ą", "KeyA"],
    ["ć", "KeyC"],
    ["µ", "KeyM"],
    ["ť", "KeyT"],
  ];
  for (const [key, code] of typed) {
    assertEquals(ctrlAltChord(press(key, code)), null, key);
    assertEquals(pressChords(press(key, code)), [], key);
  }
  // The plain letter and another script's letter on that place are the chord: US and UK layouts,
  // and a Cyrillic layout's key on the A place (the reference whiteboard's alt text key, ADR-0483).
  assertEquals(ctrlAltChord(press("a", "KeyA")), "Ctrl+Alt+A");
  assertEquals(ctrlAltChord(press("A", "KeyA")), "Ctrl+Alt+A");
  assertEquals(ctrlAltChord(press("ф", "KeyA")), "Ctrl+Alt+A");
  // On macOS Option types a symbol there and the place alone says.
  assertEquals(
    ctrlAltChord(readPress({ key: "å", code: "KeyA", metaKey: true, altKey: true }), "macos"),
    "Ctrl+Alt+A",
  );
});
