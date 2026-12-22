/**
 * @module
 * Sends a table cell's typing to the board as it happens (#1409, ADR-0331), through the same
 * sender every block's edit uses (`SessionSender`, docs/architecture/block-modules.md, Typing as
 * it happens): at most once a frame, one change on its way at a time, each named with the edit's
 * session as its group so the board's undo takes back the whole edit at once; kept and sent again
 * when the board cannot be reached; and someone else's change to the cell mapped through what the
 * person typed and laid into the editor.
 *
 * A cell is set whole, as a title is, so the sender keeps the cell's text as its one whole-value
 * field and each of its sends becomes one `board.table.cells.set` of that cell. Typing goes out
 * only while it already reads as its column's type exactly as typed; text that does not yet (a
 * date half typed, a number with a trailing comma, a choice's name) waits, and the edit's end
 * reads it as the type or refuses it by name.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Editor as The cell's editor
 *   participant Sender as SessionSender
 *   participant Cell as cellSender's run
 *   participant Board
 *   Editor->>Sender: typed (a change set)
 *   Sender->>Cell: the cell's whole text, group = session id
 *   Cell-->>Sender: held, when it does not read as the column's type yet
 *   Cell->>Board: board.table.cells.set of the cell
 *   Board-->>Sender: done, or refused
 * ```
 */
import {
  cellProblem,
  type TableCellRef,
  type TableColumn,
  typedCell,
} from "@notorious/model/blocks";
import {
  type CommandCall,
  type RunOutcome,
  SessionSender,
  type TextChanges,
} from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";

/**
 * The code a send answers when the text waits because it does not read as its column's type
 * yet: never sent, and never said as a refusal.
 */
export const HELD = "held";

/**
 * The code a send answers when the cell's row or column is gone: never sent.
 */
export const CELL_GONE = "cell_gone";

/**
 * What a cell's sender needs from the board and the edit.
 */
export interface CellSendHost {
  /**
   * Runs commands on the board as one change of the edit's group.
   */
  run(calls: readonly CommandCall[], group: string): Promise<RunOutcome>;
  later(callback: () => void, ms: number): () => void;
  frame?(callback: () => void): () => void;
  /**
   * The change the last patch the page applied brought the board to.
   */
  seq(): number;
  /**
   * The cell's column now, or undefined when the table, the row or the column is gone.
   */
  column(): TableColumn | undefined;
  /**
   * The cell's text on the board now, or undefined when the table, the row or the column is gone.
   */
  value(): string | undefined;
  /**
   * Someone else changed the cell: lay their change, mapped onto what the person sees, into the
   * editor.
   */
  remote(changes: TextChanges): void;
  /**
   * The typed text waits, since it does not read as its column's type yet (`true`), or reads and
   * went (`false`).
   */
  held(waiting: boolean): void;
  /**
   * The board refused a change: everything typed is kept.
   */
  refused(outcome: { readonly code: string; readonly message: string }): void;
  /**
   * The board could not be reached (`true`), or could again and everything reached it (`false`).
   */
  unsaved(waiting: boolean): void;
  /**
   * Whether an input method is composing in the editor, so the text waits.
   */
  composing(): boolean;
}

/**
 * The one call that sets cell `cell` of table `table` to `value`.
 */
export function cellCall(table: string, cell: TableCellRef, value: string): CommandCall {
  return {
    command: "board.table.cells.set",
    input: { id: table, cells: [{ row: cell.row, column: cell.column, value }] },
  };
}

/**
 * The cell's whole text a send carries: the title its rename names, or null for a send that
 * names none.
 */
function sentText(calls: readonly CommandCall[]): string | null {
  for (const call of calls) {
    const title: unknown = call.input["title"];
    if (call.command === "board.block.rename" && typeof title === "string") return title;
  }
  return null;
}

/**
 * Sends `calls`, the sender's whole-value send, as the cell's own change: held when the text does
 * not read as the column's type exactly as typed, refused when the cell is gone.
 */
function runAsCell(
  table: string,
  cell: TableCellRef,
  host: CellSendHost,
  calls: readonly CommandCall[],
  group: string,
): Promise<RunOutcome> {
  const text = sentText(calls);
  const column = host.column();
  if (text === null || column === undefined) {
    return Promise.resolve({ ok: false, code: CELL_GONE, message: translate("table.cellGone") });
  }
  // Text that reads as the type only once changed (trimmed, a comma taken out) waits for the end.
  if (typedCell(column, text) !== text) {
    host.held(true);
    const message = cellProblem(column, text) ?? "the text reads differently once saved";
    return Promise.resolve({ ok: false, code: HELD, message });
  }
  host.held(false);
  return host.run([cellCall(table, cell, text)], group);
}

/**
 * The sender of one cell's edit: cell `cell` of table `table`, in the edit's `group`, from the
 * board's text `opened` and, when it differs, the `draft` kept from an edit that was not saved.
 */
export function cellSender(
  table: string,
  cell: TableCellRef,
  group: string,
  opened: string,
  draft: string,
  host: CellSendHost,
  merges = true,
): SessionSender {
  return new SessionSender(
    table,
    group,
    ["title"],
    { title: opened, text: "" },
    draft === opened ? {} : { title: draft },
    {
      run: (calls, runGroup) => runAsCell(table, cell, host, calls, runGroup),
      later: (callback, ms) => host.later(callback, ms),
      ...(host.frame === undefined
        ? {}
        : { frame: (callback: () => void) => host.frame?.(callback) ?? (() => {}) }),
      unsaved: (waiting) => host.unsaved(waiting),
      composing: () => host.composing(),
      seq: () => host.seq(),
      // Without merging, the board's text is never read back: nothing of another's is laid in.
      values: () => {
        const value = merges ? host.value() : undefined;
        return value === undefined ? undefined : { title: value, text: "" };
      },
      remote: (field, changes) => {
        if (field === "title" && changes !== null) host.remote(changes);
      },
      // A held send is said beside the editor, never as a refusal.
      refused: (outcome) => {
        if (outcome.code !== HELD) host.refused(outcome);
      },
    },
  );
}
