/**
 * @module
 * Where a board's batches go: the port to the vault worker (docs/architecture/core.md,
 * "Nothing is lost when a worker fails"). The board worker keeps every batch it sent until the
 * vault worker says a chunk holds it (`{ saved: n }`, the number of batches on this port now
 * saved), so a vault worker that fails loses nothing: the next one is attached and sent every
 * change it lacks.
 *
 * A writer is told its edit is done only once the batch that holds it is kept where a crash of
 * the vault worker cannot lose it (ADR-0317): the vault worker answers `{ kept: n }` once the
 * port's first n batches are in its crash journal or a chunk, and `send` answers a promise that
 * settles then. A batch sent while the vault worker is down is kept only once a fresh one has
 * it, so an edit is never acknowledged while the board worker alone holds it.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Board as Board worker
 *   participant Vault as Vault worker
 *   Board->>Vault: batch 1, batch 2, batch 3
 *   Vault-->>Board: kept 3 (in the crash journal: the writers are told done)
 *   Vault-->>Board: saved 2 (in a chunk)
 *   Note over Board: keeps batch 3
 *   Note over Vault: fails
 *   Board->>Vault: (a new vault worker) every change it lacks, then new batches
 * ```
 *
 * A fresh vault worker is sent every change the board holds past the version it loaded, worked
 * out from the board's own document, not only the batches still waiting: a board opened from a
 * vault worker that had not yet saved what it held carries changes that no batch of this board
 * worker ever sent, and they would otherwise be lost with that vault worker.
 *
 * Before copying the board's history, the vault worker asks `{ fence: n }` on the port; the sink
 * answers `{ fenced: n }` on the same port, so it arrives after every batch sent before
 * (`boardFence.ts` in `@notorious/vault`).
 *
 * What the vault worker holds of the board and the board lacks comes the other way, as
 * `{ lacked: update }`: what its crash journal held, when another program let go of the file only
 * after the board opened (#4342). The board takes it in as a change of its own. It can have to wait
 * with that, so the sink says `{ lacking: true }` while it does and `{ lacking: false }` once the
 * board has everything it was handed, and the person is told of edits that wait until then.
 */
import { BOARD_END, type PortLike } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * A port the sink sends on and hears confirmations from.
 */
export interface SinkPort extends Pick<PortLike, "postMessage"> {
  onmessage: ((event: MessageEvent) => void) | null;
}

/**
 * Works out every change of the board past `version` (the version a fresh vault worker loaded),
 * as one batch; throws when it cannot, and the batches still waiting are sent instead.
 */
export type CatchUp = (version: Uint8Array) => Uint8Array;

/**
 * Takes in an update the vault worker holds and the board lacks, now or later, and calls `taken` once
 * the board has it.
 */
export type TakeIn = (update: Uint8Array, taken: () => void) => void;

/**
 * One batch the sink sent: its bytes, and its place among every batch the sink was handed.
 */
interface Sent {
  readonly update: Uint8Array;
  readonly sequence: number;
}

/**
 * A writer's done waiting for the batch numbered `sequence` to be kept.
 */
interface Waiter {
  readonly sequence: number;
  readonly resolve: () => void;
}

/**
 * The confirmations heard on the current port: how many of its batches are saved and kept.
 */
interface PortCounts {
  /**
   * The sequence of each batch sent on this port, in order, from its `base`-th on.
   */
  readonly sequences: number[];
  base: number;
  saved: number;
  kept: number;
}

/**
 * A board's batches on their way to the vault worker, kept until it confirms them.
 */
export class BoardSink {
  #port: SinkPort;
  #pending: Sent[] = [];
  readonly #catchUp: CatchUp | null;
  readonly #board: TakeIn | null;
  /**
   * How many updates the board was handed and has not taken in yet.
   */
  #lacking = 0;
  #counts: PortCounts = { sequences: [], base: 0, saved: 0, kept: 0 };
  /**
   * How many batches the sink was handed, and every one up to `#kept` is kept.
   */
  #sequence = 0;
  #kept = 0;
  readonly #waiters: Waiter[] = [];
  /**
   * Saves handed to the current port, each settled once the vault worker says its chunks hold
   * the port's batches up to its `through` (a content document's, ADR-0436).
   */
  #saves: { readonly number: number; readonly resolve: (saved: boolean) => void }[] = [];
  #saveNumber = 0;

  constructor(port: SinkPort, catchUp: CatchUp | null = null, takeIn: TakeIn | null = null) {
    this.#port = port;
    this.#catchUp = catchUp;
    this.#board = takeIn;
    this.#listen(port);
  }

