/**
 * @module
 * Pictures for the dev feedback tests: byte strings that carry a real header of each type with the
 * size asked for. The tests read headers, not pixels, so the rest of the file is filler.
 */

/**
 * A PNG header with `width` and `height`, padded to `size` bytes.
 */
export function pngBytes(width = 40, height = 30, size = 80): Uint8Array {
  const bytes = new Uint8Array(Math.max(size, 33));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/**
 * A JPEG with a start of frame that says `width` by `height`.
 */
export function jpegBytes(width = 40, height = 30): Uint8Array {
  const bytes = new Uint8Array(40);
  // Start of image, a comment segment to skip, then the start of frame.
  bytes.set([0xff, 0xd8, 0xff, 0xfe, 0x00, 0x04, 0x61, 0x62, 0xff, 0xc0, 0x00, 0x11, 0x08]);
  const view = new DataView(bytes.buffer);
  view.setUint16(13, height);
  view.setUint16(15, width);
  return bytes;
}

/**
 * A lossy WebP header that says `width` by `height`.
 */
export function webpBytes(width = 40, height = 30): Uint8Array {
  const bytes = new Uint8Array(40);
  bytes.set([0x52, 0x49, 0x46, 0x46, 32, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
  bytes.set([0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a], 16);
  const view = new DataView(bytes.buffer);
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  return bytes;
}

/**
 * Text that a hostile sender calls a picture.
 */
export function textBytes(): Uint8Array {
  return new TextEncoder().encode(
    "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
  );
}
