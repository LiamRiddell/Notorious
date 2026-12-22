/**
 * @module
 *
 * The keys a command declares (#156, ADR-0051). A command may carry key bindings, each a chord
 * written as on Windows ("Ctrl+Shift+Z", "Shift+1", "V", "Escape"), the scopes it applies in, the
 * input the command runs with for that key, and whether holding the key runs it again. The app's
 * shortcut dispatcher builds its lookup from these declarations, so a key reaches nothing the
 * registry does not have, and the palette and the menus show the same keys.
 *
 * Ctrl stands for the platform's main modifier: Ctrl on Windows and Linux, Cmd on macOS; Alt is
 * Option on macOS. Ctrl and Alt together are refused, because Windows reports AltGr as Ctrl+Alt
 * and such a binding would steal characters on many keyboard layouts (app-flows.md, section 13),
 * but for Ctrl+Alt+C, V, M and T, the reference whiteboard's copy and paste of a style (#127,
 * ADR-0183) and its comment and timer keys (#1907, #1908, ADR-0183's addendum), Ctrl+Alt+A, the
 * reference whiteboard's alt text key for an image (#1898, ADR-0483), and Ctrl+Alt+1 to 7, the
 * reference whiteboard's doc block types (#1839, ADR-0467), which the page reads by the key's place
 * and never while AltGr is held (a digit key also only where it types its own digit).
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["keys: Ctrl+Shift+Z"] --> PARSE["parseChord"]
 *   PARSE -->|"one key, known modifiers, never Ctrl with Alt"| CHORD["Chord"]
 *   CHORD --> ID["chordId: the lookup key"]
 *   CHORD --> LABEL["chordLabel: Ctrl Shift Z, or the macOS symbols"]
 *   CHORD --> CHECK["keyConflicts: one meaning per scope"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";

/**
 * The three key contexts: an inline editor has focus, something is selected and no editor is
 * open, or nothing is selected and no editor is open. A key has one meaning in each.
 */
export const KEY_SCOPES = Object.freeze(["editing", "selection", "canvas"] as const);

/**
 * One key context.
 */
export type KeyScope = (typeof KEY_SCOPES)[number];

/**
 * Where a binding applies: one scope, `board` for both scopes without an editor, or `always`.
 */
export type KeyWhen = KeyScope | "board" | "always";

/**
 * One key a command declares.
 */
export interface KeyBinding {
  /**
   * The chord as on Windows: modifiers (Ctrl, Alt, Shift) and one key, joined by `+`, such as
   * `Ctrl+Shift+Z`, `Shift+1`, `Ctrl+=`, `Ctrl++` or `F10`.
   */
  readonly keys: string;
  /**
   * The scopes the binding applies in.
   */
  readonly when: KeyWhen;
  /**
   * The command's input for this key, read against the command's schema when the command is
   * registered. An empty object when not given.
   */
  readonly input?: unknown;
  /**
   * Whether a key held down runs the command again on each repeat (nudges, zoom, undo). Tool
   * keys and toggles run once per press.
   */
  readonly repeat?: boolean;
  /**
   * Whether the key is the browser's own clipboard key (Ctrl with C, X or V): the dispatcher
   * leaves it to the page, so the browser makes its `copy`, `cut` or `paste` event, which carries
   * the system clipboard with no permission asked, and the page's clipboard listener runs the
   * command from that event (ADR-0069). The key is still shown beside the command everywhere.
   */
  readonly native?: boolean;
  /**
   * The input field the key fills with the one selected block's id when it runs (ADR-0428):
   * a key needs no id of its own, and an agent still passes the field over MCP. Only for a
   * binding `when` "selection"; a key pressed with none or several blocks selected is refused.
   */
  readonly target?: string;
}

/**
 * A stand-in id the registry checks a targeted binding's input with, since its target field is
 * filled only when the key runs.
 */
export const TARGET_STAND_IN = "selected-block";

/**
 * The field names a binding may target: a plain name, never one of an object's own.
 */
const TARGET_NAME = /^[a-z][A-Za-z]{0,31}$/;

/**
 * A binding's input as the registry checks it: with its target field filled by the stand-in id.
 * Refuses a target on a binding not `when` "selection", and a target that is not a plain name.
 */
export function checkedBindingInput(binding: KeyBinding): unknown {
  const input = binding.input ?? {};
  const target = binding.target;
  if (target === undefined) return input;
  if (binding.when !== "selection") {
    throw new ArgumentError({ message: "a targeted key must be a selection key", part: "core" });
  }
  if (!TARGET_NAME.test(target) || target in Object.prototype || target === "prototype") {
    throw new ArgumentError({ message: "a key's target is not a field name", part: "core" });
  }
  const given = typeof input === "object" && input !== null ? input : {};
  return { ...given, [target]: TARGET_STAND_IN };
}

/**
 * A chord read from a binding or a key press: the main modifier (Ctrl, or Cmd on macOS), Alt
 * (Option), Shift, and the one key.
 */
export interface Chord {
  readonly primary: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  /**
   * The key: an uppercase Latin letter, a digit, a symbol, or a named key such as `Escape`.
   */
  readonly key: string;
}