  /**
   * Sends a batch, keeping it until the vault worker confirms it. Answers a promise that settles
   * once the vault worker keeps it where its crash cannot lose it.
   */
  send(update: Uint8Array): Promise<void> {
    this.#sequence += 1;
    const sequence = this.#sequence;
    this.#post({ update, sequence });
    this.#pending.push({ update, sequence });
    return new Promise<void>((resolve) => this.#waiters.push({ sequence, resolve }));
  }

  /**
   * Moves to a new vault worker's port and sends it what it lacks: every change of the board
   * past `version`, the version it loaded, when given and readable; otherwise every batch not
   * yet confirmed, in order.
   */
  attach(port: SinkPort, version: Uint8Array | null = null): void {
    this.#port.onmessage = null;
    // A save handed to the old port is not known to be on disk; its cutter cuts it again.
    for (const save of this.#saves.splice(0)) save.resolve(false);
    this.#port = port;
    this.#counts = { sequences: [], base: 0, saved: 0, kept: 0 };
    this.#listen(port);
    const update = version === null ? null : this.#caughtUp(version);
    // One batch with every change the vault worker lacks stands for each batch sent so far.
    if (update !== null) this.#pending = [{ update, sequence: this.#sequence }];
    for (const sent of this.#pending) this.#post(sent);
  }

  /**
   * Hands the board what a vault worker holds of it and it lacks, and tells the vault worker whether
   * the board has all of that now. A sink made with no way to take anything in does nothing.
   */
  takeIn(update: Uint8Array): void {
    if (this.#board === null) return;
    this.#lacking += 1;
    this.#board(update, () => {
      this.#lacking -= 1;
      if (this.#lacking === 0) this.#port.postMessage({ lacking: false });
    });
    if (this.#lacking > 0) this.#port.postMessage({ lacking: true });
  }

  /**
   * Hands the vault worker chunks cut from the document's live copy, which hold every batch sent
   * on this port so far (a content document's, ADR-0436), and the snapshot of that copy when one is
   * cut with them (ADR-0441). Settles true once it says they are
   * written, or false when the port is replaced first.
   */
  save(chunks: readonly Uint8Array[], snapshot?: Uint8Array): Promise<boolean> {
    const through = this.#counts.base + this.#counts.sequences.length;
    this.#saveNumber += 1;
    const number = this.#saveNumber;
    this.#port.postMessage({
      save: snapshot === undefined
        ? { chunks, through, number }
        : { chunks, through, number, snapshot },
    });
    return new Promise<boolean>((resolve) => this.#saves.push({ number, resolve }));
  }

  /**
   * Tells the vault worker the board has closed: its last batch is in.
   */
  end(): void {
    this.#port.postMessage(BOARD_END);
  }

  /**
   * How many batches wait for the vault worker to confirm them.
   */
  get unconfirmed(): number {
    return this.#pending.length;
  }

  /**
   * How many writers' answers wait for their batch to be kept.
   */
  get unkept(): number {
    return this.#waiters.length;
  }

  /**
   * The catch-up batch for a vault worker at `version`, or null when there is no way to work
   * it out (no catch-up given, or a version this board cannot export from).
   */
  #caughtUp(version: Uint8Array): Uint8Array | null {
    if (this.#catchUp === null) return null;
    try {
      return this.#catchUp(version);
    } catch (error) {
      // A version the board cannot export from: the vault worker is sent every batch not yet
      // confirmed instead, and why is logged.
      logError(UnexpectedError.from(error, "board-worker"));
      return null;
    }
  }

  #post(sent: Sent): void {
    this.#counts.sequences.push(sent.sequence);
    this.#port.postMessage(sent.update);
  }

  #listen(port: SinkPort): void {
    port.onmessage = (event) => this.#heard(port, event.data);
  }

  /**
   * Answers a fence on the port it came on, after every batch sent before it, so the vault worker
   * knows they are all in before it copies the board's history, and hands on what the board lacks;
   * anything else is a confirmation.
   */
  #heard(port: SinkPort, data: unknown): void {
    const lacked = ownField(data, "lacked");
    if (lacked instanceof Uint8Array) {
      this.takeIn(lacked);
      return;
    }
    const fence = ownField(data, "fence");
    if (fence === undefined) {
      this.#confirm(data);
      return;
    }
    if (typeof fence === "number" && Number.isSafeInteger(fence) && fence > 0) {
      port.postMessage({ fenced: fence });
    }
  }

  /**
   * Drops the batches a save confirms, and answers the writers whose batches are now kept;
   * anything else on the port is ignored.
   */
  #confirm(data: unknown): void {
    const saved = this.#count(ownField(data, "saved"), this.#counts.saved);
    if (saved !== null) {
      this.#counts.saved = saved;
      const through = this.#sequenceAt(saved);
      this.#pending = this.#pending.filter((sent) => sent.sequence > through);
      this.#keep(through);
    }
    this.#settleSave(ownField(data, "chunked"));
    const kept = this.#count(ownField(data, "kept"), this.#counts.kept);
    if (kept !== null) {
      this.#counts.kept = kept;
      this.#keep(this.#sequenceAt(kept));
    }
    this.#trim();
  }

  /**
   * A count heard on the port that moves past `before`, or null for anything else.
   */
  #count(value: unknown, before: number): number | null {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= before) return null;
    return value;
  }

  /**
   * Settles the save the vault worker says it wrote (`{ chunked: n }`), and every one before it,
   * since saves are written in order; anything else is passed over.
   */
  #settleSave(value: unknown): void {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) return;
    const done = this.#saves.filter((save) => save.number <= value);
    this.#saves = this.#saves.filter((save) => save.number > value);
    for (const save of done) save.resolve(true);
  }

  /**
   * The sequence of the `count`-th batch sent on this port; past the last one sent, the last.
   */
  #sequenceAt(count: number): number {
    const { sequences, base } = this.#counts;
    const index = Math.min(count, base + sequences.length) - base - 1;
    return sequences[index] ?? 0;
  }

  /**
   * Every batch up to `through` is kept: the writers waiting on them are answered.
   */
  #keep(through: number): void {
    if (through <= this.#kept) return;
    this.#kept = through;
    let answered = 0;
    while ((this.#waiters[answered]?.sequence ?? Number.POSITIVE_INFINITY) <= through) answered++;
    for (const waiter of this.#waiters.splice(0, answered)) waiter.resolve();
  }

  /**
   * Forgets the sequences of batches both saved and kept, so a long session's port never grows.
   */
  #trim(): void {
    const counts = this.#counts;
    const both = Math.min(counts.saved, counts.kept, counts.base + counts.sequences.length);
    if (both <= counts.base) return;
    counts.sequences.splice(0, both - counts.base);
    counts.base = both;
  }
}
