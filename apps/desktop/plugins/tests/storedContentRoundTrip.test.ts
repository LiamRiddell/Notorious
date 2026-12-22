/**
 * @module
 * What a vault stores for a mind map and a Mermaid block survives a save, a reopen and an export
 * (no worker needed): a board holding a marked mind map and a Mermaid block is saved and read
 * back with every field, and its Markdown and JSON Canvas exports write the map's words and the
 * diagram's source. It applies no hold: the model and export code never read one, and the hold
 * itself is covered by the app, plugin and desktop hold tests. Hostile words (a heading mark,
 * markup, prototype names) stay text.
 */
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument, exportBoard } from "@notorious/model";

/**
 * A board with a mind map of a root and one child, and a Mermaid block, the way a vault stores them.
 */
function storedBoard(rootText: string, source: string): Board {
  // The root carries the mark a map is read by; the child hangs from it by a line.
  const board = Board.create();
  board.addBlock({
    id: "m",
    kind: "shape",
    x: 0,
    y: 0,
    w: 160,
    h: 56,
    text: rootText,
    style: { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" },
  });
  board.addBlock({ id: "a", kind: "shape", x: 240, y: 0, w: 160, h: 56, text: "Child" });
  board.addConnector("m-a", "m", "a");
  board.addBlock({
    id: "t1",
    kind: "mermaid",
    x: 0,
    y: 300,
    w: 480,
    h: 220,
    title: "Costs",
    text: source,
  });
  board.commit();
  return board;
}

/**
 * The board saved and opened again, as a vault does.
 */
function reopened(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  return Board.open(document);
}

/**
 * Every file of the board's export in `format`, as text.
 */
function written(board: Board, format: "markdown" | "canvas"): string[] {
  return exportBoard(
    {
      name: "Board",
      blocks: [...board.blocks().values()],
      connectors: [...board.connectors().values()],
      results: new Map(),
    },
    format,
  ).flatMap((file) => ("text" in file ? [file.text] : []));
}

Deno.test("stored content: a stored mind map and Mermaid block survive a save and a reopen", () => {
  const back = reopened(storedBoard("Topic", "flowchart LR; Costs --> Budget"));
  const blocks = back.blocks();
  assertEquals(blocks.get("m")?.style?.mapRoot, true);
  assertEquals(blocks.get("m")?.text, "Topic");
  assertEquals(blocks.get("a")?.text, "Child");
  assertEquals(back.connectors().size, 1);
  assertEquals(blocks.get("t1")?.kind, "mermaid");
  assertEquals(blocks.get("t1")?.text, "flowchart LR; Costs --> Budget");
});

Deno.test("stored content: the exports of a reopened board write the map's words and the diagram's source", () => {
  const back = reopened(storedBoard("Topic", "flowchart LR; Costs --> Budget"));
  const markdown = written(back, "markdown").join("\n");
  assert(markdown.includes("- Topic\n  - Child"), "the map is a nested list");
  assert(markdown.includes("Costs"), "the diagram is in the Markdown");
  const canvas = written(back, "canvas").join("\n");
  assert(canvas.includes("Topic") && canvas.includes("Costs"), "both are in the canvas file");
  assertEquals(
    written(back, "markdown"),
    written(storedBoard("Topic", "flowchart LR; Costs --> Budget"), "markdown"),
  );
});

Deno.test("stored content: hostile words are kept as text and nothing is lost", () => {
  for (
    const word of [...PROTOTYPE_WORDS, "# heading", "<script>alert(1)</script>", "x".repeat(5000)]
  ) {
    const back = reopened(storedBoard(word, word));
    assertEquals(back.blocks().get("m")?.text, word);
    assertEquals(back.blocks().get("t1")?.text, word);
    assert(written(back, "markdown").length > 0);
    assert(written(back, "canvas").length > 0);
  }
});
