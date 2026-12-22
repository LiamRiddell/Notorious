/**
 * @module
 * Reading a picture file's header (#176, ADR-0117): each format found from its leading bytes and
 * its size read without decoding, the 30 MB and 32 megapixel limits, and every file that is not a
 * picture Notorious shows refused by name: empty, renamed, cut short, damaged or hostile.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ImageFileResult,
  MAX_IMAGE_FILE,
  MAX_IMAGE_SIDE,
  readImageHeader,
  SVG_FALLBACK_SIZE,
} from "../blocks.ts";

/**
 * Bytes from numbers and ASCII text, in order.
 */
function bytesOf(...parts: readonly (number | string | readonly number[])[]): Uint8Array {
  const out: number[] = [];
  for (const part of parts) {
    if (typeof part === "number") out.push(part);
    else if (typeof part === "string") {
      out.push(...[...part].map((character) => character.charCodeAt(0)));
    } else out.push(...part);
  }
  return new Uint8Array(out);
}

/**
 * A number as `size` big-endian bytes.
 */
function be(value: number, size: number): number[] {
  return Array.from({ length: size }, (_, at) => Math.floor(value / 256 ** (size - 1 - at)) % 256);
}

/**
 * A number as `size` little-endian bytes.
 */
function le(value: number, size: number): number[] {
  return be(value, size).reverse();
}

/**
 * A PNG's signature and IHDR chunk for a picture `width` by `height`.
 */
function png(width: number, height: number): Uint8Array {
  return bytesOf(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    be(13, 4),
    "IHDR",
    be(width, 4),
    be(height, 4),
    [8, 6, 0, 0, 0],
    be(0, 4),
  );
}

/**
 * A JPEG with an APP0 segment, then a start-of-frame of `marker` for `width` by `height`.
 */
