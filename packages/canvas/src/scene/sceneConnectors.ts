/**
 * @module
 *
 * The board scene's drawing of connectors.
 */
import { connectorEntry, sharesArea } from "../sceneHelpers.ts";
import { containsPoint } from "@notorious/common";
import { Graphics } from "pixi.js";
import {
  CONNECTOR_WIDTH,
  type ConnectorAnchor,
  type ConnectorPath,
  connectorPath,
  type ConnectorSide,
  type ConnectorTarget,
  drawnWidth,
  dropPlace,
  facingBack,
  fixedPoint,
  type OutlinedBlock,
  type PathEnd,
  quickCreatePlace,
  turnedBounds,
  turnPoint,
  turns,
  unturnPoint,
} from "@notorious/model/blocks";
import { showsDots } from "../blocks/rules.ts";
import { type BuriedStroke } from "../buriedStrokes.ts";
import { buriedLine, MAX_BURIED_STROKES, type SceneConnector } from "../sceneConnector.ts";
import { type Point, type Rect, visibleRect } from "../camera.ts";
import { type EndsOf, MAX_LIVE_AVOIDERS, type RouteSource } from "../connectorRoutes.ts";
import { cullArea } from "../connectorStrokes.ts";
import { FAR_ZOOM as FAR_LINES_ZOOM } from "../levelOfDetail.ts";
import { DOT_REACH, dotAt, dotsOf, nearDots } from "../connectionDots.ts";
import { touchesFolded, touchesOnlyHidden } from "../hiddenContent.ts";
import { type BendPreview } from "../bendInput.ts";
import { lineZoom } from "../connectorDrawing.ts";
import type { PathLook } from "../connectorRoutes.ts";
import { lineColor, lineGroupKey, type StyledPath } from "../lineLooks.ts";
import { type OverlayGhost } from "../overlay/overlayTypes.ts";
import type { GrownDot } from "../quickCreateMarks.ts";
import { paintLines } from "../paintLines.ts";
import { isMapNode, mapParentOf } from "../mindMapNodes.ts";
import { outsetOf } from "../overlayStyle.ts";
import { type ReconnectPreview } from "../sceneInput.ts";
import { GHOST_DELAY, INCREMENTAL_ROUTES, PLAIN_LINE, ROUTE_BATCH } from "./sceneConstants.ts";
import { BoardSceneCulling } from "./sceneCulling.ts";

/**
 * The board scene's drawing of connectors: routing, painting, ghosts and dots.
 */
export abstract class BoardSceneConnectors extends BoardSceneCulling {
  protected abstract drawOverCards(empty?: boolean): void;
  protected abstract outlined(id: string): OutlinedBlock | undefined;

  /**
   * Every connector between its attach points, with its arrowhead, the same at every zoom
   * (ADR-0083): below the card level in the Pixi layers over the GPU cards, moved on the GPU by a
   * pan; from it on the canvas over the kit's cards, drawn again each frame with the connectors
   * on screen. A board change or a new width routes every connector again; a gesture routes
   * only the connectors ending on the blocks it moves (#52), which draw on a layer of their own,
   * so the rest are drawn once when the gesture starts and once when it ends.
   */
  protected override drawConnectors(cards: boolean): void {
    // Far out no arrowhead is drawn and every line is a pixel wide, so a zoom that stays far out
    // keeps the width the lines were worked out at and works nothing out again (#159).
    const bucket = lineZoom(this.internalCamera.zoom, this.thinnestLine());
    const zoom = bucket < FAR_LINES_ZOOM && this.lineZoom < FAR_LINES_ZOOM ? this.lineZoom : bucket;
    const swapped = cards !== this.linesOnCards;
    const full = this.linesDirty || zoom !== this.lineZoom;
    const width = drawnWidth(CONNECTOR_WIDTH, zoom);
    const live = this.liveConnectors();
    const liveChanged = live.size !== this.live.size ||
      [...live].some((id) => !this.live.has(id));
    const { touched, wide } = this.routeLines(zoom, full, live);
    this.lineWidth = width;
    this.lineZoom = zoom;
    this.linesOnCards = cards;
    this.linesDirty = false;
    this.linesBlocks.clear();
    this.linesConnectors.clear();
    this.live = live;
    this.strokes.container.visible = !cards;
    // Connectors a card above covers may be drawn elsewhere now (ADR-0125).
    const stale = this.burial.takeStale();
    if (cards) {
      if (swapped) this.clearLines();
      this.showBuried(null);
      this.drawOverCards();
      return;
    }
    if (swapped) this.drawOverCards(true);
    // Only the tiles on screen are drawn (#42): a pan shows and hides tiles and draws nothing.
    this.strokes.cull(cullArea(this.view(), this.internalCamera.zoom));
    const placedAll = wide || swapped || liveChanged || this.betweenFar !== this.farMode;
    const placed = new Set([...touched, ...this.chooseBetween(placedAll, stale)]);
    this.paintPixiLines(placedAll, placed);
    this.showBuried(this.farMode ? null : this.view());
  }

