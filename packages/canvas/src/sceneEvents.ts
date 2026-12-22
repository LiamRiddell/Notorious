/**
 * @module
 * What the board scene tells the app (`SceneEvents`) and the request an add tool's click makes
 * (`PlaceRequest`): the scene's two public shapes of conversation, kept apart from its drawing so
 * the scene file holds only the scene. `module.ts` exports both from here, so nothing that imports
 * them from the package changes.
 */
import type { Camera, Point, Rect } from "./camera.ts";
import type { NudgeMove } from "./heldNudge.ts";
import type { HostSizeEvents } from "./hostSize.ts";
import type { HeaderEvents } from "./nameLabels.ts";
import type { CommentTarget, ConnectorAnchors, GestureEnd, Reshape, Tool } from "./sceneInput.ts";
import type { SceneGesture } from "./selectionReport.ts";
import type { GroupTurn } from "./selectionRotation.ts";
import type {
  BlockKind,
  BlockStyle,
  ConnectorAnchor,
  ConnectorEnd,
  ConnectorSide,
  ConnectorTarget,
  Size,
  StrokePoint,
  Waypoint,
} from "@notorious/model/blocks";

/**
 * What a click with an add tool places, as the app says it (#86, #150): a size, about the pointer
 * when `centered`, and a stored color (a palette name or `#rrggbb`) it is drawn in, see-through,
 * when it has one.
 */
export interface PlaceRequest extends Size {
  readonly centered?: boolean;
  readonly fill?: string;
}

/**
 * What the scene tells the app.
 */
