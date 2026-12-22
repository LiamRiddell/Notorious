/**
 * @module
 * The image of the selection (#197): its size (the bounds, 16 units round them, twice the board's
 * scale, at most 8,192 pixels a side), the pen that paints a kind's shape into a 2D canvas as Pixi
 * would, the order and the slices it paints in, and its PNG. Hostile sizes, right-to-left text,
 * emoji and script-shaped text are painted as they are, or held to the limits.
 */
import "#sticky-drawing";
import "./frameStandInJoined.ts";
import { assert, assertEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import {
  DEFAULT_CAPS,
  NO_STYLE,
  pathBetween,
  resolveConnectorStyle,
} from "@notorious/model/blocks";
import { clipRectsOf } from "../src/connectorClip.ts";
import type { ConnectorPath } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import {
  blocksBounds,
  CanvasPen,
  cssHex,
  fontUses,
  type ImageCanvas,
  imageClips,
  type ImageContext,
  imageFrameClips,
  imageSize,
  MAX_IMAGE_SIDE,
  paintBlock,
  paintOrder,
  paintPin,
  placeBlock,
  SelectionPainter,
  selectionPng,
} from "../src/selectionImage.ts";

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Flights",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("selection image: the faces to load are the blocks' own, with the text painted in each", () => {
  const theme = FALLBACK_THEME;
  const written = block({ id: "w", text: "Привет", style: { fontFamily: "caveat" } });
  const plain = block({ id: "p", text: "hello" });
  const uses = fontUses({ blocks: [written, plain], paths: [], theme });
  const caveat = uses.find((use) => use.family.startsWith('"Caveat"'));
  assertEquals(caveat?.text, "Привет");
  assert(uses.some((use) => use.family === theme.fontCanvas && use.text === "hello"));
  assertEquals(fontUses({ blocks: [], paths: [], theme }), []);
  // A typeface a newer build wrote is drawn in the canvas face, so that is the one to load.
  const newer = block({ text: "x", style: JSON.parse('{"fontFamily":"from-the-future"}') });
  assertEquals(fontUses({ blocks: [newer], paths: [], theme }).map((use) => use.family), [
    theme.fontCanvas,
  ]);
});

/**
 * A 2D context that records each call it is given, as text.
 */
function recordingContext(): ImageContext & { readonly calls: string[] } {
  const calls: string[] = [];
  const call = (name: string) => (...values: unknown[]) =>
    void calls.push(`${name}(${values.map((value) => String(value)).join(",")})`);
  // The fields a painter sets, kept as set; each call recorded.
  return {
    calls,
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "top",
    beginPath: call("beginPath"),
    closePath: call("closePath"),
    moveTo: call("moveTo"),
    lineTo: call("lineTo"),
    quadraticCurveTo: call("quadraticCurveTo"),
    bezierCurveTo: call("bezierCurveTo"),
    rect: call("rect"),
    roundRect: call("roundRect"),
    arc: call("arc"),
    ellipse: call("ellipse"),
    fill: call("fill"),
    stroke: call("stroke"),
    fillRect: call("fillRect"),
    fillText: call("fillText"),
    // Every character eight pixels wide, as a monospace font at its size.
    measureText: (text: string) => ({ width: text.length * 8 }),
    save: call("save"),
    restore: call("restore"),
    translate: call("translate"),
    rotate: call("rotate"),
    scale: call("scale"),
    clip: call("clip"),
  };
}

