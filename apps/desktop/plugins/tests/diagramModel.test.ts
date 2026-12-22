/**
 * @module
 * The Mermaid diagram (#1263, ADR-0334) in the model: a card kind whose text is the Mermaid source
 * of the diagram it draws, at most 50,000 characters, plain text with no marks, that never turns.
 * Exports: Markdown a fenced `mermaid` block in a "Diagrams" file, JSON Canvas a text node holding
 * the same fence that Notorious and Obsidian read back, CSV a row of its type and source. Hostile:
 * a source past the limit, marks, a turn and script-shaped source kept as text. The diagram's
 * definition is the diagrams plugin's (ADR-0368, ADR-0391), joined here as the app joins it in
 * every process; what a Mermaid source is (its keyword, type and fence) is the model's and is tested
 * there (`packages/model/tests/mermaidSource.test.ts`).
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  Board,
  BoardError,
  boardToCsv,
  boardToJsonCanvas,
  boardToMarkdown,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "@notorious/model";
import { plainFragmentSource } from "@notorious/model/fragment";
import { blockDefinition, fencedMermaid, mermaidMarkdown, NOTE } from "@notorious/model/blocks";
import {
  MAX_MERMAID_SOURCE,
  MERMAID,
  MERMAID_SECTION,
  MERMAID_SIZE,
} from "@notorious/plugin-diagrams/model";

/**
 * A sequence diagram's source.
 */
const SEQUENCE = "sequenceDiagram\n  Ana->>Scout: Plan the launch\n  Scout-->>Ana: Done";

/**
 * A board holding one flowchart and one sequence diagram.
 */
function diagramBoard(): Board {
  const board = Board.create();
  board.addBlock({
    id: "a",
    kind: "mermaid",
    x: 0,
    y: 0,
    w: 480,
    h: 320,
    text: "flowchart LR\n  a[Pack] --> b[Go]",
  });
  board.addBlock({ id: "b", kind: "mermaid", x: 500, y: 0, w: 480, h: 320, text: SEQUENCE });
  return board;
}

/**
 * The board's blocks as an export reads them.
 */
