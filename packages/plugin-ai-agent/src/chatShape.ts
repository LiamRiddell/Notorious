/**
 * @module
 * The chat's shape machine (agent chat step 4, docs/features/agent-chat.md sections 2 and 3.1): which
 * of the four shapes the one chat has now, and where each request takes it. It is pure: it reads the
 * state and an event and answers the next state with the guards applied, so the layer, the commands
 * and the tests all go through the same rules and none of them draws anything.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Closed
 *   Closed --> Bar: board shown
 *   Bar --> Closed: board left
 *   Bar --> Floating: expand
 *   Floating --> Bar: collapse
 *   Bar --> Docked: dock
 *   Floating --> Docked: dock, or board left
 *   Docked --> Floating: float [on a board]
 *   Docked --> Bar: close [on a board]
 *   Closed --> Docked: open [no canvas]
 *   Docked --> Closed: close [no canvas]
 *   Floating --> FullScreen: full screen
 *   Docked --> FullScreen: full screen
 *   Closed --> FullScreen: open [narrow, no canvas]
 *   FullScreen --> Floating: exit [came from floating]
 *   FullScreen --> Docked: exit [came from docked]
 *   FullScreen --> Bar: close [on a board]
 *   FullScreen --> Closed: close [no canvas]
 * ```
 *
 * The rules the diagram does not draw: docking is not offered below `bp-narrow`, floating is not
 * offered without a canvas, leaving full screen returns to the shape it came from when the screen
 * offers it, and a docked chat that a narrowing window cannot keep becomes floating on a board and
 * full screen elsewhere, then returns when the window widens.
 */

/**
 * The five places the chat can be: not drawn, the bar at rest, the floating panel, the column at
 * the window's end and the whole area under the title bar.
 */
export const CHAT_SHAPES = Object.freeze(
  ["closed", "bar", "floating", "docked", "fullScreen"] as const,
);

/**
 * One of the chat's shapes.
 */
export type ChatShape = (typeof CHAT_SHAPES)[number];

/**
 * The shapes a person or an agent can ask to open into, as the `app.chat.open` command names them.
 */
export const OPEN_SHAPES = Object.freeze(["bar", "floating", "docked", "full_screen"] as const);

/**
 * One shape `app.chat.open` takes.
 */
export type OpenShape = (typeof OPEN_SHAPES)[number];

/**
 * Whether the screen under the chat has a canvas: a board does, Home and Settings do not.
 */
export type ChatScreen = "board" | "plain";

/**
 * Where the chat is, and what the machine remembers to answer the next request.
 */
export interface ShapeState {
  readonly shape: ChatShape;
  readonly screen: ChatScreen;
  /**
   * Whether the window is narrower than `bp-narrow`, where nothing docks.
   */
  readonly narrow: boolean;
  /**
   * The shape full screen was entered from, which leaving it returns to when the screen offers it.
   */
  readonly cameFrom: ChatShape | null;
  /**
   * The shape the chat last had on a board, which a return to a board restores (section 2.3).
   */
  readonly boardShape: "bar" | "floating" | "docked";
  /**
   * Whether a narrowing window took the dock away, so a widening one gives it back.
   */
  readonly returnDocked: boolean;
  /**
   * Whether the board hides its chrome (presenting, or hidden controls): no bar and no panel.
   */
  readonly hidden: boolean;
}

/**
 * The state a window starts with: nothing drawn, no screen with a canvas yet.
 */
export const INITIAL_SHAPE_STATE: ShapeState = Object.freeze({
  shape: "closed",
  screen: "plain",
  narrow: false,
  cameFrom: null,
  boardShape: "bar",
  returnDocked: false,
  hidden: false,
});

/**
 * What a person, an agent or the window asks of the machine.
 */
export type ShapeEvent =
  | { readonly kind: "toggle" }
  | { readonly kind: "open"; readonly shape?: OpenShape | undefined }
  | { readonly kind: "close" }
  | { readonly kind: "leave" }
  | { readonly kind: "expand" }
  | { readonly kind: "collapse" }
  | { readonly kind: "dock" }
  | { readonly kind: "float" }
  | { readonly kind: "fullScreen" }
  | { readonly kind: "screen"; readonly screen: ChatScreen }
  | { readonly kind: "narrow"; readonly narrow: boolean }
  | { readonly kind: "hidden"; readonly hidden: boolean };

/**
 * Why a request was refused, by name: floating and the bar need a canvas, docking needs room, and
 * a request the shape cannot take (exit full screen with none open) is `nothingToDo`.
 */
export type ShapeRefusal = "needsCanvas" | "tooNarrow" | "nothingToDo";

/**
 * Where the keyboard goes when a request has been applied: into the composer, back to where it was
 * before the chat took it, or nowhere in particular.
 */
export type ShapeFocus = "composer" | "back" | "none";

/**
 * What a request came to.
 */
