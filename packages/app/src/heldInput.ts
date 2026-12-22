/**
 * @module
 * Input held while a new board is not ready yet (#2053, ADR-0434 §14). From the press on New board
 * until the new board's controller has its first load, the window holds every key and every press
 * aimed at the board, in the capture phase, so none reaches the board left behind or arms one of
 * its tools. Once the new board is ready, the held input is played to it in order: a key as the
 * key it was (so `N` arms the sticky tool on the new board), a press where it was made, and the
 * letters typed after a press that opened an editor as text into that editor. Text typed into a
 * field (the title bar's name) is never held. At most `MAX_HELD` events are held; the rest are
 * dropped, never applied to a board that is not there.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Person
 *   participant Hold as InputHold
 *   participant Board as New board
 *   Person->>Hold: N, click, "cold" (board not ready)
 *   Hold->>Hold: held in order, nothing runs
 *   Board-->>Hold: ready
 *   Hold->>Board: key N, press at the point, text "cold" into the editor
 * ```
 */
import { eventOrigin, foreignEvent } from "./keyboard/eventOrigin.ts";

/**
 * The most events held for one new board.
 */
export const MAX_HELD = 200;

/**
 * How long a replay waits for an editor to take focus after a press, in milliseconds.
 */
export const FOCUS_WAIT_MS = 600;

/**
 * One held event.
 */
export type HeldInput =
  | {
    readonly kind: "key";
    readonly key: string;
    readonly code: string;
    readonly ctrlKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
  }
  | {
    readonly kind: "press";
    readonly x: number;
    readonly y: number;
    readonly button: number;
    readonly detail: number;
  };

/**
 * How held input is played to the ready board: the page's DOM in the app, a recording in tests.
 */
export interface InputPlayer {
  /**
   * Sends one key to the element with focus, as a key down and a key up.
   */
  key(held: Extract<HeldInput, { kind: "key" }>): void;
  /**
   * Presses at a point of the window: pointer down, pointer up and a click there.
   */
  press(held: Extract<HeldInput, { kind: "press" }>): void;
  /**
   * Whether the element with focus takes text.
   */
  editing(): boolean;
  /**
   * Types `text` into the element with focus.
   */
  type(text: string): void;
  /**
   * Resolves after the page has drawn what the last event did.
   */
  settle(): Promise<void>;
}

/**
 * Whether a key types a character: one character, no Control, Alt or Command.
 */
export function typesText(held: HeldInput): boolean {
  return held.kind === "key" && [...held.key].length === 1 && !held.ctrlKey && !held.metaKey &&
    !held.altKey;
}

/**
 * Whether `target` takes text of its own (a field, a text area, an editable element), whose keys
 * are never held.
 */
export function takesText(target: unknown): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Whether `target` is in the window's own chrome (the title bar), whose presses go through.
 */
function inChrome(target: unknown): boolean {
  return typeof Element !== "undefined" && target instanceof Element &&
    target.closest("[data-titlebar]") !== null;
}

/**
 * Holds input for one new board until it is ready, then plays it to it.
 */
export class InputHold {
  readonly #held: HeldInput[] = [];
  #board: string | null = null;
  #stop: (() => void) | null = null;

  /**
   * The held events, oldest first.
   */
  get held(): readonly HeldInput[] {
    return this.#held;
  }

  /**
   * Holds `held`, within the cap.
   */
  hold(held: HeldInput): void {
    if (this.#held.length < MAX_HELD) this.#held.push(held);
  }

  /**
   * Starts holding the window's keys, and its presses unless `presses` is false; answers how to
   * stop.
   */
  start(target: EventTarget = globalThis, presses = true): () => void {
    const onKey = (event: Event) => {
      if (typeof KeyboardEvent === "undefined" || !(event instanceof KeyboardEvent)) return;
      if (foreignEvent(event) || takesText(eventOrigin(event))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type !== "keydown" || event.repeat) return;
      this.hold({
        kind: "key",
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
      });
    };
    const onPress = (event: Event) => {
      if (typeof MouseEvent === "undefined" || !(event instanceof MouseEvent)) return;
      if (foreignEvent(event) || inChrome(eventOrigin(event)) || takesText(eventOrigin(event))) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type !== "click") return;
      this.hold({
        kind: "press",
        x: event.clientX,
        y: event.clientY,
        button: event.button,
        detail: event.detail,
      });
    };
    const keys = ["keydown", "keyup"] as const;
    const pressNames = presses
      ? ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick"]
      : [];
    for (const name of keys) target.addEventListener(name, onKey, true);
    for (const name of pressNames) target.addEventListener(name, onPress, true);
    const stop = () => {
      for (const name of keys) target.removeEventListener(name, onKey, true);
      for (const name of pressNames) target.removeEventListener(name, onPress, true);
    };
    this.#stop = stop;
    return stop;
  }

