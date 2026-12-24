/**
 * @module
 * The minimap (#141): the layout keeps the board's shape with one scale, centered with 5%
 * padding, and holds the view however far it is from the blocks; blocks that cannot be drawn are
 * left out; frames go under cards; every block is at least a device pixel; and the painter draws
 * a frame as the picture in place and the view's ring, the picture of a large board a slice at a
 * time, never showing a half-drawn one.
 */
import "#sticky-drawing";
import "./frameStandInJoined.ts";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  boardToMap,
  drawableBlock,
  drawItems,
  drawPeerViews,
  mapToBoard,
  MIN_VIEW_SIZE,
  MINIMAP_REACH,
  type MinimapBlock,
  minimapItems,
  minimapLayout,
  minimapLook,
  MinimapPainter,
  type MinimapPeerView,
  PEER_VIEW_LINE,
  peerViewAt,
  pictureArea,
  rectOnMap,
  shownLayout,
  SLICE_BLOCKS,
  SLICED_BLOCKS,
  unionRect,
  VIEW_LINE_OPACITY,
  VIEW_RING,
} from "../src/minimap.ts";
import { BLOCK_DRAWINGS } from "../src/blocks/registry.ts";
import { cssColor } from "../src/overlay/overlayShapes.ts";
import { readSceneTheme } from "../src/sceneTheme.ts";

const THEME = readSceneTheme(() => "");
const MAP = { width: 200, height: 100 };

/**
 * A block of `kind` at a rectangle, with no style.
 */
function block(x: number, y: number, w: number, h: number, kind = "note"): MinimapBlock {
  return { kind, x, y, w, h, style: {} };
}

/**
 * One call made on the 2D context, or one property set.
 */
interface Call {
  readonly name: string;
  readonly values: readonly unknown[];
}

/**
 * A 2D context recording every call and property write.
 */
function recordingContext(calls: Call[]): object {
  const state = new Map<string, unknown>();
  return new Proxy({}, {
    get(_target, property) {
      if (typeof property !== "string") return undefined;
      if (state.has(property)) return state.get(property);
      return (...values: unknown[]) => calls.push({ name: property, values });
    },
    set(_target, property, value) {
      state.set(String(property), value);
      calls.push({ name: `set ${String(property)}`, values: [value] });
      return true;
    },
  });
}

/**
 * A canvas with the parts the painter touches, its context recording into `calls`.
 */
class FakeCanvas {
  width = 300;
  height = 150;
  readonly calls: Call[] = [];
  readonly #context = recordingContext(this.calls);
  constructor(readonly id: number) {}
  getContext(kind: string): object | null {
    return kind === "2d" ? this.#context : null;
  }
}

/**
 * Runs `run` with a fake `document` making FakeCanvases, and puts the real one back.
 */
