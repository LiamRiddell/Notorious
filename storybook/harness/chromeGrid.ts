/// <reference lib="dom" />
/**
 * @module
 * The density spec's grid, measured on a lifted chrome card (density.md section 5, #1196): a
 * card sized by its content keeps the 4 px grid on its padding and rows. The people island at the
 * board's top end pads `space-1` around its 40 px buttons (`control-lg`, design specification
 * 4.3.3: island 48), so it is 4 + 40 + 4, 48 tall with no hairline of its own (the floating
 * material is its edge).
 */
import { expectEqual, expectTrue } from "./assertions.ts";

/**
 * The padding a lifted chrome card takes on each side, in pixels (`space-1`).
 */
export const CHROME_CARD_PADDING = 4;

/**
 * The height of the buttons a lifted chrome card at the top end holds, in pixels: `control-lg`
 * (the people island's 48 is 4 + 40 + 4, section 4.3.3), which its avatars of 32 sit inside.
 */
export const CHROME_CARD_CONTROL = 40;

/**
 * Checks the card `card`, named `name` in the messages, sits on the grid: `space-1` of padding
 * on every side, padding plus content a multiple of 4, and no border taking more than the
 * material's own.
 */
export function expectChromeCardOnGrid(card: HTMLElement, name: string): void {
  const style = getComputedStyle(card);
  for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
    expectEqual(style[`padding${side}`], `${CHROME_CARD_PADDING}px`, `${name}'s padding`);
  }
  // The padding box is what the grid counts; the island's 48 is the whole box, with no hairline.
  const inside = CHROME_CARD_PADDING * 2 + CHROME_CARD_CONTROL;
  expectEqual(card.clientHeight, inside, `${name} inside its edge`);
  expectTrue(card.clientHeight % 4 === 0, `${name} is on the 4 px grid inside its edge`);
  expectEqual(card.offsetHeight, inside, `${name} is 48 tall in all`);
}
