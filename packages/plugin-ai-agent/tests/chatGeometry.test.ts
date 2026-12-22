/**
 * @module
 * Where each shape sits (agent chat step 4, section 4 and the acceptance criteria of 5.2 and 5.5):
 * the bar is centered in the canvas lane within a pixel at every combination of open side panels,
 * the panel's foot is `space-2` below the bar's, so the composer, which sits `space-2` inside the
 * panel, is at the same place in both, the panel's height does not depend on anything but the canvas,
 * and the column and full screen fill what the window leaves. Plain numbers, no board.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { SIZE, SPACING } from "@notorious/ui";
import {
  BAR_HEIGHT,
  BAR_LEAST_ROOM,
  barLane,
  barRect,
  chatMiddle,
  chatRect,
  dockedRect,
  dockedWidthIn,
  fullScreenRect,
  panelHeight,
  panelRect,
  type ScreenFrameShape,
  stripWidth,
} from "../src/chatGeometry.ts";

const CANVAS = { x: 0, y: 40, w: 1280, h: 680 };

/**
 * A frame for the canvas with `left` and `right` pixels of side panels or rail in the lane.
 */
function frame(left: number, right: number, canvas = CANVAS): ScreenFrameShape {
  return { board: "b1", canvas, lane: { left, right, top: 0 } };
}

Deno.test("the bar's height is a control, its padding and its border", () => {
  assertEquals(BAR_HEIGHT, SIZE["control-sm"] + 2 * SPACING["space-2"] + 2);
});

Deno.test("the bar is ask-bar-width wide and centered on the canvas when the lane leaves room", () => {
  const bar = barRect(frame(0, 0));
  assertEquals(bar.w, SIZE["ask-bar-width"]);
  assertEquals(bar.x + bar.w / 2, CANVAS.x + CANVAS.w / 2);
});

Deno.test("the bar's foot is chrome-inset above the canvas's foot", () => {
  const bar = barRect(frame(0, 0));
  assertEquals(bar.y + bar.h, CANVAS.y + CANVAS.h - SPACING["chrome-inset"]);
});

Deno.test("the bar is centered in the lane within one pixel at every combination of panels at the sides", () => {
  // Side panels and the rail: none, the rail's width, the comments panel, the inspector, the widest.
  const sides = [0, 56, 360, 400, 560];
  for (const left of sides) {
    for (const right of sides) {
      const bar = barRect(frame(left, right));
      const lane = { start: left, end: CANVAS.w - right };
      const centered = (lane.start + lane.end) / 2;
      const barMiddle = bar.x + bar.w / 2;
      const fitsOnTheCanvasMiddle = CANVAS.w / 2 - SIZE["ask-bar-width"] / 2 >= lane.start &&
        CANVAS.w / 2 + SIZE["ask-bar-width"] / 2 <= lane.end;
      const expected = fitsOnTheCanvasMiddle ? CANVAS.w / 2 : centered;
      assert(
        Math.abs(barMiddle - expected) <= 1,
        `left ${left} right ${right}: ${barMiddle} vs ${expected}`,
      );
      assert(
        bar.x >= lane.start - 1 || bar.w === 0,
        `left ${left} right ${right}: clear of the left panel`,
      );
      assert(
        bar.x + bar.w <= lane.end + 1 || bar.w === 0,
        `left ${left} right ${right}: clear of the right`,
      );
    }
  }
});

Deno.test("the bar never takes more than the lane leaves less two space-2, and never goes negative", () => {
  const tight = barRect(frame(500, 500, { x: 0, y: 40, w: 1100, h: 600 }));
  assertEquals(tight.w, 100 - 2 * SPACING["space-2"]);
  const gone = barRect(frame(700, 700, { x: 0, y: 40, w: 1100, h: 600 }));
  assertFalse(gone.w < 0);
});

Deno.test("the bar and the panel share one middle", () => {
  for (const [left, right] of [[0, 0], [360, 0], [0, 400], [56, 360]]) {
    const bar = barRect(frame(left ?? 0, right ?? 0));
    const panel = panelRect(frame(left ?? 0, right ?? 0), false);
    assert(Math.abs(bar.x + bar.w / 2 - (panel.x + panel.w / 2)) <= 1, `${left},${right}`);
  }
});

