/**
 * @module
 * Tests for the overlay: the color helper, the empty frame check, and the overlay canvas
 * drawn against a fake document and a recording 2D context, so no browser is needed.
 */
import { assert, assertEquals, assertFalse, assertStrictEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { Rect } from "../src/camera.ts";
import {
  cssColor,
  emptyFrame,
  handleRadius,
  hoverShape,
  MAX_OUTLINES,
  outlinesOnScreen,
  selectionShapes,
  translucentColor,
} from "../src/overlay/overlayShapes.ts";
import { edgeLine, haloLine } from "../src/overlayLines.ts";
import { handleCenter, SceneOverlay } from "../src/overlay/sceneOverlay.ts";
import {
  type HoverInput,
  type OverlayFrame,
  type OverlayStyle,
  type SelectionInput,
} from "../src/overlay/overlayTypes.ts";
import {
  linkBadgeRect,
  LOCK_BADGE_GAP,
  LOCK_BADGE_SIZE,
  lockBadgeRect,
} from "../src/overlayBadges.ts";
import { FALLBACK_OVERLAY } from "../src/sceneThemeFallback.ts";
import { FrameDue, type FramePart } from "../src/frameDue.ts";
import { joinOverlayGlyphs } from "../src/overlayGlyphs.ts";

// The app hands the kit's path data in once; a plain square stands in for it here.
joinOverlayGlyphs(() => "M0 0H960V-960H0Z");

/**
 * One call the overlay made on the 2D context, or one property it set.
 */
interface Call {
  readonly name: string;
  readonly values: readonly unknown[];
}

/**
 * A 2D context that records every call and property write, and remembers what was set.
 */
function recordingContext(): { context: object; calls: Call[] } {
  const calls: Call[] = [];
  const state = new Map<string, unknown>();
  const context = new Proxy({}, {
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
  // The fake document hands this to the overlay as its canvas's 2D context.
  return { context, calls };
}

/**
 * The browser's conversion when a canvas size is set: WebIDL's unsigned long, then the
 * default for anything past the largest reflected value.
 */
function canvasSize(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return 0;
  const converted = ((Math.trunc(value) % 2 ** 32) + 2 ** 32) % 2 ** 32;
  return converted > 2_147_483_647 ? fallback : converted;
}

/**
 * A canvas element with the parts the overlay touches.
 */
class FakeCanvas {
  readonly style: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  removed = false;
  #width = 300;
  #height = 150;

  constructor(readonly context: object | null) {}

  get width(): number {
    return this.#width;
  }
  set width(value: number) {
    this.#width = canvasSize(value, 300);
  }
  get height(): number {
    return this.#height;
  }
  set height(value: number) {
    this.#height = canvasSize(value, 150);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getContext(kind: string): object | null {
    return kind === "2d" ? this.context : null;
  }
  remove(): void {
    this.removed = true;
  }
}

/**
 * Runs `run` with a fake `document` whose canvases use `context`, and puts the real global
 * back afterwards, even when `run` throws.
 */
function withFakeDocument(
  context: object | null,
  run: (overlay: SceneOverlay, canvas: FakeCanvas, host: unknown[]) => void,
): void {
  const hadDocument = Object.hasOwn(globalThis, "document");
  const previous: unknown = Reflect.get(globalThis, "document");
  const canvas = new FakeCanvas(context);
  const children: unknown[] = [];
  Reflect.set(globalThis, "document", {
    createElement(tag: string) {
      if (tag !== "canvas") throw new Error(`unexpected element ${tag}`);
      return canvas;
    },
  });
  try {
    const host = { appendChild: (child: unknown) => children.push(child) };
    run(new SceneOverlay(host), canvas, children);
  } finally {
    if (hadDocument) Reflect.set(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
}

const STYLE: OverlayStyle = {
  selection: 0x2563eb,
  guide: 0xdb2777,
  handleFill: 0xffffff,
  font: "Inter",
  halo: 0xfbfbfa,
  lockFill: 0xffffff,
  lockInk: 0x6b7280,
};

const EMPTY: OverlayFrame = {
  camera: { x: 0, y: 0, zoom: 1 },
  outlines: [],
  box: null,
  handles: [],
  hover: null,
  marquee: null,
  guides: [],
  dropTarget: null,
  locks: [],
};

const RECT = { x: 10, y: 20, w: 100, h: 50 };

const HOVER = { rect: RECT, width: 1, color: 0x2563eb };

const SIZE = { width: 800, height: 600, resolution: 2 };

const names = (calls: readonly Call[]) => calls.map((call) => call.name);

Deno.test("overlay color: a 0xRRGGBB number reads as an rgba color", () => {
  assertEquals(cssColor(0xff0010), "rgba(255, 0, 16, 1)");
  assertEquals(cssColor(0x2563eb, 0.5), "rgba(37, 99, 235, 0.5)");
  assertEquals(cssColor(0x000000, 0), "rgba(0, 0, 0, 0)");
  assertEquals(cssColor(0xffffff, 1), "rgba(255, 255, 255, 1)");
});

Deno.test("overlay color: values past the edges are clamped and fractions rounded", () => {
  assertEquals(cssColor(0x1000000), "rgba(255, 255, 255, 1)");
  assertEquals(cssColor(-1), "rgba(0, 0, 0, 1)");
  assertEquals(cssColor(0xfe + 0.6), "rgba(0, 0, 255, 1)");
  assertEquals(cssColor(0xff, 2), "rgba(0, 0, 255, 1)");
  assertEquals(cssColor(0xff, -0.5), "rgba(0, 0, 255, 0)");
});

Deno.test("overlay color: non-finite colors are black and non-finite opacity is opaque", () => {
  assertEquals(cssColor(Number.NaN), "rgba(0, 0, 0, 1)");
  assertEquals(cssColor(Number.POSITIVE_INFINITY), "rgba(0, 0, 0, 1)");
  assertEquals(cssColor(Number.NEGATIVE_INFINITY), "rgba(0, 0, 0, 1)");
  assertEquals(cssColor(0xff, Number.NaN), "rgba(0, 0, 255, 1)");
  assertEquals(cssColor(0xff, Number.POSITIVE_INFINITY), "rgba(0, 0, 255, 1)");
});

Deno.test("overlay color: every edge number gives a well formed color in range", () => {
  const shape = /^rgba\((\d{1,3}), (\d{1,3}), (\d{1,3}), ([^)]+)\)$/;
  for (const color of NUMERIC_EDGES) {
    for (const alpha of NUMERIC_EDGES) {
      const match = shape.exec(cssColor(color, alpha));
      assert(match !== null, `color ${color} alpha ${alpha}`);
      for (const channel of [match[1], match[2], match[3]]) assert(Number(channel) <= 255);
      const opacity = Number(match[4]);
      assert(opacity >= 0 && opacity <= 1, `opacity ${match[4]}`);
    }
  }
});

Deno.test("overlay frame: a frame with nothing in it is empty", () => {
  assertEquals(emptyFrame(EMPTY), true);
  assertEquals(emptyFrame({ ...EMPTY, camera: { x: Number.NaN, y: 1e300, zoom: 0 } }), true);
});

Deno.test("overlay frame: any one thing to draw makes a frame not empty", () => {
  const parts: Partial<OverlayFrame>[] = [
    { outlines: [RECT] },
    { box: RECT },
    { handles: [{ handle: "nw", x: 0, y: 0 }] },
    { hover: { rect: RECT, width: 1, color: 0x2563eb } },
    { marquee: RECT },
    { guides: [{ axis: "x", position: 0, from: 0, to: 10 }] },
    { spacing: [{ axis: "x", gap: 10, gaps: [{ from: 0, to: 10, at: 5 }] }] },
    { dropTarget: RECT },
    { locks: [{ rect: RECT, color: 0, name: "Ada" }] },
    { copies: [RECT] },
    { badges: [RECT] },
    { lasso: [{ x: 0, y: 0 }] },
  ];
  assertEquals(emptyFrame({ ...EMPTY, copies: [] }), true, "no copies is nothing to draw");
  assertEquals(emptyFrame({ ...EMPTY, badges: [] }), true, "no badges is nothing to draw");
  assertEquals(
    emptyFrame({ ...EMPTY, linkBadges: [RECT] }),
    false,
    "a link badge alone is a frame",
  );
  assertEquals(emptyFrame({ ...EMPTY, lasso: [] }), true, "no loop is nothing to draw");
  for (const part of parts) assertEquals(emptyFrame({ ...EMPTY, ...part }), false);
  // A zero sized or non-finite rectangle is still something the caller asked to draw.
  assertEquals(emptyFrame({ ...EMPTY, box: { x: Number.NaN, y: 0, w: 0, h: -1 } }), false);
});

Deno.test("overlay canvas: added to the host, hidden from the pointer and from readers", () => {
  const { context } = recordingContext();
  withFakeDocument(context, (overlay, canvas, children) => {
    assertEquals(children, [canvas]);
    assertStrictEquals<unknown>(overlay.canvas, canvas);
    assertEquals(canvas.attributes.get("aria-hidden"), "true");
    assertEquals(canvas.style["pointerEvents"], "none");
    assertEquals(canvas.style["position"], "absolute");
    overlay.destroy();
    assertEquals(canvas.removed, true);
  });
  assertEquals(typeof Reflect.get(globalThis, "document"), "undefined");
});

Deno.test("overlay canvas: the fake document is removed even when the overlay throws", () => {
  assertThrows(() =>
    withFakeDocument(null, () => {
      throw new Error("mid test");
    })
  );
  assertEquals(typeof Reflect.get(globalThis, "document"), "undefined");
});

Deno.test("overlay draw: repeated empty frames cost nothing until the board resizes", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay, canvas) => {
    // The first frame sizes the canvas, which clears it.
    overlay.draw(EMPTY, STYLE, SIZE);
    assertEquals([canvas.width, canvas.height], [1600, 1200]);
    assertEquals(names(calls), ["setTransform", "clearRect", "setTransform"]);
    assertEquals(calls[0]?.values, [1, 0, 0, 1, 0, 0]);
    assertEquals(calls[1]?.values, [0, 0, 1600, 1200]);
    assertEquals(calls[2]?.values, [2, 0, 0, 2, 0, 0]);
    calls.length = 0;
    for (let frame = 0; frame < 100; frame++) overlay.draw(EMPTY, STYLE, SIZE);
    assertEquals(calls.length, 0);

    // A resize clears even an empty board once, then empty frames are free again.
    overlay.draw(EMPTY, STYLE, { width: 400, height: 300, resolution: 1 });
    assertEquals(names(calls), ["setTransform", "clearRect", "setTransform"]);
    assertEquals([canvas.width, canvas.height], [400, 300]);
    calls.length = 0;
    overlay.draw(EMPTY, STYLE, { width: 400, height: 300, resolution: 1 });
    assertEquals(calls.length, 0);
  });
});

Deno.test("overlay draw: the first empty frame after a drawn one clears it", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw(EMPTY, STYLE, SIZE);
    overlay.draw({ ...EMPTY, hover: HOVER }, STYLE, SIZE);
    assert(names(calls).includes("rect"));
    calls.length = 0;
    overlay.draw(EMPTY, STYLE, SIZE);
    assertEquals(names(calls), ["setTransform", "clearRect", "setTransform"]);
    calls.length = 0;
    overlay.draw(EMPTY, STYLE, SIZE);
    assertEquals(calls.length, 0);
  });
});