  /**
   * Works out the connectors that need it this frame, hands their paths over to burial and the
   * grid, and works out the line jumps. All of them when the board changed or the width did on a
   * small board; those near the screen when a zoom step changed the width of many (`routeStep`);
   * otherwise those a patch or a gesture touched, and any owed from an earlier step that came near
   * the screen. Answers the connectors to draw again and whether every one was worked out.
   */
  protected routeLines(
    zoom: number,
    full: boolean,
    live: ReadonlySet<string>,
  ): { readonly touched: Set<string>; readonly wide: boolean } {
    const lookOf = (connector: SceneConnector) => this.internalLookOf(connector, zoom);
    const endsOf = (connector: SceneConnector) => this.internalEndsOf(connector);
    const sourceOf = (connector: SceneConnector) => this.routeSource(connector);
    // A patch from someone else, or a measured height, works out the connectors it touched.
    const touched = this.routes.touching(this.linesBlocks);
    for (const id of this.linesConnectors) touched.add(id);
    // A block moved, appeared or went since the last route may change where an avoiding line runs.
    const moves = this.linesBlocks.size > 0 || this.preview !== null || this.pending.size > 0;
    // A zoom step alone moves no block: avoiding lines keep what they were searched from.
    const still = !this.linesDirty && !this.avoidOwed && !moves &&
      this.linesConnectors.size === 0;
    // A zoom step on a board of many connectors works out those near the screen, and those a patch
    // or a moved block touched, even while others write (#1103).
    const stepOnly = full && !this.linesDirty && !this.avoidOwed && live.size === 0 &&
      Number.isFinite(this.lineZoom) && this.routes.connectors.size >= INCREMENTAL_ROUTES;
    const wide = full && !stepOnly;
    if (stepOnly) {
      if (moves) { for (const id of this.avoidersAfterMoves()) touched.add(id); }
      this.routeStep(touched, lookOf, endsOf, sourceOf, still);
    } else if (full) {
      this.routes.routeAll(endsOf, lookOf, sourceOf, still);
      this.widthOwed.clear();
      if (!still) this.avoidOwed = false;
    } else if (live.size > 0 || touched.size > 0 || moves) {
      // Lines that avoid blocks may need to go around the blocks a gesture moves (#522).
      // They are drawn again with the lines a patch touched, as they are not on the live layer.
      for (const id of this.avoidersAfterMoves()) touched.add(id);
      this.routes.route(new Set([...live, ...touched]), endsOf, lookOf, sourceOf);
    } else this.movedAreas = [];
    // Lines a zoom step left owed that came near the screen, or that the frame has time for.
    if (!full) this.routeOwed(touched, lookOf, endsOf, sourceOf, still);
    this.routePreviewLine(zoom);
    this.feedPaths(wide, [...live, ...touched]);
    this.jumpLines(wide ? null : [...live, ...touched]);
    return { touched, wide };
  }

  /**
   * The area near the screen, in board units: the screen grown by a quarter of its size on each
   * side, so a pan of a moment finds the lines there already worked out.
   */
  protected nearView(): Rect {
    const view = this.view();
    return {
      x: view.x - view.w / 4,
      y: view.y - view.h / 4,
      w: view.w * 1.5,
      h: view.h * 1.5,
    };
  }