function withCanvases(run: (made: FakeCanvas[]) => void): void {
  const hadDocument = Object.hasOwn(globalThis, "document");
  const previous: unknown = Reflect.get(globalThis, "document");
  const made: FakeCanvas[] = [];
  Reflect.set(globalThis, "document", {
    createElement(tag: string) {
      if (tag !== "canvas") throw new Error(`unexpected element ${tag}`);
      const canvas = new FakeCanvas(made.length);
      made.push(canvas);
      return canvas;
    },
  });
  try {
    run(made);
  } finally {
    if (hadDocument) Reflect.set(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
}

Deno.test("minimap layout: one scale, centered, 5% padding, the board's shape kept", () => {
  // A board twice as wide as tall in a map twice as wide as tall fills it but for the padding.
  const layout = minimapLayout({ x: 0, y: 0, w: 1000, h: 500 }, MAP);
  assertAlmostEquals(layout.scale, 0.18);
  const corner = boardToMap(layout, { x: 0, y: 0 });
  assertAlmostEquals(corner.x, 10);
  assertAlmostEquals(corner.y, 5);
  // A tall board is letterboxed: the same scale both ways, centered across.
  const tall = minimapLayout({ x: 0, y: 0, w: 100, h: 1000 }, MAP);
  assertAlmostEquals(tall.scale, 0.09);
  const top = boardToMap(tall, { x: 0, y: 0 });
  assertAlmostEquals(top.x, 100 - 4.5);
  assertAlmostEquals(top.y, 5);
  // Map and board points go both ways.
  const back = mapToBoard(tall, boardToMap(tall, { x: 37, y: 512 }));
  assertAlmostEquals(back.x, 37);
  assertAlmostEquals(back.y, 512);
});

Deno.test("minimap layout: a point, nothing, or a map of no size never gives NaN", () => {
  const point = minimapLayout({ x: 5, y: 5, w: 0, h: 0 }, MAP);
  assert(Number.isFinite(point.scale) && point.scale > 0);
  assertEquals(boardToMap(point, { x: 5, y: 5 }), { x: 100, y: 50 });
  for (const value of NUMERIC_EDGES) {
    const layout = minimapLayout({ x: value, y: 0, w: value, h: 10 }, {
      width: value,
      height: value,
    });
    assert(Number.isFinite(layout.scale) && layout.scale > 0, String(value));
    assert(Number.isFinite(layout.offset.x) && Number.isFinite(layout.origin.x), String(value));
  }
  assertEquals(minimapLayout(null, MAP).scale, 1);
});

Deno.test("minimap layout: the view stays on the map however far it is from the blocks", () => {
  const extent = { x: 0, y: 0, w: 100, h: 100 };
  const view = { x: 50_000, y: -20_000, w: 1000, h: 500 };
  const layout = shownLayout(extent, view, MAP);
  const ring = rectOnMap(layout, view, MIN_VIEW_SIZE);
  assert(ring.x >= 0 && ring.y >= 0, JSON.stringify(ring));
  assert(ring.x + ring.w <= MAP.width && ring.y + ring.h <= MAP.height, JSON.stringify(ring));
  // An empty board shows only the view, centered.
  const alone = shownLayout(null, view, MAP);
  const middle = boardToMap(alone, { x: view.x + view.w / 2, y: view.y + view.h / 2 });
  assertAlmostEquals(middle.x, 100);
  assertAlmostEquals(middle.y, 50);
  assertEquals(unionRect(null, null), null);
  assertEquals(unionRect(extent, null), extent);
});

Deno.test("minimap layout: the view's ring is never smaller than 4 by 4", () => {
  const layout = minimapLayout({ x: 0, y: 0, w: 1_000_000, h: 500_000 }, MAP);
  const ring = rectOnMap(layout, { x: 100, y: 100, w: 10, h: 10 }, MIN_VIEW_SIZE);
  assertEquals(ring.w, MIN_VIEW_SIZE);
  assertEquals(ring.h, MIN_VIEW_SIZE);
});

Deno.test("minimap items: NaN, infinite, empty, negative and far-flung blocks are left out", () => {
  const bad = [
    block(Number.NaN, 0, 10, 10),
    block(0, Number.POSITIVE_INFINITY, 10, 10),
    block(0, 0, 0, 10),
    block(0, 0, 10, -5),
    block(0, 0, Number.NaN, 10),
    block(MINIMAP_REACH * 10, 0, 10, 10),
    block(0, 0, 1e300, 10),
  ];
  for (const item of bad) assert(!drawableBlock(item), JSON.stringify(item));
  const { items, extent } = minimapItems([...bad, block(10, 20, 30, 40)], THEME);
  assertEquals(items.length, 1);
  assertEquals(extent, { x: 10, y: 20, w: 30, h: 40 });
  assertEquals(minimapItems([], THEME), { items: [], extent: null });
  assertEquals(minimapItems(bad, THEME).extent, null);
});

Deno.test("minimap items: frames first as outlines, cards in their fill or their kind's", () => {
  const blocks: MinimapBlock[] = [
    block(0, 0, 50, 50, "sticky"),
    block(-100, -100, 400, 400, "frame"),
    { ...block(60, 0, 50, 50, "note"), style: { fill: "#123456" } },
    block(0, 60, 50, 50, "note"),
    block(0, 120, 50, 50, "__proto__"),
  ];
  const { items } = minimapItems(blocks, THEME);
  assertEquals(items.map((item) => item.frame), [true, false, false, false, false]);
  assertEquals(items[0]?.color, THEME.frameBorder);
  // A sticky shows on its paper, light yellow's by default (ADR-0442).
  assertEquals(items[1]?.color, 0xfff79e);
  assertEquals(items[2]?.color, 0x123456);
  assertEquals(items[3]?.color, THEME.border);
  // A shape is drawn in its own color, never the card white: the shapes plugin's drawing test.
  assertEquals(items[4]?.color, THEME.border, "a kind this build does not know");
  // A fill that is not a color reads as the kind's own.
  for (const fill of ["", "nope", "__proto__", "<script>", "#12345g"]) {
    assertEquals(
      minimapLook({ ...block(0, 0, 1, 1, "sticky"), style: { fill } }, THEME).color,
      0xfff79e,
    );
  }
});

Deno.test("minimap drawing: a far outlier still leaves every block at least a device pixel", () => {
  const { items, extent } = minimapItems([
    block(0, 0, 10, 10),
    block(5_000_000, 5_000_000, 10, 10),
  ], THEME);
  const layout = minimapLayout(extent, MAP);
  withCanvases(() => {
    const canvas = document.createElement("canvas");
    const real = canvas.getContext("2d");
    if (real === null) throw new Error("no context");
    drawItems(real, items, layout, 2);
    const rects = canvas instanceof FakeCanvas
      ? canvas.calls.filter((call) => call.name === "fillRect")
      : [];
    assertEquals(rects.length, 2);
    for (const rect of rects) {
      const [, , w, h] = rect.values;
      assert(typeof w === "number" && w >= 1, `width ${String(w)}`);
      assert(typeof h === "number" && h >= 1, `height ${String(h)}`);
    }
  });
});

Deno.test("minimap painter: a frame draws the picture in place and the view's line, nothing more", () => {
  withCanvases((made) => {
    const canvas = document.createElement("canvas");
    const painter = new MinimapPainter(canvas, THEME, MAP, 2);
    assertEquals([made[0]?.width, made[0]?.height], [400, 200], "sized at the pixel ratio");
    painter.setBlocks(minimapItems([block(0, 0, 100, 100), block(200, 0, 100, 100)], THEME));
    assert(painter.paint(), "a small board's picture is drawn whole");
    const shown = made[0];
    if (shown === undefined) throw new Error("no canvas");
    shown.calls.length = 0;
    const ms = painter.frame({ x: 0, y: 0, w: 150, h: 75 });
    assert(Number.isFinite(ms) && ms >= 0);
    const names = shown.calls.map((call) => call.name);
    assertEquals(names.filter((name) => name === "drawImage").length, 1, "the picture once");
    // The view is a line with no fill of its own (V64): no tint over the blocks.
    assertEquals(names.filter((name) => name === "fillRect").length, 0, "no fill");
    assertEquals(names.filter((name) => name === "strokeRect").length, 1, "the line");
    // Another camera frame draws the same few calls, whatever the board holds.
    shown.calls.length = 0;
    painter.frame({ x: 50, y: 0, w: 150, h: 75 });
    assertEquals(shown.calls.filter((call) => call.name === "drawImage").length, 1);
  });
});

Deno.test("minimap painter: a large board's picture is drawn in slices, the old one on show", () => {
  withCanvases((made) => {
    const painter = new MinimapPainter(document.createElement("canvas"), THEME, MAP, 1);
    painter.setBlocks(minimapItems([block(0, 0, 10, 10)], THEME));
    assert(painter.paint());
    const count = SLICED_BLOCKS + SLICE_BLOCKS + 1;
    const blocks = Array.from({ length: count }, (_, index) => block(index * 20, 0, 10, 10));
    painter.setBlocks(minimapItems(blocks, THEME));
    let slices = 0;
    while (!painter.paint()) slices += 1;
    assertEquals(slices, Math.ceil(count / SLICE_BLOCKS) - 1);
    assert(!painter.drawing);
    assertEquals(painter.blocks, count);
    // Two pictures at most: the one on show and the one drawn.
    assert(made.length <= 3, `${made.length} canvases`);
  });
});

Deno.test("minimap painter: an empty board draws only the view", () => {
  withCanvases((made) => {
    const painter = new MinimapPainter(document.createElement("canvas"), THEME, MAP, 1);
    painter.setBlocks(minimapItems([], THEME));
    assert(painter.paint());
    const shown = made[0];
    if (shown === undefined) throw new Error("no canvas");
    shown.calls.length = 0;
    painter.frame({ x: 0, y: 0, w: 100, h: 100 });
    assertEquals(shown.calls.filter((call) => call.name === "drawImage").length, 0);
    assertEquals(shown.calls.filter((call) => call.name === "strokeRect").length, 1);
    // No view at all (before the first camera) draws nothing but the clear.
    shown.calls.length = 0;
    painter.frame(null);
    assertEquals(shown.calls.map((call) => call.name), ["clearRect"]);
  });
});

Deno.test("minimap painter: the picture covers the map at the layout it was drawn at", () => {
  const layout = minimapLayout({ x: 0, y: 0, w: 1000, h: 500 }, MAP);
  const area = pictureArea(layout, MAP);
  assertAlmostEquals(area.w * layout.scale, MAP.width);
  assertAlmostEquals(area.h * layout.scale, MAP.height);
  const back = rectOnMap(layout, area);
  assertAlmostEquals(back.x, 0);
  assertAlmostEquals(back.y, 0);
});

Deno.test("minimap items: text and pen drawings are outlines drawn after the cards, hiding nothing (#4115)", () => {
  const circle = block(-20, -20, 300, 300, "textBlock");
  const { items } = minimapItems([
    circle,
    block(0, 0, 200, 200, "sticky"),
    block(-100, -100, 600, 600, "frame"),
    block(300, 0, 100, 100, "note"),
  ], THEME);
  // The frame, then the cards, then the outline over them, whatever order the board listed them in.
  assertEquals(items.map((item) => [item.frame, item.over === true]), [
    [true, false],
    [false, false],
    [false, false],
    [true, true],
  ]);
  assertEquals(items.at(-1)?.color, THEME.border, "the light gray, never the ink");
  // Its box still counts toward the board's extent, so the map fits what it covers.
  assertEquals(minimapItems([circle], THEME).extent, { x: -20, y: -20, w: 300, h: 300 });
});

Deno.test("minimap drawing: an outline over a sticky is a line, the sticky's tile is not covered", () => {
  const { items, extent } = minimapItems([
    block(0, 0, 200, 200, "sticky"),
    block(-100, -100, 400, 400, "textBlock"),
  ], THEME);
  const layout = minimapLayout(extent, { width: 200, height: 200 });
  withCanvases(() => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context === null || !(canvas instanceof FakeCanvas)) throw new Error("no context");
    drawItems(context, items, layout, 1);
    const names = canvas.calls.map((call) => call.name);
    assertEquals(names.filter((name) => name === "fillRect").length, 1, "the sticky's tile only");
    assertEquals(names.filter((name) => name === "strokeRect").length, 1, "the box as a line");
    // The line comes last, so nothing it surrounds is under a fill.
    assertEquals(names.lastIndexOf("strokeRect") > names.lastIndexOf("fillRect"), true);
  });
});