Deno.test("overlay draw: a fresh canvas already the board's size skips an empty frame", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw(EMPTY, STYLE, { width: 300, height: 150, resolution: 1 });
    assertEquals(calls.length, 0);
  });
});

Deno.test("overlay draw: a frame that is not empty is drawn every time", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const frame = { ...EMPTY, box: RECT };
    overlay.draw(frame, STYLE, SIZE);
    const first = calls.length;
    overlay.draw(frame, STYLE, SIZE);
    assertEquals(calls.length, first * 2, "the same work again");
    assert(names(calls).filter((name) => name === "clearRect").length === 2);
  });
});

Deno.test("overlay draw: a lasso's loop is closed, tinted and dashed, from two points (#169)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const lasso = [{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 60, y: 90 }];
    overlay.draw({ ...EMPTY, lasso }, STYLE, SIZE);
    const drawn = names(calls);
    assertEquals(drawn.filter((name) => name === "lineTo").length, 3);
    for (const name of ["closePath", "fill", "stroke"]) assert(drawn.includes(name), name);
    const dashes = calls.filter((call) => call.name === "setLineDash").map((call) => call.values);
    assertEquals(dashes, [[[4, 4]], [[]]]);
    calls.length = 0;
    // One point is no loop yet: nothing is stroked.
    overlay.draw({ ...EMPTY, lasso: [{ x: 10, y: 10 }] }, STYLE, SIZE);
    assertFalse(names(calls).includes("stroke"));
  });
});

Deno.test("overlay draw: a selection line lies on the block's edge, its handles round on it", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const handles = [{ handle: "nw" as const, x: 10, y: 20 }, {
      handle: "se" as const,
      x: 110,
      y: 70,
    }];
    overlay.draw(
      { ...EMPTY, camera: { x: 0, y: 0, zoom: 2 }, outlines: [RECT], handles },
      STYLE,
      SIZE,
    );
    // At 200% the block covers pixels 20 to 220 across and 40 to 140 down: the one pixel line
    // runs on its outermost pixels, with no gap outside it.
    const outline = calls.find((call) => call.name === "rect");
    assertEquals(outline?.values, [20.5, 40.5, 199, 99]);
    assertEquals(calls.filter((call) => call.name === "fillRect").length, 0, "no square handles");
    const arcs = calls.filter((call) => call.name === "arc");
    // `handle-size` 11 (ADR-0418): a radius of 5 with the 1 px edge centered on it.
    assertEquals(arcs.map((call) => call.values.slice(0, 3)), [[20.5, 40.5, 5], [
      219.5,
      139.5,
      5,
    ]]);
    // Circles of the handle token filled once under its drop, then edged once in handle-stroke.
    const order = names(calls);
    assert(order.indexOf("fill") < order.lastIndexOf("stroke"));
    assertEquals(order.filter((name) => name === "fill").length, 1);
    assert(
      calls.some((call) => call.name === "set fillStyle" && call.values[0] === cssColor(0xffffff)),
    );
    assert(
      calls.some((call) =>
        call.name === "set shadowColor" &&
        call.values[0] === translucentColor(FALLBACK_OVERLAY.handleShadow)
      ),
      "the drop is the handle-shadow token",
    );
    const lastBlur = calls.findLast((call) => call.name === "set shadowBlur");
    const lastOffset = calls.findLast((call) => call.name === "set shadowOffsetY");
    assertEquals([lastBlur?.values[0], lastOffset?.values[0]], [0, 0], "the edge has no drop");
    const edge = calls.findLast((call) => call.name === "set strokeStyle");
    assertEquals(
      edge?.values[0],
      cssColor(FALLBACK_OVERLAY.handleStroke),
      "edged in handle-stroke",
    );
  });
});

Deno.test("overlay edge line: one pixel on the edge, crisp from 5% to 400%", () => {
  const rect = { x: 13.3, y: -7.7, w: 321.4, h: 201.9 };
  for (const zoom of [0.05, 0.1, 0.25, 0.35, 0.5, 1, 1.5, 2, 3, 4]) {
    const camera = { x: 2.2, y: -3.1, zoom };
    const line = edgeLine(camera, rect, 1);
    assert(line !== null, String(zoom));
    // The path sits on half pixels, so a one pixel stroke covers exactly one row of pixels.
    assertEquals(line.x % 1, 0.5, `x at ${zoom}`);
    assertEquals(Math.abs(line.y % 1), 0.5, `y at ${zoom}`);
    assert(Number.isInteger(line.w) && Number.isInteger(line.h), `size at ${zoom}`);
    // Its outer edge is the block's own edge on screen, rounded to the pixel grid.
    assertEquals(line.x - 0.5, Math.round((rect.x - camera.x) * zoom));
    assertEquals(
      line.x + line.w + 0.5,
      Math.max(
        Math.round((rect.x + rect.w - camera.x) * zoom),
        Math.round((rect.x - camera.x) * zoom) + 2,
      ),
    );
  }
  // Two pixels wide, on a frame: the path is one pixel in from the edge.
  assertEquals(edgeLine({ x: 0, y: 0, zoom: 1 }, { x: 10, y: 10, w: 100, h: 50 }, 2), {
    x: 11,
    y: 11,
    w: 98,
    h: 48,
  });
});

