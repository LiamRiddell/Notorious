/**
 * @module
 *
 * The board scene's bend handles, overlay and badges.
 */
import { containsPoint } from "@notorious/common";
import { draftPainter } from "../draftPreview.ts";
import { connectorEntry, type LinkedOnScreen } from "../sceneHelpers.ts";
import {
  type ConnectorPath,
  type OutlinedBlock,
  type ResolvedConnectorStyle,
  turnedBounds,
  turns,
  unturnPoint,
} from "@notorious/model/blocks";
import { type MeasureLine, measureLines } from "@notorious/model/blocks";
import type { OutlineRing } from "../blocks/drawing.ts";
import { type HandleRule, handlesFor, offeredHandle } from "../blocks/rules.ts";
import { rotateHandlePoint } from "../rotateHandle.ts";
import { paddedBox } from "../selectionLine.ts";
import { selectionPart } from "../selectionFrame.ts";
import { cardBelow, type DrawnLine } from "../cardLayer.ts";
import { MAX_BURIED_LINES } from "../sceneConnector.ts";
import { lineMarks } from "../lineMarks.ts";
import { type Point, type Rect, screenToBoard, visibleRect } from "../camera.ts";
import { pressedToggle } from "../collapseToggle.ts";
import { type FoldBadge, foldBadgeAt } from "../foldBadges.ts";
import { selectedChips, type StatusChip } from "../statusChips.ts";
import { lockedExtraBadges } from "../lockedGroupBadges.ts";
import { takeOnScreen } from "../onScreenMarks.ts";
import {
  MAX_REACTION_ROWS,
  REACTION_MIN_WIDTH,
  type ReactionPill,
  reactionPillAt,
  type ReactionRow,
} from "../reactionPills.ts";
import type { Reactor } from "@notorious/model/blocks";
import { pressesPlayGlyph } from "../playGlyph.ts";
import { type BendHandle, bendHandleAt, bendHandles, STRETCH_MIN_PIXELS } from "../bendHandles.ts";
import { elbowHandles, elbowRoute } from "../segmentHandles.ts";
import { bendReach, type BendTarget } from "../bendInput.ts";
import { cssLineColor, lineGroups, type StyledPath } from "../lineLooks.ts";
import { type OverlayFrame, type OverlayHover } from "../overlay/overlayTypes.ts";
import { hoverShape } from "../overlay/overlayShapes.ts";
import { linkBadgeRect, LOCK_BADGE_MIN_WIDTH, MAX_LOCK_BADGES } from "../overlayBadges.ts";
import { type FadedFrame, fadedOverlay } from "../overlayFades.ts";
import { fileDropOutline } from "../fileDrop.ts";
import { outsetOf, overlayStyleOf } from "../overlayStyle.ts";
import { type ConnectorHandle } from "../sceneInput.ts";
import { decorationMarks, type Decorations } from "../inputDecorations.ts";
import { peerColor, type SceneTheme } from "../sceneTheme.ts";
import {
  boundsOf,
  type Handle,
  HANDLE_REACH,
  handleAt,
  type HandlePoint,
  handlePoints,
  shownHandles,
} from "../selectionGeometry.ts";
import {
  END_HANDLE_REACH,
  MAX_BEND_SELECTION,
  MIN_TURNED_SIDE,
  NOTHING,
} from "./sceneConstants.ts";
import { BoardSceneConnectors } from "./sceneConnectors.ts";

/**
 * The board scene's bend handles, overlay, handles, badges and peers.
 */
export abstract class BoardSceneOverlay extends BoardSceneConnectors {
  protected abstract agentBreath(): number;
  protected abstract groupTurn(
    asDrawn?: boolean,
  ): { readonly ids: readonly string[]; readonly box: Rect } | undefined;

  /**
   * The bend handles of the selected connectors, to draw and to grab (#102): a handle on each
   * waypoint and at the middle of each stretch of line long enough to hold one. Only while a few
   * connectors are selected, so a large selection draws no crowd of handles.
   */
  protected override bendHandlesOf(id: string): readonly BendHandle[] {
    const path = this.routes.paths.get(id);
    // A line locked in place offers no handles (#1099).
    if (path === undefined || this.routes.locked.has(id)) return [];
    const minimum = STRETCH_MIN_PIXELS / this.internalCamera.zoom;
    const connector = this.routes.connectors.get(id);
    const waypoints = this.routes.waypointsOf(id);
    // An elbowed line moves its pieces; the other shapes add waypoints (ADR-0198 addendum).
    return connector !== undefined && this.lineStyleOf(connector).shape === "elbowed"
      ? elbowHandles(path, waypoints, minimum)
      : bendHandles(path, waypoints, minimum);
  }

