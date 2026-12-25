/**
 * @module
 * Tests of where a context toolbar popup goes (#70): below a bar above the selection and above a
 * bar below it, flipped when its side is too short, left-aligned with its cell and kept 16 pixels
 * inside the safe area at every edge, no taller than its room, slid over the bar when neither side
 * holds the least height it names (#1320), and left where the kit hung it for rectangles that are
 * not measured (`NaN`, infinities, negative sizes); and what closes it: a gesture starting, other
 * blocks selected, the selection removed, never a camera move.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import type { Rect } from "@notorious/canvas";
import { CanvasInsets } from "../src/canvasInsets.ts";
import { ContextToolbarPresenter, type ToolbarHost } from "../src/contextToolbarPresenter.ts";
import { placePopover, POPOVER_GAP, POPOVER_GUTTER } from "../src/toolbarPopover.ts";

/**
 * A canvas 1,200 by 800 with nothing along its edges.
 */
const SAFE: Rect = { x: 0, y: 0, w: 1_200, h: 800 };

/**
 * A bar 400 wide, 48 high, at `y`, its first cell at its left.
 */
function bar(y: number, x = 400): { readonly bar: Rect; readonly cell: Rect } {
  return { bar: { x, y, w: 400, h: 48 }, cell: { x: x + 4, y: y + 4, w: 40, h: 40 } };
}

const POPUP = { width: 280, height: 300 };

Deno.test("popover: below a bar above the selection, at its cell, 8 below", () => {
  const { bar: at, cell } = bar(100);
  const placed = placePopover(cell, at, POPUP, SAFE, "above");
  assertEquals(placed, { x: 404, y: 100 + 48 + POPOVER_GAP, side: "below", maxHeight: 628 });
  // A bar pinned over a tall selection hangs it below too.
  assertEquals(placePopover(cell, at, POPUP, SAFE, "pinned")?.side, "below");
  assertEquals(placePopover(cell, at, POPUP, SAFE, null)?.side, "below");
});

Deno.test("popover: above a bar below the selection, its bottom 8 above the bar", () => {
  const { bar: at, cell } = bar(600);
  const placed = placePopover(cell, at, POPUP, SAFE, "below");
  assert(placed !== null);
  assertEquals([placed.side, placed.y + POPUP.height], ["above", 600 - POPOVER_GAP]);
});

Deno.test("popover: flipped when its side is short and the other has more room", () => {
  // A bar above the selection near the bottom: no room below, plenty above.
  const low = bar(700);
  assertEquals(placePopover(low.cell, low.bar, POPUP, SAFE, "above")?.side, "above");
  // A bar below the selection near the top: no room above, plenty below.
  const high = bar(40);
  assertEquals(placePopover(high.cell, high.bar, POPUP, SAFE, "below")?.side, "below");
  // Short both ways: the side with more room, no taller than it, so it scrolls.
  const squeezed = placePopover(high.cell, { ...high.bar, y: 300 }, { width: 280, height: 900 }, {
    ...SAFE,
    h: 700,
  }, "above");
  assert(squeezed !== null);
  assertEquals(squeezed.side, "below");
  assertEquals(squeezed.maxHeight, 700 - POPOVER_GUTTER - (300 + 48 + POPOVER_GAP));
  assertEquals(squeezed.y, 300 + 48 + POPOVER_GAP);
});

Deno.test("popover: a least height that fits its side changes nothing", () => {
  const { bar: at, cell } = bar(100);
  const plain = placePopover(cell, at, POPUP, SAFE, "above");
  assertEquals(placePopover(cell, at, { ...POPUP, least: 120 }, SAFE, "above"), plain);
  // Held short of its height but not of its least: it stays on its side and scrolls inside.
  const low = bar(500);
  const held = placePopover(low.cell, low.bar, { width: 280, height: 600, least: 200 }, SAFE, null);
  assert(held !== null);
  assertEquals(held.side, "above", "the roomier side");
  assertEquals([held.y, held.maxHeight], [POPOVER_GUTTER, 500 - POPOVER_GAP - POPOVER_GUTTER]);
});