Deno.test("overlay edge line: a block of no size still shows, and nothing broken is drawn", () => {
  assertEquals(edgeLine({ x: 0, y: 0, zoom: 1 }, { x: 40, y: 40, w: 0, h: 0 }, 1), {
    x: 40.5,
    y: 40.5,
    w: 1,
    h: 1,
  });
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(edgeLine({ x: 0, y: 0, zoom: value }, RECT, 1), null, `zoom ${value}`);
    assertEquals(edgeLine({ x: 0, y: 0, zoom: 1 }, { ...RECT, w: value }, 1), null, `w ${value}`);
    assertEquals(edgeLine({ x: value, y: 0, zoom: 1 }, RECT, 1), null, `x ${value}`);
  }
});

Deno.test("overlay handles: each sits on the middle of the line it belongs to", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const at = (handle: "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w", x: number, y: number) =>
    handleCenter(camera, { handle, x, y });
  assertEquals(at("nw", 10, 20), { x: 10.5, y: 20.5 });
  assertEquals(at("se", 110, 70), { x: 109.5, y: 69.5 });
  assertEquals(at("n", 60, 20), { x: 60, y: 20.5 });
  assertEquals(at("e", 110, 45), { x: 109.5, y: 45 });
  assertEquals(at("sw", 10, 70), { x: 10.5, y: 69.5 });
  const broken = handleCenter({ x: 0, y: 0, zoom: Number.NaN }, { handle: "nw", x: 1, y: 1 });
  assert(!Number.isFinite(broken.x));
});

Deno.test("overlay hover: a full line on the edge, two pixels on a frame, in the color given", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, hover: { rect: RECT, width: 2, color: 0x16a34a } }, STYLE, SIZE);
    assert(calls.some((call) => call.name === "set lineWidth" && call.values[0] === 2));
    assert(
      calls.some((call) =>
        call.name === "set strokeStyle" && call.values[0] === cssColor(0x16a34a)
      ),
    );
    assertEquals(calls.find((call) => call.name === "rect")?.values, [11, 21, 98, 48]);
    calls.length = 0;
    overlay.draw({ ...EMPTY, hover: HOVER }, STYLE, SIZE);
    assertEquals(calls.find((call) => call.name === "rect")?.values, [10.5, 20.5, 99, 49]);
    assert(
      calls.some((call) =>
        call.name === "set strokeStyle" && call.values[0] === cssColor(HOVER.color)
      ),
    );
  });
});

Deno.test("overlay hover: a width that is not a sensible number is drawn one to four pixels", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    for (const width of [...NUMERIC_EDGES, 0, -3, 1e9]) {
      overlay.draw({ ...EMPTY, hover: { rect: RECT, width, color: 0 } }, STYLE, SIZE);
    }
    const widths = calls.filter((call) => call.name === "set lineWidth").map((call) =>
      call.values[0]
    );
    for (const width of widths) assert(Number(width) >= 1 && Number(width) <= 4, String(width));
  });
});

Deno.test("overlay draw: each equal gap is a line with a tick at either end and its size", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    // Two gaps of 100 side by side, and one of 40 one above the other, at zoom 1 from the origin.
    const spacing = [
      {
        axis: "x" as const,
        gap: 100,
        gaps: [{ from: 100, to: 200, at: 25 }, { from: 300, to: 400, at: 25 }],
      },
      { axis: "y" as const, gap: 40.4, gaps: [{ from: 10, to: 50, at: 70 }] },
    ];
    overlay.draw({ ...EMPTY, spacing }, STYLE, SIZE);
    const words = calls.filter((call) => call.name === "fillText").map((call) => call.values[0]);
    assertEquals(words, ["100", "100", "40"], "each gap's size, rounded to whole units");
    // The first gap: its line, then a tick across each end.
    const path = calls.filter((call) => call.name === "moveTo" || call.name === "lineTo")
      .slice(0, 6).map((call) => [call.name, ...call.values]);
    assertEquals(path, [
      ["moveTo", 100.5, 25.5],
      ["lineTo", 200.5, 25.5],
      ["moveTo", 100.5, 22.5],
      ["lineTo", 100.5, 28.5],
      ["moveTo", 200.5, 22.5],
      ["lineTo", 200.5, 28.5],
    ]);
    assert(
      calls.some((call) =>
        call.name === "set strokeStyle" && call.values[0] === cssColor(0xdb2777)
      ),
    );
  });
});

Deno.test("overlay draw: guides become one path, vertical for x and horizontal for y", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const guides = [
      { axis: "x" as const, position: 100, from: 0, to: 50 },
      { axis: "y" as const, position: 40, from: 10, to: 20 },
    ];
    overlay.draw({ ...EMPTY, guides }, STYLE, SIZE);
    const path = calls.filter((call) => ["moveTo", "lineTo", "stroke"].includes(call.name));
    assertEquals(path.map((call) => [call.name, ...call.values]), [
      ["moveTo", 100.5, 0],
      ["lineTo", 100.5, 50],
      ["moveTo", 10, 40.5],
      ["lineTo", 20, 40.5],
      ["stroke"],
    ]);
    assert(
      calls.some((call) =>
        call.name === "set strokeStyle" && call.values[0] === cssColor(0xdb2777)
      ),
    );
  });
});

Deno.test("overlay draw: lock names are drawn as text, cut to 80 characters", async () => {
  const { context, calls } = recordingContext();
  await expectPrototypeUntouched(() =>
    withFakeDocument(context, (overlay) => {
      const locks = [...TEXT_EDGES, ...PROTOTYPE_WORDS].map((name) => ({
        rect: RECT,
        color: 0xdc2626,
        name,
      }));
      overlay.draw({ ...EMPTY, locks }, STYLE, SIZE);
      const texts = calls.filter((call) => call.name === "fillText");
      assertEquals(texts.length, locks.length);
      for (const [index, call] of texts.entries()) {
        assertEquals(call.values[0], (locks[index]?.name ?? "").slice(0, 80));
        assert(String(call.values[0]).length <= 80);
      }
    })
  );
});

Deno.test("overlay draw: non-finite and huge geometry draws without throwing", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    for (const value of NUMERIC_EDGES) {
      const rect = { x: value, y: value, w: value, h: value };
      const frame: OverlayFrame = {
        camera: { x: value, y: value, zoom: value },
        outlines: [rect],
        box: rect,
        handles: [{ handle: "n", x: value, y: value }],
        hover: { rect, width: value, color: value },
        marquee: rect,
        guides: [{ axis: "y", position: value, from: value, to: value }],
        dropTarget: rect,
        locks: [{ rect, color: value, name: "x" }],
      };
      overlay.draw(frame, STYLE, SIZE);
    }
    assert(calls.length > 0);
  });
});

Deno.test("overlay draw: ten thousand outlines are all drawn", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const outlines = Array.from({ length: 10_000 }, (_, index) => ({ ...RECT, x: index }));
    overlay.draw({ ...EMPTY, outlines }, STYLE, SIZE);
    // Each outline is its line alone, with no inner line (ADR-0418), all in one stroke (#1105).
    assertEquals(calls.filter((call) => call.name === "rect").length, 10_000);
    assertEquals(calls.filter((call) => call.name === "strokeRect").length, 0);
    assertEquals(calls.filter((call) => call.name === "stroke").length, 1);
  });
});

Deno.test("overlay draw: a hundred outlines are one path too, with no inner line", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const outlines = Array.from({ length: 100 }, (_, index) => ({ ...RECT, x: index }));
    overlay.draw({ ...EMPTY, outlines }, STYLE, SIZE);
    assertEquals(calls.filter((call) => call.name === "rect").length, 100);
    assertEquals(calls.filter((call) => call.name === "strokeRect").length, 0);
  });
});

Deno.test("overlay draw: under More contrast the 2 px lines keep the halo inside them", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const outlines = Array.from({ length: 101 }, (_, index) => ({ ...RECT, x: index * 200 }));
    overlay.draw({ ...EMPTY, outlines }, { ...STYLE, lineWidth: 2 }, SIZE);
    const rects = calls.filter((call) => call.name === "rect").map((call) => call.values);
    assertEquals(rects.length, 202);
    // The first line and the first halo: the halo sits on the pixels just inside the 2 px line.
    const [x = NaN, y = NaN, w = NaN, h = NaN] = (rects[0] ?? []).map(Number);
    assertEquals(rects[101]?.map(Number), [x + 1.5, y + 1.5, w - 3, h - 3]);
  });
});

