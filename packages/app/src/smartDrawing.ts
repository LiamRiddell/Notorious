/**
 * @module
 * Smart drawing on the pen (#168, ADR-0255). With the device preference on, the line the pen
 * draws is first offered to `board.stroke.recognize`: its samples simplified as for a drawing and
 * read as board points, and planned against the blocks the scene holds with the same planner the
 * command uses, so the page and the core agree on what a stroke is. A stroke that is clearly a
 * shape, a line from a block or a scribble over blocks becomes the call that makes that; any other
 * stroke, and a scribble the board would refuse, comes back with no call, and the pen keeps it as a
 * drawing (saying why when the board refused). Only the pen is read: the highlighter always draws.
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import {
  CommandError,
  planStrokeRecognition,
  type RecognitionBlock,
  type RecognizeInput,
} from "@notorious/commands";
import {
  type BlockKind,
  type BlockStyle,
  simplifyStroke,
  type StrokePoint,
} from "@notorious/model/blocks";
import type { ConnectorStyle } from "@notorious/protocol";
import type { CommandCall } from "./edits.ts";
import type { EditAction } from "./editing/editController/editTypes.ts";
import { inkStyle } from "./inkDrawing.ts";
import { translate } from "./language.ts";

/**
 * How long, in seconds, the offer to keep the stroke as drawn stays up.
 */
export const KEEP_OFFER_SECONDS = 4;

/**
 * What smart drawing makes of a stroke: the calls that replace it, or none, and why the board
 * would refuse it.
 */
export interface SmartDrawing {
  readonly calls: readonly CommandCall[];
  /**
   * The board's reason for refusing a scribble (a locked block, too many blocks), to say; null
   * when the stroke was not recognized or was.
   */
  readonly refused: string | null;
}

/**
 * Nothing made, nothing refused.
 */
const NOTHING: SmartDrawing = Object.freeze({ calls: [], refused: null });

/**
 * Whether the tool in use is the pen and not the highlighter, which always draws.
 */
export function penReadsStrokes(kind: BlockKind, variant: string | undefined): boolean {
  return inkStyle(kind, variant).pen === "pen";
}

/**
 * The stroke's samples simplified as a drawing is and written as the flat x, y, pressure list the
 * command reads, in board units.
 */
function flatPoints(samples: readonly StrokePoint[], zoom: number): number[] {
  const flat: number[] = [];
  for (const point of simplifyStroke(samples, zoom).points) {
    flat.push(point.x, point.y, point.pressure);
  }
  return flat;
}

/**
 * The call that makes what the pen's `samples`, drawn at `zoom`, are meant to be on a board
 * holding `blocks`, with the styles a shape and a line take; none when they are not recognized.
 */
export function smartDrawing(
  samples: readonly StrokePoint[],
  zoom: number,
  blocks: readonly RecognitionBlock[],
  styles: { readonly shape?: BlockStyle; readonly line?: ConnectorStyle } = {},
): SmartDrawing {
  const points = flatPoints(samples, zoom);
  if (points.length === 0) return NOTHING;
  const input: RecognizeInput = {
    points,
    ...(styles.shape === undefined || Object.keys(styles.shape).length === 0
      ? {}
      : { style: styles.shape }),
    ...(styles.line === undefined || Object.keys(styles.line).length === 0
      ? {}
      : { line: styles.line }),
  };
  try {
    const planned = planStrokeRecognition(
      { blocks: () => blocks, hasBlock: () => false, hasConnector: () => false },
      input,
    );
    if (planned.length === 0) return NOTHING;
  } catch (error) {
    if (error instanceof CommandError) return { calls: [], refused: error.message };
    throw error;
  }
  return { calls: [{ command: "board.stroke.recognize", input: { ...input } }], refused: null };
}

/**
 * What the pen's smart drawing needs of the board it draws on: the controller's own and the
 * harness's fake board both give it, so the flow (make it, offer to keep the stroke, keep it) is
 * one piece of code.
 */
export interface SmartInkHost {
  /**
   * The blocks on the board now.
   */
  blocks(): readonly RecognitionBlock[];
  /**
   * The person's remembered shape and line styles.
   */
  styles(): { readonly shape?: BlockStyle; readonly line?: ConnectorStyle };
  /**
   * Runs calls as one change; false when the board refused them.
   */
  run(calls: readonly CommandCall[]): Promise<boolean> | boolean;
  /**
   * How many changes can be undone now.
   */
  undoDepth(): number;
  /**
   * Undoes the last change.
   */
  undo(): Promise<unknown> | unknown;
  say(message: BoardMessage): void;
  /**
   * Shows `text` with one action for `seconds`.
   */
  offer(text: string, action: EditAction, seconds: number): void;
}

/**
 * Turns the pen's line into a shape, a line between blocks or an erasing scribble when it clearly
 * is one, as one change that Ctrl+Z takes back, and offers Keep as drawing for a few seconds,
 * which takes the change back and draws the line as it was (`drawn`). Answers false, drawing
 * nothing, when the line is not recognized or the board refused it (and says why), so the pen
 * keeps it as a drawing.
 */
export async function smartInk(
  host: SmartInkHost,
  samples: readonly StrokePoint[],
  zoom: number,
  drawn: readonly CommandCall[],
): Promise<boolean> {
  const made = smartDrawing(samples, zoom, host.blocks(), host.styles());
  if (made.refused !== null) host.say(failure(made.refused));
  if (made.calls.length === 0) return false;
  if (!await host.run(made.calls)) return false;
  const depth = host.undoDepth();
  const keep: EditAction = {
    label: translate("sd.keep"),
    run: () => void keepAsDrawing(host, depth, drawn),
  };
  host.offer(translate("sd.made"), keep, KEEP_OFFER_SECONDS);
  return true;
}

/**
 * Swaps what smart drawing made for the raw drawing, when nothing has changed since: the change
 * is taken back and the drawing added, so the pair is two steps and each undoes alone. Said, and
 * left alone, when the board has moved on.
 */
export async function keepAsDrawing(
  host: SmartInkHost,
  depth: number,
  drawn: readonly CommandCall[],
): Promise<void> {
  if (host.undoDepth() !== depth) {
    host.say(failure(translate("sd.tooLate")));
    return;
  }
  await host.undo();
  await host.run(drawn);
}
