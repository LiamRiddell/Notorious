/**
 * @module
 * Keeps a thread under its event limit as runs add to it (#3614). A run writes a step twice (when
 * it starts and when it ends) and many spoken lines, so about thirty runs would fill a thread and
 * refuse the owner's next note. This chooses which event files to delete: first each step line a
 * later line of the same step has replaced, then the oldest working lines (steps and spoken
 * words) until the thread has room again. The owner's replies, the agent's notes and every status
 * event are never chosen, so what the people said and decided stays.
 */
import type { FeedbackEvent } from "./schema.ts";
import { readStep } from "./steps.ts";

/**
 * One stored event with the name of its file.
 */
export interface NamedEvent {
  readonly event: FeedbackEvent;
  readonly name: string;
}

/**
 * The share of the limit a compaction leaves the thread at, so one compaction serves many writes.
 */
export const COMPACT_TO = 0.75;

/**
 * The file names to delete so the thread holds at most `limit * COMPACT_TO` events when that is
 * possible. `events` must be in the order the thread folds them (oldest first). Answers nothing
 * to delete when the thread is under `limit`.
 */
export function chooseCompaction(events: readonly NamedEvent[], limit: number): string[] {
  if (events.length < limit) return [];
  const target = Math.floor(limit * COMPACT_TO);
  const doomed = new Set<string>();
  // A step's earlier lines are replaced by its last one, which a reader keeps anyway.
  const lastOfStep = new Map<string, string>();
  for (const { event, name } of events) {
    if (event.kind !== "step") continue;
    const step = readStep(event.note);
    if (step !== null) lastOfStep.set(step.id, name);
  }
  for (const { event, name } of events) {
    if (event.kind !== "step") continue;
    const step = readStep(event.note);
    if (step !== null && lastOfStep.get(step.id) !== name) doomed.add(name);
  }
  // Then the oldest working lines go until the thread is at its target.
  for (const { event, name } of events) {
    if (events.length - doomed.size <= target) break;
    if ((event.kind === "step" || event.kind === "said") && !doomed.has(name)) doomed.add(name);
  }
  return [...doomed];
}
