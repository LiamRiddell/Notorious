/**
 * @module
 * The cells of a table that points at its dataset, edited where they sit (#1668, ADR-0477): the
 * table's rows are the window the page holds, so a press selects a cell of the window, typing is
 * sent as `board.table.cells.set` in the edit's group, and what the window shows afterwards is
 * never laid back into the editor (the person's typing is the last word until the edit ends). A
 * table whose window has not arrived holds no cell. Hostile: script-shaped and oversized text, a
 * row that leaves the window mid-edit, a refusal by the dataset, a locked table.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { composePage } from "@notorious/app/page";
import {
  MAX_CELL_TEXT,
  NO_STYLE,
  TABLE_BORDER_WIDTH,
  TABLE_HEADER_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
} from "@notorious/model/blocks";
import {
  type BoardEditorHost,
  type CellField,
  type CommandCall,
  type RunOutcome,
  type WindowedRows,
} from "@notorious/app/plugin";
import { TableCells } from "../src/tableCells.ts";
import { TABLES_PAGE } from "../module.ts";

composePage([TABLES_PAGE]);

/**
 * A field that keeps its text and selection, as an `input` does.
 */
class FakeField implements CellField {
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;

  constructor(value: string) {
    this.value = value;
    this.selectionStart = value.length;
    this.selectionEnd = value.length;
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  focus(): void {}
}

/**
 * A window of rows of one text column, which a test changes as the dataset would.
 */
function windowOf(rows: readonly string[]): WindowedRows {
  const shown = rows.map((value, at) => ({ id: `r${at}`, values: [value] }));
  return {
    state: {
      status: "ready",
      window: {
        sequence: 1,
        start: 0,
        total: rows.length,
        fields: ["c0"],
        columns: [{ id: "c0", name: "Name", type: "text", width: null }],
        rows: shown,
      },
    },
    first: 0,
    total: rows.length,
    visible: 60,
    show: () => {},
    scrollTo: () => {},
    reshape: () => {},
    onChange: () => () => {},
    close: () => {},
  };
}

/**
 * A pointed table 600 by 300 at the board's origin.
 */
function pointedBlock(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t",
    kind: "table",
    x: 0,
    y: 0,
    w: 600,
    h: 300,
    title: "Leads",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    content: { asset: "01JB8Q00000000000000000DOC" },
    ...fields,
  };
}

/**
 * The board the cells run on: a pointed table, its window (`null` before it arrives), the runs it
 * took and what it said; `answer` is what the dataset answers a run.
 */
