/**
 * @module
 * Full screen's layout (agent chat step 4, section 4.5 and 5.30): everything under the title bar on
 * `background`, with the messages and the composer in one column `prompt-box-width` wide, centered.
 * The column is a style, not a wrapper: wrapping the composer would give it a new parent and remount
 * it, and the composer is one element across every shape. Escape exits to the shape full screen was
 * entered from, which the layer's key handling runs as `app.chat.leave`.
 */
import type { CSSProperties } from "react";

/**
 * The style that puts a child in full screen's centered column: as wide as `prompt-box-width`, never
 * wider than the area, centered by its margins.
 */
export const FULL_SCREEN_COLUMN: CSSProperties = Object.freeze({
  width: "100%",
  maxWidth: "var(--prompt-box-width)",
  marginInline: "auto",
});

/**
 * The padding full screen gives the area: `space-6` at the foot, under the composer; the content
 * keeps its own `space-16` at the top.
 */
export const FULL_SCREEN_PADDING = "0 var(--space-4) var(--space-6)";
