/**
 * @module
 * An image's picture as it travels (#176, ADR-0117): a blob name of 64 lowercase hex digits and an
 * image extension, and a whole number of pixels each way from 1 to 65,535; anything else, a path
 * reaching out of the vault's blobs included, is refused at every edge that carries it.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import {
  IMAGE_ASSET,
  IMAGE_CROP,
  IMAGE_EXTENSIONS,
  IMAGE_FORMATS,
  imageFormatOf,
  MAX_IMAGE_SIDE,
  MIN_CROP_SHARE,
  readBoardOperation,
} from "../module.ts";

/**
 * A blob name with `extension`.
 */
function blob(extension: string): string {
  return `${"0123456789abcdef".repeat(4)}.${extension}`;
}

Deno.test("image asset: a blob name and a size in pixels, for each format", () => {
  for (const format of IMAGE_FORMATS) {
    const picture = { asset: blob(IMAGE_EXTENSIONS[format]), width: 1, height: MAX_IMAGE_SIDE };
    assertEquals(check(IMAGE_ASSET, picture), { ok: true, value: picture }, format);
    assertEquals(imageFormatOf(picture.asset), format);
  }
  assertEquals(IMAGE_FORMATS, ["png", "jpeg", "gif", "webp", "bmp", "svg"]);
  assert(Object.isFrozen(IMAGE_FORMATS) && Object.isFrozen(IMAGE_EXTENSIONS));
});

Deno.test("hostile: a picture whose name reaches out of the blobs or is not an image's is refused", async () => {
  // Wrong extensions, cases, lengths, paths, controls, look-alike letters and overrides.
  const hex = "0123456789abcdef".repeat(4);
  const names = [
    `${hex}.jpeg`,
    `${hex}.exe`,
    `${hex}.PNG`,
    `${hex.toUpperCase()}.png`,
    `${hex}png`,
    `${hex}.png.exe`,
    `../${hex}.png`,
    `${hex}/../x.png`,
    `blobs/${hex}.png`,
    `${hex.slice(2)}.png`,
    `${hex}0.png`,
    ` ${hex}.png`,
    `${hex}.png\u0000`,
    `${hex.slice(0, 63)}а.png`,
    `${hex}.svg‮gnp`,
    ...TEXT_EDGES,
    ...PROTOTYPE_WORDS,
  ];
  await expectPrototypeUntouched(() => {
    for (const asset of names) {
      const read = check(IMAGE_ASSET, { asset, width: 1, height: 1 });
      assert(!read.ok, JSON.stringify(asset));
      assertEquals(read.problem.path, "value.asset", JSON.stringify(asset));
      assertEquals(imageFormatOf(asset), null, JSON.stringify(asset));
    }
  });
});

Deno.test("hostile: a size that is not a whole number of pixels from 1 to 65,535 is refused", () => {
  const sides = [0, -1, 0.5, MAX_IMAGE_SIDE + 1, Number.NaN, Infinity, "10", null, ...VALUE_EDGES];
  for (const width of sides) {
    const read = check(IMAGE_ASSET, { asset: blob("png"), width, height: 10 });
    assert(!read.ok, typeof width);
    assertEquals(read.problem.path, "value.width");
  }
  for (const value of [...VALUE_EDGES, [], { asset: blob("png") }]) {
    assert(!check(IMAGE_ASSET, value).ok, typeof value);
  }
});

Deno.test("image asset: an add edit carries the picture, and only a well-formed one", () => {
  const block = { id: "a", kind: "image", x: 0, y: 0, w: 40, h: 30 };
  const image = { asset: blob("webp"), width: 400, height: 300 };
  const add: unknown = { action: "add", block: { ...block, image } };
  assertEquals(readBoardOperation(add), add);
  let refusal = "";
  try {
    readBoardOperation({ action: "add", block: { ...block, image: { ...image, width: 0 } } });
  } catch (error) {
    refusal = error instanceof Error ? error.message : "";
  }
  assert(refusal.includes("image.width"), refusal);
});

Deno.test("image crop: a crop of no width, of no height, past the picture or that is no number is refused (#3457)", () => {
  const whole = { x: 0, y: 0, w: 1, h: 1 };
  assertEquals(check(IMAGE_CROP, whole), { ok: true, value: whole });
  const smallest = { x: 0, y: 0, w: MIN_CROP_SHARE, h: MIN_CROP_SHARE };
  assertEquals(check(IMAGE_CROP, smallest), { ok: true, value: smallest });
  // Each of these is outside the crop's rule: too small, past an edge, or no plain number.
  const refused = [
    { x: 0, y: 0, w: 0, h: 1 },
    { x: 0, y: 0, w: 1, h: 0 },
    { x: 0, y: 0, w: MIN_CROP_SHARE / 2, h: 1 },
    { x: 0, y: 0, w: 2, h: 1 },
    { x: 0.5, y: 0, w: 0.6, h: 1 },
    { x: 0, y: 0.5, w: 1, h: 0.6 },
    { x: -0.1, y: 0, w: 1, h: 1 },
    { x: 0, y: 0, w: Number.NaN, h: 1 },
    { x: 0, y: Number.NaN, w: 1, h: 1 },
    { x: 0, y: 0, w: Infinity, h: 1 },
    { x: 0, y: 0, w: 1, h: -Infinity },
    { x: 0, y: 0, w: "1", h: 1 },
    { x: 0, y: 0, w: 1, h: 1, shape: "star" },
  ];
  for (const crop of refused) {
    assertEquals(check(IMAGE_CROP, crop).ok, false, JSON.stringify(crop));
  }
  // Anything that is no crop object at all, prototype words included, is refused too.
  for (const hostile of [null, undefined, "crop", 7, [], ...PROTOTYPE_WORDS]) {
    assertEquals(check(IMAGE_CROP, hostile).ok, false, String(hostile));
  }
});