  /**
   * A zoom step on a board of many connectors (#1103): works out the connectors near the screen in
   * the new width and the connectors `touched` by a patch or a moved block, adds them all to
   * `touched` so they are handed over and drawn, and leaves every other connector owed until it
   * comes near the screen or the frames have time for it. `still` as for `routeAll`.
   */
  protected routeStep(
    touched: Set<string>,
    lookOf: (connector: SceneConnector) => PathLook,
    endsOf: EndsOf<SceneConnector>,
    sourceOf: (connector: SceneConnector) => RouteSource | null,
    still: boolean,
  ): void {
    const now = new Set(touched);
    for (const id of this.lineGrid.query(this.nearView())) {
      if (this.routes.connectors.has(id)) now.add(id);
    }
    this.routes.route(now, endsOf, lookOf, sourceOf, still);
    for (const id of now) touched.add(id);
    this.widthOwed.step(this.routes.connectors.keys(), now);
    // The rest are worked out in the spare time of later frames.
    if (this.widthOwed.size > 0) this.schedule();
  }

  /**
   * Works out the owed connectors that are near the screen, then as many others as the frame's
   * slice (ROUTE_SLICE_MS) allows, adding them to `touched`. A frame with some still owed asks for
   * another.
   */
  protected routeOwed(
    touched: Set<string>,
    lookOf: (connector: SceneConnector) => PathLook,
    endsOf: EndsOf<SceneConnector>,
    sourceOf: (connector: SceneConnector) => RouteSource | null,
    still: boolean,
  ): void {
    const owed = this.widthOwed;
    if (owed.size === 0) return;
    const near = owed.takeNear(this.lineGrid.query(this.nearView()));
    this.routes.route(near, endsOf, lookOf, sourceOf, still);
    for (const id of near) touched.add(id);
    // The rest, a batch at a time, while the slice lasts.
    this.routeSlice.begin();
    while (owed.size > 0 && !this.routeSlice.spent()) {
      const batch = owed.take(ROUTE_BATCH);
      this.routes.route(batch, endsOf, lookOf, sourceOf, still);
      for (const id of batch) touched.add(id);
    }
    if (owed.size > 0) this.schedule();
  }

  /**
   * The avoiding connectors to work out again while blocks move (#522): those whose search area
   * meets where a moved block is now or was last frame, at most `MAX_LIVE_AVOIDERS`; the rest wait
   * until the board confirms the change.
   */
  protected avoidersAfterMoves(): string[] {
    const moved = [...(this.preview?.keys() ?? []), ...this.pending.keys(), ...this.linesBlocks];
    const now = moved.flatMap((id) => this.drawnRect(id) ?? []);
    const areas = [...now, ...this.movedAreas];
    this.movedAreas = now;
    const near = this.routes.avoidersNear(areas, MAX_LIVE_AVOIDERS);
    // Lines left for later are searched at the next full route, zoom step or not.
    if (near.length >= MAX_LIVE_AVOIDERS) this.avoidOwed = true;
    return near;
  }

  /**
   * The boxes of the cards near `area` that a line avoids (#522), other than the blocks in `skip`:
   * as drawn now (a dragged card where the drag has it), turned with a turned card. A frame, a
   * card a hidden frame or a fold puts away and a card outside the spatial index are no obstacle,
   * and a locked card is one, as it shows.
   */
  protected override obstaclesNear(area: Rect, skip: readonly string[]): Rect[] {
    const boxes: Rect[] = [];
    for (const id of this.index.query(area)) {
      if (skip.includes(id) || this.internalConcealed.has(id)) continue;
      if (this.rulesOf(id)?.layer === 0) continue;
      const rect = this.drawnRect(id);
      if (rect !== undefined) boxes.push(turnedBounds(rect, this.rotationOf(id)));
    }
    return boxes;
  }

  /**
   * How connector `connector` is routed at `zoom`: its width, caps, stroke, shape and whether it
   * goes around blocks (#522).
   */
  protected internalLookOf(connector: SceneConnector, zoom: number): PathLook {
    const style = this.lineStyleOf(connector);
    return {
      width: drawnWidth(style.width, zoom),
      startCap: style.startCap,
      endCap: style.endCap,
      stroke: style.stroke,
      shape: style.shape,
      avoid: style.avoid === "on",
    };
  }

