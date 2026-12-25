/**
 * @module
 * What the scene's input (`sceneInput.ts`) needs from the scene: the `InputHost` the scene
 * implements, so every gesture is tested with a fake one, and the shapes the gestures hand it on
 * release (a move, a reshape, a connector's ends) for the app to run as commands.
 */
import type {
  AreaMode,
  BlockKind,
  ConnectorAnchor,
  ConnectorEnd,
  ConnectorSide,
  ConnectorTarget,
  LassoLoop,
  OutlinedBlock,
  StrokePoint,
  Waypoint,
} from "@notorious/model/blocks";
import type { BlockRules } from "./blocks/rules.ts";
import type { Camera, Point, Rect } from "./camera.ts";
import type { EndTarget } from "./connectorSnap.ts";
import type { NudgeMove } from "./heldNudge.ts";
import type { Handle, MarqueeCandidate } from "./selectionGeometry.ts";
import type { SnapTargets } from "./snapping.ts";
import type { ReactionPill } from "./reactionPills.ts";
import type { SceneGesture } from "./selectionReport.ts";
import type { BendPreview, BendTarget } from "./bendInput.ts";
import type { GroupTurn, GroupTurnTarget } from "./selectionRotation.ts";
import type { Decorations, PlacePreview } from "./inputDecorations.ts";
import type { PointerKind } from "./inputPointer.ts";
import type { Tool } from "./inputTools.ts";

/**
 * What a click with the comment tool is over: the block or the connector under the pointer, or
 * neither for the empty board.
 */
export interface CommentTarget {
  readonly block?: string | undefined;
  readonly connector?: string | undefined;
}

/**
 * What a lasso's loop holds whole (#169), the blocks and the lines apart.
 */
export interface LassoTaken {
  readonly blocks: readonly string[];
  readonly connectors: readonly string[];
}

/**
 * How a gesture ended, for what the app does with frames (#110): Ctrl or Cmd held at the release
 * keeps every block in the frame it is in.
 */
export interface GestureEnd {
  readonly keepParents: boolean;
}

/**
 * The blocks a query of the board leaves out, asked one id at a time (#1316): a set, or the
 * selection as the host holds it, which is never copied into a set of its own.
 */
export type LeftOut = Pick<ReadonlySet<string>, "has">;

/**
 * The blocks at a connector's two ends, or a free end's point (ADR-0089), and where each
 * attaches.
 */
export interface ConnectorEnds {
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
  readonly fromAnchor?: ConnectorAnchor;
  readonly toAnchor?: ConnectorAnchor;
}

/**
 * Where each end of a new connector attaches.
 */
export interface ConnectorAnchors {
  readonly fromAnchor: ConnectorAnchor;
  readonly toAnchor: ConnectorAnchor;
}

/**
 * A connector being drawn from a block (#113): the block and the side it starts from, where
 * the pointer is, and the block and anchor its end would attach to, or null over no block.
 */
export interface LinePreview {
  /**
   * The block the line starts from, or the point on the board where its free start lies (#73).
   */
  readonly from: ConnectorTarget;
  readonly fromAnchor: ConnectorAnchor;
  readonly point: Point;
  readonly target: EndTarget | null;
}

/**
 * One end of one connector: what a selected connector's end handle names.
 */
export interface ConnectorHandle {
  readonly connector: string;
  readonly end: ConnectorEnd;
}

/**
 * A connector end being dragged, as the scene draws it ahead of the board: where the pointer
 * has it, and the block and anchor it would attach to, or null when the release would put the
 * line back (#48).
 */
export interface ReconnectPreview extends ConnectorHandle {
  readonly point: Point;
  readonly target: EndTarget | null;
}

/**
 * Where a gesture shows a block while it goes on: its box, and for a text block whether a corner
 * scales it whole (`scale`, the factor the card is drawn at) or a side fixes its width
 * (`fixesWidth`, ADR-0079).
 */
export type PreviewPlace = Rect & {
  readonly scale?: number;
  readonly fixesWidth?: boolean;
};

/**
 * A block's new place and size after a resize.
 */
