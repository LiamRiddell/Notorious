/**
 * @module
 *
 * The board scene's camera and frame scheduling.
 */
import { canvasBoxes } from "../sceneHelpers.ts";
import { Rectangle } from "pixi.js";
import type { OutlineRing } from "../blocks/drawing.ts";
import { type Camera, clampZoom, type Point, type Rect, sameView, zoomAt } from "../camera.ts";
import {
  READABLE_PIXELS,
  READING_MS,
  readingCamera,
  readingZoom,
  revealShift,
  visibleHeight,
} from "../readingCamera.ts";
import {
  type Flight,
  flightCamera,
  isZoomMotionSettled,
  ladderFlight,
  stepZoomMotion,
  zoomNotch,
} from "../cameraMotion.ts";
import { NameLabelLayer } from "../nameLabels.ts";
import { fitCamera } from "../fitFraming.ts";
import { hiddenAtRest } from "../restingHeaders.ts";
import { contrastPolicy } from "@notorious/ui/motion";
import { ChatSeams } from "../chatSeams.ts";
import { writeGrid } from "../gridWriter.ts";
import { rectsMeet } from "../connectorDrawing.ts";
import { type FoundRing } from "../overlay/overlayTypes.ts";
import { type FileDrop, sameFileDrop } from "../fileDrop.ts";
import { inertiaInput } from "../inertiaInput.ts";
import { type PointerKind, TOUCH_REACH } from "../sceneInput.ts";
import { type ListenedElement, listenToBoard, listenToSurfaceElement } from "../sceneListeners.ts";
import { boundsOf } from "../selectionGeometry.ts";
import { gridBackground, gridColor } from "../gridBackground.ts";
import type { NavigationMode, WheelChoice } from "../wheel.ts";
import { type FramePart } from "../frameDue.ts";
import { BoardSceneReads } from "./sceneReads.ts";

/**
 * The board scene's camera, zoom, flights, found and highlighted blocks, nudges and frame scheduling.
 */
export abstract class BoardSceneCamera extends BoardSceneReads {
  protected abstract drawOverlay(): void;
  protected abstract drawPeers(cards: boolean): void;
  protected abstract highlightNames(): void;
  protected abstract render(): void;
  protected abstract reportSelection(): void;
  protected abstract ringOf(id: string, turnedOk: boolean): OutlineRing | undefined;

  /**
   * Shows the camera at once, stopping any glide or eased zoom.
   */
  setCamera(camera: Camera): void {
    // A camera that is not finite would stay broken for every later pan and zoom.
    if (!Number.isFinite(camera.x) || !Number.isFinite(camera.y) || !Number.isFinite(camera.zoom)) {
      return;
    }
    camera = { x: camera.x, y: camera.y, zoom: clampZoom(camera.zoom) };
    this.motion = null;
    this.flight = null;
    this.internalCamera = camera;
    // A drag pan's moves are what a throw reads (#1728); any other camera change stops one.
    if (this.input.gesture === "pan") this.inertia.sampleCamera(camera, performance.now());
    else this.inertia.stop();
    this.schedule();
  }

  /**
   * Listens to the board with pan inertia in the path (#1728): a press, a wheel, a pinch or a
   * key stops a throw, and letting a drag pan go asks for one.
   */
  protected override listenWithInertia(canvas: HTMLCanvasElement): void {
    // A drag pan let go carries the board on when it was thrown.
    const throwing = () => this.inertia.release(performance.now(), this.canvasMotion.inertiaMs);
    const hooks = {
      stop: () => this.inertia.stop(),
      released: () => throwing() && this.schedule(),
    };
    const input = inertiaInput(this.input, () => this.input.gesture === "pan", hooks);
    listenToBoard(canvas, input, this.listening.signal);
    const listening = { capture: true, signal: this.listening.signal };
    globalThis.addEventListener?.("keydown", hooks.stop, listening);
  }

  /**
   * Zooms by `factor` about a screen point, eased over a few frames; further calls before it
   * settles add to it.
   */
  zoomSmoothly(screen: Point, factor: number): void {
    this.inertia.stop();
    this.motion = zoomNotch(this.internalCamera, screen, factor, this.motion, this.flight?.to.zoom);
    this.flight = null;
    this.schedule();
  }

