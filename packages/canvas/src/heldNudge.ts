/**
 * @module
 * A held arrow nudge (#1398, docs/features/canvas-interactions.md, checklist items 34, 35 and 58):
 * each arrow press and each of its repeats adds its step to one offset the board shows ahead, and
 * the blocks land there as one change when the last held arrow comes up. Escape drops it with
 * nothing sent, and a blur, or a press on the board, lands it, since its end place is exactly what
 * the person last saw. Pure, so the gestures keep one and tests drive it without a board.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Held: an arrow pressed, the blocks' places taken
 *   Held --> Held: another press or a repeat adds its step
 *   Held --> Idle: the last held arrow comes up, a blur or a press: one change
 *   Held --> Dropped: Escape, nothing sent
 *   Dropped --> Idle: the dropped arrows come up, or a fresh press
 * ```
 */
import type { Rect } from "./camera.ts";

/**
 * Where a held nudge puts one block when it lands, in whole board units.
 */
export interface NudgeMove {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/**
 * The name a held key goes by, from a key event's `code` (the physical key, `ArrowRight`) or, when
 * the browser gives none, its `key`. The press and its release are matched by it, so a press and
 * a release with the same physical key always match.
 */
export function heldKeyName(code: string, key: string): string {
  return code !== "" ? code : key;
}

/**
 * One held nudge: the blocks' places when it began, how far it has gone, and the keys still down.
 */
export class HeldNudge {
  #origins: ReadonlyMap<string, Rect> | null = null;
  #offset = { x: 0, y: 0 };
  readonly #keys = new Set<string>();
  /**
   * Keys whose nudge Escape dropped while they were still down: their repeats move nothing until
   * they come up, so a key still held after Escape never starts the nudge again.
   */
  readonly #dropped = new Set<string>();

  /**
   * Whether a nudge is showing, waiting for its keys to come up.
   */
  get active(): boolean {
    return this.#origins !== null;
  }

  /**
   * How far the nudge has gone so far, in board units.
   */
  get offset(): { readonly x: number; readonly y: number } {
    return this.#offset;
  }

  /**
   * Whether a press of `key` is a repeat of a key whose nudge Escape dropped, which moves nothing.
   */
  swallows(key: string, repeat: boolean): boolean {
    if (!repeat) this.#dropped.delete(key);
    return repeat && this.#dropped.has(key);
  }

  /**
   * Whether a press of `key` means the release of an earlier press of it was never heard: a fresh
   * press, not a repeat, of a key the nudge still counts as down. The earlier nudge then lands
   * before this one starts, so each press stays one change.
   */
  lostRelease(key: string, repeat: boolean): boolean {
    return !repeat && this.#keys.has(key);
  }

  /**
   * Starts a nudge from the blocks' places now. Answers false, changing nothing, while one is
   * already showing.
   */
  start(origins: ReadonlyMap<string, Rect>): boolean {
    if (this.#origins !== null) return false;
    this.#origins = new Map(origins);
    this.#offset = { x: 0, y: 0 };
    return true;
  }

  /**
   * Adds a press of `key` by `dx`, `dy` board units and answers where each block shows now, or
   * null when no nudge is showing. A step that is not a finite number, or that would leave the
   * offset no longer finite, moves nothing.
   */
  press(key: string, dx: number, dy: number): ReadonlyMap<string, Rect> | null {
    const origins = this.#origins;
    if (origins === null) return null;
    this.#keys.add(key);
    const offset = { x: this.#offset.x + dx, y: this.#offset.y + dy };
    if (Number.isFinite(offset.x) && Number.isFinite(offset.y)) this.#offset = offset;
    return this.#shown(origins);
  }

  /**
   * Hears `key` come up: answers true when it was the last key of the nudge still down, so the
   * nudge lands now.
   */
  release(key: string): boolean {
    this.#dropped.delete(key);
    if (!this.#keys.delete(key)) return false;
    return this.#origins !== null && this.#keys.size === 0;
  }

  /**
   * Ends the nudge and answers where its blocks land, in whole units, leaving out the blocks
   * `exists` no longer finds and every block that would not move; null when none was showing.
   */
  end(exists: (id: string) => boolean): NudgeMove[] | null {
    const origins = this.#origins;
    if (origins === null) return null;
    const offset = this.#offset;
    this.#clear();
    const moves: NudgeMove[] = [];
    for (const [id, origin] of origins) {
      const x = Math.round(origin.x + offset.x);
      const y = Math.round(origin.y + offset.y);
      if (exists(id) && (x !== origin.x || y !== origin.y)) moves.push({ id, x, y });
    }
    return moves;
  }

  /**
   * Drops the nudge with nothing landing (Escape); answers whether one was showing. The keys still
   * down move nothing more until they come up.
   */
  drop(): boolean {
    if (this.#origins === null) return false;
    for (const key of this.#keys) this.#dropped.add(key);
    this.#clear();
    return true;
  }

  /**
   * Forgets every key down, as a blur does: the window will not hear them come up.
   */
  forgetKeys(): void {
    this.#keys.clear();
    this.#dropped.clear();
  }

  #clear(): void {
    this.#origins = null;
    this.#offset = { x: 0, y: 0 };
    this.#keys.clear();
  }

  #shown(origins: ReadonlyMap<string, Rect>): Map<string, Rect> {
    const { x: dx, y: dy } = this.#offset;
    const shown = new Map<string, Rect>();
    for (const [id, origin] of origins) {
      shown.set(id, { ...origin, x: origin.x + dx, y: origin.y + dy });
    }
    return shown;
  }
}
