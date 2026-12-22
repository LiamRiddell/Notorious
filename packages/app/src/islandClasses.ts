/**
 * @module
 * The classes of a floating island the app draws itself rather than through a kit part: the people
 * bar and the trailing card beside it (design philosophy, "Chrome geometry"). An island is at least
 * `island-size` 48 tall, padded `island-padding` 4 at `radius-island` 16, on the one floating
 * material every island shares (`nui-float`, `MATERIAL_CSS`, ADR-0419 V39 and V66): its fill, its
 * blur and `shadow-float`, whose edge ring is drawn inside the island, so the padding and its
 * controls make its whole height. Every value is a kit token; none is written here.
 */

/**
 * A floating island's box: the people bar, the Comments card and any island the app adds.
 */
export const ISLAND_CLASSES =
  "nui-float box-border flex min-h-[var(--island-size)] items-center gap-[var(--space-1)] rounded-[var(--radius-island)] p-[var(--island-padding)]";

/**
 * A floating part's place at the board's top end corner: `chrome-inset` from both edges.
 */
export const TOP_END_INSET_CLASSES = "top-[var(--chrome-inset)] end-[var(--chrome-inset)]";

/**
 * A floating part's place at the board's bottom end corner: `chrome-inset` from both edges.
 */
export const BOTTOM_END_INSET_CLASSES = "bottom-[var(--chrome-inset)] end-[var(--chrome-inset)]";

/**
 * A floating part's place under the top islands, centered: `chrome-inset` + `island-size` +
 * `chrome-gap` from the board's top (64), as a link picker, a region's card or a timer that has
 * to sit clear of the people bar and the board island does (design specification 2.1.5).
 */
export const BELOW_TOP_ISLANDS_CLASS =
  "top-[calc(var(--chrome-inset)+var(--island-size)+var(--chrome-gap))]";

/**
 * A floating part's place over the bottom islands, `chrome-inset` + `island-size` + `chrome-gap`
 * from the board's bottom (64), as the emoji picker above the chat bar and the zoom card.
 */
export const ABOVE_BOTTOM_ISLANDS_CLASS =
  "bottom-[calc(var(--chrome-inset)+var(--island-size)+var(--chrome-gap))]";

/**
 * A floating part's place at the board's top start corner: `chrome-inset` from both edges.
 */
export const TOP_START_INSET_CLASSES = "top-[var(--chrome-inset)] start-[var(--chrome-inset)]";
