/**
 * @module
 * Tells the core whether the system is saving power (#160, ADR-0280). The core worker has no FFI,
 * so the host, which has it, looks every `POWER_POLL_MS` and tells the core when the answer
 * changes (and once at the start when it is yes). The core paints no previews in the background
 * while the system saves power.
 */
import { systemPowerSaving } from "@notorious/shell";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * How often the system's power state is read, in milliseconds.
 */
export const POWER_POLL_MS = 30_000;

/**
 * What the watch tells.
 */
export interface PowerListener {
  announcePower(saving: boolean): void;
}

/**
 * Reads the power state now and every POWER_POLL_MS, telling `core` when it changes. Answers the
 * function that stops it. A read that throws counts as not saving power, and the first such
 * failure is logged.
 */
export function watchPower(
  core: PowerListener,
  read: () => boolean = systemPowerSaving,
  everyMs: number = POWER_POLL_MS,
): () => void {
  let last = false;
  let logged = false;
  const look = () => {
    let saving = false;
    try {
      saving = read() === true;
    } catch (error) {
      // A read that throws counts as not saving power; why is logged once, not on every poll.
      saving = false;
      if (!logged) logError(UnexpectedError.from(error, "shell"));
      logged = true;
    }
    if (saving !== last) {
      last = saving;
      core.announcePower(saving);
    }
  };
  look();
  const timer = setInterval(look, everyMs);
  // The watch never keeps the app alive.
  Deno.unrefTimer(timer);
  return () => clearInterval(timer);
}