  /**
   * Works out the line jumps (#165, ADR-0224) after routing: every jumping connector when
   * `changed` is null, otherwise those that meet the connectors in `changed`.
   */
  protected jumpLines(changed: readonly string[] | null): void {
    this.internalJumps.pass({
      paths: this.routes.paths,
      draw: (id, path) => this.routes.draw(id, path),
      grid: this.lineGrid,
      jumpers: this.jumpers,
      view: this.view(),
    }, changed);
  }

  /**
   * Hands burial (ADR-0125) and the connectors' grid (#42) the connectors whose paths were worked
   * out again: every one after a full route, otherwise `ids`, those a gesture moves and those a
   * change touched. A connector with no path now leaves both.
   */
  protected feedPaths(full: boolean, ids: Iterable<string>): void {
    const paths = this.routes.paths;
    if (full) {
      this.burial.keepOnly(paths);
      this.lineGrid.keepOnly(paths);
      this.widestLine = 0;
    }
    for (const id of full ? paths.keys() : ids) {
      const path = paths.get(id);
      const connector = this.routes.connectors.get(id);
      if (path === undefined || connector === undefined) {
        this.burial.remove(id);
        this.lineGrid.delete(id);
        continue;
      }
      this.burial.put(buriedLine(connector, path, this.connectorLevel(connector)));
      this.lineGrid.set(id, path.bounds);
      if (path.width > this.widestLine) this.widestLine = path.width;
    }
  }

  /**
   * Chooses the buried connectors drawn among the cards' sprites (ADR-0125): every one on screen
   * again when `still`, otherwise only those whose burial changed (`stale`) and those that came on
   * screen unchecked; none far out, where squares draw the cards, and at most MAX_BURIED_STROKES.
   * A connector off screen is not looked at until it comes on screen (#1103): working out which of
   * 5,000 connectors a card covers took 20 to 28 ms in the frame that left the far form. Answers
   * the connectors whose place changed.
   */
  protected chooseBetween(still: boolean, stale: ReadonlySet<string>): Set<string> {
    const changed = new Set<string>();
    const between = this.between;
    const far = this.farMode;
    this.betweenFar = far;
    const paths = this.routes.paths;
    const consider = (id: string) => {
      const wanted = !far && paths.has(id) && this.burial.buried(id, this.burialSource) &&
        (between.has(id) || between.size < MAX_BURIED_STROKES);
      if (wanted === between.has(id)) return;
      if (wanted) between.add(id);
      else between.delete(id);
      changed.add(id);
    };
    const unchecked = this.unchecked;
    if (!still) {
      for (const id of stale) consider(id);
      if (!far && unchecked.size > 0) this.considerOnScreen(consider);
      return changed;
    }
    for (const id of between) if (!paths.has(id) || far) consider(id);
    unchecked.clear();
    if (far) return changed;
    // Every connector is unchecked until it is looked at: those on screen now, the rest as they
    // come on screen.
    for (const id of paths.keys()) unchecked.add(id);
    this.considerOnScreen(consider);
    return changed;
  }

  /**
   * Looks at the unchecked connectors whose paths meet the screen, and nothing else.
   */
  protected considerOnScreen(consider: (id: string) => void): void {
    for (const id of this.lineGrid.query(this.view())) {
      if (!this.unchecked.delete(id)) continue;
      consider(id);
    }
  }

  /**
   * Draws the buried connectors chosen among the cards' sprites, each at its place between the
   * cards, shown while it meets `view`; none shown with no view (the card layer draws them).
   */
  protected showBuried(view: Rect | null): void {
    if (this.between.size === 0 && this.buriedStrokes.size === 0) return;
    const strokes = new Map<string, BuriedStroke>();
    for (const id of this.between) {
      const path = this.routes.paths.get(id);
      const connector = this.routes.connectors.get(id);
      if (path === undefined || connector === undefined) continue;
      strokes.set(id, {
        path,
        style: this.lineStyleOf(connector),
        stack: this.index.stackBetween(
          connectorEntry(connector),
          this.connectorLevel(connector),
        ),
      });
    }
    const paint = (graphics: Graphics, paths: readonly StyledPath[]) =>
      paintLines(graphics, paths, this.internalTheme);
    this.buriedStrokes.show(strokes, view, paint, this.internalTheme);
  }

