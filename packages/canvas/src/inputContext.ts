/**
 * @module
 * What the modules of the scene's input share (`sceneInput.ts`): the context `SceneInput` hands
 * each gesture function, holding the host, the state the gestures read and change, and the
 * class's own ways to take a gesture, set the cursor and follow the pointer; and the small
 * questions every gesture asks of it.
 */
import { type Point, type Rect, screenToBoard } from "./camera.ts";
import type { Handle } from "./selectionGeometry.ts";
import { SNAP_DISTANCE } from "./snapping.ts";
import type { LastPress } from "./bendInput.ts";
import type { Decorations } from "./inputDecorations.ts";
import type { GestureEnd, InputHost, LeftOut } from "./inputHost.ts";
import type { Gesture } from "./inputGestures.ts";
import {
  DRAG_THRESHOLD,
  type Modifiers,
  type PointerKind,
  TOUCH_DRAG_THRESHOLD,
} from "./inputPointer.ts";
import type { LongPressClock } from "./longPress.ts";

/**
 * Nothing left out, for the frame under a hover or a press, so none makes an empty set.
 */
export const NONE_LEFT_OUT: LeftOut = { has: () => false };

/**
 * How far from the pointer a gesture's label sits, in screen pixels, right and down.
 */
export const LABEL_OFFSET = 16;

/**
 * The state of the input that outlives one gesture, which the gesture functions read and change.
 */
export interface InputState {
  /**
   * The modifier keys held at the last event.
   */
  modifiers: Modifiers;
  /**
   * Where the pointer last was on screen, or null once it left the board.
   */
  pointerAt: Point | null;
  /**
   * The kind of pointer the board was last used with (#233).
   */
  pointerKind: PointerKind;
  /**
   * The pen's pressure at the last press or move, from 0 to 1; 0.5 where the device reports none.
   */
  pressure: number;
  /**
   * Whether the pen's pressure counts (#1100); on until the Pen flyout turns it off.
   */
  pressureOn: boolean;
  /**
   * Whether every marquee takes only what it covers at least 90 percent (Precise selection,
   * #2965); off until the preference turns it on, when only a long press's marquee does.
   */
  preciseSelection: boolean;
  /**
   * Whether Space is held, which makes a left drag pan.
   */
  space: boolean;
  /**
   * Whether the menu the next right release would open is not wanted: after a right drag, which
   * panned, or a right press that interrupted another gesture (#470).
   */
  suppressMenu: boolean;
  /**
   * Whether a pen's eraser end or eraser button is in use (#1101).
   */
  eraserEnd: boolean;
  /**
   * Whether the last click stepped into a group (ADR-0417 S2), so the double click the browser
   * sends right after it steps no further.
   */
  steppedIn: boolean;
  /**
   * The outline a preset add tool shows at the pointer before a click (#86), or null.
   */
  ghost: Rect | null;
  /**
   * The last press on a waypoint's handle that did not travel, for a double press (#102).
   */
  lastBend: LastPress | null;
  /**
   * The angle Shift holds a line being drawn to, in degrees: 45, or 90 for a divider (#73).
   */
  lineSnap: 45 | 90;
}

/**
 * What the pointer is over with no gesture under way, as the decorations last said.
 */
export interface HoverState {
  /**
   * The block a press would take, outlined.
   */
  block: string | null;
  /**
   * The innermost frame whose empty inside the pointer is over.
   */
  inside: string | null;
  /**
   * The connector under the pointer, drawn wider in the selection blue (#44).
   */
  line: string | null;
  /**
   * The connection dot under the pointer (#79).
   */
  dot: Decorations["hoverDot"];
  /**
   * The selection's handle under the pointer (#1724).
   */
  handle: Handle | null;
  /**
   * The block or frame Alt measures to at the pointer now, and the one last told to the host
   * (#164).
   */
  measuring: string | null;
  measured: string | null;
}

/**
 * What `SceneInput` hands every gesture function: the host, the shared state, and the class's
 * own ways to read and take the gesture under way, set the cursor and follow the pointer again.
 */
export interface InputContext {
  readonly host: InputHost;
  readonly state: InputState;
  readonly hover: HoverState;
  readonly longPress: LongPressClock;
  /**
   * The selection as the host holds it, for a query that leaves it out, asked one id at a time
   * rather than copied into a set each pointer move (#1316).
   */
  readonly selectedOnly: LeftOut;
  /**
   * The gesture under way.
   */
  gesture(): Gesture;
  /**
   * Takes `gesture` as the one under way, telling the app when that starts or ends one.
   */
  set(gesture: Gesture): void;
  /**
   * Shows `cursor` over the board, telling the host only when it changes.
   */
  setCursor(cursor: string): void;
  /**
   * Follows the pointer to `screen`, as a pointer move does.
   */
  move(screen: Point, modifiers: Modifiers): void;
}

/**
 * The board point under a screen point, with the camera as it is now.
 */
export function boardPoint(context: InputContext, screen: Point): Point {
  return screenToBoard(context.host.camera(), screen);
}

/**
 * Whether the board can't be written now (#237).
 */
export function boardReadOnly(context: InputContext): boolean {
  return context.host.readOnly?.() === true;
}

/**
 * Whether a gesture may change a block: nobody else holds it and it is not locked in place.
 */
export function freeToChange(context: InputContext, id: string): boolean {
  return context.host.lockedBy(id) === undefined && !context.host.locked(id) &&
    !boardReadOnly(context);
}

/**
 * How far, in board units, a line reaches to snap at the current zoom.
 */
export function snapReach(context: InputContext): number {
  return SNAP_DISTANCE / context.host.camera().zoom;
}

/**
 * How the gesture ends, from the keys held at the release: Ctrl or Cmd keeps every block in
 * its frame (#110).
 */
export function gestureEnd(context: InputContext): GestureEnd {
  return { keepParents: context.state.modifiers.command };
}

/**
 * How far the pointer must travel before a press becomes a drag: further for a finger.
 */
export function dragThreshold(context: InputContext): number {
  return context.state.pointerKind === "touch" ? TOUCH_DRAG_THRESHOLD : DRAG_THRESHOLD;
}

/**
 * The selection's handle at a board point, when some selected block is free to resize; a
 * selection held by someone else or locked in place entirely offers no handles.
 */
export function selectionHandle(
  context: InputContext,
  point: Point,
  asDrawn = false,
): Handle | undefined {
  const host = context.host;
  const offered = host.selection().some((id) => freeToChange(context, id));
  return offered ? host.handle(point, asDrawn) : undefined;
}

/**
 * What a press at a board point selects: the block there, or the outermost group it sits in;
 * inside the group the selection has entered, the member or inner group directly in it (#189).
 */
export function selectableAt(context: InputContext, point: Point): string | undefined {
  const host = context.host;
  const id = host.target(point);
  return id === undefined ? undefined : host.selectable?.(id, host.entered?.() ?? null) ?? id;
}

/**
 * Whether a click on a block edits it: its kind says so and nobody else holds it.
 */
export function clickEdits(context: InputContext, id: string): boolean {
  const host = context.host;
  return host.rules(id)?.clickEdits === true && freeToChange(context, id);
}
