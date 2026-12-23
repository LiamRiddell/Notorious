/**
 * @module
 * The two ends of the lease file (ADR-0640). The loop's end, `LeaseMirror`, writes the table whole,
 * one write at a time, through a scratch file and a rename, so the hook never reads half of it. The
 * hook's end, `awaitLease`, runs in the guard's own process with read access only: it reads the file
 * until its thread holds the file it is about to write, was refused, or has waited as long as the
 * guard allows.
 */
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import { type LeaseTable, type LeaseVerdict, readLeaseFile, verdictFor } from "./leaseTable.ts";

/**
 * How long the hook waits for a lease before it blocks the call, in milliseconds. Shorter than the
 * hook's own timeout in the settings, so the guard answers before Claude Code gives up on it.
 */
export const LEASE_WAIT_MS = 540_000;

/**
 * How often the hook reads the lease file while it waits.
 */
export const LEASE_POLL_MS = 100;

/**
 * Writes the lease table to its file for the hook, whole and in order.
 */
export class LeaseMirror {
  readonly #path: string;
  readonly #writeText: (path: string, content: string) => Promise<void>;
  #chain: Promise<void> = Promise.resolve();

  /**
   * `writeText` is where the file is written; a test gives one that fails.
   */
  constructor(
    path: string,
    writeText: (path: string, content: string) => Promise<void> = (file, content) =>
      Deno.writeTextFile(file, content),
  ) {
    this.#path = path;
    this.#writeText = writeText;
  }

  /**
   * Resolves when every write asked for so far has ended, so nothing is still being written to the
   * folder (a scratch file, then its rename) when the caller goes on to remove it.
   */
  settled(): Promise<void> {
    return this.#chain;
  }

  /**
   * Writes the table now (after the writes already asked for). A write that fails is tried once
   * more, then logged, and the next write tries again with the newer table.
   */
  write(table: LeaseTable): Promise<void> {
    const content = JSON.stringify(table.toFile());
    this.#chain = this.#chain.then(async () => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const scratch = `${this.#path}.writing`;
          await this.#writeText(scratch, content);
          await Deno.rename(scratch, this.#path);
          return;
        } catch (error) {
          // A write that fails is tried once more (a virus scanner or an editor can hold the file
          // for a moment); the second failure is logged.
          if (attempt === 2) loggedFallback(error, undefined, "process");
        }
      }
    });
    return this.#chain;
  }
}

/**
 * What `awaitLease` needs from the world, so a test can drive the clock and the file.
 */
export interface LeaseWaitOptions {
  readonly timeoutMs?: number;
  readonly pollMs?: number;
  readonly read?: (path: string) => Promise<string>;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly now?: () => number;
  /**
   * Called with a read failure that is not a missing file, once for the whole wait. The default
   * logs it.
   */
  readonly report?: (error: unknown) => void;
}

/**
 * Waits until `thread` holds `key` in the lease file at `path`, answering `allow`, or `block` with
 * the reason when its request was refused, the file cannot be read as a lease file for as long as the
 * wait lasts, or the wait ran out. A missing or half-written file is a wait, not a pass: the loop
 * writes it before any thread starts, and the hook never lets a write through unleased.
 */
export async function awaitLease(
  path: string,
  thread: string,
  key: string,
  options: LeaseWaitOptions = {},
): Promise<LeaseVerdict> {
  const timeout = options.timeoutMs ?? LEASE_WAIT_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const read = options.read ?? ((file) => Deno.readTextFile(file));
  const until = now() + timeout;
  let holder: string | null = null;
  // A read that keeps failing is logged once, not on every poll: the log goes to the model.
  let logged = false;
  // Read the file again and again until the verdict is no longer a wait: a read that fails or a
  // file that is not a lease file counts as a wait, never as a pass.
  for (;;) {
    const text = await read(path).catch((error: unknown) => {
      if (error instanceof Deno.errors.NotFound || logged) return "";
      logged = true;
      if (options.report === undefined) logFailure(error, "process");
      else options.report(error);
      return "";
    });
    const file = readLeaseFile(text);
    const verdict: LeaseVerdict = file === null
      ? { kind: "wait", holder }
      : verdictFor(file, thread, key);
    if (verdict.kind !== "wait") return verdict;
    holder = verdict.holder ?? holder;
    if (now() >= until) {
      return {
        kind: "block",
        reason: holder === null
          ? "the loop did not grant this file in time, so the edit was not made"
          : "another thread still holds this file after a long wait, so the edit was not made",
      };
    }
    await sleep(options.pollMs ?? LEASE_POLL_MS);
  }
}
