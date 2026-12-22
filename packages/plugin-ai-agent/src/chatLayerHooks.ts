/**
 * @module
 * What keeps the chat layer in step with its window (agent chat step 4): the window's size, the
 * screen kind, the transition a change of shape runs, the keyboard's moves, the end strip, the
 * bottom inset the bar and the panel register, and the keys of a screen with no board. Each is one
 * hook with one job, so the layer reads as a list of what it keeps true.
 */
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { focusBoard, type ScreenFrame, type WindowDockPort } from "@notorious/app/plugin";
import { SIZE, SPACING } from "@notorious/ui";
import { motionPolicy } from "@notorious/ui/motion";
import {
  type ChatBoard,
  chatBoardFor,
  chatBoardsVersion,
  subscribeChatBoards,
} from "./chatBoards.ts";
import { type ChatRect, type ChatWindow } from "./chatGeometry.ts";
import { type ChatMotionTargets } from "./chatMotion.ts";
import { ChatTransitionDriver, shapeToDraw } from "./chatTransitions.ts";
import { type ChatShape } from "./chatShape.ts";
import { type ChatSnapshot, type ChatStore } from "./chatStore.ts";
import { afterNextLayout, ChatStripKeeper } from "./chatStrip.ts";

/**
 * The size a window with no screen (a server render, a test) is taken to have.
 */
const SERVER_WIDTH = 1280;
const SERVER_HEIGHT = 800;

/**
 * The part of a page the direction is read from.
 */
export interface DirectionRoot {
  readonly documentElement: { readonly dir: string };
}

/**
 * The part of the page's attribute observer the layer uses, so a test can stand in for it.
 */
export interface DirectionObserverMaker {
  new (callback: () => void): {
    observe(target: object, options: { attributes: true; attributeFilter: string[] }): void;
    disconnect(): void;
  };
}

/**
 * Whether `root` is written right to left, read now; false where there is no page. Only the exact
 * word `rtl` counts.
 */
export function directionOf(root: DirectionRoot | null): boolean {
  return root !== null && root.documentElement.dir === "rtl";
}

/**
 * Calls `onChange` when the page's `dir` changes, and answers how to stop. The language is written
 * to `dir` after the first draw (`showLanguage`), so a layer that read it once drew the docked
 * column on the wrong side of the window (#3117). A page with no observer is never told.
 */
export function watchDirection(
  onChange: () => void,
  root: DirectionRoot | null = typeof document === "undefined" ? null : document,
  make: DirectionObserverMaker | null = typeof MutationObserver === "undefined"
    ? null
    : MutationObserver,
): () => void {
  if (root === null || make === null) return () => {};
  const observer = new make(onChange);
  observer.observe(root.documentElement, { attributes: true, attributeFilter: ["dir"] });
  return () => observer.disconnect();
}

/**
 * Whether the page is written right to left, read now; false where there is no page.
 */
export function pageIsRightToLeft(): boolean {
  return directionOf(typeof document === "undefined" ? null : document);
}

/**
 * Whether the page is written right to left, drawn again when the language changes its direction.
 */
export function usePageIsRightToLeft(): boolean {
  return useSyncExternalStore(watchDirection, pageIsRightToLeft, () => false);
}

/**
 * The window's size now, drawn again when it is resized.
 */
export function useWindowSize(): { readonly width: number; readonly height: number } {
  const width = useSyncExternalStore(
    subscribeResize,
    () => globalThis.innerWidth,
    () => SERVER_WIDTH,
  );
  const height = useSyncExternalStore(
    subscribeResize,
    () => globalThis.innerHeight,
    () => SERVER_HEIGHT,
  );
  return { width, height };
}

/**
 * Calls `listener` when the window is resized.
 */
function subscribeResize(listener: () => void): () => void {
  globalThis.addEventListener("resize", listener);
  return () => globalThis.removeEventListener("resize", listener);
}

/**
 * The window as the placement reads it.
 */
export function chatWindow(size: { readonly width: number; readonly height: number }): ChatWindow {
  return { width: size.width, height: size.height, titleBar: SIZE["topbar-height"] };
}

/**
 * Whether a width is narrower than `bp-narrow`, where nothing docks.
 */
export function isNarrow(width: number): boolean {
  return width < SIZE["bp-narrow"];
}

/**
 * Tells the machine which kind of screen is on show, whether the window is narrow and whether the
 * board hides its chrome, before the first draw and on every change, so the chat never flashes in a
 * shape the screen does not offer.
 */
export function useChatEnvironment(
  store: ChatStore,
  environment: {
    readonly screen: "board" | "plain";
    readonly narrow: boolean;
    readonly hidden: boolean;
  },
): void {
  const { screen, narrow, hidden } = environment;
  useLayoutEffect(() => {
    store.setNarrow(narrow);
    store.setScreen(screen);
    store.setHidden(hidden);
  }, [store, screen, narrow, hidden]);
}