  /**
   * Names `board`, the board just made, as the one what is held is for. Holding goes on until
   * the board is ready and `playTo` plays it, so nothing pressed while the board loads is lost.
   */
  handTo(board: string): void {
    this.#board = board;
  }

  /**
   * Drops what is held, as when the new board could not be made.
   */
  drop(): void {
    this.#stop?.();
    this.#stop = null;
    this.#held.length = 0;
    this.#board = null;
  }

  /**
   * Plays what is held to `board` once it is ready, when it is the board it was held for; answers
   * how many events were played.
   */
  async playTo(board: string, player: InputPlayer): Promise<number> {
    if (this.#board !== board) return 0;
    // The board is ready: the window's input reaches it again, and what was held is played.
    this.#stop?.();
    this.#stop = null;
    const events = this.#held.splice(0);
    this.#board = null;
    let at = 0;
    while (at < events.length) {
      const held = events[at];
      if (held === undefined) break;
      // Letters after a press go to the editor the press opened, as one piece of text.
      if (typesText(held) && player.editing()) {
        let text = "";
        while (at < events.length && typesText(events[at] ?? held)) {
          const next = events[at];
          if (next?.kind === "key") text += next.key;
          at += 1;
        }
        player.type(text);
        continue;
      }
      if (held.kind === "key") player.key(held);
      else await this.#pressThen(player, held, events[at + 1]);
      at += 1;
      await player.settle();
    }
    return events.length;
  }

  /**
   * Presses, and when letters follow, waits for an editor to take focus so they go to it.
   */
  async #pressThen(
    player: InputPlayer,
    held: Extract<HeldInput, { kind: "press" }>,
    next: HeldInput | undefined,
  ): Promise<void> {
    player.press(held);
    if (next === undefined || !typesText(next)) return;
    const deadline = performance.now() + FOCUS_WAIT_MS;
    while (!player.editing() && performance.now() < deadline) await player.settle();
  }
}

/**
 * Resolves once `player` has an editor with focus, or after `waitMs`; answers whether it has.
 */
export async function whenEditing(player: InputPlayer, waitMs = FOCUS_WAIT_MS): Promise<boolean> {
  const deadline = performance.now() + waitMs;
  while (!player.editing() && performance.now() < deadline) await player.settle();
  return player.editing();
}

/**
 * Plays held input with the page's DOM: synthetic keys to the element with focus, presses to the
 * element at the point, and text through the browser's own insertion, so an editor's undo and its
 * changes see ordinary typing.
 */
export const DOM_PLAYER: InputPlayer = {
  key(held) {
    const target = document.activeElement ?? document.body;
    const options = { ...held, bubbles: true, cancelable: true };
    target.dispatchEvent(new KeyboardEvent("keydown", options));
    target.dispatchEvent(new KeyboardEvent("keyup", options));
  },
  press(held) {
    const target = document.elementFromPoint(held.x, held.y);
    if (target === null) return;
    const options = {
      bubbles: true,
      cancelable: true,
      clientX: held.x,
      clientY: held.y,
      button: held.button,
      detail: held.detail,
    };
    const pointer = { ...options, pointerId: 1, pointerType: "mouse", isPrimary: true };
    target.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
    target.dispatchEvent(new PointerEvent("pointerup", { ...pointer, buttons: 0 }));
    target.dispatchEvent(new MouseEvent("click", options));
  },
  editing: () => takesText(document.activeElement),
  type(text) {
    // The one way to type into a field or an editor as the person would, undo included.
    document.execCommand("insertText", false, text);
  },
  settle: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
};

/**
 * The input held for the board being made, played to it once it is loaded.
 */
export const NEW_BOARD_INPUT = new InputHold();
