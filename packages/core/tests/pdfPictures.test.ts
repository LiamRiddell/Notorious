/**
 * @module
 * A PDF of pictures (#236, ADR-0206): each PNG a page, its size the picture's on the board, its
 * color and alpha read back exactly, a cross-reference table that points at every object, and
 * the title written so no name can break the file. Every PNG filter is undone. Hostile: bytes that
 * are no PNG, a PNG cut short, 16-bit, palette and interlaced pictures, a header past 8,192 pixels,
 * an unknown filter, no pages and too many, and a title of brackets, line breaks and emoji.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import {
  MAX_PAGE_POINTS,
  MAX_PDF_PAGES,
  pageImage,
  pdfOfPictures,
  PdfPictureError,
  pdfText,
  readPng,
  unfilter,
} from "../src/pdfPictures.ts";

/**
 * The CRC-32 PNG chunks carry.
 */
function crc32(bytes: Uint8Array): number {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

/**
 * `bytes` deflated with zlib's header, as PNG and PDF both hold them.
 */
async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * `bytes` inflated.
 */
async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * One PNG chunk.
 */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  body.set(Uint8Array.from(type, (character) => character.charCodeAt(0)));
  body.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

/**
 * A PNG of `pixels` (RGBA, a row at a time), each row with `filter` (its bytes given already
 * filtered when not 0), at `depth` bits, color type `color` and `interlace`.
 */
async function png(
  width: number,
  height: number,
  rows: readonly Uint8Array[],
  options: { filters?: readonly number[]; depth?: number; color?: number; interlace?: number } = {},
): Promise<Uint8Array> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = options.depth ?? 8;
  header[9] = options.color ?? 6;
  header[12] = options.interlace ?? 0;
  const raw = rows.flatMap((row, at) => [options.filters?.[at] ?? 0, ...row]);
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", await deflate(Uint8Array.from(raw))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/**
 * A 2 by 2 RGBA picture: red, green; blue, half-clear white.
 */
const TWO_BY_TWO = [
  Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255]),
  Uint8Array.from([0, 0, 255, 255, 255, 255, 255, 128]),
];

/**
 * The PDF's text, as Latin-1.
 */
function latin(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes);
}

