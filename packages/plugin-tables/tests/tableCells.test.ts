/**
 * @module
 * A table's cells edited where they sit (../src/tableCells.ts, #1409): a press on the
 * selected table selects a cell and a second opens it; the keys move, edit and empty it as a
 * spreadsheet's do; typing goes to the board as it happens in the edit's group, held while it does
 * not read as the column's type; the end reads the text as the type or refuses it by name, the
 * cell put back and the text offered again; Escape puts the cell back; and the paths people take:
 * a row, a column or the table removed mid-edit, two people typing in one cell, the board closed
 * or out of reach mid-send, a board open only to read, a table locked in place. Hostile text
 * throughout: oversized values, script-shaped text, look-alike letters and prototype names.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { composePage } from "@notorious/app/page";
import {
  cardPlaces,
  MAX_CELL_TEXT,
  NO_STYLE,
  TABLE_BORDER_WIDTH,
  TABLE_CARD_FIELD_HEIGHT,
  TABLE_HEADER_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
  type TableData,
  withTableChange,
} from "@notorious/model/blocks";
import type { TableEdit } from "@notorious/protocol";
import {
  type BoardEditorHost,
  type CellField,
  changeBetween,
  COLUMN_MENU_POPUP,
  type CommandCall,
  type KeyPress,
  RETRY_MS,
  type RunOutcome,
  UNREACHABLE,
} from "@notorious/app/plugin";
import { TableCells } from "../src/tableCells.ts";
import { cellValue } from "../src/cellReading.ts";
import { TABLES_PAGE } from "../module.ts";

// The table's definition joins the page's model with the plugin's page parts.
composePage([TABLES_PAGE]);

/**
 * A table of a text column, a number column named after the prototype, a date and a choice.
 */
function sampleTable(): TableData {
  return {
    columns: [
      { id: "name", name: "Name", type: "text", order: "V1" },
      { id: "kg", name: "__proto__", type: "number", order: "V2" },
      { id: "due", name: "Due", type: "date", order: "V3" },
      {
        id: "status",
        name: "Status",
        type: "choice",
        order: "V4",
        choices: [{ id: "done", name: "Done", color: "green" }, { id: "todo", name: "To do" }],
      },
    ],
    rows: [
      { id: "r1", order: "V1", cells: { name: "Tent", kg: "2" } },
      { id: "r2", order: "V2", cells: { name: "Stove" } },
    ],
  };
}

/**
 * A table block at the board's origin holding `table`.
 */
function tableBlock(table: TableData, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t",
    kind: "table",
    x: 0,
    y: 0,
    w: 720,
    h: 200,
    title: "Kit",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    table,
    ...fields,
  };
}

/**
 * A field that keeps its text and selection, as an `input` does.
 */
class FakeField implements CellField {
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  focused = false;

