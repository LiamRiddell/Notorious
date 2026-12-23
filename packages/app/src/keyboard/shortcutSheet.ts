/**
 * @module
 * The keyboard shortcuts sheet's table (#185), read from the same key map the dispatcher runs, so
 * the sheet can never list a key the board does not run nor miss one it does. Each row is one
 * thing a key does: a command, or a command with one input (Bring forward is Arrange with
 * `forward`), titled by the command's registered title or, for a command whose keys do different
 * things, by what that input does. Each row has a category (the sheet's tab), its keys as the
 * platform writes them, and where its keys work (on the board, with a selection, while editing).
 * The pointer gestures, which no command binds, are listed under Navigation.
 *
 * Symbol keys are shown as the person's own keyboard writes them when the browser says
 * (`navigator.keyboard.getLayoutMap()`): `]` on a US keyboard is `$` on a French one, and the
 * sheet shows `$`. Search matches a row's title or its keys' words ("ctrl g", "lock").
 */
import {
  type Chord,
  chordLabel,
  KeyBindingError,
  type KeyPlatform,
  type KeyScope,
  parseChord,
} from "@notorious/commands";
import type { FloatingEmoji } from "@notorious/protocol";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { PAGE_REGISTRY } from "../pageCommands/pageCommands.ts";
import { RAIL_SLOTS, type RailSlot, TOOL_COMMAND } from "../toolSlots.ts";
import { commandIsShown } from "../blocks/pluginRows.ts";
import { APP_KEY_MAP } from "./appKeys.ts";
import type { BoundKey, KeyMap } from "./keyMap.ts";

/**
 * The sheet's tabs, in order.
 */
export const SHORTCUT_CATEGORIES = Object.freeze(
  [
    "Tools",
    "Edit",
    "Selection",
    "Arrange",
    "View",
    "Text",
    "Comments",
    "Navigation",
    "Accessibility",
  ] as const,
);

/**
 * One of the sheet's tabs.
 */
export type ShortcutCategory = (typeof SHORTCUT_CATEGORIES)[number];

/**
 * Where a key works, as the sheet says it.
 */
export type ShortcutContext = "board" | "selection" | "editing";

/**
 * One key of a row: as the platform writes it ("Ctrl Shift ]"), and whether it has no Ctrl or
 * Alt, so the "Single-key shortcuts" setting turns it off.
 */
export interface SheetKey {
  readonly label: string;
  readonly single: boolean;
}

/**
 * One row of the sheet.
 */
export interface SheetRow {
  /**
   * What the row does: the command and, for a command whose keys do different things, its input,
   * as one text; the key the used shortcuts are kept under.
   */
  readonly id: string;
  readonly title: string;
  readonly category: ShortcutCategory;
  /**
   * Its keys, in the order the command declares them.
   */
  readonly keys: readonly SheetKey[];
  readonly contexts: readonly ShortcutContext[];
  /**
   * A pointer gesture, which no setting turns off and nothing records as used.
   */
  readonly gesture?: boolean;
  /**
   * The person rebound this row: its keys are theirs, and the sheet marks it "Changed".
   */
  readonly changed?: boolean;
}

/**
 * The category of each command bound to a key. A command with keys that is missing here fails a
 * unit test, so a new shortcut is always placed.
 */