  /**
   * The zoom the camera is heading for: the eased zoom's or the glide's target, else the zoom
   * now. The zoom control shows it, so repeated presses read the level they reach (#157).
   */
  get zoomTarget(): number {
    const motion = this.motion;
    if (motion !== null && !isZoomMotionSettled(this.internalCamera, motion)) {
      return motion.targetZoom;
    }
    return this.flight?.to.zoom ?? this.internalCamera.zoom;
  }

  /**
   * Zooms one step up or down the ladder (#157) about a screen point, the middle of the screen
   * when none is given: one step past where a zoom under way is heading, so quick presses each go
   * one step further, and gliding over `duration-base` on `ease-out-soft` in log zoom from the
   * camera drawn now, so a second press mid glide never jumps (#1730). At once with reduced
   * motion; nothing at the end of the ladder.
   */
  zoomStep(direction: "in" | "out", anchor?: Point): void {
    const at = this.anchorOr(anchor);
    const timing = { now: performance.now(), duration: this.canvasMotion.baseMs };
    const flight = ladderFlight(this.internalCamera, this.zoomTarget, direction, at, timing);
    if (flight === null) return;
    this.fly(flight.to, flight.duration, at);
  }

  /**
   * `anchor` when it is a finite screen point, else the middle of the screen.
   */
  protected anchorOr(anchor: Point | undefined): Point {
    if (anchor !== undefined && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
      return anchor;
    }
    const { width, height } = this.app.screen;
    return { x: width / 2, y: height / 2 };
  }

  /**
   * Runs `work` at the start of the next frame, before the board is drawn, so what it changes
   * (others' changes handed on once a frame, #270) is drawn in that frame. Answers how to call
   * it off.
   */
  beforeFrame(work: () => void): () => void {
    this.internalBeforeFrame.push(work);
    this.schedule("tick");
    return () => {
      const at = this.internalBeforeFrame.indexOf(work);
      if (at >= 0) this.internalBeforeFrame.splice(at, 1);
    };
  }

  /**
   * Runs the work asked for before this frame; work it asks for in turn waits for the next.
   */
  protected runBeforeFrame(): void {
    if (this.internalBeforeFrame.length === 0) return;
    const due = this.internalBeforeFrame.splice(0);
    for (const work of due) work();
  }

  /**
   * Draws the board again on the next frame, after something outside the scene changed what
   * it shows (the card layer drew more cards).
   */
  /**
   * Shows where files dragged over the board from another app will land (#195): the frame they will
   * go in tinted as a dragged card's, and a dashed outline centered on the point; null clears it.
   */
  showFileDrop(drop: FileDrop | null): void {
    if (sameFileDrop(drop, this.fileDrop)) return;
    this.fileDrop = drop;
    this.version++;
    this.schedule("overlay");
  }

  redraw(): void {
    this.version++;
    this.schedule();
  }

  /**
   * Moves the view by a distance in screen pixels (the arrow keys with nothing selected).
   */
  panBy(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const { x, y, zoom } = this.internalCamera;
    this.setCamera({ x: x + dx / zoom, y: y + dy / zoom, zoom });
  }

  /**
   * Zooms by `factor` about the middle of the screen, eased (Ctrl plus and minus).
   */
  zoomBy(factor: number): void {
    this.zoomSmoothly(this.anchorOr(undefined), factor);
  }

  /**
   * Glides to a zoom level about a screen point, the middle of the screen when none is given
   * (Ctrl 0 goes to 100%).
   */
  zoomTo(zoom: number, anchor?: Point): void {
    const at = this.anchorOr(anchor);
    const target = clampZoom(zoom);
    this.fly(
      zoomAt(this.internalCamera, at, target / this.internalCamera.zoom),
      this.canvasMotion.baseMs,
      at,
    );
  }

  /**
   * Glides to show every block (Shift 1), or the selection when `selection` is true and there is
   * one (Shift 2), each with its header, inside `room` (the canvas less the chrome, #1705), or
   * the one of several rooms that shows it largest (#3978).
   */
  fit(selection = false, room?: Rect | readonly Rect[]): void {
    const ids = selection && this.internalSelection.length > 0
      ? this.internalSelection
      : [...this.internalBlocks.keys()];
    const framed = ids.flatMap((id) => {
      const block = this.internalBlocks.get(id);
      const label = block === undefined ? null : this.moduleOf(block.kind).drawing.nameLabel;
      const header = label !== null && !hiddenAtRest(label, selection);
      return block === undefined ? [] : [{ rect: this.rectOf(block), header }];
    });
    this.fly(fitCamera(framed, this.app.screen, room));
  }