Deno.test("overlay draw: zero, negative and tiny boards keep a canvas of at least one pixel", () => {
  const { context } = recordingContext();
  withFakeDocument(context, (overlay, canvas) => {
    for (
      const size of [
        { width: 0, height: 0, resolution: 1 },
        { width: -50, height: -50, resolution: 2 },
        { width: 100, height: 100, resolution: 0 },
        { width: 0.2, height: 0.2, resolution: 1 },
      ]
    ) {
      overlay.draw(EMPTY, STYLE, size);
      assertEquals([canvas.width, canvas.height], [1, 1]);
    }
  });
});

Deno.test("overlay draw: without a 2D context nothing is drawn and nothing throws", () => {
  withFakeDocument(null, (overlay, canvas) => {
    overlay.draw({ ...EMPTY, box: RECT }, STYLE, SIZE);
    assertEquals([canvas.width, canvas.height], [300, 150]);
  });
});

// Regression, now fixed: SceneOverlay #fit (packages/canvas/src/overlay/sceneOverlay.ts:139-140) guards the size with
// Math.max(1, Math.round(size.width * size.resolution)), but Math.max(1, NaN) is NaN and
// Math.max(1, Infinity) is Infinity. The canvas stores 0 for either, so the next frame's
// comparison never matches: every frame on a board whose size is NaN or Infinity (a host
// measured before layout, a resolution of Infinity) counts as a resize and clears and
// redraws, so repeated empty frames are never skipped and the canvas is 0 by 0 instead of
// at least one pixel.
Deno.test(
  "overlay draw: a non-finite board size is refused once, not refitted every frame",
  {},
  () => {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay, canvas) => {
      const size = { width: Number.NaN, height: Number.POSITIVE_INFINITY, resolution: 1 };
      overlay.draw(EMPTY, STYLE, size);
      assert(canvas.width >= 1 && canvas.height >= 1, "a canvas of at least one pixel");
      calls.length = 0;
      overlay.draw(EMPTY, STYLE, size);
      assertEquals(calls.length, 0);
    });
  },
);

Deno.test("overlay draw: a change of resolution alone refits and clears the canvas once", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay, canvas) => {
    overlay.draw(EMPTY, STYLE, { width: 800, height: 600, resolution: 1 });
    calls.length = 0;
    // The window moved to a screen with twice the pixels: same board, a bigger canvas.
    overlay.draw(EMPTY, STYLE, { width: 800, height: 600, resolution: 2 });
    assertEquals([canvas.width, canvas.height], [1600, 1200]);
    assertEquals(names(calls), ["setTransform", "clearRect", "setTransform"]);
    assertEquals(calls[2]?.values, [2, 0, 0, 2, 0, 0]);
    calls.length = 0;
    overlay.draw(EMPTY, STYLE, { width: 800, height: 600, resolution: 2 });
    assertEquals(calls.length, 0);
  });
});

Deno.test("overlay draw: a board flickering between empty and not clears exactly once a turn", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw(EMPTY, STYLE, SIZE);
    calls.length = 0;
    const hovered = { ...EMPTY, hover: HOVER };
    for (let turn = 0; turn < 1_000; turn++) {
      overlay.draw(hovered, STYLE, SIZE);
      overlay.draw(EMPTY, STYLE, SIZE);
      overlay.draw(EMPTY, STYLE, SIZE);
    }
    // Each turn: one clear for the hover frame and one for the first empty frame after it.
    assertEquals(calls.filter((call) => call.name === "clearRect").length, 2_000);
    // The hover's line and its halo each turn.
    assertEquals(calls.filter((call) => call.name === "rect").length, 2_000);
  });
});

Deno.test("overlay draw: the drop target is a solid outline, and nothing after it is dashed (#110)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const frame: OverlayFrame = {
      ...EMPTY,
      dropTarget: { x: 0, y: 0, w: 500, h: 500 },
      outlines: [RECT],
      box: RECT,
      locks: [{ rect: RECT, color: 0x16a34a, name: "Ada" }],
    };
    overlay.draw(frame, STYLE, SIZE);
    // No dash at all: the target's outline is a full 2 pixel line in the selection blue.
    assertEquals(calls.filter((call) => call.name === "setLineDash"), []);
    const strokes = calls.flatMap((call, position) => call.name === "strokeRect" ? [position] : []);
    // The drop target and the lock; the outline and the box are paths, with no inner line.
    assertEquals(strokes.length, 1);
    // The outline, the box and the hold's outline (#1809) are paths.
    assertEquals(calls.filter((call) => call.name === "rect").length, 3);
    const widths = calls.filter((call) => call.name === "set lineWidth");
    assertEquals(widths[0]?.values[0], 2);
  });
});

Deno.test("overlay draw: frames in frames draw under the selection, and locks over it", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    // A card dragged into an inner frame while the pointer hovers the outer one, with a
    // marquee, a guide, a selected card and someone else's lock all in the same frame.
    const outer = { x: 0, y: 0, w: 1_000, h: 1_000 };
    const inner = { x: 100, y: 100, w: 400, h: 400 };
    const frame: OverlayFrame = {
      ...EMPTY,
      hover: { rect: outer, width: 2, color: STYLE.selection },
      dropTarget: inner,
      marquee: { x: 150, y: 150, w: 10, h: 10 },
      guides: [{ axis: "x", position: 150, from: 0, to: 1_000 }],
      outlines: [RECT],
      locks: [{ rect: RECT, color: 0x16a34a, name: "Ada" }],
    };
    overlay.draw(frame, STYLE, SIZE);
    const styles = calls.filter((call) => call.name === "set strokeStyle").map((call) =>
      call.values[0]
    );
    // The drop target, the hover with its halo, the marquee, the guide, the selection with no
    // inner line (ADR-0418), the lock.
    assertEquals(styles, [
      cssColor(STYLE.selection, 1),
      cssColor(STYLE.selection),
      cssColor(STYLE.halo),
      cssColor(STYLE.selection),
      cssColor(STYLE.guide),
      cssColor(STYLE.selection),
      cssColor(0x16a34a),
    ]);
    const lastStroke = calls.findLastIndex((call) => call.name === "strokeRect");
    const text = calls.findIndex((call) => call.name === "fillText");
    assert(text > lastStroke, "the holder's name is drawn last, over everything");
  });
});

Deno.test("overlay draw: a zero size selection still shows its box and its handles", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const point = { x: 40, y: 40, w: 0, h: 0 };
    const handles = (["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const).map((handle) => ({
      handle,
      x: 40,
      y: 40,
    }));
    overlay.draw({ ...EMPTY, box: point, handles }, STYLE, SIZE);
    const strokes = calls.filter((call) => call.name === "rect");
    assertEquals(strokes.map((call) => call.values), [[40.5, 40.5, 1, 1]]);
    assertEquals(calls.filter((call) => call.name === "arc").length, handles.length);
  });
});

Deno.test("overlay draw: a NaN camera for one frame leaves the next frame right", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    for (const camera of [{ x: Number.NaN, y: 0, zoom: 1 }, { x: 0, y: 0, zoom: Number.NaN }]) {
      overlay.draw({ ...EMPTY, camera, box: RECT }, STYLE, SIZE);
    }
    calls.length = 0;
    overlay.draw({ ...EMPTY, box: RECT }, STYLE, SIZE);
    assertEquals(calls.find((call) => call.name === "rect")?.values, [10.5, 20.5, 99, 49]);
    assertEquals(names(calls).slice(0, 2), ["setTransform", "clearRect"]);
  });
});

Deno.test("overlay draw: drawing after destroy neither throws nor adds the canvas again", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay, canvas, children) => {
    overlay.destroy();
    overlay.draw({ ...EMPTY, box: RECT }, STYLE, SIZE);
    overlay.destroy();
    assertEquals(children.length, 1);
    assertEquals(canvas.removed, true);
    assert(calls.length > 0);
  });
});

