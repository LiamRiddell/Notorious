/**
 * @module
 * A table's cells edited where they sit (#1409, ADR-0331), as a spreadsheet's are. A click on a
 * cell of the selected table selects that cell; a click on the selected cell, a double click,
 * Enter or F2 opens its editor in place, and a printable key replaces its text. The keyboard moves
 * between cells (cellKeys.ts). The table is held in the card layer at every zoom while one of its
 * cells is selected (the scene's pin, as an edit's block is), so the cell and its editor are drawn
 * where they sit however far out the board is, and the scene's handles give way to it. It is the
 * tables plugin's board editor (`BoardEditor`, ADR-0389): the board makes one for each open board
 * and hands it the board's keys first while a cell is held. A row's files dropped on it, attached
 * and saved are its too, through the board's file parts (rowFiles.ts, ADR-0400).
 *
 * An edit sends its typing as it happens (cellSender.ts), each change in the edit's group, so the
 * board's undo takes the whole edit back as one step. Rows and cells take no hold of the table
 * (ADR-0331): two people type in two cells at once, and two typing in one cell each see the
 * other's text laid into theirs, as two people typing in one title do. When the edit ends:
 *
 * - **Kept** (Enter, Tab, Up or Down, a press away, another edit): the text is read as its
 *   column's type and sent; text the column cannot hold is refused naming the column, the cell
 *   put back as it was, and the text kept and offered back with Edit again.
 * - **Put back** (Escape): the cell goes back to the text it held when the edit opened, unless
 *   someone else wrote it meanwhile, whose text stays.
 * - **Gone** (someone removes the row, the column or the table): nothing is sent, and the text is
 *   offered back with Copy text.
 * - **Closing**: what waits is sent and kept until the board takes it, however long that takes.
 *
 * A collapsed table (#1507) shows no cell, so none is held: a press on it holds nothing, nothing
 * opens an editor in it, and collapsing a table whose cell is held or edited lets the cell go the
 * same way a press away does, an edit open ending kept and sent, never lost.
 *
 * A press on a column's name in the selected table selects that column's cell in the row held (or
 * its first row shown) and opens the toolbar's Column menu (#1410).
 *
 * In the cards layout (#1428) the held cell is a row and one of its fields: a press on a card holds
 * its row and the field pressed, the card outlined and the toolbar's Row and Files reading it as
 * they read a held cell. The arrows, Tab, Home and End move between cards (tableCardCells.ts),
 * Enter, F2 or a double click opens the held field's editor in place, and Enter, Tab and the arrows
 * in an editor keep it and open the row's next or previous field, every column of the table among
 * them, until the row's last. Editing, refusals, undo and the other writers are the grid's.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> None
 *   None --> Selected: a click on a cell of the selected table
 *   Selected --> Selected: arrows, Tab, Home, End, a click on another cell
 *   Selected --> Editing: Enter, F2, a key, a click on it, a double click
 *   Editing --> Selected: Enter, Tab, Up, Down (kept), Escape (put back)
 *   Editing --> None: a press away, the table let go, the cell removed (offered back)
 *   Selected --> None: Escape, the table let go or removed
 * ```
 */
import { failure } from "@notorious/app/plugin";
import {
  blockDefinition,
  cardCellAt,
  cardHeldBoxes,
  cellAt,
  type CellBox,
  cellBox,
  type CellStep,
  columnAt,
  columnName,
  gridPlaces,
  MAX_CELL_TEXT,
  sameCell,
  steppedCard,
  steppedCell,
  steppedField,
  TABLE_BORDER_WIDTH,
  TABLE_TITLE_HEIGHT,
  type TableCellRef,
  type TableColumn,
  type TableColumnType,
  type TableData,
  tableLayout,
  tableOf,
  tableShowsCell,
  typedCell,
} from "@notorious/model/blocks";
import {
  type BoardDropTarget,
  type BoardEditor,
  type BoardEditorHost,
  type CellEntry,
  type CellField,
  changeBetween,
  COLUMN_MENU_POPUP,
  type CommandCall,
  type FieldKey,
  type HeldCell,
  type KeyPress,
  KIT_CARD_ZOOM,
  newSessionId,
  type Point,
  pressLeaves,
  readPress,
  type SceneBlock,
  type SessionSender,
  type TextChanges,
  textOf,
  translate as translateCore,
} from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { cellCall, cellSender } from "./cellSender.ts";
import { cellKeyAction, type EditorKeyAction, editorKeyAction, todayCell } from "./cellKeys.ts";
import { cellUnfit } from "./cellWords.ts";
import { cellLabel, cellValue, columnOf, editorText } from "./cellReading.ts";
import { RowFiles } from "./rowFiles.ts";
import { windowTable } from "./pointedTable.tsx";
import { type PointedScroll, scrollRowsFor, wheelRows } from "./pointedScroll.ts";