Deno.test("minimap drawing: a text or pen box under a few pixels is a small mark, never a block of ink", () => {
  const { items, extent } = minimapItems([
    block(0, 0, 10_000, 10_000, "sticky"),
    block(100, 100, 40, 12, "textBlock"),
  ], THEME);
  const layout = minimapLayout(extent, { width: 200, height: 100 });
  withCanvases(() => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (context === null || !(canvas instanceof FakeCanvas)) throw new Error("no context");
    drawItems(context, items, layout, 1);
    const fills = canvas.calls.filter((call) => call.name === "set fillStyle").map((call) =>
      call.values[0]
    );
    assertEquals(fills.length, 2);
    assertEquals(fills.at(-1), cssColor(THEME.border), "the border gray, not the text's ink");
  });
});

Deno.test("minimap looks: hostile styles on text never reach the look", () => {
  for (const fill of [...PROTOTYPE_WORDS, "", "#12345g", "red"]) {
    const look = minimapLook({ ...block(0, 0, 10, 10, "textBlock"), style: { fill } }, THEME);
    assertEquals(look, { color: THEME.border, outline: true, over: true });
  }
});

Deno.test("minimap looks: every kind gives a color, and only a frame is an outline under the cards", () => {
  const styles: object[] = [{}, { fill: "none" }, { fill: "__proto__" }, { fill: 7 }];
  const cases = Object.entries(BLOCK_DRAWINGS).flatMap(([kind, drawing]) =>
    styles.map((style) => ({ kind, look: drawing.mapLook({ style: { ...style } }, THEME) }))
  );
  for (const { kind, look } of cases) {
    assert(Number.isInteger(look.color) && look.color >= 0, kind);
    // A frame is an outline under the cards; text and a pen drawing are outlines over them.
    const mark = kind === "textBlock" || kind === "stroke";
    assertEquals(look.outline, kind === "frame" || mark, kind);
    assertEquals(look.over === true, mark, kind);
  }
});

