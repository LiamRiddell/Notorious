import { assertEquals } from "@std/assert";
import { extensionOf, FEEDBACK_IMAGE_LIMITS, readImageHeader } from "../images.ts";
import { jpegBytes, pngBytes, textBytes, webpBytes } from "./imageFixtures.ts";

Deno.test("images: the type and size come from the bytes of a PNG, a JPEG and a WebP", () => {
  assertEquals(readImageHeader(pngBytes(120, 80)), { mime: "image/png", width: 120, height: 80 });
  assertEquals(readImageHeader(jpegBytes(300, 200)), {
    mime: "image/jpeg",
    width: 300,
    height: 200,
  });
  assertEquals(readImageHeader(webpBytes(64, 48)), { mime: "image/webp", width: 64, height: 48 });
  assertEquals(
    [extensionOf("image/png"), extensionOf("image/jpeg"), extensionOf("image/webp")],
    ["png", "jpg", "webp"],
  );
});

Deno.test("images: bytes that are no picture are refused whatever they are called", () => {
  assertEquals(readImageHeader(textBytes()), null);
  assertEquals(readImageHeader(new Uint8Array(0)), null);
  assertEquals(readImageHeader(new Uint8Array(100)), null);
  // An SVG can carry script, so it is never a picture here.
  assertEquals(readImageHeader(new TextEncoder().encode("<svg></svg>")), null);
  // A PNG cut short is not read.
  assertEquals(readImageHeader(pngBytes().slice(0, 20)), null);
  assertEquals(readImageHeader(jpegBytes().slice(0, 8)), null);
  assertEquals(readImageHeader(webpBytes().slice(0, 20)), null);
});

Deno.test("images: a size of zero or past the limit is refused", () => {
  assertEquals(readImageHeader(pngBytes(0, 30)), null);
  assertEquals(readImageHeader(pngBytes(30, 0)), null);
  assertEquals(readImageHeader(pngBytes(FEEDBACK_IMAGE_LIMITS.side + 1, 30)), null);
  assertEquals(readImageHeader(pngBytes(0xffffffff, 0xffffffff)), null);
  assertEquals(readImageHeader(jpegBytes(0, 10)), null);
  assertEquals(readImageHeader(pngBytes(FEEDBACK_IMAGE_LIMITS.side, 1))?.width, 16_384);
});

Deno.test("images: a JPEG whose segments run off the end is refused, not looped", () => {
  const broken = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0x00, 0x00]);
  assertEquals(readImageHeader(broken), null);
  const forever = new Uint8Array([0xff, 0xd8, ...new Array(200).fill(0xff)]);
  assertEquals(readImageHeader(forever), null);
});