  /**
   * Glides to `camera`, its zoom clamped like any camera's: how the board goes to its start
   * view (ADR-0088), over `duration-slow` (#1730), or over `duration` milliseconds when one is
   * given (a find's glide). A camera that is not finite is ignored, and a duration that is not a
   * finite time above zero glides over `duration-slow`.
   */
  glideTo(camera: Camera, duration?: number): void {
    if (!Number.isFinite(camera.x) || !Number.isFinite(camera.y) || !Number.isFinite(camera.zoom)) {
      return;
    }
    const given = duration !== undefined && Number.isFinite(duration) && duration > 0;
    const time = given ? duration : this.canvasMotion.slowMs;
    this.fly({ x: camera.x, y: camera.y, zoom: clampZoom(camera.zoom) }, time);
  }

  /**
   * Glides to `camera` as `glideTo` does and, once it has landed there, opens the peek of card
   * `id` when it is a collapsed card, so a jump to a search result shows what the card hides
   * without expanding it for anyone (#771, ADR-0189). A view moved on before the camera lands
   * opens nothing.
   */
  glideToPeek(camera: Camera, id: string, duration?: number): void {
    this.glideTo(camera, duration);
    if (Number.isFinite(camera.x) && Number.isFinite(camera.y) && Number.isFinite(camera.zoom)) {
      this.arrival.expect(id, { x: camera.x, y: camera.y, zoom: clampZoom(camera.zoom) });
    }
  }

  /**
   * Starts a glide to `camera` from the camera drawn now, over `duration-slow` unless a duration
   * is given, keeping `anchor` still when one is (a zoom step); before the first frame, and with
   * reduced motion, it jumps there instead.
   */
  protected fly(camera: Camera, duration = this.canvasMotion.slowMs, anchor?: Point): void {
    this.motion = null;
    this.inertia.stop();
    const still = this.canvasMotion.reduced || !(duration > 0);
    if (this.lastFrame === 0 || still) {
      this.flight = null;
      this.internalCamera = camera;
      this.schedule();
      return;
    }
    const start = performance.now();
    const at = anchor === undefined ? {} : { anchor: { x: anchor.x, y: anchor.y } };
    this.flight = { from: this.internalCamera, to: camera, start, duration, ...at };
    this.schedule();
  }

  /**
   * Makes an edit's text readable: when text `textSize` board units high on block `id` would
   * be under READABLE_PIXELS on screen, eases the camera over READING_MS (a jump with reduced
   * motion) towards READING_PIXELS, at most MAX_READING_ZOOM, keeping the block inside `room`
   * (the canvas less the chrome over it, the whole canvas when not given) as readingCamera.ts
   * places it (#1577). Readable text, a missing block or a size that is no size moves nothing.
   */
  readable(id: string, textSize: number, room?: Rect): void {
    this.landGlides();
    const rect = this.drawnRect(id);
    const target = readingZoom(textSize, this.internalCamera.zoom);
    if (rect === undefined || target === null) return;
    const { width, height } = this.app.screen;
    const into = room ?? { x: 0, y: 0, w: width, h: height };
    const to = readingCamera(this.internalCamera, rect, target, READABLE_PIXELS / textSize, into);
    if (to !== null) this.fly(to, READING_MS);
  }

  /**
   * Pans just enough to keep a rectangle in the page's coordinates (an edit's caret) at least
   * CARET_MARGIN pixels inside the canvas. A rectangle that is not finite moves nothing, nor does
   * one asked for while the camera flies (the zoom to read), which a pan would cut short (#1577).
   */
  override reveal(client: Rect): void {
    if (![client.x, client.y, client.w, client.h].every(Number.isFinite)) return;
    this.revealed = client;
    if (this.flight !== null) return;
    const box = this.app.canvas.getBoundingClientRect();
    // The on-screen keyboard covers the canvas's foot: the rectangle is kept above it (#233).
    const room = visibleHeight(box.top, box.height, globalThis.visualViewport ?? null);
    const dx = revealShift(client.x - box.left, client.w, box.width);
    const dy = revealShift(client.y - box.top, client.h, room);
    if (dx !== 0 || dy !== 0) this.panBy(dx, dy);
  }