// Regression, now fixed: SceneOverlay.draw (packages/canvas/src/overlay/sceneOverlay.ts:126) clears with
// clearRect(0, 0, size.width, size.height) under a transform of `resolution`, which covers
// width * resolution device pixels, while #fit (:139) sizes the canvas to that product
// rounded. When the rounding goes up the last column and row are only partly cleared, so a
// faint copy of the previous frame's marquee, guide or lock outline stays on the board's
// right and bottom edges. A whole number board at a fractional display scale is enough:
// 1023 by 767 CSS pixels at a resolution of 1.25 makes a 1279 by 959 canvas, and the clear
// covers 1278.75 by 958.75. A board of negative size keeps a 1 pixel canvas that a clear of
// negative width never covers at all.
Deno.test(
  "overlay draw: every clear covers the whole canvas, at any display scale",
  {},
  () => {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay, canvas) => {
      const sizes = [
        { width: 1023, height: 767, resolution: 1.25 },
        { width: 333.3, height: 100.5, resolution: 1.5 },
        { width: -50, height: -50, resolution: 1 },
      ];
      for (const size of sizes) {
        calls.length = 0;
        overlay.draw({ ...EMPTY, box: RECT }, STYLE, size);
        const clear = calls.find((call) => call.name === "clearRect");
        const [x, y, w, h] = (clear?.values ?? []).map(Number);
        const scale = size.resolution;
        const label = JSON.stringify(size);
        assert((x ?? 0) * scale <= 0 && (y ?? 0) * scale <= 0, label);
        assert(((x ?? 0) + (w ?? 0)) * scale >= canvas.width, label);
        assert(((y ?? 0) + (h ?? 0)) * scale >= canvas.height, label);
      }
    });
  },
);

// Regression, now fixed: drawLocks (packages/canvas/src/overlay/sceneOverlay.ts:285) cuts a holder's name with
// `lock.name.slice(0, 80)`, which counts UTF-16 code units, so a name whose 80th unit is
// the first half of a surrogate pair is drawn ending in a lone surrogate, which the canvas
// shows as a replacement box. Reproduction: a lock held by "a".repeat(79) + "\u{1F600}"
// draws the text "a".repeat(79) + "\uD83D".
Deno.test(
  "overlay draw: a cut lock name never ends in half a character",
  {},
  () => {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay) => {
      const holders = ["a".repeat(79) + "\u{1F600}", "\u{1F469}‍\u{1F4BB}".repeat(30)];
      const locks = holders.map((name) => ({ rect: RECT, color: 0, name }));
      overlay.draw({ ...EMPTY, locks }, STYLE, SIZE);
      for (const call of calls.filter((recorded) => recorded.name === "fillText")) {
        const text = String(call.values[0]);
        assertEquals(text.isWellFormed(), true, JSON.stringify(text.slice(-4)));
        assert(text.length <= 80);
      }
    });
  },
);

/**
 * The view used by the selection tests: the board from the origin, 800 by 600 units.
 */
const VIEW = { x: 0, y: 0, w: 800, h: 600 };

/**
 * A selection input at rest with `selected`, whose box shows one handle at each corner.
 */
function resting(selected: readonly Rect[], fields: Partial<SelectionInput> = {}): SelectionInput {
  return {
    selected,
    gesture: null,
    handlesAllowed: true,
    view: VIEW,
    handlesOf: (bounds) => [
      { handle: "nw", x: bounds.x, y: bounds.y },
      { handle: "se", x: bounds.x + bounds.w, y: bounds.y + bounds.h },
    ],
    ...fields,
  };
}

Deno.test("overlay selection: one block is its edge line and handles, with no box", () => {
  const shapes = selectionShapes(resting([RECT]));
  assertEquals(shapes.outlines, [RECT]);
  assertEquals(shapes.box, null);
  assertEquals(shapes.handles.map((handle) => handle.handle), ["nw", "se"]);
});

Deno.test("overlay selection: two or more are a line each and one box with the handles", () => {
  const other = { x: 300, y: 200, w: 50, h: 50 };
  const shapes = selectionShapes(resting([RECT, other]));
  assertEquals(shapes.outlines, [RECT, other]);
  assertEquals(shapes.box, { x: 10, y: 20, w: 340, h: 230 });
  assertEquals(shapes.handles, [{ handle: "nw", x: 10, y: 20 }, { handle: "se", x: 350, y: 250 }]);
});

Deno.test("overlay selection: a move hides the box, handles and lines until release", () => {
  const two = [RECT, { x: 300, y: 200, w: 50, h: 50 }];
  assertEquals(selectionShapes(resting(two, { gesture: "move" })), {
    outlines: [],
    box: null,
    handles: [],
  });
  // On release the gesture is gone and everything is back.
  assertEquals(selectionShapes(resting(two)).outlines.length, 2);
  // An add tool drawing a box (#58) hides the selection the same way.
  assertEquals(selectionShapes(resting(two, { gesture: "draw" })), {
    outlines: [],
    box: null,
    handles: [],
  });
});

Deno.test("overlay selection: a resize draws only the box line, for one block or many", () => {
  assertEquals(selectionShapes(resting([RECT], { gesture: "resize" })), {
    outlines: [],
    box: RECT,
    handles: [],
  });
  const many = selectionShapes(resting([RECT, { x: 300, y: 200, w: 50, h: 50 }], {
    gesture: "resize",
  }));
  assertEquals([many.outlines.length, many.handles.length, many.box !== null], [0, 0, true]);
});

Deno.test("overlay selection: a marquee outlines what it takes, without the box or handles", () => {
  const shapes = selectionShapes(resting([RECT, { x: 300, y: 200, w: 50, h: 50 }], {
    gesture: "marquee",
  }));
  assertEquals([shapes.outlines.length, shapes.box, shapes.handles.length], [2, null, 0]);
});

Deno.test("overlay selection: no handles with another tool or an edit open", () => {
  const shapes = selectionShapes(resting([RECT], { handlesAllowed: false }));
  assertEquals([shapes.outlines.length, shapes.handles.length], [1, 0]);
});

Deno.test("overlay selection: only blocks on screen are outlined, and none past the limit", () => {
  const off = { x: 5_000, y: 5_000, w: 10, h: 10 };
  assertEquals(outlinesOnScreen([RECT, off], VIEW), [RECT]);
  // Ten thousand selected, 200 on screen: the 200 are outlined.
  const many = Array.from({ length: 10_000 }, (_, index) => ({
    x: index < 200 ? index * 3 : 10_000 + index,
    y: 10,
    w: 2,
    h: 2,
  }));
  assertEquals(outlinesOnScreen(many, VIEW).length, 200);
  // Past MAX_OUTLINES on screen, only the box shows a selection that large.
  const crowded = Array.from({ length: MAX_OUTLINES + 1 }, (_, index) => ({
    x: index % 800,
    y: 10,
    w: 1,
    h: 1,
  }));
  assertEquals(outlinesOnScreen(crowded, VIEW), []);
  const shapes = selectionShapes(resting(crowded));
  assert(shapes.box !== null);
  assertEquals(shapes.outlines, []);
});

Deno.test("overlay selection: NaN and zero rectangles are drawn or skipped, never thrown", () => {
  const broken = [
    { x: Number.NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: 0, h: 0 },
    { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 },
  ];
  const shapes = selectionShapes(resting(broken));
  assert(shapes.outlines.length <= broken.length);
  assertEquals(selectionShapes(resting([])), { outlines: [], box: null, handles: [] });
});

/**
 * A hover input over RECT, with the select tool, nothing selected and nobody holding it.
 */
function hovering(fields: Partial<HoverInput> = {}): HoverInput {
  return {
    rect: RECT,
    selected: false,
    edited: false,
    selectTool: true,
    container: false,
    holderColor: null,
    selection: 0x0d99ff,
    ...fields,
  };
}

Deno.test("overlay hover: a card is one pixel, a frame two, both in the selection blue", () => {
  assertEquals(hoverShape(hovering()), { rect: RECT, width: 1, color: 0x0d99ff });
  assertEquals(hoverShape(hovering({ container: true })), {
    rect: RECT,
    width: 2,
    color: 0x0d99ff,
  });
});

Deno.test("overlay hover: a group's box is dashed, a card's and a frame's are solid (G3)", () => {
  const group = hoverShape(hovering({ rules: { layer: 1, hoverOutline: true, gathers: true } }));
  assertEquals(group?.dashed, true);
  assertEquals(hoverShape(hovering({ container: true }))?.dashed, undefined);
  assertEquals(
    hoverShape(hovering({ rules: { layer: 1, hoverOutline: true, gathers: false } }))?.dashed,
    undefined,
  );
  // A group someone else holds is still dashed, in their color.
  const held = hoverShape(
    hovering({ rules: { layer: 1, hoverOutline: true, gathers: true }, holderColor: 0x16a34a }),
  );
  assertEquals([held?.dashed, held?.color], [true, 0x16a34a]);
});

