/**
 * @module
 * The search index reads a Mermaid diagram's source as its text with the diagrams plugin composed
 * (#1480, ADR-0391): the board reads a diagram once the plugin's definition joins, as every process
 * that reads a board joins it (`apps/desktop/plugins/model.ts`), and the index takes the source as
 * it is stored, script-shaped labels as text. Hostile: a source at Mermaid's own limit.
 */
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { searchBlocksOf } from "@notorious/search";
import { MAX_MERMAID_SOURCE } from "@notorious/plugin-diagrams/model";

Deno.test("board text: a Mermaid diagram's source is the text the index reads (#1480)", () => {
  const board = Board.create();
  const text = "flowchart LR\n  Intake --> Review --> Shipping";
  board.addBlock({ id: "m1", kind: "mermaid", x: 0, y: 0, w: 400, h: 300, text });
  board.commit("diagram");
  const entry = searchBlocksOf(board).find((block) => block.id === "m1");
  assertEquals([entry?.kind, entry?.text], ["mermaid", text]);
});

Deno.test("hostile: script-shaped labels and a source at the limit are read as text", () => {
  const board = Board.create();
  const script = 'flowchart LR\n  a["<script>alert(1)</script>"] --> b';
  board.addBlock({ id: "s1", kind: "mermaid", x: 0, y: 0, w: 400, h: 300, text: script });
  const long = `flowchart LR\n${"x".repeat(MAX_MERMAID_SOURCE - 13)}`;
  board.addBlock({ id: "s2", kind: "mermaid", x: 500, y: 0, w: 400, h: 300, text: long });
  board.commit("diagrams");
  const entries = searchBlocksOf(board);
  assertEquals(entries.find((block) => block.id === "s1")?.text, script);
  assert((entries.find((block) => block.id === "s2")?.text.length ?? 0) > 0);
});
