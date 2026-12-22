/**
 * @module
 * The composed plugins' parts of notes as the note's card and editor read them (`notePart.ts`): the
 * board's `BoardCall` the board screen hands its cards, the part of a plugin that is on for a card
 * at rest, drawn again as a plugin is turned on or off, and the editor parts, loaded once with the
 * note's editor for every composed plugin whatever its switch, so an edit opened after a plugin is
 * turned on finds its part ready. An edit reads the part of a plugin on when it opens; with none on
 * it is drawn with the kit's colors and asks nothing.
 *
 * `composePage` hands the parts in (`joinNoteParts`), so the note's card, which the page's
 * composition reaches through the block views, never imports the composition back.
 */
import { createContext, useSyncExternalStore } from "react";
import { type PluginId, PluginParts } from "@notorious/plugins";
import { PAGE_PLUGINS } from "../../pagePlugins.ts";
import type { BoardCall, NoteEditorPart, NotePart } from "./notePart.ts";

/**
 * How a board's notes reach the core; null where nothing answers (a card drawn alone).
 */
export const BoardCallContext = createContext<BoardCall | null>(null);

/**
 * A plugin's part of notes, as the composition hands it in.
 */
export interface NotePluginPart {
  readonly plugin: PluginId;
  readonly note: NotePart;
}

/**
 * The composed plugins that add to notes, each shown while its plugin is on.
 */
const NOTE_PLUGINS = new PluginParts<NotePluginPart>(PAGE_PLUGINS);

/**
 * The editor parts loaded, by plugin.
 */
const LOADED = new Map<PluginId, NoteEditorPart>();

/**
 * Takes the parts of notes of plugins being composed.
 */
export function joinNoteParts(parts: readonly NotePluginPart[]): void {
  NOTE_PLUGINS.join(parts);
}

/**
 * Brings in the editor part of every composed plugin that has one and is not loaded yet. A part
 * that cannot be loaded is handed to the page's watchdog, and notes are edited without it.
 */
export async function loadNoteEditorParts(): Promise<void> {
  const loading = NOTE_PLUGINS.all.flatMap((part) => {
    if (LOADED.has(part.plugin)) return [];
    return [
      part.note.editor().then(
        (loaded) => void LOADED.set(part.plugin, loaded),
        (error) => reportError(error),
      ),
    ];
  });
  await Promise.all(loading);
}

/**
 * The editor part of the first plugin that is on now and has one loaded, or undefined.
 */
export function noteEditorPart(): NoteEditorPart | undefined {
  for (const part of NOTE_PLUGINS.shown) {
    const loaded = LOADED.get(part.plugin);
    if (loaded !== undefined) return loaded;
  }
  return undefined;
}

/**
 * The first plugin that is on now and adds to notes.
 */
function shownNotePart(): NotePart | undefined {
  return NOTE_PLUGINS.shown[0]?.note;
}

/**
 * The part of the first plugin that is on and adds to notes, drawn again as a plugin is turned on
 * or off.
 */
export function useNotePart(): NotePart | undefined {
  return useSyncExternalStore(
    (listener) => NOTE_PLUGINS.onChange(listener),
    shownNotePart,
    shownNotePart,
  );
}
