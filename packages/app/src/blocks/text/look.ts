/**
 * @module
 * How a text block's text is laid out on the page (ADR-0079), shared by its card and its editor
 * so the two draw the same: the kit's TextBlock with the block's own type size, typeface and
 * color, its lines 1.4 times the type size apart as the canvas draws them, and its width set by
 * the text (`auto`, no line wraps but at a line break) or by the box (`fixed`, the text wrapping
 * at it and breaking a word too long for a line).
 */
import type { CSSProperties } from "react";
import { readStyle, resolveStyle, TEXT, type TextAlign } from "@notorious/model/blocks";
import { cardStyle } from "../shared/cardStyle.ts";
import type { SceneBlock } from "../shared/contract.ts";

/**
 * The kit's TextBlock sets its text in a fixed type style (`text-body`) on an inner box; these
 * hand the block's own size, typeface and line height on to that box, marked important because
 * the kit's sheet is not in a cascade layer and Tailwind's utilities are. The line height is the
 * model's `TEXT_LEADING`, written out because Tailwind reads class names from the source.
 */
export const FOLLOWS_BLOCK = [
  "[&_.text-body]:[font-size:inherit]!",
  "[&_.text-body]:[font-family:inherit]!",
  "[&_.text-body]:[line-height:1.4]!",
  // Each paragraph reads in its own direction (ADR-0311); the same rule `PARAGRAPH_LOOK` writes.
  "[&_.text-body]:[unicode-bidi:plaintext]!",
].join(" ");

/**
 * An auto-width text never wraps but at a line break.
 */
const AUTO_WIDTH = "[&_.text-body]:[white-space:pre]!";

/**
 * A fixed-width text wraps at its width, keeping its line breaks.
 */
const FIXED_WIDTH = "[&_.text-body]:[white-space:pre-wrap]!";

/**
 * Whether a text block's width follows its text.
 */
export function autoWidth(block: SceneBlock): boolean {
  return resolveStyle(TEXT, readStyle(TEXT, block.style)).widthMode !== "fixed";
}

/**
 * The kit's word for an alignment.
 */
const KIT_ALIGN: Readonly<Record<TextAlign, "start" | "center" | "end">> = Object.freeze({
  left: "start",
  center: "center",
  right: "end",
});

/**
 * The kit TextBlock's props for a block: its class, style and alignment.
 */
export function textLook(block: SceneBlock): {
  readonly className: string;
  readonly style: CSSProperties;
  readonly align: "start" | "center" | "end";
} {
  const auto = autoWidth(block);
  const resolved = resolveStyle(TEXT, readStyle(TEXT, block.style));
  const style: CSSProperties = { ...cardStyle(TEXT, block.style), fontSize: resolved.fontSize };
  return {
    className: `${FOLLOWS_BLOCK} ${auto ? AUTO_WIDTH : FIXED_WIDTH}`,
    style: auto ? style : { ...style, width: block.w, display: "flex" },
    align: KIT_ALIGN[resolved.textAlign ?? "left"],
  };
}
