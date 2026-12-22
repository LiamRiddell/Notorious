/**
 * @module
 * How the presentation commands run on the board's screen (#235, ADR-0258): each reaches the open
 * board's presentation through the board's port (`PluginPort.part`, ADR-0364). Presenting starts at
 * the first slide or a named frame; the steps are available only while the frames are presented.
 */
import { PageCommandError, type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import { PresentationsBoardPart } from "./presentBoardPart.ts";
import { PRESENT_GO_INPUT, PRESENT_INPUT } from "./presentCommands.ts";
import type { Presenter } from "./presenter.ts";

/**
 * The open board's presentation, or a refusal by name when the board has none (a page composed
 * without the presentations plugin's part).
 */
function presentation(port: PluginPort, command: string): Presenter {
  const part = port.part("presentations");
  if (!(part instanceof PresentationsBoardPart)) {
    throw new PageCommandError(`${command}: this board has no presentation`);
  }
  return part.presenter;
}

/**
 * Whether the frames are being presented, which the slide steps need.
 */
function presenting(_: unknown, port: PluginPort): boolean {
  const part = port.part("presentations");
  return part instanceof PresentationsBoardPart && part.presenter.active;
}

/**
 * A step of the presentation on show, available only while presenting.
 */
function step(command: string, run: (presenter: Presenter, input: unknown) => void): PluginHandler {
  return {
    run: (input, port) => run(presentation(port, command), input),
    available: presenting,
  };
}

/**
 * The presentation commands' handlers, by name.
 */
export const PRESENT_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.view.present": {
    run: (input: unknown, port: PluginPort) =>
      void presentation(port, "app.view.present").start(PRESENT_INPUT.read(input, "input").frame),
  },
  "app.present.next": step("app.present.next", (presenter) => presenter.step(1)),
  "app.present.previous": step("app.present.previous", (presenter) => presenter.step(-1)),
  "app.present.go_to": step(
    "app.present.go_to",
    (presenter, input) => presenter.goTo(PRESENT_GO_INPUT.read(input, "input").slide),
  ),
  "app.present.leave": step("app.present.leave", (presenter) => presenter.leave()),
});