export interface ShapeOutcome {
  readonly state: ShapeState;
  /**
   * Whether the shape changed, which is what draws a transition.
   */
  readonly changed: boolean;
  readonly refusal: ShapeRefusal | null;
  readonly focus: ShapeFocus;
}

/**
 * Whether `shape` is one a screen offers (section 2.2): a board offers the bar, the panel, the
 * column and full screen; a screen with no canvas offers the column, full screen and closed, and
 * below `bp-narrow` nothing docks.
 */
export function shapeOffered(shape: ChatShape, screen: ChatScreen, narrow: boolean): boolean {
  if (shape === "closed") return screen === "plain";
  if (shape === "docked") return !narrow;
  if (shape === "fullScreen") return true;
  return screen === "board";
}

/**
 * The shape a chat opens into when the request names none: floating on a board, the column on a
 * screen with no canvas, and full screen where nothing docks.
 */
export function defaultOpenShape(screen: ChatScreen, narrow: boolean): ChatShape {
  if (screen === "board") return "floating";
  return narrow ? "fullScreen" : "docked";
}

/**
 * The shape the chat rests in on `screen`: the bar on a board, nothing elsewhere.
 */
export function restingShape(screen: ChatScreen): ChatShape {
  return screen === "board" ? "bar" : "closed";
}

/**
 * The result of a request that changes nothing.
 */
function unchanged(state: ShapeState, refusal: ShapeRefusal | null = null): ShapeOutcome {
  return { state, changed: false, refusal, focus: "none" };
}

/**
 * The state after moving to `shape`, remembering what the next request needs: the board's shape,
 * where full screen came from, and that a request made on purpose ends any waiting return.
 */
function moved(state: ShapeState, shape: ChatShape, explicit = true): ShapeState {
  const boardShape = state.screen === "board" &&
      (shape === "bar" || shape === "floating" || shape === "docked")
    ? shape
    : state.boardShape;
  const cameFrom = shape === "fullScreen"
    ? (state.shape === "fullScreen" ? state.cameFrom : state.shape)
    : null;
  return {
    ...state,
    shape,
    boardShape,
    cameFrom,
    returnDocked: explicit ? false : state.returnDocked,
  };
}

/**
 * The outcome of moving to `shape`: a refusal when the screen does not offer it, else the new
 * state, with the keyboard in the composer when the chat opens and back where it was when it closes.
 */
function goTo(state: ShapeState, shape: ChatShape): ShapeOutcome {
  if (!shapeOffered(shape, state.screen, state.narrow) && shape !== "closed") {
    const refusal: ShapeRefusal = shape === "docked" ? "tooNarrow" : "needsCanvas";
    return unchanged(state, refusal);
  }
  if (shape === state.shape) return unchanged(moved(state, shape));
  const opening = shape === "floating" || shape === "docked" || shape === "fullScreen";
  const closing = shape === "bar" || shape === "closed";
  const focus: ShapeFocus = opening ? "composer" : closing ? "back" : "none";
  return { state: moved(state, shape), changed: true, refusal: null, focus };
}

/**
 * The shape full screen returns to: the one it came from when the screen offers it, else the
 * screen's default.
 */
function exitFullScreenShape(state: ShapeState): ChatShape {
  const from = state.cameFrom;
  const back = from !== null && from !== "fullScreen" && from !== "closed" &&
    shapeOffered(from, state.screen, state.narrow);
  if (back && from !== null) return from;
  return state.screen === "board" ? "floating" : defaultOpenShape(state.screen, state.narrow);
}

/**
 * The open shape a request names, as a machine shape.
 */
function shapeOfOpen(shape: OpenShape): ChatShape {
  return shape === "full_screen" ? "fullScreen" : shape;
}

/**
 * Ctrl+J and the title bar button: from rest it opens the chat, from open it collapses (a board)
 * or closes (a screen with no canvas) and gives the keyboard back.
 */
function toggled(state: ShapeState): ShapeOutcome {
  const rest = restingShape(state.screen);
  if (state.shape === "closed" || (state.shape === "bar" && state.screen === "board")) {
    return goTo(state, defaultOpenShape(state.screen, state.narrow));
  }
  return goTo(state, rest);
}

/**
 * Escape from inside the chat: floating collapses to the bar, full screen exits, and the column
 * and the bar only give the keyboard back.
 */
function left(state: ShapeState): ShapeOutcome {
  if (state.shape === "floating") return goTo(state, "bar");
  if (state.shape === "fullScreen") return goTo(state, exitFullScreenShape(state));
  if (state.shape === "docked" || state.shape === "bar") {
    return { state, changed: false, refusal: null, focus: "back" };
  }
  return unchanged(state, "nothingToDo");
}

/**
 * The full screen request: into full screen from an open or resting shape, and out of it when it
 * is open already.
 */
