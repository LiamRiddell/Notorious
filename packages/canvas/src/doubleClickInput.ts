/**
 * @module
 * Double clicks and the menu with the scene's input (`sceneInput.ts`): a double click edits a
 * label, a block or a frame's name, adds a label to a line (#67), steps into a group (#189) or
 * fits a note's height to its content (ADR-0087), and a right click opens the menu of what is
 * under the pointer.
 */
import type { Point } from "./camera.ts";
import type { Handle } from "./selectionGeometry.ts";
import { boardPoint, freeToChange, type InputContext, selectableAt } from "./inputContext.ts";
import type { Gesture } from "./inputGestures.ts";
import type { InputHost, Reshape } from "./inputHost.ts";
import { pressTarget } from "./pressInput.ts";
import { LARGEST } from "./sizeReadout.ts";
import type { BlockRules } from "./blocks/rules.ts";

/**
 * The handle last pressed and let go without travel, and how many times in a row.
 */
export interface HandleClicks {
  readonly handle: Handle;
  readonly count: number;
}

/**
 * Counts a release on a handle without travel as a click on it, so two in a row on the same
 * handle make a double click; any other release starts the count again.
 */
export function countHandleClick(
  before: HandleClicks | null,
  gesture: Gesture,
): HandleClicks | null {
  const still = gesture.kind === "resize" && gesture.result === gesture.origins;
  if (!still) return null;
  const count = before !== null && before.handle === gesture.handle ? before.count + 1 : 1;
  return { handle: gesture.handle, count };
}

/**
 * A double click whose two presses were clicks with the select tool, at a screen point: it edits
 * the label under the pointer (#67), or the block under it where it was clicked (a frame by its
 * name), or adds a label to the line under it at the place clicked; on the empty board it does
 * nothing, as in the reference whiteboard (#1887, ADR-0417).
 */
export function doubleClickAt(context: InputContext, screen: Point): void {
  const point = boardPoint(context, screen);
  // A label first, drawn over everything; then a block; then a line, which takes a new label
  // there (#67); the empty board takes nothing.
  const label = context.host.labelAt?.(point);
  const host = context.host;
  if (label !== undefined && host.editLabel !== undefined) {
    return host.editLabel(label.connector, label.label, label.position, point);
  }
  const id = context.host.target(point);
  if (id === undefined) {
    const line = host.lineAt?.(point);
    if (line !== undefined && host.editLabel !== undefined) {
      return host.editLabel(line.connector, null, line.position, point);
    }
    return;
  }
  // On a member of a group the presses selected, a double click steps one level into it (#189):
  // the member, or the inner group holding it, is selected and the group entered.
  const taken = selectableAt(context, point);
  if (taken !== undefined && taken !== id && context.host.selected(taken)) {
    return context.host.select([context.host.selectable?.(id, taken) ?? id]);
  }
  context.host.edit(id, point);
}

/**
 * The reshape that stores the height block `id`'s content needs, its top, left and width kept: for
 * a kind whose height is a minimum (a note, ADR-0087) whose card was drawn, as the card measured
 * it, at least the kind's smallest height and at most the board's largest side. Undefined for any
 * other kind, a card never drawn or a size that is not a finite number. The one measurement both
 * the double click on a handle and the Fit height to content command store
 * (`app.note.fit_height`).
 */
export function fittedReshape(
  host: {
    rect: InputHost["rect"];
    rules(id: string): Pick<BlockRules, "resize" | "minimumSize"> | undefined;
    contentHeight?: InputHost["contentHeight"];
  },
  id: string,
): Reshape | undefined {
  if (host.rules(id)?.resize !== "grows-with-content") return undefined;
  const content = host.contentHeight?.(id);
  const rect = host.rect(id);
  if (content === undefined || rect === undefined || !(content > 0)) return undefined;
  // A content taller than the board allows a block is stored at the most it allows, so the board
  // takes the change, and the card still grows past it as it always has.
  const h = Math.min(LARGEST, Math.round(Math.max(content, host.rules(id)?.minimumSize.h ?? 0)));
  const next = { id, x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h };
  return [next.x, next.y, next.w, next.h].every(Number.isFinite) ? next : undefined;
}

/**
 * A double click on the top or bottom handle of one block whose height is a minimum (a note,
 * ADR-0087) stores the height its content needs, its top kept, as a design tool's text returns to
 * auto height; nothing for any other handle, kind or selection.
 */
export function fitToContent(context: InputContext, handle: Handle): void {
  if (handle !== "n" && handle !== "s") return;
  const host = context.host;
  const [id, more] = host.selection();
  if (id === undefined || more !== undefined || !freeToChange(context, id)) return;
  const next = fittedReshape(host, id);
  if (next !== undefined) host.commitReshape([next]);
}

/**
 * Opens the menu of what is at a screen point: a line's, a block's or frame's, or the board's.
 */
export function openMenu(context: InputContext, screen: Point): void {
  const pressed = pressTarget(context, boardPoint(context, screen));
  if (pressed.connector !== undefined) {
    context.host.contextMenu(screen, undefined, pressed.connector);
    return;
  }
  context.host.contextMenu(screen, pressed.inside ? undefined : pressed.id ?? pressed.frame);
}
