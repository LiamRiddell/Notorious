/**
 * @module
 * The one size rule every card draws by.
 */

/**
 * A size a card can be drawn at: the side itself, or 0 for one that is not a size.
 */
export function side(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}
