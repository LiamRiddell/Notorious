/**
 * @module
 * The gestures of the scene's input (`sceneInput.ts`) as data: one shape for each gesture under
 * way, from a press that has not traveled to a selection being turned, and what the app hears of
 * each. The modules that run the gestures read and change these shapes; only `SceneInput` keeps
 * the one under way.
 */
import type {
  BlockKind,
  ConnectorAnchor,
  ConnectorSide,
  ConnectorTarget,
  Size,
  StrokePoint,
} from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";
import type { EndTarget } from "./connectorSnap.ts";
import type { BendGesture } from "./bendInput.ts";
import type { Handle } from "./selectionGeometry.ts";
import type { SnapTargets } from "./snapping.ts";
import type { SceneGesture } from "./selectionReport.ts";
import type { RotateGroupGesture } from "./selectionRotation.ts";
import type { ConnectorHandle, LabelHit, PreviewPlace, TypeScale } from "./inputHost.ts";

/**
 * A press that has not traveled far enough to be a drag.
 */
export interface PressGesture {
  readonly kind: "press";
  readonly start: Point;
  readonly button: number;
  readonly id: string | undefined;
  /**
   * The board point pressed, with the camera at the press, so a view change before the drag
   * starts does not move where the drag starts from.
   */
  readonly anchor: Point;
  /**
   * The unselected frame holding no block whose inside was pressed: a click selects it, a drag
   * draws a marquee.
   */
  readonly frame: string | undefined;
  /**
   * Whether the press was on the empty inside of the selected frame `id` holding blocks: a drag
   * moves the frame, and a click is a click on the board, which clears the selection. A selected
   * frame holding nothing stays selected by a click, as it was selected by one.
   */
  readonly inside: boolean;
  /**
   * Whether the block pressed was the only one selected before the press, so a click on it
   * edits it where it was clicked, as in the reference whiteboard.
   */
  readonly selectedAtPress: boolean;
  /**
   * The connector pressed, when the press took one rather than a block (#44): a click selects
   * it, and a drag from it moves nothing.
   */
  readonly connector: string | undefined;
  /**
   * The connector label pressed (#108): a click selects its line, as a press on the line does,
   * and a drag slides the label along it.
   */
  readonly label?: LabelHit;
}

/**
 * A connector label being slid along its line (#108): where it was and where it would go, a
 * share of the line's length from its start.
 */
export interface LabelGesture {
  readonly kind: "label";
  readonly connector: string;
  readonly label: string;
  readonly from: number;
  position: number;
}

/**
 * What a press at a board point takes: a block, an empty frame's inside, a selected frame's
 * inside, or a connector (#44).
 */
export interface PressTarget {
  readonly id: string | undefined;
  readonly frame: string | undefined;
  readonly inside: boolean;
  readonly connector: string | undefined;
}

/**
 * Blocks being dragged: where the press was on the board, where each block started, the
 * bounds of them all and the lines they snap to.
 */
export interface MoveGesture {
  readonly kind: "move";
  readonly anchor: Point;
  /**
   * The selected blocks being dragged, without what their frames hold: what an Alt drag copies.
   */
  readonly roots: readonly string[];
  readonly origins: ReadonlyMap<string, Rect>;
  readonly bounds: Rect;
  readonly targets: SnapTargets;
  /**
   * The board height of the first baseline of the one text block dragged, when it is the only
   * block, so it snaps to a neighbor's (#1877); left out for anything else.
   */
  readonly baseline?: number;
  readonly frameable: boolean;
  /**
   * Whether every dragged block of the selection is a frame, which nests in the innermost frame
   * holding all of it when dropped (#144).
   */
  readonly nestable: boolean;
  offset: Point;
}

/**
 * The selection being resized by one of its handles.
 */
