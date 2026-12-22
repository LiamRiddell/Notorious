/**
 * @module
 * The fake board's image edits (#180, ADR-0124), as the core plans them: `board.image.crop` keeps
 * the picture still and makes the box the part it shows, `board.image.replace` keeps the corner
 * and width, follows the new picture's proportions and clears the crop and the alt text, and
 * `board.image.alt_text` replaces the image's whole text, and `board.image.size` sets images to
 * their original size or half of it about their middles (#1896). A block that shows no picture,
 * or an input out of shape, is refused, never thrown.
 */
import type { SceneBlock } from "@notorious/canvas";
import { croppedPlace, replacedHeight } from "@notorious/plugin-images/commands";
import {
  blockDefinition,
  croppedSize,
  IMAGE_MINIMUM_SIZE,
  imageSizeWithin,
  MAX_ALT_TEXT,
  MAX_ORIGINAL_SIDE,
} from "@notorious/model/blocks";
import { IMAGE_ASSET, IMAGE_CROP, type ImageAsset } from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * The blocks a command changes, read and written by id.
 */
export interface ImageDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
}

/**
 * The image `id` names with its picture, or why not.
 */
function imageOf(
  draft: ImageDraft,
  id: unknown,
): (SceneBlock & { image: ImageAsset }) | string {
  const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
  if (block === undefined) return "no such block";
  const image = block.image;
  if (
    blockDefinition(block.kind)?.fields.image !== true || image === undefined
  ) return "bad_block";
  return { ...block, image };
}

/**
 * Sets `block` on the draft, marking it changed.
 */
function put(draft: ImageDraft, block: SceneBlock): undefined {
  draft.blocks.set(block.id, block);
  draft.changedBlocks.add(block.id);
  return undefined;
}

/**
 * Sets the images `input` names to their original size or half of it, as `planSize` does: the part
 * of the picture shown within `MAX_ORIGINAL_SIDE` on its long side, times a half for `half`, never
 * under the image's minimum, about the box's middle. Undefined when applied, why when refused.
 */
function sizeInDraft(
  draft: ImageDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const ids = input["ids"];
  const size = input["size"];
  if (!Array.isArray(ids) || (size !== "original" && size !== "half")) return "not a size";
  for (const id of ids) {
    const block = imageOf(draft, id);
    if (typeof block === "string") return block;
    const original = imageSizeWithin(croppedSize(block.image), MAX_ORIGINAL_SIDE);
    const share = size === "half" ? 0.5 : 1;
    const w = Math.max(IMAGE_MINIMUM_SIZE.w, Math.round(original.w * share));
    const h = Math.max(IMAGE_MINIMUM_SIZE.h, Math.round(original.h * share));
    put(draft, {
      ...block,
      w,
      h,
      x: Math.round(block.x + (block.w - w) / 2),
      y: Math.round(block.y + (block.h - h) / 2),
    });
  }
  return undefined;
}

/**
 * Applies an image edit: undefined when applied, why when refused, and null when `command` is no
 * image edit.
 */
export function imageInDraft(
  draft: ImageDraft,
  command: string,
  input: Readonly<Record<string, unknown>>,
): string | undefined | null {
  if (command === "board.image.size") return sizeInDraft(draft, input);
  if (
    command !== "board.image.crop" && command !== "board.image.replace" &&
    command !== "board.image.alt_text"
  ) return null;
  const block = imageOf(draft, input["id"]);
  if (typeof block === "string") return block;
  // Alt text: any string within the length cap.
  if (command === "board.image.alt_text") {
    const text = input["text"];
    if (typeof text !== "string" || text.length > MAX_ALT_TEXT) {
      return "not alt text";
    }
    return put(draft, { ...block, text });
  }
  // Replace: swap in the new picture, drop its crop and refit the height to its proportions.
  if (command === "board.image.replace") {
    const picture = check(IMAGE_ASSET, input["image"]);
    if (!picture.ok) return "not a picture";
    const { crop: _crop, ...whole } = picture.value;
    return put(draft, {
      ...block,
      image: whole,
      h: replacedHeight(block.w, whole),
      text: "",
    });
  }
  // Crop: a null rect clears the crop, otherwise the rect must be a valid crop.
  const rect = input["rect"] === null ? null : check(IMAGE_CROP, input["rect"]);
  if (rect !== null && !rect.ok) return "not a crop";
  return put(draft, {
    ...block,
    ...croppedPlace(block, rect === null ? null : rect.value),
  });
}