  /**
   * Shows the find bar's matches (#210): each block of `ids` outlined in the find color, the
   * current one heavier, and every other block drawn faint. Null, or no ids, takes it all away.
   * The dimming is one set held here and read as each block is drawn, so it costs nothing per
   * block until a block is drawn; ids not on the board are kept, since a block may arrive.
   */
  setFound(
    found: { readonly ids: readonly string[]; readonly current: string | null } | null,
  ): void {
    const ids = found === null ? [] : found.ids.filter((id) => typeof id === "string");
    this.found = ids.length === 0 ? null : {
      ids: new Set(ids),
      current: found?.current ?? null,
    };
    this.version++;
    // The rest drawn faint is the board's to draw, the cards among it, not only the overlay's
    // rings: an overlay-only frame left the kit's cards whole until something else redrew them.
    this.schedule();
  }

  /**
   * Keeps the blocks of `ids` whole and draws every other faint (#987), as a tag highlight asks;
   * null takes it away. Nothing on the board changes, and a press still takes what is under it.
   * Ids not on the board are kept, since a block may arrive.
   */
  setHighlighted(ids: readonly string[] | null): void {
    const next = ids === null ? null : new Set(ids.filter((id) => typeof id === "string"));
    const before = this.internalHighlighted;
    const same = before === next ||
      (before !== null && next !== null && before.size === next.size &&
        [...next].every((id) => before.has(id)));
    if (same) return;
    this.internalHighlighted = next;
    this.version++;
    // The faint blocks are the board's to draw, not the overlay's.
    this.schedule();
  }

  /**
   * The blocks a tag highlight keeps whole, or null with none on (#987).
   */
  get highlighted(): ReadonlySet<string> | null {
    return this.internalHighlighted;
  }

  /**
   * Where a block or a connector is on the board as it is drawn: a block's box, or the box
   * around a connector's two ends. Undefined for neither, and for a block a frame hides.
   */
  placeOf(id: string): Rect | undefined {
    if (this.internalConcealed.has(id)) return undefined;
    const rect = this.drawnRect(id);
    if (rect !== undefined) return rect;
    const path = this.routes.paths.get(id);
    if (path === undefined) return undefined;
    const x = Math.min(path.start.x, path.end.x);
    const y = Math.min(path.start.y, path.end.y);
    return { x, y, w: Math.abs(path.end.x - path.start.x), h: Math.abs(path.end.y - path.start.y) };
  }

  /**
   * The outlines of the matches on screen: the find color around each, the current one marked.
   */
  protected foundRings(): FoundRing[] {
    const found = this.found;
    if (found === null) return [];
    const view = this.view();
    const rings: FoundRing[] = [];
    for (const id of found.ids) {
      const rect = this.placeOf(id);
      if (rect !== undefined && rectsMeet(rect, view)) {
        const radius = this.rulesOf(id)?.selectionRadius ?? 0;
        rings.push({ rect, current: id === found.current, radius, ring: this.ringOf(id, false) });
      }
    }
    return rings;
  }

  /**
   * Rings blocks `ids` in the selection color for a second, fading, as a link that went to them
   * does (#225); with reduced motion the ring stays whole until it goes. Ids not on the board
   * ring nothing.
   */
  flash(ids: readonly string[]): void {
    this.internalFlash.start(
      ids.filter((id) => typeof id === "string" && this.internalBlocks.has(id)),
    );
  }

  /**
   * Pans the least that brings blocks `ids` on screen, at least CARET_MARGIN pixels inside the
   * canvas where they fit: copies just made, or blocks just pasted. Blocks not on the board, or
   * already on screen, move nothing; a group wider than the screen shows its start.
   */
  revealBlocks(ids: readonly string[]): void {
    // Blocks gliding are shown where they land, not where they pass (#510).
    this.landGlides();
    const bounds = boundsOf(ids.flatMap((id) => this.drawnRect(id) ?? []));
    if (bounds === undefined) return;
    const camera = this.internalCamera;
    const { width, height } = this.app.screen;
    const dx = revealShift((bounds.x - camera.x) * camera.zoom, bounds.w * camera.zoom, width);
    const dy = revealShift((bounds.y - camera.y) * camera.zoom, bounds.h * camera.zoom, height);
    if (dx !== 0 || dy !== 0) this.panBy(dx, dy);
  }

  /**
   * Lets the wheel, a pinch and a middle button drag over `element` (an edit drawn over the canvas)
   * pan and zoom the board as they do over the canvas; answers the function that stops it.
   */
  listenToSurface(element: ListenedElement): () => void {
    const listening = new AbortController();
    listenToSurfaceElement(element, this.app.canvas, this.input, listening.signal);
    return () => listening.abort();
  }

