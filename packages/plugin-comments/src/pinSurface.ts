/**
 * @module
 * What the pin layer listens for on its own element (#2926): the wheel and a middle drag over it
 * move the board as over the canvas under it (the board's surface listener), except a wheel that
 * scrolls what is in an open card (its list of messages, its composer, the emoji picker), which
 * keeps it; and the keyboard coming to a pin, so the pin the person is working with is never the one
 * grouped away. The functions take the element and the hooks as plain objects, so they are tested
 * without a page.
 */

/**
 * The selector of an open thread's card, which holds what scrolls.
 */
export const CARD_SELECTOR = ".nui-comment-card-place";

/**
 * The selector of a pin's element, which names its thread.
 */
export const PIN_SELECTOR = "[data-comment-pin]";

/**
 * The part of a wheel event the layer reads.
 */
export interface LayerWheel {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

/**
 * The part of an element the layer reads: what it sits in, how far it scrolls and its selectors.
 */
export interface LayerElement {
  readonly parentElement: LayerElement | null;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  closest(selector: string): LayerElement | null;
  getAttribute(name: string): string | null;
}

/**
 * Whether `value` is an element the layer can read.
 */
export function isLayerElement(value: unknown): value is LayerElement {
  return typeof value === "object" && value !== null && "closest" in value &&
    typeof Reflect.get(value, "closest") === "function";
}

/**
 * How long after a wheel the card kept the next wheel is the same gesture, in milliseconds.
 */
export const WHEEL_LATCH_MS = 150;

/**
 * How long the status line keeps its words after pins stop being left out, in milliseconds.
 */
export const STATUS_HOLD_MS = 4_000;

/**
 * Whether a wheel is a plain vertical one over something in an open card: no Ctrl or Meta, which
 * zoom, and mostly vertical.
 */
export function inCard(wheel: LayerWheel, target: LayerElement): boolean {
  if (wheel.ctrlKey || wheel.metaKey) return false;
  return Math.abs(wheel.deltaY) > Math.abs(wheel.deltaX) && target.closest(CARD_SELECTOR) !== null;
}

/**
 * Whether a wheel keeps scrolling what is under it in an open card: it is mostly vertical, no Ctrl
 * or Meta (which zoom), and the nearest element of the card that scrolls has room to go the way the
 * wheel turns. With no room (a list at its end, a card that does not scroll) the board takes it.
 */
export function cardKeepsWheel(
  wheel: LayerWheel,
  target: LayerElement | null,
  scrolls: (element: LayerElement) => boolean,
): boolean {
  if (target === null || wheel.ctrlKey || wheel.metaKey) return false;
  if (!(Math.abs(wheel.deltaY) > Math.abs(wheel.deltaX))) return false;
  const card = target.closest(CARD_SELECTOR);
  if (card === null) return false;
  for (let at: LayerElement | null = target; at !== null; at = at.parentElement) {
    if (scrolls(at) && at.scrollHeight > at.clientHeight) {
      const room = wheel.deltaY < 0
        ? at.scrollTop > 0
        : at.scrollTop + at.clientHeight < at.scrollHeight - 1;
      if (room) return true;
    }
    if (at === card) break;
  }
  return false;
}

/**
 * The layer as it is listened to: events added and taken away.
 */
export interface LayerEvents {
  addEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | { capture: boolean },
  ): void;
  removeEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | { capture: boolean },
  ): void;
}

/**
 * What the layer's comments do with what it hears.
 */
export interface LayerHooks<Layer> {
  /**
   * Lets the board take the wheel and a middle drag over the layer; answers how to stop.
   */
  surface(element: Layer): () => void;
  /**
   * The keyboard came to the pin of a thread.
   */
  focused(id: string | null): void;
}

/**
 * A wheel event's numbers, or null for an event that is no wheel: each must be a number, and the
 * keys true or false.
 */
export function wheelOf(event: Event): LayerWheel | null {
  const deltaX: unknown = Reflect.get(event, "deltaX");
  const deltaY: unknown = Reflect.get(event, "deltaY");
  if (typeof deltaX !== "number" || typeof deltaY !== "number") return null;
  return {
    deltaX,
    deltaY,
    ctrlKey: Reflect.get(event, "ctrlKey") === true,
    metaKey: Reflect.get(event, "metaKey") === true,
  };
}

/**
 * Listens on the pin layer: the wheel that an open card keeps stops before the board's listener, in
 * the capture phase; the board takes every other wheel and a middle drag; and the keyboard coming to
 * a pin tells the comments. Answers how to stop all of it.
 */
export function listenToPinLayer<Layer extends LayerEvents>(
  layer: Layer,
  hooks: LayerHooks<Layer>,
  scrolls: (element: LayerElement) => boolean,
): () => void {
  // A wheel kept by the card keeps the rest of its gesture: a trackpad's inertia or the next notch
  // that comes within `WHEEL_LATCH_MS` of the last stays with the card at the end of its list, as the
  // browser's own scrolling holds a gesture to the scroller it began in.
  let lastKept = Number.NEGATIVE_INFINITY;
  const keep = (event: Event) => {
    const wheel = wheelOf(event);
    const target = isLayerElement(event.target) ? event.target : null;
    if (wheel === null || target === null) return;
    const now = typeof event.timeStamp === "number" ? event.timeStamp : 0;
    const latched = now - lastKept < WHEEL_LATCH_MS && inCard(wheel, target);
    if (latched || cardKeepsWheel(wheel, target, scrolls)) {
      lastKept = now;
      event.stopPropagation();
    }
  };
  const focus = (event: Event) => {
    const pin = isLayerElement(event.target) ? event.target.closest(PIN_SELECTOR) : null;
    if (pin !== null) hooks.focused(pin.getAttribute("data-comment-pin"));
  };
  layer.addEventListener("wheel", keep, { capture: true });
  layer.addEventListener("focusin", focus);
  const stop = hooks.surface(layer);
  return () => {
    stop();
    layer.removeEventListener("focusin", focus);
    layer.removeEventListener("wheel", keep, { capture: true });
  };
}
