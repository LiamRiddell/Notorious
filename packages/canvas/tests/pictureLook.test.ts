/**
 * @module
 * How a picture looks (#236): a transparent picture paints no background behind its blocks, any
 * other paints the board's color first; and a tile of a large page is painted with no room round
 * it, exactly the part asked for.
 */
import { assertEquals } from "@std/assert";
import { BACKGROUND_BAND_ROWS } from "../src/imageBackground.ts";
import { FALLBACK_THEME, imageSize, type ImageSource, SelectionPainter } from "../module.ts";

/**
 * A context recording the calls made on it by name.
 */
function recording() {
  // Every call is a name in the list; the fields hold what the painter sets.
  const calls: string[] = [];
  // The rectangles `fillRect` was given, as x, y, width and height.
  const rects: (readonly number[])[] = [];
  const record = (name: string) => () => void calls.push(name);
  const context = {
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt" as const,
    lineJoin: "miter" as const,
    font: "",
    textAlign: "left" as const,
    textBaseline: "top" as const,
    beginPath: record("beginPath"),
    closePath: record("closePath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    quadraticCurveTo: record("quadraticCurveTo"),
    bezierCurveTo: record("bezierCurveTo"),
    rect: record("rect"),
    roundRect: record("roundRect"),
    arc: record("arc"),
    ellipse: record("ellipse"),
    fill: record("fill"),
    stroke: record("stroke"),
    fillRect: (...rect: number[]) => {
      calls.push("fillRect");
      rects.push(rect);
    },
    fillText: record("fillText"),
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: record("save"),
    restore: record("restore"),
    translate: record("translate"),
    rotate: record("rotate"),
    scale: record("scale"),
    clip: record("clip"),
  };
  return { calls, context, rects };
}

Deno.test("picture look: a transparent picture paints nothing behind its blocks", () => {
  const size = imageSize({ x: 0, y: 0, w: 100, h: 100 }, 2);
  // The background is filled a band of rows at a time (#3484), so an opaque picture takes one fill
  // for each band and a transparent one takes none.
  const bands = Math.ceil(size.height / BACKGROUND_BAND_ROWS);
  assertEquals(bands > 1, true, "the picture is tall enough to need several bands");
  for (const [transparent, fills] of [[false, bands], [true, 0], [undefined, bands]] as const) {
    const { calls, context, rects } = recording();
    const source: ImageSource = {
      blocks: [],
      paths: [],
      theme: FALLBACK_THEME,
      ...(transparent === undefined ? {} : { transparent }),
    };
    new SelectionPainter(context, source, size).paint(1_000);
    assertEquals(calls.filter((call) => call === "fillRect").length, fills, String(transparent));
    // The bands cover every row once, from the top to the last, across the picture's width.
    let next = 0;
    for (const [x, y, width, rows] of rects) {
      assertEquals([x, y, width], [0, next, size.width], String(transparent));
      next += rows ?? 0;
    }
    assertEquals(next, fills === 0 ? 0 : size.height, String(transparent));
  }
});

Deno.test("picture look: a tile is painted exactly, with no room round it", () => {
  const tile = imageSize({ x: 100, y: 200, w: 4_096, h: 1_000 }, 2, 0);
  assertEquals(tile.area, { x: 100, y: 200, w: 4_096, h: 1_000 });
  assertEquals([tile.width, tile.height, tile.scaledDown], [8_192, 2_000, false]);
  const padded = imageSize({ x: 100, y: 200, w: 10, h: 10 }, 2);
  assertEquals(padded.area.x, 84);
});