/**
 * The type size of a cell's text, in board units.
 */
export const CELL_TEXT_SIZE = 14;

/**
 * An edit running on the held cell.
 */
interface Running {
  readonly table: string;
  readonly cell: TableCellRef;
  readonly session: string;
  /**
   * The cell's text on the board when the edit opened.
   */
  readonly opened: string;
  readonly sender: SessionSender;
  /**
   * The text the editor shows, as it last said.
   */
  shown: string;
  field: CellField | null;
  surface: Element | null;
  composing: boolean;
  /**
   * Whether someone else's text was laid into the editor during the edit.
   */
  theirs: boolean;
  stop: () => void;
}

/**
 * How an edit of a cell ends: kept (and the selection moved by a step), put back, by a press
 * away, by another edit, by the board closing, or by the cell going.
 */
export type CellLeave = "commit" | "escape" | "press-away" | "switch" | "close" | "removed";

/**
 * The key a cell's kept draft goes by.
 */
function draftKey(table: string, cell: TableCellRef): string {
  return JSON.stringify([table, cell.row, cell.column]);
}

/**
 * The cells of one board: at most one held, at most one editing.
 */
export class TableCells implements BoardEditor {
  readonly #host: BoardEditorHost;
  readonly #listeners = new Set<() => void>();
  readonly #drafts = new Map<string, string>();
  readonly #draining = new Set<Promise<void>>();
  /**
   * The edits that ended but still send, by session, so their sender reads their cell.
   */
  readonly #ended = new Map<string, Running>();
  #held: HeldCell | null = null;
  #far = false;
  #running: Running | null = null;
  #stopWheel: (() => void) | null = null;
  #closed = false;
  readonly #files: RowFiles;

  constructor(host: BoardEditorHost) {
    this.#host = host;
    this.#files = new RowFiles(host);
  }

  /**
   * The row under board point `at` of table `id` that dropped files go on, or null.
   */
  dropTarget(id: string, at: Point): BoardDropTarget | null {
    return this.#files.dropTarget(id, at);
  }

  /**
   * Runs a row's Attach files or Download on this board: true when `name` is one of them.
   */
  command(name: string, input: unknown): boolean {
    return this.#files.command(name, input);
  }

  /**
   * The cell held now, the same object while nothing about it changed.
   */
  current = (): HeldCell | null => this.#held;

