/**
 * @module
 * Tests for the everyday run's PNG reader (#1414): a whole file reads into its size and its
 * pixels, a large one keeps every step-th pixel, and a file that is not whole is refused with the
 * reason: one cut short as a full disk leaves it, a chunk changed after it was written, no end or
 * bytes after it, rows missing or extra, a size or format the reader does not take.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { PngError } from "../../../storybook/scripts/pngDecoder.ts";
import { pixelAt, readPicture } from "../../smoke/pictureFile.ts";
import { crc32 } from "../../zipArchive.ts";

/**
 * One chunk: its length, type, data and the CRC of the type and data.
 */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  body.set([...type].map((character) => character.charCodeAt(0)));
  body.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

/**
 * A header for `width` by `height` at `depth` bits of `color` type, `interlace` as given.
 */
function header(width: number, height: number, color = 6, depth = 8, interlace = 0): Uint8Array {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data.set([depth, color, 0, 0, interlace], 8);
  return chunk("IHDR", data);
}

/**
 * `bytes` deflated with the web's own CompressionStream.
 */
async function deflated(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(
    new CompressionStream("deflate"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * The bytes of a file: the signature and the chunks.
 */
function file(...chunks: Uint8Array[]): Uint8Array {
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * Rows of RGBA pixels, each pixel (x, y) colored (x, y, x + y), each row with filter `filter`
 * written as none (its bytes unchanged, which is what a filter of 0 means).
 */
function rows(width: number, height: number, filter = 0): Uint8Array {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (width * 4 + 1);
    raw[start] = filter;
    for (let x = 0; x < width; x++) raw.set([x, y, (x + y) & 255, 255], start + 1 + x * 4);
  }
  return raw;
}

/**
 * A whole RGBA file of `width` by `height`.
 */
async function picture(width: number, height: number): Promise<Uint8Array> {
  return file(
    header(width, height),
    chunk("IDAT", await deflated(rows(width, height))),
    chunk("IEND", new Uint8Array()),
  );
}

Deno.test("picture file: a whole file reads into its size and pixels", async () => {
  const read = await readPicture(await picture(5, 4));
  assertEquals([read.width, read.height, read.step], [5, 4, 1]);
  assertEquals(pixelAt(read, 3, 2), [3, 2, 5, 255]);
  assertEquals(pixelAt(read, 5, 0), null, "past the right edge");
  for (const edge of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(pixelAt(read, edge, 0), null, String(edge));
  }
});

Deno.test("picture file: image data split over several chunks reads the same", async () => {
  const data = await deflated(rows(6, 3));
  const split = file(
    header(6, 3),
    chunk("IDAT", data.subarray(0, 5)),
    chunk("tEXt", new TextEncoder().encode("Comment\0between")),
    chunk("IDAT", data.subarray(5)),
    chunk("IEND", new Uint8Array()),
  );
  assertEquals(pixelAt(await readPicture(split), 5, 2), [5, 2, 7, 255]);
});

Deno.test("picture file: a large picture keeps every step-th pixel", async () => {
  const read = await readPicture(await picture(300, 10), 100);
  assertEquals([read.step, read.keptWidth, read.keptHeight], [3, 100, 4]);
  assertEquals(pixelAt(read, 7, 7), [6, 6, 12, 255], "the kept pixel nearest");
  assertEquals(
    (await readPicture(await picture(4, 4), Number.NaN)).step,
    1,
    "a bad side keeps all",
  );
});

Deno.test("picture file: gray and RGB pictures read as RGBA", async () => {
  const gray = new Uint8Array([0, 10, 20, 0, 30, 40]);
  const grayFile = file(
    header(2, 2, 0),
    chunk("IDAT", await deflated(gray)),
    chunk("IEND", new Uint8Array()),
  );
  assertEquals(pixelAt(await readPicture(grayFile), 1, 1), [40, 40, 40, 255]);
  const rgb = new Uint8Array([0, 1, 2, 3, 4, 5, 6]);
  const rgbFile = file(
    header(2, 1, 2),
    chunk("IDAT", await deflated(rgb)),
    chunk("IEND", new Uint8Array()),
  );
  assertEquals(pixelAt(await readPicture(rgbFile), 1, 0), [4, 5, 6, 255]);
});

Deno.test("picture file: a picture the built app draws reads whole", async () => {
  // A committed Storybook baseline, drawn by Chromium as a webview writes a screenshot.
  const folder = join("storybook", "baselines");
  let found: string | null = null;
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isFile && entry.name.endsWith(".png")) {
      found = join(folder, entry.name);
      break;
    }
  }
  const read = await readPicture(await Deno.readFile(present(found, "a Storybook baseline")));
  assert(read.width > 0 && read.height > 0);
});

Deno.test("picture file: a file cut short, as a full disk leaves one, is refused", async () => {
  const whole = await picture(8, 8);
  for (const length of [0, 20, 44, whole.length - 30, whole.length - 1]) {
    await assertRejects(
      () => readPicture(whole.slice(0, length)),
      PngError,
      undefined,
      `${length}`,
    );
  }
});

Deno.test("picture file: a chunk changed after it was written fails its CRC", async () => {
  const changed = await picture(8, 8);
  changed[45] = (changed[45] ?? 0) ^ 0xff;
  await assertRejects(() => readPicture(changed), PngError, "CRC does not hold");
});

Deno.test("picture file: no end, bytes after it, or no header first is refused", async () => {
  const data = chunk("IDAT", await deflated(rows(2, 2)));
  const end = chunk("IEND", new Uint8Array());
  await assertRejects(() => readPicture(file(header(2, 2), data)), PngError, "no end chunk");
  const trailing = file(header(2, 2), data, end, new Uint8Array([0, 0, 0, 0]));
  await assertRejects(() => readPicture(trailing), PngError, "bytes after the end chunk");
  await assertRejects(
    () => readPicture(file(data, header(2, 2), end)),
    PngError,
    "header is not first",
  );
  await assertRejects(() => readPicture(file(header(2, 2), end)), PngError, "no image data");
  const notPng = await picture(2, 2);
  notPng[1] = 0;
  await assertRejects(() => readPicture(notPng), PngError, "not a PNG");
});

Deno.test("picture file: rows missing or extra, or a filter PNG lacks, is refused", async () => {
  const end = chunk("IEND", new Uint8Array());
  const short = file(header(4, 4), chunk("IDAT", await deflated(rows(4, 3))), end);
  await assertRejects(() => readPicture(short), PngError, "for 3 rows, not the 4");
  const long = file(header(4, 2), chunk("IDAT", await deflated(rows(4, 3))), end);
  await assertRejects(() => readPicture(long), PngError, "more image data");
  const filtered = file(header(4, 2), chunk("IDAT", await deflated(rows(4, 2, 9))), end);
  await assertRejects(() => readPicture(filtered), PngError, "row filter");
  const garbage = file(header(4, 2), chunk("IDAT", new Uint8Array([1, 2, 3, 4, 5, 6])), end);
  await assertRejects(() => readPicture(garbage), PngError, "does not inflate");
});

Deno.test("picture file: a size or format the reader does not take is refused", async () => {
  const data = chunk("IDAT", await deflated(rows(1, 1)));
  const end = chunk("IEND", new Uint8Array());
  const refused: [Uint8Array, string][] = [
    [header(0, 1), "a size this reader refuses"],
    [header(16_385, 1), "a size this reader refuses"],
    [header(1, 0xffff_ffff), "a size this reader refuses"],
    [header(1, 1, 6, 16), "a pixel format"],
    [header(1, 1, 3), "a pixel format"],
    [header(1, 1, 6, 8, 1), "interlacing"],
  ];
  for (const [head, words] of refused) {
    await assertRejects(() => readPicture(file(head, data, end)), PngError, words);
  }
});
