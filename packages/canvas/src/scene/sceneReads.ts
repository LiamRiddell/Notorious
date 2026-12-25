/**
 * @module
 *
 * The board scene's reads, line editing, locks and tools.
 */
import { lineTokensOf } from "../lineTokens.ts";
import type { SceneLock, ScenePeer } from "../sceneParties.ts";
import {
  type AreaMode,
  type BlockKind,
  type BlockStyle,
  type ConnectorAnchor,
  type ConnectorPath,
  labelsOf,
  previewConnectorStyle,
  type StrokePoint,
} from "@notorious/model/blocks";
import { type SceneBlock } from "../blockSprite/spriteTypes.ts";
import { type DrawnPeer } from "../cardLayer.ts";
import { type SceneConnector } from "../sceneConnector.ts";
import type { LineResult } from "../noteLayout.ts";
import { type Camera, type Point, type Rect, visibleRect } from "../camera.ts";
import {
  LABEL_ZOOM,
  type LabelMove,
  labelUnder,
  placedLabels,
  shareAlong,
} from "../connectorLabels.ts";
import { connectorNearIndexed, endsInside, hitTolerance, pathInside } from "../connectorHits.ts";
import { blocksCrossed } from "../connectorCrossings.ts";
import { markedLines } from "../selectionSummary.ts";
import { concealedBy } from "../hiddenContent.ts";
import { wholeLine } from "../connectorClip.ts";
import type { OverlayConnectors } from "../overlayConnectors.ts";
import { type BendHandle } from "../bendHandles.ts";
import { type OverlayFrame } from "../overlay/overlayTypes.ts";
import {
  type LabelHit,
  type LinePreview,
  lockableTool,
  type PlacePreview,
  type Tool,
  TOUCH_REACH,
} from "../sceneInput.ts";
import { type SceneTheme } from "../sceneTheme.ts";
import { peerSelectionsOf, sameSelections } from "../peerSelections.ts";
import { colorNumber } from "../blocks/styleLook.ts";
import {
  MARK_MARGIN,
  MARKS_UNTESTED,
  MAX_BEND_SELECTION,
  NEW_LABEL,
  NOTHING,
} from "./sceneConstants.ts";
import { BoardSceneGroups } from "./sceneGroups.ts";

/**
 * The board scene's reads of blocks and connectors, line and label editing, locks, peers and tools.
 */
export abstract class BoardSceneReads extends BoardSceneGroups {
  protected abstract bendHandlesOf(id: string): readonly BendHandle[];
  protected abstract outlineTakes(id: string, point: Point): boolean;
  protected abstract routePreviewLine(zoom: number): void;
  protected abstract withContents(ids: readonly string[]): string[];

  /**
   * A block as it is shown now: with the style previewed on it, when there is one, the same
   * object while neither changes. Undefined for a block with no preview.
   */
  protected drawnBlock(id: string): SceneBlock | undefined {
    const block = this.shownBlock(id) ?? this.internalBlocks.get(id) ?? this.departed.get(id);
    const turn = this.turning.get(id);
    if (block === undefined || turn === undefined || block.rotation === turn) return block;
    const kept = this.turnedBlocks.get(id);
    if (kept !== undefined && kept.from === block && kept.shown.rotation === turn) {
      return kept.shown;
    }
    const shown = { ...block, rotation: turn };
    this.turnedBlocks.set(id, { from: block, shown });
    return shown;
  }

  /**
   * A block with the style a gesture or a menu shows on it ahead of the core, or undefined when
   * none is shown.
   */
  protected shownBlock(id: string): SceneBlock | undefined {
    const style = this.styled.get(id);
    const block = this.internalBlocks.get(id);
    if (style === undefined || block === undefined) {
      this.shownStyled.delete(id);
      return undefined;
    }
    const kept = this.shownStyled.get(id);
    if (kept !== undefined && kept.from === block && kept.shown.style === style) return kept.shown;
    const shown = { ...block, style };
    this.shownStyled.set(id, { from: block, shown });
    return shown;
  }