  /**
   * The board on screen now, in board units.
   */
  protected override view(): Rect {
    const { width, height } = this.app.screen;
    return visibleRect(this.internalCamera, width, height);
  }

  /**
   * Draws the Pixi layers: the connectors no gesture moves on the still layer, a square of the
   * board at a time, every one handed over again when `still` (the board, the width or the
   * gesture's connectors changed) and otherwise only those `touched`; and the gesture's
   * connectors and the connector tool's line on the live layer whenever there are any.
   */
  protected paintPixiLines(still: boolean, touched: ReadonlySet<string>): void {
    const live = this.live;
    const paths = this.routes.paths;
    // Each connector goes to the tiles of its look's group (ADR-0100).
    const place = (id: string, path: ConnectorPath | null) => {
      if (path === null || live.has(id) || this.between.has(id)) {
        return this.strokes.set(id, null);
      }
      const style = this.lineStyleById(id);
      const group = lineGroupKey(style);
      this.groupStyles.set(group, style);
      this.strokes.set(id, path, group);
    };
    if (still) {
      for (const [id, path] of paths) place(id, path);
      this.strokes.keepOnly(paths);
    } else {
      for (const id of touched) place(id, paths.get(id) ?? null);
    }
    // A pixel wide on screen (where the width follows the zoom), the lines are pixel lines, which
    // no zoom draws again; far out the caps are left off. Both read the zoom the width was worked
    // out at, which changes only an eighth of a doubling at a time.
    const zoom = this.lineZoom;
    const board = this.internalTheme.canvas;
    this.strokes.paint((group) => {
      const style = this.groupStyles.get(group) ?? PLAIN_LINE;
      return {
        width: drawnWidth(style.width, zoom),
        pixel: zoom * style.width < 1,
        arrows: zoom >= FAR_LINES_ZOOM,
        color: lineColor(this.internalTheme, style.color),
        opacity: style.opacity,
        board,
        round: style.stroke === "dotted",
      };
    });
    const moving: StyledPath[] = [...live].flatMap((id) => {
      const path = paths.get(id);
      if (path === undefined || this.between.has(id)) return [];
      return [{ path, style: this.lineStyleById(id) }];
    });
    if (this.previewPath !== null) {
      moving.push({ path: this.previewPath, style: this.internalPreviewStyle });
    }
    if (moving.length === 0 && !this.liveDrawn) return;
    paintLines(this.layers.liveLines, moving, this.internalTheme);
    this.liveDrawn = moving.length > 0;
  }

  /**
   * Empties the live layer as the canvas over the kit's cards takes over; the still layer is
   * hidden and kept, so coming back draws only what changed meanwhile.
   */
  protected clearLines(): void {
    this.layers.liveLines.clear();
    this.liveDrawn = false;
  }

  /**
   * What a connector's path is worked out from, or null while it is moving: an end dragged, or a
   * block it joins moved by a gesture or waiting for the board to confirm one.
   */
  protected routeSource(connector: SceneConnector): RouteSource | null {
    if (this.reconnecting?.connector === connector.id) return null;
    if (this.bending?.connector === connector.id) return null;
    const source = this.routeScratch;
    if (!this.endSource(connector.from, source.from)) return null;
    if (!this.endSource(connector.to, source.to)) return null;
    source.connector = connector;
    return source;
  }

  /**
   * Fills `into` with what one end comes from: its block as shown and its measured size, or a
   * free end's point; false while a gesture moves the block, it is hidden or not on the board.
   */
  protected endSource(
    target: ConnectorTarget,
    into: { block: object; w: number | undefined; h: number | undefined },
  ): boolean {
    if (typeof target !== "string") {
      into.block = target;
      into.w = undefined;
      into.h = undefined;
      return true;
    }
    if (this.preview?.has(target) === true || this.pending.has(target)) return false;
    if (this.turning.has(target)) return false;
    // A hidden end is read afresh, so a fold or a hidden frame drawing it again draws its line.
    if (this.internalConcealed.has(target)) return false;
    const block = this.shownBlock(target) ?? this.internalBlocks.get(target);
    if (block === undefined) return false;
    into.block = block;
    into.w = this.measuredWidths.get(target);
    into.h = this.measured.get(target);
    return true;
  }

