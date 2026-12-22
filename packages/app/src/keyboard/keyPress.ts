/**
 * @module
 * A key press as the shortcut dispatcher reads it, and the chords it can stand for on any
 * keyboard layout (#156, ADR-0051). Letters match the Latin letter typed, so AZERTY and Dvorak
 * reach the key labeled with the letter; a letter from another script (Cyrillic, Greek, Hebrew)
 * matches the US letter of its physical key, so V still picks Select on a Russian layout. Digits
 * match the physical key, so Shift+1 fits the board on AZERTY, where that key types "&". Symbols
 * match the character typed, then the physical key. Alt with a letter key that types no Latin
 * letter matches the key's US letter (#1307): Option on macOS types ∂ on D and √ on V, so Alt+D
 * and Alt+V align there as they do on Windows. AltGr (which Windows sends as Ctrl and Alt) and an
 * IME composition match nothing.
 *
 * ```mermaid
 * flowchart TB
 *   PRESS["KeyboardEvent"] --> SKIP{"Composing, AltGr,<br/>or a stray Win or Ctrl?"}
 *   SKIP -->|yes| NONE["No chord"]
 *   SKIP -->|no| NAMED{"A named key?"}
 *   NAMED -->|yes| BYNAME["Escape, F10, ArrowLeft"]
 *   NAMED -->|no| LATIN{"A Latin letter?"}
 *   LATIN -->|yes| LETTER["The letter, Shift exact"]
 *   LATIN -->|no| OPTION{"Alt on a letter key?"}
 *   OPTION -->|yes| PLACE["The key's US letter"]
 *   OPTION -->|no| DIGIT{"A digit key (code)?"}
 *   DIGIT -->|yes| NUMBER["The digit, Shift exact"]
 *   DIGIT -->|no| SYMBOL{"A symbol typed?"}
 *   SYMBOL -->|yes| BYKEY["The symbol, then its physical key"]
 *   SYMBOL -->|no| OTHER["Another script's letter: its physical key"]
 * ```
 */
import {
  chordId,
  CTRL_ALT_KEYS,
  type KeyPlatform,
  NAMED_KEYS,
  SYMBOL_KEYS,
} from "@notorious/commands";

/**
 * A key press, as the dispatcher reads it: a KeyboardEvent, or a test's stand-in for one.
 */
export interface KeyPress {
  readonly key: string;
  /**
   * The physical key (`KeyV`, `Digit1`), which the layout rules read.
   */
  readonly code?: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  /**
   * The key is held down and this press is the system repeating it.
   */
  readonly repeat?: boolean;
  /**
   * An input method is composing text: the press is the IME's.
   */
  readonly isComposing?: boolean;
  /**
   * AltGr is held (`getModifierState("AltGraph")`).
   */
  readonly altGraph?: boolean;
}

/**
 * Whether the right Alt key (AltGr on a layout that has one) is down, as the last key events
 * said. Windows sends AltGr as Ctrl and Alt, and a browser may leave `getModifierState("AltGraph")`
 * false on some layouts, so the place of the Alt key itself (`code` AltRight, key AltGraph, or
 * Alt at location 2) says too (#1907, ADR-0183's addendum).
 */
let rightAltDown = false;

/**
 * Notes a key event of the right Alt key, and forgets it when the window loses focus, since a
 * key released elsewhere sends no `keyup` here. Every other key event changes nothing.
 */
export function trackRightAlt(event: unknown): void {
  const field = (name: string): unknown =>
    typeof event === "object" && event !== null ? Reflect.get(event, name) : undefined;
  const type = field("type");
  if (type === "blur") {
    rightAltDown = false;
    return;
  }
  const right = field("code") === "AltRight" || field("key") === "AltGraph" ||
    (field("key") === "Alt" && field("location") === 2);
  if (!right) return;
  if (type === "keydown") rightAltDown = true;
  else if (type === "keyup") rightAltDown = false;
}

/**
 * A KeyboardEvent as a KeyPress, reading AltGr from the event's modifier state. The event comes
 * from the page, so each field is read without trusting its shape: a key or code that is not
 * text reads as none, and a modifier that is not `true` as not held.
 */
