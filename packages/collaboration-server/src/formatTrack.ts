/**
 * @module
 * How a block's text was formatted after each change (ADR-0121): the marks over it and the lines
 * that are list items, as edits, the way its text is kept (replayTracks.ts). A mark is placed by how
 * far it starts after the one before it, and a line the same, so a word typed in front of a thousand
 * marks changes one number and not a thousand. Without that, an hour of typing in a long formatted
 * text would keep a copy of every mark for each word.
 *
 * ```mermaid
 * flowchart LR
 *   FORMAT["Marks and lines<br/>by their places in the text"] -->|"placed"| NEXT["Each by its distance<br/>from the one before"]
 *   NEXT --> TRACKS["A splice track of marks<br/>and one of lines"]
 *   TRACKS -->|"at a point"| BACK["Marks and lines<br/>by their places again"]
 * ```
 */
import type { TextFormat } from "@notorious/model/blocks";
import type { LineFormat, TextMark } from "@notorious/protocol";
import { type Splice, SpliceTrack } from "./replayTracks.ts";

/**
 * A mark by how far it starts after the mark before it, and how long it is.
 */
export interface PlacedMark extends Pick<TextMark, "mark" | "value"> {
  readonly after: number;
  readonly length: number;
}

/**
 * A list item's line by how many lines it lies after the list item before it.
 */
interface PlacedLine extends Omit<LineFormat, "line"> {
  readonly after: number;
}

/**
 * A text with no format, shared so a plain text's costs nothing to read or compare.
 */
export const PLAIN: TextFormat = Object.freeze({});

/**
 * A text's marks, each placed after the one before it.
 */
export function placedMarks(marks: readonly TextMark[]): PlacedMark[] {
  let last = 0;
  return marks.map(({ from, to, mark, value }) => {
    const after = from - last;
    last = from;
    return { after, length: to - from, mark, ...(value === undefined ? {} : { value }) };
  });
}

/**
 * The marks `placed` stands for, by their places in the text.
 */
function marksOf(placed: readonly PlacedMark[]): TextMark[] {
  let from = 0;
  return placed.map(({ after, length, ...mark }) => {
    from += after;
    return { from, to: from + length, ...mark };
  });
}

/**
 * A text's list items, each placed after the one before it.
 */
function placedLines(lines: readonly LineFormat[]): PlacedLine[] {
  let last = 0;
  return lines.map(({ line, ...item }) => {
    const after = line - last;
    last = line;
    return { after, ...item };
  });
}

/**
 * The list items `placed` stands for, by their lines in the text.
 */
function linesOf(placed: readonly PlacedLine[]): LineFormat[] {
  let line = 0;
  return placed.map(({ after, ...item }) => {
    line += after;
    return { line, ...item };
  });
}

/**
 * The splice that turns the list `before` into `after`: what lies between their common start and
 * their common end, two items alike when `same` says so.
 */
export function listSplice<Item>(
  before: readonly Item[],
  after: readonly Item[],
  same: (one: Item | undefined, other: Item | undefined) => boolean,
): Splice<readonly Item[]> {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && same(before[start], after[start])) start++;
  let end = 0;
  while (
    end < shortest - start &&
    same(before[before.length - 1 - end], after[after.length - 1 - end])
  ) end++;
  return {
    at: start,
    remove: before.length - start - end,
    insert: after.slice(start, after.length - end),
  };
}

function sameMark(one: PlacedMark | undefined, other: PlacedMark | undefined): boolean {
  return one?.after === other?.after && one?.length === other?.length &&
    one?.mark === other?.mark && one?.value === other?.value;
}

function sameLine(one: PlacedLine | undefined, other: PlacedLine | undefined): boolean {
  return one?.after === other?.after && one?.list === other?.list && one?.indent === other?.indent;
}

/**
 * How one block's text was formatted after each change that edited it.
 */
export class FormatTrack {
  readonly #marks = new SpliceTrack<readonly PlacedMark[]>(
    [],
    (before, after) => listSplice(before, after, sameMark),
  );
  readonly #lines = new SpliceTrack<readonly PlacedLine[]>(
    [],
    (before, after) => listSplice(before, after, sameLine),
  );

  /**
   * Records the format after change `index`. Changes are added in order.
   */
  add(index: number, format: TextFormat): void {
    this.#marks.add(index, placedMarks(format.marks ?? []));
    this.#lines.add(index, placedLines(format.lines ?? []));
  }

  /**
   * The format after change `point`, its marks and its lines each left out when there are none, as
   * a block leaves them out.
   */
  at(point: number): TextFormat {
    const marks = marksOf(this.#marks.at(point));
    const lines = linesOf(this.#lines.at(point));
    if (marks.length === 0 && lines.length === 0) return PLAIN;
    return {
      ...(marks.length === 0 ? {} : { marks }),
      ...(lines.length === 0 ? {} : { lines }),
    };
  }
}