  /**
   * A note's Solve results, line by line, and its Total when its worker worked one out
   * (ADR-0165); a note given no Total has none.
   */
  setResults(id: string, results: readonly LineResult[], total?: string): void {
    this.version++;
    this.results.set(id, results);
    if (total === undefined) this.totals.delete(id);
    else this.totals.set(id, total);
    this.dirty.add(id);
    this.schedule();
    if (this.peek.open === id) this.showPeek(id);
  }

  /**
   * A note's Solve results, line by line, as its card is given them, and its Total when its worker
   * worked one out (ADR-0165): what a picture of the board paints a note's answers from (#1227). A
   * block with none answers no results and no Total.
   */
  solved(id: string): { readonly results: readonly LineResult[]; readonly total?: string } {
    return { results: this.results.get(id) ?? NOTHING, ...this.totalOf(id) };
  }

  /**
   * The blocks that move with `ids`: the blocks themselves and everything their frames hold.
   */
  moving(ids: readonly string[]): string[] {
    return this.withContents(ids);
  }

  block(id: string): SceneBlock | undefined {
    return this.internalBlocks.get(id);
  }

  /**
   * The blocks that can hold others (frames), in the order they arrived. A drop reads these, not
   * every block (#1109).
   */
  frames(): SceneBlock[] {
    const found: SceneBlock[] = [];
    for (const id of this.internalFrames) {
      const block = this.internalBlocks.get(id);
      if (block !== undefined) found.push(block);
    }
    return found;
  }

  /**
   * The ids of everything frame `id` holds, at any depth, read from the map of what each frame
   * holds; a loop is walked once and `id` is never in its own answer (#1109).
   */
  held(id: string): Set<string> {
    return concealedBy([id], (one) => this.children.get(one));
  }

  /**
   * The blocks whose boxes meet `area` (edges included), the ones put away by a hidden frame, a
   * fold or a hidden layer among them, found through the spatial index and the few put-away
   * blocks and not by a walk over every block (#1109). A block cut away entirely by a clipping
   * frame is not found. The blocks are in no set order.
   */
  blocksMeeting(area: Rect): SceneBlock[] {
    const found: SceneBlock[] = [];
    const take = (id: string) => {
      const block = this.internalBlocks.get(id);
      if (block === undefined) return;
      // A box with a negative side is read from its other edge.
      const meets = Math.min(block.x, block.x + block.w) <= area.x + area.w &&
        area.x <= Math.max(block.x, block.x + block.w) &&
        Math.min(block.y, block.y + block.h) <= area.y + area.h &&
        area.y <= Math.max(block.y, block.y + block.h);
      if (meets) found.push(block);
    };
    const near = this.index.query(area);
    for (const id of near) take(id);
    for (const id of this.internalConcealed) if (!near.has(id)) take(id);
    return found;
  }

  blocks(): SceneBlock[] {
    return [...this.internalBlocks.values()];
  }

  /**
   * Where a block is drawn now, in board units: where a gesture shows it ahead of the core while
   * one goes on or waits to be confirmed, else where the board holds it at its drawn size; undefined
   * for no such block. What sits on a block as seen (a comment pin, #208) reads this.
   */
  shownRect(id: string): Rect | undefined {
    return this.drawnRect(id);
  }

  /**
   * One block's size as it is drawn: a card's as the card layer drew it, or undefined for none.
   */
  drawnSize(id: string): { readonly w: number; readonly h: number } | undefined {
    const block = this.internalBlocks.get(id);
    if (block === undefined) return undefined;
    const { w, h } = this.rectOf(block);
    return { w, h };
  }

