/**
 * @module
 * The pictures an export makes beyond Copy as image's PNG (#1735, ADR-0513): a picture of an area
 * or of a width in pixels, a JPEG on the board's own color, and the board drawn as one SVG through
 * the painter every kind already draws itself with. Hostile areas, widths and blocks are held to
 * the limits; a canceled export paints nothing more.
 */
import "#sticky-drawing";
import "./frameStandInJoined.ts";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import {
  LINK_CARD,
  LINK_CARD_PICTURE_HEIGHT,
  LINK_CARD_SIZE,
  NO_STYLE,
} from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import type { ImageCanvas } from "../src/selectionImage.ts";
import {
  exportArea,
  MAX_SVG_SIDE,
  selectionPicture,
  selectionSvg,
  sizeOfPicture,
} from "../src/selectionPicture.ts";
import { SvgContext } from "../src/svgContext.ts";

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

const NEXT_FRAME = () => Promise.resolve();
const THEME = FALLBACK_THEME;

/**
 * What a fake canvas remembers: its size, what it was asked to encode as, and its drawing.
 */
interface Log {
  size?: [number, number];
  encoded: string[];
  background?: string;
}

/**
 * A log with nothing in it yet.
 */
function newLog(): Log {
  return { encoded: [] };
}

/**
 * A canvas that paints into an SVG context and encodes as a few bytes, remembering its size and
 * what it was asked to encode as.
 */
function fakeCanvas(log: Log) {
  return (width: number, height: number): ImageCanvas => {
    log.size = [width, height];
    const context = new SvgContext();
    return {
      context,
      png: () => {
        log.encoded.push("png");
        log.background = context.svg(width, height);
        return Promise.resolve(new Blob(["png"]));
      },
      jpg: () => {
        log.encoded.push("jpg");
        log.background = context.svg(width, height);
        return Promise.resolve(new Blob(["jpg"]));
      },
    };
  };
}

Deno.test("picture size: a width in pixels takes the place of a scale, within 8,192 a side", () => {
  const area = { x: 0, y: 0, w: 1000, h: 500 };
  assertEquals(sizeOfPicture(area, { scale: 2, width: null }).width, 2000);
  assertEquals(sizeOfPicture(area, { scale: 2, width: 500 }), {
    width: 500,
    height: 250,
    scale: 0.5,
    area,
    scaledDown: false,
  });
  // A width the area cannot be that wide at is held to the limit and says so.
  const wide = sizeOfPicture(area, { scale: 2, width: 8_192 });
  assertEquals([wide.width, wide.scaledDown], [8_192, false]);
  const tall = sizeOfPicture({ x: 0, y: 0, w: 100, h: 100_000 }, { scale: 2, width: 8_000 });
  assertEquals([tall.height <= 8_192, tall.scaledDown], [true, true]);
});

Deno.test("hostile: a width or a scale that is no size is the scale asked, and an area of one unit paints", () => {
  const area = { x: 0, y: 0, w: 10, h: 10 };
  for (const width of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const size = sizeOfPicture(area, { scale: 2, width });
    assert(size.width >= 1 && size.width <= 8_192, `width ${width} gave ${size.width}`);
  }
  assertEquals(sizeOfPicture({ x: 0, y: 0, w: 1, h: 1 }, { scale: 4, width: null }).width, 4);
  // An area a million units wide is a picture of a pixel or two, not a crash.
  const huge = sizeOfPicture({ x: 0, y: 0, w: 1e6, h: 1e6 }, { scale: 4, width: null });
  assertEquals([huge.width <= 8_192, huge.scaledDown], [true, true]);
});

Deno.test("export area: the one asked for, else the blocks' bounds with 16 round them, else none", () => {
  const source = { blocks: [block(), block({ id: "b2", x: 300 })], paths: [], theme: THEME };
  assertEquals(exportArea(source, null), { x: -16, y: -16, w: 552, h: 232 });
  assertEquals(exportArea(source, { x: 5, y: 6, w: 7, h: 8 }), { x: 5, y: 6, w: 7, h: 8 });
  assertEquals(exportArea({ blocks: [], paths: [], theme: THEME }, null), null);
});