function jpeg(width: number, height: number, marker = 0xc0): Uint8Array {
  return bytesOf(
    [0xff, 0xd8],
    [0xff, 0xe0],
    be(16, 2),
    "JFIF",
    [0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    [0xff, marker],
    be(17, 2),
    8,
    be(height, 2),
    be(width, 2),
    3,
  );
}

/**
 * A GIF's header and logical screen for `width` by `height`.
 */
function gif(width: number, height: number, version = "GIF89a"): Uint8Array {
  return bytesOf(version, le(width, 2), le(height, 2), [0, 0, 0]);
}

/**
 * A WebP of the extended format for `width` by `height`.
 */
function webpExtended(width: number, height: number): Uint8Array {
  return bytesOf(
    "RIFF",
    le(30, 4),
    "WEBP",
    "VP8X",
    le(10, 4),
    [0, 0, 0, 0],
    le(width - 1, 3),
    le(
      height - 1,
      3,
    ),
  );
}

/**
 * A lossless WebP for `width` by `height`.
 */
function webpLossless(width: number, height: number): Uint8Array {
  const bits = (width - 1) + (height - 1) * 0x4000;
  return bytesOf("RIFF", le(30, 4), "WEBP", "VP8L", le(10, 4), 0x2f, le(bits, 4), [0, 0]);
}

/**
 * A lossy WebP key frame for `width` by `height`.
 */
function webpLossy(width: number, height: number): Uint8Array {
  return bytesOf(
    "RIFF",
    le(30, 4),
    "WEBP",
    "VP8 ",
    le(10, 4),
    [0, 0, 0],
    [0x9d, 0x01, 0x2a],
    le(width, 2),
    le(height, 2),
  );
}

/**
 * A BMP with an information header of `header` bytes for `width` by `height`.
 */
function bmp(width: number, height: number, header = 40): Uint8Array {
  const sides = header === 12 ? [...le(width, 2), ...le(height, 2)] : [
    ...le(width < 0 ? 2 ** 32 + width : width, 4),
    ...le(height < 0 ? 2 ** 32 + height : height, 4),
  ];
  return bytesOf("BM", le(1000, 4), [0, 0, 0, 0], le(54, 4), le(header, 4), sides, [1, 0, 24, 0]);
}

/**
 * Text as UTF-8 bytes.
 */
function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * The format and size a header read gives, or its problem.
 */
function summary(result: ImageFileResult): string {
  return result.ok ? `${result.format} ${result.width}x${result.height}` : result.problem;
}

Deno.test("image file: each format is read from its leading bytes, with its size", () => {
  assertEquals(summary(readImageHeader(png(4000, 3000))), "png 4000x3000");
  assertEquals(summary(readImageHeader(jpeg(1920, 1080))), "jpeg 1920x1080");
  assertEquals(summary(readImageHeader(jpeg(640, 480, 0xc2))), "jpeg 640x480", "progressive");
  assertEquals(summary(readImageHeader(gif(320, 200))), "gif 320x200");
  assertEquals(summary(readImageHeader(gif(16, 16, "GIF87a"))), "gif 16x16");
  assertEquals(summary(readImageHeader(webpExtended(1024, 768))), "webp 1024x768");
  assertEquals(summary(readImageHeader(webpLossless(300, 150))), "webp 300x150");
  assertEquals(summary(readImageHeader(webpLossy(800, 600))), "webp 800x600");
  assertEquals(summary(readImageHeader(bmp(200, 100))), "bmp 200x100");
  assertEquals(summary(readImageHeader(bmp(200, -100))), "bmp 200x100", "rows from the top down");
  assertEquals(summary(readImageHeader(bmp(64, 32, 12))), "bmp 64x32", "the old core header");
  assertEquals(summary(readImageHeader(png(1, 1))), "png 1x1");
});

Deno.test("image file: an SVG's size is its width and height, its view box's, or 300 by 150", () => {
  const svg = (root: string) => summary(readImageHeader(utf8(root)));
  assertEquals(svg('<svg width="120" height="80"></svg>'), "svg 120x80");
  assertEquals(svg("<svg width='120px' height='80px'/>"), "svg 120x80");
  assertEquals(svg('<svg viewBox="0 0 24 16"><path/></svg>'), "svg 24x16");
  assertEquals(svg('<svg viewBox="0,0,24,16" width="100%"></svg>'), "svg 24x16");
  assertEquals(svg('<svg width="2em" height="1em"></svg>'), "svg 300x150");
  assertEquals(svg("<svg></svg>"), `svg ${SVG_FALLBACK_SIZE.width}x${SVG_FALLBACK_SIZE.height}`);
  // A byte order mark, a declaration, comments and a document type come before the root.
  const prolog = '﻿<?xml version="1.0"?>\n<!-- made by hand -->\n' +
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg width="10" height="20"/>';
  assertEquals(svg(prolog), "svg 10x20");
  // A drawing declared past the limits is scaled down to fit them, keeping its proportions.
  const huge = readImageHeader(utf8('<svg width="100000" height="50000"></svg>'));
  assert(huge.ok);
  assert(huge.width <= MAX_IMAGE_SIDE && huge.width * huge.height <= 32_000_000);
  assertEquals(Math.round(huge.width / huge.height), 2);
});

Deno.test("image file: an SVG holding script still reads as a picture; it is only ever drawn as one", () => {
  const scripted = utf8(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
      'width="40" height="40" onload="alert(1)"><script>alert(2)</script>' +
      '<image xlink:href="https://example.com/x.png"/></svg>',
  );
  assertEquals(summary(readImageHeader(scripted)), "svg 40x40");
});

Deno.test("image file: the 30 MB and 32 megapixel limits, checked before any decoding", () => {
  // A 20 KB PNG whose header claims 100,000 by 100,000 pixels: a decompression bomb.
  const bomb = new Uint8Array(20_000);
  bomb.set(png(100_000, 100_000));
  const refused = readImageHeader(bomb);
  assert(!refused.ok);
  assertEquals(refused.problem, "too_many_pixels");
  assert(refused.message.includes("32 megapixels"), refused.message);
  // 32 megapixels pass; one row more does not.
  assertEquals(summary(readImageHeader(png(8000, 4000))), "png 8000x4000");
  assertEquals(summary(readImageHeader(png(8000, 4001))), "too_many_pixels");
  assertEquals(summary(readImageHeader(png(MAX_IMAGE_SIDE + 1, 1))), "too_many_pixels");
  assertEquals(summary(readImageHeader(png(2 ** 32 - 1, 2 ** 32 - 1))), "too_many_pixels");
  // 30 MB pass; one byte more is refused, naming the limit.
  const most = new Uint8Array(MAX_IMAGE_FILE);
  most.set(png(10, 10));
  assertEquals(summary(readImageHeader(most)), "png 10x10");
  const over = new Uint8Array(MAX_IMAGE_FILE + 1);
  over.set(png(10, 10));
  const large = readImageHeader(over);
  assert(!large.ok);
  assertEquals(large.problem, "too_large");
  assert(large.message.includes("30 MB"), large.message);
});

Deno.test("hostile: an empty file, a renamed program and other files are refused by name", () => {
  assertEquals(summary(readImageHeader(new Uint8Array())), "empty");
  const program = bytesOf("MZ", new Array(200).fill(0x90));
  const renamed = readImageHeader(program);
  assert(!renamed.ok);
  assertEquals(renamed.problem, "unknown_format");
  assert(renamed.message.includes("PNG, JPEG, GIF, WebP, BMP or SVG"), renamed.message);
  const others = [
    utf8("%PDF-1.7\n"),
    utf8("<html><svg width='1' height='1'></svg></html>"),
    utf8("<svgx width='1'/>"),
    utf8("just text"),
    bytesOf(0, 0, 0, 0x18, "ftypheic"),
    bytesOf("RIFF", le(4, 4), "WAVE"),
    bytesOf("BM"),
    bytesOf(0xff, 0xd8),
  ];
  for (const file of others) assertEquals(summary(readImageHeader(file)), "unknown_format");
  for (const value of [null, undefined, "png", [0x89], new ArrayBuffer(8), ...PROTOTYPE_WORDS]) {
    const read = Reflect.apply(readImageHeader, undefined, [value]);
    assertEquals(summary(read), "empty", String(value));
  }
});

Deno.test("hostile: a header cut short or with zero sides is damaged, never read past its end", () => {
  const cuts = [
    png(10, 10).subarray(0, 20),
    png(0, 10),
    jpeg(10, 10).subarray(0, 24),
    jpeg(0, 0),
    gif(10, 10).subarray(0, 8),
    gif(0, 5),
    webpExtended(10, 10).subarray(0, 26),
    webpLossless(10, 10).subarray(0, 22),
    webpLossy(10, 10).subarray(0, 27),
    bytesOf("RIFF", le(30, 4), "WEBP", "ALPH", le(0, 4)),
    bmp(10, 10).subarray(0, 20),
    bmp(-10, 10),
    bmp(10, 10, 20),
    // A segment whose length points far past the end.
    bytesOf([0xff, 0xd8, 0xff, 0xe1], be(65535, 2), [1, 2, 3]),
    // A segment length below its own two bytes.
    bytesOf([0xff, 0xd8, 0xff, 0xe1], be(1, 2), [0xff, 0xc0]),
    // An end of image before any frame.
    bytesOf([0xff, 0xd8, 0xff, 0xd9, 0, 0]),
  ];
  for (const [index, file] of cuts.entries()) {
    const read = readImageHeader(file);
    assert(!read.ok, `cut ${index}`);
    assertEquals(read.problem, "unknown_format", `cut ${index}`);
  }
  // Restart markers and fill bytes before the frame are stepped over.
  const padded = bytesOf([0xff, 0xd8, 0xff, 0xff, 0xd0], [...jpeg(32, 24).subarray(2)]);
  assertEquals(summary(readImageHeader(padded)), "jpeg 32x24");
});

Deno.test("hostile: an SVG built to stall a reader is read at once", () => {
  const start = performance.now();
  const spaces = utf8(`${" ".repeat(60_000)}<svgg`);
  assertEquals(summary(readImageHeader(spaces)), "unknown_format");
  const comments = utf8(`${"<!--".repeat(16_000)}<svg/>`);
  assertEquals(summary(readImageHeader(comments)), "unknown_format");
  const attributes = utf8(`<svg ${'width="1" '.repeat(6_000)}`);
  assertEquals(summary(readImageHeader(attributes)), "unknown_format");
  assertFasterThan(performance.now() - start, 1_000, "each read is linear");
});
