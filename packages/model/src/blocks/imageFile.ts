/**
 * @module
 * Reading a picture file's header (#176, ADR-0117): what format it is, from its leading bytes and
 * never its name, and how many pixels wide and high it is, read before anything decodes it. A file
 * over 30 MB, a picture over 32 megapixels or wider or higher than `MAX_IMAGE_SIDE`, and a file
 * whose bytes are no format Notorious shows are refused here by name with the limit, as the
 * reference whiteboard limits them, so a 20 KB file claiming 100,000 by 100,000 pixels is never
 * decoded. The same reader runs in the page, to place a picture at once, and in the core, which
 * stores only what it accepts.
 */
import { type ImageFormat, MAX_IMAGE_FILE, MAX_IMAGE_SIDE } from "@notorious/protocol";

export { MAX_IMAGE_FILE };

/**
 * The most pixels a picture may have: 32 megapixels, as the reference whiteboard's.
 */
export const MAX_IMAGE_PIXELS = 32_000_000;

/**
 * The size an SVG without a width, a height or a view box is drawn at, as a browser draws one.
 */
export const SVG_FALLBACK_SIZE = Object.freeze({ width: 300, height: 150 });

/**
 * How much of an SVG's start is read to find its root element and its size.
 */
const SVG_HEAD = 64 * 1024;

/**
 * Why a file was refused.
 */
export type ImageFileProblem = "empty" | "unknown_format" | "too_large" | "too_many_pixels";

/**
 * What a picture file's header says: its format and its size in pixels, or why it was refused.
 */
export type ImageFileResult =
  | {
    readonly ok: true;
    readonly format: ImageFormat;
    readonly width: number;
    readonly height: number;
  }
  | { readonly ok: false; readonly problem: ImageFileProblem; readonly message: string };

/**
 * The formats named for a person, in the order the refusal lists them.
 */
export const IMAGE_FORMAT_WORDS = "PNG, JPEG, GIF, WebP, BMP or SVG";

/**
 * A refusal with its message.
 */
function refused(problem: ImageFileProblem, message: string): ImageFileResult {
  return { ok: false, problem, message };
}

/**
 * A big-endian unsigned number of `size` bytes at `at`, or -1 past the end.
 */
function bigEndian(bytes: Uint8Array, at: number, size: number): number {
  if (at < 0 || at + size > bytes.length) return -1;
  let value = 0;
  for (let index = 0; index < size; index += 1) value = value * 256 + (bytes[at + index] ?? 0);
  return value;
}

/**
 * A little-endian unsigned number of `size` bytes at `at`, or -1 past the end.
 */
function littleEndian(bytes: Uint8Array, at: number, size: number): number {
  if (at < 0 || at + size > bytes.length) return -1;
  let value = 0;
  for (let index = size - 1; index >= 0; index -= 1) value = value * 256 + (bytes[at + index] ?? 0);
  return value;
}

/**
 * Whether the bytes at `at` spell `ascii`.
 */
function spells(bytes: Uint8Array, at: number, ascii: string): boolean {
  if (at + ascii.length > bytes.length) return false;
  for (let index = 0; index < ascii.length; index += 1) {
    if (bytes[at + index] !== ascii.charCodeAt(index)) return false;
  }
  return true;
}

/**
 * A PNG's size from its IHDR chunk, which the format puts first.
 */
function pngSize(bytes: Uint8Array): [number, number] | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((byte, index) => bytes[index] === byte)) return null;
  if (!spells(bytes, 12, "IHDR")) return [0, 0];
  return [bigEndian(bytes, 16, 4), bigEndian(bytes, 20, 4)];
}

/**
 * A JPEG's size from its first start-of-frame segment, walking the segments before it by their
 * lengths. A marker with no length (a restart, or the start itself) is stepped over.
 */
function jpegSize(bytes: Uint8Array): [number, number] | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return [0, 0];
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    // The frames: every SOF marker but DHT (C4), JPG (C8) and DAC (CC).
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) return [bigEndian(bytes, at + 7, 2), bigEndian(bytes, at + 5, 2)];
    const length = bigEndian(bytes, at + 2, 2);
    if (length < 2 || marker === 0xd9) return [0, 0];
    at += 2 + length;
  }
  return [0, 0];
}

/**
 * A GIF's size from its logical screen.
 */
function gifSize(bytes: Uint8Array): [number, number] | null {
  if (!spells(bytes, 0, "GIF87a") && !spells(bytes, 0, "GIF89a")) return null;
  return [littleEndian(bytes, 6, 2), littleEndian(bytes, 8, 2)];
}

/**
 * A WebP's size from its first chunk: a lossy frame, a lossless one or the extended header.
 */