export function readPress(event: unknown): KeyPress {
  const field = (name: string): unknown =>
    typeof event === "object" && event !== null ? Reflect.get(event, name) : undefined;
  const text = (name: string): string => {
    const value = field(name);
    return typeof value === "string" ? value : "";
  };
  const held = (name: string): boolean => field(name) === true;
  const modifierState = field("getModifierState");
  const altGraph = (typeof modifierState === "function" &&
    Reflect.apply(modifierState, event, ["AltGraph"]) === true) ||
    // Windows' AltGr is Ctrl and Alt with the right Alt down; a Mac's right Option is not AltGr,
    // and a flag left set by a missed keyup counts only while Ctrl and Alt are both held.
    (rightAltDown && held("ctrlKey") && held("altKey"));
  return {
    key: text("key"),
    code: text("code"),
    ctrlKey: held("ctrlKey"),
    metaKey: held("metaKey"),
    shiftKey: held("shiftKey"),
    altKey: held("altKey"),
    repeat: held("repeat"),
    isComposing: held("isComposing"),
    altGraph,
  };
}

/**
 * The platform the page runs on, for the main modifier (Cmd on macOS) and the keys shown.
 */
export function currentPlatform(): KeyPlatform {
  const platform = typeof navigator === "object" ? String(navigator.platform ?? "") : "";
  return /^Mac/i.test(platform) ? "macos" : "windows";
}

/**
 * The digit each physical key types, the number row and the number pad.
 */
const DIGIT_CODES: ReadonlyMap<string, string> = new Map(
  Array.from({ length: 10 }, (_, digit) => String(digit)).flatMap((
    digit,
  ): [string, string][] => [[`Digit${digit}`, digit], [`Numpad${digit}`, digit]]),
);

/**
 * The symbol each physical key types on a US layout, the fallback when the typed character
 * matched nothing; and the number pad's operators, which always mean their symbol.
 */
const CODE_SYMBOLS: ReadonlyMap<string, string> = new Map([
  ["Equal", "="],
  ["Minus", "-"],
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["Slash", "/"],
  ["Backslash", "\\"],
  ["Period", "."],
  ["Comma", ","],
  ["Semicolon", ";"],
  ["Quote", "'"],
  ["Backquote", "`"],
]);

/**
 * The number pad's operators.
 */
const PAD_SYMBOLS: ReadonlyMap<string, string> = new Map([
  ["NumpadAdd", "+"],
  ["NumpadSubtract", "-"],
  ["NumpadDivide", "/"],
]);

/**
 * Keys that never name a chord: an IME's, a dead key waiting for the next, or none.
 */
const NO_KEYS: ReadonlySet<string> = new Set(["", "Process", "Dead", "Unidentified"]);

/**
 * Whether AltGr is held: said by the event, or read from Ctrl and Alt together, which is how
 * Windows sends it. A press that `ctrlAltChord` reads as a bound Ctrl+Alt chord (a key of
 * CTRL_ALT_KEYS, with no AltGr in the event and no other Latin character on the key) is a chord
 * though this says true, so callers that must tell typing from a chord ask `ctrlAltChord` first.
 */
export function altGraphHeld(press: KeyPress): boolean {
  return press.altGraph === true || (press.ctrlKey === true && press.altKey === true);
}

/**
 * The key a one-character press stands for, and whether its chord keeps Shift: a Latin letter,
 * a digit by its physical key, a symbol as typed, or another script's letter by its physical key.
 * With Alt held, a letter key that types no Latin letter stands for its US letter: macOS's Option
 * types a symbol there (∂, √, ∑, ˙), which no chord names (#1307).
 */
function characterKeys(key: string, code: string, alt: boolean): [string, boolean][] {
  if (/^[a-z]$/i.test(key)) return [[key.toUpperCase(), true]];
  const latin = /^Key([A-Z])$/.exec(code)?.[1];
  if (alt && latin !== undefined) return [[latin, true]];
  // A digit by its physical key; a digit with no physical key (a synthetic press) as typed.
  const digit = DIGIT_CODES.get(code) ?? (/^[0-9]$/.test(key) ? key : undefined);
  // A digit key that types the slash (German and Swiss Shift+7) is the digit first, then the slash
  // as typed, Shift dropped: Ctrl+Shift+7 stays the ordered list in an edit, and on the board the
  // press is Ctrl+/, the palette (ADR-0445). Only the slash: every other shifted digit keeps its key.
  if (digit !== undefined && key === "/") return [[digit, true], [key, false]];
  if (digit !== undefined) return [[digit, true]];
  const physical = CODE_SYMBOLS.get(code);
  if (SYMBOL_KEYS.has(key)) {
    // A symbol is matched as typed, Shift and all; then by the key it sits on.
    const fallback: [string, boolean][] = physical !== undefined && physical !== key
      ? [[physical, true]]
      : [];
    return [[key, false], ...fallback];
  }
  if (latin !== undefined && /^\p{L}$/u.test(key)) return [[latin, true]];
  return physical === undefined ? [] : [[physical, true]];
}