  /**
   * The table whose cell is held, or null: the card layer draws it held at every zoom.
   */
  held = (): string | null => this.#held?.table ?? null;

  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(held: HeldCell | null): void {
    if (held === this.#held) return;
    const table = held?.table ?? null;
    if (table !== (this.#held?.table ?? null)) {
      if (table !== null) this.#host.leaveOtherEdits();
      this.#host.pin(table);
      this.#far = (this.#host.zoom?.() ?? 1) < KIT_CARD_ZOOM;
    }
    this.#held = held;
    this.#followWheel();
    this.#notify();
  }

  /**
   * The rows of the held cell's table when it points at its dataset, else undefined.
   */
  #pointed(): PointedScroll | undefined {
    const id = this.#held?.table;
    return id === undefined || this.#host.block(id)?.content === undefined
      ? undefined
      : this.#host.pointedRows?.(id);
  }

  /**
   * While a cell of a pointed table is held, the wheel over the table scrolls its rows when it has
   * more than it shows; it pans the board as ever when it has not, and for a pinch.
   */
  #followWheel(): void {
    const wanted = this.#held !== null && this.#host.block(this.#held.table)?.content !== undefined;
    if (wanted === (this.#stopWheel !== null)) return;
    if (!wanted) {
      this.#stopWheel?.();
      this.#stopWheel = null;
      return;
    }
    const onWheel = (event: WheelEvent) => {
      const rows = this.#pointed();
      const id = this.#held?.table;
      const step = rows === undefined || id === undefined ? 0 : wheelRows(event, id, rows);
      if (step === 0) return;
      event.preventDefault();
      event.stopPropagation();
      rows?.scrollTo(rows.first + step);
    };
    globalThis.addEventListener?.("wheel", onWheel, { capture: true, passive: false });
    this.#stopWheel = () => globalThis.removeEventListener?.("wheel", onWheel, true);
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * The board's zoom changed: below the zoom the card layer draws cards from, a held table's
   * card draws its grid without its cells' text, which nobody can read there and which would cost
   * every keystroke a redraw of a thousand rows (#1409).
   */
  zoomed(zoom: number): void {
    const far = Number.isFinite(zoom) && zoom < KIT_CARD_ZOOM;
    if (far === this.#far) return;
    this.#far = far;
    if (this.#held !== null) this.#notify();
  }

  /**
   * Whether table `id` is held with the board zoomed out past where cards are drawn: its card
   * then draws its grid alone.
   */
  drawsFar = (id: string): boolean => this.#far && this.#held?.table === id;

  /**
   * The table data of block `id`, or undefined for a block that is no table.
   */
  #table(id: string): { block: SceneBlock; table: TableData } | undefined {
    const block = this.#host.block(id);
    if (block === undefined || blockDefinition(block.kind)?.fields.table !== true) return undefined;
    // A table that points at its dataset has the rows of its window, which the card draws.
    if (block.content === undefined) return { block, table: tableOf(block) };
    const rows = this.#host.pointedRows?.(id);
    return rows === undefined
      ? undefined
      : { block, table: windowTable(tableOf(block).columns, rows) };
  }

  /**
   * A press on table `id` at board point `at`, selected alone (a click on it, or a double click):
   * a cell selects it, the cell already selected opens its editor, and anywhere else under the
   * title bar lets the cell go. False for a block that is no table, and for a press on its title
   * bar, which renames it.
   */
  pointer(id: string, at: Point): boolean {
    const found = this.#table(id);
    // A collapsed table draws no cell to press; its header is its title, which a press renames.
    if (found === undefined || found.block.collapsed || this.#closed) return false;
    const { block, table } = found;
    const cards = tableLayout(table) === "cards";
    const cell = cards
      ? cardCellAt(table, block.w, at.x - block.x, at.y - block.y)
      : cellAt(table, at.x - block.x, at.y - block.y);
    if (cell === null) {
      if (at.y - block.y < TITLE_BAND) return false;
      const column = cards ? null : columnAt(table, at.x - block.x, at.y - block.y);
      if (column === null) this.release();
      else this.#columnPressed(id, table, column);
      return true;
    }
    const held = this.#held;
    if (held?.table === id && sameCell(held.cell, cell)) {
      if (held.editing === null) this.edit("end");
      return true;
    }
    this.select(id, cell);
    return true;
  }

  /**
   * A press on the name of column `column` of table `id`: the column's cell in the row held, or
   * in the first row shown, is selected and the toolbar's Column menu opens once the press is
   * over; with no row shown, the cell held is let go.
   */
  #columnPressed(id: string, table: TableData, column: string): void {
    const held = this.#held;
    const kept = held?.table === id ? { row: held.cell.row, column } : null;
    const first = gridPlaces(table).rows[0]?.row.id;
    const cell = kept !== null && tableShowsCell(table, kept)
      ? kept
      : first === undefined
      ? null
      : { row: first, column };
    if (cell === null) {
      this.release();
      return;
    }
    this.select(id, cell);
    // After the press ends, so the gesture it was does not close the menu it opens.
    this.#host.later(() => {
      if (this.#held?.table === id && sameCell(this.#held.cell, cell)) {
        this.#host.openPopup?.(COLUMN_MENU_POPUP);
      }
    }, 0);
  }

  /**
   * Selects cell `cell` of table `id`, the table selected alone; an edit open ends kept.
   */
  select(id: string, cell: TableCellRef): void {
    if (this.#closed || this.#table(id)?.block.collapsed === true) return;
    this.leave("switch");
    const selection = this.#host.selection();
    if (selection.length !== 1 || selection[0] !== id) this.#host.select([id]);
    this.#set({ table: id, cell, editing: null });
    this.#reveal(id, cell);
  }

  /**
   * Lets the held cell go, an edit open ending kept; the table stays selected.
   */
  release(): void {
    this.leave("switch");
    this.#set(null);
  }

  /**
   * The box to keep on screen for a held cell, from the table's top left corner: the cell in the
   * grid, the whole card in the cards layout.
   */
  #shownBox(block: SceneBlock, table: TableData, cell: TableCellRef): CellBox | null {
    if (tableLayout(table) !== "cards") return cellBox(table, cell);
    return cardHeldBoxes(table, block.w, cell)?.card ?? null;
  }

  /**
   * Shows the held cell on screen when the keyboard moved it out of view.
   */
  #reveal(id: string, cell: TableCellRef): void {
    const found = this.#table(id);
    const box = found === undefined ? null : this.#shownBox(found.block, found.table, cell);
    if (found === undefined || box === null) return;
    this.#host.reveal?.({
      x: found.block.x + box.x,
      y: found.block.y + box.y,
      w: box.w,
      h: box.h,
    });
  }

