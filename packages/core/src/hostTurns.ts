/**
 * @module
 * The chat's turns as the core worker sees them (ADR-0536): each turn is a `turn.start` message to
 * the shell host, which runs it in a stream worker fenced to the model's host, and the host's
 * `turn.report` messages come back here and go to the turn's listener. A turn always ends with an
 * `ended` report: one the host never sends (the host gone, a report that does not read, the
 * worker's thread dying) is made here as a failure, so a turn that began always finishes and the
 * person's Stop is never waiting on a thread that is not there.
 */
import { logError } from "@notorious/validation/errorReports";
import { toNotoriousError } from "@notorious/validation/errors";
import {
  NO_TURN_SOURCE,
  readTurnReport,
  type TurnCall,
  type TurnHandle,
  type TurnReport,
  type TurnSource,
} from "./turnSourcePort.ts";
import type { WorkerMessage } from "./coreMessages.ts";

/**
 * How long a stopped turn waits for the host to say it has ended before it is ended here, in
 * milliseconds: the worker ends a stopped turn at once, so this is only for a host that is gone.
 */
export const STOP_GRACE_MS = 5_000;

/**
 * The most reports one turn may send before it is ended as failed: a worker that never stops
 * talking cannot keep the core listening for ever.
 */
export const MAX_TURN_REPORTS = 200_000;

/**
 * The report a turn that could not go on ends with.
 */
const UNREACHABLE: TurnReport = { kind: "ended", outcome: "failed", code: "model.unreachable" };

/**
 * One running turn: who hears it, and whether it has ended.
 */
interface Running {
  readonly onReport: (report: TurnReport) => void;
  reports: number;
  ended: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * The turns a core worker runs through its host.
 */
export class HostTurns implements TurnSource {
  readonly available: boolean;
  readonly #post: (message: WorkerMessage) => void;
  readonly #nextId: () => number;
  readonly #running = new Map<number, Running>();

  constructor(
    available: boolean,
    post: (message: WorkerMessage) => void,
    nextId: () => number,
  ) {
    this.available = available;
    this.#post = post;
    this.#nextId = nextId;
  }

  /**
   * How many turns are running now.
   */
  get count(): number {
    return this.#running.size;
  }

  start(call: TurnCall, onReport: (report: TurnReport) => void): TurnHandle {
    if (!this.available) return NO_TURN_SOURCE.start(call, onReport);
    const id = this.#nextId();
    const turn: Running = { onReport, reports: 0, ended: false, timer: null };
    this.#running.set(id, turn);
    try {
      this.#post({ type: "turn.start", id, ...call });
    } catch (error) {
      // The host's port failing is logged by its kind; the turn ends as unreachable.
      logError(toNotoriousError(error, "core"));
      queueMicrotask(() => this.#end(id, UNREACHABLE));
    }
    return {
      answer: (callId, ok, text) => {
        if (!this.#running.has(id)) return;
        this.#send({ type: "turn.tool", turn: id, callId, ok, text });
      },
      stop: () => {
        const running = this.#running.get(id);
        if (running === undefined) return;
        this.#send({ type: "turn.stop", turn: id });
        // A host that is gone never says the turn ended; this ends it as stopped.
        running.timer ??= setTimeout(
          () => this.#end(id, { kind: "ended", outcome: "stopped", code: null }),
          STOP_GRACE_MS,
        );
      },
    };
  }

  /**
   * Hears a report the host sent for turn `id`. A turn that is not running ignores it; a report
   * that does not read ends the turn as failed.
   */
  heard(id: number, raw: unknown): void {
    const turn = this.#running.get(id);
    if (turn === undefined) return;
    turn.reports += 1;
    const report = readTurnReport(raw);
    if (report === null || turn.reports > MAX_TURN_REPORTS) {
      // Whatever the thread sent is dropped, and the turn it spoiled is told to stop.
      this.#send({ type: "turn.stop", turn: id });
      this.#end(id, UNREACHABLE);
      return;
    }
    if (report.kind === "ended") {
      this.#end(id, report);
      return;
    }
    turn.onReport(report);
  }

  /**
   * Ends every turn as failed, as the host going away does.
   */
  failAll(): void {
    for (const id of [...this.#running.keys()]) this.#end(id, UNREACHABLE);
  }

  /**
   * Ends turn `id` with `report`, once.
   */
  #end(id: number, report: TurnReport): void {
    const turn = this.#running.get(id);
    if (turn === undefined || turn.ended) return;
    turn.ended = true;
    if (turn.timer !== null) clearTimeout(turn.timer);
    this.#running.delete(id);
    turn.onReport(report);
  }

  /**
   * Posts a message about a turn; a port that fails is logged by its kind, never thrown into the
   * turn's caller.
   */
  #send(message: WorkerMessage): void {
    try {
      this.#post(message);
    } catch (error) {
      logError(toNotoriousError(error, "core"));
    }
  }
}