  /**
   * The bend handle of a selected connector at a board point, within its reach (#102).
   */
  protected bendTargetAt(point: Point): BendTarget | undefined {
    if (this.internalConnectorSelection.length > MAX_BEND_SELECTION) return undefined;
    const reach = bendReach(this.internalCamera.zoom, this.pressReach(1));
    for (const id of this.internalConnectorSelection) {
      const path = this.routes.paths.get(id);
      const handle = bendHandleAt(this.bendHandlesOf(id), point, reach);
      if (path === undefined || handle === undefined) continue;
      return {
        connector: id,
        handle,
        waypoints: this.routes.waypointsOf(id),
        start: path.start,
        end: path.end,
        ...(handle.kind === "segment" ? { route: elbowRoute(path) } : {}),
      };
    }
    return undefined;
  }

  /**
   * The end handle of a selected connector within 6 screen pixels of a board point (#48).
   */
  protected endHandleAt(point: Point): ConnectorHandle | undefined {
    const reach = this.pressReach(END_HANDLE_REACH) / this.internalCamera.zoom;
    let found: ConnectorHandle | undefined;
    let nearest = reach;
    for (const connector of this.internalConnectorSelection) {
      const path = this.routes.paths.get(connector);
      // A line locked in place has no end to drag (#1099).
      if (path === undefined || this.routes.locked.has(connector)) continue;
      for (const [end, at] of [["from", path.start], ["to", path.end]] as const) {
        const distance = Math.hypot(at.x - point.x, at.y - point.y);
        if (distance <= nearest) {
          nearest = distance;
          found = { connector, end };
        }
      }
    }
    return found;
  }

  /**
   * A block as its outline is drawn now: its kind and style where the drag or the card layer
   * has it, for a connector to end on.
   */
  protected override outlined(id: string): OutlinedBlock | undefined {
    const block = this.shownBlock(id) ?? this.internalBlocks.get(id);
    const rect = this.drawnRect(id);
    const degrees = this.rotationOf(id);
    // A turned block's ends sit on its turned outline (ADR-0104).
    const turned = degrees === undefined ? {} : { rotation: degrees };
    return block === undefined || rect === undefined
      ? undefined
      : { kind: block.kind, ...rect, style: block.style, ...turned };
  }

  /**
   * Draws the connectors on screen on the canvas over the kit's cards, or clears it (`empty`).
   * A connector a card above covers is handed to the card layer instead, to draw between its
   * cards (ADR-0125), at most MAX_BURIED_LINES of them; a card layer that draws no lines leaves
   * them all here.
   */
  protected override drawOverCards(empty = false): void {
    const { width: screenWidth, height } = this.app.screen;
    const view = visibleRect(this.internalCamera, screenWidth, height);
    const layer = this.cards;
    const between = !empty && layer?.lines !== undefined ? this.handedList : null;
    const lines: DrawnLine[] = [];
    const handed = new Map<string, DrawnLine>();
    const paths: StyledPath[] = [];
    // Each connector on screen goes on the canvas, or, buried, to the layer above its card: the
    // grid answers those whose paths meet the view (#42), a line crossing it with both ends off
    // screen included, in one order whatever part of the board is on screen.
    for (const id of empty ? [] : this.lineGrid.inOrder(view)) {
      const path = this.routes.paths.get(id);
      if (path === undefined) continue;
      const style = this.lineStyleById(id);
      const connector = this.routes.connectors.get(id);
      const buried = between !== null && connector !== undefined &&
        lines.length < MAX_BURIED_LINES && this.burial.buried(id, this.burialSource);
      if (!buried) {
        paths.push({ path, style });
        continue;
      }
      const stack = this.index.stackBetween(
        connectorEntry(connector),
        this.connectorLevel(connector),
      );
      const line = this.drawnLine(id, path, style, cardBelow(between.ids, between.stacks, stack));
      handed.set(id, line);
      lines.push(line);
    }
    // The connector tool's line is drawn over everything while it is drawn.
    if (!empty && this.previewPath !== null) {
      paths.push({ path: this.previewPath, style: this.internalPreviewStyle });
    }
    this.handedLines = handed;
    layer?.lines?.(lines);
    this.connectorLayer.draw(
      {
        camera: this.internalCamera,
        groups: lineGroups(paths, this.internalTheme),
        board: cssLineColor(this.internalTheme.canvas),
      },
      { width: screenWidth, height, resolution: this.app.renderer.resolution },
    );
  }

