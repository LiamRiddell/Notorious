import { assert, assertEquals, assertRejects } from "@std/assert";
import { VALUE_EDGES } from "#test-kit";
import { compareImages, DEFAULT_TOLERANCE } from "../scripts/imageComparison.ts";
import {
  decodePng,
  MAX_PNG_PIXELS,
  MAX_PNG_SIDE,
  ownBuffer,
  paeth,
  PngError,
  type RgbaImage,
  unfilterRow,
} from "../scripts/pngDecoder.ts";

/**
 * The CRC-32 a PNG chunk ends with.
 */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * One chunk: its length, type, data and checksum.
 */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  const typed = new TextEncoder().encode(type);
  out.set(typed, 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * Compresses with zlib, as PNG image data is.
 */
async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([ownBuffer(data)]).stream().pipeThrough(
    new CompressionStream("deflate"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * A PNG file from raw rows (each starting with its filter byte), with a header that can lie.
 */
async function png(
  header: {
    width: number;
    height: number;
    depth?: number;
    color?: number;
    interlace?: number;
  },
  raw: Uint8Array,
): Promise<Uint8Array> {
  // The header chunk holds the size, then the depth, color type, compression, filter and interlace.
  const fields = new Uint8Array(13);
  const view = new DataView(fields.buffer);
  view.setUint32(0, header.width);
  view.setUint32(4, header.height);
  fields.set([
    header.depth ?? 8,
    header.color ?? 6,
    0,
    0,
    header.interlace ?? 0,
  ], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", fields),
    chunk("IDAT", await deflate(raw)),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  // The signature and chunks are laid end to end.
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

Deno.test("png: an RGBA image with no filters reads back exactly", async () => {
  // Two rows of two pixels, each row led by filter type 0 (none).
  const raw = new Uint8Array([
    0,
    255,
    0,
    0,
    255,
    0,
    0,
    255,
    128,
    0,
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    8,
  ]);
  const image = await decodePng(await png({ width: 2, height: 2 }, raw));
  // The decoder drops the filter bytes and answers the pixels as they were written.
  assertEquals([image.width, image.height], [2, 2]);
  assertEquals([...image.pixels], [
    255,
    0,
    0,
    255,
    0,
    0,
    255,
    128,
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    8,
  ]);
});

Deno.test("png: RGB and gray images become opaque RGBA", async () => {
  const rgb = await decodePng(
    await png({ width: 1, height: 1, color: 2 }, new Uint8Array([0, 9, 8, 7])),
  );
  assertEquals([...rgb.pixels], [9, 8, 7, 255]);
  const gray = await decodePng(
    await png({ width: 1, height: 1, color: 0 }, new Uint8Array([0, 50])),
  );
  assertEquals([...gray.pixels], [50, 50, 50, 255]);
  const grayAlpha = await decodePng(
    await png({ width: 1, height: 1, color: 4 }, new Uint8Array([0, 50, 60])),
  );
  assertEquals([...grayAlpha.pixels], [50, 50, 50, 60]);
});

Deno.test("png: every row filter is undone the standard's way", async () => {
  // Two gray pixels a row, two rows; the second row uses each filter in turn.
  const expected = [10, 20, 30, 40];
  const rows: Record<number, number[]> = {
    1: [30, 10],
    2: [20, 20],
    3: [30 - 5, 40 - ((30 + 20) >> 1)],
    4: [30 - paeth(0, 10, 0), 40 - paeth(30, 20, 10)],
  };
  for (const [kind, bytes] of Object.entries(rows)) {
    const raw = new Uint8Array([
      0,
      10,
      20,
      Number(kind),
      ...bytes.map((value) => value & 255),
    ]);
    const image = await decodePng(
      await png({ width: 2, height: 2, color: 0 }, raw),
    );
    assertEquals(
      [0, 4, 8, 12].map((at) => image.pixels[at]),
      expected,
      `filter ${kind}`,
    );
  }
});

Deno.test("png: the Paeth predictor picks the nearest neighbor", () => {
  assertEquals(paeth(10, 20, 10), 20);
  assertEquals(paeth(20, 10, 10), 20);
  assertEquals(paeth(10, 10, 20), 10);
  assertEquals(paeth(0, 0, 0), 0);
  const row = new Uint8Array([1, 2]);
  unfilterRow(0, row, new Uint8Array(2), 1);
  assertEquals([...row], [1, 2]);
});

Deno.test("png: malformed and unsupported files are refused with a reason", async () => {
  const pixel = new Uint8Array([0, 1, 2, 3, 4]);
  // Each file breaks one rule, and the refusal names it.
  const refusals: [string, Promise<Uint8Array> | Uint8Array][] = [
    ["too short", new Uint8Array(10)],
    ["not a PNG", new Uint8Array(40)],
    ["size", png({ width: 0, height: 1 }, pixel)],
    ["size", png({ width: MAX_PNG_SIDE + 1, height: 1 }, pixel)],
    ["pixel format", png({ width: 1, height: 1, depth: 16 }, pixel)],
    ["pixel format", png({ width: 1, height: 1, color: 3 }, pixel)],
    ["interlacing", png({ width: 1, height: 1, interlace: 1 }, pixel)],
    [
      "row filter",
      png({ width: 1, height: 1 }, new Uint8Array([9, 1, 2, 3, 4])),
    ],
    ["less image data", png({ width: 2, height: 2 }, pixel)],
    ["more image data", png({ width: 1, height: 1 }, new Uint8Array(10_000))],
  ];
  for (const [reason, file] of refusals) {
    await assertRejects(
      async () => await decodePng(await file),
      PngError,
      reason,
    );
  }
  const good = await png({ width: 1, height: 1 }, pixel);
  await assertRejects(
    () => decodePng(good.subarray(0, good.length - 20)),
    PngError,
  );
  const scrambled = good.slice();
  scrambled.fill(7, 41, 50);
  await assertRejects(() => decodePng(scrambled), PngError);
  for (const value of VALUE_EDGES) {
    const decoding: Promise<unknown> = Reflect.apply(decodePng, undefined, [
      value,
    ]);
    await assertRejects(() => decoding, PngError);
  }
});

/**
 * An image of one color.
 */
function plain(width: number, height: number, value: number): RgbaImage {
  return {
    width,
    height,
    pixels: new Uint8Array(width * height * 4).fill(value),
  };
}

Deno.test("comparison: the same picture matches, and small channel noise is tolerated", () => {
  const first = plain(10, 10, 100);
  assertEquals(compareImages(first, plain(10, 10, 100)), {
    matches: true,
    sameSize: true,
    differentPixels: 0,
    differentShare: 0,
  });
  assertEquals(compareImages(first, plain(10, 10, 116)).differentPixels, 0);
  assertEquals(compareImages(first, plain(10, 10, 117)).differentPixels, 100);
});

Deno.test("comparison: a changed region beyond the share is reported as a difference", () => {
  const baseline = plain(100, 100, 0);
  const changed = plain(100, 100, 0);
  changed.pixels.fill(255, 0, 4 * 50);
  const result = compareImages(changed, baseline);
  assertEquals(result.differentPixels, 50);
  assertEquals(result.matches, false);
  const one = plain(100, 100, 0);
  one.pixels[3] = 255;
  assertEquals(compareImages(one, baseline, DEFAULT_TOLERANCE).matches, true);
});

Deno.test("comparison: sizes that differ never match, and hostile tolerances are bounded", () => {
  assertEquals(compareImages(plain(2, 2, 0), plain(2, 3, 0)).sameSize, false);
  const broken = { width: 2, height: 2, pixels: new Uint8Array(15) };
  assertEquals(compareImages(broken, broken).matches, false);
  const empty = { width: 0, height: 0, pixels: new Uint8Array() };
  assertEquals(compareImages(empty, empty).matches, true);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1e9]) {
    const result = compareImages(plain(4, 4, 0), plain(4, 4, 255), {
      channelTolerance: value,
      maxDifferentShare: value,
    });
    assert(
      result.differentShare >= 0 && result.differentShare <= 1,
      String(value),
    );
  }
});

Deno.test("png: a header asking for more pixels than an 8K screen is refused before inflating", async () => {
  // Each side within MAX_PNG_SIDE, the area far past MAX_PNG_PIXELS: a gigabyte of pixels.
  const side = MAX_PNG_SIDE;
  assert(side * side > MAX_PNG_PIXELS);
  const file = await png({ width: side, height: side }, new Uint8Array(16));
  await assertRejects(
    () => decodePng(file),
    PngError,
    "a size this reader refuses",
  );
  // An 8K screen's picture is still within the limit.
  assert(7_680 * 4_320 <= MAX_PNG_PIXELS);
});