export interface Reshape {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /**
   * Set when a text block's corner scaled it whole: how many times larger, the corner dragged,
   * and whether Alt kept its center in place (ADR-0079).
   */
  readonly scale?: {
    readonly factor: number;
    readonly handle: Handle;
    readonly fromCenter: boolean;
  };
  /**
   * Set when a text block's side set its width, which fixes it (ADR-0079).
   */
  readonly fixesWidth?: boolean;
}

/**
 * A block's type size, and the smallest and largest it may be scaled to.
 */
export interface TypeScale {
  readonly size: number;
  readonly smallest: number;
  readonly largest: number;
}

/**
 * A connector label at a point: its connector, its id and its place along the line.
 */
export interface LabelHit {
  readonly connector: string;
  readonly label: string;
  readonly position: number;
}

/**
 * A press on a block header's action pill: the block, the button, and whether the block is
 * folded now.
 */
export interface HeaderActionHit {
  readonly id: string;
  readonly action: {
    readonly id: string;
    readonly command: { readonly name: string; readonly input: unknown } | null;
  };
  readonly collapsed: boolean;
}

/**
 * What the gestures need from the scene.
 */
export interface InputHost {
  camera(): Camera;
  /**
   * The block whose link badge is at a screen point (#226), or undefined; a press there follows
   * the link instead of starting a gesture.
   */
  linkAt?(screen: Point): string | undefined;
  /**
   * The person pressed a block's link badge (#226).
   */
  followLink?(id: string): void;
  /**
   * Whether block `id` links somewhere (#1253): a still click on it follows the link on a board
   * that is only viewed, and Ctrl+click follows it while the board is edited.
   */
  linked?(id: string): boolean;
  /**
   * The block whose text is being edited now, or null (#1253): a press in it is the editor's.
   */
  editingBlock?(): string | null;
  /**
   * The reaction pill at a screen point (#232), or undefined; a press there toggles the viewer's
   * own reaction instead of starting a gesture.
   */
  reactionAt?(screen: Point): ReactionPill | undefined;
  /**
   * The pointer rests at a screen point, or left the board (undefined): the pill under it lists
   * who reacted. Gives back the pill under the pointer, as `reactionAt` would, so a hover finds
   * the pills once a move (#1313).
   */
  hoverReaction?(screen: Point | undefined): ReactionPill | undefined;
  /**
   * The person pressed a reaction pill (#232).
   */
  react?(pill: ReactionPill): void;
  /**
   * The folded block whose count is at a screen point (#550), or undefined; a press there unfolds
   * it instead of starting a gesture.
   */
  foldAt?(screen: Point): string | undefined;
  /**
   * The person pressed a folded block's count (#550).
   */
  unfold?(id: string): void;
  /**
   * The note whose header chevron is at a screen point, with whether it is collapsed now (#777),
   * or undefined; a press there collapses or expands it instead of starting a gesture.
   */
  collapseToggleAt?(
    screen: Point,
  ): { readonly id: string; readonly collapsed: boolean } | undefined;
  /**
   * The person pressed a note's header chevron (#777).
   */
  toggleCollapsed?(id: string, collapsed: boolean): void;
  /**
   * The button of a block header's action pill at a screen point (design specification §3.4), the
   * block it belongs to and whether that block is folded now, or undefined; a press there runs
   * the button instead of starting a gesture.
   */
  headerActionAt?(screen: Point): HeaderActionHit | undefined;
  /**
   * The person pressed a kind's own header button: the page runs its registered command.
   */
  runHeaderCommand?(name: string, input: unknown): void;
  /**
   * The link card shown as an embed whose play glyph is at a screen point (#182, ADR-0270), or
   * undefined; a press there plays it instead of starting a gesture.
   */
  playAt?(screen: Point): string | undefined;
  /**
   * The person pressed a link card's play glyph (#182).
   */
  play?(id: string): void;
  /**
   * The agent whose name chip, over its hold or its selection, is at a screen point (#1914), or
   * undefined; a press there opens the agent's thread instead of starting a gesture.
   */
  agentChipAt?(screen: Point): string | undefined;
  setCamera(camera: Camera): void;
  /**
   * Zooms by `factor` about a screen point, eased over a few frames.
   */
  zoomSmoothly(screen: Point, factor: number): void;
  /**
   * The size of the board on screen, in pixels.
   */
  viewport(): { readonly width: number; readonly height: number };
  tool(): Tool;
  setTool(tool: Tool): void;
  /**
   * A one-time tool placed what it adds: the tool goes back to Select, unless the person locked
   * it (#175).
   */
  placed(): void;
  /**
   * Shows the line the pen is drawing (#167), its points in board units, or clears it with null.
   */
  previewInk?(points: readonly StrokePoint[] | null): void;
  /**
   * The pen drew a line, its samples in board units with their pressure, at the zoom it was drawn
   * at: the app makes a drawing of it (#167, ADR-0106).
   */
  ink?(points: readonly StrokePoint[], zoom: number): void;
  /**
   * The drawings the eraser's circle, `reach` board units across each way, touches along the
   * segment from `from` to `to` (#201): only drawings, never another kind.
   */
  drawingsNear?(from: Point, to: Point, reach: number): readonly string[];
  /**
   * Dims the drawings the eraser has marked, or brings every one back with null.
   */
  previewErase?(ids: ReadonlySet<string> | null): void;
  /**
   * The eraser was let go over the drawings it marked: the app removes them, or with the
   * precision eraser, the parts of them along `path` (board units) within `reach` (#201).
   */
  erase?(ids: readonly string[], path: readonly Point[], reach: number): void;
  /**
   * The block a press at a board point acts on: the topmost card, or a frame by its name or
   * its border. The inside of a frame is board, as in the reference whiteboard, so a drag there
   * draws a marquee.
   */
  target(point: Point): string | undefined;
  /**
   * The block a connector end dragged to a board point attaches to (#47): what `target` gives,
   * and a frame also within 12 screen pixels of its border. Without it, `target` serves.
   */
  connectTarget?(point: Point): string | undefined;
  /**
   * What a press on block `id` selects: the outermost group it sits in, or the block itself
   * (ADR-0126); inside group `within`, the member or inner group directly in it (#189). Without
   * one, every block is selected as itself.
   */
  selectable?(id: string, within?: string | null): string;
  /**
   * The group the selection has entered: the group every selected block sits directly in, or
   * null (#189). Without one, no group is ever entered.
   */
  entered?(): string | null;
  /**
   * The blocks group `id` holds at any depth that draw, which a resize of the group scales;
   * empty for a block that is no group.
   */
  membersOf?(id: string): readonly string[];
  /**
   * The innermost frame whose inside holds a board point, leaving out `except`, which is only
   * asked whether it holds a frame, so the selection is passed as it stands (#1316).
   */
  frameAt(point: Point, except: LeftOut): string | undefined;
  /**
   * The innermost frame that holds all of a rectangle, leaving out `except`: the frame a frame
   * dropped there nests in (#144). Without it a dragged frame shows no frame it would join.
   */
  frameHolding?(rect: Rect, except: ReadonlySet<string>): string | undefined;
  /**
   * Whether a frame holds any block, so a click on its empty inside is the board's rather than
   * the frame's; false for a frame that holds none or a block that is not there.
   */
  holdsBlocks(id: string): boolean;
  /**
   * The selection handle at a board point, if the selection offers one there. A hover (`asDrawn`)
   * hit tests the handles as the last frame drew them, which costs nothing however many blocks
   * are selected; a press reads them as the board is now.
   */
  handle(point: Point, asDrawn?: boolean): Handle | undefined;
  selection(): readonly string[];
  /**
   * Whether block `id` is selected, answered from a set at once however much is selected, so a
   * hover or a press asks it rather than searching the selection (#1316).
   */
  selected(id: string): boolean;
  /**
   * Selects blocks and tells the app.
   */
  select(ids: readonly string[]): void;
  /**
   * The connector a press at a board point takes (#44): the nearest within reach of its line or
   * on its arrowhead, when no card is under the point; undefined otherwise.
   */
  connectorAt(point: Point): string | undefined;
  /**
   * The selected connectors.
   */
  connectorSelection(): readonly string[];
  /**
   * Selects connectors and tells the app; `tell` false shows them without telling it yet, as a
   * marquee does while it grows.
   */
  selectConnectors(ids: readonly string[], tell?: boolean): void;
  /**
   * The connectors a marquee over `area` takes: in `touch` mode those whose whole path lies
   * inside, in `precise` mode those whose two ends lie inside (#162).
   */
  connectorsIn(area: Rect, mode?: AreaMode): readonly string[];
  /**
   * What a lasso's loop holds whole (#169): the blocks, each member as the group it is in and
   * never one locked in place or hidden, and the connectors whose whole drawn path is inside.
   */
  lassoTaken?(loop: LassoLoop): LassoTaken;
  /**
   * Runs `run` once after `ms` milliseconds, answering what stops it: the long press's timer
   * (#162). Without it the input uses the page's own timers.
   */
  after?(ms: number, run: () => void): () => void;
  /**
   * The end handle of a selected connector at a board point, within 6 screen pixels of its
   * middle (a 12 pixel hit area), which wins over the block under it (#48).
   */
  endHandleAt(point: Point): ConnectorHandle | undefined;
  /**
   * The blocks at a connector's two ends, or undefined for no such connector.
   */
  connectorEnds(id: string): ConnectorEnds | undefined;
  /**
   * A block as its outline is drawn now, for an end to snap to; undefined for no such block.
   */
  outlined(id: string): OutlinedBlock | undefined;
  /**
   * Draws a connector with one end where a drag has it; null stops.
   */
  previewReconnect(preview: ReconnectPreview | null): void;
  /**
   * The bend handle of a selected connector at a board point (#102, ADR-0198): a waypoint's, or
   * the one at the middle of a stretch of line, within its reach.
   */
  bendHandleAt?(point: Point): BendTarget | undefined;
  /**
   * Draws a connector through the waypoints a drag has it at; null stops.
   */
  previewBend?(preview: BendPreview | null): void;
  /**
   * Sets a connector's waypoints whole, as one change.
   */
  bend?(connector: string, points: readonly Waypoint[]): void;
  /**
   * The lines of the blocks near a board point for a bend drag to snap to (ADR-0198 addendum): at
   * most a few hundred, the nearest; null with Align objects off.
   */
  bendSnapTargets?(point: Point): SnapTargets | null;
  /**
   * Moves a connector's end to a block and an anchor on it, or frees it at a point on the board
   * (ADR-0089), as one change.
   */
  reconnect(
    connector: string,
    end: ConnectorEnd,
    target: ConnectorTarget,
    anchor: ConnectorAnchor,
  ): void;
  /**
   * Removes a connector whose end was released on the empty board holding Alt (#517), as one
   * change.
   */
  removeConnector?(connector: string): void;
  /**
   * Shows a selection without telling the app yet, as a marquee does while it grows.
   */
  showSelection(ids: readonly string[]): void;
  /**
   * The name of the person or agent who holds a lock on a block, when it is someone else.
   */
  lockedBy(id: string): string | undefined;
  /**
   * Whether a block is locked in place (#136, ADR-0071): no gesture moves, resizes or edits it,
   * a drag that starts on it draws a marquee, and a marquee leaves it out.
   */
  locked(id: string): boolean;
  /**
   * The blocks that move with `ids`: the blocks themselves and everything inside a frame.
   */
  moving(ids: readonly string[]): readonly string[];
  /**
   * A block's rectangle as drawn.
   */
  rect(id: string): Rect | undefined;
  /**
   * How the gestures treat a block, from its kind: its layer, marquee rule, smallest size,
   * handles and whether it joins frames. Undefined when there is no such block.
   */
  rules(id: string): BlockRules | undefined;
  /**
   * How the gestures treat a kind, for an add tool before any block of it exists.
   */
  kindRules(kind: BlockKind): BlockRules;
  /**
   * A block's type size and the sizes a corner may scale it between, or undefined for a block
   * whose corners do not scale its type.
   */
  typeScale(id: string): TypeScale | undefined;
  /**
   * The height a block's content needs, for a kind whose stored height is a minimum (a note,
   * ADR-0087), or undefined when it is not known (its card was never drawn) or the kind has none.
   */
  contentHeight?(id: string): number | undefined;
  /**
   * The blocks a marquee over `area` may select.
   */
  candidates(area: Rect): Iterable<MarqueeCandidate>;
  /**
   * The lines of the blocks on screen to snap to, leaving out the blocks being dragged.
   */
  snapTargets(excluding: ReadonlySet<string>): SnapTargets;
  /**
   * The board height of the first baseline of text block `id` as it is drawn now, turn included,
   * or undefined for a block that is no text block (#1877). Hosts that draw no text leave it out.
   */
  baselineOf?(id: string): number | undefined;
  /**
   * How far below its top the first baseline of the upright text block `id` sits, or undefined
   * for a block that is no text block or is turned (#1877).
   */
  baselineOffsetOf?(id: string): number | undefined;
  /**
   * The grid a moved block's corner snaps to, in board units, or 0 when grid snapping is off.
   */
  gridSize(): number;
  /**
   * Shows blocks at new places or sizes while a gesture goes on; null clears the preview.
   */
  preview(positions: ReadonlyMap<string, PreviewPlace> | null): void;
  /**
   * Shows the copies an Alt drag would drop at these places, the originals left where they are;
   * null clears them.
   */
  previewCopies(positions: ReadonlyMap<string, Rect> | null): void;
  /**
   * Draws the connector being drawn from a block towards the pointer, or its end on the block it
   * would attach to; null stops.
   */
  previewConnector(line: LinePreview | null): void;
  decorate(decorations: Decorations): void;
  setCursor(cursor: string): void;
  commitMove(moves: readonly { id: string; x: number; y: number }[], end?: GestureEnd): void;
  /**
   * A held arrow nudge landed (#1398): the blocks go to these places as one change, the arrow
   * keys' own, with no frame taking cards in and no line drawn to the blocks brought close.
   */
  commitNudge(moves: readonly NudgeMove[]): void;
  /**
   * An Alt drag dropped: copies of `ids` (with what their frames hold) land `offset` board
   * units from them, in whole units, the originals staying where they are.
   */
  commitDuplicate(ids: readonly string[], offset: Point): void;
  commitReshape(changes: readonly Reshape[], end?: GestureEnd): void;
  /**
   * Adds a block of `kind` at a board point; with `width`, the point is the top left corner of
   * the box an add tool's drag drew, at that width (a fixed-width text block, #171), and with
   * `height` too, at that height (a shape's or a frame's box, #58).
   */
  create(kind: BlockKind, point: Point, width?: number, height?: number, end?: GestureEnd): void;
  /**
   * What a click with the add tool of `kind` places, which the pointer shows before the click: a
   * size with its top left corner at the pointer (a frame preset, #86), or about the pointer and
   * in a fill (a sticky of the color and size its flyout chose, #150); null, or left out, for a
   * tool that places its kind's own size about the pointer and shows nothing.
   */
  placeSize?(kind: BlockKind): PlacePreview | null;
  /**
   * The frame a block is in, or null on the board (#110): a drop that leaves every dragged card in
   * its frame shows no target.
   */
  parentOf?(id: string): string | null;
  /**
   * Draws a connector from block `from` to block `to`, each end at its anchor, or from or to a
   * free end at a point on the board (ADR-0089, #73), as one change.
   */
  connect(from: ConnectorTarget, to: ConnectorTarget, anchors: ConnectorAnchors): void;
  /**
   * A line drawn from block `from`, leaving it at `fromAnchor`, was dropped on the empty board
   * at `point` (board units), released at `screen` (#118): the host offers the blocks it can end
   * on, or keeps it with a free end there.
   */
  dropLine(from: string, fromAnchor: ConnectorAnchor, point: Point, screen: Point): void;
  /**
   * A connection dot was clicked without travel (#79): add a copy of `block` beside it on
   * `side`, joined to it.
   */
  quickCreate(block: string, side: ConnectorSide): void;
  /**
   * The connection dot at a board point (#113): one of the four outside the hovered block or, with
   * the select tool, the one selected block, within 7 screen pixels; undefined otherwise.
   */
  dotAt(point: Point): { readonly block: string; readonly side: ConnectorSide } | undefined;
  /**
   * Whether a board point is on block `id` or between it and the connection dots it shows, so the
   * Line tool keeps the dots up while the pointer crosses to one (ADR-0697). False inside a frame,
   * which is board, and for a block that shows no dots. A host with no dots leaves it out.
   */
  nearDots?(id: string, point: Point): boolean;
  /**
   * Asks to edit a block, with the board point the caret goes nearest.
   */
  edit(id: string, at: Point): void;
  /**
   * The connector label drawn at a board point (#67), with its place along its line; undefined
   * over none.
   */
  labelAt?(point: Point): LabelHit | undefined;
  /**
   * The connector line within reach of a board point, and the place along it nearest the point;
   * undefined over none, or over a card.
   */
  lineAt?(point: Point): { readonly connector: string; readonly position: number } | undefined;
  /**
   * Asks to edit a connector's label (#67): `label`, or a new one at `position` when null, with the
   * board point the caret goes nearest.
   */
  editLabel?(connector: string, label: string | null, position: number, at: Point): void;
  /**
   * The place along connector `connector`'s drawn line nearest a board point, a share of its
   * length from 0 to 1 (#108); none for a connector not drawn.
   */
  labelShare?(connector: string, point: Point): number | undefined;
  /**
   * Draws label `label` of connector `connector` at `position` while it is dragged (#108), or
   * as the board holds it again with null.
   */
  previewLabel?(connector: string, label: string, position: number | null): void;
  /**
   * A dragged label was let go at `position`, a place it was not at (#108): the app sets it.
   */
  moveLabel?(connector: string, label: string, position: number): void;
  /**
   * Opens the menu at a screen point: for block `id`, for connector `connector`, or for the
   * board when neither is given.
   */
  contextMenu(screen: Point, id: string | undefined, connector?: string): void;
  pointer(point: Point | null): void;
  /**
   * A gesture started (its kind) or ended (null), each once: a release, Escape, a lost pointer
   * and the window losing focus all end it.
   */
  gesture(kind: SceneGesture | null): void;
  /**
   * The block whose turn a press at a board point starts (#97): the block that turns selected
   * alone, when the point is on its rotate handle or just outside one of its corners.
   */
  rotateTarget?(point: Point): string | undefined;
  /**
   * How far a block is turned now, in degrees clockwise; 0 for none (ADR-0104).
   */
  rotationOf?(id: string): number;
  /**
   * Shows block `id` turned to `degrees` while a turn goes on; null shows it as stored again.
   */
  previewRotation?(id: string, degrees: number | null): void;
  /**
   * A turn was released: block `id` turned to `degrees`, as one change.
   */
  commitRotate?(id: string, degrees: number): void;
  /**
   * What a press at a board point turns together (#103): with several blocks selected, at least
   * one of which turns and none locked in place, on the rotate handle of the selection's box or
   * just outside one of its corners, the outermost selected blocks and the box's middle.
   */
  rotateGroupTarget?(point: Point, asDrawn?: boolean): GroupTurnTarget | undefined;
  /**
   * A selection turn was released (#103): the blocks moved and turned, as one change.
   */
  commitRotateGroup?(turn: GroupTurn, end?: GestureEnd): void;
  /**
   * The kind of pointer the board is used with changed (#233): a finger's hit tests reach
   * TOUCH_REACH pixels for handles, connection dots, lines and their ends.
   */
  pointerKind?(kind: PointerKind): void;
  /**
   * Whether the board can't be written now (#237, ADR-0109): no gesture changes it, and a press
   * that would is refused with `refusedWrite`. Selecting, panning and zooming still work.
   */
  readOnly?(): boolean;
  /**
   * A gesture that would change a read-only board was refused: the app says why.
   */
  refusedWrite?(): void;
  /**
   * The comment tool was clicked at a board point (#208): the block or the connector under it, if
   * any. The tool stays in use.
   */
  comment?(point: Point, target: CommentTarget): void;
}
