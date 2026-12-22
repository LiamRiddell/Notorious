/**
 * @module
 * The board's background color (#222, ADR-0254): one of eleven named backgrounds, or none for
 * the theme's own. The board stores the name, never a color, so the same board reads in both
 * themes: each name has a light and a dark value in `@notorious/ui`'s `BOARD_BACKGROUNDS` table,
 * which a test holds equal to this list. A name this build does not know reads as none.
 *
 * ```mermaid
 * flowchart LR
 *   SET["board.background.set { name }"] --> EDIT["background edit: a name, or null"]
 *   EDIT --> META["meta.background in the board"]
 *   META --> READ["Every read and patch: background"]
 *   READ --> DRAW["Canvas ground, grid dots, ink, image export"]
 * ```
 */
import { type Infer, nullable, oneOf } from "@notorious/validation";

/**
 * The eleven background names, in the order the menu offers them after Default.
 */
export const BOARD_BACKGROUND_NAMES = Object.freeze(
  [
    "white",
    "light_gray",
    "gray",
    "dark_gray",
    "black",
    "light_yellow",
    "light_orange",
    "light_pink",
    "light_violet",
    "light_blue",
    "light_green",
  ] as const,
);

/**
 * A background's name.
 */
export const BOARD_BACKGROUND_NAME = oneOf(BOARD_BACKGROUND_NAMES);

/**
 * A board's background: a name, or null for the theme's own ground.
 */
export const BOARD_BACKGROUND = nullable(BOARD_BACKGROUND_NAME);

/**
 * A background's name, typed.
 */
export type BoardBackgroundName = Infer<typeof BOARD_BACKGROUND_NAME>;
