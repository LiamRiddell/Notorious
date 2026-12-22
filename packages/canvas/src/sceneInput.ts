/**
 * @module
 * What the pointer, the wheel and the held keys do on the board, the way the reference whiteboard
 * does it. Gestures are UI input, not commands (docs/architecture/mcp.md): while blocks are dragged
 * or resized only the drawing changes, and the result is handed to the app on release, which runs
 * it as commands. The scene implements `InputHost`, so every gesture is tested with a fake one.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Press: left button on a card, a frame's name or border, or the empty board
 *   Idle --> Panning: middle button, Space or the hand tool, or a right drag
 *   Idle --> Pinching: a second finger, which ends a one-finger gesture uncommitted (#233)
 *   Pinching --> Idle: a pinching finger lifted or taken by the system
 *   Idle --> Resizing: a handle of the selection
 *   Idle --> Rotating: the rotate handle, or just outside a corner, of a block that turns
 *   Rotating --> Idle: release commits the angle, Escape cancels it
 *   Idle --> RotatingGroup: the rotate handle, or just outside a corner, of a box of several blocks
 *   RotatingGroup --> Idle: release turns and moves them as one change, Escape cancels it
 *   Idle --> Connecting: a card with the connector tool
 *   Idle --> Drawing: a shape's or a frame's add tool
 *   Drawing --> Idle: release adds the block at the drawn box, or at its own size after a click
 *   Press --> Moving: travel on a card
 *   Press --> Marquee: travel on the empty board, inside an unselected frame or on a locked block
 *   Press --> Refused: travel on a block someone else holds, with nothing free selected beside it
 *   Refused --> Idle: release changes nothing and keeps the selection
 *   Press --> Panning: a finger's travel where a mouse would draw a marquee (#233)
 *   Press --> Idle: release without travel, a click selects, or edits the block selected before
 *   Moving --> Idle: release commits the move, Escape cancels it
 *   Moving --> Moving: Alt pressed or let go switches between moving and dragging out copies
 *   Resizing --> Idle: release commits the sizes, Escape cancels them
 *   Marquee --> Idle: release keeps the selection, Escape restores the old one
 *   Panning --> Idle: release
 *   Connecting --> Idle: release on another card commits the connector
 * ```
 */
import { strokePressure } from "@notorious/model/blocks";
import { pan, type Point, zoomAt } from "./camera.ts";
import { HeldNudge } from "./heldNudge.ts";
import type { SceneGesture } from "./selectionReport.ts";
import {
  type NavigationMode,
  type WheelChoice,
  WheelClassifier,
  type WheelInput,
} from "./wheel.ts";
import { NO_DECORATIONS } from "./inputDecorations.ts";
import type { InputHost } from "./inputHost.ts";
import { finite, type Modifiers, NO_MODIFIERS, type PointerKind } from "./inputPointer.ts";
import { boardPoint, type HoverState, type InputContext, type InputState } from "./inputContext.ts";
import { type Gesture, reportedKind } from "./inputGestures.ts";
import { LongPressClock } from "./longPress.ts";
import { commitDraft, commitDraw, updateDraft, updateDraw } from "./addToolInput.ts";
import {
  commitBend,
  commitConnect,
  commitReconnect,
  updateBend,
  updateConnect,
  updateReconnect,
} from "./connectorInput.ts";
import { commitLabel, updateLabel } from "./connectorLabelInput.ts";
import {
  countHandleClick,
  doubleClickAt,
  fitToContent,
  type HandleClicks,
  openMenu,
} from "./doubleClickInput.ts";
import { hover, toolCursor, toolInUse } from "./hoverInput.ts";
import { EVEN_PRESSURE, updateErase, updateInk } from "./inkInput.ts";
import { commitLasso, commitMarquee, updateLasso, updateMarquee } from "./marqueeInput.ts";
import { commitMove, nudgeOrigins, updateMove } from "./moveInput.ts";
import { click, maybeStartDrag, pressedBadge, pressLeft } from "./pressInput.ts";
import { commitResize, updateResize } from "./resizeInput.ts";
import {
  commitRotate,
  commitRotateGroup,
  unturnGroup,
  updateRotate,
  updateRotateGroup,
} from "./rotateInput.ts";
import { edgePans, edgePanSpeed, PINCH_MIN_DISTANCE, startPan } from "./viewInput.ts";

