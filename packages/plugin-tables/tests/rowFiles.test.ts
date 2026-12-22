/**
 * @module
 * A table row's files on the page (#1411, ADR-0331, ADR-0400): attaching keeps each file the vault
 * keeps through the core and attaches them all in one change, refusing the rest by name; a row
 * removed, a table locked or a row filled while the files were kept attaches nothing and says why;
 * a full drive is said; saving asks the dialog, says where the file went, and says why not. Files
 * dropped on a row go to it through the board editor's drop target, and Attach files and Download
 * run on the board editor through the port. Hostile: an oversized file, a wrong kind, names that
 * climb out of a folder, look alike or are shaped like a script, rows named by prototype words and
 * a board open only to read. The core's own checks of a kept file are proved in
 * `apps/desktop/tests/rowFilesThroughCore.test.ts`; the Files popover and More's rows in
 * `tableFiles.test.tsx`.
 */
import { type BoardMessage, messageText } from "@notorious/app/plugin";
import "#plugin-words";
import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { pluginPortStandIn } from "#plugin-port";
import { composePage } from "@notorious/app/page";
import type {
  BoardEditorHost,
  ChosenFile,
  CommandCall,
  FileChoice,
  FileSource,
  RowFileSave,
  SceneBlock,
  TableFileCommand,
} from "@notorious/app/plugin";
import {
  MAX_ROW_FILE_BYTES,
  NO_STYLE,
  type RowFile,
  type TableData,
} from "@notorious/model/blocks";
import { check } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import {
  attachFiles,
  attachRefusal,
  dropRowAt,
  readChosenFile,
  type RowFileAdding,
  RowFiles,
  saveRowFile,
  type TableHolder,
} from "../src/rowFiles.ts";
import { TABLE_FILE_HANDLERS } from "../src/tableFileHandlers.ts";
import {
  TABLE_FILE_INPUT,
  TABLE_FILE_VIEW_COMMANDS,
  TABLE_ROW_INPUT,
} from "../src/tableFileViewCommands.ts";
import { TABLES_PAGE } from "../module.ts";

// The table's definition joins the page's model with the plugin's page parts.
composePage([TABLES_PAGE]);

const PICTURE = `${"a".repeat(64)}.png`;
const PAPER = `${"b".repeat(64)}.pdf`;

/**
 * A one by one PNG's bytes.
 */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);

/**
 * A small PDF's bytes.
 */
const PDF = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");

/**
 * The kit table: an item column, rows r1 and r2, r1 holding `files`.
 */
function kit(files: RowFile[] = [], fields: Partial<TableData> = {}): TableData {
  return {
    columns: [{ id: "item", name: "Item", type: "text", order: "V1" }],
    rows: [
      { id: "r1", order: "V1", cells: { item: "Tent" }, ...(files.length > 0 ? { files } : {}) },
      { id: "r2", order: "V2", cells: { item: "Stove" } },
    ],
    ...fields,
  };
}

/**
 * A table block holding `table`.
 */
