/**
 * @module
 * Floating emoji on the person's board (#984, ADR-0237). Sending: `FloatingSender` keeps the
 * person's count and the time of their last emoji, and refuses one sooner than FLOAT_GAP_MS.
 * Hearing: `FloatingWatcher` notes each writer's count the way the summon watcher does, and
 * answers who sent a new one since it last looked. Someone first seen sets their count without
 * showing anything, so joining a board shows no emoji sent before; only people float, and each
 * person at most once every FLOAT_GAP_MS, so a hostile writer cannot fill the screen. A `Floater`
 * is one emoji to draw: where it starts on the canvas in screen pixels, which way it drifts, and
 * the session whose color it takes.
 */
import {
  FLOAT_GAP_MS,
  type Floating,
  type FloatingEmoji,
  isFloatingEmoji,
  nextFloatCount,
} from "@notorious/protocol";
import type { PresenceEntry } from "@notorious/app/plugin";

/**
 * How far an emoji drifts sideways as it rises, at most, in pixels either way.
 */
export const FLOAT_DRIFT = 24;

/**
 * One emoji rising on the canvas: its number (unique on this board, so a list of them keys by it),
 * the emoji, where it starts in screen pixels over the canvas, its sideways drift in pixels, and
 * the session that sent it (the person's own session for their own).
 */
export interface Floater {
  readonly id: number;
  readonly emoji: FloatingEmoji;
  readonly x: number;
  readonly y: number;
  readonly drift: number;
  readonly session: string;
}

/**
 * A new emoji heard from someone: who, what and where their pointer was in board units.
 */
export interface HeardFloat {
  readonly session: string;
  readonly emoji: FloatingEmoji;
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * The sideways drift for emoji number `id`: spread over the range both ways, the same for the
 * same number, so the emoji sent one after another do not stack in one column.
 */
export function driftFor(id: number): number {
  const spread = 2 * FLOAT_DRIFT + 1;
  const step = Number.isInteger(id) ? Math.abs(id) % spread : 0;
  return (step * 17) % spread - FLOAT_DRIFT;
}

/**
 * The person's own count of emoji sent, and when the last was.
 */
export class FloatingSender {
  #count = 0;
  #sentAt = Number.NEGATIVE_INFINITY;

  /**
   * Takes an emoji to send at `now`: what presence should carry from now on, or null when the
   * last was sent less than FLOAT_GAP_MS ago (or the clock went backwards), which changes nothing.
   */
  send(emoji: FloatingEmoji, now: number): Floating | null {
    if (!Number.isFinite(now) || now < this.#sentAt || now - this.#sentAt < FLOAT_GAP_MS) {
      return null;
    }
    this.#sentAt = now;
    this.#count = nextFloatCount(this.#count);
    return { emoji, count: this.#count };
  }
}

/**
 * What the watcher keeps for each person: their last count and when they last floated one.
 */
interface Heard {
  count: number;
  at: number;
}

/**
 * Notes each writer's count and answers who has just floated an emoji.
 */
export class FloatingWatcher {
  readonly #heard = new Map<string, Heard>();

  /**
   * Takes everyone else on the board at `now`: each person whose count changed since the last
   * call and who may be heard (a person, with an emoji from the fixed set, a pointer on the board
   * and the gap kept), in the order presence lists them. Whoever left is forgotten.
   */
  heard(entries: readonly PresenceEntry[], now: number): HeardFloat[] {
    const found: HeardFloat[] = [];
    const here = new Set<string>();
    for (const entry of entries) {
      here.add(entry.session);
      const count = entry.floating?.count ?? 0;
      const before = this.#heard.get(entry.session);
      if (before === undefined) {
        this.#heard.set(entry.session, { count, at: Number.NEGATIVE_INFINITY });
        continue;
      }
      if (before.count === count) continue;
      before.count = count;
      const emoji = entry.floating?.emoji;
      if (entry.kind !== "person" || !isFloatingEmoji(emoji) || entry.cursor === null) continue;
      if (now - before.at < FLOAT_GAP_MS) continue;
      before.at = now;
      found.push({ session: entry.session, emoji, at: { x: entry.cursor.x, y: entry.cursor.y } });
    }
    for (const session of this.#heard.keys()) {
      if (!here.has(session)) this.#heard.delete(session);
    }
    return found;
  }
}
