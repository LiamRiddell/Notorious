/**
 * @module
 * Copy picture (#1896): an image's original file as a picture on the clipboard. A PNG goes as its
 * own bytes; any other picture is drawn once by the webview at its own size, scaled to fit 8,192
 * pixels on its long side; a blob that is no picture's name is never given a picture type; and a
 * picture the webview cannot draw is a failed write the clipboard says, never a crash.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  copiedSize,
  copyPictureWords,
  isPng,
  MAX_COPIED_SIDE,
  pictureAsPng,
  pictureMimeType,
} from "../src/copyPicture.ts";

/**
 * The first bytes of a PNG file and then some.
 */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

Deno.test("copy picture: a PNG is recognized by its signature alone", () => {
  assert(isPng(PNG));
  assert(!isPng(new Uint8Array()));
  assert(!isPng(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), "a signature cut short");
  assert(!isPng(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0])), "a JPEG");
  assert(!isPng(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")));
});

Deno.test("copy picture: the media type comes from the blob's extension, never from the bytes", () => {
  const hash = "ab".repeat(32);
  assertEquals(pictureMimeType(`${hash}.png`), "image/png");
  assertEquals(pictureMimeType(`${hash}.jpg`), "image/jpeg");
  assertEquals(pictureMimeType(`${hash}.gif`), "image/gif");
  assertEquals(pictureMimeType(`${hash}.webp`), "image/webp");
  assertEquals(pictureMimeType(`${hash}.bmp`), "image/bmp");
  assertEquals(pictureMimeType(`${hash}.svg`), "image/svg+xml");
  for (
    const hostile of ["", "photo.png", `${hash}.exe`, `${hash}.png/../x`, "<script>", "__proto__"]
  ) {
    assertEquals(pictureMimeType(hostile), "application/octet-stream", hostile);
  }
});

Deno.test("copy picture: the size is the picture's own, scaled to fit 8,192 on its long side", () => {
  assertEquals(copiedSize(400, 300), { width: 400, height: 300 });
  assertEquals(copiedSize(MAX_COPIED_SIDE, 100), { width: MAX_COPIED_SIDE, height: 100 });
  assertEquals(copiedSize(16_384, 8_192), { width: 8_192, height: 4_096 });
  assertEquals(copiedSize(65_535, 1), { width: 8_192, height: 1 });
  // A sliver never falls to nothing, and a hostile size is a pixel, never zero or not a number.
  assertEquals(copiedSize(65_535, 2), { width: 8_192, height: 1 });
  assertEquals(copiedSize(0, 0), { width: 1, height: 1 });
});

Deno.test("copy picture: a PNG goes as its own bytes and other pictures are made by the webview", async () => {
  const hash = "ab".repeat(32);
  const made: unknown[] = [];
  const make = (bytes: Uint8Array, mime: string, size: { width: number; height: number }) => {
    made.push([bytes.length, mime, size]);
    return Promise.resolve(new Blob(["drawn"], { type: "image/png" }));
  };
  const png = await pictureAsPng(PNG, `${hash}.png`, { width: 400, height: 300 }, make);
  assertEquals(png.type, "image/png");
  assertEquals(new Uint8Array(await png.arrayBuffer()), PNG);
  assertEquals(made, [], "a PNG is not drawn again");
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0]);
  const drawn = await pictureAsPng(jpeg, `${hash}.jpg`, { width: 20_000, height: 10_000 }, make);
  assertEquals(await drawn.text(), "drawn");
  assertEquals(made, [[jpeg.length, "image/jpeg", { width: 8_192, height: 4_096 }]]);
});

Deno.test("copy picture: a picture the webview cannot draw is the maker's refusal, passed on to say", async () => {
  const hash = "ab".repeat(32);
  const refuse = () => Promise.reject(new DOMException("cannot decode", "InvalidStateError"));
  await assertRejects(
    () => pictureAsPng(new Uint8Array([1, 2, 3]), `${hash}.gif`, { width: 4, height: 4 }, refuse),
    DOMException,
  );
});

Deno.test("copy picture: the words say copied, not copied and select one image", () => {
  const words = copyPictureWords();
  assertEquals(words.copied, "Copied the picture");
  assertEquals(words.failed, "The picture could not be copied");
  assertEquals(words.select, "Select one image to copy");
});
