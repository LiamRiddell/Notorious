/**
 * @module
 * The board's keys wired to its screen (#156): the dispatcher's host over a `BoardPort` and the
 * page's command runner, shared by the board screen and the Storybook harness so a story presses
 * exactly what the app presses. The scope is the editing scope while an edit is open or a text
 * field has focus, the selection scope while something is selected, and the canvas scope
 * otherwise.
 */
import { type BoardMessage, failure } from "../boardMessage.ts";
import type { KeyScope } from "@notorious/commands";
import type { BoardPort } from "../pageCommands/pageCommandTypes.ts";
import type { PageCommands } from "../pageCommands/pageCommands.ts";
import { APP_KEY_MAP } from "./appKeys.ts";
import type { KeyMap } from "./keyMap.ts";
import { currentPlatform } from "./keyPress.ts";
import { listenForShortcuts, type ShortcutHost } from "./shortcutDispatcher.ts";
import { rowIdOf } from "./shortcutSheet.ts";
import { useUsedShortcuts } from "./usedShortcuts.ts";
import { translate } from "../language.ts";

/**
 * What the board's keys read beyond the board: the "Single-key shortcuts" preference, and where
 * a refused command's message goes.
 */
export interface BoardKeyOptions {
  readonly singleKeys: () => boolean;
  readonly say: (message: BoardMessage) => void;
  readonly map?: KeyMap;
}

/**
 * The key scope of the board now: editing, the selection's (blocks or connectors selected) or
 * the canvas's.
 */
export function boardScope(
  port: Pick<BoardPort, "editing" | "selection" | "connectorSelection">,
  typing: boolean,
): KeyScope {
  if (typing || port.editing) return "editing";
  // Selected connectors take the selection's keys too, Delete among them (#44).
  const selected = port.selection.length > 0 || port.connectorSelection.length > 0;
  return selected ? "selection" : "canvas";
}

/**
 * A key's input with its target field filled by the one selected block's id (ADR-0428): as it
 * is with no target, and null when none or several blocks are selected, which the key refuses.
 */
export function targetedInput(
  input: unknown,
  target: string | undefined,
  selection: readonly string[],
): unknown {
  if (target === undefined) return input;
  const [only] = selection;
  if (selection.length !== 1 || only === undefined) return null;
  const given = typeof input === "object" && input !== null ? input : {};
  return { ...given, [target]: only };
}

/**
 * The dispatcher's host for a board's screen.
 */
export function boardShortcuts(
  port: BoardPort,
  commands: PageCommands,
  options: BoardKeyOptions,
): ShortcutHost {
  return {
    map: options.map ?? APP_KEY_MAP,
    platform: currentPlatform(),
    context: (typing) => ({
      scope: boardScope(port, typing),
      busy: port.busy,
      nudging: port.nudging,
      singleKeys: options.singleKeys(),
      canTypeInto: () => port.canTypeInto(),
      // A key with a target is asked about with the selected block's id in it, as it will run
      // (ADR-0428); with none or several selected it stays available, so the run says why.
      available: (command, input, target) =>
        commands.available(command, targetedInput(input, target, port.selection) ?? input) ||
        (target !== undefined && port.selection.length !== 1),
    }),
    run: (action) => {
      if (action.kind === "type") {
        commands.typeInto(action.text);
        return;
      }
      try {
        // The key goes with the run, so a held nudge hears it come up (#1398).
        const asked = { repeat: action.repeat === true };
        const input = targetedInput(action.input, action.target, port.selection);
        if (input === null) return options.say(failure(translate("keys.target.oneBlock")));
        commands.run(
          action.command,
          input,
          action.key === undefined ? asked : { ...asked, key: action.key },
        );
        // A shortcut run by key is drawn as used on the shortcuts sheet (#185).
        const row = rowIdOf(action.command, action.input, options.map ?? APP_KEY_MAP);
        if (row !== undefined) useUsedShortcuts.getState().use(row);
      } catch (error) {
        options.say(failure(error instanceof Error ? error.message : String(error)));
      }
    },
    native: (command) => port.clipboardKey(command),
    // A plugin's board editor takes its keys first: a table's selected cell's (#1409, ADR-0389).
    ownKey: (press) => port.editorKey?.(press) === true,
    // The block header's buttons, reached by Tab from the selected block (§3.4).
    headerKey: (press, target) => port.headerKey?.(press, target) === true,
    // A plugin's part that holds the whole screen takes every key first (ADR-0396).
    screenKey: (press) => port.screenKey?.(press) ?? null,
  };
}

/**
 * Listens to the board's keys for as long as the board is on screen; answers the stop.
 */
export function listenToBoardKeys(
  port: BoardPort,
  commands: PageCommands,
  options: BoardKeyOptions,
): () => void {
  return listenForShortcuts(boardShortcuts(port, commands, options));
}