/**
 * A collaborator's view of the board at a rectangle, a person's unless `agent`.
 */
function peerView(session: string, rect: MinimapPeerView["rect"], agent = false): MinimapPeerView {
  return { session, rect, color: 0xdb2777, agent };
}

/**
 * A 2D context with the calls a collaborator's view is drawn with, recording into `calls`.
 */
function viewContext(calls: Call[]): Parameters<typeof drawPeerViews>[0] {
  return {
    strokeStyle: "",
    lineWidth: 1,
    setLineDash: (segments: number[]) => calls.push({ name: "setLineDash", values: [segments] }),
    strokeRect: (...values: number[]) => calls.push({ name: "strokeRect", values }),
  };
}

Deno.test("minimap peers: each view outlined in its color, an agent's dashed, under the ring", () => {
  const calls: Call[] = [];
  const context = viewContext(calls);
  const layout = minimapLayout({ x: 0, y: 0, w: 1000, h: 500 }, MAP);
  drawPeerViews(
    context,
    [
      peerView("ayo", { x: 0, y: 0, w: 500, h: 250 }),
      peerView("agent", { x: 500, y: 250, w: 500, h: 250 }, true),
    ],
    layout,
    2,
  );
  assertEquals(context.lineWidth, PEER_VIEW_LINE * 2, "at the pixel ratio");
  assertEquals(calls.filter((call) => call.name === "strokeRect").length, 2);
  const dashes = calls.filter((call) => call.name === "setLineDash").map((call) => call.values[0]);
  assertEquals(dashes, [[], [8, 6], []], "solid, dashed for the agent, then solid again");
  calls.length = 0;
  drawPeerViews(context, [], layout, 1);
  assertEquals(calls, [], "no views draw nothing");
  // The painter draws the views after the picture and before the person's own ring.
  withCanvases((made) => {
    const painter = new MinimapPainter(document.createElement("canvas"), THEME, MAP, 1);
    painter.setBlocks(minimapItems([block(0, 0, 100, 100)], THEME));
    painter.paint();
    const shown = made[0];
    if (shown === undefined) throw new Error("no canvas");
    shown.calls.length = 0;
    painter.frame({ x: 0, y: 0, w: 50, h: 50 }, [peerView("ayo", { x: 50, y: 50, w: 50, h: 50 })]);
    const strokes = shown.calls.filter((call) => call.name === "strokeRect");
    assertEquals(strokes.length, 2, "the view, then the ring");
    const colors = shown.calls.filter((call) => call.name === "set strokeStyle").map((call) =>
      call.values[0]
    );
    assertEquals(colors[0], "rgba(219, 39, 119, 1)", "the collaborator's color first");
  });
});

