/**
 * @module
 * Smart drawing on the fake board (#168, ADR-0255): `board.stroke.recognize` planned with the
 * command's own planner against the blocks the draft holds, so the harness recognizes a stroke
 * exactly as the core does and the plays can draw a rough rectangle and see a shape. The edits it
 * plans (add, connect, remove) are applied by the fake board with its own helpers.
 */
import {
  CommandError,
  planStrokeRecognition,
  type RecognitionBlock,
  type RecognizeInput,
} from "@notorious/commands";
import { BLOCK_STYLE, type BoardOperation, CONNECTOR_STYLE } from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { CommandDraft } from "./fakeBoard/commandDraft.ts";

/**
 * The most numbers a stroke's points hold: 10,000 points of x, y and pressure.
 */
const MAX_NUMBERS = 30_000;

/**
 * Reads a command's input as the stroke it asks to recognize, or why it is not one.
 */
function strokeInput(
  input: Readonly<Record<string, unknown>>,
): RecognizeInput | string {
  const points = input["points"];
  if (
    !Array.isArray(points) || points.length === 0 || points.length > MAX_NUMBERS
  ) {
    return "not a stroke";
  }
  if (points.length % 3 !== 0) return "not a stroke";
  const numbers: number[] = [];
  for (const value of points) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return "not a stroke";
    }
    numbers.push(value);
  }
  const style = input["style"] === undefined ? null : check(BLOCK_STYLE, input["style"], "style");
  const line = input["line"] === undefined ? null : check(CONNECTOR_STYLE, input["line"], "line");
  if (style !== null && !style.ok) return "not a style";
  if (line !== null && !line.ok) return "not a line style";
  return {
    points: numbers,
    ...(style === null ? {} : { style: style.value }),
    ...(line === null ? {} : { line: line.value }),
  };
}

/**
 * The blocks of a draft as recognition reads them.
 */
function recognitionBlocks(draft: CommandDraft): RecognitionBlock[] {
  return [...draft.blocks.values()].map((block) => ({
    id: block.id,
    kind: block.kind,
    x: block.x,
    y: block.y,
    w: block.w,
    h: block.h,
    parent: block.parent,
    locked: block.locked,
  }));
}

/**
 * The edits `board.stroke.recognize` makes of the stroke in `input` on the draft's board: none
 * for a stroke that is not recognized, or the command's refusal as words.
 */
export function strokeEdits(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): BoardOperation[] | string {
  const read = strokeInput(input);
  if (typeof read === "string") return read;
  const blocks = recognitionBlocks(draft);
  try {
    return planStrokeRecognition({
      blocks: () => blocks,
      hasBlock: (id) => draft.blocks.has(id),
      hasConnector: (id) => draft.connectors.has(id),
    }, read);
  } catch (error) {
    if (error instanceof CommandError) return error.message;
    throw error;
  }
}