  constructor(value: string) {
    this.value = value;
    this.selectionStart = value.length;
    this.selectionEnd = value.length;
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  focus(): void {
    this.focused = true;
  }
}

/**
 * The board the cells run on: one table, the runs it took with their groups, what it said, the
 * timers waiting, and a switch that makes it unreachable.
 */
function board(table: TableData = sampleTable(), fields: Partial<SceneBlock> = {}) {
  const blocks = new Map<string, SceneBlock>([["t", tableBlock(table, fields)]]);
  const runs: { calls: readonly CommandCall[]; group: string | null }[] = [];
  const said: { message: string; action: string | null; run: (() => void) | null }[] = [];
  const copied: string[] = [];
  const timers: (() => void)[] = [];
  const state = {
    seq: 0,
    unreachable: false,
    readOnly: false,
    selection: ["t"],
    pinned: "",
    zoom: 1,
    columnMenus: 0,
  };
  let cells: TableCells | null = null;
  const apply = (call: CommandCall): RunOutcome => {
    const block = blocks.get("t");
    const input = call.input;
    const set: unknown = input["cells"];
    if (block?.table === undefined || !Array.isArray(set)) {
      return { ok: false, code: "missing", message: "no table" };
    }
    let next = block.table;
    for (const cell of set) {
      const edit: TableEdit = {
        change: "cell",
        row: String(Reflect.get(cell, "row")),
        column: String(Reflect.get(cell, "column")),
        value: String(Reflect.get(cell, "value")) === ""
          ? null
          : String(Reflect.get(cell, "value")),
      };
      next = withTableChange(next, edit);
    }
    blocks.set("t", { ...block, table: next });
    return { ok: true, seq: ++state.seq };
  };
  const host: BoardEditorHost = {
    block: (id) => blocks.get(id),
    refusesWrite: () => {
      if (state.readOnly) said.push({ message: "read only", action: null, run: null });
      return state.readOnly;
    },
    sayLocked: () => void said.push({ message: "locked", action: null, run: null }),
    pin: (id) => {
      state.pinned = id ?? "";
    },
    selection: () => state.selection,
    select: (ids) => {
      state.selection = [...ids];
      cells?.selectionChanged(ids);
    },
    leaveOtherEdits: () => {},
    run: (calls, group) => {
      runs.push({ calls, group });
      if (state.unreachable) return Promise.reject(new Error("core stopped"));
      const outcome = calls.map(apply).find((each) => !each.ok) ?? { ok: true, seq: state.seq };
      return Promise.resolve(outcome);
    },
    seq: () => state.seq,
    say: (message, action) =>
      void said.push({
        message: messageText(message),
        action: action?.label ?? null,
        run: action?.run ?? null,
      }),
    copy: (text) => void copied.push(text),
    refusal: (outcome) => outcome.message,
    focusBoard: () => {},
    zoom: () => state.zoom,
    later: (callback) => {
      timers.push(callback);
      return () => void timers.splice(timers.indexOf(callback), 1);
    },
    // Only the Column menu's popup counts, named by its id.
    openPopup: (popup) => void (popup === COLUMN_MENU_POPUP && state.columnMenus++),
  };
  cells = new TableCells(host);
  const made = cells;
  return {
    cells: made,
    blocks,
    runs,
    said,
    copied,
    state,
    /**
     * Runs every timer waiting, then lets the board's answers land and tells the cells of them.
     */
    tick: async () => {
      for (const timer of timers.splice(0)) timer();
      await new Promise((resolve) => setTimeout(resolve, 0));
      made.patched({ seq: state.seq, blocks: [{ id: "t" }], removed: [] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    /**
     * The text of cell `row` and `column` on the board now.
     */
    cell: (row: string, column: string) =>
      cellValue(blocks.get("t")?.table ?? { columns: [], rows: [] }, { row, column }),
  };
}

/**
 * A press of `key` with no modifiers but those given.
 */
function press(key: string, held: Partial<KeyPress> = {}): KeyPress {
  return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...held };
}

/**
 * A board point inside the cell of the grid's `row` (from 0) and the column starting at `left`.
 */
function pointIn(row: number, left = 0): { x: number; y: number } {
  return {
    x: TABLE_BORDER_WIDTH + left + 5,
    y: TABLE_BORDER_WIDTH + TABLE_TITLE_HEIGHT + TABLE_HEADER_HEIGHT + row * TABLE_ROW_HEIGHT + 5,
  };
}

/**
 * Opens cell `row`, `column` and attaches a field holding what the editor opens with.
 */
function opened(made: ReturnType<typeof board>, row: string, column: string): FakeField {
  made.cells.select("t", { row, column });
  assert(made.cells.edit("end"), "the editor opens");
  return attachField(made);
}

/**
 * Attaches a field to the open editor, holding the text it opens with.
 */
function attachField(made: ReturnType<typeof board>): FakeField {
  const editing = made.cells.current()?.editing;
  assert(editing !== undefined && editing !== null, "an editor is open");
  const field = new FakeField(editing.text);
  made.cells.attach(editing.session, field, null);
  return field;
}

/**
 * Types `value` into the open editor's field, as its input event says.
 */
function type(made: ReturnType<typeof board>, field: FakeField, value: string): boolean {
  const session = made.cells.current()?.editing?.session ?? "";
  field.value = value;
  return made.cells.typed(session, value);
}

Deno.test("table cells: a press selects a cell, a second opens it, the title renames", () => {
  const made = board();
  assert(made.cells.pointer("t", pointIn(1)));
  assertEquals(made.cells.current()?.cell, { row: "r2", column: "name" });
  assertEquals(made.state.pinned, "t");
  assertEquals(made.cells.current()?.editing, null);
  assert(made.cells.pointer("t", pointIn(1)));
  assertEquals(made.cells.current()?.editing?.text, "Stove");
  // The title bar is the name's; a press on a column's name selects its cell in the row held
  // (#1410), and a press past the last row lets the cell go.
  assertEquals(made.cells.pointer("t", { x: 20, y: 10 }), false);
  assert(made.cells.pointer("t", { x: 20, y: TABLE_TITLE_HEIGHT + 10 }));
  assertEquals(made.cells.current()?.cell, { row: "r2", column: "name" });
  assertEquals(made.cells.current()?.editing, null);
  assert(made.cells.pointer("t", { x: 20, y: pointIn(5).y }));
  assertEquals(made.cells.current(), null);
  assertEquals(made.state.pinned, "");
  // A block that is no table is not the cells'.
  made.blocks.set("n", { ...tableBlock(sampleTable()), id: "n", kind: "note" });
  assertEquals(made.cells.pointer("n", pointIn(0)), false);
  assertEquals(made.cells.pointer("missing", pointIn(0)), false);
});

Deno.test("table cells: the keys move as a spreadsheet's and leave the board's own keys", () => {
  const made = board();
  made.cells.select("t", { row: "r1", column: "name" });
  assert(made.cells.key(press("ArrowRight")));
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "kg" });
  assert(made.cells.key(press("Tab", { shiftKey: true })));
  assertEquals(made.cells.current()?.cell.column, "name");
  assert(made.cells.key(press("End")));
  assertEquals(made.cells.current()?.cell.column, "status");
  assert(made.cells.key(press("Tab")));
  assertEquals(made.cells.current()?.cell, { row: "r2", column: "name" });
  assert(made.cells.key(press("ArrowUp", { ctrlKey: true })));
  assertEquals(made.cells.current()?.cell.row, "r1");
  assert(made.cells.key(press("Enter", { shiftKey: true })));
  // Undo, the zoom keys and chords stay the board's.
  assertEquals(made.cells.key(press("z", { ctrlKey: true })), false);
  assertEquals(made.cells.key(press("=", { ctrlKey: true })), false);
  assert(made.cells.key(press("Escape")));
  assertEquals(made.cells.current(), null);
  assertEquals(made.cells.key(press("ArrowDown")), false);
});

Deno.test("table cells: typing goes as it happens, in the edit's group, and undoes as one", async () => {
  const made = board();
  const field = opened(made, "r1", "name");
  const session = made.cells.current()?.editing?.session;
  type(made, field, "Tent ");
  await made.tick();
  type(made, field, "Tent poles");
  await made.tick();
  assertEquals(made.cell("r1", "name"), "Tent poles");
  assert(made.runs.length >= 2);
  assert(made.runs.every((run) => run.group === session), "every change carries the group");
  assert(made.runs.every((run) => run.calls[0]?.command === "board.table.cells.set"));
  made.cells.editorKey(session ?? "", { kind: "commit", step: "down" });
  await made.cells.settled();
  assertEquals(made.cells.current(), {
    table: "t",
    cell: { row: "r2", column: "name" },
    editing: null,
  });
});

Deno.test("table cells: a key typed on a selected cell replaces its text, Delete empties it", async () => {
  const made = board();
  made.cells.select("t", { row: "r1", column: "name" });
  assert(made.cells.key(press("M")));
  assertEquals(made.cells.current()?.editing?.text, "M");
  assertEquals(made.cells.current()?.editing?.entry, "replace");
  const field = attachField(made);
  type(made, field, "Map");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  await made.cells.settled();
  assertEquals(made.cell("r1", "name"), "Map");
  made.cells.select("t", { row: "r2", column: "name" });
  assert(made.cells.key(press("Delete")));
  await made.tick();
  assertEquals(made.cell("r2", "name"), "");
  // Backspace opens the cell empty, and a held key repeating opens nothing again.
  assert(made.cells.key(press("Backspace")));
  assertEquals(made.cells.current()?.editing?.text, "");
});

Deno.test("table cells: a number waits while it does not read as one, and is read at the end", async () => {
  const made = board();
  const field = opened(made, "r2", "kg");
  type(made, field, "1,");
  await made.tick();
  assertEquals(made.runs.length, 0, "a number half typed is not sent");
  assertEquals(made.cells.current()?.editing?.waiting, true);
  type(made, field, "1,200");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  await made.cells.settled();
  assertEquals(made.cell("r2", "kg"), "1200");
  assertEquals(made.said, []);
});

Deno.test("table cells: text a column cannot hold is refused by name, the cell put back, the text offered again", async () => {
  const made = board();
  const field = opened(made, "r1", "kg");
  type(made, field, "25");
  await made.tick();
  assertEquals(made.cell("r1", "kg"), "25", "a number is sent as it is typed");
  type(made, field, "25 kilos");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  await made.cells.settled();
  assertEquals(made.cell("r1", "kg"), "2", "the cell is back as it was");
  const refusal = made.said.at(-1);
  assert(refusal?.message.includes("__proto__"), refusal?.message);
  assertEquals(refusal?.action !== null, true);
  // Edit again opens the cell with the text kept.
  refusal?.run?.();
  assertEquals(made.cells.current()?.editing?.text, "25 kilos");
});

Deno.test("table cells: a refused value leaves someone else's text written meanwhile", async () => {
  const made = board();
  const field = opened(made, "r1", "kg");
  type(made, field, "25");
  await made.tick();
  const block = present(made.blocks.get("t"), "the table");
  const table = present(block.table, "its data");
  // Someone else writes the cell mid-edit; the person then types text the column cannot hold.
  made.blocks.set("t", {
    ...block,
    table: withTableChange(table, { change: "cell", row: "r1", column: "kg", value: "30" }),
  });
  made.state.seq += 1;
  made.cells.patched({ seq: made.state.seq, blocks: [{ id: "t" }], removed: [] });
  assertEquals(field.value, "30");
  type(made, field, "30 kilos");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  await made.cells.settled();
  assertEquals(made.cell("r1", "kg"), "30", "their text stays");
  assert(made.said.at(-1)?.message.includes("__proto__"));
  made.said.at(-1)?.run?.();
  assertEquals(made.cells.current()?.editing?.text, "30 kilos", "the text is kept");
});

Deno.test("table cells: a choice is picked by name, look-alike letters never match one", async () => {
  const made = board();
  made.cells.select("t", { row: "r1", column: "status" });
  assert(made.cells.edit("end"));
  const session = made.cells.current()?.editing?.session ?? "";
  made.cells.choose(session, "todo", "down");
  await made.cells.settled();
  assertEquals(made.cell("r1", "status"), "todo");
  // A pick of a choice that is not the column's is refused by name and changes nothing.
  made.cells.select("t", { row: "r2", column: "status" });
  assert(made.cells.edit("end"));
  const second = made.cells.current()?.editing?.session ?? "";
  made.cells.choose(second, "Dоne");
  await made.cells.settled();
  assertEquals(made.cell("r2", "status"), "");
  assert(made.said.at(-1)?.message.includes("Status"));
});

Deno.test("table cells: Escape puts the cell back, unless someone else wrote it meanwhile", async () => {
  const made = board();
  const field = opened(made, "r1", "name");
  type(made, field, "Tarp");
  await made.tick();
  assertEquals(made.cell("r1", "name"), "Tarp");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", { kind: "cancel" });
  await made.cells.settled();
  assertEquals(made.cell("r1", "name"), "Tent");
  // Someone else types into the cell mid-edit: their text is laid into the field and stays.
  const again = opened(made, "r1", "name");
  type(made, again, "Tent!");
  await made.tick();
  const block = present(made.blocks.get("t"), "the table");
  const table = present(block.table, "its data");
  const theirs = withTableChange(table, {
    change: "cell",
    row: "r1",
    column: "name",
    value: ">Tent!",
  });
  made.blocks.set("t", { ...block, table: theirs });
  made.state.seq += 1;
  made.cells.patched({ seq: made.state.seq, blocks: [{ id: "t" }], removed: [] });
  assertEquals(again.value, ">Tent!", "their text laid into the field");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", { kind: "cancel" });
  await made.cells.settled();
  assertEquals(made.cell("r1", "name"), ">Tent!");
});

Deno.test("table cells: two people typing in one cell each keep their text", async () => {
  const made = board();
  const field = opened(made, "r2", "name");
  type(made, field, "Stove top");
  await made.tick();
  const block = present(made.blocks.get("t"), "the table");
  const table = present(block.table, "its data");
  // The other person added " gas" after "Stove" on their side.
  const theirs = withTableChange(table, {
    change: "cell",
    row: "r2",
    column: "name",
    value: "Stove top gas",
  });
  made.blocks.set("t", { ...block, table: theirs });
  made.state.seq += 1;
  made.cells.patched({ seq: made.state.seq, blocks: [{ id: "t" }], removed: [] });
  assertEquals(field.value, "Stove top gas");
  type(made, field, "Stove top gas!");
  await made.tick();
  assertEquals(made.cell("r2", "name"), "Stove top gas!");
});

Deno.test("table cells: a row, a column or the table removed mid-edit offers the text back", async () => {
  // Each removal by someone else mid-edit, then what is sent and what is offered back.
  for (const removal of ["row", "column", "table"] as const) {
    const made = board();
    const field = opened(made, "r1", "name");
    type(made, field, "Tent pegs");
    const before = made.runs.length;
    const block = present(made.blocks.get("t"), "the table");
    const table = present(block.table, "its data");
    if (removal === "table") made.blocks.delete("t");
    else {
      const edit: TableEdit = removal === "row"
        ? { change: "rowRemove", row: "r1" }
        : { change: "columnRemove", column: "name" };
      made.blocks.set("t", { ...block, table: withTableChange(table, edit) });
    }
    made.cells.patched({
      seq: ++made.state.seq,
      blocks: removal === "table" ? [] : [{ id: "t" }],
      removed: removal === "table" ? ["t"] : [],
    });
    await made.cells.settled();
    assertEquals(made.cells.current(), null, removal);
    assertEquals(made.runs.length, before, `nothing more is sent (${removal})`);
    const offer = made.said.at(-1);
    assertEquals(offer?.action, "Copy text");
    offer?.run?.();
    assertEquals(made.copied, ["Tent pegs"]);
  }
});

Deno.test("table cells: collapsing the table mid-edit keeps what was typed and lets the cell go (#1507)", async () => {
  const made = board();
  const field = opened(made, "r1", "name");
  type(made, field, "Tent pegs");
  // Someone else (or the person, with Alt+C) collapses the table while the editor is open.
  const block = present(made.blocks.get("t"), "the table");
  made.blocks.set("t", { ...block, collapsed: true });
  made.cells.patched({ seq: ++made.state.seq, blocks: [{ id: "t" }], removed: [] });
  await made.cells.settled();
  await made.tick();
  assertEquals(made.cells.current(), null, "no cell is held in a collapsed table");
  assertEquals(made.state.pinned, "", "the table is let go of the card layer's pin");
  assertEquals(made.cell("r1", "name"), "Tent pegs", "the edit is kept and sent, never lost");
  // Nothing is offered back: the cell is still on the board.
  assertEquals(made.said.some((each) => each.action === "Copy text"), false);
});

Deno.test("table cells: collapsing the table with a cell only selected lets it go (#1507)", () => {
  const made = board();
  made.cells.select("t", { row: "r1", column: "name" });
  assert(made.cells.current() !== null);
  const block = present(made.blocks.get("t"), "the table");
  made.blocks.set("t", { ...block, collapsed: true });
  made.cells.patched({ seq: 1, blocks: [{ id: "t" }], removed: [] });
  assertEquals(made.cells.current(), null);
});

Deno.test("table cells: a collapsed table draws no cell, so a press, a selection or an edit holds none (#1507)", () => {
  const made = board(sampleTable(), { collapsed: true });
  // A press is the title's: it is not answered here, and the header's name is what it renames.
  assertEquals(made.cells.pointer("t", pointIn(0)), false);
  assertEquals(made.cells.pointer("t", { x: 20, y: TABLE_TITLE_HEIGHT + 10 }), false);
  made.cells.select("t", { row: "r1", column: "name" });
  assertEquals(made.cells.current(), null);
  assertEquals(made.cells.edit("end"), false);
  assertEquals(made.state.pinned, "");
  // Expanded again, the same table takes its cells.
  const block = present(made.blocks.get("t"), "the table");
  made.blocks.set("t", { ...block, collapsed: false });
  assert(made.cells.pointer("t", pointIn(0)));
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "name" });
});