Deno.test("minimap peers: a point finds the topmost view under it, even a tiny one", () => {
  const layout = minimapLayout({ x: 0, y: 0, w: 1000, h: 500 }, MAP);
  const under = peerView("under", { x: 0, y: 0, w: 1000, h: 500 });
  const over = peerView("over", { x: 100, y: 100, w: 200, h: 100 });
  const middle = boardToMap(layout, { x: 200, y: 150 });
  assertEquals(peerViewAt(layout, [under, over], middle)?.session, "over");
  assertEquals(peerViewAt(layout, [over, under], middle)?.session, "under", "the last drawn wins");
  assertEquals(peerViewAt(layout, [over], boardToMap(layout, { x: 900, y: 400 })), undefined);
  // A view far smaller than a map pixel is found at its least size on the map.
  const tiny = peerView("tiny", { x: 500, y: 250, w: 0.01, h: 0.01 });
  const near = boardToMap(layout, { x: 500, y: 250 });
  assertEquals(peerViewAt(layout, [tiny], { x: near.x + 1, y: near.y + 1 })?.session, "tiny");
});

Deno.test("minimap peers: hostile: unmeasurable views and points find and draw nothing", async () => {
  const layout = minimapLayout({ x: 0, y: 0, w: 1000, h: 500 }, MAP);
  const whole = peerView("whole", { x: 0, y: 0, w: 1000, h: 500 });
  for (const value of NUMERIC_EDGES) {
    const found = peerViewAt(layout, [whole], { x: value, y: value });
    if (!Number.isFinite(value)) assertEquals(found, undefined, `a point at ${value}`);
  }
  const calls: Call[] = [];
  const unmeasurable = peerView("n", { x: Number.NaN, y: 0, w: 10, h: 10 });
  assertEquals(peerViewAt(layout, [unmeasurable], { x: 0, y: 0 }), undefined);
  const backwards = peerView("w", { x: 0, y: 0, w: -5, h: 10 });
  drawPeerViews(viewContext(calls), [unmeasurable, backwards], layout, 1);
  assertEquals(calls.filter((call) => call.name === "strokeRect"), [], "neither drawn");
  await expectPrototypeUntouched(() => {
    const views = PROTOTYPE_WORDS.map((word, index) =>
      peerView(word, { x: index * 100, y: 0, w: 50, h: 50 })
    );
    const first = peerViewAt(layout, views, boardToMap(layout, { x: 20, y: 20 }));
    assertEquals(first?.session, PROTOTYPE_WORDS[0]);
  });
});

