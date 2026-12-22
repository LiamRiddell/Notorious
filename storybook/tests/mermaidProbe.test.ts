/**
 * @module
 * Tests for the Mermaid half of the keystroke probe (../scripts/mermaidProbe.ts, #1412): its
 * diagram is a flowchart of 40 steps the board takes as a Mermaid diagram, under Mermaid's limits,
 * and the page scripts carry its data as data.
 */
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { MAX_MERMAID_SOURCE } from "@notorious/plugin-diagrams/model";
import { createRegistry } from "@notorious/commands";
import {
  DIAGRAM_DRAWN,
  diagramAddScript,
  diagramSelectScript,
  PAUSING_GAP_MS,
  PROBE_DIAGRAM,
  PROBE_DIAGRAM_STEPS,
  probeDiagramInput,
  probeDiagramSource,
} from "../scripts/mermaidProbe.ts";
import { REST_MS } from "../../packages/plugin-diagrams/src/liveDrawing.ts";

Deno.test("mermaid probe: its diagram is a flowchart the board takes, under Mermaid's limits", () => {
  const source = probeDiagramSource();
  assert(source.startsWith("flowchart TD\n"));
  const lines = source.split("\n").slice(1);
  assert(lines.length >= PROBE_DIAGRAM_STEPS && lines.length <= 500, `${lines.length} lines`);
  assert(source.length < MAX_MERMAID_SOURCE);
  const input = probeDiagramInput(1_200);
  assertEquals([input.block.id, input.block.kind, input.block.x], [
    PROBE_DIAGRAM,
    "mermaid",
    1_200,
  ]);
  const command = createRegistry().edit("board.block.add");
  assert(command !== undefined);
  const edits = command.plan(command.input.read(input, "input"), Board.create(), { board: null });
  assert(edits.length > 0);
  // A place that is not finite puts the diagram at the board's left edge.
  assertEquals(probeDiagramInput(Number.NaN).block.x, 0);
  // The pausing typist pauses past the editor's rest, so a drawing is made between keys.
  assert(PAUSING_GAP_MS > REST_MS);
});

Deno.test("mermaid probe: the page scripts carry the diagram's data as data", () => {
  const added = diagramAddScript();
  assert(added.includes(JSON.stringify(PROBE_DIAGRAM)));
  assert(added.includes('"board.block.add"'));
  assert(diagramSelectScript().includes(JSON.stringify(PROBE_DIAGRAM)));
  assert(DIAGRAM_DRAWN.includes("data-mermaid-drawing"));
});