export {
  COMMENT_CURSOR,
  COMMENT_TOOL,
  ERASE_TOOL,
  ERASER_CURSOR,
  ERASER_RADIUS,
  LASSO_TOOL,
  lockableTool,
  type Tool,
  toolAfterPlacing,
} from "./inputTools.ts";
export {
  DOT_THRESHOLD,
  DRAG_THRESHOLD,
  LONG_PRESS_MS,
  type Modifiers,
  NO_MODIFIERS,
  type PointerKind,
  pointerKindOf,
  TOUCH_DRAG_THRESHOLD,
  TOUCH_REACH,
} from "./inputPointer.ts";
export {
  type Decorations,
  NO_DECORATIONS,
  type PlacePreview,
  type SelectionGesture,
} from "./inputDecorations.ts";
export type {
  CommentTarget,
  ConnectorAnchors,
  ConnectorEnds,
  ConnectorHandle,
  GestureEnd,
  InputHost,
  LabelHit,
  LassoTaken,
  LeftOut,
  LinePreview,
  PreviewPlace,
  ReconnectPreview,
  Reshape,
  TypeScale,
} from "./inputHost.ts";
export { DRAFT_THRESHOLD, MIN_DRAFT_WIDTH } from "./addToolInput.ts";
export { CLICK_LINE } from "./connectorInput.ts";
export { MAX_INK_SAMPLES } from "./inkInput.ts";
export { LASSO_STEP, lassoChanged } from "./marqueeInput.ts";
export { toGrid } from "./moveInput.ts";
export { edgesOf } from "./resizeInput.ts";
export { EDGE_SPEED, EDGE_ZONE, edgePanSpeed } from "./viewInput.ts";

/**
 * The gestures on one board.
 */
