/**
 * @module
 * @notorious/plugin-stickies: the stickies plugin (#1544), the colored square or rectangle of short
 * text that a board is brainstormed with. Its drawing, its view, its card and editor, its add tool
 * and the tool's flyout and Bulk mode, its toolbar's shape, size, Aa, Show author and Tags rows, and
 * its commands live here and reach the page only through the interfaces the layers own
 * (`@notorious/canvas/plugin`, `@notorious/app/plugin`, `@notorious/commands`); the app's
 * composition hands `STICKIES_PAGE` to the page and `STICKIES_COMMANDS` to the core (ADR-0364 and
 * its addendum). Its model, the sticky's definition and writers, is the `./model` entry (ADR-0368,
 * ADR-0384); its wire shape, its shapes and sizes, its colors and its tags stay the core's. See
 * README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-stickies";

export { STICKIES_PAGE, STICKY_KIND } from "./src/stickiesPage.ts";
export { STICKIES_COMMANDS } from "./src/stickyCommands.ts";
export { STICKY_HANDLERS } from "./src/stickyHandlers.ts";
export {
  DEFAULT_STICKY_TONE,
  STICKY_TONES,
  stickyPaperStyle,
  stickyPaperVariable,
  type StickyTone,
  stickyTone,
  StickyToneContext,
} from "./src/stickyTone.ts";
