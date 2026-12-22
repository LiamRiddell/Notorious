/**
 * @module
 * Everything the frames plugin hands the page (ADR-0364 and its addendum, ADR-0387): its board
 * commands, its view commands' handlers (ADR-0396), the Frames panel docked at the board's edge
 * (ADR-0399) and the frame block kind, as its drawing for the canvas and its view for the app. The
 * frame's definition, what a frame stores and what it holds are the core's, so the plugin hands the
 * model nothing: every process keeps, merges and exports a frame and its members whatever the
 * switch, and while the plugin is off a frame is the read-only placeholder. The registry refuses to
 * make a frame, or to run a frame command, while the plugin is off.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import { FRAMES_COMMANDS } from "./frameCommands.ts";
import { FRAME_DRAWING } from "./frameDrawing.ts";
import { FRAME_VIEW } from "./frameView.ts";
import { FRAME_VIEW_HANDLERS } from "./frameViewHandlers.ts";
import { FramesPanel } from "./framesPanel.tsx";
import { FRAMES_WORDS_PART } from "./framesWords.ts";

/**
 * The frame kind as the page takes it.
 */
export const FRAME_KIND: BlockKindPart<"frame"> = Object.freeze({
  kind: "frame",
  drawing: FRAME_DRAWING,
  view: FRAME_VIEW,
});

/**
 * The frames plugin's page parts.
 */
export const FRAMES_PAGE: PagePlugin = Object.freeze({
  plugin: "frames",
  commands: FRAMES_COMMANDS,
  handlers: FRAME_VIEW_HANDLERS,
  boardPanels: Object.freeze([FramesPanel]),
  blockKinds: Object.freeze([FRAME_KIND]),
  words: FRAMES_WORDS_PART,
});