const CATEGORIES: ReadonlyMap<string, ShortcutCategory> = new Map<string, ShortcutCategory>([
  [TOOL_COMMAND, "Tools"],
  ["app.tool.lock", "Tools"],
  ["app.tool.slot", "Tools"],
  ["app.image.open", "Tools"],
  ["board.history.undo", "Edit"],
  ["board.history.redo", "Edit"],
  ["app.board.paste", "Edit"],
  ["app.board.paste_in_place", "Edit"],
  ["app.selection.copy", "Edit"],
  ["app.selection.copy_image", "Edit"],
  ["app.selection.cut", "Edit"],
  ["app.selection.duplicate", "Edit"],
  // Quick create from the keyboard, Alt+Shift and an arrow (#1726, K3 of ADR-0417).
  ["board.block.add_connected", "Edit"],
  // Move a mind map node among its siblings, Ctrl+PageUp and Ctrl+PageDown (#1832).
  ["board.mindmap.reorder", "Edit"],
  ["app.selection.remove", "Edit"],
  ["app.selection.clear_content", "Edit"],
  ["app.export.open", "Edit"],
  ["app.image.replace_from_clipboard", "Edit"],
  ["app.image.alt_text", "Edit"],
  ["board.selection.all", "Selection"],
  ["board.selection.invert", "Selection"],
  ["board.selection.next", "Selection"],
  ["board.selection.previous", "Selection"],
  ["board.selection.nearest", "Selection"],
  ["board.selection.children", "Selection"],
  ["board.selection.parent", "Selection"],
  ["board.selection.walk", "Selection"],
  ["app.board.escape", "Selection"],
  ["app.selection.edit", "Selection"],
  ["app.selection.rename", "Selection"],
  ["app.toolbar.focus", "Selection"],
  ["app.region.next", "Navigation"],
  ["app.region.previous", "Navigation"],
  ["app.selection.nudge", "Selection"],
  ["app.selection.font_size", "Selection"],
  ["app.selection.copy_style", "Edit"],
  ["app.selection.paste_style", "Edit"],
  ["app.text.format", "Text"],
  ["app.text.link", "Text"],
  ["app.selection.link_to", "Edit"],
  ["app.text.list", "Text"],
  ["app.text.markdown", "Text"],
  ["app.text.paste_plain", "Text"],
  ["app.style.eyedropper", "Selection"],
  ["app.selection.arrange", "Arrange"],
  ["app.selection.flip", "Arrange"],
  ["app.selection.align", "Arrange"],
  ["app.selection.distribute", "Arrange"],
  ["app.selection.frame", "Arrange"],
  ["app.selection.unwrap", "Arrange"],
  ["app.selection.lock", "Arrange"],
  ["app.selection.toggle_collapse", "Arrange"],
  ["app.selection.group", "Arrange"],
  ["app.selection.ungroup", "Arrange"],
  ["app.view.fit", "View"],
  ["app.view.fit_selection", "View"],
  ["app.view.grid", "View"],
  ["app.view.minimap", "View"],
  ["app.view.say", "View"],
  ["app.view.float_emoji", "View"],
  ["app.view.emoji_picker", "View"],
  ["app.comments.toggle", "View"],
  ["app.frames.toggle", "View"],
  ["app.view.present", "View"],
  ["app.view.toggle_chrome", "View"],
  ["app.view.zoom_in", "View"],
  ["app.view.zoom_out", "View"],
  ["app.view.zoom_to", "View"],
  ["app.view.pan", "Navigation"],
  ["app.board.back", "Navigation"],
  ["app.nav.panel", "Navigation"],
  ["app.link.follow", "Navigation"],
  ["app.menu.open", "Navigation"],
  ["app.help.shortcuts", "Navigation"],
  ["app.shortcuts.toggle", "Navigation"],
  ["app.command_bar.open", "Navigation"],
  ["app.nav.go", "Navigation"],
  ["app.nav.open", "Navigation"],
  ["app.nav.new_board", "Navigation"],
  ["app.nav.new_project", "Navigation"],
  ["app.nav.new_window", "Navigation"],
  ["app.chat.toggle", "Navigation"],
  ["app.find.open", "Navigation"],
  ["app.find.replace_open", "Navigation"],
  ["app.find.next", "Navigation"],
  ["app.find.previous", "Navigation"],
  ["app.find.select_all", "Selection"],
]);

/**
 * The category a command's keys are listed under, or undefined for one not placed yet.
 */
export function categoryOf(command: string): ShortcutCategory | undefined {
  return CATEGORIES.get(command);
}

/**
 * What one of Arrange's keys does.
 */
const ARRANGE_TITLES: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  ["front", "Bring to front"],
  ["forward", "Bring forward"],
  ["backward", "Send backward"],
  ["back", "Send to back"],
]);

/**
 * What each of the flip keys does (#163).
 */
const FLIP_TITLES: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  ["horizontal", "Flip horizontal"],
  ["vertical", "Flip vertical"],
]);

/**
 * What each of the align keys does (#1307), in the Align menu's words.
 */
const ALIGN_TITLES: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  ["left", "Align left"],
  ["center", "Align center"],
  ["right", "Align right"],
  ["top", "Align top"],
  ["middle", "Align middle"],
  ["bottom", "Align bottom"],
]);

/**
 * What each of the distribute keys does (#1307), in the Align menu's words.
 */
const DISTRIBUTE_TITLES: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  ["horizontal", "Distribute horizontally"],
  ["vertical", "Distribute vertically"],
]);

/**
 * What each of the text format keys does (#170).
 */
const FORMAT_TITLES: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  ["bold", "Bold"],
  ["italic", "Italic"],
  ["underline", "Underline"],
  ["strike", "Strikethrough"],
]);

