/**
 * @module
 * The server's rate limit on floating emoji (#984, ADR-0237). A writer's presence carries the last
 * emoji it floated and a count; each presence message replaces the writer's whole entry, so the
 * gate decides what the entry keeps. A change the writer makes sooner than FLOAT_GAP_MS after
 * the last one it was allowed leaves the earlier emoji in place, so a client that ignores the gap
 * cannot make everyone's screen fill, and an agent never floats one: it has no pointer to rise from.
 */
import { FLOAT_GAP_MS, type Floating } from "@notorious/protocol";

/**
 * What a writer's entry keeps after a presence message, and when it last floated an emoji.
 */
export interface GatedFloating {
  readonly floating: Floating | undefined;
  readonly floatedAt: number;
}

/**
 * Decides the emoji a writer's entry holds. `previous` is what the entry held and `floatedAt` when
 * it last accepted a new one, `next` what the message carries and `now` the time. An agent's
 * entry never holds one. A message without one clears it. The same emoji and count again is no
 * change. A different one is taken at once the first time and then only FLOAT_GAP_MS after the
 * last one taken; sooner than that the entry keeps `previous`.
 */
export function gateFloating(
  kind: "person" | "agent",
  previous: Floating | undefined,
  next: Floating | undefined,
  floatedAt: number,
  now: number,
): GatedFloating {
  if (kind !== "person" || next === undefined) return { floating: undefined, floatedAt };
  if (previous !== undefined && previous.emoji === next.emoji && previous.count === next.count) {
    return { floating: previous, floatedAt };
  }
  // A clock that went backwards or reads no number counts as too soon, so it cannot open the gate.
  if (!Number.isFinite(now) || now < floatedAt || now - floatedAt < FLOAT_GAP_MS) {
    return { floating: previous, floatedAt };
  }
  return { floating: next, floatedAt: now };
}
