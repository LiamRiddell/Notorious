/**
 * @module
 * Wireframe shapes (#1031, ADR-0241): each outline's form, what it holds, where its text sits and
 * where a connector ends on it, at ordinary sizes, at sizes far from square and at sizes that are
 * not sizes; and a name close to one read as a rectangle.
 */
import { assert, assertEquals } from "@std/assert";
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
 * The wireframe outlines.
 */
const WIREFRAME = SHAPE_TYPES.filter((name) => name.startsWith("wireframe_"));

Deno.test("wireframe: a browser has a bar with three dots and a field, the page below", () => {
  const browser = shapeOutline("wireframe_browser", 400, 300);
  assertEquals(browser.details.length, 5, "the bar's line, three dots and the address field");
  assertEquals(browser.textBox.y, 40);
});

Deno.test("wireframe: phone and tablet frames hold their screen as the text's box", () => {
  for (const name of ["wireframe_phone", "wireframe_tablet"] as const) {
    const device = shapeOutline(name, 200, 400);
    assertEquals(device.details.length, 2, `${name}: its screen and a speaker or camera`);
    const screen = device.details[0] ?? [];
    const top = Math.min(...screen.map((each) => each.y));
    assertEquals(device.textBox.y, top, `${name}'s text on its screen`);
  }
  assert(!outlineHits({ ...shape("wireframe_phone"), w: 200, h: 400 }, { x: 1001, y: 501 }, 1));
});

Deno.test("wireframe: checkbox, radio and toggle are strokes with their label beside them", () => {
  for (const name of ["wireframe_checkbox", "wireframe_radio", "wireframe_toggle"] as const) {
    const outline = shapeOutline(name, 200, 40);
    assertEquals([outline.closed, outline.details.length], [false, 1], name);
    const right = Math.max(...outline.polygon.map((each) => each.x));
    assert(outline.textBox.x > right, `${name}'s label right of it`);
    // A press anywhere in the box takes it.
    assert(outlineHits({ ...shape(name), h: 40 }, { x: 1190, y: 520 }, 1), name);
  }
  // A toggle's track is wider than a checkbox's box.
  const across = (name: "wireframe_checkbox" | "wireframe_toggle") => {
    const xs = shapeOutline(name, 200, 40).polygon.map((each) => each.x);
    return Math.max(...xs) - Math.min(...xs);
  };
  assert(across("wireframe_toggle") > across("wireframe_checkbox") * 1.5);
});

Deno.test("wireframe: a text input's caret, a dropdown's chevron, a button's round corners", () => {
  const input = shapeOutline("wireframe_text_input", 200, 40);
  assertEquals(input.details.length, 1);
  assert(input.textBox.x > 0);
  const dropdown = shapeOutline("wireframe_dropdown", 200, 40);
  assertEquals(dropdown.details.map((line) => line.length), [2, 3], "a line and a chevron");
  assert(dropdown.textBox.w < 200);
  assert(!outlineHits({ ...shape("wireframe_button"), h: 40 }, { x: 1000.5, y: 500.5 }, 0.2));
  const end = outlineAttach(shape("wireframe_button"), { x: 1100, y: 300 });
  assert(Math.abs(end.y - 500) < 1e-6, "a line from above ends on its top");
});

Deno.test("wireframe: image placeholder, avatar and nav bar", () => {
  assertEquals(shapeOutline("wireframe_image", 200, 100).details.length, 2, "hills and a sun");
  const avatar = shapeOutline("wireframe_avatar", 100, 100);
  assertEquals(avatar.details.length, 2, "a head and shoulders");
  assert(!outlineHits({ ...shape("wireframe_avatar"), w: 100, h: 100 }, { x: 1002, y: 502 }, 1));
  const nav = shapeOutline("wireframe_nav_bar", 600, 60);
  assertEquals(nav.details.length, 3, "the menu's three lines");
  assert(nav.textBox.x > 0);
});

Deno.test("wireframe: every outline holds at sizes far from square and sizes that are not", () => {
  assertEquals(WIREFRAME.length, 12);
  for (const name of WIREFRAME) {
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

Deno.test("wireframe: a near name, a prototype word or a newer name is read as a rectangle", () => {
  const strange = [
    "WIREFRAME_button",
    "wireframe_buttons",
    "wireframe_",
    "wireframe_slider",
    `wireframe_button${String.fromCodePoint(0x200b)}`,
    ...PROTOTYPE_WORDS,
  ];
  for (const name of strange) {
    assertEquals(outlineNameOf(shape(name).style), "rectangle", JSON.stringify(name));
  }
  assertEquals(outlineNameOf(shape("wireframe_nav_bar").style), "wireframe_nav_bar");
});
