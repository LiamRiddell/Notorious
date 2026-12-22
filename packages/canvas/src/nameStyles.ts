/**
 * @module
 * The styles of the names above blocks, in board units counter-scaled by the zoom (see
 * `nameLabels.ts`): a plain band's, a header pill's at its block's corner, and either pinned to
 * its block's visible edge. They are pure: a drawn label and a look in, a record of style out.
 */
import type { DrawnLabel } from "./drawnLabels.ts";
import type { NamePin } from "./namePin.ts";
import { ACTION_PILL_GAP, actionPillWidth } from "./headerActions.ts";
import { HEADER_HEIGHT_PIXELS } from "./blockHeaders.ts";
import { headerColors, type PillLook, pillLook, pillRing } from "./headerPillLook.ts";

/**
 * The CSS variable the layer keeps the zoom in, which each name divides by.
 */
export const ZOOM_VARIABLE = "--board-zoom";

/**
 * The color of a name: the selection blue while its block is selected or under the pointer, and
 * otherwise the muted text color, or the subtle one for the placeholder of a block with none.
 */
export function labelColor(label: DrawnLabel, highlighted: boolean): string {
  if (highlighted) return "var(--selection)";
  return label.placeholder ? "var(--subtle-foreground)" : "var(--muted-foreground)";
}

/**
 * The style of one name, in board units counter-scaled by the zoom: its bottom left corner on
 * the block's top left, its width the block's, its height `band` pixels on screen, in the
 * selection blue when `highlighted`.
 */
export function labelStyle(
  label: DrawnLabel,
  highlighted: boolean | PillLook = false,
): Record<string, string> {
  const { rect, band, inset } = label;
  const look = pillLook(highlighted);
  if (label.form !== "band") return headerStyle(label, look);
  return {
    transform: `translate(${rect.x}px, ${rect.y - band}px) scale(calc(1 / var(${ZOOM_VARIABLE})))`,
    width: `calc(${rect.w}px * var(${ZOOM_VARIABLE}))`,
    height: `${band}px`,
    paddingInline: `${inset}px`,
    color: labelColor(label, look.shown),
  };
}

/**
 * The style of a name pinned to the visible edge of its block (#1116): the transform that slides
 * it `pin.dx` and `pin.dy` screen pixels from the block's corner at `zoom`, and the width it has
 * on screen. The slide is in board units, since the name is placed in the board's space and then
 * counter-scaled.
 */
export function pinnedStyle(label: DrawnLabel, pin: NamePin, zoom: number): Record<string, string> {
  const { rect, band } = label;
  if (label.form !== "band") {
    return {
      transform: headerTransform(label, pin.dx, pin.dy),
      maxWidth: label.form === "full" ? `${pin.width}px` : "",
    };
  }
  const x = rect.x + pin.dx / zoom;
  const y = rect.y - band + pin.dy / zoom;
  return {
    transform: `translate(${x}px, ${y}px) scale(calc(1 / var(${ZOOM_VARIABLE})))`,
    width: `${pin.width}px`,
  };
}

/**
 * Where a header's pill goes: at its block's top left corner in board units, counter-scaled by the
 * zoom, then `dx` across and `band` less `dy` up in screen pixels, so its bottom is the gap above
 * the block's top edge at every zoom. Nothing is rounded to a device pixel: the pill moves with
 * the blocks the GPU draws.
 */
function headerTransform(label: DrawnLabel, dx: number, dy: number): string {
  const { rect, band } = label;
  return `translate(${rect.x}px, ${rect.y}px) scale(calc(1 / var(${ZOOM_VARIABLE}))) ` +
    `translate(${dx}px, ${dy - band}px)`;
}

export { ACTION_FOCUS_RING, maskedInk } from "./headerStyles.ts";
export { headerColors, type PillLook, type TitleTouch } from "./headerPillLook.ts";

/**
 * The style of a header's pill at its block's corner: placed by `headerTransform`, never wider
 * than the block on screen while it shows its title, the chip a square of the pill's height.
 */
export function headerStyle(
  label: DrawnLabel,
  highlighted: boolean | PillLook = false,
): Record<string, string> {
  const look = pillLook(highlighted);
  const chip = label.form === "chip";
  // While the action pill shows at the block's end, the name pill leaves room for it. The width
  // is in pixels by steps, never a calc on the zoom, so a zoom lays out no pill per frame.
  const pill = look.shown ? actionPillWidth(label.actions.length) : 0;
  const beside = pill === 0 ? 0 : pill + ACTION_PILL_GAP;
  return {
    transform: headerTransform(label, 0, 0),
    maxWidth: chip ? "" : `${Math.max(0, label.room - beside)}px`,
    width: chip ? `${HEADER_HEIGHT_PIXELS}px` : "",
    justifyContent: chip ? "center" : "",
    paddingInline: chip ? "0" : "var(--block-header-padding-start) var(--space-2)",
    ...headerColors(label, look).pill,
    ...pillRing(look, label.marks),
  };
}