function block(table: TableData, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "kit",
    kind: "table",
    x: 100,
    y: 200,
    w: 480,
    h: 260,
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
 * The file the vault keeps for `file`, as the core answers it; a name starting `full` is refused
 * as a full drive refuses it.
 */
function kept(file: ChosenFile): Promise<RowFile> {
  if (file.name.startsWith("full")) {
    return Promise.reject(
      new IOError({ message: "There isn't enough space on the vault's drive" }),
    );
  }
  const picture = file.name.endsWith(".png");
  return Promise.resolve({
    asset: picture ? PICTURE : PAPER,
    name: file.name,
    bytes: file.bytes.length,
    ...(picture ? { width: 1, height: 1 } : {}),
  });
}

/**
 * Ports that keep each file as the vault would and record what ran, was said and was primed;
 * `holder` answers the table as the board holds it each time it is asked.
 */
function adding(holder: () => TableHolder | undefined) {
  const runs: CommandCall[][] = [];
  const said: string[] = [];
  const primed: string[] = [];
  const stored: string[] = [];
  const ports: RowFileAdding = {
    table: () => holder(),
    store: (file) => {
      stored.push(file.name);
      return kept(file);
    },
    run: (calls) => {
      runs.push([...calls]);
      return Promise.resolve(true);
    },
    say: (message) => void said.push(messageText(message)),
    prime: (file) => void primed.push(file.asset),
  };
  return { ports, runs, said, primed, stored };
}

/**
 * A file the board reads only when asked, its bytes `bytes`.
 */
function source(name: string, bytes: Uint8Array): FileSource {
  return {
    name,
    slice: (start, end) => ({ arrayBuffer: () => Promise.resolve(bytes.slice(start, end).buffer) }),
  };
}

Deno.test("attach: the files the vault keeps go on the row in one change, the rest refused by name", async () => {
  const { ports, runs, said, primed } = adding(() => block(kit()));
  const files: ChosenFile[] = [
    { name: "site.png", bytes: PNG },
    { name: "Manual.docx", bytes: new TextEncoder().encode("PK") },
    { name: "plan.pdf", bytes: PDF },
  ];
  const result = await attachFiles("kit", "r1", files, ports);
  assertEquals(result.attached.map((file) => file.name), ["site.png", "plan.pdf"]);
  assertEquals(runs.length, 1, "one change");
  assertEquals(runs[0]?.[0]?.command, "board.table.row.attach");
  assertEquals(primed, [PICTURE], "the picture shown at once from its bytes");
  assertEquals(said.length, 1);
  assertStringIncludes(said[0] ?? "", "Manual.docx: A row holds");
});

Deno.test("attach: a row removed, or the table locked, while the files were kept attaches nothing", async () => {
  let now: TableHolder | undefined = block(kit());
  const removed = adding(() => now);
  const files: ChosenFile[] = [{ name: "plan.pdf", bytes: PDF }];
  const store = removed.ports.store;
  removed.ports.store = async (file) => {
    const answer = await store(file);
    // Someone removes the row while the core keeps the file.
    now = block({ ...kit(), rows: kit().rows.slice(1) });
    return answer;
  };
  const gone = await attachFiles("kit", "r1", files, removed.ports);
  assertEquals(gone.attached, []);
  assertEquals(removed.runs, []);
  assertStringIncludes(removed.said[0] ?? "", "Someone removed the row");
  // A locked table refuses before anything is kept.
  const locked = adding(() => block(kit(), { locked: true }));
  await attachFiles("kit", "r1", files, locked.ports);
  assertEquals(locked.stored, []);
  assertStringIncludes(locked.said[0] ?? "", "locked");
  // A table that is gone, or a block that is no table, takes none.
  assert(attachRefusal(undefined, "r1") !== undefined);
  assert(attachRefusal({ id: "n", kind: "note", locked: false }, "r1") !== undefined);
  for (const word of PROTOTYPE_WORDS) assert(attachRefusal(block(kit()), word) !== undefined);
});

Deno.test("attach: a full row takes what fits, and a full drive keeps nothing and says so", async () => {
  const nineteen = Array.from({ length: 19 }, (_, at) => ({
    asset: `${at.toString(16).padStart(2, "0").repeat(32)}.bin`,
    name: `${at}.bin`,
    bytes: 1,
  }));
  const nearly = adding(() => block(kit(nineteen)));
  const result = await attachFiles("kit", "r1", [
    { name: "one.pdf", bytes: PDF },
    { name: "two.pdf", bytes: PDF },
  ], nearly.ports);
  assertEquals(result.attached.length, 1);
  assertEquals(result.refused.map((file) => file.name), ["two.pdf"]);
  assertStringIncludes(nearly.said[0] ?? "", "at most 20 files");
  const full = adding(() => block(kit()));
  const drive = await attachFiles("kit", "r1", [{ name: "full.pdf", bytes: PDF }], full.ports);
  assertEquals(drive.attached, []);
  assertEquals(full.runs, [], "nothing to attach, no change");
  assertStringIncludes(full.said[0] ?? "", "isn't enough space");
});

Deno.test("hostile: an oversized file and a wrong kind are refused by name and never kept", async () => {
  const { ports, runs, said, stored } = adding(() => block(kit()));
  const program = new TextEncoder().encode("MZ this program cannot be run");
  const result = await attachFiles("kit", "r1", [
    // Read a byte past the largest a row holds, which is enough to refuse it.
    {
      name: "huge.pdf",
      slice: (start, end) => ({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(end - start)) }),
    },
    { name: "setup.exe", bytes: program },
    { name: "report.pdf", bytes: program },
    { name: "picture.png", bytes: PDF },
  ], ports);
  assertEquals(result.attached, []);
  assertEquals(stored, [], "the core is never asked to keep a file the page refuses");
  assertEquals(runs, []);
  assertEquals(result.refused.map((file) => file.name), [
    "huge.pdf",
    "setup.exe",
    "report.pdf",
    "picture.png",
  ]);
  assertStringIncludes(result.refused[0]?.reason ?? "", "100 MB");
  assertStringIncludes(result.refused[1]?.reason ?? "", "not .exe files");
  assertStringIncludes(said[0] ?? "", "(and 3 more)");
  assert(MAX_ROW_FILE_BYTES > PDF.length);
});

