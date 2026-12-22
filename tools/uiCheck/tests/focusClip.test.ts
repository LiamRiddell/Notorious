/**
 * @module
 * Tests of which parent cuts a focus ring in the probe (#3227): an ancestor that hides overflow
 * cuts what is drawn inside it, but not a box positioned absolutely or fixed that takes its
 * containing block from outside it (a dialog's Close button inside the header that scrolls).
 */
import { assert, assertEquals } from "@std/assert";
import { clipperCuts, type ClipView } from "../core/probePage.ts";

class StandInElement {
  position = "static";
  offsetParent: StandInElement | null = null;
  parentElement: StandInElement | null = null;
  children: StandInElement[] = [];
  add(child: StandInElement, position = "static"): StandInElement {
    child.parentElement = this;
    child.position = position;
    this.children.push(child);
    return child;
  }
  contains(other: StandInElement): boolean {
    return other === this || this.children.some((child) => child.contains(other));
  }
}

const view: ClipView<StandInElement> = {
  parent: (box) => box.parentElement,
  position: (box) => box.position,
  placedBy: (box) => box.offsetParent,
  holds: (outer, inner) => outer.contains(inner),
};

Deno.test("a clipper cuts a box that sits in its own flow", () => {
  const clipper = new StandInElement();
  const box = clipper.add(new StandInElement());
  assert(clipperCuts(box, clipper, view));
  // A positioned box whose containing block is the clipper itself is cut with the rest.
  const inside = clipper.add(new StandInElement(), "absolute");
  inside.offsetParent = clipper;
  assert(clipperCuts(inside, clipper, view));
});

Deno.test("a box placed by a block above the clipper is not cut by it (a dialog's Close)", () => {
  const dialog = new StandInElement();
  const header = dialog.add(new StandInElement());
  const close = header.add(new StandInElement(), "absolute");
  close.offsetParent = dialog;
  assertEquals(clipperCuts(close, header, view), false);
  // The same box one level deeper still escapes, and a fixed box has the viewport.
  const icon = close.add(new StandInElement());
  assertEquals(clipperCuts(icon, header, view), false);
  const popup = header.add(new StandInElement(), "fixed");
  assertEquals(clipperCuts(popup, header, view), false);
});

Deno.test("a box that sits between the clipper and its positioned parent is still cut", () => {
  const dialog = new StandInElement();
  const header = dialog.add(new StandInElement(), "relative");
  const row = header.add(new StandInElement());
  const note = row.add(new StandInElement(), "absolute");
  note.offsetParent = header;
  assert(clipperCuts(note, header, view));
  // A hostile tree with no parent chain to the clipper is cut, never a crash.
  assert(clipperCuts(new StandInElement(), header, view));
});