  /**
   * A buried connector as the card layer draws it, above card `above`: the one handed last frame
   * while its path, style, place and theme are the same, so the layer draws nothing again.
   */
  protected drawnLine(
    id: string,
    path: ConnectorPath,
    style: ResolvedConnectorStyle,
    above: string | null,
  ): DrawnLine {
    const theme = this.internalTheme;
    const last = this.handedLines.get(id);
    const from = last === undefined ? undefined : this.linesDrawnFrom.get(last);
    const same = from !== undefined && from.path === path && from.style === style &&
      from.theme === theme;
    if (last !== undefined && same && last.above === above) return last;
    const board = cssLineColor(theme.canvas);
    const group = lineGroups([{ path, style }], theme)[0];
    const marks = last !== undefined && same
      ? last.marks
      : lineMarks(group ?? { paths: [path], width: path.width, color: board, opacity: 1 }, board);
    const line: DrawnLine = { id, above, marks };
    this.linesDrawnFrom.set(line, { path, style, theme });
    return line;
  }

  /**
   * The style each connector is drawn in now, by id, its preview over its own (ADR-0100): what an
   * image of the selection paints its lines in.
   */
  connectorStyle(id: string): ResolvedConnectorStyle {
    return this.lineStyleById(id);
  }

  /**
   * Where each connector runs as last drawn, in board units, by id: what a story reads to check
   * the ends sit on their blocks' edges (#41).
   */
  get connectorPaths(): ReadonlyMap<string, ConnectorPath> {
    return this.routes.paths;
  }

  /**
   * Where each connector runs before a clipping frame cuts it (#1102), by id: what a picture of
   * a selection is painted from, which cuts the lines to the frames it holds itself.
   */
  get imagePaths(): { get(id: string): ConnectorPath | undefined } {
    return { get: (id) => this.routes.wholePath(id) };
  }

  /**
   * The colors and fonts the scene draws with now, which an image of the selection is painted in
   * (#197).
   */
  get theme(): SceneTheme {
    return this.internalTheme;
  }

  /**
   * The overlay frame's reaction fields: the pills' rows, who the viewer is and the pill the
   * pointer rests on.
   */
  protected reactionFrame(): Pick<OverlayFrame, "reactionRows" | "reactionSelf" | "reactionHover"> {
    return {
      reactionRows: this.internalReactionRows(),
      reactionSelf: this.self,
      reactionHover: this.reactionHover,
    };
  }

  /**
   * What Alt measures now (#164): the distances from the selection's box to the block or frame
   * under the pointer, as drawn; none while an edit is open.
   */
  protected internalMeasures(): MeasureLine[] {
    const to = this.decorations.measure ?? null;
    const from = this.selectionBounds;
    if (to === null || from === null || from === undefined || this.internalEditing !== null) {
      return [];
    }
    const target = this.drawnRect(to);
    return target === undefined ? [] : measureLines(from, target);
  }

