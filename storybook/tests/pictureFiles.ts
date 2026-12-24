/**
 * @module
 * What the picture tests share: a PNG's chunks and zlib data, a whole file from a picture's pixels,
 * and a folder to write them in. The compare reads files, so its tests write real ones.
 */
import { removeWithRetry } from "#test-kit";
import { ownBuffer, type RgbaImage } from "../scripts/pngDecoder.ts";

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
export function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * Compresses with zlib, as PNG image data is.
 */
export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([ownBuffer(data)]).stream().pipeThrough(
    new CompressionStream("deflate"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * A picture of one opaque gray.
 */
export function plainPicture(width: number, height: number, value: number): RgbaImage {
  const pixels = new Uint8Array(width * height * 4).fill(value);
  for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
  return { width, height, pixels };
}

/**
 * Paints a block of `width` by `height` pixels black at (`left`, `top`).
 */
export function ink(
  image: RgbaImage,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  for (let row = top; row < top + height; row++) {
    const start = (row * image.width + left) * 4;
    for (let at = start; at < start + width * 4; at += 4) image.pixels.fill(0, at, at + 3);
  }
}

/**
 * The PNG file of a picture, its rows unfiltered.
 */
export async function pictureFile(image: RgbaImage): Promise<Uint8Array> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  // Eight bits a channel, RGBA, and the only compression, filter and interlace the reader takes.
  header.set([8, 6, 0, 0, 0], 8);
  const stride = image.width * 4;
  const rows = new Uint8Array(image.height * (stride + 1));
  for (let row = 0; row < image.height; row++) {
    rows.set(image.pixels.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1);
  }
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", await deflate(rows)),
    chunk("IEND", new Uint8Array()),
  ];
  return new Uint8Array(await new Blob(parts.map(ownBuffer)).arrayBuffer());
}

/**
 * A fresh folder for one test, as a URL that ends in a slash, removed when `use` is done.
 */
export async function withFolder(use: (folder: URL) => Promise<void>): Promise<void> {
  const path = await Deno.makeTempDir({ prefix: "notorious-screenshots-" });
  try {
    const folder = new URL(
      `file:///${path.replaceAll("\\", "/").replace(/^\/+/, "")}/`,
    );
    await use(folder);
  } finally {
    await removeWithRetry(path);
  }
}