Deno.test("selection image: a turned block is painted turned about its middle (ADR-0104)", () => {
  const context = recordingContext();
  placeBlock(context, block({ x: 0, y: 0, w: 200, h: 100, rotation: 90 }));
  const turned = context.calls.filter((call) => /^(translate|rotate)\(/.test(call));
  assertEquals(turned[0], "translate(100,50)");
  assert(turned[1]?.startsWith("rotate(1.5707"), turned[1]);
  assertEquals(turned[2], "translate(-100,-50)");
  const upright = recordingContext();
  placeBlock(upright, block({ x: 5, y: 6, rotation: 360 }));
  assertEquals(upright.calls, ["translate(5,6)"]);
});

Deno.test("selection image: the bounds, 16 round them, at twice the scale", () => {
  const bounds = blocksBounds([block(), block({ id: "b2", x: 300, y: 50 })]);
  assertEquals(bounds, { x: 0, y: 0, w: 520, h: 250 });
  assertEquals(imageSize({ x: 0, y: 0, w: 520, h: 250 }), {
    width: 1104,
    height: 564,
    scale: 2,
    area: { x: -16, y: -16, w: 552, h: 282 },
    scaledDown: false,
  });
  // A 1 by 1 block, at the scales an agent may ask for.
  assertEquals([
    imageSize({ x: 0, y: 0, w: 1, h: 1 }, 1).width,
    imageSize({ x: 0, y: 0, w: 1, h: 1 }, 3).width,
  ], [33, 99]);
  // A million units wide is scaled down to 8,192 pixels, and says so.
  const wide = imageSize({ x: 0, y: 0, w: 1e6, h: 10 });
  assertEquals([wide.width, wide.scaledDown], [MAX_IMAGE_SIDE, true]);
  assert(wide.height >= 1);
  // Nothing to bound, and sizes that are not numbers.
  assertEquals(blocksBounds([]), null);
  assertEquals(blocksBounds([block({ x: Number.NaN })]), null);
  for (const scale of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(imageSize({ x: 0, y: 0, w: 10, h: 10 }, scale).scale, 2, String(scale));
  }
});

Deno.test("selection image: colors as CSS writes them, held to the range", () => {
  assertEquals(cssHex(0), "#000000");
  assertEquals(cssHex(0xfff8e1), "#fff8e1");
  assertEquals(cssHex(-1), "#000000");
  assertEquals(cssHex(0x1000000), "#ffffff");
  assertEquals(cssHex(Number.NaN), "#000000");
});

Deno.test("selection image: the pen paints a shape's path as Pixi does", () => {
  const context = recordingContext();
  const pen = new CanvasPen(context);
  pen.roundRect(0, 0, 100, 40, 99).fill({ color: 0xff0000, alpha: 0.5 }).stroke({
    width: 2,
    color: 0x00ff00,
  });
  pen.poly([0, 0, 10, 0, 10, 10], true).fill({ color: 0 });
  pen.moveTo(0, 0).lineTo(5, 5).moveTo(6, 6).lineTo(9, 9).stroke({
    width: 1,
    color: 0,
    cap: "round",
  });
  pen.circle(5, 5, 3).ellipse(20, 20, 4, 2).fill({ color: 0 });
  assertEquals(context.calls, [
    "beginPath()",
    // The corner is held to half the shorter side.
    "roundRect(0,0,100,40,20)",
    "fill()",
    "stroke()",
    "beginPath()",
    "moveTo(0,0)",
    "lineTo(10,0)",
    "lineTo(10,10)",
    "closePath()",
    "fill()",
    "beginPath()",
    "moveTo(0,0)",
    "lineTo(5,5)",
    "moveTo(6,6)",
    "lineTo(9,9)",
    "stroke()",
    "beginPath()",
    "moveTo(8,5)",
    `arc(5,5,3,0,${Math.PI * 2})`,
    "moveTo(24,20)",
    `ellipse(20,20,4,2,0,0,${Math.PI * 2})`,
    "fill()",
  ]);
  assertEquals([context.lineCap, context.lineWidth], ["round", 1]);
});

Deno.test("selection image: frames under the rest, each band in its stacking order", () => {
  const order = paintOrder([
    block({ id: "top", z: "c" }),
    block({ id: "frame", kind: "frame", z: "z" }),
    block({ id: "bottom", z: "a" }),
  ]);
  assertEquals(order.map((one) => one.id), ["frame", "bottom", "top"]);
});

Deno.test("selection image: painted a slice at a time; the connectors after the frames", () => {
  const context = recordingContext();
  const blocks = [
    block({ id: "s1", z: "a" }),
    block({ id: "s2", x: 300, z: "b" }),
    block({ id: "f1", kind: "frame", x: -50, y: -50, w: 700, h: 400, z: "a" }),
  ];
  const path: ConnectorPath = {
    start: { x: 220, y: 100 },
    end: { x: 300, y: 100 },
    lineStart: { x: 220, y: 100 },
    lineEnd: { x: 290, y: 100 },
    via: [],
    line: [{ x: 220, y: 100 }, { x: 290, y: 100 }],
    runs: null,
    caps: [{
      solid: [[{ x: 300, y: 100 }, { x: 290, y: 95 }, { x: 290, y: 105 }]],
      hollow: [],
      strokes: [],
    }],
    width: 2,
    angle: 0,
    bounds: { x: 220, y: 95, w: 80, h: 10 },
  };
  const size = imageSize(blocksBounds(blocks) ?? { x: 0, y: 0, w: 1, h: 1 });
  const painter = new SelectionPainter(
    context,
    { blocks, paths: [{ path, style: resolveConnectorStyle(undefined) }], theme: FALLBACK_THEME },
    size,
  );
  // A clock that moves past the budget at every reading: one block a slice.
  let now = 0;
  const clock = () => (now += 10);
  let slices = 0;
  while (!painter.paint(4, clock)) slices++;
  assert(slices >= 2, `painted in ${slices + 1} slices`);
  const calls = context.calls;
  // The background goes in bands that meet and cover the whole picture, before any block (#3484).
  const bands = calls.filter((entry) => entry.startsWith("fillRect(0,")).slice(0, 8);
  let row = 0;
  for (const band of bands) {
    const [y, width, rows] = band.slice("fillRect(0,".length, -1).split(",").map(Number);
    if (row >= size.height) break;
    assertEquals(y, row);
    assertEquals(width, size.width);
    row += rows ?? 0;
  }
  assertEquals(row, size.height);
  assertEquals(calls[0], `fillRect(0,0,${size.width},128)`);
  assertEquals(context.fillStyle !== "", true);
  // The frame first, then the line, then the stickies.
  const translations = calls.filter((entry) => entry.startsWith("translate("));
  assertEquals(translations.slice(1), ["translate(-50,-50)", "translate(0,0)", "translate(300,0)"]);
  const lineAt = calls.indexOf("moveTo(220,100)");
  assert(lineAt > calls.indexOf("translate(-50,-50)") && lineAt < calls.indexOf("translate(0,0)"));
  assert(calls.some((entry) => entry.startsWith("fillText(Flights")), "the text painted");
});

Deno.test("selection image: right to left, emoji and script-shaped text are painted as they are", () => {
  for (const text of ["שלום", "\u{1F600} trip", ...TEXT_EDGES.slice(8, 12)]) {
    const context = recordingContext();
    const painter = new SelectionPainter(
      context,
      { blocks: [block({ text })], paths: [], theme: FALLBACK_THEME },
      imageSize({ x: 0, y: 0, w: 220, h: 200 }),
    );
    painter.paint(Number.POSITIVE_INFINITY);
    assert(painter.done);
    const painted = context.calls.filter((entry) => entry.startsWith("fillText(")).join(" ");
    // The fit may wrap the words onto lines of their own (ADR-0442); each word is painted whole.
    const words = (text.split("\n")[0] ?? "").split(" ").filter((word) => word.trim() !== "");
    for (const word of words) assert(painted.includes(word.slice(0, 4)), `${text}: ${word}`);
  }
});

Deno.test("selection image: the PNG of the blocks, none for no blocks or no canvas", async () => {
  // A canvas whose PNG names its size, and frames counted as the painting waits for them.
  const context = recordingContext();
  const canvas = (width: number, height: number): ImageCanvas => ({
    context,
    png: () => Promise.resolve(new Blob([`${width}x${height}`], { type: "image/png" })),
  });
  let frames = 0;
  const nextFrame = () => {
    frames++;
    return Promise.resolve();
  };
  const blocks = Array.from(
    { length: 300 },
    (_, index) => block({ id: `b${index}`, x: index * 10 }),
  );
  const made = await selectionPng({ blocks, paths: [], theme: FALLBACK_THEME }, {
    nextFrame,
    canvas,
  });
  assertEquals(await made?.png.text(), "6484x464");
  assertEquals(made?.size.scaledDown, false);
  const none = await selectionPng({ blocks: [], paths: [], theme: FALLBACK_THEME }, {
    nextFrame,
    canvas,
  });
  assertEquals(none, null);
  const nowhere = await selectionPng(
    { blocks, paths: [], theme: FALLBACK_THEME },
    { nextFrame, canvas: () => null },
  );
  assertEquals(nowhere, null);
  assert(frames >= 0);
});

Deno.test("selection image: a clipping frame cuts what it holds off at its edges (#134)", () => {
  const frame = block({ id: "f1", kind: "frame", x: 0, y: 0, w: 400, h: 300, clip: true });
  const inside = block({ id: "in", x: 10, y: 10, parent: "f1" });
  const over = block({ id: "over", x: 300, y: 10, parent: "f1" });
  const out = block({ id: "out", x: 500, y: 10, parent: "f1" });
  const loose = block({ id: "loose", x: 300, y: 10 });
  const clips = imageClips([frame, inside, over, out, loose]);
  // A block wholly inside or outside any clipping frame shows whole and is not listed.
  assertEquals([...clips.keys()].sort(), ["out", "over"]);
  assertEquals(clips.get("over"), { x: 300, y: 10, w: 100, h: 200 });
  assertEquals(clips.get("out"), null);
  // Painted, the block crossing the edge is clipped and the one outside is not painted at all.
  const context = recordingContext();
  const size = imageSize(blocksBounds([frame, over, out]) ?? { x: 0, y: 0, w: 1, h: 1 });
  const painter = new SelectionPainter(
    context,
    { blocks: [frame, over, out], paths: [], theme: FALLBACK_THEME },
    size,
  );
  for (let slice = 0; slice < 100 && !painter.paint(); slice++) continue;
  assert(context.calls.includes("rect(300,10,100,200)"), "the block crossing the edge clipped");
  assertEquals(context.calls.filter((call) => call === "translate(500,10)").length, 0);
});

Deno.test("selection image: a loop in the frames and a missing frame are read safely", () => {
  const first = block({ id: "a", kind: "frame", w: 100, h: 100, parent: "b", clip: true });
  const second = block({ id: "b", kind: "frame", w: 50, h: 50, parent: "a", clip: true });
  const card = block({ id: "c", w: 80, h: 80, parent: "a" });
  const orphan = block({ id: "d", parent: "gone" });
  const clips = imageClips([first, second, card, orphan]);
  assertEquals(clips.get("c"), { x: 0, y: 0, w: 50, h: 50 });
  assertEquals(clips.has("d"), false);
});

Deno.test("selection image: a collapsed card is painted whole, its body and its full size (#769)", () => {
  const paint = (collapsed: boolean, title = "Trip") => {
    const context = recordingContext();
    const note = block({
      kind: "note",
      h: 240,
      title,
      text: "Flights\nHotel\nTrain",
      collapsed,
    });
    const painter = new SelectionPainter(
      context,
      { blocks: [note], paths: [], theme: FALLBACK_THEME },
      imageSize(blocksBounds([note]) ?? { x: 0, y: 0, w: 1, h: 1 }),
    );
    painter.paint(Number.POSITIVE_INFINITY);
    return context.calls;
  };
  const collapsed = paint(true);
  for (const line of ["Flights", "Hotel", "Train"]) {
    assert(collapsed.some((entry) => entry.startsWith(`fillText(${line},`)), line);
  }
  // The same image as the card expanded: collapse is never a way to leave content out.
  assertEquals(collapsed, paint(false));
  // An untitled card keeps no title in its image: the header's title from its text is not drawn.
  assertEquals(paint(true, ""), paint(false, ""));
  assertEquals(blocksBounds([block({ collapsed: true, h: 240 })])?.h, 240);
});

Deno.test("selection image: a collapsed table is painted whole, its grid and its full size (#1507)", () => {
  const paint = (collapsed: boolean) => {
    const context = recordingContext();
    const table = block({
      kind: "table",
      h: 300,
      title: "Trip",
      text: "",
      collapsed,
      table: {
        columns: [{ id: "a", name: "Place", type: "text", order: "V1" }],
        rows: [
          { id: "r1", order: "V1", cells: { a: "Lisbon" } },
          { id: "r2", order: "V2", cells: { a: "Porto" } },
        ],
      },
    });
    const painter = new SelectionPainter(
      context,
      { blocks: [table], paths: [], theme: FALLBACK_THEME },
      imageSize(blocksBounds([table]) ?? { x: 0, y: 0, w: 1, h: 1 }),
    );
    painter.paint(Number.POSITIVE_INFINITY);
    return context.calls;
  };
  const collapsed = paint(true);
  // The image of a folded table is the open table's: collapse never leaves a row out of it.
  assertEquals(collapsed, paint(false));
  assert(collapsed.length > 0);
  assertEquals(blocksBounds([block({ kind: "table", collapsed: true, h: 300 })])?.h, 300);
});

Deno.test("selection image: comment pins go over everything, inside the picture only, 28 pixels across (#208)", () => {
  const context = recordingContext();
  const blocks = [block({ id: "s1", z: "a" })];
  const size = imageSize(blocksBounds(blocks) ?? { x: 0, y: 0, w: 1, h: 1 }, 2);
  const pins = [
    { x: 100, y: 100, text: "AB" },
    { x: 99_999, y: 99_999, text: "Far" },
  ];
  const painter = new SelectionPainter(context, {
    blocks,
    paths: [],
    pins,
    theme: FALLBACK_THEME,
  }, size);
  while (!painter.paint()) { /* until painted */ }
  const calls = context.calls;
  const pinAt = calls.findIndex((entry) => entry.startsWith("fillText(AB,"));
  const textAt = calls.findIndex((entry) => entry.startsWith("fillText(Flights"));
  const texts = calls.filter((entry) => entry.startsWith("fillText")).join(" ");
  assert(pinAt > textAt && textAt >= 0, `the pin after the text: ${texts}`);
  // 28 pixels at 2 pixels a board unit is 14 units, its pointed corner on the point.
  assert(calls.includes("translate(100,86)"), calls.join(" "));
  assert(calls.includes("roundRect(0,0,14,14,7,7,7,0)"), calls.join(" "));
  assertEquals(calls.some((entry) => entry.startsWith("fillText(Fa")), false, "outside, none");
});

Deno.test("selection image: no pins unless given, and a pin with no number paints nothing", () => {
  const plain = recordingContext();
  const blocks = [block({ id: "s1" })];
  const size = imageSize(blocksBounds(blocks) ?? { x: 0, y: 0, w: 1, h: 1 });
  const painter = new SelectionPainter(plain, { blocks, paths: [], theme: FALLBACK_THEME }, size);
  while (!painter.paint()) { /* until painted */ }
  assertEquals(plain.calls.some((entry) => entry.startsWith("roundRect(0,0,14")), false);
  const odd = recordingContext();
  paintPin(odd, { x: Number.NaN, y: 0, text: "X" }, FALLBACK_THEME, 2);
  paintPin(odd, { x: 0, y: 0, text: "X" }, FALLBACK_THEME, 0);
  assertEquals(odd.calls, []);
});

Deno.test("selection image: a line with an end in a clipping frame is cut to it (#1102)", () => {
  // A clipping frame holds one card; a line runs from it to a card outside, far to the right.
  const frame = block({ id: "f1", kind: "frame", x: 0, y: 0, w: 300, h: 300, clip: true });
  const inside = block({ id: "in", x: 10, y: 100, w: 20, h: 20, parent: "f1" });
  const far = block({ id: "far", x: 600, y: 100, w: 20, h: 20 });
  const path = pathBetween({ x: 30, y: 110 }, { x: 600, y: 110 }, 2, DEFAULT_CAPS);
  assert(path !== null);
  const clip = clipRectsOf(["in", "far"], imageFrameClips([frame, inside, far]));
  assertEquals(clip, [{ x: 0, y: 0, w: 300, h: 300 }]);
  const paintOf = (clipped: typeof clip) => {
    const context = recordingContext();
    const blocks = [frame, inside, far];
    const painter = new SelectionPainter(
      context,
      {
        blocks,
        paths: [{
          path,
          style: resolveConnectorStyle(undefined),
          ...(clipped === null ? {} : { clip: clipped }),
        }],
        theme: FALLBACK_THEME,
      },
      imageSize(blocksBounds(blocks) ?? { x: 0, y: 0, w: 1, h: 1 }),
    );
    painter.paint(Number.POSITIVE_INFINITY);
    return context.calls;
  };
  const cut = paintOf(clip);
  const whole = paintOf(null);
  assert(whole.some((call) => call.startsWith("lineTo(5")), "the whole line runs on");
  assert(cut.includes("lineTo(300,110)"), "the cut line stops at the frame's edge");
  assertEquals(cut.some((call) => call.startsWith("lineTo(5")), false);
});

Deno.test("selection image: frame clips of blocks are read safely (#1102)", () => {
  const first = block({ id: "a", kind: "frame", w: 100, h: 100, parent: "b", clip: true });
  const second = block({ id: "b", kind: "frame", x: 500, w: 50, h: 50, parent: "a", clip: true });
  const card = block({ id: "c", w: 80, h: 80, parent: "a" });
  const clipOf = imageFrameClips([first, second, card, block({ id: "d", parent: "gone" })]);
  // A loop in the frames is walked once, and frames that share no area leave no room.
  assertEquals(clipOf("c")?.w, 0);
  assertEquals(clipOf("d"), null);
  assertEquals(clipOf("missing"), null);
  assertEquals(clipOf("__proto__"), null);
});

/**
 * A link card and a board link given a title the export paints, with the theme's own fonts changed
 * to `family` so Pixi's measure of them is not one a test before this one cached.
 */
function titledBlocks(): readonly SceneBlock[] {
  const link = { state: "ok" as const, name: "Budget", project: null, preview: null };
  return [
    block({
      id: "c",
      kind: "linkCard",
      w: 322,
      h: 258,
      title: "Ferry times",
      href: "https://e.com",
    }),
    block({ id: "l", kind: "boardLink", w: 322, h: 258, link }),
  ];
}

/**
 * The y each titled block's drawing gives its title (the board's) and the y its export fills it at,
 * with the fonts measured as given: Pixi's texture lies 2.5 over its font box (ascent 12.5 over ink
 * ascent 10), and the export's context measures its font box 1.5 over its em box. With `measured`
 * false nothing is measured. The theme's canvas font is `family`, so Pixi's measure of it is not one
 * an earlier test cached.
 */
function titleTops(
  measured: boolean,
  family: string,
): Map<string, { readonly board: number; readonly exported: number }> {
  const real = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
  if (measured) {
    class FakeCanvas {
      getContext() {
        return {
          font: "",
          textBaseline: "alphabetic",
          measureText: () => ({
            width: 8,
            fontBoundingBoxAscent: 12.5,
            fontBoundingBoxDescent: 3.5,
            actualBoundingBoxAscent: 10,
          }),
        };
      }
    }
    Object.defineProperty(globalThis, "OffscreenCanvas", { value: FakeCanvas, configurable: true });
  }
  try {
    // Each block is painted on a recording context, and the y of its first fillText is read back.
    const theme = { ...FALLBACK_THEME, fontCanvas: family };
    const tops = new Map<string, { readonly board: number; readonly exported: number }>();
    for (const titled of titledBlocks()) {
      const context = recordingContext();
      context.measureText = (text: string) => ({
        width: text.length * 8,
        ...(measured ? { fontBoundingBoxAscent: 1.5, fontBoundingBoxDescent: 3.5 } : {}),
      });
      paintBlock(context, titled, theme);
      const fill = context.calls.find((call) => call.startsWith("fillText("));
      const board = drawingOf(titled.kind).textLook(titled, theme).title?.y ?? Number.NaN;
      tops.set(titled.id, { board, exported: Number(fill?.slice(0, -1).split(",").at(-1)) });
    }
    return tops;
  } finally {
    if (real === undefined) Reflect.deleteProperty(globalThis, "OffscreenCanvas");
    else Object.defineProperty(globalThis, "OffscreenCanvas", real);
  }
}

Deno.test("selection image: an exported title starts its font box where the board's does, a link card and a board link", () => {
  // Unmeasured (no canvas): the export fills each title at the drawing's own y.
  const plain = titleTops(false, "ExportPlain, sans-serif");
  for (const id of ["c", "l"]) {
    assertEquals(plain.get(id)?.exported, plain.get(id)?.board, id);
  }
  // Measured: the board's y puts Pixi's texture 2.5 over the font box, the export's em box is 1.5
  // under its own, so the export fills 1 unit higher than the board's y (font boxes meet).
  const measured = titleTops(true, "ExportMeasured, sans-serif");
  for (const id of ["c", "l"]) {
    assertEquals(measured.get(id)?.exported, (measured.get(id)?.board ?? Number.NaN) - 1, id);
  }
  // The values themselves: the link card's title y is 61 at the fallback tokens plus the 2.5.
  assertEquals(measured.get("c")?.board, (plain.get("c")?.board ?? Number.NaN) + 2.5);
  assertEquals(measured.get("c")?.exported, (plain.get("c")?.board ?? Number.NaN) + 1.5);
});

Deno.test("selection image: a tall picture's background goes in bands, a slice of them at a time, and covers every row once (#3484)", () => {
  const size = imageSize({ x: 0, y: 0, w: 30_000, h: 30_000 });
  assertEquals(size.height, 8_192);
  const context = recordingContext();
  const painter = new SelectionPainter(
    context,
    { blocks: [block({ x: 100, y: 100 })], paths: [], theme: FALLBACK_THEME },
    size,
  );
  // A clock past the budget at every reading: one band a slice, and the painting begins after them.
  let now = 0;
  let slices = 0;
  while (!painter.paint(4, () => (now += 10))) slices++;
  const rows = context.calls.filter((entry) => entry.startsWith("fillRect(0,"));
  const background = rows.slice(0, 64);
  assertEquals(background.length, 64, "8,192 rows in bands of 128");
  assertEquals(background[0], `fillRect(0,0,${size.width},128)`);
  assertEquals(background[63], `fillRect(0,8064,${size.width},128)`);
  assert(slices >= 64, `the background alone took ${slices} slices`);
  const firstScale = context.calls.findIndex((entry) => entry.startsWith("scale("));
  assert(firstScale > context.calls.indexOf(background[63] ?? ""), "the blocks come after it");
});

Deno.test("selection image: a transparent picture fills no background, and a budget of nothing still finishes", () => {
  const size = imageSize({ x: 0, y: 0, w: 4_000, h: 4_000 });
  const transparent = recordingContext();
  const first = new SelectionPainter(
    transparent,
    { blocks: [block()], paths: [], theme: FALLBACK_THEME, transparent: true },
    size,
  );
  while (!first.paint()) continue;
  assertEquals(transparent.calls.filter((entry) => entry.startsWith("fillRect(")).length, 0);
  const hurried = recordingContext();
  const second = new SelectionPainter(
    hurried,
    { blocks: [block()], paths: [], theme: FALLBACK_THEME },
    size,
  );
  let guard = 0;
  while (!second.paint(0, () => 0) && guard++ < 10_000) continue;
  assert(second.done, "every slice makes progress, so the painting ends");
  const bands = hurried.calls.filter((entry) => entry.startsWith("fillRect(0,"));
  assertEquals(bands.length, Math.ceil(size.height / 128) + 0, "every row filled once");
});

Deno.test("selection image: a label with no connector to sit on is not painted, as before the lines were chunked (#3484)", () => {
  const context = recordingContext();
  const blocks = [block({ id: "s1", z: "a" })];
  const size = imageSize(blocksBounds(blocks) ?? { x: 0, y: 0, w: 1, h: 1 });
  const label = {
    key: "c l",
    connector: "c",
    label: "l",
    text: "Orphan label",
    size: 16,
    color: "auto",
    x: 10,
    y: 10,
    angle: 0,
  };
  const painter = new SelectionPainter(
    context,
    { blocks, paths: [], labels: [label], theme: FALLBACK_THEME },
    size,
  );
  while (!painter.paint(4, () => 0)) continue;
  assertEquals(context.calls.some((entry) => entry.startsWith("fillText(Orphan")), false);
});

Deno.test("selection image: a frame's name band above it is inside the bounds", () => {
  const frame = block({ id: "f", kind: "frame", x: 100, y: 200, w: 300, h: 200 });
  const band = drawingOf("frame").nameLabel?.band ?? 0;
  assert(band > 0);
  assertEquals(blocksBounds([frame]), { x: 100, y: 200 - band, w: 300, h: 200 + band });
  // A block with no name above it adds nothing.
  assertEquals(blocksBounds([block({ id: "n", x: 100, y: 200, w: 300, h: 200 })])?.y, 200);
});
