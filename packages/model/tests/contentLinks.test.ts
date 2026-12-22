/**
 * @module
 * A vault export links each pointing block to its written content (#1676, #2140): in Markdown a
 * `[Data](…)` line in the block's own file or entry, relative to the board's folder; in JSON
 * Canvas a file node below the block, joined by an edge labeled Data, named from the export's
 * folder. A dataset shown on two boards is linked from both, a block whose content was not
 * written keeps its own text alone, nested projects link back to the top folder, a project named
 * `content` is numbered beside the content folder, and an import of the canvas passes the link
 * over rather than reading it as a card.
 */
import "#sticky-kind";
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import {
  Board,
  boardToJsonCanvas,
  CONTENT_TOP_NAMES,
  contentLinkLine,
  type ExportBoardAt,
  exportCollection,
  importJsonCanvas,
} from "../module.ts";

const BOARD_A = "01JB8Q00000000000000000BEN";
const BOARD_B = "01JB8Q00000000000000000XYZ";
const DATASET = "01JB8Q0000000000000000DATA";
const ELSEWHERE = "01JB8Q0000000000000000NONE";

/**
 * A board named `name` with a note `n1`, and a table `t1` pointing at `asset`, as the export
 * reads it.
 */
function boardWith(id: string, name: string, asset: string, folders: string[] = []): ExportBoardAt {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 300, h: 200, title: "Plan", text: "Hi" });
  board.addBlock({ id: "t1", kind: "table", x: 400, y: 0, w: 400, h: 200, title: "Budget" });
  board.commit("blocks");
  const blocks = [...board.blocks().values()].map((block) =>
    block.id === "t1" ? { ...block, content: { asset } } : block
  );
  return { folders, board: { id, name, blocks, connectors: [], results: new Map() } };
}

/**
 * Where the content runner wrote each pointing block's content, by `board/block`.
 */
const WRITTEN = new Map([
  [`${BOARD_A}/t1`, "content/Budget data.md"],
  [`${BOARD_B}/t1`, "content/Budget data.md"],
]);

/**
 * The text of the exported file named `name`.
 */
function textOf(files: readonly { name: string; text: string }[], name: string): string {
  const file = files.find((each) => each.name === name);
  if (file === undefined) {
    throw new TypeError(`no file ${name} in ${files.map((each) => each.name)}`);
  }
  return file.text;
}

Deno.test("content links: a link line encodes each part, and none is written without a file", () => {
  assertEquals(contentLinkLine("content/Budget data.md"), "[Data](content/Budget%20data.md)");
  // Each part is encoded on its own, so the parent step stays a step.
  assertEquals(contentLinkLine("../content/a(1)[x].md"), "[Data](../content/a(1)%5Bx%5D.md)");
  assertEquals(contentLinkLine(null), "");
  assertEquals(contentLinkLine(""), "");
});

Deno.test("content links: a dataset on two boards is linked from both, from each board's folder", () => {
  const boards = [
    boardWith(BOARD_A, "Trip", DATASET),
    boardWith(BOARD_B, "Ops", DATASET, ["Team", "Year"]),
  ];
  const files = exportCollection("Vault", boards, "markdown", undefined, [], [], [], [], WRITTEN);
  const names = files.map((file) => file.name);
  const trip = names.find((name) => name.startsWith("Vault/Trip/") && name.includes("Budget"));
  const team = names.find((name) =>
    name.startsWith("Vault/Team/Year/Ops/") && name.includes("Budget")
  );
  assert(trip !== undefined && team !== undefined, String(names));
  // One folder down links one level up; three folders down, three.
  assert(textOf(files, trip).includes("[Data](../content/Budget%20data.md)"), textOf(files, trip));
  assert(
    textOf(files, team).includes("[Data](../../../content/Budget%20data.md)"),
    textOf(files, team),
  );
  // The note beside it points at nothing, so it links to nothing.
  for (const name of names.filter((each) => each.includes("Plan"))) {
    assert(!textOf(files, name).includes("[Data]"), name);
  }
});

Deno.test("content links: a canvas shows the data as a file node below the table, named from the top", () => {
  const files = exportCollection(
    "Vault",
    [boardWith(BOARD_A, "Trip", DATASET, ["Team"])],
    "canvas",
    undefined,
    [],
    [],
    [],
    [],
    WRITTEN,
  );
  const canvas: unknown = JSON.parse(textOf(files, "Vault/Team/Trip.canvas"));
  const text = JSON.stringify(canvas);
  assert(text.includes('"id":"t1:content","type":"file","file":"content/Budget data.md"'), text);
  assert(text.includes('"fromNode":"t1","toNode":"t1:content","label":"Data"'), text);
  // Below the table, as wide as it.
  assert(text.includes('"x":400,"y":224,"width":400,"height":80'), text);
});

Deno.test("content links: a block whose content was not written, or a board with no links, writes as before", () => {
  const plain = boardWith(BOARD_A, "Trip", ELSEWHERE);
  const without = exportCollection("Vault", [plain], "canvas");
  // The runner wrote another board's content, and nothing for this table.
  const others = new Map([[`${BOARD_B}/t1`, "content/Budget data.md"]]);
  const linked = exportCollection("Vault", [plain], "canvas", undefined, [], [], [], [], others);
  // The table points at an asset that wrote nothing: it is written exactly as with no content.
  assertEquals(
    textOf(linked, "Vault/Trip.canvas"),
    textOf(without, "Vault/Trip.canvas"),
  );
  assertEquals(boardToJsonCanvas(plain.board), textOf(without, "Vault/Trip.canvas"));
});

Deno.test("content links: a project named like the content's folders is numbered beside them", () => {
  const boards = CONTENT_TOP_NAMES.map((name, at) =>
    boardWith(at === 0 ? BOARD_A : BOARD_B, `Board ${at}`, DATASET, [name])
  );
  const files = exportCollection("Vault", boards, "canvas", undefined, [], [], [], [], WRITTEN);
  for (const name of CONTENT_TOP_NAMES) {
    assert(!files.some((file) => file.name.startsWith(`Vault/${name}/`)), name);
  }
  // With no content written, a project keeps its name.
  const alone = exportCollection(
    "Vault",
    [boardWith(BOARD_A, "Trip", DATASET, ["content"])],
    "canvas",
  );
  assert(alone.some((file) => file.name === "Vault/content/Trip.canvas"));
});

Deno.test("content links: an import of the canvas passes the link over, leaving the blocks as they were", () => {
  const files = exportCollection(
    "Vault",
    [boardWith(BOARD_A, "Trip", DATASET)],
    "canvas",
    undefined,
    [],
    [],
    [],
    [],
    WRITTEN,
  );
  const imported = importJsonCanvas(textOf(files, "Vault/Trip.canvas"));
  assert(imported.ok, JSON.stringify(imported));
  assertEquals(imported.blocks.length, 2, "the note and the table, no card for the link");
  assertEquals(imported.connectors, [], "no line for the link");
});
