/// <reference lib="dom" />
/**
 * @module
 * Reduced motion for a play (#1724): `withReducedMotion` chooses Reduce motion On in the shared
 * motion policy (ADR-0412), which tells every board at once as the setting does, and puts the
 * choice it found back afterwards, even when the play fails.
 */
import { motionPolicy } from "@notorious/ui/motion";

/**
 * Runs `task` with motion reduced, then with the Reduce motion choice it found.
 */
export async function withReducedMotion(task: () => Promise<void>): Promise<void> {
  const before = motionPolicy.choice();
  motionPolicy.choose("on");
  try {
    await task();
  } finally {
    motionPolicy.choose(before);
  }
}
