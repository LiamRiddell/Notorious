/**
 * @module
 * What one key press does on the board (#156, ADR-0051), decided without the page: the dispatcher
 * reads the press and the board's state, and this answers the command to run, the text to type
 * into the one selected sticky, a held key to swallow, or nothing. The rules, in order:
 *
 * 1. A press during an IME composition is the IME's; with one sticky (a kind that edits on
 *    typing) selected and no editor open, its first press (`isComposing`, `Process` or a dead
 *    key) opens the sticky with its text selected, so what the composition makes replaces it
 *    (#124).
 * 2. While a gesture is under way (outside an editor), Escape with any modifiers, or undo or redo,
 *    stops it and does nothing else; every other key waits. A held arrow nudge (#1398) is such a
 *    gesture, but for the arrows, which add to it.
 * 3. Type-to-edit: with one sticky (a kind that edits on typing) selected and no editor open, a
 *    printable key starts editing it, ahead of the single-letter keys, except Shift with a digit
 *    (the zoom keys) and a held key repeating, which never opens it again (#124).
 * 4. Otherwise the key bound to the press's chord in the scope, if any. A held key runs again
 *    only when its binding repeats; with "Single-key shortcuts" off, a key without Ctrl or Alt
 *    runs nothing; and a command that cannot run now (Enter with two blocks selected) leaves the
 *    key to the page.
 */
import { heldKeyName } from "@notorious/canvas";
import { type KeyPlatform, type KeyScope, singleCharacter } from "@notorious/commands";
import type { BoundKey, KeyMap } from "./keyMap.ts";
import { ctrlAltChord, type KeyPress, pressChords, printable } from "./keyPress.ts";

/**
 * The command that steps back: it stops a gesture first.
 */
export const ESCAPE_COMMAND = "app.board.escape";

/**
 * The command the arrows run with a selection: held, they add to the nudge showing (#1398).
 */
const NUDGE_COMMAND = "app.selection.nudge";

/**
 * The commands whose keys stop a gesture rather than run mid-gesture.
 */
const HISTORY_COMMANDS: ReadonlySet<string> = new Set(["board.history.undo", "board.history.redo"]);

/**
 * The board's state as a key press reads it.
 */
export interface KeyContext {
  readonly scope: KeyScope;
  /**
   * A drag, resize, marquee, pan or connector is under way.
   */
  readonly busy: boolean;
  /**
   * A held arrow nudge is showing (#1398): the arrows add to it, Escape, undo and redo drop it,
   * and every other key waits for it to land. Not held when left out.
   */
  readonly nudging?: boolean;
  /**
   * The "Single-key shortcuts" preference: off, keys without Ctrl or Alt run nothing.
   */
  readonly singleKeys: boolean;
  /**
   * Whether a printable key typed now opens an edit of the one selected block.
   */
  canTypeInto(): boolean;
  /**
   * Whether a command can run now with an input.
   */
  available(command: string, input: unknown, target?: string): boolean;
}

/**
 * What a key press does.
 */
export type KeyAction =
  | {
    readonly kind: "command";
    readonly command: string;
    readonly input: unknown;
    /**
     * Whether the press is the system repeating a held key, which a command may run less often
     * (a duplicate at most every 150 ms).
     */
    readonly repeat?: boolean;
    /**
     * The key pressed, as `heldKeyName` names it, so a command held while the key is down (an
     * arrow nudge, #1398) hears it come up.
     */
    readonly key?: string;
    /**
     * The input field the one selected block's id fills before the command runs (ADR-0428).
     */
    readonly target?: string;
  }
  | { readonly kind: "type"; readonly text: string }
  | { readonly kind: "held" }
  /**
   * The browser's own clipboard key (KeyBinding.native): left to the page, which makes its
   * clipboard event, but named so the board knows which key made it (Ctrl+Shift+V, #129).
   */
  | { readonly kind: "native"; readonly command: string };

/**
 * The first key bound to one of the press's chords in a scope.
 */
function boundKey(
  press: KeyPress,
  map: KeyMap,
  scope: KeyScope,
  platform: KeyPlatform,
): BoundKey | undefined {
  for (const chord of pressChords(press, platform)) {
    const bound = map.find(scope, chord);
    if (bound !== undefined) return bound;
  }
  return undefined;
}

/**
 * During a gesture: Escape with any modifiers held (Shift locks an axis, Ctrl turns snapping
 * off), or undo or redo, step back, which stops the gesture first.
 */
