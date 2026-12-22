/**
 * @module
 * The rest of the reference whiteboard's flowchart outlines (#994, ADR-0241): each one's form,
 * where its text sits and where a connector ends on it, at ordinary sizes, at sizes far from square
 * and at sizes that are not sizes; and a name this build does not know read as a rectangle.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  outlineAttach,
  type OutlinedBlock,
  outlineHits,
  outlineNameOf,
  SHAPE_TYPES,
  shapeOutline,
} from "../module.ts";

/**
 * A shape 200 by 100 at (1000, 500), with the outline given.
 */
function shape(outline: string): OutlinedBlock {
  return { kind: "shape", x: 1000, y: 500, w: 200, h: 100, style: { shape: outline } };
}

/**
 * The outlines this change adds.
 */
const ADDED = SHAPE_TYPES.slice(30, 45);

Deno.test("flowchart: connector, or and summing junction are circles, marked or not", () => {
  const corner = { x: 1003, y: 503 };
  for (const name of ["flow_chart_connector", "flow_chart_or", "flow_chart_summing_junction"]) {
    assert(!outlineHits(shape(name), corner, 4), `${name}'s corner falls through`);
    assert(outlineHits(shape(name), { x: 1100, y: 550 }, 4), `${name}'s middle`);
  }
  assertEquals(shapeOutline("flow_chart_connector", 100, 100).details.length, 0);
  // An or's lines are upright and level through the middle; a summing junction's cross at 45.
  const or = shapeOutline("flow_chart_or", 100, 100).details;
  assertEquals(or.length, 2);
  assertAlmostEquals(or[0]?.[0]?.x ?? 0, 100, 1e-6);
  assertAlmostEquals(or[0]?.[0]?.y ?? 0, 50, 1e-6);
  const junction = shapeOutline("flow_chart_summing_junction", 100, 100).details;
  assertAlmostEquals(junction[0]?.[0]?.x ?? 0, 50 + 50 * Math.SQRT1_2, 1e-6);
  assertAlmostEquals(junction[0]?.[0]?.y ?? 0, 50 + 50 * Math.SQRT1_2, 1e-6);
});

Deno.test("flowchart: storage outlines keep their text clear of their curved ends", () => {
  // Direct access storage lies on its side: round ends, a rim on the right.
  const drum = shapeOutline("flow_chart_magnetic_drum", 200, 100);
  assertEquals(drum.details.length, 1);
  assert(drum.textBox.x > 0 && drum.textBox.x + drum.textBox.w < 200);
  assert(!outlineHits(shape("flow_chart_magnetic_drum"), { x: 1001, y: 501 }, 1));
  // Stored data bows out on the left and in on the right: the right middle is not inside.
  assert(outlineHits(shape("flow_chart_online_storage"), { x: 1005, y: 550 }, 1));
  assert(!outlineHits(shape("flow_chart_online_storage"), { x: 1195, y: 550 }, 1));
  const end = outlineAttach(shape("flow_chart_online_storage"), { x: 1500, y: 550 });
  assert(end.x < 1200, "a line from the right ends in the hollow");
  // Internal storage draws a line across and one down, its text in the corner they leave.
  const internal = shapeOutline("flow_chart_internal_storage", 200, 100);
  assertEquals(internal.details.length, 2);
  assertEquals([internal.textBox.x, internal.textBox.y], [30, 15]);
  // A database is the can, upright.
  assertEquals(
    shapeOutline("flow_chart_magnetic_disk", 120, 200).path,
    shapeOutline("can", 120, 200).path,
  );
});

Deno.test("flowchart: display, manual operation, merge and the second predefined process", () => {
  const display = shapeOutline("flow_chart_display", 200, 100).polygon;
  assertEquals(display[0], { x: 0, y: 50 });
  assert(!outlineHits(shape("flow_chart_display"), { x: 1002, y: 502 }, 1), "its point");
  // Manual operation is wider at the top; merge is a triangle pointing down.
  const manual = shapeOutline("flow_chart_manual_operation", 200, 100).polygon;
  assertEquals([manual[2]?.x, manual[3]?.x], [160, 40]);
  const merge = shapeOutline("flow_chart_merge", 200, 100);
  assertEquals(merge.polygon.at(2), { x: 100, y: 100 });
  const tip = outlineAttach(shape("flow_chart_merge"), { x: 1100, y: 900 });
  assertAlmostEquals(tip.x, 1100, 1e-6);
  assertAlmostEquals(tip.y, 600, 1e-6);
  const predefined = shapeOutline("flow_chart_predefined_process_2", 200, 100);
  assertEquals(predefined.details.map((line) => line[0]?.y), [15, 85]);
  assertEquals([predefined.textBox.y, predefined.textBox.h], [15, 70]);
});

Deno.test("flowchart: multiple documents stack three pages, the text on the front one", () => {
  const stack = shapeOutline("flow_chart_multidocument", 200, 100);
  assertEquals(stack.details.length, 2);
  assertEquals(stack.polygon[5], { x: 200, y: 0 });
  // The text sits on the front page, above its wave.
  const box = stack.textBox;
  assertEquals([box.x, box.y, box.w], [0, 20, 160]);
  const wave = stack.polygon.slice(10).map((each) => each.y);
  assert(box.y + box.h <= Math.min(...wave) + 1e-6, "text above the wave");
  // The back page's top right corner is inside; the front page's bottom right is not.
  assert(outlineHits(shape("flow_chart_multidocument"), { x: 1198, y: 502 }, 1));
  assert(!outlineHits(shape("flow_chart_multidocument"), { x: 1198, y: 598 }, 1));
});

Deno.test("flowchart: the annotations are strokes with their text beside them", () => {
  const square = shapeOutline("flow_chart_note_square", 200, 100);
  assertEquals(square.closed, false);
  assertEquals(square.polygon.map((each) => each.x), [30, 0, 0, 30]);
  assert(square.textBox.x >= 30);
  for (
    const [note, brace] of [
      ["flow_chart_note_curly_left", "left_brace"],
      ["flow_chart_note_curly_right", "right_brace"],
    ] as const
  ) {
    assertEquals(shapeOutline(note, 200, 100).path, shapeOutline(brace, 200, 100).path, note);
  }
});

Deno.test("flowchart: every new outline holds at sizes far from square and sizes that are not", () => {
  for (const name of ADDED) {
    for (const [w, h] of [[1, 1], [1_000_000, 1], [1, 1_000_000], [3, 400]] as const) {
      const outline = shapeOutline(name, w, h);
      for (const point of outline.polygon) {
        assert(Number.isFinite(point.x) && Number.isFinite(point.y), `${name} at ${w} by ${h}`);
      }
      assert(outline.textBox.w >= 0 && outline.textBox.h >= 0, `${name}'s text at ${w} by ${h}`);
    }
    for (const size of NUMERIC_EDGES) {
      const outline = shapeOutline(name, size, size);
      assert(outline.polygon.every((each) => Number.isFinite(each.x)), `${name} at ${size}`);
    }
  }
});

Deno.test("flowchart: a look-alike, a prototype word or a newer name is read as a rectangle", () => {
  // A Cyrillic o in "or", and names a later build might write.
  const strange = [
    `flow_chart_${String.fromCodePoint(0x43e)}r`,
    "flow_chart_ORR",
    "flow_chart_or ",
    ...PROTOTYPE_WORDS,
  ];
  for (const name of strange) {
    assertEquals(outlineNameOf(shape(name).style), "rectangle", name);
  }
  assertEquals(outlineNameOf(shape("flow_chart_or").style), "flow_chart_or");
});