  /**
   * A key pressed on the board while a cell is held and no editor is open: true when the cell
   * took it (a move, an edit, emptying it, letting it go), false when the board's own keys run.
   */
  key(press: KeyPress): boolean {
    const held = this.#held;
    if (held === null || held.editing !== null || this.#closed) return false;
    const action = cellKeyAction(press);
    if (action === undefined) return false;
    switch (action.kind) {
      case "step":
        this.move(action.step);
        return true;
      case "edit":
        this.edit(action.entry, action.seed);
        return true;
      case "clear":
        this.#empty(held);
        return true;
      case "release":
        this.release();
        return true;
    }
  }

  /**
   * Moves the held cell by `step`, as a spreadsheet's keys move.
   */
  move(step: CellStep): void {
    const held = this.#held;
    let found = held === null ? undefined : this.#table(held.table);
    if (held === null || found === undefined) return;
    // At the edge of the rows shown, the rows move on and the cell steps within them.
    const rows = this.#pointed();
    if (rows !== undefined && scrollRowsFor(rows, held.cell.row, step)) {
      found = this.#table(held.table) ?? found;
    }
    const next = tableLayout(found.table) === "cards"
      ? steppedCard(found.table, found.block.w, held.cell, step)
      : steppedCell(found.table, held.cell, step);
    if (next === null) return;
    if (!sameCell(next, held.cell)) this.#set({ ...held, cell: next });
    this.#reveal(held.table, next);
  }

  /**
   * Whether the board takes a change to table `id` now: not when it is open only to read or the
   * table is locked in place, which are said.
   */
  #writable(block: SceneBlock): boolean {
    if (this.#host.refusesWrite()) return false;
    if (block.locked === true) {
      this.#host.sayLocked(block.id);
      return false;
    }
    return true;
  }

  /**
   * Empties the held cell (Delete), as one change and one undo step.
   */
  #empty(held: HeldCell): void {
    const found = this.#table(held.table);
    if (found === undefined || !this.#writable(found.block)) return;
    if (cellValue(found.table, held.cell) === "") return;
    void this.#host.run([cellCall(held.table, held.cell, "")], null).then((outcome) => {
      if (!outcome.ok) this.#host.say(failure(this.#host.refusal(outcome)));
    });
  }

  /**
   * Opens the held cell's editor: its text with the caret at the end, its text selected, or
   * replaced by `seed`. Refused, and said, on a board open only to read or a locked table.
   */
  edit(entry: CellEntry, seed = ""): boolean {
    const held = this.#held;
    const found = held === null ? undefined : this.#table(held.table);
    if (held === null || found === undefined || held.editing !== null || this.#closed) return false;
    if (found.block.collapsed) return false;
    const column = columnOf(found.table, held.cell);
    if (column === undefined || !tableShowsCell(found.table, held.cell)) return false;
    if (!this.#writable(found.block)) return false;
    const opened = cellValue(found.table, held.cell);
    const kept = this.#drafts.get(draftKey(held.table, held.cell));
    this.#drafts.delete(draftKey(held.table, held.cell));
    const text = entry === "replace" ? seed : kept ?? editorText(column, opened);
    const running = this.#start(held, opened, column.type === "choice" ? opened : text);
    this.#running = running;
    this.#set({
      ...held,
      editing: { session: running.session, entry, text, waiting: false },
    });
    this.#host.readable?.(held.table, CELL_TEXT_SIZE);
    return true;
  }

  /**
   * Starts an edit's sender and its listener for a press away, from the board's text `opened` and
   * the editor's first `text`.
   */
  #start(held: HeldCell, opened: string, text: string): Running {
    const session = newSessionId();
    const running: Running = {
      table: held.table,
      cell: held.cell,
      session,
      opened,
      sender: cellSender(
        held.table,
        held.cell,
        session,
        opened,
        text,
        this.#sendHost(session),
        // The rows of a pointed table are a window, never read back for another's typing.
        this.#table(held.table)?.block.content === undefined,
      ),
      shown: text,
      field: null,
      surface: null,
      composing: false,
      theirs: false,
      stop: () => {},
    };
    running.stop = this.#listenForPresses(running);
    return running;
  }

  /**
   * What an edit's sender needs, each callback answering only while that edit is the one open.
   */
  #sendHost(session: string) {
    // An edit that ended still sends; its cell is read from the edits that ended.
    const mine = () => this.#running?.session === session ? this.#running : null;
    const host = this.#host;
    return {
      run: (calls: readonly CommandCall[], group: string) => host.run(calls, group),
      later: (callback: () => void, ms: number) => host.later(callback, ms),
      ...(host.frame === undefined
        ? {}
        : { frame: (callback: () => void) => host.frame?.(callback) ?? (() => {}) }),
      seq: () => host.seq(),
      column: () => {
        const running = mine() ?? this.#lastOf(session);
        return running === null ? undefined : this.#columnNow(running);
      },
      value: () => {
        const running = mine() ?? this.#lastOf(session);
        return running === null ? undefined : this.#valueNow(running);
      },
      remote: (changes: TextChanges) => this.#remote(mine(), changes),
      held: (waiting: boolean) => this.#waiting(mine(), waiting),
      refused: (outcome: { readonly code: string; readonly message: string }) => {
        if (mine() !== null) {
          host.say(failure(translate("table.cellRefused", { reason: host.refusal(outcome) })));
        }
      },
      unsaved: (waiting: boolean) =>
        host.say(translate(waiting ? "table.cellNotSavedYet" : "table.cellSaved")),
      composing: () => mine()?.composing === true,
    };
  }

  #lastOf(session: string): Running | null {
    return this.#ended.get(session) ?? null;
  }

  /**
   * The edited cell's column on the board now, or undefined when the table, row or column is gone.
   */
  #columnNow(running: Running): TableColumn | undefined {
    const found = this.#table(running.table);
    if (found === undefined) return undefined;
    if (!found.table.rows.some((row) => row.id === running.cell.row)) return undefined;
    return columnOf(found.table, running.cell);
  }

  /**
   * The edited cell's text on the board now, or undefined when it is gone.
   */
  #valueNow(running: Running): string | undefined {
    const found = this.#table(running.table);
    if (found === undefined || this.#columnNow(running) === undefined) return undefined;
    return cellValue(found.table, running.cell);
  }

  /**
   * Says beside the editor whether the typed text waits for being no value of its column yet.
   */
  #waiting(running: Running | null, waiting: boolean): void {
    const held = this.#held;
    if (running === null || held?.editing === null || held === null) return;
    if (held.editing.waiting === waiting) return;
    this.#set({ ...held, editing: { ...held.editing, waiting } });
  }

  /**
   * Someone else changed the edited cell: their change, mapped onto what the person sees, is laid
   * into the editor with the caret kept where it was.
   */
  #remote(running: Running | null, changes: TextChanges): void {
    if (running === null) return;
    running.theirs = true;
    const field = running.field;
    const shown = running.shown;
    const next = changes.apply(textOf(shown)).toString();
    running.shown = next;
    if (field === null) return;
    const start = changes.mapPos(field.selectionStart ?? shown.length, 1);
    const end = changes.mapPos(field.selectionEnd ?? shown.length, 1);
    field.value = next;
    field.setSelectionRange(start, end);
  }

  /**
   * The editor of the open edit came to the page (`field` and the element around it, `surface`),
   * or left it with null.
   */
  attach(session: string, field: CellField | null, surface: Element | null): void {
    const running = this.#running;
    if (running === null || running.session !== session) return;
    running.field = field;
    running.surface = surface;
  }

  /**
   * The editor's text is now `value`. Text past MAX_CELL_TEXT characters, or holding a broken
   * character, is refused with a note, never cut: false then, and the editor shows `shown` again.
   */
  typed(session: string, value: string): boolean {
    const running = this.#running;
    if (running === null || running.session !== session || value === running.shown) return true;
    if (value.length > MAX_CELL_TEXT || !value.isWellFormed()) {
      const label = this.#label(running);
      this.#host.say(
        failure(
          value.length > MAX_CELL_TEXT
            ? translateCore("edit.tooLong", { label, max: MAX_CELL_TEXT })
            : translateCore("edit.brokenInserted"),
        ),
      );
      return false;
    }
    const changes = changeBetween(running.shown, value);
    running.shown = value;
    running.sender.local("title", changes);
    return true;
  }

  /**
   * The text the editor shows now, which a refused keystroke puts back.
   */
  shown(session: string): string | null {
    const running = this.#running;
    return running === null || running.session !== session ? null : running.shown;
  }

  /**
   * An edited cell's name for messages: its column and its row's place, "Due, row 3".
   */
  #label(running: Running): string {
    const found = this.#table(running.table);
    if (found === undefined) return "";
    return cellLabel(found.table, running.cell);
  }

  /**
   * An input method's composition began or ended in the editor; what it made is sent once it ends.
   */
  composing(session: string, composing: boolean): void {
    const running = this.#running;
    if (running === null || running.session !== session) return;
    running.composing = composing;
    if (!composing) running.sender.compositionEnded();
  }

  /**
   * A choice was picked in a choice cell's editor: `choice` (its id, or "" for no value) is the
   * cell's, kept, and the selection moves by `step` when one is given.
   */
  choose(session: string, choice: string, step?: CellStep): void {
    const running = this.#running;
    if (running === null || running.session !== session) return;
    const current = running.sender.current("title");
    if (choice !== current) running.sender.local("title", changeBetween(current, choice));
    running.shown = choice;
    this.leave("commit", step);
  }

  /**
   * A key pressed in the field of a cell of `type`: a spreadsheet editor's key ends the edit (kept
   * and moved, or put back) or puts text in at the caret (a line, today's date); any other key is
   * the field's own.
   */
  fieldKey(session: string, event: unknown, type: TableColumnType): FieldKey {
    const action = editorKeyAction(readPress(event), type);
    if (action === undefined || this.#running?.session !== session) return null;
    if (action.kind === "newline") return { kind: "insert", text: "\n" };
    if (action.kind === "today") return { kind: "insert", text: todayCell() };
    this.editorKey(session, action);
    return { kind: "ended" };
  }

  /**
   * A key the editor did not keep, as `editorKeyAction` read it.
   */
  editorKey(session: string, action: EditorKeyAction): void {
    const running = this.#running;
    if (running === null || running.session !== session) return;
    if (action.kind === "commit") this.leave("commit", action.step);
    else if (action.kind === "cancel") this.leave("escape");
  }

  /**
   * Listens, in the capture phase, for a press outside the editor: it ends the edit kept, and
   * goes on to do its own job (select another cell, another block, the empty board).
   */
  #listenForPresses(running: Running): () => void {
    const onPress = (event: Event) => {
      if (this.#running !== running || !pressLeaves(event)) return;
      const target = event.target;
      const inside = typeof Node !== "undefined" && target instanceof Node &&
        running.surface?.contains(target) === true;
      if (!inside) this.leave("press-away");
    };
    globalThis.addEventListener?.("pointerdown", onPress, true);
    return () => globalThis.removeEventListener?.("pointerdown", onPress, true);
  }

  /**
   * Ends the open edit: kept, put back, or with its cell gone; then, for a kept edit ended by a
   * key, the selection moves by `step` and the keyboard goes back to the board.
   */
  leave(reason: CellLeave, step?: CellStep): void {
    const running = this.#running;
    if (running === null) return;
    this.#running = null;
    running.stop();
    let kept = false;
    if (reason === "escape") this.#putBack(running);
    else if (reason === "removed") this.#offerBack(running);
    else kept = this.#keep(running);
    const held = this.#held;
    if (held !== null && held.editing?.session === running.session) {
      this.#set({ ...held, editing: null });
    }
    if (reason !== "commit" && reason !== "escape") return;
    // A kept edit in the cards layout goes on to the row's next field, its editor open.
    if (step !== undefined && reason === "commit" && kept && this.#openNextField(step)) return;
    // The cards layout keeps its field where it is: the arrows move between cards, not out of one.
    if (step !== undefined && !this.#inCards()) this.move(step);
    this.#host.focusBoard();
  }

  /**
   * Whether the held cell's table is shown as cards.
   */
  #inCards(): boolean {
    const held = this.#held;
    const found = held === null ? undefined : this.#table(held.table);
    return found !== undefined && tableLayout(found.table) === "cards";
  }

  /**
   * In the cards layout, holds the field `step` moves to in the held row and opens its editor
   * (Enter, Tab and the arrows in an editor walk the row's fields); false, with nothing opened,
   * past the row's first or last field, for a grid, and when the editor does not open.
   */
  #openNextField(step: CellStep): boolean {
    const held = this.#held;
    const found = held === null ? undefined : this.#table(held.table);
    if (held === null || found === undefined || tableLayout(found.table) !== "cards") return false;
    const next = steppedField(found.table, held.cell, step);
    if (next === null || !tableShowsCell(found.table, next)) return false;
    this.#set({ ...held, cell: next });
    this.#reveal(held.table, next);
    return this.edit("end");
  }

  /**
   * Sends what an edit left: its text read as its column's type, or refused by name when the
   * column cannot hold it, the cell put back and the text kept for Edit again. True when the text
   * was kept, false when it was refused or its cell was gone.
   */
  #keep(running: Running): boolean {
    const column = this.#columnNow(running);
    const text = running.sender.current("title");
    if (column === undefined) {
      this.#offerBack(running);
      return false;
    }
    const stored = typedCell(column, text);
    if (stored === undefined) {
      this.#refuseUnfit(running, column, text);
      return false;
    }
    if (stored !== text) running.sender.local("title", changeBetween(text, stored));
    this.#drain(running, stored);
    return true;
  }

  /**
   * Text its column cannot hold: the cell goes back to what it held when the edit opened, unless
   * someone else wrote it meanwhile, whose text stays (as Escape leaves it); the text is kept,
   * offered back with Edit again.
   */
  #refuseUnfit(running: Running, column: TableColumn, text: string): void {
    const key = draftKey(running.table, running.cell);
    this.#drafts.set(key, text);
    const current = running.sender.current("title");
    if (running.theirs) running.sender.close();
    else {
      if (current !== running.opened) {
        running.sender.local("title", changeBetween(current, running.opened));
      }
      this.#drain(running, running.opened, true);
    }
    const found = this.#table(running.table);
    const at = found?.table.columns.findIndex((each) => each.id === column.id) ?? 0;
    this.#host.say(failure(cellUnfit(column, columnName(column, Math.max(0, at)))), {
      label: translateCore("edit.editAgain"),
      run: () => this.#editAgain(running.table, running.cell),
    });
  }

  /**
   * Opens a cell again with the text kept for it.
   */
  #editAgain(table: string, cell: TableCellRef): void {
    const found = this.#table(table);
    if (found === undefined || !tableShowsCell(found.table, cell)) return;
    this.select(table, cell);
    this.edit("end");
  }

  /**
   * Escape: the cell goes back to the text it held when the edit opened, unless someone else
   * wrote it meanwhile, whose text stays as the board holds it.
   */
  #putBack(running: Running): void {
    if (running.theirs || this.#columnNow(running) === undefined) {
      running.sender.close();
      return;
    }
    const current = running.sender.current("title");
    if (current !== running.opened) {
      running.sender.local("title", changeBetween(current, running.opened));
    }
    this.#drain(running, running.opened, true);
  }

  /**
   * The cell is gone (its row, its column or its table removed by someone else): nothing is sent,
   * and the text typed is offered back to copy.
   */
  #offerBack(running: Running): void {
    const text = running.sender.current("title");
    running.sender.close();
    if (text.trim() === "" || text === running.opened) return;
    const gone = this.#table(running.table) === undefined ? "table.tableGone" : "table.cellGone";
    this.#host.say(failure(translate(gone)), {
      label: translateCore("edit.copyText"),
      run: () => this.#host.copy(text),
    });
  }

  /**
   * Sends what an edit left waiting and lets its sender go once the board took it; text the
   * board refuses is kept and offered again. `quiet` sends without offering anything back.
   */
  #drain(running: Running, text: string, quiet = false): void {
    this.#ended.set(running.session, running);
    const drained = running.sender.settle().then((saved) => {
      running.sender.close();
      this.#ended.delete(running.session);
      if (saved || quiet) return;
      this.#drafts.set(draftKey(running.table, running.cell), text);
      this.#host.say(failure(translate("table.cellNotSaved")), {
        label: translateCore("edit.editAgain"),
        run: () => this.#editAgain(running.table, running.cell),
      });
    });
    this.#draining.add(drained);
    void drained.finally(() => this.#draining.delete(drained));
  }

  /**
   * Resolves once every ended edit has sent what it left waiting.
   */
  async settled(): Promise<void> {
    await Promise.all([...this.#draining]);
  }

  /**
   * The selection changed: a held cell whose table is no longer selected alone is let go.
   */
  selectionChanged(ids: readonly string[]): void {
    const held = this.#held;
    if (held === null || (ids.length === 1 && ids[0] === held.table)) return;
    this.leave("press-away");
    this.#set(null);
  }

  /**
   * A patch arrived: the edit's sender hears of its table changing, and a held cell whose table,
   * row or column someone removed is let go, its editor's text offered back.
   */
  patched(patch: {
    readonly seq?: number;
    readonly blocks: readonly { readonly id: string }[];
    readonly removed: readonly string[];
    readonly loaded?: boolean;
  }): void {
    const held = this.#held;
    if (held === null) return;
    const touched = patch.removed.includes(held.table) ||
      patch.blocks.some((block) => block.id === held.table) || patch.loaded === true;
    if (!touched) return;
    const running = this.#running;
    const found = this.#table(held.table);
    if (found === undefined || found.block.collapsed || !tableShowsCell(found.table, held.cell)) {
      // A cell still on the board but filtered out of view, or in a table now collapsed, is kept:
      // an edit open ends kept and sent. One removed is offered back.
      const gone = running !== null && this.#columnNow(running) === undefined;
      this.leave(gone ? "removed" : "switch");
      this.#set(null);
      return;
    }
    const seq = patch.seq ?? this.#host.seq();
    if (patch.loaded === true) running?.sender.loaded(seq);
    else running?.sender.patched(seq);
  }

  /**
   * The board closes: an open edit ends and sends what was typed, and nothing more opens.
   */
  close(): void {
    this.leave("close");
    this.#set(null);
    this.#closed = true;
  }
}

/**
 * How far down a table's card its title bar ends, its border with it: a press above renames it.
 */
const TITLE_BAND = TABLE_BORDER_WIDTH + TABLE_TITLE_HEIGHT;
