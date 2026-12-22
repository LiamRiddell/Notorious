/**
 * @module
 * The PNG Copy as image puts on the clipboard (#197): the selection painted a slice a frame on the
 * board's off-screen canvas, each link card with the picture this device keeps for its page
 * (#1881), the pictures let go once it is painted. A canvas that cannot make the PNG is no
 * picture, which the clipboard says.
 */
import {
  type ImageSize,
  type ImageSource,
  type PaintedPicture,
  type SceneBlock,
  selectionPng,
} from "@notorious/canvas";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import type { ClipboardPorts } from "./boardClipboard.ts";
import { paintHeld } from "./linkCardExportPictures.ts";

/**
 * The next frame of the page, or a moment where there is none (a test).
 */
export function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

/**
 * The PNG of `source` and its size, painted through the clipboard's ports: their frames and
 * canvas where they give them, and their link cards' kept pictures; null where no PNG is made.
 */
export function paintCopiedImage(
  ports: Pick<ClipboardPorts, "nextFrame" | "canvas" | "withPictures">,
  source: ImageSource,
): Promise<{ readonly png: Blob; readonly size: ImageSize } | null> {
  const nextFrame = () => ports.nextFrame?.() ?? nextAnimationFrame();
  const canvas = ports.canvas === undefined
    ? {}
    : { canvas: (width: number, height: number) => ports.canvas?.(width, height) ?? null };
  // A canvas that cannot make the PNG rejects with a DOMException: no picture.
  return paintHeld(
    ports.withPictures?.(source),
    source,
    (pictured) => selectionPng(pictured, { nextFrame, ...canvas }),
  ).catch((error) => fallbackWhenExpected(error, null, DOMException));
}

/**
 * The picture an image block is painted with in a PNG (#1896): the decoded copy the board draws
 * it from, which the canvas places with the image's crop, corners and flips (a circle crop is cut
 * to its circle); null for a block that is no image or whose picture is not ready, which is
 * painted as its placeholder.
 */
export function shownImagePicture(block: SceneBlock): PaintedPicture | null {
  const picture = block.picture;
  if (block.image === undefined || picture?.state !== "ready" || picture.bitmap === null) {
    return null;
  }
  return { image: picture.bitmap, width: picture.bitmap.width, height: picture.bitmap.height };
}
