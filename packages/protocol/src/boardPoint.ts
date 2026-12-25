/**
 * @module
 * A point on a board and what others changed since it (ADR-0712). A point is a version, never a
 * time: the last change of each writer the board held then, so a change made earlier on a device
 * that was offline still counts as new when it arrives. The time beside it is only for words, and
 * nothing is compared with it.
 *
 * A caller hands a point back later, so every point is read as a stranger's: a change id has one
 * spelling, and no writer is named twice. The CRDT itself accepts `007@1` for `7@1`, an id given
 * twice and two ids of one writer, so the schema is what refuses them.
 *
 * ```mermaid
 * flowchart LR
 *   POINT["BoardPoint<br/>heads and the time taken"] -->|"what changed since?"| PAGE["ChangedPage"]
 *   PAGE --> ROWS["ChangedRow<br/>one for each writer and item"]
 *   PAGE -->|"the point for next time"| POINT
 * ```
 */
import {
  type Infer,
  list,
  nullable,
  number,
  object,
  oneOf,
  refine,
  text,
} from "@notorious/validation";
import { ITEM_ID_PATTERN, MAX_NAME, MAX_NOTE, WRITER_KINDS } from "./collaboration.ts";

/**
 * The most heads a point names. A board has one for each device that wrote without seeing the
 * others, almost always one, and it names them all: a point with one left out would list again
 * what was already there. So this is as many devices as a vault's seen mark can list
 * (`MAX_SEEN_REPLICAS` in `@notorious/vault`). A board past it is refused, never cut short.
 */
export const MAX_POINT_HEADS = 10_000;

/**
 * The most rows one page of changes holds.
 */
export const MAX_CHANGED_PAGE = 200;

/**
 * The most rows a list of changes counts, and so the furthest a page can start.
 */
export const MAX_CHANGED_ROWS = 10_000_000;

/**
 * One head: a change's counter and its writer's peer id, `counter@peer`, neither with a leading
 * zero, so one change has one spelling.
 */
const POINT_HEAD_PATTERN = /^(0|[1-9][0-9]{0,9})@(0|[1-9][0-9]{0,19})$/;

/**
 * A time in milliseconds since the epoch.
 */
const TIME = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * How many rows.
 */
const ROW_COUNT = number({ min: 0, max: MAX_CHANGED_ROWS, whole: true });

/**
 * A point on a board: the last changes it held, and when the point was taken.
 */
export const BOARD_POINT = object({
  heads: refine(
    list(text({ min: 3, max: 31, pattern: POINT_HEAD_PATTERN }), { min: 1, max: MAX_POINT_HEADS }),
    (heads) => new Set(heads.map((head) => head.slice(head.indexOf("@")))).size === heads.length,
    "names one writer twice",
  ),
  at: TIME,
});

/**
 * A point on a board: the last changes it held, and when the point was taken.
 */
export type BoardPoint = Infer<typeof BOARD_POINT>;

/**
 * Who made a change: a person or an agent, and the name they wrote under.
 */
export const CHANGED_WRITER = object({
  kind: oneOf(WRITER_KINDS),
  name: text({ max: MAX_NAME }),
});

/**
 * Who made a change.
 */
export type ChangedWriter = Infer<typeof CHANGED_WRITER>;

/**
 * What can have happened to a block or a line, in the order a row names them.
 */
export const CHANGED_KINDS = ["added", "changed", "moved", "removed"] as const;

/**
 * One thing that happened to a block or a line.
 */
export type ChangedKind = (typeof CHANGED_KINDS)[number];

/**
 * What a row is about: a block, or a connector, which a person calls a line.
 */
const CHANGED_ITEM = oneOf(["block", "connector"]);

/**
 * What one writer did to one block or line since a point. `at` is the time of their last change on
 * their own clock, 0 when it was not recorded; `note` is the newest reason they gave for a change
 * to it; `writer` is null for a change nobody signed.
 */
export const CHANGED_ROW = object({
  id: text({ min: 1, max: 256 }),
  writer: nullable(CHANGED_WRITER),
  of: CHANGED_ITEM,
  item: text({ min: 1, max: 64, pattern: ITEM_ID_PATTERN }),
  kinds: list(oneOf(CHANGED_KINDS), { min: 1, max: CHANGED_KINDS.length, unique: true }),
  at: TIME,
  note: nullable(text({ max: MAX_NOTE })),
});

/**
 * What one writer did to one block or line since a point.
 */
export type ChangedRow = Infer<typeof CHANGED_ROW>;

/**
 * One page of what others changed since a point, newest first: how many rows there are in all,
 * how many for each of the `MAX_CHANGED_PAGE` writers with the most, the
 * point the answer was read at, and how many edits could not be placed on a block or a line.
 */
export const CHANGED_PAGE = object({
  rows: list(CHANGED_ROW, { max: MAX_CHANGED_PAGE }),
  total: ROW_COUNT,
  writers: list(object({ writer: nullable(CHANGED_WRITER), rows: ROW_COUNT }), {
    max: MAX_CHANGED_PAGE,
  }),
  point: BOARD_POINT,
  unplaced: ROW_COUNT,
});

/**
 * One page of what others changed since a point.
 */
export type ChangedPage = Infer<typeof CHANGED_PAGE>;

/**
 * A sign that a person is at a board, which a page gives the core (ADR-0719): they opened it, they
 * touched the mouse or the keyboard, or they left it.
 */
export const LOOK_SIGN = oneOf(["open", "input", "leave"], "What the person did");

/**
 * A sign that a person is at a board.
 */
export type LookSign = Infer<typeof LOOK_SIGN>;

/**
 * Where the list of changes a person has not cleared starts, or null while nothing is listed.
 */
export const LOOK_SINCE = object({ since: nullable(BOARD_POINT) });

/**
 * Where the list of changes a person has not cleared starts, or null while nothing is listed.
 */
export type LookSince = Infer<typeof LOOK_SINCE>;

/**
 * The id of the row for one writer and one item. An item's id holds no colon and the name comes
 * last, so two rows never share an id, whatever a writer is called.
 */
export function changedRowId(
  of: ChangedRow["of"],
  item: string,
  writer: ChangedWriter | null,
): string {
  return writer === null ? `${of}:${item}:` : `${of}:${item}:${writer.kind}:${writer.name}`;
}
