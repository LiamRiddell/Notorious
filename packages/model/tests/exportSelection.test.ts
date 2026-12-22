/**
 * @module
 * A selection scope for Markdown and CSV (#2612): only the blocks named and what their frames hold
 * are written; a connector or a thread is kept only with its blocks; ids that name no block are
 * found by name, prototype names among them; and a damaged loop of frames ends. Hostile: a
 * thousand ids, ten thousand blocks and look-alike ids.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { AUTO_ANCHOR } from "../blocks.ts";
import {
  type Block,
  blocksOffBoard,
  boardToCsv,
  boardToMarkdown,
  type Connector,
  type ExportBoard,
  selectedForExport,
} from "../module.ts";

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
 * A connector between two ends, with the defaults filled in.
 */
function line(id: string, from: Connector["from"], to: Connector["to"]): Connector {
  return { id, from, to, fromAnchor: AUTO_ANCHOR, toAnchor: AUTO_ANCHOR, label: "", z: "" };
}

/**
 * A board of `blocks` and `connectors`, with no results.
 */
function boardOf(blocks: readonly Block[], connectors: readonly Connector[] = []): ExportBoard {
  return { name: "Trip", blocks, connectors, results: new Map() };
}

const BOARD = boardOf([
  block({ id: "frame", kind: "frame", title: "Week one" }),
  block({ id: "inner", kind: "frame", parent: "frame", title: "Day one" }),
  block({ id: "deep", kind: "sticky", parent: "inner", text: "Pack the bag", x: 10 }),
  block({ id: "inFrame", kind: "sticky", parent: "frame", text: "Book the train", x: 20 }),
  block({ id: "loose", kind: "sticky", text: "Buy a map", x: 30 }),
  block({ id: "other", kind: "sticky", text: "Never exported", x: 40 }),
], [
  line("both", "deep", "loose"),
  line("inside", "deep", "inFrame"),
  line("free", "loose", { x: 5, y: 5 }),
  line("outside", "loose", "other"),
]);

/**
 * The ids of a board's blocks.
 */
function idsOf(board: ExportBoard): string[] {
  return board.blocks.map((each) => each.id);
}

Deno.test("selectedForExport: the blocks named, and what their frames hold at any depth", () => {
  assertEquals(idsOf(selectedForExport(BOARD, ["loose"])), ["loose"]);
  assertEquals(idsOf(selectedForExport(BOARD, ["frame"])), ["frame", "inner", "deep", "inFrame"]);
  assertEquals(idsOf(selectedForExport(BOARD, ["inner", "other"])), ["inner", "deep", "other"]);
  assertEquals(idsOf(selectedForExport(BOARD, [])), []);
});

Deno.test("selectedForExport: a connector stays with both its blocks, or one and a free end", () => {
  const ids = (selection: readonly string[]) =>
    selectedForExport(BOARD, selection).connectors.map((each) => each.id);
  assertEquals(ids(["deep", "loose"]), ["both", "free"]);
  assertEquals(ids(["frame"]), ["inside"]);
  assertEquals(ids(["loose"]), ["free"]);
  assertEquals(ids(["other"]), []);
});

Deno.test("selectedForExport: what is not about the blocks is as it was, and the board is not changed", () => {
  const before = JSON.stringify(idsOf(BOARD));
  const picked = selectedForExport({ ...BOARD, comments: [] }, ["loose"]);
  assertEquals(picked.name, "Trip");
  assertEquals(picked.comments, []);
  assertEquals(selectedForExport(BOARD, ["loose"]).comments, undefined);
  assertEquals(JSON.stringify(idsOf(BOARD)), before);
});

Deno.test("selectedForExport: an id that names no block selects nothing", () => {
  assertEquals(idsOf(selectedForExport(BOARD, ["gone", "x".repeat(500)])), []);
});

Deno.test("selectedForExport: hostile: a loop of frames ends, and ten thousand blocks are walked once", () => {
  const loop = boardOf([
    block({ id: "a", kind: "frame", parent: "b" }),
    block({ id: "b", kind: "frame", parent: "a" }),
    block({ id: "c", kind: "sticky", parent: "a" }),
  ]);
  assertEquals(idsOf(selectedForExport(loop, ["zzz"])), []);
  assertEquals(idsOf(selectedForExport(loop, ["b"])), ["a", "b", "c"]);
  const many = boardOf(
    Array.from({ length: 10_000 }, (_, at) =>
      block({
        id: `s${at}`,
        kind: "sticky",
        parent: at === 0 ? null : `s${at - 1}`,
      })),
  );
  const started = performance.now();
  assertEquals(selectedForExport(many, ["s9999"]).blocks.length, 1);
  assertEquals(selectedForExport(many, ["s0"]).blocks.length, 10_000);
  assertFasterThan(
    performance.now() - started,
    1_000,
    "a chain of 10,000 frames is not walked per block",
  );
});

Deno.test("blocksOffBoard: the ids that name no block, each once and in order", () => {
  assertEquals(blocksOffBoard(BOARD, ["loose", "gone", "gone", "other", "also gone"]), [
    "gone",
    "also gone",
  ]);
  assertEquals(blocksOffBoard(BOARD, []), []);
});

Deno.test("blocksOffBoard: hostile: prototype names and look-alike ids are ids that are not there", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(blocksOffBoard(BOARD, [word]), [word]);
      assertEquals(selectedForExport(BOARD, [word]).blocks, []);
    }
  });
  // A Cyrillic "а" is not the Latin "a", and a zero width joiner is not nothing.
  assertEquals(blocksOffBoard(BOARD, ["lo\u200Dose", "\u043Etherr"]).length, 2);
  assertEquals(
    blocksOffBoard(BOARD, Array.from({ length: 1_000 }, (_, at) => `b${at}`)).length,
    1_000,
  );
});

Deno.test("a selection's Markdown and CSV hold only the selected blocks", () => {
  const selected = selectedForExport(BOARD, ["frame", "loose"]);
  const markdown = boardToMarkdown(selected).map((file) => file.text).join("\n");
  assert(markdown.includes("Pack the bag") && markdown.includes("Book the train"));
  assert(markdown.includes("Buy a map"));
  assert(!markdown.includes("Never exported"), "an unselected sticky is left out");
  const csv = boardToCsv(selected).map((file) => file.text).join("\n");
  assert(csv.includes("Buy a map") && csv.includes("Pack the bag"));
  assert(!csv.includes("Never exported"));
  // Nothing selected writes no block, never the whole board.
  assertEquals(
    boardToCsv(selectedForExport(BOARD, [])).map((file) => file.text).join("").includes("map"),
    false,
  );
});
