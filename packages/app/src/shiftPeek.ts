/**
 * @module
 * Holding Shift hides the context toolbar, as in the reference whiteboard (#101), so the person can
 * see what it covers. Shift alone, held for PEEK_DELAY_MS with no editor open, hides it; releasing
 * Shift, the window losing focus or Escape shows it again. Shift used as a modifier hides nothing:
 * another key or a pointer press before the delay cancels the peek, so Shift and a click, a marquee
 * or a resize never makes the toolbar blink.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Waiting: Shift down alone, no editor
 *   Waiting --> Hidden: PEEK_DELAY_MS later
 *   Waiting --> Idle: another key, a pointer press, Shift up, blur
 *   Hidden --> Idle: Shift up, blur, Escape
 * ```
 */
import { DURATION } from "@notorious/ui/motion";
import { foreignEvent } from "./keyboard/eventOrigin.ts";

/**
 * How long Shift is held alone before the toolbar hides, in milliseconds: `duration-long-press`
 * 500 (#1794), so Shift as a modifier never makes the bar blink.
 */
export const PEEK_DELAY_MS: number = DURATION["duration-long-press"];

/**
 * What the peek needs: a timer, the toolbar to hide or show, and whether the keys are somewhere
 * other than the board (an edit open, a field, a menu or the toolbar itself).
 */
export interface PeekHost {
  later(callback: () => void, ms: number): () => void;
  peek(hidden: boolean): void;
  editing(): boolean;
}

/**
 * A peek host's timer over the page's own.
 */
export function pageLater(callback: () => void, ms: number): () => void {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
}

/**
 * The parts of a key event the peek reads.
 */
export interface PeekKey {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly repeat: boolean;
}

/**
 * The Shift peek for one board.
 */
export class ShiftPeek {
  readonly #host: PeekHost;
  #cancel: (() => void) | null = null;
  #hidden = false;

  constructor(host: PeekHost) {
    this.#host = host;
  }

  /**
   * Whether the toolbar is hidden by the peek now.
   */
  get hidden(): boolean {
    return this.#hidden;
  }

  /**
   * A key went down: Shift alone starts the wait, anything else ends it, and Escape shows the
   * toolbar again.
   */
  keydown(event: PeekKey): void {
    // A held key repeats; only the first press starts or ends anything.
    if (event.repeat) return;
    const alone = event.key === "Shift" && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (alone && !this.#host.editing() && !this.#hidden) {
      this.#stopWaiting();
      this.#cancel = this.#host.later(() => this.#hide(), PEEK_DELAY_MS);
      return;
    }
    this.#stopWaiting();
    if (event.key === "Escape") this.#show();
  }

  /**
   * A key came up: Shift shows the toolbar again.
   */
  keyup(event: Pick<PeekKey, "key">): void {
    if (event.key !== "Shift") return;
    this.#stopWaiting();
    this.#show();
  }

  /**
   * A pointer press: Shift is a modifier now, so a wait in progress is called off. A toolbar
   * already hidden stays hidden until Shift comes up.
   */
  pointerdown(): void {
    this.#stopWaiting();
  }

  /**
   * The window lost focus: Shift's release will not be heard, so the toolbar comes back now.
   */
  blur(): void {
    this.#stopWaiting();
    this.#show();
  }

  /**
   * Hears the keys, presses and focus of `target` (the window); answers what stops it.
   */
  listen(target: EventTarget): () => void {
    const down = (event: Event) => {
      // A press out of a tool's shadow root is never the board's (ADR-0566 addendum).
      if (event instanceof KeyboardEvent && !foreignEvent(event)) this.keydown(event);
    };
    const up = (event: Event) => {
      if (event instanceof KeyboardEvent) this.keyup(event);
    };
    const press = () => this.pointerdown();
    const lost = () => this.blur();
    target.addEventListener("keydown", down, true);
    target.addEventListener("keyup", up, true);
    target.addEventListener("pointerdown", press, true);
    target.addEventListener("blur", lost);
    return () => {
      target.removeEventListener("keydown", down, true);
      target.removeEventListener("keyup", up, true);
      target.removeEventListener("pointerdown", press, true);
      target.removeEventListener("blur", lost);
      this.blur();
    };
  }

  /**
   * Calls off a wait in progress.
   */
  #stopWaiting(): void {
    this.#cancel?.();
    this.#cancel = null;
  }

  /**
   * Hides the toolbar once the wait is over.
   */
  #hide(): void {
    this.#cancel = null;
    if (this.#host.editing()) return;
    this.#hidden = true;
    this.#host.peek(true);
  }

  /**
   * Shows the toolbar again if the peek hid it.
   */
  #show(): void {
    if (!this.#hidden) return;
    this.#hidden = false;
    this.#host.peek(false);
  }
}