function fullScreened(state: ShapeState): ShapeOutcome {
  if (state.shape === "fullScreen") return goTo(state, exitFullScreenShape(state));
  return goTo(state, "fullScreen");
}

/**
 * The dock request, from the bar, the panel, full screen or closed.
 */
function docked(state: ShapeState): ShapeOutcome {
  return goTo(state, "docked");
}

/**
 * The float request, which needs a canvas under it.
 */
function floated(state: ShapeState): ShapeOutcome {
  return goTo(state, "floating");
}

/**
 * The expand request: the bar grows into the panel; from closed it opens as `open` does; from any
 * other shape it is already as open as it gets.
 */
function expanded(state: ShapeState): ShapeOutcome {
  if (state.shape === "bar") return goTo(state, "floating");
  if (state.shape === "closed") return goTo(state, defaultOpenShape(state.screen, state.narrow));
  return unchanged(state);
}

/**
 * The screen changing under the chat (section 2.3): the bar goes with the board, a floating panel
 * docks when the canvas goes, and a docked column or full screen stays; coming back to a board the
 * chat rests as the bar, or floats where it was floating when it left.
 */
function screenChanged(state: ShapeState, screen: ChatScreen): ShapeOutcome {
  if (screen === state.screen) return unchanged(state);
  const next: ShapeState = { ...state, screen };
  if (screen === "plain") {
    if (state.shape === "bar") return goToQuietly(next, "closed");
    if (state.shape === "floating") {
      return goToQuietly(next, next.narrow ? "fullScreen" : "docked");
    }
    return { state: next, changed: false, refusal: null, focus: "none" };
  }
  if (state.shape === "closed") return goToQuietly(next, "bar");
  if (state.shape === "docked" && state.boardShape === "floating") {
    return goToQuietly(next, "floating");
  }
  return { state: next, changed: false, refusal: null, focus: "none" };
}

/**
 * A move the window makes on its own (the screen changed, the window narrowed): no focus moves.
 */
function goToQuietly(state: ShapeState, shape: ChatShape): ShapeOutcome {
  const outcome = goTo({ ...state }, shape);
  return {
    ...outcome,
    state: { ...outcome.state, returnDocked: state.returnDocked },
    focus: "none",
  };
}

/**
 * The window crossing `bp-narrow`: a docked chat becomes floating on a board and full screen
 * elsewhere, and returns when the window widens.
 */
function narrowed(state: ShapeState, narrow: boolean): ShapeOutcome {
  if (narrow === state.narrow) return unchanged(state);
  const next: ShapeState = { ...state, narrow };
  if (narrow && state.shape === "docked") {
    const shape = state.screen === "board" ? "floating" : "fullScreen";
    const quiet = goToQuietly({ ...next, returnDocked: true }, shape);
    return { ...quiet, state: { ...quiet.state, returnDocked: true } };
  }
  const returning = !narrow && state.returnDocked &&
    (state.shape === "floating" || state.shape === "fullScreen");
  if (returning) {
    const quiet = goToQuietly(next, "docked");
    return { ...quiet, state: { ...quiet.state, returnDocked: false } };
  }
  return { state: next, changed: false, refusal: null, focus: "none" };
}

/**
 * The board hiding its chrome (presenting, hidden controls): a docked or full screen chat
 * collapses to the bar first, and the bar and the panel are not drawn while it is hidden.
 */
function hiddenChanged(state: ShapeState, hidden: boolean): ShapeOutcome {
  if (hidden === state.hidden) return unchanged(state);
  const next: ShapeState = { ...state, hidden };
  const collapses = hidden && state.screen === "board" &&
    (state.shape === "docked" || state.shape === "fullScreen");
  return collapses ? goToQuietly(next, "bar") : unchanged(next);
}

/**
 * The close request: the bar on a board, nothing elsewhere.
 */
function closed(state: ShapeState): ShapeOutcome {
  return goTo(state, restingShape(state.screen));
}

/**
 * What the state is after `event`, with the guards of section 3.1 applied. A request the screen or
 * the window does not offer is refused by name and changes nothing.
 */
export function reduceShape(state: ShapeState, event: ShapeEvent): ShapeOutcome {
  // One case for each request: a person's or an agent's, then the window's own.
  switch (event.kind) {
    case "toggle":
      return toggled(state);
    case "open":
      return goTo(
        state,
        event.shape === undefined
          ? defaultOpenShape(state.screen, state.narrow)
          : shapeOfOpen(event.shape),
      );
    case "close":
      return closed(state);
    case "collapse":
      return closed(state);
    case "leave":
      return left(state);
    case "expand":
      return expanded(state);
    case "dock":
      return docked(state);
    case "float":
      return floated(state);
    case "fullScreen":
      return fullScreened(state);
    case "screen":
      return screenChanged(state, event.screen);
    case "narrow":
      return narrowed(state, event.narrow);
    case "hidden":
      return hiddenChanged(state, event.hidden);
  }
}
