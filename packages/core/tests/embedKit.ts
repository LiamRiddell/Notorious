/**
 * Pictures and sources for the video preview tests (#182, ADR-0268).
 */
import { encodeBase64 } from "@std/encoding";
import type { EmbedProvider } from "@notorious/protocol";
import type { EmbedPreviewSource } from "../src/embedPreviewPort.ts";

/**
 * The leading bytes of a PNG of `width` by `height`, and `extra` filler bytes.
 */
export function pngOf(width: number, height: number, extra = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(33 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(bytes.buffer).setUint32(8, 13);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

/**
 * The leading bytes of a baseline JPEG of `width` by `height`.
 */
export function jpegOf(width: number, height: number, extra = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(20 + extra);
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  new DataView(bytes.buffer).setUint16(7, height);
  new DataView(bytes.buffer).setUint16(9, width);
  bytes[11] = 3;
  return bytes;
}

/**
 * What the host hands the core of the preview worker's reply: a title and a JPEG of `width` by `height` as base64.
 */
export function workerReply(title: string, width = 480, height = 360): unknown {
  return {
    title,
    picture: { type: "image/jpeg", width, height, data: encodeBase64(jpegOf(width, height)) },
  };
}

/**
 * A source that answers `reply` and records what it was asked.
 */
export function fakeSource(
  reply: () => unknown | Promise<unknown>,
  available = true,
): EmbedPreviewSource & { readonly asked: Array<[EmbedProvider, string]> } {
  const asked: Array<[EmbedProvider, string]> = [];
  return {
    available,
    asked,
    fetch: (provider, video) => {
      asked.push([provider, video]);
      return Promise.resolve().then(reply);
    },
  };
}
