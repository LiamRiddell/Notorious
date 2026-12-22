/**
 * @module
 * @notorious/plugin-frames: the frames plugin (#1544, ADR-0387), named regions that hold other
 * blocks. The frame's drawing, its view (card, name editor, add tool and its preset flyout,
 * toolbar and menu rows), the Frames panel with its pictures (ADR-0399) and its board commands
 * (`board.frame.*`) live here and reach the app only
 * through the interfaces the layers own (`@notorious/canvas/plugin`, `@notorious/app/plugin`,
 * `@notorious/commands`); the app's composition hands `FRAMES_PAGE` to the page and
 * `FRAMES_COMMANDS` to the core and the board worker (ADR-0364). What a frame stores and what it
 * holds (its definition, membership, nesting, the order of frames, clipping and covers) is the
 * core's, kept, drawn around and exported whether the plugin is on or off. A plugin that depends
 * on frames imports this package through its manifest's `dependsOn`. See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-frames";

export { FRAME_KIND, FRAMES_PAGE } from "./src/framesPage.ts";
export { FRAMES_COMMANDS } from "./src/frameCommands.ts";
export { FRAME_DRAWING, FRAME_NAME_BAND, FRAME_NAME_LABEL } from "./src/frameDrawing.ts";
export { FRAME_VIEW, frameMenuRows } from "./src/frameView.ts";
export { FRAME_CHOICES, framePresetFor } from "./src/frameToolChoices.ts";