function duringGesture(
  press: KeyPress,
  map: KeyMap,
  context: KeyContext,
  platform: KeyPlatform,
): KeyAction | undefined {
  const stop: KeyAction = { kind: "command", command: ESCAPE_COMMAND, input: {} };
  if (press.key === "Escape") return stop;
  const bound = boundKey(press, map, context.scope, platform);
  return bound !== undefined && HISTORY_COMMANDS.has(bound.command) ? stop : undefined;
}

/**
 * Whether a press waits for, or stops, what is under way: a pointer gesture, or a held arrow
 * nudge (#1398) for every key but the arrows that add to it.
 */
function holdsKeys(
  press: KeyPress,
  map: KeyMap,
  context: KeyContext,
  platform: KeyPlatform,
): boolean {
  if (context.scope === "editing") return false;
  if (context.busy) return true;
  if (context.nudging !== true) return false;
  return boundKey(press, map, context.scope, platform)?.command !== NUDGE_COMMAND;
}

/**
 * Whether a printable press goes into the one selected block: Shift with a digit keeps its
 * board meaning (zoom), and so does any key with Ctrl or Alt, which never prints. A bound Ctrl+Alt
 * chord (Ctrl+Alt+C, V, M, T or a digit 1 to 7) is a chord, not typing, unless the event says AltGr
 * is held: Windows sends AltGr as Ctrl and Alt, and only `ctrlAltChord` can tell the two apart (#3276).
 */
function typesIntoSelection(
  press: KeyPress,
  bound: BoundKey | undefined,
  context: KeyContext,
  platform: KeyPlatform,
): boolean {
  if (context.scope !== "selection" || !context.singleKeys || !printable(press)) return false;
  if (press.repeat === true) return false;
  if (bound !== undefined && ctrlAltChord(press, platform) !== null) return false;
  const zoomKey = bound !== undefined && bound.chord.shift && /^[0-9]$/.test(bound.chord.key);
  return !zoomKey && context.canTypeInto();
}

/**
 * The keys an IME or a dead key sends before the character it makes: a press during a
 * composition, `Process`, or `Dead`.
 */
const COMPOSING_KEYS: ReadonlySet<string> = new Set(["Process", "Dead"]);

/**
 * Whether a press belongs to a composition or a dead key, which the board never reads as a key.
 */
function composing(press: KeyPress): boolean {
  return press.isComposing === true || COMPOSING_KEYS.has(press.key);
}

/**
 * Whether a composition's first press opens the one selected block, its text selected for the
 * composition to replace: as typing would, with no Ctrl, Cmd or Alt held and no repeat.
 */
function composesIntoSelection(press: KeyPress, context: KeyContext): boolean {
  if (context.scope !== "selection" || !context.singleKeys || press.repeat === true) return false;
  if (press.metaKey === true || (press.ctrlKey === true && !press.altKey)) return false;
  return context.canTypeInto();
}

/**
 * What a key press does on the board, or undefined when the board does nothing with it.
 */
export function resolveKey(
  press: KeyPress,
  map: KeyMap,
  context: KeyContext,
  platform: KeyPlatform = "windows",
): KeyAction | undefined {
  if (composing(press)) {
    return composesIntoSelection(press, context) ? { kind: "type", text: "" } : undefined;
  }
  if (holdsKeys(press, map, context, platform)) return duringGesture(press, map, context, platform);
  const bound = boundKey(press, map, context.scope, platform);
  if (typesIntoSelection(press, bound, context, platform)) return { kind: "type", text: press.key };
  if (bound === undefined) return undefined;
  // The browser's clipboard keys make its own event, which the board's clipboard listener runs.
  if (bound.native) return { kind: "native", command: bound.command };
  if (!context.singleKeys && singleCharacter(bound.chord)) return undefined;
  // A held tool key changes the tool once; the repeats are swallowed, not typed anywhere.
  if (press.repeat === true && !bound.repeat) return { kind: "held" };
  if (!context.available(bound.command, bound.input, bound.target)) return undefined;
  return {
    kind: "command",
    command: bound.command,
    input: bound.input,
    ...(press.repeat === true ? { repeat: true } : {}),
    key: heldKeyName(press.code ?? "", press.key),
    ...(bound.target === undefined ? {} : { target: bound.target }),
  };
}
