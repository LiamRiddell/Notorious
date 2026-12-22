/**
 * @module
 * The process chaos run (#1276, ADR-0325): a simulated working day (8 hours) of sessions of the
 * app as built that crash, hang, quit or are closed by Windows at random, with Windows' Restart
 * Manager played by its own rules (it restarts a registered process that crashed or hung after
 * running 60 seconds). The real restart file, loop rule, registration and last-session decision
 * run on a clock moved by hand. Afterwards no clean end was ever restarted, every unclean end was reported
 * at the next start (as restarted when Windows made it), and Windows never started Notorious a
 * third time inside two minutes.
 *
 * ```mermaid
 * flowchart LR
 *   START["start: takeRestart, lastSessionCrash, register"] --> RUN["runs a random while"]
 *   RUN --> END{"crash, hang, quit or Alt+F4"}
 *   END -->|"crash or hang, registered, 60 s run"| WINDOWS["Windows starts it with --restarted"]
 *   END -->|"otherwise"| PERSON["the person starts it later"]
 *   WINDOWS --> START
 *   PERSON --> START
 * ```
 */
import { lastSessionCrash } from "@notorious/core";
import { seededRandom } from "@notorious/model";
import {
  RESTART_LOOP_MS,
  RESTARTED_ARGUMENT,
  type RestartRegistrar,
  RestartRegistration,
  takeRestart,
} from "../windowsRestart.ts";

/**
 * Windows' own rule: a process that ran less than this is not restarted.
 */
export const WINDOWS_MINIMUM_RUN_MS = 60_000;

/**
 * How a session ends.
 */
type SessionEnd = "crash" | "hang" | "quit" | "closed";

/**
 * What the run found.
 */
export interface ProcessChaosReport {
  readonly sessions: number;
  readonly restarts: number;
  readonly loops: number;
  readonly problems: readonly string[];
}

/**
 * A clock moved by hand, whose waits fire as it passes them.
 */
class HandClock {
  now = 0;
  readonly #waits: { due: number; run: () => void; canceled: boolean }[] = [];

  readonly wait = (run: () => void, ms: number): () => void => {
    const entry = { due: this.now + ms, run, canceled: false };
    this.#waits.push(entry);
    return () => {
      entry.canceled = true;
    };
  };

  /**
   * Moves to `time`, firing each wait due by then in order.
   */
  advance(time: number): void {
    this.#waits.sort((one, other) => one.due - other.due);
    while (this.#waits.length > 0 && (this.#waits[0]?.due ?? Infinity) <= time) {
      const next = this.#waits.shift();
      if (next === undefined) break;
      this.now = next.due;
      if (!next.canceled) next.run();
    }
    this.now = time;
  }
}

/**
 * What the last session left for the next start.
 */
interface Left {
  marker: string | null;
  closed: boolean;
  /**
   * Whether the session ended without a clean exit.
   */
  unclean: boolean;
}

/**
 * How long a session runs: half are short, so restarts land inside each other's two minutes.
 */
function lifetime(random: () => number): number {
  return random() < 0.5 ? 5_000 + random() * 145_000 : 150_000 + random() * 450_000;
}

/**
 * How a session ends, at random.
 */
function endOf(random: () => number): SessionEnd {
  const roll = random();
  return roll < 0.4 ? "crash" : roll < 0.7 ? "hang" : roll < 0.9 ? "quit" : "closed";
}

/**
 * Checks the start's report against how the last session ended.
 */
function checkStart(left: Left, restarted: boolean, iso: string, problems: string[]): void {
  const crash = lastSessionCrash({
    marker: left.marker,
    closedByWindows: left.closed,
    restarted,
    now: iso,
  });
  if (left.unclean && crash === null) problems.push(`${iso}: an unclean end went unreported`);
  if (!left.unclean && crash !== null) problems.push(`${iso}: a clean end read as a crash`);
  if (restarted && crash?.restarted !== true) problems.push(`${iso}: a restart not said`);
}

/**
 * Runs `seconds` of simulated sessions in `folder` with the seed given.
 */
export function runProcessChaos(
  folder: string,
  seed: number,
  seconds = 8 * 3_600,
): ProcessChaosReport {
  const random = seededRandom(seed);
  const clock = new HandClock();
  const problems: string[] = [];
  const restarts: number[] = [];
  let left: Left = { marker: null, closed: false, unclean: false };
  let args: string[] = [];
  let sessions = 0;
  let loops = 0;
  const registrar: RestartRegistrar = { register: () => true, unregister: () => true };
  while (clock.now < seconds * 1_000) {
    sessions += 1;
    const begun = clock.now;
    const iso = new Date(Date.UTC(2026, 9, 30) + begun).toISOString();
    const start = takeRestart(folder, args, new Date(iso));
    checkStart(left, start.restarted, iso, problems);
    if (start.loop) loops += 1;
    const registration = new RestartRegistration(registrar, clock.wait);
    registration.start(start);
    const ran = lifetime(random);
    clock.advance(begun + ran);
    const end = endOf(random);
    if (end === "quit") registration.stop();
    left = {
      marker: end === "quit" ? null : iso,
      closed: end === "closed",
      unclean: end === "crash" || end === "hang",
    };
    // Windows' rule: a registered process that crashed or hung after 60 seconds.
    const windowsRestarts = left.unclean && registration.registered &&
      ran >= WINDOWS_MINIMUM_RUN_MS;
    if (end === "quit" && registration.registered) problems.push(`${iso}: quit left registered`);
    args = windowsRestarts ? [RESTARTED_ARGUMENT] : [];
    clock.advance(clock.now + (windowsRestarts ? 2_000 : 10_000 + random() * 600_000));
    if (windowsRestarts) restarts.push(clock.now);
  }
  checkRestartSpacing(restarts, problems);
  return { sessions, restarts: restarts.length, loops, problems };
}

/**
 * Windows must never have started Notorious three times inside two minutes.
 */
function checkRestartSpacing(restarts: readonly number[], problems: string[]): void {
  for (let index = 2; index < restarts.length; index++) {
    const first = restarts[index - 2] ?? 0;
    const third = restarts[index] ?? 0;
    if (third - first < RESTART_LOOP_MS) {
      problems.push(`three restarts inside two minutes, ending at ${third} ms`);
    }
  }
}