  /**
   * Every block at the size it is drawn: a card whose height follows its text at the height
   * the card layer drew it, a collapsed card as its header. What the minimap draws from, so it
   * shows each block as the board does. With `concealed`, what hidden frames and folds put away
   * comes too, as an exported picture holds it (#236): hiding is a view aid, never a loss.
   */
  drawnBlocks(options: { readonly concealed?: boolean } = {}): SceneBlock[] {
    // What a frame hides is drawn nowhere, the minimap included (#128).
    const blocks = [...this.internalBlocks.values()];
    const shown = this.internalConcealed.size === 0 || options.concealed === true
      ? blocks
      : blocks.filter((block) => !this.internalConcealed.has(block.id));
    return shown.map((block) => {
      const { w, h } = this.rectOf(block);
      return h === block.h && w === block.w ? block : { ...block, w, h };
    });
  }

  /**
   * Every connector, as the board last sent it.
   */
  connectors(): SceneConnector[] {
    return [...this.routes.connectors.values()];
  }

  /**
   * Connector `id` as the scene holds it, or undefined for none.
   */
  connector(id: string): SceneConnector | undefined {
    return this.routes.connectors.get(id);
  }

  /**
   * The connectors with an end on block `id`, read from the index of ends rather than every
   * connector, so a key that asks while typing stays quick (#166).
   */
  connectorsTouching(id: string): SceneConnector[] {
    return [...this.routes.touching([id])].flatMap((one) => this.routes.connectors.get(one) ?? []);
  }

  get selection(): readonly string[] {
    return this.internalSelection;
  }

  /**
   * The selected connectors (#44).
   */
  get connectorSelection(): readonly string[] {
    return this.internalConnectorSelection;
  }

  /**
   * A line dropped on the empty board (#118): drawn where it fell while the app offers the
   * blocks it can end on, or, with no app to ask, drawn with a free end there (ADR-0089).
   */
  protected dropLine(from: string, fromAnchor: ConnectorAnchor, point: Point, screen: Point): void {
    const dropLine = this.events.dropLine;
    if (dropLine === undefined) {
      this.events.connect(from, point, { fromAnchor, toAnchor: "auto" });
      return;
    }
    this.previewLine = { from, fromAnchor, point, target: null };
    this.version++;
    this.schedule();
    dropLine(from, fromAnchor, point, screen);
  }

  /**
   * Sets the angle Shift holds a line being drawn or an end being moved to: 45 degrees, or 90
   * for a divider, held level or upright (#73). Anything else reads as 45.
   */
  setLineSnap(degrees: number): void {
    this.input.lineSnap = degrees === 90 ? 90 : 45;
  }

  /**
   * Sets the style the connector being drawn is shown in (#515), from the connector style the
   * person has chosen. Anything that is not a style, or a field that is malformed, reads as the
   * default; the line is drawn again at once if one is on its way.
   */
  setPreviewLineStyle(chosen: unknown): void {
    this.internalPreviewStyle = previewConnectorStyle(chosen);
    this.previewCaps = Object.freeze({
      startCap: this.internalPreviewStyle.startCap,
      endCap: this.internalPreviewStyle.endCap,
    });
    if (this.previewLine === null) return;
    this.version++;
    this.schedule();
  }

  /**
   * Highlights the blocks the connector being drawn crosses (#519), from the ids that
   * `blocksCrossed` answers; an empty list clears the highlight. Anything that is not a list of
   * ids clears it too, and at most MAX_CROSSED_BLOCKS are drawn. The same ids again draw nothing
   * more, and a frame with the highlight on allocates nothing.
   */
  setCrossedBlocks(ids: unknown): void {
    if (!this.crossed.set(ids)) return;
    this.version++;
    this.schedule();
  }

  /**
   * Highlights the blocks the connector being dragged goes through (#519): the route it is drawn
   * on is asked of the spatial index, leaving out the block it starts on and the one it would
   * end on. No line, or no route, clears the highlight.
   */
  protected highlightCrossed(line: LinePreview | null): void {
    if (line === null) {
      this.setCrossedBlocks([]);
      return;
    }
    this.routePreviewLine(this.internalCamera.zoom);
    const path = this.previewPath;
    const route = path === null ? [] : [path.start, ...path.via, path.end];
    const ends = [line.from, line.target?.block].filter((id) => typeof id === "string");
    this.setCrossedBlocks(blocksCrossed(route, this.index, ends).ids);
  }

