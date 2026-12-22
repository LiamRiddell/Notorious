/**
 * @module
 * The one text formatting bar (block kit K4, #1740): while text is edited, the note, the text
 * block, the sticky and the shape show their text controls as one run in one order (Text style,
 * Font, Size, marks, Text color, Highlight, Align, lists, Link), each hiding what it does not
 * store and none reordering; with no edit the bar keeps its slot order.
 */
import "#plugin-words";
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { composeToolbar, k4Place, shownSections, viewsInOrder } from "@notorious/app";
import { composePage } from "@notorious/app/page";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

composePage(PAGE_PLUGIN_PACKAGES);

/**
 * One block of `kind` holding a word.
 */
function blockOf(kind: string): SceneBlock {
  return {
    id: `one-${kind}`,
    kind,
    x: 0,
    y: 0,
    w: 240,
    h: 200,
    title: "",
    text: "hello",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
}

/**
 * The bar's sections for one block of `kind`, edited or not.
 */
function bar(kind: string, editing: boolean) {
  const view = viewsInOrder().find((each) => each.kind === kind);
  assert(view !== undefined, kind);
  return composeToolbar(
    [{ kind, sections: shownSections(view.toolbar), blocks: [blockOf(kind)] }],
    { editing, covers: true, lockedBy: () => undefined },
  );
}

Deno.test("one text bar: every kind with text edits in K4's order, its text controls one run", () => {
  for (const kind of ["note", "textBlock", "sticky", "shape"]) {
    const places = bar(kind, true).map((section) => k4Place(section));
    const run = places.filter((place) => place >= 0);
    assert(run.length >= 4, `${kind} edits its text from the bar`);
    // In order, and together: no other section between two text controls.
    assertEquals(run, [...run].sort((one, other) => one - other), kind);
    const first = places.findIndex((place) => place >= 0);
    assertEquals(places.slice(first, first + run.length), run, `${kind}'s run is unbroken`);
  }
});

Deno.test("one text bar: with no edit the bar keeps its own order", () => {
  for (const kind of ["note", "textBlock", "sticky", "shape"]) {
    const sections = bar(kind, false);
    const orders = sections.map((section) => section.order);
    assertEquals(orders, [...orders].sort((one, other) => one - other), kind);
  }
});