Deno.test("table cells: another writer editing a collapsed table changes nothing in the cells (#1507)", () => {
  const made = board(sampleTable(), { collapsed: true });
  const block = present(made.blocks.get("t"), "the table");
  const table = present(block.table, "its data");
  made.blocks.set("t", {
    ...block,
    table: withTableChange(table, { change: "cell", row: "r1", column: "name", value: "Tarp" }),
  });
  made.cells.patched({ seq: 1, blocks: [{ id: "t" }], removed: [] });
  assertEquals(made.cells.current(), null);
  assertEquals(made.runs.length, 0, "the cells send nothing of their own");
  assertEquals(made.cell("r1", "name"), "Tarp");
});

Deno.test("table cells: a board out of reach keeps the cell and sends it again, also after closing", async () => {
  const made = board();
  const field = opened(made, "r1", "name");
  made.state.unreachable = true;
  type(made, field, "Tent fly");
  await made.tick();
  assert(made.said.some((each) => each.message.includes("Not saved yet")), "not saved yet said");
  made.cells.close();
  const settled = made.cells.settled();
  made.state.unreachable = false;
  await made.tick();
  await new Promise((resolve) => setTimeout(resolve, RETRY_MS / 100));
  await made.tick();
  await settled;
  assertEquals(made.cell("r1", "name"), "Tent fly");
  // Closed, nothing opens again.
  made.cells.select("t", { row: "r1", column: "name" });
  assertEquals(made.cells.current(), null);
  assertEquals(UNREACHABLE, "unreachable");
});