  /**
   * Stops drawing a dropped line (#118), once the app has added what the person chose or kept
   * the free end. Nothing changes when no line is held.
   */
  endDroppedLine(): void {
    if (this.previewLine === null || this.input.busy) return;
    this.previewLine = null;
    this.version++;
    this.schedule();
  }

  /**
   * Shows `ids` as the selected connectors, those on the board. The same ones again draw nothing.
   */
  setConnectorSelection(ids: readonly string[]): void {
    const next = [...new Set(ids)].filter((id) => this.routes.connectors.has(id));
    const current = this.internalConnectorSelection;
    if (next.length === current.length && next.every((id, at) => current[at] === id)) return;
    this.internalConnectorSelection = next;
    this.schedule("overlay");
  }

  /**
   * The connector label drawn at a board point (#67), the one on top where chips overlap; none
   * under LABEL_ZOOM, where none is drawn.
   */
  protected labelAt(point: Point): LabelHit | undefined {
    if (!(this.internalCamera.zoom >= LABEL_ZOOM)) return undefined;
    const hit = labelUnder(
      this.lineLabels.drawn().values(),
      point,
      this.labelWidth,
      lineTokensOf(this.internalTheme),
    );
    // The label of a line locked in place cannot be slid or edited (#1099).
    if (hit === undefined || this.routes.locked.has(hit.connector)) return undefined;
    const connector = this.routes.connectors.get(hit.connector);
    const label = connector === undefined
      ? undefined
      : labelsOf(connector).find((each) => each.id === hit.label);
    return label === undefined
      ? undefined
      : { connector: hit.connector, label: label.id, position: label.position };
  }

  /**
   * The connector line within reach of a board point and the place along it nearest the point
   * (#67), or none over a card or away from every line.
   */
  protected lineAt(
    point: Point,
  ): { readonly connector: string; readonly position: number } | undefined {
    const connector = this.connectorAt(point);
    const path = connector === undefined ? undefined : this.routes.paths.get(connector);
    // A line locked in place takes no new label by double click (#1099).
    if (connector === undefined || path === undefined || this.routes.locked.has(connector)) {
      return undefined;
    }
    return { connector, position: shareAlong(wholeLine(path), point) };
  }

  /**
   * Opens connector `connector`'s label `label` for typing in place (#67), or a new label at
   * `position` when `label` is null: the drawn label becomes its own editor, which moves with the
   * camera and which the next frames leave be. Answers the editor, or null for a connector that
   * is not drawn.
   */
  editLabel(connector: string, label: string | null, position: number): HTMLElement | null {
    const line = this.routes.connectors.get(connector);
    const path = this.routes.paths.get(connector);
    if (line === undefined || path === undefined) return null;
    const known = label === null ? undefined : labelsOf(line).find((each) => each.id === label);
    const id = known?.id ?? label ?? NEW_LABEL;
    const [placed] = placedLabels(connector, path, [
      known ?? { id, text: "", position: Math.min(Math.max(position, 0), 1) },
    ]);
    return placed === undefined ? null : this.lineLabels.edit(placed);
  }

  /**
   * Draws a dragged label at its place (#108), or every label as the board holds it with null.
   */
  protected moveLabel(move: LabelMove | null): void {
    this.labelMove = move;
    this.schedule("board");
  }

  /**
   * Draws a label let go by a drag as the board holds it again (#108): the app calls this when the
   * board refused the place.
   */
  endLabelMove(): void {
    if (this.labelMove !== null) this.moveLabel(null);
  }

  /**
   * Ends the label edit open in place, if any; the label is drawn again as the board holds it.
   */
  endLabelEdit(): void {
    this.lineLabels.endEdit();
    this.schedule("board");
  }

