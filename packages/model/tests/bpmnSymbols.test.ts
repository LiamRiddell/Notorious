/**
 * @module
 * The rest of BPMN's common set (#1251, ADR-0241): events with their triggers, the task types,
 * the activity markers, the call activity and the transaction, the event-based and complex
 * gateways, and data input and output. Each outline's form, its glyph inside it, where its text
 * sits, where a press and a connector land on it, at ordinary sizes, at sizes far from square and
 * at sizes that are not sizes; JSON Canvas and Markdown carrying them; the glyphs themselves; and
 * names close to these read as rectangles.
 */
import { assert, assertAlmostEquals, assertEquals, assertNotEquals } from "@std/assert";
import { NUMERIC_EDGES, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  outlineAttach,
  type OutlinedBlock,
  outlineHits,
  outlineNameOf,
  SHAPE_TYPES,
  shapeOutline,
  type ShapeType,
} from "../module.ts";
import { bpmnSymbolOutline } from "../src/blocks/bpmnSymbols.ts";
import {
  type Glyph,
  MARKER_GLYPHS,
  placeGlyph,
  solid,
  TASK_GLYPHS,
  TRIGGER_GLYPHS,
} from "../src/blocks/bpmnGlyphs.ts";

/**
 * A shape `w` by `h` at (1000, 500), with the outline given.
 */
function shape(outline: string, w = 200, h = 100): OutlinedBlock {
  return { kind: "shape", x: 1000, y: 500, w, h, style: { shape: outline } };
}

/**
 * The outlines this change adds: every BPMN outline after the twelve basics.
 */
const ADDED = SHAPE_TYPES.slice(86);

/**
 * How many lines an outline draws inside it.
 */
function detailCount(name: ShapeType, w = 100, h = 100): number {
  return shapeOutline(name, w, h).details.length;
}

Deno.test("bpmn symbols: 38 more, every one a bpmn_ name drawn here and nowhere else", () => {
  assertEquals(ADDED.length, 38);
  for (const name of ADDED) {
    assert(name.startsWith("bpmn_"), name);
    assertNotEquals(bpmnSymbolOutline(name, 100, 100), null, name);
  }
  // The basics stay with bpmnOutlines.ts, and other libraries' names are not drawn here.
  for (const name of ["bpmn_task", "bpmn_start_event", "rectangle", "wireframe_button"] as const) {
    assertEquals(bpmnSymbolOutline(name, 100, 100), null, name);
  }
});

Deno.test("bpmn symbols: events keep their rings and add their trigger in the middle", () => {
  const rings = { start: 0, intermediate: 1, end: 2 };
  for (const name of ADDED.filter((each) => /^bpmn_(start|intermediate|end)_event_/.test(each))) {
    const place = name.startsWith("bpmn_start")
      ? "start"
      : name.startsWith("bpmn_end")
      ? "end"
      : "intermediate";
    const outline = shapeOutline(name, 100, 100);
    assert(outline.details.length > rings[place], `${name} draws its trigger`);
    // The circle is the basic event's, so a press in its corner falls through.
    assertEquals(outline.path, shapeOutline(`bpmn_${place}_event`, 100, 100).path, name);
    assert(!outlineHits(shape(name, 100, 100), { x: 1002, y: 502 }, 1), `${name}'s corner`);
    // The trigger stays inside the inner ring, and the text sits under it.
    for (const line of outline.details.slice(rings[place])) {
      for (const each of line) assert(Math.hypot(each.x - 50, each.y - 50) <= 41, name);
    }
    assert(outline.textBox.y >= 75, `${name}'s text under the trigger`);
  }
});

Deno.test("bpmn symbols: an end event throws, so its trigger is drawn solid", () => {
  for (const trigger of ["message", "signal", "error", "escalation", "compensation"] as const) {
    const catching = detailCount(`bpmn_intermediate_event_${trigger}` as const);
    const throwing = detailCount(`bpmn_end_event_${trigger}` as const);
    assert(throwing > catching, `${trigger}: ${throwing} lines against ${catching}`);
  }
  // Terminate is a solid circle: its ring and five smaller ones, inside the end event's rings.
  assertEquals(detailCount("bpmn_end_event_terminate"), 2 + 6);
});

