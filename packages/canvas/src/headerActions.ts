/**
 * @module
 * A block header's action pill (design specification §3.1, §3.4): the buttons a header shows
 * while its block is selected or under the pointer, the fold chevron for a kind that folds and
 * More, which opens the block's menu. The pill is drawn by the name label layer above the block's
 * end corner, the same height, fill, edge and radius as the name pill, and its place and its
 * buttons are pure arithmetic from the block's rectangle and the zoom, so a press is hit tested
 * with nothing read from the page. The scene's input asks for the button under a press before any
 * gesture (`pressedBadge`).
 *
 * ```mermaid
 * flowchart LR
 *   LABEL["Drawn header: actions, collapsed"] --> STYLE["actionPillStyle: place above the end corner"]
 *   LABEL --> HIT["actionIndexAt: the button under a board point"]
 *   HIT --> INPUT["pressedBadge: fold or More"]
 * ```
 */
import type { HeaderActionKind, HeaderButton, SceneBlock } from "./blocks/drawing.ts";
import type { Rect } from "./camera.ts";

/**
 * A button's side, in screen pixels: the kit's `hit-target-min`.
 */
export const ACTION_BUTTON = 24;

/**
 * The room between two buttons, in screen pixels: `space-0-5`.
 */
export const ACTION_GAP = 2;

/**
 * The room inside the pill's edge either side of its buttons, in screen pixels: `space-1`.
 */
export const ACTION_PADDING = 4;

/**
 * The gap between the name pill and the action pill, in screen pixels: `space-1`.
 */
export const ACTION_PILL_GAP = 4;

/**
 * The action pill's width on screen for `count` buttons, in pixels; 0 for none.
 */
export function actionPillWidth(count: number): number {
  if (!(count > 0)) return 0;
  return ACTION_PADDING * 2 + ACTION_BUTTON * count + ACTION_GAP * (count - 1);
}

/**
 * The kit icon a button draws: the chevron pointing the way a press folds the block, or More's.
 */
export function actionIcon(kind: HeaderActionKind, collapsed: boolean): string {
  if (kind === "more") return "ellipsis";
  return collapsed ? "chevron-right" : "chevron-down";
}

/**
 * One button as the pill draws it: its id (`fold`, `more`, or a kind's own), its kit icon, a kind's
 * own words for it (null for the chevron and More, which the page names from its catalog), and the
 * registered command a kind's own button runs, or null for the shared ones.
 */
export interface DrawnAction {
  readonly id: string;
  readonly icon: string;
  readonly label: string | null;
  readonly command: { readonly name: string; readonly input: unknown } | null;
}

/**
 * No buttons.
 */
export const NO_ACTIONS: readonly DrawnAction[] = Object.freeze([]);

/**
 * The buttons a header draws for `block`, in the pill's order (§3.1): the kind's own, then the
 * shared ones it offers (the chevron pointing the way a press folds it, then More). A locked block
 * offers no chevron (§3.3): a lock refuses the fold, as it refuses every change.
 */
export function drawnActions(
  shared: readonly HeaderActionKind[],
  own: readonly HeaderButton[],
  block: Pick<SceneBlock, "collapsed" | "locked">,
): readonly DrawnAction[] {
  if (shared.length === 0 && own.length === 0) return NO_ACTIONS;
  // The shared buttons alone are kept per list and fold, so a cull makes no new list for them.
  if (own.length === 0) return pooledActions(shared, block.collapsed, block.locked);
  const kinds = own.map((button) => ({
    id: button.id,
    icon: button.icon,
    label: button.label,
    command: { name: button.command, input: button.input },
  }));
  const common = shared.filter((kind) => !(block.locked && kind === "fold")).map((kind) => ({
    id: kind,
    icon: actionIcon(kind, block.collapsed),
    label: null,
    command: null,
  }));
  return [...kinds, ...common];
}

/**
 * The drawn lists of the shared buttons, by the kind's list: open, folded, then locked (no
 * chevron). A kind's list is one frozen array for all its blocks, so the pool holds three per kind.
 */
const POOL = new WeakMap<readonly HeaderActionKind[], readonly (readonly DrawnAction[])[]>();

/**
 * The drawn list of `shared` for a block open, folded or locked, made once and kept.
 */