  protected connectorAt(point: Point): string | undefined {
    const hit = this.index.hit(point, (id) => this.outlineTakes(id, point));
    if (hit !== undefined && this.rulesOf(hit)?.layer === 1) return undefined;
    const zoom = this.internalCamera.zoom;
    // A finger reaches a line TOUCH_REACH pixels away (#233).
    const finger = this.internalPointerKind === "touch" ? TOUCH_REACH / zoom : 0;
    const reach = (path: ConnectorPath) => Math.max(hitTolerance(path.width, zoom), finger);
    // Only the paths whose bounds are within the widest reach of the point are asked (#1106).
    return connectorNearIndexed(
      this.routes.paths,
      this.lineGrid,
      point,
      reach,
      Math.max(hitTolerance(this.widestLine, zoom), finger),
    );
  }

  /**
   * The connectors a marquee over `area` takes: those whose whole path lies inside (#44), or,
   * precise, whose two ends do (#162).
   */
  protected override connectorsIn(area: Rect, mode: AreaMode = "touch"): string[] {
    const takes = mode === "precise" ? endsInside : pathInside;
    const found: string[] = [];
    for (const [id, path] of this.routes.paths) if (takes(path, area)) found.push(id);
    return found;
  }

  /**
   * The selected connectors and the one under the pointer, as the overlay marks them.
   */
  protected connectorMarks(): OverlayConnectors | null {
    const hovered = this.decorations.hoverConnector;
    if (this.internalConnectorSelection.length === 0 && hovered === null) return null;
    // Only the selected lines on screen are marked, so select all on a board of thousands of
    // connectors draws the few on screen (#1105); the view is grown for an end handle at its edge.
    const marked = this.connectorsOnScreen();
    const selected = marked.flatMap((id) => this.routes.paths.get(id) ?? []);
    const bends = this.internalConnectorSelection.length > MAX_BEND_SELECTION
      ? []
      : this.internalConnectorSelection.flatMap((id) => this.bendHandlesOf(id));
    const path = hovered === null || this.internalConnectorSelection.includes(hovered)
      ? null
      : this.routes.paths.get(hovered) ?? null;
    const locked = this.routes.locked.size === 0
      ? []
      : marked.filter((id) => this.routes.locked.has(id)).flatMap((id) =>
        this.routes.paths.get(id) ?? []
      );
    return { selected, hovered: path, bends, ...(locked.length === 0 ? {} : { locked }) };
  }

  /**
   * The selected connectors whose paths are on screen, grown by the reach of an end handle, in
   * selection order. A selection no larger than a screenful of lines is not tested.
   */
  protected connectorsOnScreen(): readonly string[] {
    return markedLines(this.internalConnectorSelection, () => {
      const { width, height } = this.app.screen;
      const margin = MARK_MARGIN / Math.max(this.internalCamera.zoom, 1e-6);
      const view = visibleRect(this.internalCamera, width, height);
      return this.lineGrid.query({
        x: view.x - margin,
        y: view.y - margin,
        w: view.w + 2 * margin,
        h: view.h + 2 * margin,
      });
    }, MARKS_UNTESTED);
  }

  /**
   * Shows `ids` as the selection. The same selection again changes and draws nothing.
   */
  override setSelection(ids: readonly string[]): void {
    // A block selected as it is being added may not have arrived yet; it is outlined once it has.
    const next = [...new Set(ids)];
    const current = this.internalSelection;
    if (next.length === current.length && next.every((id, at) => current[at] === id)) return;
    this.version++;
    this.internalSelection = next;
    this.selected = new Set(next);
    // Selecting a card is looking at it: its activity dot goes (ADR-0166).
    this.unseen.looked(next);
    this.schedule();
  }

  /**
   * What the overlay drew last: the selection's outlines, box and handles, the hover and the
   * rest, or null before the first frame. For tests and the story harness.
   */
  get overlayFrame(): OverlayFrame | null {
    return this.internalOverlayFrame;
  }

  /**
   * The blocks owed a draw; the cull stays closed only while there are none. For tests and the
   * story harness.
   */
  get dirtyBlocks(): ReadonlySet<string> {
    return this.dirty;
  }

  /**
   * How many frames have drawn the board, not only the overlay: a hover draws none.
   */
  get boardFrames(): number {
    return this.internalBoardFrames;
  }

