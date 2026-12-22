/**
 * @module
 * Tests for quick create's marks (#1726, design specification 4.14): dots at
 * `connection-dot-size` with a card edge, the dot under the pointer growing towards
 * `connection-dot-hover-size` and holding a plus once half grown, and the ghost at its alpha with
 * its dashed line in the connector color, and a mind map node's plus circles (#1902), each grown
 * whole in the card's color with a border edge and its plus at every zoom. Hostile: places and
 * growth that are not numbers.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  drawDots,
  drawGhostMark,
  drawPlusCircles,
  type MarkCanvas,
} from "../src/quickCreateMarks.ts";
import { joinOverlayGlyphs } from "../src/overlayGlyphs.ts";

// The app hands the kit's path data in once; a plain square stands in for it here.
joinOverlayGlyphs(() => "M0 0H960V-960H0Z");

/**
 * A stand-in canvas that records every call and property set, in order.
 */
function recording(): { context: MarkCanvas; calls: string[] } {
  // Each method pushes its name and values; each property set pushes its name and value.
  const calls: string[] = [];
  const call = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.join(",")})`);
  const set = (name: string) => (value: unknown) => void calls.push(`${name}=${String(value)}`);
  const context: MarkCanvas = {
    beginPath: call("beginPath"),
    moveTo: call("moveTo"),
    lineTo: call("lineTo"),
    arc: call("arc"),
    fill: call("fill"),
    stroke: call("stroke"),
    fillRect: call("fillRect"),
    quadraticCurveTo: call("quadraticCurveTo"),
    bezierCurveTo: call("bezierCurveTo"),
    closePath: call("closePath"),
    save: call("save"),
    restore: call("restore"),
    translate: call("translate"),
    scale: call("scale"),
    strokeRect: call("strokeRect"),
    setLineDash: (segments: number[]) => void calls.push(`setLineDash(${segments.join(",")})`),
    set fillStyle(value: string) {
      set("fillStyle")(value);
    },
    get fillStyle() {
      return "";
    },
    set strokeStyle(value: string) {
      set("strokeStyle")(value);
    },
    get strokeStyle() {
      return "";
    },
    set lineWidth(value: number) {
      set("lineWidth")(value);
    },
    get lineWidth() {
      return 1;
    },
    set globalAlpha(value: number) {
      set("globalAlpha")(value);
    },
    get globalAlpha() {
      return 1;
    },
  };
  return { context, calls };
}

const LOOK = { fill: "blue", edge: "white", ink: "black", size: 8, hoverSize: 20 };
const CAMERA = { x: 0, y: 0, zoom: 1 };

Deno.test("quick create marks: dots are connection-dot-size circles with a card edge", () => {
  const { context, calls } = recording();
  drawDots(context, [{ x: 10, y: 10 }, { x: 50, y: 10 }], null, CAMERA, LOOK);
  assertEquals(calls.filter((call) => call.startsWith("arc(")), [
    "arc(10,10,4,0,6.283185307179586)",
    "arc(50,10,4,0,6.283185307179586)",
  ]);
  assert(calls.includes("fillStyle=blue") && calls.includes("strokeStyle=white"));
});

Deno.test("quick create marks: the dot under the pointer grows and holds a plus", () => {
  const half = recording();
  drawDots(half.context, [{ x: 10, y: 10 }], { x: 10, y: 10, growth: 0.25 }, CAMERA, LOOK);
  assertEquals(half.calls.filter((call) => call.startsWith("arc(")), [
    "arc(10,10,5.5,0,6.283185307179586)",
  ]);
  assert(!half.calls.includes("fillStyle=black"), "no plus while small");
  const full = recording();
  drawDots(full.context, [{ x: 10, y: 10 }], { x: 10, y: 10, growth: 1 }, CAMERA, LOOK);
  assert(full.calls.includes("arc(10,10,10,0,6.283185307179586)"), "grown to 20 across");
  assert(full.calls.includes("fillStyle=black"), "the plus in selection-foreground");
  // The plus is the icon set's, painted at icon-xs (14 px) on whole pixels, centered on the dot.
  assert(full.calls.includes("translate(3,3)"), "its top left is on a whole pixel");
  assert(full.calls.includes(`scale(${14 / 960},${14 / 960})`), "drawn 14 px across");
});

Deno.test("quick create marks: places and growth that are not numbers draw nothing broken", () => {
  for (const value of NUMERIC_EDGES) {
    const { context, calls } = recording();
    drawDots(context, [{ x: value, y: 0 }], { x: 0, y: value, growth: value }, CAMERA, LOOK);
    assert(calls.every((call) => !call.includes("NaN")), `value ${value}`);
  }
});

Deno.test("quick create marks: the ghost fades on its alpha and dashes its line", () => {
  const { context, calls } = recording();
  drawGhostMark(context, { x: 0, y: 0, w: 10, h: 10 }, [{ x: 0, y: 0 }, { x: 5, y: 5 }], 0.3, {
    fill: "fill",
    edge: "edge",
    line: "connector",
  });
  assertEquals(calls[0], "globalAlpha=0.3");
  assert(calls.includes("strokeStyle=connector") && calls.includes("setLineDash(4,4)"));
  assertEquals(calls.at(-1), "globalAlpha=1");
});

Deno.test("quick create marks: a mind map node's plus circles are grown discs holding a plus", () => {
  const plus = { fill: "card", edge: "border", ink: "muted", size: 20, hoverSize: 20 };
  for (const zoom of [0.25, 1, 4]) {
    const { context, calls } = recording();
    drawPlusCircles(context, [{ x: 0, y: 0 }, { x: 40, y: 0 }], { x: 0, y: 0, zoom }, plus);
    // Two discs of radius 10 on screen whatever the zoom, each with its two arms.
    assertEquals(
      calls.filter((call) => call.startsWith("arc(")).map((call) => call.split(",")[2]),
      [
        "10",
        "10",
      ],
    );
    assertEquals(calls.filter((call) => call === "fillStyle=muted").length, 2);
    assert(calls.includes("fillStyle=card") && calls.includes("strokeStyle=border"));
  }
});

Deno.test("hostile: plus circles at places that are no number draw nothing there", () => {
  const { context, calls } = recording();
  const places = NUMERIC_EDGES.filter((value) => !Number.isFinite(value)).map((x) => ({ x, y: 0 }));
  drawPlusCircles(context, places, CAMERA, LOOK);
  assertEquals(calls.filter((call) => call.startsWith("arc(")), []);
  drawPlusCircles(context, [], CAMERA, LOOK);
});
