/**
 * @module
 * The drawing's definition and writers as the app composes them (#167, ADR-0106, ADR-0390): the
 * stroke kind's rules, its line's SVG path, and every export writing its points, read back by an
 * import. Hostile: points no drawing holds bring a node in as a note, never a broken drawing.
 *
 * Proved with the app's composition, which joins the drawings plugin's definition first
 * (ADR-0368); the board's handling of a drawing's points and its ink are the model's own test
 * (`packages/model/tests/stroke.test.ts`, over a stand-in definition).
 */
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { VALUE_EDGES } from "#test-kit";
import { Board, boardToJsonCanvas, boardToMarkdown, importJsonCanvas } from "@notorious/model";
import { BLOCK_KINDS, blockDefinition, placedStroke } from "@notorious/model/blocks";
import { STROKE, strokePath, strokeSvg } from "@notorious/plugin-drawings/model";

/**
 * A wave of three points, x, y and pressure each.
 */
const WAVE = [0, 10, 0.5, 20, 0, 0.8, 40, 10, 0.5];

/**
 * A board with a drawing d (40 by 20) and a sticky s.
 */
function drawn(): Board {
  const board = Board.create();
  board.addBlock({
    id: "d",
    kind: "stroke",
    x: 100,
    y: 100,
    w: 44,
    h: 14,
    points: WAVE,
    style: { pen: "pen", borderWidth: 4 },
  });
  board.addBlock({ id: "s", kind: "sticky", x: 400, y: 0, w: 220, h: 200 });
  return board;
}

Deno.test("stroke: the one kind drawn from points; it turns (#1818), contains nothing, edits no text", () => {
  const drawnKinds = BLOCK_KINDS.filter((kind) => blockDefinition(kind)?.fields.points === true);
  assertEquals(drawnKinds, ["stroke"]);
  assertEquals(STROKE.noun, { bare: "drawing", indefinite: "a drawing", plural: "drawings" });
  // A pen stroke turns like a shape (#1818); it holds nothing and Solve reads none.
  assertEquals([STROKE.rotatable, STROKE.canContain, STROKE.solve], [true, false, false]);
  assertEquals([STROKE.fields.body, STROKE.fields.title], [false, "none"]);
  assertEquals(STROKE.resize, "keep-ratio");
  assertEquals([STROKE.defaultSize, STROKE.minimumSize], [{ w: 40, h: 40 }, { w: 1, h: 1 }]);
  assertEquals([STROKE.layer, STROKE.marquee, STROKE.defaultTitle([])], ["card", "touch", ""]);
  assertEquals(STROKE.fields, {
    title: "none",
    body: false,
    collapsible: false,
    target: false,
    points: true,
  });
  assertEquals(STROKE.originalSize({ w: 10, h: 10 }), null);
});

Deno.test("stroke: its line's SVG path through its points, and a line placed in its box", () => {
  // No points draws nothing; a dot is a line on the spot.
  assertEquals(strokePath({ w: 10, h: 10, style: {} }), "");
  assertEquals(strokePath({ w: 7, h: 7, points: [5, 5, 0.5], style: {} }), "M5 5 L5 5");
  // Scaled twice as large, the path follows the points out.
  const block = { w: 44, h: 14, points: [0, 10, 0.5, 20, 0, 0.8, 40, 10, 0.5], style: {} };
  assertEquals(strokePath({ ...block, w: 84, h: 24 }), "M0 20 L40 0 L80 20");
  const placed = placedStroke(
    [{ x: 10, y: 10, pressure: 0.5 }, { x: 50, y: 30, pressure: 0.5 }],
    4,
  );
  assertEquals(placed?.box, { x: 8, y: 8, w: 44, h: 24 });
});

Deno.test("stroke: JSON Canvas writes its SVG with its points, read back exactly; Markdown and CSV", () => {
  const board = drawn();
  board.addBlock({
    id: "h",
    kind: "stroke",
    x: 0,
    y: 300,
    w: 60,
    h: 30,
    points: [0, 0, 0.5, 40, 10, 0.5],
    style: { pen: "highlighter", border: "yellow", borderWidth: 16 },
  });
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const node = file.nodes.find((each: { id: string }) => each.id === "d");
  assertEquals(node.type, "text");
  assert(String(node.text).startsWith("<svg"), node.text);
  assertEquals(node.notorious.points, WAVE);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const strokes = imported.blocks.filter((block) => block.kind === "stroke");
  assertEquals(strokes.map((block) => block.points), [WAVE, [0, 0, 0.5, 40, 10, 0.5]]);
  assertEquals(strokes[1]?.style, { pen: "highlighter", border: "yellow", borderWidth: 16 });
  // Points that are not a drawing's bring the node in as a note, never a broken drawing.
  for (const points of [...VALUE_EDGES.filter((value) => typeof value !== "bigint"), [1, 2]]) {
    node.notorious.points = points;
    const read = importJsonCanvas(JSON.stringify(file));
    assert(read.ok);
    const kinds = read.blocks.filter((block) => block.kind === "stroke").length;
    assertEquals(kinds, 1, JSON.stringify(points) ?? String(points));
  }
  const markdown = boardToMarkdown(exported);
  const drawings = markdown.find((written) => written.name === "Drawings.md");
  assert(drawings !== undefined && drawings.text.includes("<svg"), JSON.stringify(markdown));
  assert(drawings.text.includes('stroke-opacity="0.35"'), "the highlighter at 35 percent");
  const csv = STROKE.formats.csv;
  assert("row" in csv);
  const stroke = board.block("d");
  assert(stroke !== undefined);
  assertEquals(csv.row(stroke).slice(0, 3), ["pen", "#0a0a0a", "4"]);
  assert(strokeSvg(stroke).includes(strokePath(stroke)));
});
