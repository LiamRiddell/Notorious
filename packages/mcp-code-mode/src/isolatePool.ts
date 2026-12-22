/**
 * @module
 * The loader's ready isolates (ADR-0413, ADR-0490): a few isolate hosts, each a child process,
 * kept started with a fresh isolate, so a run starts on one at once. A host whose run ended
 * cleanly is taken back, makes a fresh isolate and waits again, so the engine loads once a host
 * rather than once a run; a host whose run ended any other way (a fault, a silence, its wall time,
 * a cancel) is killed, never reused.
 *
 * The pool is the one place children are started, and the supervisor (childSupervisor.ts) bounds
 * them: at most `maxChildren` are alive at once, spares and running hosts together; a run that
 * finds none free waits for one, up to a limit, and is then refused as busy; and too many failures
 * in a minute stop the starting of children for a while. A host that dies while it waits is
 * dropped and counted a failure.
 *
 * A host on its way (a new process starting, or a host taken back making its next isolate) is
 * claimed by the run that waits for it, so no two runs are ever handed one host. A run with no
 * host waiting claims a host making its next isolate first, which takes about a millisecond,
 * before a new process. The pool keeps at most `spares` hosts waiting and starts a new process
 * only when fewer are waiting or on their way, after the run that found it short has started, so
 * starting one never delays that run and a steady stream of runs starts no process at all.
 */
import { logFailure } from "@notorious/validation/errorReports";
import { UnexpectedError } from "@notorious/validation/errors";
import { busyError, ChildSupervisor, type SupervisorOptions } from "./childSupervisor.ts";
import type { ChildCommand } from "./childCommand.ts";
import { endWords, StartedIsolate } from "./isolateHandle.ts";

/**
 * How many ready hosts a loader keeps waiting unless told otherwise: one, since a process holds
 * about 100 MB, and the supervisor allows two children alive in all.
 */
export const DEFAULT_SPARES = 1;

/**
 * How a host's run ended, as the pool is told when it takes the host back: `clean` when the
 * isolate said how the script ended, `ended` when the loader ended the run itself (its wall time,
 * a cancel), `failed` when the child exited, crashed, was silent or sent what it may not.
 */
export type HostOutcome = "clean" | "ended" | "failed";

/**
 * A host on its way: a new process starting, or a host taken back making its next isolate. Its
 * promise answers the host, or null when it failed (logged, and the host ended). A run that waits
 * for it claims it.
 */
interface OnItsWay {
  readonly host: Promise<StartedIsolate | null>;
  readonly preparing: boolean;
  claimed: boolean;
}

/**
 * A run waiting for a host while every child is alive.
 */
interface Waiter {
  readonly resolve: (host: StartedIsolate) => void;
  readonly reject: (error: unknown) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The ready isolate hosts of one loader.
 */
export class IsolatePool {
  readonly #command: ChildCommand | undefined;
  readonly #spares: number;
  readonly #supervisor: ChildSupervisor;
  readonly #ready: StartedIsolate[] = [];
  readonly #onItsWay = new Set<OnItsWay>();
  readonly #alive = new Set<StartedIsolate>();
  readonly #waiters: Waiter[] = [];
  /**
   * The hosts script sessions hold, apart from the children the supervisor bounds.
   */
  readonly #pinned = new Set<StartedIsolate>();
  #refillQueued = false;
  #closed = false;

  /**
   * A pool that keeps `spares` hosts ready, started at once; with none, each run gets a host of
   * its own that is ended after it. `command` starts them (the package's own unless a test gives
   * a stand-in).
   */
  constructor(
    command: ChildCommand | undefined,
    spares: number,
    limits: SupervisorOptions = {},
  ) {
    this.#command = command;
    this.#spares = Math.max(0, Math.floor(spares));
    this.#supervisor = new ChildSupervisor(limits);
    this.#refill();
  }

  /**
   * How many hosts are ready and waiting now.
   */
  get waiting(): number {
    return this.#ready.length;
  }

  /**
   * How many child processes are alive now: ready, on their way and running scripts.
   */
  get alive(): number {
    return this.#supervisor.alive;
  }

  /**
   * The operating system's ids of the child processes alive now, for a test that checks each
   * script ran in a process of its own and that the process is gone after.
   */
  get childPids(): readonly number[] {
    return [...this.#alive].map((host) => host.child.pid);
  }

  /**
   * The rule that bounds the children, for a test that reads it.
   */
  get supervisor(): ChildSupervisor {
    return this.#supervisor;
  }

  /**
   * Starts one host process, counted and tracked from the moment it starts. A start that fails is
   * counted a failure and thrown.
   */
  async #spawn(): Promise<StartedIsolate> {
    this.#supervisor.reserve();
    try {
      const host = await StartedIsolate.start(
        this.#command === undefined ? {} : {
          command: this.#command,
        },
      );
      this.#alive.add(host);
      // A host that dies on its own while idle is dropped; a run that holds it sets its own.
      this.#watch(host);
      return host;
    } catch (error) {
      this.#supervisor.free();
      this.#supervisor.failed();
      throw error;
    }
  }