/**
 * What each of the list keys does (#170).
 */
const LIST_TITLES: ReadonlyMap<unknown, string> = new Map<unknown, string>([
  ["bullet", "Bulleted list"],
  ["ordered", "Numbered list"],
]);

/**
 * What each of the keys 1 to 8 floats (#984), so the sheet says which key is which emoji. Typed
 * over every emoji of the fixed set, so a ninth emoji fails to compile until it is named here.
 */
const FLOAT_TITLES: Readonly<Record<FloatingEmoji, string>> = Object.freeze({
  thumbs_up: "Float a thumbs up",
  applause: "Float applause",
  party: "Float a celebration",
  laugh: "Float laughing",
  surprised: "Float surprise",
  thinking: "Float thinking",
  fire: "Float fire",
  idea: "Float an idea",
});

/**
 * A field of a key's input, or undefined.
 */
function field(input: unknown, name: string): unknown {
  return typeof input === "object" && input !== null && Object.hasOwn(input, name)
    ? Reflect.get(input, name)
    : undefined;
}

/**
 * The title of what a key does, for a command whose keys do different things; undefined for one
 * whose keys all do the same.
 */
function variantTitle(bound: BoundKey, slots: readonly RailSlot[]): string | undefined {
  const { command, input } = bound;
  // One test per command with keys that do different things; the first that matches names it.
  if (command === TOOL_COMMAND) return toolTitle(input, slots);
  // A number key picks the tool in that place of the rail (fiveStars 02).
  if (command === "app.tool.slot") return `Pick the rail's tool ${String(field(input, "place"))}`;
  if (command === "app.selection.arrange") return ARRANGE_TITLES.get(field(input, "to"));
  if (command === "app.selection.flip") return FLIP_TITLES.get(field(input, "axis"));
  if (command === "app.selection.align") return ALIGN_TITLES.get(field(input, "edge"));
  if (command === "app.selection.distribute") return DISTRIBUTE_TITLES.get(field(input, "axis"));
  if (command === "app.text.format") return FORMAT_TITLES.get(field(input, "mark"));
  if (command === "app.text.list") return LIST_TITLES.get(field(input, "list"));
  if (command === "app.text.markdown" && field(input, "format") === "code") {
    return "Code, in a note";
  }
  if (command === "board.block.add_connected") return "Create the next block beside";
  if (command === "app.selection.duplicate" && field(input, "direction") !== undefined) {
    return "Duplicate beside, in a direction";
  }
  if (command === "app.selection.nudge") {
    const step = Math.abs(Number(field(input, "x")) + Number(field(input, "y")));
    return step > 1 ? "Nudge the selection further" : "Nudge the selection";
  }
  if (command === "app.view.pan") {
    return field(input, "unit") === "viewport" ? "Move the view a screen" : "Move the view";
  }
  if (command === "app.view.float_emoji") return floatTitle(field(input, "emoji"));
  if (command === "app.view.zoom_to" && field(input, "zoom") === 1) return "Zoom to 100%";
  if (command === "app.selection.font_size") {
    return field(input, "step") === "down" ? "Decrease font size" : "Increase font size";
  }
  return undefined;
}

/**
 * The title of the key that floats `emoji`; undefined for a name outside the fixed set.
 */
function floatTitle(emoji: unknown): string | undefined {
  return typeof emoji === "string" && Object.hasOwn(FLOAT_TITLES, emoji)
    ? Reflect.get(FLOAT_TITLES, emoji)
    : undefined;
}

/**
 * A tool key's title: the name the rail's slot shows for the tool.
 */
function toolTitle(input: unknown, slots: readonly RailSlot[]): string | undefined {
  const tool = field(input, "tool");
  const variant = field(input, "variant");
  for (const slot of slots) {
    const each = slot.tools.find((candidate) => candidate === tool);
    if (each === undefined) continue;
    return slot.face(each, typeof variant === "string" ? variant : undefined).label;
  }
  return undefined;
}

/**
 * Where a key works, from its scopes.
 */
function contextsOf(scopes: readonly KeyScope[]): ShortcutContext[] {
  const contexts: ShortcutContext[] = [];
  if (scopes.includes("canvas")) contexts.push("board");
  if (scopes.includes("selection")) contexts.push("selection");
  if (scopes.includes("editing")) contexts.push("editing");
  return contexts;
}

/**
 * Whether a chord is one key with no Ctrl or Alt: a letter, digit or symbol the single-key
 * setting turns off.
 */
