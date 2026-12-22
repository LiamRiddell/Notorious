/**
 * @module
 * The styles a block header's elements share (design specification 3.1): the name pill, its icon
 * and title, the action pill and its buttons and glyphs, and the one focus ring. They are plain
 * records the name label layer (`nameLabels.ts`) writes onto its elements once, when it makes
 * them; what changes with a state (the pill's colors, its ring) is in `headerPillLook.ts`.
 */
import { ACTION_BUTTON, ACTION_GAP, ACTION_PADDING } from "./headerActions.ts";

/**
 * The style every header's pill shares (§3.1): a pill of the header's height with its edge,
 * shadow and radius, the icon then the title `space-2` apart, in the kit's `text-label` class.
 */
export const HEADER_STYLE: Readonly<Record<string, string>> = Object.freeze({
  position: "absolute",
  left: "0",
  top: "0",
  boxSizing: "border-box",
  transformOrigin: "0 0",
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  height: "var(--block-header-height)",
  borderWidth: "1px",
  borderStyle: "solid",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-xs)",
  whiteSpace: "nowrap",
  unicodeBidi: "isolate",
  transitionProperty: "background-color, border-color, color, box-shadow",
  transitionDuration: "var(--duration-fast)",
  transitionTimingFunction: "var(--ease-standard)",
});

/**
 * The ink a masked glyph is painted in: the given color, unless the page names its own in
 * `--nui-header-icon-ink`, as the forced-colors amendment does with `CanvasText`, since forced
 * colors would otherwise repaint a mask's ground as `Canvas` and the glyph would vanish.
 */
export function maskedInk(color: string): string {
  return `var(--nui-header-icon-ink, ${color})`;
}

/**
 * The style of a header's summary (§3.4): after the title, `text-mono-small` in `muted-foreground`,
 * at most half the title's room, ending in an ellipsis of its own. It is the pill's own flex child,
 * so the pill's gap is the space before it.
 */
export const HEADER_SUMMARY_STYLE: Readonly<Record<string, string>> = Object.freeze({
  minWidth: "0",
  maxWidth: "calc(var(--block-header-title-max) / 2)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: "var(--muted-foreground)",
});

/**
 * The style of a header's icon: `icon-sm` square, its picture a mask over its own color, or a
 * kind's mark as one letter.
 */
export const HEADER_ICON_STYLE: Readonly<Record<string, string>> = Object.freeze({
  flex: "none",
  width: "var(--icon-sm)",
  height: "var(--icon-sm)",
  maskSize: "100% 100%",
  maskRepeat: "no-repeat",
  // A mark's letter, centered in the icon's square.
  textAlign: "center",
  font: "600 calc(var(--icon-sm) * 0.75) / var(--icon-sm) var(--font-sans)",
});

/**
 * The style of a header's action pill (§3.1): the name pill's height, fill, edge, shadow and
 * radius, its buttons in a row inside its padding, placed from the block's end corner.
 */
export const ACTION_PILL_STYLE: Readonly<Record<string, string>> = Object.freeze({
  position: "absolute",
  left: "0",
  top: "0",
  boxSizing: "border-box",
  transformOrigin: "0 0",
  display: "none",
  alignItems: "center",
  gap: `${ACTION_GAP}px`,
  height: "var(--block-header-height)",
  padding: `0 ${ACTION_PADDING}px`,
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "var(--block-header-edge)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-xs)",
  background: "var(--card)",
});

/**
 * The style of an action button: `hit-target-min` square with the radius of its own size, its
 * glyph centered in it, and room for the one focus ring, which a mask would clip.
 */
export const ACTION_BUTTON_STYLE: Readonly<Record<string, string>> = Object.freeze({
  flex: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: `${ACTION_BUTTON}px`,
  height: `${ACTION_BUTTON}px`,
  borderRadius: "var(--radius-md)",
  transitionProperty: "box-shadow, background-color",
  transitionDuration: "var(--duration-fast)",
  transitionTimingFunction: "var(--ease-standard)",
});

/**
 * The one focus ring (§3.3, Focus visible): a `focus-ring-gap` of `card`, then a
 * `focus-ring-width` of `ring`, as the kit draws it on every control.
 */
export const ACTION_FOCUS_RING = "0 0 0 var(--focus-ring-gap) var(--card), 0 0 0 " +
  "calc(var(--focus-ring-gap) + var(--focus-ring-width)) var(--ring)";

/**
 * The focused button's outline: clear, so it shows only in forced colors, where the system paints
 * it and the shadow ring is dropped.
 */
export const FORCED_COLORS_OUTLINE = "var(--focus-ring-width) solid transparent";

/**
 * The style of an action button's glyph: an `icon-sm` mask in the muted color.
 */
export const ACTION_GLYPH_STYLE: Readonly<Record<string, string>> = Object.freeze({
  flex: "none",
  width: "var(--icon-sm)",
  height: "var(--icon-sm)",
  backgroundColor: maskedInk("var(--muted-foreground)"),
  maskSize: "100% 100%",
  maskPosition: "center",
  maskRepeat: "no-repeat",
  transitionProperty: "transform",
  transitionDuration: "var(--duration-fast)",
  transitionTimingFunction: "var(--ease-standard)",
});

/**
 * The style of a header's title: one line, cut with an ellipsis at `block-header-title-max`. Its
 * box is the title hover pill (§3.1): `control-sm` less `space-2` tall, `space-1` of room each
 * side that a matching negative margin takes back, so the words sit where they would without it
 * and a hover never changes a size, its `accent` ground fading in over `duration-fast`.
 */
export const HEADER_TITLE_STYLE: Readonly<Record<string, string>> = Object.freeze({
  minWidth: "0",
  boxSizing: "border-box",
  maxWidth: "calc(var(--block-header-title-max) + var(--space-2))",
  height: "calc(var(--control-sm) - var(--space-2))",
  lineHeight: "calc(var(--control-sm) - var(--space-2))",
  paddingInline: "var(--space-1)",
  marginInline: "calc(var(--space-1) * -1)",
  borderRadius: "var(--radius-sm)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  transitionProperty: "background-color",
  transitionDuration: "var(--duration-fast)",
  transitionTimingFunction: "var(--ease-standard)",
});

/**
 * The style of the lock after a locked block's title (§3.3): an `icon-xs` mask in the muted color,
 * `space-1` from the title where the pill's gap alone would leave `space-2`.
 */
export const LOCK_MARK_STYLE: Readonly<Record<string, string>> = Object.freeze({
  flex: "none",
  width: "var(--icon-xs)",
  height: "var(--icon-xs)",
  marginInlineStart: "calc(var(--space-1) - var(--space-2))",
  backgroundColor: maskedInk("var(--muted-foreground)"),
  maskSize: "100% 100%",
  maskPosition: "center",
  maskRepeat: "no-repeat",
});

/**
 * The style of the holder's mark after the title (§3.3): a person's is an `icon-sm` disc in their
 * color holding their first letter, an agent's the robot glyph in their color, `space-1` from the
 * title.
 */
export const HOLDER_MARK_STYLE: Readonly<Record<string, string>> = Object.freeze({
  flex: "none",
  width: "var(--icon-sm)",
  height: "var(--icon-sm)",
  marginInlineStart: "calc(var(--space-1) - var(--space-2))",
  borderRadius: "var(--radius-full)",
  textAlign: "center",
  font: "600 calc(var(--icon-sm) * 0.625) / var(--icon-sm) var(--font-sans)",
  maskSize: "100% 100%",
  maskPosition: "center",
  maskRepeat: "no-repeat",
});
