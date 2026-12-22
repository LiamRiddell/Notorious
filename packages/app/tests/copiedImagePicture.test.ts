/**
 * @module
 * The picture an image block is painted with in a PNG (#1896): its decoded copy while it is ready,
 * and none for a block that is no image, one whose picture is on its way or cannot be shown.
 */
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { shownImagePicture } from "../src/copiedImage.ts";

/**
 * A block of `kind` showing `picture`.
 */
function block(kind: string, picture: SceneBlock["picture"], withImage = true): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(withImage ? { image: { asset: `${"a".repeat(64)}.png`, width: 4, height: 3 } } : {}),
    ...(picture === undefined ? {} : { picture }),
  };
}

Deno.test("shown image picture: a ready image gives its decoded copy at its size", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  const given = shownImagePicture(
    block("image", { state: "ready", bitmap, url: "blob:x", color: 0 }),
  );
  assert(given !== null);
  assertEquals([given.image === bitmap, given.width, given.height], [true, 4, 3]);
  bitmap.close();
});

Deno.test("shown image picture: nothing for a picture on its way, a failed one or a block with none", async () => {
  const bitmap = await createImageBitmap(new ImageData(4, 3));
  for (const state of ["loading", "missing", "failed"] as const) {
    assertEquals(
      shownImagePicture(block("image", { state, bitmap: null, url: null, color: null })),
      null,
    );
  }
  // A ready state with no copy (never made) and a block with no image or no picture.
  assertEquals(
    shownImagePicture(block("image", { state: "ready", bitmap: null, url: "blob:x", color: null })),
    null,
  );
  assertEquals(shownImagePicture(block("image", undefined)), null);
  assertEquals(
    shownImagePicture(block("note", { state: "ready", bitmap, url: "blob:x", color: 0 }, false)),
    null,
  );
  bitmap.close();
});
