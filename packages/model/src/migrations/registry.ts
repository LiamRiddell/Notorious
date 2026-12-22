/**
 * @module
 * The board's migration registry (#1149, ADR-0303): every step from schema 1 to the schema this
 * build writes, in order, each one file under `steps/`. Vault format 3 started every schema again
 * at 1 with no step behind it (ADR-0404 §1), so the list is empty until a step is added.
 *
 * Do not edit the two marked lines by hand. `deno task migration:new "what changes"` writes the
 * step's file, its test and its fixture, adds the import and the entry here, and raises
 * `FORMAT_VERSIONS.boardSchema`; `deno task migration:check` fails when this list and that number
 * disagree, when a step has no test, or when the chain has a gap.
 */
import type { Migration } from "./step.ts";
import board002MarkMindMapRoots from "./steps/board002MarkMindMapRoots.ts";
import board003FillBoxesFromEachBlock from "./steps/board003FillBoxesFromEachBlock.ts";
import board004StrokeOpacity from "./steps/board004StrokeOpacity.ts";
import board005TextChecklists from "./steps/board005TextChecklists.ts";
import board006RepairBoxesMovedWhileUnread from "./steps/board006RepairBoxesMovedWhileUnread.ts";
import board007PicturesAndRowFilesName from "./steps/board007PicturesAndRowFilesName.ts";
// migration:imports (the scaffold adds an import above this line)

/**
 * The registered steps, in order, each from the schema the one before reached.
 */
export const REGISTERED_STEPS: readonly Migration[] = Object.freeze([
  board002MarkMindMapRoots,
  board003FillBoxesFromEachBlock,
  board004StrokeOpacity,
  board005TextChecklists,
  board006RepairBoxesMovedWhileUnread,
  board007PicturesAndRowFilesName,
  // migration:steps (the scaffold adds a step above this line)
]);

/**
 * Every step this build knows, in order.
 */
export const BOARD_MIGRATIONS: readonly Migration[] = REGISTERED_STEPS;