  /**
   * Turns snapping a moved block's corner to the grid on or off (off by default); guides to
   * other blocks still win when both are in reach.
   */
  setSnapToGrid(enabled: boolean): void {
    this.internalSnapToGrid = enabled === true;
  }

  get snapToGrid(): boolean {
    return this.internalSnapToGrid;
  }

  /**
   * Turns lining blocks up with each other while they are moved, resized or drawn on or off (on
   * by default). Off, no guide is drawn and only the grid, while snapping is on, catches a block.
   */
  setAlignment(enabled: boolean): void {
    this.internalAlignment = enabled !== false;
  }

  get alignment(): boolean {
    return this.internalAlignment;
  }

  /**
   * Turns Precise selection on or off (#2965): on, every marquee takes only what it covers.
   */
  setPreciseSelection(on: boolean): void {
    this.input.setPreciseSelection(on);
  }

  /**
   * Turns the pen's pressure on or off (#1100): off, a line is drawn at an even pressure.
   */
  setPenPressure(on: boolean): void {
    this.input.setPressureOn(on);
  }

  /**
   * Reads the wheel as the person's device says (Preferences, Mouse or trackpad): "auto" reads
   * it from each burst of events, "mouse" and "trackpad" read every wheel as that device; the
   * wheel choice says whether a mouse wheel pans or zooms.
   */
  setNavigationMode(mode: NavigationMode, choice?: WheelChoice): void {
    this.input.setNavigationMode(mode, choice);
  }

  get navigationMode(): NavigationMode {
    return this.input.navigationMode;
  }

  /**
   * Stops the gesture under way (Escape), a held arrow nudge included, with nothing sent; true
   * when there was one.
   */
  cancelGesture(): boolean {
    return this.input.dropNudge() || this.input.cancel();
  }

  /**
   * An arrow press, or the system repeating it, nudges the selection by `dx`, `dy` board units
   * (#1398): the blocks `ids` answers (read when the nudge starts) show moved until `key` comes
   * up, the window loses focus or the board is pressed, then land as one change through the
   * `nudge` event. Escape drops it. Ignored while a pointer gesture is under way.
   */
  holdNudge(
    ids: () => readonly string[],
    dx: number,
    dy: number,
    key: string,
    repeat: boolean,
  ): void {
    this.input.nudge(ids, dx, dy, key, repeat);
  }

  /**
   * Lands a held arrow nudge now, where it shows (a nudge asked for another way, an undo, the board
   * closing); answers whether one was showing.
   */
  endNudge(): boolean {
    return this.input.endNudge();
  }

  /**
   * Whether a held arrow nudge is showing, waiting for its keys to come up (#1398).
   */
  get nudging(): boolean {
    return this.input.nudging;
  }

  /**
   * Whether a gesture is under way, so keys like undo wait for it.
   */
  get busy(): boolean {
    return this.input.busy;
  }

  /**
   * The kind of pointer the board was last used with (#233): the context toolbar keeps further
   * from a finger.
   */
  get pointerKind(): PointerKind {
    return this.internalPointerKind;
  }

  /**
   * How far a press reaches for a handle, a dot or a line's end, in screen pixels: `mouse` for a
   * mouse or a pen, TOUCH_REACH for a finger.
   */
  protected pressReach(mouse: number): number {
    return this.internalPointerKind === "touch" ? Math.max(mouse, TOUCH_REACH) : mouse;
  }

  /**
   * The agent chat's seams: the highlight of blocks it points at and the renderer's resizes.
   */
  get chat(): ChatSeams {
    return this.internalChat;
  }

  /**
   * The canvas's size in pixels, as the renderer last measured it: no layout is read. A destroyed
   * scene has none, and answers 0 by 0.
   */
  get viewport(): { readonly width: number; readonly height: number } {
    // The renderer is gone once the scene is destroyed, and its screen then cannot be read. A late
    // caller (the agent chat's strip finishing a dock as the board closes) gets an empty canvas,
    // which every reader of the size already takes for no reading.
    if (this.destroyed) return { width: 0, height: 0 };
    const { width, height } = this.app.screen;
    return { width, height };
  }

  /**
   * The block headers' layer: the keyboard's focus on a header's buttons, and their places.
   */
  get headers(): NameLabelLayer {
    return this.names;
  }

