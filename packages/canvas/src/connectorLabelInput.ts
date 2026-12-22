/**
 * @module
 * A connector's label slid along its line with the scene's input (#108, `sceneInput.ts`): a press
 * on a label takes its line, a drag slides it, never off either end, and the release sets where it
 * was dropped.
 */
import type { Point } from "./camera.ts";
import type { LabelHit } from "./inputHost.ts";
import { boardPoint, boardReadOnly, type InputContext } from "./inputContext.ts";
import type { LabelGesture, PressTarget } from "./inputGestures.ts";
import { edgePanSpeed } from "./viewInput.ts";

/**
 * How finely a dragged label's place is kept: a ten-thousandth of the line, finer than a pixel
 * on any line a screen shows whole.
 */
const LABEL_STEP = 10_000;

/**
 * What a press on a connector label takes: its line, as a press on the line does.
 */
export function labelPress(label: LabelHit): PressTarget & { readonly label: LabelHit } {
  return { id: undefined, frame: undefined, inside: false, connector: label.connector, label };
}

/**
 * Starts sliding a label along its line (#108); on a read-only board the drag is refused, saying
 * why, and the label stays.
 */
export function startLabelDrag(context: InputContext, label: LabelHit, screen: Point): void {
  if (boardReadOnly(context)) {
    context.set({ kind: "refused" });
    context.setCursor("not-allowed");
    context.host.refusedWrite?.();
    return;
  }
  const { connector, position } = label;
  context.set({ kind: "label", connector, label: label.label, from: position, position });
  context.setCursor("move");
  context.move(screen, context.state.modifiers);
}

/**
 * Whether the pointer is in the zone at a viewport edge where a drag scrolls the board.
 */
function atEdge(context: InputContext, screen: Point): boolean {
  const { width, height } = context.host.viewport();
  return edgePanSpeed(screen.x, width) !== 0 || edgePanSpeed(screen.y, height) !== 0;
}

/**
 * Slides a dragged label to the place along its line nearest the pointer, never off either end;
 * a line no longer drawn leaves the label where it last was. A label already at its line's end
 * still asks the scene for a frame while the pointer is at a viewport edge: the edge scroll runs
 * in frames, and none would otherwise be asked for, so the board would never scroll (#3418).
 */
export function updateLabel(context: InputContext, gesture: LabelGesture, screen: Point): void {
  const share = context.host.labelShare?.(gesture.connector, boardPoint(context, screen));
  if (share === undefined || !Number.isFinite(share)) return;
  const position = Math.round(Math.min(Math.max(share, 0), 1) * LABEL_STEP) / LABEL_STEP;
  if (position === gesture.position && !atEdge(context, screen)) return;
  gesture.position = position;
  context.host.previewLabel?.(gesture.connector, gesture.label, position);
}

/**
 * A dragged label let go: set where it was dropped, which it stays drawn at until the board
 * answers; dropped where it started, it is drawn as the board holds it and nothing is sent.
 */
export function commitLabel(context: InputContext, gesture: LabelGesture): void {
  const host = context.host;
  if (gesture.position === gesture.from || host.moveLabel === undefined) {
    host.previewLabel?.(gesture.connector, gesture.label, null);
    return;
  }
  host.moveLabel(gesture.connector, gesture.label, gesture.position);
}
