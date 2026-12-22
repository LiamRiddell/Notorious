/**
 * @module
 * The vault worker's word on what a pass may remove and send (ADR-0444, #1680). The sync worker
 * parses no vault content, so a file gone from one side counts as removed by the vault's rules
 * only when the vault worker, which holds the ledger and reads the vault, finds a newer file on
 * this device that opens and verifies standing for it; and this device's chunks held below a
 * plugin's floor (ADR-0408) are never sent. `PortWarden` asks on the port the core made between
 * the two workers; `NO_WARDEN` vouches for nothing, so a pass without one removes nothing and
 * brings back or sends again every file gone from one side.
 */
import {
  MAX_WARDEN_PATHS,
  WARDEN_REPLY,
  WARDEN_TIMEOUT_MS,
  type WardenAsk,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { DisposedError, IOError, TimeoutError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * A chunk file's path: `changes/<replica>/<number>.chg` under a document, the tree or the thread
 * index. The sync worker asks about no other file.
 */
const CHUNK_PATH = /(^|\/)changes\/[^/]+\/\d+\.chg$/;

/**
 * What the vault worker vouches for on a pass's behalf.
 */
export interface SyncWarden {
  /**
   * Of `paths`, each gone from this device or from the backend since the last pass, the ones the
   * vault's rules removed: a newer file on this device that opens and verifies stands for each.
   */
  superseded(paths: readonly string[]): Promise<ReadonlySet<string>>;
  /**
   * This device's files a pass never sends. `uploads` are the files the pass is about to send,
   * which the vault worker may newly hold (ADR-0449).
   */
  held(uploads?: readonly string[]): Promise<ReadonlySet<string>>;
}

/**
 * A warden that vouches for nothing: no file counts as removed by the rules and none is held.
 */
export const NO_WARDEN: SyncWarden = {
  superseded: () => Promise.resolve(new Set()),
  held: () => Promise.resolve(new Set()),
};

/**
 * The port end the sync worker asks on: a `MessagePort`, or a stand in for one in tests.
 */
export interface WardenPort {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: WardenAsk): void;
  close(): void;
}

/**
 * A question waiting for its answer.
 */
interface Waiting {
  readonly resolve: (paths: readonly string[]) => void;
  readonly reject: (error: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The vault worker's word, asked on the port the core made between the two workers. A question
 * not answered in time, or answered as failed, rejects, and the pass stops to be tried again.
 */
export class PortWarden implements SyncWarden {
  readonly #port: WardenPort;
  readonly #timeoutMs: number;
  readonly #waiting = new Map<number, Waiting>();
  #nextId = 1;
  #closed = false;

  constructor(port: WardenPort, timeoutMs: number = WARDEN_TIMEOUT_MS) {
    this.#port = port;
    this.#timeoutMs = timeoutMs;
    port.onmessage = (event) => this.#heard(event.data);
  }

  async superseded(paths: readonly string[]): Promise<ReadonlySet<string>> {
    const vouched = new Set<string>();
    // A long list goes in batches the message schema allows.
    for (let start = 0; start < paths.length; start += MAX_WARDEN_PATHS) {
      const batch = paths.slice(start, start + MAX_WARDEN_PATHS);
      const asked = new Set(batch);
      for (const path of await this.#ask({ type: "warden.superseded", paths: batch })) {
        // Only a path the pass asked about counts: an answer naming another is passed over.
        if (asked.has(path)) vouched.add(path);
      }
    }
    return vouched;
  }

  async held(uploads: readonly string[] = []): Promise<ReadonlySet<string>> {
    const held = new Set<string>();
    // Only a chunk file can be held, so only those are asked about, a batch at a time.
    const chunks = uploads.filter((path) => CHUNK_PATH.test(path));
    for (let start = 0; start < Math.max(chunks.length, 1); start += MAX_WARDEN_PATHS) {
      const batch = chunks.slice(start, start + MAX_WARDEN_PATHS);
      for (const path of await this.#ask({ type: "warden.held", paths: batch })) held.add(path);
    }
    return held;
  }

  /**
   * Closes the port and rejects every question still waiting.
   */
  close(): void {
    this.#closed = true;
    this.#port.onmessage = null;
    this.#port.close();
    for (const [id, waiting] of this.#waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(new DisposedError({ message: "the vault worker's port is closed" }));
      this.#waiting.delete(id);
    }
  }

  #ask(
    question:
      | { type: "warden.superseded"; paths: readonly string[] }
      | { type: "warden.held"; paths: readonly string[] },
  ): Promise<readonly string[]> {
    if (this.#closed) {
      return Promise.reject(new DisposedError({ message: "the vault worker's port is closed" }));
    }
    const id = this.#nextId++;
    // Each question waits under its own id until its answer, a failure or its deadline.
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(
          new TimeoutError({
            message: "the vault worker did not answer the sync worker in time",
            context: { timeoutMs: this.#timeoutMs },
          }),
        );
      }, this.#timeoutMs);
      this.#waiting.set(id, { resolve, reject, timer });
      this.#port.postMessage(
        { type: question.type, id, paths: [...question.paths] },
      );
    });
  }

  /**
   * Reads an answer through its schema; one that does not read, or answers no question waiting,
   * is logged and passed over, so a stray message never settles a question.
   */
  #heard(data: unknown): void {
    // An answer that does not read is logged and dropped; it settles nothing.
    const reply = check(WARDEN_REPLY, data, "warden reply");
    if (!reply.ok) {
      logFailure(
        new IOError({
          message: "the vault worker sent the sync worker an answer that does not read",
          part: "core",
          context: { field: reply.problem.path.slice(0, 80) },
        }),
      );
      return;
    }
    // The question it answers, by id: none waiting means a late or stray answer.
    const waiting = this.#waiting.get(reply.value.id);
    if (waiting === undefined) return;
    this.#waiting.delete(reply.value.id);
    clearTimeout(waiting.timer);
    // The answer settles its question: the paths, or the vault worker's reason as a failure.
    if (reply.value.type === "warden.answer") waiting.resolve(reply.value.paths);
    else {
      waiting.reject(
        new IOError({
          message: `the vault worker could not answer: ${reply.value.reason}`,
          part: "core",
        }),
      );
    }
  }
}
