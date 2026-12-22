/**
 * @module
 * An image block's picture, as it travels (#176, ADR-0117): the vault blob holding the original
 * file, named by the SHA-256 of its bytes and its extension (`blobs/<sha256>.<ext>`, written once
 * and never changed), and the picture's own width and height in pixels, read from the file's header
 * when it came in. Only an image takes one, and an image needs one, which its block definition says
 * (`@notorious/model`). The bytes never travel with the board: a replica draws the picture once the
 * blob reaches its vault, and a placeholder of the block's size until then.
 */
import {
  type InferReadonly,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
} from "@notorious/validation";

/**
 * The picture formats an image holds, by the name the file's header gives them. A GIF shows its
 * first frame; an SVG is only ever drawn as a picture, never put into the page, so nothing in it
 * runs or loads (ADR-0117).
 */
export const IMAGE_FORMATS = Object.freeze(["png", "jpeg", "gif", "webp", "bmp", "svg"] as const);

/**
 * One of the picture formats an image holds.
 */
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

/**
 * The extension each format's blob is stored under.
 */
export const IMAGE_EXTENSIONS: Readonly<Record<ImageFormat, string>> = Object.freeze({
  png: "png",
  jpeg: "jpg",
  gif: "gif",
  webp: "webp",
  bmp: "bmp",
  svg: "svg",
});

/**
 * The longest side a picture may have, in pixels: past any picture the 32 megapixel limit lets in
 * that is not a sliver, and as far as the formats' own headers reach.
 */
export const MAX_IMAGE_SIDE = 65_535;

/**
 * The largest picture file: 30 MB, as the reference whiteboard's.
 */
export const MAX_IMAGE_FILE = 30 * 1024 * 1024;

/**
 * The longest a picture file's bytes are as base64: four characters for every three bytes.
 */
export const MAX_IMAGE_BASE64 = Math.ceil(MAX_IMAGE_FILE / 3) * 4;

/**
 * A picture file's bytes as base64, as they cross between the page, an agent and the core: the
 * standard alphabet with its padding, at most `MAX_IMAGE_BASE64` characters.
 */
export const IMAGE_DATA = refine(
  text({
    max: MAX_IMAGE_BASE64,
    min: 4,
    pattern: /^[A-Za-z0-9+/]+={0,2}$/,
    description: "The picture file's bytes in base64, at most 30 MB",
  }),
  (data) => data.length % 4 === 0,
  "must be base64, padded to a multiple of four characters",
);

/**
 * What an image's `asset` may name (#1985, ADR-0486): the registry asset that holds the original
 * picture, as its 26-character id and the extension of the picture's format (`<id>.png`), or a
 * blob name an older board kept, 64 lowercase hex digits of the SHA-256 of the bytes and the
 * extension. The extension is a hint the core wrote from the bytes it sniffed; nothing trusts it
 * (the core sniffs the bytes again whenever it reads them), and the id before the dot is what
 * points at the registry (`registryIdOf`).
 */
export const IMAGE_ASSET_PATTERN =
  /^(?:[0-9a-f]{64}|[0-9A-HJKMNP-TV-Z]{26})\.(?:png|jpg|gif|webp|bmp|svg)$/;

/**
 * A picture side in pixels: a whole number from 1 to `MAX_IMAGE_SIDE`.
 */
function side(description: string) {
  return number({ min: 1, max: MAX_IMAGE_SIDE, whole: true, description });
}

/**
 * The smallest share of a picture a crop keeps, each way: one pixel of the largest picture.
 */
export const MIN_CROP_SHARE = 1 / MAX_IMAGE_SIDE;

/**
 * A share of a picture's side, from 0 to 1.
 */
function share(description: string) {
  return number({ min: 0, max: 1, description });
}

/**
 * The outlines a crop may have besides the rectangle every crop has when it names none (#1896):
 * the circle, the largest ellipse in the crop's box, which is a circle once the box is square.
 */
export const CROP_SHAPES = Object.freeze(["circle"] as const);

/**
 * One of the outlines a crop may have.
 */
export type CropShape = (typeof CROP_SHAPES)[number];

/**
 * How an image is cropped (#180, ADR-0124): the part of its picture it shows, as shares of the
 * picture's width and height from its top left corner, so the original is never changed. Each
 * side keeps at least `MIN_CROP_SHARE`, and the part never reaches past the picture. A crop may
 * name a `shape` (the circle, #1896); left out, the image shows the rectangle it always did, so no
 * data version changes.
 */
export const IMAGE_CROP = refine(
  object({
    x: share("Where the crop starts across, as a share of the picture's width"),
    y: share("Where the crop starts down, as a share of the picture's height"),
    w: share("How much of the picture's width the crop keeps"),
    h: share("How much of the picture's height the crop keeps"),
    shape: optional(
      oneOf(CROP_SHAPES, "The crop's outline: `circle`, or the rectangle when left out"),
    ),
  }),
  (crop) =>
    crop.w >= MIN_CROP_SHARE && crop.h >= MIN_CROP_SHARE && crop.x + crop.w <= 1 + 1e-9 &&
    crop.y + crop.h <= 1 + 1e-9,
  "must keep part of the picture and stay inside it",
);

/**
 * How an image is cropped: the part of its picture it shows, in shares of the picture.
 */
export type ImageCrop = InferReadonly<typeof IMAGE_CROP>;

/**
 * The fields of an image's picture: the blob that holds it, its size in pixels, and how it is
 * cropped, left out for the whole picture.
 */
export const IMAGE_ASSET_FIELDS = Object.freeze({
  asset: text({
    max: 69,
    pattern: IMAGE_ASSET_PATTERN,
    description: "The registry asset holding the original picture: its id and its extension",
  }),
  width: side("The picture's width in pixels"),
  height: side("The picture's height in pixels"),
  crop: optional(IMAGE_CROP),
});

/**
 * An image's picture as an edit and a read carry it: the blob that holds it and its size in pixels.
 */
export const IMAGE_ASSET = object(IMAGE_ASSET_FIELDS);

/**
 * An image's picture: its blob and its size in pixels.
 */
export type ImageAsset = InferReadonly<typeof IMAGE_ASSET>;

/**
 * The format of a blob an image points at, from its extension, or null for a name that is not an
 * image's.
 */
export function imageFormatOf(asset: string): ImageFormat | null {
  if (!IMAGE_ASSET_PATTERN.test(asset)) return null;
  const extension = asset.slice(asset.lastIndexOf(".") + 1);
  return IMAGE_FORMATS.find((format) => IMAGE_EXTENSIONS[format] === extension) ?? null;
}