Deno.test("popover: short of its least height both ways, slid over the bar as little as it can", () => {
  // A bar in the middle of a 600 high canvas: 236 below and 228 above, a popover that needs 424.
  const safe: Rect = { ...SAFE, h: 600 };
  const middle = bar(260);
  const size = { width: 196, height: 600, least: 424 };
  const below = placePopover(middle.cell, middle.bar, size, safe, "above");
  assert(below !== null);
  assertEquals(below.side, "below", "the side with more room");
  assertEquals(below.maxHeight, 424, "its least height");
  assertEquals(below.y + below.maxHeight, 600 - POPOVER_GUTTER, "its bottom at the safe area's");
  assert(below.y < middle.bar.y + middle.bar.h + POPOVER_GAP, "moved up over the bar");
  // A bar a little lower has more room above: the popover takes it and slides down over the bar.
  const lower = bar(280);
  const above = placePopover(lower.cell, lower.bar, size, safe, "above");
  assert(above !== null);
  assertEquals([above.side, above.y, above.maxHeight], ["above", POPOVER_GUTTER, 424]);
  assert(above.y + above.maxHeight > lower.bar.y - POPOVER_GAP, "moved down over the bar");
  // A safe area shorter than the least height: the whole of it, and the popover scrolls.
  const tiny = placePopover(middle.cell, middle.bar, size, { ...SAFE, h: 300 }, "above");
  assert(tiny !== null);
  assertEquals([tiny.y, tiny.maxHeight], [POPOVER_GUTTER, 300 - POPOVER_GUTTER * 2]);
});

Deno.test("popover: hostile: a least height that is no number, below 0 or past its height", () => {
  const safe: Rect = { ...SAFE, h: 600 };
  const middle = bar(260);
  const plain = placePopover(middle.cell, middle.bar, { width: 196, height: 600 }, safe, "above");
  for (const least of [Number.NaN, -1, -Infinity, 0]) {
    const placed = placePopover(
      middle.cell,
      middle.bar,
      { width: 196, height: 600, least },
      safe,
      "above",
    );
    assertEquals(placed, plain, `${least} names no least height`);
  }
  // Infinity, or more than its own height: held no shorter than its own height.
  for (const least of [Infinity, 10_000]) {
    const placed = placePopover(
      middle.cell,
      middle.bar,
      { width: 196, height: 500, least },
      safe,
      "above",
    );
    assert(placed !== null);
    assertEquals(placed.maxHeight, 500, `${least}`);
    assert(
      Number.isFinite(placed.y) && placed.y >= POPOVER_GUTTER,
      `${least} inside the safe area`,
    );
  }
  for (const least of NUMERIC_EDGES) {
    const placed = placePopover(
      middle.cell,
      middle.bar,
      { width: 196, height: 600, least },
      safe,
      "above",
    );
    assert(placed !== null && Number.isFinite(placed.y) && Number.isFinite(placed.maxHeight));
    assert(placed.maxHeight >= 0 && placed.maxHeight <= 600 - POPOVER_GUTTER * 2, `${least}`);
  }
});

Deno.test("popover: kept 16 inside the safe area at the left and right edges and the chrome", () => {
  const left = bar(100, -100);
  assertEquals(placePopover(left.cell, left.bar, POPUP, SAFE, "above")?.x, POPOVER_GUTTER);
  const right = bar(100, 1_000);
  assertEquals(
    placePopover(right.cell, right.bar, POPUP, SAFE, "above")?.x,
    1_200 - POPOVER_GUTTER - POPUP.width,
  );
  // A tool rail 64 wide on the left and a title bar 40 high: the safe area starts past them.
  const chrome: Rect = { x: 64, y: 40, w: 1_136, h: 760 };
  const placed = placePopover(left.cell, { ...left.bar, y: 60 }, POPUP, chrome, "below");
  assert(placed !== null);
  assertEquals(placed.x, 64 + POPOVER_GUTTER);
  assertEquals(placed.side, "below", "no room above under the title bar");
  // Wider than the safe area: at its left.
  const wide = placePopover(right.cell, right.bar, { width: 2_000, height: 100 }, SAFE, "above");
  assertEquals(wide?.x, POPOVER_GUTTER);
});

