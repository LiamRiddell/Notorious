/**
 * @module
 * Making a vault never leaves its dialog stuck (parity pass 10). The core can take many seconds
 * to start a new vault's worker the first time, and an answer can go missing, so the dialog
 * shows how far it has got (`makingStage`) and the call has a ceiling: past `MAKE_LONGEST_MS`
 * the page reads the app's state, and a vault that opened meanwhile counts as made; otherwise
 * the dialog says plainly that it could not finish, so the person can try again. Nothing is
 * claimed that is not true: the folder is said to be made only once the core is past writing it.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import type { AppSnapshot } from "./types.ts";

/**
 * How long a make goes before the dialog says it is still getting the vault ready.
 */
export const MAKE_STILL_MS = 4_000;

/**
 * How long a make goes before the page reads the app's state to see whether it finished.
 */
export const MAKE_LONGEST_MS = 45_000;

/**
 * What the dialog says of a make under way: making it, or still getting it ready.
 */
export type MakingStage = "making" | "still";

/**
 * The stage a make is at after `elapsedMs`.
 */
export function makingStage(elapsedMs: number): MakingStage {
  return Number.isFinite(elapsedMs) && elapsedMs >= MAKE_STILL_MS ? "still" : "making";
}

/**
 * Whether `state` shows the vault named `name` in folder `location` open.
 */
export function showsVault(
  state: Pick<AppSnapshot, "vault">,
  location: string,
  name: string,
): boolean {
  const path = state.vault?.path;
  if (path === undefined) return false;
  const normal = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
  return normal(path) === normal(`${location}/${name.trim()}`);
}

/**
 * Runs `make`, and past `longestMs` without an answer reads the state with `read`: when it shows
 * the vault open (`opened`), the make counts as done with that state; otherwise it is refused, in
 * plain words. A make that answers or fails first is its own answer.
 */
export function madeWithin(
  make: () => Promise<void>,
  read: () => Promise<AppSnapshot>,
  opened: (state: AppSnapshot) => boolean,
  done: (state: AppSnapshot) => void,
  longestMs = MAKE_LONGEST_MS,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };
    const timer = setTimeout(() => {
      read().then((state) => {
        if (!opened(state)) throw tooLong();
        settle(() => {
          done(state);
          resolve();
        });
      }).catch((error: unknown) => settle(() => reject(error)));
    }, Math.max(0, longestMs));
    make().then(() => settle(resolve), (error: unknown) => settle(() => reject(error)));
  });
}

/**
 * The refusal of a make that did not finish in time.
 */
function tooLong(): InvalidOperationError {
  return new InvalidOperationError({
    code: "core.vault-slow",
    message: "Notorious could not finish making the vault. Try again, or open it from the list " +
      "if its folder is there.",
    part: "page",
  });
}