Deno.test("hostile: names that climb, look alike or are shaped like a script reach the core as given and are said as plain text", async () => {
  const { ports, said, stored } = adding(() => block(kit()));
  const names = [
    "..\\..\\Windows\\System32\\plan.pdf",
    "../../../etc/plan.pdf",
    "C:\\Users\\Ana\\plan.pdf",
    "Plan\u202efdp.exe.pdf",
    "Pl\u0430n.pdf",
    "<script>alert(1)</script>.pdf",
    `${"x".repeat(300)}.pdf`,
  ];
  const result = await attachFiles("kit", "r1", names.map((name) => ({ name, bytes: PDF })), ports);
  // The page never cleans a name for the vault: the core reads and cleans each one (rowFileName).
  assertEquals(stored, names);
  assertEquals(result.attached.length, names.length);
  assertEquals(said, ["Attached 7 files to the row"]);
  // A refused one is said by its plain name, never its hidden characters, and cut short.
  const refused = adding(() => block(kit()));
  await attachFiles("kit", "r1", [
    { name: "Plan\u202efdp.exe", bytes: PDF },
    { name: `<img src=x onerror=alert(1)>${"y".repeat(200)}.exe`, bytes: PDF },
  ], refused.ports);
  assertFalse((refused.said[0] ?? "").includes("\u202e"));
  assert((refused.said[0] ?? "").length < 300, "a long name is cut short");
});

Deno.test("save: the dialog asks where, the core writes it, and the person hears where it went", async () => {
  const said: string[] = [];
  const saves: unknown[] = [];
  const holder = block(kit([{ asset: PAPER, name: "plan.pdf", bytes: 10 }]));
  const saving = {
    choose: (request: { readonly fileName: string; readonly extension: string }) => {
      assertEquals([request.fileName, request.extension], ["plan.pdf", "pdf"]);
      return Promise.resolve({ folder: "D:\\Downloads", fileName: "plan.pdf" });
    },
    save: (input: RowFileSave) => {
      saves.push(input);
      return Promise.resolve({ folder: "D:\\Downloads", written: ["plan (2).pdf"] });
    },
    say: (message: BoardMessage) => void said.push(messageText(message)),
  };
  assert(await saveRowFile(holder, "r1", PAPER, saving));
  assertEquals(saves[0], {
    table: "kit",
    row: "r1",
    asset: PAPER,
    folder: "D:\\Downloads",
    fileName: "plan.pdf",
  });
  assertEquals(said, ["Saved as plan (2).pdf"]);
  // Canceled, no dialog, a refusal, and a file gone: nothing saved, and the person told why.
  assertFalse(
    await saveRowFile(holder, "r1", PAPER, { ...saving, choose: () => Promise.resolve(null) }),
  );
  assertFalse(await saveRowFile(holder, "r1", PAPER, { ...saving, choose: null }));
  assertFalse(
    await saveRowFile(holder, "r1", PAPER, {
      ...saving,
      save: () => Promise.reject(new IOError({ message: "the drive is gone" })),
    }),
  );
  assertFalse(await saveRowFile(holder, "r2", PAPER, saving));
  assertFalse(await saveRowFile(undefined, "r1", PAPER, saving));
  assertEquals(said.slice(1), [
    "Windows' save dialog can't be shown here",
    "plan.pdf wasn't saved: the drive is gone",
    "That file is not on the row any more",
    "That file is not on the row any more",
  ]);
});

Deno.test("read: a file is read a byte past the limit, and one the platform cannot read is empty", async () => {
  const read = await Promise.all([
    readChosenFile(source("plan.pdf", PDF)),
    readChosenFile({
      name: "Folder",
      slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException("not readable")) }),
    }),
  ]);
  assertEquals(read.map((file) => [file.name, file.bytes.length]), [["plan.pdf", PDF.length], [
    "Folder",
    0,
  ]]);
  // Anything other than the platform's refusal is no unreadable file, and goes on.
  await assertRejects(() =>
    readChosenFile({
      name: "odd.pdf",
      slice: () => ({ arrayBuffer: () => Promise.reject(new RangeError("odd")) }),
    })
  );
});

