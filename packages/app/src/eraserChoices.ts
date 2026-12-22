/**
 * @module
 * The ids of the eraser's and the lasso's choices (#201, #169), which the board's controller reads
 * when the eraser is let go and the drawings plugin's Pen flyout lists (ADR-0390). The eraser and
 * the lasso are tools of the board's own (`erase`, `lasso`), so their ids stay the core's; only the
 * flyout that offers them beside the pen is the plugin's.
 */

/**
 * The eraser's choice that removes whole drawings.
 */
export const ERASER = "eraser";

/**
 * The eraser's choice that removes only the parts of drawings it passes over.
 */
export const PRECISE_ERASER = "precise-eraser";

/**
 * The lasso's choice (#169).
 */
export const LASSO = "lasso";

/**
 * Whether the eraser's choice in use erases only the parts it passes over (#201).
 */
export function erasesPrecisely(variant: string | undefined): boolean {
  return variant === PRECISE_ERASER;
}