export interface ResizeGesture {
  readonly kind: "resize";
  readonly handle: Handle;
  readonly anchor: Point;
  readonly origins: ReadonlyMap<string, Rect>;
  /**
   * The box the handle belongs to: the one block's, or the box drawn round the whole selection,
   * locked blocks included, so the grab point and the resized box agree (#473).
   */
  readonly bounds: Rect;
  /**
   * Whether several blocks are selected: they scale together from the box's corners, keeping its
   * proportions, even when only one of them is free to change.
   */
  readonly group: boolean;
  readonly targets: SnapTargets;
  /**
   * How far below its top the first baseline of the one upright text block resized sits, so its
   * top edge snaps it to a neighbor's baseline (#1877); left out for anything else.
   */
  readonly baseline?: number;
  /**
   * The smallest the box the handle drags may be: the one block's own, or a group's.
   */
  readonly minimum: Size;
  /**
   * Each block's own smallest size, held to its size when it is already smaller, resolved once
   * when the resize starts.
   */
  readonly minimums: ReadonlyMap<string, Size>;
  /**
   * Set when the handle is a text block's corner: its type size and how far it may scale.
   */
  readonly scaling: TypeScale | null;
  /**
   * Whether the handle is a text block's side, which fixes its width.
   */
  readonly widthOnly: boolean;
  /**
   * The blocks taking part whose kind keeps its proportions (a sticky, ADR-0086): alone, a
   * corner keeps them without Shift; in a group, each scales by one factor on both axes.
   */
  readonly ratioKept: ReadonlySet<string>;
  /**
   * Set when the one block resized is turned (ADR-0104): its middle at the start and its angle.
   * The handle is dragged in the block's own frame, and the side opposite it stays put on the
   * board.
   */
  readonly turn: { readonly center: Point; readonly degrees: number } | null;
  result: ReadonlyMap<string, PreviewPlace>;
}

/**
 * A block being turned by its rotate handle (#97): about its middle, from the angle it had and
 * the pointer's direction at the press, to the angle shown now.
 */
export interface RotateGesture {
  readonly kind: "rotate";
  readonly id: string;
  readonly center: Point;
  readonly from: number;
  start: number | null;
  angle: number;
}

/**
 * A box being drawn with an add tool that draws a width (a text block's, #171).
 */
export interface DraftGesture {
  readonly kind: "draft";
  readonly tool: BlockKind;
  readonly start: Point;
  readonly anchor: Point;
  drawn: Rect | null;
}

/**
 * A line drawn freehand with the pen (#167): its samples so far, in board units with their
 * pressure. With Shift held it is one straight segment from the first in 45 degree steps.
 */
export interface InkGesture {
  readonly kind: "ink";
  readonly tool: BlockKind;
  samples: StrokePoint[];
}

/**
 * The eraser swiped across the board (#201): the drawings it touched so far, the path it took in
 * board units, and its reach at the zoom it started at.
 */
export interface EraseGesture {
  readonly kind: "erase";
  readonly marked: Set<string>;
  readonly path: Point[];
  readonly reach: number;
}

/**
 * A lasso's loop being drawn (#169): its points in board units. The next waits for LASSO_STEP
 * screen pixels of travel from the last at the zoom of the moment, so a view scrolling under a
 * resting pointer grows the loop too (#1308). The selection changes on release.
 */
export interface LassoGesture {
  readonly kind: "lasso";
  readonly points: Point[];
}

/**
 * A selection rectangle being drawn, and the selection before it, which Escape restores.
 */
export interface MarqueeGesture {
  readonly kind: "marquee";
  readonly anchor: Point;
  readonly base: readonly string[];
  readonly before: readonly string[];
  /**
   * The connectors selected when Shift or Ctrl was held at the start, and those selected before
   * it, which Escape restores (#44).
   */
  readonly connectorBase: readonly string[];
  readonly connectorsBefore: readonly string[];
  /**
   * Started by a long press (#162): it takes only blocks at least 90 percent inside it, and lines
   * with both ends inside.
   */
  readonly precise: boolean;
  /**
   * The entered group it started inside, whose members alone it takes (#189); null for a
   * marquee that takes whole groups.
   */
  readonly within: string | null;
  /**
   * Started with Shift held, which takes the blocks locked in place too; any other marquee leaves
   * them out (rule L4, ADR-0417).
   */
  readonly takesLocked: boolean;
}