Deno.test("bpmn symbols: a task's type sits in its corner, its text clear of it and centered", () => {
  for (const name of ADDED.filter((each) => each.startsWith("bpmn_task_")).slice(0, 7)) {
    const outline = shapeOutline(name, 200, 100);
    const points = outline.details.flat();
    assert(points.length > 0, name);
    // The type fits in the top left corner, a fifth of the shorter side and its margin.
    assert(points.every((each) => each.x <= 30 + 1e-6 && each.y <= 30 + 1e-6), name);
    assertEquals(outline.textBox.x, 30, name);
    assertAlmostEquals(outline.textBox.x + outline.textBox.w / 2, 100, 1e-6, name);
    assertEquals(outline.path, shapeOutline("bpmn_task", 200, 100).path, name);
  }
  // A send task's envelope is solid, a receive task's is not.
  assert(detailCount("bpmn_task_send", 200, 100) > detailCount("bpmn_task_receive", 200, 100));
});

Deno.test("bpmn symbols: a marker sits at the middle of the bottom edge, the text above it", () => {
  const markers = [
    ["bpmn_task_loop", 2],
    ["bpmn_task_multi_instance_parallel", 3],
    ["bpmn_task_multi_instance_sequential", 3],
    ["bpmn_task_compensation", 2],
  ] as const;
  for (const [name, lines] of markers) {
    const outline = shapeOutline(name, 200, 100);
    assertEquals(outline.details.length, lines, name);
    const top = Math.min(...outline.details.flat().map((each) => each.y));
    const xs = outline.details.flat().map((each) => each.x);
    assert(outline.textBox.y + outline.textBox.h <= top + 1e-6, `${name}: text above`);
    assertAlmostEquals((Math.min(...xs) + Math.max(...xs)) / 2, 100, 2, `${name}: centered`);
  }
  // Parallel bars stand up; sequential bars lie down.
  const upright = present(shapeOutline("bpmn_task_multi_instance_parallel", 200, 100).details[0]);
  assertEquals(present(upright[0]).x, present(upright[1]).x);
  const level = present(shapeOutline("bpmn_task_multi_instance_sequential", 200, 100).details[0]);
  assertEquals(present(level[0]).y, present(level[1]).y);
});

Deno.test("bpmn symbols: a call activity's edge is thick, a transaction's double", () => {
  const call = shapeOutline("bpmn_call_activity", 200, 100);
  const transaction = shapeOutline("bpmn_transaction", 200, 100);
  assertEquals(call.details.length, 2, "two close inner lines");
  assertEquals(transaction.details.length, 1, "one inner line further in");
  for (const outline of [call, transaction]) {
    for (const line of outline.details) {
      assertEquals(line[0], line[line.length - 1], "each inner line closes");
    }
  }
  assert(transaction.textBox.x > call.textBox.x, "the transaction's text inside its inner line");
});

Deno.test("bpmn symbols: the event-based and complex gateways are diamonds with their markers", () => {
  const eventBased = shapeOutline("bpmn_gateway_event_based", 200, 100);
  assertEquals(eventBased.polygon.length, 4);
  assertEquals(eventBased.details.length, 3, "two rings and a pentagon");
  assertEquals(present(eventBased.details[2]).length, 6, "five corners, closed");
  const complex = shapeOutline("bpmn_gateway_complex", 200, 100);
  assertEquals(complex.details.length, 4, "a plus and an X");
  const tip = outlineAttach(shape("bpmn_gateway_complex"), { x: 2000, y: 550 });
  assertAlmostEquals(tip.x, 1200, 1e-6);
});

Deno.test("bpmn symbols: data input and output are pages with an arrow, the output's solid", () => {
  const input = shapeOutline("bpmn_data_input", 100, 200);
  const output = shapeOutline("bpmn_data_output", 100, 200);
  assertEquals(input.path, shapeOutline("bpmn_data_object", 100, 200).path);
  assert(output.details.length > input.details.length, "the output's arrow is solid");
  const arrowBottom = Math.max(...input.details.slice(1).flat().map((each) => each.y));
  assert(input.textBox.y >= arrowBottom - 1e-6, "the text under the arrow");
  assert(!outlineHits(shape("bpmn_data_input"), { x: 1199, y: 501 }, 1), "the folded corner");
});

