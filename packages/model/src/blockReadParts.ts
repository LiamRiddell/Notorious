/**
 * @module
 * The parts of a block read that each kind takes or leaves (board.ts `readBlock`): a frame's
 * options, a flip, a turn, a stroke's points and a picture, the stamps and the vote count. Each
 * reads a malformed stored value as none, and none is ever rewritten by a read.
 */
import { readFlip, readPreset, readRotation } from "@notorious/protocol";
import type { BlockStamp } from "@notorious/protocol";
import type { Block } from "./blocks/block.ts";
import type { blockDefinition } from "./blocks/registry.ts";
import { clamp } from "@notorious/common";
import { cutWhole } from "./textCut.ts";
import { MAX_COORDINATE, MAX_SIZE, MAX_TEXT, MAX_TITLE } from "./limits.ts";
import type { StoredBox } from "./blockBoxes.ts";

/**
 * A frame's options as read, and its place in the order of frames when it holds one (#139): a
 * malformed key has already read as none, which puts the frame after every keyed frame.
 */
export function framingOf(
  preset: string,
  contentHidden: boolean,
  clip: boolean,
  frameOrder: string | null,
): Pick<Block, "preset" | "contentHidden" | "clip" | "frameOrder"> {
  return {
    preset: readPreset(preset),
    contentHidden,
    clip,
    ...(frameOrder === null ? {} : { frameOrder }),
  };
}

/**
 * A block's flip flags as read (#163, ADR-0218): each only when stored true and only for a kind
 * that flips, so a hostile value and a flag on a sticky both read as not flipped.
 */
export function flipsOf(
  definition: { readonly flips: boolean },
  flipX: unknown,
  flipY: unknown,
): Pick<Block, "flipX" | "flipY"> {
  if (!definition.flips) return {};
  return {
    ...(readFlip(flipX) ? { flipX: true } : {}),
    ...(readFlip(flipY) ? { flipY: true } : {}),
  };
}

/**
 * A rotation is read only for a kind that turns, turned into (-180, 180]; 0 is left out
 * (ADR-0104).
 */
export function rotationOf(definition: { readonly rotatable: boolean }, rotation: unknown): {
  readonly rotation?: number;
} {
  const turned = definition.rotatable ? readRotation(rotation) : 0;
  return turned === 0 ? {} : { rotation: turned };
}

/**
 * The points of a kind drawn from them (ADR-0106) and the picture of a kind that shows one
 * (ADR-0117), each only when stored; a malformed one reads as none, which shows as missing.
 */
export function drawnOf(
  fields: Pick<NonNullable<ReturnType<typeof blockDefinition>>, "fields">["fields"],
  points: NonNullable<Block["points"]> | null,
  image: NonNullable<Block["image"]> | null,
): Partial<Pick<Block, "points" | "image">> {
  return {
    ...(fields.points === true && points !== null ? { points } : {}),
    ...(fields.image === true && image !== null ? { image } : {}),
  };
}

/**
 * The stamps (#227) and the vote count (#1010) a block read holds: each only when stored, a
 * malformed one having read as none.
 */
export function stampsOf(
  created: BlockStamp | null,
  edited: BlockStamp | null,
  votes: number | null,
): Pick<Block, "created" | "edited" | "votes"> {
  return {
    ...(created === null ? {} : { created }),
    ...(edited === null ? {} : { edited }),
    ...(votes === null ? {} : { votes }),
  };
}

/**
 * A stored block's place, size, title and text brought inside the limits every write keeps to
 * (#810): a coordinate past a billion reads as a billion, a side as 1 to a million, and a title
 * or text cut at its limit, on a whole character. Only a hostile document, or two replicas each
 * within the limit merging past it, stores more; read as it is, one such block made the page
 * refuse the whole board. What is stored is never rewritten by a read.
 */
export function withinLimits(
  fields: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly title: string;
    readonly text: string;
  },
): { x: number; y: number; w: number; h: number; title: string; text: string } {
  return {
    x: clamp(fields.x, -MAX_COORDINATE, MAX_COORDINATE),
    y: clamp(fields.y, -MAX_COORDINATE, MAX_COORDINATE),
    w: clamp(fields.w, 1, MAX_SIZE),
    h: clamp(fields.h, 1, MAX_SIZE),
    title: cutWhole(fields.title, MAX_TITLE),
    text: cutWhole(fields.text, MAX_TEXT),
  };
}

/**
 * A block's stored fields with its box from `boxes` (ADR-0414 §1), the only place a board keeps
 * one: a corner or a size that does not read there reads as the origin and the smallest size,
 * whatever the block's own map holds (vault format 3 has no board that kept it there). Without a
 * `box` the fields are a piece's own plain value (an archive's checkpoint), read as they are.
 */
export function boxed<Fields extends { readonly x: number; readonly y: number }>(
  fields: Fields & { readonly w: number; readonly h: number },
  box: StoredBox | undefined,
): Fields & { readonly w: number; readonly h: number } {
  if (box === undefined) return fields;
  return { ...fields, ...(box.place ?? { x: 0, y: 0 }), ...(box.size ?? { w: 1, h: 1 }) };
}