  /**
   * Draws the overlay over everything: the selection with its handles, the gesture's
   * decorations, and the locks others hold. While blocks are moved the selection is not drawn,
   * while they are resized only the box's line is, and while a marquee grows only the blocks it
   * takes are outlined, as the reference whiteboard does (#99).
   */
  protected override drawOverlay(): void {
    this.internalOverlayFrames++;
    const decorations = this.decorations;
    const { width, height } = this.app.screen;
    // The selection's lines, box and handles depend on the gesture; the rest is drawn as given.
    const facts = this.selectionFacts();
    this.selectionBounds = this.withSelectedLines(facts.bounds);
    const view = visibleRect(this.internalCamera, width, height);
    const frame: OverlayFrame = {
      camera: this.internalCamera,
      ...this.stepOverlayFades(),
      ...this.turnedSelection(),
      ...selectionPart(facts, {
        gesture: decorations.gesture,
        handlesAllowed: this.internalTool === "select" && this.internalEditing === null &&
          facts.anyFree,
        view,
        handlesOf: (bounds) => this.handlePointsOf(this.handleBox(bounds)),
      }),
      hover: this.overlayHover(this.overlayFades.hovered),
      entered: this.enteredRect(),
      measures: this.internalMeasures(),
      marquee: decorations.marquee,
      guides: decorations.guides,
      ...decorationMarks(decorations),
      dropTarget: this.drawnRect(decorations.dropTarget ?? this.fileDrop?.frame ?? "") ?? null,
      crossed: this.crossed.boxes((id) => this.index.rect(id)),
      ...this.internalChat.frame(),
      locks: this.overlayLocks(),
      breath: this.agentBreath(),
      peerSelections: this.overlayPeerSelections(view),
      chipFocus: this.agentChips.focusedRect(),
      badges: this.lockBadges(),
      linkBadges: this.internalLinkBadges(),
      foldBadges: this.internalFoldBadges(),
      statusChips: this.internalStatusChips(),
      ...this.reactionFrame(),
      snapPoints: decorations.snapPoints,
      dots: this.dots(),
      mapPluses: this.dots(true),
      connectors: this.connectorMarks(),
      ...(this.copyPreview === null ? {} : { copies: this.copyPreview }),
      ...this.draftMarks(decorations),
      label: decorations.label,
      size: decorations.size ?? null,
      flashes: this.internalFlash.frame(),
      found: this.foundRings(),
    };
    this.internalOverlayFrame = frame;
    this.overlay.draw(frame, overlayStyleOf(this.internalTheme), {
      width,
      height,
      resolution: this.app.renderer.resolution,
    });
    // A fade under way draws the overlay again next frame, and only the overlay.
    if (this.fadesMoving) this.schedule("overlay");
  }

  /**
   * The marks of the draft being drawn: its outline, its fill and how it is painted.
   */
  protected draftMarks(
    decorations: Decorations,
  ): Pick<OverlayFrame, "draft" | "draftFill" | "paintDraft"> {
    return {
      draft: decorations.draft ?? fileDropOutline(this.fileDrop, this.internalCamera.zoom),
      ...(decorations.draftFill === undefined ? {} : { draftFill: decorations.draftFill }),
      paintDraft: draftPainter(
        decorations.draftKind,
        decorations.draft,
        this.events,
        this.internalTheme,
      ),
    };
  }

  /**
   * Steps the overlay's fades with what it shows now (`fadedOverlay`, #1724).
   */
  protected stepOverlayFades(): FadedFrame & Pick<OverlayFrame, "ghost" | "grownDot"> {
    const ghost = this.ghost();
    const hovered = this.decorations.hover;
    const outlined = hovered !== null && !this.selected.has(hovered) &&
      hovered !== this.internalEditing && this.internalTool === "select";
    const faded = fadedOverlay(
      this.overlayFades,
      {
        decorations: this.decorations,
        hover: outlined ? hovered : null,
        selection: this.internalSelection,
        ghost: ghost !== null,
        find: this.found !== null && this.found.ids.size > 0,
      },
      performance.now(),
      this.canvasMotion,
    );
    this.fadesMoving = faded.moving;
    const alpha = this.overlayFades.ghostAlpha;
    const grownDot = this.grownDot();
    return { ...faded.frame, ghost: ghost === null ? null : { ...ghost, alpha }, grownDot };
  }

  /**
   * The box around the selected blocks `bounds` and the selected lines: the toolbar sits over
   * selected lines too (#62), a line's bounds centered on its middle.
   */
  protected withSelectedLines(bounds: Rect | undefined): Rect | undefined {
    const lines = this.internalConnectorSelection.flatMap((id) =>
      this.routes.paths.get(id)?.bounds ?? []
    );
    if (lines.length === 0) return bounds;
    return boundsOf(bounds === undefined ? lines : [bounds, ...lines]);
  }

  /**
   * The box of the group the selection has entered, which the overlay outlines dashed (#189), as
   * its members are drawn; null when the selection has entered none.
   */
  protected enteredRect(): Rect | null {
    const entered = this.enteredGroup();
    return entered === null ? null : this.groupRect(entered) ?? null;
  }

  /**
   * One selected block's box as the selection draws it: a block turned alone by its own box, drawn
   * turned (`selectionTurn`); a turned block among others by the upright box around it.
   */
  protected selectedRect(id: string): Rect | undefined {
    const rect = this.groupRect(id) ?? this.drawnRect(id);
    if (rect === undefined || this.internalSelection.length === 1) return rect;
    return turnedBounds(rect, this.rotationOf(id));
  }

