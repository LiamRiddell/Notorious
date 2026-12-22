/**
 * @module
 * The sizes of the band a frame's name is edited in. They sit apart from the editor so the card
 * layer, which the page evaluates at start, can read them without loading the editor and the
 * CodeMirror facades it waits on (ADR-0167).
 */

/**
 * The height of the band a block's name is edited in above it, in screen pixels at every zoom:
 * the block header's 32 pixel pill and the 8 pixel gap under it (design specification §3).
 */
export const NAME_BAND_HEIGHT = 40;

/**
 * The least the name field is held to on screen, in pixels, when the frame's corner is off
 * screen: room for the caret and a few characters (#1116).
 */
export const NAME_FIELD_MINIMUM = 160;
