/**
 * @module
 * Pins on one element drawn as one: the pure rules. Many threads on one element used to fan out
 * along its edge and stack thirty pins; now they are one pin that shows how many, and its card lists
 * the threads, newest first. Pure, so the grouping is tested without a page.
 */
import type { FeedbackView } from "../schema.ts";
import type { PinState } from "./placement.ts";

/**
 * Who writes the notes that end a thread (see `commit.ts`).
 */
const COMMIT_NOTE_AUTHOR = "dev-loop";

/**
 * A pin that has a place: its thread, its number, and the key of the element's corner it sits at.
 */
export interface PlacedPin {
  readonly id: string;
  readonly number: number;
  readonly where: string;
}

/**
 * Two or more pins on one element: the key of the place, and their thread ids, newest first.
 */
export interface PinGroup {
  readonly key: string;
  readonly ids: readonly string[];
}

/**
 * The count a grouped pin shows is cut here, so the number always fits the pin.
 */
export const GROUP_COUNT_LIMIT = 99;

/**
 * Groups the pins that share a place. A place with one pin makes no group. Members are the newest
 * thread first (the highest number), and the groups come in the order their newest member is
 * first met, so a pass over the same pins always gives the same groups.
 */
export function groupPins(pins: readonly PlacedPin[]): readonly PinGroup[] {
  const byPlace = new Map<string, PlacedPin[]>();
  for (const pin of pins) {
    const members = byPlace.get(pin.where);
    if (members === undefined) byPlace.set(pin.where, [pin]);
    else members.push(pin);
  }
  const groups: PinGroup[] = [];
  for (const [key, members] of byPlace) {
    if (members.length < 2) continue;
    // Equal numbers (a hostile list) keep their given order, so the lead never flips between passes.
    const ordered = [...members].sort((first, second) => second.number - first.number);
    groups.push({ key, ids: ordered.map((pin) => pin.id) });
  }
  return groups;
}

/**
 * The words a grouped pin shows: how many threads, never wider than the pin.
 */
export function groupCountLabel(count: number): string {
  const whole = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return whole > GROUP_COUNT_LIMIT ? `${GROUP_COUNT_LIMIT}+` : String(whole);
}

/**
 * The state a grouped pin shows: work in progress wins, then a thread waiting for the person, then
 * a thread still open, then a ready one; it is closed only when every thread in it is.
 */
export function groupState(states: readonly PinState[]): PinState {
  for (const wanted of ["working", "waiting", "open", "ready"] as const) {
    if (states.includes(wanted)) return wanted;
  }
  return "closed";
}

/**
 * True when a thread has reached its end and its place in a group list can be folded away: the
 * owner closed it, or the loop's last note on it says it committed or reverted its change and the
 * owner has said nothing since.
 */
export function concluded(view: FeedbackView): boolean {
  if (view.status === "dismissed") return true;
  let ended = -1;
  let spoke = -1;
  view.history.forEach((entry, index) => {
    const note = entry.kind === "noted" && entry.by === COMMIT_NOTE_AUTHOR;
    if (note && /^(Committed|Reverted)\b/.test(entry.text)) {
      ended = index;
    } else if (entry.kind === "replied" && entry.by === "owner") {
      spoke = index;
    }
  });
  return ended >= 0 && ended > spoke;
}
