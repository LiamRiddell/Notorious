/**
 * @module
 * One open board's floating emoji (#984, ADR-0237), as the presence plugin's board part keeps
 * them: the last one the person sent, which their presence carries, and the ones others just
 * floated, each handed to the emoji layer rising from where its sender's pointer is on this
 * screen. Nothing is written to the board.
 */
import type { Floating, FloatingEmoji } from "@notorious/protocol";
import {
  type BoardPartHost,
  boardToScreen,
  type Point,
  type PresenceEntry,
} from "@notorious/app/plugin";
import { driftFor, type Floater, FloatingSender, FloatingWatcher } from "./floatingEmoji.ts";

/**
 * Where the floats show each emoji that starts rising.
 */
export type FloatShow = (floater: Floater) => void;

/**
 * The floating emoji of one open board.
 */
export class BoardFloats {
  readonly #host: BoardPartHost;
  readonly #show: FloatShow;
  readonly #sender = new FloatingSender();
  readonly #watcher = new FloatingWatcher();
  #floating: Floating | null = null;
  #floaters = 0;

  constructor(host: BoardPartHost, show: FloatShow) {
    this.#host = host;
    this.#show = show;
  }

  /**
   * The last emoji the person floated, as their presence carries it, or null before any.
   */
  get floating(): Floating | null {
    return this.#floating;
  }

  /**
   * Floats `emoji` from the person's pointer for everyone on the board, and on their own screen:
   * presence carries it. Refused as "too_soon" when the last was sent less than FLOAT_GAP_MS ago.
   */
  float(emoji: FloatingEmoji): "too_soon" | null {
    const sent = this.#sender.send(emoji, this.#host.now());
    if (sent === null) return "too_soon";
    this.#floating = sent;
    this.#host.send();
    const camera = this.#host.camera();
    if (camera === null) return null;
    const pointer = this.#host.pointer();
    const viewport = this.#host.viewport();
    const own = pointer === null
      ? { x: viewport.width / 2, y: viewport.height / 2 }
      : boardToScreen(camera, pointer);
    this.#rise(emoji, own, this.#host.self().session);
    return null;
  }

  /**
   * Starts the emoji others just floated rising from where their pointers are on this screen.
   */
  heard(others: readonly PresenceEntry[]): void {
    const camera = this.#host.camera();
    if (camera === null) return;
    for (const heard of this.#watcher.heard(others, this.#host.now())) {
      this.#rise(heard.emoji, boardToScreen(camera, heard.at), heard.session);
    }
  }

  /**
   * Hands the layer one emoji to draw rising from `start`, a screen point over the canvas.
   */
  #rise(emoji: FloatingEmoji, start: Point, session: string): void {
    if (!Number.isFinite(start.x) || !Number.isFinite(start.y)) return;
    this.#floaters += 1;
    const id = this.#floaters;
    this.#show({ id, emoji, x: start.x, y: start.y, drift: driftFor(id), session });
  }
}