function singleKey(chord: Chord): boolean {
  return !chord.primary && !chord.alt && [...chord.key].length === 1;
}

/**
 * The pointer gestures, which no command binds, listed under Navigation.
 */
const GESTURES: readonly SheetRow[] = Object.freeze([
  ["Pan the board", "Space Drag"],
  ["Pan the board with the right button", "Right Drag"],
  ["Zoom at the pointer", "Ctrl Wheel"],
  ["Resize from the middle", "Alt Drag"],
  ["Follow a link while viewing or presenting", "Click"],
  ["Follow a link while editing", "Ctrl Click"],
].map(([title, keys]): SheetRow => ({
  id: `gesture:${title}`,
  title: title ?? "",
  category: "Navigation",
  keys: [{ label: keys ?? "", single: false }],
  contexts: ["board"],
  gesture: true,
})));

/**
 * What the sheet lists beyond the keys every board runs.
 */
export interface SheetOptions {
  /**
   * The keys a person rebound, by row id (`command:title`), each as the text of a chord
   * ("Ctrl+Shift+K"). A listed row shows these in place of its own and is marked changed; a chord
   * that does not read, a gesture row and an id no row has are left out, so a bad entry never
   * hides a key the board runs.
   */
  readonly rebound?: ReboundKeys;
}

/**
 * The keys a person rebound, by row id.
 */
export type ReboundKeys = ReadonlyMap<string, readonly string[]>;

/**
 * The most keys one rebound row shows, as many as a row of the default table ever holds.
 */
export const MOST_REBOUND_KEYS = 4;

/**
 * The longest chord text read, in characters; a longer one is no chord.
 */
const LONGEST_CHORD_TEXT = 40;

/**
 * A chord from its text, or undefined when the text does not read as one.
 */
function readChord(text: unknown): Chord | undefined {
  if (typeof text !== "string" || text.length > LONGEST_CHORD_TEXT) return undefined;
  try {
    return parseChord(text);
  } catch (error) {
    return fallbackWhenExpected(error, undefined, KeyBindingError);
  }
}

/**
 * The keys of a row the person rebound, as the platform writes them, with duplicates and chords
 * that do not read left out and at most `MOST_REBOUND_KEYS` kept.
 */
function reboundKeysOf(chords: unknown, platform: KeyPlatform): SheetKey[] {
  if (!Array.isArray(chords)) return [];
  const keys: SheetKey[] = [];
  for (const text of chords.slice(0, MOST_REBOUND_KEYS * 4)) {
    const chord = readChord(text);
    if (chord === undefined) continue;
    const label = chordLabel(chord, platform);
    if (!keys.some((key) => key.label === label)) keys.push({ label, single: singleKey(chord) });
  }
  return keys.slice(0, MOST_REBOUND_KEYS);
}

/**
 * The row with the person's keys in place of its own and marked changed, or the row as it is when
 * they gave none that read or the same keys it already has.
 */
function withReboundKeys(row: SheetRow, chords: unknown, platform: KeyPlatform): SheetRow {
  if (row.gesture === true) return row;
  const keys = reboundKeysOf(chords, platform);
  const same = keys.length === row.keys.length &&
    keys.every((key, at) => key.label === row.keys[at]?.label);
  return keys.length === 0 || same ? row : { ...row, keys, changed: true };
}

/**
 * What Escape does in the sheet: clear a search that holds words, else close the sheet; nothing
 * for another key or while an input method is composing, which Escape belongs to.
 */
export function escapeStep(
  key: string,
  query: string,
  composing: boolean,
): "clear" | "close" | "none" {
  if ((key !== "Escape" && key !== "Esc") || composing) return "none";
  return query === "" ? "close" : "clear";
}

/**
 * Every row of the sheet, in the order the commands declare their keys, the gestures last. Each
 * key the map holds is on exactly one row; keys of one command with one title share it. The
 * agent chat's keys are the plugin's, listed as every plugin's are.
 */
