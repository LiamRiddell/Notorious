/**
 * @module
 * What others changed on a board since a point, as rows a list can show (ADR-0712): one row for
 * each writer and each block or line they changed, saying whether they added, moved, changed or
 * removed it, when they last did, and the newest reason they gave.
 *
 * The model reads the changes since the point and says which blocks and lines were there before
 * and after (`changesSincePoint`). This module reads who made each change from its commit
 * message, folds the changes into rows, and cuts a page from them. A block that was there at
 * neither end gives no row. The caller's own rows are left out last, since what the caller did
 * still decides what is there.
 *
 * A change nobody signed is one of three things. A command refused halfway leaves its edits and
 * their undoing in the history: both are left out, as they add up to nothing. A board being made
 * or brought up to a newer version is upkeep, and is left out. Anything else is listed with no
 * writer, so no edit is hidden for want of a name.
 *
 * ```mermaid
 * flowchart LR
 *   READ["changesSincePoint"] --> DROP["Leave out refused edits and upkeep"]
 *   DROP --> FOLD["A row for each writer and item"]
 *   FOLD --> OWN["Leave out the caller's own"]
 *   OWN --> SORT["Newest first"]
 *   SORT --> PAGE["One page, with the totals"]
 * ```
 */
import {
  changesSincePoint,
  type CrdtDocument,
  type ItemPresence,
  type PlacedChange,
  type PlacedOperation,
} from "@notorious/model";
import {
  type BoardPoint,
  CHANGED_KINDS,
  type ChangedKind,
  type ChangedPage,
  type ChangedRow,
  changedRowId,
  type ChangedWriter,
  MAX_CHANGED_PAGE,
} from "@notorious/protocol";
import { readCommitMessage, REFUSED_COMMAND, REFUSED_VOTE } from "./commitMessage.ts";

/**
 * What a list of changes is asked. With no `point` the answer is the present point and no rows,
 * which is how a caller gets its first one. `until` is the point the first page was read at, so
 * later pages agree with it while others write; null for the present. `taken` is the time just
 * before the board was read, for the point the answer gives. `self` is the caller, whose own
 * changes are left out.
 */
export interface ChangedQuestion {
  readonly point: BoardPoint | null;
  readonly until: BoardPoint | null;
  readonly taken: number;
  readonly self: ChangedWriter;
  readonly from: number;
  readonly count: number;
}

/**
 * A row being made, with what is needed to finish and place it.
 */
interface OpenRow {
  readonly id: string;
  readonly writer: ChangedWriter | null;
  readonly of: ChangedRow["of"];
  readonly item: string;
  /**
   * The writer's first and last write of the item itself: true for one that took it away, null
   * for none.
   */
  firstRemoved: boolean | null;
  lastRemoved: boolean | null;
  moved: boolean;
  changed: boolean;
  lamport: number;
  at: number;
  note: string | null;
}

/**
 * The message of a change that put a refused one back: a command, a vote, or a migration.
 */
const REVERTED = /^(?:board\.migrated|plugin\.[A-Za-z0-9-]+)\.reverted$/;

/**
 * The message of a change that made the board or brought it up to a newer version.
 */
const UPKEEP =
  /^(?:board\.created|board\.generated|(?:board\.migrated|plugin\.[A-Za-z0-9-]+):\d+->\d+)$/;

/**
 * One page of what others changed on the board in `document` since the question's point, newest
 * first. `unknown` when the document does not hold the point, `older` when the point is from
 * before the history a thinned board still keeps.
 */
export function changedSince(
  document: CrdtDocument,
  question: ChangedQuestion,
): ChangedPage | "unknown" | "older" {
  const point = question.until ?? { heads: document.frontiers(), at: question.taken };
  if (question.point === null) return { rows: [], total: 0, writers: [], point, unplaced: 0 };
  const read = changesSincePoint(
    document,
    question.point.heads,
    question.until === null ? null : question.until.heads,
  );
  if (typeof read === "string") return read;
  const rows = foldRows(withoutUpkeep(read.changes));
  // The caller's own rows go only now: what they did still says what was there before and after.
  const listed: { readonly row: OpenRow; readonly kinds: ChangedKind[] }[] = [];
  for (const row of rows) {
    if (isSame(row.writer, question.self)) continue;
    const presence = (row.of === "block" ? read.blocks : read.connectors).get(row.item);
    const kinds = kindsOf(row, presence ?? UNTOUCHED);
    if (kinds.length > 0) listed.push({ row, kinds });
  }
  listed.sort((left, right) => compareRows(left.row, right.row));
  return {
    rows: listed.slice(question.from, question.from + question.count)
      .map(({ row, kinds }) => finished(row, kinds)),
    total: listed.length,
    writers: countWriters(listed.map(({ row }) => row)),
    point,
    unplaced: read.unplaced,
  };
}

/**
 * An item nobody put on the board or took off since the point. One that was already gone, edited
 * by a device that did not know, is listed as if it were there: shown, not hidden.
 */
const UNTOUCHED: ItemPresence = Object.freeze({ before: true, after: true });