  /**
   * How far the selection's outline and handles are turned (#97): the angle of a block selected
   * alone, or null when it is not turned or several are selected.
   */
  protected selectionTurn(): number | null {
    const [only] = this.internalSelection;
    if (this.internalSelection.length !== 1 || only === undefined) return null;
    const degrees = this.rotationOf(only);
    return turns(degrees) ? degrees : null;
  }

  /**
   * What the overlay draws turned for the selection (#97): the angle its outline, box and handles
   * turn by about the box's middle, and where the rotate handle of a block that turns, selected
   * alone, sits; nothing when neither applies.
   */
  protected turnedSelection(): Pick<OverlayFrame, "turn" | "rotateHandle"> {
    if (this.internalSelection.length > 1 || this.groupTurn() !== undefined) {
      // A box of several blocks shows the handle off its own bottom left corner, unturned (#103).
      const group = this.decorations.gesture === null ? this.groupTurn() : undefined;
      return group === undefined ? {} : {
        rotateHandle: rotateHandlePoint(this.handleBox(group.box), 0, this.internalCamera.zoom),
      };
    }
    const [only] = this.internalSelection;
    const rect = only === undefined ? undefined : this.drawnRect(only);
    if (only === undefined || rect === undefined || this.internalSelection.length !== 1) return {};
    const turn = this.selectionTurn();
    const gesture = this.decorations.gesture;
    const offered = gesture === null && this.rotateOffered(only, rect);
    return {
      ...(turn === null ? {} : { turn }),
      ...(offered
        ? {
          rotateHandle: rotateHandlePoint(
            this.handleBox(rect),
            turn ?? 0,
            this.internalCamera.zoom,
          ),
        }
        : {}),
    };
  }

  /**
   * Whether block `id`, selected alone and drawn at `rect`, shows the rotate handle (#97): it
   * turns, the select tool is in use, nothing is edited, it is not locked in place and it is large
   * enough on screen.
   */
  protected rotateOffered(id: string, rect: Rect): boolean {
    return this.internalTool === "select" && this.internalEditing === null && !this.locked(id) &&
      !this.internalReadOnly &&
      this.rulesOf(id)?.rotatable === true && rect.w * this.internalCamera.zoom >= MIN_TURNED_SIDE;
  }

  /**
   * The true edge of block `id` for the lines round it (#1825), or undefined when its edge is its
   * box. A turned block's ring is only offered where the overlay turns the line itself
   * (`turnedOk`).
   */
  protected override ringOf(id: string, turnedOk: boolean): OutlineRing | undefined {
    const block = this.shownBlock(id) ?? this.internalBlocks.get(id);
    const rect = this.drawnRect(id);
    if (block === undefined || rect === undefined) return undefined;
    if (!turnedOk && turns(this.rotationOf(id))) return undefined;
    return this.rings.read(id, block, rect, this.moduleOf(block.kind).drawing) ?? undefined;
  }

  /**
   * Where a block someone else selected is drawn, upright around it if turned, a group by the box
   * of its members; undefined for a block not on the board or not shown.
   */
  protected peerSelectedRect(id: string): Rect | undefined {
    if (!this.internalBlocks.has(id) || this.internalConcealed.has(id)) return undefined;
    const rect = this.groupRect(id) ?? this.drawnRect(id);
    return rect === undefined ? undefined : turnedBounds(rect, this.rotationOf(id));
  }

  /**
   * The true edge a collaborator's outline follows round block `id` (#1825, ADR-0689): none for a
   * group, which is outlined by its members' box, and none for a turned block, which is outlined
   * upright around it.
   */
  protected peerSelectedEdge(id: string): OutlineRing | undefined {
    return this.groupRect(id) === undefined ? this.ringOf(id, false) : undefined;
  }

  /**
   * The block under the pointer as the overlay outlines it (`hoverShape`).
   */
  protected overlayHover(id: string | null): OverlayHover | null {
    if (id === null) return null;
    const holder = this.locks.find((lock) => lock.block === id)?.holder;
    const held = holder !== undefined && holder.session !== this.session;
    const shape = hoverShape({
      rect: this.groupRect(id) ?? this.drawnRect(id),
      selected: this.selected.has(id),
      edited: id === this.internalEditing,
      selectTool: this.internalTool === "select",
      rules: this.rulesOf(id),
      holderColor: held ? peerColor(this.internalTheme, holder.session) : null,
      selection: this.internalTheme.selection,
    });
    // A turned block's outline turns with it (#97), and it fades in and out (#1724).
    const degrees = this.rotationOf(id);
    if (shape === null) return null;
    const radius = this.rulesOf(id)?.selectionRadius ?? 0; // Its corners (ADR-0418).
    const ring = this.ringOf(id, true); // Its true edge when it has one (#1825).
    const faded = { ...shape, alpha: this.overlayFades.hoverAlpha, radius, ring };
    return turns(degrees) ? { ...faded, turn: degrees } : faded;
  }