Deno.test("the composer does not move as the bar grows: space-2 inside the panel is exactly the bar", () => {
  const bar = barRect(frame(0, 0));
  const panel = panelRect(frame(0, 0), false);
  assertEquals(panel.w, SIZE["chat-panel-width"]);
  assertEquals(panel.x + SPACING["space-2"], bar.x);
  assertEquals(panel.w - 2 * SPACING["space-2"], bar.w);
  assertEquals(panel.y + panel.h - SPACING["space-2"], bar.y + bar.h);
});

Deno.test("the panel's height is chat-panel-max-height, or the canvas less space-16 when that is smaller", () => {
  assertEquals(panelHeight(2000), SIZE["chat-panel-max-height"]);
  assertEquals(panelHeight(500), 500 - SPACING["space-16"]);
  assertEquals(panelHeight(10), BAR_HEIGHT, "never smaller than the bar it grew from");
  assertEquals(panelRect(frame(0, 0), false).h, SIZE["chat-panel-max-height"]);
});

Deno.test("the panel's height depends on the canvas alone, not on the panels at its sides", () => {
  assertEquals(panelRect(frame(0, 0), false).h, panelRect(frame(360, 400), false).h);
});

Deno.test("below bp-narrow the panel takes the canvas width less 2 x space-4", () => {
  const small = { x: 0, y: 40, w: 600, h: 500 };
  const panel = panelRect(frame(0, 0, small), true);
  assertEquals(panel.w, 600 - 2 * SPACING["space-4"]);
  assertEquals(panel.x, SPACING["space-4"]);
});

Deno.test("the docked column fills the window's end from its top to its foot, at the start in a mirrored language", () => {
  const window = { width: 1280, height: 800, titleBar: SIZE["topbar-height"] };
  assertEquals(dockedRect(window, 400, false), { x: 880, y: 0, w: 400, h: 800 });
  assertEquals(dockedRect(window, 400, true), { x: 0, y: 0, w: 400, h: 800 });
  assertEquals(dockedRect({ ...window, height: -5 }, 400, false).h, 0, "no height below nothing");
  assertEquals(
    dockedRect({ ...window, titleBar: 999 }, 400, false).y,
    0,
    "the title bar does not move it",
  );
  assertEquals(dockedRect(window, 5000, false).w, 1280, "never wider than the window");
  assertEquals(dockedRect(window, -5, false).w, 0);
});

Deno.test("full screen is everything under the title bar", () => {
  const window = { width: 1280, height: 800, titleBar: 40 };
  assertEquals(fullScreenRect(window), { x: 0, y: 40, w: 1280, h: 760 });
  assertEquals(fullScreenRect({ ...window, height: 10 }).h, 0);
});

Deno.test("a shape that needs a canvas has no rectangle without one, and closed has none anywhere", () => {
  const input = {
    frame: null,
    window: { width: 1280, height: 800, titleBar: 40 },
    docked: 400,
    narrow: false,
    rtl: false,
  };
  assertEquals(chatRect("bar", input), null);
  assertEquals(chatRect("floating", input), null);
  assertEquals(chatRect("closed", input), null);
  assert(chatRect("docked", input) !== null);
  assert(chatRect("fullScreen", input) !== null);
});

Deno.test("the strip asks for the column's width while docked and nothing otherwise", () => {
  assertEquals(stripWidth("docked", 400), 400);
  for (const shape of ["closed", "bar", "floating", "fullScreen"] as const) {
    assertEquals(stripWidth(shape, 400), 0, shape);
  }
});

Deno.test("the middle of an unmeasured canvas is its own middle", () => {
  const middle = chatMiddle(frame(0, 0, { x: 100, y: 0, w: 800, h: 600 }), 520);
  assertEquals(middle.middle, 500);
});

Deno.test("the docked column is never drawn wider than the room the window grants the strip", () => {
  // A window 774 wide leaves 294 after the screen's least width (480): the column fits it.
  assertEquals(dockedWidthIn(400, 294), 294);
  const window = { width: 774, height: 600, titleBar: 40 };
  const rect = dockedRect(window, dockedWidthIn(400, 294), false);
  assertEquals(rect.x, 774 - 294);
});

Deno.test("the docked column keeps the chosen width when the room allows it", () => {
  assertEquals(dockedWidthIn(400, 560), 400);
  assertEquals(dockedWidthIn(560, 560), 560);
});