/**
 * A binding, or a command with its bindings, that cannot be read or registered, with the reason.
 * It is thrown only as the registry is built.
 */
export class KeyBindingError extends ArgumentError {
  constructor(message: string) {
    super({ message });
    this.name = "KeyBindingError";
  }
}

/**
 * The named keys a chord may end in, by their `KeyboardEvent.key` names.
 */
export const NAMED_KEYS: ReadonlySet<string> = new Set([
  "Escape",
  "Enter",
  "Tab",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "ContextMenu",
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
]);

/**
 * The symbol keys a chord may end in. They are matched by the character typed, so Shift is not
 * part of a symbol's chord: on a US keyboard `+` needs Shift and on a German one it does not.
 */
export const SYMBOL_KEYS: ReadonlySet<string> = new Set([
  "=",
  "+",
  "-",
  "[",
  "]",
  "/",
  "\\",
  ".",
  ",",
  ";",
  "'",
  "`",
  "?",
]);

/**
 * The symbol keys a chord may hold Shift on: the brackets, the full stop and the comma. Shift
 * with one types a brace or an angle bracket, which no chord names, so the press is matched by
 * its physical key with Shift kept, and `Ctrl+Shift+]` (#191, ADR-0077) and `Ctrl+Shift+.`
 * (#217) reach the board on any layout that has the key.
 */
export const SHIFTED_SYMBOL_KEYS: ReadonlySet<string> = new Set(["[", "]", ".", ","]);

/**
 * The longest chord text accepted.
 */
const MAX_CHORD_LENGTH = 32;

/**
 * The keys a chord may hold with Ctrl and Alt together, as the reference whiteboard's: C and V, the
 * copy and paste of a style (#127, ADR-0183), M, which adds a comment (#1907), and T, which sets
 * the timer (#1908), the last two by the addendum to ADR-0183, A, which opens an image's alt text
 * (#1898, ADR-0483), and 1 to 7, the doc block types (#1839, ADR-0467). Each
 * is read by the key's place and never while AltGr is held, so the µ, < or § that AltGr+M types on a
 * German, Hungarian or Croatian layout still types; a digit is a command only where its key types
 * that digit, so the ~, #, {, [, |, ` and @ that AltGr+2 to 7 type on French, Belgian, Spanish,
 * German and Nordic layouts still type.
 */
export const CTRL_ALT_KEYS: ReadonlySet<string> = new Set([
  "A",
  "C",
  "V",
  "M",
  "T",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
]);

/**
 * The modifier words a chord may hold, by the field they set.
 */
const MODIFIERS: ReadonlyMap<string, "primary" | "alt" | "shift"> = new Map([
  ["Ctrl", "primary"],
  ["Alt", "alt"],
  ["Shift", "shift"],
]);

/**
 * The key a chord's last part names, or undefined when it names none.
 */
function chordKey(part: string): string | undefined {
  if (/^[A-Z]$/.test(part) || /^[0-9]$/.test(part)) return part;
  if (SYMBOL_KEYS.has(part) || NAMED_KEYS.has(part)) return part;
  return undefined;
}

/**
 * The parts of a chord's text: the modifiers, then the key, which may itself be `+`.
 */
function chordParts(text: string): string[] {
  if (text.endsWith("++")) return [...text.slice(0, -2).split("+").filter((part) => part), "+"];
  return text === "+" ? ["+"] : text.split("+");
}

/**
 * Reads a chord written as on Windows, or throws a KeyBindingError: one key, each modifier at
 * most once, never Ctrl with Alt, and no Shift on a symbol key but those SHIFTED_SYMBOL_KEYS names.
 */
export function parseChord(text: unknown): Chord {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_CHORD_LENGTH) {
    throw new KeyBindingError("a chord is 1 to 32 characters");
  }
  const parts = chordParts(text);
  const key = chordKey(parts.at(-1) ?? "");
  if (key === undefined) throw new KeyBindingError(`${JSON.stringify(text)} names no key`);
  const held = { primary: false, alt: false, shift: false };
  for (const word of parts.slice(0, -1)) {
    const field = MODIFIERS.get(word);
    if (field === undefined || held[field]) {
      throw new KeyBindingError(`${JSON.stringify(text)} has an unknown or repeated modifier`);
    }
    held[field] = true;
  }
  // AltGr arrives as Ctrl and Alt on Windows, so a binding there would fire while typing; only
  // the keys of CTRL_ALT_KEYS (ADR-0183 and its addendum) are let through, read by the key's
  // place and never while AltGr is held.
  if (held.primary && held.alt && (held.shift || !CTRL_ALT_KEYS.has(key))) {
    throw new KeyBindingError(`${JSON.stringify(text)} uses Ctrl with Alt, which AltGr sends`);
  }
  if (held.shift && SYMBOL_KEYS.has(key) && !SHIFTED_SYMBOL_KEYS.has(key)) {
    throw new KeyBindingError(`${JSON.stringify(text)} puts Shift on a symbol, read as typed`);
  }
  return { ...held, key };
}

