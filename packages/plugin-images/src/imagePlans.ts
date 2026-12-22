/**
 * @module
 * Adding an image (#176, ADR-0117): `board.image.add` places a picture already stored in the vault
 * (`vault.image.store` answers it) centered on a point, at the width asked for or its picture's
 * own size, at most 1,000 board units on its long side, its height always following the picture's
 * proportions and neither side below the image's smallest, 16 units. Matching sizes, cropping,
 * replacing a picture and setting alt text plan here too. Each plans wherever a board is planned
 * (the board worker, the core's MCP gateway) while the images plugin is on (ADR-0388).
 */
import { CommandError, planBlockAdd, type PlanBoard, type PlanPlace } from "@notorious/commands";
import {
  type Block,
  blockDefinition,
  croppedSize,
  IMAGE_MINIMUM_SIZE,
  type ImageAsset,
  imageSizeWithin,
  MAX_ORIGINAL_SIDE,
  type Size,
} from "@notorious/model/blocks";
import type { BoardOperation, ImageCrop } from "@notorious/protocol";
import { IMAGE } from "./imageDefinition.ts";

/**
 * The largest side a block may have, in board units, as the board takes it.
 */
const MAX_SIDE = 1e6;

/**
 * What `board.image.add` takes: the new block's id, the picture, the point it is centered on,
 * optionally its width (its height follows), its alt text, its caption, the frame it goes in and
 * how far it is turned.
 */
export interface ImageAddInput {
  readonly id: string;
  readonly image: ImageAsset;
  readonly x: number;
  readonly y: number;
  readonly w?: number;
  readonly text?: string;
  readonly title?: string;
  readonly parent?: string;
  readonly rotation?: number;
}

/**
 * The size an image is placed at: `width` wide and as high as the picture's proportions make it,
 * or without a width the picture's own size within 1,000 units on its long side; scaled so
 * neither side is under 16 units or over the board's largest.
 */
export function imagePlacedSize(
  picture: Pick<ImageAsset, "width" | "height">,
  width?: number,
): Size {
  if (width === undefined) return imageSizeWithin(picture, MAX_ORIGINAL_SIDE);
  const ratio = picture.height / picture.width;
  // The width that keeps both sides at least the smallest and at most the largest.
  const least = Math.max(IMAGE_MINIMUM_SIZE.w, IMAGE_MINIMUM_SIZE.h / ratio);
  const most = Math.min(MAX_SIDE, MAX_SIDE / ratio);
  const w = Math.min(most, Math.max(least, width));
  return {
    w: Math.max(IMAGE_MINIMUM_SIZE.w, Math.round(w)),
    h: Math.max(IMAGE_MINIMUM_SIZE.h, Math.min(MAX_SIDE, Math.round(w * ratio))),
  };
}

/**
 * The add of an image centered on its point, checked as `board.block.add` checks a block.
 */
export function planImageAdd(input: ImageAddInput, at: PlanPlace): BoardOperation[] {
  const size = imagePlacedSize(input.image, input.w);
  return planBlockAdd({
    id: input.id,
    kind: IMAGE.kind,
    x: Math.round(input.x - size.w / 2),
    y: Math.round(input.y - size.h / 2),
    w: size.w,
    h: size.h,
    image: { ...input.image },
    ...(input.text === undefined ? {} : { text: input.text }),
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.parent === undefined ? {} : { parent: input.parent }),
    ...(input.rotation === undefined ? {} : { rotation: input.rotation }),
  }, at);
}

/**
 * What `board.image.match_size` takes: the images, the first the one the rest match, and whether
 * their widths or their heights are matched.
 */
export interface MatchSizeInput {
  readonly ids: readonly string[];
  readonly dimension: "width" | "height";
}

/**
 * Resizes every image after the first to the first's width or height, each keeping its own
 * proportions, as the reference whiteboard's Match width and Match height do. Refused with
 * `missing` for a block not on the board and `bad_block` for one that is not an image; an image
 * already that size is left as it is.
 */
export function planMatchSize(input: MatchSizeInput, board: PlanBoard): BoardOperation[] {
  const images = input.ids.map((id) => {
    const block = board.block(id);
    if (block === undefined) throw new CommandError("missing", `no block ${id}`);
    if (blockDefinition(block.kind)?.fields.image !== true) {
      throw new CommandError("bad_block", `${id} is not an image`);
    }
    return block;
  });
  const [first, ...rest] = images;
  if (first === undefined) return [];
  return rest.flatMap((image): BoardOperation[] => {
    const ratio = image.h / image.w;
    const w = input.dimension === "width" ? first.w : first.h / ratio;
    const size = {
      w: Math.min(MAX_SIDE, Math.max(IMAGE_MINIMUM_SIZE.w, Math.round(w))),
      h: Math.min(MAX_SIDE, Math.max(IMAGE_MINIMUM_SIZE.h, Math.round(w * ratio))),
    };
    if (size.w === image.w && size.h === image.h) return [];
    return [{ action: "resize", id: image.id, w: size.w, h: size.h }];
  });
}

/**
 * What `board.image.size` takes: the images, and whether they are set to their original size or to
 * half of it.
 */
export interface SizeInput {
  readonly ids: readonly string[];
  readonly size: "original" | "half";
}

/**
 * Sets each image to its original size, or half of it (#1896, the reference whiteboard's Size
 * menu): the part of the picture it shows, a pixel to a unit within 1,000 units on its long side,
 * times a half for `half`, never under 16, about the image's middle. Refused with `missing` for a
 * block not on the board and
 * `bad_block` for one that is no image; an image already that size is left as it is.
 */
