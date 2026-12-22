/**
 * @module
 * The outlines of shapes and of every other block (#53, ADR-0082): each of the 124 outlines at
 * ordinary sizes, at 1 by 1, at 1,000,000 by 1 and at sizes that are not sizes; the text box
 * inside it; hit testing that lets a press in an oval's or a rhombus's corner fall through; where a
 * connector ends, from a ray out of the middle, at the exact middle too; and the nearest point.
 */
import { assert, assertAlmostEquals, assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  insidePolygon,
  nearestOnOutline,
  outlineAttach,
  type OutlinedBlock,
  outlineHits,
  outlineNameOf,
  outlineOf,
  pathData,
  SHAPE_TYPES,
  shapeOutline,
} from "../module.ts";

/**
 * A shape 200 by 100 at (1000, 500), with the outline given.
 */
function shape(outline: string, extra: Partial<OutlinedBlock> = {}): OutlinedBlock {
  return { kind: "shape", x: 1000, y: 500, w: 200, h: 100, style: { shape: outline }, ...extra };
}

/**
 * Whether every number of a point is finite.
 */
function finite(point: { readonly x: number; readonly y: number }): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

Deno.test("shape geometry: every outline sits in its box, with its text box inside it", () => {
  for (const name of SHAPE_TYPES) {
    for (const [w, h] of [[200, 100], [120, 120], [40, 300]] as const) {
      const outline = shapeOutline(name, w, h, 12);
      assert(outline.polygon.length >= 3, name);
      for (const point of outline.polygon) {
        assert(finite(point), name);
        assert(point.x >= -1e-6 && point.x <= w + 1e-6, `${name} x ${point.x} in ${w}`);
        assert(point.y >= -1e-6 && point.y <= h + 1e-6, `${name} y ${point.y} in ${h}`);
      }
      const box = outline.textBox;
      assert(box.x >= -1e-6 && box.y >= -1e-6 && box.w > 0 && box.h > 0, name);
      assert(box.x + box.w <= w + 1e-6 && box.y + box.h <= h + 1e-6, name);
      assert(outline.path.startsWith("M"), name);
      assertEquals(outline.path.endsWith("Z"), outline.closed, name);
    }
  }
  // Only the braces, the annotations, the actor, the user and the wireframe's checkbox, radio
  // button and toggle are strokes; the can and the predefined process draw
  // lines inside.
  const strokes = SHAPE_TYPES.filter((name) => !shapeOutline(name, 100, 100).closed);
  assertEquals(strokes, [
    "left_brace",
    "right_brace",
    "flow_chart_note_curly_left",
    "flow_chart_note_curly_right",
    "flow_chart_note_square",
    "uml_actor",
    "network_user",
    "wireframe_checkbox",
    "wireframe_radio",
    "wireframe_toggle",
  ]);
  assertEquals(shapeOutline("can", 100, 100).details.length, 1);
  assertEquals(shapeOutline("flow_chart_predefined_process", 100, 100).details.length, 2);
  assert(shapeOutline("can", 100, 100).detailPath.startsWith("M"));
});

Deno.test("hostile: sizes that are no sizes draw at 1 by 1, and huge ones stay finite", () => {
  for (const name of SHAPE_TYPES) {
    for (const value of NUMERIC_EDGES) {
      const outline = shapeOutline(name, value, value, value);
      assert(outline.polygon.every(finite), `${name} at ${value}`);
      assert(finite(outline.textBox), `${name} at ${value}`);
    }
    const long = shapeOutline(name, 1_000_000, 1);
    assert(long.polygon.every(finite), name);
    assert(Math.max(...long.polygon.map((point) => point.x)) <= 1_000_000 + 1e-3, name);
  }
});

Deno.test("shape geometry: an outline at one size is made once", () => {
  assertStrictEquals(shapeOutline("star", 200, 200), shapeOutline("star", 200, 200));
  assert(shapeOutline("star", 200, 200) !== shapeOutline("star", 200, 201));
  assert(Object.isFrozen(shapeOutline("circle", 10, 10)));
});