function webpSize(bytes: Uint8Array): [number, number] | null {
  if (!spells(bytes, 0, "RIFF") || !spells(bytes, 8, "WEBP")) return null;
  if (spells(bytes, 12, "VP8 ")) {
    // A key frame's start code, then two 14-bit sides.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return [0, 0];
    const width = littleEndian(bytes, 26, 2);
    const height = littleEndian(bytes, 28, 2);
    return width < 0 || height < 0 ? [0, 0] : [width & 0x3fff, height & 0x3fff];
  }
  if (spells(bytes, 12, "VP8L")) {
    if (bytes[20] !== 0x2f) return [0, 0];
    const bits = littleEndian(bytes, 21, 4);
    if (bits < 0) return [0, 0];
    return [(bits & 0x3fff) + 1, (Math.floor(bits / 0x4000) & 0x3fff) + 1];
  }
  if (spells(bytes, 12, "VP8X")) {
    const width = littleEndian(bytes, 24, 3);
    const height = littleEndian(bytes, 27, 3);
    return width < 0 || height < 0 ? [0, 0] : [width + 1, height + 1];
  }
  return [0, 0];
}

/**
 * A BMP's size from its information header: the old core header's 16-bit sides, or the newer
 * headers' 32-bit ones, a negative height meaning rows from the top down.
 */
function bmpSize(bytes: Uint8Array): [number, number] | null {
  if (!spells(bytes, 0, "BM")) return null;
  const header = littleEndian(bytes, 14, 4);
  if (header === 12) return [littleEndian(bytes, 18, 2), littleEndian(bytes, 20, 2)];
  if (header < 40) return [0, 0];
  const width = littleEndian(bytes, 18, 4);
  const height = littleEndian(bytes, 22, 4);
  if (width < 0 || height < 0) return [0, 0];
  // Both are signed: a width past 2^31 is negative and refused; a height is read as its size.
  return [width >= 0x80000000 ? 0 : width, height >= 0x80000000 ? 0x100000000 - height : height];
}

/**
 * An SVG root's attribute, read from its opening tag, or null when it has none.
 */
function svgAttribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return match === null ? null : (match[1] ?? match[2] ?? null);
}

/**
 * An SVG length in pixels: a plain number or one in `px`, or null for a percentage, another unit
 * or nothing, which the view box then decides.
 */
function svgLength(value: string | null): number | null {
  const match = value === null ? null : /^\s*([0-9]*\.?[0-9]+)\s*(?:px)?\s*$/.exec(value);
  const length = match === null ? Number.NaN : Number(match[1]);
  return Number.isFinite(length) && length > 0 ? length : null;
}

/**
 * The opening tag of an SVG's root element, after a byte order mark, white space, an XML
 * declaration, comments and a document type, or null when the text is not an SVG.
 */
function svgRoot(bytes: Uint8Array): string | null {
  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.subarray(0, SVG_HEAD))
    .replace(/^﻿/, "");
  const prolog = /^(?:\s+|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>)*/i;
  const rest = head.slice(prolog.exec(head)?.[0].length ?? 0);
  const tag = /^<svg(?=[\s/>])[^>]*>/i.exec(rest);
  return tag === null ? null : tag[0];
}

/**
 * An SVG's size: its width and height in pixels, or its view box's, or a browser's 300 by 150,
 * scaled down to fit the limits, since a drawing has no pixels of its own to refuse.
 */
function svgSize(bytes: Uint8Array): [number, number] | null {
  const tag = svgRoot(bytes);
  if (tag === null) return null;
  const box = (svgAttribute(tag, "viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const [, , boxWidth = 0, boxHeight = 0] = box;
  const boxed = box.length === 4 && box.every(Number.isFinite) && boxWidth > 0 && boxHeight > 0;
  let width = svgLength(svgAttribute(tag, "width")) ?? (boxed ? boxWidth : null);
  let height = svgLength(svgAttribute(tag, "height")) ?? (boxed ? boxHeight : null);
  if (width === null || height === null) {
    width = SVG_FALLBACK_SIZE.width;
    height = SVG_FALLBACK_SIZE.height;
  }
  const scale = Math.min(
    1,
    MAX_IMAGE_SIDE / width,
    MAX_IMAGE_SIDE / height,
    Math.sqrt(MAX_IMAGE_PIXELS / (width * height)),
  );
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/**
 * Each format's reader, tried in turn on the file's leading bytes.
 */
const READERS: readonly (readonly [ImageFormat, (bytes: Uint8Array) => [number, number] | null])[] =
  [
    ["png", pngSize],
    ["jpeg", jpegSize],
    ["gif", gifSize],
    ["webp", webpSize],
    ["bmp", bmpSize],
    ["svg", svgSize],
  ];

/**
 * What a picture file's header says, or why it was refused: an empty file, one over 30 MB, one
 * whose leading bytes are no format Notorious shows (whatever its name says) or whose header is
 * cut short, and a picture over 32 megapixels or past the longest side. Nothing is decoded.
 */
export function readImageHeader(bytes: Uint8Array): ImageFileResult {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return refused("empty", "This file is empty");
  }
  if (bytes.length > MAX_IMAGE_FILE) {
    return refused("too_large", "Larger than 30 MB, the most a picture may be");
  }
  for (const [format, reader] of READERS) {
    const size = reader(bytes);
    if (size === null) continue;
    const [width, height] = size;
    if (!(width >= 1 && height >= 1)) {
      return refused("unknown_format", `This ${format.toUpperCase()} file is damaged`);
    }
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
      return refused("too_many_pixels", "More than 32 megapixels, the most a picture may have");
    }
    return { ok: true, format, width, height };
  }
  return refused("unknown_format", `Notorious shows ${IMAGE_FORMAT_WORDS} pictures`);
}
