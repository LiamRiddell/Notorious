/**
 * @module
 * Holds a rail flyout on screen while it leaves (design specification 4.3.2 motion, fiveStars 02):
 * when the board store closes the flyout, the rail keeps drawing it for `duration-swap` with
 * `data-flyout-closing` on the rail, so the kit amendments' exit motion can run toward the rail,
 * and then lets it go. The store already says it is closed, so keys, presses outside and the
 * tooltip read it as closed at once; the closing flyout takes no press. A new flyout opened
 * meanwhile replaces it at once, and under reduced motion it goes at once.
 */
import { useEffect, useState } from "react";
import { DURATION } from "@notorious/ui";
import { motionPolicy } from "@notorious/ui/motion";

/**
 * How long a closing flyout stays to leave, in milliseconds: the kit's `duration-swap`.
 */
export const FLYOUT_EXIT_MS: number = DURATION["duration-swap"];

/**
 * What the rail draws: the open flyout, or the one leaving, and whether it is leaving.
 */
export interface DrawnFlyout<Open> {
  readonly flyout: Open | null;
  readonly closing: boolean;
}

/**
 * Whether motion is reduced, by the person's setting or the system's (the motion policy, ADR-0412).
 */
function reducedMotion(): boolean {
  return motionPolicy.reduced();
}

/**
 * Whether a change of the open flyout from `previous` to `open` leaves the previous one on screen
 * to leave: only a close of an open flyout, with motion allowed and a time to leave in. An open
 * or a switch to another flyout replaces it at once.
 */
export function leavesOnChange<Open>(
  previous: Open | null,
  open: Open | null,
  exitMs: number,
  reduced: boolean,
): boolean {
  return open === null && previous !== null && Number.isFinite(exitMs) && exitMs > 0 && !reduced;
}

/**
 * What to draw for `open`, the flyout the store has open (null when none): the open one; after
 * a close, the last one for `exitMs` marked as closing; then nothing. The change is read while
 * drawing, as React's own pattern for a value from the last draw, so the closing flyout is never
 * dropped for a frame and drawn again.
 */
export function useFlyoutExit<Open>(
  open: Open | null,
  exitMs: number = FLYOUT_EXIT_MS,
): DrawnFlyout<Open> {
  const [previous, setPrevious] = useState<Open | null>(open);
  const [leaving, setLeaving] = useState<Open | null>(null);
  if (open !== previous) {
    setPrevious(open);
    setLeaving(leavesOnChange(previous, open, exitMs, reducedMotion()) ? previous : null);
  }
  useEffect(() => {
    if (leaving === null) return;
    const timer = setTimeout(() => setLeaving(null), exitMs);
    return () => clearTimeout(timer);
  }, [leaving, exitMs]);
  if (open !== null) return { flyout: open, closing: false };
  return { flyout: leaving, closing: leaving !== null };
}
