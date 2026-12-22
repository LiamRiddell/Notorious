/**
 * @module
 * How the last session ended, as the next start reports it (#1276): a crash, a hang Windows
 * restarted after, or a clean exit, read from the marker the session left in app state.
 */

/**
 * The last session, when it ended without a clean exit: when it started, and whether Windows
 * started Notorious again after it (#1276).
 */
export interface CrashReport {
  readonly startedAt: string;
  readonly restarted?: true;
}

/**
 * How the last session ended, as the next start knows it: the marker it left, whether Windows
 * closed its window (Alt+F4, which is no crash) and whether Windows started this one again.
 */
export interface LastSession {
  readonly marker: unknown;
  readonly closedByWindows: boolean;
  readonly restarted: boolean;
  /**
   * This start's time, for a restart whose session left no readable marker.
   */
  readonly now: string;
}

/**
 * The crash the next start reports, or null. A start Windows made after a crash or a hang always
 * reports one, as restarted: its marker, or this start's time when the marker is missing or
 * damaged, since Windows restarts only a process that failed. Otherwise the marker decides, and a
 * close by Windows is no crash.
 */
export function lastSessionCrash(last: LastSession): CrashReport | null {
  const marked = readCrash(last.marker);
  if (last.restarted) return { startedAt: marked?.startedAt ?? last.now, restarted: true };
  return last.closedByWindows ? null : marked;
}

/**
 * Reads the session marker left in app state, or null when there is none or it is unreadable.
 */
export function readCrash(value: unknown): CrashReport | null {
  if (typeof value !== "string" || value.length > 40 || Number.isNaN(Date.parse(value))) {
    return null;
  }
  return { startedAt: value };
}
