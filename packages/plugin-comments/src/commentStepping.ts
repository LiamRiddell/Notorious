/**
 * @module
 * Stepping from one comment thread to the next by keyboard (#1907): the threads in reading order,
 * top to bottom and then start to end by pin position, and which one a step from the open thread
 * reaches, wrapping at either end. Nothing here touches the page, so every part is tested alone.
 *
 * ```mermaid
 * flowchart LR
 *   THREADS["Threads and their pins"] --> ORDER["readingOrder: top to bottom, then left to right"]
 *   ORDER --> STEP["stepThread from the open thread"]
 *   STEP -->|"a thread to open"| OPEN["Glide if offscreen, open, announce"]
 *   STEP -->|"none"| NONE["Say there are none"]
 * ```
 */
import type { Point } from "@notorious/app/plugin";

/**
 * A thread and where its pin sits on the board.
 */
export interface SteppedThread {
  readonly id: string;
  readonly point: Point;
}

/**
 * Which way a step goes: 1 for the next thread, -1 for the previous.
 */
export type StepDirection = 1 | -1;

/**
 * Where a step landed: the thread (null when none can be reached), its place in the whole
 * reading order and the length of that order, and whether the step wrapped past an end.
 */
export interface Step {
  readonly id: string | null;
  readonly index: number;
  readonly count: number;
  readonly wrap: "start" | "end" | "none";
}

/**
 * The threads in reading order: top to bottom by pin, then start to end, then by id so two pins
 * in one place always come in the same order. A pin whose place is not a number goes last.
 */
export function readingOrder(threads: readonly SteppedThread[]): SteppedThread[] {
  // Compared, never subtracted: two pins with no place would otherwise be Infinity less Infinity.
  const place = (value: number) => Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
  const compare = (first: number, second: number) => first < second ? -1 : first > second ? 1 : 0;
  return [...threads].sort((first, second) =>
    compare(place(first.point.y), place(second.point.y)) ||
    compare(place(first.point.x), place(second.point.x)) ||
    (first.id < second.id ? -1 : first.id > second.id ? 1 : 0)
  );
}

/**
 * The thread a step from `current` reaches among `reachable` (a subset of `order`, the unread
 * ones or all of them). `current` may be a thread not in `reachable` (one just read) or no thread
 * at all (null: a step starts from the near end). Past the last thread a step wraps to the
 * first, and before the first to the last, and says which. With nothing reachable the answer has
 * no thread.
 */
export function stepThread(
  order: readonly SteppedThread[],
  reachable: ReadonlySet<string>,
  current: string | null,
  direction: StepDirection,
): Step {
  const count = order.length;
  const at = current === null ? -1 : order.findIndex((thread) => thread.id === current);
  const from = at < 0 ? (direction === 1 ? -1 : count) : at;
  const found = (index: number, wrap: Step["wrap"]): Step => ({
    id: order[index]?.id ?? null,
    index,
    count,
    wrap,
  });
  for (let index = from + direction; index >= 0 && index < count; index += direction) {
    const id = order[index]?.id;
    if (id !== undefined && reachable.has(id)) return found(index, "none");
  }
  // Past the end: wrap around to the far end, the open thread itself last of all.
  const start = direction === 1 ? 0 : count - 1;
  for (let index = start; index >= 0 && index < count; index += direction) {
    const id = order[index]?.id;
    if (id !== undefined && reachable.has(id) && id !== current) {
      return found(index, direction === 1 ? "start" : "end");
    }
  }
  const only = at >= 0 && current !== null && reachable.has(current);
  return only ? found(at, direction === 1 ? "start" : "end") : found(-1, "none");
}