  /**
   * Drops a host that dies on its own while it waits, and counts it a failure.
   */
  #watch(host: StartedIsolate): void {
    host.child.onclose = (end) => {
      // A pool being closed ends its own hosts, which is no failure.
      if (this.#closed) return;
      logFailure(
        new UnexpectedError({
          code: "codemode.isolate",
          message: `an idle isolate ended: ${endWords(end)}`,
          context: { reason: end.reason },
        }),
      );
      this.#drop(host);
      this.#supervisor.failed();
      this.#refillSoon();
    };
  }

  /**
   * Forgets a host that is no longer alive; true when it was counted.
   */
  #drop(host: StartedIsolate): boolean {
    const index = this.#ready.indexOf(host);
    if (index >= 0) this.#ready.splice(index, 1);
    if (!this.#alive.delete(host)) return false;
    this.#supervisor.free();
    this.#serveWaiters();
    return true;
  }

  /**
   * Kills a host's process and forgets it.
   */
  #end(host: StartedIsolate): void {
    host.stop();
    this.#drop(host);
  }

  /**
   * Follows a host on its way: once it arrives it goes to the run that waits for one, or waits in
   * the pool, unless a run claimed it, the pool is closed or full.
   */
  #follow(host: Promise<StartedIsolate | null>, preparing: boolean): OnItsWay {
    const onItsWay: OnItsWay = { host, preparing, claimed: false };
    this.#onItsWay.add(onItsWay);
    host.then((arrived) => {
      this.#onItsWay.delete(onItsWay);
      if (arrived === null) return this.#refillSoon();
      if (onItsWay.claimed) return;
      this.#arrived(arrived);
    });
    return onItsWay;
  }

  /**
   * A host with a fresh isolate: handed to the first run waiting for one, else kept ready, else
   * ended when the pool is closed or full.
   */
  #arrived(host: StartedIsolate): void {
    const waiter = this.#waiters.shift();
    if (waiter !== undefined) {
      clearTimeout(waiter.timer);
      host.child.onclose = null;
      return waiter.resolve(host);
    }
    if (this.#closed || this.#ready.length >= this.#spares) return this.#end(host);
    this.#watch(host);
    this.#ready.push(host);
  }

  /**
   * A new process starting; one that fails to start is logged and answers null.
   */
  #start(): OnItsWay {
    const host = this.#spawn().catch((error: unknown) => {
      logFailure(error);
      return null;
    });
    return this.#follow(host, false);
  }

  /**
   * Starts a process for a run that waits, now that a child has freed.
   */
  #serveWaiters(): void {
    while (this.#waiters.length > 0 && this.#supervisor.mayStart && !this.#closed) {
      const waiter = this.#waiters.shift();
      if (waiter === undefined) return;
      clearTimeout(waiter.timer);
      this.#spawn().then(waiter.resolve, waiter.reject);
    }
  }

  /**
   * Starts processes until `spares` hosts are waiting or on their way unclaimed, as the
   * supervisor allows; with `least`, only until one is. A host taken for a run comes back after
   * it, so a take asks only for the least, and a host ended asks for the whole count again.
   */
  #refill(least = false): void {
    if (this.#closed) return;
    const target = least ? Math.min(1, this.#spares) : this.#spares;
    const unclaimed = [...this.#onItsWay].filter((each) => !each.claimed).length;
    for (let count = this.#ready.length + unclaimed; count < target; count += 1) {
      if (!this.#supervisor.mayStart) return;
      this.#start();
    }
  }

  /**
   * Refills after the current run has started: starting a process takes the time of a few
   * milliseconds of this thread, which the run that found the pool short is not charged.
   */
  #refillSoon(least = false): void {
    if (this.#closed) return;
    if (least && this.#refillQueued) return;
    this.#refillQueued = true;
    setTimeout(() => {
      this.#refillQueued = false;
      this.#refill(least);
    }, 0);
  }

  /**
   * A ready host for one run: one waiting, else one making its next isolate, else one starting,
   * else a new one, else one that frees within the supervisor's wait. Throws a
   * LimitExceededError `codemode.paused` while starting is paused, `codemode.busy` when no child
   * frees in time, and an UnexpectedError `codemode.isolate` when a host cannot be started.
   */
  async take(key?: string): Promise<StartedIsolate> {
    this.#supervisor.assertNotPaused(key);
    const waiting = this.#ready.pop();
    if (waiting !== undefined) {
      waiting.child.onclose = null;
      this.#refillSoon(true);
      return waiting;
    }
    const unclaimed = [...this.#onItsWay].filter((each) => !each.claimed);
    const next = unclaimed.find((each) => each.preparing) ?? unclaimed[0];
    if (next !== undefined) {
      next.claimed = true;
      this.#refillSoon(true);
      // A host that failed on its way is passed over for a new process of this run's own.
      const arrived = await next.host;
      if (arrived !== null) {
        arrived.child.onclose = null;
        return arrived;
      }
    }
    if (this.#supervisor.mayStart) return await this.#spawn();
    this.#supervisor.assertNotPaused(key);
    return await this.#wait();
  }

  /**
   * Waits for a child to free, up to the supervisor's wait.
   */
  #wait(): Promise<StartedIsolate> {
    return new Promise<StartedIsolate>((resolve, reject) => {
      const timer = setTimeout(() => {
        const at = this.#waiters.findIndex((each) => each.timer === timer);
        if (at >= 0) this.#waiters.splice(at, 1);
        reject(busyError(this.#supervisor.waitMs));
      }, this.#supervisor.waitMs);
      this.#waiters.push({ resolve, reject, timer });
    });
  }

  /**
   * Takes back a host after its run. One whose run ended cleanly makes a fresh isolate and waits
   * again while the pool has room; any other is killed and a new one starts in its place. A host
   * the child ended itself is counted a failure, against `key` when the run had one.
   */
  give(host: StartedIsolate, outcome: HostOutcome, key?: string): void {
    host.child.onmessage = null;
    host.child.onclose = null;
    // A child a script made fail counts against that script's key, so no key pauses another.
    if (outcome === "failed") this.#supervisor.failed(key);
    const keep = this.#spares > 0 || this.#waiters.length > 0;
    if (outcome !== "clean" || host.spent || this.#closed || !keep) {
      this.#end(host);
      this.#refillSoon();
      return;
    }
    const prepared = host.prepare().then(
      () => host,
      (error: unknown) => {
        // A host that cannot make its next isolate is stuck or gone: logged, counted, ended. One
        // the pool itself ended meanwhile (the pool closed) is neither.
        if (!host.stopped) {
          logFailure(error);
          this.#supervisor.failed();
        }
        this.#end(host);
        return null;
      },
    );
    this.#follow(prepared, true);
  }

  /**
   * Starts a host of its own for a script session (ADR-0413 decision 16): it is not one of the
   * children the supervisor bounds, since a session holds its child for minutes and would starve
   * every other run; the session table bounds how many there are. A start that fails is counted a
   * failure and thrown, and a pool that is paused or closed starts none.
   */
  async spawnPinned(key?: string): Promise<StartedIsolate> {
    if (this.#closed) throw busyError(0);
    this.#supervisor.assertNotPaused(key);
    try {
      const host = await StartedIsolate.start(
        this.#command === undefined ? {} : { command: this.#command },
      );
      this.#pinned.add(host);
      // A pool closed while the host started ends it.
      if (this.#closed) this.releasePinned(host);
      return host;
    } catch (error) {
      this.#supervisor.failed();
      throw error;
    }
  }

  /**
   * Ends a session's host: its process is killed and it is forgotten.
   */
  releasePinned(host: StartedIsolate, failedFor?: string): void {
    host.stop();
    this.#pinned.delete(host);
    if (failedFor !== undefined) this.#supervisor.failed(failedFor);
  }

  /**
   * Kills every host, ready, on its way or running a script, so no process outlives the loader,
   * and refuses the runs that wait for one.
   */
  async close(): Promise<void> {
    this.#closed = true;
    for (const waiter of this.#waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(busyError(0));
    }
    // A run holding a host hears that its process was ended, and is answered canceled.
    for (const host of [...this.#alive]) {
      host.stop(true);
      this.#drop(host);
    }
    for (const host of [...this.#pinned]) {
      host.stop(true);
      this.#pinned.delete(host);
    }
    const unclaimed = [...this.#onItsWay].filter((each) => !each.claimed);
    // A host that arrives after the close is ended by `#arrived`; one still starting is ended
    // by `#spawn` when it comes.
    await Promise.all(unclaimed.map((each) => each.host));
    for (const host of [...this.#alive]) this.#end(host);
  }
}
