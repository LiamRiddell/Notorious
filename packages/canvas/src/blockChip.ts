/**
 * @module
 * The one chip height every chip on a block draws at (#1741, K12): the kit's `block-chip-height`, 20
 * pixels, for the tag chips, the status chips, the reaction pills and the fold badges. A chip is
 * never under 12 pixels tall, so its text stays readable and a press on it lands. The heights of the
 * canvas's chips read this one number, and a test holds it to the kit's token.
 */

/**
 * A chip's height, the kit's `block-chip-height`.
 */
export const BLOCK_CHIP_HEIGHT = 20;

/**
 * The smallest a chip may be, in pixels.
 */
export const LEAST_CHIP_HEIGHT = 12;
