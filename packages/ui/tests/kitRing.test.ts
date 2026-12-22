/**
 * @module
 * The focus stories' ring check (stories/kitRing.ts): only the named caption buttons may draw an
 * inside ring, and every other part is refused one.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { hasInsideRing, INSIDE_RING_PARTS, ringDrawn } from "../stories/kitRing.ts";

const OUTER = ["rgb(1, 2, 3) 0px 0px 0px 2px", "rgb(11, 132, 221) 0px 0px 0px 4px"];
const INSIDE = [
  "rgb(238, 237, 235) 0px 0px 0px 2px inset",
  "rgb(11, 132, 221) 0px 0px 0px 4px inset",
];
const RING = "rgb(11, 132, 221)";

Deno.test("the list is the caption button alone, and each entry cites its ADR", () => {
  assertEquals(Object.keys(INSIDE_RING_PARTS), ["CaptionButton"]);
  assertStringIncludes(INSIDE_RING_PARTS["CaptionButton"] ?? "", "ADR-0516");
});

Deno.test("a part not on the list is not allowed an inside ring, and the check fails for it", () => {
  for (
    const name of [
      "GhostButton",
      "Toolbar",
      "captionbutton",
      " CaptionButton",
      "CaptionButton ",
      "__proto__",
      "constructor",
      "",
    ]
  ) {
    assertFalse(hasInsideRing(name), name);
    // A part off the list is held to the outer ring: an inset one reads as not drawn.
    assertFalse(ringDrawn(INSIDE, RING, hasInsideRing(name)), name);
    assert(ringDrawn(OUTER, RING, hasInsideRing(name)), name);
  }
});

Deno.test("the caption button is held to the inside ring and refused the outer one", () => {
  assert(hasInsideRing("CaptionButton"));
  assert(ringDrawn(INSIDE, RING, true));
  assertFalse(ringDrawn(OUTER, RING, true));
});