  /**
   * How many times the overlay's frame was built (#1312): a frame asked for only by others'
   * moving cursors builds none.
   */
  get overlayFrames(): number {
    return this.internalOverlayFrames;
  }

  /**
   * How many times the overlay's canvas was cleared and painted again (#1312).
   */
  get overlayPaints(): number {
    return this.overlay.paints;
  }

  /**
   * How many frames drew others' cursors (#1312), whether by the scene or over the cards.
   */
  get peerFrames(): number {
    return this.internalPeerFrames;
  }

  /**
   * The tiles standing in for the blocks that wait to load (#160, ADR-0265): how many blocks they
   * stand for and how many chunks of them are drawn, for tests and the story harness.
   */
  get waitingTiles(): { readonly blocks: number; readonly chunks: number } {
    return { blocks: this.waiting.size, chunks: this.waiting.drawn };
  }

  /**
   * The most Pixi Text objects (lines of text and their results) any frame built, which is
   * never more than LINE_TEXTS_PER_FRAME, however long a note is (#469).
   */
  get mostLineTexts(): number {
    return this.internalMostLineTexts;
  }

  /**
   * Whether the last frame left text still to be built on a later frame: lines a note owes in
   * view, or a block whose text waits for the frame's slice. False once everything in view is
   * drawn, which is when a picture of the board shows all its text.
   */
  get textPending(): boolean {
    return this.textOwed;
  }

  /**
   * The size of block `id`'s text on screen, in pixels, at the camera now: what the scene reads to
   * draw it as glyphs (from BAR_TEXT_SIZE) or as bars. Undefined for a block the scene has drawn
   * no sprite for, or whose text has no size.
   */
  textSizeOnScreen(id: string): number | undefined {
    const sprite = this.sprites.get(id);
    const block = this.internalBlocks.get(id);
    if (sprite === undefined || block === undefined) return undefined;
    const size = sprite.bodySize(block, this.internalTheme) * this.internalCamera.zoom;
    return Number.isFinite(size) && size > 0 ? size : undefined;
  }

  /**
   * The id of the board layer block `id` is on (ADR-0134): its outermost holder's, and Default
   * for a layer the board does not have or a block not on the board.
   */
  layerOf(id: string): string {
    return this.boardLayers.layerOf(id, this.blockOf);
  }

  /**
   * Whether a block is locked in place (#136, ADR-0071), or on a layer locked for everyone
   * (ADR-0134), which refuses every change a locked block does.
   */
  override locked(id: string): boolean {
    return this.marks.locked.has(id) || this.boardLayers.locks(id, this.blockOf);
  }

  /**
   * How many blocks are locked in place: the board's menu offers Unlock all while any is.
   */
  get lockedCount(): number {
    return this.marks.locked.size + this.routes.locked.size;
  }

  /**
   * Whether a connector is locked in place (#1099, ADR-0300): it offers no end or bend handles
   * and takes no label, and the core refuses every change to it.
   */
  connectorLocked(id: string): boolean {
    return this.routes.locked.has(id);
  }

  /**
   * Who locked a connector, or undefined when it is not locked or the board did not say.
   */
  connectorLockedBy(
    id: string,
  ): { readonly kind: "person" | "agent"; readonly name: string } | undefined {
    return this.routes.locked.has(id) ? this.routes.connectors.get(id)?.lockedBy : undefined;
  }

  /**
   * The name of who else holds a lock on a block, or undefined when nobody else does.
   */
  lockedBy(id: string): string | undefined {
    return this.lockHolder(id)?.name;
  }

  /**
   * Who else holds a lock on a block and whether they are a person or an agent, or undefined when
   * nobody else does (#143). The kind is undefined when the board did not say.
   */
  lockHolder(
    id: string,
  ): { readonly name: string; readonly kind?: "person" | "agent" } | undefined {
    return this.headerMarks.holderOf(id);
  }

