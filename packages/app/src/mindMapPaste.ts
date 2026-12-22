/**
 * @module
 * Paste as mind map (#1833, mind-map.md section 14): a pasted nested list that reads as one outline
 * (`pastedOutline`) offers a chip beside what the paste made, and choosing it replaces the note the
 * paste made with the whole map `board.mindmap.add` makes from the same text, as one change, so one
 * undo brings the note back. The command reads the list, never runs it, and refuses a second root,
 * a level skipped or a limit passed by name, which leaves the note as the paste made it; the chip
 * is offered only for a list the command takes. People and agents make a map with the same command.
 *
 * ```mermaid
 * flowchart LR
 *   PASTE["A nested list pasted as a note"] --> CHIP["Chip: Paste as a mind map"]
 *   CHIP -->|"chosen"| ONE["One change: remove the note, board.mindmap.add"]
 *   ONE --> MAP["The map, its root selected"]
 *   ONE -->|"refused"| KEPT["Refused by name, the note kept"]
 * ```
 */
import type { BoardMessage } from "./boardMessage.ts";
import { mindMapPasteCalls, type MindMapPastePlace } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import type { EditAction } from "./editing/editController/editTypes.ts";

/**
 * What the replacement needs of the board's clipboard ports.
 */
export interface MindMapPastePorts {
  run(calls: readonly CommandCall[]): Promise<readonly string[] | null>;
  selectAndShow(ids: readonly string[]): void;
  say(message: BoardMessage, action?: EditAction): void;
}

/**
 * Replaces the note `pasted` with the mind map of `outline`, as one change, and selects the root.
 * A refusal changes nothing; the command's reason is said.
 */
export async function replaceWithMindMap(
  ports: MindMapPastePorts,
  pasted: readonly string[],
  outline: string,
  place: MindMapPastePlace,
): Promise<void> {
  const created = await ports.run(mindMapPasteCalls(pasted, outline, place));
  const root = created?.[0];
  if (root !== undefined) ports.selectAndShow([root]);
}
