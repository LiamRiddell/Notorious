/**
 * @module
 * The loader (ADR-0413): it gives each script a fresh isolate, hands it the script and its limits,
 * answers its binding calls through the bindings it was given, and throws the isolate away when
 * the script ends, fails, runs out of a limit or is canceled. Isolates come from isolate hosts,
 * workers that load QuickJS's engine once and make a fresh isolate for each script; the pool
 * (isolatePool.ts) keeps three hosts ready, each with its isolate made, so a run does not wait. A
 * host whose run ended cleanly makes its next isolate and waits again; any other is ended.
 *
 * The loader holds what the isolate never sees: the agent's session, scope and key are inside the
 * bindings function, which the gateway builds; the isolate only names a command and its input. It
 * is the owner of the isolate's failures (ADR-0319): a crash, a silent isolate or a stopped worker
 * is caught, logged, answered to the agent, and the next run gets a fresh isolate.
 */
import { logFailure } from "@notorious/validation/errorReports";
import { LimitExceededError, UnexpectedError } from "@notorious/validation/errors";
import { readBindingInput } from "./bindingInput.ts";
import { cutText } from "./isolate/cutText.ts";
import { type ChildCommand, childCommand } from "./childCommand.ts";
import type { ChildEnd } from "./childProcess.ts";
import {
  CHILD_WAIT_MS,
  KeyChildren,
  MAX_CHILDREN,
  PAUSE_MS,
  type SupervisorOptions,
} from "./childSupervisor.ts";
import {
  endWords,
  type IsolateMessage,
  readIsolateMessage,
  type StartedIsolate,
} from "./isolateHandle.ts";
import { DEFAULT_SPARES, type HostOutcome, IsolatePool } from "./isolatePool.ts";
import { RunSlots, type SlotOptions } from "./runSlots.ts";
import {
  type BindingAnswer,
  type Bindings,
  DEFAULT_LIMITS,
  HARD_WALL_MS,
  MAX_ANSWER_CHARACTERS,
  MAX_OUTPUT_MESSAGES,
  MAX_RUN_LINE_CHARACTERS,
  MAX_SCRIPT_CHARACTERS,
  MESSAGES_BEYOND_CALLS,
  type RunError,
  type RunLimits,
  type RunResult,
  type SessionEndReason,
} from "./runTypes.ts";
import {
  type Claim,
  ScriptSessions,
  type SessionEntry,
  type SessionLimits,
} from "./scriptSessions.ts";
import { CheckerStripper, type TypeStripper } from "./typeStripper.ts";
import { busyRefusal, readCheck, refusedRun, typesRefusal } from "./refusedRun.ts";
import { ChildSemanticChecker, type SemanticChecker } from "./checker/semanticChecker.ts";

/**
 * How a loader is made.
 */
export interface LoaderOptions {
  /**
   * The limits on runs held at once, per app and per key, and on a key's time; runSlots.ts's
   * constants unless given.
   */
  readonly slots?: SlotOptions;
  /**
   * Whether ready isolates are kept started; true unless given. With false, each run starts a
   * host of its own, which is ended after it.
   */
  readonly spare?: boolean;
  /**
   * How many ready isolates are kept started when `spare` is not false; DEFAULT_SPARES unless
   * given.
   */
  readonly spares?: number;
  /**
   * The module a child process runs, the package's own unless given (a test's stand-in breaks it
   * on purpose). The program that runs it is always `Deno.execPath()`.
   */
  readonly isolateUrl?: URL;
  /**
   * The command that starts a child process, which replaces `isolateUrl` when given: a test's
   * way to start a program of its own. Never set in the app.
   */
  readonly command?: ChildCommand;
  /**
   * The limits on child processes alive at once and on their failures; childSupervisor.ts's
   * constants unless given.
   */
  readonly children?: SupervisorOptions;
  /**
   * Told once for each run that Code Mode stopped itself, or whose child ended on its own: the
   * core hands it to its watchdog, so the person is told and the crash log written. It is given
   * safe facts only and never throws into the run.
   */
  readonly onStopped?: (stopped: RunStopped) => void;
  /**
   * The limits on script sessions (idle time, total time, how many); scriptSessions.ts's
   * constants unless given.
   */
  readonly sessions?: SessionLimits;
  /**
   * The type stripper; a checker worker unless given.
   */
  readonly stripper?: TypeStripper;
  /**
   * The semantic type check (ADR-0626): a child process of its own, unless given (a test's stand-in).
   * A run given declarations is checked against them before it runs, and one given none, or in a
   * script session, is not.
   */
  readonly semanticChecker?: SemanticChecker;
}

