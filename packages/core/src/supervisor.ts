/**
 * @module
 * The supervisor (docs/architecture/core.md, "Resilient by design", ADR-0032): it pings every
 * worker it watches each second with the typed ping, and a worker that fails or stays silent
 * for three seconds is restarted after 100 ms, doubling to 5 s while it keeps failing. A worker
 * that fails three times in a minute is stopped and left stopped, so a crash never loops; the
 * rest of the app keeps running.
 *
 * ```mermaid
 * flowchart LR
 *   PING["Ping every second"] -->|"answered"| PING
 *   PING -->|"silent 3 s"| TELL{"starved or dead?<br/>(ADR-0601)"}
 *   TELL -->|"starved: the machine was late,<br/>the worker's loop ran,<br/>or it is busy under 30 s"| PING
 *   TELL -->|"dead"| COUNT["Count the failure"]
 *   PING -->|"the worker failed"| COUNT
 *   COUNT -->|"under 3 in a minute"| WAIT["Wait 100 ms, doubling to 5 s"] --> RESTART["Restart"] --> PING
 *   COUNT -->|"3 in a minute"| STOP["Stop it, and say so"]
 * ```
 *
 * A silent worker is not always a dead one (ADR-0601, superseding the silence rule of ADR-0032): two
 * test runs sharing a machine starve a worker for seconds. Before it counts silence as a failure
 * the supervisor asks three witnesses, each read without asking the worker anything: its own
 * ping timer (late means the whole machine was starved), the worker's beat (it moved, so the loop
 * ran since the ping), and the worker's busy mark (running one task for less than the patience).
 * A worker none of them excuses is dead or hung and is restarted as before, and a worker excused
 * for a whole minute is not excused again.
 *
 * Every failure it sees is a typed error (ADR-0321): it is logged, with the worker's own error as
 * its cause when the worker said one, and a worker stopped for good is logged as
 * `worker.stopped`, the error the crash screen reads.
 */
import { LATE_TIMER_MS, ProtocolError } from "@notorious/protocol";
import type { WorkerVitals } from "@notorious/protocol/workerLife";
import {
  InvalidOperationError,
  IOError,
  type NotoriousError,
  toNotoriousError,
} from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The time the supervisor runs on: the real clock, or a test's.
 */
export interface SupervisorClock {
  now(): number;
  /**
   * Runs `run` after `ms`; answers a function that cancels it.
   */
  schedule(run: () => void, ms: number): () => void;
}

/**
 * The real clock.
 */