  /**
   * The color the board draws at a point of the canvas, in canvas pixels, as red, green, blue and
   * alpha from 0 to 255: what a story reads to check a style is drawn (#213). It draws the
   * board once into a one pixel texture, so it is for checks, never for a frame.
   */
  drawnColorAt(point: Point): readonly [number, number, number, number] {
    const x = Number.isFinite(point.x) ? Math.floor(point.x) : 0;
    const y = Number.isFinite(point.y) ? Math.floor(point.y) : 0;
    const { pixels } = this.app.renderer.extract.pixels({
      target: this.app.stage,
      frame: new Rectangle(x, y, 1, 1),
    });
    return [pixels[0] ?? 0, pixels[1] ?? 0, pixels[2] ?? 0, pixels[3] ?? 0];
  }

  /**
   * The rectangles on the canvas of the cards other than the selection that meet `area`, in
   * canvas pixels, at most `limit` of them: what the context toolbar weighs when it chooses a
   * side. Frames are left out, since their inside is board. One index query over a small area.
   */
  neighborsOnScreen(area: Rect, limit = 32): Rect[] {
    const { x, y, zoom } = this.internalCamera;
    const numbers = [area.x, area.y, area.w, area.h, x, y, zoom];
    if (!numbers.every(Number.isFinite) || zoom <= 0 || area.w < 0 || area.h < 0) return [];
    const board = {
      x: x + area.x / zoom,
      y: y + area.y / zoom,
      w: area.w / zoom,
      h: area.h / zoom,
    };
    const beside = (id: string) =>
      this.selected.has(id) || this.rulesOf(id)?.layer !== 1 ? undefined : this.drawnRect(id);
    return canvasBoxes(this.index.query(board), beside, this.internalCamera, limit);
  }

  /**
   * The middle of the screen, on the board: where a block added from a button goes.
   */
  center(): Point {
    const { x, y, zoom } = this.internalCamera;
    return { x: x + this.app.screen.width / zoom / 2, y: y + this.app.screen.height / zoom / 2 };
  }

  /**
   * Asks for a frame that draws `part` (#1312): the board, which draws everything; only the
   * overlay and the names' highlight (the hover), leaving the board and its cards alone; only
   * others' cursors, leaving the overlay too; or a tick that runs the frame's own steps alone.
   */
  protected override schedule(part: FramePart = "board"): void {
    this.due.ask(part);
    // A destroyed scene draws nothing again, whatever still calls it (a card unmounting late).
    if (this.frame !== 0 || this.destroyed) return;
    this.frame = requestAnimationFrame((time) => {
      // Work asked to run before this frame (the page's queued events, #270) runs while the frame
      // is still marked asked for, so what it changes is drawn in this frame, not the next.
      this.runBeforeFrame();
      this.frame = 0;
      this.animate(time);
      this.stageNext();
      this.flowStep(time);
      // What the frame draws is taken after its steps, which may owe the board; what drawing it
      // asks for in turn is owed to the next frame.
      const plan = this.due.take();
      if (plan.board) {
        this.render();
        return;
      }
      if (plan.overlay) {
        this.drawOverlay();
        this.highlightNames();
        this.reportSelection();
      }
      if (plan.peers) this.drawPeers(this.cards?.draws(this.internalCamera.zoom) === true);
      if (plan.render) this.app.render();
    });
  }

