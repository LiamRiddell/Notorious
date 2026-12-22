/**
 * @module
 * A board's port as the arranging plugin's handlers see it (`PluginPort`), over a selection of
 * blocks some of which may be locked, recording each change written and each word said, and
 * answering each write as the test asks: changed, unchanged, or refused (null).
 */
import { messageText } from "@notorious/app/plugin";
import type { CommandCall, PluginPort } from "@notorious/app/plugin";
import { pluginPortStandIn } from "#plugin-port";

/**
 * What the port starts from: the selected blocks, which of them are locked, the selected lines and
 * how each write is answered.
 */
export interface PortStart {
  readonly selection: readonly string[];
  readonly locked?: readonly string[];
  readonly lines?: readonly string[];
  readonly answer?: { readonly changed: boolean } | null;
  readonly platform?: "windows" | "macos";
}

/**
 * A recording port: the port, the changes written and the words said.
 */
export interface RecordingPort {
  readonly port: PluginPort;
  readonly runs: (readonly CommandCall[])[];
  readonly said: string[];
}

/**
 * A port over `start`, recording what it is asked.
 */
export function arrangingPort(start: PortStart): RecordingPort {
  const runs: (readonly CommandCall[])[] = [];
  const said: string[] = [];
  const locked = new Set(start.locked ?? []);
  const free = () => start.selection.filter((id) => !locked.has(id));
  const hint = start.platform === "macos" ? "Unlock with Cmd" : "Unlock with Ctrl";
  // The port a handler sees: no plugin parts and no painting, only the selection and its edits.
  const port: PluginPort = pluginPortStandIn({
    selection: start.selection,
    connectorSelection: start.lines ?? [],
    say: (message) => void said.push(messageText(message)),
    selectionEdits: {
      unlocked: () => ({ free: free(), locked: start.selection.length - free().length }),
      // As the controller does: the unlocked ones, saying why some or all were left out.
      changeable: () => {
        const ids = free();
        if (ids.length < start.selection.length) said.push(ids.length === 0 ? hint : "skipped");
        return ids;
      },
      write: (calls) => {
        runs.push(calls);
        return Promise.resolve(start.answer === undefined ? { changed: true } : start.answer);
      },
      lockedHint: () => hint,
    },
  });
  return { port, runs, said };
}