export function planSize(input: SizeInput, board: PlanBoard): BoardOperation[] {
  return input.ids.flatMap((id): BoardOperation[] => {
    const block = imageBlock(board, id);
    const original = imageSizeWithin(croppedSize(block.image), MAX_ORIGINAL_SIDE);
    const share = input.size === "half" ? 0.5 : 1;
    const w = Math.max(IMAGE_MINIMUM_SIZE.w, Math.round(original.w * share));
    const h = Math.max(IMAGE_MINIMUM_SIZE.h, Math.round(original.h * share));
    if (w === block.w && h === block.h) return [];
    return [
      { action: "resize", id, w, h },
      {
        action: "move",
        id,
        x: Math.round(block.x + (block.w - w) / 2),
        y: Math.round(block.y + (block.h - h) / 2),
      },
    ];
  });
}

/**
 * The whole picture, as a crop.
 */
const WHOLE: ImageCrop = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

/**
 * The image block `id` names, or a refusal: `missing` for no such block, `bad_block` for one that
 * shows no picture.
 */
function imageBlock(board: PlanBoard, id: string): Block & { readonly image: ImageAsset } {
  const block = board.block(id);
  if (block === undefined) throw new CommandError("missing", `no block ${id}`);
  const image = block.image;
  if (blockDefinition(block.kind)?.fields.image !== true || image === undefined) {
    throw new CommandError("bad_block", `${id} is not an image`);
  }
  return { ...block, image };
}

/**
 * An image on the board: its box and the picture it shows.
 */
export interface PlacedImage {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly image: ImageAsset;
}

/**
 * Where an image goes when cropped to `rect`, or with null shown whole again (ADR-0124): the
 * picture stays where it is on the board and the box becomes the part it shows, at the scale it is
 * drawn at. The original is never changed.
 */
export function croppedPlace(block: PlacedImage, rect: ImageCrop | null): PlacedImage {
  const { image } = block;
  const was = image.crop ?? WHOLE;
  const now = rect ?? WHOLE;
  // Board units per pixel of the picture, across and down, as the image is drawn now.
  const across = block.w / (was.w * image.width);
  const down = block.h / (was.h * image.height);
  const { crop: _crop, ...whole } = image;
  return {
    image: rect === null ? whole : { ...whole, crop: { ...now } },
    x: block.x + (now.x - was.x) * image.width * across,
    y: block.y + (now.y - was.y) * image.height * down,
    w: Math.max(1, now.w * image.width * across),
    h: Math.max(1, now.h * image.height * down),
  };
}

/**
 * An image's height once its picture is replaced by `picture`: its width kept, its height
 * following the new picture's proportions.
 */
export function replacedHeight(w: number, picture: ImageAsset): number {
  return Math.min(MAX_SIDE, Math.max(1, w * picture.height / picture.width));
}

/**
 * Whether `rect` keeps a square of `image`'s picture, to within two pixels or one percent.
 */
function squareWithin(rect: ImageCrop | null, image: ImageAsset): boolean {
  if (rect === null) return false;
  const across = rect.w * image.width;
  const down = rect.h * image.height;
  return Math.abs(across - down) <= Math.max(2, Math.max(across, down) / 100);
}

/**
 * Crops an image to `rect`, or with null shows its whole picture again, as `croppedPlace` places
 * it (ADR-0124).
 */
export function planCrop(
  input: { readonly id: string; readonly rect: ImageCrop | null },
  board: PlanBoard,
): BoardOperation[] {
  const block = imageBlock(board, input.id);
  // A circle is cut from a square of the picture, so a crop that names it keeps one (#1896); any
  // other part would draw an ellipse.
  const circle = input.rect?.shape === "circle";
  if (circle && !squareWithin(input.rect, block.image)) {
    throw new CommandError("invalid", "a circle crop keeps a square of the picture");
  }
  const place = croppedPlace(block, input.rect);
  return [
    { action: "picture", id: block.id, image: place.image },
    { action: "move", id: block.id, x: place.x, y: place.y },
    { action: "resize", id: block.id, w: place.w, h: place.h },
  ];
}

/**
 * Replaces an image's picture with another already in the vault (ADR-0124): the image keeps its
 * top left corner and its width, its height follows the new picture's proportions, its crop goes,
 * and its alt text is cleared, since it described the picture that went.
 */
export function planReplace(
  input: { readonly id: string; readonly image: ImageAsset },
  board: PlanBoard,
): BoardOperation[] {
  const block = imageBlock(board, input.id);
  const { crop: _crop, ...picture } = input.image;
  const h = replacedHeight(block.w, picture);
  return [
    { action: "picture", id: block.id, image: picture },
    { action: "resize", id: block.id, w: block.w, h },
    ...(block.text === ""
      ? []
      : [{ action: "delete" as const, id: block.id, at: 0, length: block.text.length }]),
  ];
}

/**
 * Sets an image's alt text (ADR-0124): its whole text replaced by `text`, as plain text. The same
 * text changes nothing.
 */
export function planAltText(
  input: { readonly id: string; readonly text: string },
  board: PlanBoard,
): BoardOperation[] {
  const block = imageBlock(board, input.id);
  if (block.text === input.text) return [];
  return [
    ...(block.text === ""
      ? []
      : [{ action: "delete" as const, id: block.id, at: 0, length: block.text.length }]),
    ...(input.text === ""
      ? []
      : [{ action: "insert" as const, id: block.id, at: 0, text: input.text }]),
  ];
}