/**
 * Why Code Mode ended a run that did not end itself, as the core's watchdog is told: the kill at
 * the wall time, a child ended as wedged (silent past its CPU time with no command outstanding), a
 * child that exited, sent what it may not or sent a line past the limit, or Code Mode pausing
 * itself, for a key or for the app, after too many failures.
 */
export interface RunStopped {
  readonly reason:
    | "wall-time"
    | "wedged"
    | "paused"
    | "child-exited"
    | "child-junk"
    | "child-oversized"
    | "child-backlogged";
  /**
   * The child's exit code, for `child-exited`.
   */
  readonly exitCode?: number;
  /**
   * How long the run lasted, in milliseconds.
   */
  readonly wallMs: number;
  /**
   * How long the pause lasts from now, in milliseconds, for `paused`.
   */
  readonly pausedForMs?: number;
  /**
   * Whose starting is paused, for `paused`: every key ("app") or one key ("key").
   */
  readonly pauseScope?: "app" | "key";
}

/**
 * What one run is given besides its script and bindings.
 */
export interface RunOptions {
  readonly limits?: Partial<RunLimits>;
  readonly signal?: AbortSignal;
  /**
   * Told each line of the script's output as it is kept, while the script runs (#1775): within
   * the output limit, so what it hears is a prefix of the run's output. A sink that throws is
   * logged and the run goes on.
   */
  readonly onOutput?: (line: string) => void;
  /**
   * The seed of the script's `Math.random`, recorded for a replay.
   */
  readonly seed?: number;
  /**
   * The script's clock, `Date.now()`; the run's start unless given.
   */
  readonly now?: number;
  /**
   * The session's declarations: given, a script that declares or computes with types is refused
   * before it runs, and one that type-checks is checked against them in a child process (ADR-0626).
   */
  readonly declarations?: string;
  /**
   * Whose script it is, the agent's key: runs, checks and time are shared fairly across keys. A
   * run given none is held as a key of its own.
   */
  readonly key?: string;
  /**
   * The conversation's name for a script session (ADR-0413 decision 16): given, the run's
   * top-level variables are kept for the next run of the same key and name, and the variables of
   * the earlier ones are there. The gateway names the MCP session. The run says what became of
   * the session in its result.
   */
  readonly session?: string;
  /**
   * What the key may do now, as a text that changes when it does: a session opened under another
   * scope ends, so a script never keeps what a scope since taken away let it read. Read with
   * `session`; none reads as the same scope each time.
   */
  readonly scope?: string;
}

/**
 * What a run costs its key: the script's CPU time and its check's time (at least a quarter of the
 * time it held its slot) when the isolate said how it ended, and otherwise the whole time it held its slot, so a run cannot end itself uncleanly
 * (a fault, its wall time, a silence) to go uncharged (security review H4).
 */
export function chargeOf(result: RunResult | null, checkMs: number, heldMs: number): number {
  const cpuMs = result?.cpuMs ?? -1;
  // A clean run is charged its CPU and check time, and at least a quarter of the time it held its
  // slot, so a script that waits on slow commands is not free (final pass F3).
  return cpuMs >= 0 ? Math.max(cpuMs + checkMs, heldMs / 4) : Math.max(heldMs, checkMs);
}

/**
 * Whether a run has sent more messages than it may: a call message for each of its calls and no more
 * than the run's call limit, an output message for each call (the output held is posted before the
 * call, to keep the order) and `MAX_OUTPUT_MESSAGES` more, and in all no more than two for each
 * call and `MESSAGES_BEYOND_CALLS` more. A script that logs and awaits a call over and over is
 * within these; one that posts messages in a tight loop is not (H2 of the security review).
 */
export function tooManyMessages(
  counts: { readonly messages: number; readonly outputs: number; readonly calls: number },
  callLimit: number,
): boolean {
  return counts.calls > callLimit ||
    counts.outputs > counts.calls + MAX_OUTPUT_MESSAGES ||
    counts.messages > 2 * counts.calls + MESSAGES_BEYOND_CALLS;
}

/**
 * How long past its CPU time a child may be silent, with no command outstanding, before it is
 * ended as wedged: the interrupt stops anything inside the isolate at the CPU time, so more
 * silence than that, and a little for a busy machine, is a thread held in a native call.
 */
export const WEDGE_GRACE_MS = 2_000;

/**
 * How often a run looks for a wedged child.
 */
