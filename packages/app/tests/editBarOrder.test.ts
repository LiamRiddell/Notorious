/**
 * @module
 * Tests of the one text bar's order (K4, #1740): each text control's place, the run gathered where
 * the first stands with the others kept around it, nothing changed with no edit, and sections that
 * are no text control, or ids shaped like one, left where they are.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { editBarOrder, k4Place } from "../src/blocks/editBarOrder.ts";
import { SECTION_ORDER } from "../src/blocks/shared/sections.ts";

/**
 * A section with `id` at `order`.
 */
const at = (id: string, order: number) => ({ id, order });

Deno.test("edit bar order: each text control's place in K4's order", () => {
  assertEquals(k4Place(at("edit.markdown.style", SECTION_ORDER.textStyle)), 0);
  assertEquals(k4Place(at("style.font.fontFamily", SECTION_ORDER.font)), 1);
  assertEquals(k4Place(at("edit.style.size", SECTION_ORDER.fontSize)), 2);
  assertEquals(k4Place(at("edit.marks", SECTION_ORDER.marks)), 3);
  assertEquals(k4Place(at("edit.textColor", SECTION_ORDER.textColor)), 4);
  assertEquals(k4Place(at("style.textColor.board", SECTION_ORDER.textColor)), 4);
  assertEquals(k4Place(at("edit.highlight", SECTION_ORDER.highlight)), 5);
  assertEquals(k4Place(at("edit.style.align", SECTION_ORDER.align)), 6);
  assertEquals(k4Place(at("edit.lists", SECTION_ORDER.lists)), 7);
  assertEquals(k4Place(at("edit.link", SECTION_ORDER.textLink)), 8);
  // A sticky's author shares Highlight's order and is no text control.
  assertEquals(k4Place(at("sticky.author", SECTION_ORDER.author)), -1);
  assertEquals(k4Place(at("style.fill.board", SECTION_ORDER.fill)), -1);
});

Deno.test("edit bar order: the run gathers where the first stands, the rest kept around it", () => {
  // A shape's bar as sorted: Text color and Highlight sit after Align, Highlight after the fill.
  const sorted = [
    at("type", SECTION_ORDER.shapeType),
    at("font", SECTION_ORDER.font),
    at("align", SECTION_ORDER.align),
    at("edit.textColor", SECTION_ORDER.textColor),
    at("border", SECTION_ORDER.border),
    at("fill", SECTION_ORDER.fill),
    at("edit.highlight", SECTION_ORDER.highlight),
    at("lock", SECTION_ORDER.lock),
  ];
  assertEquals(editBarOrder(sorted, true).map((section) => section.id), [
    "type",
    "font",
    "edit.textColor",
    "edit.highlight",
    "align",
    "border",
    "fill",
    "lock",
  ]);
  // No edit, or nothing to gather, changes nothing.
  assertEquals(editBarOrder(sorted, false), sorted, "no edit, no change");
  assertEquals(editBarOrder([], true), []);
  const none = [at("lock", SECTION_ORDER.lock), at("fill", SECTION_ORDER.fill)];
  assertEquals(editBarOrder(none, true), none);
});

Deno.test("hostile: odd orders and prototype-word ids are no text controls", () => {
  for (const order of [Number.NaN, -1, Number.POSITIVE_INFINITY, 1e9]) {
    assertEquals(k4Place(at("x", order)), -1, String(order));
  }
  for (const word of PROTOTYPE_WORDS) assertEquals(k4Place(at(word, 0)), -1, word);
});
