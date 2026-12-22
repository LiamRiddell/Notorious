/**
 * @module
 * The tools of the tool rail as the scene's input reads them (`sceneInput.ts`): their names, the
 * cursors of the eraser and the comment tool, and which tools go back to Select once they have
 * placed what they add (#175).
 */
import { blockDefinition, type BlockKind, isBlockKind } from "@notorious/model/blocks";

/**
 * The tools of the tool rail: selecting, panning, drawing a connector, erasing drawings (#201),
 * selecting with a lasso (#169), and one per kind of block, which adds that kind where the board
 * is clicked. The comment tool (#208) pins a comment where the board is clicked and stays until
 * another tool is picked; while it is in use no block is moved, resized or edited.
 */
export type Tool = "select" | "hand" | "connect" | "erase" | "lasso" | "comment" | BlockKind;

/**
 * The eraser's tool (#201): a swipe removes the drawings it passes over.
 */
export const ERASE_TOOL: Tool = "erase";

/**
 * The lasso's tool (#169): a loop drawn around blocks selects every one it holds whole.
 */
export const LASSO_TOOL: Tool = "lasso";

/**
 * The comment tool (#208, ADR-0192): a click pins a comment on the empty board, on the block under
 * it or on the connector under it. A persistent tool, as the reference whiteboard's.
 */
export const COMMENT_TOOL: Tool = "comment";

/**
 * The cursor over the board with the comment tool: a speech bubble whose point is the pin.
 */
export const COMMENT_CURSOR =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' " +
  "width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M2 22V4a2 2 0 0 1 2-2h16a2 2 0 0 1 " +
  "2 2v12a2 2 0 0 1-2 2H6z' fill='white' stroke='black' stroke-width='1.5' stroke-linejoin='round'/%3E" +
  '%3C/svg%3E") 2 22, crosshair';

/**
 * Whether a tool can be locked (#175): a one-time tool, which goes back to Select once it has
 * placed what it adds unless it is locked. Select and Hand are never one-time, so there is
 * nothing to lock, and the pen, the eraser, the lasso and the stamp tool stay on their own.
 */
export function lockableTool(tool: Tool): boolean {
  if (
    tool === "select" || tool === "hand" || tool === "erase" || tool === "lasso" ||
    tool === "comment"
  ) {
    return false;
  }
  if (!isBlockKind(tool)) return true;
  // A tool that draws freehand (the pen, #167) stays until another is picked, as in the reference
  // whiteboard, and so does the stamp tool, so each click places another stamp (#1310).
  const fields = blockDefinition(tool)?.fields;
  return fields?.points !== true && fields?.stamp !== true;
}

/**
 * The tool in use once a tool has placed what it adds: the same tool when it is locked (#175) or
 * stays on its own (the stamp tool, #1310), and Select for a one-time tool.
 */
export function toolAfterPlacing(tool: Tool, locked: boolean): Tool {
  return locked || !lockableTool(tool) ? tool : "select";
}

/**
 * The eraser's reach, in screen pixels from the pointer: a circle 16 pixels across (#201).
 */
export const ERASER_RADIUS = 8;

/**
 * The eraser's cursor: a 16 pixel circle, ringed so it shows on any board.
 */
export const ERASER_CURSOR = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' " +
  "width='20' height='20' viewBox='0 0 20 20'%3E%3Ccircle cx='10' cy='10' r='8' " +
  "fill='white' fill-opacity='0.5' stroke='black' stroke-width='1'/%3E%3C/svg%3E\") 10 10, crosshair";