/**
 * A press with an add tool that draws a box (a shape's or a frame's, #58): where it was, on screen
 * and on the board, the kind it adds and its smallest size, and the lines its box snaps to. Until
 * the press travels DRAG_THRESHOLD pixels it is a click, which adds the kind at its own size; then
 * it draws a box, which the release adds.
 */
export interface DrawGesture {
  readonly kind: "draw";
  readonly tool: BlockKind;
  readonly start: Point;
  readonly anchor: Point;
  readonly minimum: Size;
  readonly targets: SnapTargets;
  /**
   * The box drawn so far, in board units, or null while the press is still a click.
   */
  rect: Rect | null;
}

/**
 * A connector being drawn from a block: with the connector tool from where the block was
 * pressed (`auto`), or from a connection dot's side (#113), which waits for DOT_THRESHOLD pixels
 * of travel so a click on a dot draws nothing.
 */
export interface ConnectGesture extends DraggedEnd {
  readonly kind: "connect";
  /**
   * The block it starts from, or the point on the empty board where the line tool was pressed.
   */
  readonly from: ConnectorTarget;
  readonly fromAnchor: ConnectorAnchor;
  readonly start: Point;
  readonly threshold: number;
  /**
   * Drawn with the line tool, which is one-time: back to Select once a line is drawn (#73).
   */
  readonly tool: boolean;
  /**
   * The side of the connection dot pressed, whose click adds a connected copy (#79), or null.
   */
  readonly dot: ConnectorSide | null;
  moved: boolean;
}

/**
 * A selected connector's end being dragged to another block, side or point (#48). Until the
 * press travels DRAG_THRESHOLD pixels it is a click, which changes nothing.
 */
export interface ReconnectGesture extends ConnectorHandle, DraggedEnd {
  readonly kind: "reconnect";
  readonly start: Point;
  moved: boolean;
}

/**
 * Where the end a connector gesture drags would go now: attached to a block (`target`), free at
 * `point` over the empty board (ADR-0089), or, with both null, back where it was, as over the
 * block at the line's other end.
 */
export interface DraggedEnd {
  target: EndTarget | null;
  point: Point | null;
}

/**
 * A dragged end before it has gone anywhere.
 */
export const NOT_DRAGGED: DraggedEnd = Object.freeze({ target: null, point: null });

/**
 * Two fingers panning and zooming the view (#233): the screen point midway between them and how
 * far apart they were at the last move.
 */
export interface PinchGesture {
  readonly kind: "pinch";
  mid: Point;
  distance: number;
}

/**
 * The gesture under way.
 */
export type Gesture =
  | { readonly kind: "none" }
  | { readonly kind: "refused" }
  | PressGesture
  | { readonly kind: "pan"; last: Point }
  | PinchGesture
  | MoveGesture
  | ResizeGesture
  | MarqueeGesture
  | DraftGesture
  | DrawGesture
  | InkGesture
  | EraseGesture
  | LassoGesture
  | ConnectGesture
  | ReconnectGesture
  | BendGesture
  | RotateGesture
  | RotateGroupGesture
  | LabelGesture;

/**
 * The gesture the app hears of for one under way: none for a press that has not traveled.
 */
export function reportedKind(gesture: Gesture): SceneGesture | null {
  if (gesture.kind === "draft" || gesture.kind === "lasso") return "marquee";
  if (gesture.kind === "ink" || gesture.kind === "erase") return "draw";
  // The app hears a pinch as the pan it also is.
  if (gesture.kind === "pinch") return "pan";
  // A selection turned together is a turn to the app and the scene (#103).
  if (gesture.kind === "rotateGroup") return "rotate";
  // A label sliding along its line is a move to the chrome, which steps aside as for a block.
  if (gesture.kind === "label") return "move";
  if (gesture.kind === "draw") return gesture.rect === null ? null : "draw";
  if (gesture.kind === "reconnect" || gesture.kind === "connect" || gesture.kind === "bend") {
    return gesture.moved ? "connect" : null;
  }
  if (gesture.kind === "none" || gesture.kind === "press" || gesture.kind === "refused") {
    return null;
  }
  return gesture.kind;
}