/**
 * The board whose id the frame names, drawn again when a board registers or leaves.
 */
export function useChatBoard(frame: ScreenFrame | null): ChatBoard | null {
  useSyncExternalStore(subscribeChatBoards, chatBoardsVersion, chatBoardsVersion);
  return chatBoardFor(frame === null ? null : frame.board);
}

/**
 * What a transition runs on, and where from and to.
 */
export interface TransitionInput {
  readonly store: ChatStore;
  readonly snapshot: ChatSnapshot;
  readonly targets: () => ChatMotionTargets | null;
  readonly rectOf: (shape: ChatShape) => ChatRect | null;
}

/**
 * Runs the transition of each change of shape once, and answers the shape the layout is drawn in
 * while it runs (`shapeToDraw`, `chatTransitions.ts`): a chat that is leaving a larger shape keeps
 * that shape drawn, from the very render that carries the change, until its exit ends, and a new
 * request ends the running transition first (the store's `onHurry`). Null is the store's own shape.
 */
export function useChatTransition(input: TransitionInput): ChatShape | null {
  const { store, snapshot } = input;
  const [lingering, setLingering] = useState<ChatShape | null>(null);
  // The id of the last change whose transition was started: until it is, the render that carries a
  // change keeps the old shape's parts drawn for the exit to read.
  const [started, setStarted] = useState(0);
  const inputs = useRef(input);
  inputs.current = input;
  const driver = useRef<ChatTransitionDriver | null>(null);
  if (driver.current === null) {
    driver.current = new ChatTransitionDriver({
      targets: () => inputs.current.targets(),
      rectOf: (shape) => inputs.current.rectOf(shape),
      reduced: () => motionPolicy.reduced(),
      setStarted,
      setLingering,
    }, store);
  }
  useEffect(() => store.onHurry(() => driver.current?.hurry()), [store]);
  // A chat that goes away mid transition takes its animations with it.
  useEffect(() => () => driver.current?.dispose(), []);
  const pending = snapshot.change;
  const changeId = pending?.id ?? 0;
  useLayoutEffect(() => {
    const change = inputs.current.snapshot.change;
    if (change !== null) driver.current?.begin(change);
  }, [changeId]);
  return shapeToDraw(pending, started, lingering, motionPolicy.reduced());
}

/**
 * Moves the keyboard when the machine asks: into the composer, remembering where it was, or back
 * to where it was before the chat took it, and to the board when that is gone.
 */
export function useChatFocus(
  store: ChatStore,
  snapshot: ChatSnapshot,
  host: RefObject<HTMLElement | null>,
  field: RefObject<HTMLTextAreaElement | null>,
): void {
  const requestId = snapshot.focus?.id ?? 0;
  useLayoutEffect(() => {
    const request = store.snapshot().focus;
    if (request === null) return;
    const inside = host.current?.contains(document.activeElement) === true;
    if (request.to === "composer") {
      if (!inside && document.activeElement instanceof HTMLElement) {
        store.rememberFocus(document.activeElement);
      }
      field.current?.focus({ preventScroll: true });
      return;
    }
    if (!inside) return;
    const back = store.returnFocus;
    store.rememberFocus(null);
    if (back !== null && back.isConnected) back.focus({ preventScroll: true });
    else if (!focusBoard(document)) field.current?.blur();
  }, [requestId]);
}

/**
 * What to do about the strip: nothing while a board's frame is missing for a moment and a hold is
 * wanted, else hold at the width (which releases at 0).
 */
export function stripPlan(width: number, pending: boolean): "skip" | "hold" {
  return pending && width > 0 ? "skip" : "hold";
}

/**
 * Keeps the docked column's hold on the end strip true to the shape: held at the column's width
 * while docked, through the board on screen or the window's port, and given back otherwise and when
 * the layer unmounts. A change of shape animates the strip unless motion is reduced; a width that
 * changes while the person drags does not.
 */
export function useChatStrip(
  port: WindowDockPort,
  want: {
    readonly width: number;
    readonly board: ChatBoard | null;
    readonly changeId: number;
    /**
     * A board is on screen but its frame is not published for a moment (the next board is drawing):
     * the hold is kept as it is, since asking now would fall to the window's port and move the layout.
     */
    readonly pending: boolean;
    /**
     * Changes when the board's frame does, so a hold the board refused while it drew is asked again.
     */
    readonly retryKey: string;
  },
): void {
  // A refusal after the layout wait bumps the count, which runs the effect again.
  const [retries, retry] = useReducer((count: number) => count + 1, 0);
  const keeper = useRef<ChatStripKeeper | null>(null);
  if (keeper.current === null) keeper.current = new ChatStripKeeper(port, afterNextLayout, retry);
  const seen = useRef(0);
  const refusedKey = keeper.current.keyFor(want.retryKey);
  useEffect(() => () => keeper.current?.strip.release(false), []);
  useEffect(() => {
    if (stripPlan(want.width, want.pending) === "skip") return;
    const animate = want.changeId !== seen.current && !motionPolicy.reduced();
    keeper.current?.ask(want.width, want.board, animate);
  }, [want.width, want.board, want.changeId, want.pending, refusedKey, retries]);
  useEffect(() => {
    seen.current = want.changeId;
  }, [want.changeId]);
}