Deno.test("table cells: a read-only board or a locked table opens no editor and says why", () => {
  const made = board();
  made.state.readOnly = true;
  made.cells.select("t", { row: "r1", column: "name" });
  assertEquals(made.cells.edit("end"), false);
  assertEquals(made.cells.key(press("x")), true);
  assertEquals(made.cells.current()?.editing, null);
  assert(made.said.some((each) => each.message === "read only"));
  const locked = board(sampleTable(), { locked: true });
  locked.cells.select("t", { row: "r1", column: "name" });
  assertEquals(locked.cells.edit("end"), false);
  assertEquals(locked.said.at(-1)?.message, "locked");
  // A locked table is not emptied by Delete either.
  locked.cells.key(press("Delete"));
  assertEquals(locked.runs.length, 0);
});

Deno.test("table cells: hostile text: oversized refused, script-shaped and prototype words kept as text", async () => {
  const made = board();
  const field = opened(made, "r1", "name");
  assertEquals(type(made, field, "x".repeat(MAX_CELL_TEXT + 1)), false);
  assert(made.said.at(-1)?.message.includes(String(MAX_CELL_TEXT).slice(0, 1)));
  assertEquals(type(made, field, "\uD800 broken"), false);
  for (const text of ["<script>alert(1)</script>", ...PROTOTYPE_WORDS]) {
    assert(type(made, field, text));
    await made.tick();
    assertEquals(made.cell("r1", "name"), text);
  }
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  await made.cells.settled();
});

