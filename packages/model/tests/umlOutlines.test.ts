/**
 * @module
 * Basic UML outlines (#994, ADR-0241): each one's form, where its text sits and where a connector
 * ends on it, at ordinary sizes, at sizes far from square and at sizes that are not sizes; and a
 * name close to one, or from a later build, read as a rectangle.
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
 * The UML outlines.
 */
const UML = SHAPE_TYPES.filter((name) => name.startsWith("uml_"));

Deno.test("uml: a class has three compartments and an interface two, the name in the top", () => {
  const umlClass = shapeOutline("uml_class", 200, 100);
  assertEquals(umlClass.details.map((line) => line[0]?.y), [30, 65]);
  assertEquals([umlClass.textBox.y, umlClass.textBox.h], [0, 30]);
  const umlInterface = shapeOutline("uml_interface", 200, 100);
  assertEquals(umlInterface.details.length, 1);
  assert(outlineHits(shape("uml_class"), { x: 1001, y: 501 }, 1), "a class is a full box");
});

Deno.test("uml: an actor is a stick figure stroke with its name under it", () => {
  const actor = shapeOutline("uml_actor", 100, 200);
  assertEquals(actor.closed, false);
  assertEquals(actor.details.length, 1, "the head");
  assert(actor.textBox.y >= 150, "the name under the figure");
  // A stroke is hit anywhere in its box, as a brace is, since its lines alone are too thin.
  const tall = { ...shape("uml_actor"), w: 100, h: 200 };
  assert(outlineHits(tall, { x: 1050, y: 620 }, 4), "the body");
  assert(outlineHits(tall, { x: 1002, y: 502 }, 2), "its box's corner");
  assert(!outlineHits(tall, { x: 990, y: 490 }, 2), "outside its box");
});

Deno.test("uml: use case, component, package, note, lifeline and state", () => {
  // A use case is an ellipse: its corner falls through.
  assert(!outlineHits(shape("uml_use_case"), { x: 1003, y: 503 }, 2));
  // A component's two small boxes straddle its left edge.
  const component = shapeOutline("uml_component", 200, 100);
  assertEquals(component.details.length, 2);
  assert(component.polygon[0]?.x !== undefined && component.polygon[0].x > 0);
  // A package's tab is on its top left; its top right corner is empty.
  assert(!outlineHits(shape("uml_package"), { x: 1195, y: 505 }, 2), "beside the tab");
  assert(outlineHits(shape("uml_package"), { x: 1010, y: 505 }, 2), "the tab");
  // A note's top right corner is folded off.
  const note = shapeOutline("uml_note", 200, 100);
  assertEquals(note.polygon.length, 5);
  assert(!outlineHits(shape("uml_note"), { x: 1199, y: 501 }, 1), "the folded corner");
  // A lifeline's box is at the top; its line runs down the middle to the bottom.
  const lifeline = shapeOutline("uml_lifeline", 200, 100);
  assertEquals(lifeline.details[0]?.at(-1), { x: 100, y: 100 });
  const end = outlineAttach(shape("uml_lifeline"), { x: 1100, y: 300 });
  assertAlmostEquals(end.y, 500, 1e-6);
  // A state has well rounded corners and a line under its name.
  const state = shapeOutline("uml_state", 200, 100);
  assertEquals(state.details.length, 1);
  assert(!outlineHits(shape("uml_state"), { x: 1002, y: 502 }, 1), "its round corner");
});

Deno.test("uml: every outline holds at sizes far from square and sizes that are not", () => {
  assertEquals(UML.length, 9);
  for (const name of UML) {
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

Deno.test("uml: a near name, a prototype word or a newer name is read as a rectangle", () => {
  const strange = [
    "UML_class",
    "uml_class ",
    "uml_classes",
    "uml_",
    "uml_sequence",
    ...PROTOTYPE_WORDS,
  ];
  for (const name of strange) {
    assertEquals(outlineNameOf(shape(name).style), "rectangle", name);
  }
  assertEquals(outlineNameOf(shape("uml_class").style), "uml_class");
});
