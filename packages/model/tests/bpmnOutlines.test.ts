/**
 * @module
 * BPMN basics (#1030, ADR-0241): each outline's form, its markers, where its text sits and where
 * a connector ends on it, at ordinary sizes, at sizes far from square and at sizes that are not
 * sizes; and a name close to one read as a rectangle.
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
 * The BPMN outlines.
 */
const BPMN = SHAPE_TYPES.filter((name) => name.startsWith("bpmn_"));

Deno.test("bpmn: events are circles, with no ring, one, or two close ones for the end", () => {
  const rings = (["bpmn_start_event", "bpmn_intermediate_event", "bpmn_end_event"] as const).map((
    name,
  ) => shapeOutline(name, 100, 100).details.length);
  assertEquals(rings, [0, 1, 2]);
  assertEquals(
    shapeOutline("bpmn_start_event", 100, 100).path,
    shapeOutline("circle", 100, 100).path,
  );
  for (const name of ["bpmn_start_event", "bpmn_end_event"]) {
    assert(!outlineHits(shape(name), { x: 1002, y: 502 }, 1), `${name}'s corner falls through`);
  }
});

Deno.test("bpmn: a task has round corners; a subprocess its plus marker under its text", () => {
  assert(!outlineHits(shape("bpmn_task"), { x: 1000.5, y: 500.5 }, 0.2), "the task's corner");
  const sub = shapeOutline("bpmn_subprocess", 200, 100);
  assertEquals(sub.details.length, 3, "the marker's box, and its plus");
  const markerTop = Math.min(...(sub.details[0] ?? []).map((each) => each.y));
  assert(sub.textBox.y + sub.textBox.h <= markerTop + 1e-6, "text above the marker");
});

Deno.test("bpmn: gateways are diamonds with an X, a plus or a circle", () => {
  for (
    const [name, lines] of [
      ["bpmn_gateway_exclusive", 2],
      ["bpmn_gateway_parallel", 2],
      ["bpmn_gateway_inclusive", 1],
    ] as const
  ) {
    const outline = shapeOutline(name, 200, 100);
    assertEquals(outline.details.length, lines, name);
    assertEquals(outline.polygon.length, 4, name);
  }
  // The X's lines are slanted, the plus's level and upright.
  const cross = shapeOutline("bpmn_gateway_exclusive", 200, 100).details[0] ?? [];
  assert(cross[0]?.y !== cross[1]?.y && cross[0]?.x !== cross[1]?.x);
  const tip = outlineAttach(shape("bpmn_gateway_parallel"), { x: 2000, y: 550 });
  assertAlmostEquals(tip.x, 1200, 1e-6);
});

Deno.test("bpmn: data object, data store, pool and lane", () => {
  assert(!outlineHits(shape("bpmn_data_object"), { x: 1199, y: 501 }, 1), "the folded corner");
  const store = shapeOutline("bpmn_data_store", 100, 200);
  assertEquals(store.details.length, 3, "three rims");
  assert(store.textBox.y > 0);
  const pool = shapeOutline("bpmn_pool", 600, 200);
  assertEquals(pool.details.length, 1, "the name band");
  assertEquals(pool.textBox.x, 48);
  const lane = shapeOutline("bpmn_lane", 600, 200);
  assertEquals(lane.details.length, 2, "the band and the split");
  assertEquals(lane.textBox.h, 100);
});

Deno.test("bpmn: every outline holds at sizes far from square and sizes that are not", () => {
  assertEquals(BPMN.length, 50, "the basics and the rest of the common set (#1251)");
  for (const name of BPMN) {
    for (const [w, h] of [[1, 1], [1_000_000, 1], [1, 1_000_000], [3, 400]] as const) {
      const outline = shapeOutline(name, w, h);
      for (const point of outline.polygon) {
        assert(Number.isFinite(point.x) && Number.isFinite(point.y), `${name} at ${w} by ${h}`);
        assert(point.x >= -1e-6 && point.x <= w + 1e-6, `${name} inside at ${w} by ${h}`);
      }
      assert(outline.textBox.w >= 0 && outline.textBox.h >= 0, `${name}'s text at ${w} by ${h}`);
    }
    for (const size of NUMERIC_EDGES) {
      const outline = shapeOutline(name, size, size);
      assert(outline.polygon.every((each) => Number.isFinite(each.x)), `${name} at ${size}`);
    }
  }
});

Deno.test("bpmn: a near name, a prototype word or a newer name is read as a rectangle", () => {
  const strange = [
    "BPMN_task",
    "bpmn_tasks",
    "bpmn_",
    "bpmn_message_flow",
    "bpmn_gateway",
    ...PROTOTYPE_WORDS,
  ];
  for (const name of strange) {
    assertEquals(outlineNameOf(shape(name).style), "rectangle", name);
  }
  assertEquals(outlineNameOf(shape("bpmn_lane").style), "bpmn_lane");
});