function exportOf(board: Board) {
  return {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
}

Deno.test("mermaid: a card kind whose text is its source, plain, that folds and never turns", () => {
  assertEquals(blockDefinition("mermaid"), MERMAID);
  assertEquals(MERMAID.fields.diagram, true);
  assertEquals([MERMAID.fields.title, MERMAID.fields.body, MERMAID.fields.collapsible], [
    "none",
    true,
    true,
  ]);
  assertEquals(MERMAID.fields.richText, undefined);
  assertEquals(MERMAID.fields.maxText, MAX_MERMAID_SOURCE);
  assertEquals(MERMAID.noun.indefinite, "a Mermaid diagram");
  assertEquals(MERMAID.defaultSize, MERMAID_SIZE);
  assertEquals([MERMAID.resize, MERMAID.layer, MERMAID.rotatable, MERMAID.flips], [
    "free",
    "card",
    false,
    false,
  ]);
  assertEquals([MERMAID.solve, MERMAID.canContain], [false, false]);
  assertEquals(Object.keys(MERMAID.style), []);
  assertEquals(MERMAID.originalSize({ w: 200, h: 200, style: {} }), null);
});

Deno.test("mermaid: Markdown writes a Diagrams file of fenced blocks, read back from the fence", () => {
  const files = boardToMarkdown(exportOf(diagramBoard()));
  const diagrams = files.find((written) => written.text.includes(`# ${MERMAID_SECTION}`));
  assert(diagrams !== undefined);
  assert(
    diagrams.text.includes("```mermaid\nflowchart LR\n  a[Pack] --> b[Go]\n```"),
    diagrams.text,
  );
  assert(diagrams.text.includes(`\`\`\`mermaid\n${SEQUENCE}\n\`\`\``), diagrams.text);
  assertEquals(fencedMermaid(mermaidMarkdown(SEQUENCE)), SEQUENCE);
  assertEquals(fencedMermaid("~~~mermaid\nflowchart LR\n~~~"), "flowchart LR");
  // A fence of another language, text around the fence, or two fences are not one diagram.
  assertEquals(fencedMermaid("```js\nflowchart LR\n```"), undefined);
  assertEquals(fencedMermaid("Look:\n```mermaid\nflowchart LR\n```"), undefined);
  assertEquals(fencedMermaid("```mermaid\na\n```\n```mermaid\nb\n```"), undefined);
  assertEquals(fencedMermaid("```mermaid\nflowchart LR\n~~~"), undefined);
});

Deno.test("mermaid: CSV writes a row of its type and its source", () => {
  const csv = boardToCsv(exportOf(diagramBoard())).map((written) => written.text).join("\n");
  assert(csv.includes('"diagram","source"'), csv);
  assert(csv.includes('"Sequence diagram","sequenceDiagram'), csv);
});

Deno.test("mermaid: JSON Canvas writes a text node of the fence, read back as the diagram", () => {
  const file = JSON.parse(boardToJsonCanvas(exportOf(diagramBoard())));
  const sequence = file.nodes.find((each: { id: string }) => each.id === "b");
  assertEquals([sequence.type, sequence.text], ["text", mermaidMarkdown(SEQUENCE)]);
  assertEquals(sequence.notorious, { kind: "mermaid", style: {} });
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const diagrams = imported.blocks.filter((block) => block.kind === "mermaid");
  assertEquals(diagrams.map((block) => block.text), [
    "flowchart LR\n  a[Pack] --> b[Go]",
    SEQUENCE,
  ]);
});

Deno.test("mermaid: an Obsidian text node holding only a mermaid fence comes in as a diagram", () => {
  const place = { x: 0, y: 0, width: 400, height: 300 };
  const file = {
    nodes: [
      { ...place, id: "d", type: "text", text: '```mermaid\npie\n  "A" : 1\n```' },
      { ...place, id: "n", type: "text", text: "Notes\n```mermaid\npie\n```" },
      { ...place, id: "c", type: "text", text: "```mermaid\npie\n```", color: "3" },
    ],
  };
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.blocks.map((block) => block.kind), ["mermaid", "note", "sticky"]);
  assertEquals(imported.blocks[0]?.text, 'pie\n  "A" : 1');
  // A plain node that is not one fence stays a note, read by the note as before.
  const node = { type: "text" as const, text: "```mermaid\npie\n```" };
  const at = { id: "p", x: 0, y: 0, w: 1, h: 1 };
  assertEquals(NOTE.formats.jsonCanvas.read(node, at), null);
  assertEquals(MERMAID.formats.jsonCanvas.read(node, at)?.text, "pie");
});

Deno.test("hostile: the board refuses marks, a turn and a source past the limit", () => {
  const board = diagramBoard();
  const block = { id: "c", kind: "mermaid" as const, x: 0, y: 0, w: 480, h: 320 };
  assertThrows(
    () => board.addBlock({ ...block, text: "x".repeat(MAX_MERMAID_SOURCE + 1) }),
    BoardError,
  );
  board.addBlock({ ...block, text: "x".repeat(MAX_MERMAID_SOURCE) });
  assertEquals(board.block("c")?.text.length, MAX_MERMAID_SOURCE);
  assertThrows(() => board.rotateBlock("a", 30), BoardError);
  assertThrows(
    () =>
      board.addBlock({ ...block, id: "d", text: "pie", marks: [{ from: 0, to: 3, mark: "bold" }] }),
    BoardError,
  );
});

Deno.test("hostile: script-shaped source is kept as text, and exported as text", () => {
  const board = Board.create();
  const source =
    'flowchart LR\n  a["<img src=x onerror=alert(1)>"] --> b["<script>alert(1)</script>"]';
  board.addBlock({ id: "s", kind: "mermaid", x: 0, y: 0, w: 400, h: 300, text: source });
  assertEquals(board.block("s")?.text, source);
  const [markdown] = boardToMarkdown(exportOf(board));
  assert(markdown?.text.includes(source), markdown?.text);
});

Deno.test("mermaid: copies carry the diagram from fragment 30", () => {
  const board = diagramBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["b"], null);
  assert(made.ok);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals([read.fragment.blocks[0]?.kind, read.fragment.blocks[0]?.text], [
    "mermaid",
    SEQUENCE,
  ]);
  // A copy whose source is past the limit is refused by name, not pasted cut short.
  const hostile = JSON.parse(JSON.stringify(made.fragment));
  hostile.blocks[0].text = "x".repeat(MAX_MERMAID_SOURCE + 1);
  assert(!readFragment(hostile).ok);
});
