/**
 * @module
 * The overlay's glyphs (ADR-0473): painted from the kit's path data the app hands in, on whole
 * pixels, and never a crash when the data is missing or hostile.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { type IconContext } from "../src/iconPicture.ts";
import { glyphPolygons, joinOverlayGlyphs, paintOverlayGlyph } from "../src/overlayGlyphs.ts";

/**
 * A context that records the calls an icon is painted with.
 */
function recording(): { context: IconContext; calls: string[] } {
  const calls: string[] = [];
  const call = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.join(",")})`);
  // Each method records its name and values; each property set records its name and value.
  const context: IconContext = {
    beginPath: call("beginPath"),
    moveTo: call("moveTo"),
    lineTo: call("lineTo"),
    quadraticCurveTo: call("quadraticCurveTo"),
    bezierCurveTo: call("bezierCurveTo"),
    closePath: call("closePath"),
    fill: call("fill"),
    save: call("save"),
    restore: call("restore"),
    translate: call("translate"),
    scale: call("scale"),
    set fillStyle(value: string) {
      calls.push(`fillStyle=${value}`);
    },
    get fillStyle() {
      return "";
    },
    set globalAlpha(value: number) {
      calls.push(`globalAlpha=${value}`);
    },
    get globalAlpha() {
      return 1;
    },
  };
  return { context, calls };
}

const PLACE = { x: 10, y: 10, size: 14, color: "ink" };

Deno.test("overlay glyphs: before the app hands the table in, nothing paints and nothing throws", () => {
  const { context, calls } = recording();
  assertEquals(paintOverlayGlyph(context, "plus", PLACE), false);
  assertEquals(calls, []);
});

Deno.test("overlay glyphs: a glyph paints centered on whole pixels at its size", () => {
  joinOverlayGlyphs(() => "M0 0H960V-960H0Z");
  const { context, calls } = recording();
  assert(paintOverlayGlyph(context, "plus", { ...PLACE, x: 10.4, y: 10.6, size: 13.6 }));
  // 13.6 draws as 14; its top left is the center less 7, on a whole pixel.
  assert(calls.includes("translate(3,4)"), calls.join(" "));
  assert(calls.includes(`scale(${14 / 960},${14 / 960})`));
  assert(calls.includes("fillStyle=ink"));
  const corner = recording();
  assert(paintOverlayGlyph(corner.context, "plus", { ...PLACE, x: 5, y: 6 }, false));
  assert(corner.calls.includes("translate(5,6)"));
});

Deno.test("overlay glyphs: a name the kit lacks, empty or oversized data and bad places paint nothing", () => {
  const { context, calls } = recording();
  for (const data of [null, "", "M".repeat(20_001)]) {
    joinOverlayGlyphs(() => data);
    assertEquals(paintOverlayGlyph(context, "plus", PLACE), false);
  }
  joinOverlayGlyphs(() => "M0 0H960V-960H0Z");
  for (const value of NUMERIC_EDGES) {
    paintOverlayGlyph(context, "plus", { ...PLACE, x: value });
    paintOverlayGlyph(context, "plus", { ...PLACE, size: value });
  }
  assert(calls.every((call) => !call.includes("NaN")));
  assertEquals(calls.filter((call) => call.includes("Infinity")), []);
});

Deno.test("overlay glyphs: hostile names and path text are handed to the lookup as text only", () => {
  const asked: string[] = [];
  joinOverlayGlyphs((name) => {
    asked.push(name);
    return TEXT_EDGES.includes(name) ? "garbage <script> 1e999" : "M0 0Z";
  });
  const { context } = recording();
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) paintOverlayGlyph(context, name, PLACE);
  assertEquals(asked.length, PROTOTYPE_WORDS.length + TEXT_EDGES.length);
});

Deno.test("overlay glyphs: a glyph as polygons lands in its square, curves cut into lines (#2343)", () => {
  joinOverlayGlyphs(() => "M0 0H960V-960H0Z");
  const square = glyphPolygons("play", { x: 10, y: 20, size: 96 });
  assertEquals(square, [[10, 116, 106, 116, 106, 20, 10, 20]]);
  // A curve is cut into eight pieces, its last point exactly the path's.
  joinOverlayGlyphs(() => "M0 0C0-480 480-960 960-960L960 0Z");
  const curved = glyphPolygons("play", { x: 0, y: 0, size: 96 });
  assertEquals(curved?.[0]?.length, (1 + 8 + 1) * 2);
  assertEquals(curved?.[0]?.slice(-4, -2), [96, 0]);
});

Deno.test("overlay glyphs: polygons are null for no table, no name, a bad place or hostile data (#2343)", () => {
  for (const data of [null, "", "M".repeat(20_001), "garbage <script> 1e999", "M0 0Z"]) {
    joinOverlayGlyphs(() => data);
    assertEquals(glyphPolygons("play", { x: 0, y: 0, size: 24 }), null, String(data).slice(0, 8));
  }
  joinOverlayGlyphs(() => "M0 0H960V-960H0Z");
  for (const value of NUMERIC_EDGES) {
    for (const place of [{ x: value, y: 0, size: 24 }, { x: 0, y: 0, size: value }]) {
      const found = glyphPolygons("play", place);
      assert(found === null || found.flat().every(Number.isFinite), String(value));
    }
  }
  assertEquals(glyphPolygons("play", { x: 0, y: 0, size: 0 }), null);
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    glyphPolygons(name, { x: 0, y: 0, size: 8 });
  }
});