  /**
   * Who holds which locks; `session` is the person's own, whose locks are not outlined.
   */
  setLocks(locks: readonly SceneLock[], session: string): void {
    if (this.headerMarks.changed(locks, session)) this.version++;
    this.locks = locks;
    this.session = session;
    this.schedule();
  }

  /**
   * Who else is on the board and where they point; `session` is the person's own. Only the
   * cursors are drawn again, gliding from where they were (#621).
   */
  setPeers(peers: readonly ScenePeer[], session: string): void {
    // Whose locks are the person's own is read by the overlay, as are others' selections (#84):
    // only a change to either draws it again, and cursors that only moved never do (#1312).
    if (session !== this.session) this.schedule("overlay");
    this.session = session;
    this.peerCursors.receive(peers, session, this.internalCamera.zoom, performance.now());
    const selections = peerSelectionsOf(peers, session);
    if (!sameSelections(this.peerSelections, selections)) {
      this.peerSelections = selections;
      this.peerSelectionCache = null;
      this.schedule("overlay");
    }
    this.schedule("peers");
  }

  /**
   * Everyone else's cursors as the last frame drew them, where and in which color (#147).
   */
  get drawnPeers(): readonly DrawnPeer[] {
    return this.peerCursors.drawn;
  }

  /**
   * What a click with the add tool of `kind` places, its color in this theme's value (#150).
   */
  protected placePreview(kind: BlockKind): PlacePreview | null {
    const request = this.events.placeSize?.(kind) ?? null;
    if (request === null) return null;
    const { fill, ...size } = request;
    const color = fill === undefined ? undefined : colorNumber(fill, this.internalTheme);
    return typeof color === "number" ? { ...size, fill: color } : size;
  }

  setTheme(theme: SceneTheme): void {
    this.internalTheme = theme;
    this.lineLabels.setTheme(theme);
    // Previews are painted in the theme's colors, so each is painted again when next seen.
    this.pictures.setTheme(theme);
    this.waiting.setTheme(theme);
    this.peerCursors.restyle();
    for (const id of this.sprites.keys()) this.dirty.add(id);
    this.linesDirty = true;
    this.version++;
    this.schedule();
  }

  get tool(): Tool {
    return this.internalTool;
  }

  /**
   * Whether the tool in use is locked (#175): a one-time tool that stays after each placement.
   */
  get toolLocked(): boolean {
    return this.internalToolLocked;
  }

  /**
   * Picks a tool, locked when `locked` is true and the tool is one-time; picking any tool without
   * it ends a lock, as V, Escape or another tool key do (#175).
   */
  setTool(tool: Tool, locked = false): void {
    this.internalTool = tool;
    this.internalToolLocked = locked && lockableTool(tool);
    this.input.refresh();
    this.events.tool(tool, this.internalToolLocked);
  }

  /**
   * The style the pen's next line takes (#167): its ink, width and tool, as the choice in use
   * gives them. The line under the pen is drawn in it, and the drawing the app makes takes it.
   */
  setInkStyle(style: BlockStyle): void {
    this.inkStyle = style;
  }

  /**
   * Draws the line the pen is drawing, or holds it when the pen lifts until the board says what it
   * became (#1827).
   */
  protected previewInk(points: readonly StrokePoint[] | null): void {
    const look = { style: this.inkStyle, theme: this.internalTheme };
    this.inkFade.preview(this.layers.ink, points, look, performance.now());
    this.schedule();
  }

  /**
   * Says what the line the pen lifted became (#1827): a recognized one fades out as its shape
   * enters, at once under reduced motion; any other goes as its drawing arrives.
   */
  settleInk(recognized: boolean): void {
    this.inkFade.settle(recognized, performance.now(), this.canvasMotion, this.layers.ink);
    this.schedule();
  }

  /**
   * The opacity of the line the pen lifted while it is held or fading, or null when none is.
   */
  get inkAlpha(): number | null {
    return this.inkFade.active ? this.layers.ink.alpha : null;
  }

  get camera(): Camera {
    return this.internalCamera;
  }
}
