/**
 * @module
 *
 * The board scene: the whole of the canvas a board is drawn on, from hit tests to rotation.
 */
import { containsPoint } from "@notorious/common";
import type { SceneOptions } from "../sceneParties.ts";
import { distanceInside } from "../sceneHelpers.ts";
import type {
  BendIntents,
  LabelIntents,
  RotateIntents,
  SceneIntents,
  SceneQueries,
} from "./sceneInputParts.ts";
import { Application } from "pixi.js";
import {
  arrangeMoves,
  type ArrangeTarget,
  turnedBounds,
  turns,
  unturnPoint,
} from "@notorious/model/blocks";
import { drawingsNear } from "../drawingsNear.ts";
import { gripHolds, lockLook, outlineOf } from "../blocks/rules.ts";
import { collapsedResizeHeight } from "../renderedRect.ts";
import type { SceneEvents } from "../sceneEvents.ts";
import { startsTurn } from "../rotateHandle.ts";
import { agentBreath, agentWorks, holderColor } from "../selectionFrame.ts";
import type { GroupTurn, GroupTurnTarget } from "../selectionRotation.ts";
import { type CardLayer } from "../cardLayer.ts";
import { type Point, type Rect, screenToBoard } from "../camera.ts";
import { followHostSize } from "../hostSize.ts";
import { shareAlong } from "../connectorLabels.ts";
import { type SelectionSummary } from "../selectionSummary.ts";
import { CONNECT_EDGE_PIXELS } from "../connectionDots.ts";
import { withContents } from "../hiddenContent.ts";
import { encloses } from "../frameClip.ts";
import { wholeLine } from "../connectorClip.ts";
import { BEND_SNAP_CAP, BEND_SNAP_WINDOW, nearestRects } from "../bendSnap.ts";
import { type OverlayFrame } from "../overlay/overlayTypes.ts";
import { marksIn } from "../overlayStyle.ts";
import {
  type CommentTarget,
  type Decorations,
  type GestureEnd,
  type InputHost,
  type LeftOut,
  type Reshape,
  SceneInput,
  toolAfterPlacing,
} from "../sceneInput.ts";
import { type SceneTheme } from "../sceneTheme.ts";
import {
  type OverlayPeerSelection,
  type PeerSelectionInput,
  peerSelectionInput,
  peerSelectionShapes,
} from "../peerSelections.ts";
import { type MarqueeCandidate } from "../selectionGeometry.ts";
import { SnapTargets } from "../snapping.ts";
import { baselineHost, type SnapSource, snapTargetsOf } from "../textBaselines.ts";
import { gridSpacing } from "../gridBackground.ts";
import type { NudgeMove } from "../heldNudge.ts";
import { MIN_TURNED_SIDE, OUTLINE_REACH } from "./sceneConstants.ts";
import { BoardSceneOverlay } from "./sceneOverlayMarks.ts";

/**
 * A board drawn on the GPU.
 */
export class BoardScene extends BoardSceneOverlay {
  /**
   * Makes a scene filling `host`. With `cards`, the cards on screen are handed to it to draw
   * whenever it says it draws them at the zoom. `options` gives the kinds' drawings and
   * definitions, the registries' by default.
   */
  static async create(
    host: HTMLElement,
    events: SceneEvents,
    theme: SceneTheme,
    cards: CardLayer | null = null,
    options: SceneOptions = {},
  ): Promise<BoardScene> {
    const app = new Application();
    await app.init({
      resizeTo: host,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: globalThis.devicePixelRatio ?? 1,
      autoStart: false,
      // The scene reads the pointer itself; Pixi's own event system would hit test every
      // block on every pointer move for nothing.
      eventFeatures: { move: false, globalMove: false, click: false, wheel: false },
    });
    app.stage.eventMode = "none";
    app.stage.interactiveChildren = false;
    app.canvas.style.display = "block";
    app.canvas.style.touchAction = "none";
    host.appendChild(app.canvas);
    const scene = new BoardScene(app, host, events, theme, cards, options);
    followHostSize(app, host, scene.listening.signal, events, () => {
      scene.internalChat.resized();
      scene.schedule();
    });
    return scene;
  }

