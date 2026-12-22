/**
 * @module
 * Copying, cutting and pasting lines selected alone (ADR-0447, rule C1 of ADR-0417), as the
 * reference whiteboard does: the copy holds each line with its ends freed where they are drawn, a
 * paste adds them as free lines in one change and selects them, and a cut removes them. The
 * clipboard (`boardClipboard.ts`) calls in here when no block is selected or the copy holds no
 * blocks.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTED["Lines selected, no blocks"] -->|"linesCopy"| FRAGMENT["Fragment of free lines"]
 *   FRAGMENT -->|"pasteLines: board.blocks.paste"| BOARD["Free lines, one change"]
 *   BOARD -->|"the new lines"| SELECTION["Lines selected"]
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import { type BoardFragment, type DrawnLine, linesFragment } from "@notorious/model/fragment";
import { type CommandCall, removeConnectors } from "./edits.ts";

/**
 * What the clipboard needs from the board for lines alone; each left out where the board has
 * no lines to copy.
 */
export interface LinePorts {
  readonly board: string | null;
  say(message: BoardMessage): void;
  /**
   * The lines selected, as they are drawn, with no block selected.
   */
  lines?(): readonly DrawnLine[];
  /**
   * Runs command calls as one change and answers the lines it added, or null when it was
   * refused (the refusal is shown by the port).
   */
  runForLines?(calls: readonly CommandCall[]): Promise<readonly string[] | null>;
  /**
   * Selects lines, leaving every block.
   */
  selectLines?(ids: readonly string[]): void;
  /**
   * Runs command calls as one change.
   */
  run(calls: readonly CommandCall[]): Promise<readonly string[] | null>;
}

/**
 * The fragment of the lines selected alone, or null when none is; a copy refused (every line
 * past the board's edge) says why.
 */
export function linesCopy(ports: LinePorts): BoardFragment | null {
  const lines = ports.lines?.() ?? [];
  if (lines.length === 0) return null;
  const made = linesFragment(lines, ports.board);
  if (made.ok) return made.fragment;
  ports.say(failure(made.message));
  return null;
}

/**
 * Removes the lines selected alone, as the cut's one change, once the copy is written.
 */
export function cutLines(ports: LinePorts): void {
  const ids = (ports.lines?.() ?? []).map((line) => line.connector.id);
  ports.selectLines?.([]);
  const calls = removeConnectors(ids);
  if (calls.length > 0) void ports.run(calls);
}

/**
 * Pastes a copy of lines alone with `calls`, one change, and selects the lines it added.
 */
export async function pasteLines(ports: LinePorts, calls: readonly CommandCall[]): Promise<void> {
  if (ports.runForLines === undefined) {
    await ports.run(calls);
    return;
  }
  const added = await ports.runForLines(calls);
  if (added !== null && added.length > 0) ports.selectLines?.(added);
}