Deno.test("bpmn symbols: every outline holds at sizes far from square and sizes that are not", () => {
  for (const name of ADDED) {
    for (const [w, h] of [[1, 1], [1_000_000, 1], [1, 1_000_000], [3, 400], [400, 3]] as const) {
      const outline = shapeOutline(name, w, h);
      const points = [...outline.polygon, ...outline.details.flat()];
      for (const each of points) {
        assert(Number.isFinite(each.x) && Number.isFinite(each.y), `${name} at ${w} by ${h}`);
        assert(each.x >= -1e-6 && each.x <= w + 1e-6, `${name} inside across at ${w} by ${h}`);
        assert(each.y >= -1e-6 && each.y <= h + 1e-6, `${name} inside down at ${w} by ${h}`);
      }
      const text = outline.textBox;
      assert(text.w >= 0 && text.h >= 0, `${name}'s text at ${w} by ${h}`);
      assert(text.x >= -1e-6 && text.x + text.w <= w + 1e-6, `${name}'s text across`);
      assert(text.y >= -1e-6 && text.y + text.h <= h + 1e-6, `${name}'s text down`);
    }
    for (const size of NUMERIC_EDGES) {
      const outline = shapeOutline(name, size, size);
      assert(outline.polygon.every((each) => Number.isFinite(each.x)), `${name} at ${size}`);
      assert(outline.details.flat().every((each) => Number.isFinite(each.y)), `${name} at ${size}`);
    }
  }
});

Deno.test("bpmn symbols: a near name, a look-alike, script or a prototype word is a rectangle", () => {
  const strange = [
    "bpmn_task_User",
    "bpmn_task_users",
    "bpmn_end_event_timer",
    "bpmn_start_event_link",
    "bpmn_start_event_terminate",
    "bpmn_еnd_event_error",
    "bpmn_task_user​",
    " bpmn_task_user",
    "bpmn_gateway_event-based",
    ...TEXT_EDGES,
    ...PROTOTYPE_WORDS,
  ];
  for (const name of strange) {
    assertEquals(outlineNameOf(shape(name).style), "rectangle", JSON.stringify(name.slice(0, 40)));
  }
  assertEquals(outlineNameOf(shape("bpmn_end_event_terminate").style), "bpmn_end_event_terminate");
});

Deno.test("bpmn glyphs: every glyph stays in the unit box, and a closed line ends where it began", () => {
  const glyphs: Glyph[] = [
    ...Object.values(TRIGGER_GLYPHS),
    ...Object.values(TASK_GLYPHS),
    ...Object.values(MARKER_GLYPHS),
  ];
  for (const glyph of glyphs) {
    assert(glyph.length > 0);
    for (const each of glyph.flat()) {
      assert(each.x >= -1e-9 && each.x <= 1 + 1e-9 && each.y >= -1e-9 && each.y <= 1 + 1e-9);
    }
  }
  const circle = present(TRIGGER_GLYPHS.terminate[0]);
  assertEquals(circle[0], circle[circle.length - 1]);
});

Deno.test("bpmn glyphs: solid adds five copies of each closed line and none of an open one", () => {
  assertEquals(solid([]), []);
  const open: Glyph = [[{ x: 0, y: 0 }, { x: 1, y: 1 }]];
  assertEquals(solid(open), open);
  const square: Glyph = [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 0 }]];
  const filled = solid(square);
  assertEquals(filled.length, 6);
  // Each copy shrinks toward the line's middle, the closing point counted once.
  const smallest = present(filled[5]);
  const middle = { x: 2 / 3, y: 1 / 3 };
  assertAlmostEquals(present(smallest[0]).x, middle.x - (2 / 3) / 6, 1e-9);
  assertAlmostEquals(present(smallest[0]).y, middle.y - (1 / 3) / 6, 1e-9);
  // A single point or two equal points are not an area, so they are left as they are.
  const dot: Glyph = [[{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }]];
  assertEquals(solid(dot), dot);
});

Deno.test("bpmn glyphs: placeGlyph fits the unit box into the box given, even an empty one", () => {
  const placed = placeGlyph([[{ x: 0, y: 0 }, { x: 1, y: 1 }]], { x: 10, y: 20, w: 30, h: 40 });
  assertEquals(placed, [[{ x: 10, y: 20 }, { x: 40, y: 60 }]]);
  const flat = placeGlyph(TRIGGER_GLYPHS.message, { x: 5, y: 5, w: 0, h: 0 });
  assert(flat.flat().every((each) => each.x === 5 && each.y === 5));
});