Deno.test("overlay draw: a dashed hover sets the dash and puts it back", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, hover: { ...HOVER, dashed: true } }, STYLE, SIZE);
    const dashes = calls.filter((call) => call.name === "setLineDash").map((call) => call.values);
    assertEquals(dashes, [[[4, 4]], [[]]]);
    // A solid hover sets no dash at all.
    calls.length = 0;
    overlay.draw({ ...EMPTY, hover: HOVER }, STYLE, SIZE);
    assertEquals(calls.filter((call) => call.name === "setLineDash"), []);
  });
});

Deno.test("overlay hover: a block someone else holds hovers in their color", () => {
  assertEquals(hoverShape(hovering({ holderColor: 0x16a34a }))?.color, 0x16a34a);
});

Deno.test("overlay hover: nothing for a selected or edited block, another tool or no block", () => {
  const cases: Partial<HoverInput>[] = [
    { selected: true },
    { edited: true },
    { selectTool: false },
    { rect: undefined },
  ];
  for (const fields of cases) {
    assertEquals(hoverShape(hovering(fields)), null, JSON.stringify(fields));
  }
});

Deno.test("overlay draw: a selection has no inner line; a hover keeps its halo (ADR-0418)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, outlines: [RECT] }, STYLE, SIZE);
    const strokes = calls.filter((call) => call.name === "rect").map((call) => call.values);
    // The line on the block's outermost pixels, and nothing inside it.
    assertEquals(strokes, [[10.5, 20.5, 99, 49]]);
    assertFalse(
      calls.some((call) =>
        call.name === "set strokeStyle" && call.values[0] === cssColor(STYLE.halo)
      ),
      "no halo",
    );
    calls.length = 0;
    overlay.draw({ ...EMPTY, hover: { rect: RECT, width: 2, color: 0x16a34a } }, STYLE, SIZE);
    const hover = calls.filter((call) => call.name === "rect").map((call) => call.values);
    assertEquals(hover, [[11, 21, 98, 48], [12.5, 22.5, 95, 45]]);
  });
});

Deno.test("overlay draw: a block too small on screen for a halo draws its line alone", () => {
  assertEquals(haloLine({ x: 0.5, y: 0.5, w: 1, h: 1 }, 1), null);
  assertEquals(haloLine({ x: 0.5, y: 0.5, w: 3, h: 3 }, 1), { x: 1.5, y: 1.5, w: 1, h: 1 });
  assertEquals(haloLine({ x: 0, y: 0, w: Number.NaN, h: 3 }, 1), null);
});

Deno.test("overlay: a locked block's badge sits inside its top right corner at every zoom", () => {
  const block = { x: 100, y: 50, w: 200, h: 100 };
  for (const zoom of [0.25, 1, 4]) {
    const badge = lockBadgeRect(block, { x: 0, y: 0, zoom });
    assertEquals([badge.w, badge.h], [LOCK_BADGE_SIZE, LOCK_BADGE_SIZE], String(zoom));
    assertEquals(badge.x, Math.round(300 * zoom - LOCK_BADGE_GAP - LOCK_BADGE_SIZE), String(zoom));
    assertEquals(badge.y, Math.round(50 * zoom + LOCK_BADGE_GAP), String(zoom));
  }
  // Panned, it follows the block on screen.
  const panned = lockBadgeRect(block, { x: 100, y: 50, zoom: 1 });
  assertEquals([panned.x, panned.y], [200 - LOCK_BADGE_GAP - LOCK_BADGE_SIZE, LOCK_BADGE_GAP]);
});

Deno.test("overlay: every badge stays inside its block's bounds, never past its corner", () => {
  // The smallest block that carries a badge, and ordinary and huge ones, at every zoom.
  for (const block of [{ x: 0, y: 0, w: 24, h: 24 }, { x: 100, y: 50, w: 200, h: 100 }]) {
    for (const zoom of [1, 2, 4]) {
      const camera = { x: 0, y: 0, zoom };
      const left = block.x * zoom, top = block.y * zoom;
      const right = (block.x + block.w) * zoom, bottom = (block.y + block.h) * zoom;
      for (const badge of [lockBadgeRect(block, camera), linkBadgeRect(block, camera)]) {
        assert(badge.x >= left && badge.y >= top, JSON.stringify([block, zoom, badge]));
        assert(badge.x + badge.w <= right && badge.y + badge.h <= bottom, JSON.stringify(badge));
      }
    }
  }
  const link = linkBadgeRect({ x: 100, y: 50, w: 200, h: 100 }, { x: 0, y: 0, zoom: 1 });
  assertEquals([link.x, link.y], [
    300 - LOCK_BADGE_GAP - LOCK_BADGE_SIZE,
    150 - LOCK_BADGE_GAP - LOCK_BADGE_SIZE,
  ]);
});

Deno.test("overlay draw: badges draw on a frame with nothing else", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, badges: [RECT, RECT] }, STYLE, {
      width: 200,
      height: 100,
      resolution: 1,
    });
  });
  // Each badge is a disc, an arc, and the icon set's padlock at icon-xs, painted from the table.
  assertEquals(calls.filter((call) => call.name === "arc").length, 2);
  assertEquals(calls.filter((call) => call.name === "fillRect").length, 0);
  const sizes = calls.filter((call) => call.name === "scale").map((call) => call.values[0]);
  assertEquals(sizes, [14 / 960, 14 / 960]);
  assertEquals(LOCK_BADGE_SIZE, 20);
});

Deno.test("overlay draw: a link badge is a disc holding the set's arrow at icon-xs, in the edge color", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, linkBadges: [RECT] }, STYLE, {
      width: 200,
      height: 100,
      resolution: 1,
    });
  });
  assertEquals(calls.filter((call) => call.name === "arc").length, 1);
  assertEquals(calls.filter((call) => call.name === "lineTo").length >= 1, true);
  assertEquals(calls.filter((call) => call.name === "scale").map((call) => call.values[0]), [
    14 / 960,
  ]);
  // No hand-stroked arrow: the disc's edge is the only stroke.
  assertEquals(calls.filter((call) => call.name === "stroke").length, 1);
});

Deno.test("overlay draw: an entered group is a dashed line on its edge, and the dash ends (#189)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, entered: { x: 10, y: 20, w: 100, h: 50 } }, STYLE, SIZE);
    const dashes = calls.filter((call) => call.name === "setLineDash").map((call) => call.values);
    assertEquals(dashes, [[[4, 4]], [[]]]);
    const strokes = calls.filter((call) => call.name === "strokeRect").map((call) => call.values);
    assertEquals(strokes.length, 1);
    assertEquals(strokes[0]?.slice(0, 2), [10.5, 20.5]);
    // Nothing entered draws nothing dashed.
    calls.length = 0;
    overlay.draw({ ...EMPTY, entered: null }, STYLE, SIZE);
    assertEquals(calls.filter((call) => call.name === "setLineDash"), []);
  });
});

Deno.test("overlay draw: find matches are outlined in the find color, the current one heavier (#210)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const found = [{ rect: RECT, current: false }, { rect: RECT, current: true }];
    assertFalse(emptyFrame({ ...EMPTY, found }), "matches alone are a frame to draw");
    overlay.draw({ ...EMPTY, found }, { ...STYLE, find: 0xf59e0b }, SIZE);
    const strokes = calls.filter((call) => call.name === "rect");
    assertEquals(strokes.length, 4, "a halo and a line for each match");
    assertEquals(strokes[0]?.values[0] !== undefined, true);
    // The outline sits outside the block: its box is larger than the block's.
    const [x, , width] = strokes[1]?.values ?? [];
    assert(typeof x === "number" && typeof width === "number" && width > RECT.w);
    assert(x < RECT.x);
  });
});

Deno.test("overlay draw: with no find color the selection's is used, and no matches draw nothing", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, found: [] }, STYLE, SIZE);
    assertEquals(calls.filter((call) => call.name === "rect").length, 0);
    overlay.draw({ ...EMPTY, found: [{ rect: RECT, current: false }] }, STYLE, SIZE);
    assertEquals(calls.filter((call) => call.name === "rect").length, 2);
  });
});

