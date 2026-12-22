/**
 * @module
 * The board the image stories open (#176, ADR-0117): three images whose pictures the story's vault
 * draws (pictureFixtures.ts), one with alt text, one with alt text and a caption and one with
 * neither; a tall sliver kept at the smallest width an image may have, whose picture is not in this
 * vault yet; and one whose file is no picture.
 */
import type { ImageAsset } from "@notorious/model/blocks";
import { IMAGE } from "@notorious/plugin-images/model";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * A picture with a made-up blob name, `width` by `height` pixels.
 */
function picture(seed: string, width: number, height: number): ImageAsset {
  return { asset: `${seed.repeat(64 / seed.length)}.png`, width, height };
}

/**
 * An image at a place, showing `image`, with its alt text and caption.
 */
function image(
  id: string,
  place: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  },
  image: ImageAsset,
  text = "",
  title = "",
): SceneBlock {
  return {
    id,
    kind: IMAGE.kind,
    ...place,
    title,
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    image,
  };
}

/**
 * The images in the fixture, by id.
 */
export const IMAGE_IDS = Object.freeze([
  "image-alt",
  "image-captioned",
  "image-bare",
  "image-sliver",
  "image-broken",
]);

/**
 * The images board.
 */
export function imagesBoard(): HarnessBoard {
  return {
    blocks: [
      // A large picture with alt text, one with a caption, one bare, a sliver, and one that fails.
      image(
        "image-alt",
        { x: 0, y: 0, w: 400, h: 300 },
        picture("a1", 4000, 3000),
        "A temple gate at dusk",
      ),
      image(
        "image-captioned",
        { x: 460, y: 0, w: 320, h: 240 },
        picture("b2", 1600, 1200),
        "The team at the offsite",
        "June 2026",
      ),
      image(
        "image-bare",
        { x: 0, y: 360, w: 240, h: 240 },
        picture("c3", 512, 512),
      ),
      image(
        "image-sliver",
        { x: 300, y: 360, w: 16, h: 320 },
        picture("d4", 100, 2000),
      ),
      image(
        "image-broken",
        { x: 380, y: 360, w: 240, h: 180 },
        picture("e5", 800, 600),
      ),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The board of the image failure stories (#3454): a wide image whose picture is not in this vault
 * (it failed to load) and a wide image whose file is no picture (it failed to decode), each wide
 * enough to hold its words.
 */
export function imageFailuresBoard(): HarnessBoard {
  return {
    blocks: [
      image(
        "image-not-loaded",
        { x: 0, y: 0, w: 320, h: 240 },
        picture("d4", 800, 600),
        "A lost photo",
      ),
      image(
        "image-not-decoded",
        { x: 400, y: 0, w: 320, h: 240 },
        picture("e5", 800, 600),
        "A damaged photo",
      ),
    ],
    connectors: [],
    results: [],
  };
}