Deno.test("shape geometry: a round rectangle has 12 unit corners unless its style sets them", () => {
  const rounded = outlineOf(shape("round_rectangle"));
  // The top left corner point is cut off by the 12 unit corner.
  assert(!insidePolygon(rounded.polygon, { x: 1, y: 1 }));
  assert(insidePolygon(outlineOf(shape("rectangle")).polygon, { x: 1, y: 1 }));
  const square = outlineOf(
    shape("round_rectangle", { style: { shape: "round_rectangle", cornerRadius: 0 } }),
  );
  assert(insidePolygon(square.polygon, { x: 1, y: 1 }));
  const rectangle = outlineOf(
    shape("rectangle", { style: { shape: "rectangle", cornerRadius: 40 } }),
  );
  assert(!insidePolygon(rectangle.polygon, { x: 3, y: 3 }));
});

Deno.test("shape geometry: another kind's outline is its rectangle, an unknown outline a rectangle", async () => {
  const note = outlineOf({ kind: "note", x: 0, y: 0, w: 300, h: 200 });
  assertEquals(note.polygon, [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 200 }, {
    x: 0,
    y: 200,
  }]);
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, "squircle", "Circle", "rесtangle"]) {
      assertEquals(outlineNameOf({ shape: name }), "rectangle", name);
    }
    assertEquals(outlineNameOf(null), "rectangle");
    assertEquals(outlineNameOf(Object.create({ shape: "circle" })), "rectangle", "inherited");
  });
  assertEquals(outlineNameOf({ shape: "hexagon" }), "hexagon");
});

Deno.test("shape geometry: a press in an oval's or a rhombus's corner falls through", () => {
  const corner = { x: 1003, y: 503 };
  const middle = { x: 1100, y: 550 };
  for (const name of ["circle", "rhombus", "star", "triangle"]) {
    assert(outlineHits(shape(name), middle, 4), `${name}'s middle`);
    assert(!outlineHits(shape(name), corner, 4), `${name}'s corner`);
  }
  assert(outlineHits(shape("rectangle"), corner, 4));
  // Within the reach of the edge counts, outside it does not.
  assert(outlineHits(shape("rhombus"), { x: 1100, y: 497 }, 4));
  assert(!outlineHits(shape("rhombus"), { x: 1100, y: 490 }, 4));
  // A brace is taken anywhere in its box; a point that is not finite hits nothing.
  assert(outlineHits(shape("left_brace"), { x: 1190, y: 590 }, 0));
  assert(!outlineHits(shape("circle"), { x: Number.NaN, y: 550 }, 4));
  assert(!outlineHits(shape("circle"), { x: 1003, y: 503 }, Number.POSITIVE_INFINITY));
});

Deno.test("shape geometry: a connector ends where the ray from the middle leaves the outline", () => {
  const right = outlineAttach(shape("rectangle"), { x: 5000, y: 550 });
  assertEquals(right, { x: 1200, y: 550 });
  const up = outlineAttach({ kind: "note", x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: -400 });
  assertEquals(up, { x: 50, y: 0 });
  // On a circle, the end is on the ellipse.
  const round = outlineAttach(shape("circle", { w: 200, h: 200 }), { x: 2000, y: 1500 });
  const dx = (round.x - 1100) / 100;
  const dy = (round.y - 600) / 100;
  assertAlmostEquals(dx * dx + dy * dy, 1, 0.02);
  // A rhombus's tip, straight up from its middle.
  assertEquals(outlineAttach(shape("rhombus"), { x: 1100, y: 0 }), { x: 1100, y: 500 });
  // A star's dent never catches the ray: it ends on the outer point beyond it.
  const star = outlineAttach(shape("star", { w: 200, h: 200 }), { x: 1100, y: -900 });
  assertAlmostEquals(star.y, 500, 1e-6);
});

Deno.test("hostile: a connector aimed at the exact middle, or at nowhere, ends at the top middle", () => {
  for (const name of SHAPE_TYPES) {
    for (const toward of [{ x: 1100, y: 550 }, { x: Number.NaN, y: 0 }, { x: Infinity, y: 1 }]) {
      const end = outlineAttach(shape(name), toward);
      assert(finite(end), `${name} toward ${JSON.stringify(toward)}`);
      assert(end.x >= 1000 - 1e-6 && end.x <= 1200 + 1e-6, name);
      assert(end.y >= 500 - 1e-6 && end.y <= 600 + 1e-6, name);
    }
  }
  assertEquals(outlineAttach(shape("rectangle"), { x: 1100, y: 550 }), { x: 1100, y: 500 });
  const nowhere = outlineAttach(
    { kind: "shape", x: Number.NaN, y: 0, w: Number.NaN, h: -5, style: { shape: "circle" } },
    { x: 1, y: 1 },
  );
  assert(finite(nowhere));
});

