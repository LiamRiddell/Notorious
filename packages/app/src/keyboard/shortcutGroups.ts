/**
 * @module
 * Every shortcut as Settings lists it (S-SETTINGS, Keyboard), read from the same key map the
 * shortcut dispatcher runs (ADR-0051): the rail's tool keys by the name each slot shows, then
 * each command's first key in every place it works, titled by the command's registered title.
 * Settings therefore never lists a key the board does not run, nor misses one it does. Ctrl+,
 * opens Settings itself from anywhere but a text field, an editor, a menu or a dialog.
 */
import { chordLabel, type KeyScope, parseChord } from "@notorious/commands";
import { translate } from "../language.ts";
import { shownSlots } from "../blocks/pluginRows.ts";
import { PAGE_REGISTRY } from "../pageCommands/pageCommands.ts";
import { RAIL_SLOTS, type RailSlot, TOOL_COMMAND } from "../toolSlots.ts";
import { APP_KEY_MAP } from "./appKeys.ts";
import type { KeyMap } from "./keyMap.ts";

/**
 * One shortcut: what it does, and its keys as the kit's key caps read them.
 */
export interface ShortcutRow {
  readonly title: string;
  readonly keys: string;
}

/**
 * The shortcuts that work in one place.
 */
export interface ShortcutGroup {
  readonly title: string;
  readonly rows: readonly ShortcutRow[];
}

/**
 * The shortcuts that work everywhere once a vault is open, which no board command declares.
 */
function generalGroup(): ShortcutGroup {
  return {
    title: translate("settings.shortcuts.general"),
    rows: [{ title: translate("settings.title"), keys: "Ctrl ," }],
  };
}

/**
 * The rail's tool keys, by the name each tool's slot shows for it.
 */
export function toolRows(slots: readonly RailSlot[]): ShortcutRow[] {
  const rows = slots.flatMap((slot) =>
    slot.tools.flatMap((tool): ShortcutRow[] => {
      const face = slot.face(tool);
      return face.key === undefined
        ? []
        : [{ title: face.label, keys: chordLabel(parseChord(face.key)) }];
    })
  );
  // A slot of several tools (Pen, Highlighter, Eraser) shows one face and one key for all of
  // them, so it is listed once.
  const seen = new Set<string>();
  return rows.filter((row) => {
    const identity = `${row.title}\u0000${row.keys}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

/**
 * The first key of each command whose places `where` takes, titled by the command, in the order
 * the commands declare them. The rail's tool keys are listed apart.
 */
export function commandRows(
  map: KeyMap,
  where: (scopes: readonly KeyScope[]) => boolean,
): ShortcutRow[] {
  const shown = new Map<string, ShortcutRow>();
  for (const bound of map.all()) {
    if (bound.command === TOOL_COMMAND || !where(bound.scopes)) continue;
    const title = PAGE_REGISTRY.get(bound.command)?.title;
    if (title === undefined || shown.has(title)) continue;
    shown.set(title, { title, keys: chordLabel(bound.chord) });
  }
  return [...shown.values()];
}

/**
 * Whether a key works on the board with no edit open, with something selected or not.
 */
function onBoard(scopes: readonly KeyScope[]): boolean {
  return scopes.includes("canvas") || scopes.includes("selection");
}

/**
 * Whether a key works only while a block's text is being edited.
 */
function whileEditing(scopes: readonly KeyScope[]): boolean {
  return scopes.length > 0 && scopes.every((scope) => scope === "editing");
}

/**
 * The groups Settings shows, from a key map and the rail's slots: everywhere, the tools, on a
 * board, and while editing a block's text. Titled in the language shown when it is called, so
 * it is called when Settings draws, never when the module loads.
 */
export function shortcutGroups(
  map: KeyMap = APP_KEY_MAP,
  slots: readonly RailSlot[] = shownSlots(RAIL_SLOTS),
): readonly ShortcutGroup[] {
  const groups: ShortcutGroup[] = [
    generalGroup(),
    { title: translate("settings.shortcuts.tools"), rows: toolRows(slots) },
    { title: translate("settings.shortcuts.onBoard"), rows: commandRows(map, onBoard) },
    { title: translate("settings.shortcuts.whileEditing"), rows: commandRows(map, whileEditing) },
  ];
  return groups.filter((group) => group.rows.length > 0);
}