  /**
   * Turns the names of the selected frames, the one hovered and the one whose empty inside the
   * pointer is over the selection blue. Worked out again only when the selection, the hover or
   * the board changed.
   */
  protected override highlightNames(): void {
    const decorations = this.decorations;
    const last = this.highlightedFor;
    if (
      last !== null && last.selection === this.internalSelection &&
      last.decorations === decorations &&
      last.version === this.version
    ) return;
    this.highlightedFor = { selection: this.internalSelection, decorations, version: this.version };
    const ids = new Set<string>();
    for (const id of this.internalSelection) if (this.labeled.has(id)) ids.add(id);
    const hovered = new Set<string>();
    for (const id of [decorations.hover, decorations.inside]) {
      if (id === null || !this.labeled.has(id)) continue;
      if (!ids.has(id)) hovered.add(id);
      ids.add(id);
    }
    const before = this.names.highlighted();
    this.names.highlight(ids, hovered);
    // A header drawn only while highlighted, or one that lost a collision, may come or go.
    const again = this.showing.again(before, ids);
    if (again !== null) this.showNames(again);
  }

  /**
   * How the selection resizes: one block by its kind's rule (a note or a sticky sets only its
   * width, since its height follows its text; a frame any size), a block not yet arrived by all
   * eight handles, and several blocks from their corners only, in proportion (ADR-0023).
   */
  protected handleRule(): HandleRule {
    // A read-only board offers no handles (#237).
    if (this.internalReadOnly) return "none";
    const [only] = this.internalSelection;
    if (this.internalSelection.length > 1) return "keep-ratio";
    if (only === undefined) return "free";
    const rule = this.rulesOf(only)?.resize ?? "free";
    // A folded note is only its header: its sides set its width, as before (ADR-0087).
    if (rule === "grows-with-content" && this.internalBlocks.get(only)?.collapsed === true) {
      return "width-reflow";
    }
    return rule;
  }

  /**
   * The handles the selection shows: those its rule offers that its size on screen leaves room
   * for (`shownHandles`).
   */
  protected handlesShown(bounds: Rect): ReadonlySet<Handle> {
    const [only] = this.internalSelection.length === 1 ? this.internalSelection : [];
    const corners = only !== undefined && this.rulesOf(only)?.cornersOnly === true;
    const offered = handlesFor(this.handleRule(), corners);
    const room = shownHandles(bounds, this.internalCamera.zoom);
    return new Set([...offered].filter((handle) => room.has(handle)));
  }

  /**
   * The box the handles sit on: pushed out by `selection-offset-outset` when a line is (ADR-0418).
   */
  protected handleBox(bounds: Rect, asDrawn = false): Rect {
    const pad = this.selectionFacts(asDrawn).outset ? outsetOf(this.internalTheme) : 0;
    return pad === 0 ? bounds : paddedBox(bounds, pad, this.internalCamera.zoom);
  }

  /**
   * Where the handles the selection shows sit on the board.
   */
  protected handlePointsOf(bounds: Rect): HandlePoint[] {
    const shown = this.handlesShown(bounds);
    return handlePoints(bounds).filter((point) => shown.has(point.handle));
  }

  /**
   * The handle of the selection at a board point, mapped onto the handles it offers, and only
   * one that is drawn, so nothing resizes from a handle the person cannot see.
   */
  protected handleAt(point: Point, asDrawn = false): Handle | undefined {
    if (this.internalTool !== "select" || this.internalEditing !== null) return undefined;
    const drawn = this.selectionFacts(asDrawn).bounds;
    if (drawn === undefined) return undefined;
    // The handles sit on the selection's line, outside the blocks for an outset kind (ADR-0418).
    const bounds = this.handleBox(drawn, asDrawn);
    // One turned block's handles turn with it: the point is turned back into its frame (#97).
    const turn = this.selectionTurn();
    const local = turn === null ? point : unturnPoint(point, bounds, turn);
    // A width only block takes a corner as the side it is on.
    const reach = this.pressReach(HANDLE_REACH);
    const handle = offeredHandle(
      this.handleRule(),
      handleAt(bounds, local, this.internalCamera.zoom, { reach }),
    );
    return handle !== undefined && this.handlesShown(bounds).has(handle) ? handle : undefined;
  }