/**
 * The changes a list is made from: all but upkeep, and all but a refused edit with the change
 * that put it back. The edits a refusal undoes have no message and come directly before it from
 * the same peer, so a signed change is never left out with them.
 */
function withoutUpkeep(changes: readonly PlacedChange[]): PlacedChange[] {
  const left = new Set<PlacedChange>();
  const unsigned = new Map<string, PlacedChange[]>();
  for (const change of changes) {
    const { message, peer } = change;
    if (message === null) {
      const before = unsigned.get(peer);
      if (before === undefined) unsigned.set(peer, [change]);
      else before.push(change);
      continue;
    }
    if (isRevert(message)) {
      left.add(change);
      for (const refused of unsigned.get(peer) ?? []) left.add(refused);
    } else if (UPKEEP.test(message)) left.add(change);
    unsigned.delete(peer);
  }
  return changes.filter((change) => !left.has(change));
}

/**
 * Whether a change with this message put a refused one back.
 */
function isRevert(message: string): boolean {
  return message === REFUSED_COMMAND || message === REFUSED_VOTE || REVERTED.test(message);
}

/**
 * The changes, in the order they apply, folded into a row for each writer and item.
 */
function foldRows(changes: readonly PlacedChange[]): Iterable<OpenRow> {
  const rows = new Map<string, OpenRow>();
  for (const change of changes) {
    if (change.operations.length === 0) continue;
    const { author, note } = readCommitMessage(change.message);
    // Putting an item on the board or taking it off writes its place too, which is no move.
    const whole = new Set<string>();
    for (const { of, item, part } of change.operations) {
      if (part === "item") whole.add(changedRowId(of, item, author));
    }
    for (const operation of change.operations) {
      const id = changedRowId(operation.of, operation.item, author);
      const row = rows.get(id) ?? openRow(id, author, operation);
      rows.set(id, row);
      noteOperation(row, operation, whole.has(id));
      row.lamport = change.lamport;
      row.at = change.time;
      row.note = note ?? row.note;
    }
  }
  return rows.values();
}

/**
 * A row with nothing noted on it yet.
 */
function openRow(id: string, writer: ChangedWriter | null, operation: PlacedOperation): OpenRow {
  return {
    id,
    writer,
    of: operation.of,
    item: operation.item,
    firstRemoved: null,
    lastRemoved: null,
    moved: false,
    changed: false,
    lamport: 0,
    at: 0,
    note: null,
  };
}

/**
 * Notes one operation on its row. `whole` says its change put the item on the board or took it
 * off.
 */
function noteOperation(row: OpenRow, operation: PlacedOperation, whole: boolean): void {
  if (operation.part === "item") {
    row.firstRemoved ??= operation.deleted;
    row.lastRemoved = operation.deleted;
  }
  if (whole || operation.part !== "place") row.changed = true;
  else row.moved = true;
}

/**
 * What a row says happened. An item that is new was added by whoever put it there, and one that
 * is gone was removed by whoever took it off, and either says it all. An item that was there at
 * neither end says nothing. Taking an item off and putting it back is a change.
 */
function kindsOf(row: OpenRow, { before, after }: ItemPresence): ChangedKind[] {
  if (!before && !after) return [];
  if (!before && row.firstRemoved === false) return ["added"];
  if (!after && row.lastRemoved === true) return ["removed"];
  return CHANGED_KINDS.filter((kind) =>
    (kind === "changed" && row.changed) || (kind === "moved" && row.moved)
  );
}

/**
 * Newest first by the order the changes apply in, so a wrong clock moves no row, then by id.
 */
function compareRows(left: OpenRow, right: OpenRow): number {
  if (left.lamport !== right.lamport) return right.lamport - left.lamport;
  return compareText(left.id, right.id);
}

/**
 * Orders two texts by their characters' codes, the same on every machine.
 */
function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * A row as the answer carries it.
 */
function finished(row: OpenRow, kinds: ChangedKind[]): ChangedRow {
  const { id, writer, of, item, at, note } = row;
  return { id, writer, of, item, kinds, at, note };
}

/**
 * How many rows each writer has, the most first, for as many writers as an answer names.
 */
function countWriters(rows: readonly OpenRow[]): ChangedPage["writers"] {
  const counts = new Map<string, { readonly writer: ChangedWriter | null; rows: number }>();
  for (const { writer } of rows) {
    const key = writer === null ? "" : `${writer.kind}:${writer.name}`;
    const count = counts.get(key);
    if (count === undefined) counts.set(key, { writer, rows: 1 });
    else count.rows += 1;
  }
  return [...counts]
    .sort(([left, one], [right, other]) => other.rows - one.rows || compareText(left, right))
    .slice(0, MAX_CHANGED_PAGE)
    .map(([, count]) => count);
}

/**
 * Whether a change's writer is the caller, by the exact kind and name.
 */
function isSame(writer: ChangedWriter | null, self: ChangedWriter): boolean {
  return writer !== null && writer.kind === self.kind && writer.name === self.name;
}