function board(
  rows: WindowedRows | null = windowOf(["Acme", "Globex"]),
  fields: Partial<SceneBlock> = {},
) {
  const state: { rows: WindowedRows | null; answer: RunOutcome; selection: string[] } = {
    rows,
    answer: { ok: true, seq: null },
    selection: ["t"],
  };
  const runs: { calls: readonly CommandCall[]; group: string | null }[] = [];
  const said: string[] = [];
  const timers: (() => void)[] = [];
  const block = pointedBlock(fields);
  const host: BoardEditorHost = {
    block: (id) => id === "t" ? block : undefined,
    pointedRows: (id) => id === "t" ? state.rows ?? undefined : undefined,
    refusesWrite: () => false,
    sayLocked: () => void said.push("locked"),
    pin: () => {},
    selection: () => state.selection,
    select: (ids) => void (state.selection = [...ids]),
    leaveOtherEdits: () => {},
    run: (calls, group) => {
      runs.push({ calls, group });
      return Promise.resolve(state.answer);
    },
    seq: () => 0,
    say: (message) => void said.push(messageText(message)),
    copy: () => {},
    refusal: (outcome) => outcome.message,
    focusBoard: () => {},
    zoom: () => 1,
    later: (callback) => {
      timers.push(callback);
      return () => void timers.splice(timers.indexOf(callback), 1);
    },
  };
  const cells = new TableCells(host);
  return {
    cells,
    state,
    runs,
    said,
    /**
     * Runs the timers waiting and lets the answers land.
     */
    tick: async () => {
      for (const timer of timers.splice(0)) timer();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

/**
 * A board point inside the cell of the grid's `row` (from 0) in the first column.
 */
function pointIn(row: number): { x: number; y: number } {
  return {
    x: TABLE_BORDER_WIDTH + 5,
    y: TABLE_BORDER_WIDTH + TABLE_TITLE_HEIGHT + TABLE_HEADER_HEIGHT + row * TABLE_ROW_HEIGHT + 5,
  };
}

/**
 * Opens cell `row` of the first column and attaches a field holding what the editor opens with.
 */
function opened(made: ReturnType<typeof board>, row: string): FakeField {
  made.cells.select("t", { row, column: "c0" });
  assert(made.cells.edit("end"), "the editor opens");
  const editing = made.cells.current()?.editing;
  assert(editing !== undefined && editing !== null);
  const field = new FakeField(editing.text);
  made.cells.attach(editing.session, field, null);
  return field;
}

/**
 * Types `value` into the open editor's field.
 */
function type(made: ReturnType<typeof board>, field: FakeField, value: string): boolean {
  const session = made.cells.current()?.editing?.session ?? "";
  field.value = value;
  return made.cells.typed(session, value);
}

/**
 * The text the open editor shows now.
 */
function shown(made: ReturnType<typeof board>): string | null {
  return made.cells.shown(made.cells.current()?.editing?.session ?? "");
}

Deno.test("pointed cells: a press selects a cell of the window and a second opens it with its text", () => {
  const made = board();
  assert(made.cells.pointer("t", pointIn(1)));
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "c0" });
  assert(made.cells.pointer("t", pointIn(1)));
  assertEquals(made.cells.current()?.editing?.text, "Globex");
});

Deno.test("pointed cells: a table whose window has not arrived holds no cell", () => {
  const made = board(null);
  assertEquals(made.cells.pointer("t", pointIn(0)), false);
  assertEquals(made.cells.current(), null);
  made.cells.select("t", { row: "r0", column: "c0" });
  assertEquals(made.cells.edit("end"), false);
});

Deno.test("pointed cells: typing is sent as one cells.set of the cell in the edit's group", async () => {
  const made = board();
  const field = opened(made, "r0");
  assert(type(made, field, "Acme Ltd"));
  await made.tick();
  const first = made.runs[0];
  assertEquals(first?.calls, [{
    command: "board.table.cells.set",
    input: { id: "t", cells: [{ row: "r0", column: "c0", value: "Acme Ltd" }] },
  }]);
  assertEquals(first?.group, made.cells.current()?.editing?.session);
  // The window still shows the old text and a patch comes: it is never laid into the editor.
  made.state.rows = windowOf(["Acme", "Globex"]);
  made.cells.patched({ seq: 3, blocks: [{ id: "t" }], removed: [] });
  assertEquals(shown(made), "Acme Ltd");
  assertEquals(field.value, "Acme Ltd");
});

Deno.test("pointed cells: script-shaped text stays text, and text past the limit is refused", async () => {
  const made = board();
  const field = opened(made, "r0");
  assert(type(made, field, "<script>alert(1)</script>"));
  await made.tick();
  assertEquals(
    made.runs[0]?.calls[0]?.input["cells"],
    [{ row: "r0", column: "c0", value: "<script>alert(1)</script>" }],
  );
  assertEquals(type(made, field, "x".repeat(MAX_CELL_TEXT + 1)), false);
  assertEquals(shown(made), "<script>alert(1)</script>");
});

Deno.test("pointed cells: a dataset's refusal is said and what was typed is kept", async () => {
  const made = board();
  made.state.answer = { ok: false, code: "invalid", message: "no such row" };
  const field = opened(made, "r0");
  type(made, field, "Acme Ltd");
  await made.tick();
  assert(made.said.some((message) => message.includes("no such row")), made.said.join("|"));
  assertEquals(shown(made), "Acme Ltd");
});

Deno.test("pointed cells: a row that leaves the window mid-edit ends the edit", async () => {
  const made = board();
  const field = opened(made, "r1");
  type(made, field, "Globex Inc");
  made.state.rows = windowOf(["Acme"]);
  made.cells.patched({ blocks: [{ id: "t" }], removed: [] });
  await made.tick();
  assertEquals(made.cells.current(), null);
});

Deno.test("pointed cells: a collapsed table and a table locked in place hold no editor", () => {
  const collapsed = board(windowOf(["Acme"]), { collapsed: true });
  assertEquals(collapsed.cells.pointer("t", pointIn(0)), false);
  const locked = board(windowOf(["Acme"]), { locked: true });
  locked.cells.select("t", { row: "r0", column: "c0" });
  assertEquals(locked.cells.edit("end"), false);
  assert(locked.said.includes("locked"));
});

Deno.test("pointed cells: the arrows past the rows shown scroll the rows on, and a table that shows all of them does not", () => {
  const jumps: number[] = [];
  const long = {
    ...windowOf(["Acme", "Globex"]),
    total: 100,
    scrollTo: (to: number) => void jumps.push(to),
  };
  const made = board(long);
  made.cells.select("t", { row: "r1", column: "c0" });
  made.cells.move("down");
  assertEquals(jumps, [1]);
  made.cells.move("bottom");
  made.cells.select("t", { row: "r0", column: "c0" });
  made.cells.move("up");
  // The span is at its start (first is 0), so nothing scrolls up.
  assertEquals(jumps, [1, 100]);
  const whole: number[] = [];
  const short = { ...windowOf(["Acme", "Globex"]), scrollTo: (to: number) => void whole.push(to) };
  const other = board(short);
  other.cells.select("t", { row: "r1", column: "c0" });
  other.cells.move("down");
  assertEquals(whole, []);
});
