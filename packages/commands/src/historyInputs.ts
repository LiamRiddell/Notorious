/**
 * @module
 * The inputs of a board's restore and of undoing one writer's changes (#454, #456, ADR-0244,
 * ADR-0245). The history plugin declares the four commands that take them
 * (`@notorious/plugin-history`, ADR-0378); the inputs stay here, the core's, because the core
 * reads them before it asks the history worker for a plan, as it reads the render inputs before
 * it asks a window for a picture (ADR-0375).
 */
import { number, object, oneOf, optional, text } from "./schema.ts";
import { BOARD_ID_PATTERN, MAX_NAME, MAX_UNDO_SINCE, WRITER_KINDS } from "@notorious/protocol";

/**
 * What restoring a board takes: the board, and the point in its history, by a change's number or
 * by a time (#454, ADR-0244). The core refuses one given both or neither.
 */
export const BOARD_RESTORE_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
  index: optional(
    number({
      min: -1,
      max: Number.MAX_SAFE_INTEGER,
      whole: true,
      description: "The change to go back to, counting from 0; -1 is before the first change",
    }),
  ),
  time: optional(
    number({
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
      description: "A time in milliseconds since 1970: go back to the last change made by then",
    }),
  ),
});

/**
 * What undoing one author's changes on a board takes: the board, the writer by kind and exact
 * name, and the time to undo since (#456, ADR-0245).
 */
export const WRITER_UNDO_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
  kind: oneOf(WRITER_KINDS, "Whether the writer is a person or an agent"),
  name: text({ min: 1, max: MAX_NAME, description: "The exact name the writer wrote under" }),
  since: number({
    min: 0,
    max: MAX_UNDO_SINCE,
    description: "A time in milliseconds since 1970: the writer's changes made after it are undone",
  }),
});
