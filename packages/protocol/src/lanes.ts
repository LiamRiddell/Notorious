/**
 * @module
 * Work lanes (docs/architecture/core.md, "Many agents on many boards"): every queue in the core
 * and the board workers takes work in three lanes, the person first, then agents, then
 * background work. A lower lane runs when the lanes above it are empty, and at least one task in
 * every ten taken comes from the lowest lane waiting, so background work always moves.
 *
 * ```mermaid
 * flowchart LR
 *   P["1. The person"] --> Q["LaneQueue.shift"]
 *   A["2. Agents"] --> Q
 *   B["3. Background"] --> Q
 *   Q -->|"highest lane waiting; every tenth from the lowest waiting"| RUN["Runs"]
 * ```
 */
import { ArgumentError, InvalidOperationError } from "@notorious/validation/errors";

/**
 * The lanes, highest first.
 */
export const LANES = Object.freeze(["person", "agent", "background"] as const);

/**
 * A lane.
 */
export type Lane = (typeof LANES)[number];

/**
 * One task in every FAIRNESS taken comes from the lowest lane waiting.
 */
export const FAIRNESS = 10;

/**
 * How many tasks each lane holds by default: past it, a task is not taken.
 */
export const MAX_LANE_TASKS = 10_000;

/**
 * A queue of tasks in lanes. Within a lane, tasks keep the order they were added in.
 */
export class LaneQueue<Task> {
  /**
   * How many tasks each lane holds at most.
   */
  readonly limit: number;
  /**
   * Each lane's tasks, each in a slot of its own so a task that is itself undefined is still
   * told apart from an empty place.
   */
  readonly #lanes: { readonly task: Task }[][] = LANES.map(() => []);
  /**
   * Where each lane's next task is, so taking one is constant time.
   */
  readonly #heads: number[] = LANES.map(() => 0);
  /**
   * Tasks taken since the last one from the lowest lane waiting.
   */
  #sinceLowest = 0;

  /**
   * A queue whose lanes each hold at most `limit` tasks; a limit that is no whole positive
   * number keeps MAX_LANE_TASKS.
   */
  constructor(limit: number = MAX_LANE_TASKS) {
    this.limit = Number.isSafeInteger(limit) && limit > 0 ? limit : MAX_LANE_TASKS;
  }

  /**
   * Adds a task to the end of its lane; answers false, adding nothing, when the lane is full.
   */
  push(lane: Lane, task: Task): boolean {
    const index = LANES.indexOf(lane);
    const queue = this.#lanes[index];
    if (queue === undefined) {
      throw new ArgumentError({
        message: `no lane named ${String(lane).slice(0, 32)}`,
        context: { argument: "lane" },
      });
    }
    if (this.#waiting(index) >= this.limit) return false;
    queue.push({ task });
    return true;
  }

  /**
   * Takes the next task, or answers undefined when every lane is empty.
   */
  shift(): Task | undefined {
    const waiting = LANES.map((_, index) => this.#waiting(index));
    const highest = waiting.findIndex((count) => count > 0);
    if (highest === -1) return undefined;
    const lowest = waiting.findLastIndex((count) => count > 0);
    // Every tenth task comes from the lowest lane waiting, when it is not the highest.
    const fair = lowest !== highest && this.#sinceLowest >= FAIRNESS - 1;
    const lane = fair ? lowest : highest;
    this.#sinceLowest = lane === lowest ? 0 : this.#sinceLowest + 1;
    return this.#take(lane);
  }

  /**
   * How many tasks wait, in every lane or in one.
   */
  size(lane?: Lane): number {
    if (lane !== undefined) return this.#waiting(LANES.indexOf(lane));
    return LANES.reduce((total, _, index) => total + this.#waiting(index), 0);
  }

  /**
   * Drops every task.
   */
  clear(): void {
    LANES.forEach((_, index) => {
      this.#lanes[index] = [];
      this.#heads[index] = 0;
    });
    this.#sinceLowest = 0;
  }

  #waiting(index: number): number {
    return (this.#lanes[index]?.length ?? 0) - (this.#heads[index] ?? 0);
  }

  #take(index: number): Task {
    const lane = this.#lanes[index] ?? [];
    const head = this.#heads[index] ?? 0;
    const slot = lane[head];
    // Only a lane with a task waiting is taken from, so an empty slot means a broken queue.
    if (slot === undefined) {
      throw new InvalidOperationError({ message: "no task waits in that lane" });
    }
    // A lane is compacted once half of it has been taken, so it never grows without end.
    if (head + 1 >= 1_024 && head + 1 >= lane.length / 2) {
      this.#lanes[index] = lane.slice(head + 1);
      this.#heads[index] = 0;
    } else {
      this.#heads[index] = head + 1;
    }
    return slot.task;
  }
}
