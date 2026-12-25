/**
 * @module
 * The hover of the scene's input (`sceneInput.ts`): with no gesture under way, the cursor and the
 * outlines say what a press at the pointer would do, and Alt measures the selection to what is
 * under it (#164).
 */
import { isBlockKind } from "@notorious/model/blocks";
import type { Point } from "./camera.ts";
import { cursorFor, type Handle } from "./selectionGeometry.ts";
import { ROTATE_CURSOR } from "./rotateHandle.ts";
import { COMMENT_CURSOR, ERASE_TOOL, ERASER_CURSOR, type Tool } from "./inputTools.ts";
import { type Decorations, NO_DECORATIONS } from "./inputDecorations.ts";
import {
  boardPoint,
  boardReadOnly,
  freeToChange,
  type InputContext,
  NONE_LEFT_OUT,
  selectableAt,
  selectionHandle,
} from "./inputContext.ts";
import { showGhost } from "./addToolInput.ts";
import { followsOnClick } from "./pressInput.ts";
import { endTarget } from "./connectorInput.ts";

/**
 * The tool a press or a hover reads: the eraser while a pen's eraser end or button is in use
 * (#1101), else the tool picked. The tool picked is never changed, so it is back the moment
 * the eraser is let go.
 */
export function toolInUse(context: InputContext): Tool {
  return context.state.eraserEnd ? ERASE_TOOL : context.host.tool();
}

/**
 * Says with the cursor and an outline what a press at `screen` would do: a card or a frame's
 * name or border is outlined (a frame with the move cursor), the inside of a frame holding
 * nothing is outlined since a click selects it, and the empty inside of any frame turns its
 * name blue. A block someone else holds shows `not-allowed`.
 */
export function hover(context: InputContext, screen: Point): void {
  const host = context.host;
  const point = boardPoint(context, screen);
  const tool = toolInUse(context);
  context.hover.measuring = measureTo(context, point);
  // A pill under the pointer says who reacted and takes the press as a button. The hover
  // gives the pill back, so the pills are found once a move (#1313).
  const pill = host.hoverReaction === undefined
    ? host.reactionAt?.(screen)
    : host.hoverReaction(screen);
  if (pill !== undefined) return setHover(context, null, null, "pointer");
  // Only an add tool's outline follows the pointer; with any other, or Space held, it goes.
  if (context.state.space || tool === "hand" || tool === "select") {
    showGhost(context, "select", point);
  }
  if (context.state.space || tool === "hand") return setHover(context, null, null, "grab");
  if (tool === "connect") {
    hoverLineTool(context, point);
    return showGhost(context, tool, point);
  }
  if (tool !== "select") {
    setHover(context, null, null, toolCursor(context, tool));
    return showGhost(context, tool, point);
  }
  const handle = selectionHandle(context, point, true);
  if (handle !== undefined) {
    return setHover(context, null, null, cursorFor(handle), null, null, handle);
  }
  hoverSelecting(context, point);
}

/**
 * The hover with the Line tool at board point `point` (ADR-0697): the block a line from here would
 * start on, whose connection dots show, and the dot under the pointer. The block last hovered keeps
 * its dots while the pointer crosses the gap to one, also over the border or the name of a frame
 * that lies in the gap; a card there takes the hover.
 */
function hoverLineTool(context: InputContext, point: Point): void {
  const host = context.host;
  const cursor = toolCursor(context, "connect");
  if (boardReadOnly(context)) return setHover(context, null, null, cursor);
  const dot = host.dotAt(point);
  if (dot !== undefined) return setHover(context, dot.block, null, cursor, null, dot);
  const target = endTarget(context, point);
  const last = context.hover.block;
  const card = target !== undefined && host.rules(target)?.layer !== 0;
  const kept = !card && last !== null && host.nearDots?.(last, point) === true;
  setHover(context, kept ? last : target ?? null, null, cursor);
}

/**
 * The hover with the select tool at board point `point`, past the selection's handles: a rotate
 * handle, a connection dot, a label, a block, a line or a frame's inside.
 */