Deno.test("minimap painter: the view is a 1 px foreground line at 60%, on device pixels (V64)", () => {
  assertEquals([VIEW_RING, VIEW_LINE_OPACITY], [1, 0.6]);
  for (const [ratio, width] of [[1, 1], [1.25, 1], [1.5, 2], [2, 2]] as const) {
    withCanvases((made) => {
      const painter = new MinimapPainter(document.createElement("canvas"), THEME, MAP, ratio);
      painter.setBlocks(minimapItems([block(0, 0, 100, 100)], THEME));
      painter.paint();
      const shown = made[0];
      if (shown === undefined) throw new Error("no canvas");
      shown.calls.length = 0;
      // A view a fraction of a pixel off on the map still draws its edges on device pixels.
      painter.frame({ x: 10.3, y: 7.7, w: 60.2, h: 30.1 });
      const set = (name: string) =>
        shown.calls.filter((call) => call.name === `set ${name}`).map((call) => call.values[0]);
      assertEquals(set("strokeStyle").at(-1), "rgba(10, 10, 10, 0.6)", "foreground at 60%");
      assertEquals(set("lineWidth").at(-1), width, `${width} device pixels at ${ratio}`);
      const stroke = shown.calls.filter((call) => call.name === "strokeRect").at(-1)?.values ?? [];
      const [x = 0.5, y = 0.5, w = 0.5, h = 0.5] = stroke.map(Number);
      // The line's middle sits half its width in from a whole device pixel, so its edges are whole.
      for (const edge of [x - width / 2, y - width / 2, x + w + width / 2, y + h + width / 2]) {
        assertAlmostEquals(edge, Math.round(edge), 1e-9, `${edge} at ${ratio}`);
      }
      assertEquals(set("fillStyle").length, 0, "no tint");
    });
  }
});

Deno.test("minimap painter: hostile: a view of no size or past the map still draws a line, never a negative box", () => {
  withCanvases((made) => {
    const painter = new MinimapPainter(document.createElement("canvas"), THEME, MAP, 2);
    painter.setBlocks(minimapItems([block(0, 0, 100, 100)], THEME));
    painter.paint();
    const shown = made[0];
    if (shown === undefined) throw new Error("no canvas");
    for (const view of [{ x: 0, y: 0, w: 0, h: 0 }, { x: 1e9, y: -1e9, w: 1, h: 1 }]) {
      shown.calls.length = 0;
      painter.frame(view);
      for (const call of shown.calls.filter((each) => each.name === "strokeRect")) {
        const [, , w = 0, h = 0] = call.values.map(Number);
        assert(Number.isFinite(w) && Number.isFinite(h) && w >= 0 && h >= 0, String(call.values));
      }
    }
  });
});