Deno.test("popover: hostile: rectangles that are not measured leave it where the kit hung it", () => {
  const { bar: at, cell } = bar(100);
  for (const edge of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(placePopover({ ...cell, x: edge }, at, POPUP, SAFE, "above"), null, `${edge}`);
    assertEquals(placePopover(cell, { ...at, h: edge }, POPUP, SAFE, "above"), null, `${edge}`);
    assertEquals(placePopover(cell, at, { width: edge, height: 10 }, SAFE, "above"), null);
    assertEquals(placePopover(cell, at, POPUP, { ...SAFE, w: edge }, "above"), null);
  }
  assertEquals(placePopover(cell, at, { width: -1, height: 10 }, SAFE, "above"), null);
  // Every edge number as a coordinate answers a placement or null, never a throw or NaN.
  for (const edge of NUMERIC_EDGES) {
    const placed = placePopover({ ...cell, x: edge }, at, POPUP, SAFE, "above");
    if (placed !== null) assert(Number.isFinite(placed.x) && Number.isFinite(placed.y));
  }
  // An empty safe area still answers a placement, with no room below it to grow into.
  const none = placePopover(cell, at, POPUP, { x: 0, y: 0, w: 0, h: 0 }, "above");
  assert(none !== null && none.maxHeight >= 0 && Number.isFinite(none.maxHeight));
  assertEquals(none.x, POPOVER_GUTTER);
});

/**
 * A presenter on a 1,200 by 800 canvas whose timers never run, its bar shown over a selection.
 */
function shownPresenter(): {
  readonly presenter: ContextToolbarPresenter;
  readonly dismissed: () => number;
} {
  const host: ToolbarHost = {
    viewport: () => ({ width: 1_200, height: 800 }),
    neighbors: () => [],
    origin: () => ({ x: 10, y: 20 }),
    later: () => () => {},
    laidOut: (callback) => (callback(), () => {}),
    now: () => 0,
    reducedMotion: () => true,
  };
  const presenter = new ContextToolbarPresenter(host, new CanvasInsets());
  presenter.resized();
  presenter.attach({ style: { transform: "", visibility: "" }, setAttribute: () => {} });
  presenter.sized(400, 48);
  presenter.selectionChanged(["a"]);
  presenter.selectionFrame({ x: 400, y: 300, w: 200, h: 100 });
  let count = 0;
  presenter.subscribeDismiss(() => count++);
  return { presenter, dismissed: () => count };
}

Deno.test("popover: a gesture, other blocks or none selected close it; the camera does not", () => {
  const { presenter, dismissed } = shownPresenter();
  presenter.selectionChanged(["a"]);
  assertEquals(dismissed(), 0, "the same selection again");
  presenter.camera();
  presenter.gesture("pan");
  presenter.gesture(null);
  assertEquals(dismissed(), 0, "a pan or a zoom moves it with the bar");
  presenter.gesture("move");
  assertEquals(dismissed(), 1, "a drag starting");
  presenter.gesture(null);
  presenter.selectionChanged(["a", "b"]);
  assertEquals(dismissed(), 2, "another block added");
  presenter.selectionChanged([]);
  assertEquals(dismissed(), 3, "the selection removed by someone else");
  presenter.close();
  presenter.selectionChanged(["c"]);
  assertEquals(dismissed(), 3, "nothing heard once the board closed");
});

Deno.test("popover: its frame is the safe area, the bar and its side while the bar shows", () => {
  const { presenter } = shownPresenter();
  const frame = presenter.popupFrame();
  assert(frame !== null);
  assertEquals(frame.safe, SAFE);
  assertEquals(frame.origin, { x: 10, y: 20 });
  assertEquals(frame.side, "above");
  assertEquals([frame.bar.w, frame.bar.h], [400, 48]);
  let placed = 0;
  presenter.subscribePlaced(() => placed++);
  presenter.selectionFrame({ x: 420, y: 300, w: 200, h: 100 });
  assertEquals(placed, 1, "placed again as the selection moves");
  presenter.gesture("marquee");
  assertEquals(presenter.popupFrame(), null, "hidden mid-gesture");
});