export function sheetRows(
  map: KeyMap = APP_KEY_MAP,
  platform: KeyPlatform = "windows",
  slots: readonly RailSlot[] = RAIL_SLOTS,
  options: SheetOptions = {},
): SheetRow[] {
  const rows = new Map<string, { row: SheetRow; keys: SheetKey[]; scopes: Set<KeyScope> }>();
  // One pass over the key map: each key joins the row of its command and title, which a command's
  // other keys with the same title share.
  for (const bound of map.all()) {
    const category = categoryOf(bound.command);
    const title = variantTitle(bound, slots) ?? PAGE_REGISTRY.get(bound.command)?.title;
    if (category === undefined || title === undefined) continue;
    // A key whose command is off (a plugin turned off, a tool that is not on) runs nothing, so the
    // sheet does not list it (#4001).
    if (!commandIsShown(bound.command, bound.input)) continue;
    const id = `${bound.command}:${title}`;
    const key = { label: chordLabel(bound.chord, platform), single: singleKey(bound.chord) };
    const kept = rows.get(id);
    if (kept === undefined) {
      const row = { id, title, category, keys: [], contexts: [] };
      rows.set(id, { row, keys: [key], scopes: new Set(bound.scopes) });
      continue;
    }
    if (!kept.keys.some((each) => each.label === key.label)) kept.keys.push(key);
    for (const scope of bound.scopes) kept.scopes.add(scope);
  }
  // The person's own keys, when they gave any, replace those of the rows they name.
  const rebound = options.rebound;
  const listed = [...rows.values()].map(({ row, keys, scopes }): SheetRow => {
    const kept: SheetRow = { ...row, keys, contexts: contextsOf([...scopes]) };
    return rebound === undefined || !rebound.has(kept.id)
      ? kept
      : withReboundKeys(kept, rebound.get(kept.id), platform);
  });
  return [...listed, ...GESTURES];
}

/**
 * The words of a search, lowercased, at most 8 of at most 40 characters each.
 */
function searchWords(query: string): string[] {
  return query.toLowerCase().split(/[\s+]+/).filter((word) => word !== "").slice(0, 8)
    .map((word) => word.slice(0, 40));
}

/**
 * The rows a search keeps: those whose title, keys or command hold every word of it, so
 * "ctrl g" finds Ctrl G, "lock" finds Lock or unlock and "fit" finds Zoom to fit and Zoom to
 * selection (`app.view.fit_selection`). An empty search keeps every row.
 */
export function searchRows(rows: readonly SheetRow[], query: string): SheetRow[] {
  const words = searchWords(typeof query === "string" ? query : "");
  if (words.length === 0) return [...rows];
  return rows.filter((row) => {
    const labels = row.keys.map((key) => key.label);
    const text = `${row.title} ${labels.join(" ")} ${row.id}`.toLowerCase();
    const keyWords = labels.flatMap((label) => label.toLowerCase().split(" "));
    return words.every((word) => text.includes(word) || keyWords.includes(word));
  });
}

/**
 * The tabs that hold rows, in order.
 */
export function sheetTabs(rows: readonly SheetRow[]): ShortcutCategory[] {
  return SHORTCUT_CATEGORIES.filter((category) => rows.some((row) => row.category === category));
}

/**
 * The physical key each US symbol sits on, as a keyboard event's `code` names it.
 */
const SYMBOL_CODES: ReadonlyMap<string, string> = new Map([
  ["[", "BracketLeft"],
  ["]", "BracketRight"],
  ["-", "Minus"],
  ["=", "Equal"],
  ["/", "Slash"],
  ["\\", "Backslash"],
  [".", "Period"],
  [",", "Comma"],
  [";", "Semicolon"],
  ["'", "Quote"],
  ["`", "Backquote"],
]);

/**
 * A key label with its symbol written as the person's keyboard writes it, from a layout map of
 * physical keys to characters; the label as it is when the key is not a symbol the map holds.
 */
export function onLayout(label: string, layout: ReadonlyMap<string, string> | null): string {
  if (layout === null) return label;
  const words = label.split(" ");
  const last = words.at(-1) ?? "";
  const code = SYMBOL_CODES.get(last);
  const typed = code === undefined ? undefined : layout.get(code);
  if (typed === undefined || [...typed].length !== 1 || typed.trim() === "") return label;
  return [...words.slice(0, -1), typed.toUpperCase()].join(" ");
}

/**
 * The row a key's command and input are listed on, for keeping it as used; undefined for a
 * command and input no key runs.
 */
export function rowIdOf(
  command: string,
  input: unknown,
  map: KeyMap = APP_KEY_MAP,
  slots: readonly RailSlot[] = RAIL_SLOTS,
): string | undefined {
  const bound = map.keysFor(command, input)[0];
  if (bound === undefined || categoryOf(command) === undefined) return undefined;
  const title = variantTitle(bound, slots) ?? PAGE_REGISTRY.get(command)?.title;
  return title === undefined ? undefined : `${command}:${title}`;
}
