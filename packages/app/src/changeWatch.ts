/**
 * @module
 * Notices when the page's copy of a board falls behind the board (parity_08, ADR-0319). Every
 * write the person makes is answered with the number of the change it made, and the change itself
 * follows as a patch, within a frame or two. A change that does not arrive within CATCH_UP_MS was
 * lost on its way to the page, so the page would go on drawing a board the core no longer holds:
 * the watch then asks once for the board afresh, and the snapshot that comes puts the page right.
 *
 * ```mermaid
 * flowchart LR
 *   WRITE["write answered: change 12"] --> WAIT{"patch 12 heard within CATCH_UP_MS?"}
 *   WAIT -->|"yes"| DONE["nothing to do"]
 *   WAIT -->|"no"| RESYNC["ask for a fresh snapshot"]
 * ```
 */

/**
 * How long a change the board answered may take to reach the page before the page reads the
 * board again. A change reaches every client in under 50 ms; this leaves room for a busy machine.
 */
export const CATCH_UP_MS = 3_000;

/**
 * What the watch needs: a timer, and what to do when a change was lost.
 */
export interface ChangeWatchPorts {
  /**
   * Reads the board afresh, as after missed events.
   */
  readonly resync: () => void;
  readonly setTimer?: (run: () => void, ms: number) => number;
  readonly clearTimer?: (timer: number) => void;
}

/**
 * The changes the page was told of and is waiting to hear.
 */
export class ChangeWatch {
  readonly #ports: ChangeWatchPorts;
  readonly #ms: number;
  /**
   * The last change the page has drawn.
   */
  #heard = -1;
  /**
   * The newest change a write was answered with that the page has not drawn yet.
   */
  #awaited = -1;
  #timer: number | null = null;
  /**
   * Those waiting for a change to be drawn (`whenHeard`), each with the change it waits for.
   */
  #waiting: { readonly seq: number; readonly resolve: () => void }[] = [];

  constructor(ports: ChangeWatchPorts, ms: number = CATCH_UP_MS) {
    this.#ports = ports;
    this.#ms = Number.isFinite(ms) && ms > 0 ? ms : CATCH_UP_MS;
  }

  /**
   * A write was answered with change `seq`; null or a number that is not a change number is a
   * write that changed nothing.
   */
  expect(seq: number | null): void {
    if (seq === null || !Number.isSafeInteger(seq) || seq <= this.#heard) return;
    this.#awaited = Math.max(this.#awaited, seq);
    this.#start();
  }

  /**
   * The page drew change `seq`, from a patch. Anything up to it is no longer waited for.
   */
  heard(seq: number): void {
    if (!Number.isSafeInteger(seq)) return;
    this.#heard = Math.max(this.#heard, seq);
    if (this.#heard >= this.#awaited) this.#stop();
    this.#release((waiting) => waiting.seq <= this.#heard);
  }

  /**
   * Settles once change `seq` is drawn, the board is loaded afresh or the watch closes: what a
   * write answered with a change waits for before it acts on what the change made (a line just
   * drawn selected, #1860). A write that changed nothing settles at once.
   */
  whenHeard(seq: number | null): Promise<void> {
    if (seq === null || !Number.isSafeInteger(seq) || seq <= this.#heard) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#waiting.push({ seq, resolve });
    return promise;
  }

  /**
   * Settles every wait `done` says is over.
   */
  #release(done: (waiting: { readonly seq: number }) => boolean): void {
    const settled = this.#waiting.filter(done);
    if (settled.length === 0) return;
    this.#waiting = this.#waiting.filter((waiting) => !done(waiting));
    for (const waiting of settled) waiting.resolve();
  }

  /**
   * The page loaded the board whole at change `seq`: that is the board as it is, so nothing
   * before it is waited for, and a newer change still on its way is waited for anew.
   */
  loaded(seq: number): void {
    if (!Number.isSafeInteger(seq)) return;
    this.#heard = seq;
    this.#stop();
    // The board as it is now: whatever a wait was for is drawn or will never be.
    this.#release(() => true);
    if (this.#awaited > seq) this.#start();
    else this.#awaited = -1;
  }

  /**
   * Stops waiting, as when the board closes.
   */
  close(): void {
    this.#awaited = -1;
    this.#stop();
    this.#release(() => true);
  }

  #start(): void {
    if (this.#timer !== null) return;
    const set = this.#ports.setTimer ?? ((run, ms) => Number(setTimeout(run, ms)));
    this.#timer = set(() => this.#due(), this.#ms);
  }

  #due(): void {
    this.#timer = null;
    if (this.#heard >= this.#awaited) return;
    // Asked once: the snapshot that answers is the board as it is, whatever it holds.
    this.#awaited = -1;
    this.#ports.resync();
  }

  #stop(): void {
    if (this.#timer === null) return;
    (this.#ports.clearTimer ?? clearTimeout)(this.#timer);
    this.#timer = null;
  }
}

/**
 * What a write is answered with, as far as the watch reads it: the change it made, or the code it
 * was refused with.
 */
export type WriteAnswer =
  | { readonly ok: true; readonly seq: number | null }
  | { readonly ok: false; readonly code: string };

/**
 * Takes the answer to one of the person's writes into `watch`: the change it made is waited for,
 * and a refusal because something the write needs is gone reads the board afresh at once, since
 * the page was drawing what the board no longer holds.
 */
export function watchAnswer(watch: ChangeWatch, answer: WriteAnswer, resync: () => void): void {
  if (answer.ok) watch.expect(answer.seq);
  else if (answer.code === "missing") resync();
}