/**
 * A chord as one string, the dispatcher's lookup key: `Ctrl+Alt+Shift+KEY` in that order with
 * the modifiers it holds.
 */
export function chordId(chord: Chord): string {
  const parts = [
    chord.primary ? "Ctrl" : "",
    chord.alt ? "Alt" : "",
    chord.shift ? "Shift" : "",
    chord.key,
  ];
  return parts.filter((part) => part !== "").join("+");
}

/**
 * Whether a chord types a character with no Ctrl or Alt: a letter, digit or symbol, with or
 * without Shift. The "Single-key shortcuts" preference turns these off.
 */
export function singleCharacter(chord: Chord): boolean {
  return !chord.primary && !chord.alt && !NAMED_KEYS.has(chord.key);
}

/**
 * The platforms a chord is shown for.
 */
export type KeyPlatform = "windows" | "macos";

/**
 * How macOS writes each modifier and a few named keys.
 */
const MAC_WORDS: ReadonlyMap<string, string> = new Map([
  ["Ctrl", "⌘"],
  ["Alt", "⌥"],
  ["Shift", "⇧"],
  ["Enter", "↩"],
  ["Backspace", "⌫"],
  ["Delete", "⌦"],
  ["Escape", "Esc"],
  ["PageUp", "PgUp"],
  ["PageDown", "PgDn"],
]);

/**
 * How Windows writes a few keys whose event names are long.
 */
const WINDOWS_WORDS: ReadonlyMap<string, string> = new Map([
  ["Escape", "Esc"],
  ["ArrowLeft", "Left"],
  ["ArrowRight", "Right"],
  ["ArrowUp", "Up"],
  ["ArrowDown", "Down"],
  ["ContextMenu", "Menu"],
  ["PageUp", "PgUp"],
  ["PageDown", "PgDn"],
]);

/**
 * A chord as the kit's key caps read it, words separated by spaces: `Ctrl Shift Z` on Windows,
 * the symbols on macOS (`⌘ ⇧ Z`).
 */
export function chordLabel(chord: Chord, platform: KeyPlatform = "windows"): string {
  const words = chordId(chord).split(/\+(?!$)/);
  const table = platform === "macos" ? MAC_WORDS : WINDOWS_WORDS;
  return words.map((word) => table.get(word) ?? word).join(" ");
}

/**
 * The one formatter (design specification 4.5.6, #1699): the key caps a person sees for a binding
 * written as on Windows (`Shift+Ctrl+Z` reads `Ctrl Shift Z`), one cap per key, the modifiers in
 * the fixed order Ctrl, Alt, Shift and then the key, capitalized as the key is printed. Menus,
 * tooltips, the palette and the shortcuts sheet all read it. A text that is not a chord is refused
 * with a KeyBindingError, as `parseChord` refuses it.
 */
export function formatShortcut(keys: string, platform: KeyPlatform = "windows"): string {
  return chordLabel(parseChord(keys), platform);
}

/**
 * How a key is said in full, for a screen reader.
 */
const SPOKEN_KEYS: ReadonlyMap<string, string> = new Map([
  ["PageUp", "Page Up"],
  ["PageDown", "Page Down"],
  ["ArrowLeft", "Left Arrow"],
  ["ArrowRight", "Right Arrow"],
  ["ArrowUp", "Up Arrow"],
  ["ArrowDown", "Down Arrow"],
  ["ContextMenu", "Menu"],
  ["+", "Plus"],
  ["-", "Minus"],
  [",", "Comma"],
  [".", "Period"],
]);

/**
 * A chord said in full for assistive technology, the modifiers in the same fixed order: `Control
 * Shift Z`, never the abbreviated caps (the label of the control carries it, with the caps drawn
 * aria-hidden).
 */
export function spokenShortcut(chord: Chord): string {
  const parts = [
    chord.primary ? "Control" : "",
    chord.alt ? "Alt" : "",
    chord.shift ? "Shift" : "",
    SPOKEN_KEYS.get(chord.key) ?? chord.key,
  ];
  return parts.filter((part) => part !== "").join(" ");
}

/**
 * The scopes a binding's `when` covers.
 */
export function scopesOf(when: KeyWhen): readonly KeyScope[] {
  if (when === "always") return KEY_SCOPES;
  if (when === "board") return ["selection", "canvas"];
  return [when];
}

/**
 * A binding with the command it runs, for checking a whole key map.
 */
export interface NamedBinding {
  readonly command: string;
  readonly binding: KeyBinding;
}

/**
 * Every clash among bindings, as messages: two bindings with the same chord in a scope they
 * share. A key has one meaning per scope.
 */
export function keyConflicts(bindings: readonly NamedBinding[]): string[] {
  const seen = new Map<string, string>();
  const conflicts: string[] = [];
  for (const { command, binding } of bindings) {
    const id = chordId(parseChord(binding.keys));
    for (const scope of scopesOf(binding.when)) {
      const slot = `${scope} ${id}`;
      const other = seen.get(slot);
      if (other !== undefined) conflicts.push(`${id} in ${scope}: ${other} and ${command}`);
      else seen.set(slot, command);
    }
  }
  return conflicts;
}