  /**
   * The connectors a gesture is moving now: those ending on a block dragged, resized or dropped
   * and not yet confirmed, and the one whose end is being dragged.
   */
  protected liveConnectors(): ReadonlySet<string> {
    const moved = [...(this.preview?.keys() ?? []), ...this.pending.keys()];
    moved.push(...this.heldByClips(moved));
    const live = moved.length === 0 ? new Set<string>() : this.routes.touching(moved);
    const dragged = this.reconnecting?.connector;
    if (dragged !== undefined) live.add(dragged);
    if (this.bending !== null) live.add(this.bending.connector);
    return live;
  }

  /**
   * A connector's two ends as drawn now: on its blocks where a gesture has them, an end being
   * dragged where the drag has it; undefined when a block is not on the board.
   */
  protected internalEndsOf(connector: SceneConnector): readonly [PathEnd, PathEnd] | undefined {
    // A connector touching only blocks a frame hides, and free ends, is not drawn (#128).
    if (this.internalConcealed.size > 0 && touchesOnlyHidden(connector, this.internalConcealed)) {
      return undefined;
    }
    // A connector with an end on a block a fold puts away goes with it (ADR-0139).
    if (this.foldedAway.size > 0 && touchesFolded(connector, this.foldedAway)) return undefined;
    const from = this.pathEnd(connector.from, connector.fromAnchor);
    const to = this.pathEnd(connector.to, connector.toAnchor);
    if (from === undefined || to === undefined) return undefined;
    const ends: [PathEnd, PathEnd] = [from, to];
    // An end being dragged, or just dropped, is drawn where the drag has it.
    const moved = this.reconnecting;
    if (moved === null || moved.connector !== connector.id) return ends;
    const end = this.draggedEnd(moved);
    return moved.end === "from" ? [end, ends[1]] : [ends[0], end];
  }

  /**
   * One end as drawn now: on its block where a gesture has it, or a free end at its point;
   * undefined when its block is not on the board.
   */
  protected pathEnd(
    target: ConnectorTarget,
    anchor: ConnectorAnchor | undefined,
  ): PathEnd | undefined {
    if (typeof target !== "string") return { point: target };
    const block = this.outlined(target);
    return block === undefined ? undefined : { block, anchor: anchor ?? "auto" };
  }

  /**
   * Works out the connector being drawn from a block or a free start (with the line tool, #73) or
   * from a connection dot, to the block its end would attach to or towards the pointer.
   */
  protected override routePreviewLine(zoom: number): void {
    const line = this.previewLine;
    const from = line === null ? undefined : this.pathEnd(line.from, line.fromAnchor);
    if (line === null || from === undefined) {
      this.previewPath = null;
      return;
    }
    const target = line.target === null ? undefined : this.outlined(line.target.block);
    const to: PathEnd = line.target === null || target === undefined
      ? { point: line.point }
      : { block: target, anchor: line.target.anchor };
    // A line being drawn runs as board.connector.add will make it: elbowed (#57).
    // The width follows the chosen style, drawn at the zoom the other lines are.
    const drawn = drawnWidth(this.internalPreviewStyle.width, zoom);
    this.previewPath = connectorPath(from, to, drawn, this.previewCaps, "elbowed");
  }

  /**
   * The blocks that show connection dots now (#113): the card under the pointer and the block
   * selected alone, with the select tool, while no gesture or edit is under way; a frame only
   * when it is the one selected (#47), never a block locked in place or one someone else holds.
   * With the Line tool it is the block under the pointer alone, where a line can start, so a kind
   * that shows its dots only when selected shows them there too (ADR-0697).
   */
  protected dottedBlocks(): string[] {
    const lineTool = this.internalTool === "connect";
    if (!lineTool && this.internalTool !== "select") return [];
    if (this.internalEditing !== null || this.input.busy || this.internalReadOnly) return [];
    const alone = !lineTool && this.internalSelection.length === 1;
    const selected = alone ? this.internalSelection[0] ?? null : null;
    return [...new Set([this.decorations.hover, selected])].flatMap((id) => {
      if (id === null || id === undefined) return [];
      const hovered = id === this.decorations.hover;
      return this.givesDots(id, hovered, lineTool || id === selected) ? [id] : [];
    });
  }