/**
 * Registers the bar's or the panel's rectangle with the board's insets while it is drawn, so the
 * zoom card, the minimap and the banners keep clear of it; taken back when it is not drawn.
 */
export function useChatInset(
  frame: ScreenFrame | null,
  rect: ChatRect | null,
): void {
  const insets = frame?.insets ?? null;
  const origin = frame?.canvas ?? null;
  const left = rect === null || origin === null ? null : rect.x - origin.x;
  const top = rect === null || origin === null ? null : rect.y - origin.y;
  const width = rect?.w ?? null;
  const height = rect?.h ?? null;
  useEffect(() => {
    if (insets === null || left === null || top === null || width === null || height === null) {
      return;
    }
    insets.register("chat", { rect: { x: left, y: top, w: width, h: height }, edge: "bottom" });
    return () => insets.register("chat", null);
  }, [insets, left, top, width, height]);
}

/**
 * How far above the window's foot the toast stack's toasts rest so they clear `rect`, the bar's or
 * the panel's place in the window, by `chrome-gap`, in pixels; none with the chat not drawn there.
 * The stack rests at the higher of this and its own place above the board's foot (toastRoom.ts), so
 * a board with room below the chat is not raised for nothing.
 */
export function toastClear(rect: ChatRect | null, windowHeight: number): number {
  if (rect === null) return 0;
  const clear = windowHeight - rect.y + SPACING["chrome-gap"];
  return Number.isFinite(clear) ? Math.max(0, Math.round(clear)) : 0;
}

/**
 * What `holdToastClear` writes on: the element the toast stack is, with the style it takes custom
 * properties through.
 */
export interface ToastStackHost {
  readonly style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): void;
  };
}

/**
 * The property that raises the toast stack, which only the stack reads.
 */
export const TOAST_CLEAR = "--toast-clear";

/**
 * Writes `--toast-clear` on the toast stack, `clear` pixels, until the returned function takes it
 * off. It is written on the stack and never on the page's root element: a custom property changed on
 * the root makes the browser recalculate the style of every element in the document, which cost the
 * chat's expand 35 ms over 6,000 elements (#3169). The stack is made when the first toast is, and a
 * page that is reset makes a new one, so `watch` is kept for the whole hold: it calls `onChange`
 * when the page gains an element, and each time the stack found is not the one written on, the
 * property moves to it. A `clear` of 0 writes nothing and watches nothing.
 */
export function holdToastClear(
  clear: number,
  find: () => ToastStackHost | null,
  watch: (onChange: () => void) => () => void,
): () => void {
  if (!(clear > 0)) return () => {};
  let written: ToastStackHost | null = null;
  const place = () => {
    const stack = find();
    // No stack yet, or the one already written on: nothing to do.
    if (stack === null || stack === written) return;
    // A different stack (the first was replaced): the property moves to it.
    written?.style.removeProperty(TOAST_CLEAR);
    stack.style.setProperty(TOAST_CLEAR, `${clear}px`);
    written = stack;
  };
  place();
  const stopWatching = watch(place);
  return () => {
    stopWatching();
    written?.style.removeProperty(TOAST_CLEAR);
    written = null;
  };
}

/**
 * Raises the toast stack over the bar or the panel while it is drawn at the foot of the window
 * (design specification 4.10.1), through `--toast-clear` on the stack, and puts it back when it is
 * not.
 */
export function useToastClear(rect: ChatRect | null, windowHeight: number): void {
  const clear = toastClear(rect, windowHeight);
  useEffect(() =>
    holdToastClear(
      clear,
      () => document.querySelector<HTMLElement>("[data-toast-stack]"),
      (onChange) => {
        const observer = new MutationObserver(onChange);
        observer.observe(document.body, { childList: true });
        return () => observer.disconnect();
      },
    ), [clear]);
}

/**
 * The keys of a screen with no board, where the shortcut dispatcher is not listening: Ctrl+J opens
 * and closes the docked chat. On a board the command's own key does it, so this listens only here.
 */
export function usePlainScreenKeys(plain: boolean, run: (command: string) => void): void {
  useEffect(() => {
    if (!plain) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const main = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
      if (!main || event.key.toLowerCase() !== "j") return;
      event.preventDefault();
      run("app.chat.toggle");
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [plain, run]);
}
