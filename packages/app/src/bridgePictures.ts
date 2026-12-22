/**
 * @module
 * The picture directory of one open board over the bridge (#1108): each picture's bytes read from
 * the core by `image.read`, decoded and released on the page, and the board told when a picture
 * changed. A reply that is not base64 is refused as a format error, never drawn.
 */
import { FormatError } from "@notorious/validation/errors";
import { PictureDirectory, type PictureLoader } from "./boardPictures.ts";
import type { Bridge } from "./bridge.ts";
import { decodePicture, releasePicture } from "./pictureDecode.ts";
import { base64ToBytesSliced } from "./base64.ts";

/**
 * Reads a picture's bytes through `bridge` by `image.read`: refused as a format error when the core
 * answers text that is not base64, so nothing undecodable is drawn.
 */
export function bridgePictureLoader(bridge: Pick<Bridge, "call">): PictureLoader {
  return async (image) => {
    const bytes = await base64ToBytesSliced(
      (await bridge.call("image.read", { asset: image.asset })).data,
    );
    if (bytes === null) {
      throw new FormatError({
        message: "the core answered a picture that is not base64",
        part: "page",
      });
    }
    return bytes;
  };
}

/**
 * The directory that loads, decodes and releases a board's pictures through `bridge`, calling
 * `changed` with each picture's asset when it is ready to draw again.
 */
export function bridgePictures(
  bridge: Pick<Bridge, "call">,
  changed: (asset: string) => void,
): PictureDirectory {
  return new PictureDirectory({
    load: bridgePictureLoader(bridge),
    decode: decodePicture,
    release: releasePicture,
    changed,
  });
}