  /**
   * Whether block `id` shows its dots when `hovered` or `picked`. The kind's row says when (rule
   * D1): a frame only picked, a drawing or a group never. A block locked in place or held by
   * someone else shows none.
   */
  private givesDots(id: string, hovered: boolean, picked: boolean): boolean {
    const dots = this.rulesOf(id)?.dots;
    if (dots === undefined || !showsDots(dots, hovered, picked)) return false;
    return !this.locked(id) && this.lockedBy(id) === undefined;
  }

  /**
   * The height in screen pixels of the name drawn above block `id` (a frame's band), which its top
   * connection dot clears; 0 for a kind with no name above it.
   */
  protected nameBand(id: string): number {
    const block = this.internalBlocks.get(id);
    return block === undefined ? 0 : this.moduleOf(block.kind).drawing.nameLabel?.band ?? 0;
  }

  /**
   * The connection dot at a board point, on a block that shows its dots (#113).
   */
  protected dotAt(point: Point): { block: string; side: ConnectorSide } | undefined {
    for (const block of this.dottedBlocks()) {
      const rect = this.drawnRect(block);
      // A turned block's dots turn with it: the point is turned back into its frame (#97).
      const local = rect === undefined ? point : unturnPoint(point, rect, this.rotationOf(block));
      const side = rect === undefined ? undefined : dotAt(
        rect,
        local,
        this.internalCamera.zoom,
        this.pressReach(DOT_REACH),
        ...this.dotRoom(block),
      );
      if (side !== undefined) return { block, side };
    }
    return undefined;
  }

  /**
   * Whether a board point is on block `id` or between it and the connection dots it shows under
   * the Line tool (ADR-0697). The inside of a frame is board, so only the gap outside it counts.
   */
  protected nearDots(id: string, point: Point): boolean {
    const rect = this.drawnRect(id);
    if (rect === undefined || !this.givesDots(id, true, true)) return false;
    const local = unturnPoint(point, rect, this.rotationOf(id));
    if (this.rulesOf(id)?.layer === 0 && containsPoint(rect, local)) return false;
    return nearDots(rect, local, this.internalCamera.zoom, ...this.dotRoom(id));
  }

  /**
   * Where a click on the connection dot under the pointer would add a connected copy (#79), and the
   * line to it, once the pointer has stayed on that dot GHOST_DELAY milliseconds; null before then,
   * off a dot or while a gesture is under way. A redraw is asked for when the delay ends. The Line
   * tool's click on a dot adds no copy, so it shows none.
   */
  protected ghost(): OverlayGhost | null {
    const dropped = this.dropGhost();
    if (dropped !== null) return dropped;
    const dot = this.decorations.hoverDot;
    const adds = this.internalTool === "select" && !this.input.busy;
    if (dot === null || !adds || !this.dottedBlocks().includes(dot.block)) {
      this.dotSince = null;
      return null;
    }
    const key = `${dot.block}\n${dot.side}`;
    const now = performance.now();
    if (this.dotSince?.key !== key) this.dotSince = { key, at: now };
    const waited = now - this.dotSince.at;
    if (waited < GHOST_DELAY) {
      if (this.ghostTimer === null) {
        this.ghostTimer = setTimeout(() => {
          this.ghostTimer = null;
          this.schedule();
        }, GHOST_DELAY - waited + 1);
      }
      return null;
    }
    const block = this.outlined(dot.block);
    if (block === undefined) return null;
    // A spot a card or a shape takes is passed by; a frame's inside is free board.
    const taken = (rect: Rect) =>
      [...this.index.query(rect)].some((id) => {
        const drawn = id === dot.block ? undefined : this.drawnRect(id);
        return drawn !== undefined && this.rulesOf(id)?.layer === 1 && sharesArea(drawn, rect);
      });
    const rect = quickCreatePlace(block, dot.side, taken);
    const from = fixedPoint(block, dot.side);
    const to = fixedPoint({ ...block, ...rect }, facingBack(dot.side));
    return from === null || to === null ? null : { rect, line: [from, to] };
  }

