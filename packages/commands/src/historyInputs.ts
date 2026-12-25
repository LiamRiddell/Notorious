/**
 * @module
 * The inputs of a board's restore, of undoing one writer's changes (#454, #456, ADR-0244,
 * ADR-0245), of listing what others changed since a point (#4348, ADR-0712) and of the mark of where
 * a person last looked (#4330, ADR-0719). The history plugin declares the commands that take them (`@notorious/plugin-history`, ADR-0378); the inputs
 * stay here, the core's, because the core reads them before it asks the history worker, as it
 * reads the render inputs before it asks a window for a picture (ADR-0375).
 */
import { describe } from "@notorious/validation";
import { InputError, number, object, oneOf, optional, text } from "./schema.ts";
import {
  BOARD_ID_PATTERN,
  BOARD_POINT,
  type BoardPoint,
  CHANGED_PAGE,
  LOOK_SIGN,
  MAX_CHANGED_PAGE,
  MAX_CHANGED_ROWS,
  MAX_NAME,
  MAX_UNDO_SINCE,
  WRITER_KINDS,
} from "@notorious/protocol";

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

/**
 * How many rows a page of changes holds when the caller names no count.
 */
export const DEFAULT_CHANGED_PAGE = 50;

/**
 * What listing the changes since a point takes: the board, the point to list from and which page.
 * A schema of fields can't say that `until` needs `point`, so `changedListInput` does.
 */
export const CHANGED_LIST_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
  point: optional(
    describe(
      BOARD_POINT,
      "The `point` an earlier answer gave: changes made after it are listed. Without it, no " +
        "changes are listed and the answer holds the board's present point",
    ),
  ),
  until: optional(
    describe(
      BOARD_POINT,
      "For a later page: the `point` the first page answered, so the pages agree while others " +
        "write. Needs `point`",
    ),
  ),
  from: optional(
    number({
      min: 0,
      max: MAX_CHANGED_ROWS,
      whole: true,
      description: "How many changes to pass over, newest first; 0 when left out",
    }),
  ),
  count: optional(
    number({
      min: 1,
      max: MAX_CHANGED_PAGE,
      whole: true,
      description: `The most changes to answer; ${DEFAULT_CHANGED_PAGE} when left out`,
    }),
  ),
});

/**
 * What an agent's tool and its script are given for a list of changes: the page, as `value`.
 */
export const CHANGED_LIST_ANSWER = object({ value: CHANGED_PAGE });

/**
 * What a sign of the person at a board takes: the board, and what the window saw them do (#4330,
 * ADR-0719).
 */
export const LOOK_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
  sign: describe(
    LOOK_SIGN,
    "`open` as the board opens in the window, `input` for a hand on it, `leave` as it closes",
  ),
});

/**
 * What clearing the changes since a person last looked takes: the board, and the point the list
 * was read at, so a change made while they read it stays listed.
 */
export const LOOK_CLEAR_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
  point: describe(BOARD_POINT, "The `point` the list being cleared was answered with"),
});

/**
 * What taking the last clearing back takes: the board.
 */
export const LOOK_RESTORE_INPUT = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN, description: "The board's document id" }),
});

/**
 * A list of changes as the core asks for it, with what the caller left out filled in.
 */
export interface ChangedListQuestion {
  readonly board: string;
  readonly point: BoardPoint | null;
  readonly page: {
    readonly until: BoardPoint | null;
    readonly from: number;
    readonly count: number;
  };
}

/**
 * Reads the input of a list of changes. An `until` without a `point` is refused by name: it ends a
 * list that has no start, and answering it as a first look would hide what the caller asked for.
 */
export function changedListInput(raw: unknown): ChangedListQuestion {
  const { board, point, until, from, count } = CHANGED_LIST_INPUT.read(raw, "input");
  if (until !== undefined && point === undefined) {
    throw new InputError("input.until", "needs `point`, the point to list the changes from");
  }
  return {
    board,
    point: point ?? null,
    page: { until: until ?? null, from: from ?? 0, count: count ?? DEFAULT_CHANGED_PAGE },
  };
}
