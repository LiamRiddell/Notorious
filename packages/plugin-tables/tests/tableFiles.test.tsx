/**
 * @module
 * A table row's files in the tables plugin's view (#1411, ADR-0331): the Files popover and More
 * list a row's files with their actions, each a registered command, and a cover is drawn on its
 * card once decoded, and says so while it is not. Attaching, saving, reading and dropping files
 * are in `rowFiles.test.ts`.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock, ScenePicture } from "@notorious/canvas/plugin";
import { NO_STYLE, type RowFile, type TableData } from "@notorious/model/blocks";
import { createRegistry } from "@notorious/commands";
import { TABLES_COMMANDS } from "../commands.ts";
import type { ActionTarget, MenuRow } from "@notorious/app/plugin";
import { TableView } from "../src/tableCard.tsx";
import { attachRow, fileRows, filesData, fileSize } from "../src/tableFileMenus.ts";
import { FilesPanel, keyedPlace } from "../src/tableFilesPanel.tsx";
import { heldIn } from "../src/tableMenus.ts";
import { composePage } from "@notorious/app/page";
import { TABLES_PAGE } from "../module.ts";

// The menus read whether a block holds a table from its kind's definition, which the plugin
// hands in here (ADR-0368).
composePage([TABLES_PAGE]);

const PICTURE = `${"a".repeat(64)}.png`;
const PAPER = `${"b".repeat(64)}.pdf`;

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
 * The registry the commands are read from, made once.
 */
// The tables plugin's own commands, which its rows run (ADR-0389).
const REGISTRY = createRegistry([TABLES_COMMANDS]);

/**
 * Reads what a row runs through its registered command's own input schema.
 */
function taken(does: ActionTarget): boolean {
  assert("command" in does && "input" in does, "a command with one input");
  const command = REGISTRY.get(does.command);
  assert(command !== undefined, `${does.command} is registered`);
  command.input.read(does.input, "input");
  return true;
}

/**
 * Every row, submenus' rows too.
 */
function everyRow(rows: readonly MenuRow[]): MenuRow[] {
  return rows.flatMap((row) => "items" in row.does ? [row, ...everyRow(row.does.items)] : [row]);
}

Deno.test("files menu: Attach files, and each file's download, cover, moves and removal, registered", () => {
  const files = [
    { asset: PICTURE, name: "site.png", bytes: 2048, width: 4, height: 3 },
    { asset: PAPER, name: "plan.pdf", bytes: 3 * 1024 * 1024 },
  ];
  const held = heldIn({
    blocks: [block(kit(files))],
    cell: { table: "kit", row: "r1", column: "item" },
  });
  assert(held !== null);
  const data = filesData(held);
  assertEquals(data.place, 1);
  const rows = everyRow(fileRows(data));
  for (const row of rows) {
    if (row.disabled === undefined && !("items" in row.does)) assert(taken(row.does), row.id);
  }
  const pdf = rows.find((row) => row.id === `file.${PAPER}`);
  assert(pdf !== undefined && "items" in pdf.does);
  const cover = pdf.does.items.find((row) => row.id === "file.cover");
  assertStringIncludes(cover?.disabled ?? "", "Only a picture");
  const up = pdf.does.items.find((row) => row.id === "file.up");
  assert(up !== undefined && "input" in up.does);
  assertEquals(up.does.input, { id: "kit", row: "r1", asset: PAPER, to: 0 });
  assertEquals(attachRow(held).does, {
    command: "app.table.row.attach",
    input: { block: "kit", row: "r1" },
  });
  assertEquals([fileSize(800), fileSize(2048), fileSize(3 * 1024 * 1024)], [
    "800 B",
    "2 KB",
    "3 MB",
  ]);
  assertEquals([keyedPlace("ArrowUp", 0, 2), keyedPlace("ArrowDown", 0, 2)], [null, 1]);
  assertEquals([keyedPlace("ArrowDown", 1, 2), keyedPlace("Enter", 0, 2)], [null, null]);
  const markup = renderToStaticMarkup(
    <FilesPanel label="Files" keyboard={false} run={() => {}} onClose={() => {}} data={data} />,
  );
  assertStringIncludes(markup, "site.png");
  assertStringIncludes(markup, "plan.pdf");
  assertStringIncludes(markup, "Attach files");
  assertStringIncludes(markup, 'aria-label="Move plan.pdf"');
  const empty = renderToStaticMarkup(
    <FilesPanel
      label="Files"
      keyboard={false}
      run={() => {}}
      onClose={() => {}}
      data={{ ...data, files: [] }}
    />,
  );
  assertStringIncludes(empty, "No files yet");
  // Script-shaped names are text.
  const hostile = renderToStaticMarkup(
    <FilesPanel
      label="Files"
      keyboard={false}
      run={() => {}}
      onClose={() => {}}
      data={{
        ...data,
        files: [{ asset: PAPER, name: "<img src=x onerror=alert(1)>.pdf", bytes: 1 }],
      }}
    />,
  );
  assertFalse(hostile.includes("<img src=x"));
});

Deno.test("covers: drawn on the card once decoded, and saying why while not", () => {
  const files = [{
    asset: PICTURE,
    name: "site.png",
    bytes: 1,
    width: 4,
    height: 3,
    cover: true as const,
  }];
  const table = kit(files, { view: { layout: "cards" } });
  const ready: ScenePicture = { state: "ready", bitmap: null, url: "blob:site", color: 0x336699 };
  const shown = renderToStaticMarkup(
    <TableView block={block(table, { covers: new Map([[PICTURE, ready]]) })} />,
  );
  assertStringIncludes(shown, 'data-table-cover="ready"');
  assertStringIncludes(shown, 'src="blob:site"');
  const missing: ScenePicture = { state: "missing", bitmap: null, url: null, color: null };
  const waiting = renderToStaticMarkup(
    <TableView block={block(table, { covers: new Map([[PICTURE, missing]]) })} />,
  );
  assertStringIncludes(waiting, 'data-table-cover="missing"');
  assertStringIncludes(waiting, "hasn&#x27;t reached this vault");
  // A row with no cover in a table where another has one keeps the place empty.
  assertStringIncludes(waiting, 'data-table-cover="none"');
});