  /**
   * Where the block a line drawn from a block would end on goes (#528, ADR-0209): while the line's
   * end is free over the empty board, as it is dragged and while the picker a drop opens is up,
   * the start block's box placed with its side facing back along the line on the end, where a
   * choice in the picker adds it. Null for any other line, or none.
   */
  protected dropGhost(): OverlayGhost | null {
    const line = this.previewLine;
    if (line === null || line.target !== null || typeof line.from !== "string") return null;
    const start = this.outlined(line.from);
    if (start === undefined) return null;
    const place = dropPlace(start, line.fromAnchor, line.point, start);
    return place === null ? null : { rect: place.rect };
  }

  /**
   * The connection dot under the pointer and how far it has grown (#1726); none on a turned block.
   */
  protected grownDot(): GrownDot | null {
    const dot = this.decorations.hoverDot;
    const rect = dot === null ? undefined : this.drawnRect(dot.block);
    if (dot === null || rect === undefined || turns(this.rotationOf(dot.block))) return null;
    const point = dotsOf(rect, this.internalCamera.zoom, ...this.dotRoom(dot.block))
      .find((each) => each.side === dot.side)?.point;
    return point === undefined ? null : { ...point, growth: this.overlayFades.dotGrowth };
  }

  /**
   * What a block's dots clear (ADR-0418): its name band above, and its selection line, which sits
   * `selection-offset-outset` out on an outset kind and on the edge of a card.
   */
  protected dotRoom(block: string): [band: number, line: number] {
    const outset = this.rulesOf(block)?.selectionOffset === "outset";
    return [this.nameBand(block), outset ? outsetOf(this.internalTheme) : 0];
  }

  /**
   * Whether block `id` is a node of a mind map (#1902, ADR-0423, `mindMapNodes.ts`).
   */
  isMapNode(id: string): boolean {
    const isRoot = (block: string) => this.internalBlocks.get(block)?.style.mapRoot === true;
    return isMapNode(id, isRoot, (block) => mapParentOf(this.routes, block));
  }

  /**
   * Where the connection dots are drawn now, in board units, or with `pluses` a mind map node's
   * plus circles drawn in their place (#1902). A plus adds a node, which the Line tool never does,
   * so under it a node shows the dots of any block.
   */
  protected dots(pluses = false): Point[] {
    const adds = this.internalTool === "select";
    const blocks = this.dottedBlocks()
      .filter((block) => (adds && this.isMapNode(block)) === pluses);
    return blocks.flatMap((block) => {
      const rect = this.drawnRect(block);
      if (rect === undefined) return [];
      const degrees = this.rotationOf(block);
      const middle = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
      // A turned block's dots sit outside its turned sides (#97).
      return dotsOf(rect, this.internalCamera.zoom, ...this.dotRoom(block)).map((dot) =>
        turns(degrees) ? turnPoint(dot.point, middle, degrees) : dot.point
      );
    });
  }

  /**
   * Where a dragged connector end is drawn: on the block it would attach to, or at the pointer.
   */
  protected draggedEnd(moved: ReconnectPreview): PathEnd {
    const block = moved.target === null ? undefined : this.outlined(moved.target.block);
    return moved.target === null || block === undefined
      ? { point: moved.point }
      : { block, anchor: moved.target.anchor };
  }

  /**
   * Draws connector `preview.connector` through the waypoints a drag has it at; null puts it back
   * as the board has it (#102).
   */
  protected previewBend(preview: BendPreview | null): void {
    if (preview === null) {
      this.clearBend();
      return;
    }
    if (this.bending !== null && this.bending.connector !== preview.connector) {
      this.clearBend();
    }
    this.bending = preview;
    this.routes.bend(preview.connector, preview.points);
    this.version++;
    this.schedule();
  }

  /**
   * Shows the bending connector as the board has it again, and works its path out once more.
   */
  protected override clearBend(): void {
    const bent = this.bending;
    if (bent === null) return;
    this.bending = null;
    this.routes.bend(bent.connector, null);
    this.linesConnectors.add(bent.connector);
    this.version++;
    this.schedule();
  }
}