Deno.test("a picture of an area is painted exactly there, and of a width at that scale", async () => {
  const log = newLog();
  const source = { blocks: [block()], paths: [], theme: THEME };
  const made = await selectionPicture(source, {
    area: { x: 0, y: 0, w: 100, h: 50 },
    width: 400,
    nextFrame: NEXT_FRAME,
    canvas: fakeCanvas(log),
  });
  assertEquals(log.size, [400, 200]);
  assertEquals(made?.size.scale, 4);
  assertEquals(log.encoded, ["png"]);
});

Deno.test("a JPEG is painted on the board's color even when the source is transparent", async () => {
  const log = newLog();
  const source = { blocks: [block()], paths: [], theme: THEME, transparent: true };
  const made = await selectionPicture(source, {
    type: "jpg",
    nextFrame: NEXT_FRAME,
    canvas: fakeCanvas(log),
  });
  assertEquals(log.encoded, ["jpg"]);
  assertEquals(await made?.blob.text(), "jpg");
  assertStringIncludes(log.background ?? "", "fill=");
  // The first thing painted is the board's color across the whole picture.
  assert(/<path d="M0 0L\d+ 0L\d+ \d+L0 \d+Z" fill="#/.test(log.background ?? ""));
  // A PNG of the same source keeps its transparency: no background is painted.
  const transparent = newLog();
  await selectionPicture(source, { nextFrame: NEXT_FRAME, canvas: fakeCanvas(transparent) });
  assertFalse(/<path d="M0 0L\d+ 0L\d+ \d+L0 \d+Z" fill="#/.test(transparent.background ?? ""));
});

Deno.test("a canvas that makes no JPEG, or no blocks to paint, is no picture", async () => {
  const source = { blocks: [block()], paths: [], theme: THEME };
  const noJpeg = (): ImageCanvas => ({
    context: new SvgContext(),
    png: () => Promise.resolve(new Blob(["png"])),
  });
  assertEquals(
    await selectionPicture(source, { type: "jpg", nextFrame: NEXT_FRAME, canvas: noJpeg }),
    null,
  );
  const none = { blocks: [], paths: [], theme: THEME };
  assertEquals(await selectionPicture(none, { nextFrame: NEXT_FRAME, canvas: noJpeg }), null);
  assertEquals(await selectionSvg(none, { nextFrame: NEXT_FRAME, measure: null }), null);
});

Deno.test("a canceled export paints nothing more of its picture, whichever kind it is", async () => {
  const blocks = Array.from(
    { length: 50 },
    (_, index) => block({ id: `b${index}`, x: index * 230 }),
  );
  const control = new AbortController();
  control.abort();
  let frames = 0;
  const nextFrame = () => {
    frames++;
    return Promise.resolve();
  };
  const source = { blocks, paths: [], theme: THEME };
  const log = newLog();
  assertEquals(
    await selectionPicture(source, { signal: control.signal, nextFrame, canvas: fakeCanvas(log) }),
    null,
  );
  assertEquals(log.encoded, [], "nothing was encoded");
  assertEquals(
    await selectionSvg(source, { signal: control.signal, nextFrame, measure: null }),
    null,
  );
  assertEquals(frames, 0);
});

Deno.test("the board as SVG: its stickies are shapes and text, and the document passes the safety check", async () => {
  const sticky = block({ text: "Flights <script>alert(1)</script>" });
  const made = await selectionSvg({ blocks: [sticky], paths: [], theme: THEME }, {
    nextFrame: NEXT_FRAME,
    measure: null,
  });
  assert(made !== null && made !== "too_large");
  assertEquals([made.width, made.height], [252, 232]);
  assertEquals(made.area, { x: -16, y: -16, w: 252, h: 232 });
  assertStringIncludes(made.svg, "<text");
  assertStringIncludes(made.svg, "&lt;script&gt;");
  assertFalse(made.svg.includes("<script"));
});

Deno.test("the board as SVG: an area crops it, and a transparent source leaves the ground out", async () => {
  const source = { blocks: [block()], paths: [], theme: THEME };
  const whole = await selectionSvg(source, { nextFrame: NEXT_FRAME, measure: null });
  const part = await selectionSvg({ ...source, transparent: true }, {
    area: { x: 10, y: 10, w: 50, h: 40 },
    nextFrame: NEXT_FRAME,
    measure: null,
  });
  assert(whole !== null && whole !== "too_large" && part !== null && part !== "too_large");
  assertStringIncludes(part.svg, 'viewBox="0 0 50 40"');
  assertFalse(part.svg.includes('fill="#fbfbfa"'), "no ground behind a transparent picture");
  assert(whole.svg.length > part.svg.length / 2);
});

Deno.test("hostile: an area far larger than the board is shown at a size a viewer holds", async () => {
  const source = { blocks: [block()], paths: [], theme: THEME };
  const made = await selectionSvg(source, {
    area: { x: -1e9, y: -1e9, w: 1e6, h: 5e5 },
    nextFrame: NEXT_FRAME,
    measure: null,
  });
  assert(made !== null && made !== "too_large");
  assertEquals([made.width, made.height], [MAX_SVG_SIDE, MAX_SVG_SIDE / 2]);
  assertStringIncludes(made.svg, 'viewBox="0 0 1000000 500000"');
});

Deno.test("the board as SVG: a picture handed for a kind that places none is never encoded", async () => {
  const bitmap = new OffscreenCanvas(8, 8);
  const encoded: CanvasImageSource[] = [];
  const made = await selectionSvg({
    blocks: [block({ id: "d1" }), block({ id: "d2", x: 300 })],
    paths: [],
    theme: THEME,
    pictures: () => ({ image: bitmap, width: 8, height: 8 }),
  }, {
    nextFrame: NEXT_FRAME,
    measure: null,
    encode: (image) => {
      encoded.push(image);
      return Promise.resolve("data:image/png;base64,AAAA");
    },
  });
  assert(made !== null && made !== "too_large");
  assertEquals(encoded, [], "a sticky draws no picture, so none is read out of the page");
});

/**
 * Link cards, each with a picture of its own, so the document embeds one picture for each.
 */
function cardsWithPictures(count: number) {
  const blocks = Array.from(
    { length: count },
    (_unused, at) =>
      block({
        id: `c${at}`,
        kind: LINK_CARD.kind,
        x: at * 400,
        w: LINK_CARD_SIZE.w,
        h: LINK_CARD_PICTURE_HEIGHT,
        href: "https://example.com/a",
      }),
  );
  // One picture of its own for each card: a picture drawn twice is embedded once.
  const bitmaps = new Map(blocks.map((card) => [card.id, new OffscreenCanvas(8, 8)]));
  return {
    blocks,
    paths: [],
    theme: THEME,
    pictures: (card: SceneBlock) => {
      const image = bitmaps.get(card.id);
      return image === undefined ? null : { image, width: 8, height: 8 };
    },
  };
}

Deno.test("the board as SVG: a document past its limit on the last slice is refused, not built", async () => {
  const source = { blocks: [block({ text: "x".repeat(400) })], paths: [], theme: THEME };
  // The limit is crossed by the painting itself, with no picture to embed after it.
  assertEquals(
    await selectionSvg(source, { nextFrame: NEXT_FRAME, measure: null, limit: 100 }),
    "too_large",
  );
  const fits = await selectionSvg(source, { nextFrame: NEXT_FRAME, measure: null });
  assert(fits !== null && fits !== "too_large");
});

Deno.test("hostile: many large pictures take the document past its limit and it is refused", async () => {
  const source = cardsWithPictures(6);
  const encoded: number[] = [];
  const made = await selectionSvg(source, {
    nextFrame: NEXT_FRAME,
    measure: null,
    encode: () => {
      encoded.push(1);
      return Promise.resolve(`data:image/png;base64,${"A".repeat(5_000)}`);
    },
    limit: 12_000 + 5_000,
  });
  assertEquals(made, "too_large");
  assert(encoded.length < 6, "the encoding stops once the document is past its limit");
});

Deno.test("a cancel between two pictures' encodings ends the export with nothing", async () => {
  const control = new AbortController();
  let encoded = 0;
  const made = await selectionSvg(cardsWithPictures(4), {
    signal: control.signal,
    nextFrame: NEXT_FRAME,
    measure: null,
    encode: () => {
      encoded += 1;
      if (encoded === 2) control.abort();
      return Promise.resolve("data:image/png;base64,AAAA");
    },
  });
  assertEquals(made, null);
  assertEquals(encoded, 2, "no picture is encoded after the cancel");
});
