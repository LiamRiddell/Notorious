/**
 * @module
 * Keeps the canvas as large as the element it fills. Pixi's `resizeTo` listens for the window's
 * `resize` alone, so an element that changes size while the window does not (a strip or a panel
 * that mounts after the board opens) left the canvas at the size the element had when the board
 * was made. A board kept at its middle then reopened off by the difference: the middle was kept
 * against one height and restored against another, in the one direction and by an amount that
 * depended on when the layout settled. A size observer on the element resizes the canvas whenever
 * the element changes, and tells the scene's owner, which keeps an opening view where it was put.
 */

/**
 * What the scene tells its owner about the canvas's size.
 */
export interface HostSizeEvents {
  /**
   * The canvas has a new size: the screen's width or height (`BoardScene.viewport`) changed.
   */
  viewport?(): void;
}

/**
 * The parts of a Pixi application the observer drives: its resize, and its renderer's resize event.
 */
export interface ResizableApplication {
  resize(): void;
  readonly renderer: { on(event: "resize", listener: () => void): unknown };
}

/**
 * A size observer as the page has one: made with the callback to call on a change, told what to
 * watch, and stopped.
 */
export interface SizeObserverClass<Host> {
  new (callback: () => void): { observe(host: Host): void; disconnect(): void };
}

/**
 * Resizes `app` to its element whenever the element changes size, and calls `redraw` and tells
 * `events` whenever the renderer's size changes, from this or from the window. Stops when `signal`
 * aborts; where the page has no size observer only the window's resize reaches it.
 */
export function followHostSize(
  app: ResizableApplication,
  host: Element,
  signal: AbortSignal,
  events: HostSizeEvents,
  redraw: () => void,
): void {
  const Observer = typeof ResizeObserver === "undefined" ? undefined : ResizeObserver;
  followSize(app, host, signal, events, redraw, Observer);
}

/**
 * `followHostSize` with the size observer handed in, and any host it can watch: what a test drives.
 */
export function followSize<Host>(
  app: ResizableApplication,
  host: Host,
  signal: AbortSignal,
  events: HostSizeEvents,
  redraw: () => void,
  Observer: SizeObserverClass<Host> | undefined,
): void {
  app.renderer.on("resize", () => {
    redraw();
    events.viewport?.();
  });
  if (Observer === undefined) return;
  const observer = new Observer(() => app.resize());
  observer.observe(host);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}
