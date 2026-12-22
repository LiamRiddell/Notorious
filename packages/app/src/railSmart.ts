/**
 * @module
 * The Pen flyout's Smart drawing toggle (#168, ADR-0255, ADR-0469): the strip's third button, as
 * the reference whiteboard's shape recognition tool, is pressed while the device's Smart drawing
 * preference is on. Pressing it flips the preference through the core's `app.preference.set`, the
 * same command the board menu's switch runs, and leaves the flyout open so the pressed look changes
 * under the pointer.
 */

/**
 * The id of the strip's Smart drawing toggle: not an id any choice takes, since a choice's id is
 * a word and this one holds a colon.
 */
export const SMART_ROW = "smart:toggle";

/**
 * The glyph the toggle draws.
 */
export const SMART_ICON = "wand-sparkles";

/**
 * The preference the toggle flips.
 */
export const SMART_PREFERENCE = "smartDrawing";

/**
 * The value that flips Smart drawing from `on`, as the preference keeps it.
 */
export function smartFlipped(on: boolean): "on" | "off" {
  return on ? "off" : "on";
}