  /**
   * The block drawn topmost at `screen` (#220, ADR-0181), as the eyedropper samples it: a card,
   * or a frame anywhere inside it, unlike a press, which takes a frame only by its grip; a shape
   * only inside its outline or within reach of its edge, a turned block in its own frame; a
   * block a frame hides, never. Undefined over the empty board or for a point not on the screen.
   */
  blockAt(screen: Point): string | undefined {
    if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y)) return undefined;
    const point = screenToBoard(this.internalCamera, screen);
    return this.index.hit(
      point,
      (id) => !this.internalConcealed.has(id) && this.outlineTakes(id, point),
    );
  }

  /**
   * The connector whose line is within reach of `screen`, as a press would take it, or undefined
   * over a card, away from every line or for a point not on the screen. Read only: the dev
   * feedback tool's board inspection asks it to name a line.
   */
  connectorAtScreen(screen: Point): string | undefined {
    if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y)) return undefined;
    return this.connectorAt(screenToBoard(this.internalCamera, screen));
  }

  /**
   * The board rectangle that holds connector `id`'s drawn line, or undefined for none.
   */
  connectorBounds(id: string): Rect | undefined {
    return this.routes.paths.get(id)?.bounds ?? undefined;
  }

  /**
   * How far `screen` is inside block `id`'s edge, in screen pixels (#220): from its outline for
   * a shape, from its drawn box for every other kind, measured in the block's own frame when it is
   * turned. Undefined for a block not on the board or a point not on the screen.
   */
  edgeDistance(id: string, screen: Point): number | undefined {
    const block = this.internalBlocks.get(id);
    if (block === undefined || !Number.isFinite(screen.x) || !Number.isFinite(screen.y)) {
      return undefined;
    }
    const rect = this.drawnRect(id) ?? block;
    const local = unturnPoint(
      screenToBoard(this.internalCamera, screen),
      rect,
      this.rotationOf(id),
    );
    const zoom = Number.isFinite(this.internalCamera.zoom) && this.internalCamera.zoom > 0
      ? this.internalCamera.zoom
      : 1;
    return distanceInside(
      block,
      rect,
      local,
      zoom,
      this.moduleOf(block.kind).drawing.hits !== undefined,
    );
  }

  /**
   * Whether block `id` is folded (#550, ADR-0139), and how many blocks its fold puts away now.
   */
  foldOf(id: string): { readonly folded: boolean; readonly count: number } {
    return { folded: this.folds.has(id), count: this.folds.countOf(id) };
  }

  /**
   * How opaque an agent's outlines are now (#1809), breathing while an agent holds a block, which
   * asks for the next overlay frame; 1 at rest and under reduced motion.
   */
  protected override agentBreath(): number {
    if (this.still() || !agentWorks(this.locks, this.session)) return 1;
    this.schedule("overlay");
    return agentBreath(performance.now(), marksIn(this.internalTheme).breathMs);
  }

  /**
   * Locks held by others, with the holder's color and name.
   */
  protected override overlayLocks(): OverlayFrame["locks"] {
    return this.locks.flatMap((lock) => {
      if (lock.holder.session === this.session) return [];
      const rect = this.drawnRect(lock.block);
      if (rect === undefined) return [];
      const agent = lock.holder.kind === "agent";
      const color = holderColor(this.internalTheme, lock.holder.session, agent);
      const look = lockLook(this.rulesOf(lock.block), rect.w, this.internalCamera.zoom);
      return [{ rect, color, name: lock.holder.name, ...look, ...(agent ? { agent } : {}) }];
    });
  }

  /**
   * Everyone else's selections on the board on screen, `view`, each in their color (#84,
   * ADR-0148), stacked outward past the person's own selection and others' locks.
   */
  protected override overlayPeerSelections(view: Rect): readonly OverlayPeerSelection[] {
    if (this.peerSelections.length === 0) return [];
    // The person's own selection line and others' lock outlines take each block's first step.
    const taken = new Set(this.internalSelection);
    for (const lock of this.locks) {
      if (lock.holder.session !== this.session) taken.add(lock.block);
    }
    return peerSelectionShapes(this.peerSelectionInputs(), taken, view);
  }

  /**
   * Everyone else's selections resolved against the board: the blocks shown, where they are
   * drawn, those each holds a lock on left out. Kept while the board stands still; worked out
   * again each frame while a drag moves blocks, so the outlines follow them.
   */
  protected peerSelectionInputs(): readonly PeerSelectionInput[] {
    const cache = this.peerSelectionCache;
    if (
      cache !== null && cache.version === this.version && cache.locks === this.locks &&
      cache.theme === this.internalTheme
    ) return cache.inputs;
    const inputs = this.peerSelections.flatMap((peer) => {
      const held = new Set(
        this.locks.flatMap((lock) => lock.holder.session === peer.session ? [lock.block] : []),
      );
      const color = holderColor(this.internalTheme, peer.session, peer.agent === true);
      return peerSelectionInput(peer, color, (id) => this.peerSelectedRect(id), held) ?? [];
    });
    const steady = this.preview === null && this.pending.size === 0;
    this.peerSelectionCache = steady
      ? { version: this.version, locks: this.locks, theme: this.internalTheme, inputs }
      : null;
    return inputs;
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
   * Other people's and agents' cursors (#147), each with its name, at a constant size on screen:
   * drawn by the card layer over its cards while it draws them, else by the scene.
   */
  protected override drawPeers(cards: boolean): void {
    this.internalPeerFrames++;
    this.peerCursors.draw({
      theme: this.internalTheme,
      zoom: this.internalCamera.zoom,
      now: performance.now(),
      still: this.canvasMotion.reduced,
      cards: this.cards,
      overCards: cards,
    });
  }

  /**
   * The scene as the gestures see it.
   */
  protected override inputHost(): ConstructorParameters<typeof SceneInput>[0] {
    return {
      ...this.inputQueries(),
      ...this.inputIntents(),
      linkAt: (screen) => this.linkAt(screen),
      followLink: (id) => this.events.followLink?.(id),
      linked: (id) => this.marks.linked.has(id),
      editingBlock: () => this.internalEditing,
      reactionAt: (screen) => this.reactionAt(screen),
      hoverReaction: (screen) => this.hoverReaction(screen),
      react: (pill) => this.events.react?.(pill.id, pill.emoji, !pill.mine),
      foldAt: (screen) => this.foldAt(screen),
      unfold: (id) => this.events.unfold?.(id),
      headerActionAt: (screen) => this.names.actionAtScreen(screen, this.internalCamera),
      runHeaderCommand: (name, input) => this.events.headerCommand?.(name, input),
      collapseToggleAt: (screen) => this.collapseToggleAt(screen),
      toggleCollapsed: (id, collapsed) => this.events.toggleCollapsed?.(id, collapsed),
      playAt: (screen) => this.playAt(screen),
      play: (id) => this.events.play?.(id),
      agentChipAt: (screen) => this.agentChips.at(screen),
    };
  }

  /**
   * What is under a point and what a press there would take: the block, the outermost group it
   * sits in (ADR-0126), what a resize of a group scales, and the frames around a point.
   */
  protected targetsHost(): Pick<
    InputHost,
    | "target"
    | "connectTarget"
    | "selectable"
    | "entered"
    | "membersOf"
    | "frameAt"
    | "frameHolding"
    | "holdsBlocks"
  > {
    return {
      target: (point) => this.internalTarget(point),
      connectTarget: (point) => this.internalConnectTarget(point),
      selectable: (id, within) => this.selectableOf(id, within ?? null),
      entered: () => this.enteredGroup(),
      membersOf: (id) => this.membersOf(id),
      frameAt: (point, except) => this.internalFrameAt(point, except),
      frameHolding: (rect, except) => this.internalFrameHolding(rect, except),
      holdsBlocks: (id) => this.holdsBlocks(id),
    };
  }

  /**
   * What the eraser asks of the scene (#201): the drawings along its path, dimming the ones it
   * marked, and handing them to the app on release.
   */
  protected eraserHost(): Pick<InputHost, "drawingsNear" | "previewErase" | "erase"> {
    return {
      drawingsNear: (from, to, reach) => drawingsNear(this.erasing, from, to, reach),
      previewErase: (ids) => {
        this.eraseFades.mark(ids, performance.now(), this.canvasMotion);
        this.version++;
        this.schedule();
      },
      erase: (ids, path, reach) => this.events.erase?.(ids, path, reach),
    };
  }

  /**
   * A tool placed what it adds: a tool that stays on its own (the stamp tool, #1310) keeps placing
   * until another is picked, and a one-time tool goes back to Select unless it is locked (#175).
   */
  protected internalPlaced(): void {
    const next = toolAfterPlacing(this.internalTool, this.internalToolLocked);
    if (next !== this.internalTool) this.setTool(next);
  }

  /**
   * What the gestures read: the camera, the tool, what is where and what is selected.
   */
  protected inputQueries(): SceneQueries {
    return {
      // The view, which gestures move as well as read.
      camera: () => this.internalCamera,
      setCamera: (camera) => this.setCamera(camera),
      zoomSmoothly: (screen, factor) => this.zoomSmoothly(screen, factor),
      viewport: () => this.app.screen,
      tool: () => this.internalTool,
      setTool: (tool) => this.setTool(tool),
      previewInk: (points) => this.previewInk(points),
      ink: (points, zoom) => this.events.ink?.(points, zoom),
      ...this.eraserHost(),
      placed: () => this.internalPlaced(),
      ...this.targetsHost(),
      handle: (point, asDrawn) => this.handleAt(point, asDrawn),
      selection: () => this.internalSelection,
      selected: (id) => this.selected.has(id),
      select: (ids) => {
        this.setSelection(ids);
        this.events.select(this.internalSelection);
      },
      showSelection: (ids) => this.setSelection(ids),
      connectorAt: (point) => this.connectorAt(point),
      connectorSelection: () => this.internalConnectorSelection,
      selectConnectors: (ids, tell = true) => {
        this.setConnectorSelection(ids);
        if (tell) this.events.selectConnectors?.(this.internalConnectorSelection);
      },
      connectorsIn: (area, mode) => this.connectorsIn(area, mode),
      lassoTaken: (loop) => this.lassoTaken(loop),
      endHandleAt: (point) => this.endHandleAt(point),
      connectorEnds: (id) => this.routes.connectors.get(id),
      outlined: (id) => this.outlined(id),
      lockedBy: (id) => this.lockedBy(id),
      readOnly: () => this.internalReadOnly,
      locked: (id) => this.locked(id),
      moving: (ids) => this.withContents(ids),
      rect: (id) => this.drawnRect(id),
      rotateTarget: (point) => this.internalRotateTarget(point),
      rotateGroupTarget: (point, asDrawn) => this.internalRotateGroupTarget(point, asDrawn),
      rotationOf: (id) => this.rotationOf(id) ?? 0,
      rules: (id) => this.rulesOf(id),
      kindRules: (kind) => this.moduleOf(kind).rules,
      typeScale: (id) => this.typeScale(id),
      contentHeight: (id) => this.contentHeight(id),
      candidates: (area) => this.candidates(area),
      // With Align objects off, no block's line is a target, so only the grid catches a block.
      snapTargets: (excluding) =>
        snapTargetsOf(this.internalAlignment ? this.visible : [], excluding, this.snapSource()),
      // A text block's first baseline snaps to a neighbor's (#1877).
      ...baselineHost(() => this.snapSource()),
      // Blocks snap to the finest level drawn, so they land on what the person sees (#183).
      gridSize: () => this.internalSnapToGrid ? gridSpacing(this.internalCamera.zoom) : 0,
      // A finger widens the hit tests above (#233).
      pointerKind: (kind) => {
        this.internalPointerKind = kind;
      },
    } satisfies Partial<ConstructorParameters<typeof SceneInput>[0]>;
  }

  /**
   * What a double click asks of the connectors' labels (#67): the label or line under a point,
   * and a label to type, which the app opens.
   */
  protected labelIntents(): LabelIntents {
    return {
      labelAt: (point) => this.labelAt(point),
      lineAt: (point) => this.lineAt(point),
      editLabel: (connector, label, position, at) =>
        this.events.editLabel?.(connector, label, position, at),
      labelShare: (connector, point) => {
        const path = this.routes.paths.get(connector);
        return path === undefined ? undefined : shareAlong(wholeLine(path), point);
      },
      previewLabel: (connector, label, position) =>
        this.moveLabel(position === null ? null : { connector, label, position, sent: false }),
      moveLabel: (connector, label, position) => {
        this.moveLabel({ connector, label, position, sent: true });
        this.events.moveLabel?.(connector, label, position);
      },
    } satisfies Partial<ConstructorParameters<typeof SceneInput>[0]>;
  }

  /**
   * The intents of the bend handles (#102): which one a press grabs, the bend shown ahead of the
   * core, and the whole list of waypoints a drop asks for.
   */
  protected bendIntents(): BendIntents {
    return {
      bendHandleAt: (point) => this.bendTargetAt(point),
      previewBend: (preview) => this.previewBend(preview),
      bend: (id, points) => this.events.bend?.(id, points),
      bendSnapTargets: (point) => this.internalBendSnapTargets(point),
    } satisfies Partial<ConstructorParameters<typeof SceneInput>[0]>;
  }

  /**
   * The intents of the rotate handles (#97, #103): a turn shown ahead of the core, and the change
   * a release asks for, of one block or of several turned together.
   */
  protected rotateIntents(): RotateIntents {
    return {
      previewRotation: (id, degrees) => this.internalPreviewRotation(id, degrees),
      // The angle stays shown until the core's block arrives turned to it.
      commitRotate: (id, degrees) => this.events.rotate?.(id, degrees),
      commitRotateGroup: (turn, end) => this.internalCommitRotateGroup(turn, end),
    } satisfies Partial<ConstructorParameters<typeof SceneInput>[0]>;
  }

  /**
   * What the gestures ask for: drawing ahead of the core, and intents for the app.
   */
  protected inputIntents(): SceneIntents {
    return {
      // Drawing ahead of the core while a gesture goes on, and after it until the core confirms.
      preview: (positions) => {
        // An Alt drag leaves the originals still: clearing a preview already clear draws nothing.
        if (positions === null && this.preview === null) return;
        this.preview = positions;
        this.version++;
        this.schedule();
      },
      previewCopies: (positions) => {
        this.copyPreview = positions === null ? null : [...positions.values()];
        this.version++;
        this.schedule("overlay");
      },
      previewReconnect: (preview) => {
        this.reconnecting = preview;
        this.version++;
        this.schedule();
      },
      reconnect: (id, end, target, anchor) => this.events.reconnect?.(id, end, target, anchor),
      removeConnector: (id) => this.events.removeConnector?.(id),
      ...this.bendIntents(),
      previewConnector: (line) => {
        this.previewLine = line;
        this.highlightCrossed(line);
        this.version++;
        this.schedule();
      },
      // A hover alone changes only what the overlay draws; a gesture's decorations come with a
      // preview or a selection that draws the board anyway.
      decorate: (decorations) => this.internalDecorate(decorations),
      setCursor: (cursor) => {
        this.app.canvas.style.cursor = cursor;
      },
      commitMove: (moves, end) => this.internalCommitMove(moves, end),
      commitNudge: (moves) => this.internalCommitNudge(moves),
      commitDuplicate: (ids, offset) => this.events.duplicate(ids, offset),
      commitReshape: (changes, end) => this.internalCommitReshape(changes, end),
      ...this.rotateIntents(),
      // Everything else is an intent for the app, which runs it as commands.
      create: (kind, point, width, height, end) =>
        this.events.create(kind, point, width, height, end),
      placeSize: (kind) => this.placePreview(kind),
      parentOf: (id) => this.internalBlocks.get(id)?.parent ?? null,
      connect: (from, to, anchors) => this.events.connect(from, to, anchors),
      dropLine: (from, anchor, point, screen) => this.dropLine(from, anchor, point, screen),
      quickCreate: (block, side) => this.events.quickCreate?.(block, side),
      dotAt: (point) => this.dotAt(point),
      edit: (id, at) => this.events.edit(id, at),
      ...this.labelIntents(),
      contextMenu: (screen, id, connector) => this.events.contextMenu(screen, id, connector),
      pointer: (point) => {
        this.nameTouch.move(point);
        this.events.pointer(point);
      },
      gesture: (kind) => this.events.gesture(kind),
      ...this.noticeIntents(),
    } satisfies Partial<ConstructorParameters<typeof SceneInput>[0]>;
  }

  /**
   * The intents that tell the app something: a write the board refused, and a click with the
   * comment tool (#208).
   */
  protected noticeIntents(): Pick<InputHost, "refusedWrite" | "comment"> {
    return {
      refusedWrite: () => this.events.refusedWrite?.(),
      comment: (point: Point, target: CommentTarget) => this.events.comment?.(point, target),
    };
  }

  /**
   * Takes what the pointer is over and any gesture's marks, which the peek's intent follows too.
   */
  protected internalDecorate(decorations: Decorations): void {
    this.decorations = decorations;
    this.peekHover(decorations);
    this.schedule(decorations.gesture === null ? "overlay" : "board");
  }

  /**
   * Shows resized blocks at their new place and size until the core confirms, and tells the app.
   */
  protected internalCommitReshape(drawn: readonly Reshape[], end?: GestureEnd): void {
    const changes = drawn.map((change) => this.storedReshape(change));
    for (const change of changes) {
      // A text block scaled whole stays drawn at its scale until the board answers.
      const scale = change.scale === undefined ? {} : { scale: change.scale.factor };
      const fixed = change.fixesWidth === true ? { fixesWidth: true } : {};
      const box = { x: change.x, y: change.y, w: change.w, h: change.h };
      this.glides.drop(change.id);
      this.pending.set(change.id, { ...box, ...scale, ...fixed });
    }
    this.events.reshape(changes, end);
  }

  /**
   * A reshape as the board keeps it: a collapsed card keeps its stored height, which the gestures
   * never see (`collapsedResizeHeight`, #1377); every other change is as drawn.
   */
  protected storedReshape(change: Reshape): Reshape {
    const block = this.internalBlocks.get(change.id);
    if (block === undefined || !this.peeks(change.id)) return change;
    return { ...change, h: collapsedResizeHeight(block.h, this.rectOf(block).h, change.h) };
  }

  /**
   * Shows dropped blocks where they landed until the core confirms, and tells the app.
   */
  protected internalCommitMove(
    moves: readonly { id: string; x: number; y: number }[],
    end?: GestureEnd,
  ): void {
    this.showAhead(moves);
    this.events.move(moves, end);
  }

  /**
   * Shows a held nudge's blocks where they landed until the core confirms (#1398), and tells the
   * app: as the arrow keys' nudge, or as a drop when the app hears no nudge.
   */
  protected internalCommitNudge(moves: readonly NudgeMove[]): void {
    this.showAhead(moves);
    if (this.events.nudge === undefined) this.events.move(moves);
    else this.events.nudge(moves);
  }

  /**
   * Draws moved blocks at their new places, ahead of the core, until its blocks arrive.
   */
  protected showAhead(moves: readonly { id: string; x: number; y: number }[]): void {
    for (const move of moves) {
      const block = this.internalBlocks.get(move.id);
      if (block !== undefined) {
        this.glides.drop(move.id);
        this.pending.set(move.id, { x: move.x, y: move.y, w: block.w, h: block.h });
      }
    }
  }

  /**
   * The block a press at `point` acts on: the topmost card, or a container by its grip (a
   * frame by its name band or its border). The inside of a container is board.
   */
  protected internalTarget(point: Point): string | undefined {
    return this.grippedAt(point, 0);
  }

  /**
   * The block a connector end dragged to `point` attaches to (#47): what a press takes, and a
   * frame also within CONNECT_EDGE_PIXELS of its border, a little wider than a press needs so the
   * border is easy to land on. A card inside a frame still wins; the empty middle of a frame
   * is board, so an end there is free.
   */
  protected internalConnectTarget(point: Point): string | undefined {
    return this.grippedAt(point, CONNECT_EDGE_PIXELS);
  }

  /**
   * The topmost card at `point`, else the topmost container whose grip reaches it, with each
   * grip's border band widened to at least `edgePixels` screen pixels.
   */
  protected grippedAt(point: Point, edgePixels: number): string | undefined {
    // A name pinned to its frame's visible edge sits over the cards and outside its grip (#1116).
    const pinned = this.names.pinnedNameAt(point, this.internalCamera.zoom);
    if (pinned !== undefined) return pinned;
    const zoom = this.internalCamera.zoom;
    // A kind with its own hit test (a drawing's line) is also taken just outside its box (#1954).
    const hit = this.index.hit(
      point,
      (id, inside) => (inside || this.ownHit(id)) && this.outlineTakes(id, point),
      OUTLINE_REACH / zoom,
    );
    if (hit !== undefined && this.rulesOf(hit)?.layer === 1) return hit;
    // Only blocks whose grip reaches the point can be taken by it: look as far as any reaches.
    // A grip in screen pixels reaches further in board units the further out the view is.
    const reach = this.reach;
    const scale = Math.max(1, 1 / zoom);
    const wide = edgePixels * scale;
    const area = {
      x: point.x - Math.max(reach.right * scale, wide),
      y: point.y - Math.max(reach.below * scale, wide),
      w: Math.max((reach.left + reach.right) * scale, 2 * wide),
      h: Math.max((reach.above + reach.below) * scale, 2 * wide),
    };
    let found: string | undefined;
    let order = -1;
    for (const id of this.index.query(area)) {
      const base = this.rulesOf(id)?.grip ?? null;
      const rect = this.drawnRect(id);
      if (base === null || rect === undefined) continue;
      const grip = base.edge >= edgePixels ? base : { ...base, edge: edgePixels };
      if (!gripHolds(grip, rect, point, zoom)) continue;
      const at = this.index.stack(id) ?? 0;
      if (at > order) {
        found = id;
        order = at;
      }
    }
    return found;
  }

  /**
   * Whether a block whose rectangle holds `point` takes a press there: a shape only inside its
   * outline or within 4 screen pixels of its edge (#53), every other kind anywhere.
   */
  protected override outlineTakes(id: string, point: Point): boolean {
    const block = this.internalBlocks.get(id);
    if (block === undefined) return true;
    const rect = this.drawnRect(id) ?? block;
    // A turned block (ADR-0104) is hit in its own frame: the point turned back about its middle,
    // so a press in the corner of the upright box around it misses it.
    const degrees = this.rotationOf(id);
    const local = unturnPoint(point, rect, degrees);
    const drawing = this.moduleOf(block.kind).drawing;
    if (drawing.hits === undefined) return !turns(degrees) || containsPoint(rect, local);
    const zoom = this.internalCamera.zoom;
    const reach = OUTLINE_REACH / (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
    return drawing.hits({ ...block, x: rect.x, y: rect.y, w: rect.w, h: rect.h }, local, reach);
  }

  /**
   * Whether block `id`'s kind has its own hit test, which may take a press outside its box.
   */
  protected ownHit(id: string): boolean {
    const block = this.internalBlocks.get(id);
    return block !== undefined && this.moduleOf(block.kind).drawing.hits !== undefined;
  }

  /**
   * How far a block is drawn turned now (ADR-0104), in degrees clockwise about its middle;
   * undefined for a block that is not turned or not on the board.
   */
  protected override rotationOf(id: string): number | undefined {
    return this.turning.get(id) ?? this.internalBlocks.get(id)?.rotation;
  }

  /**
   * Shows block `id` turned to `degrees` while a turn goes on (#97), or as stored again with null:
   * its sprite, its card, its outline and the connectors ending on it follow.
   */
  protected internalPreviewRotation(id: string, degrees: number | null): void {
    if (degrees === null) {
      if (!this.turning.delete(id)) return;
    } else {
      if (this.turning.get(id) === degrees) return;
      this.turning.set(id, degrees);
    }
    this.turnedBlocks.delete(id);
    this.touch(id);
    this.linesDirty = true;
    this.version++;
    this.schedule();
  }

  /**
   * Whether a turn is under way, whose angle the scene keeps showing whatever arrives (#97).
   */
  protected override turningNow(): boolean {
    return this.input.gesture === "rotate";
  }

  /**
   * The block whose turn a press at `point` starts (#97): the block that turns, selected alone and
   * free to change, when the point is on its rotate handle or just outside one of its corners.
   */
  protected internalRotateTarget(point: Point): string | undefined {
    if (
      this.internalTool !== "select" || this.internalEditing !== null ||
      this.internalSelection.length !== 1
    ) {
      return undefined;
    }
    const [id] = this.internalSelection;
    if (id === undefined || this.locked(id) || this.rulesOf(id)?.rotatable !== true) {
      return undefined;
    }
    const rect = this.drawnRect(id);
    if (rect === undefined || !(rect.w * this.internalCamera.zoom >= MIN_TURNED_SIDE)) {
      return undefined;
    }
    const box = this.handleBox(rect);
    return startsTurn(box, this.rotationOf(id) ?? 0, point, this.internalCamera.zoom)
      ? id
      : undefined;
  }

  /**
   * What a press at `point` turns together (#103): the outermost selected blocks and the middle
   * of the selection's box, when the box offers its rotate handle and the point is on it or just
   * outside one of the box's corners.
   */
  protected internalRotateGroupTarget(point: Point, asDrawn = false): GroupTurnTarget | undefined {
    const group = this.groupTurn(asDrawn);
    if (
      group === undefined ||
      !startsTurn(this.handleBox(group.box, asDrawn), 0, point, this.internalCamera.zoom)
    ) {
      return undefined;
    }
    const { box } = group;
    return { ids: group.ids, center: { x: box.x + box.w / 2, y: box.y + box.h / 2 } };
  }

  /**
   * The selection a rotate handle turns together (#103), or undefined when its box offers none:
   * several blocks selected with the select tool, nothing edited, the board writable, none of
   * the outermost locked in place, at least one of them of a kind that turns, and the box large
   * enough on screen. The box is the one the selection draws, turned blocks by the upright box
   * around them.
   */
  protected override groupTurn(
    asDrawn = false,
  ): { readonly ids: readonly string[]; readonly box: Rect } | undefined {
    if (this.internalTool !== "select" || this.internalEditing !== null || this.internalReadOnly) {
      return undefined;
    }
    // A group alone turns its members, when every one of them turns (ADR-0417 R6).
    const [only, ...rest] = this.internalSelection;
    const group = only !== undefined && rest.length === 0 ? this.membersOf(only) : [];
    const alone = group.length > 0 && group.every((id) => this.rulesOf(id)?.rotatable === true);
    if (this.internalSelection.length < 2 && !alone) return undefined;
    const facts = this.selectionFacts(asDrawn);
    if (facts.outermostLocked || !(alone || facts.outermostRotatable)) return undefined;
    const box = facts.bounds;
    if (box === undefined || !(box.w * this.internalCamera.zoom >= MIN_TURNED_SIDE)) {
      return undefined;
    }
    return { ids: alone ? group : facts.outermost, box };
  }

  /**
   * What the overlay, the handles' hit test and the rotate handle's hover read of the selection
   * (#1105): worked out once for the board as it is now and the selection, not for every frame
   * and every pointer move. An open edit works it out afresh, since the card edited grows with its
   * text without the board changing.
   */
  protected override selectionFacts(asDrawn = false): SelectionSummary {
    return this.summaries.read(
      this.version,
      {
        selection: this.internalSelection,
        selected: this.selected,
        rect: (id) => this.selectedRect(id),
        parent: (id) => this.internalBlocks.get(id)?.parent ?? null,
        locked: (id) => this.locked(id),
        rotatable: (id) => this.rulesOf(id)?.rotatable === true,
        outline: (id) => ({
          ...outlineOf(this.rulesOf(id)),
          ring: this.ringOf(id, this.internalSelection.length === 1),
        }),
      },
      this.internalEditing !== null,
      asDrawn,
    );
  }

  /**
   * A selection turn released (#103): each moved block stays drawn at its new place, and each
   * turned block at its new angle, until the core's blocks arrive; the app runs the change. With
   * no app to hear it, every block shows as stored again.
   */
  protected internalCommitRotateGroup(turn: GroupTurn, end?: GestureEnd): void {
    const rotateGroup = this.events.rotateGroup;
    if (rotateGroup === undefined) {
      for (const turned of turn.turns) this.internalPreviewRotation(turned.id, null);
      return;
    }
    for (const move of turn.moves) {
      const block = this.internalBlocks.get(move.id);
      if (block !== undefined) {
        this.glides.drop(move.id);
        this.pending.set(move.id, { x: move.x, y: move.y, w: block.w, h: block.h });
      }
    }
    rotateGroup(turn, end);
  }

  /**
   * The ids of the blocks on the board in the order they draw, the lowest first (#187): frames
   * under cards, each layer in its stacking order. The order a hit at a point that several
   * blocks cover takes the last of.
   */
  drawOrder(): string[] {
    return this.index.drawOrder();
  }

  /**
   * The buried connectors drawn among the cards' sprites below the card level (#187, ADR-0125),
   * by id: what a story checks.
   */
  buriedConnectors(): string[] {
    return [...this.between];
  }

  /**
   * Whether arranging blocks `ids` `to` where they go would move any of them, read from the
   * order and the places the scene holds (#191): false when they are already at the front (or
   * the back), or when no block overlapping them is above (or below). The Arrange rows dim on it.
   */
  arrangeMoves(ids: readonly string[], to: ArrangeTarget): boolean {
    const known = ids.filter((id) => this.internalBlocks.has(id));
    return arrangeMoves(this.index.arrangeSource(), known, [], to);
  }

  /**
   * The innermost frame holding all of `rect`, leaving out `except` and frames hiding their
   * contents: the frame a frame dropped there nests in (#144).
   */
  protected internalFrameHolding(rect: Rect, except: ReadonlySet<string>): string | undefined {
    let found: { id: string; area: number } | undefined;
    for (const id of this.index.query(rect)) {
      const drawn = this.drawnRect(id);
      if (except.has(id) || this.rulesOf(id)?.canContain !== true || drawn === undefined) continue;
      // A frame hiding its contents takes nothing dropped on it (#128).
      if (this.hiddenFrames.has(id) || !encloses(drawn, rect)) continue;
      if (found === undefined || drawn.w * drawn.h < found.area) {
        found = { id, area: drawn.w * drawn.h };
      }
    }
    return found?.id;
  }

  /**
   * The innermost frame whose inside holds `point`, leaving out `except` and frames hiding their
   * contents: the frame a card dropped there joins.
   */
  protected internalFrameAt(point: Point, except: LeftOut): string | undefined {
    let found: { id: string; area: number } | undefined;
    for (const id of this.index.query({ x: point.x, y: point.y, w: 0, h: 0 })) {
      const rect = this.drawnRect(id);
      if (except.has(id) || this.rulesOf(id)?.canContain !== true || rect === undefined) continue;
      // A frame hiding its contents takes nothing dropped on it (#128).
      if (this.hiddenFrames.has(id)) continue;
      const inside = point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y &&
        point.y <= rect.y + rect.h;
      if (inside && (found === undefined || rect.w * rect.h < found.area)) {
        found = { id, area: rect.w * rect.h };
      }
    }
    return found?.id;
  }

  /**
   * The blocks a marquee over `area` may select, where they are drawn, each with the rule that
   * selects it.
   */
  protected override *candidates(area: Rect): Iterable<MarqueeCandidate> {
    for (const id of this.index.query(area)) {
      const rules = this.rulesOf(id);
      const drawn = this.drawnRect(id);
      // A turned block is taken by its turned outline (ADR-0104).
      const degrees = this.rotationOf(id);
      const rect = drawn === undefined || !turns(degrees) ? drawn : { ...drawn, rotation: degrees };
      if (rules !== undefined && rect !== undefined) yield { id, rect, rule: rules.marquee };
    }
  }

  /**
   * The lines of the blocks near a board point for a bend drag to snap to (ADR-0198 addendum): the
   * blocks within BEND_SNAP_WINDOW screen pixels of it, at most BEND_SNAP_CAP of the nearest; none
   * with Align objects off.
   */
  protected internalBendSnapTargets(point: Point): SnapTargets | null {
    if (!this.internalAlignment) return null;
    const half = BEND_SNAP_WINDOW / this.internalCamera.zoom;
    const area = { x: point.x - half, y: point.y - half, w: half * 2, h: half * 2 };
    const rects: Rect[] = [];
    for (const id of this.index.query(area)) {
      const rect = this.drawnRect(id);
      if (rect !== undefined) rects.push(turnedBounds(rect, this.rotationOf(id)));
    }
    return new SnapTargets(nearestRects(rects, point, BEND_SNAP_CAP));
  }

  /**
   * What the snap targets read of the scene: a block's box, its turn, the block and the theme.
   */
  protected snapSource(): SnapSource {
    return {
      rect: (id: string) => this.drawnRect(id),
      rotation: (id: string) => this.rotationOf(id),
      block: this.blockOf,
      theme: this.internalTheme,
    };
  }

  /**
   * The blocks, and everything inside the frames among them, at any depth.
   */
  protected override withContents(ids: readonly string[]): string[] {
    return withContents(ids, (id) => this.children.get(id));
  }

  /**
   * A board point in the page's coordinates, as `clientX` and `clientY` read them.
   */
  toScreen(point: Point): Point {
    const box = this.app.canvas.getBoundingClientRect();
    return {
      x: box.left + (point.x - this.internalCamera.x) * this.internalCamera.zoom,
      y: box.top + (point.y - this.internalCamera.y) * this.internalCamera.zoom,
    };
  }

  /**
   * The board point under a page point, as `clientX` and `clientY` read it: `toScreen` the other
   * way round (#534).
   */
  fromScreen(client: Point): Point {
    const box = this.app.canvas.getBoundingClientRect();
    return {
      x: this.internalCamera.x + (client.x - box.left) / this.internalCamera.zoom,
      y: this.internalCamera.y + (client.y - box.top) / this.internalCamera.zoom,
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.peek.close();
    if (this.ghostTimer !== null) clearTimeout(this.ghostTimer);
    this.internalChat.dispose();
    if (this.frame !== 0) cancelAnimationFrame(this.frame);
    this.peerCursors.destroy();
    this.listening.abort();
    this.overlay.destroy();
    this.connectorLayer.destroy();
    this.flowLayer.destroy();
    this.lineLabels.destroy();
    this.names.destroy();
    this.grid.release();
    this.app.destroy(true, { children: true });
    this.pictures.clear();
  }
}