Deno.test("table cells: letting the table go ends the edit kept, and a gone cell is never selected", async () => {
  const made = board();
  const field = opened(made, "r1", "name");
  type(made, field, "Tent!");
  made.cells.selectionChanged([]);
  await made.cells.settled();
  assertEquals(made.cells.current(), null);
  assertEquals(made.cell("r1", "name"), "Tent!");
  // A press away from the editor keeps the text too.
  const again = opened(made, "r2", "name");
  type(made, again, "Stove!");
  made.cells.leave("press-away");
  await made.cells.settled();
  assertEquals(made.cell("r2", "name"), "Stove!");
  // Editing a cell the grid does not show opens nothing.
  made.cells.select("t", { row: "gone", column: "name" });
  assertEquals(made.cells.edit("end"), false);
  // A change set laid in with no edit open changes nothing.
  assertEquals(changeBetween("", "").empty, true);
});

Deno.test("table cells: a table held far out draws its grid alone, near again with its cells", () => {
  const made = board();
  made.state.zoom = 0.05;
  made.cells.select("t", { row: "r1", column: "name" });
  assert(made.cells.drawsFar("t"));
  let told = 0;
  const stop = made.cells.subscribe(() => told++);
  made.cells.zoomed(0.06);
  assertEquals(told, 0, "a zoom that stays far out tells nobody");
  made.cells.zoomed(1);
  assertEquals([made.cells.drawsFar("t"), told], [false, 1]);
  stop();
  made.cells.release();
  made.cells.zoomed(0.05);
  assertEquals(made.cells.drawsFar("t"), false, "nothing held, nothing drawn far");
});

