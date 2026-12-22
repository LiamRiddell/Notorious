import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import { brandIcoImages, buildIco, ICO_SIZES, pngSize } from "../ico.ts";

const root = new URL("../../", import.meta.url);

/**
 * The smallest PNG header that pngSize reads: signature, IHDR length, type, size.
 */
function fakePng(width: number, height: number, extra = 0): Uint8Array {
  const bytes = new Uint8Array(24 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

Deno.test("ico: reads a PNG's size", () => {
  assertEquals(pngSize(fakePng(48, 48)), { width: 48, height: 48 });
});

Deno.test("ico: lays out the directory and the images", () => {
  const ico = buildIco([fakePng(16, 16), fakePng(256, 256, 4)]);
  const view = new DataView(ico.buffer);
  assertEquals([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)], [
    0,
    1,
    2,
  ]);
  assertEquals([ico[6], ico[7]], [16, 16]);
  assertEquals([ico[22], ico[23]], [0, 0], "256 px is written as 0");
  assertEquals(view.getUint32(6 + 12, true), 6 + 32);
  assertEquals(view.getUint32(22 + 8, true), 28);
  assertEquals(view.getUint32(22 + 12, true), 6 + 32 + 24);
  assertEquals(ico.length, 6 + 32 + 24 + 28);
});

Deno.test("ico: refuses what an icon cannot hold", () => {
  assertThrows(() => buildIco([]), Error, "1 to 64");
  assertThrows(() => buildIco([fakePng(16, 32)]), Error, "square");
  assertThrows(() => buildIco([fakePng(512, 512)]), Error, "1 to 256");
  assertThrows(() => buildIco([fakePng(0, 0)]), Error, "1 to 256");
  assertThrows(() => buildIco([fakePng(32, 32), fakePng(32, 32)]), Error, "two icon images");
});

Deno.test("ico: refuses files that are not PNGs", async () => {
  await expectPrototypeUntouched(() => {
    assertThrows(() => pngSize(new Uint8Array()), Error, "not a PNG");
    assertThrows(() => pngSize(new TextEncoder().encode("<svg>".repeat(10))), Error, "not a PNG");
    const noHeader = fakePng(16, 16);
    noHeader.set([0x49, 0x44, 0x41, 0x54], 12);
    assertThrows(() => pngSize(noHeader), Error, "IHDR");
  });
});

Deno.test("ico: the committed Windows icon matches the brand PNGs", async () => {
  const images = await brandIcoImages(root);
  assertEquals(images.map((png) => pngSize(png).width), [...ICO_SIZES]);
  const committed = await Deno.readFile(new URL("apps/desktop/icons/notorious.ico", root));
  assertEquals(committed, buildIco(images), "run `deno task icons` after changing the brand");
});