Deno.test("pdf: each picture is a page of its board size, color and alpha read back exactly", async () => {
  const picture = await png(2, 2, TWO_BY_TWO);
  const image = await pageImage(picture);
  assertEquals([image.width, image.height], [2, 2]);
  assertEquals([...await inflate(image.rgb)], [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
  assert(image.alpha !== null);
  assertEquals([...await inflate(image.alpha)], [255, 255, 255, 128]);
  const pdf = await pdfOfPictures([{ png: picture, scale: 2 }, { png: picture, scale: 1 }], "Trip");
  const text = latin(pdf);
  assert(text.startsWith("%PDF-1.4\n"));
  assert(text.endsWith("%%EOF\n"));
  assert(text.includes("/Count 2"));
  // At 2 pixels a unit, 2 pixels are 1 unit, three quarters of a point; at 1, a point and a half.
  assert(text.includes("/MediaBox [0 0 0.75 0.75]"));
  assert(text.includes("/MediaBox [0 0 1.5 1.5]"));
  assert(text.includes("/SMask"));
});

Deno.test("pdf: the cross-reference table points at every object", async () => {
  const pdf = await pdfOfPictures([{ png: await png(2, 2, TWO_BY_TWO), scale: 2 }], "Trip");
  const text = latin(pdf);
  const start = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
  assert(text.slice(start).startsWith("xref\n0 8\n"));
  const offsets = [...text.slice(start).matchAll(/(\d{10}) 00000 n /g)].map((match) =>
    Number(match[1])
  );
  assertEquals(offsets.length, 7);
  offsets.forEach((offset, index) => {
    assert(text.slice(offset).startsWith(`${index + 1} 0 obj`), `object ${index + 1}`);
  });
});

Deno.test("pdf: an opaque RGB picture needs no mask", async () => {
  const rows = [Uint8Array.from([1, 2, 3, 4, 5, 6])];
  const image = await pageImage(await png(2, 1, rows, { color: 2 }));
  assertEquals(image.alpha, null);
  assertEquals([...await inflate(image.rgb)], [1, 2, 3, 4, 5, 6]);
  const text = latin(
    await pdfOfPictures([{ png: await png(2, 1, rows, { color: 2 }), scale: 1 }], "A"),
  );
  assertEquals(text.includes("/SMask"), false);
});

Deno.test("pdf: every PNG filter is undone", () => {
  const previous = Uint8Array.from([10, 20, 30, 40]);
  const cases: [number, number[], number[]][] = [
    [0, [1, 2, 3, 4], [1, 2, 3, 4]],
    [1, [1, 2, 3, 4], [1, 2, 4, 6]],
    [2, [1, 2, 3, 4], [11, 22, 33, 44]],
    [3, [1, 2, 3, 4], [6, 12, 21, 30]],
    [4, [1, 2, 3, 4], [11, 22, 33, 44]],
  ];
  for (const [filter, row, expected] of cases) {
    const bytes = Uint8Array.from(row);
    unfilter(filter, bytes, previous, 2);
    assertEquals([...bytes], expected, `filter ${filter}`);
  }
  assertThrows(() => unfilter(5, new Uint8Array(4), previous, 2), PdfPictureError);
});

Deno.test("pdf: a title of brackets, line breaks and emoji stays one string", () => {
  assertEquals(pdfText("A"), "<FEFF0041>");
  const hostile = pdfText("a) /Evil (b\n\u{1F600}\\");
  assert(/^<FEFF[0-9A-F]+>$/.test(hostile), hostile);
});

Deno.test("pdf: hostile: what is no whole 8-bit PNG is refused by name", async () => {
  const good = await png(2, 2, TWO_BY_TWO);
  assertThrows(() => readPng(new Uint8Array(40)), PdfPictureError, "not a PNG");
  assertThrows(() => readPng(good.slice(0, 20)), PdfPictureError);
  for (
    const options of [{ depth: 16 }, { color: 3 }, { interlace: 1 }, { color: 0 }]
  ) {
    const bad = await png(2, 2, TWO_BY_TWO, options);
    assertThrows(() => readPng(bad), PdfPictureError, undefined, JSON.stringify(options));
  }
  const huge = await png(1, 1, [Uint8Array.from([0, 0, 0, 0])]);
  new DataView(huge.buffer).setUint32(16, 9_000);
  assertThrows(() => readPng(huge), PdfPictureError, "past 8192");
  await assertRejects(() => pageImage(good.slice(0, good.length - 20)), PdfPictureError);
  const filtered = await png(2, 2, TWO_BY_TWO, { filters: [7, 0] });
  await assertRejects(() => pageImage(filtered), PdfPictureError, "filter 7");
  const short = await png(2, 2, [TWO_BY_TWO[0] ?? new Uint8Array(8)]);
  await assertRejects(() => pageImage(short), PdfPictureError, "rows missing");
  await assertRejects(() => pdfOfPictures([], "A"), PdfPictureError, "no pages");
  const many = Array.from({ length: MAX_PDF_PAGES + 1 }, () => ({ png: good, scale: 2 }));
  await assertRejects(() => pdfOfPictures(many, "A"), PdfPictureError, "at most");
});

Deno.test("pdf: tiles are placed from the page's head, and a page past 200 inches is drawn smaller", async () => {
  const tile = await png(2, 2, TWO_BY_TWO);
  const pdf = await pdfOfPictures([{
    tiles: [{ png: tile, x: 0, y: 0, w: 100, h: 40 }, { png: tile, x: 100, y: 0, w: 50, h: 40 }],
    width: 150,
    height: 60,
  }], "Tiles");
  const text = latin(pdf);
  assert(text.includes("/MediaBox [0 0 112.5 45]"));
  // The first tile 75 by 30 points, its foot 15 points up from the page's (60 - 40 units).
  assert(text.includes("q 75 0 0 30 0 15 cm /Im0 Do Q"));
  assert(text.includes("q 37.5 0 0 30 75 15 cm /Im1 Do Q"));
  const wide = latin(
    await pdfOfPictures([{
      tiles: [{ png: tile, x: 0, y: 0, w: 40_000, h: 100 }],
      width: 40_000,
      height: 100,
    }], "Wide"),
  );
  const box = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(wide);
  assertEquals(Number(box?.[1]), MAX_PAGE_POINTS);
  assertEquals(Number(box?.[2]), 36);
});
