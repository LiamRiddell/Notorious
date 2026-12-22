/**
 * @module
 * The export of a board that holds every kind of block, compared byte for byte with the files
 * captured before the block kinds moved into their own modules (docs/architecture/
 * block-modules.md, step 1). A change to what an export writes for any kind fails here first.
 * Set `NOTORIOUS_WRITE_GOLDEN=1` to write the files again after a deliberate format change.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { type Block, type ExportBoard, exportBoard, type ExportFile } from "../module.ts";

/**
 * The folder the golden files sit in.
 */
const GOLDEN = new URL("./golden/", import.meta.url);

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<Block> & Pick<Block, "id" | "kind">): Block {
  return {
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...fields,
  };
}

/**
 * A board with a frame, notes that work things out (one collapsed, one with an error), notes
 * named alike or with characters a file name may not hold, stickies with and without a title,
 * places that are not whole, and connectors with and without labels or ends.
 */
const GOLDEN_BOARD: ExportBoard = {
  name: "Golden board: every kind",
  blocks: [
    block({ id: "frame-1", kind: "frame", title: "Week one", x: -10.4, y: -40.6, w: 900, h: 700 }),
    block({ id: "frame-2", kind: "frame", title: "", x: 1000, y: 0, w: 400, h: 400 }),
    block({
      id: "note-1",
      kind: "note",
      title: "Trip budget",
      text: "flights = 2 * 640 GBP\nA guess.\n\nTotal: flights",
      x: 20,
      y: 40,
      parent: "frame-1",
    }),
    block({
      id: "note-2",
      kind: "note",
      title: "Trip budget",
      text: "\n\nrent = 1450 / 3\nbad = 1 +",
      x: 400.5,
      y: 40,
      collapsed: true,
    }),
    block({ id: "note-3", kind: "note", title: "a/b: c?", text: "# Heading\nplain line", y: 300 }),
    block({ id: "note-4", kind: "note", title: "", text: "", y: 600 }),
    block({ id: "sticky-1", kind: "sticky", title: "", text: "Ask about rail", y: 10, w: 220 }),
    block({ id: "sticky-2", kind: "sticky", title: "Pack", text: "Adapter", x: 30, y: 10 }),
  ],
  connectors: [
    {
      id: "connector-1",
      from: "note-1",
      to: "sticky-1",
      label: "",
      z: "V",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
    {
      id: "connector-2",
      from: "note-2",
      to: "frame-1",
      label: "then",
      z: "W",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
    {
      id: "connector-3",
      from: "note-1",
      to: "gone",
      label: "lost",
      z: "X",
      fromAnchor: "auto",
      toAnchor: "auto",
    },
  ],
  results: new Map([
    ["note-1", [
      { line: 0, text: "£1,280.00", error: false },
      { line: 3, text: "£1,280.00", error: false },
    ]],
    ["note-2", [
      { line: 2, text: "483.33", error: false },
      { line: 3, text: "Unfinished", error: true },
    ]],
  ]),
};

/**
 * Markdown files written as one text: each file's name on a marker line, then its text.
 */
function joined(files: readonly ExportFile[]): string {
  return files.map((file) => `=== ${file.name} ===\n${file.text}`).join("");
}

/**
 * The export as the golden files hold it, by file name.
 */
function exported(): ReadonlyMap<string, string> {
  const canvas = exportBoard(GOLDEN_BOARD, "canvas");
  return new Map([
    ["board_canvas_name.txt", `${canvas.map((file) => file.name).join("\n")}\n`],
    ["board.canvas", canvas.map((file) => file.text).join("")],
    ["board_markdown.txt", joined(exportBoard(GOLDEN_BOARD, "markdown"))],
  ]);
}

Deno.test("export golden: every kind exports byte for byte as before the block modules", async () => {
  const files = exported();
  if (Deno.env.get("NOTORIOUS_WRITE_GOLDEN") === "1") {
    for (const [name, text] of files) await Deno.writeTextFile(new URL(name, GOLDEN), text);
  }
  for (const [name, text] of files) {
    assertEquals(text, await Deno.readTextFile(new URL(name, GOLDEN)), name);
  }
});
