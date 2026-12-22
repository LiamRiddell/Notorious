/**
 * @module
 * A fresh rail pins the reference whiteboard's seven tools, each by the id its slot really has on
 * the composed page (#1836): a name in `DEFAULT_PINNED` that no slot answers to is dropped without
 * a word, which left the Text tool off the fresh rail while the unit test of the layout, which
 * offered its own ids, passed.
 */
import "#plugin-words";
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { composePage } from "@notorious/app/page";
import { DEFAULT_PINNED, defaultLayout, railSlots } from "@notorious/app";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

composePage(PAGE_PLUGIN_PACKAGES);

Deno.test("fresh rail: every name it pins is a slot of the composed page, so none is dropped", () => {
  const ids = railSlots().map((slot) => slot.id);
  const missing = DEFAULT_PINNED.filter((id) => !ids.includes(id));
  assertEquals(missing, [], "a pinned name no slot answers to");
});

Deno.test("fresh rail: the composed page's default is Select, Sticky note, Text, Shapes, Pen, Frame and Comment", () => {
  const ids = railSlots().map((slot) => slot.id);
  const layout = defaultLayout(ids);
  assertEquals(layout, [...DEFAULT_PINNED]);
  assertEquals(layout.length, 7);
  // The tools left to the More tools panel are slots too, and not on the fresh rail.
  for (const id of ["note", "table", "mermaid", "more"]) {
    assert(ids.includes(id), `${id} is a slot of the page`);
    assert(!layout.includes(id), `${id} is left to the panel`);
  }
});
