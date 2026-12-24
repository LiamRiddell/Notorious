/**
 * @module
 * Looking for something that must not come (#4159). One look right after an act proves nothing:
 * the window draws a sticky's words a moment after they are written, so a sticky that should not
 * be there would be missed.
 */

/**
 * How long a scenario looks for what must not come.
 */
export const WATCH_MS = 2_000;

/**
 * How long it waits between two looks.
 */
const LOOK_PAUSE_MS = 50;

/**
 * Looks again and again for `forMs` and answers the first thing `look` finds, or null when it
 * found nothing all that time. The last look is after the whole wait, however slow a look is.
 */
export async function firstSeen<Found>(
  look: () => Promise<Found | null>,
  forMs: number = WATCH_MS,
): Promise<Found | null> {
  const end = performance.now() + forMs;
  while (true) {
    const last = performance.now() >= end;
    const found = await look();
    if (found !== null || last) return found;
    await new Promise((done) => setTimeout(done, LOOK_PAUSE_MS));
  }
}