  /**
   * The blocks on screen locked in place, where they are drawn, for their padlock badges (#136):
   * none on a block too small on screen to carry one, and at most MAX_LOCK_BADGES, so a board
   * locked whole and zoomed out costs no more than a screenful, and one zoomed in on a few of its
   * blocks walks only those few (#1313).
   */
  protected lockBadges(): readonly Rect[] {
    if (this.marks.locked.size === 0 && this.routes.locked.size === 0) return NOTHING;
    const zoom = this.internalCamera.zoom;
    // Walks the fewer of the locked blocks and those on screen (#1313).
    const badges = takeOnScreen(this.marks.locked, this.visible, MAX_LOCK_BADGES, (id) => {
      const rect = this.drawnRect(id);
      return rect !== undefined && rect.w * zoom >= LOCK_BADGE_MIN_WIDTH ? rect : undefined;
    });
    // A locked group is never among the blocks on screen (#2473); a locked line is padlocked mid-line.
    const rectOf = (id: string) => this.groupRect(id);
    const groups = { locked: this.marks.locked, parents: this.children, rectOf };
    const view = { camera: this.internalCamera, screen: this.app.screen };
    return lockedExtraBadges(badges, { groups, lines: this.routes, ...view });
  }

  /**
   * The blocks on screen that link somewhere (#226), where they are drawn, for their link
   * badges: none on a block too small on screen to carry one, and at most MAX_LOCK_BADGES.
   */
  protected internalLinkBadges(): readonly Rect[] {
    if (this.marks.linked.size === 0) return NOTHING;
    return this.linkedOnScreen().map((badge) => badge.rect);
  }

  /**
   * The blocks behind `internalLinkBadges`, with their ids. A board where no block links anywhere
   * answers at once, and otherwise the fewer of the linked blocks and those on screen is walked,
   * so a hover or a peer's cursor frame reads no block it need not (#1314).
   */
  protected linkedOnScreen(): readonly LinkedOnScreen[] {
    if (this.marks.linked.size === 0) return NOTHING;
    const zoom = this.internalCamera.zoom;
    return takeOnScreen(this.marks.linked, this.visible, MAX_LOCK_BADGES, (id) => {
      const rect = this.drawnRect(id);
      return rect !== undefined && rect.w * zoom >= LOCK_BADGE_MIN_WIDTH ? { id, rect } : undefined;
    });
  }