  /**
   * Moves the camera along a glide, an eased zoom, or the edge of a drag, and asks for another
   * frame while any of them goes on.
   */
  protected animate(time: number): void {
    const elapsed = this.lastFrame === 0 ? 16 : Math.min(50, Math.max(0, time - this.lastFrame));
    this.lastFrame = time;
    const before = this.internalCamera;
    let moving = false;
    if (this.inertia.moving) {
      // A throw carries the board on (#1728), stepped from the frame's time.
      this.internalCamera = this.inertia.carry(this.internalCamera, performance.now());
      moving = this.inertia.moving;
    } else if (this.flight !== null) {
      moving = this.glide(this.flight, performance.now());
    } else if (this.motion !== null) {
      this.internalCamera = stepZoomMotion(this.internalCamera, this.motion, elapsed);
      if (isZoomMotionSettled(this.internalCamera, this.motion)) this.motion = null;
      else moving = true;
      // A drag under way follows the board as it zooms under the pointer.
      this.input.refollow();
    }
    if (this.input.edgePan(elapsed)) moving = true;
    // Blocks gliding to a new place draw the board each frame until they land (#510).
    if (this.glides.size > 0) {
      this.due.ask("board");
      if (this.stepGlides()) moving = true;
    }
    if (this.stepBlockFades(performance.now())) moving = true;
    // Pictures fading in over their placeholders draw the board each frame until they are whole.
    if (this.fades.size > 0) {
      this.due.ask("board");
      if (this.stepFades()) moving = true;
    }
    // Cards folding draw the board each frame until they land (#771).
    if (this.cardFolds.size > 0) {
      this.due.ask("board");
      if (this.stepFolds()) moving = true;
    }
    // A camera that moved this frame draws the board, whatever asked for the frame. The last
    // step of a glide or an eased zoom moves it and then stops: that frame is drawn and told
    // too, or the board would stay a step behind and the chrome would hear of the move only with
    // the next change, hiding the context toolbar for no move anyone made.
    const camera = this.internalCamera;
    // A peek asked for with a glide opens once the camera has landed where the glide went.
    const arrived = this.arrival.arrive(camera, this.flight !== null || this.motion !== null);
    if (arrived !== null && this.peeks(arrived)) this.peek.show(arrived);
    // A view that moved closes the peek, which is placed for the view it opened under (#771).
    if (this.peekAt !== null && !sameView(this.peekAt, camera)) this.peek.close();
    if (camera.x !== before.x || camera.y !== before.y || camera.zoom !== before.zoom) {
      this.due.ask("board");
    }
    if (moving) {
      this.due.ask("board");
      this.schedule();
    }
  }

  // Steps the blocks entering (rule P4) and the drawings fading under the eraser; true while either goes on.
  protected stepBlockFades(now: number): boolean {
    const fading = this.enters.size > 0 || this.eraseFades.size > 0 || this.ghosts.size > 0 ||
      this.pickUps.size > 0;
    if (fading) {
      this.due.ask("board");
      this.version++;
    }
    const { entering, landed } = this.enters.step(now, this.canvasMotion.enter);
    for (const id of entering) this.touch(id);
    for (const id of landed) this.touch(id);
    this.eraseFades.step(now, this.canvasMotion, (id) => this.touch(id));
    // A ghost that finished fading out is hidden for good.
    const faded = this.ghosts.step(now, this.canvasMotion, (one) => this.touch(one));
    for (const id of faded.gone) {
      if (this.ghosts.endedAs(id) !== "removed") this.hideIfConcealed(id);
      else if (this.departed.drop(id)) this.release(id);
    }
    const lifting = this.pickUps.frame(this.preview, now, this.canvasMotion);
    const inking = this.inkFade.frame(now, this.canvasMotion, this.layers.ink);
    return this.enters.size > 0 || this.eraseFades.size > 0 || this.ghosts.size > 0 || lifting ||
      inking;
  }

  /**
   * One step of a glide (`flightCamera`); false once it has landed.
   */
  protected glide(flight: Flight, now: number): boolean {
    const step = flightCamera(flight, now, this.app.screen, this.canvasMotion.outSoft);
    this.internalCamera = step.camera;
    if (step.landed) this.flight = null;
    return !step.landed;
  }

  /**
   * The grid is the canvas host's background, moved and scaled with the camera, through a
   * stylesheet rule, never the host's own style, which would style every card again. Each part
   * is written only when it changed, so a frame that leaves the camera still writes nothing.
   */
  protected drawGrid(): void {
    const forced = this.forcedColors?.matches === true;
    const more = this.moreContrast?.matches === true || contrastPolicy.more();
    const grid = gridBackground(
      this.internalGridStyle,
      this.internalCamera,
      gridColor(forced, more),
    );
    writeGrid(this.grid, this.gridWritten, grid);
  }

  /**
   * Draws and handles the board as read-only, or as writable again (#237, ADR-0109): no handles,
   * connection dots or rotate handle, and every gesture that would change it refused, saying so.
   */
  setReadOnly(readOnly: boolean): void {
    if (readOnly === this.internalReadOnly) return;
    this.internalReadOnly = readOnly;
    this.input.refresh();
    this.version++;
    this.schedule();
  }

  /**
   * Whether the board is drawn and handled as read-only (#237).
   */
  get readOnly(): boolean {
    return this.internalReadOnly;
  }
}
