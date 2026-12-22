/**
 * @module
 * Drawing and erasing with the scene's input (`sceneInput.ts`): the pen's freehand line and its
 * pressure (#167, #1100), and the eraser's swipe, which marks the drawings it passes over (#201).
 */
import { type BlockKind, straightEnd, strokePressure } from "@notorious/model/blocks";
import type { Point } from "./camera.ts";
import { ERASER_RADIUS } from "./inputTools.ts";
import { finite } from "./inputPointer.ts";
import { boardPoint, type InputContext } from "./inputContext.ts";
import type { EraseGesture, InkGesture } from "./inputGestures.ts";

/**
 * The pressure of a sample from a device that reports none, and of every sample while the pen's
 * pressure is off (#1100).
 */
export const EVEN_PRESSURE = strokePressure(Number.NaN);

/**
 * The most raw samples one pen line keeps while it is drawn: past it the line stops growing, and
 * what it holds is simplified on release (#167).
 */
export const MAX_INK_SAMPLES = 200_000;

/**
 * Starts a swipe of the eraser at board point `point` (#201): the drawings its circle touches
 * are marked and dimmed as it goes, and removed when it is let go.
 */
export function startErase(context: InputContext, point: Point): void {
  const reach = ERASER_RADIUS / context.host.camera().zoom;
  const gesture: EraseGesture = { kind: "erase", marked: new Set(), path: [point], reach };
  context.set(gesture);
  markErased(context, gesture, point, point);
}

/**
 * Marks the drawings the eraser touches between two board points, and shows them dimmed.
 */
export function markErased(
  context: InputContext,
  gesture: EraseGesture,
  from: Point,
  to: Point,
): void {
  const touched = context.host.drawingsNear?.(from, to, gesture.reach) ?? [];
  const before = gesture.marked.size;
  for (const id of touched) gesture.marked.add(id);
  if (gesture.marked.size !== before) context.host.previewErase?.(gesture.marked);
}

/**
 * Moves the eraser to `screen`, marking what it passes over on the way.
 */
export function updateErase(context: InputContext, gesture: EraseGesture, screen: Point): void {
  const to = boardPoint(context, screen);
  const from = gesture.path.at(-1) ?? to;
  if (gesture.path.length < MAX_INK_SAMPLES) gesture.path.push(to);
  markErased(context, gesture, from, to);
}

/**
 * Starts a line with the pen at board point `point` (#167): every press to release is one
 * drawing, and the tool stays the pen afterwards.
 */
export function startInk(context: InputContext, tool: BlockKind, point: Point): void {
  const samples = [{ x: point.x, y: point.y, pressure: context.state.pressure }];
  context.set({ kind: "ink", tool, samples });
  context.host.previewInk?.(samples);
}

/**
 * Adds the pointer's samples at `screens` to the line, or with Shift held makes it one straight
 * segment from where it started to the last of them, in 45 degree steps.
 */
export function updateInk(
  context: InputContext,
  gesture: InkGesture,
  screens: readonly Point[],
  pressures: readonly number[],
): void {
  const first = gesture.samples[0];
  for (const [index, screen] of screens.entries()) {
    if (!finite(screen)) continue;
    const at = boardPoint(context, screen);
    const pressure = context.state.pressureOn
      ? strokePressure(pressures[index] ?? NaN)
      : EVEN_PRESSURE;
    const sample = { x: at.x, y: at.y, pressure };
    if (context.state.modifiers.shift && first !== undefined) {
      gesture.samples = [first, straightEnd(first, sample)];
    } else if (gesture.samples.length < MAX_INK_SAMPLES) {
      gesture.samples.push(sample);
    }
  }
  context.host.previewInk?.(gesture.samples);
}