Deno.test("overlay draw: blocks a connector drag crosses are tinted and outlined, and make a frame not empty (#519)", () => {
  assert(emptyFrame({ ...EMPTY, crossed: [] }));
  assertFalse(emptyFrame({ ...EMPTY, crossed: [RECT] }));
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, crossed: [RECT, { x: 300, y: 300, w: 40, h: 40 }] }, STYLE, SIZE);
    assertEquals(calls.filter((call) => call.name === "fillRect").length, 2);
    assertEquals(calls.filter((call) => call.name === "strokeRect").length, 2);
    assertEquals(calls.filter((call) => call.name === "setLineDash"), []);
    const strokes = calls.filter((call) => call.name === "set strokeStyle");
    assertEquals(strokes[0]?.values[0], cssColor(STYLE.selection, 1));
    const widths = calls.filter((call) => call.name === "set lineWidth");
    assertEquals(widths[0]?.values[0], 2);
  });
});

Deno.test("overlay draw: an empty or absent crossed list draws nothing (#519)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, crossed: [], hover: HOVER }, STYLE, SIZE);
    assertEquals(calls.filter((call) => call.name === "fillRect").length, 0);
    // Only the hover's line and its halo.
    assertEquals(calls.filter((call) => call.name === "rect").length, 2);
  });
});

Deno.test("overlay paints: each clear and paint is counted, a skipped empty frame is not (#1312)", () => {
  const { context } = recordingContext();
  withFakeDocument(context, (overlay) => {
    assertEquals(overlay.paints, 0);
    // The first frame sizes the canvas, which clears it: one paint.
    overlay.draw(EMPTY, STYLE, SIZE);
    assertEquals(overlay.paints, 1);
    for (let frame = 0; frame < 10; frame++) overlay.draw(EMPTY, STYLE, SIZE);
    assertEquals(overlay.paints, 1, "empty frames after an empty one cost nothing");
    overlay.draw({ ...EMPTY, box: RECT }, STYLE, SIZE);
    overlay.draw({ ...EMPTY, box: RECT }, STYLE, SIZE);
    assertEquals(overlay.paints, 3, "a frame with something in it paints every time");
    overlay.draw(EMPTY, STYLE, SIZE);
    assertEquals(overlay.paints, 4, "the first empty frame after a drawn one clears it");
  });
});

Deno.test("overlay paints: without a 2D context nothing is painted or counted (#1312)", () => {
  withFakeDocument(null, (overlay) => {
    overlay.draw({ ...EMPTY, box: RECT }, STYLE, SIZE);
    assertEquals(overlay.paints, 0);
  });
});

/**
 * Runs one frame of the scene's loop against `overlay`: what `due` owes is taken, and the overlay
 * is drawn with `frame` only when the plan says so, as the scene's frame does (#1312).
 */
function sceneFrame(
  due: FrameDue,
  overlay: SceneOverlay,
  frame: OverlayFrame,
  asked: readonly FramePart[],
): void {
  for (const part of asked) due.ask(part);
  const plan = due.take();
  if (plan.overlay) overlay.draw(frame, STYLE, SIZE);
}

Deno.test("overlay: a frame asked for only by moving cursors leaves the overlay canvas untouched (#1312)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const due = new FrameDue();
    // Every block selected, as Ctrl+A on the 10,000 block board leaves 2,000 outlines on screen.
    const outlines = Array.from({ length: 2_000 }, (_, index) => ({ ...RECT, x: index * 3 }));
    const selected: OverlayFrame = { ...EMPTY, outlines, box: RECT };
    sceneFrame(due, overlay, selected, ["board"]);
    assertEquals(overlay.paints, 1);
    calls.length = 0;
    // A minute of fifteen writers' cursors moving, every frame, asks for the cursors alone.
    const writers: FramePart[] = Array.from({ length: 15 }, () => "peers");
    for (let frame = 0; frame < 3_600; frame++) sceneFrame(due, overlay, selected, writers);
    assertEquals(calls, [], "not one call on the overlay's canvas");
    assertEquals(overlay.paints, 1);
    // The hover moving among them paints the overlay once, in its own frame.
    sceneFrame(due, overlay, { ...selected, hover: HOVER }, ["peers", "overlay"]);
    assertEquals(overlay.paints, 2);
    assertEquals(calls.filter((call) => call.name === "clearRect").length, 1);
    // A cursor gliding on asks for the next frame alone again: the overlay stays as drawn.
    calls.length = 0;
    sceneFrame(due, overlay, selected, ["peers"]);
    assertEquals(calls, []);
  });
});

/**
 * The paths a frame's lines trace, rectangles and rounded rectangles alike, in drawn order.
 */
function tracedLines(
  calls: readonly Call[],
): { readonly name: string; readonly values: unknown[] }[] {
  return calls.filter((call) => call.name === "rect" || call.name === "roundRect").map((call) => ({
    name: call.name,
    values: [...call.values],
  }));
}

Deno.test("overlay look: an outset kind's line sits 16 px out, a card's on its edge (ADR-0418)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const sticky = { ...RECT, outset: true, radius: 0 };
    const note = { x: 300, y: 20, w: 100, h: 50, outset: false, radius: 14 };
    overlay.draw({ ...EMPTY, outlines: [sticky, note] }, STYLE, SIZE);
  });
  const out = FALLBACK_OVERLAY.selectionOffsetOutset;
  assertEquals(tracedLines(calls), [
    { name: "rect", values: [10 - out + 0.5, 20 - out + 0.5, 100 + out * 2 - 1, 50 + out * 2 - 1] },
    { name: "roundRect", values: [300.5, 20.5, 99, 49, 13.5] },
  ]);
});

Deno.test("overlay look: the box of several rounds every outset line", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, box: RECT, boxOutset: true }, STYLE, SIZE);
  });
  const out = FALLBACK_OVERLAY.selectionOffsetOutset;
  assertEquals(tracedLines(calls)[0]?.values.slice(0, 2), [10 - out + 0.5, 20 - out + 0.5]);
});

Deno.test("overlay look: a locked selection is a muted line", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, outlines: [RECT], locked: true }, STYLE, SIZE);
  });
  const lines = calls.filter((call) => call.name === "set strokeStyle").map((call) =>
    call.values[0]
  );
  assertEquals(lines, [cssColor(STYLE.lockInk)]);
});

Deno.test("overlay look: the hover line follows the block's corners and keeps its halo", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, hover: { ...HOVER, radius: 14 } }, STYLE, SIZE);
  });
  const traced = tracedLines(calls);
  assertEquals(traced.map((line) => line.name), ["roundRect", "roundRect"]);
  assertEquals(traced[0]?.values.at(-1), 13.5);
  assertEquals(traced[1]?.values.at(-1), 12.5, "the halo one step tighter");
});

Deno.test("overlay look: the rotate handle is a 20 px disc edged in handle-stroke, holding the set's arrow", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw({ ...EMPTY, outlines: [RECT], rotateHandle: { x: 0, y: 80 } }, {
      ...STYLE,
      ink: 0x0a0a0a,
    }, SIZE);
  });
  const disc = calls.find((call) => call.name === "arc");
  assertEquals(disc?.values.slice(0, 3), [0, 80, handleRadius(FALLBACK_OVERLAY.rotateHandleSize)]);
  const strokes = calls.filter((call) => call.name === "set strokeStyle").map((call) =>
    call.values[0]
  );
  assert(strokes.includes(cssColor(FALLBACK_OVERLAY.handleStroke)), "the disc's gray edge");
  const fills = calls.filter((call) => call.name === "set fillStyle").map((call) => call.values[0]);
  assert(fills.includes(cssColor(0x0a0a0a)), "the arrow in the card's ink");
  assertEquals(FALLBACK_OVERLAY.rotateHandleSize, 20);
  assert(calls.some((call) => call.name === "scale" && call.values[0] === 14 / 960), "icon-xs");
});

Deno.test("overlay look: hostile radii and offsets in outlines draw a sane line or none", () => {
  for (const edge of NUMERIC_EDGES) {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay) => {
      overlay.draw({ ...EMPTY, outlines: [{ ...RECT, radius: edge, outset: true }] }, STYLE, SIZE);
    });
    for (const line of tracedLines(calls)) {
      assert(line.values.every((value) => typeof value === "number" && Number.isFinite(value)));
    }
  }
});

