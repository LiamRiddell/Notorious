/**
 * @module
 * How the frames plugin's view commands run on the board's screen (#104, ADR-0396): each reaches
 * the board through its port (`PluginPort`). What they move and paint is the board's own: the
 * Frames panel's place, which the board store docks one at a time with the other panels, the frames
 * in the order of frames, which Duplicate's Alt with an arrow steps through too, the wrap, the
 * unwrap and the fold of the selection, and the frame added after another.
 */
import { failure } from "@notorious/app/plugin";
import { type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import { translate } from "./framesWords.ts";
import { SHOWN_INPUT } from "@notorious/commands";
import { FRAME_INPUT, FRAMES_VIEW_INPUT } from "./frameViewCommands.ts";

/**
 * Whether anything is selected, a block or a connector.
 */
const someSelected = (_: unknown, port: PluginPort) =>
  port.selection.length > 0 || port.connectorSelection.length > 0;

/**
 * The frame view commands' handlers, by name.
 */
export const FRAME_VIEW_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.selection.unwrap": { run: (_, port) => port.unwrapSelection(), available: someSelected },
  "app.selection.frame": {
    run: (_, port) => port.frameSelection(),
    available: (_, port) => port.selection.length > 0,
  },
  "app.frames.toggle": {
    run: (input, port) =>
      port.setFramesOpen(SHOWN_INPUT.read(input, "input").visible ?? !port.framesOpen),
  },
  "app.frames.view": {
    run: (input, port) => port.setFramesView(FRAMES_VIEW_INPUT.read(input, "input").view),
  },
  "app.frame.show": {
    run: (input, port) => {
      const frame = FRAME_INPUT.read(input, "input").frame;
      if (!port.showFrame(frame)) port.say(failure(translate("pageCommands.noSuchFrame")));
    },
  },
  "app.frame.next": { run: (_, port) => port.stepFrame(1) },
  "app.frame.previous": { run: (_, port) => port.stepFrame(-1) },
  "app.frame.add_after": {
    run: (input, port) => port.addFrameAfter(FRAME_INPUT.read(input, "input").frame),
  },
  "app.selection.collapse_in_frame": {
    run: (_, port) => port.collapseInFrame(),
    available: someSelected,
  },
});
