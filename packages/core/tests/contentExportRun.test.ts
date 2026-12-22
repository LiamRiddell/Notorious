/**
 * @module
 * The vault export's content half in the core (#1676): every block's pointer is gathered from the
 * boards being exported, each asset is read once from the vault, a dataset shown on two boards is
 * written once as its plugin's Markdown and CSV under the export's top folder, a file is written
 * with the mark of the internet, and an asset the vault does not give, one in the trash, one that
 * fails to load and a hostile pointer each write nothing and are counted.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import {
  applyContentEdits,
  type Block,
  Board,
  createContentDocument,
  type ExportBoardAt,
  joinContentType,
} from "@notorious/model";
import { FIXTURE_CARDS } from "#content-fixtures";
import { ownField } from "@notorious/validation";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  type ContentExportVault,
  exportPointersOf,
  vaultContentFiles,
} from "../src/contentExportRun.ts";

const BOARD_A = "01JB8Q00000000000000000BEN";
const BOARD_B = "01JB8Q00000000000000000XYZ";
const DATASET_ID = "01JB8Q0000000000000000DATA";
const PAGE_ID = "01JB8Q0000000000000000PAGE";
const TRASHED_ID = "01JB8Q0000000000000000TRSH";
const BROKEN_ID = "01JB8Q0000000000000000BRKN";

joinContentType("timers", FIXTURE_CARDS);

/**
 * A board for the export holding tables that point at `assets`, each `[block, asset]`, made by
 * the model as a board holds them. A pointer of no form is set on the block's data by hand, as a
 * board read from a hostile file could hold it, since the model never writes one.
 */
function boardAt(id: string, name: string, assets: readonly [string, string][]): ExportBoardAt {
  const board = Board.create();
  const blocks: Block[] = [];
  for (const [block, asset] of assets) {
    board.addBlock({ id: block, kind: "table", x: 0, y: 0, w: 400, h: 200 });
    const made = board.block(block);
    if (made === undefined) throw new TypeError("the table is on the board");
    blocks.push({ ...made, content: { asset } });
  }
  return { folders: [], board: { id, name, blocks, connectors: [], results: new Map() } };
}

/**
 * A content document of the card fixture with one cell, as the vault holds its state: its
 * writers give Markdown and CSV, as a dataset's do.
 */
function datasetState(): Uint8Array {
  const document = createContentDocument(FIXTURE_CARDS, 1);
  applyContentEdits(document, FIXTURE_CARDS, [
    { operation: "set", root: "cells", key: "r1", value: "harbor" },
  ]);
  document.commit("seed");
  return document.exportSince(null);
}

/**
 * An asset entry as the vault worker answers it.
 */
function view(id: string, kind: "file" | "document", type: string, name: string, trashed = false) {
  return {
    id,
    kind,
    type,
    group: kind === "document" ? "document" : "other",
    bytes: 3,
    name,
    addedBy: "person",
    added: 0,
    project: null,
    trashed,
  };
}

/**
 * A vault worker stand-in: the dataset, an HTML page, a trashed asset and one that fails to load,
 * counting every read.
 */
function vaultOf(): { vault: ContentExportVault; reads: string[] } {
  // Each read is counted, so a test can say what was asked of the vault.
  const reads: string[] = [];
  const views = new Map([
    [DATASET_ID, view(DATASET_ID, "document", FIXTURE_CARDS.type, "Budget")],
    [PAGE_ID, view(PAGE_ID, "file", "text/html", "CON")],
    [TRASHED_ID, view(TRASHED_ID, "file", "image/png", "Old", true)],
    [BROKEN_ID, view(BROKEN_ID, "document", FIXTURE_CARDS.type, "Broken")],
  ]);
  const vault: ContentExportVault = {
    assetRequest: (message) => {
      const named = ownField(message, "asset");
      const asset = typeof named === "string" ? named : "";
      reads.push(`${message.type} ${asset}`);
      if (message.type === "vault.assets.get") return Promise.resolve(views.get(asset) ?? null);
      return Promise.resolve({
        bytes: new Uint8Array([60, 104]),
        type: "text/html",
        picture: false,
      });
    },
    readContent: (document) => {
      reads.push(`load ${document}`);
      if (document === BROKEN_ID) return Promise.reject(new Error("the chunks did not read"));
      return Promise.resolve(datasetState());
    },
  };
  return { vault, reads };
}

Deno.test("content export run: a dataset on two boards is read once and written once under the top folder", async () => {
  const boards = [
    boardAt(BOARD_A, "Plan", [["t1", DATASET_ID], ["p1", PAGE_ID]]),
    boardAt(BOARD_B, "Ops", [["t2", DATASET_ID]]),
  ];
  assertEquals(exportPointersOf(boards).length, 3);
  const { vault, reads } = vaultOf();
  const { files, links, missing } = await vaultContentFiles(vault, "My vault", boards);
  assertEquals(missing, 0);
  // Both tables link to the one written file, from the export's top folder.
  assertEquals(links.get(`${BOARD_A}/t1`), "content/Budget.md");
  assertEquals(links.get(`${BOARD_B}/t2`), "content/Budget.md");
  assertEquals(reads.filter((read) => read === `load ${DATASET_ID}`).length, 1, "read once");
  const byName = new Map(files.map((file) => [file.name, file]));
  const markdown = byName.get("My vault/content/Budget.md");
  const csv = byName.get("My vault/content/Budget.csv");
  assert(markdown !== undefined && "text" in markdown && markdown.text.startsWith("# Cards"));
  assert(csv !== undefined && "text" in csv && csv.text.includes("harbor"));
  // A file is written inert under a safe name, and marked from the internet.
  const page = byName.get("My vault/files/_CON.html.txt");
  assert(page !== undefined && "saved" in page);
  assertEquals(page.zone, true);
  assert(byName.has("My vault/assets.json"));
});

Deno.test("content export run: the trashed, the missing, the broken and the hostile write nothing", async () => {
  const boards = [
    boardAt(BOARD_A, "Plan", [
      ["a", TRASHED_ID],
      ["b", "01JB8Q0000000000000000NONE"],
      ["c", BROKEN_ID],
      ["d", "../../escape/00000000000000"],
      ["e", "__proto__"],
    ]),
  ];
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    const { vault, reads } = vaultOf();
    const { files, missing } = await vaultContentFiles(vault, "My vault", boards);
    assertEquals(missing, 5);
    // A pointer of no form is never asked of the vault.
    assert(
      reads.every((read) => !read.includes("escape") && !read.includes("__proto__")),
      String(reads),
    );
    assertEquals(files.map((file) => file.name), ["My vault/assets.json"]);
    for (const file of files) assert(!file.name.includes(".."), file.name);
  } finally {
    unroute();
  }
  assertEquals(lines.length, 1, "the document that failed to load is logged");
});

Deno.test("content export run: boards that point at nothing write no content and read nothing", async () => {
  const { vault, reads } = vaultOf();
  const { files } = await vaultContentFiles(vault, "My vault", [boardAt(BOARD_A, "Plan", [])]);
  assertEquals([files, reads], [[], []]);
});