Deno.test("overlay highlight: a find ring follows the block's corners, the current one wider", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    overlay.draw(
      {
        ...EMPTY,
        found: [{ rect: RECT, current: false, radius: 14 }, {
          rect: RECT,
          current: true,
          radius: 14,
        }],
      },
      STYLE,
      SIZE,
    );
  });
  const rings = calls.filter((call) => call.name === "roundRect").map((call) => call.values);
  assertEquals(rings.length, 4, "a halo and a line for each");
  const marks = FALLBACK_OVERLAY;
  // The ring's middle sits the gap plus half its width out, its corner the block's plus that.
  const out = marks.findRingGap + marks.findRingWidth / 2;
  assertEquals(
    rings[0]?.[0],
    10 - marks.findRingGap - marks.findRingWidth + marks.findRingWidth / 2,
  );
  assertEquals(rings[0]?.[4], 14 + out);
  const widths = calls.filter((call) => call.name === "set lineWidth").map((call) =>
    call.values[0]
  );
  assert(widths.includes(marks.findRingWidthCurrent), "the current match wider");
});

Deno.test("overlay highlight: a hold carries the same chip as a selection, an agent's its mark", () => {
  const draw = (agent: boolean) => {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay) => {
      overlay.draw(
        {
          ...EMPTY,
          locks: [{ rect: RECT, color: 0xc2361a, name: "Scout", ...(agent ? { agent } : {}) }],
          breath: 0.5,
        },
        STYLE,
        SIZE,
      );
    });
    return calls;
  };
  const person = draw(false);
  const agent = draw(true);
  // The name sits on a filled, fully rounded chip, never as bare text.
  assert(person.some((call) => call.name === "roundRect"), "a chip");
  assertEquals(person.filter((call) => call.name === "fillText").map((call) => call.values[0]), [
    "Scout",
  ]);
  // The agent's chip starts with its mark, and its outline breathes.
  assert(agent.filter((call) => call.name === "arc").length >= 2, "the agent mark's eyes");
  const alphas = agent.filter((call) => call.name === "set globalAlpha").map((call) =>
    call.values[0]
  );
  assert(alphas.includes(0.5), "the outline at the breath's alpha");
  const personAlphas = person.filter((call) => call.name === "set globalAlpha").map((call) =>
    call.values[0]
  );
  assertFalse(personAlphas.includes(0.5), "a person's hold never breathes");
});

Deno.test("overlay highlight: a hostile name on a hold is cut and drawn as text", () => {
  for (
    const name of [
      ...TEXT_EDGES,
      "x".repeat(10_000),
      `${String.fromCharCode(0x202e)}evil${String.fromCharCode(0x202c)}`,
      "<script>1</script>",
    ]
  ) {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay) => {
      overlay.draw(
        { ...EMPTY, locks: [{ rect: RECT, color: 0x16a34a, name, agent: true }] },
        STYLE,
        SIZE,
      );
    });
    for (const call of calls.filter((each) => each.name === "fillText")) {
      const text = call.values[0];
      assert(typeof text === "string" && text.length <= 80, JSON.stringify(name.slice(0, 20)));
    }
  }
});

Deno.test("overlay draw: an equal gap's size sits on a card pill in the guide's color (#1818)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const spacing = [{ axis: "x" as const, gap: 64, gaps: [{ from: 100, to: 200, at: 25 }] }];
    overlay.draw({ ...EMPTY, spacing }, { ...STYLE, card: 0xffffff, mono: "DM Mono" }, SIZE);
  });
  const fonts = calls.filter((call) => call.name === "set font").map((call) => call.values[0]);
  assert(fonts.includes("500 12px DM Mono"), "text-mono-small");
  const order = calls.map((call) =>
    call.name === "set fillStyle" ? `fill ${call.values[0]}` : call.name
  );
  const pill = order.indexOf(`fill ${cssColor(0xffffff)}`);
  const text = order.indexOf("fillText");
  assert(pill >= 0 && pill < text, "the pill under the size");
  assert(calls.some((call) => call.name === "roundRect" && call.values[4] === 6), "radius-sm");
});

Deno.test("overlay draw: a same-size mark measures each block with a line and ticks and writes no number (#1818)", () => {
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const resized = { x: 0, y: 0, w: 100, h: 40 };
    const sizes = [{
      axis: "x" as const,
      size: 100,
      boxes: [resized, { x: 300, y: 200, w: 100, h: 60 }],
    }];
    overlay.draw({ ...EMPTY, sizes }, STYLE, SIZE);
    const words = calls.filter((call) => call.name === "fillText").map((call) => call.values[0]);
    assertEquals(words, [], "the resize readout names the size, the guide does not");
    // A line under each block, 8 pixels below its bottom edge.
    const lines = calls.filter((call) => call.name === "moveTo").map((call) => call.values[1]);
    assert(lines.includes(48.5), "under the resized block");
    assert(lines.includes(268.5), "under the other block");
  });
});

Deno.test("overlay draw: a frame with only a same-size mark is not empty, and a hostile one draws nothing wrong (#1818)", () => {
  assertEquals(emptyFrame({ ...EMPTY, sizes: [] }), true);
  const sizes = [{ axis: "y" as const, size: 5, boxes: [{ x: 0, y: 0, w: 1, h: 5 }] }];
  assertEquals(emptyFrame({ ...EMPTY, sizes }), false);
  const { context, calls } = recordingContext();
  withFakeDocument(context, (overlay) => {
    const hostile = [{
      axis: "x" as const,
      size: Number.NaN,
      boxes: [{ x: Number.NaN, y: 0, w: Number.POSITIVE_INFINITY, h: 1 }],
    }];
    overlay.draw({ ...EMPTY, sizes: hostile }, STYLE, SIZE);
  });
  assert(
    calls.every((call) =>
      call.values.every((value) =>
        typeof value !== "number" || Number.isFinite(value) || call.name === "fillText"
      )
    ),
  );
});

Deno.test("overlay chip focus: the keyboard's ring round a chip is a halo under a line in the selection color (#1914)", () => {
  const draw = (chipFocus: Rect | null | undefined) => {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay) => {
      overlay.draw(
        {
          ...EMPTY,
          locks: [{ rect: RECT, color: 0xc2361a, name: "Scout", agent: true }],
          ...(chipFocus === undefined ? {} : { chipFocus }),
        },
        STYLE,
        SIZE,
      );
    });
    return calls;
  };
  const chip = { x: 100, y: 50, w: 80, h: 20 };
  const ringed = draw(chip).filter((call) => call.name === "roundRect").map((call) => call.values);
  const plain = draw(null).filter((call) => call.name === "roundRect").map((call) => call.values);
  // One more rounded rectangle than a hold alone, stroked twice (the halo under the line): fully
  // rounded and 4 px (the gap and half the line) outside the chip.
  assertEquals(ringed.length, plain.length + 1);
  assertEquals(ringed.slice(-1), [[96, 46, 88, 28, 14]]);
  const widths = draw(chip).filter((call) => call.name === "set lineWidth").map((call) =>
    call.values[0]
  );
  assertEquals(widths.slice(-2), [4, 2]);
  // Absent, null and a rectangle that is no numbers draw nothing more.
  assertEquals(draw(undefined).filter((call) => call.name === "roundRect").length, plain.length);
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    const drawn = draw({ ...chip, x: edge }).filter((call) => call.name === "roundRect").length;
    assertEquals(drawn, plain.length, `an x of ${edge}`);
  }
});

Deno.test("overlay draw: a hold's name chip stands higher by chipRaise so a header stays readable", () => {
  const chipTops = (chipRaise: number | undefined): number[] => {
    const { context, calls } = recordingContext();
    withFakeDocument(context, (overlay) => {
      const lock = {
        rect: RECT,
        color: 0xc2361a,
        name: "Scout",
        agent: true,
        ...(chipRaise === undefined ? {} : { chipRaise }),
      };
      overlay.draw({ ...EMPTY, locks: [lock] }, STYLE, SIZE);
    });
    return calls.filter((call) => call.name === "roundRect").map((call) => Number(call.values[1]));
  };
  const plain = chipTops(undefined);
  assert(plain.length > 0, "the chip is drawn");
  assertEquals(chipTops(0), plain);
  assertEquals(chipTops(40), plain.map((top) => top - 40));
  // A hostile raise is never drawn at NaN: the chip is as if it had none.
  assertEquals(chipTops(Number.NaN).every(Number.isFinite), true);
});