export class SceneInput {
  readonly #host: InputHost;
  #wheel = new WheelClassifier();
  #gesture: Gesture = { kind: "none" };
  /**
   * The arrow nudge held down now (#1398): shown ahead, landing as one change on the release.
   */
  readonly #nudge = new HeldNudge();
  /**
   * What the gestures share: the modifier keys, the pointer, the pen's pressure and the rest.
   */
  readonly #state: InputState = {
    modifiers: NO_MODIFIERS,
    pointerAt: null,
    pointerKind: "mouse",
    pressure: EVEN_PRESSURE,
    pressureOn: true,
    preciseSelection: false,
    space: false,
    suppressMenu: false,
    steppedIn: false,
    eraserEnd: false,
    ghost: null,
    lastBend: null,
    lineSnap: 45,
  };
  /**
   * What the pointer is over, as the decorations last said.
   */
  readonly #hover: HoverState = {
    block: null,
    inside: null,
    line: null,
    dot: null,
    handle: null,
    measuring: null,
    measured: null,
  };
  /**
   * The press a long press may turn into a precise marquee (#162): its timer, and whether it has
   * run out with the pointer still, which a drag then reads.
   */
  readonly #longPress = new LongPressClock();
  /**
   * What the gesture functions are handed: the host, the state and the class's own ways.
   */
  readonly #context: InputContext;
  /**
   * The button whose press started the gesture under way: only its release ends the gesture.
   */
  #held = 0;
  /**
   * How many presses in a row ended as a click with the main button and the select tool, which
   * a double click needs both of its presses to be: a double click that added a block, panned
   * or dragged is not a double click on the board.
   */
  #clicks = 0;
  /**
   * The handle last pressed and let go without travel, and how many times in a row: a double
   * click on a note's top or bottom handle fits its height to its content (ADR-0087).
   */
  #handleClicks: HandleClicks | null = null;
  #cursor = "";
  /**
   * The gesture the app last heard of, so it hears of each start and end once.
   */
  #reported: SceneGesture | null = null;

  constructor(host: InputHost) {
    this.#host = host;
    this.#context = {
      host,
      state: this.#state,
      hover: this.#hover,
      longPress: this.#longPress,
      selectedOnly: { has: (id) => host.selected(id) },
      gesture: () => this.#gesture,
      set: (gesture) => this.#set(gesture),
      setCursor: (cursor) => this.#setCursor(cursor),
      move: (screen, modifiers) => this.move(screen, modifiers),
    };
  }

  /**
   * The angle Shift holds a line being drawn to, in degrees: 45, or 90 for a divider (#73).
   */
  get lineSnap(): 45 | 90 {
    return this.#state.lineSnap;
  }

  set lineSnap(degrees: 45 | 90) {
    this.#state.lineSnap = degrees;
  }

  /**
   * Takes `gesture` as the one under way and tells the app when that starts or ends one: every
   * change of gesture goes through here, so no way of ending one (a release, Escape, a lost
   * pointer, the window losing focus, a board reloaded) leaves the app thinking it still runs.
   * Any change also ends a long press under way.
   */
  #set(gesture: Gesture): void {
    this.#gesture = gesture;
    // A crosshair a long press showed goes back to what a press would do once no gesture runs.
    if (this.#longPress.end(gesture)) this.refresh();
    const kind = reportedKind(gesture);
    if (kind === this.#reported) return;
    this.#reported = kind;
    this.#host.gesture(kind);
  }

  /**
   * Takes `kind` as the pointer the board is used with, telling the host when it changes.
   */
  #setPointerKind(kind: PointerKind): void {
    if (kind === this.#state.pointerKind) return;
    this.#state.pointerKind = kind;
    this.#host.pointerKind?.(kind);
  }

  /**
   * The kind of pointer the board was last used with (#233).
   */
  get pointerKind(): PointerKind {
    return this.#state.pointerKind;
  }

  /**
   * Two fingers are on the board at screen points `first` and `second` (#233): the first time,
   * any one-finger gesture ends with nothing committed, as Escape ends it; after that the view
   * follows them, panned by their midpoint and zoomed about it by how far apart they are.
   */
  pinch(first: Point, second: Point): void {
    if (!finite(first) || !finite(second)) return;
    const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    this.#setPointerKind("touch");
    const gesture = this.#gesture;
    if (gesture.kind !== "pinch") {
      if (gesture.kind !== "none") this.cancel();
      this.#state.pointerAt = mid;
      this.#set({ kind: "pinch", mid, distance });
      return;
    }
    const host = this.#host;
    let camera = pan(host.camera(), mid.x - gesture.mid.x, mid.y - gesture.mid.y);
    // Fingers almost together say nothing about the zoom: the spread is measured from the next
    // move far enough apart.
    if (distance >= PINCH_MIN_DISTANCE && gesture.distance >= PINCH_MIN_DISTANCE) {
      camera = zoomAt(camera, mid, distance / gesture.distance);
    }
    host.setCamera(camera);
    gesture.mid = mid;
    if (distance >= PINCH_MIN_DISTANCE || gesture.distance < PINCH_MIN_DISTANCE) {
      gesture.distance = distance;
    }
    this.#state.pointerAt = mid;
  }

  /**
   * A finger of the pinch came off the board: the pinch ends where the view is, and the finger
   * left on it starts nothing until it too comes off (#233).
   */
  endPinch(): void {
    if (this.#gesture.kind !== "pinch") return;
    this.#set({ kind: "none" });
    this.#state.pointerAt = null;
  }

  /**
   * The gesture the app last heard of, or null when none runs.
   */
  get gesture(): SceneGesture | null {
    return this.#reported;
  }

  /**
   * Whether a gesture is under way.
   */
  get busy(): boolean {
    return this.#gesture.kind !== "none";
  }

  /**
   * A wheel event: a pan or a zoom, read from the device the way the reference whiteboard reads it.
   * A drag under way follows the view.
   */
  wheel(screen: Point, input: WheelInput): void {
    if (!finite(screen)) return;
    const intent = this.#wheel.classify(input);
    const host = this.#host;
    if (intent.kind === "pan") {
      host.setCamera(pan(host.camera(), -intent.dx, -intent.dy));
    } else if (intent.smooth) {
      host.zoomSmoothly(screen, intent.factor);
    } else {
      host.setCamera(zoomAt(host.camera(), screen, intent.factor));
    }
    this.#follow();
  }

  /**
   * A macOS trackpad pinch step (`gesturechange`): zooms by `factor` about `screen` through the
   * same clamped path as a Ctrl wheel pinch. A factor that is not a finite number above zero
   * changes nothing.
   */
  zoomBy(screen: Point, factor: number): void {
    if (!finite(screen) || !Number.isFinite(factor) || factor <= 0) return;
    const host = this.#host;
    host.setCamera(zoomAt(host.camera(), screen, factor));
    this.#follow();
  }

  /**
   * A button goes down: what happens depends on the button, the tool, Space and what is under
   * the pointer, and `kind`, the pointer pressed: a finger pans the empty board and opens the
   * menu with a long press (#233).
   */
  down(screen: Point, button: number, modifiers: Modifiers, kind: PointerKind = "mouse"): void {
    if (!finite(screen)) return;
    // A press lands a held nudge first: the place it showed is what the person saw (#1398).
    this.endNudge();
    const state = this.#state;
    state.modifiers = modifiers;
    state.pointerAt = screen;
    // A second button during a gesture changes nothing (#470), and a right press that
    // interrupted it opens no menu, wherever its release lands.
    if (this.#gesture.kind !== "none") {
      if (button === 2) state.suppressMenu = true;
      return;
    }
    this.#setPointerKind(kind);
    this.#held = button;
    const context = this.#context;
    const tool = toolInUse(context);
    // Panning first: the middle button, or a left press with the hand tool or Space held.
    if (button === 1 || (button === 0 && (tool === "hand" || state.space))) {
      startPan(context, screen);
      return;
    }
    if (button === 0 && pressedBadge(context, screen)) return;
    if (button === 2) {
      state.suppressMenu = false;
      const anchor = boardPoint(context, screen);
      this.#set({
        kind: "press",
        start: screen,
        button,
        anchor,
        id: undefined,
        frame: undefined,
        inside: false,
        selectedAtPress: false,
        connector: undefined,
      });
      return;
    }
    if (button === 0) pressLeft(context, screen, tool);
  }

  /**
   * The pointer moves: the gesture follows it, others see where it is, and with no gesture the
   * cursor says what a press would do.
   */
  move(screen: Point, modifiers: Modifiers, kind?: PointerKind): void {
    if (!finite(screen)) return;
    const gesture = this.#gesture;
    // A pinch follows its two fingers alone.
    if (gesture.kind === "pinch") return;
    const context = this.#context;
    this.#state.modifiers = modifiers;
    this.#state.pointerAt = screen;
    // A mouse moved after a finger takes the board back to a mouse's reach.
    if (kind !== undefined && gesture.kind === "none") this.#setPointerKind(kind);
    this.#host.pointer(boardPoint(context, screen));
    // Each gesture follows the pointer its own way; with none, the cursor says what a press does.
    switch (gesture.kind) {
      case "none":
        return hover(context, screen);
      case "press":
        return maybeStartDrag(context, gesture, screen);
      case "refused":
        return;
      case "pan":
        this.#host.setCamera(
          pan(this.#host.camera(), screen.x - gesture.last.x, screen.y - gesture.last.y),
        );
        gesture.last = screen;
        return;
      case "ink":
        return updateInk(context, gesture, [screen], [this.#state.pressure]);
      default:
        return this.#update(gesture, screen);
    }
  }

  /**
   * Draws a gesture that follows the pointer for the pointer at `screen`: each its own way.
   */
  #update(gesture: Gesture, screen: Point): void {
    const context = this.#context;
    // Each kind has its own module; a gesture that does not follow the pointer draws nothing.
    switch (gesture.kind) {
      case "connect":
        return updateConnect(context, gesture, screen);
      case "draft":
        return updateDraft(context, gesture, screen);
      case "draw":
        return updateDraw(context, gesture, screen);
      case "erase":
        return updateErase(context, gesture, screen);
      case "lasso":
        return updateLasso(context, gesture, screen);
      case "reconnect":
        return updateReconnect(context, gesture, screen);
      case "bend":
        return updateBend(context, gesture, screen);
      case "rotate":
        return updateRotate(context, gesture, screen);
      case "rotateGroup":
        return updateRotateGroup(context, gesture, screen);
      case "label":
        return updateLabel(context, gesture, screen);
      case "move":
        return updateMove(context, gesture, screen);
      case "resize":
        return updateResize(context, gesture, screen);
      case "marquee":
        return updateMarquee(context, gesture, screen);
      default:
        return;
    }
  }

  /**
   * Draws the gesture again where the pointer now is, after the view or the keys changed: a
   * text box's drawn width, a lasso's loop and a dragged label follow as a move does (#1308).
   */
  #follow(): void {
    const gesture = this.#gesture;
    const at = this.#state.pointerAt;
    if (at === null) return;
    const context = this.#context;
    if (gesture.kind === "move") updateMove(context, gesture, at);
    if (gesture.kind === "resize") updateResize(context, gesture, at);
    if (gesture.kind === "marquee") updateMarquee(context, gesture, at);
    if (gesture.kind === "draw") updateDraw(context, gesture, at);
    if (gesture.kind === "draft") updateDraft(context, gesture, at);
    if (gesture.kind === "lasso") updateLasso(context, gesture, at);
    if (gesture.kind === "label") updateLabel(context, gesture, at);
    if (gesture.kind === "reconnect" && gesture.moved) updateReconnect(context, gesture, at);
    if (gesture.kind === "bend" && gesture.moved) updateBend(context, gesture, at);
    if (gesture.kind === "rotate") updateRotate(context, gesture, at);
    if (gesture.kind === "rotateGroup") updateRotateGroup(context, gesture, at);
    if (gesture.kind === "connect" && gesture.moved) updateConnect(context, gesture, at);
  }

  /**
   * The button comes up: a click selects; a drag commits what it did. With `button`, the
   * release of any button but the one that started the gesture changes nothing (#470).
   */
  up(screen: Point, modifiers: Modifiers, button?: number): void {
    const gesture = this.#gesture;
    if (gesture.kind !== "none" && button !== undefined && button !== this.#held) return;
    // A release at a broken point still ends the gesture, where the pointer last was.
    if (!finite(screen)) screen = this.#state.pointerAt ?? { x: 0, y: 0 };
    this.#state.modifiers = modifiers;
    const host = this.#host;
    // A finger held still and lifted opens the menu where it was (#233), as a right click does.
    const menu = gesture.kind === "press" && this.#state.pointerKind === "touch" &&
      this.#longPress.heldStill(gesture);
    // The gesture ends first, so anything the commit triggers sees the board at rest.
    this.#set({ kind: "none" });
    // A still press on the handle at a stretch's middle is a click on the line, so two make the
    // double click that adds a label there (#108); a waypoint's double press removes it instead.
    const onStretch = gesture.kind === "bend" && !gesture.moved &&
      gesture.target.handle.kind === "stretch";
    const clicked = (gesture.kind === "press" && gesture.button === 0 && !menu) || onStretch;
    this.#clicks = clicked ? this.#clicks + 1 : 0;
    this.#state.steppedIn = false;
    this.#handleClicks = countHandleClick(this.#handleClicks, gesture);
    this.#commit(gesture, screen, menu);
    // Clear what the gesture drew and say again what a press here would do.
    host.decorate(NO_DECORATIONS);
    this.#forgetHover();
    hover(this.#context, screen);
  }

  /**
   * Forgets what the pointer was over, so the next hover tells the host again.
   */
  #forgetHover(): void {
    const shown = this.#hover;
    shown.block = null;
    shown.line = null;
    shown.dot = null;
    shown.handle = null;
    shown.inside = null;
  }

  /**
   * Commits what a gesture did when its button comes up at `screen`: a click, a move, a resize, a
   * marquee's selection, an added block or line, a drawing, a turn; with `menu`, a finger's long
   * press opens the menu where it was instead of clicking (#233).
   */
  #commit(gesture: Gesture, screen: Point, menu = false): void {
    const host = this.#host;
    const context = this.#context;
    if (gesture.kind === "rotate") commitRotate(context, gesture);
    if (gesture.kind === "rotateGroup") commitRotateGroup(context, gesture);
    switch (gesture.kind) {
      case "press":
        if (menu) openMenu(context, gesture.start);
        else if (gesture.button === 0) click(context, gesture);
        break;
      case "move":
        commitMove(context, gesture);
        break;
      case "resize":
        commitResize(context, gesture);
        break;
      case "marquee":
        commitMarquee(context, gesture);
        break;
      case "draft":
        commitDraft(context, gesture);
        break;
      case "ink":
        host.previewInk?.(null);
        host.ink?.(gesture.samples, host.camera().zoom);
        break;
      case "erase":
        host.previewErase?.(null);
        if (gesture.marked.size > 0) host.erase?.([...gesture.marked], gesture.path, gesture.reach);
        break;
      case "lasso":
        commitLasso(context, gesture);
        break;
      case "draw":
        // The box is cleared before the block arrives, so the two are never drawn together.
        host.decorate(NO_DECORATIONS);
        commitDraw(context, gesture);
        break;
      default:
        this.#commitLine(gesture, screen);
        break;
    }
  }

  /**
   * Commits what a gesture on a line did when its button comes up at `screen`: a dragged end, a
   * bend, a slid label or a connector drawn.
   */
  #commitLine(gesture: Gesture, screen: Point): void {
    const host = this.#host;
    const context = this.#context;
    switch (gesture.kind) {
      case "reconnect":
        commitReconnect(context, gesture);
        break;
      case "bend":
        commitBend(context, gesture);
        break;
      case "label":
        commitLabel(context, gesture);
        break;
      case "connect":
        host.previewConnector(null);
        // A block removed since the last move is no target: the end is worked out again where
        // the pointer let go, so a release never attaches to a block that is gone (#504).
        if (gesture.target !== null && host.outlined(gesture.target.block) === undefined) {
          updateConnect(context, gesture, screen);
          host.previewConnector(null);
        }
        commitConnect(context, gesture, screen);
        break;
      default:
        break;
    }
  }

  /**
   * Reads the wheel as the person's device says: "auto" from each burst of events, "mouse" or
   * "trackpad" for every wheel, and as their wheel choice says: a mouse wheel pans or zooms. An
   * unknown mode reads as "auto", and a choice left out keeps the one in use.
   */
  setNavigationMode(mode: NavigationMode, choice: WheelChoice = this.#wheel.choice): void {
    if (mode === this.#wheel.mode && choice === this.#wheel.choice) return;
    this.#wheel = new WheelClassifier(mode, choice);
  }

  /**
   * How the wheel is read now.
   */
  get navigationMode(): NavigationMode {
    return this.#wheel.mode;
  }

  /**
   * Whether a held arrow nudge is showing, waiting for its keys to come up (#1398).
   */
  get nudging(): boolean {
    return this.#nudge.active;
  }

  /**
   * An arrow press, or the system repeating it, nudges the blocks by `dx`, `dy` board units
   * (#1398): the first press takes the places of the blocks `ids` answers, each press and repeat
   * adds its step, and the blocks show there until `key` comes up, when they land as one change.
   * A fresh press of a key still counted as down lands the nudge before it, its release lost; a
   * repeat of a key whose nudge Escape dropped moves nothing. Ignored while a pointer gesture is
   * under way.
   */
  nudge(
    ids: () => readonly string[],
    dx: number,
    dy: number,
    key: string,
    repeat: boolean,
  ): void {
    const nudge = this.#nudge;
    if (this.busy || nudge.swallows(key, repeat)) return;
    if (nudge.lostRelease(key, repeat)) this.endNudge();
    if (!nudge.active) nudge.start(nudgeOrigins(this.#context, ids()));
    const shown = nudge.press(key, dx, dy);
    if (shown !== null) this.#host.preview(shown);
  }

  /**
   * A key came up, named as `heldKeyName` names it: the last held key of a nudge lands it.
   */
  releaseKey(key: string): void {
    if (this.#nudge.release(key)) this.endNudge();
  }

  /**
   * Lands the held nudge, as one change, where it shows now (a release, a blur or a press on the
   * board); answers whether one was showing.
   */
  endNudge(): boolean {
    const host = this.#host;
    const moves = this.#nudge.end((id) => host.rect(id) !== undefined);
    if (moves === null) return false;
    host.preview(null);
    if (moves.length > 0) host.commitNudge(moves);
    return true;
  }

  /**
   * Drops the held nudge with nothing sent, the blocks shown back where they are (Escape);
   * answers whether one was showing.
   */
  dropNudge(): boolean {
    if (!this.#nudge.drop()) return false;
    this.#host.preview(null);
    return true;
  }

  /**
   * The window lost focus: a held nudge lands where it shows, since that is what the person last
   * saw, every held key is forgotten, and a pointer gesture stops with nothing kept.
   */
  blurred(): void {
    this.endNudge();
    this.#nudge.forgetKeys();
    this.cancel();
  }

  /**
   * Stops the gesture under way without committing it: the blocks go back, a marquee gives back
   * the selection it replaced. True when there was a gesture to stop.
   */
  cancel(): boolean {
    const gesture = this.#gesture;
    const host = this.#host;
    this.#clicks = 0;
    if (gesture.kind === "none") return false;
    // Every preview the gesture could have drawn goes back, then what it changed in the selection.
    this.#set({ kind: "none" });
    host.preview(null);
    host.previewCopies(null);
    host.previewConnector(null);
    if (gesture.kind === "reconnect") host.previewReconnect(null);
    if (gesture.kind === "bend") host.previewBend?.(null);
    // Escape puts a dragged label back where it was (#108).
    if (gesture.kind === "label") host.previewLabel?.(gesture.connector, gesture.label, null);
    if (gesture.kind === "rotate") host.previewRotation?.(gesture.id, null);
    if (gesture.kind === "rotateGroup") unturnGroup(this.#context, gesture);
    if (gesture.kind === "ink") host.previewInk?.(null);
    if (gesture.kind === "erase") host.previewErase?.(null);
    host.decorate(NO_DECORATIONS);
    if (gesture.kind === "marquee") {
      host.showSelection(gesture.before);
      host.selectConnectors(gesture.connectorsBefore, false);
    }
    this.#forgetHover();
    if (this.#state.pointerAt !== null) hover(this.#context, this.#state.pointerAt);
    return true;
  }

  /**
   * A double click edits the label under the pointer (#67), or the block under it where it was
   * clicked (a frame by its name), or adds a label to the line under it at the place clicked; on
   * the empty board it does nothing, as in the reference whiteboard (#1887, ADR-0417). Only when
   * both of its presses were clicks with the select tool: the browser sends a double click after a
   * second press that dragged a block, after a click that added a block with its tool, and
   * after presses that panned with the hand tool or Space, none of which edits or adds.
   */
  doubleClick(screen: Point): void {
    const clicks = this.#clicks;
    const handleClicks = this.#handleClicks;
    this.#clicks = 0;
    this.#handleClicks = null;
    if (!finite(screen)) return;
    if (handleClicks !== null && handleClicks.count >= 2) {
      fitToContent(this.#context, handleClicks.handle);
      return;
    }
    // The second click already stepped into a group: the double click adds no second step.
    if (clicks < 2 || this.#state.steppedIn) return;
    doubleClickAt(this.#context, screen);
  }

  /**
   * A right click opens the menu for what a left click there would take (a card, a frame by its
   * name or border, a frame holding nothing by its inside, a selected frame's inside), or for
   * the board; not after a right drag, which panned, and never over a gesture of another
   * button, which a right press interrupted (#470).
   */
  contextMenu(screen: Point): void {
    if (!finite(screen)) return;
    if (this.#gesture.kind !== "none" && this.#held !== 2) return;
    if (this.#state.suppressMenu) {
      this.#state.suppressMenu = false;
      return;
    }
    openMenu(this.#context, screen);
  }

  /**
   * Space is held or let go: while held, a left drag pans, as in the reference whiteboard.
   */
  setSpace(held: boolean): void {
    this.#state.space = held;
    const at = this.#state.pointerAt;
    if (this.#gesture.kind === "none" && at !== null) hover(this.#context, at);
  }

  /**
   * The pen's pressure for the press or move that follows, from 0 to 1 (#167); anything else
   * reads as none.
   */
  setPressure(pressure: number): void {
    this.#state.pressure = this.#state.pressureOn ? strokePressure(pressure) : EVEN_PRESSURE;
  }

  /**
   * Turns the pen's pressure on or off (#1100, the Pen flyout's switch). Off, every sample is
   * drawn at an even pressure, as a mouse's are, whatever the device reports.
   */
  setPressureOn(on: boolean): void {
    this.#state.pressureOn = on !== false;
    if (!this.#state.pressureOn) this.#state.pressure = EVEN_PRESSURE;
  }

  /**
   * Turns Precise selection on or off (#2965): on, every marquee takes a block only when at least
   * 90 percent of it is inside, the rule of a long press's precise marquee (ADR-0103).
   */
  setPreciseSelection(on: boolean): void {
    this.#state.preciseSelection = on === true;
  }

  /**
   * Whether a pen line is being drawn, so the listeners hand over every sample the browser
   * coalesced into a move.
   */
  get inking(): boolean {
    return this.#gesture.kind === "ink";
  }

  /**
   * The samples a move coalesced, before the move itself, each with its pressure (#167).
   */
  inkSamples(screens: readonly Point[], pressures: readonly number[]): void {
    const gesture = this.#gesture;
    if (gesture.kind === "ink") updateInk(this.#context, gesture, screens, pressures);
  }

  /**
   * The modifier keys changed without the pointer moving: the gesture is drawn again, so
   * pressing Shift mid-drag locks the axis at once.
   */
  setModifiers(modifiers: Modifiers): void {
    this.#state.modifiers = modifiers;
    this.#follow();
    // Alt or Ctrl pressed or let go over the board measures or outlines a group member at once,
    // without the pointer moving (#164, #992).
    const at = this.#state.pointerAt;
    if (this.#gesture.kind === "none" && at !== null) hover(this.#context, at);
  }

  /**
   * Says whether a pen's eraser end or eraser button is in use, for the press or hover that
   * follows (#1101). A gesture under way is left as it is; only the cursor of the board changes.
   */
  setEraserEnd(on: boolean): void {
    if (on === this.#state.eraserEnd) return;
    this.#state.eraserEnd = on === true;
    if (this.#gesture.kind === "none") this.refresh();
  }

  /**
   * Draws the gesture under way again for the pointer where it is, after the view moved under
   * it (an eased zoom).
   */
  refollow(): void {
    this.#follow();
  }

  /**
   * Says again with the cursor what a press would do, after the tool changed.
   */
  refresh(): void {
    this.#cursor = "";
    this.#forgetHover();
    if (this.#gesture.kind !== "none") return;
    const context = this.#context;
    if (this.#state.pointerAt !== null) {
      hover(context, this.#state.pointerAt);
      return;
    }
    const tool = toolInUse(context);
    const cursor = tool === "hand"
      ? "grab"
      : tool === "select"
      ? "default"
      : toolCursor(context, tool);
    this.#setCursor(cursor);
  }

  /**
   * Moves the view when a drag holds the pointer near the board's edge, by the time since the
   * last frame. True while it moves, so the scene keeps drawing frames.
   */
  edgePan(elapsed: number): boolean {
    const at = this.#state.pointerAt;
    if (at === null || !edgePans(this.#gesture, this.#reported)) return false;
    const { width, height } = this.#host.viewport();
    const speedX = edgePanSpeed(at.x, width);
    const speedY = edgePanSpeed(at.y, height);
    if (speedX === 0 && speedY === 0) return false;
    const time = Number.isFinite(elapsed) ? Math.min(50, Math.max(0, elapsed)) : 0;
    this.#host.setCamera(pan(this.#host.camera(), -speedX * time, -speedY * time));
    this.#follow();
    return true;
  }

  /**
   * The pointer left the board: others stop seeing it. A gesture under way keeps going, since
   * the board holds the pointer until the button comes up.
   */
  leave(): void {
    if (this.#gesture.kind !== "none") return;
    const state = this.#state;
    const shown = this.#hover;
    this.#host.hoverReaction?.(undefined);
    state.pointerAt = null;
    this.#host.pointer(null);
    const showing = shown.block !== null || shown.inside !== null || shown.line !== null ||
      state.ghost !== null;
    if (showing) {
      shown.block = null;
      shown.line = null;
      shown.dot = null;
      shown.inside = null;
      state.ghost = null;
      this.#host.decorate(NO_DECORATIONS);
    }
  }

  /**
   * Shows `cursor` over the board, telling the host only when it changes.
   */
  #setCursor(cursor: string): void {
    if (cursor === this.#cursor) return;
    this.#cursor = cursor;
    this.#host.setCursor(cursor);
  }
}
