/**
 * @module
 * The parts of the core host's watchdog (#1273, ADR-0323) that hold no worker: what to do about
 * an error the core failed with, what each window's page is told about the core, and the events
 * answers the host makes itself while the core is away. The host (`coreHost.ts`) supervises the
 * core worker with the core's own `Supervisor` (ADR-0032) and reads these.
 *
 * ```mermaid
 * flowchart LR
 *   FAIL["the core failed, with its error"] --> ACT{"watchdogAction"}
 *   ACT -->|"restart"| RESTART["start a new core, reattach every window"]
 *   ACT -->|"stop"| STOP["leave it stopped: the crash screen"]
 *   RESTART --> WORD["WindowRecoveries: recovered, once per window"]
 *   STOP --> WORD2["WindowRecoveries: stopped, once per window"]
 * ```
 */
import type { CoreRecoveryState } from "@notorious/protocol";
import { checkJson, dictionary, unknownValue } from "@notorious/validation";
import type { NotoriousError } from "@notorious/validation/errors";

/**
 * The name the first window's session goes by in the host's bookkeeping; every other window
 * sends its own name (`window-2`).
 */
export const FIRST_WINDOW = "main";

/**
 * How long the host waits, after a new core is ready, for the vault the first window showed to
 * open again before it tells the pages the core is back: as long as a core may take to start
 * (`CORE_START_MS`), since a page told sooner would find its board not open yet.
 */
export const REOPEN_WAIT_MS = 60_000;

/**
 * How often the host asks the new core whether that vault has opened.
 */
export const REOPEN_POLL_MS = 50;

/**
 * What the watchdog does about the error a core failed with: start it again, start the app again
 * (an error whose recovery is `restart-app`, such as `worker.runaways`), or leave it stopped. The error's own recovery and severity decide (ADR-0321): a core that said it failed
 * with an error whose recovery is not to restart the core, and which is fatal (a broken fence,
 * a setup that cannot work), is left stopped, since starting it again would fail the same way
 * or break the fence again. Anything else, a failure with no word from the core included, is
 * restarted.
 */
export function watchdogAction(error: NotoriousError | null): "restart" | "restart-app" | "stop" {
  if (error === null) return "restart";
  if (error.recovery === "restart-core") return "restart";
  // Work the app cannot stop (ADR-0451): only a new process ends it.
  if (error.recovery === "restart-app") return "restart-app";
  return error.severity === "fatal" ? "stop" : "restart";
}

/**
 * An events answer the host makes while the core is away: the page's own cursor back (0 for a
 * page starting out, whose cursor is no number of events), no events, and the watchdog's word.
 */
export function heldEventsAnswer(
  cursor: unknown,
  core: CoreRecoveryState,
): {
  readonly cursor: number;
  readonly events: [];
  readonly restart: false;
  readonly core: CoreRecoveryState;
} {
  const kept = typeof cursor === "number" && Number.isSafeInteger(cursor) && cursor >= 0;
  return { cursor: kept ? cursor : 0, events: [], restart: false, core };
}

/**
 * The core's events answer with the watchdog's word added: an answer the core sent as JSON text
 * (#1443) stays text, the word added to the object it holds. An answer that is neither an object
 * nor the text of one is handed on as it is (the page reads it and refuses what it cannot).
 */
export function withRecovery(answer: unknown, core: CoreRecoveryState): unknown {
  if (typeof answer === "string") {
    const read = checkJson(dictionary(unknownValue(), { max: 16 }), answer, "events");
    return read.ok ? JSON.stringify({ ...read.value, core }) : answer;
  }
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) return answer;
  return { ...answer, core };
}

/**
 * What each window's page is told about the core: after a restart, `recovered`; after the core
 * was left stopped, `stopped`; each once per window, on its next wait for events. A window that
 * starts out after the change has nothing to be told.
 */
export class WindowRecoveries {
  #generation = 0;
  #word: "recovered" | "stopped" | null = null;
  readonly #told = new Map<string, number>();

  /**
   * The core is back: every window is told once.
   */
  recovered(): void {
    this.#generation++;
    this.#word = "recovered";
  }

  /**
   * The core was left stopped: every window is told once.
   */
  stopped(): void {
    this.#generation++;
    this.#word = "stopped";
  }

  /**
   * The window has heard where things stand without being told: a page starting out, or a
   * window attached after the change.
   */
  seen(window: string): void {
    this.#told.set(window, this.#generation);
  }

  /**
   * The word `window` has not heard yet, marked heard, or null.
   */
  take(window: string): "recovered" | "stopped" | null {
    if (this.#word === null || (this.#told.get(window) ?? 0) >= this.#generation) return null;
    this.#told.set(window, this.#generation);
    return this.#word;
  }

  /**
   * Forgets a window that closed.
   */
  forget(window: string): void {
    this.#told.delete(window);
  }
}

/**
 * A promise with its resolve at hand: what requests made while the core restarts wait on.
 */
export interface Held {
  readonly promise: Promise<void>;
  readonly release: () => void;
}

/**
 * A new hold, released once.
 */
export function hold(): Held {
  let release = () => {};
  const promise = new Promise<void>((resolve) => release = resolve);
  return { promise, release };
}