/**
 * Whether `key` is a Latin letter with a mark or a symbol: what AltGr types on a letter key on
 * Polish (AltGr+A is "ą", AltGr+C is "ć"), Czech, German and other layouts, and Windows reports it
 * as Ctrl and Alt. The plain letter, and a letter of another script (a Cyrillic or Greek layout's
 * key on that place), are not.
 */
function typesAnotherLatinCharacter(key: unknown): boolean {
  if (typeof key !== "string" || [...key].length !== 1) return false;
  if (/^[a-z]$/i.test(key)) return false;
  return /^[\p{Script=Latin}\p{Sc}\p{S}\p{P}]$/u.test(key) || /^µ$/.test(key);
}

/**
 * The key of CTRL_ALT_KEYS a press is on, by its place: the letter key of `KeyV`, or the digit key
 * of `Digit1` to `Digit7` (never the number pad, whose Alt codes type characters). A digit key
 * counts on Windows only where it types its own digit: AltGr+2 to 7 type a character on French,
 * Belgian, Spanish, German and Nordic layouts, and a layout's unshifted digit row that types a
 * symbol (AZERTY's `&`) has no such shortcut, since Shift would make it Ctrl+Alt+Shift (ADR-0467).
 * On macOS Cmd with Option types nothing, so the place alone says.
 */
function ctrlAltPlace(press: KeyPress, mac: boolean): string | undefined {
  const code = typeof press.code === "string" ? press.code : "";
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter !== undefined) {
    if (!CTRL_ALT_KEYS.has(letter)) return undefined;
    return mac || !typesAnotherLatinCharacter(press.key) ? letter : undefined;
  }
  const digit = /^Digit([1-7])$/.exec(code)?.[1];
  if (digit === undefined || !CTRL_ALT_KEYS.has(digit)) return undefined;
  return mac || press.key === digit ? digit : undefined;
}

/**
 * The Ctrl+Alt chord a press stands for (#127, ADR-0183, ADR-0467): the platform's main modifier
 * and Alt, no Shift, on the C, V, M or T key or a digit key 1 to 7 by its place, whatever the
 * layout types there; null for any other press, and while the event says AltGr is held, so typing
 * with AltGr is never taken.
 */
export function ctrlAltChord(press: KeyPress, platform: KeyPlatform = "windows"): string | null {
  if (press.altGraph === true || press.isComposing === true || press.shiftKey === true) {
    return null;
  }
  const mac = platform === "macos";
  const primary = (mac ? press.metaKey : press.ctrlKey) === true;
  const other = (mac ? press.ctrlKey : press.metaKey) === true;
  if (!primary || other || press.altKey !== true) return null;
  const place = ctrlAltPlace(press, mac);
  if (place === undefined) return null;
  return chordId({ primary: true, alt: true, shift: false, key: place });
}

/**
 * The chords a press can stand for, as `chordId` writes them, in the order to try them: none
 * while composing, with AltGr, or with the modifier the platform does not use (the Win key on
 * Windows, Ctrl on macOS).
 */
export function pressChords(press: KeyPress, platform: KeyPlatform = "windows"): string[] {
  const key = typeof press.key === "string" ? press.key : "";
  const code = typeof press.code === "string" ? press.code : "";
  const styleChord = ctrlAltChord(press, platform);
  if (styleChord !== null) return [styleChord];
  if (press.isComposing === true || NO_KEYS.has(key) || altGraphHeld(press)) return [];
  const mac = platform === "macos";
  const primary = (mac ? press.metaKey : press.ctrlKey) === true;
  if ((mac ? press.ctrlKey : press.metaKey) === true) return [];
  const alt = press.altKey === true;
  const shift = press.shiftKey === true;
  const make = (name: string, keepShift: boolean) =>
    chordId({ primary, alt, shift: keepShift && shift, key: name });
  if (NAMED_KEYS.has(key)) return [make(key, true)];
  const pad = PAD_SYMBOLS.get(code);
  if (pad !== undefined) return [make(pad, false)];
  if ([...key].length !== 1) return [];
  return characterKeys(key, code, alt).map(([name, keepShift]) => make(name, keepShift));
}

/**
 * Whether a press types one character: no Ctrl, Cmd or Alt (AltGr typing is typing), and not
 * Space, which pans while held, nor a key with a longer name.
 */
export function printable(press: KeyPress): boolean {
  if (typeof press.key !== "string" || press.isComposing === true) return false;
  const altGraph = altGraphHeld(press);
  if (!altGraph && (press.ctrlKey === true || press.altKey === true)) return false;
  if (press.metaKey === true) return false;
  return press.key !== " " && [...press.key].length === 1;
}