Deno.test("read: dropped files are read one at a time, and those past a full row are never read", async () => {
  // How many files are being read at once, the most at once, and which were read.
  let reading = 0;
  let most = 0;
  const reads: string[] = [];
  const counted = (name: string): FileSource => ({
    name,
    slice: (start: number, end: number) => ({
      arrayBuffer: async () => {
        reading++;
        most = Math.max(most, reading);
        reads.push(name);
        await Promise.resolve();
        reading--;
        return PDF.slice(start, end).buffer;
      },
    }),
  });
  const eighteen = Array.from({ length: 18 }, (_, at) => ({
    asset: `${at.toString(16).padStart(2, "0").repeat(32)}.bin`,
    name: `${at}.bin`,
    bytes: 1,
  }));
  const { ports } = adding(() => block(kit(eighteen)));
  const many = Array.from({ length: 40 }, (_, at) => counted(`big ${at}.pdf`));
  const result = await attachFiles("kit", "r1", many, ports);
  assertEquals(result.attached.length, 2);
  assertEquals(result.refused.length, 38);
  assertEquals(most, 1, "one file in memory at a time");
  assertEquals(reads, ["big 0.pdf", "big 1.pdf"], "the files past the row's room stay unread");
});

Deno.test("drop: the row under a point of a table, never its title bar or a locked table", () => {
  const table = block(kit());
  // The second row's line, under the title bar, the row of names and the first row.
  const point = { x: 140, y: 200 + 1 + 44 + 36 + 36 + 10 };
  const row = dropRowAt(table, point);
  assertEquals(row?.row, "r2");
  assertEquals(row?.box.y, 200 + 1 + 44 + 36 + 36);
  assertEquals(dropRowAt(table, { x: 140, y: 210 }), null, "the title bar is no row");
  assertEquals(dropRowAt({ ...table, locked: true }, point), null);
  assertEquals(dropRowAt(undefined, point), null);
  assertEquals(dropRowAt({ ...table, kind: "note" }, point), null, "a note is no table");
  assertEquals(dropRowAt(table, { x: Number.NaN, y: Number.POSITIVE_INFINITY }), null);
});

/**
 * A board editor's host over one table block, its files kept as the vault keeps them, recording
 * what ran, was said, was primed and was saved; `files` are what its Open dialog chooses.
 */
function editorHost(table: SceneBlock, options: { readOnly?: boolean; dialog?: boolean } = {}) {
  const runs: CommandCall[][] = [];
  const said: string[] = [];
  const primed: { asset: string; width: number; height: number }[] = [];
  const saved: RowFileSave[] = [];
  const opened: FileChoice[] = [];
  const chosen: FileSource[] = [];
  const state = { files: chosen };
  // The board's own parts, then the files parts the row's files go through.
  const host: BoardEditorHost = {
    block: (id) => id === table.id ? table : undefined,
    refusesWrite: () => {
      if (options.readOnly === true) said.push("This board is open only to read");
      return options.readOnly === true;
    },
    sayLocked: () => {},
    pin: () => {},
    selection: () => [table.id],
    select: () => {},
    leaveOtherEdits: () => {},
    run: (calls) => {
      runs.push([...calls]);
      return Promise.resolve({ ok: true, seq: 1 });
    },
    seq: () => 0,
    say: (message) => void said.push(messageText(message)),
    copy: () => {},
    refusal: (outcome) => outcome.message,
    focusBoard: () => {},
    later: () => () => {},
    // The Open dialog chooses what the test set; the vault keeps each file as the core would.
    openFiles: (choice) => {
      opened.push(choice);
      return Promise.resolve(state.files);
    },
    storeFile: kept,
    primePicture: (picture) => void primed.push(picture),
    saveDialog: () =>
      options.dialog === false
        ? null
        : (request) => Promise.resolve({ folder: "D:\\Downloads", fileName: request.fileName }),
    saveRowFile: (save) => {
      saved.push(save);
      return Promise.resolve({ folder: save.folder, written: [save.fileName] });
    },
  };
  return { host, runs, said, primed, saved, opened, state };
}

/**
 * Waits until the promises the editor left running have settled.
 */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("board editor: files dropped on a row are attached to it, and a picture is primed", async () => {
  const board = editorHost(block(kit()));
  const files = new RowFiles(board.host);
  const point = { x: 140, y: 200 + 1 + 44 + 36 + 10 };
  const target = files.dropTarget("kit", point);
  assertEquals(target?.box?.y, 200 + 1 + 44 + 36);
  await target?.take([source("site.png", PNG), source("plan.pdf", PDF)]);
  assertEquals(board.runs.length, 1);
  assertEquals(board.runs[0]?.[0]?.input, {
    id: "kit",
    row: "r1",
    files: [
      { asset: PICTURE, name: "site.png", bytes: PNG.length, width: 1, height: 1 },
      { asset: PAPER, name: "plan.pdf", bytes: PDF.length },
    ],
  });
  assertEquals(board.primed, [{ asset: PICTURE, width: 1, height: 1 }]);
  assertEquals(board.said, ["Attached 2 files to the row"]);
  // No table there, the title bar, or a board that keeps no file: the board's own drop.
  assertEquals(files.dropTarget("other", point), null);
  assertEquals(files.dropTarget("kit", { x: 140, y: 210 }), null);
  const keepsNone = new RowFiles({ ...board.host, storeFile: undefined });
  assertEquals(keepsNone.dropTarget("kit", point), null);
});

