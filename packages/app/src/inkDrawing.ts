/**
 * @module
 * What the pen's line becomes (#167, ADR-0106): the samples the scene hands over on release,
 * simplified to half a screen pixel at the zoom they were drawn at and kept to 10,000 points, placed
 * in a box around the line and added as one drawing in the style of the pen's choice, inside the
 * frame under its middle as a card is. The board's controller and the story harness both make
 * their drawings here.
 */
import type { BoardMessage } from "./boardMessage.ts";
import {
  type BlockKind,
  type BlockStyle,
  PEN_WIDTH,
  placedStroke,
  simplifyStroke,
  type StrokePoint,
} from "@notorious/model/blocks";
import { viewOf } from "./blocks/registry.ts";
import { addBlock, type CommandCall, newItemId } from "./edits.ts";
import type { SceneBlock } from "@notorious/canvas";

/**
 * What the board says when a line had to be simplified past what the eye sees to fit.
 */
export const INK_REDUCED = "The drawing was simplified to 10,000 points";

/**
 * Draws the line as the board's change, saying so when its points had to be cut further than the
 * eye sees (`drawing.reduced`); a drawing with no calls runs nothing. The controller draws through it.
 */
export async function drawInk(
  host: {
    say(message: BoardMessage): void;
    run(calls: readonly CommandCall[]): Promise<boolean>;
  },
  drawing: InkDrawing,
): Promise<void> {
  if (drawing.calls.length === 0) return;
  if (drawing.reduced) host.say(INK_REDUCED);
  await host.run([...drawing.calls]);
}

/**
 * The calls that add a drawing of the line, and whether its points had to be cut further than
 * the eye sees to fit the limit, which the board says. No calls for a line with no point that is
 * a number, or a kind not drawn from points.
 */
export interface InkDrawing {
  readonly id: string;
  readonly calls: readonly CommandCall[];
  readonly reduced: boolean;
}

/**
 * The style a line drawn with `kind`'s tool takes for the choice in use.
 */
export function inkStyle(kind: BlockKind, variant: string | undefined): BlockStyle {
  return viewOf(kind)?.tool?.addStyle?.(variant) ?? {};
}

/**
 * The drawing the pen's `samples`, drawn at `zoom`, make as `kind` on a board holding `blocks`.
 */
export function inkDrawing(
  kind: BlockKind,
  samples: readonly StrokePoint[],
  zoom: number,
  blocks: readonly SceneBlock[],
  variant: string | undefined,
  id: string = newItemId("b"),
): InkDrawing {
  const none = { id, calls: [], reduced: false };
  if (viewOf(kind)?.definition.fields.points !== true) return none;
  const style = inkStyle(kind, variant);
  const { points, reduced } = simplifyStroke(samples, zoom);
  const placed = placedStroke(points, style.borderWidth ?? PEN_WIDTH);
  if (placed === null) return none;
  const { box } = placed;
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const { calls } = addBlock(kind, middle, blocks, id, "", undefined, {
    width: box.w,
    height: box.h,
    style,
    points: placed.points,
  });
  return { id, calls, reduced };
}