Deno.test("table cells: a press on a column's name selects its cell and opens its menu (#1410)", async () => {
  const made = board();
  const names = TABLE_BORDER_WIDTH + TABLE_TITLE_HEIGHT + 10;
  // With no cell held, the column's cell in the first row shown; the menu once the press is over.
  assert(made.cells.pointer("t", { x: TABLE_BORDER_WIDTH + 170, y: names }));
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "kg" });
  assertEquals(made.state.columnMenus, 0);
  await made.tick();
  assertEquals(made.state.columnMenus, 1);
  // With a cell held, its row stays; an edit open ends kept.
  const field = opened(made, "r2", "name");
  type(made, field, "Stove top");
  assert(made.cells.pointer("t", { x: TABLE_BORDER_WIDTH + 330, y: names }));
  assertEquals(made.cells.current()?.cell, { row: "r2", column: "due" });
  assertEquals(made.cells.current()?.editing, null);
  // The cell moved on before the press was over: no menu for a cell no longer held.
  made.cells.move("left");
  await made.tick();
  assertEquals(made.state.columnMenus, 1);
  assertEquals(made.cell("r2", "name"), "Stove top");
  // Past the last column, the names row lets the cell go.
  assert(made.cells.pointer("t", { x: 5_000, y: names }));
  assertEquals(made.cells.current(), null);
});

Deno.test("table cells: a column's name pressed with every row filtered out opens nothing", async () => {
  const hidden: TableData = {
    ...sampleTable(),
    view: { filters: [{ column: "name", test: "is", value: "nothing matches" }] },
  };
  const made = board(hidden);
  assert(made.cells.pointer("t", { x: TABLE_BORDER_WIDTH + 20, y: TABLE_TITLE_HEIGHT + 12 }));
  assertEquals(made.cells.current(), null);
  await made.tick();
  assertEquals(made.state.columnMenus, 0);
  // Not numbers, a press reads no cell and no column.
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    made.cells.pointer("t", { x: value, y: value });
    assertEquals(made.cells.current(), null);
  }
});

/**
 * The sample table with two text columns past a card's four fields, shown as cards.
 */
function cardsTable(): TableData {
  const sample = sampleTable();
  return {
    ...sample,
    columns: [
      ...sample.columns,
      { id: "notes", name: "Notes", type: "text", order: "V5" },
      { id: "extra", name: "Extra", type: "text", order: "V6" },
    ],
    rows: [
      ...sample.rows,
      { id: "r3", order: "V3", cells: { name: "Lamp" } },
    ],
    view: { layout: "cards" },
  };
}

