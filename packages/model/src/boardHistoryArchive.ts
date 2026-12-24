/**
 * @module
 * Reads a block the history archive kept (ADR-0064) the way the board reads one, so a replay shows
 * it as the board did. Split from `boardHistory.ts` (#1541), which reads a board's own history
 * change by change; this file reads a piece of the archive, which holds a block's fields as plain
 * data and no Loro document.
 */
import { BLOCK_REACTIONS, BLOCK_TAGS, type Reaction, STYLE_FIELDS } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { checkLines, checkMarks, type TextFormat } from "./blocks/textMarks.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { ITEM_ID } from "./limits.ts";
import { readBlock } from "./board.ts";
import { STYLE_KEYS } from "./boardStyles.ts";
import { LAYER_KEY } from "./boardLayers.ts";
import type { HistoryBlock } from "./boardHistory.ts";

/**
 * A block's fields as the history archive keeps them (ADR-0064), its style as one object.
 */
export interface ArchivedBlockFields {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
  readonly parent: string | null;
  readonly collapsed: boolean;
  readonly style: Readonly<Record<string, unknown>>;
  /**
   * Its stacking key (#187), left out by a piece written before blocks had one.
   */
  readonly z?: string;
  /**
   * Whether it was locked in place and who locked it (#132), left out by a piece written before
   * blocks had a lock.
   */
  readonly locked?: boolean;
  readonly lockedBy?: { readonly kind: string; readonly name: string } | null;
  /**
   * A frame's preset, hidden content and clipping (ADR-0090), left out for every other kind and
   * by a piece written before frames had them.
   */
  readonly preset?: string;
  readonly contentHidden?: boolean;
  readonly clip?: boolean;
  /**
   * How far it was turned (ADR-0104), left out when it was not and by a piece written before
   * blocks turned.
   */
  readonly rotation?: number;
  /**
   * Whether it was mirrored left to right and top to bottom (ADR-0218), each left out when it was
   * not and by a piece written before blocks flipped.
   */
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /**
   * What it linked to (#226), left out when it linked nowhere and by a piece written before links.
   */
  readonly href?: string;
  /**
   * Whether it folded away what it leads to (ADR-0139), left out when it did not and by a piece
   * written before folds.
   */
  readonly folded?: boolean;
  /**
   * A frame's place in the order of frames (#139, ADR-0205), left out when it had none and by a
   * piece written before frame order.
   */
  readonly frameOrder?: string;
  /**
   * A drawing's points (ADR-0106), left out for every other kind and by a piece written before
   * drawings.
   */
  readonly points?: number[];
  /**
   * An image's picture (ADR-0117), left out for every other kind and by a piece written before
   * images.
   */
  readonly image?: { readonly asset: string; readonly width: number; readonly height: number };
  /**
   * The board a board link pointed at (ADR-0072, ADR-0175), left out for every other kind and by
   * a piece written before archive format 2.
   */
  readonly target?: string;
  /**
   * The id of the layer it named (ADR-0134, ADR-0175), left out for Default and by a piece
   * written before archive format 2.
   */
  readonly layer?: string;
  /**
   * The ids of the board's tags it carried, in the board's order, as the board read them then
   * (ADR-0123, ADR-0175); left out when it carried none and by a piece written before archive
   * format 2.
   */
  readonly tags?: readonly string[];
  /**
   * The emoji people reacted with and who chose each (#894, ADR-0184), as the block held them then;
   * left out when nobody reacted and by a piece written before archive format 3.
   */
  readonly reactions?: readonly Reaction[];
}

/**
 * Reads a block the history archive kept the way the board reads one, so a replay shows it as
 * the board did: a kind this build does not know gives null, and each field the kind does not
 * take, or holds badly, falls back as on the board. Its tags were read against the board's tags
 * when the piece was written, so they are kept as they are when they are a list of tag ids, at
 * most eight and none twice, and read as none otherwise.
 */
export function readArchivedBlock(id: string, fields: ArchivedBlockFields): HistoryBlock | null {
  if (!ITEM_ID.test(id)) return null;
  const stored: Record<string, unknown> = {
    kind: fields.kind,
    x: fields.x,
    y: fields.y,
    w: fields.w,
    h: fields.h,
    title: fields.title,
    parent: fields.parent,
    collapsed: fields.collapsed,
    z: fields.z,
    locked: fields.locked,
    lockedBy: fields.lockedBy,
    preset: fields.preset,
    contentHidden: fields.contentHidden,
    clip: fields.clip,
    rotation: fields.rotation,
    flipX: fields.flipX,
    flipY: fields.flipY,
    href: fields.href,
    folded: fields.folded,
    frameOrder: fields.frameOrder,
    points: fields.points,
    image: fields.image,
    target: fields.target,
    [LAYER_KEY]: fields.layer,
  };
  // Only the style's own known fields are carried over, under the keys the board stores them by.
  for (const field of STYLE_FIELDS) {
    if (Object.hasOwn(fields.style, field)) stored[STYLE_KEYS[field]] = fields.style[field];
  }
  const block = readBlock(id, stored);
  if (block === undefined) return null;
  const { text: _text, marks: _marks, lines: _lines, ...rest } = block;
  const tags = check(BLOCK_TAGS, fields.tags);
  const reactions = check(BLOCK_REACTIONS, fields.reactions);
  const withTags = tags.ok && tags.value.length > 0 ? { ...rest, tags: tags.value } : rest;
  // The reactions were read when the piece was written; they are kept when they are a list the
  // board could have read, and read as none otherwise.
  return reactions.ok && reactions.value.length > 0
    ? { ...withTags, reactions: reactions.value }
    : withTags;
}

/**
 * Reads the marks and list lines the archive kept with a block's text (ADR-0121): each list as it
 * is when `kind` takes it and all of it fits `text`, and as none otherwise, so a piece made by hand
 * puts no mark past the end of a text and no link the board would refuse into a replay.
 */
export function readArchivedFormat(kind: unknown, text: string, format: TextFormat): TextFormat {
  const rule = blockDefinition(kind)?.fields.richText;
  const marks = checkMarks(format.marks ?? [], text, rule);
  const lines = checkLines(format.lines ?? [], text, rule, true);
  return {
    ...(marks.ok && marks.value.length > 0 ? { marks: marks.value } : {}),
    ...(lines.ok && lines.value.length > 0 ? { lines: lines.value } : {}),
  };
}