Deno.test("board editor: Attach files opens the Open dialog for the row, and canceling attaches nothing", async () => {
  const board = editorHost(block(kit()));
  const files = new RowFiles(board.host);
  board.state.files = [source("plan.pdf", PDF)];
  assert(files.command("app.table.row.attach", { block: "kit", row: "r2" }));
  await settled();
  assertEquals(board.opened.length, 1);
  assert(board.opened[0]?.multiple);
  assertStringIncludes(board.opened[0]?.accept ?? "", ".pdf");
  assertEquals(board.runs[0]?.[0]?.input["row"], "r2");
  board.state.files = [];
  files.open("kit", "r1");
  await settled();
  assertEquals([board.runs.length, board.said], [1, ["Attached 1 file to the row"]]);
  // A board open only to read says so and opens nothing.
  const reading = editorHost(block(kit()), { readOnly: true });
  new RowFiles(reading.host).open("kit", "r1");
  assertEquals([reading.opened, reading.said], [[], ["This board is open only to read"]]);
  assertFalse(files.command("app.table.row.remove", { block: "kit", row: "r1" }));
});

Deno.test("board editor: Download asks the Save dialog and the core writes the file there", async () => {
  const board = editorHost(block(kit([{ asset: PAPER, name: "plan.pdf", bytes: 10 }])));
  const files = new RowFiles(board.host);
  assert(files.command("app.table.file.download", { block: "kit", row: "r1", asset: PAPER }));
  await settled();
  assertEquals(board.saved, [{
    table: "kit",
    row: "r1",
    asset: PAPER,
    folder: "D:\\Downloads",
    fileName: "plan.pdf",
  }]);
  assertEquals(board.said, ["Saved as plan.pdf"]);
  const none = editorHost(block(kit([{ asset: PAPER, name: "plan.pdf", bytes: 10 }])), {
    dialog: false,
  });
  assertFalse(await new RowFiles(none.host).download("kit", "r1", PAPER));
  assertEquals(none.said, ["Windows' save dialog can't be shown here"]);
});

Deno.test("hostile: the row file inputs take a table, a row and a blob only", () => {
  assertEquals(TABLE_ROW_INPUT.read({ block: "t", row: "r1" }, "input"), { block: "t", row: "r1" });
  for (const asset of ["x.pdf", "../../etc/passwd", `${"a".repeat(64)}.exe`]) {
    assertFalse(check(TABLE_FILE_INPUT, { block: "t", row: "r1", asset }).ok, asset);
  }
  // A prototype word is a well formed id that names no row (`attachRefusal` above), and an input
  // carrying `__proto__` changes no object's prototype.
  const hostile: unknown = JSON.parse('{"block":"t","row":"r1","__proto__":{"polluted":true}}');
  check(TABLE_ROW_INPUT, hostile);
  assertEquals(Reflect.get({}, "polluted"), undefined);
  assertFalse(check(TABLE_ROW_INPUT, { block: "t", row: "a.b" }).ok);
});

Deno.test("handlers: Attach files and Download reach the board's editor through the port", () => {
  // The names the page's rows are typed by (`TableFileCommand`) are the commands declared here.
  const named: TableFileCommand[] = ["app.table.row.attach", "app.table.file.download"];
  assertEquals(TABLE_FILE_VIEW_COMMANDS.map((command) => command.name), named);
  assertEquals(Object.keys(TABLE_FILE_HANDLERS), named);
  const reached: [string, unknown][] = [];
  const port = pluginPortStandIn({
    editorCommand: (name, input) => reached.push([name, input]) > 0,
  });
  const input = { block: "kit", row: "r1", asset: PAPER };
  TABLE_FILE_HANDLERS["app.table.row.attach"]?.run({ block: "kit", row: "r1" }, port);
  TABLE_FILE_HANDLERS["app.table.file.download"]?.run(input, port);
  assertEquals(reached, [
    ["app.table.row.attach", { block: "kit", row: "r1" }],
    ["app.table.file.download", input],
  ]);
  // A port with no board editor runs nothing, and nothing throws.
  TABLE_FILE_HANDLERS["app.table.row.attach"]?.run(
    { block: "kit", row: "r1" },
    pluginPortStandIn(),
  );
});
