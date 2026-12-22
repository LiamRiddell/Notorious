/**
 * @module
 * The board's parts that may hold the whole screen (ADR-0396): a key pressed on the board's
 * screen goes first to a part that holds it (a presentation), and a link about to be followed goes
 * first to a part that may take it (a presentation shows the slide a link names, #1253). One
 * part's failure is handed to the page's watchdog, and the board goes on as if it held nothing.
 */
import type { PluginId } from "@notorious/plugins";
import type { KeyPress } from "../keyboard/keyPress.ts";
import type { BoardPart } from "./pagePlugin.ts";

/**
 * The first answer a board part that holds the screen gives a key press, or null while none
 * holds it, for the board's own keys to run.
 */
export function partsScreenKey(
  parts: ReadonlyMap<PluginId, BoardPart>,
  press: KeyPress,
): "handled" | "ignored" | null {
  for (const part of parts.values()) {
    try {
      const answer = part.screenKey?.(press) ?? null;
      if (answer !== null) return answer;
    } catch (error) {
      reportError(error);
    }
  }
  return null;
}

/**
 * Whether a board part took a link to `blocks` on `board`, so the board does not jump.
 */
export function partsFollow(
  parts: ReadonlyMap<PluginId, BoardPart>,
  board: string,
  blocks: readonly string[],
): boolean {
  for (const part of parts.values()) {
    try {
      if (part.follows?.(board, blocks) === true) return true;
    } catch (error) {
      reportError(error);
    }
  }
  return false;
}