const WEDGE_CHECK_MS = 250;

/**
 * The loader.
 */
export class IsolateLoader {
  readonly #slots: RunSlots;
  readonly #pool: IsolatePool;
  readonly #stripper: TypeStripper;
  readonly #semantic: SemanticChecker;
  readonly #onStopped: ((stopped: RunStopped) => void) | undefined;
  readonly #keyChildren: KeyChildren;
  readonly #sessions: ScriptSessions;
  #closed = false;
  #unnamed = 0;

  /**
   * A loader; it starts its ready isolates at once when it keeps them.
   */
  constructor(options: LoaderOptions = {}) {
    this.#slots = new RunSlots(options.slots);
    const spares = options.spare === false ? 0 : options.spares ?? DEFAULT_SPARES;
    const command = options.command ??
      (options.isolateUrl === undefined
        ? undefined
        : childCommand(Deno.execPath(), options.isolateUrl));
    this.#onStopped = options.onStopped;
    // A pause is told to the watchdog once, as it begins, so the person is told when Code Mode
    // stops taking runs and not once for each run it refuses.
    const pauseMs = options.children?.pauseMs ?? PAUSE_MS;
    const told = (scope: "app" | "key") =>
      this.#onStopped?.({ reason: "paused", wallMs: 0, pausedForMs: pauseMs, pauseScope: scope });
    this.#pool = new IsolatePool(command, spares, { onPause: told, ...options.children });
    // One key never holds every child (security review J2): it holds one fewer than are alive.
    this.#keyChildren = new KeyChildren(
      (options.children?.maxChildren ?? MAX_CHILDREN) - 1,
      options.children?.waitMs ?? CHILD_WAIT_MS,
    );
    this.#stripper = options.stripper ?? new CheckerStripper();
    this.#semantic = options.semanticChecker ?? new ChildSemanticChecker();
    this.#sessions = new ScriptSessions((host) => this.#pool.releasePinned(host), options.sessions);
  }

  /**
   * How many script sessions are kept now.
   */
  get sessions(): number {
    return this.#sessions.size;
  }

  /**
   * The process ids of the kept script sessions' children, for a test that ends one.
   */
  get sessionPids(): readonly number[] {
    return this.#sessions.pids;
  }

  /**
   * Ends the script sessions of a key (when its scope is revoked or the key removed) or of a
   * conversation (when it ends), each told to its next run as `reason`. Answers how many ended.
   */
  endSessions(
    match: { readonly key?: string; readonly session?: string },
    reason: SessionEndReason = "revoked",
  ): number {
    return this.#sessions.endWhere(match, reason);
  }

  /**
   * How many runs are under way.
   */
  get active(): number {
    return this.#slots.active;
  }

  /**
   * How many child processes are alive: ready, starting and running scripts.
   */
  get children(): number {
    return this.#pool.alive;
  }

  /**
   * The process ids of the children alive now, for a test.
   */
  get childPids(): readonly number[] {
    return this.#pool.childPids;
  }

  /**
   * Runs `script` in a fresh isolate with `bindings` as its only way out. Never throws: every
   * failure is a result with its code.
   */
  async run(script: string, bindings: Bindings, options: RunOptions = {}): Promise<RunResult> {
    const started = performance.now();
    if (this.#closed) return refusedRun("codemode.canceled", "the app is closing", started);
    if (script.length > MAX_SCRIPT_CHARACTERS) {
      const most = `a script is at most ${MAX_SCRIPT_CHARACTERS} characters`;
      return refusedRun("codemode.parse", most, started);
    }
    // A key past its share of the app's runs or of its time is refused with how long to wait.
    // A run named by no key is a key of its own; the gateway names every run's key.
    const key = options.key ?? `run:${this.#unnamed++}`;
    const slot = await this.#slots.acquire(key, options.signal);
    if (!slot.ok) {
      // A run stopped while it waited has nothing to retry, so it is told no time to wait.
      const retry = slot.code === "codemode.canceled" ? undefined : slot.retryAfterMs;
      return refusedRun(slot.code, slot.message, started, undefined, retry);
    }
    const spent = { checkMs: 0 };
    const granted = performance.now();
    let result: RunResult | null = null;
    try {
      result = await this.#runChecked(script, bindings, { ...options, key }, started, spent);
      return result;
    } finally {
      slot.slot.release(chargeOf(result, spent.checkMs, performance.now() - granted));
    }
  }

  async #runChecked(
    script: string,
    bindings: Bindings,
    options: RunOptions,
    started: number,
    spent: { checkMs: number },
  ): Promise<RunResult> {
    const checking = performance.now();
    const stripped = await this.#stripper.strip(
      script,
      options.declarations,
      options.key,
      options.session !== undefined,
    );
    const checkMs = performance.now() - checking;
    spent.checkMs = "checkMs" in stripped && stripped.checkMs !== undefined
      ? stripped.checkMs
      : checkMs;
    if (!stripped.ok && "unavailable" in stripped) {
      return refusedRun(
        "codemode.isolate",
        "the script could not be prepared; run it again",
        started,
      );
    }
    if (!stripped.ok && "busy" in stripped) return busyRefusal(stripped.busy, started);
    // A script that does not type-check is told every error by its line, and nothing runs.
    if (!stripped.ok && "errors" in stripped && stripped.errors !== undefined) {
      return typesRefusal(stripped.errors, stripped.line, started);
    }
    if (!stripped.ok) {
      return refusedRun("codemode.parse", stripped.message, started, stripped.line);
    }
    // A script given declarations is checked against them in a child of its own (ADR-0626); a
    // script session's names come from its earlier runs, which the declarations do not hold, so a
    // session is not checked.
    if (options.declarations !== undefined && options.session === undefined) {
      const asked = performance.now();
      const answer = await this.#semantic.check(script, options.declarations);
      const checked = readCheck(answer, performance.now() - asked, started);
      spent.checkMs += checked.costMs;
      if (checked.refusal !== null) return checked.refusal;
    }
    if (options.signal?.aborted === true) {
      return refusedRun("codemode.canceled", "the run was stopped before it started", started);
    }
    const code = stripped.code;
    if (options.session === undefined) {
      return await this.#runOnce(code, bindings, options, started, checkMs);
    }
    return await this.#runInSession(code, bindings, options, options.session, started, checkMs);
  }

  /**
   * One run in an isolate of its own: the key's share of the children, a child from the pool, and
   * the child handed back after.
   */
  async #runOnce(
    code: string,
    bindings: Bindings,
    options: RunOptions,
    started: number,
    checkMs: number,
  ): Promise<RunResult> {
    // The key's own share of the children, then a child: a run waits for its own key's child, and
    // so a key that holds its share never makes another key's run wait.
    const key = options.key ?? "";
    let isolate: StartedIsolate;
    try {
      await this.#keyChildren.acquire(key);
    } catch (error) {
      return this.#refusedForChild(error, started);
    }
    try {
      isolate = await this.#pool.take(key);
    } catch (error) {
      this.#keyChildren.release(key);
      return this.#refusedForChild(error, started);
    }
    const limits: RunLimits = { ...DEFAULT_LIMITS, ...options.limits };
    isolate.ran();
    const release = (outcome: HostOutcome) => {
      this.#pool.give(isolate, outcome, key);
      this.#keyChildren.release(key);
    };
    return await new IsolateRun(isolate, bindings, limits, started, release, this.#onStopped).run(
      code,
      options,
      checkMs,
    );
  }

  /**
   * One run in a script session (ADR-0413 decision 16): on the kept isolate of its key and
   * conversation, or on a new one pinned to them. The isolate is kept when the script ended well
   * and is ended when it did not, so the variables always match what the board holds. A run with no
   * room for a session runs as a one-run script and says it kept none.
   */
  async #runInSession(
    code: string,
    bindings: Bindings,
    options: RunOptions,
    session: string,
    started: number,
    checkMs: number,
  ): Promise<RunResult> {
    const key = options.key ?? "";
    const scope = options.scope ?? "";
    const claim = this.#sessions.claim(key, session, scope);
    if (claim.kind === "busy") {
      return refusedRun("codemode.busy", "a run is already under way in this session", started);
    }
    if (claim.kind === "full") {
      const plain = await this.#runOnce(code, bindings, options, started, checkMs);
      return { ...plain, session: { continued: false, kept: false, ...endedOf(claim.ended) } };
    }
    const held = await this.#hold(claim, key, session, scope, started);
    if ("refused" in held) return held.refused;
    const { entry } = held;
    let ended = claim.kind === "open" ? claim.ended : undefined;
    let kept = false;
    // The session is parked when the isolate kept it, and ended in every other case: a script that
    // threw, was stopped or lost its process applied nothing, so its variables are not the board's.
    const release = (outcome: HostOutcome, sessionKept: boolean) => {
      this.#keyChildren.release(key);
      const expired = sessionKept && outcome === "clean" ? this.#sessions.park(entry) : "failed";
      if (expired === null) {
        kept = true;
        return;
      }
      ended = outcome === "failed" ? "lost" : expired;
      if (expired === "failed") this.#sessions.discard(entry);
      if (outcome === "failed") this.#pool.supervisor.failed(key);
    };
    const limits: RunLimits = { ...DEFAULT_LIMITS, ...options.limits };
    const mode = claim.kind === "continue" ? "continue" : "open";
    const run = new IsolateRun(entry.host, bindings, limits, started, release, this.#onStopped);
    const result = await run.run(code, options, checkMs, mode);
    return { ...result, session: { continued: mode === "continue", kept, ...endedOf(ended) } };
  }

  /**
   * The session's isolate for a run: the kept one, or a host pinned to a new session, after the
   * key's share of the children. A host that cannot be had is the run's refusal.
   */
  async #hold(
    claim: Exclude<Claim, { readonly kind: "busy" | "full" }>,
    key: string,
    session: string,
    scope: string,
    started: number,
  ): Promise<{ readonly entry: SessionEntry } | { readonly refused: RunResult }> {
    try {
      await this.#keyChildren.acquire(key);
    } catch (error) {
      if (claim.kind === "open") this.#sessions.abandoned(key, session);
      else this.#sessions.park(claim.entry);
      return { refused: this.#refusedForChild(error, started) };
    }
    if (claim.kind === "continue") return { entry: claim.entry };
    try {
      const host = await this.#pool.spawnPinned(key);
      return { entry: this.#sessions.opened(key, session, scope, host) };
    } catch (error) {
      this.#sessions.abandoned(key, session);
      this.#keyChildren.release(key);
      return { refused: this.#refusedForChild(error, started) };
    }
  }

  /**
   * The answer to a run that got no child: busy or paused with how long to wait, otherwise the
   * isolate could not be started. The cause is logged.
   */
  #refusedForChild(error: unknown, started: number): RunResult {
    logFailure(error);
    if (error instanceof LimitExceededError && error.code === "codemode.paused") {
      const wait = Number(error.context["retryAfterMs"]);
      const retry = Number.isFinite(wait) ? wait : undefined;
      const message = "Code Mode is paused after repeated failures; try again shortly";
      return refusedRun("codemode.paused", message, started, undefined, retry);
    }
    if (error instanceof LimitExceededError && error.code === "codemode.busy") {
      const wait = Number(error.context["retryAfterMs"]);
      const retry = Number.isFinite(wait) ? wait : undefined;
      const message = "every Code Mode isolate is running a script; try again shortly";
      return refusedRun("codemode.busy", message, started, undefined, retry);
    }
    return refusedRun("codemode.isolate", "no isolate could be started; run it again", started);
  }

  /**
   * Stops making isolates and ends the ready ones and the checker, once those still starting have
   * started. Runs under way end at their deadlines or when their signals abort.
   */
  async close(): Promise<void> {
    this.#closed = true;
    this.#sessions.close();
    this.#slots.close();
    this.#stripper.close();
    this.#semantic.close();
    await this.#pool.close();
  }
}

/**
 * One run in one isolate: its deadline, its binding calls answered in order, its output, and its
 * host handed back however it ends: clean when the isolate said how the script ended, not clean
 * for a fault, a silence, the wall time or a cancel.
 */
class IsolateRun {
  readonly #isolate: StartedIsolate;
  readonly #bindings: Bindings;
  readonly #limits: RunLimits;
  readonly #started: number;
  readonly #startMs: number;
  readonly #output: string[] = [];
  #onOutput: ((line: string) => void) | undefined;
  #characters = 0;
  #omitted = 0;
  #messages = 0;
  #outputMessages = 0;
  #callMessages = 0;
  #calls = 0;
  #outstanding = 0;
  #lineCharacters = 0;
  #lastHeard = 0;
  #queue: Promise<void> = Promise.resolve();
  #settled = false;
  #finish: (result: RunResult) => void = () => {};
  readonly #release: (outcome: HostOutcome, sessionKept: boolean) => void;
  readonly #onStopped: ((stopped: RunStopped) => void) | undefined;

  constructor(
    isolate: StartedIsolate,
    bindings: Bindings,
    limits: RunLimits,
    started: number,
    release: (outcome: HostOutcome, sessionKept: boolean) => void,
    onStopped?: (stopped: RunStopped) => void,
  ) {
    this.#isolate = isolate;
    this.#release = release;
    this.#onStopped = onStopped;
    this.#bindings = bindings;
    this.#limits = limits;
    this.#started = started;
    this.#startMs = performance.now() - started;
  }

  /**
   * Hands the isolate the script and answers when the run ends. `checkMs`, the time the script's
   * check took, is spent from its wall time.
   */
  run(
    code: string,
    options: RunOptions,
    checkMs: number,
    mode: "once" | "open" | "continue" = "once",
  ): Promise<RunResult> {
    const { child } = this.#isolate;
    const limits = this.#limits;
    this.#onOutput = options.onOutput;
    return new Promise<RunResult>((resolve) => {
      // The run ends at its wall time or when it is canceled, whatever the isolate is doing: its
      // process is killed then, so nothing it was doing goes on. The time its check took is
      // counted in its wall time (security review H3), and no run lasts past HARD_WALL_MS.
      const wallMs = Math.min(limits.wallMs, HARD_WALL_MS);
      const deadline = setTimeout(() => this.#wallTime(wallMs), Math.max(0, wallMs - checkMs));
      const watch = this.#watchForWedge();
      const stop = () => this.#end({ code: "codemode.canceled", message: "the run was stopped" });
      options.signal?.addEventListener("abort", stop, { once: true });
      this.#finish = (result) => {
        clearTimeout(deadline);
        clearInterval(watch);
        options.signal?.removeEventListener("abort", stop);
        resolve(result);
      };
      // A cancel that came while the isolate was being made never fires the listener: the run
      // ends before its script is sent.
      if (options.signal?.aborted === true) {
        stop();
        return;
      }
      // A process that ends is the isolate stopping; what it says is read message by message.
      child.onclose = (end) => this.#childEnded(end);
      child.onmessage = (line) => this.#heard(line);
      // A child that ended between the pool's take and now has told nobody yet.
      if (child.closed) {
        this.#childEnded({ reason: "unreadable" });
        return;
      }
      // The run message carries the script and the limits the isolate itself enforces.
      child.postMessage(JSON.stringify({
        type: "run",
        code,
        cpuMs: limits.cpuMs,
        outputCharacters: limits.outputCharacters,
        returnCharacters: limits.returnCharacters,
        calls: limits.calls,
        inputCharacters: limits.inputCharacters,
        seed: options.seed ?? 1,
        now: options.now ?? Date.now(),
        ...(mode === "once" ? {} : { session: mode }),
      }));
    });
  }

  /**
   * A failure of the isolate itself: logged, told to the watchdog, the process killed, and
   * answered as `codemode.isolate`.
   */
  #stopped(message: string, stop: Omit<RunStopped, "wallMs"> = { reason: "child-junk" }): void {
    if (this.#settled) return;
    logFailure(new UnexpectedRunStop(message, { reason: stop.reason }));
    this.#notify(stop);
    this.#end(
      { code: "codemode.isolate", message: `${message}; nothing was applied` },
      {},
      -1,
      "failed",
    );
  }

  /**
   * The child process ended: by the loader's own kill when the app closes, otherwise on its own.
   */
  #childEnded(end: ChildEnd): void {
    if (this.#settled) return;
    if (end.reason === "killed") {
      return this.#end({ code: "codemode.canceled", message: "the app is closing" });
    }
    const exitCode = end.reason === "exited" ? { exitCode: end.code } : {};
    const reason = end.reason === "oversized"
      ? "child-oversized"
      : end.reason === "backlogged"
      ? "child-backlogged"
      : "child-exited";
    this.#stopped(`${endWords(end)}`, { reason, ...exitCode });
  }

  /**
   * Tells the watchdog, when there is one, that Code Mode stopped this run, with safe facts.
   */
  #notify(stop: Omit<RunStopped, "wallMs">): void {
    if (this.#settled || this.#onStopped === undefined) return;
    try {
      this.#onStopped({ ...stop, wallMs: performance.now() - this.#started });
    } catch (error) {
      // The watchdog's own failure never reaches the run; it is logged.
      logFailure(error);
    }
  }

  /**
   * The run reached its wall time: the process is killed. A child silent at that time, with no
   * command outstanding, was wedged or waiting for nothing, and counts against its key.
   */
  #wallTime(wallMs: number): void {
    this.#notify({ reason: "wall-time" });
    const error = {
      code: "codemode.wall-time" as const,
      message: `the run took longer than ${wallMs} ms`,
    };
    this.#end(error, {}, -1, this.#outstanding === 0 ? "failed" : "ended");
  }

  /**
   * Looks every WEDGE_CHECK_MS for a child that says nothing past its CPU time with no command
   * outstanding: it holds its thread in a call the interrupt cannot reach, and is ended as wedged
   * in seconds and not at the wall time (security review J2). A child waiting on a command is not
   * silent in this sense. Answers the timer, which the run clears when it ends.
   */
  #watchForWedge(): ReturnType<typeof setInterval> {
    this.#lastHeard = performance.now();
    return setInterval(() => {
      const silent = performance.now() - this.#lastHeard;
      if (this.#outstanding === 0 && silent > this.#limits.cpuMs + WEDGE_GRACE_MS) this.#wedged();
    }, WEDGE_CHECK_MS);
  }

  /**
   * The child held its thread past its CPU time and said nothing: killed, counted against its
   * key, and answered as a script that used its CPU time.
   */
  #wedged(): void {
    if (this.#settled) return;
    logFailure(
      new UnexpectedRunStop("the isolate held its thread past its CPU time", { reason: "wedged" }),
    );
    this.#notify({ reason: "wedged" });
    this.#end(
      {
        code: "codemode.cpu-time",
        message:
          "the script held the isolate past its CPU time and was stopped; nothing was applied",
      },
      {},
      -1,
      "failed",
    );
  }

  #heard(data: unknown): void {
    if (this.#settled) return;
    this.#lastHeard = performance.now();
    // What the core's thread reads for one run is bounded in all, before any line is parsed.
    this.#lineCharacters += typeof data === "string" ? data.length : 0;
    if (this.#lineCharacters > MAX_RUN_LINE_CHARACTERS) {
      this.#notify({ reason: "child-junk" });
      this.#end(
        {
          code: "codemode.rate-limited",
          message: "the script sent the core more than a run may; nothing was applied",
        },
        {},
        -1,
        "failed",
      );
      return;
    }
    const message = readIsolateMessage(data, this.#limits.inputCharacters);
    if (message === null) return this.#stopped("the isolate sent a message it may not");
    // A run sends a bounded number of messages: its calls, a few output batches and its end. One
    // past that is flooding the core's main thread, and the isolate is ended (H2).
    this.#messages += 1;
    if (message.type === "output") this.#outputMessages += 1;
    if (message.type === "call") this.#callMessages += 1;
    const counts = {
      messages: this.#messages,
      outputs: this.#outputMessages,
      calls: this.#callMessages,
    };
    if (tooManyMessages(counts, this.#limits.calls)) {
      return this.#stopped("the isolate sent more messages than a run may");
    }
    switch (message.type) {
      case "output":
        for (const line of message.lines) this.#line(line, message.omitted);
        return;
      case "call":
        this.#outstanding += 1;
        this.#queue = this.#queue.then(() => this.#call(message.id, message.name, message.input));
        return;
      case "done": {
        // A call the script did not await is still in the queue: the run ends after it, so the
        // call lands inside the run's one change, never after it (security review M3). The wall
        // time and a cancel still end the run meanwhile.
        const finish = () => this.#done(message);
        void this.#queue.then(finish, finish);
        return;
      }
      case "ready":
        return this.#stopped("the isolate started twice");
    }
  }

  /**
   * Tells the run's output sink one kept line; a sink that throws is a fault of the caller's, logged.
   */
  #hear(line: string): void {
    if (this.#onOutput === undefined) return;
    try {
      this.#onOutput(line);
    } catch (error) {
      logFailure(error);
    }
  }

  /**
   * Keeps one line of output within the run's limit, whatever the isolate claims.
   */
  #line(text: string, omittedSoFar: number): void {
    // Each line after the first costs its line break too.
    const separator = this.#output.length > 0 ? 1 : 0;
    const room = this.#limits.outputCharacters - this.#characters - separator;
    const kept = room > 0 ? cutText(text, room) : "";
    if (room > 0 || (text.length === 0 && room >= 0)) {
      this.#output.push(kept);
      this.#characters += separator + kept.length;
      this.#hear(kept);
    }
    this.#omitted = Math.max(this.#omitted + text.length - kept.length, omittedSoFar);
  }

  /**
   * Answers one binding call: counted, its input read, run through the bindings in order.
   */
  async #call(id: number, name: string, input: string): Promise<void> {
    if (this.#settled) return;
    this.#calls += 1;
    const answer = await this.#answer(name, input);
    if (this.#settled) return;
    let result: string;
    try {
      result = JSON.stringify(answer);
      // An answer too large for the child's line is refused to the script, not sent.
      if (result.length > MAX_ANSWER_CHARACTERS) {
        result = JSON.stringify(
          refusal("invalid", "the command's answer is too large for a script"),
        );
      }
    } catch (error) {
      // A value JSON cannot write (a cycle, a BigInt) throws a TypeError; it is refused.
      if (!(error instanceof TypeError)) throw error;
      result = JSON.stringify(
        refusal("invalid", "the command's answer could not be written as JSON"),
      );
    }
    this.#isolate.child.postMessage(JSON.stringify({ type: "answer", id, result }));
    // The child has its answer and the thread again: its silence is counted from now.
    this.#outstanding -= 1;
    this.#lastHeard = performance.now();
  }

  async #answer(name: string, input: string): Promise<BindingAnswer> {
    if (this.#calls > this.#limits.calls) {
      return refusal("rate_limited", `a run makes at most ${this.#limits.calls} calls`);
    }
    const read = readBindingInput(input, this.#limits.inputCharacters, this.#limits.inputDepth);
    if (!read.ok) return refusal("invalid", read.message);
    try {
      return await this.#bindings(name, read.value);
    } catch (error) {
      // The bindings answer every refusal themselves; one that throws is a fault, logged, and the
      // script is told the call could not run.
      logFailure(error);
      return refusal("invalid", "the call could not be run");
    }
  }

  #done(message: Extract<IsolateMessage, { readonly type: "done" }>): void {
    // What the isolate left out past the limit, which it only counted, is said once at the end.
    this.#omitted = Math.max(this.#omitted, message.omitted ?? 0);
    if (message.ok) {
      const returned = message.json === undefined ? undefined : JSON.parse(message.json);
      return this.#end(
        null,
        {
          ...(returned === undefined ? {} : { returned }),
          ...(message.returnNote === undefined ? {} : { returnNote: message.returnNote }),
        },
        message.cpuMs,
        "clean",
        message.session === true,
      );
    }
    // Only the worker sets `fault`; what it says is not logged, since a script can shape it (L1).
    if (message.fault === true) return this.#stopped("the isolate failed");
    this.#end(scriptError(message), {}, message.cpuMs, "clean");
  }

  /**
   * Ends the run once: the host handed back, the result answered. Only a run the isolate itself
   * ended is `clean`, so a host is reused only when it is known to be idle.
   */
  #end(
    error: RunError | null,
    returned: Pick<RunResult, "returned" | "returnNote"> = {},
    cpuMs = -1,
    outcome: HostOutcome = "ended",
    sessionKept = false,
  ): void {
    if (this.#settled) return;
    this.#settled = true;
    this.#release(outcome, sessionKept);
    this.#finish({
      ok: error === null,
      ...(error === null ? {} : { error }),
      ...returned,
      output: this.#output.join("\n"),
      omitted: this.#omitted,
      calls: this.#calls,
      startMs: this.#startMs,
      cpuMs,
      wallMs: performance.now() - this.#started,
    });
  }
}