/**
 * A board of `table` (the cards table unless given), two cards across.
 */
function cardsBoard(table: TableData = cardsTable(), fields: Partial<SceneBlock> = {}) {
  return board(table, { w: 480, h: 400, ...fields });
}

/**
 * A board point on card `at` (from 0, in reading order), on its field `field` (from 0).
 */
function onCard(table: TableData, at: number, field = 0): { x: number; y: number } {
  const place = cardPlaces(table, 480)[at];
  assert(place !== undefined, `card ${at} is there`);
  return { x: place.x + 6, y: place.y + field * TABLE_CARD_FIELD_HEIGHT + 6 };
}

Deno.test("table cards: a press holds the card's row and the field pressed, a second opens it (#1428)", () => {
  const table = cardsTable();
  const made = cardsBoard(table);
  assert(made.cells.pointer("t", onCard(table, 1, 0)));
  assertEquals(made.cells.current()?.cell, { row: "r2", column: "name" });
  assertEquals(made.state.pinned, "t");
  assert(made.cells.pointer("t", onCard(table, 1, 1)));
  assertEquals(made.cells.current()?.cell, { row: "r2", column: "kg" });
  assertEquals(made.cells.current()?.editing, null);
  assert(made.cells.pointer("t", onCard(table, 1, 1)));
  assertEquals(made.cells.current()?.editing?.text, "");
  // The title bar is the name's; a gap between cards lets the card go; a point that is no number
  // reads no card.
  assertEquals(made.cells.pointer("t", { x: 20, y: 10 }), false);
  assert(made.cells.pointer("t", { x: 2, y: TABLE_TITLE_HEIGHT + 100 }));
  assertEquals(made.cells.current(), null);
  assertEquals(made.state.pinned, "");
  made.cells.pointer("t", { x: Number.NaN, y: Number.NaN });
  assertEquals(made.cells.current(), null);
});

Deno.test("table cards: the keys move between cards and keep the field", () => {
  const made = cardsBoard();
  made.cells.select("t", { row: "r1", column: "kg" });
  // Two across: r1 r2 / r3.
  assert(made.cells.key(press("ArrowRight")));
  assertEquals(made.cells.current()?.cell, { row: "r2", column: "kg" });
  assert(made.cells.key(press("ArrowDown")));
  assertEquals(made.cells.current()?.cell, { row: "r3", column: "kg" });
  assert(made.cells.key(press("ArrowDown")), "held at the last line");
  assertEquals(made.cells.current()?.cell.row, "r3");
  assert(made.cells.key(press("Tab", { shiftKey: true })));
  assertEquals(made.cells.current()?.cell.row, "r2");
  assert(made.cells.key(press("Home")));
  assertEquals(made.cells.current()?.cell.row, "r1");
  assert(made.cells.key(press("End", { ctrlKey: true })));
  assertEquals(made.cells.current()?.cell.row, "r3");
  assert(made.cells.key(press("Escape")));
  assertEquals(made.cells.current(), null);
});

Deno.test("table cards: Enter edits a field, and Enter, Tab and the arrows walk the row's fields", async () => {
  const made = cardsBoard();
  made.cells.select("t", { row: "r1", column: "name" });
  assert(made.cells.key(press("Enter")));
  const first = made.cells.current()?.editing?.session ?? "";
  type(made, attachField(made), "Tent fly");
  made.cells.editorKey(first, { kind: "commit", step: "down" });
  // The next field of the same row opens, in an edit of its own, and the card stays.
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "kg" });
  const second = made.cells.current()?.editing?.session ?? "";
  assert(second !== "" && second !== first, "a new edit");
  type(made, attachField(made), "3");
  made.cells.editorKey(second, { kind: "commit", step: "next" });
  assertEquals(made.cells.current()?.cell.column, "due");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "previous",
  });
  assertEquals(made.cells.current()?.cell.column, "kg");
  made.cells.leave("commit");
  await made.cells.settled();
  assertEquals(made.cell("r1", "name"), "Tent fly");
  assertEquals(made.cell("r1", "kg"), "3");
  // Each edit's changes carry its own group, so each is one undo step.
  const groups = new Set(made.runs.map((run) => run.group));
  assert(groups.has(first) && groups.has(second));
});

