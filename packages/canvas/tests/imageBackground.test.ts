/**
 * @module
 * The background of an exported picture, filled a band of rows at a time (#3484): the bands
 * cover every row once and never past the picture, a call fills at least one band whatever the
 * budget, a transparent picture fills nothing, and hostile sizes (no rows, one row, a band more
 * than a whole picture, the tallest picture) neither leave a gap nor loop for ever.
 */
import { assertEquals } from "@std/assert";
import {
  BACKGROUND_BAND_ROWS,
  BackgroundBands,
  type BackgroundContext,
} from "../src/imageBackground.ts";

/**
 * A context that records every rectangle filled, with the style it was filled in.
 */
function recording() {
  const rects: { rect: readonly number[]; style: unknown; alpha: number }[] = [];
  const context: BackgroundContext = {
    fillStyle: "",
    globalAlpha: 0.5,
    fillRect(...rect: number[]) {
      rects.push({ rect, style: this.fillStyle, alpha: this.globalAlpha });
    },
  };
  return { context, rects };
}

/**
 * Fills a picture to the end with a budget that is always spent, one band a call; answers the
 * calls it took.
 */
function fillAll(bands: BackgroundBands): number {
  let calls = 0;
  while (!bands.fill(() => true)) {
    calls++;
    if (calls > 100_000) throw new Error("the fill never finished");
  }
  return calls + 1;
}

Deno.test("background bands: every row is filled once, a band at a time, across the whole width", () => {
  // Heights round a band: one row, a band short, exactly a band, a band and a row, several bands.
  for (
    const height of [
      1,
      2,
      BACKGROUND_BAND_ROWS - 1,
      BACKGROUND_BAND_ROWS,
      BACKGROUND_BAND_ROWS + 1,
      1_000,
    ]
  ) {
    const { context, rects } = recording();
    const calls = fillAll(new BackgroundBands(context, "#fafafa", 300, height));
    // Each band starts where the last ended, spans the width and is at most a band tall.
    let next = 0;
    for (const { rect: [x, y, width, rows] } of rects) {
      assertEquals([x, y, width], [0, next, 300], `height ${height}`);
      assertEquals(
        (rows ?? 0) > 0 && (rows ?? 0) <= BACKGROUND_BAND_ROWS,
        true,
        `height ${height}`,
      );
      next += rows ?? 0;
    }
    assertEquals(next, height, `height ${height}`);
    assertEquals(rects.length, Math.ceil(height / BACKGROUND_BAND_ROWS), `height ${height}`);
    assertEquals(calls, rects.length, "one band a call under a spent budget");
  }
});

Deno.test("background bands: the color and an opaque alpha are set once, before the first band", () => {
  const { context, rects } = recording();
  const bands = new BackgroundBands(context, "#123456", 10, 3 * BACKGROUND_BAND_ROWS);
  assertEquals(bands.fill(() => true), false);
  context.globalAlpha = 0.25;
  assertEquals(bands.fill(() => true), false);
  assertEquals(bands.fill(() => true), true);
  assertEquals(rects.map((fill) => fill.style), ["#123456", "#123456", "#123456"]);
  // The alpha was made opaque for the first band; a later change by the painter is not undone.
  assertEquals(rects.map((fill) => fill.alpha), [1, 0.25, 0.25]);
});

Deno.test("background bands: a call fills at least one band, and a roomy budget fills the rest at once", () => {
  const { context, rects } = recording();
  const bands = new BackgroundBands(context, "#fff", 10, 10 * BACKGROUND_BAND_ROWS);
  assertEquals(bands.fill(() => true), false);
  assertEquals(rects.length, 1);
  assertEquals(bands.fill(() => false), true);
  assertEquals(rects.length, 10);
  // Nothing more is filled once it is done, and it stays done.
  assertEquals(bands.fill(() => true), true);
  assertEquals(rects.length, 10);
});

Deno.test("background bands: a transparent picture, and a picture with no rows, fill nothing", () => {
  for (const [color, height] of [[null, 500], ["#fff", 0], [null, 0], ["#fff", -4]] as const) {
    const { context, rects } = recording();
    assertEquals(new BackgroundBands(context, color, 100, height).fill(() => true), true);
    assertEquals(rects.length, 0, `${color} ${height}`);
  }
});

Deno.test("background bands: the tallest picture is filled in bands that sum to its height", () => {
  const { context, rects } = recording();
  const calls = fillAll(new BackgroundBands(context, "#000", 8_192, 8_192));
  assertEquals(calls, 8_192 / BACKGROUND_BAND_ROWS);
  assertEquals(rects.reduce((sum, fill) => sum + (fill.rect[3] ?? 0), 0), 8_192);
});