Deno.test("shape geometry: the nearest point of the outline to a point", () => {
  assertEquals(nearestOnOutline(shape("rectangle"), { x: 1100, y: 450 }), { x: 1100, y: 500 });
  assertEquals(nearestOnOutline(shape("rectangle"), { x: 1300, y: 700 }), { x: 1200, y: 600 });
  const inside = nearestOnOutline(shape("rectangle"), { x: 1010, y: 550 });
  assertEquals(inside, { x: 1000, y: 550 });
  assert(finite(nearestOnOutline(shape("cloud"), { x: Number.NaN, y: 0 })));
});

Deno.test("shape geometry: path data writes two decimals and closes when asked", () => {
  assertEquals(pathData([{ x: 0, y: 0 }, { x: 1.23456, y: 2 }], true), "M0 0 L1.23 2 Z");
  assertEquals(pathData([{ x: 0, y: 0 }, { x: 1, y: 2 }], false), "M0 0 L1 2");
  assertEquals(pathData([], true), "");
});

Deno.test("shape geometry: the flowchart outlines take their shapes, text boxes and connector ends", () => {
  // A decision is a diamond: its corners fall through and a line ends at its tip.
  const corner = { x: 1003, y: 503 };
  for (const name of ["flow_chart_decision", "flow_chart_terminator"]) {
    assert(!outlineHits(shape(name), corner, 4), `${name}'s top left corner`);
    assert(outlineHits(shape(name), { x: 1100, y: 550 }, 4), `${name}'s middle`);
  }
  // A delay is square on the left and round on the right.
  assert(outlineHits(shape("flow_chart_delay"), corner, 4), "the delay's square corner");
  assert(!outlineHits(shape("flow_chart_delay"), { x: 1197, y: 503 }, 4), "its round corner");
  const tip = outlineAttach(shape("flow_chart_decision"), { x: 2000, y: 550 });
  assertAlmostEquals(tip.x, 1200, 1e-6);
  assertAlmostEquals(tip.y, 550, 1e-6);
  // A process is a rectangle, and data a parallelogram leaning right.
  assertEquals(
    shapeOutline("flow_chart_process", 200, 100).path,
    shapeOutline("rectangle", 200, 100).path,
  );
  const data = shapeOutline("flow_chart_input_output", 200, 100).polygon;
  assertEquals([data[0]?.x, data[2]?.x], [40, 160]);
  // A terminator's ends are half circles; its text keeps clear of them.
  const terminator = shapeOutline("flow_chart_terminator", 200, 100);
  assert(terminator.textBox.x >= 30 && terminator.textBox.x + terminator.textBox.w <= 170);
  // A document's text sits above its wave; an off-page connector's above its point.
  const page = shapeOutline("flow_chart_document", 200, 100);
  const lowest = Math.min(
    ...page.polygon.filter((each) => each.x > 0 && each.x < 200).map((each) => each.y),
  );
  assert(page.textBox.y + page.textBox.h <= lowest + 1e-6, "text above the wave");
  const offPage = shapeOutline("flow_chart_offpage_connector", 200, 100);
  assertEquals(offPage.textBox.h, 60);
  assertEquals(offPage.polygon.at(3), { x: 100, y: 100 });
  // A delay's right end is round: the line from its middle to the right ends on the curve.
  const right = outlineAttach(shape("flow_chart_delay"), { x: 1500, y: 550 });
  assertAlmostEquals(right.x, 1200, 0.5);
  const high = outlineAttach(shape("flow_chart_delay"), { x: 1500, y: 300 });
  assert(high.x < 1200 && high.y > 500, "a line up and right leaves the curve inside the box");
  // Manual input slopes up to the right along its top; preparation is a long hexagon.
  const manual = shapeOutline("flow_chart_manual_input", 200, 100).polygon;
  assertEquals([manual[0]?.y, manual[1]?.y], [25, 0]);
  assertEquals(shapeOutline("flow_chart_preparation", 200, 100).polygon.length, 6);
});

Deno.test("shape geometry: every one of the 30 outline names is read as itself", () => {
  for (const name of SHAPE_TYPES) assertEquals(outlineNameOf({ shape: name }), name);
  assertEquals(outlineNameOf({ shape: 7 }), "rectangle");
  assertEquals(outlineNameOf({ shape: "x".repeat(100_000) }), "rectangle");
});