Deno.test("table cards: a column past the card's fields is edited in the open row", async () => {
  const made = cardsBoard();
  made.cells.select("t", { row: "r1", column: "status" });
  assert(made.cells.edit("end"));
  made.cells.choose(made.cells.current()?.editing?.session ?? "", "done", "down");
  // The choice kept, the row's next field is a column the card does not show.
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "notes" });
  const field = attachField(made);
  type(made, field, "Check the zip");
  await made.tick();
  assertEquals(made.cell("r1", "notes"), "Check the zip");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  assertEquals(made.cells.current()?.cell.column, "extra");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  // Past the row's last field the edit ends, the field still held.
  await made.cells.settled();
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "extra" });
  assertEquals(made.cells.current()?.editing, null);
  assertEquals(made.cell("r1", "status"), "done");
});

Deno.test("table cards: Escape puts the field back and opens nothing more", async () => {
  const made = cardsBoard();
  const field = opened(made, "r1", "name");
  type(made, field, "Tent fly");
  await made.tick();
  assertEquals(made.cell("r1", "name"), "Tent fly");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", { kind: "cancel" });
  await made.cells.settled();
  assertEquals(made.cell("r1", "name"), "Tent");
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "name" });
  assertEquals(made.cells.current()?.editing, null);
});

Deno.test("table cards: text a column cannot hold is refused by name and the row stays on that field", async () => {
  const made = cardsBoard();
  const field = opened(made, "r1", "kg");
  type(made, field, "25 kilos");
  made.cells.editorKey(made.cells.current()?.editing?.session ?? "", {
    kind: "commit",
    step: "down",
  });
  await made.cells.settled();
  assertEquals(made.cell("r1", "kg"), "2", "the cell is back as it was");
  assert(made.said.at(-1)?.message.includes("__proto__"), made.said.at(-1)?.message);
  // No next field opens on a refusal: the person is still on the one refused.
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "kg" });
  assertEquals(made.cells.current()?.editing, null);
  made.said.at(-1)?.run?.();
  assertEquals(made.cells.current()?.editing?.text, "25 kilos");
});

Deno.test("table cards: a read-only board or a locked table opens no editor on a card", () => {
  const made = cardsBoard();
  made.state.readOnly = true;
  made.cells.select("t", { row: "r1", column: "name" });
  assertEquals(made.cells.edit("end"), false);
  assertEquals(made.cells.current()?.editing, null);
  const locked = cardsBoard(cardsTable(), { locked: true });
  locked.cells.select("t", { row: "r1", column: "name" });
  assertEquals(locked.cells.edit("end"), false);
  assertEquals(locked.said.at(-1)?.message, "locked");
});

Deno.test("table cards: a row removed mid-edit offers the text back, and a filtered-out card is kept", async () => {
  const made = cardsBoard();
  const field = opened(made, "r1", "name");
  type(made, field, "Tent pegs");
  const block = present(made.blocks.get("t"), "the table");
  const table = present(block.table, "its data");
  made.blocks.set("t", {
    ...block,
    table: withTableChange(table, { change: "rowRemove", row: "r1" }),
  });
  made.cells.patched({ seq: ++made.state.seq, blocks: [{ id: "t" }], removed: [] });
  await made.cells.settled();
  assertEquals(made.cells.current(), null);
  assertEquals(made.said.at(-1)?.action, "Copy text");
  // A card the view's filters hide is let go without an offer.
  const other = cardsBoard();
  other.cells.select("t", { row: "r2", column: "name" });
  const shown = present(other.blocks.get("t"), "the table");
  const data = present(shown.table, "its data");
  other.blocks.set("t", {
    ...shown,
    table: {
      ...data,
      view: { layout: "cards", filters: [{ column: "name", test: "is", value: "Tent" }] },
    },
  });
  other.cells.patched({ seq: ++other.state.seq, blocks: [{ id: "t" }], removed: [] });
  assertEquals(other.cells.current(), null);
  assertEquals(other.said, []);
});

Deno.test("table cards: switching to the grid keeps the held cell, hostile ids hold nothing", () => {
  const made = cardsBoard();
  made.cells.select("t", { row: "r1", column: "kg" });
  const block = present(made.blocks.get("t"), "the table");
  const data = present(block.table, "its data");
  made.blocks.set("t", { ...block, table: { ...data, view: { layout: "grid" } } });
  made.cells.patched({ seq: ++made.state.seq, blocks: [{ id: "t" }], removed: [] });
  assertEquals(made.cells.current()?.cell, { row: "r1", column: "kg" });
  // A prototype name as a card's row or field is no card.
  for (const word of PROTOTYPE_WORDS) {
    const hostile = cardsBoard();
    hostile.cells.select("t", { row: word, column: word });
    assertEquals(hostile.cells.edit("end"), false, word);
    // A step from a card that is not there lands on the first card, on a field that is.
    hostile.cells.move("right");
    assertEquals(hostile.cells.current()?.cell, { row: "r1", column: "name" }, word);
  }
});