/**
 * The `ended` field of a session report: the reason when a session ended, nothing otherwise.
 */
function endedOf(reason: SessionEndReason | undefined): { readonly ended?: SessionEndReason } {
  return reason === undefined ? {} : { ended: reason };
}

/**
 * A refusal a binding answers with.
 */
function refusal(code: string, message: string): BindingAnswer {
  return { ok: false, error: { code, message } };
}

/**
 * Why a script that ended badly applied nothing: its CPU time, its memory, a parse or its own
 * error, with the script's line when known.
 */
function scriptError(message: Extract<IsolateMessage, { readonly type: "done" }>): RunError {
  const line = message.line === undefined ? {} : { line: message.line };
  const text = message.message ?? "the script failed";
  if (message.interrupted === true) {
    return {
      code: "codemode.cpu-time",
      message: "the script used all its CPU time; nothing was applied",
    };
  }
  if (/out of memory/i.test(text)) {
    return {
      code: "codemode.memory",
      message: "the script used all its memory; nothing was applied",
    };
  }
  if (message.parse === true) {
    return { code: "codemode.parse", message: `the script does not parse: ${text}`, ...line };
  }
  return { code: "codemode.script", message: `${message.name ?? "Error"}: ${text}`, ...line };
}

/**
 * An isolate that stopped on its own, as the crash log records it.
 */
class UnexpectedRunStop extends UnexpectedError {
  constructor(message: string, context: Readonly<Record<string, string | number | boolean>> = {}) {
    super({ code: "codemode.isolate", message, context });
    this.name = "UnexpectedRunStop";
  }
}