function hoverSelecting(context: InputContext, point: Point): void {
  const host = context.host;
  // The rotate handle and the ring outside a corner (#97), unless someone else holds the block.
  const turning = host.rotateTarget?.(point);
  if (turning !== undefined) {
    return setHover(
      context,
      null,
      null,
      freeToChange(context, turning) ? ROTATE_CURSOR : "not-allowed",
    );
  }
  // The same for a box of several blocks (#103): every one of them must be free to turn.
  const group = host.rotateGroupTarget?.(point, true);
  if (group !== undefined) {
    const free = group.ids.every((id) => freeToChange(context, id));
    return setHover(context, null, null, free ? ROTATE_CURSOR : "not-allowed");
  }
  // Over a connection dot the block keeps its hover, so its dots stay while one is reached.
  const dot = host.dotAt(point);
  if (dot !== undefined) return setHover(context, dot.block, null, "crosshair", null, dot);
  // A label is drawn over the cards: it slides along its line, which is marked (#108).
  const label = host.labelAt?.(point);
  if (label !== undefined) {
    return setHover(
      context,
      null,
      null,
      boardReadOnly(context) ? "pointer" : "move",
      label.connector,
    );
  }
  const target = hoverTarget(context, point);
  // A block whose link a click follows shows the pointer cursor (#1253).
  if (target !== undefined && followsOnClick(context, target)) {
    return setHover(context, target, null, "pointer");
  }
  // A block locked in place takes no outline and no move cursor: a press there selects it, and
  // a drag draws a marquee as on the empty board.
  if (target !== undefined && host.locked(target)) return setHover(context, null, null, "default");
  if (target !== undefined) {
    const locked = host.lockedBy(target) !== undefined;
    const container = host.rules(target)?.layer === 0;
    return setHover(context, target, null, locked ? "not-allowed" : container ? "move" : "default");
  }
  const line = host.connectorAt(point);
  if (line !== undefined) return setHover(context, null, null, "pointer", line);
  // The empty inside of a frame is board (S1): no outline, but its name turns blue.
  const frame = host.frameAt(point, NONE_LEFT_OUT) ?? null;
  setHover(context, null, frame, "default");
}

/**
 * The block a hover outlines at a board point: with Ctrl alone held, the block under the pointer
 * rather than its group (#992), else what a press would select.
 */
export function hoverTarget(context: InputContext, point: Point): string | undefined {
  const deep = context.state.modifiers.command && !context.state.modifiers.shift;
  return deep
    ? context.host.target(point) ?? selectableAt(context, point)
    : selectableAt(context, point);
}

/**
 * What Alt held over a board point measures the selection to (#164): the block under it that is
 * not selected, else the frame around the point; null without Alt, with another tool, or with
 * nothing selected.
 */
export function measureTo(context: InputContext, point: Point): string | null {
  const host = context.host;
  if (!context.state.modifiers.alt || host.tool() !== "select" || context.state.space) return null;
  if (host.selection().length === 0) return null;
  // Asked of the host's set, never searched or copied, however much is selected (#1316).
  const target = selectableAt(context, point);
  if (target !== undefined) return host.selected(target) ? null : target;
  return host.frameAt(point, context.selectedOnly) ?? null;
}

/**
 * Shows the cursor, and tells the host what the pointer is over when that changed: the block, the
 * frame's inside, the line, the connection dot, the handle and what Alt measures to.
 */
export function setHover(
  context: InputContext,
  id: string | null,
  inside: string | null,
  cursor: string,
  line: string | null = null,
  dot: Decorations["hoverDot"] = null,
  handle: Handle | null = null,
): void {
  context.setCursor(cursor);
  const sameDot = dot?.block === context.hover.dot?.block && dot?.side === context.hover.dot?.side;
  const measure = context.hover.measuring;
  if (
    id === context.hover.block && inside === context.hover.inside && line === context.hover.line &&
    sameDot &&
    measure === context.hover.measured && handle === context.hover.handle
  ) return;
  context.hover.handle = handle;
  context.hover.block = id;
  context.hover.inside = inside;
  context.hover.line = line;
  context.hover.dot = dot;
  context.hover.measured = measure;
  context.host.decorate({
    ...NO_DECORATIONS,
    hover: id,
    inside,
    hoverConnector: line,
    hoverDot: dot,
    measure,
    handle,
  });
}

/**
 * The cursor over the board with a tool that adds or connects: its kind's own (the text
 * tool's I-beam), or the crosshair.
 */
export function toolCursor(context: InputContext, tool: Tool): string {
  if (tool === "erase") return ERASER_CURSOR;
  if (tool === "comment") return COMMENT_CURSOR;
  return isBlockKind(tool) ? context.host.kindRules(tool).addCursor : "crosshair";
}
