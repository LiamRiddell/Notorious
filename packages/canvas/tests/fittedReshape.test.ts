/**
 * @module
 * Tests of `fittedReshape` (#3281, ADR-0087), the one measurement the double click on a handle and
 * Fit height to content store: the card's measured height, the kind's smallest height as a floor,
 * the board's largest side as a ceiling, and nothing for a block it cannot fit.
 */
import { assertEquals } from "@std/assert";
import type { BlockRules } from "../src/blocks/rules.ts";
import { LARGEST as MAX_SIZE } from "../src/sizeReadout.ts";
import { fittedReshape } from "../src/doubleClickInput.ts";
import type { InputHost } from "../src/inputHost.ts";

/**
 * The smallest height of a note.
 */
const SMALLEST = 40;

/**
 * A host over one block named `n`: its rules, its box and the height its card measured.
 */
function host(
  resize: BlockRules["resize"],
  content: number | undefined,
  box = { x: 10.4, y: 20.6, w: 300.2, h: 400 },
): Pick<InputHost, "rect" | "rules" | "contentHeight"> {
  // Every rule a gesture reads, with the two this test varies: how the height resizes and its floor.
  const rules: BlockRules = {
    layer: 1,
    marquee: "touch",
    minimumSize: { w: 120, h: SMALLEST },
    resize,
    joinsFrames: true,
    canContain: false,
    clickEdits: false,
    grip: null,
    addDrag: null,
    dots: "hover",
    hoverOutline: true,
    cornersOnly: true,
    addCursor: "crosshair",
    rotatable: false,
    gathers: false,
    selectionOffset: "inset",
    selectionRadius: 0,
  };
  return {
    rect: (id) => id === "n" ? box : undefined,
    rules: (id) => id === "n" ? rules : undefined,
    contentHeight: () => content,
  };
}

Deno.test("fitted reshape: the content's height, the box's top, left and width kept", () => {
  assertEquals(fittedReshape(host("grows-with-content", 123.4), "n"), {
    id: "n",
    x: 10,
    y: 21,
    w: 300,
    h: 123,
  });
});

Deno.test("fitted reshape: an empty note is fitted to its smallest height", () => {
  assertEquals(fittedReshape(host("grows-with-content", 1), "n")?.h, SMALLEST);
});

Deno.test("fitted reshape: ten thousand lines are stored at the content's height, never past the largest side", () => {
  assertEquals(fittedReshape(host("grows-with-content", 10_000 * 20), "n")?.h, 200_000);
  assertEquals(fittedReshape(host("grows-with-content", 10_000_000), "n")?.h, MAX_SIZE);
  assertEquals(fittedReshape(host("grows-with-content", Infinity), "n")?.h, MAX_SIZE);
});

Deno.test("fitted reshape: nothing for a kind with its own height, an unmeasured card or bad numbers", () => {
  assertEquals(fittedReshape(host("none", 200), "n"), undefined);
  assertEquals(fittedReshape(host("grows-with-content", undefined), "n"), undefined);
  for (const content of [0, -5, NaN, -Infinity]) {
    assertEquals(fittedReshape(host("grows-with-content", content), "n"), undefined, `${content}`);
  }
  assertEquals(
    fittedReshape(host("grows-with-content", 200, { x: NaN, y: 0, w: 10, h: 10 }), "n"),
    undefined,
  );
});

Deno.test("fitted reshape: ids that are no block, prototype names included, fit nothing", () => {
  const source = host("grows-with-content", 200);
  for (const id of ["", "missing", "__proto__", "constructor", "toString", "n ", "N"]) {
    assertEquals(fittedReshape(source, id), undefined, id);
  }
});