Deno.test("the docked column draws nothing for no room or a bad number", () => {
  assertEquals(dockedWidthIn(400, 0), 0);
  assertEquals(dockedWidthIn(400, -50), 0);
  assertEquals(dockedWidthIn(400, Number.NaN), 0);
  assertEquals(dockedWidthIn(Number.POSITIVE_INFINITY, 300), 0);
  assertEquals(dockedWidthIn(-1, 300), 0);
});

/**
 * A frame on a canvas `w` wide with the rail at the start (66 in the lane) and the zoom card
 * reaching 246 in from the end.
 */
function withZoom(w: number, footEnd: number | undefined): ScreenFrameShape {
  return {
    board: "b1",
    canvas: { x: 280, y: 40, w, h: 492 },
    lane: { left: 68, right: 12, top: 0 },
    ...(footEnd === undefined ? {} : { footEnd }),
  };
}

Deno.test("the bar keeps left of the zoom card on a narrow canvas, a space-2 clear of it", () => {
  const frame = withZoom(672, 246);
  const bar = barRect(frame);
  const cardStart = frame.canvas.x + frame.canvas.w - 246;
  assertEquals(bar.x + bar.w, cardStart - SPACING["space-2"]);
  assert(bar.w >= BAR_LEAST_ROOM - 2 * SPACING["space-2"]);
  assert(bar.x >= frame.canvas.x + frame.lane.left);
});

Deno.test("the bar never reaches the card at any width where the room allows, and moves only when it would", () => {
  for (let w = 400; w <= 1900; w += 1) {
    const frame = withZoom(w, 246);
    const bar = barRect(frame);
    const plain = barRect(withZoom(w, undefined));
    const cardStart = frame.canvas.x + w - 246;
    if (plain.x + plain.w <= cardStart) {
      assertEquals(bar, plain, `nothing touches at ${w}`);
    } else if (w - frame.lane.left - 246 >= BAR_LEAST_ROOM) {
      assertEquals(bar.x + bar.w <= cardStart - SPACING["space-2"], true, `clear at ${w}`);
    }
  }
});

Deno.test("the bar yields at the widest canvas where it would touch the card, and not beyond", () => {
  let widest = 0;
  for (let w = 1900; w >= 600 && widest === 0; w -= 1) {
    const plain = barRect(withZoom(w, undefined));
    if (plain.x + plain.w > withZoom(w, 246).canvas.x + w - 246) widest = w;
  }
  assert(widest > 600);
  assertEquals(barRect(withZoom(widest + 1, 246)), barRect(withZoom(widest + 1, undefined)));
  const frame = withZoom(widest, 246);
  const bar = barRect(frame);
  assertEquals(bar.x + bar.w, frame.canvas.x + widest - 246 - SPACING["space-2"]);
  assertEquals(bar.w, barRect(withZoom(widest + 1, 246)).w);
});

Deno.test("the bar keeps its lane where narrowing it would leave under BAR_LEAST_ROOM", () => {
  const frame = withZoom(400, 246);
  assertEquals(barRect(frame), barRect(withZoom(400, undefined)));
});

Deno.test("a zoom reach that is not a number or is negative changes nothing", () => {
  const plain = barRect(withZoom(672, undefined));
  for (const reach of [Number.NaN, Number.POSITIVE_INFINITY, -50, 0]) {
    assertEquals(barRect(withZoom(672, reach)), plain, String(reach));
  }
});

Deno.test("the bar's lane is the frame's own with no card, and wider only at its end", () => {
  const frame = withZoom(672, 246);
  assertEquals(barLane(withZoom(672, undefined)), frame.lane);
  const lane = barLane(frame);
  assertEquals(lane.top, frame.lane.top);
  assertEquals(lane.left, frame.lane.left);
  assertEquals(lane.right, 246);
});

Deno.test("the panel keeps clear of the card once it would reach it, and is unchanged otherwise", () => {
  for (const w of [700, 800, 992, 1100, 1264, 1640, 1900]) {
    const frame = withZoom(w, 246);
    const panel = panelRect(frame, false);
    const plain = panelRect(withZoom(w, undefined), false);
    const cardStart = frame.canvas.x + w - 246;
    if (plain.x + plain.w <= cardStart) assertEquals(panel, plain, String(w));
    else assert(panel.x + panel.w <= cardStart - SPACING["space-1"], String(w));
  }
});