export interface SceneEvents extends HeaderEvents, HostSizeEvents {
  select(ids: readonly string[]): void;
  /**
   * The person selected connectors with a click, Shift or Ctrl and a click, or a marquee (#44).
   */
  selectConnectors?(ids: readonly string[]): void;
  /**
   * The person dragged a connector's end to a block and an anchor on it (#48), or to a point on
   * the empty board, freeing it there (ADR-0089).
   */
  reconnect?(
    connector: string,
    end: ConnectorEnd,
    target: ConnectorTarget,
    anchor: ConnectorAnchor,
  ): void;
  /**
   * The person released a connector's end on the empty board holding Alt (#517): the page removes
   * the connector, as one change one undo step brings back, instead of freeing the end.
   */
  removeConnector?(connector: string): void;
  /**
   * The person dragged a bend handle (#102, ADR-0198): the page sets its waypoints as one change.
   */
  bend?(connector: string, points: readonly Waypoint[]): void;
  /**
   * The card layer drew some cards at new heights, so anything drawn from the blocks' drawn
   * sizes (the minimap) draws again. Told once a frame at most.
   */
  measured?(): void;
  /**
   * The person pressed a block's link badge (#226), or clicked a block that links somewhere where
   * a click follows it (#1253): the page follows its link.
   */
  followLink?(id: string): void;
  /**
   * The person pressed a reaction pill (#232, ADR-0184): the page adds the viewer's reaction with
   * that emoji to the block, or with `on` false takes it back.
   */
  react?(id: string, emoji: string, on: boolean): void;
  /**
   * The person pressed a folded block's count (#550, ADR-0139): the page unfolds it.
   */
  unfold?(id: string): void;
  /**
   * The person pressed a note's header chevron (#777, ADR-0159): the page collapses the note, or
   * expands it when `collapsed` says it is collapsed now.
   */
  toggleCollapsed?(id: string, collapsed: boolean): void;
  /**
   * The play glyph on a link card shown as an embed was pressed (#182, ADR-0270): it plays there.
   */
  play?(id: string): void;
  move(moves: readonly { id: string; x: number; y: number }[], end?: GestureEnd): void;
  /**
   * A held arrow nudge landed when its key came up (#1398): the page moves the blocks as one
   * change, as the arrow keys' nudge does. A page without it hears a `move` instead.
   */
  nudge?(moves: readonly NudgeMove[]): void;
  /**
   * An Alt drag dropped copies of `ids` `offset` board units from them (#192).
   */
  duplicate(ids: readonly string[], offset: Point): void;
  /**
   * Blocks resized by a handle, each with its new place and size, as one change.
   */
  reshape(changes: readonly Reshape[], end?: GestureEnd): void;
  /**
   * A block turned by its rotate handle to `degrees`, as one change (#97).
   */
  rotate?(id: string, degrees: number): void;
  /**
   * Several blocks turned together by the rotate handle of the selection's box (#103): the blocks
   * moved and the blocks turned, as one change.
   */
  rotateGroup?(turn: GroupTurn, end?: GestureEnd): void;
  /**
   * Adds a block of `kind` at a board point; with `width`, at the width an add tool's drag drew
   * (a fixed-width text block, #171), and with `height` too, at the box it drew (a shape or a
   * frame, #58), the point then its top left corner.
   */
  create(kind: BlockKind, point: Point, width?: number, height?: number, end?: GestureEnd): void;
  /**
   * What a click with the add tool of `kind` places, which the pointer shows before the click: a
   * size with its top left corner at the pointer, outlined (a frame preset, #86), or about the
   * pointer in a stored color, see-through (a sticky of the flyout's color and size, #150); null,
   * or left out, for a tool that places its kind's own size about the pointer and shows nothing.
   */
  placeSize?(kind: BlockKind): PlaceRequest | null;
  /**
   * The style a drag with the add tool of `kind` adds it in, which its preview is painted in.
   */
  drawnStyle?(kind: BlockKind): BlockStyle | null;
  /**
   * The person drew a connector from block `from` to block `to`, each end at its anchor, or to a
   * free end at a point on the board (ADR-0089); a connector drawn with the tool before anchors
   * names none, and both ends attach `auto`.
   */
  connect(from: ConnectorTarget, to: ConnectorTarget, anchors?: ConnectorAnchors): void;
  /**
   * The person dropped a line drawn from block `from` on the empty board at `point` (board
   * units), released at `screen` on the canvas (#118). The line stays drawn until
   * `endDroppedLine`; the app offers the blocks it can end on. Without it, the line is drawn
   * with a free end there (ADR-0089).
   */
  dropLine?(from: string, fromAnchor: ConnectorAnchor, point: Point, screen: Point): void;
  /**
   * A connection dot was clicked (#79): the app adds a joined copy of `block` on `side`.
   */
  quickCreate?(block: string, side: ConnectorSide): void;
  /**
   * Asks to edit a connector's label (#67, a double click on it), or to add one at `position`
   * when `label` is null (a double click on the line there), with the board point the caret goes
   * nearest.
   */
  editLabel?(connector: string, label: string | null, position: number, at: Point): void;
  /**
   * Asks to set a connector label's place along its line (#108), where a drag let it go: a share
   * of the line's length from its start, 0 to 1. The label stays drawn there until the board
   * holds it there, or `endLabelMove` is called.
   */
  moveLabel?(connector: string, label: string, position: number): void;
  /**
   * Asks to edit a block (a double click, or a click on the only selected block), with the
   * board point the caret goes nearest.
   */
  edit(id: string, at: Point): void;
  /**
   * A right click: for block `id`, for connector `connector` (#44), or for the board.
   */
  contextMenu(screen: Point, id: string | undefined, connector?: string): void;
  pointer(point: Point | null): void;
  camera(camera: Camera): void;
  /**
   * The tool in use changed, and whether it is locked (#175).
   */
  tool(tool: Tool, locked: boolean): void;
  /**
   * The pen drew a line (#167): its samples in board units with their pressure, and the zoom it was
   * drawn at, which the app simplifies to and makes a drawing of. A scene with no app to tell
   * keeps nothing.
   */
  ink?(points: readonly StrokePoint[], zoom: number): void;
  /**
   * The eraser was let go over drawings (#201): their ids, the path it took in board units and its
   * reach, which the app removes them along. A scene with no app to tell keeps them.
   */
  erase?(ids: readonly string[], path: readonly Point[], reach: number): void;
  /**
   * The selection's rectangle on screen, in canvas pixels, as it is drawn (a frame's name
   * included), or null when nothing selected is on the board. Sent after the camera, at most
   * once a frame and only when it changed, so a pan sends one a frame and a still board none
   * (selectionReport.ts).
   */
  selectionFrame(frame: Rect | null): void;
  /**
   * A gesture under way stopped because someone hid the frame holding what it moved (#128).
   */
  contentHidden?(): void;
  /**
   * A gesture started (its kind) or ended (null), on every way it can end.
   */
  gesture(kind: SceneGesture | null): void;
  /**
   * A gesture that would change a read-only board was refused (#237): the app says why.
   */
  refusedWrite?(): void;
  /**
   * The comment tool was clicked (#208): the board point, and the block or connector under it.
   */
  comment?(point: Point, target: CommentTarget): void;
  /**
   * Blocks are drawn somewhere other than where the board holds them, or back where it does: a
   * gesture moved or sized them ahead of the core, or the core confirmed it. Anything placed on
   * the blocks as drawn (comment pins, #208) places itself again from `shownRect`. Told once a
   * frame at most.
   */
  previewed?(): void;
}