export const REAL_SUPERVISOR_CLOCK: SupervisorClock = {
  now: () => performance.now(),
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

/**
 * The supervisor's timings and limits, as core.md sets them.
 */
export const SUPERVISION = Object.freeze({
  pingMs: 1_000,
  silentMs: 3_000,
  firstBackoffMs: 100,
  maxBackoffMs: 5_000,
  failureWindowMs: 60_000,
  maxFailures: 3,
});

/**
 * How long a silent worker is waited for (ADR-0601): a worker running one task that has not
 * marked itself busy again is given `busyPatienceMs` before its silence counts as a hang, and no
 * worker is excused for longer than `excusedLimitMs` in a row, so one that never answers is
 * restarted in the end.
 */
export const PATIENCE: SupervisorPatience = Object.freeze({
  busyPatienceMs: 30_000,
  excusedLimitMs: 60_000,
});

/**
 * How long a supervisor waits for a busy worker and for one it keeps excusing.
 */
export interface SupervisorPatience {
  readonly busyPatienceMs: number;
  readonly excusedLimitMs: number;
}

/**
 * Why a silent worker was not counted as failed: the supervisor's own timer ran late (the machine
 * was starved), the worker's loop ran since the ping, or it is busy with one task (ADR-0601).
 */
export type StarvedReason = "host-late" | "worker-ran" | "worker-busy";

/**
 * A worker the supervisor watches.
 */
export interface Supervised {
  /**
   * How the worker is named when it is stopped ("board worker 2").
   */
  readonly name: string;
  /**
   * Pings the worker; rejects when it does not answer within `timeoutMs` or answers wrongly.
   */
  ping(timeoutMs: number): Promise<void>;
  /**
   * Starts the worker again, as fresh.
   */
  restart(): Promise<void>;
  /**
   * What the worker's shared life says of it without asking it, or null for a worker with none
   * (ADR-0601). A silent worker whose beat moved, or that is busy with one task, is slow, not
   * dead.
   */
  vitals?(): WorkerVitals | null;
  /**
   * Stops the worker for good, after too many failures.
   */
  stop(): void;
  /**
   * The code of the error logged when the worker is stopped for good: `worker.stopped` unless
   * given, `core.stopped` for the core worker its host watches (#1273).
   */
  readonly stoppedCode?: "worker.stopped" | "core.stopped";
}

/**
 * What the supervisor knows of one worker.
 */
interface Watched {
  readonly unit: Supervised;
  failures: number[];
  backoffMs: number;
  restarting: boolean;
  stopped: boolean;
  cancel: () => void;
  /**
   * When the next ping is due, on the clock, to measure how late it ran.
   */
  due: number;
  /**
   * The worker's beat last read, and when it was last seen to move. Only equality is used, never
   * order: the beat is a counter that wraps and restarts with a fresh worker.
   */
  beat: number | null;
  beatMovedAt: number;
  /**
   * When the worker was first excused in the run of silences it is in now, or null.
   */
  excusedSince: number | null;
}

/**
 * Watches workers, restarts the ones that fail and stops the ones that keep failing.
 */
export class Supervisor {
  readonly #clock: SupervisorClock;
  readonly #watched = new Set<Watched>();
  readonly #stoppedListeners = new Set<(name: string) => void>();
  readonly #starvedListeners = new Set<(name: string, reason: StarvedReason) => void>();
  readonly #crashListeners = new Set<
    (error: NotoriousError, did: "restart-worker" | "stopped") => void
  >();
  #closed = false;

  readonly #log: (error: NotoriousError) => void;
  readonly #patience: SupervisorPatience;

  /**
   * Supervises on `clock`, logging each failure it sees with `log`. `patience` shortens how
   * long a busy or an excused worker is waited for, for the tests that hang a real worker.
   */
  constructor(
    clock: SupervisorClock = REAL_SUPERVISOR_CLOCK,
    log: (error: NotoriousError) => void = logError,
    patience: SupervisorPatience = PATIENCE,
  ) {
    this.#clock = clock;
    this.#log = log;
    this.#patience = patience;
  }

  /**
   * Starts watching a worker; answers the function its owner calls when the worker fails, so
   * the failure is handled at once rather than at the next ping. Given the error it failed
   * with, that error is the one logged and recorded; without one, it is `worker.failed`.
   */
  watch(unit: Supervised): (cause?: unknown) => void {
    const watched: Watched = {
      unit,
      failures: [],
      backoffMs: SUPERVISION.firstBackoffMs,
      restarting: false,
      stopped: false,
      cancel: () => {},
      due: this.#clock.now(),
      beat: unit.vitals?.()?.beat ?? null,
      beatMovedAt: this.#clock.now(),
      excusedSince: null,
    };
    this.#watched.add(watched);
    this.#schedulePing(watched);
    return (cause?: unknown) => this.#failed(watched, cause ?? null);
  }

  /**
   * Stops watching a worker, as when its vault is closed.
   */
  unwatch(unit: Supervised): void {
    for (const watched of this.#watched) {
      if (watched.unit !== unit) continue;
      watched.cancel();
      this.#watched.delete(watched);
    }
  }

  /**
   * Tells `listener` the name of each worker stopped after too many failures.
   */
  onStopped(listener: (name: string) => void): void {
    this.#stoppedListeners.add(listener);
  }

  /**
   * Tells `listener` each time a silent worker was left running because it was starved, not dead,
   * with the witness that said so (ADR-0601).
   */
  onStarved(listener: (name: string, reason: StarvedReason) => void): void {
    this.#starvedListeners.add(listener);
  }

  /**
   * Tells `listener` of each failure as a crash the recovery handled: the worker's error and
   * that it was restarted, then, once it failed too often, `worker.stopped` and that it was
   * stopped for good. The crash log (#1272) is told this way.
   */
  onCrash(listener: (error: NotoriousError, did: "restart-worker" | "stopped") => void): void {
    this.#crashListeners.add(listener);
  }

  /**
   * The workers stopped after too many failures, by name.
   */
  get stopped(): string[] {
    return [...this.#watched].filter((watched) => watched.stopped).map((watched) =>
      watched.unit.name
    );
  }

  /**
   * Stops watching every worker.
   */
  close(): void {
    this.#closed = true;
    for (const watched of this.#watched) watched.cancel();
  }

  #schedulePing(watched: Watched): void {
    if (this.#closed || watched.stopped) return;
    watched.due = this.#clock.now() + SUPERVISION.pingMs;
    watched.cancel = this.#clock.schedule(() => void this.#ping(watched), SUPERVISION.pingMs);
  }

  async #ping(watched: Watched): Promise<void> {
    if (this.#closed || watched.stopped || watched.restarting) return;
    const late = this.#clock.now() - watched.due;
    const before = watched.unit.vitals?.() ?? null;
    this.#noteBeat(watched, before);
    try {
      await watched.unit.ping(SUPERVISION.silentMs);
    } catch (error) {
      const excuse = this.#excuse(watched, error, late, before);
      if (excuse !== null) {
        // Slow, not dead: left as it is and asked again, which is what a starved worker needs.
        for (const listener of this.#starvedListeners) listener(watched.unit.name, excuse);
        this.#schedulePing(watched);
        return;
      }
      // A silent or failed worker is restarted; why is kept in the log.
      this.#failed(watched, error);
      return;
    }
    watched.excusedSince = null;
    // A worker that has run a whole failure window since its last failure starts afresh.
    const last = watched.failures.at(-1);
    if (last === undefined || this.#clock.now() - last >= SUPERVISION.failureWindowMs) {
      watched.backoffMs = SUPERVISION.firstBackoffMs;
    }
    this.#schedulePing(watched);
  }

  /**
   * Remembers `vitals`' beat, and when it last moved.
   */
  #noteBeat(watched: Watched, vitals: WorkerVitals | null): void {
    if (vitals === null || vitals.beat === watched.beat) return;
    watched.beat = vitals.beat;
    watched.beatMovedAt = this.#clock.now();
  }

  /**
   * Why a worker whose ping timed out is slow rather than dead, or null when nothing excuses it
   * (ADR-0601). Only silence is excused: a worker that failed, or answered wrongly, is not.
   */
  #excuse(
    watched: Watched,
    error: unknown,
    late: number,
    before: WorkerVitals | null,
  ): StarvedReason | null {
    if (!(error instanceof ProtocolError) || error.reason !== "timeout") return null;
    const now = this.#clock.now();
    if (
      watched.excusedSince !== null && now - watched.excusedSince >= this.#patience.excusedLimitMs
    ) {
      return null;
    }
    const after = watched.unit.vitals?.() ?? null;
    this.#noteBeat(watched, after);
    const reason = this.#witness(watched, late, before, after, now);
    if (reason !== null) watched.excusedSince ??= now;
    return reason;
  }

  /**
   * The first of the three witnesses that speaks for a silent worker, or null.
   */
  #witness(
    watched: Watched,
    late: number,
    before: WorkerVitals | null,
    after: WorkerVitals | null,
    now: number,
  ): StarvedReason | null {
    if (late > LATE_TIMER_MS) return "host-late";
    if (before !== null && after !== null && after.beat !== before.beat) return "worker-ran";
    if (after?.busy === true && now - watched.beatMovedAt < this.#patience.busyPatienceMs) {
      return "worker-busy";
    }
    return null;
  }

  /**
   * Counts a failure, then restarts the worker after its backoff, or stops it for good.
   */
  #failed(watched: Watched, cause: unknown): void {
    if (this.#closed || watched.stopped || watched.restarting) return;
    const failure = cause === null
      ? new IOError({
        code: "worker.failed",
        message: `${watched.unit.name} failed`,
        context: { worker: watched.unit.name.slice(0, 64) },
      })
      : toNotoriousError(cause, "core");
    if (cause !== null) this.#record(failure);
    watched.cancel();
    // Only the failures inside the window count toward stopping the worker for good.
    const now = this.#clock.now();
    watched.failures = [...watched.failures, now].filter((time) =>
      now - time < SUPERVISION.failureWindowMs
    );
    // A failure only an app restart mends (ADR-0451: more workers that would not stop than the
    // thread tolerates) stops the worker at once; starting it again would only fail again.
    if (watched.failures.length >= SUPERVISION.maxFailures || failure.recovery === "restart-app") {
      watched.stopped = true;
      watched.unit.stop();
      const stopped = new InvalidOperationError({
        code: watched.unit.stoppedCode ?? "worker.stopped",
        message: `${watched.unit.name} failed too often and was stopped`,
        cause: failure,
        context: { worker: watched.unit.name.slice(0, 64), failures: watched.failures.length },
      });
      this.#record(stopped);
      this.#crashed(stopped, "stopped");
      for (const listener of this.#stoppedListeners) listener(watched.unit.name);
      return;
    }
    watched.restarting = true;
    this.#crashed(failure, "restart-worker");
    const delay = watched.backoffMs;
    watched.backoffMs = Math.min(SUPERVISION.maxBackoffMs, watched.backoffMs * 2);
    watched.cancel = this.#clock.schedule(() => void this.#restart(watched), delay);
  }

  /**
   * Logs one failure. A log that throws never stops the supervisor: the error, and why the log
   * failed, go to the default log instead.
   */
  #record(error: NotoriousError): void {
    try {
      this.#log(error);
    } catch (logFailure) {
      logError(error);
      logError(toNotoriousError(logFailure, "core"));
    }
  }

  /**
   * Tells each crash listener of a failure. A listener that throws is logged, never the end of
   * the supervision.
   */
  #crashed(error: NotoriousError, did: "restart-worker" | "stopped"): void {
    for (const listener of this.#crashListeners) {
      try {
        listener(error, did);
      } catch (listenerFailure) {
        logError(toNotoriousError(listenerFailure, "core"));
      }
    }
  }

  async #restart(watched: Watched): Promise<void> {
    if (this.#closed) return;
    try {
      await watched.unit.restart();
      watched.restarting = false;
      // A fresh worker has a fresh life, with a beat of its own.
      watched.excusedSince = null;
      watched.beat = watched.unit.vitals?.()?.beat ?? null;
      watched.beatMovedAt = this.#clock.now();
      this.#schedulePing(watched);
    } catch (error) {
      // A worker that cannot even start counts as failing again.
      watched.restarting = false;
      this.#failed(watched, error);
    }
  }
}