function pooledActions(
  shared: readonly HeaderActionKind[],
  collapsed: boolean,
  locked: boolean,
): readonly DrawnAction[] {
  let pair = POOL.get(shared);
  if (pair === undefined) {
    const made = (folded: boolean) =>
      Object.freeze(
        shared.map((kind) => ({
          id: kind,
          icon: actionIcon(kind, folded),
          label: null,
          command: null,
        })),
      );
    const kept = Object.freeze(
      shared.filter((kind) => kind !== "fold").map((kind) => ({
        id: kind,
        icon: actionIcon(kind, false),
        label: null,
        command: null,
      })),
    );
    pair = Object.freeze([made(false), made(true), kept]);
    POOL.set(shared, pair);
  }
  return pair[locked ? 2 : collapsed ? 1 : 0] ?? NO_ACTIONS;
}

/**
 * No kind buttons: what a label with none reads, made once.
 */
export const NO_BUTTONS: readonly HeaderButton[] = Object.freeze([]);

/**
 * No shared buttons: what a label that offers neither the chevron nor More reads, made once.
 */
export const NO_SHARED: readonly HeaderActionKind[] = Object.freeze([]);

/**
 * Whether two lists of buttons draw the same: the same ids and icons in the same order.
 */
export function sameActions(one: readonly DrawnAction[], other: readonly DrawnAction[]): boolean {
  if (one === other) return true;
  if (one.length !== other.length) return false;
  return one.every((action, index) =>
    action.id === other[index]?.id && action.icon === other[index]?.icon
  );
}

/**
 * What the pill is placed from: the block's rectangle in board units and the header's band.
 */
export interface ActionPlace {
  readonly rect: Rect;
  readonly band: number;
  readonly actions: readonly DrawnAction[];
}

/**
 * The pill's transform: from the block's top end corner in board units, counter-scaled by the
 * zoom variable `zoomVariable`, then back by its own width and up by the band in screen pixels,
 * so its end is the block's end and its bottom the gap above the block at every zoom.
 */
export function actionPillTransform(place: ActionPlace, zoomVariable: string): string {
  const { rect, band, actions } = place;
  return `translate(${rect.x + rect.w}px, ${rect.y}px) scale(calc(1 / var(${zoomVariable}))) ` +
    `translate(${-actionPillWidth(actions.length)}px, ${-band}px)`;
}

/**
 * The index of the button under board point `point` at `zoom`, or -1: the pill's place worked out
 * as `actionPillTransform` draws it, each button `ACTION_BUTTON` square inside the padding.
 */
export function actionIndexAt(
  place: ActionPlace,
  point: { readonly x: number; readonly y: number },
  zoom: number,
): number {
  const { rect, band, actions } = place;
  const width = actionPillWidth(actions.length);
  if (width === 0 || !Number.isFinite(zoom) || zoom <= 0) return -1;
  const across = (point.x - (rect.x + rect.w)) * zoom + width;
  const down = (point.y - rect.y) * zoom + band;
  if (![across, down].every(Number.isFinite)) return -1;
  if (down < ACTION_PADDING || down > ACTION_PADDING + ACTION_BUTTON) return -1;
  const step = ACTION_BUTTON + ACTION_GAP;
  const from = across - ACTION_PADDING;
  const index = Math.floor(from / step);
  const inside = from >= 0 && from - index * step <= ACTION_BUTTON;
  return inside && index < actions.length ? index : -1;
}

/**
 * The screen rectangle of button `index` of a pill placed from `place`, with the camera at board
 * point `origin` and `zoom`, as `actionPillTransform` draws it; null for no such button or a zoom
 * that is not a positive number. The keyboard opens More's menu from it (§3.4, Shift+F10).
 */
export function actionScreenRect(
  place: ActionPlace,
  index: number,
  origin: { readonly x: number; readonly y: number },
  zoom: number,
): Rect | null {
  const { rect, band, actions } = place;
  if (!Number.isInteger(index) || index < 0 || index >= actions.length) return null;
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  const end = (rect.x + rect.w - origin.x) * zoom;
  const top = (rect.y - origin.y) * zoom - band;
  const x = end - actionPillWidth(actions.length) + ACTION_PADDING +
    index * (ACTION_BUTTON + ACTION_GAP);
  const y = top + ACTION_PADDING;
  return [x, y].every(Number.isFinite) ? { x, y, w: ACTION_BUTTON, h: ACTION_BUTTON } : null;
}
