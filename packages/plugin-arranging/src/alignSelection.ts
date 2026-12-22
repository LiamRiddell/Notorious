/**
 * @module
 * Aligning and distributing the selection from the keyboard (#1307), run by the arranging
 * plugin's handlers on the board's port (ADR-0376), in the app and the story harness alike.
 * The reference whiteboard's and a design tool's keys run `app.selection.align` (Alt+A, D, W, S, H
 * and V) and
 * `app.selection.distribute` (Alt+Shift+H and V), which send the toolbar Align menu's own `board.block.align` and `board.block.distribute`
 * for the blocks that may move, as one change and one undo step. A block locked in place stays
 * and the others line up to it (#1737); for distribute it is left out and the status line says
 * so, as every other action on a selection does; too few blocks to line
 * up says so in the words the menu dims its rows with, and sends nothing.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Alt+A, D, W, S, H, V"] --> FREE{"Blocks that may move"}
 *   SPACE["Alt+Shift+H, V"] --> FREE
 *   FREE -->|"none, all locked"| HINT["How to unlock"]
 *   FREE -->|"fewer than two, or three"| FEW["Select two (three) or more blocks"]
 *   FREE -->|"enough"| CALL["board.block.align or .distribute, one change"]
 * ```
 */
import { failure } from "@notorious/app/plugin";
import {
  type CommandCall,
  lockedSkipped,
  type PluginPort,
  translate as translateCore,
} from "@notorious/app/plugin";
import { translate } from "./arrangingWords.ts";
import type { AlignEdge, DistributeAxis } from "./alignPlans.ts";

/**
 * The fewest blocks align lines up, as `board.block.align` asks.
 */
export const ALIGN_LEAST = 2;

/**
 * The fewest blocks distribute spaces out, as `board.block.distribute` asks.
 */
export const DISTRIBUTE_LEAST = 3;

/**
 * What the status line says when too few blocks may move to align: two or more.
 */
export function selectTwoOrMore(): string {
  return translate("bar.selectTwoOrMore");
}

/**
 * What the status line says when too few blocks may move to distribute: the words the Align
 * menu dims its distribute rows with.
 */
export function selectThreeOrMore(): string {
  return translateCore("bar.selectThreeOrMore");
}

/**
 * The blocks of the selection that may move, or null after saying why there are too few: the
 * unlock hint when locked blocks are what is missing, and `few` otherwise. Nothing is said with
 * nothing selected.
 */
function movable(port: PluginPort, least: number, few: () => string): readonly string[] | null {
  if (port.selection.length === 0) return null;
  const { free, locked } = port.selectionEdits.unlocked();
  if (free.length < least) {
    port.say(failure(locked > 0 ? port.selectionEdits.lockedHint() : few()));
    return null;
  }
  if (locked > 0) port.say(failure(lockedSkipped()));
  return free;
}

/**
 * The call that lines `ids` up on `edge`, as the Align menu's row sends it.
 */
export function alignCall(ids: readonly string[], edge: AlignEdge): CommandCall {
  return { command: "board.block.align", input: { ids: [...ids], edge } };
}

/**
 * The call that spaces `ids` evenly along `axis`, as the Align menu's row sends it.
 */
export function distributeCall(ids: readonly string[], axis: DistributeAxis): CommandCall {
  return { command: "board.block.distribute", input: { ids: [...ids], axis } };
}

/**
 * Lines the selection's blocks that may move up on `edge` as one change.
 */
export async function alignSelection(port: PluginPort, edge: AlignEdge): Promise<void> {
  // A locked block lines the others up to it (#1737), so it is sent along, staying put.
  const { free, locked } = port.selectionEdits.unlocked();
  if (port.selection.length > 0 && locked > 0 && free.length > 0) {
    await port.selectionEdits.write([alignCall(port.selection, edge)]);
    return;
  }
  const ids = movable(port, ALIGN_LEAST, selectTwoOrMore);
  if (ids !== null) await port.selectionEdits.write([alignCall(ids, edge)]);
}

/**
 * Spaces the selection's blocks that may move evenly along `axis` as one change.
 */
export async function distributeSelection(
  port: PluginPort,
  axis: DistributeAxis,
): Promise<void> {
  const ids = movable(port, DISTRIBUTE_LEAST, selectThreeOrMore);
  if (ids !== null) await port.selectionEdits.write([distributeCall(ids, axis)]);
}