  /**
   * The block whose link badge is at `screen` (#226), the topmost drawn last, or undefined.
   */
  linkAt(screen: Point): string | undefined {
    if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y)) return undefined;
    const badges = this.linkedOnScreen();
    for (let at = badges.length - 1; at >= 0; at--) {
      const badge = badges[at];
      if (badge === undefined) continue;
      const box = linkBadgeRect(badge.rect, this.internalCamera);
      const inside = screen.x >= box.x && screen.x <= box.x + box.w && screen.y >= box.y &&
        screen.y <= box.y + box.h;
      if (inside) return badge.id;
    }
    return undefined;
  }

  /**
   * The chips the selected blocks carry (#1898): see `selectedChips`, which holds the rules.
   */
  protected internalStatusChips(): readonly StatusChip[] {
    return selectedChips({
      selection: this.internalSelection,
      still: this.internalEditing === null && this.decorations.gesture === null,
      rect: (id) => this.drawnRect(id),
      chip: (id) => {
        const block = this.internalBlocks.get(id);
        return block === undefined ? null : this.drawings(block.kind).statusChip?.(block) ?? null;
      },
    });
  }

  /**
   * The folded blocks on screen (#550, ADR-0139), where they are drawn, with how many blocks each
   * fold puts away: none on a block too small on screen to carry a count, and at most
   * MAX_LOCK_BADGES, so only what is on screen is counted.
   */
  protected internalFoldBadges(): readonly (FoldBadge & { readonly id: string })[] {
    if (!this.folds.folding) return [];
    const zoom = this.internalCamera.zoom;
    // Walks the fewer of the folded blocks and those on screen (#1313).
    return takeOnScreen(this.folds.folded(), this.visible, MAX_LOCK_BADGES, (id) => {
      const rect = this.drawnRect(id);
      if (rect === undefined || rect.w * zoom < LOCK_BADGE_MIN_WIDTH) return undefined;
      return { id, rect, count: this.folds.countOf(id) };
    });
  }

  /**
   * Tells the scene who the viewer is on this board, so their own reactions are drawn marked and a
   * press on a pill knows whether it adds or takes back (#232, ADR-0184).
   */
  setSelf(self: Reactor | null): void {
    if (self?.kind === this.self?.kind && self?.name === this.self?.name) return;
    this.self = self;
    if (this.marks.reacted.size > 0) this.schedule();
  }

  /**
   * The blocks on screen that show reactions (#232, ADR-0184), where they are drawn: none on a
   * block too small on screen to carry pills, and at most MAX_REACTION_ROWS, so only what is on
   * screen is counted.
   */
  protected internalReactionRows(): readonly ReactionRow[] {
    if (this.marks.reacted.size === 0) return NOTHING;
    const zoom = this.internalCamera.zoom;
    // Walks the fewer of the blocks with reactions and those on screen (#1313).
    return takeOnScreen(this.marks.reacted, this.visible, MAX_REACTION_ROWS, (id) => {
      const reactions = this.internalBlocks.get(id)?.reactions;
      const rect = this.drawnRect(id);
      if (reactions === undefined || rect === undefined || rect.w * zoom < REACTION_MIN_WIDTH) {
        return undefined;
      }
      return { id, rect, reactions, lowered: this.folds.has(id) };
    });
  }

  /**
   * The reaction pill at `screen` (#232), or undefined: its block, emoji, whether the viewer's own
   * reaction is on it and who reacted.
   */
  reactionAt(screen: Point): ReactionPill | undefined {
    if (this.marks.reacted.size === 0) return undefined;
    return reactionPillAt(this.internalReactionRows(), screen, this.internalCamera, this.self);
  }

  /**
   * The pointer rests at `screen`, or has left the board (undefined): the pill under it lists who
   * reacted. Draws again only when the pill under the pointer changed. Gives that pill back, so
   * the hover finds the rows once a move (#1313).
   */
  hoverReaction(screen: Point | undefined): ReactionPill | undefined {
    const pill = screen === undefined ? undefined : this.reactionAt(screen);
    const next = pill === undefined ? null : { id: pill.id, emoji: pill.emoji };
    const now = this.reactionHover;
    if (next?.id === now?.id && next?.emoji === now?.emoji) return pill;
    this.reactionHover = next;
    this.schedule();
    return pill;
  }

  /**
   * The folded block whose count is at `screen` (#550), the topmost drawn last, or undefined.
   */
  foldAt(screen: Point): string | undefined {
    return foldBadgeAt(this.internalFoldBadges(), screen, this.internalCamera)?.id;
  }

  /**
   * The note whose header chevron is at `screen` (#777, ADR-0159), with whether it is collapsed
   * now, or undefined: only a card the card layer draws, on top at that point, whose kind has a
   * chevron and shows it there (`collapseToggle.ts`), and only where its frames leave it showing.
   */
  collapseToggleAt(
    screen: Point,
  ): { readonly id: string; readonly collapsed: boolean } | undefined {
    if (!this.cardsShown) return undefined;
    const point = screenToBoard(this.internalCamera, screen);
    const id = this.index.hit(point, (hit) => this.outlineTakes(hit, point));
    const card = id === undefined ? undefined : this.handed.get(id);
    if (id === undefined || card === undefined) return undefined;
    const chevron = this.moduleOf(card.block.kind).drawing.collapseToggle;
    return pressedToggle(id, card, point, chevron, this.rotationOf(id));
  }

  /**
   * The link card shown as an embed whose play glyph is at `screen` (#182, ADR-0270), or
   * undefined: only a card the card layer draws, on top at that point, in embed view
   * (its kind's `playGlyph`), and only where its frames leave it showing (`playGlyph.ts`).
   */
  playAt(screen: Point): string | undefined {
    if (!this.cardsShown) return undefined;
    const point = screenToBoard(this.internalCamera, screen);
    const id = this.index.hit(point, (hit) => this.outlineTakes(hit, point));
    const card = id === undefined ? undefined : this.handed.get(id);
    if (id === undefined || card === undefined) return undefined;
    if (this.moduleOf(card.block.kind).drawing.playGlyph?.(card.block) !== true) return undefined;
    if (card.clip !== undefined && !containsPoint(card.clip, point)) return undefined;
    return pressesPlayGlyph(card.rect, unturnPoint(point, card.rect, this.rotationOf(id)))
      ? id
      : undefined;
  }
}
