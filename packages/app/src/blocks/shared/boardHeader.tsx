/**
 * @module
 * A kit card on the board under the one block header (design specification §3): the canvas's
 * header layer draws the title row above the card at one size on screen (`blockHeaders.ts` in
 * `@notorious/canvas`), so the card's own header row is hidden and its body is a clean card. A
 * folded card keeps its row as the 40 unit summary strip, the answer alone, since the header above
 * holds the chevron, the icon and the title. While the block is edited, its editor
 * draws the header's pill in the same place, its title a field, so entering the edit moves
 * nothing.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Kind's interaction row: header"] --> LAYER["Canvas header layer: the pill above"]
 *   ROW --> CARD["Kit card: HEADERLESS_CARD, FOLDED_STRIP"]
 *   ROW --> EDIT["Editor: HeaderField over the pill"]
 * ```
 */
import { type CSSProperties, memo, type ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";

/**
 * The classes that hide a kit item's own header row and the hairline under it, on an open card:
 * its title is the block header's, above the card. They go on a box of our own round the kit
 * item (`UnderHeader`), never on the item: the kit drops a class name holding `>` or `\`.
 * Written raw, so the class the page carries holds the one backslash Tailwind reads in this file
 * (`\_` is its underscore, where a bare `_` is a space). The kit's sheet sits in `@layer kit`,
 * under Tailwind's utilities, so these win over its `display: flex` on the row with no `!`.
 */
export const HEADERLESS_CARD = String
  .raw`[&_.nui-item>.nui-item\_\_header]:hidden [&_.nui-item>.nui-note\_\_body]:border-t-0`;

/**
 * The classes that keep a folded kit item's header row as its summary strip, the answer alone, with
 * no icon, no title and no chevron, which the block header above holds: 4 above and below the
 * kit's 32 row make the 40 of `FOLDED_STRIP_HEIGHT` (design specification §3.7, ADR-0456). On the
 * box round the item.
 */
export const FOLDED_STRIP = String
  .raw`[&_.nui-item\_\_icon]:hidden [&_.nui-item\_\_heading]:invisible [&_.nui-item>.nui-item\_\_header]:py-[var(--space-1)] [&_.nui-item\_\_toggle]:hidden`;

/**
 * Props for `UnderHeader`.
 */
export interface UnderHeaderProps {
  /**
   * Whether the card is folded to its summary strip.
   */
  readonly folded: boolean;
  /**
   * The kit item.
   */
  readonly children: ReactNode;
}

/**
 * The box round a kit item on the board under the block header, carrying the classes that hide
 * the item's own header row, or keep it as the folded strip. The card layer measures the kit item
 * inside it (`contentHeight`), so the box changes no height.
 */
export function UnderHeader(props: UnderHeaderProps): ReactNode {
  return (
    <div className={props.folded ? FOLDED_STRIP : HEADERLESS_CARD} data-under-header="true">
      {props.children}
    </div>
  );
}

/**
 * The pill an editor draws where the header layer draws the header (§3.1, §3.5): the layer's
 * pill in its selected look, counter-scaled from the card's top left corner by the card layer's
 * `--board-zoom` and lifted by the header's height and gap, so it is 32 pixels high and 8 above
 * the card at every zoom, and never wider than the card on screen. When the block's corner is off
 * screen the card layer pins the field to the visible board (#1116, `--board-pin-x`, `--board-pin-y`
 * and `--board-pin-width`, in screen pixels, written for a frame's name), as the layer pins the
 * header, so the caret stays in view.
 */
const HEADER_PILL: CSSProperties = Object.freeze({
  position: "absolute",
  left: 0,
  top: 0,
  // The block header's own layer, so the pill draws over the card it heads.
  zIndex: "var(--z-board-labels)",
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  height: "var(--block-header-height)",
  maxWidth: "var(--board-pin-width, calc(100% * var(--board-zoom, 1)))",
  paddingInline: "var(--block-header-padding-start) var(--space-2)",
  border: "1px solid var(--selection)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-xs)",
  background: "var(--selection-soft)",
  color: "var(--foreground)",
  transform: "scale(calc(1 / var(--board-zoom, 1))) translate(var(--board-pin-x, 0px), " +
    "calc(var(--board-pin-y, 0px) - var(--block-header-height) - var(--block-header-gap)))",
  transformOrigin: "0 0",
  whiteSpace: "nowrap",
});

/**
 * The title's room in the pill: up to `block-header-title-max`, then the field scrolls.
 */
const TITLE_ROOM: CSSProperties = Object.freeze({
  minWidth: 0,
  maxWidth: "var(--block-header-title-max)",
  overflow: "hidden",
});

/**
 * The icon in the selected look.
 */
const ICON: CSSProperties = Object.freeze({ color: "var(--selection)", flex: "none" });

/**
 * Props for `HeaderField`.
 */
export interface HeaderFieldProps {
  /**
   * The kind's header icon, a kit icon name.
   */
  readonly icon: string;
  /**
   * The title's field.
   */
  readonly children: ReactNode;
}

/**
 * The block header's pill drawn by an editor over the card it edits, its title a field.
 */
export const HeaderField = memo(function HeaderField(props: HeaderFieldProps): ReactNode {
  return (
    <div className="text-label" style={HEADER_PILL} data-header-field="true">
      <Nui.Icon name={props.icon} size="sm" style={ICON} />
      <div style={TITLE_ROOM} data-header-title="true">{props.children}</div>
    </div>
  );
});
